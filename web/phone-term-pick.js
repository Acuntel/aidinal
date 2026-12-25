// A key wait answered in the phone's terminal itself, with no keys (PY decision 3). While an orb's terminal stream says
// it waits for a key, a picker or a sign-in (web/phone-term.js), the view reads the picker from the screen's visible
// rows with pickerOf: a leading border (│ or |) and its matching trailing one are set aside, columns kept; the pointer
// row is the lowest whose first character is ❯, or (unless only the lowest is asked for, as a tap reads it) one of the
// next two ❯ rows up when its block is numbered and its ❯ is not at column 0 (a picker drawn above Claude Code's own
// prompt row, which is one choice between two rules; a ❯ at column 0 is Sam's past message); with no ❯ row giving a
// picker, > with one space and a word, for a numbered picker only, as Claude Code shows what you said as "> " with its
// wrapped lines two spaces in. A NO-BREAK SPACE (Claude Code draws one after its live prompt row's mark) is read as a
// space. Its column is P and its label starts at P+2; a choice row has only spaces before P, a space (or the pointer)
// at P and a word at P+2, a numbered one when the pointer's label is numbered; a row indented past P+2 continues the
// choice above it (a wrapped label or a description); the block stops at a blank row, a border row or any other row,
// and holds two choices at least. Its footer is the first row within three rows under it that names Esc, in either case
// (2.1.358 writes "esc"). tapOf turns a tap on a row into what to send: the Up or Down presses from the pointer's
// choice to the tapped one (then Enter), Enter on the pointer's own, Esc on the footer, nothing anywhere else. faceOf
// gives a picker's choices without its pointer, so the view can tell the picker it answered (its pointer moved by the
// arrows sent) from the next one, and sends one answer each. swipeOf says whether a touch was a swipe right, which is
// also Esc: long, level and quick, one finger, starting clear of the screen's left edge, which belongs to iOS's Back.
// hint counts the first key waits on a phone, which show one line on how to answer them. All of it is pure, so tests
// run it under Node. In a page this is window.AidinalPhoneTermPick.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermPick = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const POINTER = '\u276f';
  const QUOTE = '>';
  const BORDERS = Object.freeze(['\u2502', '|']);
  const WORD = /[\p{L}\p{N}]/u;
  const NUMBERED = /^\d+[.)]/;
  const BORDER_ROW = /^\s*(?:[\u256d\u2570]|\u2500{3,})/;   // ╭, ╰ or a run of ─
  const NAMES_ESC = /\besc\b/i;
  const FOOTER_ROWS = 3;                 // the footer is within this many rows under the block
  const LEAST_CHOICES = 2;
  const ODD = '\ufffd';                  // a cell whose character takes two code units: one column, never a word
  const NBSP = /\u00a0/g;
  const MORE_POINTERS = 2;               // pointer rows tried above the lowest, for a numbered picker only
  // A swipe right: at least this far in from the screen's left edge, this long, this many times as far sideways as up
  // or down, and quicker than this.
  const SWIPE = Object.freeze({ edge: 40, length: 64, ratio: 2, ms: 600 });
  const HINT = Object.freeze({ key: 'aidinal-phone-pick-hints', most: 3 });
  const WORDS = Object.freeze({ hint: 'Tap a choice to pick it, or swipe right to close it.' });

  const str = v => (typeof v === 'string' ? v : '');
  const isObj = v => v !== null && typeof v === 'object';
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const isBlank = s => !/\S/.test(s);
  const leadOf = s => s.search(/\S/);
  const spaces = s => /^ *$/.test(s);

  /**
   * A buffer line as a string with one character a column: an empty cell and the empty half of a wide character are
   * spaces, and a character of two code units (an emoji) one placeholder, so a column is an index.
   * @param {{length: number, getCell: (x: number) => ({getChars: () => string, getWidth: () => number}|undefined)}} line
   * @returns {string}
   */
  function rowOf(line) {
    if (!isObj(line) || typeof line.getCell !== 'function' || !isNum(line.length)) return '';
    let out = '';
    for (let x = 0; x < line.length; x += 1) {
      const c = line.getCell(x);
      const chars = c && c.getWidth() !== 0 ? str(c.getChars()) : '';
      out += !chars || chars === '\u00a0' ? ' ' : chars.length === 1 ? chars : ODD;
    }
    return out;
  }

  // A row with its leading border and the matching trailing one set aside, as spaces, so its columns stay.
  function unboxed(text) {
    const s = str(text), first = leadOf(s), last = s.trimEnd().length - 1;
    if (first < 0 || last <= first || !BORDERS.includes(s[first]) || s[last] !== s[first]) return s;
    return `${s.slice(0, first)} ${s.slice(first + 1, last)} ${s.slice(last + 1)}`;
  }

  // The column of a row's pointer, -1 for none: ❯ first on the row, or > with one space and a word.
  function pointerCol(s, mark) {
    const at = leadOf(s);
    if (at < 0 || s[at] !== mark) return -1;
    if (mark === POINTER) return at;
    return s[at + 1] === ' ' && WORD.test(s[at + 2] || '') ? at : -1;
  }

  // The pointer rows of one mark, lowest first: {row, col, mark}.
  function pointersOf(rows, mark) {
    const out = [];
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const col = pointerCol(rows[i], mark);
      if (col >= 0) out.push({ row: i, col, mark });
    }
    return out;
  }

  // What a row is to the block: 'choice', 'more' (continues the choice above) or 'stop'.
  function kindOf(rows, i, at) {
    const s = rows[i], P = at.col;
    if (isBlank(s) || BORDER_ROW.test(s)) return 'stop';
    const mark = s[P] === ' ' || (i === at.row && s[P] === at.mark);
    const label = s.slice(P + 2);
    if (spaces(s.slice(0, P)) && mark && s[P + 1] === ' ' && WORD.test(s[P + 2] || '') && (!at.numbered || NUMBERED.test(label))) return 'choice';
    return leadOf(s) > P + 2 ? 'more' : 'stop';
  }

  // The rows above the pointer row that belong to the block, top down: choices and their continuations, without the
  // rows indented past the label above the first choice.
  function above(rows, at) {
    const kinds = [];
    for (let i = at.row - 1; i >= 0; i -= 1) {
      const k = kindOf(rows, i, at);
      if (k === 'stop') break;
      kinds.unshift({ i, k });
    }
    const first = kinds.findIndex(x => x.k === 'choice');
    return first < 0 ? [] : kinds.slice(first);
  }

  // The rows from the pointer row down that belong to the block.
  function below(rows, at) {
    const kinds = [{ i: at.row, k: 'choice' }];
    for (let i = at.row + 1; i < rows.length; i += 1) {
      const k = kindOf(rows, i, at);
      if (k === 'stop') break;
      kinds.push({ i, k });
    }
    return kinds;
  }

  // Rows of a block grouped into choices: each choice row with the continuations under it.
  const grouped = kinds => kinds.reduce((out, x) => (x.k === 'choice' ? [...out, { first: x.i, last: x.i }]
    : [...out.slice(0, -1), { ...out[out.length - 1], last: x.i }]), []);

  // The footer: the first row within three under the block that names Esc, or -1.
  function footerOf(rows, last) {
    for (let i = last + 1; i <= last + FOOTER_ROWS && i < rows.length; i += 1) if (NAMES_ESC.test(rows[i])) return i;
    return -1;
  }

  /**
   * The picker on a screen, read from its visible rows, or null when there is none.
   * @param {string[]} lines the screen's rows, top down, one character a column (rowOf)
   * @param {{lowest?: boolean}} [o] lowest: only the lowest ❯ row is a pointer (what a tap answers), never a further one
   * @returns {{pointer: number, choices: {first: number, last: number}[], footer: number}|null} pointer: the index of the
   *   pointer's choice; first and last: the rows a choice takes; footer: the row that names Esc, -1 for none
   */
  function pickerOf(lines, o) {
    if (!Array.isArray(lines) || !lines.length) return null;
    const rows = lines.map(l => unboxed(str(l).replace(NBSP, ' ')));
    const own = pointersOf(rows, POINTER).slice(0, isObj(o) && o.lowest === true ? 1 : 1 + MORE_POINTERS);
    for (let k = 0; k < own.length; k += 1) {
      const found = k === 0 || own[k].col > 0 ? blockAt(rows, own[k]) : null;
      if (found && (k === 0 || found.numbered)) return found.picker;
    }
    const quote = pointersOf(rows, QUOTE)[0];
    const found = quote ? blockAt(rows, quote) : null;
    // Claude Code shows what you said as "> " and its wrapped lines two spaces in, which reads as a list: a > pointer
    // counts only for a numbered picker.
    return found && found.numbered ? found.picker : null;
  }

  // The picker whose pointer row is the one found, and whether it is numbered; null when its block holds fewer than two
  // choices.
  function blockAt(rows, found) {
    const at = { ...found, numbered: NUMBERED.test(rows[found.row].slice(found.col + 2)) };
    if (kindOf(rows, at.row, at) !== 'choice') return null;
    const up = grouped(above(rows, at)), down = grouped(below(rows, at));
    const choices = [...up, ...down];
    if (choices.length < LEAST_CHOICES) return null;
    return { numbered: at.numbered, picker: { pointer: up.length, choices, footer: footerOf(rows, choices[choices.length - 1].last) } };
  }

  /**
   * What a tap on a row of the screen sends while a picker shows: the Up or Down presses from the pointer's choice to
   * the tapped one (each then Enter), Enter on the pointer's own choice, Esc on the footer; null anywhere else.
   * @param {ReturnType<typeof pickerOf>} picker
   * @param {number} row the screen row tapped
   * @returns {{up: number}|{down: number}|{enter: true}|{esc: true}|null}
   */
  function tapOf(picker, row) {
    if (!isObj(picker) || !Array.isArray(picker.choices) || !Number.isInteger(row)) return null;
    const at = picker.choices.findIndex(c => row >= c.first && row <= c.last);
    if (at < 0) return row === picker.footer ? { esc: true } : null;
    if (at === picker.pointer) return { enter: true };
    return at < picker.pointer ? { up: picker.pointer - at } : { down: at - picker.pointer };
  }

  /**
   * A picker's face: the words of its choices with the pointer taken out, '' when the screen shows none. Claude Code
   * moving the pointer for the arrows a tap sent leaves the face as it was; another picker, or none, changes it.
   * @param {string[]} lines the screen's rows, top down (rowOf)
   * @param {{lowest?: boolean}} [o] as pickerOf
   * @returns {string}
   */
  function faceOf(lines, o) {
    const picker = pickerOf(lines, o);
    if (!picker) return '';
    const first = picker.choices[0].first, last = picker.choices[picker.choices.length - 1].last;
    return lines.slice(first, last + 1).map(s => str(s).replace(NBSP, ' ')).map(s => unboxed(s).replace(/\u276f/g, ' ').replace(/^(\s*)>(?= )/, '$1 ')).join('\n');
  }

  const point = p => isObj(p) && isNum(p.x) && isNum(p.y);
  const oneFinger = p => !isNum(p.fingers) || p.fingers <= 1;

  /**
   * Whether a touch was a swipe right (Esc): one finger, starting at least 40 px in from the screen's left edge, at least
   * 64 px long, at least twice as far sideways as up or down, in under 600 ms; never while a selection is open or the
   * box scrolls sideways.
   * @param {{x: number, y: number, fingers?: number, selecting?: boolean, sideways?: boolean}} start
   * @param {{x: number, y: number, fingers?: number}} end
   * @param {number} ms how long the touch took
   * @param {number} [edgeX] where the screen's left edge is
   * @returns {boolean}
   */
  function swipeOf(start, end, ms, edgeX = 0) {
    if (!point(start) || !point(end) || !isNum(ms) || ms < 0 || ms >= SWIPE.ms) return false;
    if (!oneFinger(start) || !oneFinger(end) || start.selecting === true || start.sideways === true) return false;
    const dx = end.x - start.x, dy = Math.abs(end.y - start.y);
    return start.x - (isNum(edgeX) ? edgeX : 0) >= SWIPE.edge && dx >= SWIPE.length && dx >= SWIPE.ratio * dy;
  }

  /**
   * Whether this key wait shows the hint: the first three on a phone do, counted in its storage.
   * @param {{getItem: Function, setItem: Function}|null} storage
   * @returns {boolean}
   */
  function hint(storage) {
    try {
      if (!isObj(storage) || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') return false;
      const n = Math.max(0, parseInt(storage.getItem(HINT.key), 10) || 0);
      if (n >= HINT.most) return false;
      storage.setItem(HINT.key, String(n + 1));
      return true;
    } catch { return false; }
  }

  return Object.freeze({ pickerOf, tapOf, faceOf, swipeOf, hint, rowOf, WORDS, SWIPE, HINT });
}));
