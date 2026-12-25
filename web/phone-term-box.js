// Claude Code's input line, read from the phone terminal's screen (PZ decisions 2, 6 and 7), so Covort's own typing
// line (web/phone-term-field.js) can lie over it. inputBoxOf looks at the screen's visible rows, each as its text (one
// character a column, as web/phone-term-pick.js rowOf gives it) and which of its cells are dim: from the bottom,
// within the last 12 rows, the line's bottom edge is a row that starts with a rounded corner and a rule (the old box)
// or a full rule (a run of at least 10 rule cells over at least 60 percent of the columns, alone on its row, as 2.x
// draws it); its top edge is the nearest rounded top or full rule above, at most 10 rows up; the first row between
// them holds the mark (>, the pointer, or ! in bash mode) and a space, after a leading border set aside. Words start
// two columns after the mark and end before the box's right border (or at the rule's last column); Claude Code's own
// words are the cells there that are neither dim (its placeholder and suggestions) nor blank, its one-cell inverse
// caret over the placeholder's first letter left out too. Rows under the bottom edge (the footer, the slash menu) are
// left alone, and anything else is no line at all. slashRowsOf reads the slash menu's rows under the line, its names
// limited to a slash, a letter, then letters, digits, -, _ and : (at most 40 characters), as terminal output is shaped
// by outsiders and a tap puts the name in the line. modeOf, liveText, placeOf and veilOf decide what the typing line
// does: draft (words stay on the phone, a path among them), live (a slash command or bash mode mirrored as it is
// typed) or a key wait; over the line or docked at the terminal's foot; shown or veiled. All of it is pure, so tests
// run it under Node. In a page this is window.AidinalPhoneTermBox.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermBox = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const MARKS = Object.freeze(['>', '\u276f', '!']);
  const POINTER = '\u276f';
  const BORDERS = Object.freeze(['\u2502', '|']);            // as web/phone-term-pick.js unboxed sets them aside
  const ROUND_TOP = /^\s*\u256d/;                          // ╭
  const ROUND_BOTTOM = /^\s*\u2570\u2500/;                 // ╰ then ─
  const RULE_ONLY = /^\u2500+$/;
  const RULE = Object.freeze({ least: 10, share: 0.6 });   // a full rule: this many cells at least, this share of the columns
  const LOOK_ROWS = 12;                                    // the bottom edge is looked for in the screen's last rows
  const TOP_ROWS = 10;                                     // the top edge is at most this many rows above it
  const SLASH_ROWS = 10;                                   // slash menu rows read under the line
  const NAME_MOST = 40;
  const NAME = /^\/[A-Za-z][A-Za-z0-9_:-]*$/;
  const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);
  // Live: bash mode, or a slash command, whose first word is a command name (no second slash and no dot), so a path or
  // a file name pasted or dictated stays a draft with its case and new lines.
  const BASH = /^!/;
  const COMMAND = /^\/[A-Za-z0-9_:-]*(\s|$)/;
  const LOST_MS = 500;                                     // a line not read this long docks the draft
  const OWN_MS = 1500;                                     // words of Claude Code's own held this long dock it
  const DOCK = Object.freeze({ at: 'dock' });

  const isObj = v => v !== null && typeof v === 'object';
  const str = v => (typeof v === 'string' ? v : '');
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const leadOf = s => s.search(/\S/);

  // A row as its text, its dim cells and its inverse ones (optional), whatever it was given as.
  const rowAt = r => (isObj(r) ? { text: str(r.text), dim: Array.isArray(r.dim) ? r.dim : [], inverse: Array.isArray(r.inverse) ? r.inverse : [] }
    : { text: '', dim: [], inverse: [] });

  // A row with its leading border and the matching trailing one set aside, as spaces, so its columns stay.
  function unboxed(text) {
    const s = str(text), first = leadOf(s), last = s.trimEnd().length - 1;
    if (first < 0 || last <= first || !BORDERS.includes(s[first]) || s[last] !== s[first]) return s;
    return `${s.slice(0, first)} ${s.slice(first + 1, last)} ${s.slice(last + 1)}`;
  }

  function isRule(text, cols) {
    const t = str(text).trim();
    return RULE_ONLY.test(t) && t.length >= RULE.least && t.length >= RULE.share * cols;
  }
  const isBottom = (text, cols) => ROUND_BOTTOM.test(text) || isRule(text, cols);
  const isTop = (text, cols) => ROUND_TOP.test(text) || isRule(text, cols);

  // The right edge of the line's words: the column before a trailing border on the prompt row or a rounded bottom's
  // corner, else the bottom rule's last column.
  function rightOf(promptText, bottomText) {
    const p = promptText.trimEnd();
    if (BORDERS.includes(p[p.length - 1]) && leadOf(p) < p.length - 1) return p.length - 2;
    const b = bottomText.trimEnd();
    return ROUND_BOTTOM.test(b) ? b.length - 2 : b.length - 1;
  }

  // The words on one row from the text column to the right edge: dim cells count as blank, and so does Claude Code's
  // one-cell inverse caret over the first letter of its dim placeholder.
  function wordsOn(row, from, to) {
    let out = '';
    for (let x = from; x <= to && x < row.text.length; x += 1) {
      const caret = row.inverse[x] === true && row.inverse[x + 1] !== true && row.dim[x + 1] === true;
      out += row.dim[x] === true || caret ? ' ' : row.text[x];
    }
    return out.trim();
  }

  // The line whose bottom edge is row b, or null.
  function boxAt(rows, b, cols) {
    let top = -1;
    for (let t = b - 1; t >= Math.max(0, b - TOP_ROWS); t -= 1) if (isTop(rows[t].text, cols)) { top = t; break; }
    if (top < 0 || b - top < 2) return null;
    const prompt = top + 1, text = unboxed(rows[prompt].text), at = leadOf(text);
    if (at < 0 || !MARKS.includes(text[at]) || (text[at + 1] !== undefined && text[at + 1] !== ' ')) return null;
    const textCol = at + 2, rightCol = Math.max(textCol, rightOf(rows[prompt].text, rows[b].text));
    const contentRows = Array.from({ length: b - prompt }, (_, i) => prompt + i);
    const words = contentRows.map(r => wordsOn(rows[r], textCol, rightCol)).filter(Boolean).join(' ');
    return { top, bottom: b, prompt, mark: text[at], textCol, rightCol, contentRows, words };
  }

  /**
   * Claude Code's input line on the screen, or null when none can be read.
   * @param {{text: string, dim: boolean[], inverse?: boolean[]}[]} rows the screen's visible rows, top down, one character a
   *   column
   * @returns {{top: number, bottom: number, prompt: number, mark: string, textCol: number, rightCol: number,
   *   contentRows: number[], words: string}|null} screen row indexes; words: Claude Code's own, '' when none
   */
  function inputBoxOf(rows) {
    if (!Array.isArray(rows) || !rows.length) return null;
    const list = rows.map(rowAt), cols = Math.max(...list.map(r => r.text.length));
    for (let b = list.length - 1; b >= Math.max(0, list.length - LOOK_ROWS); b -= 1) {
      if (!isBottom(list[b].text, cols)) continue;
      const found = boxAt(list, b, cols);
      if (found) return found;
    }
    return null;
  }

  /**
   * The slash menu's rows under the line: those whose first word is a slash and a letter, with a name of letters,
   * digits, -, _ and : of at most 40 characters (a row that names anything else is left out).
   * @param {{text: string}[]} rows the screen's rows, as inputBoxOf takes them
   * @param {{bottom: number}|null} box the line, from inputBoxOf
   * @returns {{row: number, name: string}[]}
   */
  function slashRowsOf(rows, box) {
    if (!Array.isArray(rows) || !isObj(box) || !Number.isInteger(box.bottom)) return [];
    const out = [];
    for (let r = box.bottom + 1; r <= box.bottom + SLASH_ROWS && r < rows.length; r += 1) {
      const first = unboxed(rowAt(rows[r]).text).trim().replace(new RegExp(`^${POINTER} `), '').split(/\s+/)[0] || '';
      if (/^\/[A-Za-z]/.test(first) && NAME.test(first) && first.length <= NAME_MOST) out.push({ row: r, name: first });
    }
    return out;
  }

  /**
   * What the typing line is doing: a key wait; live while its words are bash mode (a leading !) or a slash command (a /
   * and a command name, never a path or a file name) and Claude Code's line holds no words of its own; else a draft.
   * @param {{text?: string, wait?: string, ownWords?: boolean}} o
   * @returns {'draft'|'live'|'wait'}
   */
  function modeOf(o) {
    const x = isObj(o) ? o : {};
    if (KEY_WAITS.includes(x.wait)) return 'wait';
    const text = str(x.text);
    return (BASH.test(text) || COMMAND.test(text)) && x.ownWords !== true ? 'live' : 'draft';
  }

  /**
   * Live words as they go to Claude Code: one line (a new line is a space), a slash command's name lowercased (iOS
   * capitalises a sentence's first letter; a path or a file name keeps its case), and iOS's smart punctuation put back
   * (curly quotes straight, its dash two hyphens).
   * @param {string} text
   * @returns {string}
   */
  function liveText(text) {
    const s = str(text).replace(/\r\n?|[\n\u2028\u2029]/g, ' ').replace(/[\u2018\u2019\u201a\u201b]/g, '\'').replace(/[\u201c\u201d\u201e\u201f]/g, '"')
      .replace(/\u2014/g, '--');
    if (!COMMAND.test(s)) return s;
    const cut = s.indexOf(' ');
    return cut < 0 ? s.toLowerCase() : s.slice(0, cut).toLowerCase() + s.slice(cut);
  }

  // Over the line: its prompt row, its words' columns, and in live mode every content row; foot: rows from the screen's
  // foot, kept across a grid change.
  function over(box, live, screen) {
    return { at: 'over', row: box.prompt, col: box.textCol, width: box.rightCol - box.textCol + 1, rows: live ? box.contentRows.length : 1,
      foot: isNum(screen) ? screen - box.prompt : undefined };
  }
  // The last overlay, at the same distance from the screen's foot when the grid changed.
  function kept(prev, screen) {
    if (!isNum(screen) || !isNum(prev.foot)) return prev;
    return { ...prev, row: Math.max(0, screen - prev.foot) };
  }

  /**
   * Where the typing line lies: over Claude Code's line, or docked at the terminal's foot when the line cannot be read
   * for 500 ms in a row or has held words of its own for 1500 ms in a row (in a draft, and never while the field's own
   * send is in flight). Live mode keeps its last overlay while the line cannot be read.
   * @param {{box: object|null, mode: string, lostMs?: number, ownMs?: number, inflight?: boolean, prev?: object|null,
   *   screen?: number}} o screen: the screen's rows now
   * @returns {{at: 'over', row: number, col: number, width: number, rows: number, foot?: number}|{at: 'dock'}}
   */
  function placeOf(o) {
    const x = isObj(o) ? o : {}, prev = isObj(x.prev) ? x.prev : null, last = prev && prev.at === 'over' ? prev : null;
    if (x.mode === 'live') return x.box ? over(x.box, true, x.screen) : last ? kept(last, x.screen) : DOCK;
    const quiet = x.inflight === true;
    if (!x.box) return !quiet && Number(x.lostMs) >= LOST_MS ? DOCK : last ? kept(last, x.screen) : prev || DOCK;
    if (!quiet && str(x.box.words) && Number(x.ownMs) >= OWN_MS) return DOCK;
    return over(x.box, false, x.screen);
  }

  /**
   * Whether the typing line shows: veiled during a key wait, while its row is out of view, and docked while the
   * microphone records.
   * @param {{mode: string, at: string, recording: boolean, inView: boolean}} o
   * @returns {'shown'|'veiled'}
   */
  function veilOf(o) {
    const x = isObj(o) ? o : {};
    if (x.mode === 'wait' || (x.at === 'over' && x.inView === false) || (x.at === 'dock' && x.recording === true)) return 'veiled';
    return 'shown';
  }

  return Object.freeze({ inputBoxOf, slashRowsOf, modeOf, liveText, placeOf, veilOf, KEY_WAITS, LOST_MS, OWN_MS });
}));
