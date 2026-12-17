'use strict';
// claude.ai artifact links (a page an orb made for the person to review): https://claude.ai/artifact/<id>,
// https://claude.ai/public/artifacts/<id> and https://claude.site/artifacts/<id>, where an id is a UUID or a 22
// character short id. Found in an answer's words or in a terminal's raw output (colour codes, cursor moves, OSC 8
// hyperlinks, a link split across chunks or wrapped over lines by a narrow grid), each written one way, each told once.
// Only a whole id of a known shape makes a link, so a link cut short never becomes one. Also: the web links of an
// answer for the phone's buttons, sparing artifact links from the secret checks (a UUID reads as a key to looksSecret),
// the seen list kept on disk so a repaint, a resize or a resumed session never tells the same link twice, the Needs you
// line a new link makes, and startWatch, which a part calls to hear every orb's terminal and the main orb's. Pure but
// for createSeen, which reads and writes its one file, and startWatch.
const path = require('path');
const atomic = require('./atomic');
const { looksSecret } = require('./redact');
const needsLib = require('./needs');

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SHORT_ID = '[A-Za-z0-9]{22}';
const BODY = `https?://(?:www\\.)?(claude\\.ai|claude\\.site)/(artifact|artifacts|public/artifacts)/(${UUID}|${SHORT_ID})(?![A-Za-z0-9_-])`;
const ONE = new RegExp(`^${BODY}/?(?:[?#]\\S*)?$`, 'i');
const IS_UUID = new RegExp(`^${UUID}$`, 'i');
const findAll = () => new RegExp(`(?<![A-Za-z0-9_./-])${BODY}`, 'gi');
const WEB = /https?:\/\/[^\s"'`<>]+/gi;
const LINKS_MAX = 8;                 // web links kept from one answer, as the phone draws at most
const LINK_MAX = 400;                // characters in one link the phone may be given
const LINE_MAX = 4096;               // characters kept of a terminal line still being written
const HELD_MAX = 2048;               // characters of an escape code still being written
const TAIL_MAX = 200;                // characters of a link's start carried to the next line
const SEEN_MAX = 500;                // links remembered on disk
const NAME_MAX = 60;
const SPARED = 'claude-page';
const SEEN_FILE = 'artifacts.json';
const RETRY_MS = 5000;               // how often the main orb's terminal is asked for until it has one
const SCAN_MS = 250;                 // a terminal's output is scanned at most this often
const SCAN_MAX = 64 * 1024;          // and only its newest this many characters, so a repaint storm costs one small scan
const LINKISH = /claude|https?:/i;   // text without this, carried into nothing that has it, cannot hold a link
const MAIN = 'main';
const START_WORD = 'https://';
// Escape codes: OSC 8 hyperlinks (their address kept), any other OSC, CSI (a cursor move up, down or to a place is a
// line break, a step right is a space, an erase, colour and modes are nothing), then any other escape.
const OSC8 = /\u001b\]8;[^;\u0007\u001b\r\n]*;([^\u0007\u001b\r\n]*)(?:\u0007|\u001b\\)/g;
const OSC = /\u001b\][^\u0007\u001b\r\n]*(?:\u0007|\u001b\\)?/g;
const CSI = /\u001b\[[0-?]*[ -/]*([@-~])/g;
const OTHER_ESC = /\u001b[@-Z\\^_]?/g;
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;
const HELD = /\u001b(?:\[[0-?]*[ -/]*|\][^\u0007\u001b\r\n]*\u001b?)?$/;
const BREAKS = 'ABEFGHdf';
const LEAD = /^[ \t\u2502\u2503\u23bf|>]*/;   // indent and the borders Claude Code draws before a line

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function written(host, kind, id) {
  return `https://${host.toLowerCase()}/${kind.toLowerCase()}/${IS_UUID.test(id) ? id.toLowerCase() : id}`;
}

/**
 * The artifact link a string is, written one way (https, no www, lower case but a short id, no query or fragment), or
 * '' when it is not one whole artifact link.
 * @param {*} s
 * @returns {string}
 */
function artifactLink(s) {
  const m = ONE.exec(str(s).trim());
  return m ? written(m[1], m[2], m[3]) : '';
}

/**
 * Whether a string is one artifact link.
 * @param {*} s
 * @returns {boolean}
 */
const isArtifactLink = s => artifactLink(s) !== '';

/**
 * The artifact links in a text, each once, in the order they first appear.
 * @param {*} text
 * @returns {string[]}
 */
function findArtifactLinks(text) {
  const out = [];
  for (const m of str(text).matchAll(findAll())) {
    const link = written(m[1], m[2], m[3]);
    if (!out.includes(link)) out.push(link);
  }
  return out;
}

/**
 * Where each whole artifact link stands in a text, as [from, to) pairs, for the terminal's masker (lib/term-mask.js).
 * @param {*} text
 * @returns {Array<[number, number]>}
 */
const artifactSpans = text => [...str(text).matchAll(findAll())].map(m => [m.index, m.index + m[0].length]);

/**
 * The text with each whole artifact link in a harmless word's place, for the secret checks only: a UUID reads as a key
 * to looksSecret. A query after a link, and anything else, is still judged.
 * @param {*} text
 * @returns {string}
 */
const spareArtifacts = text => str(text).replace(findAll(), SPARED);

/**
 * looksSecret, with whole artifact links spared.
 * @param {*} text
 * @returns {boolean}
 */
const looksSecretBut = text => looksSecret(spareArtifacts(text));

// A link's end: marks that close a sentence, and a closing bracket the link never opened.
function trimmed(link) {
  const t = link.replace(/[.,;:!?'"]+$/, '');
  return t.endsWith(')') && !t.includes('(') ? trimmed(t.slice(0, -1)) : t;
}
const parses = s => { try { return Boolean(new URL(s).host); } catch { return false; } };

/**
 * The web links in an answer, each once, at most max: an artifact link written one way, any other http or https link
 * as written without the marks that end its sentence. A link over 400 characters stays out.
 * @param {*} text
 * @param {number} [max]
 * @returns {string[]}
 */
function webLinksIn(text, max = LINKS_MAX) {
  const out = [];
  for (const m of str(text).matchAll(WEB)) {
    const raw = trimmed(m[0]);
    const link = artifactLink(raw) || raw;
    if (link.length <= LINK_MAX && parses(link) && !out.includes(link)) out.push(link);
  }
  return out.slice(0, max);
}

// ---------- the terminal: raw output, piece by piece ----------

// Raw output as plain lines, and the addresses its OSC 8 hyperlinks hold.
function plainOf(raw) {
  const hyper = [...raw.matchAll(OSC8)].map(m => m[1]);
  const text = raw.replace(OSC, '').replace(CSI, (all, end) => (BREAKS.includes(end) ? '\n' : end === 'C' ? ' ' : ''))
    .replace(OTHER_ESC, '').replace(/\r\n?/g, '\n').replace(CONTROLS, '');
  return { text, hyper };
}

const startsLink = tok => /^https?:/i.test(tok) || (tok.length >= 4 && START_WORD.startsWith(tok.toLowerCase()));

// A wrapped link: the start the line before ended on, and this line's first word. A line that is only that word may
// be the middle of a link wrapped over three lines, so the start grows by it.
function joinWrapped(st, body, tell) {
  const tok = /^\S+/.exec(body);
  const joined = st.tail && tok ? st.tail + tok[0] : '';
  st.tail = '';
  if (!joined) return false;
  const got = findArtifactLinks(joined);
  got.forEach(tell);
  if (got.length || body.trim() !== tok[0] || joined.length > TAIL_MAX) return false;
  st.tail = joined;
  return true;
}

// A blank line (an erased one, a repaint's start) neither ends nor joins a wrapped link.
function scanLine(st, line, tell) {
  const body = line.replace(LEAD, '');
  if (!body.trim()) return;
  const grew = joinWrapped(st, body, tell);
  findArtifactLinks(line).forEach(tell);
  if (grew) return;
  const last = /(\S+)\s*$/.exec(body);
  st.tail = last && last[1].length <= TAIL_MAX && startsLink(last[1]) && !findArtifactLinks(last[1]).length ? last[1] : '';
}

/**
 * A scanner for one terminal's raw output: push each piece as it comes; onLink hears each artifact link once, when the
 * line it is on ends (or at flush). Escape codes split across pieces are held until whole; a line with no end is kept
 * to its last 4,096 characters.
 * @param {{onLink: (link: string) => void, max?: number}} opts max: links remembered, so a repaint tells none again
 * @returns {{push: (piece: string) => void, flush: () => void}}
 */
function createScanner(opts) {
  const o = isObj(opts) ? opts : {};
  if (typeof o.onLink !== 'function') throw new TypeError('The artifact scanner needs a function to call with each link.');
  const max = Number.isInteger(o.max) && o.max > 0 ? o.max : SEEN_MAX;
  const st = { held: '', pending: '', tail: '', told: new Set() };
  function tell(link) {
    if (st.told.has(link)) return;
    st.told.add(link);
    if (st.told.size > max) st.told.delete(st.told.values().next().value);
    try { o.onLink(link); } catch { /* one listener's trouble never stops the terminal */ }
  }
  function push(piece) {
    const raw = st.held + str(piece);
    // Only the tail can hold an escape code still being written, so only the tail is looked at.
    const from = Math.max(0, raw.length - HELD_MAX);
    const cut = HELD.exec(raw.slice(from));
    const at = cut ? from + cut.index : raw.length;
    st.held = raw.slice(at);
    const { text, hyper } = plainOf(raw.slice(0, at));
    hyper.map(artifactLink).filter(Boolean).forEach(tell);
    const lines = (st.pending + text).split('\n');
    st.pending = lines.pop().slice(-LINE_MAX);
    lines.forEach(line => scanLine(st, line, tell));
  }
  function flush() {
    const line = st.pending;
    st.pending = '';
    if (line) scanLine(st, line, tell);
    st.tail = '';
  }
  // Text that cannot hold a link or join one carried from before: it need not be scanned.
  const quiet = text => !LINKISH.test(str(text)) && !st.tail && !st.held && !LINKISH.test(st.pending);
  // A quiet text left unscanned: only its last line, which the next text may go on, is kept.
  function skip(text) {
    const t = str(text), end = Math.max(t.lastIndexOf('\n'), t.lastIndexOf('\r'));
    const last = plainOf(t.slice(end + 1).slice(-HELD_MAX)).text;
    st.pending = (end >= 0 ? last : st.pending + last).slice(-LINE_MAX);
  }
  // Output was left out (the old part of a storm): nothing carried joins what comes next.
  function reset() { st.held = ''; st.pending = ''; st.tail = ''; }
  return { push, flush, quiet, skip, reset };
}

// ---------- the links already told, kept on disk ----------

/**
 * The artifact links already given a Needs you line, kept in a file (at most max, newest kept), so a link drawn again
 * never makes a second line. A file that cannot be read starts empty; one that cannot be written still remembers for
 * this run.
 * @param {{file: string, max?: number}} opts
 * @returns {{has: (link: string) => boolean, add: (link: string) => boolean}} add: true when the link is new
 */
function createSeen(opts) {
  const o = isObj(opts) ? opts : {};
  if (!str(o.file)) throw new Error('The seen list needs the file to keep its links in.');
  const max = Number.isInteger(o.max) && o.max > 0 ? o.max : SEEN_MAX;
  const read = atomic.readJson(o.file, null);
  let links = (isObj(read) && Array.isArray(read.seen) ? read.seen : []).filter(l => typeof l === 'string' && l).slice(-max);
  const has = link => links.includes(str(link));
  function add(link) {
    const l = str(link);
    if (!l || has(l)) return false;
    links = [...links, l].slice(-max);
    try { atomic.writeJsonAtomic(o.file, { v: 1, seen: links }); } catch { /* kept in memory for this run */ }
    return true;
  }
  return { has, add };
}

// ---------- the Needs you line ----------

function nameOf(orb, orbName) {
  if (orb === 'main') return 'The main orb';
  const first = str(orbName).split(':')[0].trim().slice(0, NAME_MAX).trim();
  const name = first ? first[0].toUpperCase() + first.slice(1) : '';
  return name && !needsLib.HIDDEN.test(name) && needsLib.isFullSentence(`${name} made it.`) ? name : 'An orb';
}

/**
 * The Needs you line a new artifact link makes, with Open and Done, the link kept in its data and its host shown as its
 * detail, one line for one link however often it comes. A link in the orb's own answer says "<orb> made a page for you
 * to review."; one only seen in raw terminal output, which anything the orb read or ran may have printed, claims no
 * more than "<orb> shared a claude.ai page." null for any other link.
 * @param {{orb: string, orbName: string, link: string, from?: 'answer'|'terminal'}} o orb: the orb's id, or 'main' for
 *   the main orb; from: where the link was found (terminal when not said)
 * @returns {object|null}
 */
function lineFor(o) {
  const x = isObj(o) ? o : {};
  const link = artifactLink(x.link);
  if (!link) return null;
  const orb = str(x.orb), host = link.split('/')[2], name = nameOf(orb, x.orbName);
  return {
    kind: 'artifact', orb, orbName: needsLib.cutText(str(x.orbName).trim(), NAME_MAX * 2),
    text: x.from === 'answer' ? `${name} made a page for you to review.` : `${name} shared a ${host} page.`,
    detail: `It opens on ${host}.`, buttons: ['open-link', 'dismiss'], data: { link }, dedupe: `artifact|${link}`,
  };
}

// ---------- the watch: every orb's terminal and the main orb's, into Needs you ----------

const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

// Whether the Needs you list still holds the line of a link (not yet cleared with Done).
function listed(ctx, link) {
  try { return ctx.needs.list().some(l => isObj(l) && l.dedupe === `artifact|${link}`); } catch { return false; }
}

// One Needs you line for a link no line was made for yet; the link is seen once the list took the line. The orb's own
// answer is preferred: a link its terminal showed first (terminal, this run) is told again in the answer's words when
// the answer gives it too and its line is still in the list, which puts the new line in the old one's place.
function tellNeeds(ctx, st, o) {
  const upgrade = o.from === 'answer' && st.terminal.has(o.link) && listed(ctx, o.link);
  if (o.from === 'answer') st.terminal.delete(o.link);
  if (st.seen.has(o.link) && !upgrade) return;
  const needs = isObj(ctx.needs) && typeof ctx.needs.add === 'function' ? ctx.needs : null;
  let r = null;
  try { r = needs ? needs.add(lineFor(o)) : { ok: false, why: 'The Needs you list is not ready yet.' }; } catch (e) { r = { ok: false, why: why(e) }; }
  if (isObj(r) && r.ok) {
    st.seen.add(o.link);
    if (o.from !== 'answer') st.terminal.add(o.link);
    return;
  }
  const line = `Covort could not tell you of a page an orb made in the Needs you list (${why(isObj(r) ? r.why : 'no answer')}).`;
  if (Array.isArray(ctx.problems) && !ctx.problems.includes(line)) ctx.problems.push(line);
}

// One terminal's output, scanned at most once each SCAN_MS and only its newest SCAN_MAX characters (after a line break,
// so the scan starts on a whole line), so a repaint storm costs one small scan; quiet output is not scanned at all.
function createBatch(scanner, d, onScan) {
  let parts = [], size = 0, timer = 0, dropped = false;
  function run() {
    timer = 0;
    let text = parts.join('');
    parts = []; size = 0;
    if (text.length > SCAN_MAX) { text = text.slice(-SCAN_MAX); dropped = true; }
    if (dropped) { text = text.slice(text.search(/[\r\n]/) + 1); scanner.reset(); dropped = false; }
    if (!text) return;
    if (scanner.quiet(text)) { scanner.skip(text); return; }
    onScan(text.length);
    scanner.push(text);
  }
  function add(piece) {
    const p = str(piece);
    if (!p) return;
    parts.push(p); size += p.length;
    if (size > 2 * SCAN_MAX) { parts = [parts.join('').slice(-SCAN_MAX)]; size = SCAN_MAX; dropped = true; }
    if (!timer) timer = d.setTimeout(run, SCAN_MS);
  }
  function stop() { if (timer) d.clearTimeout(timer); timer = 0; }
  return { add, flush: () => { stop(); run(); scanner.flush(); }, stop };
}

// The main orb's terminal, heard once it has one: asked now and every RETRY_MS until then.
function hearMain(ctx, d, scanner) {
  const st = { off: null, timer: 0 };
  const tapNow = () => { try { return isObj(ctx.hub) && typeof ctx.hub.termTap === 'function' ? ctx.hub.termTap() : null; } catch { return null; } };
  function tryTap() {
    const tap = tapNow();
    if (!isObj(tap) || typeof tap.on !== 'function') return false;
    try { st.off = tap.on('data', piece => scanner.add(piece)); } catch { return false; }
    if (st.timer) { d.clearInterval(st.timer); st.timer = 0; }
    return true;
  }
  if (!tryTap()) st.timer = d.setInterval(tryTap, RETRY_MS);
  return () => {
    if (st.timer) d.clearInterval(st.timer);
    if (typeof st.off === 'function') st.off();
    scanner.stop();
  };
}

// The artifact links of an orb's answers the board keeps (lib/board.js answers), each answer read once: the clean
// words of a reply, so a link the terminal drew wrapped in a narrow grid is found here too.
function answersReader(ctx, tellFor) {
  const readTo = new Map();
  return rec => {
    const key = isObj(rec) ? str(rec.key) : '';
    if (!key) return;
    let b = null;
    try { b = isObj(ctx.board) && typeof ctx.board.read === 'function' ? ctx.board.read() : null; } catch { return; }
    const entry = isObj(b) && isObj(b.orbs) && isObj(b.orbs[key]) ? b.orbs[key] : {};
    const after = readTo.get(key) || 0;
    const fresh = (Array.isArray(entry.answers) ? entry.answers : []).filter(a => isObj(a) && Number.isFinite(a.at) && a.at > after);
    if (!fresh.length) return;
    readTo.set(key, Math.max(...fresh.map(a => a.at)));
    fresh.flatMap(a => (Array.isArray(a.links) ? a.links : [])).map(artifactLink).filter(Boolean).forEach(tellFor(rec, 'answer'));
  };
}

/**
 * Hears each open orb's terminal (ctx.bus term-data, scanned at most every SCAN_MS, at once at term-exit, dropped at
 * orb-closed), the main orb's (ctx.hub.termTap()) and each orb's answers on the board at its next status (ctx.board),
 * and adds one Needs you line (ctx.needs) for each artifact link none was made for yet, kept in
 * <dataDir>/artifacts.json (the app's own data folder). A part calls it at start.
 * @param {{bus: {on: Function}, dataDir: string, needs?: object, hub?: object, board?: object, problems?: string[]}} ctx
 * @param {{setInterval?: Function, clearInterval?: Function, setTimeout?: Function, clearTimeout?: Function,
 *   onScan?: (chars: number) => void}} [deps] onScan hears each scan that runs, for tests
 * @returns {{stop: () => void, scanned: () => number}} scanned: the most characters one scan read
 */
function startWatch(ctx, deps = {}) {
  if (!isObj(ctx) || !isObj(ctx.bus) || typeof ctx.bus.on !== 'function' || !path.isAbsolute(str(ctx.dataDir))) {
    throw new Error('Watching for pages orbs make needs the shell\'s bus and data folder.');
  }
  const pick = (name, fallback) => (typeof deps[name] === 'function' ? deps[name] : fallback);
  const d = { setInterval: pick('setInterval', setInterval), clearInterval: pick('clearInterval', clearInterval), setTimeout: pick('setTimeout', setTimeout),
    clearTimeout: pick('clearTimeout', clearTimeout) };
  let most = 0;
  const onScan = chars => { most = Math.max(most, chars); pick('onScan', () => {})(chars); };
  // seen: the links told, kept on disk; terminal: those told from a terminal this run, which the answer may yet tell
  const st = { seen: createSeen({ file: path.join(ctx.dataDir, SEEN_FILE) }), terminal: new Set() };
  const tellFor = (rec, from) => link => tellNeeds(ctx, st, { orb: str(rec.orbId), orbName: str(rec.name) || str(rec.boardName), link, from });
  const batches = new Map();
  const keyOf = rec => (isObj(rec) ? str(rec.key) || str(rec.orbId) : '');
  function batchFor(rec) {
    const key = keyOf(rec);
    if (!batches.has(key)) batches.set(key, createBatch(createScanner({ onLink: tellFor(rec, 'terminal') }), d, onScan));
    return batches.get(key);
  }
  const main = createBatch(createScanner({ onLink: link => tellNeeds(ctx, st, { orb: MAIN, orbName: 'Main orb', link, from: 'terminal' }) }), d, onScan);
  const offs = [
    ctx.bus.on('term-data', (rec, piece) => { if (keyOf(rec)) batchFor(rec).add(piece); }),
    ctx.bus.on('term-exit', rec => { if (batches.has(keyOf(rec))) batches.get(keyOf(rec)).flush(); }),
    ctx.bus.on('orb-closed', rec => { const b = batches.get(keyOf(rec)); if (b) b.flush(); batches.delete(keyOf(rec)); }),
    ctx.bus.on('status', answersReader(ctx, tellFor)),
    hearMain(ctx, d, main),
  ];
  return {
    stop() { offs.forEach(off => { try { off(); } catch { /* already gone */ } }); batches.forEach(b => b.stop()); batches.clear(); },
    scanned: () => most,
  };
}

module.exports = {
  artifactLink, isArtifactLink, findArtifactLinks, artifactSpans, spareArtifacts, looksSecretBut, webLinksIn, createScanner, createSeen, lineFor, startWatch,
  LINKS_MAX, LINK_MAX, LINE_MAX, SEEN_MAX, RETRY_MS, SEEN_FILE, SCAN_MS, SCAN_MAX,
};
