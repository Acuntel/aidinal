'use strict';
// The state the phone draws (formats.md "Phone"), made from facts the phone listener (lib/phone-server.js) has already
// gathered: your orbs and, in a workspace, your teammates' as their public views judge them, the asks waiting for
// Approve, the Needs you lines with only the buttons the phone has, and the main orb's chat. No terminal text, path,
// account or line data; words that look secret are left out and every absolute path is cut to its last part.
// A Needs you line on the phone (briefs/RM.md 4.2): the computer's own buttons but a picker's options, a key press and a
// first start; Yes on a new model and Go ahead anyway on an overlap only when the line's detail reaches the phone whole,
// as the person approves what they see; See his orb and Open orb as sheets the phone opens (opens), never a post.
// An artifact line (lib/artifact-links.js) gives the phone its own whole claude.ai link to open, and Done; a mock says
// whether it is a page, a picture or a PDF (lib/phone-mock.js), never where it is. A whole artifact link is not a secret
// (its UUID reads as a key to looksSecret), so phoneText spares it.
// phoneState is pure: the same facts give the same state, and the facts are not changed. At the foot, the plain
// readers of some of those facts from the shell context: the spaces and a workspace's view from the config, your open
// orbs' status files, the asks still held in their folder, and the memory line while new work waits for free memory
// (memoryOf, CTX decision 12; read-only, as a paired device never loosens a gate).
const path = require('path');
const atomic = require('./atomic');
const { clip, safeText, stripPaths } = require('./redact');
const { phoneItems } = require('./plain-feed');
const { artifactLink, looksSecretBut } = require('./artifact-links');
const { mockKindOf } = require('./phone-mock');
const memoryWatch = require('./memory-watch');

const CHAT_TEXT_MAX = 4000;
const MEMORY_MAX = 240, WAITING_MAX = 40;
const DETAIL_MAX = 600;
const CHAT_SHOWN = 30, NEEDS_SHOWN = 30, ORBS_SHOWN = 12;
const STATES = Object.freeze(['idle', 'working', 'done', 'question', 'keys', 'failed']);
const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);   // what the main orb waits for that Plain cannot answer
const COLOR = /^#[0-9a-f]{6}$/i;
const SPACE_ID = /^[a-z0-9-]{1,40}$/;
const FALLBACK_COLOR = '#8fa59a';
const MODEL_COLOR = '#64748B';
const PERSON_COLOR = '#8ccbff';

const SAY = Object.freeze({
  noMain: 'The main orb is not running.', privateText: 'This message holds something private, so it shows only on the computer.',
  unreadable: 'This shows only on the computer.', mockReady: 'The mock is ready to open.', seeIt: 'Open it on the computer to see what it did.',
  seeHere: 'Open the orb to see what it did.', pictureReady: 'The picture is ready to open.', pdfReady: 'The PDF is ready to open.',
});
const READY = Object.freeze({ page: SAY.mockReady, picture: SAY.pictureReady, pdf: SAY.pdfReady });

// What a line says where the phone does not offer what it needs.
const NOTES = Object.freeze({
  picker: 'Answer this question on the computer.', question: 'Answer this question on the computer.', keys: 'Press the key on the computer.',
  whole: 'Decide this on the computer, where it shows whole.', overlap: 'Decide this on the computer.',
  firstStart: 'This account starts the first time in its Terminal on the computer.', failed: 'Look at it on the computer.',
  other: 'This one is answered on the computer.',
});
// The buttons the phone offers by a line's kind, of those the line has (any other kind: Dismiss); the one that acts on
// the line's detail is offered only when that detail reaches the phone whole; the kinds whose Open orb opens a sheet.
const OFFERED = Object.freeze({ suggestion: ['yes', 'no', 'reword'], model: ['yes', 'start-again', 'no'], account: ['switch-account', 'wait', 'dismiss'], overlap: ['suggest', 'go-ahead'] });
const WHOLE_FIRST = Object.freeze({ model: 'yes', overlap: 'go-ahead' });
const DETAILED = Object.freeze(['notice', 'failed', 'model', 'overlap', 'account']);
const OPENS = Object.freeze(['finished', 'failed', 'keys', 'overlap']);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

// Secret-looking with its line breaks or as one line, so a line break never hides a key from the phone.
const secretText = t => looksSecretBut(t) || looksSecretBut(t.replace(/\s+/g, ' '));

/**
 * Words that may reach the phone: none that look secret (with their line breaks or as one line), every absolute path
 * cut to its last part, spaces folded, at most n characters (an ellipsis when cut).
 * @param {*} s
 * @param {number} n
 * @returns {string} '' when nothing may be shown
 */
function phoneText(s, n) {
  const raw = typeof s === 'string' ? s.replace(/\r\n?/g, '\n').trim() : '';
  if (!raw || secretText(raw)) return '';
  const text = stripPaths(raw).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!text || secretText(text)) return '';
  return text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text;
}

const spaceOf = st => str(st.workspace) || 'personal';

function personOf(p) {
  const x = isObj(p) ? p : {};
  return { id: str(x.id), name: clip(str(x.name), 40) || 'You', color: COLOR.test(str(x.color)) ? x.color : PERSON_COLOR };
}

// An orb's model as the phone shows it: its id, the name its status gave, its short name from models.json (what the
// home's orbs row and the model chip say, PX decision 3) and its colour.
function modelView(m, models) {
  const given = isObj(m) ? m : { id: str(m) };
  const id = /^[A-Za-z0-9._-]{1,40}$/.test(str(given.id)) ? given.id : '';
  const known = models.find(x => x.id === id) || {};
  const name = safeText(given.name, 60) || safeText(known.name, 60);
  return { id, name, short: safeText(known.name, 40) || name, color: COLOR.test(str(known.color)) ? known.color : MODEL_COLOR };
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
    ...(mine && st.ended === true ? { ended: true } : {}),   // its Claude Code ended, so the phone offers Start again
  };
}

function ownerOf(p, colors) {
  const id = str(p.owner);
  return { id, name: safeText(p.ownerName, 40) || id, color: COLOR.test(str(colors[id])) ? colors[id] : FALLBACK_COLOR };
}

const firstStart = line => isObj(line.data) && line.data.firstStart === true;
// The line's detail reaches the phone whole: nothing cut, nothing left out as secret-looking, no path shortened (S8).
const shownWhole = line => str(line.detail) !== '' && phoneText(line.detail, DETAIL_MAX) === line.detail;
const heldBack = (line, buttons) => Object.hasOwn(WHOLE_FIRST, line.kind) && list(line.buttons).includes(WHOLE_FIRST[line.kind]) && !buttons.includes(WHOLE_FIRST[line.kind]);

/**
 * The buttons the phone posts on a line: the computer's own, never Approve on a line, a picker's options, a key press or
 * a first start; Yes on a new model and Go ahead anyway on an overlap only when its detail reaches the phone whole.
 * @param {object} line a Needs you line
 * @returns {string[]}
 */
function phoneButtons(line) {
  const has = b => list(line.buttons).includes(b);
  if (line.kind === 'question') return list(line.options).length === 0 && has('answer') ? ['answer'] : [];
  if (line.kind === 'account' && firstStart(line)) return [];
  const offered = Object.hasOwn(OFFERED, line.kind) ? OFFERED[line.kind] : ['dismiss'];
  return offered.filter(b => has(b) && (b !== WHOLE_FIRST[line.kind] || shownWhole(line)));
}

/**
 * The sheets a line's See his orb and Open orb open on the phone, each for an orb the phone shows; they never post.
 * @param {object} line a Needs you line
 * @param {object[]} shown the orbs the state shows
 * @returns {Array<{button: 'see-orb'|'open-orb', orb: string, owner: string, tab: 'plain'|'term'}>}
 */
function opensOf(line, shown) {
  const has = b => list(line.buttons).includes(b), d = isObj(line.data) ? line.data : {};
  const find = (id, owner) => list(shown).find(o => o.id === id && (owner ? o.owner === owner && !o.own : o.own === true));
  const one = (button, orb, tab) => (orb ? [{ button, orb: orb.id, owner: orb.owner, tab }] : []);
  const see = line.kind === 'overlap' && has('see-orb') ? one('see-orb', find(str(d.other), d.own === true ? '' : str(d.owner)), 'plain') : [];
  const open = OPENS.includes(line.kind) && has('open-orb') ? one('open-orb', find(str(line.orb), ''), line.kind === 'keys' ? 'term' : 'plain') : [];
  return [...see, ...open];
}

/**
 * What a line says where the phone does not offer what it needs, or ''.
 * @param {object} line a Needs you line
 * @param {string[]} buttons the buttons the phone offers on it
 * @param {object[]} [opens] the sheets it opens
 * @returns {string}
 */
function noteFor(line, buttons, opens = []) {
  if (line.kind === 'question' && list(line.options).length) return NOTES.picker;
  if (line.kind === 'keys') return NOTES.keys;
  if (line.kind === 'account' && firstStart(line)) return NOTES.firstStart;
  if (heldBack(line, buttons)) return NOTES.whole;
  if (line.kind === 'overlap' && !buttons.includes('go-ahead')) return NOTES.overlap;
  if (buttons.length || opens.length || ['finished', 'notice', 'suggestion'].includes(line.kind)) return '';
  return Object.hasOwn(NOTES, line.kind) ? NOTES[line.kind] : NOTES.other;
}

function titleOf(line) {
  const from = phoneText(line.from, 40);
  if (line.kind === 'suggestion' && from) return `From ${from}`;
  return phoneText(line.orbName, 80) || (from ? `From ${from}` : 'Covort');
}

const mockKind = line => (isObj(line.data) ? mockKindOf(line.data.mock) : '') || 'page';

function textOf(line, mockOk, opens = []) {
  // What it did, never that it finished (PF3: the phone shows no status words); its Open orb opens it here when it can.
  if (line.kind === 'finished') return mockOk ? READY[mockKind(line)] : phoneText(line.detail, 600) || (opens.length ? SAY.seeHere : SAY.seeIt);
  if (line.kind === 'question' || line.kind === 'suggestion') return phoneText(line.detail, 600) || phoneText(line.text, 140) || SAY.unreadable;
  return phoneText(line.text, 140) || SAY.unreadable;
}

const toneOf = line => (['question', 'keys', 'failed'].includes(line.kind) ? 'needs' : line.kind === 'suggestion' ? 'person' : '');

// An artifact line's own link, whole and written one way, or none.
const linkOf = line => (line.kind === 'artifact' && isObj(line.data) ? artifactLink(line.data.link) : '');

function lineView(line, mockOk, orbColors, shown) {
  const buttons = phoneButtons(line), opens = opensOf(line, shown), link = linkOf(line);
  const color = line.kind === 'suggestion' ? (COLOR.test(str(line.fromColor)) ? line.fromColor : FALLBACK_COLOR) : orbColors.get(str(line.orb)) || FALLBACK_COLOR;
  return {
    id: str(line.id), kind: str(line.kind), title: titleOf(line), tone: toneOf(line), color, text: textOf(line, mockOk, opens),
    detail: DETAILED.includes(line.kind) ? phoneText(line.detail, DETAIL_MAX) : '',
    options: line.kind === 'question' ? list(line.options).map(o => phoneText(o, 60)).filter(Boolean) : [],
    buttons, opens, mock: mockOk === true, ...(mockOk === true ? { mockKind: mockKind(line) } : {}), ...(link ? { link } : {}),
    note: noteFor(line, buttons, opens), at: num(line.at),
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
// The memory line as the phone shows it, or null.
function memoryView(m) {
  const say = isObj(m) ? phoneText(m.say, MEMORY_MAX) : '';
  return say ? { say, waiting: phoneText(m.waiting, WAITING_MAX) } : null;
}

function phoneState(o) {
  const x = isObj(o) ? o : {};
  const memory = memoryView(x.memory);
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
  const orbs = [...mine, ...theirs];
  return {
    v: 1, at: num(x.now), person, spaces: spacesView(x.spaces), space, busy: Boolean(hub && hub.busy === true), queued: chat.filter(m => m.queued).length,
    main: hub ? { running: true, say: '', waiting: KEY_WAITS.includes(hub.waiting) ? hub.waiting : '' } : { running: false, say: SAY.noMain }, orbs, asks,
    needs: list(x.lines).filter(l => isObj(l) && str(l.id) && !mirrors(l)).slice(-NEEDS_SHOWN).map(l => lineView(l, mockable.has(l.id), orbColors, orbs)), chat,
    ...(memory ? { memory } : {}),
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

// The start gate says no now (ctx.gate.ok, the shell's kept answer), so an orb with no terminal yet was refused.
function gateShut(ctx) {
  try { return isObj(ctx.gate) && typeof ctx.gate.ok === 'function' && ctx.gate.ok() === false; } catch { return false; }
}

/**
 * Your open orbs' status files (each in its own folder), with the name, model and Plain feed the shell knows.
 * @param {object} ctx the shell context (orbs, feeds, gate)
 * @returns {object[]}
 */
function ownStatuses(ctx) {
  const recs = ctx.orbs instanceof Map ? [...ctx.orbs.values()].filter(isObj) : [];
  const shut = gateShut(ctx);
  return recs.map(rec => {
    const read = path.isAbsolute(str(rec.dir)) ? atomic.readJson(path.join(rec.dir, 'status.json'), null) : null;
    const st = isObj(read) ? read : {};
    // Its Claude Code ended: it started once and has no terminal now (main.js keeps startedAt when a terminal exits), or
    // its first start was refused by the gate; one that never started while the gate is open is still opening.
    return { ...st, id: str(st.id) || str(rec.orbId), name: str(st.name) || str(rec.boardName), model: isObj(st.model) ? st.model : { id: str(rec.id), name: '' },
      feed: feedOf(ctx, rec), ended: !rec.term && (Number(rec.startedAt) > 0 || shut) };
  });
}

/**
 * The memory line while new work waits for free memory on the computer (ctx.memory, parts/45-memory.js), without the
 * computer's Let them run now, or null.
 * @param {object} ctx the shell context
 * @returns {{say: string, waiting: string}|null}
 */
function memoryOf(ctx) {
  const m = isObj(ctx) && isObj(ctx.memory) && typeof ctx.memory.now === 'function' ? ctx.memory : null;
  try {
    const line = m ? memoryWatch.homeLine(m.now()) : null;
    return line ? { say: line.say, waiting: line.waiting } : null;
  } catch { return null; }
}

/** The ids of the asks with a file still in their folder (lib/asks.js held), or none without ctx.asks. */
function heldOf(ctx) {
  const asks = isObj(ctx.asks) && typeof ctx.asks.held === 'function' ? ctx.asks : null;
  try { return asks ? asks.held() : new Set(); } catch { return new Set(); }
}

module.exports = { phoneState, phoneButtons, opensOf, noteFor, phoneText, spacesOf, viewIn, ownStatuses, heldOf, memoryOf, NOTES, SAY, CHAT_SHOWN, COLOR };
