'use strict';
// The mailbox in a workspace's private repo (formats.md "Mailbox"): each person's computer writes only its own
// mailbox/<person>/ folder (its public status, the messages it sends, what it has answered and its pooled accounts)
// and reads everyone else's. Only public keys leave the computer: an orb goes out as its publicView, and whatever a
// teammate's computer wrote is checked again before it is used. A file over 256 KB or of the wrong shape is ignored.
// Nothing here runs git; lib/git-sync.js commits the folder and brings in the others.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const atomic = require('./atomic');
const statusLib = require('./status');
const paths = require('./paths');
const identity = require('./orb-identity');

const { safeText, isRelPath } = statusLib.text;

const PERSON = /^[a-z][a-z0-9-]{0,31}$/;
const COMPUTER = /^[a-z0-9]{1,40}$/;
const WORKSPACE = /^[a-z0-9-]{1,40}$/;
const MSG_ID = /^[a-z0-9][a-z0-9-]{5,79}$/;
const POOL_ID = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const PROVIDER = /^[a-z0-9][a-z0-9-]{0,30}$/;
// Control, line separator and direction characters (U+2028, U+2029, U+202A to U+202E, U+2066 to U+2069): a
// message's words may be typed into an orb. Built from code points so the source holds no such character itself.
const cp = (...codes) => String.fromCodePoint(...codes);
const CONTROL = new RegExp(`[\\x00-\\x1f\\x7f-\\x9f${cp(0x2028, 0x2029, 0x202a)}-${cp(0x202e, 0x2066)}-${cp(0x2069)}]`);
// Characters drawn as nothing, or that act on a terminal, as lib/needs.js refuses them: C0 and C1 controls, line and
// paragraph separators, format characters (direction marks, zero-width characters, the tag block), private-use
// characters, lone surrogates, noncharacters, and every other default-ignorable character (variation selectors,
// fillers). One U+FE0E or U+FE0F right after a pictograph is seen, as it picks how the pictograph is drawn; any other is
// not. A teammate's words may be shown and then typed into an orb, so text holding one is refused, never stripped.
const LONE_SELECTOR = /(?<!\p{Extended_Pictographic})[\u{FE0E}\u{FE0F}]/u;
const IGNORABLE = /(?![\u{FE0E}\u{FE0F}])\p{Default_Ignorable_Code_Point}/u;
const UNSEEN = /[\u{0}-\u{1F}\u{7F}-\u{9F}\u{2028}\u{2029}\p{Cf}\p{Co}\p{Cs}\p{Noncharacter_Code_Point}]/u;
const HIDDEN = new RegExp([LONE_SELECTOR, IGNORABLE, UNSEEN].map(re => re.source).join('|'), 'u');
const OWN_AREAS = Object.freeze(['mailbox', 'people']);
const KINDS = Object.freeze(['suggestion', 'reply', 'started-from']);
const ANSWERS = Object.freeze(['yes', 'no', 'reworded']);
const STATES = Object.freeze(['idle', 'working', 'done', 'question', 'keys', 'failed']);
const SAT_KINDS = Object.freeze(['agent', 'shell', 'workflow']);
const SAT_STATES = Object.freeze(['running', 'done', 'failed', 'stopped']);
const LIMITS = Object.freeze({ bytes: 256 * 1024, orbs: 12, acks: 200, pooled: 20, text: 600, doing: 160, name: 80, label: 60, messages: 200, file: 200 });
const TIMES = Object.freeze({ beatWorking: 60 * 1000, beatIdle: 5 * 60 * 1000, offlineWorking: 3 * 60 * 1000, offlineIdle: 15 * 60 * 1000, samePerson: 2 * 60 * 1000 });
// The keys a status may hold, and the public keys of an orb in it (lib/status.js publicView).
const STATUS_KEYS = Object.freeze(['v', 'person', 'computer', 'seq', 'at', 'beat', 'main', 'orbs']);
const ORB_KEYS = Object.freeze([...statusLib.PUBLIC_KEYS, 'satellites', 'more']);
const NESTED_KEYS = Object.freeze({ model: ['id', 'name'], step: ['n', 'of'], touching: ['project', 'areas', 'files'], sats: ['agents', 'shells'], more: ['agents', 'shells'] });
const SAT_KEYS = Object.freeze(['kind', 'state', 'say', 'minutes', 'model']);
const POOL_KEYS = Object.freeze(['id', 'label', 'provider']);

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const count = v => (Number.isFinite(v) && v >= 0 ? v : 0);
const no = why => ({ ok: false, why });
const shown = v => String(v).replace(CONTROL, '').slice(0, 60);

/**
 * True when the text holds a character drawn as nothing or one that acts on a terminal (see HIDDEN above).
 * @param {*} s
 * @returns {boolean}
 */
const hasHidden = s => HIDDEN.test(str(s));

/**
 * One line of plain words (lib/status.js safeText), or '' when it holds a hidden character. A cut that would leave half
 * of a pair before its ellipsis drops that half, so a long name ending in a pictograph is cut, not refused.
 * @param {*} v
 * @param {number} n
 * @returns {string}
 */
function plainText(v, n) {
  const text = safeText(v, n).replace(/[\uD800-\uDBFF](?=…$)/, '');
  return hasHidden(text) ? '' : text;
}

/**
 * True when rel (a repo path with forward slashes) is a file inside mailbox/<me>/ or people/<me>/ (or only the areas
 * given): no '..' or '.' part, no other person, no other case.
 * @param {string} rel
 * @param {string} me the person id
 * @param {string[]} [areas]
 * @returns {boolean}
 */
function isOwn(rel, me, areas = OWN_AREAS) {
  if (typeof rel !== 'string' || !PERSON.test(str(me))) return false;
  const parts = rel.split('/');
  if (parts.length < 3 || !areas.includes(parts[0]) || !OWN_AREAS.includes(parts[0]) || parts[1] !== me) return false;
  return parts.slice(2).every(p => p !== '' && p !== '.' && p !== '..' && p.length <= LIMITS.file && !/[\\:*?"<>|]/.test(p) && !CONTROL.test(p));
}

/**
 * The full path of one of me's own files, or a refusal when rel is anywhere else.
 * @param {string} dir the clone's folder
 * @param {string} me the person id
 * @param {string} rel the repo path, such as mailbox/sam/status.json
 * @returns {string}
 * @throws a sentence when rel is not inside me's own folders
 */
function ownFile(dir, me, rel) {
  if (!path.isAbsolute(str(dir))) throw new Error('The copy of the private repo needs a full folder path.');
  if (!isOwn(rel, me)) throw new Error(`Covort writes only in its own person's folders, so ${shown(rel)} was refused.`);
  return path.join(dir, ...rel.split('/'));
}

function checkMe(me) {
  if (!PERSON.test(str(me))) throw new Error(`${shown(me) || 'That name'} is not a person id of lowercase letters, digits and dashes.`);
}

// A small JSON file, or null when it is missing, too big or not JSON.
const noBom = text => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

function readSmall(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > LIMITS.bytes) return null;
    return JSON.parse(noBom(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

// ---------- an orb's public status ----------

function refusedNested(o, at) {
  const nested = Object.entries(NESTED_KEYS).flatMap(([key, keys]) => (isObj(o[key]) ? Object.keys(o[key]).filter(k => !keys.includes(k)).map(k => `${at}.${key}.${k}`) : []));
  const sats = list(o.satellites).flatMap((s, i) => (isObj(s) ? Object.keys(s).filter(k => !SAT_KEYS.includes(k)).map(k => `${at}.satellites[${i}].${k}`) : [`${at}.satellites[${i}]`]));
  return [...nested, ...sats];
}

/** Every key of a status that is not public, as a list of names; empty when all are. */
function refusedKeys(status) {
  if (!isObj(status)) return ['a status that is not a group of fields'];
  const top = Object.keys(status).filter(k => !STATUS_KEYS.includes(k));
  const main = isObj(status.main) ? Object.keys(status.main).filter(k => k !== 'doing').map(k => `main.${k}`) : [];
  const orbs = list(status.orbs).flatMap((o, i) => {
    if (!isObj(o)) return [`orbs[${i}]`];
    return [...Object.keys(o).filter(k => !ORB_KEYS.includes(k)).map(k => `orbs[${i}].${k}`), ...refusedNested(o, `orbs[${i}]`)];
  });
  return [...top, ...main, ...orbs];
}

const stepOf = s => (isObj(s) && Number.isInteger(s.n) && Number.isInteger(s.of) && s.n >= 0 && s.of > 0 && s.n <= s.of ? { n: s.n, of: s.of } : null);
const relList = (v, cap) => list(v).filter(f => isRelPath(f) && f.length <= LIMITS.file && !hasHidden(f)).slice(-cap);
const pair = p => ({ running: count(isObj(p) ? p.running : 0), done: count(isObj(p) ? p.done : 0) });
const satOf = s => ({ kind: SAT_KINDS.includes(s.kind) ? s.kind : 'agent', state: SAT_STATES.includes(s.state) ? s.state : 'done', say: plainText(s.say, 60), minutes: count(s.minutes), model: plainText(s.model, 60) });

/**
 * One orb as it may leave the computer or be read from a teammate's: public keys only, each checked and cut to its
 * size again. A text holding a hidden character is left out, as is a path. Null for anything that is not an orb with
 * a valid id.
 * @param {object} o a publicView (lib/status.js)
 * @returns {object|null}
 */
function cleanOrb(o) {
  if (!isObj(o) || !paths.isOrbId(o.id)) return null;
  const model = isObj(o.model) ? o.model : {};
  const sats = isObj(o.sats) ? o.sats : {};
  const more = isObj(o.more) ? o.more : {};
  const touch = isObj(o.touching) ? o.touching : {};
  return {
    v: 2, id: o.id, name: plainText(o.name, LIMITS.name), owner: PERSON.test(str(o.owner)) ? o.owner : '', computer: COMPUTER.test(str(o.computer)) ? o.computer : '',
    model: { id: plainText(model.id, 60), name: plainText(model.name, 60) }, workspace: WORKSPACE.test(str(o.workspace)) ? o.workspace : '',
    state: STATES.includes(o.state) ? o.state : 'idle', waiting: o.waiting === 'question' || o.waiting === 'keys' ? o.waiting : null,
    mainFailed: plainText(o.mainFailed, 200), step: stepOf(o.step), doing: plainText(o.doing, 120),
    done: list(o.done).map(x => plainText(x, 100)).filter(Boolean).slice(-8), question: plainText(o.question, 300),
    options: list(o.options).map(x => plainText(x, 60)).filter(Boolean).slice(0, 10), failed: plainText(o.failed, 200),
    touching: { project: plainText(touch.project, 60), areas: relList(touch.areas, 10), files: relList(touch.files, 30) },
    tokens: count(o.tokens), minutes: count(o.minutes), driving: o.driving === true, sats: { agents: pair(sats.agents), shells: pair(sats.shells) },
    at: count(o.at), satellites: list(o.satellites).filter(isObj).slice(0, 40).map(satOf), more: { agents: count(more.agents), shells: count(more.shells) },
    color: identity.cleanColor(o.color), number: identity.cleanNumber(o.number),   // the orb's own, as its computer gave them
  };
}

const isStatusFile = (s, person) => isObj(s) && s.v === 1 && s.person === person && COMPUTER.test(str(s.computer)) && Number.isFinite(s.seq)
  && Number.isFinite(s.at) && Number.isFinite(s.beat) && isObj(s.main) && Array.isArray(s.orbs);
const lastWrite = s => Math.max(count(s.at), count(s.beat));
const isWorking = orbs => list(orbs).some(o => isObj(o) && o.state === 'working');

/**
 * Whether this computer may write as me: not when another computer wrote as the same person in the last 2 minutes.
 * @param {object|null} existing the status.json in the folder now
 * @param {string} me
 * @param {string} computer this computer's id
 * @param {number} now
 * @returns {boolean}
 */
function canWrite(existing, me, computer, now) {
  if (!isObj(existing) || existing.person !== me || !str(existing.computer) || existing.computer === computer) return true;
  return now - lastWrite(existing) >= TIMES.samePerson;
}

/** True when a status written with these orbs is due again: every 60 s while anything runs, every 5 minutes idle. */
function beatDue(existing, now) {
  if (!isObj(existing)) return true;
  return now - count(existing.beat) >= (isWorking(existing.orbs) ? TIMES.beatWorking : TIMES.beatIdle);
}

/** True when a teammate counts as online: a beat in the last 3 minutes while working, else in the last 15. */
function isOnline(beat, working, now) {
  return Number.isFinite(beat) && beat > 0 && now - beat < (working ? TIMES.offlineWorking : TIMES.offlineIdle);
}

/**
 * Writes mailbox/<me>/status.json when what it says changed, or when its heartbeat is due.
 * @param {string} dir the clone's folder
 * @param {string} me the person id
 * @param {{computer: string, main?: {doing?: string}, orbs?: object[]}} status public keys only
 * @param {number} now
 * @returns {boolean} true when the file was written
 * @throws a sentence for a key that is not public, another person's folder, or no computer id
 */
function writeStatus(dir, me, status, now) {
  checkMe(me);
  const refused = refusedKeys(status);
  if (refused.length) throw new Error(`The status holds ${refused.slice(0, 3).join(', ')}, which is not public, so it was not written.`);
  const computer = str(status.computer);
  if (!COMPUTER.test(computer)) throw new Error('The status needs this computer\'s id.');
  const file = ownFile(dir, me, `mailbox/${me}/status.json`);
  const raw = readSmall(file);
  const old = isStatusFile(raw, me) ? raw : null;
  if (!canWrite(old, me, computer, now)) return false;
  const body = { main: { doing: plainText(isObj(status.main) ? status.main.doing : '', LIMITS.doing) }, orbs: list(status.orbs).map(cleanOrb).filter(Boolean).slice(0, LIMITS.orbs) };
  const same = Boolean(old) && old.computer === computer && JSON.stringify({ main: old.main, orbs: old.orbs }) === JSON.stringify(body);
  if (same && !beatDue(old, now)) return false;
  atomic.writeJsonAtomic(file, { v: 1, person: me, computer, seq: (old ? count(old.seq) : 0) + 1, at: same ? old.at : now, beat: now, ...body });
  return true;
}

// ---------- messages, answers and pooled accounts ----------

/** A new message id: the person, the time and a little chance. */
function newId(me, now = Date.now(), rand = crypto.randomBytes) {
  checkMe(me);
  return `${me}-${Math.floor(now).toString(36)}-${rand(3).toString('hex')}`;
}

function messageProblem(msg) {
  if (!MSG_ID.test(msg.id)) return 'A message needs an id of lowercase letters, digits and dashes.';
  if (!PERSON.test(msg.from) || !PERSON.test(msg.to) || msg.from === msg.to) return 'A message needs a sender and another person to send it to.';
  if (!KINDS.includes(msg.kind)) return 'That kind of message is not known.';
  if (msg.orb ? !paths.isOrbId(msg.orb) : msg.kind !== 'reply') return 'A message names the orb it is about with a valid orb id.';
  if (msg.orbName.length > LIMITS.name || msg.text.length > LIMITS.text) return 'The orb name holds at most 80 characters and the words at most 600.';
  if (CONTROL.test(msg.orbName) || CONTROL.test(msg.text)) return 'A message holds no line breaks, control or direction characters.';
  if (msg.kind === 'suggestion' && !msg.text) return 'A suggestion needs its words.';
  if ((msg.re && !MSG_ID.test(msg.re)) || (msg.answer && !ANSWERS.includes(msg.answer))) return 'The answer must be yes, no or reworded, to a valid message id.';
  if (msg.kind === 'reply' && (!msg.re || !msg.answer)) return 'A reply names the message it answers and the answer.';
  return Number.isFinite(msg.at) && msg.at >= 0 ? '' : 'A message needs the time it was written.';
}

/**
 * A message checked against formats.md: {v, id, from, to, kind, orb, orbName, text<=600, re, answer, at}, one line each.
 * A hidden character is refused when a message is written (writeOut), but a message read with one still passes here,
 * so the receiver's computer can answer it No and the sender is told.
 * @param {object} m
 * @returns {{ok: true, msg: object}|{ok: false, why: string}}
 */
function checkMessage(m) {
  if (!isObj(m) || m.v !== 1) return no('A message must be version 1.');
  const msg = { v: 1, id: str(m.id), from: str(m.from), to: str(m.to), kind: str(m.kind), orb: str(m.orb), orbName: str(m.orbName).trim(), text: str(m.text).trim(), re: str(m.re), answer: str(m.answer), at: m.at };
  const problem = messageProblem(msg);
  return problem ? no(problem) : { ok: true, msg };
}

/**
 * Writes a message as mailbox/<me>/out/<id>.json. A message is never changed once written.
 * @returns {object} the message as written
 * @throws a sentence for a message that is not valid, holds a hidden character, is not from me, or was written before
 */
function writeOut(dir, me, msg) {
  checkMe(me);
  const r = checkMessage(msg);
  if (!r.ok) throw new Error(r.why);
  if (hasHidden(r.msg.text) || hasHidden(r.msg.orbName)) throw new Error('A message holds only characters that can be seen, so a teammate gets exactly the words shown.');
  if (r.msg.from !== me) throw new Error(`A message from ${r.msg.from} cannot be written as ${me}.`);
  const file = ownFile(dir, me, `mailbox/${me}/out/${r.msg.id}.json`);
  if (fs.existsSync(file)) throw new Error('A message with that id was written before, and a message is never changed.');
  atomic.writeJsonAtomic(file, r.msg);
  return r.msg;
}

function readMessages(folder, person) {
  let names = [];
  try { names = fs.readdirSync(folder).filter(n => /^[a-z0-9][a-z0-9-]{5,79}\.json$/.test(n)).sort().slice(0, LIMITS.messages); } catch { return []; }
  return names.map(n => [n, checkMessage(readSmall(path.join(folder, n)))]).filter(([n, r]) => r.ok && r.msg.from === person && `${r.msg.id}.json` === n).map(([, r]) => r.msg);
}

const readAcks = file => {
  const raw = readSmall(file);
  const acks = isObj(raw) && raw.v === 1 ? list(raw.acks) : [];
  return acks.filter(a => isObj(a) && MSG_ID.test(str(a.id)) && ANSWERS.includes(a.answer) && Number.isFinite(a.at)).map(a => ({ id: a.id, answer: a.answer, at: a.at })).slice(-LIMITS.acks);
};

function poolItem(a) {
  if (!isObj(a)) throw new Error('A pooled account must be a group of fields.');
  const extra = Object.keys(a).filter(k => !POOL_KEYS.includes(k));
  if (extra.length) throw new Error(`A pooled account holds ${extra.map(shown).join(', ')}, which is not public, so the list was not written.`);
  const label = safeText(a.label, LIMITS.label);
  if (!POOL_ID.test(str(a.id)) || !label || !PROVIDER.test(str(a.provider))) throw new Error('A pooled account needs an id, a plain label and a provider.');
  return { id: a.id, label, provider: a.provider };
}

const readPooled = file => {
  const raw = readSmall(file);
  if (!isObj(raw) || raw.v !== 1) return [];
  return list(raw.pooled).slice(0, LIMITS.pooled).flatMap(a => { try { return [poolItem(a)]; } catch { return []; } });
};

/**
 * Writes mailbox/<me>/accounts.json: the accounts this person pools, as {id, label, provider} only.
 * @returns {boolean} true when the file changed
 * @throws a sentence for a key that is not public
 */
function writePooled(dir, me, pooled) {
  checkMe(me);
  const items = list(pooled).slice(0, LIMITS.pooled).map(poolItem);
  const file = ownFile(dir, me, `mailbox/${me}/accounts.json`);
  const next = { v: 1, pooled: items };
  if (JSON.stringify(readSmall(file)) === JSON.stringify(next)) return false;
  atomic.writeJsonAtomic(file, next);
  return true;
}

function readPeer(root, person, me, now) {
  const folder = path.join(root, person);
  const raw = readSmall(path.join(folder, 'status.json'));
  const status = isStatusFile(raw, person) ? raw : null;
  const orbs = status ? status.orbs.slice(0, LIMITS.orbs).map(cleanOrb).filter(Boolean) : [];
  const working = isWorking(orbs);
  const beat = status ? lastWrite(status) : 0;
  return {
    person, computer: status ? status.computer : '', seq: status ? count(status.seq) : 0, at: status ? count(status.at) : 0, beat, working,
    online: Boolean(status) && isOnline(beat, working, now), main: { doing: status && isObj(status.main) ? plainText(status.main.doing, LIMITS.doing) : '' },
    orbs, out: readMessages(path.join(folder, 'out'), person).filter(m => m.to === me),
    acks: readAcks(path.join(folder, 'acks.json')), pooled: readPooled(path.join(folder, 'accounts.json')),
  };
}

/**
 * Everyone else's mailbox folder, checked: status and online, the messages sent to me, their answers and pools.
 * @param {string} dir the clone's folder
 * @param {string} me
 * @param {number} now
 * @returns {object[]} one entry per teammate, by person id
 */
function readPeers(dir, me, now) {
  checkMe(me);
  const root = path.join(dir, 'mailbox');
  let names = [];
  try { names = fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; }
  return names.filter(n => PERSON.test(n) && n !== me).sort().map(person => readPeer(root, person, me, now));
}

/** The ids of the messages this person has answered, from mailbox/<me>/acks.json. */
function answered(dir, me) {
  checkMe(me);
  return new Set(readAcks(ownFile(dir, me, `mailbox/${me}/acks.json`)).map(a => a.id));
}

/** A message to me with that id in someone else's out folder, or null. */
function findMessage(dir, me, id) {
  const found = readPeers(dir, me, 0).flatMap(p => p.out).find(m => m.id === id);
  return found || null;
}

/**
 * Answers a message sent to me: adds {id, answer, at} to mailbox/<me>/acks.json (the last 200 are kept). A reworded
 * answer with words also sends the sender a reply carrying them, in plain words only.
 * @returns {{acked: boolean, reply: object|null}} acked is false when it was answered before
 */
function ack(dir, me, id, answer, text = '', now = Date.now()) {
  checkMe(me);
  if (!MSG_ID.test(str(id)) || !ANSWERS.includes(answer)) throw new Error('An answer needs the message id and yes, no or reworded.');
  const file = ownFile(dir, me, `mailbox/${me}/acks.json`);
  const acks = readAcks(file);
  if (acks.some(a => a.id === id)) return { acked: false, reply: null };
  atomic.writeJsonAtomic(file, { v: 1, acks: [...acks, { id, answer, at: now }].slice(-LIMITS.acks) });
  const original = answer === 'reworded' ? findMessage(dir, me, id) : null;
  const words = plainText(str(text), LIMITS.text);
  if (!original || original.kind !== 'suggestion') return { acked: true, reply: null };
  const orbName = hasHidden(original.orbName) ? '' : original.orbName;
  const reply = writeOut(dir, me, { v: 1, id: newId(me, now), from: me, to: original.from, kind: 'reply', orb: original.orb, orbName, text: words, re: id, answer, at: now });
  return { acked: true, reply };
}

/**
 * Deletes each of my messages its receiver has answered, and gives them with the answer.
 * @param {string} dir
 * @param {string} me
 * @param {object[]|Map<string, object[]>} peerAcks readPeers' list, or each person's acks by id
 * @returns {object[]} the messages that were answered, each with answer and answeredAt
 */
function sweep(dir, me, peerAcks) {
  checkMe(me);
  const byPerson = peerAcks instanceof Map ? peerAcks : new Map(list(peerAcks).filter(isObj).map(p => [p.person, list(p.acks)]));
  const folder = ownFile(dir, me, `mailbox/${me}/out/x.json`);
  return readMessages(path.dirname(folder), me).flatMap(m => {
    const a = (byPerson.get(m.to) || []).find(x => isObj(x) && x.id === m.id && ANSWERS.includes(x.answer));
    if (!a) return [];
    fs.rmSync(ownFile(dir, me, `mailbox/${me}/out/${m.id}.json`), { force: true });
    return [{ ...m, answer: a.answer, answeredAt: count(a.at) }];
  });
}

module.exports = {
  writeStatus, writeOut, writePooled, readPeers, ack, sweep, canWrite,
  isOwn, ownFile, cleanOrb, checkMessage, refusedKeys, newId, answered, findMessage, beatDue, isOnline, hasHidden, plainText,
  PERSON, KINDS, ANSWERS, LIMITS, TIMES, HIDDEN,
};
