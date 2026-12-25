'use strict';
// Covort's own box in the phone terminal (web/phone-term-compose.js, TC decisions 6 to 10, C7): one rounded box in the
// PY composer's family with the + inside it at the left and the microphone (and send) inside it at the right; one row
// when empty, the words on their own full-width line at its top from the first letter (set in the same input handler,
// never a frame later); growing with its words to six lines, then scrolling inside; iOS's own blue caret and selection;
// Claude Code's own words as a read-only grey line; Claude Code's commands list for the older shape; dimmed in place
// during a key wait; recording in both shapes. Since TD its look, shape, growth and presses are the one shared box's
// (web/phone-compose.js, pinned in test/td-compose.test.js), its focus look on its own edge. Run under Node on the made-up documents of test/fixtures/phone (the
// PZ fakes, and test/fixtures/phone/voice-dom.js where web/phone-voice.js and web/phone-attach.js boot on it); nothing is
// drawn, recorded or sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../web/phone-term-compose.js');
const { pzDoc, pzWin, type, FakeEvent } = require('./fixtures/phone/pz-term-fakes');

const ROOT = path.join(__dirname, '..');
const LINE = 22, PAD = 14;
const rules = () => C.STYLE.split('}').map(r => r.trim()).filter(Boolean);

// A box on the PZ fakes inside a made-up terminal frame of a given height, its words wrapping every 30 characters.
function rig(o = {}) {
  const doc = pzDoc(), w = pzWin();
  const sent = [], menus = [];
  const frame = doc.createElement('div');
  frame.className = 'term-frame';
  frame.rect = { left: 0, top: 0, width: 374, height: o.frame || 640, right: 374, bottom: o.frame || 640 };
  doc.body.append(frame);
  const box = C.createTermCompose({ win: w.win, doc, orb: o.orb || 'o1', onSend: () => sent.push(1), onMenu: name => menus.push(name) });
  frame.append(box.el);
  const area = box.area;
  Object.defineProperty(area, 'scrollHeight', { get: () => area.value.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 30)), 0) * LINE + PAD });
  box.relayout();
  const q = sel => box.el.querySelector(sel);
  return { doc, w, frame, box, area, sent, menus, q };
}

const press = (el, kind) => { const e = new FakeEvent(kind, { bubbles: true }); el.dispatchEvent(e); return e; };

// ---------- markup ----------

test('the markup: the box holds, in order, the commands list, Claude Code\'s own line, the held words, the words, the + and the microphone\'s part with send', () => {
  const r = rig({ orb: 'pc1_orb_estimates' });
  const el = r.box.el;
  assert.equal(el.tagName, 'DIV');
  assert.equal(el.className, 'term-compose');
  assert.equal(el.getAttribute('data-shape'), 'row');
  assert.deepEqual(el.children.map(c => [c.tagName, c.className]), [['DIV', 'term-compose-menu'], ['DIV', 'term-compose-own'], ['DIV', 'term-compose-held'],
    ['TEXTAREA', 'term-compose-box'], ['BUTTON', 'attach'], ['DIV', 'term-compose-voice']]);
  const [menu, own, held] = el.children;
  assert.deepEqual([menu.getAttribute('role'), menu.getAttribute('aria-label'), menu.hidden], ['group', 'Commands that match what you typed', true]);
  assert.deepEqual(own.children.map(c => c.className), ['vh', 'term-compose-own-words']);
  assert.deepEqual([own.children[0].id, own.children[0].textContent, own.hidden], ['term-own-pc1_orb_estimates',
    'These words are in Claude Code\'s line already, and Return sends them with yours.', true]);
  assert.deepEqual([held.getAttribute('aria-hidden'), held.hidden], ['true', true]);
  const voice = el.children[5];
  assert.deepEqual(voice.children.map(c => [c.tagName, c.className]), [['TEXTAREA', 'term-voice-box vh'], ['BUTTON', 'send']]);
  assert.equal(r.box.voice, voice.children[0]);
  assert.equal(r.box.send, voice.children[1]);
  assert.equal(r.box.attach, el.children[4]);
});

test('the words: a textarea with the traits fixed for its life, its placeholder and label, and never a zoom hold, a grow mark, a voice mark, a name or a composer class', () => {
  const r = rig({ orb: 'o1' });
  const want = { rows: '1', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true', autocomplete: 'off', enterkeyhint: 'send',
    placeholder: 'Message Claude Code', 'aria-label': 'Your message to Claude Code. Return sends it.' };
  Object.entries(want).forEach(([k, v]) => assert.equal(r.area.getAttribute(k), v, k));
  assert.equal(r.area.id, 'term-compose-o1');
  for (const k of ['data-zoom-held', 'data-grow', 'data-voice', 'name']) assert.equal(r.area.hasAttribute(k), false, k);
  assert.equal(r.box.el.closest('form'), null, 'never inside a form');
  const classes = [r.box.el, ...r.box.el.querySelectorAll('div'), ...r.box.el.querySelectorAll('textarea'), ...r.box.el.querySelectorAll('button')].map(e => e.className);
  for (const bad of ['composer-field', 'composer', 'term-voice', 'term-attach']) assert.equal(classes.some(c => c.split(' ').includes(bad)), false, bad);
});

test('the +: class attach with its three data attributes and its label; the microphone\'s box exactly as the view made it; send a hidden button labelled Send', () => {
  const r = rig({ orb: 'main' });
  const a = r.box.attach;
  assert.deepEqual([a.getAttribute('type'), a.hasAttribute('data-attach'), a.getAttribute('data-attach-into'), a.getAttribute('data-orb'), a.getAttribute('aria-label')],
    ['button', true, 'term', 'main', 'Add a photo or file to the terminal']);
  const v = r.box.voice;
  assert.equal(v.id, 'term-voice-main');
  const want = { 'data-voice': 'term', tabindex: '-1', 'aria-hidden': 'true', rows: '1', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-label': 'Words for the terminal' };
  Object.entries(want).forEach(([k, val]) => assert.equal(v.getAttribute(k), val, k));
  for (let x = v.parentNode; x && x !== r.doc.documentElement; x = x.parentNode) assert.equal(x.hasAttribute('data-orb'), false, `${x.className} carries no data-orb, so the voice key stays term-voice-main||term`);
  const s = r.box.send;
  assert.deepEqual([s.getAttribute('type'), s.hasAttribute('data-send'), s.getAttribute('aria-label'), s.hidden], ['button', true, 'Send', true]);
  assert.equal(C.createTermCompose({ win: r.w.win, doc: r.doc, orb: 'a b/<c>' }).voice.id, 'term-voice-abc', 'only letters, digits, - and _ in an id');
});

test('no mark of its own: no \u276f anywhere in the box, its look or its module', () => {
  const r = rig();
  const all = [r.box.el, ...r.box.el.querySelectorAll('div'), ...r.box.el.querySelectorAll('span'), ...r.box.el.querySelectorAll('button')];
  assert.equal(all.some(e => String(e.textContent).includes('\u276f')), false);
  assert.equal(fs.readFileSync(path.join(ROOT, 'web', 'phone-term-compose.js'), 'utf8').includes('\u276f'), false);
  assert.equal(/\\u276f/i.test(fs.readFileSync(path.join(ROOT, 'web', 'phone-term-compose.js'), 'utf8')), false);
});

test('markup only for the two constant icons: the + and send; everything else by createElement and textContent', () => {
  const r = rig();
  const all = [r.box.el, ...r.box.el.querySelectorAll('div'), ...r.box.el.querySelectorAll('span'), ...r.box.el.querySelectorAll('button'), ...r.box.el.querySelectorAll('textarea')];
  const marked = all.filter(e => e.innerHTML);
  assert.deepEqual(marked.map(e => e.className), ['attach', 'send']);
  assert.equal(r.box.attach.innerHTML, C.ICONS.plus);
  assert.equal(r.box.send.innerHTML, C.ICONS.send);
  const src = fs.readFileSync(path.join(ROOT, 'web', 'phone-term-compose.js'), 'utf8');
  const sets = [...src.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map(m => m[1].trim());
  assert.deepEqual(sets.sort(), ['ICONS.plus', 'ICONS.send']);
  assert.equal(/insertAdjacentHTML|outerHTML|document\.write/.test(src), false);
});

test('Claude Code\'s own words and a command\'s description are drawn as text: markup stays literal', () => {
  const r = rig();
  r.box.setOwn('<b>bold</b> "D:/work/a.jpg"');
  assert.equal(r.q('.term-compose-own-words').textContent, '<b>bold</b> "D:/work/a.jpg"');
  assert.equal(r.q('.term-compose-own-words').innerHTML, '');
  r.box.setMenu([{ name: '/model', say: '<img src=x onerror=alert(1)>', selected: true }]);
  const cmd = r.q('.term-compose-cmd');
  assert.equal(cmd.innerHTML, '');
  assert.ok(cmd.textContent.includes('<img src=x onerror=alert(1)>'));
});

// ---------- its look ----------

test('its look: the shared box of web/phone-compose.js for the terminal\'s names (the PY composer\'s family), 48 px at rest, 2 px under the transcript', () => {
  const shared = require('../web/phone-compose.js');
  assert.ok(C.STYLE.startsWith(shared.cssFor(shared.TERM)), 'the shared rules first, filled with the terminal\'s names');
  const box = rules().find(r => r.startsWith('.term-compose{'));
  for (const part of ['min-height:48px', 'padding:5px', 'border:1px solid var(--edge)', 'border-radius:24px', 'background:var(--panel)', 'box-shadow:inset 0 1px 0 #ffffff08',
    'display:grid', 'grid-template-columns:36px minmax(0,1fr) auto', 'column-gap:4px', 'row-gap:0', 'transition:border-color .15s ease,box-shadow .15s ease']) assert.ok(box.includes(part), part);
  assert.ok(rules().includes('.term-compose{margin:2px 0 0'), 'its margin is the terminal\'s own rule');
  const words = rules().find(r => r.startsWith('.term-compose-box{'));
  for (const part of ['font-size:16px', 'line-height:22px', 'padding:7px 4px', 'color:var(--text)', 'caret-color:auto', 'min-height:36px']) assert.ok(words.includes(part), part);
  assert.ok(rules().includes('.term-compose[data-shape="stack"] .term-compose-box{padding:7px 8px'), 'the stack shape\'s words 8 px in');
  assert.ok(rules().includes('.term-compose-box::placeholder{color:var(--muted);opacity:1;white-space:nowrap;overflow:hidden'), 'a placeholder never wraps');
  assert.ok(rules().includes('.term-compose:has(> .term-compose-box:focus-visible){outline:none;border-color:var(--focus);box-shadow:inset 0 0 0 1px var(--focus),inset 0 1px 0 #ffffff08'),
    'the focus look on the box\'s own edge (TD decision 3), never an outside ring');
  assert.equal(/outline:2px solid|outline-offset:2px/.test(C.STYLE), false);
  assert.ok(rules().includes('.term-compose.is-waiting:has(> .term-compose-box:focus-visible){border-color:var(--line);box-shadow:inset 0 1px 0 #ffffff08'), 'a key wait\'s dim edge wins over it');
  assert.ok(rules().includes('.term-compose[data-shape="row"] .send{display:none'), 'send only in the stack shape');
  assert.ok(rules().includes('.term-voice-box{font-size:16px'), 'the hidden voice box a 16 px field');
});

test('iOS\'s own blue caret and selection: caret-color auto on the words, and its only selection rule the system highlight', () => {
  const sel = rules().filter(r => /::selection/.test(r));
  assert.deepEqual(sel, ['.term-compose-box::selection{background-color:Highlight']);
  assert.ok(rules().find(r => r.startsWith('.term-compose-box{')).includes('caret-color:auto'));
});

test('the quiet controls inside the box: the mic, Stop, the pill and Cancel at 36 px with 44 px hit areas, re-declared under .term-compose', () => {
  const want = ['.term-compose .voice-mic{position:relative;width:36px;height:36px;border:0;background:transparent;box-shadow:none;color:var(--soft)',
    '.term-compose .voice-mic:active{background:#1b2923;color:var(--text)',
    '.term-compose .voice-stop{position:relative;width:36px;height:36px;box-shadow:0 0 0 3px #c2efd01f',
    '.term-compose .voice-stop .icon{width:16px;height:16px',
    '.term-compose .voice-pill{height:36px;gap:10px;padding:0 8px 0 0;border:0;border-radius:18px;background:none;box-shadow:none',
    '.term-compose .voice-cancel{position:relative;width:36px;height:36px',
    ':is(.term-compose .voice-mic,.term-compose .voice-stop,.term-compose .voice-cancel)::before{content:"";position:absolute;inset:-4px;border-radius:50%'];
  want.forEach(w => assert.ok(rules().includes(w), w));
});

test('no motion but colour changes, and none under reduced motion; shape changes are instant', () => {
  const moving = rules().filter(r => /transition:/.test(r));
  assert.ok(moving.length >= 1);
  moving.forEach(r => assert.doesNotMatch(r.replace(/transition:none/g, ''), /transition:[^;]*(height|transform|grid|width|top|left|all)/, r));
  assert.ok(rules().some(r => /^\.term-compose \.voice-mic:active,\.term-compose \.voice-stop:active\{transform:none/.test(r)), 'the mic and Stop never shrink on a press');
  assert.match(C.STYLE, /@media \(prefers-reduced-motion:reduce\)\{\.term-compose,\.term-compose \*\{transition:none/);
  assert.equal(/animation/.test(C.STYLE), false, 'nothing pulses');
});

test('style(doc) puts the look in the page once, with its own id', () => {
  const r = rig();
  const styles = r.doc.head.children.filter(c => c.tagName === 'STYLE');
  assert.equal(styles.length, 1);
  assert.equal(styles[0].id, 'aidinal-phone-term-compose');
  assert.equal(styles[0].textContent, C.STYLE);
  C.createTermCompose({ win: r.w.win, doc: r.doc, orb: 'o2' });
  assert.equal(r.doc.head.children.filter(c => c.tagName === 'STYLE').length, 1);
  assert.equal(C.style(null), false);
});

// ---------- shapes ----------

test('shapeOf: the empty box is one row; any non-space character or Claude Code\'s own words stack it; frozen keeps what was', () => {
  assert.equal(C.shapeOf({ draft: '' }), 'row');
  assert.equal(C.shapeOf({ draft: '   \n ' }), 'row');
  assert.equal(C.shapeOf({ draft: 'h' }), 'stack');
  assert.equal(C.shapeOf({ draft: '', own: '"D:/a.jpg" ' }), 'stack');
  assert.equal(C.shapeOf({ draft: '', frozen: true, was: 'stack' }), 'stack');
  assert.equal(C.shapeOf({ draft: 'words', frozen: true, was: 'row' }), 'row');
  assert.equal(C.shapeOf({ draft: 'x', frozen: true, was: 'odd' }), 'stack', 'an unknown was is worked out again');
  assert.equal(C.shapeOf(null), 'row');
});

test('the first letter stacks the box in its own input handler, before any frame, and send shows; emptied it is one row again', () => {
  const r = rig();
  assert.deepEqual([r.box.el.getAttribute('data-shape'), r.box.send.hidden], ['row', true]);
  type(r.area, '   ');
  assert.deepEqual([r.box.el.getAttribute('data-shape'), r.box.send.hidden], ['row', true], 'spaces alone: still one row');
  type(r.area, 'h');
  assert.equal(r.w.pending(), 0, 'no frame asked for');
  assert.deepEqual([r.box.el.getAttribute('data-shape'), r.box.send.hidden], ['stack', false], 'the first letter: stacked, send shown');
  type(r.area, '');
  assert.deepEqual([r.box.el.getAttribute('data-shape'), r.box.send.hidden], ['row', true]);
  r.area.value = 'set by code';
  r.box.relayout();
  assert.equal(r.box.el.getAttribute('data-shape'), 'stack', 'a change made by code, then relayout');
});

test('the box hears its own input before anyone it is handed to, so a listener added later already sees the new shape', () => {
  const r = rig();
  let seen = '';
  r.area.addEventListener('input', () => { seen = r.box.el.getAttribute('data-shape'); });
  type(r.area, 'x');
  assert.equal(seen, 'stack');
});

test('Claude Code\'s own words stack the box and show send with an empty draft; taken away, one row again', () => {
  const r = rig();
  r.box.setOwn('"D:/work/kitchen.jpg" ');
  assert.deepEqual([r.box.el.getAttribute('data-shape'), r.box.send.hidden, r.q('.term-compose-own').hidden], ['stack', false, false]);
  assert.equal(r.area.getAttribute('aria-describedby'), 'term-own-o1', 'the hidden sentence describes the words while the line shows');
  r.box.setOwn('');
  assert.deepEqual([r.box.el.getAttribute('data-shape'), r.box.send.hidden, r.q('.term-compose-own').hidden], ['row', true, true]);
  assert.equal(r.area.hasAttribute('aria-describedby'), false);
});

test('setOwn writes the words only when they change, keeps the end of a long line, and takes control characters out', () => {
  const r = rig();
  const words = r.q('.term-compose-own-words');
  r.box.setOwn('abc');
  const first = words.childNodes[0];
  r.box.setOwn('abc');
  assert.equal(words.childNodes[0], first, 'the same words: not written again, so web/phone-voice.js is not woken');
  r.box.setOwn(`start ${'x'.repeat(3000)} end\u001b[2J`);
  assert.ok(words.textContent.endsWith(' end[2J'));
  assert.ok(words.textContent.length <= C.OWN_MOST);
});

// ---------- growth ----------

test('capOf: six lines at most, or what 40 percent of the frame leaves after the box\'s own parts and Claude Code\'s line, never under one line', () => {
  assert.equal(C.capOf({ frame: 640 }), 6 * LINE + PAD);
  assert.equal(C.capOf({ frame: 380 }), Math.floor(0.4 * 380) - 48);
  assert.equal(C.capOf({ frame: 380, own: 29 }), Math.floor(0.4 * 380) - 48 - 29);
  assert.equal(C.capOf({ frame: 100 }), 36);
  assert.equal(C.capOf({}), 6 * LINE + PAD, 'a frame not known yet: the six lines');
});

test('growth: one line, three, then ten capped at six lines and scrolling inside; never during a key wait', () => {
  const r = rig({ frame: 640 });
  const s = r.area.style;
  assert.deepEqual([s.height, s.overflowY], ['36px', 'hidden']);
  type(r.area, 'one\ntwo\nthree');
  assert.deepEqual([s.height, s.overflowY], [`${3 * LINE + PAD}px`, 'hidden']);
  type(r.area, Array(10).fill('line').join('\n'));
  assert.deepEqual([s.height, s.overflowY], [`${6 * LINE + PAD}px`, 'auto']);
  r.box.setWait(true, r.area.value);
  type(r.area, '');
  assert.equal(s.height, `${6 * LINE + PAD}px`, 'frozen in the wait');
});

test('the cap follows the frame: a 380 px frame holds fewer lines than a 640 px one, and Claude Code\'s own line takes its share with its 7 px inset', () => {
  const small = rig({ frame: 380 });
  type(small.area, Array(10).fill('line').join('\n'));
  assert.deepEqual([small.area.style.height, small.area.style.overflowY], [`${Math.floor(0.4 * 380) - 48}px`, 'auto']);
  const own = rig({ frame: 380 });
  own.q('.term-compose-own').rect = { height: 22 };
  own.box.setOwn('"D:/a.jpg" ');
  type(own.area, Array(10).fill('line').join('\n'));
  assert.equal(own.area.style.height, `${Math.floor(0.4 * 380) - 48 - 22 - 7}px`, 'the inset above the line is a margin now, outside its rect');
});

test('the frame\'s height changing refits the words (a ResizeObserver on the frame), and stop() lets it go', () => {
  const doc = pzDoc(), w = pzWin();
  const seen = [];
  w.win.ResizeObserver = class { constructor(fn) { this.fn = fn; seen.push(this); } observe(el) { this.el = el; } disconnect() { this.off = true; } };
  const frame = doc.createElement('div');
  frame.className = 'term-frame';
  frame.rect = { height: 640 };
  doc.body.append(frame);
  const box = C.createTermCompose({ win: w.win, doc, orb: 'o1' });
  frame.append(box.el);
  Object.defineProperty(box.area, 'scrollHeight', { get: () => 10 * LINE + PAD });
  box.area.value = Array(10).fill('line').join('\n');   // an empty box is one line, never measured (TD decision 14)
  box.relayout();
  assert.equal(box.area.style.height, `${6 * LINE + PAD}px`);
  assert.equal(seen[0].el, frame);
  frame.rect = { height: 380 };
  seen[0].fn([]);
  assert.equal(box.area.style.height, `${Math.floor(0.4 * 380) - 48}px`);
  box.stop();
  assert.equal(seen[0].off, true);
  assert.equal(box.el.parentNode, null);
});

// ---------- presses ----------

test('presses never move the focus: pointerdown and mousedown cancelled on the +, the mic, send, the own line, the padding and the commands list, never in the words', () => {
  const r = rig();
  const mic = r.doc.createElement('button');
  mic.className = 'voice-mic';
  r.box.voice.parentNode.insertBefore(mic, r.box.send);
  r.box.setOwn('words');
  r.box.setMenu([{ name: '/model', say: 'Switch model', selected: true }]);
  for (const target of [r.box.attach, mic, r.box.send, r.q('.term-compose-own'), r.box.el, r.q('.term-compose-cmd')]) {
    for (const kind of ['pointerdown', 'mousedown']) assert.equal(press(target, kind).defaultPrevented, true, `${kind} on ${target.className}`);
  }
  for (const kind of ['pointerdown', 'mousedown']) assert.equal(press(r.area, kind).defaultPrevented, false, `${kind} in the words`);
});

test('a click on the box\'s padding or its own line puts the focus in the words without scrolling; a click on a button does not', () => {
  const r = rig();
  press(r.box.el, 'click');
  assert.equal(r.doc.activeElement, r.area);
  assert.deepEqual(r.area.focusedWith, { preventScroll: true });
  r.doc.activeElement = null;
  r.box.setOwn('words');
  press(r.q('.term-compose-own'), 'click');
  assert.equal(r.doc.activeElement, r.area);
  r.doc.activeElement = null;
  press(r.box.attach, 'click');
  assert.equal(r.doc.activeElement, null, 'the + opens its picker, never the keyboard');
});

test('a send press calls onSend; a tap on a command calls onMenu with its name', () => {
  const r = rig();
  press(r.box.send, 'click');
  assert.deepEqual(r.sent, [1]);
  r.box.setMenu([{ name: '/model', say: 'Switch model', selected: true }, { name: '/mobile', say: 'Download the app', selected: false }]);
  press(r.q('.term-compose-cmd'), 'click');
  assert.deepEqual(r.menus, ['/model']);
});

// ---------- the commands list (older shape) ----------

test('setMenu: a group of command buttons above the box, the name and its description, the selected one marked, at most six around the selected; [] hides it', () => {
  const r = rig();
  const menu = r.q('.term-compose-menu');
  const items = Array.from({ length: 9 }, (_, i) => ({ name: `/cmd${i}`, say: `What command ${i} does`, selected: i === 7 }));
  r.box.setMenu(items);
  const cmds = menu.querySelectorAll('.term-compose-cmd');
  assert.equal(menu.hidden, false);
  assert.equal(cmds.length, 6);
  assert.ok(cmds.some(c => c.getAttribute('aria-current') === 'true' && c.textContent.startsWith('/cmd7')), 'the selected one is in the six');
  cmds.forEach(c => assert.equal(c.getAttribute('type'), 'button'));
  assert.deepEqual(cmds[0].children.map(k => k.className), ['term-compose-cmd-name', 'term-compose-cmd-say']);
  r.box.setMenu([{ name: 'not a command', say: 'x' }, { name: '/ok', say: 'fine' }, null]);
  assert.deepEqual(menu.querySelectorAll('.term-compose-cmd').map(c => c.children[0].textContent), ['/ok'], 'only names a tap may type');
  r.box.setMenu([]);
  assert.equal(menu.hidden, true);
  const look = rules().find(x => x.startsWith('.term-compose-menu{'));
  for (const part of ['position:absolute', 'bottom:calc(100% + 6px)', 'border-radius:16px', 'background:var(--panel)', 'border:1px solid var(--edge)']) assert.ok(look.includes(part), part);
  assert.ok(rules().some(x => x.startsWith('.term-compose-cmd-name{') && x.includes('font:14px/1.2 Consolas,monospace')));
  assert.ok(rules().some(x => x.startsWith('.term-compose-cmd-say{') && x.includes('color:var(--muted)') && x.includes('font-size:13px') && x.includes('text-overflow:ellipsis')));
  assert.ok(rules().some(x => x.startsWith('.term-compose-cmd[aria-current="true"]{') && x.includes('background:#1b2923')));
});

test('setMenu rebuilds only when the list changed, so the page is not woken by every read', () => {
  const r = rig();
  r.box.setMenu([{ name: '/model', say: 'Switch model', selected: true }]);
  const first = r.q('.term-compose-cmd');
  r.box.setMenu([{ name: '/model', say: 'Switch model', selected: true }]);
  assert.equal(r.q('.term-compose-cmd'), first);
});

// ---------- a key wait ----------

test('a key wait: the box freezes its shape and height, dims its edge, shows the set-aside words as a half-strength mirror, keeps the focus, and hides the +, send and an idle mic in place', () => {
  const r = rig();
  type(r.area, 'price the drying');
  r.area.focus();
  const height = r.area.style.height;
  r.box.setWait(true, 'price the drying');
  r.area.value = '';
  r.box.relayout();
  const held = r.q('.term-compose-held');
  assert.equal(r.box.el.classList.contains('is-waiting'), true);
  assert.deepEqual([held.hidden, held.textContent], [false, 'price the drying']);
  assert.equal(r.doc.activeElement, r.area, 'the focus stays in the words');
  assert.equal(r.box.attach.disabled, true, 'web/phone-attach.js ignores a disabled +');
  assert.deepEqual([r.box.el.getAttribute('data-shape'), r.area.style.height], ['stack', height], 'nothing moves');
  for (const want of ['.term-compose.is-waiting{border-color:var(--line)', '.term-compose.is-waiting .term-compose-box{opacity:0',
    '.term-compose.is-waiting :is(.attach,.send,.voice-mic){visibility:hidden']) assert.ok(rules().includes(want), want);
  assert.ok(rules().some(x => x.startsWith('.term-compose-held{') && x.includes('opacity:.5') && x.includes('pointer-events:none') && x.includes('grid-area:words')));
  assert.equal(/\.term-compose\.is-waiting[^{]*\{[^}]*display:none/.test(C.STYLE), false, 'never display:none');
  r.area.value = 'price the drying';
  r.box.setWait(false);
  assert.deepEqual([r.box.el.classList.contains('is-waiting'), held.hidden, held.textContent, r.box.attach.disabled], [false, true, '', false]);
  assert.equal(r.box.el.getAttribute('data-shape'), 'stack');
});

test('a key wait never grows the box: the set-aside copy takes the words\' frozen height and shows the part they showed, and lets it go when the wait ends', () => {
  const r = rig({ frame: 640 });
  const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the note`).join('\n');
  type(r.area, ten);
  r.area.scrollTop = 80;
  const held = r.q('.term-compose-held');
  Object.defineProperty(held, 'scrollHeight', { get: () => 10 * LINE + PAD });
  assert.equal(r.area.style.height, `${6 * LINE + PAD}px`);
  r.box.setWait(true, ten);
  assert.equal(held.style.height, `${6 * LINE + PAD}px`, 'the copy is as tall as the words were, so the grid row cannot grow');
  assert.equal(held.scrollTop, 80, 'the copy shows what the words showed');
  r.area.value = '';
  r.box.setWait(true, `${ten} more`);
  assert.equal(held.style.height, `${6 * LINE + PAD}px`, 'words put back during the wait keep the frozen height');
  assert.equal(held.scrollTop, 10 * LINE + PAD, 'and show their end');
  r.area.value = ten;
  r.box.setWait(false);
  assert.equal(held.style.height, '', 'thawed: the copy has no height of its own');
});

test('the commands list and the voice note lie above the transcript\'s text layer (6), xterm\'s helpers (7), the crop (8) and Jump and the corner (9); the box itself takes no z-index, so PY\'s pick row (8) still lies over it', () => {
  const menu = rules().find(x => x.startsWith('.term-compose-menu{'));
  const note = rules().find(x => x.startsWith('.term-compose>.voice-note{'));
  assert.ok(menu.includes('z-index:10'), menu);
  assert.ok(note.includes('z-index:10'), note);
  const box = rules().find(x => x.startsWith('.term-compose{'));
  assert.equal(/z-index|isolation|transform|filter|opacity|contain:/.test(box), false, 'the box makes no stacking context of its own');
});

// ---------- recording ----------

test('recording: in the row shape the microphone\'s part spans the whole row with the words hidden in place; in the stack shape it takes the controls row; the + hides in both', () => {
  const REC = ':has(.voice-pill:not([hidden]))';
  assert.ok(rules().includes(`.term-compose${REC} .term-compose-voice{grid-column:1/-1`));
  assert.ok(rules().includes(`.term-compose${REC} .attach{visibility:hidden`));
  assert.ok(rules().includes(`.term-compose[data-shape="row"]${REC} .term-compose-box{opacity:0`));
  assert.ok(rules().some(x => x.startsWith('.term-compose[data-shape="stack"]{') && x.includes('grid-template-areas:"own own own" "words words words" "plus . voice"')));
  assert.ok(rules().some(x => x.startsWith('.term-compose{') && x.includes('grid-template-areas:"plus words voice"')));
  assert.ok(rules().some(x => x.startsWith('.term-compose-voice{') && x.includes('grid-area:voice') && x.includes('display:flex')));
  assert.ok(rules().some(x => x.startsWith('.term-compose>.attach{') && x.includes('grid-area:plus')));
});

test('the voice error note sits above the box at its left in a card, leaving Jump\'s corner free', () => {
  const note = rules().find(x => x.startsWith('.term-compose>.voice-note{'));
  for (const part of ['position:absolute', 'left:0', 'bottom:calc(100% + 8px)', 'max-width:min(calc(100% - 52px),330px)', 'border:1px solid var(--line)', 'border-radius:12px',
    'background:var(--panel)', 'padding:8px 12px']) assert.ok(note.includes(part), part);
  assert.ok(rules().some(x => x.startsWith('.term-compose{') && x.includes('position:relative')));
});

test('Claude Code\'s own line: the soft colour, 16 px on 22 px, at most two lines cut at the top so the end near its caret shows', () => {
  const own = rules().find(x => x.startsWith('.term-compose-own{'));
  for (const part of ['grid-area:own', 'color:var(--soft)', 'font-size:16px', 'line-height:22px', 'max-height:44px', 'overflow:hidden', 'justify-content:flex-end',
    'flex-direction:column', 'margin:7px 8px 0', 'padding:0']) assert.ok(own.includes(part), part);
  assert.equal(/padding:(?!0[;}]|0$)/.test(own), false, 'no padding: the clip edge is the text\'s own edge, so a third line never shows cut above it');
});

// ---------- the page's own modules on it ----------

const voiceDom = require('./fixtures/phone/voice-dom');

test('web/phone-voice.js on the box: its mic and Stop go before send inside the microphone\'s part, its pill there too, and its note inside the box', () => {
  const voice = require('../web/phone-voice.js');
  const w = voiceDom.fakeWindow();
  const frame = w.build(['div', { class: 'term-frame' }]);
  w.doc.body.append(frame);
  const box = C.createTermCompose({ win: w.win, doc: w.doc, orb: 'o1' });
  frame.append(box.el);
  const v = voice.createVoice({ win: w.win, doc: w.doc });
  v.scan();
  try {
    const part = w.doc.querySelector('.term-compose-voice');
    assert.deepEqual(part.children.map(c => c.className.split(' ')[0]), ['voice-pill', 'term-voice-box', 'voice-mic', 'voice-stop', 'send']);
    assert.equal(box.el.children.at(-1).className, 'voice-note', 'its note right after the microphone\'s part, inside the box');
    assert.equal(w.doc.querySelectorAll('.voice-mic').length, 1, 'one mic: the words themselves carry no data-voice');
  } finally { v.destroy(); }
});

test('web/phone-attach.js on the box: a tap on the + opens its picker for the terminal, and its ring and line come from the new +', async t => {
  const attach = require('../web/phone-attach.js');
  const w = voiceDom.fakeWindow();
  w.doc.root.listeners = w.doc.listeners;
  w.win.CustomEvent = class extends voiceDom.FakeEvent { constructor(type, init = {}) { super(type, init); this.detail = init.detail; } };
  const view = w.build(['div', { class: 'term-view' }, ['div', { class: 'term-frame' }]]);
  w.doc.body.append(view);
  const box = C.createTermCompose({ win: w.win, doc: w.doc, orb: 'main' });
  view.children[0].append(box.el);
  const xhrs = [];
  w.win.XMLHttpRequest = class { constructor() { this.upload = {}; this.headers = {}; xhrs.push(this); } open(m, u) { this.url = u; } setRequestHeader(k, v) { this.headers[k] = v; } send(b) { this.body = b; } };
  const lines = [];
  view.addEventListener('aidinal-attach', e => lines.push(e.detail.text));
  const a = attach.createAttach({ win: w.win, doc: w.doc });
  a.scan();
  t.after(() => a.destroy());
  assert.equal(attach.keyOf(box.attach), 'term:main');
  a.pick('term:main', [{ name: 'Scope.pdf', type: 'application/pdf', size: 3000, slice: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }) }]);
  await voiceDom.flush(10);
  assert.equal(xhrs[0].url, '/api/phone/orb/main/files?into=term');
  assert.equal(box.attach.getAttribute('data-attach-state'), 'sending', 'the ring on the new +');
  assert.deepEqual(lines, ['Sending the PDF.'], 'the line bubbles up to the view');
  box.attach.disabled = true;
  assert.equal(a.count('term:main'), 1);
});

// ---------- boundaries ----------

test('createTermCompose needs a page to draw in; stop() takes it off the page and deafens it', () => {
  assert.throws(() => C.createTermCompose({}), /needs/);
  assert.throws(() => C.createTermCompose(null), /needs/);
  const r = rig();
  r.box.stop();
  r.box.stop();
  assert.equal(r.box.el.parentNode, null);
  press(r.box.send, 'click');
  assert.deepEqual(r.sent, [], 'deaf after stop');
});
