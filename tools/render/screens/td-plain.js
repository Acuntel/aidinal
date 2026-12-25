'use strict';
// Round TD (decisions 3, 4 and 13 to 15): the Plain box is the terminal's box, rendered hidden on the real phone page
// (tools/render/harness.js), which loads web/phone-compose.js. Only a visual viewport stand-in (the keyboard) and a
// made-up microphone (a tone from the page's own Web Audio) are injected; focus is emulated through CDP, so :focus-visible
// matches in the hidden window. Uploads and the voice route are answered or held open here; nothing leaves this computer.
// At 390, 320 and 430 by 844, on the home's bar and on an orb's sheet (W the width, L home or sheet):
//   td-plain-L-tap-W.png        the first tap: a touch on words not focused yet, then its click (nothing scrolls)
//   td-plain-L-empty-W.png      empty and focused: one 48 px row, the + | the placeholder | the mic, no send; the focus
//                               look on the box's edge (the four 2 px bands inside it measured in the picture)
//   td-plain-L-word-W.png       "Fix": the words on their own full-width line at the top, the +, the mic and send under them
//   td-plain-L-lines3-W.png     three lines: words 80, the box 128
//   td-plain-L-lines6-W.png     ten lines: capped at six (146), scrolling inside, the box 194
//   td-plain-L-keyboard-W.png   the keyboard up (336): the bar right on it, the words still capped at six lines
//   td-plain-L-chip-W.png       a file attached, no words: one row with send shown
//   td-plain-L-chip-words-W.png the file and words: stacked, the chip above the box
//   td-plain-L-rec-row-W.png    recording from the empty box: the pill across the row, the + hidden in place, the words kept
//   td-plain-L-rec-stack-W.png  words typed while it records: the words in sight above the pill
//   td-plain-L-dictated-W.png   two recordings written down: each one's words once, at the caret
//   td-plain-L-writing-W.png    "Writing it down." in the controls row
//   td-plain-L-note-W.png       the microphone's note under the box
//   td-plain-L-offline-W.png    offline: the +, the words and the mic off
//   td-plain-L-hold-W.png       a file still going up when send is pressed: send held at half strength
// and on the home at 390: td-plain-home-shown-390.png (three lines set while the home shows Terminal, then Plain: the box
// fitted in the first frame it shows); td-plain-sideways.png (844 by 390: the cap 108); td-plain-wide.png (1024 by 768:
// the bar across the right pane, stacked). td-plain.json holds every number checked. Every word is made up.
const fs = require('fs');
const path = require('path');
const { nativeImage } = require('electron');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const FEED = require('../feed-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTHS = Object.freeze([390, 320, 430]);
const HEIGHT = 844;
const KEYBOARD_PX = 336;
const SETTLE_MS = 450;
const GLIDE_MS = 500;
const MINUTE = 60 * 1000;
const SLACK = 0.5;
const FOCUS_RGB = Object.freeze([185, 244, 207]);
const NEAR = 40, BAND_SHARE = 0.25;
const BOX = Object.freeze({ row: 48, one: 84, three: 128, six: 194, words3: 80, cap: 146, sideways: 108, inset: 6, mic: 36, hit: 44 });
const THREE = 'Use the second price column.\nRound tax half up to the cent.\nThen run the tests again.';
const TEN = Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the note`).join('\n');
const HEARD = Object.freeze(['for Lincoln Park', 'and the dryer readings']);
const ID = Object.freeze({ main: 'AAAAAAAAAAAAAAAAAAAAAA', o1: 'BBBBBBBBBBBBBBBBBBBBBB' });

function state(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'idle', done: ['Added the rooms'],
      at: now - MINUTE, feed: FEED.HISTORY }],
    peers: [], colors: {}, lines: [], mockable: new Set(), hub: { busy: false, chat: [] },
  });
}

// The routes; sw holds what the screen switches as it goes: uploads answered or held, the voice route's words (or held
// open while it writes it down, or refused), and the state route down for Offline.
function routes(kit, sw) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => (sw.down ? { status: 503, body: {} } : state(Date.now())));
  kit.route('GET /api/phone/orb/main/feed', () => ({ v: 1, orb: 'main', items: FEED.HISTORY.slice(-6), earlier: [] }));
  kit.route('GET /api/phone/orb/o1/feed', () => ({ v: 1, orb: 'o1', items: FEED.HISTORY, earlier: [] }));
  kit.route('GET /api/phone/orb/main/term', () => ({ sse: true }));
  kit.route('GET /api/phone/orb/o1/model', () => ({ current: 'fable', items: [{ id: 'fable', name: 'Claude Fable 5.2', short: 'Fable', color: '#e2620e', kind: 'claude', on: true, say: '' }] }));
  kit.route('GET /api/phone/orb/main/model', () => ({ current: 'opus', items: [{ id: 'opus', name: 'Claude Opus', short: 'Opus', color: '#7c4dff', kind: 'claude', on: true, say: '' }] }));
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: 'sam-main', items: [{ id: 'sam-main', label: 'Main', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }],
    usage: { account: { id: 'sam-main' }, week: { used: 0.41 } } }));
  kit.route('POST /api/phone/orb/main/size', () => ({ ok: true }));
  for (const orb of ['main', 'o1']) {
    kit.route(`POST /api/phone/orb/${orb}/files`, () => (sw.files === 'hold' ? { sse: true } : { id: ID[orb], kind: 'text', name: 'room-notes.txt', size: 28 }));
    kit.route(`POST /api/phone/orb/${orb}/files/${ID[orb]}/drop`, () => ({ ok: true }));
  }
  kit.route('POST /api/phone/voice', () => (sw.voice === 'fail' ? { status: 503, body: {} } : sw.voice ? { text: sw.voice } : { sse: true }));
}

// Runs in the page before its own scripts: a visual viewport the screen moves, and a drawn keyboard in its room. No
// keyboard height is kept from an earlier page (web/phone-viewport.js keeps one once a keyboard rests under a box), so a
// box focused with no keyboard here is never placed ahead and held at it: the keyboard comes only where a shot sets it
// (td-keyboard.js and td-int.js check the placement from a kept height).
function keyboardStub() {
  try { localStorage.removeItem('aidinal-phone-kb'); } catch (e) { /* nothing kept to clear */ }
  const vv = new EventTarget();
  let kb = 0;
  Object.defineProperties(vv, { height: { get: () => window.innerHeight - kb }, width: { get: () => window.innerWidth }, offsetTop: { get: () => 0 }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 } });
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv });
  window.__keyboard = px => {
    kb = px;
    let pad = document.getElementById('render-keyboard');
    if (!pad) { pad = document.createElement('div'); pad.id = 'render-keyboard'; document.body.append(pad); }
    pad.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:99;background:linear-gradient(#2c3035,#232629);border-top:1px solid #3a3f44`;
    pad.hidden = !px;
    vv.dispatchEvent(new Event('resize'));
  };
}

// Runs in the page before its own scripts: getUserMedia answers a made-up tone, so a recording shows its level.
function fakeMicrophone() {
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
    const ac = new AudioContext(), osc = ac.createOscillator(), level = ac.createGain(), out = ac.createMediaStreamDestination();
    osc.frequency.value = 220;
    const t0 = ac.currentTime + 0.02;
    for (let i = 0; i < 600; i++) level.gain.setValueAtTime(0.02 + 0.12 * Math.abs(Math.sin(i / 3)), t0 + i / 30);
    osc.connect(level).connect(out); osc.start(t0);
    await ac.resume().catch(() => {});
    return out.stream;
  } });
}

const run = (fn, ...args) => `(${fn.toString()})(${args.map(a => JSON.stringify(a)).join(', ')})`;

// In the page: the box in a bar, as drawn.
function lookOf(scope) {
  const form = document.querySelector(`${scope} form.composer`);
  if (!form) return null;
  const box = form.querySelector('.msg-box'), words = form.querySelector('.msg-words');
  const R = el => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
  const shown = el => Boolean(el) && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
  const hit = el => { const b = el.getBoundingClientRect(), pre = getComputedStyle(el, '::before'); const out = pre.content !== 'none' && pre.position === 'absolute' ? Math.max(0, -parseFloat(pre.top) || 0) : 0; return Math.round(Math.min(b.width, b.height) + 2 * out); };
  const plus = form.querySelector('.attach'), mic = form.querySelector('.voice-mic'), send = form.querySelector('.send'), pill = form.querySelector('.voice-pill');
  const chips = form.querySelector('.attach-chips'), note = form.parentElement.querySelector('.voice-note'), ws = getComputedStyle(words), cs = getComputedStyle(box);
  const small = [...document.querySelectorAll('textarea, input')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.id || e.className);
  return {
    shape: box.getAttribute('data-shape'), box: R(box), bar: R(form.parentElement), words: R(words), overflowY: ws.overflowY, wordsOpacity: Number(ws.opacity),
    focus: document.activeElement === words, size: ws.fontSize, line: ws.lineHeight, radius: cs.borderTopLeftRadius, value: words.value,
    order: [...box.children].map(c => c.className.split(' ')[0]), plus: shown(plus) ? R(plus) : null, plusVisibility: getComputedStyle(plus).visibility,
    mic: shown(mic) ? R(mic) : null, send: shown(send) ? R(send) : null, sendHold: send.hasAttribute('data-hold'), sendOpacity: Number(getComputedStyle(send).opacity),
    pill: shown(pill) ? R(pill) : null, chips: shown(chips) && chips.querySelector('.attach-chip') ? R(chips) : null, writing: shown(form.querySelector('.voice-writing')),
    note: shown(note) ? R(note) : null, hits: [...box.querySelectorAll('button')].filter(shown).map(b => ({ cls: b.className.split(' ')[0], hit: hit(b) })),
    off: { plus: plus.disabled, words: words.disabled, mic: mic ? mic.disabled : null }, outline: cs.outlineStyle, border: cs.borderTopColor, shadow: cs.boxShadow, small,
  };
}

// In the page: words put in by the module's own set (as a sender or a draft does) or typed (a bubbling input), and a
// listener on the document that notes the box's shape when it hears the input, as every bubble listener would.
function typeIn(scope, text) {
  const words = document.querySelector(`${scope} .msg-words`), box = words.closest('.msg-box'), before = document.activeElement;
  const heard = [];
  const note = () => heard.push(box.getAttribute('data-shape'));
  document.addEventListener('input', note);
  words.value = text;
  words.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  document.removeEventListener('input', note);
  return { heard, same: document.activeElement === before };
}

// In the page: the first tap as iOS orders it (a touch pointerdown, then mousedown and click) on words not focused yet.
function firstTap(scope) {
  const words = document.querySelector(`${scope} .msg-words`);
  if (document.activeElement) document.activeElement.blur();
  const tops = () => [...document.querySelectorAll('*')].map(e => e.scrollTop).join(',') + `|${window.scrollY}`;
  const before = tops();
  const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true });
  words.dispatchEvent(down);
  const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  words.dispatchEvent(mouse);
  words.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return { downCancelled: down.defaultPrevented, mouseCancelled: mouse.defaultPrevented, focus: document.activeElement === words, caret: [words.selectionStart, words.selectionEnd],
    length: words.value.length, still: tops() === before };
}

// In the page: back to Plain on the home after its hidden bar was filled, sampling after paint until the box shows.
function shownFirstFrame() {
  return new Promise(resolve => {
    const words = document.querySelector('#say-text'), box = words.closest('.msg-box'), ch = new MessageChannel();
    let n = 0;
    ch.port1.onmessage = () => {
      if (words.getClientRects().length) { resolve({ frames: n, words: words.getBoundingClientRect().height, box: box.getBoundingClientRect().height, shape: box.getAttribute('data-shape') }); return; }
      if (++n > 120) { resolve(null); return; }
      requestAnimationFrame(() => ch.port2.postMessage(0));
    };
    document.querySelector('[data-act="main-tab"][data-tab="plain"]').click();
    requestAnimationFrame(() => ch.port2.postMessage(0));
  });
}

// The share of pixels within NEAR of the focus colour in each side of the 2 px band just inside the box's rounded edge,
// from the picture (the bitmap is BGRA): every device pixel whose centre lies up to 2 CSS px inside the edge (from one
// device pixel outside it, as the edge is drawn on whole device pixels), the left and right sides the two round ends,
// the top and bottom the straight runs between them.
function bandsOf(file, rect, scale, radius = 24) {
  const img = nativeImage.createFromPath(file), { width, height } = img.getSize(), buf = img.toBitmap();
  const isFocus = (x, y) => { const i = (y * width + x) * 4; return Math.abs(buf[i + 2] - FOCUS_RGB[0]) <= NEAR && Math.abs(buf[i + 1] - FOCUS_RGB[1]) <= NEAR && Math.abs(buf[i] - FOCUS_RGB[2]) <= NEAR; };
  const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2, hw = rect.w / 2 - radius, hh = rect.h / 2 - radius;
  // how far a point lies inside the rounded rectangle, in CSS px (negative outside)
  const depth = (px, py) => { const qx = Math.abs(px - cx) - hw, qy = Math.abs(py - cy) - hh; return radius - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0); };
  const sides = { top: [0, 0], bottom: [0, 0], left: [0, 0], right: [0, 0] };
  for (let y = Math.max(0, Math.floor(rect.y * scale) - 2); y <= Math.min(height - 1, Math.ceil((rect.y + rect.h) * scale) + 2); y++) {
    for (let x = Math.max(0, Math.floor(rect.x * scale) - 2); x <= Math.min(width - 1, Math.ceil((rect.x + rect.w) * scale) + 2); x++) {
      const px = (x + 0.5) / scale, py = (y + 0.5) / scale, d = depth(px, py);
      if (d < -1 / scale || d >= 2) continue;
      const side = px < rect.x + radius ? 'left' : px > rect.x + rect.w - radius ? 'right' : py < cy ? 'top' : 'bottom';
      sides[side][0] += 1;
      if (isFocus(x, y)) sides[side][1] += 1;
    }
  }
  return Object.fromEntries(Object.entries(sides).map(([k, [all, hit]]) => [k, all ? Math.round(1000 * hit / all) / 1000 : 0]));
}

const inside = (a, b) => Boolean(a && b) && a.x >= b.x - SLACK && a.y >= b.y - SLACK && a.x + a.w <= b.x + b.w + SLACK && a.y + a.h <= b.y + b.h + SLACK;
const near = (a, b, d = 1) => Math.abs(a - b) <= d;

// The checks every shot takes: no field under 16 px (the hidden voice box included), the +, the mic and send inside the
// box, the mic 36 by 36, every hit area 44 at least, the words 16 on 22, the radius 24, no page errors.
function common(kit, file, s, page, allowed) {
  const why = [];
  if (s.small.length) why.push(`a field under 16 px: ${s.small.join(', ')}`);
  for (const [name, at] of [['+', s.plus], ['mic', s.mic], ['send', s.send]]) if (at && !inside(at, s.box)) why.push(`the ${name} lies outside the box`);
  if (s.mic && (Math.round(s.mic.w) !== BOX.mic || Math.round(s.mic.h) !== BOX.mic)) why.push(`the mic is ${s.mic.w} by ${s.mic.h}`);
  s.hits.filter(h => h.hit < BOX.hit).forEach(h => why.push(`${h.cls} takes ${h.hit} px`));
  if (s.size !== '16px' || s.line !== '22px' || s.radius !== '24px') why.push(`the words ${s.size} on ${s.line}, radius ${s.radius}`);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message) && !(allowed && allowed.test(l.message))).map(l => l.message);
  if (errors.length) why.push(`the page logged: ${errors.join(' ')}`);
  why.forEach(w => kit.fail(`${file}: ${w}. ${JSON.stringify(s)}`));
}

async function shoot(kit, page, ctx, name, allowed) {
  await page.wait(SETTLE_MS);
  const s = await page.js(run(lookOf, ctx.scope));
  const file = `td-plain-${ctx.layout}-${name}-${ctx.width}.png`;
  const taken = await page.shot(file);
  if (!s) { kit.fail(`${file}: there is no box in ${ctx.scope}.`); return null; }
  common(kit, file, s, page, allowed);
  ctx.out[file] = s;
  return { ...s, file: taken.file };
}
const check = (kit, ctx, name, ok, s) => { if (!ok) kit.fail(`td-plain-${ctx.layout}-${name}-${ctx.width}.png: ${JSON.stringify(s)}`); };

async function openPage(kit, width, height) {
  const page = await kit.open({ path: '/phone', width, height, background: '#0a0f0e', inject: [`(${keyboardStub.toString()})();`, `(${fakeMicrophone.toString()})();`] });
  const dbg = page.win.webContents.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.until("document.getElementById('app').dataset.mode === 'online' && !!window.AidinalPhoneCompose", 20000);
  return page;
}

async function openLayout(kit, layout, width) {
  const page = await openPage(kit, width, HEIGHT);
  if (layout === 'sheet') {
    await page.js("localStorage.setItem('aidinal-phone-tab', 'plain'); document.querySelector('[data-act=\"orb\"][data-orb=\"0\"]').click(); true");
    await page.until("!!document.querySelector('.sheet .tell-bar .msg-words')");
  }
  const scope = layout === 'sheet' ? '.sheet .tell-bar' : '[data-part="composer"]';
  await page.until(`!!document.querySelector('${scope} .msg-voice .voice-mic')`);
  await page.js(layout === 'home' ? 'window.scrollTo(0, document.documentElement.scrollHeight); true' : "(() => { const p = document.querySelector('.sheet .plain'); p.scrollTop = p.scrollHeight; return true; })()");
  return { page, scope };
}

const focusWords = scope => `(() => { const w = document.querySelector('${scope} .msg-words'); w.focus({ preventScroll: true }); return document.activeElement === w; })()`;
const setWords = (scope, text) => `(() => { const w = document.querySelector('${scope} .msg-words'); window.AidinalPhoneCompose.set(w, ${JSON.stringify(text)}, window); return true; })()`;

// The first tap, the empty box with its focus look, and the growth to six lines.
async function growth(kit, page, ctx) {
  await page.js(setWords(ctx.scope, 'Fix the tax'));
  const tap = await page.js(run(firstTap, ctx.scope));
  ctx.out[`tap-${ctx.layout}-${ctx.width}`] = tap;
  await shoot(kit, page, ctx, 'tap');
  check(kit, ctx, 'tap', tap.downCancelled && tap.mouseCancelled && tap.focus && tap.caret[0] === tap.length && tap.caret[1] === tap.length && tap.still, tap);
  await page.js(setWords(ctx.scope, ''));
  await page.js(focusWords(ctx.scope));
  const empty = await shoot(kit, page, ctx, 'empty');
  check(kit, ctx, 'empty', empty.shape === 'row' && near(empty.box.h, BOX.row) && empty.order.join() === 'msg-words,attach,msg-voice' && !empty.send && empty.plus && empty.mic
    && empty.plus.x < empty.words.x && empty.mic.x > empty.words.x, empty);
  const bands = bandsOf(empty.file, empty.box, kit.scale);
  ctx.out[`bands-${ctx.layout}-${ctx.width}`] = bands;
  check(kit, ctx, 'empty', empty.outline === 'none' && empty.border === 'rgb(185, 244, 207)' && empty.shadow.includes('rgb(185, 244, 207) 0px 0px 0px 1px inset')
    && Object.values(bands).every(v => v >= BAND_SHARE), { look: [empty.outline, empty.border, empty.shadow], bands });
  const typed = await page.js(run(typeIn, ctx.scope, 'Fix'));
  const word = await shoot(kit, page, ctx, 'word');
  const row = [word.plus, word.mic, word.send];
  check(kit, ctx, 'word', typed.heard.join() === 'stack' && typed.same && word.focus && word.shape === 'stack' && near(word.box.h, BOX.one) && near(word.words.x, word.box.x + BOX.inset)
    && word.words.w >= word.box.w - 2 * BOX.inset - SLACK && row.every(b => b && b.y >= word.words.y + word.words.h - SLACK && near(b.y, row[0].y)), { typed, word });
  await page.js(run(typeIn, ctx.scope, THREE));
  const three = await shoot(kit, page, ctx, 'lines3');
  check(kit, ctx, 'lines3', near(three.words.h, BOX.words3, SLACK) && near(three.box.h, BOX.three) && three.overflowY === 'hidden', three);
  await page.js(run(typeIn, ctx.scope, TEN));
  const six = await shoot(kit, page, ctx, 'lines6');
  check(kit, ctx, 'lines6', near(six.words.h, BOX.cap, SLACK) && near(six.box.h, BOX.six) && six.overflowY === 'auto', six);
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  await page.wait(GLIDE_MS);
  const kb = await shoot(kit, page, ctx, 'keyboard');
  check(kit, ctx, 'keyboard', near(kb.bar.y + kb.bar.h, HEIGHT - KEYBOARD_PX) && near(kb.words.h, BOX.cap, SLACK), kb);
  await page.js('window.__keyboard(0); true');
  await page.wait(GLIDE_MS);
}

// A chip with and without words, then a recording in both shapes, two recordings written down, and "Writing it down."
async function chipsAndVoice(kit, page, ctx, sw) {
  const key = ctx.layout === 'home' ? 'say' : 'tell:o1';
  await page.js(run(typeIn, ctx.scope, ''));
  await page.js(`window.AidinalPhoneAttach.pick(${JSON.stringify(key)}, [new File(['Kitchen 12 by 14, ceiling 8.'], 'room-notes.txt', { type: 'text/plain' })]); true`);
  await page.until(`!!document.querySelector('${ctx.scope} .attach-chip[data-state="ready"]')`, 8000).catch(() => kit.fail(`${ctx.layout} ${ctx.width}: the chip never got ready.`));
  const chip = await shoot(kit, page, ctx, 'chip');
  check(kit, ctx, 'chip', chip.shape === 'row' && chip.send && near(chip.box.h, BOX.row) && chip.chips, chip);
  await page.js(run(typeIn, ctx.scope, 'Look at the notes'));
  const chipWords = await shoot(kit, page, ctx, 'chip-words');
  check(kit, ctx, 'chip-words', chipWords.shape === 'stack' && chipWords.send && chipWords.chips && chipWords.chips.y + chipWords.chips.h <= chipWords.box.y + SLACK, chipWords);
  await page.js(`window.AidinalPhoneAttach.clear(${JSON.stringify(key)}); true`);
  await page.js(run(typeIn, ctx.scope, ''));
  await page.js(focusWords(ctx.scope));
  await page.js(`document.querySelector('${ctx.scope} .voice-mic').click(); true`);
  await page.until(`(document.querySelector('${ctx.scope} .voice-pill') || {}).dataset.phase === 'recording'`, 8000);
  await page.wait(900);
  const recRow = await shoot(kit, page, ctx, 'rec-row');
  check(kit, ctx, 'rec-row', recRow.shape === 'row' && recRow.pill && recRow.pill.w >= recRow.box.w - 60 && recRow.plusVisibility === 'hidden' && recRow.wordsOpacity === 0 && recRow.focus
    && near(recRow.box.h, BOX.row), recRow);
  await page.js(run(typeIn, ctx.scope, 'then the readings'));
  const recStack = await shoot(kit, page, ctx, 'rec-stack');
  check(kit, ctx, 'rec-stack', recStack.shape === 'stack' && recStack.pill && recStack.words.y + recStack.words.h <= recStack.pill.y + SLACK && recStack.focus && recStack.wordsOpacity === 1, recStack);
  for (const heard of HEARD) {
    sw.voice = heard;
    await page.js(`(() => { const w = document.querySelector('${ctx.scope} .msg-words'); w.setSelectionRange(w.value.length, w.value.length); const s = document.querySelector('${ctx.scope} .voice-stop'); if (s && !s.hidden) s.click(); return true; })()`);
    await page.until(`document.querySelector('${ctx.scope} .msg-words').value.includes(${JSON.stringify(heard)})`, 10000).catch(() => kit.fail(`${ctx.layout} ${ctx.width}: "${heard}" never landed.`));
    if (heard !== HEARD[HEARD.length - 1]) {
      await page.js(`document.querySelector('${ctx.scope} .voice-mic').click(); true`);
      await page.until(`(document.querySelector('${ctx.scope} .voice-pill') || {}).dataset.phase === 'recording'`, 8000);
      await page.wait(900);
    }
  }
  const dictated = await shoot(kit, page, ctx, 'dictated');
  const once = HEARD.every(h => dictated.value.split(h).length === 2);
  check(kit, ctx, 'dictated', dictated.value === `then the readings ${HEARD.join(' ')}` && once && dictated.focus, dictated);
  sw.voice = '';
  await page.js(`document.querySelector('${ctx.scope} .voice-mic').click(); true`);
  await page.until(`(document.querySelector('${ctx.scope} .voice-pill') || {}).dataset.phase === 'recording'`, 8000);
  await page.wait(900);
  await page.js(`document.querySelector('${ctx.scope} .voice-stop').click(); true`);
  await page.until(`(document.querySelector('${ctx.scope} .voice-pill') || {}).dataset.phase === 'writing'`, 8000);
  const writing = await shoot(kit, page, ctx, 'writing');
  check(kit, ctx, 'writing', writing.writing && writing.focus, writing);
  await page.js(`document.querySelector('${ctx.scope} .voice-cancel').click(); true`);
  await page.until(`!document.querySelector('${ctx.scope} .voice-pill:not([hidden])')`, 8000);
}

// The microphone's note, Offline, then a file still going up when send is pressed.
async function noteOfflineHold(kit, page, ctx, sw) {
  const key = ctx.layout === 'home' ? 'say' : 'tell:o1', allowed = /Failed to load resource: the server responded with a status of 503/;
  sw.voice = 'fail';
  await page.js(run(typeIn, ctx.scope, ''));
  await page.js(`document.querySelector('${ctx.scope} .voice-mic').click(); true`);
  await page.until(`(document.querySelector('${ctx.scope} .voice-pill') || {}).dataset.phase === 'recording'`, 8000);
  await page.wait(900);
  await page.js(`document.querySelector('${ctx.scope} .voice-stop').click(); true`);
  await page.until(`(() => { const n = document.querySelector('${ctx.scope} .voice-note'); return Boolean(n && !n.hidden); })()`, 10000).catch(() => kit.fail(`${ctx.layout} ${ctx.width}: no voice note.`));
  const note = await shoot(kit, page, ctx, 'note', allowed);
  check(kit, ctx, 'note', note.note && note.note.y >= note.box.y + note.box.h - SLACK, note);
  sw.voice = '';
  sw.down = true;
  await page.js("document.activeElement && document.activeElement.blur(); window.dispatchEvent(new Event('online')); true");
  await page.until(`document.getElementById('app').dataset.mode === 'offline' && document.querySelector('${ctx.scope} .msg-words').disabled`, 15000)
    .catch(() => kit.fail(`${ctx.layout} ${ctx.width}: the page never went offline.`));
  const offline = await shoot(kit, page, ctx, 'offline', allowed);
  check(kit, ctx, 'offline', offline.off.plus && offline.off.words && offline.off.mic === true, offline);
  sw.down = false;
  await page.js("window.dispatchEvent(new Event('online')); true");
  await page.until(`document.getElementById('app').dataset.mode === 'online' && !document.querySelector('${ctx.scope} .msg-words').disabled`, 15000);
  sw.files = 'hold';
  await page.js(`window.AidinalPhoneAttach.pick(${JSON.stringify(key)}, [new File(['Dryer 3 at 42 percent.'], 'readings.txt', { type: 'text/plain' })]); true`);
  await page.js(run(typeIn, ctx.scope, 'Look at the readings'));
  await page.js(`document.querySelector('${ctx.scope} form.composer').requestSubmit(); true`);
  await page.until(`!!document.querySelector('${ctx.scope} .send[data-hold]')`, 8000).catch(() => kit.fail(`${ctx.layout} ${ctx.width}: send was never held.`));
  const hold = await shoot(kit, page, ctx, 'hold', allowed);
  check(kit, ctx, 'hold', hold.sendHold && near(hold.sendOpacity, 0.45, 0.01), hold);
  sw.files = 'answer';
}

async function layoutRun(kit, layout, width, out) {
  const sw = { files: 'answer', voice: '', down: false };
  routes(kit, sw);
  const { page, scope } = await openLayout(kit, layout, width);
  const ctx = { layout, width, scope, out };
  try {
    await growth(kit, page, ctx);
    await chipsAndVoice(kit, page, ctx, sw);
    await noteOfflineHold(kit, page, ctx, sw);
  } catch (e) { kit.fail(`td-plain ${layout} ${width}: ${e.message}`); } finally { page.close(); }
}

// The home's bar filled while the home shows Terminal (as a sender's give-back does), then Plain again.
async function shownAgain(kit, out) {
  const sw = { files: 'answer', voice: '', down: false };
  routes(kit, sw);
  const { page } = await openLayout(kit, 'home', 390);
  try {
    await page.js("document.querySelector('[data-act=\"main-tab\"][data-tab=\"term\"]').click(); true");
    await page.until("getComputedStyle(document.querySelector('[data-part=\"composer\"]')).display === 'none'", 8000);
    await page.js(setWords('[data-part="composer"]', THREE));
    const hidden = await page.js("(() => { const w = document.querySelector('#say-text'); return { shape: w.closest('.msg-box').getAttribute('data-shape'), height: w.style.height }; })()");
    const first = await page.js(`${shownFirstFrame.toString()}; shownFirstFrame()`);
    await page.wait(SETTLE_MS);
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    await page.wait(SETTLE_MS);
    await page.shot('td-plain-home-shown-390.png');
    out['td-plain-home-shown-390.png'] = { hidden, first };
    if (hidden.shape !== 'stack' || !first || !near(first.words, BOX.words3, SLACK) || !near(first.box, BOX.three)) kit.fail(`td-plain-home-shown-390.png: not fitted in the first frame it shows: ${JSON.stringify({ hidden, first })}`);
  } catch (e) { kit.fail(`td-plain shown again: ${e.message}`); } finally { page.close(); }
}

// Sideways with no keyboard (the cap 108), and the wide layout (the bar across the right pane, stacked).
async function wideRuns(kit, out) {
  for (const [file, width, height] of [['td-plain-sideways.png', 844, 390], ['td-plain-wide.png', 1024, 768]]) {
    const sw = { files: 'answer', voice: '', down: false };
    routes(kit, sw);
    const page = await openPage(kit, width, height);
    try {
      await page.until("!!document.querySelector('[data-part=\"composer\"] .msg-voice .voice-mic')");
      await page.js(focusWords('[data-part="composer"]'));
      await page.js(run(typeIn, '[data-part="composer"]', TEN));
      await page.wait(SETTLE_MS);
      const s = await page.js(run(lookOf, '[data-part="composer"]'));
      const pane = await page.js("(() => { const c = document.querySelector('[data-part=\"chat\"]'); const r = c.getBoundingClientRect(); return { layout: document.getElementById('app').dataset.layout || '', left: r.left, right: r.right }; })()");
      await page.shot(file);
      out[file] = { ...s, pane };
      common(kit, file, s, page);
      const cap = Math.max(36, Math.min(146, Math.floor(0.4 * height) - 48));
      if (s.shape !== 'stack' || !near(s.words.h, cap, SLACK) || s.overflowY !== 'auto') kit.fail(`${file}: ten lines are not stacked and capped at ${cap}: ${JSON.stringify(s)}`);
      if (width === 1024 && (pane.layout !== 'wide' || s.bar.x < pane.left - 1 || s.bar.x + s.bar.w > pane.right + 1)) kit.fail(`${file}: the bar is not in the right pane: ${JSON.stringify({ bar: s.bar, pane })}`);
    } catch (e) { kit.fail(`td-plain ${file}: ${e.message}`); } finally { page.close(); }
  }
}

async function tdPlainScreen(kit) {
  const out = {};
  for (const width of WIDTHS) for (const layout of ['home', 'sheet']) await layoutRun(kit, layout, width, out);
  await shownAgain(kit, out);
  await wideRuns(kit, out);
  kit.write('td-plain.json', out);
  return { shots: Object.keys(out).length };
}

module.exports = tdPlainScreen;
module.exports.bandsOf = bandsOf;   // tc-box.js measures the terminal box's focus look the same way
module.exports.FOCUS = Object.freeze({ rgb: FOCUS_RGB, near: NEAR, share: BAND_SHARE });
