'use strict';
// The TD round end to end (TD-INT step 6), rendered hidden (see tools/render/harness.js) at 390 by 844 (run it at
// --scale 3) on the real phone page with every lane joined: phone.html with every script it loads (web/phone-compose.js
// right after web/grow.js), an iPhone's coarse pointer first in its head, focus emulated through CDP (so :focus-visible
// matches as on a phone, where WebKit matches it on every focused field), the keyboard's height kept from an earlier
// launch (localStorage 'aidinal-phone-kb': 336 upright, 200 sideways), Claude Code 2.1.358's fullscreen shape from
// td-term.js's stand-in stream (its redraw can come late and in pieces), td-term.js's sampler of every painted frame
// (a MessageChannel message posted from requestAnimationFrame, read after paint) and its hook on each crop. Steps:
//   (a) E1, the focus look on four boxes (the sheet's terminal, the home's terminal, the sheet's Plain, the home's Plain
//       bar), the keyboard down and up: outline none, the border and the inset line in rgb(185, 244, 207), each of the
//       four 2 px bands inside the edge at least 25 percent that colour in the picture, the point 1 px under the box's
//       top the box or inside it (never the crop's cover), the same border and shadow on the terminal's box and Plain's
//   (b) E2, td-keyboard.js's checks (1) to (11) run on this page, and the real first tap (a touch pointerdown, then
//       mousedown and click, as iOS orders them) on the same four boxes: the pointerdown cancelled, the click focusing
//       with the caret at the end, no ancestor and no window scroll in any painted frame, the bars and tabs the page
//       shows inside the visible part, the pan UIKit would make 0, the box at the keyboard once placed
//   (c) E3 on the sheet and the home: opening 1 size post; every keyboard round 0 (instant twice, sliding 8 by 40 ms,
//       placed ahead from the kept height by the real first tap, a 55 px bar, 3 lines typed while up, a foot of 6 while
//       up, one that comes back short: 844 to 508 to 820 with the focus kept, then a blur, the page rested at 844); a room
//       120 px shorter and back with the keyboard down 1 each; the foot of 6 after the keyboard closes 1; a turn with the
//       keyboard up 1, then 1 after it closes, when the hidden window can be turned
//   (d) E4 in every painted frame of (c): td-term.js's checks (2) to (6): no words under the cover, the last row never
//       cut, no rule in sight, never cropped without the cover, the box at the crop's rest, no blank band, the gap from
//       the last row to Covort's box steady through each keyboard round, redraws in pieces and partial repaints, the pitch
//   (e) E5, td-plain.js's states run on this page at 320, 390 and 430 (first, before any page keeps a keyboard height),
//       and here: a state refetch while the words hold "Fix" unfocused (the part drawn again stacked with "Fix", no
//       painted frame in the row shape), Return on a touch page adding a line, Enter on a fine-pointer page sending,
//       and both boxes holding 10 lines with the keyboard up on the sheet (the terminal's at its cap from its frame,
//       about 76 px; Plain's at 146)
//   (f) E6, a paired computer (a fine pointer): the Plain box's new shapes, a mouse press on its words left alone, and
//       the terminal exactly as before (its dock, no Covort box, a claim for the keyboard)
// Pictures: tdi-look-<box>-kb<0|336>.png, tdi-tap-<box>.png, tdi-sheet-kbup.png, tdi-home-kbup.png, tdi-sheet-idle.png,
// tdi-turn-up.png, tdi-rerender.png, tdi-both-term-kbup.png, tdi-both-plain-kbup.png, tdi-fine-term.png and
// tdi-fine-plain.png, with td-keyboard's and td-plain's own; td-int.json holds every number. --only a,b,... runs some
// steps. Every name, path and number is made up; nothing leaves this computer and no real terminal runs.
const fs = require('fs');
const path = require('path');
const TC = require('./tc-term');
const TD = require('./td-term');
const tdKeyboard = require('./td-keyboard');
const tdPlain = require('./td-plain');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');

const P = TC.parts, T = TD.parts;
const ROOT = path.join(__dirname, '..', '..', '..');
const PAGE = '/phone-tdi', FINE = '/phone-tdi-fine';
const WIDTH = 390, HEIGHT = 844, KB = 336, BAR_PX = 55, SHORT_PX = 24, WIDE_KB = 200;
const GUESSES = Object.freeze({ portrait: KB, landscape: WIDE_KB });
const SHEET = '.sheet', HOME = '[data-part="chat"]', BAR = '[data-part="composer"]';
const FOCUS = Object.freeze({ rgb: 'rgb(185, 244, 207)', inset: 'rgb(185, 244, 207) 0px 0px 0px 1px inset', share: tdPlain.FOCUS.share });
const HOLD_MS = 1000, LOOK_MS = 400, SETTLE_MS = 900, GLIDE_MS = 500, ROUND_MS = 1500, SLIDE = Object.freeze({ steps: 8, every: 30 });
const HALF = 0.5, MINUTE = 60 * 1000;
const TEN = Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the scope`).join('\n');
// the four boxes: the words, the box, the bars and tabs the page shows, and where the box ends once placed
const BOXES = Object.freeze([
  { name: 'sheet-term', words: '.sheet .term-compose-box', box: '.sheet .term-compose', marks: ['.sheet .sheet-bar', '.sheet .tabs'], frame: '.sheet .term-frame', covers: true },
  { name: 'home-term', words: '[data-part="chat"] .term-compose-box', box: '[data-part="chat"] .term-compose', marks: ['.main-card .main-head', '.main-card .tabs'], frame: '.main-card .term-frame', covers: true, back: true },
  { name: 'sheet-plain', words: '.sheet .tell-bar .msg-words', box: '.sheet .tell-bar .msg-box', marks: ['.sheet .sheet-bar', '.sheet .tabs'], bar: '.sheet .tell-bar', covers: true },
  { name: 'home-plain', words: '#say-text', box: '[data-part="composer"] .msg-box', marks: ['.top', '.title'], bar: '[data-part="composer"]', glides: true },
]);

// ---------- in the page, before its own scripts ----------

// The kept keyboard heights, and the page's own measures (window.__tdi): a box's focus look, the first tap as iOS orders
// it, and a sampler of painted frames (dropped when one of the screen's scripts ran between the paint and the read).
function tdiKit(guesses) {
  try { localStorage.setItem('aidinal-phone-kb', JSON.stringify(guesses)); } catch (e) { /* the run checks the placement itself */ }
  // The page's own writes of its layout variables (web/phone-viewport.js) made outside a frame's callbacks, by a timer or
  // an event, land after one paint and are laid out only in the next frame, where the terminal's ResizeObserver rests
  // the box before that frame is painted; a sample read between such a write and the next frame measures a state never
  // painted, so it is marked as one a script changed (td-term.js's sampler drops it). A write inside a frame's callbacks
  // is laid out and painted in that frame, so it marks nothing.
  let inFrame = 0;
  const raf = window.requestAnimationFrame.bind(window), root = document.documentElement.style;
  window.requestAnimationFrame = cb => raf(ts => { inFrame += 1; try { cb(ts); } finally { inFrame -= 1; } });
  for (const k of ['setProperty', 'removeProperty']) {
    const real = root[k].bind(root);
    root[k] = (...a) => { if (!inFrame) { window.__seq = (window.__seq || 0) + 1; window.__offFrameWrites = (window.__offFrameWrites || 0) + 1; } return real(...a); };
  }
  const r1 = n => Math.round(n * 10) / 10, ids = new WeakMap();
  let next = 0;
  const idOf = el => { if (!el) return 0; if (!ids.has(el)) ids.set(el, (next += 1)); return ids.get(el); };
  const name = el => (el ? el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '') : null);
  const seen = () => { const v = window.visualViewport; return { top: v.offsetTop, bottom: v.offsetTop + v.height }; };
  const chain = sel => { const a = document.querySelector(sel), out = []; for (let el = a && a.parentElement; el; el = el.parentElement) out.push([name(el), r1(el.scrollTop)]); return [...out, ['window', r1(window.scrollY)]]; };
  const marks = sels => sels.map(sel => {
    const el = document.querySelector(sel);
    if (!el) return { sel, absent: true };
    const r = el.getBoundingClientRect(), v = seen(), shown = getComputedStyle(el).display !== 'none' && r.height > 0;
    return { sel, top: r1(r.top), bottom: r1(r.bottom), shown, inside: !shown || (r.top >= v.top - 0.5 && r.bottom <= v.bottom + 0.5) };
  });
  const rectOf = sel => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, bottom: r1(r.bottom) }; };
  const vars = () => { const s = document.documentElement.style, d = document.documentElement.dataset; return { vvh: s.getPropertyValue('--vvh'), kb: s.getPropertyValue('--kb'), keyboard: d.keyboard || '', room: d.room || '' }; };
  const t = { frames: null, spec: null, dirty: false, dropped: 0 };
  t.look = sel => {
    const box = document.querySelector(sel);
    if (!box) return null;
    const cs = getComputedStyle(box), r = box.getBoundingClientRect(), words = box.querySelector('textarea:not(.vh)');
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 1);
    return { rect: { x: r.left, y: r.top, w: r.width, h: r.height }, outline: cs.outlineStyle, border: cs.borderTopColor, borderWidth: cs.borderTopWidth, shadow: cs.boxShadow,
      radius: cs.borderTopLeftRadius, hit: name(hit), hitInside: Boolean(hit) && (hit === box || box.contains(hit)), hitCrop: Boolean(hit && hit.closest('.term-crop')),
      focused: document.activeElement === words, vars: vars() };
  };
  // the first tap: a touch pointerdown, then mousedown and click on words not focused yet; then, in the same task, where
  // UIKit would pan to (the field's rect at focus against the keyboard to come) and the page's own marks
  t.tap = (sel, kb) => {
    t.dirty = true;
    const words = document.querySelector(sel);
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const before = chain(sel);
    const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true });
    words.dispatchEvent(down);
    const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    words.dispatchEvent(mouse);
    words.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const f = words.getBoundingClientRect();
    return { downCancelled: down.defaultPrevented, mouseCancelled: mouse.defaultPrevented, focus: document.activeElement === words, caret: [words.selectionStart, words.selectionEnd],
      length: words.value.length, fieldBottom: r1(f.bottom), pan: Math.max(0, Math.round(f.bottom + 8 - (innerHeight - kb))), vars: vars(), before, after: chain(sel) };
  };
  // a mouse press on words not focused yet (a paired computer): left to the browser
  t.mouse = sel => { const w = document.querySelector(sel); if (document.activeElement) document.activeElement.blur(); const e = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse' }); w.dispatchEvent(e); return !e.defaultPrevented; };
  t.probe = () => {
    const sp = t.spec || {}, out = { vars: vars() };
    if (sp.field) out.chain = chain(sp.field);
    if (sp.marks) out.marks = marks(sp.marks);
    if (sp.frame) out.frameTop = (rectOf(sp.frame) || {}).y;
    if (sp.plain) {
      const w = document.querySelector(sp.plain), b = w && w.closest('.msg-box');
      out.plain = b ? { id: idOf(b), shape: b.getAttribute('data-shape'), value: w.value, words: r1(w.getBoundingClientRect().height), off: w.disabled } : null;
    }
    return out;
  };
  const ch = new MessageChannel();
  ch.port1.onmessage = () => { if (!t.frames) return; if (t.dirty) { t.dropped += 1; return; } t.frames.push(t.probe()); };
  const loop = () => requestAnimationFrame(() => { if (!t.frames) return; t.dirty = false; ch.port2.postMessage(0); loop(); });
  t.start = spec => { t.spec = spec; t.frames = []; t.dropped = 0; t.dirty = false; loop(); return true; };
  t.stop = () => { const out = { frames: t.frames || [], dropped: t.dropped }; t.frames = null; return out; };
  t.touch = () => { t.dirty = true; return true; };
  t.rect = rectOf;
  t.vars = vars;
  t.chain = chain;
  window.__tdi = t;
}

// ---------- the pages ----------

// The real page with the coarse pointer, td-term.js's stream stand-ins and sampler and this screen's kit first in its
// head, and td-term.js's hook between the typing line and the view (the page itself loads every module, once).
function pageCopy(fine) {
  const page = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const join = /(<script src="\/web\/phone-term-field\.js"><\/script>)(\r?\n<script src="\/web\/phone-term\.js"><\/script>)/;
  if (!join.test(page) || !/<script src="\/web\/grow\.js"><\/script>\r?\n<script src="\/web\/phone-compose\.js"><\/script>/.test(page)) {
    return { status: 500, type: 'text/plain', body: 'phone.html no longer loads the one message box after grow.js, or the typing line right before the view.' };
  }
  const scripts = [...(fine ? [] : [[P.coarse, '']]), [T.standIns, JSON.stringify(P.COMPUTER)], [T.sampler, ''], [tdiKit, JSON.stringify(GUESSES)]];
  const head = scripts.map(([fn, a]) => `<script>(${fn.toString()})(${a});</script>`).join('');
  const joined = fine ? page : page.replace(join, (m, field, view) => `${field}<script src="/__td/hook.js"></script>${view}`);
  return joined.replace(/<head>/i, m => m + head);
}

// The made-up state, with the main orb running or not (a refetch with it stopped draws the home's bar again, disabled).
function stateOf(now, mainOn) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', step: { n: 3, of: 7 },
      doing: 'Reading the room sizes', done: ['Added the rooms'], at: now - MINUTE }],
    peers: [], colors: {}, lines: [], mockable: new Set(), hub: mainOn ? { busy: false, chat: [] } : null,
  });
}

// tc-term.js's routes, td-term.js's hook and screens, these pages, the switchable state and the logged say posts.
function routes(kit, sw) {
  P.routes(kit);
  kit.route(`GET ${PAGE}`, () => pageCopy(false));
  kit.route(`GET ${FINE}`, () => pageCopy(true));
  kit.route('GET /__td/hook.js', () => ({ type: 'text/javascript', body: `(${T.hook.toString()})();` }));
  kit.route('GET /__td/screen', url => {
    let o = {};
    try { o = JSON.parse(url.searchParams.get('o') || '{}'); } catch { o = {}; }
    return T.tdScreen({ ...o, cols: Number(url.searchParams.get('cols')), rows: Number(url.searchParams.get('rows')) });
  });
  kit.route('GET /api/phone/state', () => stateOf(Date.now(), !sw.mainOff));
  kit.route('POST /api/phone/say', () => { sw.says += 1; return { ok: true }; });
}

const q = v => JSON.stringify(v);
const fail = (kit, file, why, data) => kit.fail(`${file}: ${why}. ${JSON.stringify(data).slice(0, 900)}`);
const near = (a, b, d = 1) => Math.abs(a - b) <= d;
const onlyOf = kit => { const i = kit.args.indexOf('--only'); return i >= 0 && kit.args[i + 1] ? new Set(kit.args[i + 1].split(',')) : null; };

async function openPage(kit, at = PAGE, size = { width: WIDTH, height: HEIGHT }) {
  const page = P.told(await kit.open({ path: at, width: size.width, height: size.height, background: '#0a0f0e' }));
  const dbg = page.win.webContents.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 1 && !!window.AidinalPhoneCompose", 20000);
  return page;
}

// The terminal opened on an orb's sheet or the home, sampled from its opening, and drawn cropped at its grid.
async function openTerm(page, part, orb) {
  const tab = part === SHEET ? '.sheet [data-act="tab"][data-tab="term"]' : '[data-act="main-tab"][data-tab="term"]';
  if (part === SHEET) await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until(`!!document.querySelector(${q(tab)})`);
  await page.js(`window.__startSampling(); ${T.step('open')}; document.querySelector(${q(tab)}).click(); true`);
  await page.until(`(() => { const s = window.__render.sizes.filter(x => x.orb === ${q(orb)}).slice(-1)[0], v = document.querySelector(${q(`${part} .term-view`)}), r = v && v.querySelector('.xterm-rows');
    return Boolean(s && s.cols && r && r.children.length === s.rows && v.classList.contains('is-cropped')); })()`, 20000);
  await page.js(T.set(orb, T.IDLE));
  if (part === HOME) await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
  await page.wait(ROUND_MS);
}

// The keyboard down, nothing focused, every sheet at its top; then a moment for the page to rest.
async function rest(page) {
  await page.js("window.__keyboard(0); document.activeElement && document.activeElement.blur(); document.querySelectorAll('.sheet').forEach(s => { s.scrollTop = 0; }); true");
  await page.wait(SETTLE_MS);
}

// ---------- (a) E1: the focus look ----------

async function lookOne(kit, page, b, kb, out) {
  await page.js(`(() => { const w = document.querySelector(${q(b.words)}); w.focus({ preventScroll: true }); return true; })()`);
  await page.js(`window.__keyboard(${kb}); true`);
  await page.wait(kb ? GLIDE_MS + LOOK_MS : HOLD_MS + LOOK_MS);   // with no keyboard the placement made at the focus lets go after HOLD_MS
  const look = await page.js(`window.__tdi.look(${q(b.box)})`);
  const file = `tdi-look-${b.name}-kb${kb}.png`, shot = await page.shot(file);
  const bands = tdPlain.bandsOf(shot.file, look.rect, kit.scale);
  out[`${b.name}-kb${kb}`] = { ...look, bands };
  const why = [];
  if (!look.focused) why.push('the words are not focused');
  if (look.outline !== 'none' || look.border !== FOCUS.rgb || !look.shadow.includes(FOCUS.inset)) why.push(`the look is ${look.outline} ${look.border} ${look.shadow}`);
  const thin = Object.entries(bands).filter(([, v]) => v < FOCUS.share);
  if (thin.length) why.push(`the bands ${thin.map(([k, v]) => `${k} ${v}`).join(', ')} are under ${FOCUS.share} in the picture`);
  if (!look.hitInside || look.hitCrop) why.push(`1 px under its top lies ${look.hit}`);
  if (why.length) fail(kit, file, `(a) ${why.join('; ')}`, look);
  await rest(page);
  return look;
}

async function stepLook(kit, out) {
  const page = await openPage(kit);
  const looks = {};
  try {
    await openTerm(page, SHEET, 'o1');
    for (const kb of [0, KB]) await lookOne(kit, page, BOXES[0], kb, looks);
    await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="plain"]').click(); true`);
    await page.until(`!!document.querySelector(${q(BOXES[2].words)})`, 8000);
    for (const kb of [0, KB]) await lookOne(kit, page, BOXES[2], kb, looks);
    await page.js(`document.querySelector('.sheet [data-act="close"]').click(); true`);
    await page.until("!document.querySelector('.sheet')", 8000);
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    for (const kb of [0, KB]) await lookOne(kit, page, BOXES[3], kb, looks);
    await openTerm(page, HOME, 'main');
    for (const kb of [0, KB]) await lookOne(kit, page, BOXES[1], kb, looks);
    P.pageErrors(kit, page, 'td-int (a)');
  } finally { page.close(); }
  const drawn = k => (looks[k] ? [looks[k].border, looks[k].borderWidth, looks[k].shadow, looks[k].radius].join(' | ') : '');
  for (const kb of [0, KB]) {
    const term = drawn(`sheet-term-kb${kb}`), plain = drawn(`sheet-plain-kb${kb}`), bar = drawn(`home-plain-kb${kb}`), home = drawn(`home-term-kb${kb}`);
    if (!term || term !== plain || term !== bar || term !== home) kit.fail(`(a) the terminal's box and the Plain box are not drawn alike with the keyboard at ${kb}: ${q({ term, home, plain, bar })}.`);
  }
  out.look = looks;
}

// ---------- (b) E2: the real first tap ----------

async function tapOne(kit, page, b, out) {
  await page.js(`window.__tdi.start(${q({ field: b.words, marks: b.marks, frame: b.frame })})`);
  const tap = await page.js(`window.__tdi.tap(${q(b.words)}, ${KB})`);
  await page.wait(120);
  await page.js(`window.__tdi.touch(); window.__keyboard(${KB}, ${q(SLIDE)}); true`);
  await page.wait(b.glides ? GLIDE_MS + 400 : SETTLE_MS);
  const sampled = await page.js('window.__tdi.stop()');
  const placed = { box: await page.js(`window.__tdi.rect(${q(b.box)})`), bar: b.bar ? await page.js(`window.__tdi.rect(${q(b.bar)})`) : null, vars: await page.js('window.__tdi.vars()') };
  const file = `tdi-tap-${b.name}.png`;
  await page.shot(file);
  const r = { tap, frames: sampled.frames.length, dropped: sampled.dropped, placed };
  const why = [];
  if (!tap.downCancelled || !tap.mouseCancelled || !tap.focus || tap.caret[0] !== tap.length || tap.caret[1] !== tap.length) why.push('the first tap did not focus with the caret at the end, its press cancelled');
  // the home bar glides from where it was; every other box is placed at once, so UIKit has nothing to pan to
  if (!b.glides && (tap.pan !== 0 || tap.vars.vvh !== `${HEIGHT - KB}px` || tap.vars.keyboard !== 'open')) why.push(`the box was not placed at the tap (pan ${tap.pan}, ${q(tap.vars)})`);
  // the page under a sheet or the fixed home card may move while they cover the whole visible part (the home card is
  // the visible part's height, PZ 14e puts the home's scroll back): every other ancestor, and the window under the home
  // bar, never scrolls
  const counts = x => !(b.covers && /^(html|window)/.test(x[0]));
  const scrolled = [tap.after, ...sampled.frames.map(f => f.chain)].filter(c => c && c.some((x, i) => counts(x) && tap.before[i] && Math.abs(x[1] - tap.before[i][1]) > HALF));
  if (scrolled.length) why.push(`an ancestor or the window scrolled in ${scrolled.length} looks: ${q(scrolled[0])}`);
  const cut = sampled.frames.filter(f => f.marks.some(m => m.shown && !m.inside) || (b.frame && f.frameTop < -HALF));
  if (!sampled.frames.length || cut.length) why.push(`a bar or tab left the visible part in ${cut.length} of ${sampled.frames.length} frames`);
  const end = HEIGHT - KB, bottom = b.bar ? placed.bar.bottom : placed.box.bottom;
  if (b.bar ? !near(bottom, end) : bottom > end + HALF) why.push(`the box ends at ${bottom} once placed, not at the keyboard's ${end}`);
  if (b.glides) r.panAtEnd = Math.max(0, Math.round(placed.box.bottom + 8 - end));
  if (b.glides && r.panAtEnd !== 0) why.push(`the home bar would still need a pan of ${r.panAtEnd} after its glide`);
  out[b.name] = r;
  await rest(page);
  r.windowBack = { before: tap.before[tap.before.length - 1][1], after: await page.js('window.scrollY') };
  if (b.back && !near(r.windowBack.after, r.windowBack.before)) why.push(`the home is at ${r.windowBack.after} after the blur, not back at ${r.windowBack.before}`);
  if (why.length) fail(kit, file, `(b) ${why.join('; ')}`, r);
}

async function stepTap(kit, out) {
  out.tdKeyboard = await tdKeyboard(kit);   // TDF's checks (1) to (11), on this page as it ships
  routes(kit, out.sw);
  const page = await openPage(kit);
  const taps = {};
  try {
    await openTerm(page, SHEET, 'o1');
    await tapOne(kit, page, BOXES[0], taps);
    await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="plain"]').click(); true`);
    await page.until(`!!document.querySelector(${q(BOXES[2].words)})`, 8000);
    await page.wait(SETTLE_MS);
    await tapOne(kit, page, BOXES[2], taps);
    await page.js(`document.querySelector('.sheet [data-act="close"]').click(); true`);
    await page.until("!document.querySelector('.sheet')", 8000);
    await page.js('window.scrollTo(0, 0); true');
    await page.wait(SETTLE_MS);
    await tapOne(kit, page, BOXES[3], taps);
    await openTerm(page, HOME, 'main');
    await tapOne(kit, page, BOXES[1], taps);
    P.pageErrors(kit, page, 'td-int (b)');
  } finally { page.close(); }
  out.taps = taps;
}

// ---------- (c) and (d) E3 and E4: the keyboard rounds, every painted frame judged ----------

// The real first tap on Covort's box, placed ahead from the kept height, the keyboard sliding up under it, then down.
async function tapRound(page, part, tag) {
  await page.js(`${T.step(`${tag}tap`)}; window.__tdi.tap(${q(`${part} .term-compose-box`)}, ${KB}).focus`);
  await page.wait(200);
  await page.js(`${T.step(`${tag}kb-up`)}; window.__keyboard(${KB}, ${q(SLIDE)}); true`);
  await page.wait(ROUND_MS);
  await page.js(`${T.step(`${tag}kb-down`)}; window.__keyboard(0, ${q(SLIDE)}); true`);
  await page.wait(400);
  await page.js(`${T.step(`${tag}blur`)}; document.activeElement && document.activeElement.blur(); true`);
  await page.wait(ROUND_MS);
}

// A round that comes back short (844 to 508 to 820 with the focus kept), then a blur: the page rests at 844 (TD 5e)
// while the visual viewport still reads 820, then the keyboard is gone.
async function shortBlurRound(page, part, tag) {
  await page.js(`${T.step(`${tag}focus`)}; document.querySelector(${q(`${part} .term-compose-box`)}).focus({ preventScroll: true }); true`);
  await page.wait(300);
  await page.js(`${T.step(`${tag}kb-up`)}; window.__keyboard(${KB}); true`);
  await page.wait(ROUND_MS);
  await page.js(`${T.step(`${tag}kb-short`)}; window.__keyboard(${SHORT_PX}); true`);
  await page.wait(1200);
  await page.js(`${T.step(`${tag}blur`)}; document.activeElement && document.activeElement.blur(); true`);
  await page.wait(ROUND_MS);
  const rested = await page.js('window.__tdi.vars()');
  await page.js(`${T.step(`${tag}gone`)}; window.__keyboard(0); true`);
  await page.wait(ROUND_MS);
  return rested;
}

// A turn with the keyboard up, when the hidden window can be turned: one claim with the new columns and the kept rows,
// then one of the resting room once it closes, and the turn back.
async function turnRound(kit, page, tag) {
  await page.js(`${T.step(`${tag}focus`)}; document.querySelector('.sheet .term-compose-box').focus({ preventScroll: true }); window.__keyboard(${KB}); true`);
  await page.wait(ROUND_MS);
  const before = await page.js('[innerWidth, innerHeight]');
  await page.js(T.step(`${tag}up`));
  try { page.win.setContentSize(HEIGHT, WIDTH); } catch (e) { return { turned: false, why: e.message }; }
  // the window's own resize first (the page marks its two panes on it), then the sideways keyboard's height
  const wide = await page.until("document.getElementById('app').dataset.layout === 'wide'", 4000).then(() => true, () => false);
  await page.js(`window.__keyboard(${WIDE_KB}); true`);
  await page.wait(2000);
  const after = await page.js('[innerWidth, innerHeight]');
  if (!wide || after[0] !== HEIGHT) { page.win.setContentSize(WIDTH, HEIGHT); await page.wait(ROUND_MS); return { turned: false, before, after }; }
  const shot = (await page.shot('tdi-turn-up.png')).file;
  const seen = await page.js("(() => ({ bar: window.__tdi.rect('.sheet .sheet-bar'), box: window.__tdi.rect('.sheet .term-compose'), vv: window.visualViewport.height }))()");
  await page.js(`${T.step(`${tag}down`)}; window.__keyboard(0); document.activeElement && document.activeElement.blur(); true`);
  await page.wait(2500);
  await page.js(T.step(`${tag}back`));
  page.win.setContentSize(WIDTH, HEIGHT);
  await page.wait(2500);
  const box = seen.box, bar = seen.bar;
  if (!box || !bar || bar.y < -HALF || box.bottom > seen.vv + HALF) kit.fail(`tdi-turn-up.png: (c) turned with the keyboard up, the title bar or Covort's box left the visible part: ${q(seen)}.`);
  return { turned: true, before, after, seen, shot };
}

async function termRounds(kit, page, part, orb, out, withSheetSteps) {
  await page.js(T.step('idle'));
  await page.wait(ROUND_MS);
  out.shots.push((await page.shot(`tdi-${part === SHEET ? 'sheet' : 'home'}-idle.png`)).file);
  for (const [tag, o] of T.ROUNDS) await T.keyboardRound(page, part, tag, { ...o, shots: out.shots, shot: tag === 'r2-' ? `tdi-${part === SHEET ? 'sheet' : 'home'}-kbup.png` : '' });
  await tapRound(page, part, 'tap-');
  out[`${orb}Rested`] = await shortBlurRound(page, part, 'bshort-');
  if (!withSheetSteps) return;
  await T.footSteps(page, 'kbfoot-', true);
  await T.roomSteps(page, '');
  await T.footSteps(page, 'down-', false);
  await page.js(T.lag({ resize: 120, data: 150, split: 3, gap: 30 }));
  await T.roomSteps(page, 'lag-');
  await T.footSteps(page, 'lag-', false);
  await page.js(T.lag({ resize: 20, data: 20, split: 1, gap: 16 }));
  await T.partialSteps(page);
  out.turn = await turnRound(kit, page, 'turn-');
}

const KEYBOARD_STEPS = /^(r1|r2|slide|bar|short|tap|bshort)-/;

async function stepRounds(kit, out) {
  const r = { shots: [] }, rounds = [...T.ROUNDS.map(([tag]) => tag), 'tap-', 'bshort-'];
  const page = await openPage(kit);
  try {
    await openTerm(page, SHEET, 'o1');
    await termRounds(kit, page, SHEET, 'o1', r, true);
    await page.js('window.__stopSampling(); true');
    const frames = await page.js('window.__frames');
    r.sheetClaims = T.claimsByStep(await page.js("window.__render.sizes.filter(s => s.orb === 'o1')"));
    r.sheet = T.analyse(frames, 'sheet', /^$/);   // every painted frame of (c), the turn's too (TD-INT 6 d)
    r.offFrame = { sheet: await page.js('window.__offFrameWrites || 0'), sheetDropped: frames.filter(f => f.dirty).length, sheetFrames: frames.length };
    r.reads = await page.js("window.__reads.filter(r => r.orb === 'o1' && /^partial/.test(r.step))");
    r.raws = await page.js('window.__render.raws');
    r.pitch = [];
    for (const rows of [39, 50, 60]) {
      await page.js(`(() => { const t = window.__terms.o1; t.resize(t.cols, ${rows}); return true; })()`);
      await page.wait(600);
      r.pitch.push({ rows, ...(await page.js(T.pitchCheck(SHEET))) });
    }
    P.pageErrors(kit, page, 'td-int (c) sheet');
  } finally { page.close(); }
  const home = await openPage(kit);
  try {
    await openTerm(home, HOME, 'main');
    await termRounds(kit, home, HOME, 'main', r, false);
    await home.js('window.__stopSampling(); true');
    const frames = await home.js('window.__frames');
    r.homeClaims = T.claimsByStep(await home.js("window.__render.sizes.filter(s => s.orb === 'main')"));
    r.home = T.analyse(frames, 'home', /^$/);
    Object.assign(r.offFrame, { home: await home.js('window.__offFrameWrites || 0'), homeDropped: frames.filter(f => f.dirty).length, homeFrames: frames.length });
    P.pageErrors(kit, home, 'td-int (c) home');
  } finally { home.close(); }
  judgeRounds(kit, r, rounds);
  out.rounds = { sheetClaims: r.sheetClaims, homeClaims: r.homeClaims, sheet: r.sheet.steps, home: r.home.steps, events: [...r.sheet.events, ...r.home.events].slice(0, 60),
    pitch: r.pitch, turn: r.turn, offFrame: r.offFrame, rested: { sheet: r.o1Rested, home: r.mainRested }, partial450: r.partial450, shots: r.shots };
}

function judgeRounds(kit, r, rounds) {
  const turned = r.turn && r.turn.turned;
  T.judgeClaims(kit, 'td-int, the sheet', r.sheetClaims, [['opening', /^open$/, 1], ['the keyboard rounds', KEYBOARD_STEPS, 0], ['a foot of 6 with the keyboard up', /^kbfoot-(focus|foot6)$/, 0],
    ['that keyboard closing', /^kbfoot-down$/, 1], ['the room 120 px shorter', /^room-smaller$/, 1], ['the room back', /^room-back$/, 1], ['a foot of 6 with the keyboard down', /^down-foot6$/, 1],
    ...(turned ? [['the keyboard closing after the turn', /^turn-down$/, 1]] : [])]);
  // turned with the keyboard up: one claim at most, with the new columns and the rows kept from before (none when the
  // docked pane sideways holds the same columns as the phone upright)
  if (turned) {
    const up = r.sheetClaims['turn-up'] || [], kept = (r.sheetClaims.open || [''])[0].split('x')[1];
    if (up.length > 1 || up.some(g => g.split('x')[1] !== kept)) kit.fail(`(c) the turn with the keyboard up claimed ${q(up)}, not one claim with the kept ${kept} rows.`);
  }
  T.judgeClaims(kit, 'td-int, the home', r.homeClaims, [['opening', /^open$/, 1], ['the keyboard rounds', KEYBOARD_STEPS, 0]]);
  T.judgeFrames(kit, 'td-int, the sheet', r.sheet, rounds);
  T.judgeFrames(kit, 'td-int, the home', r.home, rounds);
  for (const [where, v] of [['the sheet', r.o1Rested], ['the home', r.mainRested]]) {
    if (!v || v.vvh !== `${HEIGHT}px` || v.keyboard === 'open') kit.fail(`(c) ${where}: after the blur a visual viewport ${SHORT_PX} px short did not rest the page at the window: ${q(v)}.`);
  }
  const partial = name => r.sheet.steps.find(s => s.step === name) || { frames: 0 };
  if (!partial('partial-150').frames || partial('partial-150').uncropped) kit.fail(`(d) a 150 ms partial repaint after a quiet spell turned the crop off: ${q(partial('partial-150'))}.`);
  const raw = r.raws.find(x => x.step === 'partial-450'), reads = r.reads.filter(x => x.step.startsWith('partial-450'));
  const miss = raw ? reads.find(x => x.at >= raw.at && !x.box) : null, off = miss ? reads.find(x => x.at >= miss.at && !x.cropped) : null;
  r.partial450 = { miss: miss && miss.at, off: off && off.at, after: miss && off ? Math.round(off.at - miss.at) : null };
  if (!(miss && off && Math.abs(off.at - miss.at - T.KEEP_MS) <= T.FRAME_SLACK_MS)) kit.fail(`(d) a 450 ms partial repaint did not turn the crop off ${T.KEEP_MS} ms after the first miss: ${q(r.partial450)}.`);
  r.pitch.forEach((p, i) => { if (!(p.rows === [39, 50, 60][i] && p.maxAbsDiff < 0.01)) kit.fail(`(d) xterm's rows and the text layer's are apart at ${p.rows} rows: ${q(p)}.`); });
}

// ---------- (e) E5: the Plain box on the real page ----------

// A state refetch while the home's words hold "Fix" unfocused: the bar drawn again (disabled, the main orb stopped) and
// back, its words stacked in every painted frame.
async function rerender(kit, page, sw) {
  await page.js(`(() => { const w = document.querySelector('#say-text'); document.activeElement && document.activeElement.blur(); window.AidinalPhoneCompose.set(w, 'Fix', window); return true; })()`);
  await page.wait(LOOK_MS);
  const first = await page.js("(() => { window.__tdi.spec = { plain: '#say-text' }; return window.__tdi.probe(); })()");
  await page.js(`window.__tdi.start(${q({ plain: '#say-text' })})`);
  sw.mainOff = true;
  await page.js("window.__tdi.touch(); window.dispatchEvent(new Event('online')); true");
  await page.until("document.querySelector('#say-text') && document.querySelector('#say-text').disabled", 10000).catch(() => kit.fail('(e) the refetch with the main orb stopped never drew the bar again.'));
  await page.wait(LOOK_MS);
  await page.shot('tdi-rerender.png');
  sw.mainOff = false;
  await page.js("window.__tdi.touch(); window.dispatchEvent(new Event('online')); true");
  await page.until("document.querySelector('#say-text') && !document.querySelector('#say-text').disabled", 10000).catch(() => kit.fail('(e) the refetch with the main orb back never drew the bar again.'));
  await page.wait(LOOK_MS);
  const s = await page.js('window.__tdi.stop()');
  const plain = s.frames.map(f => f.plain).filter(Boolean), ids = [...new Set(plain.map(p => p.id))];
  const row = plain.filter(p => p.shape !== 'stack' || p.value !== 'Fix');
  const r = { first: first.plain, frames: plain.length, dropped: s.dropped, boxes: ids.length, row: row.length, off: plain.some(p => p.off) };
  if (ids.length < 2 || !r.off || row.length || !first.plain || first.plain.shape !== 'stack' || !(first.plain.words > 0)) kit.fail(`tdi-rerender.png: (e) the bar drawn again was not stacked with "Fix" in every painted frame: ${q({ ...r, sample: row.slice(0, 3) })}.`);
  return r;
}

// Return on a touch page adds a line: the keydown is left to the textarea and nothing is sent.
async function touchReturn(kit, page, sw) {
  const says = sw.says;
  const r = await page.js(`(() => { const w = document.querySelector('#say-text'); w.focus({ preventScroll: true }); window.AidinalPhoneCompose.set(w, 'Fix the tax', window);
    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); w.dispatchEvent(e); return { prevented: e.defaultPrevented, value: w.value }; })()`);
  await page.wait(LOOK_MS);
  r.sent = sw.says - says;
  if (r.prevented || r.sent) kit.fail(`(e) Return on a touch page sent the words instead of adding a line: ${q(r)}.`);
  await page.js("(() => { const w = document.querySelector('#say-text'); window.AidinalPhoneCompose.set(w, '', window); w.blur(); return true; })()");
  return r;
}

// Both boxes holding 10 lines with the keyboard up on the sheet: the terminal's at its cap from its frame, Plain's at 146.
async function bothCapped(kit, page) {
  await page.js(`document.querySelector('.sheet .term-compose-box').focus({ preventScroll: true }); window.__keyboard(${KB}); true`);
  await page.wait(ROUND_MS);
  await page.js(T.typeIn(SHEET, TEN));
  await page.wait(GLIDE_MS);
  const term = await page.js(`(() => { const v = document.querySelector('.sheet .term-view'), w = v.querySelector('.term-compose-box'), f = v.querySelector('.term-frame').getBoundingClientRect().height;
    return { words: w.getBoundingClientRect().height, frame: f, cap: window.AidinalPhoneCompose.capOf({ frame: f, own: 0 }), overflow: getComputedStyle(w).overflowY }; })()`);
  await page.shot('tdi-both-term-kbup.png');
  await page.js(T.typeIn(SHEET, ''));
  await rest(page);
  await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="plain"]').click(); true`);
  await page.until("!!document.querySelector('.sheet .tell-bar .msg-words')", 8000);
  await page.js(`(() => { const w = document.querySelector('.sheet .tell-bar .msg-words'); w.focus({ preventScroll: true }); window.__keyboard(${KB}); window.AidinalPhoneCompose.set(w, ${q(TEN)}, window); return true; })()`);
  await page.wait(ROUND_MS);
  const plain = await page.js("(() => { const w = document.querySelector('.sheet .tell-bar .msg-words'); return { words: w.getBoundingClientRect().height, overflow: getComputedStyle(w).overflowY, bar: window.__tdi.rect('.sheet .tell-bar') }; })()");
  await page.shot('tdi-both-plain-kbup.png');
  await rest(page);
  if (!near(term.words, term.cap, HALF) || term.cap > 90 || term.cap < 60 || term.overflow !== 'auto') kit.fail(`tdi-both-term-kbup.png: (e) the terminal's box is not at its cap from its frame (about 76): ${q(term)}.`);
  if (!near(plain.words, 146, HALF) || plain.overflow !== 'auto' || !near(plain.bar.bottom, HEIGHT - KB)) kit.fail(`tdi-both-plain-kbup.png: (e) Plain's box is not at 146 on the keyboard: ${q(plain)}.`);
  return { term, plain };
}

// Enter on a fine-pointer page sends the words, and the box empties to its row.
async function fineEnter(kit, page, sw) {
  const says = sw.says;
  const r = await page.js(`(() => { const w = document.querySelector('#say-text'); w.focus({ preventScroll: true }); window.AidinalPhoneCompose.set(w, 'Fix the tax', window);
    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); w.dispatchEvent(e); return { prevented: e.defaultPrevented }; })()`);
  await page.until("document.querySelector('#say-text').value === ''", 8000).catch(() => {});
  for (let i = 0; i < 50 && sw.says === says; i += 1) await page.wait(100);   // the box empties as the post goes; the listener hears it a moment later
  await page.wait(LOOK_MS);
  r.sent = sw.says - says;
  r.after = await page.js("(() => { const w = document.querySelector('#say-text'); return { value: w.value, shape: w.closest('.msg-box').getAttribute('data-shape') }; })()");
  if (!r.prevented || r.sent !== 1 || r.after.value !== '' || r.after.shape !== 'row') kit.fail(`(e) Enter on a fine-pointer page did not send the words once and empty the box: ${q(r)}.`);
  return r;
}

async function stepPlain(kit, out) {
  routes(kit, out.sw);
  const e = {};
  const page = await openPage(kit);
  try {
    // the home on Plain (the tab used last is kept for the page, and an earlier page of this run left it on Terminal)
    await page.js(`document.querySelector('[data-act="main-tab"][data-tab="plain"]').click(); true`);
    await page.until("document.querySelector('#say-text') && document.querySelector('#say-text').getClientRects().length > 0", 8000);
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    e.rerender = await rerender(kit, page, out.sw);
    e.touchReturn = await touchReturn(kit, page, out.sw);
    await openTerm(page, SHEET, 'o1');
    e.both = await bothCapped(kit, page);
    P.pageErrors(kit, page, 'td-int (e)');
  } finally { page.close(); }
  out.plain = e;
}

// ---------- (f) E6: a paired computer ----------

async function stepFine(kit, out) {
  const page = await openPage(kit, FINE);
  const f = {};
  try {
    f.mouseLeft = await page.js("window.__tdi.mouse('#say-text')");
    f.shapes = await page.js(`(() => { const w = document.querySelector('#say-text'), b = w.closest('.msg-box'), was = b.getAttribute('data-shape');
      w.focus({ preventScroll: true }); w.value = 'Fix'; w.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); return [was, b.getAttribute('data-shape')]; })()`);
    await page.wait(LOOK_MS);
    await page.shot('tdi-fine-plain.png');
    f.enter = await fineEnter(kit, page, out.sw);
    await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
    await page.until("!!document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]')");
    await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="term"]').click(); true`);
    await page.until("(() => { const s = window.__render.sizes.filter(x => x.orb === 'o1').slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows); })()", 20000);
    await page.js(T.set('o1', T.IDLE));
    await page.wait(ROUND_MS);
    f.term = await page.js(`(() => { const v = document.querySelector('.sheet .term-view'), s = window.__render.streams.filter(x => x.orb === 'o1').slice(-1)[0];
      return { url: s.url, dock: !!v.querySelector('.term-dock .term-attach'), compose: !!v.querySelector('.term-compose'), crop: !!v.querySelector('.term-crop'), hasCompose: v.classList.contains('has-compose') }; })()`);
    await page.shot('tdi-fine-term.png');
    const sizes = () => page.js("window.__render.sizes.filter(s => s.orb === 'o1').map(s => s.rows)");
    const before = await sizes();
    await page.js(`window.__keyboard(${KB}); true`);
    await page.wait(ROUND_MS);
    const up = await sizes();
    await page.js('window.__keyboard(0); true');
    await page.wait(ROUND_MS);
    f.claims = { before, up, down: await sizes() };
    P.pageErrors(kit, page, 'td-int (f)');
  } finally { page.close(); }
  const why = [];
  if (!f.mouseLeft) why.push('a mouse press on the Plain words was cancelled');
  if (f.shapes[0] !== 'row' || f.shapes[1] !== 'stack') why.push(`the Plain box went ${f.shapes.join(' to ')}, not row to stack`);
  if (/meter/.test(f.term.url) || !f.term.dock || f.term.compose || f.term.crop || f.term.hasCompose) why.push(`the terminal is not as it was: ${q(f.term)}`);
  const last = f.claims.before.slice(-1)[0], upRows = f.claims.up.slice(-1)[0];
  if (!(f.claims.up.length > f.claims.before.length && upRows < last)) why.push(`the keyboard opening made no claim of fewer rows: ${q(f.claims)}`);
  why.forEach(w => kit.fail(`tdi-fine-term.png: (f) ${w}.`));
  out.fine = f;
}

module.exports = async function tdInt(kit) {
  const out = { window: { width: WIDTH, height: HEIGHT, scale: kit.scale, keyboard: KB, guesses: GUESSES }, sw: { mainOff: false, says: 0 } };
  const only = onlyOf(kit), want = k => !only || only.has(k);
  // TDP's states at 320, 390 and 430 on the home and a sheet, on this page as it ships, first: they set the keyboard
  // where they show it, so they run before any page of this run keeps a keyboard height (the profile is the run's own)
  if (want('e')) out.tdPlain = await tdPlain(kit);
  routes(kit, out.sw);
  if (want('a')) await stepLook(kit, out);
  if (want('b')) await stepTap(kit, out);
  if (want('c') || want('d')) { routes(kit, out.sw); await stepRounds(kit, out); }
  if (want('e')) await stepPlain(kit, out);
  if (want('f')) { routes(kit, out.sw); await stepFine(kit, out); }
  kit.write('td-int.json', out);
  const sum = (steps, k) => (steps || []).reduce((n, s) => n + (s[k] || 0), 0);
  return { look: out.look && Object.fromEntries(Object.entries(out.look).map(([k, v]) => [k, v.bands])), taps: out.taps && Object.fromEntries(Object.entries(out.taps).map(([k, v]) => [k, { pan: v.tap.pan, panAtEnd: v.panAtEnd, frames: v.frames, focus: v.tap.focus }])),
    rounds: out.rounds && { sheetClaims: out.rounds.sheetClaims, homeClaims: out.rounds.homeClaims, frames: [sum(out.rounds.sheet, 'frames'), sum(out.rounds.home, 'frames')], turn: out.rounds.turn, partial450: out.rounds.partial450 },
    plain: out.plain, fine: out.fine };
};
