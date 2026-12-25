// Claude Code's own screen read for the phone terminal (PZ decisions 2, 6 and 7; TC decisions 3 and 4). Rows come as
// {text, dim, inverse} (one character a column, web/phone-term-pick.js rowOf), a NO-BREAK SPACE read as a space.
// inputBoxOf finds Claude Code's input box: its bottom edge (a full rule, or a rounded corner and a rule) in the 12 rows
// that end at the screen's last row with words, its top edge at most 10 rows above, and on the row under the top the
// mark (>, the pointer or ! in bash mode) at column 0 between rules or at column 2 in the rounded box, then a space or
// the row's end; Claude Code's own words are the cells from two columns past the mark to the right edge that are
// neither dim (its placeholder) nor its one-cell inverse caret. cropOf says how much of the screen's foot Covort may hide
// under its own box (nothing during a key wait, nor over a panel, a picker or a choice row); slashMenuOf reads the slash
// menu drawn above the box (2.1.358) or under it (older), names limited to what a tap may type; gapOf says whether a
// draft pasted after Claude Code's own words needs a space first. modeOf, liveText, placeOf and veilOf decide what the
// typing line does. All of it is pure, so tests run it under Node. In a page this is window.AidinalPhoneTermBox.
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
  const LOOK_ROWS = 12;                                    // the bottom edge is looked for in the rows ending at the last with words
  const TOP_ROWS = 10;                                     // the top edge is at most this many rows above it
  const SLASH_ROWS = 10;                                   // slash menu rows read under the line
  const NAME_MOST = 40;
  const MENU_ROWS = 20;                                    // the selected menu row is looked for this far above the box
  const FOOT_MOST = 4;                                     // more rows of words than this under the box is a panel
  const CHOICE_COLS = 4;                                   // a pointer this near a foot row's start is a choice
  const MARK_COL = Object.freeze({ rules: 0, round: 2 });   // the mark's column in each shape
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
  // A NO-BREAK SPACE (Claude Code draws one after its live prompt row's mark) reads as a space.
  const rowAt = r => (isObj(r) ? { text: str(r.text).replace(/\u00a0/g, ' '), dim: Array.isArray(r.dim) ? r.dim : [], inverse: Array.isArray(r.inverse) ? r.inverse : [] }
    : { text: '', dim: [], inverse: [] });
  const isBlank = s => !/\S/.test(s);
  // The last row holding a character that is not a space, -1 for none.
  const lastWords = list => { for (let r = list.length - 1; r >= 0; r -= 1) if (!isBlank(list[r].text)) return r; return -1; };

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
    let out = '', end = -1;
    for (let x = from; x <= to && x < row.text.length; x += 1) {
      const caret = row.inverse[x] === true && row.inverse[x + 1] !== true && row.dim[x + 1] === true;
      const ch = row.dim[x] === true || caret ? ' ' : row.text[x];
      out += ch;
      if (ch !== ' ') end = x;
    }
    return { text: out.trim(), end };
  }

  // The content rows' words as one line: a row whose words reach the right edge goes on in the next with no space.
  function joined(parts, rightCol) {
    let out = '', full = false;
    parts.forEach(p => {
      if (!p.text) { full = false; return; }
      out = out ? out + (full ? '' : ' ') + p.text : p.text;
      full = p.end === rightCol;
    });
    return out;
  }

  // The shape of a box whose top and bottom edge rows are given: 'rules', 'round' or '' for neither.
  function shapeOf(top, bottom, cols) {
    if (isRule(top, cols) && isRule(bottom, cols)) return 'rules';
    return ROUND_TOP.test(top) && ROUND_BOTTOM.test(bottom) ? 'round' : '';
  }
  // The mark's column on the prompt row for a shape, -1 when the row has no mark there followed by a space or its end.
  function markAt(text, shape) {
    const at = MARK_COL[shape];
    if (shape === 'round' && !(BORDERS.includes(text[0]) && text[1] === ' ')) return -1;
    if (!MARKS.includes(text[at]) || (text[at + 1] !== undefined && text[at + 1] !== ' ')) return -1;
    return at;
  }

  // The line whose bottom edge is row b, or null.
  function boxAt(rows, b, cols) {
    let top = -1;
    for (let t = b - 1; t >= Math.max(0, b - TOP_ROWS); t -= 1) if (isTop(rows[t].text, cols)) { top = t; break; }
    if (top < 0 || b - top < 2) return null;
    const shape = shapeOf(rows[top].text, rows[b].text, cols), prompt = top + 1, text = rows[prompt].text;
    const at = shape ? markAt(text, shape) : -1;
    if (at < 0) return null;
    const textCol = at + 2, rightCol = Math.max(textCol, rightOf(text, rows[b].text));
    const contentRows = Array.from({ length: b - prompt }, (_, i) => prompt + i);
    const parts = contentRows.map(r => wordsOn(rows[r], textCol, rightCol));
    return { top, bottom: b, prompt, mark: text[at], textCol, rightCol, contentRows, words: joined(parts, rightCol), lines: parts.map(p => p.text), shape };
  }

  /**
   * Claude Code's input box on the screen, or null when none can be read.
   * @param {{text: string, dim: boolean[], inverse?: boolean[]}[]} rows the screen's visible rows, top down, one character a
   *   column
   * @returns {{top: number, bottom: number, prompt: number, mark: string, textCol: number, rightCol: number,
   *   contentRows: number[], words: string, lines: string[], shape: 'rules'|'round'}|null} screen row indexes; words:
   *   Claude Code's own, '' when none; lines: each content row's words
   */
  function inputBoxOf(rows) {
    if (!Array.isArray(rows) || !rows.length) return null;
    const list = rows.map(rowAt), cols = Math.max(...list.map(r => r.text.length)), last = lastWords(list);
    for (let b = last; b >= Math.max(0, last - LOOK_ROWS + 1); b -= 1) {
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

  // A menu name a tap may type: a slash, a letter, then letters, digits, -, _ and :, at most 40 characters; else ''.
  const tappable = name => (NAME.test(name) && name.length <= NAME_MOST ? name : '');
  const nameAt = (text, col) => text.slice(col).split(/\s/)[0];
  const spacesTo = (text, col) => !text.slice(0, col).trim();
  const picked = (t, col) => t[col - 2] === POINTER && t[col - 1] === ' ' && spacesTo(t, col - 2);

  // A menu's rows, top down ({r, k: 'item'|'more', col, sel}), as items: each item row with the rows going on under it.
  function itemsOf(texts, kinds, sayOf) {
    return kinds.reduce((items, x) => {
      const t = texts[x.r], last = items[items.length - 1];
      if (x.k === 'more') return last ? [...items.slice(0, -1), { ...last, last: x.r, say: [last.say, t.trim()].filter(Boolean).join(' ') }] : items;
      return [...items, { name: tappable(nameAt(t, x.col)), first: x.r, last: x.r, selected: x.sel, say: sayOf(t, x.col) }];
    }, []);
  }

  // The menu Claude Code 2.1.358 draws above its box: its selected row (the pointer, a space, / at the name's column)
  // within 20 rows, then the rows from the top edge up: items with / at that column, descriptions going on at the
  // description's column; orphan descriptions at the top go, and exactly one item is selected.
  function menuAbove(texts, top) {
    let col = -1, desc = -1;
    for (let r = top - 1; r >= Math.max(0, top - MENU_ROWS) && col < 0; r -= 1) {
      const t = texts[r], at = t.indexOf(`${POINTER} /`), gap = at >= 0 ? t.slice(at + 2).search(/\s\S/) : -1;
      if (at >= 0 && spacesTo(t, at)) { col = at + 2; desc = gap < 0 ? -1 : col + gap + 1; }
    }
    if (col < 0) return null;
    const kinds = [];
    for (let r = top - 1; r >= 0; r -= 1) {
      const t = texts[r], item = t[col] === '/' && (spacesTo(t, col) || picked(t, col));
      const k = item ? 'item' : desc > col && t.search(/\S/) === desc ? 'more' : '';
      if (!k) break;
      kinds.unshift({ r, k, col, sel: item && picked(t, col) });
    }
    while (kinds.length && kinds[0].k === 'more') kinds.shift();
    const items = itemsOf(texts, kinds, t => (desc >= 0 ? t.slice(desc).trim() : ''));
    return items.filter(i => i.selected).length === 1 ? { where: 'above', items } : null;
  }

  // The older menu under the box: rows whose first word is / and a letter (the selected one after the pointer), and
  // rows indented past an item's name going on from it.
  function menuBelow(texts, bottom) {
    const kinds = [];
    let col = -1;
    for (let r = bottom + 1; r <= bottom + SLASH_ROWS && r < texts.length; r += 1) {
      const t = texts[r], lead = t.search(/\S/), sel = lead >= 0 && t.startsWith(`${POINTER} /`, lead), at = sel ? lead + 2 : lead;
      if (lead >= 0 && /^\/[A-Za-z]/.test(t.slice(at))) { col = at; kinds.push({ r, k: 'item', col, sel }); } else if (col >= 0 && lead > col) kinds.push({ r, k: 'more' }); else col = -1;
    }
    const items = itemsOf(texts, kinds, (t, c) => t.slice(c + nameAt(t, c).length).trim());
    return items.length ? { where: 'below', items } : null;
  }

  /**
   * The slash menu: drawn above the box (Claude Code 2.1.358: one selected row with the pointer, the others under or
   * over it, each description at one column and wrapped there) or under it (older). A name a tap may not type is an
   * item with the name ''.
   * @param {{text: string}[]} rows the screen's rows, as inputBoxOf takes them
   * @param {{top: number, bottom: number}|null} box the input box, from inputBoxOf
   * @returns {{where: 'above'|'below', items: {name: string, first: number, last: number, selected: boolean, say: string}[]}|null}
   */
  function slashMenuOf(rows, box) {
    if (!Array.isArray(rows) || !isObj(box) || !Number.isInteger(box.top) || !Number.isInteger(box.bottom)) return null;
    const list = rows.map(rowAt);
    return menuAbove(list.map(r => r.text), box.top) || menuBelow(list.map(r => unboxed(r.text)), box.bottom);
  }

  /**
   * What goes before a draft pasted after Claude Code's own words: nothing when there are none or the cell before the
   * cursor is a space; one space after a character, or when the cursor is parked off the box's rows.
   * @param {{rows: object[], box: object|null, cursor: {x: number, y: number}}} o
   * @returns {' '|''}
   */
  function gapOf(o) {
    const x = isObj(o) ? o : {}, b = isObj(x.box) ? x.box : null, c = isObj(x.cursor) ? x.cursor : {};
    if (!b || !str(b.words) || !Array.isArray(x.rows)) return '';
    if (!Array.isArray(b.contentRows) || !b.contentRows.includes(c.y) || !isNum(c.x)) return ' ';
    const row = rowAt(x.rows[c.y]), before = c.x - 1;
    return before < b.textCol || row.text[before] === undefined || row.text[before] === ' ' || row.dim[before] === true ? '' : ' ';
  }

  /**
   * How much of the screen's foot Covort may hide under its own box: from the box's top edge to the screen's last row,
   * and the foot a one-row line would have (the rows from the top edge to the last row with words). None while a key
   * wait is up, and none when the rows under the box are not Claude Code's footer: more than 4 rows of words (a panel),
   * a picker, or a row with the pointer near its start then a word (a choice); the older slash menu's rows never count.
   * @param {object[]} rows the screen's rows, as inputBoxOf takes them
   * @param {{box: object|null, wait?: string, pickerOf?: (lines: string[]) => object|null}} o
   * @returns {{from: number, count: number, foot: number}|null}
   */
  function cropOf(rows, o) {
    const x = isObj(o) ? o : {}, b = isObj(x.box) ? x.box : null;
    if (!Array.isArray(rows) || !b || !Number.isInteger(b.top) || !Number.isInteger(b.bottom) || KEY_WAITS.includes(x.wait)) return null;
    const list = rows.map(rowAt), menu = menuBelow(list.map(r => unboxed(r.text)), b.bottom), slash = new Set();
    if (menu) menu.items.forEach(i => { for (let r = i.first; r <= i.last; r += 1) slash.add(r); });
    const foot = list.slice(b.bottom + 1).map((r, i) => ({ r: b.bottom + 1 + i, text: r.text })), own = foot.filter(f => !slash.has(f.r));
    if (own.filter(f => !isBlank(f.text)).length > FOOT_MOST) return null;
    if (typeof x.pickerOf === 'function' && x.pickerOf(foot.map(f => f.text))) return null;
    const choice = t => { const at = t.indexOf(POINTER); return at >= 0 && at < CHOICE_COLS && spacesTo(t, at) && t[at + 1] === ' ' && /\S/.test(t[at + 2] || ''); };
    if (own.some(f => choice(f.text))) return null;
    const contents = Array.isArray(b.contentRows) ? b.contentRows.length : 1;
    return { from: b.top, count: list.length - b.top, foot: lastWords(list) - b.top + 1 - (contents - 1) };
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

  return Object.freeze({ inputBoxOf, cropOf, slashMenuOf, gapOf, slashRowsOf, modeOf, liveText, placeOf, veilOf, KEY_WAITS, LOST_MS, OWN_MS });
}));
