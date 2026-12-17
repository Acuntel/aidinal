'use strict';
// The team board (board.json) with one writer, the status part. It keeps today's fields: for each orb its name, what it
// was asked (task; a short reply such as "yes" keeps the task, lib/short-reply.js), working or idle, its session, its last result and its last mock page; team notes; and @Name messages
// waiting in each orb's inbox. A Stop's **For the team** lines are routed by the orb names: "@Name: words" or "@Name
// words" goes to the orb with the longest whole name the line starts with (names hold colons, as "Shop: prices" does),
// and shows as a note to it; the orb's own name makes only a note. A line that gives no whole name goes, as hook.js
// routed it before, to the first orb whose name starts with what comes before its first colon (never the orb itself).
// Any other line is a note. Pure apart from load and save.
// Each orb's own glass colour and number (lib/orb-identity.js) ride beside its name. A written picture or PDF is a mock as
// a page is (the phone opens each as its own page), and each Stop's answer keeps its web links with the Stop's time
// (answers, the newest 10 with any), so the phone's Plain shows your own orbs' links as it shows the main orb's.
const atomic = require('./atomic.js');
const { clip } = require('./redact.js');
const { taskAfter } = require('./short-reply.js');
const { cleanColor, cleanNumber } = require('./orb-identity.js');
const { webLinksIn } = require('./artifact-links.js');

const NOTES_KEPT = 40;
const NOTES_FRESH = 10;
const TASK_MAX = 160;
const LAST_DID_MAX = 320;
const LAST_TEXT_MAX = 220;
const MESSAGE_MAX = 400;
const NOTE_MAX = 300;
const WRITE_TOOLS = Object.freeze(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const PAGE = /\.(?:html?|png|jpe?g|webp|svg|pdf)$/i;   // a page, a picture or a PDF the orb wrote: its mock
const ANSWERS_KEPT = 10;
const TO = /^@([^:]+):\s*(.+)$/;

const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const objectsOf = o => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([, v]) => isObj(v)));

function shape(b) {
  const x = isObj(b) ? b : {};
  const inbox = Object.fromEntries(Object.entries(isObj(x.inbox) ? x.inbox : {}).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.filter(isObj)]));
  return { ...x, orbs: objectsOf(x.orbs), inbox, notes: list(x.notes).filter(isObj) };
}

/**
 * The board in a file, in its full shape: orbs, inbox and notes are always there.
 * @param {string} file
 * @returns {{orbs: object, inbox: object, notes: object[]}}
 */
function load(file) {
  return shape(file ? atomic.readJson(file, {}) : {});
}

/**
 * Any value as a board in its full shape, as load gives it: what is not an object or a list of objects is left out.
 * @param {*} b
 * @returns {{orbs: object, inbox: object, notes: object[]}}
 */
const whole = b => shape(b);

/**
 * Writes the board whole, with its last 40 notes.
 * @param {string} file
 * @param {object} b
 * @returns {string} the file
 */
function save(file, b) {
  if (!str(file)) throw new Error('The board needs a file to be saved in.');
  const whole = shape(b);
  return atomic.writeTextAtomic(file, JSON.stringify({ ...whole, notes: whole.notes.slice(-NOTES_KEPT) }));
}

// The bullets under a **Title** line, read line by line until the first line that is not one.
function section(text, title) {
  const head = new RegExp(String.raw`\*\*${title}:?\*\*:?[ \t]*$`, 'i');
  const lines = str(text).split(/\r?\n/);
  const at = lines.findIndex(l => head.test(l));
  if (at < 0) return [];
  const out = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.trim()) continue;
    const m = /^[ \t]*[-*][ \t]+(.*)$/.exec(line);
    if (!m) break;
    out.push(m[1].trim());
  }
  return out.filter(Boolean);
}

function targetOf(orbs, want, myKey) {
  return Object.entries(orbs).find(([k, o]) => k !== myKey && isObj(o) && str(o.name)
    && (o.name.toLowerCase() === want || o.name.toLowerCase().startsWith(want))) || null;
}

// The words after an orb's whole name at the start of "@Name: words" or "@Name words", or '' when the line does not
// start with that name.
function afterName(line, name) {
  const head = line.slice(1, 1 + name.length);
  if (!name || head.toLowerCase() !== name.toLowerCase()) return '';
  const rest = line.slice(1 + name.length);
  return /^[:\s]/.test(rest) ? rest.replace(/^:?\s*/, '') : '';
}

// The orb a line names by the longest whole name, as [key, orb, words]; the orb's own name gives [myKey, null, ''].
function byWholeName(orbs, line, myKey) {
  const named = Object.entries(orbs).filter(([, o]) => isObj(o) && str(o.name).trim())
    .map(([k, o]) => ({ k, o, size: o.name.trim().length, words: afterName(line, o.name.trim()) }))
    .filter(c => c.words.trim());
  if (!named.length) return null;
  const best = named.reduce((a, b) => (b.size > a.size || (b.size === a.size && a.k === myKey) ? b : a));
  return best.k === myKey ? [myKey, null, ''] : [best.k, best.o, best.words.trim()];
}

// [key, orb, words] for the orb a line names, or null for a note.
function routeOf(orbs, line, myKey) {
  if (!line.startsWith('@')) return null;
  const whole = byWholeName(orbs, line, myKey);
  if (whole) return whole[1] ? whole : null;
  const to = TO.exec(line);
  const hit = to ? targetOf(orbs, to[1].trim().toLowerCase(), myKey) : null;
  return hit ? [hit[0], hit[1], to[2]] : null;
}

/**
 * The notes and inbox messages a Stop's reply gives under **For the team**.
 * @param {string} text the reply
 * @param {{key: string, name: string}} me the orb that stopped
 * @param {object} orbs the board's orbs
 * @param {number} [now]
 * @returns {{notes: object[], inbox: Object<string, object[]>}}
 */
function notesFromStop(text, me, orbs, now = Date.now()) {
  const from = isObj(me) ? str(me.name) : '';
  const myKey = isObj(me) ? str(me.key) : '';
  const known = isObj(orbs) ? orbs : {};
  return section(text, 'For the team').reduce((acc, line) => {
    const hit = routeOf(known, line, myKey);
    if (!hit) return { ...acc, notes: [...acc.notes, { from, text: clip(line, NOTE_MAX), at: now }] };
    const [key, orb, words] = hit;
    const inbox = { ...acc.inbox, [key]: [...list(acc.inbox[key]), { from, text: clip(words, MESSAGE_MAX), at: now }] };
    return { inbox, notes: [...acc.notes, { from, to: orb.name, text: clip(words, NOTE_MAX), at: now }] };
  }, { notes: [], inbox: {} });
}

// The last result: the Did bullets, or the plain reply above **For the team** without its marks.
function lastOf(event) {
  const did = list(event.did).filter(d => typeof d === 'string' && d);
  if (did.length) return clip(did.join('; '), LAST_DID_MAX);
  const plain = str(event.reply).split(/\*\*For the team\*\*/i)[0].replace(/\*\*/g, '').replace(/^[ \t]*[-*][ \t]+/gm, '');
  return clip(plain, LAST_TEXT_MAX);
}

const withOrb = (b, key, fields) => ({ ...b, orbs: { ...b.orbs, [key]: { ...(isObj(b.orbs[key]) ? b.orbs[key] : {}), ...fields } } });

// The answers with web links, the newest ANSWERS_KEPT, with this Stop's when its reply has any.
function answersAfter(prev, event) {
  const links = webLinksIn(str(event.reply));
  const kept = list(prev.answers).filter(a => isObj(a) && Number.isFinite(a.at) && Array.isArray(a.links));
  return links.length ? [...kept, { at: event.t, links }].slice(-ANSWERS_KEPT) : kept;
}

function onStop(b, key, own, event) {
  const answers = answersAfter(isObj(b.orbs[key]) ? b.orbs[key] : {}, event);
  const stopped = withOrb(b, key, { ...own, last: lastOf(event), status: 'idle', at: event.t, ...(answers.length ? { answers } : {}) });
  const routed = notesFromStop(event.reply, { key, name: own.name }, stopped.orbs, event.t);
  const inbox = Object.entries(routed.inbox).reduce((acc, [k, msgs]) => ({ ...acc, [k]: [...list(acc[k]), ...msgs] }), stopped.inbox);
  return { ...stopped, inbox, notes: [...stopped.notes, ...routed.notes] };
}

const isPage = event => event.e === 'post' && WRITE_TOOLS.includes(event.tool) && PAGE.test(str(list(event.files)[0]));

// What the orb was asked after a prompt: the status's task when it gives one, so the status and the board agree even on
// a board emptied at start; else the board's own task, kept through a short reply (lib/short-reply.js).
function taskOf(status, prev, event) {
  const told = str(isObj(status) ? status.task : '');
  return told.trim() ? told : taskAfter(prev.task, event.task);
}

// What names an orb on the board: its name, and its own colour and number when the status gives them.
function ownOf(status, prev) {
  const s = isObj(status) ? status : {};
  const color = cleanColor(s.color), number = cleanNumber(s.number);
  return { name: str(s.name) || str(prev.name) || 'Orb', ...(color ? { color } : {}), ...(number ? { number } : {}) };
}
const sameOwn = (own, prev) => Object.entries(own).every(([k, v]) => prev[k] === v);

/**
 * The board after one of an orb's event lines: a prompt (asked, working, session), a Stop (last result, idle, and the
 * reply's notes and messages, from event.reply when the main process read it), a written page (the mock), and any line
 * keeps the orb's name, colour and number current. The board given is never changed; with nothing new the same board
 * comes back.
 * @param {object} b
 * @param {string} key the orb's board key
 * @param {{name?: string, task?: string, color?: string, number?: number}} status the orb's status: its name, the task it
 *   folded from this prompt, and its own colour and number
 * @param {object} event one event line, with reply for a Stop
 * @returns {object}
 */
function apply(b, key, status, event) {
  if (!str(key) || !isObj(event) || !Number.isFinite(event.t)) return b;
  const whole = shape(b);
  const prev = isObj(whole.orbs[key]) ? whole.orbs[key] : {};
  const own = ownOf(status, prev);
  if (event.e === 'prompt') return withOrb(whole, key, { ...own, task: clip(taskOf(status, prev, event), TASK_MAX), status: 'working', session: str(event.session) || str(prev.session), at: event.t });
  if (event.e === 'stop') return onStop(whole, key, own, event);
  if (isPage(event)) return withOrb(whole, key, { ...own, mock: list(event.files)[0], mockAt: event.t });
  return sameOwn(own, prev) ? b : withOrb(whole, key, own);
}

/**
 * The messages waiting for an orb.
 * @param {object} b
 * @param {string} key
 * @returns {object[]}
 */
const inboxFor = (b, key) => list(shape(b).inbox[key]);

const sameMessage = (a, m) => str(a.from) === str(m.from) && str(a.text) === str(m.text) && a.at === m.at;
// The list without one message like m: the first one, so two copies sent at once leave one at a time.
const withoutOne = (msgs, m) => { const i = msgs.findIndex(x => sameMessage(x, m)); return i < 0 ? msgs : [...msgs.slice(0, i), ...msgs.slice(i + 1)]; };

/**
 * The board without the messages an orb's context block showed: one inbox message for each one given, matched by its
 * sender, text and time. A message the block cut to fit, or one sent after it was written, stays.
 * @param {object} b
 * @param {string} key
 * @param {Array<{from: string, text: string, at: number}>} shown
 * @returns {object} the same board when none of them is there
 */
function dropDelivered(b, key, shown) {
  const given = list(shown).filter(isObj);
  if (!given.length) return b;
  const whole = shape(b);
  const mine = list(whole.inbox[key]);
  const left = given.reduce(withoutOne, mine);
  if (left.length === mine.length) return b;
  const inbox = Object.fromEntries(Object.entries(whole.inbox).filter(([k]) => k !== key));
  return { ...whole, inbox: left.length ? { ...inbox, [key]: left } : inbox };
}

/**
 * The board without an orb and its inbox (it closed).
 * @param {object} b
 * @param {string} key
 * @returns {object}
 */
function remove(b, key) {
  const whole = shape(b);
  const without = o => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
  return { ...whole, orbs: without(whole.orbs), inbox: without(whole.inbox) };
}

/**
 * The board for a new start: no orbs are running yet, and the last 10 notes stay.
 * @param {object} b
 * @returns {object}
 */
function fresh(b) {
  const whole = shape(b);
  return { ...whole, orbs: {}, inbox: {}, notes: whole.notes.slice(-NOTES_FRESH) };
}

module.exports = { load, whole, apply, notesFromStop, remove, fresh, save, inboxFor, dropDelivered };
