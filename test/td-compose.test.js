'use strict';
// One message box for Plain and the terminal (web/phone-compose.js, TD decisions 3, 4 and 13 to 15, contracts C6 to C8):
// the shape (one row when empty, the words on their own full-width line from the first non-space character), the cap
// (six lines, or 40 percent of the frame), the fit (an empty box never measured, a box not laid out never measured),
// one rule list for both boxes' look filled from five placeholders, the focus look on the box's own edge, the press rule
// (a press around the words never moves the focus; a first touch on the words focuses them without scrolling, with an
// off switch for the document's life) and Plain's wiring (the shape set before any bubble listener hears the input,
// dictated words moved from the hidden voice box into the words at the caret, hardware Enter sends, a resize refits, a
// box hidden then shown is fitted the moment it shows), and the page's own wiring of it (web/phone.js, C9: wired at
// boot, a box drawn again back in its shape and height in the same task, a send and a give-back through the shared set).
// Run under Node on the made-up browser of test/fixtures/phone/td-compose-fakes.js with the real markup from
// web/phone-sheet.js, and the real page booted in test/fixtures/phone/fake-page.js; nothing is drawn or sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const C = require('../web/phone-compose.js');
const TC = require('../web/phone-term-compose.js');
const sheet = require('../web/phone-sheet.js');
const voice = require('../web/phone-voice.js');
const { fakeWindow, sized, type, press, key, LINE, PAD } = require('./fixtures/phone/td-compose-fakes');
const { bootPage } = require('./fixtures/phone/fake-page');
const { madeUpState } = require('./fixtures/phone/stand-ins');

const ROOT = path.join(__dirname, '..');
const TEN = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n');
const THREE = 'one\ntwo\nthree';
const px = n => `${n}px`;

// A Plain box from the real markup in the made-up browser, the page's wiring on (unless wire: false).
function plainRig(o = {}) {
  const w = fakeWindow({ touch: o.touch, height: o.height, viewport: o.viewport });
  const act = o.act || 'say';
  const html = sheet.boxHtml({ act, orb: o.orb || 'o1', id: `${act}-text`, hint: act === 'say' ? 'Message the main orb' : 'Message Estimates', off: o.off === true });
  const root = w.mount(html);
  const form = root.querySelector('form.composer'), box = form.querySelector('.msg-box');
  const area = sized(form.querySelector('.msg-words')), voiceBox = form.querySelector('.msg-voice-box');
  const mic = w.build(['button', { type: 'button', class: 'voice-mic' }]);
  form.querySelector('.msg-voice').append(mic);
  const wired = o.wire === false ? null : C.wire(w.win);
  return { ...w, root, form, box, area, voiceBox, mic, plus: form.querySelector('.attach'), send: form.querySelector('.send'), part: form.querySelector('.msg-voice'), wired };
}
const shape = r => r.box.getAttribute('data-shape');

// ---------- the module's own surface ----------

test('the constants, the two selector sets and the words, all frozen; the module needs web/grow.js and says so without it', () => {
  assert.deepEqual([C.LINE_PX, C.LEAST_PX, C.ROWS_MOST, C.MOST_PX, C.SHARE, C.CHROME_PX, C.ROUNDING, C.STYLE_ID], [22, 36, 6, 146, 0.4, 48, 2, 'aidinal-phone-compose']);
  assert.deepEqual(C.WORDS, { voice: 'Words for the message' });
  assert.deepEqual(C.TERM, { scope: '', box: '.term-compose', words: '.term-compose-box', voice: '.term-compose-voice', voiceBox: '.term-voice-box' });
  assert.deepEqual(C.PLAIN, { scope: 'form.composer ', box: '.msg-box', words: '.msg-words', voice: '.msg-voice', voiceBox: '.msg-voice-box' });
  for (const o of [C, C.TERM, C.PLAIN, C.WORDS]) assert.equal(Object.isFrozen(o), true);
  const src = fs.readFileSync(path.join(ROOT, 'web', 'phone-compose.js'), 'utf8');
  assert.throws(() => vm.runInNewContext(src, {}), /needs \/web\/grow\.js, so load it first\./);
  const tsrc = fs.readFileSync(path.join(ROOT, 'web', 'phone-term-compose.js'), 'utf8');
  assert.throws(() => vm.runInNewContext(tsrc, { AidinalGrow: require('../web/grow.js') }), /^Error: Covort's box in the terminal needs \/web\/phone-compose\.js, so load it first\.$/);
  assert.ok(src.split('\n').length <= 340, 'at most 340 lines');
  assert.ok(tsrc.split('\n').length <= 330, 'the terminal box at most 330 lines');
});

test('the terminal box re-exports the shared shape, cap and heights as the same objects', () => {
  assert.equal(TC.shapeOf, C.shapeOf);
  assert.equal(TC.capOf, C.capOf);
  assert.equal(TC.LEAST_PX, C.LEAST_PX);
  assert.equal(TC.MOST_PX, C.MOST_PX);
});

// ---------- the shape and the cap ----------

test('shapeOf: the empty box is one row; any non-space character or Claude Code\'s own words stack it; frozen keeps what was', () => {
  assert.equal(C.shapeOf({ draft: '' }), 'row');
  assert.equal(C.shapeOf({ draft: '   \n ' }), 'row');
  assert.equal(C.shapeOf({ draft: 'h' }), 'stack');
  assert.equal(C.shapeOf({ draft: '', own: '"D:/a.jpg" ' }), 'stack');
  assert.equal(C.shapeOf({ draft: '', frozen: true, was: 'stack' }), 'stack');
  assert.equal(C.shapeOf({ draft: 'words', frozen: true, was: 'row' }), 'row');
  assert.equal(C.shapeOf({ draft: 'x', frozen: true, was: 'odd' }), 'stack');
  assert.equal(C.shapeOf(null), 'row');
});

test('capOf: six lines, or what 40 percent of the frame leaves after the box\'s own parts, never under one line', () => {
  assert.equal(C.capOf({ frame: 640 }), 6 * LINE + PAD);
  assert.equal(C.capOf({ frame: 844 }), 146);
  assert.equal(C.capOf({ frame: 508 }), 146, 'the keyboard up upright still holds six lines of Plain');
  assert.equal(C.capOf({ frame: 390 }), 108, 'sideways');
  assert.equal(C.capOf({ frame: 380, own: 29 }), Math.floor(0.4 * 380) - 48 - 29);
  assert.equal(C.capOf({ frame: 200 }), 36);
  assert.equal(C.capOf({}), 146, 'a frame not known yet: the six lines');
});

// ---------- the fit ----------

test('fitWords: an empty box is one line and never measured (a wrapped placeholder cannot grow it); 1, 3 and 10 lines fit, past six it scrolls', () => {
  const r = plainRig({ wire: false });
  Object.defineProperty(r.area, 'scrollHeight', { configurable: true, get: () => { throw new Error('an empty box is never measured'); } });
  assert.deepEqual(C.fitWords(r.area, { frame: 844 }), { height: 36, scrolls: false });
  assert.deepEqual([r.area.style.height, r.area.style.overflowY], ['36px', 'hidden']);
  sized(r.area);
  for (const [text, h, scroll] of [['Fix', 36, 'hidden'], [THREE, 80, 'hidden'], [TEN, 146, 'auto']]) {
    r.area.value = text;
    const got = C.fitWords(r.area, { frame: 844 });
    assert.deepEqual([got.height, r.area.style.height, r.area.style.overflowY], [h, px(h), scroll], text);
  }
  assert.equal(C.fitWords(null, {}), null);
  assert.equal(C.fitWords({ value: 'x' }, {}), null, 'a box with no style of its own is left alone');
});

test('fitWords: a box that is not laid out (no client rects, display:none) gives null and keeps the height it had', () => {
  const r = plainRig({ wire: false });
  r.area.style.height = '36px';
  r.root.gone = true;
  r.area.value = THREE;
  assert.equal(C.fitWords(r.area, { frame: 844 }), null);
  assert.equal(r.area.style.height, '36px');
  assert.equal(r.area.reads, 0, 'never measured');
});

test('sync on a box set while it is hidden, then shown: the shape at once, the height the moment the box shows (a ResizeObserver on its box)', () => {
  const r = plainRig();
  r.area.style.height = '36px';
  r.root.gone = true;
  C.set(r.area, THREE, r.win);
  assert.deepEqual([shape(r), r.area.style.height], ['stack', '36px'], 'hidden: the shape now, the height left');
  r.ro.report(0);
  assert.equal(r.area.style.height, '36px', 'still hidden');
  r.root.gone = false;
  r.ro.report(374);
  assert.deepEqual([shape(r), r.area.style.height], ['stack', '80px'], 'shown: fitted at once');
  C.sync(r.area, r.win);
  assert.equal(r.ro.made.length, 1, 'one observer for the page');
  assert.equal(r.ro.made[0].targets.filter(t => t === r.box).length, 1, 'each box observed once');
  r.box.remove();
  r.ro.report(0);
  assert.equal(r.ro.made[0].targets.includes(r.box), false, 'a box gone from the page is let go');
});

test('set and sync: set puts the words in and fits them (the signature of grow.set, so the sender takes this module as its grow)', () => {
  const r = plainRig();
  C.set(r.area, THREE, r.win);
  assert.deepEqual([r.area.value, shape(r), r.area.style.height], [THREE, 'stack', '80px']);
  C.set(r.area, '', r.win);
  assert.deepEqual([r.area.value, shape(r), r.area.style.height, r.area.style.overflowY], ['', 'row', '36px', 'hidden']);
  r.area.value = 'by code';
  C.sync(r.area, r.win);
  assert.equal(shape(r), 'stack');
  assert.doesNotThrow(() => C.sync({ value: 'a stand-in with no box' }, r.win));
  assert.doesNotThrow(() => C.set(null, 'x', r.win));
});

// ---------- one rule list for both boxes ----------

const NEUTRAL = Object.freeze({ scope: '@S@ ', box: '.@B', words: '.@W', voice: '.@V', voiceBox: '.@X' });
const swap = (css, sel) => Object.keys(NEUTRAL).reduce((s, k) => s.split(NEUTRAL[k]).join(sel[k]), css);

test('the template names no class of either box; filled neutrally then renamed, it is exactly both boxes\' look', () => {
  assert.doesNotMatch(C.TEMPLATE, /\.term-|\.msg-|form\.composer/);
  const neutral = C.cssFor(NEUTRAL);
  assert.doesNotMatch(neutral, /\.term-|\.msg-|form\.composer/);
  assert.doesNotMatch(neutral, /\{(scope|box|words|voice|voiceBox)\}/, 'every placeholder filled');
  assert.equal(swap(neutral, C.TERM), C.cssFor(C.TERM));
  assert.equal(swap(neutral, C.PLAIN), C.cssFor(C.PLAIN));
  assert.ok(C.STYLE.startsWith(C.cssFor(C.PLAIN)));
  assert.equal(C.STYLE.slice(C.cssFor(C.PLAIN).length), 'form.composer:has(.attach-chip) .msg-box[data-shape="row"] .send{display:grid}form.composer .msg-words:disabled{opacity:.6}');
});

const rulesOf = css => css.split('}').map(r => r.trim()).filter(Boolean);
const TERM_ONLY = [
  '.term-compose{margin:2px 0 0}',
  '.term-compose-own{grid-area:own;display:flex;flex-direction:column;justify-content:flex-end;max-height:44px;overflow:hidden;margin:7px 8px 0;padding:0;'
    + 'color:var(--soft);font-family:"Segoe UI",system-ui,sans-serif;font-size:16px;line-height:22px;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:none;user-select:none}',
  '.term-compose-held{grid-area:words;align-self:stretch;margin:0;padding:7px 4px;overflow:hidden;color:var(--text);opacity:.5;font-family:"Segoe UI",system-ui,sans-serif;'
    + 'font-size:16px;line-height:22px;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none;-webkit-user-select:none;user-select:none}',
  '.term-compose[data-shape="stack"] .term-compose-held{padding:7px 8px}',
  '.term-compose>.voice-note{position:absolute;left:0;bottom:calc(100% + 8px);z-index:10;max-width:min(calc(100% - 52px),330px);margin:0;padding:8px 12px;'
    + 'border:1px solid var(--line);border-radius:12px;background:var(--panel);box-shadow:0 8px 20px -10px #000}',
  '.term-compose.is-waiting{border-color:var(--line)}',
  '.term-compose.is-waiting:has(> .term-compose-box:focus-visible){border-color:var(--line);box-shadow:inset 0 1px 0 #ffffff08}',
  '.term-compose.is-waiting .term-compose-box{opacity:0}',
  '.term-compose.is-waiting :is(.attach,.send,.voice-mic){visibility:hidden}',
  '.term-compose-menu{position:absolute;left:0;right:0;bottom:calc(100% + 6px);z-index:10;display:flex;flex-direction:column;gap:2px;padding:4px;'
    + 'border:1px solid var(--edge);border-radius:16px;background:var(--panel);box-shadow:inset 0 1px 0 #ffffff08,0 8px 20px -10px #000}',
  '.term-compose-cmd{display:flex;align-items:center;gap:10px;min-width:0;min-height:44px;margin:0;padding:0 12px;border:0;border-radius:12px;background:none;'
    + 'color:var(--text);text-align:left;cursor:pointer;touch-action:manipulation;transition:background-color .15s ease}',
  '.term-compose-cmd[aria-current="true"]{background:#1b2923}',
  '.term-compose-cmd:active{background:#1b2923}',
  '.term-compose-cmd-name{flex:none;min-width:9ch;font:14px/1.2 Consolas,monospace;color:var(--text)}',
  '.term-compose-cmd-say{flex:1;min-width:0;color:var(--muted);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  // the reduced-motion rule stays the last word, as at a9ba796, so it also stills the commands list above (equal weight, later wins)
  '@media (prefers-reduced-motion:reduce){.term-compose,.term-compose *{transition:none}}',
].join('');

test('the terminal box\'s look starts with the shared rules for its own names, then its terminal-only rules, exactly as they were but for the wait rule', () => {
  assert.ok(TC.STYLE.startsWith(C.cssFor(C.TERM)));
  assert.equal(TC.STYLE.slice(C.cssFor(C.TERM).length), TERM_ONLY);
  const shared = rulesOf(C.cssFor(C.TERM));
  assert.ok(shared.includes('.term-compose{position:relative;display:grid;grid-template-columns:36px minmax(0,1fr) auto;grid-template-areas:"plus words voice";column-gap:4px;row-gap:0;'
    + 'align-items:end;min-height:48px;padding:5px;border:1px solid var(--edge);border-radius:24px;background:var(--panel);box-shadow:inset 0 1px 0 #ffffff08;cursor:text;'
    + 'transition:border-color .15s ease,box-shadow .15s ease'), 'the box: its margin is the terminal\'s own now, its transition takes the shadow too');
  assert.equal(/outline:2px solid|outline-offset:2px/.test(TC.STYLE), false, 'no outside ring any more');
});

test('the focus look is drawn on the box\'s own edge: 2 px of the focus colour, no outline and no positive offset; a key wait\'s dim edge wins over it', () => {
  for (const sel of [C.TERM, C.PLAIN]) {
    const css = C.cssFor(sel);
    const focus = rulesOf(css).find(r => r.startsWith(`${sel.scope}${sel.box}:has(> ${sel.words}:focus-visible){`));
    assert.ok(focus, `${sel.box}: the focus rule`);
    assert.equal(focus, `${sel.scope}${sel.box}:has(> ${sel.words}:focus-visible){outline:none;border-color:var(--focus);box-shadow:inset 0 0 0 1px var(--focus),inset 0 1px 0 #ffffff08`);
    assert.doesNotMatch(css, /outline-offset:[1-9]/);
  }
  assert.ok(rulesOf(TC.STYLE).includes('.term-compose.is-waiting:has(> .term-compose-box:focus-visible){border-color:var(--line);box-shadow:inset 0 1px 0 #ffffff08'));
  assert.ok(rulesOf(C.STYLE).includes('form.composer .msg-words:focus-visible{outline:none'), 'the words\' own outline stays off');
});

test('the shared look: a placeholder that never wraps, a 16 px hidden voice box, send only in the stack shape (Plain: or with a chip), and stillness under reduced motion', () => {
  for (const sel of [C.TERM, C.PLAIN]) {
    const rules = rulesOf(C.cssFor(sel));
    assert.ok(rules.includes(`${sel.scope}${sel.words}::placeholder{color:var(--muted);opacity:1;white-space:nowrap;overflow:hidden`));
    assert.ok(rules.includes(`${sel.scope}${sel.voiceBox}{font-size:16px`));
    assert.ok(rules.includes(`${sel.scope}${sel.box}[data-shape="row"] .send{display:none`));
    assert.ok(rules.includes(`${sel.scope}${sel.words}::selection{background-color:Highlight`), 'iOS\'s own selection');
    assert.match(rules.find(r => r.startsWith(`${sel.scope}${sel.words}{`)), /caret-color:auto;/, 'iOS\'s own caret');
    assert.ok(C.cssFor(sel).includes(`@media (prefers-reduced-motion:reduce){${sel.scope}${sel.box},${sel.scope}${sel.box} *{transition:none}}`));
    assert.equal(/animation/.test(C.cssFor(sel)), false, 'nothing pulses');
  }
  assert.ok(rulesOf(C.STYLE).includes('form.composer:has(.attach-chip) .msg-box[data-shape="row"] .send{display:grid'));
});

test('style(doc) puts the Plain look in the page once, by its id', () => {
  const w = fakeWindow();
  assert.equal(C.style(w.doc), true);
  assert.equal(C.style(w.doc), true);
  const styles = w.doc.head.children.filter(c => c.tagName === 'STYLE');
  assert.deepEqual(styles.map(s => [s.id, s.textContent === C.STYLE]), [['aidinal-phone-compose', true]]);
  assert.equal(C.style(null), false);
});

// ---------- Plain's markup (C8) ----------

test('boxHtml draws the shared box: its classes are PLAIN\'s, the words and the hidden voice box have their ids, and nothing names the old field', () => {
  for (const [act, id, vid] of [['say', 'say-text', 'say-voice'], ['tell', 'tell-text', 'tell-voice']]) {
    const r = plainRig({ act, wire: false });
    for (const k of ['box', 'words', 'voice', 'voiceBox']) assert.equal(r.root.querySelectorAll(`${C.PLAIN.scope}${C.PLAIN[k]}`).length, 1, `${act}: ${C.PLAIN[k]}`);
    assert.deepEqual([r.area.id, r.voiceBox.id, r.voiceBox.getAttribute('data-voice')], [id, vid, 'plain']);
    for (const k of ['data-grow', 'data-voice']) assert.equal(r.area.hasAttribute(k), false, `no ${k} on the words`);
    assert.deepEqual(['tabindex', 'aria-hidden', 'aria-label'].map(k => r.voiceBox.getAttribute(k)), ['-1', 'true', 'Words for the message']);
    assert.deepEqual(r.box.children.map(c => c.className), ['msg-words', 'attach', 'msg-voice'], 'the words, the + then the voice part, as the terminal\'s');
    assert.deepEqual(r.part.children.map(c => c.className.split(' ')[0]), ['msg-voice-box', 'send', 'voice-mic']);
    assert.equal(shape(r), 'row');
  }
  const off = plainRig({ off: true, wire: false });
  assert.deepEqual([off.area.disabled, off.voiceBox.disabled, off.plus.disabled, off.send.disabled], [true, true, true, true], 'off: the microphone is off with the box');
  const web = fs.readdirSync(path.join(ROOT, 'web')).filter(f => f.endsWith('.js'));
  for (const f of web) assert.equal(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8').includes('composer-field'), false, f);
});

// ---------- Plain's wiring ----------

test('wire(win) once per window: the look, and false the second time', () => {
  const r = plainRig();
  assert.equal(r.wired, true);
  assert.equal(C.wire(r.win), false);
  assert.ok(r.doc.getElementById('aidinal-phone-compose'));
  assert.equal(C.wire(null), false);
});

test('the first non-space character stacks the box before any bubble listener hears it and before any frame, with the height already fitted', () => {
  const r = plainRig();
  const heard = [];
  r.doc.addEventListener('input', () => heard.push([shape(r), r.area.style.height]));
  type(r.area, ' ');
  type(r.area, 'F');
  assert.deepEqual(heard, [['row', '36px'], ['stack', '36px']]);
  assert.equal(r.frames.length, 0, 'no frame asked for');
  const p = plainRig();
  const seen = [];
  p.doc.addEventListener('input', () => seen.push([shape(p), p.area.style.height]));
  type(p.area, THREE, { inputType: 'insertFromPaste' });
  assert.deepEqual(seen, [['stack', '80px']], 'a paste of three lines: stacked and grown before anyone hears it');
  type(p.area, '  \n ');
  assert.equal(shape(p), 'row', 'only spaces: one row again');
  type(p.area, '');
  assert.deepEqual([shape(p), p.area.style.height], ['row', '36px']);
});

test('dictated words in the hidden voice box land in the words at the caret with single spaces, the words hear an input, and the hidden box is emptied', () => {
  const r = plainRig();
  r.win.AidinalPhoneVoice = voice;
  r.area.value = 'Check the tax';
  r.area.setSelectionRange(5, 5);
  let inputs = 0;
  r.area.addEventListener('input', () => { inputs += 1; });
  type(r.voiceBox, 'for Lincoln Park');
  assert.equal(r.area.value, 'Check for Lincoln Park the tax');
  assert.deepEqual([r.area.selectionStart, r.area.selectionEnd], [22, 22], 'the caret after the new words');
  assert.equal(inputs, 1);
  assert.deepEqual([r.voiceBox.value, r.voiceBox.selectionStart], ['', 0]);
  assert.equal(shape(r), 'stack');
});

test('two dictations, one then two, give each once; without phone-voice\'s insertWords the words go at the end after one space', () => {
  const r = plainRig();
  r.win.AidinalPhoneVoice = voice;
  type(r.voiceBox, 'one');
  type(r.voiceBox, r.voiceBox.value + 'two');
  assert.equal(r.area.value, 'one two');
  const bare = plainRig();
  bare.area.value = 'Fix';
  bare.area.setSelectionRange(0, 0);
  type(bare.voiceBox, 'it now');
  assert.equal(bare.area.value, 'Fix it now');
  type(bare.voiceBox, '   ');
  assert.equal(bare.area.value, 'Fix it now', 'only spaces heard: nothing moves');
  assert.equal(bare.voiceBox.value, '');
});

test('hardware Enter sends the form; a touch screen\'s Return and a word still composing do nothing', () => {
  const r = plainRig();
  const e = key(r.area, 'Enter');
  assert.deepEqual([e.defaultPrevented, r.doc.submitted], [true, [r.form]]);
  assert.equal(key(r.area, 'Enter', { shiftKey: true }).defaultPrevented, false, 'Shift and Enter adds a line');
  assert.equal(key(r.area, 'Enter', { isComposing: true }).defaultPrevented, false);
  assert.equal(r.doc.submitted.length, 1);
  const t = plainRig({ touch: true });
  assert.equal(key(t.area, 'Enter').defaultPrevented, false, 'Return adds a line on a phone');
  assert.equal(t.doc.submitted.length, 0);
});

test('a visual viewport or window resize refits every Plain box to the new frame', () => {
  const r = plainRig();
  type(r.area, TEN);
  assert.equal(r.area.style.height, '146px');
  r.vv.height = 390;
  r.fire(r.vv, 'resize');
  assert.deepEqual([r.area.style.height, r.area.style.overflowY], ['108px', 'auto']);
  r.vv.height = 844;
  r.fire(r.win, 'resize');
  assert.equal(r.area.style.height, '146px');
  const none = plainRig({ viewport: false });
  none.win.innerHeight = 390;
  type(none.area, TEN);
  assert.equal(none.area.style.height, '108px', 'no visual viewport: the window\'s height');
});

// ---------- presses (decision 4) ----------

test('a press anywhere in the box but the words never moves the focus: pointerdown and mousedown cancelled on the +, the mic, send and the padding, never on focused words', () => {
  const r = plainRig({ touch: true });
  for (const el of [r.plus, r.mic, r.send, r.box, r.part]) {
    for (const t of ['pointerdown', 'mousedown']) assert.equal(press(el, t, { pointerType: 'touch' }).defaultPrevented, true, `${t} on ${el.className}`);
  }
  r.area.focus();
  for (const t of ['pointerdown', 'mousedown']) assert.equal(press(r.area, t, { pointerType: 'touch' }).defaultPrevented, false, `${t} on the focused words: native`);
});

test('a click on the padding focuses the words without scrolling; a click on a button does not', () => {
  const r = plainRig();
  press(r.box, 'click');
  assert.deepEqual([r.doc.activeElement, r.area.focusedWith], [r.area, { preventScroll: true }]);
  r.doc.activeElement = null;
  press(r.send, 'click');
  press(r.plus, 'click');
  assert.equal(r.doc.activeElement, null);
});

test('the first touch on words not focused: its pointerdown and mousedown are cancelled, and its click focuses them without scrolling, the caret at the end', () => {
  const r = plainRig({ touch: true });
  r.area.value = 'Fix the tax';
  r.area.setSelectionRange(0, 0);
  assert.equal(press(r.area, 'pointerdown', { pointerType: 'touch' }).defaultPrevented, true);
  assert.equal(press(r.area, 'mousedown').defaultPrevented, true);
  press(r.area, 'click');
  assert.deepEqual([r.doc.activeElement, r.area.focusedWith, r.area.selectionStart, r.area.selectionEnd], [r.area, { preventScroll: true }, 11, 11]);
  press(r.area, 'click');
  assert.equal(r.doc.focusCalls.length, 1, 'a click on focused words is native');
});

test('a mouse or pen press on words not focused is native, and disabled words are never armed', () => {
  const r = plainRig();
  for (const pointerType of ['mouse', 'pen']) {
    assert.equal(press(r.area, 'pointerdown', { pointerType }).defaultPrevented, false, pointerType);
    assert.equal(press(r.area, 'mousedown').defaultPrevented, false);
    press(r.area, 'click');
  }
  assert.equal(r.doc.focusCalls.length, 0, 'the guard focused nothing: the browser does');
  const off = plainRig({ off: true });
  assert.equal(press(off.area, 'pointerdown', { pointerType: 'touch' }).defaultPrevented, false);
  press(off.area, 'click');
  assert.equal(off.doc.focusCalls.length, 0);
});

test('a touch arm left on the words (a long press with no click and no pointercancel) never takes a later mouse or pen press on them', () => {
  const r = plainRig({ touch: true });
  for (const pointerType of ['mouse', 'pen']) {
    assert.equal(press(r.area, 'pointerdown', { pointerType: 'touch' }).defaultPrevented, true, 'the touch arms the words');
    assert.equal(press(r.area, 'pointerdown', { pointerType }).defaultPrevented, false, pointerType);
    assert.equal(press(r.area, 'mousedown').defaultPrevented, false, `the mousedown after the ${pointerType} press is native`);
    press(r.area, 'click');
    assert.equal(r.doc.focusCalls.length, 0, 'the guard focused nothing: the browser puts the caret where pressed');
  }
});

test('a touch that became a scroll (pointercancel), or a press anywhere else, disarms the words, so a later click never focuses them by surprise', () => {
  const r = plainRig({ touch: true });
  press(r.area, 'pointerdown', { pointerType: 'touch' });
  press(r.area, 'pointercancel');
  press(r.area, 'click');
  assert.equal(r.doc.activeElement, null, 'cancelled: no focus');
  press(r.area, 'pointerdown', { pointerType: 'touch' });
  const elsewhere = r.build(['div', { class: 'plain' }]);
  r.doc.body.append(elsewhere);
  press(elsewhere, 'pointerdown', { pointerType: 'touch' });
  press(r.area, 'click');
  assert.equal(r.doc.activeElement, null, 'a press elsewhere: no focus');
});

test('a focus iOS refuses turns the first-tap rule off for the document\'s life, for every box on it; another document still arms', () => {
  const r = plainRig({ touch: true });
  const term = TC.createTermCompose({ win: r.win, doc: r.doc, orb: 'o1' });
  r.doc.body.append(term.el);
  r.doc.refuseFocus = true;
  press(r.area, 'pointerdown', { pointerType: 'touch' });
  press(r.area, 'click');
  assert.equal(r.doc.activeElement, null, 'refused');
  r.doc.refuseFocus = false;
  assert.equal(press(r.area, 'pointerdown', { pointerType: 'touch' }).defaultPrevented, false, 'off: the Plain box\'s next first tap is native');
  assert.equal(press(term.area, 'pointerdown', { pointerType: 'touch' }).defaultPrevented, false, 'and the terminal box\'s');
  const other = plainRig({ touch: true });
  assert.equal(press(other.area, 'pointerdown', { pointerType: 'touch' }).defaultPrevented, true, 'another document keeps its own switch');
});

test('the terminal box takes the same first tap through the shared rule; Plain\'s delegated listeners never touch it', () => {
  const r = plainRig({ touch: true });
  const term = TC.createTermCompose({ win: r.win, doc: r.doc, orb: 'o1' });
  r.doc.body.append(term.el);
  term.area.value = 'ls';
  assert.equal(press(term.area, 'pointerdown', { pointerType: 'touch' }).defaultPrevented, true);
  press(term.area, 'click');
  assert.deepEqual([r.doc.activeElement, term.area.focusedWith, term.area.selectionStart], [term.area, { preventScroll: true }, 2]);
  type(term.area, 'x');
  assert.equal(r.box.getAttribute('data-shape'), 'row', 'a Plain box is never synced by the terminal\'s input');
  assert.equal(term.el.getAttribute('data-shape'), 'stack', 'the terminal box shapes itself');
  assert.equal(key(term.area, 'Enter').defaultPrevented, false, 'Plain\'s Enter rule never acts in the terminal');
  assert.equal(r.doc.submitted.length, 0);
});

test('pressGuard alone: a press with no box for it does nothing; one guard per document shares the armed words', () => {
  const w = fakeWindow();
  const a = w.build(['textarea', { class: 'x' }]), b = w.build(['textarea', { class: 'y' }]);
  w.doc.body.append(a, b);
  const g1 = C.pressGuard({ doc: w.doc, areaOf: e => (e.target === a ? a : null) });
  const g2 = C.pressGuard({ doc: w.doc, areaOf: e => (e.target === b ? b : null) });
  const down = (g, el) => { const e = { type: 'pointerdown', pointerType: 'touch', target: el, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; g.down(e); return e; };
  assert.equal(down(g1, b).defaultPrevented, false, 'no box for it');
  assert.equal(down(g1, a).defaultPrevented, true);
  g2.click({ type: 'click', target: b });
  assert.equal(w.doc.activeElement, null, 'b was never armed');
  g1.click({ type: 'click', target: a });
  assert.equal(w.doc.activeElement, a);
  assert.equal((w.doc.listeners.pointerdown || []).filter(l => l.capture).length, 1, 'one capture pointerdown listener for the document');
  assert.equal((w.doc.listeners.pointercancel || []).filter(l => l.capture).length, 1);
  assert.doesNotThrow(() => { g1.down(null); g1.click(null); });
});

// ---------- the page's wiring (C9, web/phone.js) ----------

// The made-up page of test/fixtures/phone/fake-page.js keeps a part's HTML as text. Here the home's bar gets real
// elements of this browser instead: every HTML the page writes into it is parsed, so its box is textarea.msg-words
// inside div.msg-box inside form.composer, a new element each time the part is drawn again, as in a page.
function livePart(part, w) {
  let html = '', root = null;
  const draw = next => {
    html = String(next);
    if (root) root.remove();
    root = w.mount(html);
    root.querySelectorAll('textarea').forEach(sized);
  };
  draw(part.innerHTML);
  Object.defineProperty(part, 'innerHTML', { configurable: true, get: () => html, set: draw });
  Object.assign(part, { querySelector: sel => root.querySelector(sel), querySelectorAll: sel => root.querySelectorAll(sel), contains: n => root.contains(n) });
}
const flushAll = async b => { for (let i = 0; i < 3; i++) await b.flush(); };
const STATE = '/api/phone/state';

// The real page booted in the made-up browser, its document able to take the box's look, the home's bar live, online.
async function pageRig(state, win = {}) {
  const w = fakeWindow();
  const b = bootPage({ doc: { createElement: w.doc.createElement, head: w.doc.head }, win });
  livePart(b.parts.composer, w);
  await flushAll(b);
  b.pending(STATE)[0].answer(200, state || madeUpState());
  await flushAll(b);
  const words = () => b.parts.composer.querySelector('#say-text');
  const boxShape = () => words().closest('.msg-box').getAttribute('data-shape');
  return { b, w, words, boxShape };
}

test('the page wires the box at boot: the look is in the page and a typed character stacks the home\'s bar through the document\'s capture listener', async () => {
  const { b, w, words, boxShape } = await pageRig();
  const look = w.doc.head.querySelectorAll('style').filter(s => s.id === C.STYLE_ID);
  assert.equal(look.length, 1, 'composePage.wire(win) ran: the box\'s look is in the page once');
  assert.equal(look[0].textContent, C.STYLE);
  assert.equal(boxShape(), 'row', 'drawn as one row');
  const area = words();
  area.value = 'Fix';
  b.docFire('input', { target: area, bubbles: true });
  assert.equal(boxShape(), 'stack', 'the document\'s capture input listener set the shape');
  assert.equal(area.style.height, px(C.LEAST_PX));
});

test('a part drawn again while its words hold Fix, unfocused, comes back stacked with its height fitted in the same task (restoreDraft syncs)', async () => {
  const { b, words, boxShape } = await pageRig();
  const before = words();
  before.value = 'Fix';
  assert.equal(boxShape(), 'row', 'set by code, no input heard yet');
  b.show();   // a state refetch, as when the page is seen again
  await flushAll(b);
  b.pending(STATE)[0].answer(200, { ...madeUpState(), main: { running: false, say: '', waiting: '' } });
  await flushAll(b);
  const after = words();
  assert.notEqual(after, before, 'the part was written again, so its box is a new element');
  assert.equal(after.disabled, true, 'the new HTML (the main orb stopped) took');
  assert.equal(after.value, 'Fix', 'the words went back');
  assert.equal(boxShape(), 'stack', 'and its shape with them, never the row the markup carries');
  assert.equal(after.style.height, px(C.LEAST_PX), 'fitted, not left unsized');
  after.value = THREE;
  b.show();
  await flushAll(b);
  b.pending(STATE)[0].answer(200, madeUpState());
  await flushAll(b);
  assert.equal(words().disabled, false);
  assert.equal(words().value, THREE);
  assert.equal(boxShape(), 'stack');
  assert.equal(words().style.height, px(3 * LINE + PAD), 'three lines fitted in the same task');
});

test('a send empties the box through the shared set (the row, 36 px), and a give-back fills the box on the page through it (stacked with the words)', async () => {
  const st = { count: 1, cleared: [] };
  const att = { count: k => (k === 'say' ? st.count : 0), sending: () => 0, failed: () => 0, ready: k => (k === 'say' ? ['FFFFFFFFFFFFFFFFFFFFFF'] : []),
    settle: () => Promise.resolve(), clear: k => { st.cleared.push(k); st.count = 0; }, busy: () => false };
  const { b, words, boxShape } = await pageRig(null, { AidinalPhoneAttach: att, CustomEvent: class { constructor(t) { this.type = t; } } });
  const sent = words();
  sent.value = 'Fix the tax';
  b.docFire('input', { target: sent, bubbles: true });
  assert.equal(boxShape(), 'stack');
  b.say('Fix the tax');
  await flushAll(b);
  const says = b.fetches.filter(c => c.url === '/api/phone/say');
  assert.equal(says.length, 1);
  assert.equal(sent.value, '', 'emptied');
  assert.equal(sent.closest('.msg-box').getAttribute('data-shape'), 'row', 'through compose.set: back to one row');
  assert.equal(sent.style.height, px(C.LEAST_PX));
  assert.deepEqual(st.cleared, ['say']);
  says[0].answer(409, { error: 'A file in this message is not ready, so remove it and add it again.', code: 'files' });
  await flushAll(b);
  assert.notEqual(words(), sent, 'the bar was drawn again with the computer\'s reason, so the words go in the box on the page now');
  assert.match(b.parts.composer.innerHTML, /<p class="say-error bad" role="alert">A file in this message is not ready/);
  assert.equal(words().value, 'Fix the tax', 'the words came back');
  assert.equal(boxShape(), 'stack', 'through compose.set: stacked with them');
  assert.equal(words().style.height, px(C.LEAST_PX));
});
