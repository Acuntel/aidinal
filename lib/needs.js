'use strict';
// The Needs you list (formats.md "Needs you list on disk"): add without doubles, act on a line, leave
// rules per kind, saved to needs.json through a temp file and a rename. Main process only; other code
// adds lines through ctx.notice. A line's data never leaves the computer.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KINDS = Object.freeze(['finished', 'question', 'keys', 'failed', 'suggestion', 'overlap', 'model', 'account', 'notice']);
const BUTTONS = Object.freeze(['open-mock', 'open-orb', 'answer', 'yes', 'no', 'reword', 'see-orb', 'suggest', 'go-ahead', 'switch-account', 'wait', 'dismiss']);
// These four leave when acted on or at their orb's next prompt; the rest only through a button.
const ORB_KINDS = Object.freeze(['finished', 'question', 'keys', 'failed']);
// Buttons that only look: a line of the other kinds stays after them.
const LOOK_ONLY = Object.freeze(['see-orb', 'open-mock', 'open-orb']);
const NEEDS_WORDS = Object.freeze(['answer', 'reword']);
const DEFAULT_BUTTONS = Object.freeze({
  finished: ['open-orb'], question: ['answer'], keys: ['open-orb'], failed: ['open-orb'], suggestion: ['yes', 'no', 'reword'],
  overlap: ['see-orb', 'suggest', 'go-ahead'], model: ['yes', 'no'], account: ['switch-account', 'wait'], notice: ['dismiss'],
});
const ANSWERED_BY = Object.freeze(['post', 'fail', 'denied']);
const MAX_LINES = 200;
const MAX_BUTTONS = 3;
const TEXT_MAX = 140;
const DETAIL_MAX = 600;
const OPTION_MAX = 60;
const OPTIONS_MAX = 10;
const NAME_MAX = 80;
const DEDUPE_MAX = 200;
const DATA_MAX = 64 * 1024;
const WORDS_MAX = 4000;
const COLOR = /^#[0-9a-f]{6}$/i;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const no = why => ({ ok: false, why });

// A capital letter or a digit to start, a period or question mark to end.
const isFullSentence = text => /^["'(]?[A-Z0-9]/.test(text) && /[.?]["')]?$/.test(text);

function buttonsFor(line, options) {
  const given = Array.isArray(line.buttons) ? line.buttons : null;
  if (given && given.some(b => !BUTTONS.includes(b))) return { why: 'A button on this line is not known.' };
  if (given && given.length > MAX_BUTTONS) return { why: 'A line has at most three buttons.' };
  const picker = line.kind === 'question' && options.length > 0;
  if (picker && given && given.some(b => b !== 'open-orb')) return { why: 'A picker question offers only Open orb, and shows its options read-only.' };
  if (given && given.length) return { list: [...new Set(given)] };
  if (picker) return { list: ['open-orb'] };
  if (line.kind === 'finished' && isObj(line.data) && line.data.mock) return { list: ['open-mock'] };
  return { list: [...DEFAULT_BUTTONS[line.kind]] };
}

function checkFields(line, text, detail) {
  if (!KINDS.includes(line.kind)) return 'That kind of line is not known.';
  if (!text) return 'A line needs its text.';
  if (text.length > TEXT_MAX) return 'The text is longer than 140 characters.';
  if (!isFullSentence(text)) return 'The text must be a full sentence.';
  if (detail.length > DETAIL_MAX) return 'The detail is longer than 600 characters.';
  if (ORB_KINDS.includes(line.kind) && !str(line.orb)) return 'This kind of line needs its orb.';
  if (line.fromColor !== undefined && line.fromColor !== '' && !COLOR.test(str(line.fromColor))) return 'The color must look like #8ccbff.';
  if (line.data !== undefined && !isObj(line.data)) return 'The data must be an object.';
  return '';
}

// The data is kept as plain JSON apart from the caller's object, the way it reads back from disk.
function plainData(data) {
  if (data === undefined) return {};
  try {
    const json = JSON.stringify(data);
    const copy = typeof json === 'string' && json.length <= DATA_MAX ? JSON.parse(json) : null;
    return isObj(copy) ? copy : null;
  } catch {
    return null;
  }
}

// Checks a line and returns it in its saved shape, or why it was refused.
function validateLine(line) {
  if (!isObj(line)) return no('A line must be an object.');
  const text = str(line.text).trim();
  const detail = str(line.detail).trim();
  const problem = checkFields(line, text, detail);
  if (problem) return no(problem);
  const data = plainData(line.data);
  if (!data) return no('The data must be plain JSON of 64 KB or less.');
  const options = (Array.isArray(line.options) ? line.options : []).filter(o => str(o).trim()).map(o => o.trim().slice(0, OPTION_MAX)).slice(0, OPTIONS_MAX);
  const buttons = buttonsFor(line, options);
  if (buttons.why) return no(buttons.why);
  return {
    ok: true,
    line: {
      id: str(line.id), kind: line.kind, orb: str(line.orb), orbName: str(line.orbName).trim().slice(0, NAME_MAX), from: str(line.from),
      fromColor: str(line.fromColor), text, detail, options, buttons: buttons.list, data,
      dedupe: str(line.dedupe).slice(0, DEDUPE_MAX), at: Number.isFinite(line.at) ? line.at : 0,
    },
  };
}

const keyOf = l => l.dedupe || `${l.kind}|${l.orb}|${l.text}`;
// Kept data is plain JSON by now, so a JSON round trip is a full copy.
const copyOf = l => ({ ...l, options: [...l.options], buttons: [...l.buttons], data: JSON.parse(JSON.stringify(l.data)) });

function load(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  if (!isObj(raw) || !Array.isArray(raw.lines)) return [];
  return raw.lines.filter(l => isObj(l) && str(l.id)).map(validateLine).filter(r => r.ok).map(r => r.line).slice(-MAX_LINES);
}

function save(file, lines) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, lines }));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    removeTemp(tmp);
    return false;
  }
}

// A failed save may leave its temp file behind; when the folder itself is missing there is nothing to remove.
function removeTemp(tmp) {
  try {
    fs.rmSync(tmp, { force: true });
  } catch {
    // Nothing was written, so there is nothing to clean up.
  }
}

function leavesAt(line, event) {
  if (event.e === 'prompt') return ORB_KINDS.includes(line.kind);
  const toolId = str(line.data.toolId);
  return Boolean(toolId) && toolId === str(event.id) && ANSWERED_BY.includes(event.e);
}

// A line with the same dedupe key replaces the earlier one where it was and keeps its id.
function placeLine(lines, line, makeId, at) {
  const existing = lines.find(l => keyOf(l) === keyOf(line));
  const fresh = { ...line, id: existing ? existing.id : str(makeId()), at };
  return { fresh, dup: Boolean(existing), next: existing ? lines.map(l => (l.id === existing.id ? fresh : l)) : [...lines, fresh] };
}

// The line a button acts on and whether it leaves, or why the button cannot act.
function checkAct(lines, id, button, text) {
  const line = lines.find(l => l.id === id);
  if (!line) return no('That line is no longer in the list.');
  if (!BUTTONS.includes(button) || (button !== 'dismiss' && !line.buttons.includes(button))) return no('That button is not on this line.');
  const words = str(text).trim();
  if (NEEDS_WORDS.includes(button) && !words) return no('Type the words first.');
  if (words.length > WORDS_MAX) return no('The words are too long to send.');
  return { ok: true, line, words, left: ORB_KINDS.includes(line.kind) || !LOOK_ONLY.includes(button) };
}

// opts: {file, now, newId}. Listeners get (list, {saved}) after every change.
function createStore(opts) {
  const o = isObj(opts) ? opts : {};
  if (!str(o.file)) throw new Error('createStore needs the file to keep the list in.');
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const newId = typeof o.newId === 'function' ? o.newId : () => crypto.randomBytes(6).toString('hex');
  const listeners = new Set();
  let lines = load(o.file);

  const list = () => lines.map(copyOf);
  function commit(next) {
    lines = next.slice(-MAX_LINES);
    const saved = save(o.file, lines);
    for (const fn of [...listeners]) fn(list(), { saved });
    return saved;
  }

  function add(line) {
    const r = validateLine(line);
    if (!r.ok) return r;
    const placed = placeLine(lines, r.line, newId, now());
    const saved = commit(placed.next);
    return { ok: true, line: copyOf(placed.fresh), dup: placed.dup, saved };
  }

  function act(id, button, text) {
    const c = checkAct(lines, id, button, text);
    if (!c.ok) return c;
    const saved = c.left ? commit(lines.filter(l => l.id !== id)) : true;
    return { ok: true, line: copyOf(c.line), left: c.left, button, text: c.words, saved };
  }

  // An orb's event: a prompt clears its finished, question, keys and failed lines; an answered picker leaves.
  function resolveFor(orbId, event) {
    if (!str(orbId) || !isObj(event)) return [];
    const gone = lines.filter(l => l.orb === orbId && leavesAt(l, event)).map(l => l.id);
    if (gone.length) commit(lines.filter(l => !gone.includes(l.id)));
    return gone;
  }

  function on(fn) {
    if (typeof fn !== 'function') throw new TypeError('on needs a function to call when the list changes.');
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return { list, add, act, resolveFor, on };
}

module.exports = { createStore, validateLine, isFullSentence, KINDS, BUTTONS, MAX_LINES };
