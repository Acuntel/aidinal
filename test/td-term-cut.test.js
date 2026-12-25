'use strict';
// The cut line (TD decisions 11 and 12, contracts C4 and C5): a kept crop counts its 300 ms from the first look that read
// no box (a short partial repaint after a quiet spell keeps it); while kept its row is read again from the screen
// (keptFrom: the lowest full rule with a prompt row under it in the 12 rows that end at the last row with words, else the
// kept row while it still holds a rule, else just under the last row with words), so it never covers words nor lies past
// the screen; the cover's top and the box's rest come from the row xterm draws (drawnTop), the text layer's pitch only
// when that row is not drawn; and the terminal's top row fades into the frame's top edge, drawn by the frame outside the
// scroller. Run under Node on test/fixtures/phone/tc-term-fakes.js; nothing is drawn.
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
  assert.equal(r.c.edge(), 34);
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
  const r = cropRig({ rows: 39, screen: ccScreen({ cols: 46, rows: 39 }) });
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
  r.term.show(ccScreen({ cols: 46, rows: 34 }), { alternate: false, history: Array.from({ length: 10 }, (_, i) => `old ${i}`) });
  const rig = { boxTop: 0, screenTop: 10 };
  r.screen.rect = { top: rig.screenTop, left: 0, width: 320, height: 34 * 14, bottom: rig.screenTop + 34 * 14, right: 320 };
  const d = drawnRows(r, rig);
  d.draw(34, 14);
  r.term.buffer.active.viewportY = r.term.buffer.active.baseY - 3;
  r.place();
  assert.equal(r.c.edge(), 29);
  assert.equal(r.cover().style.top, `${(29 + 3) * 14}px`, 'three rows down the drawn viewport');
});

// ---------- the fade at the terminal's top ----------

test('the look: the frame draws the top fade, outside the scroller, the only new z-index 8 and the only ::before on the frame; none on the box', () => {
  const css = look.STYLE;
  const rule = '.term-view.has-compose .term-frame::before{content:"";position:absolute;top:0;left:9px;right:9px;height:10px;z-index:8;background:linear-gradient(#060a09,#060a0900);pointer-events:none}';
  assert.ok(css.includes(rule), 'the fade, exactly');
  const eights = css.split('}').filter(r => /z-index:8\b/.test(r)).map(r => r.split('{')[0]);
  assert.deepEqual(eights, ['.term-frame>.term-pick', '.term-frame>.term-dock', '.term-view.has-compose .term-frame::before', '.term-crop'], 'the picker row, the dock, the fade and the cover');
  assert.equal((css.match(/\.term-frame::before/g) || []).length, 1);
  assert.doesNotMatch(css, /\.term-box[^{,]*::before/, 'no band inside the scroller, where sticky would sit under its padding');
  assert.ok(css.indexOf(rule) > css.indexOf('.term-view.has-compose .term-box::-webkit-scrollbar'), 'after the box\'s rules');
});
