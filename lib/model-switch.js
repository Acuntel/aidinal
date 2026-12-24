'use strict';
// The rules behind switching an open orb's model from the chip in its head row (MS, 2026-12-16): which models the
// menu offers and why one cannot be picked (lib/model-pick.js, and whether an account has the model left), whether a
// switch is typed into the running Claude Code as /model (two Claude models on an account that has the new one) or
// restarts it with --resume (anything else), when it waits (a turn running, a key, a picker or a sign-in, words
// waiting unsent), what confirms it (the status line's meter, or Claude Code's own "Set model to"), and the orb's
// number and status on its new model, which keep its colour and a name its chat gave it. The words are plain full
// sentences. Pure: the model part (parts/77-model.js) and the main orb (lib/main-model.js) act on these answers.
const identity = require('./orb-identity');
const { nameFor } = require('./orb-name');
const pick = require('./model-pick');
const usageLib = require('./usage');
const { plainText } = require('./main-term');
const { waitsOnMenu } = require('./stop-now');

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
// A model as Claude Code's --model takes it, as lib/launch.js checks it: a name, never an option or words.
const MODEL_TEXT = /^[A-Za-z0-9][\w.:[\]/-]{0,119}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const SET_LINE = /Set model to[ \t]+([^\r\n]{1,200})/gi;
const SUFFIX = /\[[^\]]*\]$/;            // a context window Claude Code names after the model: claude-opus-5-5[1m]
const DATED = /-\d{8}$/;                 // a dated release of the same model: claude-opus-5-5-20261101
const CLAUDE = 'claude';
const CONFIRM_MS = 15000;                 // a typed switch the meter or Claude Code has not confirmed by then did not take
const SENT_WAIT_MS = 5000;                // words that just went in may start a turn status.json shows only after their hook

const SAY = Object.freeze({
  typed: n => `Switching to ${n} in the same chat.`,
  restarted: n => `Starting again on ${n} with the same chat.`,
  set: n => `It starts on ${n} the next time Claude Code starts here.`,
  same: n => `It is on ${n} already.`,
  kept: n => `It stays on ${n}.`,
  done: n => `Now on ${n}, in the same chat.`,
  fresh: n => `Now on ${n}, in a new chat that starts from where the last one stood.`,
  missed: n => `The switch to ${n} did not take. Try again from the model menu beside its name.`,
  noneLeft: n => `No account on this computer has ${n} left now.`,
  noAccount: n => `No account on this computer has ${n} left now, so nothing changed.`,
  unsent: 'Say whether words wait unsent in its prompt: true or false.',
  refused: n => `Claude Code could not start again on ${n}, so press Enter in its terminal to try again.`,
  unknown: 'Pick one of the models in the menu.',
  noOrb: 'This window has no orb to switch.',
  mainLocal: 'The main orb runs only Claude models.',
});
const HELD = Object.freeze({
  turn: n => `Switches to ${n} when this turn ends.`,
  wait: n => `Switches to ${n} once you answer what Claude Code is asking.`,
  prompt: n => `Switches to ${n} once the words in its prompt are sent or cleared.`,
});

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const baseId = id => str(id).trim().replace(SUFFIX, '').replace(DATED, '').toLowerCase();
const versionName = m => str(m.full).replace(/^Claude\s+/i, '');   // "Opus 5.5", as Claude Code may say it

/**
 * The model this computer knows by an id, or null for anything else.
 * @param {object[]} models cfg.models
 * @param {*} id
 * @returns {object|null}
 */
function modelOf(models, id) {
  if (typeof id !== 'string' || !ID.test(id)) return null;
  return list(models).find(m => isObj(m) && m.id === id) || null;
}

/**
 * The model's short name, as the chip shows it.
 * @param {object} m
 * @returns {string}
 */
const shortOf = m => (isObj(m) ? str(m.name) || str(m.id) : '');

function itemOf(m, current, facts, offer) {
  const s = pick.status(m, facts);
  const why = !s.connected ? s.why : m.id === current ? '' : str(offer(m));
  return { id: m.id, name: str(m.name) || m.id, short: shortOf(m), full: str(m.full), kind: str(m.kind), color: HEX.test(str(m.color)) ? m.color.toLowerCase() : '', on: !why, say: why };
}

/**
 * The chip's menu: every model this computer knows, in its own colour, the one the orb runs now, the one a switch is
 * on its way to, and why a model cannot be picked (lib/model-pick.js, or offer's sentence; never for the current one).
 * @param {{models?: object[], current?: string, pending?: string, facts?: object, offer?: (m: object) => string}} o
 * @returns {{current: string, pending: string, items: Array<{id: string, name: string, short: string, full: string,
 *   kind: string, color: string, on: boolean, say: string}>}}
 */
function menuOf(o = {}) {
  const ask = typeof o.offer === 'function' ? o.offer : () => '';
  const items = list(o.models).filter(m => isObj(m) && ID.test(str(m.id))).map(m => itemOf(m, str(o.current), isObj(o.facts) ? o.facts : {}, ask));
  return { current: str(o.current), pending: str(o.pending), items };
}

/**
 * How a switch goes: typed into the running Claude Code as /model when both models are Claude models and the orb's
 * account has the new one, else a restart on the new model with --resume.
 * @param {object|null} from
 * @param {object|null} to
 * @param {boolean} accountHas
 * @returns {'type'|'restart'}
 */
function routeOf(from, to, accountHas) {
  const both = isObj(from) && isObj(to) && from.kind === CLAUDE && to.kind === CLAUDE;
  return both && accountHas === true ? 'type' : 'restart';
}

const localOf = s => (isObj(s) && isObj(s.local) ? s.local : {});
// Its own turn is open however long it has been quiet (lib/status.js calls a turn quiet for 90 s idle), as
// lib/main-watch.js's running says it; a Claude Code that ended took its turn with it.
const turnOpen = s => localOf(s).turn === 'running' && localOf(s).exited !== true;

/**
 * When the orb's current turn began, as status.json keeps it (local.turnAt), or 0.
 * @param {object|null} status
 * @returns {number}
 */
const turnAtOf = status => (Number.isFinite(localOf(status).turnAt) ? localOf(status).turnAt : 0);

// Words went in at sent.at, and no newer turn shows yet: their turn may be on its way.
const starting = (s, sent, now) => isObj(sent) && turnAtOf(s) === sent.turnAt && Number(now) - Number(sent.at) < SENT_WAIT_MS;

/**
 * Why a switch waits now: a turn running (its own turn open, however quiet; a message being typed in; or words sent
 * moments ago whose turn the status does not show yet), Claude Code waiting for a key, a picker or a sign-in (or no
 * session yet), or words waiting unsent in its prompt, which /model typed now would join. '' when it may go. A key or
 * picker wait is lib/stop-now.js waitsOnMenu's, the same the phone's terminal shows its picker keys for (PX), so a
 * switch pressed on the chip while a picker is open waits for that picker to end.
 * @param {{status?: object|null, ready?: boolean, unsent?: boolean, typing?: boolean,
 *   sent?: {at: number, turnAt: number}|null, now?: number}} [o] sent: when words last left its prompt, and the turn
 *   status.json showed then
 * @returns {''|'turn'|'wait'|'prompt'}
 */
function holdOf(o = {}) {
  const s = isObj(o.status) ? o.status : {};
  if (s.state === 'working' || turnOpen(s) || o.typing === true) return 'turn';
  if (o.ready !== true || waitsOnMenu(s)) return 'wait';
  if (o.unsent === true) return 'prompt';
  return starting(s, o.sent, o.now) ? 'turn' : '';
}

/**
 * The orb's own line while a switch waits.
 * @param {string} hold holdOf's answer
 * @param {string} name the new model's short name
 * @returns {string}
 */
const heldSay = (hold, name) => (Object.hasOwn(HELD, hold) ? HELD[hold] : HELD.turn)(name);

/**
 * The words typed into Claude Code for the switch, as a person types them: /model and the model as --model takes it.
 * @param {object|null} m
 * @returns {string} '' when the model is not one Claude Code would take
 */
function slashOf(m) {
  const model = isObj(m) ? str(m.model) : '';
  return MODEL_TEXT.test(model) ? `/model ${model}` : '';
}

/**
 * The model the status line's meter.json names, when it was written at or after since and names one Covort knows.
 * @param {*} meter meter.json as lib/statusline.js writes it
 * @param {object[]} models
 * @param {number} since
 * @returns {object|null}
 */
function fromMeter(meter, models, since) {
  if (!isObj(meter) || !Number.isFinite(meter.at) || meter.at < since) return null;
  const id = baseId(meter.modelId);
  return id ? list(models).find(m => isObj(m) && baseId(m.model) === id) || null : null;
}

// The model one "Set model to" line names: by its id first (the longest that fits), then by its full name, then by its
// name and version alone.
function modelInLine(line, models) {
  const low = line.toLowerCase(), all = list(models).filter(isObj);
  const named = key => [...all].filter(m => str(key(m))).sort((a, b) => str(key(b)).length - str(key(a)).length).find(m => low.includes(str(key(m)).toLowerCase()));
  return named(m => baseId(m.model)) || named(m => m.full) || named(versionName) || null;
}

/**
 * The model Claude Code's own output says it moved to: the last "Set model to" line in it, through colours and cursor
 * moves.
 * @param {*} text raw terminal output
 * @param {object[]} models
 * @returns {object|null}
 */
function saidModel(text, models) {
  const lines = [...plainText(str(text)).matchAll(SET_LINE)];
  return lines.length ? modelInLine(lines[lines.length - 1][1], models) : null;
}

/**
 * Whether an account has a Claude model left: not marked out of it (a usage limit it hit) and none of its windows for
 * that model used up (lib/usage.js). No account offers a local model.
 * @param {{usage?: object|null, account?: {id: string, provider?: string}|null, model?: object|null, models?: object[], now?: number}} o
 * @returns {boolean}
 */
function accountHas(o = {}) {
  const acc = isObj(o.account) ? o.account : null, m = isObj(o.model) ? o.model : null;
  if (!acc || !m || m.kind !== CLAUDE || (str(acc.provider) || CLAUDE) !== CLAUDE) return false;
  const doc = usageLib.normalize(o.usage), now = Number.isFinite(o.now) ? o.now : Date.now();
  const windows = isObj(doc.accounts[acc.id]) ? doc.accounts[acc.id].windows : [];
  return !usageLib.isOut(doc, acc.id, m.id, now) && !usageLib.ranOut(windows, m.id, list(o.models), now);
}

/**
 * The orb's number on its new model: the lowest no other open orb of that model on this computer uses.
 * @param {Iterable<object>|null} orbs the open orbs' recs
 * @param {object} rec the orb that switches
 * @param {string} toId the new model's id
 * @returns {number}
 */
function numberIn(orbs, rec, toId) {
  const others = [...(orbs && typeof orbs[Symbol.iterator] === 'function' ? orbs : [])].filter(o => isObj(o) && o !== rec && o.id === toId);
  return identity.numberFor(others.map(o => o.number));
}

/**
 * The orb's status on the model its rec now runs: its model and number, and a numbered name ("Fable 1") moved to the
 * new model and number ("Opus 2"); a name its chat gave it stays, and so does its colour. Nothing changed gives the
 * same status back, so the status part writes nothing new.
 * @param {object|null} status lib/status.js's status
 * @param {{id: string, number?: number}|null} rec
 * @param {object[]} models
 * @returns {object|null}
 */
function followStatus(status, rec, models) {
  if (!isObj(status) || !isObj(rec)) return status;
  const m = modelOf(models, rec.id), number = identity.cleanNumber(rec.number), had = isObj(status.model) ? status.model : {};
  if (!m || (had.id === m.id && status.number === number)) return status;
  const model = { id: m.id, name: str(m.name) };
  const numbered = !str(status.name) || status.name === nameFor({ model: had, number: status.number });
  return { ...status, model, number, name: numbered ? nameFor({ model, number }) : status.name };
}

module.exports = {
  SAY, CONFIRM_MS, SENT_WAIT_MS, modelOf, shortOf, menuOf, routeOf, holdOf, heldSay, turnAtOf, slashOf, fromMeter, saidModel, accountHas, numberIn,
  followStatus,
};
