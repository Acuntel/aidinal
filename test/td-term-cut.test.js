'use strict';
// The cut line (TD decisions 11 and 12, contracts C4 and C5): a kept crop counts its 300 ms from the first look that read
// no box (a short partial repaint after a quiet spell keeps it); while kept its row is read again from the screen
// (keptFrom: the lowest full rule with a prompt row under it in the 12 rows that end at the last row with words, else the
// kept row while it still holds a rule, else just under the last row with words), so it never covers words nor lies past
// the screen; the cover's top comes from the row xterm draws (drawnTop) and the box's rest from xterm's drawn row height,
// never from where the text layer's scroll into the history puts the rows (the text layer's pitch only when that row is
// not drawn); cropped, the box rests at the last row with words above Claude Code's box when blank rows lie between
// (lead call on TD review finding 2); and the terminal's top row fades into the frame's top edge, drawn by the frame
// outside the scroller. Run under Node on test/fixtures/phone/tc-term-fakes.js; nothing is drawn.
const test = require('node:test');
const assert = require('node:assert/strict');
const crop = require('../web/phone-term-crop.js');
const look = require('../web/phone-term-look.js');
const { SCREENS, bufferLine, NBSP } = require('./fixtures/phone/cc-2.1.358-screens');
const { cropRig, ccScreen, ROWPX, RULE } = require('./fixtures/phone/tc-term-fakes');

const rowsOf = lines => lines.map(text => ({ text }));
const blank = n => Array(n).fill('');
const words = n => Array.from({ length: n }, (_, i) => `  line ${i + 1} of the answer`);

// ---------- keptFrom ----------

test('keptFrom: after xterm\'s own reflow to 18 rows (transcript to row 15, a rule at 16, the prompt at 17) a crop kept at row 34 moves to 16', () => {
  const rows = rowsOf([...words(16), RULE(46), `\u276f${NBSP}Try "fix typecheck errors"`]);
  assert.equal(crop.keptFrom(rows, { from: 34, count: 5, foot: 5 }), 16);
});

test('keptFrom: Claude Code\'s bottom rule erased (rule 34, prompt 35, blank 36, status 37, mode 38) keeps the box\'s top rule, 34', () => {
  const rows = rowsOf([...words(34), RULE(46), `\u276f${NBSP}`, '', '  Sonnet 5  12.4k tokens  $0.42', '  \u23f5\u23f5 bypass permissions on']);
  assert.equal(crop.keptFrom(rows, { from: 34, count: 5, foot: 5 }), 34);
  assert.equal(crop.keptFrom(rowsOf([...words(34), RULE(46), '>', '', 'status']), { from: 30 }), 34, 'a mark at the row\'s end');
  assert.equal(crop.keptFrom(rowsOf([...words(34), RULE(46), '! git status', '', 'status']), { from: 30 }), 34, 'bash mode\'s mark');
});

test('keptFrom: a clear then 15 rows of words puts the cut just under them; a kept row that still holds a rule stays', () => {
  assert.equal(crop.keptFrom(rowsOf([...words(15), ...blank(24)]), { from: 34 }), 15);
  const kept = rowsOf([...words(20), ...blank(14), RULE(46), ...blank(4)]);
  assert.equal(crop.keptFrom(kept, { from: 34 }), 34, 'its rule still drawn, its prompt row not yet');
  assert.equal(crop.keptFrom(rowsOf(blank(39)), { from: 34 }), 0, 'nothing with words: the top');
});

test('keptFrom: Sam\'s past message at column 0 with no rule above is never a top edge, nor a rule with words after it, nor a transcript rule 20 rows up', () => {
  const past = rowsOf([...words(20), '\u276f fix it', '  \u23bf  Done.', ...blank(17)]);
  assert.equal(crop.keptFrom(past, { from: 34 }), 22, 'under the last row with words');
  const ruled = rowsOf([...words(20), `${RULE(20)} notes`, '\u276f fix it', ...blank(17)]);
  assert.equal(crop.keptFrom(ruled, { from: 34 }), 22, 'a rule must be all rule');
  const short = rowsOf([...words(20), RULE(9), '\u276f fix it', ...blank(17)]);
  assert.equal(crop.keptFrom(short, { from: 34 }), 22, 'ten rule characters at least');
  const old = rowsOf([...words(4), RULE(46), `\u276f${NBSP}old`, ...words(20), ...blank(13)]);
  assert.equal(crop.keptFrom(old, { from: 34 }), 26, 'a rule 20 rows above the last row with words is never read');
  const wordy = rowsOf([...words(20), RULE(46), '\u276fno space', ...blank(17)]);
  assert.equal(crop.keptFrom(wordy, { from: 34 }), 22, 'the mark must stand alone');
  assert.equal(crop.keptFrom(null, null), 0);
  assert.equal(crop.keptFrom(['plain', RULE(46), '\u276f '], {}), 1, 'rows as strings');
});

// ---------- the crop kept from its first miss ----------

// The idle screen with Claude Code's box and footer gone (a partial repaint that has not drawn them yet).
const boxless = () => SCREENS.idle.lines.map((l, i) => (i >= 29 ? '' : l));

test('a crop is kept from the first look that misses its box: seen at 0, quiet until 5000, missed at 5000: on at 5299, off at 5300 (the timer due then)', () => {
  const r = cropRig({ screen: 'idle' });
  r.place();
  assert.equal(r.c.on(), true);
  r.w.pass(5000);
  r.term.show(boxless());
  r.place();
  assert.equal(r.c.on(), true, 'a short repaint after a quiet spell keeps the crop');
  assert.ok([...r.w.timers.values()].some(t => t.at === 5300), 'the look is due 300 ms after the first miss');
  r.w.pass(299);
  assert.equal(r.c.on(), true);
  r.w.pass(1);
  assert.equal(r.c.on(), false, 'off 300 ms after the first miss');
});

test('a read box clears the miss: missed, read again, missed again counts from the second miss', () => {
  const r = cropRig({ screen: 'idle' });
  r.place();
  r.term.show(boxless());
  r.place();
  r.w.pass(200);
  r.term.show('idle');
  r.place();
  r.w.pass(200);
  r.term.show(boxless());
  r.place();
  r.w.pass(299);
  assert.equal(r.c.on(), true, 'counted from the second miss at 400');
  r.w.pass(1);
  assert.equal(r.c.on(), false);
});

test('after xterm\'s own reflow to 18 rows the crop kept at row 34 moves to the box\'s top rule at 16, and the cover shows there', () => {
  const r = cropRig({ rows: 39, screen: ccScreen({ cols: 46, rows: 39 }) });
  r.place();
  assert.equal(r.cuts.at(-1), 34, 'the crop at row 34');
  assert.equal(r.c.edge(), 3, 'the rest under the short transcript\'s last row with words');
  const b = r.term.buffer.active;
  r.term.rows = 18;
  b.lines = [...words(16), RULE(46), `\u276f${NBSP}Try "fix typecheck errors"`].map(l => bufferLine(l, [], 46));
  b.baseY = 0; b.viewportY = 0;
  r.term.onResize.fire({ cols: 46, rows: 18 });
  assert.equal(r.c.on(), true, 'kept');
  assert.equal(r.c.edge(), 16);
  assert.equal(r.cover().hidden, false, 'the cover shows (at row 34 it lay past the screen)');
  assert.equal(r.cover().style.top, `${Math.round(16 * ROWPX * 1000) / 1000}px`);
  assert.equal(r.cuts.at(-1), 16, 'the layer cut at the new row');
});

test('a repaint in pieces (a clear, then the top rows) puts the cover under the last row with words, never over them', () => {
  const r = cropRig({ rows: 39, screen: ccScreen({ cols: 46, rows: 39 }) });
  r.place();
  r.term.show([...words(15), ...blank(24)]);
  r.place();
  assert.equal(r.c.on(), true);
  assert.equal(r.c.edge(), 15);
  assert.equal(r.cover().style.top, `${Math.round(15 * ROWPX * 1000) / 1000}px`);
});

// ---------- drawnTop: the cover and the rest from the row xterm draws ----------

// xterm's rows as it draws them: one child of .xterm-rows a viewport row, at pitch px from the screen's top.
function drawnRows(r, rig) {
  const holder = r.doc.createElement('div');
  holder.className = 'xterm-rows';
  r.screen.append(holder);
  const draw = (n, pitch) => {
    holder.replaceChildren(...Array.from({ length: n }, (_, i) => { const d = r.doc.createElement('div'); d.rect = { top: rig.screenTop + i * pitch, left: 0, width: 300, height: pitch, bottom: rig.screenTop + (i + 1) * pitch, right: 300 }; return d; }));
  };
  return { holder, draw };
}

test('right after xterm draws a new row count at a new pitch, the cover\'s top is the drawn row\'s top and the box rests by it; the pitch formula only when the row is not drawn', () => {
  const r = cropRig({ rows: 39, screen: ccScreen({ cols: 46, rows: 39, transcript: words(34) }) });
  const rig = { boxTop: 50, screenTop: 60 };   // the screen 10 px down the box (its top padding), the box not scrolled
  r.boxEl.rect = { top: rig.boxTop, left: 0, width: 320, height: 400, bottom: rig.boxTop + 400, right: 320 };
  r.screen.rect = { top: rig.screenTop, left: 0, width: 320, height: 39 * 13.1, bottom: rig.screenTop + 39 * 13.1, right: 320 };
  r.boxEl.clientTop = 0;
  const d = drawnRows(r, rig);
  d.draw(39, 13.1);
  r.place();
  const from = r.c.edge(), pad = 6;
  assert.equal(from, 34);
  assert.equal(r.cover().style.top, `${Math.round(from * 13.1 * 1000) / 1000}px`, 'the drawn row, not the layer\'s 13.44 px pitch');
  const clientHeight = r.boxEl.clientHeight;
  assert.equal(r.c.target(), Math.min(Math.ceil(10 + from * 13.1 - (clientHeight - pad)), r.boxEl.scrollHeight - clientHeight));
  r.boxEl.scrollTop = 40;
  r.screen.rect = { ...r.screen.rect, top: rig.screenTop - 40 };
  d.draw(39, 13.1);
  d.holder.children.forEach((c, i) => { c.rect = { ...c.rect, top: rig.screenTop - 40 + i * 13.1 }; });
  assert.equal(r.c.target(), Math.min(Math.ceil(10 + from * 13.1 - (clientHeight - pad)), r.boxEl.scrollHeight - clientHeight), 'the same rest whatever the box\'s scroll');
  d.draw(20, 13.1);
  r.place();
  assert.equal(r.cover().style.top, `${Math.round(from * ROWPX * 1000) / 1000}px`, 'row 34 not drawn: the layer\'s pitch');
  assert.equal(r.c.target(), Math.min(Math.ceil(10 + from * ROWPX - (clientHeight - pad)), r.boxEl.scrollHeight - clientHeight));
});

test('scrolled into the history (xterm\'s viewport above the newest line), the drawn row is the one the viewport shows', () => {
  const r = cropRig({ rows: 34 });
  r.term.show(ccScreen({ cols: 46, rows: 34, transcript: words(29) }), { alternate: false, history: Array.from({ length: 10 }, (_, i) => `old ${i}`) });
  const rig = { boxTop: 0, screenTop: 10 };
  r.screen.rect = { top: rig.screenTop, left: 0, width: 320, height: 34 * 14, bottom: rig.screenTop + 34 * 14, right: 320 };
  const d = drawnRows(r, rig);
  d.draw(34, 14);
  r.term.buffer.active.viewportY = r.term.buffer.active.baseY - 3;
  r.place();
  assert.equal(r.c.edge(), 29);
  assert.equal(r.cover().style.top, `${(29 + 3) * 14}px`, 'three rows down the drawn viewport');
});

// ---------- the box's rest never follows the text layer's scroll ----------

// A screen whose words reach Claude Code's box (no blank row between), in the normal buffer with 10 lines of history,
// xterm drawing its viewport at 13.1 px a row (the layer's 13.44 not yet caught up) from the screen's top 10 px down the
// box, the box not scrolled, and a room of 14 rows (the keyboard up), so the rest is well past 0.
function historyRig() {
  const r = cropRig({ rows: 34, roomRows: 14 });
  r.term.show(ccScreen({ cols: 46, rows: 34, transcript: words(29) }), { alternate: false, history: Array.from({ length: 10 }, (_, i) => `old ${i}`) });
  const rig = { boxTop: 50, screenTop: 60 };
  r.boxEl.rect = { top: rig.boxTop, left: 0, width: 320, height: 400, bottom: rig.boxTop + 400, right: 320 };
  r.screen.rect = { top: rig.screenTop, left: 0, width: 320, height: 34 * 13.1, bottom: rig.screenTop + 34 * 13.1, right: 320 };
  r.boxEl.clientTop = 0;
  const d = drawnRows(r, rig);
  d.draw(34, 13.1);
  return { r, d, b: r.term.buffer.active };
}

test('the box\'s rest is the same with the text layer scrolled 1 to 5 rows into the history as at the newest line; the cover follows the rows down', () => {
  const { r, b } = historyRig();
  r.place();
  assert.equal(r.c.edge(), 29);
  const rest = r.c.target(), clientHeight = r.boxEl.clientHeight;
  assert.equal(rest, Math.ceil(10 + 29 * 13.1 - (clientHeight - 6)), 'from xterm\'s drawn row height');
  assert.ok(rest > 0, 'the room holds fewer rows than the screen: the box rests scrolled');
  for (const k of [1, 2, 3, 4, 5]) {
    b.viewportY = b.baseY - k;   // xterm's child i is now buffer line viewportY + i: screen row 29 drawn k rows lower
    r.state.scrollTop = b.viewportY * ROWPX;
    r.place();
    assert.equal(r.c.target(), rest, `the layer ${k} rows up: the box's rest unchanged`);
    if (k < 5) assert.equal(r.cover().style.top, `${Math.round((29 + k) * 13.1 * 1000) / 1000}px`, `the cover follows the rows ${k} rows down`);
    else assert.equal(r.cover().hidden, true, 'row 29 drawn past the screen: no cover');
  }
  b.viewportY = b.baseY;
  r.state.scrollTop = b.baseY * ROWPX;
  r.place();
  assert.equal(r.c.target(), rest, 'back at the newest line');
});

test('with drawn rows and viewportY two rows above baseY, target() equals its value at baseY, and align() rests the box there', () => {
  const { r, b } = historyRig();
  r.place();
  const atNewest = r.c.target();
  b.viewportY = b.baseY - 2;
  r.place();
  assert.equal(r.c.target(), atNewest);
  r.c.align();
  assert.equal(r.boxEl.scrollTop, atNewest);
});

// ---------- the rest at the last row with words above the crop (lead call on TD review finding 2) ----------

test('the keyboard up on a short session (SCREENS.words: the header, blank rows, Claude Code\'s box at 29): the box rests at its last row with words, the header in view', () => {
  const r = cropRig({ screen: 'words', roomRows: 14 });
  r.place();
  assert.equal(r.c.on(), true);
  assert.equal(r.c.edge(), 7, 'the row under the header\'s last row with words (6)');
  assert.equal(r.c.target(), 0, 'its rows fit the room: from the top, the header in view');
  assert.equal(r.cover().style.top, `${Math.round(29 * ROWPX * 1000) / 1000}px`, 'the cover still lies on Claude Code\'s box');
  assert.equal(r.cuts.at(-1), 29, 'the layer still cut at Claude Code\'s box');
});

test('the keyboard up on SCREENS.idle: its last row with words is the hint at 27, which rests right above the visible bottom; the blank row 28 lies under it', () => {
  const r = cropRig({ screen: 'idle', roomRows: 14 });
  r.place();
  assert.equal(r.c.edge(), 28);
  const t = r.c.target(), visible = r.boxEl.clientHeight - 6;
  assert.equal(t, Math.ceil(10 + 28 * ROWPX - visible));
  const hintBottom = 10 + 28 * ROWPX - t;
  assert.ok(hintBottom <= visible && hintBottom > visible - 1, `the hint's bottom on the visible bottom: ${hintBottom} against ${visible}`);
  const cleared = cropRig({ screen: 'cleared', roomRows: 14 });
  cleared.place();
  assert.equal(cleared.c.edge(), 29, 'SCREENS.cleared draws its hint right above the box: the crop\'s row');
});

test('a session longer than the room with blank rows above the box rests its last row with words at the visible bottom; one reaching the box rests at the box; a new line moves the rest', () => {
  const blankBelow = cropRig({ rows: 34, roomRows: 14, screen: ccScreen({ cols: 46, rows: 34, transcript: [...words(20), ...blank(9)] }) });
  blankBelow.place();
  assert.equal(blankBelow.c.edge(), 20);
  const visible = blankBelow.boxEl.clientHeight - 6, t = blankBelow.c.target();
  assert.equal(t, Math.ceil(10 + 20 * ROWPX - visible), 'row 19\'s bottom on the visible bottom, rows 20 to 28 under it');
  const before = blankBelow.seen.target;
  blankBelow.term.show(ccScreen({ cols: 46, rows: 34, transcript: [...words(21), ...blank(8)] }));
  blankBelow.place();
  assert.equal(blankBelow.c.edge(), 21, 'one more line: the rest one row down');
  assert.equal(blankBelow.seen.target, before + 1, 'the view is told the rest moved with the read the same');
  const reaching = cropRig({ rows: 34, roomRows: 14, screen: ccScreen({ cols: 46, rows: 34, transcript: words(29) }) });
  reaching.place();
  assert.equal(reaching.c.edge(), 29, 'no blank between: the crop\'s row, as before');
});

test('the keyboard down: the room holds every row above the box, so the rest stays at the top for a short session and a long one alike', () => {
  for (const screen of ['words', 'idle', ccScreen({ cols: 46, rows: 34 }), ccScreen({ cols: 46, rows: 34, transcript: words(29) })]) {
    const r = cropRig({ screen, roomRows: 29 });
    r.place();
    assert.equal(r.c.target(), 0, JSON.stringify(typeof screen === 'string' ? screen : screen[0]));
  }
});

test('while a selection is open or a touch is held the rest keeps its row: a new line under the hold moves nothing until it lets go', () => {
  const r = cropRig({ rows: 34, roomRows: 14, screen: ccScreen({ cols: 46, rows: 34, transcript: [...words(20), ...blank(9)] }) });
  r.place();
  r.state.holds = true;
  r.term.show(ccScreen({ cols: 46, rows: 34, transcript: [...words(22), ...blank(7)] }));
  r.place();
  assert.equal(r.c.edge(), 20, 'held');
  r.state.holds = false;
  r.place();
  assert.equal(r.c.edge(), 22, 'let go');
});

// ---------- the fade at the terminal's top ----------

test('the look: the frame draws the top fade, outside the scroller, the only new z-index 8 and the only ::before on the frame but its short-room exception; none on the box', () => {
  const css = look.STYLE;
  const rule = '.term-view.has-compose .term-frame::before{content:"";position:absolute;top:0;left:9px;right:9px;height:10px;z-index:8;background:linear-gradient(#060a09,#060a0900);pointer-events:none}';
  assert.ok(css.includes(rule), 'the fade, exactly');
  const eights = css.split('}').filter(r => /z-index:8\b/.test(r)).map(r => r.split('{')[0]);
  assert.deepEqual(eights, ['.term-frame>.term-pick', '.term-frame>.term-dock', '.term-view.has-compose .term-frame::before', '.term-crop'], 'the picker row, the dock, the fade and the cover');
  assert.doesNotMatch(css, /\.term-box[^{,]*::before/, 'no band inside the scroller, where sticky would sit under its padding');
  assert.ok(css.indexOf(rule) > css.indexOf('.term-view.has-compose .term-box::-webkit-scrollbar'), 'after the box\'s rules');
  // a short visible part (the keyboard up with the phone turned, the docked panes too) leaves room for about one row,
  // the last line, right under the frame's top edge: the band never dims it (TD review)
  const short = 'html[data-room="short"] .term-view.has-compose .term-frame::before{display:none}';
  assert.ok(css.indexOf(short) > css.indexOf(rule), 'no band on a short visible part, after the band');
  assert.deepEqual((css.match(/[^{}]*\.term-frame::before\{[^}]*\}/g) || []), [rule, short], 'the band and its one exception, nothing else on the frame\'s ::before');
});
