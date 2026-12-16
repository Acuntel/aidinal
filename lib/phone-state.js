'use strict';
// The state the phone draws (formats.md "Phone"), made from facts the phone listener (lib/phone-server.js) has already
// gathered: your orbs and, in a workspace, your teammates' as their public views judge them, the asks waiting for
// Approve, the Needs you lines with only the buttons the phone has, and the main orb's chat. No terminal text, path,
// account or line data; words that look secret are left out and every absolute path is cut to its last part.
// phoneState is pure: the same facts give the same state, and the facts are not changed. At the foot, the plain
// readers of some of those facts from the shell context: the spaces and a workspace's view from the config, your open
// orbs' status files, and the asks still held in their folder.
const path = require('path');
const atomic = require('./atomic');
const { clip, safeText, stripPaths, looksSecret } = require('./redact');
const { phoneItems } = require('./plain-feed');

const CHAT_TEXT_MAX = 4000;
const CHAT_SHOWN = 30, NEEDS_SHOWN = 30, ORBS_SHOWN = 12;
const STATES = Object.freeze(['idle', 'working', 'done', 'question', 'keys', 'failed']);
const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);   // what the main orb can wait for only on the computer
const COLOR = /^#[0-9a-f]{6}$/i;
const SPACE_ID = /^[a-z0-9-]{1,40}$/;
const FALLBACK_COLOR = '#8fa59a';
const MODEL_COLOR = '#64748B';
const PERSON_COLOR = '#8ccbff';

const SAY = Object.freeze({
  noMain: 'The main orb is not running.', privateText: 'This message holds something private, so it shows only on the computer.',
  unreadable: 'This shows only on the computer.', mockReady: 'The mock is ready to open.', seeIt: 'Open it on the computer to see what it did.',
});

// What a line the phone cannot act on says instead.
const NOTES = Object.freeze({
  picker: 'Answer this question on the computer.', question: 'Answer this question on the computer.', keys: 'Press the key on the computer.',
  failed: 'Look at it on the computer.', overlap: 'Decide this on the computer.', model: 'Approving a new model stays on the computer.',
  account: 'Switch accounts on the computer.', other: 'This one is answered on the computer.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * Words that may reach the phone: none that look secret, every absolute path cut to its last part, spaces folded, at
 * most n characters (an ellipsis when cut).
 * @param {*} s
 * @param {number} n
 * @returns {string} '' when nothing may be shown
 */
function phoneText(s, n) {
  const raw = typeof s === 'string' ? s.replace(/\r\n?/g, '\n').trim() : '';
  if (!raw || looksSecret(raw)) return '';
  const text = stripPaths(raw).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!text || looksSecret(text)) return '';
  return text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text;
}

const spaceOf = st => str(st.workspace) || 'personal';

function personOf(p) {
  const x = isObj(p) ? p : {};
  return { id: str(x.id), name: clip(str(x.name), 40) || 'You', color: COLOR.test(str(x.color)) ? x.color : PERSON_COLOR };
}

function modelView(m, models) {
  const given = isObj(m) ? m : { id: str(m) };
  const id = /^[A-Za-z0-9._-]{1,40}$/.test(str(given.id)) ? given.id : '';
  const known = models.find(x => x.id === id) || {};
  return { id, name: safeText(given.name, 60) || safeText(known.name, 60), color: COLOR.test(str(known.color)) ? known.color : MODEL_COLOR };
}
const glassOf = (st, model) => (COLOR.test(str(st.color)) ? st.color.toLowerCase() : model.color);   // the orb's own glass, else its model's

function satsOf(c) {
  const group = k => (isObj(c) && isObj(c[k]) ? { running: count(c[k].running), done: count(c[k].done) } : { running: 0, done: 0 });
  return { agents: group('agents'), shells: group('shells') };
}

function stepOf(step) {
  if (!isObj(step) || count(step.of) < 1) return null;
  const of = count(step.of);
  return { n: Math.min(count(step.n), of), of };
}

// One orb as the phone shows it: the public fields only, each judged as publicView judges them. Its time, tokens and
// minutes are left out: the phone shows none of them, and they move on every hook event, so each phone would be told
// of a change and fetch the whole state every 2 s while any orb works. Your own orb also carries the newest part of its
// Plain feed (lib/plain-feed.js phoneItems); a teammate's orb never does, so the phone draws theirs from this view.
function orbView(st, owner, mine, models) {
  const model = modelView(st.model, models);
  return {
    ...(mine && list(st.feed).length ? { feed: phoneItems(st.feed) } : {}),
    id: clip(str(st.id), 80), name: safeText(st.name, 80) || model.name || 'Orb', own: mine, owner: owner.id, ownerName: owner.name, color: owner.color, model,
    glass: glassOf(st, model), number: Number.isInteger(st.number) && st.number > 0 ? st.number : 0, state: STATES.includes(st.state) ? st.state : 'idle',
    step: stepOf(st.step), doing: safeText(st.doing, 120), done: list(st.done).map(d => safeText(d, 100)).filter(Boolean).slice(-8),
    question: safeText(st.question, 300), options: list(st.options).map(o => safeText(o, 60)).filter(Boolean).slice(0, 10),
    failed: safeText(st.failed, 200), mainFailed: safeText(st.mainFailed, 200), sats: satsOf(st.sats), waiting: st.waiting === 'question' || st.waiting === 'keys' ? st.waiting : null,
  };
}

function ownerOf(p, colors) {
  const id = str(p.owner);
  return { id, name: safeText(p.ownerName, 40) || id, color: COLOR.test(str(colors[id])) ? colors[id] : FALLBACK_COLOR };
}

/**
 * The buttons the phone offers on a line: never one that approves, picks for a picker or acts on the computer.
 * @param {object} line a Needs you line
 * @returns {string[]}
 */
function phoneButtons(line) {
  const buttons = list(line.buttons);
  if (line.kind === 'question') return list(line.options).length === 0 && buttons.includes('answer') ? ['answer'] : [];
  if (line.kind === 'suggestion') return ['yes', 'no', 'reword'].filter(b => buttons.includes(b));
  if (line.kind === 'model') return [];   // a new model costs money, so it is approved only on the computer
  return buttons.includes('dismiss') ? ['dismiss'] : [];
}

/**
 * What a line says when the phone cannot act on it, or ''.
 * @param {object} line a Needs you line
 * @param {string[]} buttons the buttons the phone offers on it
 * @returns {string}
 */
function noteFor(line, buttons) {
  if (line.kind === 'question' && list(line.options).length) return NOTES.picker;
  if (buttons.length || ['finished', 'notice', 'suggestion'].includes(line.kind)) return '';
  return Object.hasOwn(NOTES, line.kind) ? NOTES[line.kind] : NOTES.other;
}

function titleOf(line) {
  const from = phoneText(line.from, 40);
  if (line.kind === 'suggestion' && from) return `From ${from}`;
  return phoneText(line.orbName, 80) || (from ? `From ${from}` : 'Covort');
}

function textOf(line, mockOk) {
  // What it did, never that it finished (PF3: the phone shows no status words).
  if (line.kind === 'finished') return mockOk ? SAY.mockReady : phoneText(line.detail, 600) || SAY.seeIt;
  if (line.kind === 'question' || line.kind === 'suggestion') return phoneText(line.detail, 600) || phoneText(line.text, 140) || SAY.unreadable;
  return phoneText(line.text, 140) || SAY.unreadable;
}

const toneOf = line => (['question', 'keys', 'failed'].includes(line.kind) ? 'needs' : line.kind === 'suggestion' ? 'person' : '');

function lineView(line, mockOk, orbColors) {
  const buttons = phoneButtons(line);
  const color = line.kind === 'suggestion' ? (COLOR.test(str(line.fromColor)) ? line.fromColor : FALLBACK_COLOR) : orbColors.get(str(line.orb)) || FALLBACK_COLOR;
  return {
    id: str(line.id), kind: str(line.kind), title: titleOf(line), tone: toneOf(line), color, text: textOf(line, mockOk),
    detail: line.kind === 'notice' || line.kind === 'failed' ? phoneText(line.detail, 600) : '',
    options: line.kind === 'question' ? list(line.options).map(o => phoneText(o, 60)).filter(Boolean) : [],
    buttons, mock: mockOk === true, note: noteFor(line, buttons), at: num(line.at),
  };
}

function chatOf(messages) {
  return list(messages).filter(m => isObj(m) && str(m.text).trim()).slice(-CHAT_SHOWN).map(m => ({
    id: typeof m.id === 'number' || typeof m.id === 'string' ? String(m.id).slice(0, 40) : '', who: m.who === 'main' ? 'main' : 'you', phone: m.who === 'phone',
    text: phoneText(m.text, CHAT_TEXT_MAX) || SAY.privateText, at: num(m.at), queued: m.queued === true,
  }));
}

const spacesView = spaces => list(spaces).filter(x => isObj(x) && SPACE_ID.test(str(x.id))).map(x => ({ id: x.id, name: clip(str(x.name), 40) || x.id }));

/**
 * The state the phone draws, from facts already gathered: no terminal text, path, account or line data. Pure. asks are
 * the asks waiting for Approve as lib/asks.js phoneView gives them.
 * @param {{now: number, person: object, spaces: object[], space: string, view: string, models: object[], own: object[],
 *   peers: object[], colors: object, lines: object[], mockable: Set<string>, hub: ({busy: boolean, chat: object[]}|null),
 *   asks?: object[], held?: Set<string>}} o held: the ids of asks whose files are still in their folder (lib/asks.js heldIds)
 * @returns {{v: 1, at: number, person: object, spaces: object[], space: string, busy: boolean, queued: number,
 *   main: {running: boolean, say: string, waiting?: ''|'keys'|'picker'|'auth'}, orbs: object[], asks: object[], needs: object[],
 *   chat: object[]}} main.waiting: the key, menu or sign-in the main orb waits for on the computer
 */
function phoneState(o) {
  const x = isObj(o) ? o : {};
  const person = personOf(x.person);
  const models = list(x.models).filter(isObj);
  const space = SPACE_ID.test(str(x.space)) ? x.space : 'personal';
  const own = list(x.own).filter(isObj);
  const colors = isObj(x.colors) ? x.colors : {};
  const mine = own.filter(st => spaceOf(st) === space).slice(0, ORBS_SHOWN).map(st => orbView(st, person, true, models));
  const theirs = space === 'personal' || x.view === 'mine' ? [] : list(x.peers)
    .filter(p => isObj(p) && str(p.owner) && p.owner !== person.id && spaceOf(p) === space).slice(0, ORBS_SHOWN)
    .map(p => orbView(p, ownerOf(p, colors), false, models));
  const hub = isObj(x.hub) ? x.hub : null;
  const chat = hub ? chatOf(hub.chat) : [];
  const mockable = x.mockable instanceof Set ? x.mockable : new Set(list(x.mockable));
  const orbColors = new Map(own.map(st => [str(st.id), glassOf(st, modelView(st.model, models))]));
  // An ask is drawn in its orb's own colour; computer use's Approve line for an ask shown here is that ask, not a second
  // item, and so is one for an ask just answered whose asker has not yet taken the answer (held: its files are still there).
  const asks = list(x.asks).filter(isObj).map(a => ({ ...a, color: orbColors.get(str(a.orb)) || a.color }));
  const asked = new Set([...asks.map(a => str(a.id)), ...(x.held instanceof Set ? x.held : [])]);
  const mirrors = l => l.kind === 'approval' && isObj(l.data) && isObj(l.data.computer) && asked.has(str(l.data.computer.ask));
  return {
    v: 1, at: num(x.now), person, spaces: spacesView(x.spaces), space, busy: Boolean(hub && hub.busy === true), queued: chat.filter(m => m.queued).length,
    main: hub ? { running: true, say: '', waiting: KEY_WAITS.includes(hub.waiting) ? hub.waiting : '' } : { running: false, say: SAY.noMain }, orbs: [...mine, ...theirs], asks,
    needs: list(x.lines).filter(l => isObj(l) && str(l.id) && !mirrors(l)).slice(-NEEDS_SHOWN).map(l => lineView(l, mockable.has(l.id), orbColors)), chat,
  };
}

// ---------- reading the facts from the shell context ----------

/**
 * The spaces the phone may show: Personal, then each workspace in the config, titled from its id.
 * @param {object} config
 * @returns {Array<{id: string, name: string}>}
 */
function spacesOf(config) {
  const ids = list(isObj(config) ? config.workspaces : null).filter(w => isObj(w) && SPACE_ID.test(str(w.id)) && w.id !== 'personal').map(w => w.id);
  const titled = id => id.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  return [{ id: 'personal', name: 'Personal' }, ...[...new Set(ids)].map(id => ({ id, name: titled(id) }))];
}

/** A workspace's own view setting: 'mine' or 'everyone'. */
function viewIn(config, space) {
  const w = list(isObj(config) ? config.workspaces : null).find(x => isObj(x) && x.id === space);
  return w && w.show === 'mine' ? 'mine' : 'everyone';
}

// An open orb's Plain feed as the status part keeps it (ctx.feeds), or none.
function feedOf(ctx, rec) {
  try { return isObj(ctx.feeds) && typeof ctx.feeds.of === 'function' ? list(ctx.feeds.of(rec)) : []; } catch { return []; }
}

/**
 * Your open orbs' status files (each in its own folder), with the name, model and Plain feed the shell knows.
 * @param {object} ctx the shell context (orbs, feeds)
 * @returns {object[]}
 */
function ownStatuses(ctx) {
  const recs = ctx.orbs instanceof Map ? [...ctx.orbs.values()].filter(isObj) : [];
  return recs.map(rec => {
    const read = path.isAbsolute(str(rec.dir)) ? atomic.readJson(path.join(rec.dir, 'status.json'), null) : null;
    const st = isObj(read) ? read : {};
    return { ...st, id: str(st.id) || str(rec.orbId), name: str(st.name) || str(rec.boardName), model: isObj(st.model) ? st.model : { id: str(rec.id), name: '' },
      feed: feedOf(ctx, rec) };
  });
}

/** The ids of the asks with a file still in their folder (lib/asks.js held), or none without ctx.asks. */
function heldOf(ctx) {
  const asks = isObj(ctx.asks) && typeof ctx.asks.held === 'function' ? ctx.asks : null;
  try { return asks ? asks.held() : new Set(); } catch { return new Set(); }
}

module.exports = { phoneState, phoneButtons, noteFor, phoneText, spacesOf, viewIn, ownStatuses, heldOf, NOTES, SAY, CHAT_SHOWN, COLOR };
