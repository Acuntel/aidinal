'use strict';
// The TC round end to end (TC-INT step 6), rendered hidden (see tools/render/harness.js) on the real phone page:
// phone.html with every script it loads (the crop, Covort's own box, its typing line and the status line among them)
// and its own viewport tag, an iPhone's coarse pointer first in its head, and Claude Code 2.1.358's screens
// (tools/render/term-sample.js ccScreen, the alternate buffer with a NO-BREAK SPACE after the live mark) fed as a
// stream at whatever grid the page claims (tools/render/screens/tc-term.js's stand-ins, which log every size and keys
// post). No microphone is asked for: a press on it is a pointerdown and a mousedown only, and its recording look and its
// words are set as web/phone-voice.js sets them. At 390 by 844 unless named:
//   tci-idle.png            (a) idle after a turn: "Worked for" on the last row above Covort's box, nothing of Claude
//                           Code's box, its status row or its mode line; one claim at open
//   tci-box-word.png        (b) "fix the tax" typed: the words on their own line at the box's top, the + and the
//                           microphone under them with send; then Return: one paste, then Enter alone 600 ms after
//   tci-box-3.png, tci-box-6.png  three lines; ten lines capped at six and scrolling inside; no size post for either
//   tci-box-6-keyboard.png  the same with the keyboard up: the box right above it, capped lower; no size post as the
//                           keyboard opens or closes (TD 9: the keyboard never makes Claude Code draw again)
//   tci-slash.png           (c) /mo typed live: Claude Code's own menu right above the box, then its /model row tapped
//   tci-path.png            (d) a path the + had the computer type: Claude Code's own words as a grey line in the box
//   tci-path-words.png      the same with "and this" typed under it
//   tci-keys-wait.png       (e) a permission dialog: the crop off at once, the box dimmed where it was, the dialog's
//                           last choice in view
//   tci-trust.png           (f) the trust prompt with no wait said: a screen wait, the prompt from its first row
//   tci-model-picker.png    (f2) /model's picker, which replaces Claude Code's box: a screen wait; a tap on a choice
//   tci-rec-row.png, tci-rec-stack.png  (i) recording with the keyboard up from the empty box (the pill across the row)
//                           and with words in it (the pill in the controls row); nothing moved
//   tci-normal-reserve.png  (k) the normal shape after one reserve change: the cover only over the live box
//   tci-status-<kind>-<W>.png  the status line full, without context, without effort, off and stale at 320, 390 and 430
//   tci-home.png, tci-home-keyboard.png  (j) the home's main orb terminal, the keyboard closed and open, with no size
//                           post for the keyboard
//   tci-fine.png            (h) a paired computer (a fine pointer): the dock, no Covort box, no status line, no meter
// and tc-int.json with every check's numbers and the keys log of each step. (g) Copy all while cropped and (h) the
// meter event are checked without a picture of their own. Every name, path and number is made up; nothing leaves this
// computer and no real terminal runs.
const fs = require('fs');
const path = require('path');
const TC = require('./tc-term');
const keysMod = require('../../../web/phone-keys.js');

const P = TC.parts;
const ROOT = path.join(__dirname, '..', '..', '..');
const FINE = '/phone-fine';
const SHEET = '.sheet', HOME = '[data-part="chat"]';
const ENTER_GAP_MS = 600, WAIT_DROP_MS = 800, OWN_MS = 150, QUIET_MS = 1000, SCREEN_WAIT_MOST_MS = 450;
const STATUS_WIDTHS = Object.freeze([320, 390, 430]);
const PATH = '"D:\\work\\estimates\\photo-1.jpg" ';
const IDLE = Object.freeze({ kind: 'idle', history: P.LONG });
const METER = Object.freeze({ v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });
const STATUS = Object.freeze([['full', METER], ['no-context', { ...METER, context: null }], ['no-effort', { ...METER, effort: '' }],
  ['off', { v: 1, live: false, why: 'off' }], ['stale', METER]]);
const paste = words => keysMod.pasteOf(words);

// ---------- pages ----------

// The real page as a paired computer gets it: no coarse pointer, the same stream stand-ins.
function finePage() {
  const page = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  return page.replace(/<head>/i, m => `${m}<script>(${P.standIns.toString()})(${JSON.stringify(P.COMPUTER)});</script>`);
}

const run = (fn, ...args) => `(${fn.toString()})(${args.map(a => JSON.stringify(a)).join(', ')})`;
const keysOf = (page, orb = 'o1') => page.js(`window.__render.keys.filter(k => k.orb === ${JSON.stringify(orb)})`);
// The size posts that asked for a new grid (the phone asks for the grid it holds again every 20 s; that is no new claim).
const sizesOf = (page, orb = 'o1') => page.js(`window.__render.sizes.filter(s => s.orb === ${JSON.stringify(orb)}).filter((s, i, all) => !i || s.cols !== all[i - 1].cols || s.rows !== all[i - 1].rows).length`);
const since = (all, n) => all.slice(n).map(k => k.d);

async function open(kit, width, pathTo = P.PAGE) {
  const page = P.told(await kit.open({ path: pathTo, width, height: P.HEIGHT, background: '#0a0f0e' }));
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 1");
  await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("!!document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="term"]').click(); true`);
  await page.until("(() => { const s = window.__render.sizes.filter(x => x.orb === 'o1').slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows); })()", 20000);
  return page;
}

// A key on Covort's box, as the keyboard gives it.
const key = (part, k) => run((sel, name) => {
  const a = document.querySelector(sel);
  const e = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  a.dispatchEvent(e);
  return e.defaultPrevented;
}, `${part} .term-compose-box`, k);

// Covort's box now: its shape, the words' height and scroll, send shown, Claude Code's own words, waiting.
const boxNow = part => run(sel => {
  const c = document.querySelector(sel), a = c.querySelector('.term-compose-box'), own = c.querySelector('.term-compose-own'), r = c.getBoundingClientRect();
  return { shape: c.dataset.shape, value: a.value, height: Math.round(a.getBoundingClientRect().height), scrolls: a.scrollHeight > a.clientHeight + 1, overflow: getComputedStyle(a).overflowY,
    send: !c.querySelector('.send').hidden, own: own && !own.hidden ? own.querySelector('.term-compose-own-words').textContent : '', waiting: c.classList.contains('is-waiting'),
    top: Math.round(r.top * 10) / 10, bottom: Math.round(r.bottom * 10) / 10, focused: document.activeElement === a, border: getComputedStyle(c).borderTopColor };
}, `${part} .term-compose`);

// The view's crop and the screen rows that show (each xterm row's text and rect against the box's visible area).
const rowsNow = part => run(sel => {
  const view = document.querySelector(sel), box = view.querySelector('.term-box'), b = box.getBoundingClientRect(), cs = getComputedStyle(box);
  const visible = { top: b.top + parseFloat(cs.paddingTop), bottom: b.bottom - parseFloat(cs.paddingBottom) };
  const rows = [...view.querySelectorAll('.xterm-rows > div')].map(d => { const r = d.getBoundingClientRect(); return { text: d.textContent.replace(/\u00a0/g, ' '), top: r.top, bottom: r.bottom }; });
  const cover = view.querySelector('.term-crop'), c = cover && !cover.hidden ? cover.getBoundingClientRect() : null;
  return { cropped: view.classList.contains('is-cropped'), waits: view.classList.contains('waits'), visible, rows, cover: c && c.height > 0 ? { top: c.top, bottom: c.bottom } : null,
    layer: view.querySelector('.term-text').textContent };
}, `${part} .term-view`);

// A tap on the screen row whose text matches re, where a finger lands on it.
const tapRow = (part, re) => run((sel, src) => {
  const view = document.querySelector(sel), rows = [...view.querySelectorAll('.xterm-rows > div')], i = rows.findIndex(d => new RegExp(src).test(d.textContent.replace(/\u00a0/g, ' ')));
  if (i < 0) return -1;
  const r = rows[i].getBoundingClientRect(), x = r.left + 60, y = r.top + r.height / 2, el = document.elementFromPoint(x, y);
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  return i;
}, `${part} .term-view`, re.source);

// A recording's look as web/phone-voice.js sets it ('recording' or 'off'), in the box of part.
const voiceLook = (part, phase) => run((sel, ph) => {
  const c = document.querySelector(sel), q = s => c.querySelector(s), on = ph !== 'off', live = ph === 'recording';
  q('.voice-pill').hidden = !on;
  q('.voice-pill').setAttribute('data-phase', on ? ph : 'idle');
  q('.term-voice-box').classList.toggle('voice-away', on);
  q('.voice-mic').hidden = on;
  q('.voice-stop').hidden = !live;
  q('.send').classList.toggle('voice-away', live);
  ['.voice-dot', '.voice-meter', '.voice-time'].forEach(s => { if (q(s)) q(s).hidden = !live; });
  if (q('.voice-writing')) q('.voice-writing').hidden = true;
  if (q('.voice-time')) q('.voice-time').textContent = '0:07';
  [...c.querySelectorAll('.voice-bar')].forEach((b, i) => { b.style.transform = `scaleY(${live ? (0.15 + 0.7 * Math.abs(Math.sin(i * 0.9))).toFixed(2) : 0.08})`; });
  return true;
}, `${part} .term-compose`, phase);

// Every text box an iPhone would zoom into: under 16 px, with no exception (nothing is marked data-zoom-held any more).
const SMALL = "[...document.querySelectorAll('input, select, textarea')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.className || e.id)";

function fail(kit, file, why, seen) { kit.fail(`${file}: ${why}. ${JSON.stringify(seen)}`); }

// ---------- (a) idle, and the one claim at open ----------

async function stepIdle(kit, page) {
  const claims = await page.js("window.__render.sizes.filter(s => s.orb === 'o1').map(s => ({ cols: s.cols, rows: s.rows }))");
  // a part row counts (TD 11): ceil(resting / row - 0.02) + RESERVE.start, as tc-term.js's openRange gives it
  const room = P.openRange(await page.js(P.restingScript(SHEET)));
  if (claims.length !== 1 || claims[0].rows < room.least || claims[0].rows > room.most) fail(kit, 'tci-idle.png', 'opening was not one claim of the resting room (a part row counted) plus RESERVE.start', { claims, room });
  await page.js(P.set('o1', IDLE));
  const m = await P.shot(kit, page, 'tci-idle.png', { screen: IDLE });
  P.judgeCrop(kit, m);
  const seen = await page.js(rowsNow(SHEET));
  const coverHits = await page.js(`(() => { const v = document.querySelector('.sheet .term-view'), b = v.querySelector('.term-box').getBoundingClientRect(), c = v.querySelector('.term-crop').getBoundingClientRect();
    const ys = [c.top + 1, (c.top + Math.min(c.bottom, b.bottom)) / 2, Math.min(c.bottom, b.bottom) - 1].filter(y => y > b.top && y < b.bottom);
    return ys.map(y => { const el = document.elementFromPoint(b.left + 40, y); return el ? el.className : ''; }); })()`);
  if (/permissions|\$/.test(seen.layer)) fail(kit, 'tci-idle.png', 'the text layer holds the hidden mode line or a "$" while cropped', { layer: seen.layer.slice(-200) });
  if (coverHits.some(c => !/term-crop/.test(c))) fail(kit, 'tci-idle.png', 'a point on a hidden row reaches something but the cover', coverHits);
  if (!seen.rows.some(r => /Worked for 2m 13s/.test(r.text) && r.bottom <= seen.visible.bottom + 0.5 && r.top >= seen.visible.top - 0.5)) fail(kit, 'tci-idle.png', '"Worked for" is not in view', seen.visible);
  return { claims, room, shot: m, coverHits };
}

// ---------- (b) typing, Return, and growth with no size post ----------

async function stepType(kit, page) {
  const sizes = await sizesOf(page), k0 = (await keysOf(page)).length;
  const shape = await page.js(`(() => { const a = document.querySelector('.sheet .term-compose-box'); a.focus({ preventScroll: true }); a.value = 'fix the tax';
    a.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); return a.closest('.term-compose').dataset.shape; })()`);
  if (shape !== 'stack') fail(kit, 'tci-box-word.png', 'the first words did not take their own line in the same handler', { shape });
  await page.js('document.activeElement && document.activeElement.blur(); true');
  const word = await P.shot(kit, page, 'tci-box-word.png');
  const b = await page.js(boxNow(SHEET));
  if (!b.send || b.shape !== 'stack') fail(kit, 'tci-box-word.png', 'send does not show beside the microphone in the stack shape', b);
  await page.js(key(SHEET, 'Enter'));
  await page.wait(ENTER_GAP_MS + 900);
  const keys = (await keysOf(page)).slice(k0);
  const gap = keys.length === 2 ? keys[1].at - keys[0].at : -1;
  if (keys.length !== 2 || keys[0].d !== paste('fix the tax') || keys[1].d !== '\r' || gap < ENTER_GAP_MS - 20) fail(kit, 'tci-box-word.png', 'Return was not one paste then Enter alone 600 ms after its answer', { keys, gap });
  const grow = [];
  for (const [file, words] of [['tci-box-3.png', 'Price the walls\nthen the drying\nthen the summary'], ['tci-box-6.png', Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the scope`).join('\n')]]) {
    await page.js(P.typeIn(SHEET, words));
    await page.js(`(() => { const a = document.querySelector('.sheet .term-compose-box'); a.scrollTop = a.scrollHeight; return true; })()`);
    grow.push({ file, shot: await P.shot(kit, page, file), box: await page.js(boxNow(SHEET)) });
  }
  if (!grow[1].box.scrolls || grow[1].box.overflow !== 'auto' || grow[1].box.height > 6 * 22 + 14 + 1) fail(kit, 'tci-box-6.png', 'ten lines are not capped at six and scrolling inside', grow[1].box);
  if (!(grow[0].box.height >= 66 && grow[0].box.height < grow[1].box.height + 1)) fail(kit, 'tci-box-3.png', 'three lines did not grow the box', grow[0].box);
  const after = await sizesOf(page), small = await page.js(SMALL);
  if (after !== sizes) fail(kit, 'tci-box-6.png', 'Covort\'s box growing made a size post', { before: sizes, after });
  if (small.length) fail(kit, 'tci-box-6.png', 'a field is under 16 px', small);
  return { shape, send: b.send, keys: keys.map(x => x.d), gap, grow: grow.map(g => ({ file: g.file, ...g.box })), sizes: [sizes, after], word: word.file };
}

async function stepGrowKeyboard(kit, page) {
  const sizes = await sizesOf(page);
  await page.js(`document.querySelector('.sheet .term-compose-box').focus({ preventScroll: true }); window.__keyboard(${P.KEYBOARD_PX}); true`);
  await page.wait(1200);
  const m = await P.shot(kit, page, 'tci-box-6-keyboard.png');
  const b = await page.js(boxNow(SHEET)), vv = await page.js('window.visualViewport.height'), up = await sizesOf(page);
  if (!b.focused || b.bottom > vv + 1 || !b.scrolls) fail(kit, 'tci-box-6-keyboard.png', 'the grown box is not right above the keyboard, focused and scrolling', { b, vv });
  await page.js('window.__keyboard(0); document.activeElement && document.activeElement.blur(); true');
  await page.js(P.typeIn(SHEET, ''));
  await page.wait(1200);
  const down = await sizesOf(page);
  // TD 9: the keyboard never makes Claude Code draw again, opening or closing
  if (up !== sizes || down !== sizes) fail(kit, 'tci-box-6-keyboard.png', 'the keyboard opening or closing made a size post', { before: sizes, up, down });
  return { box: b, view: vv, file: m.file, sizes: [sizes, up, down] };
}

// ---------- (c) live /mo and a tap on the menu ----------

async function stepSlash(kit, page) {
  const k0 = (await keysOf(page)).length;
  await page.js(P.typeIn(SHEET, '/mo'));
  await page.js(P.set('o1', { ...IDLE, words: '/mo' }));
  const m = await P.shot(kit, page, 'tci-slash.png', { screen: { ...IDLE, words: '/mo' } });
  const mirrored = since(await keysOf(page), k0).join('');
  const seen = await page.js(rowsNow(SHEET));
  const menu = seen.rows.filter(r => /\/model|\/mobile/.test(r.text));
  const inView = menu.length >= 2 && menu.every(r => r.top >= seen.visible.top - 0.5 && r.bottom <= seen.visible.bottom + 0.5);
  if (mirrored !== '/mo' || !inView) fail(kit, 'tci-slash.png', 'live /mo did not mirror, or Claude Code\'s menu is not in view above the box', { mirrored, menu, visible: seen.visible });
  const k1 = (await keysOf(page)).length;
  const row = await page.js(tapRow(SHEET, /\u276f \/model/));
  await page.wait(600);
  const tapped = since(await keysOf(page), k1).join(''), b = await page.js(boxNow(SHEET));
  if (row < 0 || tapped !== keysMod.editKeys('/mo', '/model ') || b.value !== '/model ') fail(kit, 'tci-slash.png', 'a tap on the /model row did not set the box to /model and send its bytes', { row, tapped, value: b.value });
  await page.js(P.typeIn(SHEET, ''));
  await page.js(P.set('o1', IDLE));
  await page.wait(QUIET_MS + 600);
  return { mirrored, row, tapped, value: b.value, file: m.file };
}

// ---------- (d) Claude Code's own words in the line ----------

async function ownThenSend(kit, page, file, words, draft) {
  await page.js(P.set('o1', { ...IDLE, words }));
  await page.wait(OWN_MS + 500);
  const own = (await page.js(boxNow(SHEET))).own;
  if (!own || !own.includes(words.trim().slice(1, 12))) fail(kit, file, 'Claude Code\'s own words do not show as the grey line', { own, words });
  let shot = null;
  if (file === 'tci-path.png') shot = await P.shot(kit, page, file);
  await page.js(P.typeIn(SHEET, draft));
  if (file === 'tci-path.png') shot = await P.shot(kit, page, 'tci-path-words.png');
  const k0 = (await keysOf(page)).length;
  await page.js(key(SHEET, 'Enter'));
  await page.wait(ENTER_GAP_MS + 900);
  await page.js(P.set('o1', IDLE));
  await page.wait(QUIET_MS + 500);
  return { own, keys: since(await keysOf(page), k0), shot: shot && shot.file };
}

async function stepOwn(kit, page) {
  const path1 = await ownThenSend(kit, page, 'tci-path.png', PATH, 'and this');
  if (path1.keys.join('|') !== [paste('and this'), '\r'].join('|')) fail(kit, 'tci-path.png', 'after the path\'s space the draft did not paste with no gap', path1.keys);
  const typed = await ownThenSend(kit, page, 'tci-typed', 'fix it', 'and this');
  if (typed.keys.join('|') !== [paste(' and this'), '\r'].join('|')) fail(kit, 'tci-path.png', 'after words typed on the computer the draft did not paste with one space first', typed.keys);
  return { path: path1, typed };
}

// ---------- (e) a keys wait ----------

async function stepKeysWait(kit, page) {
  const now = await page.js(`(() => { const v = document.querySelector('.sheet .term-view'), c = v.querySelector('.term-compose'), was = c.getBoundingClientRect(), on = v.classList.contains('is-cropped');
    window.__tc.wait('o1', 'keys'); const r = c.getBoundingClientRect();
    return { before: on, after: v.classList.contains('is-cropped'), moved: Math.abs(r.top - was.top) + Math.abs(r.bottom - was.bottom), waiting: c.classList.contains('is-waiting') }; })()`);
  if (!now.before || now.after || now.moved > 0.5 || !now.waiting) fail(kit, 'tci-keys-wait.png', 'the wait did not take the crop off in the same call with the box dimmed where it was', now);
  await page.js(P.set('o1', { kind: 'keys', history: P.LONG }));
  const k0 = (await keysOf(page)).length;
  await page.js(key(SHEET, 'Enter'));
  await page.wait(WAIT_DROP_MS + 200);
  const early = since(await keysOf(page), k0);
  await page.js(key(SHEET, '1'));
  await page.wait(500);
  const digit = since(await keysOf(page), k0);
  const m = await P.shot(kit, page, 'tci-keys-wait.png', { screen: { kind: 'keys', history: P.LONG } });
  P.judgeWhole(kit, m, { wait: true });
  const seen = await page.js(rowsNow(SHEET)), last = seen.rows.find(r => /3\. No, and tell Claude/.test(r.text));
  if (early.length || digit.join('') !== '1') fail(kit, 'tci-keys-wait.png', 'Return in the wait\'s first 800 ms sent something, or a digit after it did not go straight in', { early, digit });
  if (!last || last.bottom > seen.visible.bottom + 0.5 || last.top < seen.visible.top - 0.5) fail(kit, 'tci-keys-wait.png', 'the dialog\'s last choice is not in view', { last, visible: seen.visible });
  await page.js("window.__tc.wait('o1', '')");
  await page.js(P.set('o1', IDLE));
  await page.wait(1200);
  return { now, early, digit, file: m.file };
}

// ---------- (f) the trust prompt and (f2) /model's picker: screen waits ----------

async function screenWait(page, o) {
  await page.js(P.set('o1', o));
  return page.js(`new Promise(res => { const v = document.querySelector('.sheet .term-view'), t0 = performance.now();
    const look = () => (v.classList.contains('waits') ? res(Math.round(performance.now() - t0)) : performance.now() - t0 > 3000 ? res(-1) : requestAnimationFrame(look)); look(); })`);
}

async function stepTrust(kit, page) {
  const after = await screenWait(page, { kind: 'trust' });
  const k0 = (await keysOf(page)).length;
  await page.wait(WAIT_DROP_MS + 200);
  await page.js(key(SHEET, '1'));
  await page.wait(500);
  const sent = since(await keysOf(page), k0);
  const m = await P.shot(kit, page, 'tci-trust.png', { screen: { kind: 'trust' } });
  P.judgeWhole(kit, m, { wait: true, fromTop: true });
  if (after < 0 || after > SCREEN_WAIT_MOST_MS || sent.join('|') !== '1') fail(kit, 'tci-trust.png', 'no screen wait within 150 ms (and a frame), or "1" did not go straight in', { after, sent });
  return { after, sent, file: m.file };
}

async function stepPicker(kit, page) {
  const after = await screenWait(page, { kind: 'picker' });
  const m = await P.shot(kit, page, 'tci-model-picker.png', { screen: { kind: 'picker' } });
  P.judgeWhole(kit, m, { wait: true });
  const k0 = (await keysOf(page)).length;
  const row = await page.js(tapRow(SHEET, /1\.\s+Default/));
  await page.wait(500);
  const sent = since(await keysOf(page), k0);
  if (after < 0 || after > SCREEN_WAIT_MOST_MS || row < 0 || sent.length !== 1 || !/^(\x1b\[A|\x1bOA)\r$/.test(sent[0])) fail(kit, 'tci-model-picker.png', 'no screen wait, or a tap on choice 1 did not send Up then Enter', { after, row, sent });
  await page.js(P.set('o1', IDLE));
  await page.until("!document.querySelector('.sheet .term-view').classList.contains('waits')", 5000);
  await page.wait(800);
  return { after, row, sent, file: m.file };
}

// ---------- (g) Copy all while cropped ----------

async function stepCopy(kit, page) {
  await P.drawn(kit, page, 'copy all', SHEET, 'o1', IDLE);
  const copied = await page.js(`(async () => { let got = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: t => { got = t; return Promise.resolve(); } } });
    const v = document.querySelector('.sheet .term-view'); const on = v.classList.contains('is-cropped'); v.querySelector('.term-corner .term-copy').click();
    for (let i = 0; i < 40 && got === null; i++) await new Promise(r => setTimeout(r, 50)); return { on, text: got }; })()`);
  const text = String(copied.text || '');
  if (!copied.on || !/Worked for 2m 13s/.test(text) || /\$|bypass permissions|Try "fix/.test(text)) fail(kit, 'copy all', 'Copy all while cropped copied the hidden rows, money or nothing', { on: copied.on, tail: text.slice(-160) });
  return { cropped: copied.on, lines: text.split('\n').length, tail: text.slice(-80) };
}

// ---------- (h) the meter event, and the status line's shots ----------

async function stepMeter(kit, page) {
  const stream = await page.js("window.__render.streams.filter(s => s.orb === 'o1').slice(-1)[0]");
  const line = () => page.js("document.querySelector('.sheet .term-status-line').textContent");
  await page.js(`window.__tc.emit('o1', 'meter', ${JSON.stringify({ v: 1, live: true, model: 'Opus 5.6', tokens: 0, effort: 'xhigh', context: null })})`);
  const first = await line();
  await page.js(`window.__tc.emit('o1', 'meter', ${JSON.stringify({ v: 1, live: true, model: 'Opus 5.6', tokens: 0, effort: 'xhigh', context: 15 })})`);
  const second = await line();
  if (!/\?meter=1$/.test(stream.url) || !stream.heard.includes('meter') || first !== 'Opus 5.6 \u00b7 0 tokens \u00b7 xhigh effort' || second !== `${first} \u00b7 15% context`) {
    fail(kit, 'the meter', 'the stream does not ask for the meter, or the status line does not follow it', { stream, first, second });
  }
  return { url: stream.url, heard: stream.heard, first, second };
}

async function statusShots(kit, page, width) {
  const out = [];
  for (const [kind, payload] of STATUS) {
    await page.js(`window.__tc.emit('o1', 'meter', ${JSON.stringify(payload)})`);
    if (kind === 'stale') await page.js("window.__tc.emit('o1', 'error', {})");
    const m = await P.shot(kit, page, `tci-status-${kind}-${width}.png`, { settle: 400 });
    const s = await page.js(`(() => { const p = document.querySelector('.sheet .term-status'), l = p.querySelector('.term-status-line'), r = p.getBoundingClientRect();
      return { state: p.dataset.state, stale: p.hasAttribute('data-stale'), text: l.textContent, height: Math.round(r.height), wrapped: l.getBoundingClientRect().height > 17, opacity: getComputedStyle(p).opacity }; })()`);
    const want = { full: /^Opus 5\.6 · 151\.3k tokens · xhigh( effort)? · 15% context$/, 'no-context': /^Opus 5\.6 · 151\.3k tokens · xhigh( effort)?$/, 'no-effort': /^Opus 5\.6 · 151\.3k tokens · 15% context$/,
      off: /^Covort's status line is turned off\.$/, stale: /^Opus 5\.6 · 151\.3k tokens/ }[kind];
    if (!want.test(s.text) || s.height !== 16 || s.wrapped || (kind === 'stale') !== s.stale || /\$|limit/i.test(s.text)) fail(kit, m.file, 'the status line does not say what it should on one 16 px line', s);
    out.push({ file: m.file, ...s });
  }
  return out;
}

async function statusAt(kit, width) {
  const page = await open(kit, width);
  try {
    await page.js(P.set('o1', IDLE));
    await P.drawn(kit, page, `status at ${width}`, SHEET, 'o1', IDLE);
    return await statusShots(kit, page, width);
  } finally { page.close(); }
}

// ---------- (i) the microphone with the keyboard up ----------

async function stepMic(kit, page) {
  await page.js(P.set('o1', IDLE));
  await P.drawn(kit, page, 'the microphone', SHEET, 'o1', IDLE);
  const sizes = await sizesOf(page);
  await page.js(`document.querySelector('.sheet .term-compose-box').focus({ preventScroll: true }); window.__keyboard(${P.KEYBOARD_PX}); true`);
  await page.wait(1200);
  const where = () => page.js("(() => { const v = document.querySelector('.sheet .term-view'); return { layer: v.querySelector('.term-text').scrollTop, box: v.querySelector('.term-box').scrollTop, page: window.scrollY, focus: document.activeElement && document.activeElement.className }; })()");
  const press = () => page.js(`(() => { const b = document.querySelector('.sheet .term-compose .voice-mic'), ptr = new PointerEvent('pointerdown', { bubbles: true, cancelable: true }), down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    b.dispatchEvent(ptr); b.dispatchEvent(down); return ptr.defaultPrevented && down.defaultPrevented; })()`);
  const say = words => page.js(`(() => { const v = document.querySelector('.sheet .term-voice-box'); v.value = ${JSON.stringify(words)}; v.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const same = (a, b) => a.layer === b.layer && a.box === b.box && a.page === b.page && a.focus === b.focus;
  // from the empty box: the press and the recording move nothing; its words take the stack shape, which grows the box
  // upward, so the transcript slides up with the line still on the box's visible bottom (TC decision 6), and nothing else
  const before = await where(), pressed = await press();
  await page.js(voiceLook(SHEET, 'recording'));
  const row = await P.shot(kit, page, 'tci-rec-row.png', { settle: 500 });
  const during = await where();
  await say('measure the hallway');
  await page.js(voiceLook(SHEET, 'off'));
  await page.wait(500);
  const landed = await where(), m = await page.js(P.measure(SHEET, 'o1')), b = await page.js(boxNow(SHEET));
  const onLine = m.ruleTop <= m.visibleBottom + 0.5 && (m.visibleBottom - m.ruleTop < m.pitch + 1 || m.boxTop === 0);
  // with words in the box already: the press, the recording and its words move nothing at all
  const before2 = await where(), pressed2 = await press();
  await page.js(voiceLook(SHEET, 'recording'));
  const stack = await P.shot(kit, page, 'tci-rec-stack.png', { settle: 500 });
  await say('and the closet');
  await page.js(voiceLook(SHEET, 'off'));
  await page.wait(500);
  const after = await where(), b2 = await page.js(boxNow(SHEET));
  const why = [];
  if (!pressed || !pressed2) why.push('a press on the microphone moved the focus');
  if (!same(before, during)) why.push('the recording moved the terminal, the page or the focus');
  if (landed.layer !== before.layer || landed.page !== before.page || !onLine || !/measure the hallway/.test(b.value) || b.shape !== 'stack') why.push('its words did not land in Covort\'s box with only the box\'s own growth moving the transcript');
  if (!same(before2, after) || !/measure the hallway and the closet/.test(b2.value)) why.push('with words in the box, the microphone\'s words moved something or did not land after them');
  if (why.length) fail(kit, 'tci-rec-row.png', why.join('; '), { before, during, landed, before2, after, onLine, value: b2.value });
  await page.js('window.__keyboard(0); document.activeElement && document.activeElement.blur(); true');
  await page.js(P.typeIn(SHEET, ''));
  await page.wait(800);
  const posts = (await sizesOf(page)) - sizes;
  if (posts !== 0) fail(kit, 'tci-rec-row.png', 'the keyboard round around the recording made a size post (TD 9)', { posts });
  return { before, during, landed, before2, after, value: b2.value, posts, files: [row.file, stack.file] };
}

// ---------- (k) the normal shape after one reserve change ----------

async function stepNormal(kit, page) {
  const before = await sizesOf(page), lastRows = (await page.js("window.__render.sizes.filter(s => s.orb === 'o1').slice(-1)[0]")).rows;
  const normal = { kind: 'normal', history: 12, extra: ['  A notification from Claude Code'] };
  await page.js(P.set('o1', normal));
  await page.wait(2800);
  const m = await P.shot(kit, page, 'tci-normal-reserve.png', { screen: normal });
  P.judgeCrop(kit, m);
  const after = await sizesOf(page), last = await page.js("window.__render.sizes.filter(s => s.orb === 'o1').slice(-1)[0]");
  const seen = await page.js(rowsNow(SHEET));
  const rule = seen.rows.findIndex((r, i) => /^\u2500{10,}/.test(r.text) && /^\u276f/.test((seen.rows[i + 1] || {}).text || ''));
  const coverOnBox = seen.cover && rule >= 0 && Math.abs(seen.cover.top - seen.rows[rule].top) < 1.5;
  const above = rule > 0 ? seen.rows[rule - 1].text.trim() : '';
  if (after !== before + 1 || last.rows !== lastRows + 1 || !coverOnBox) fail(kit, 'tci-normal-reserve.png', 'one size post with one more hidden row, and the cover from the live box\'s top rule, were due', { before, after, last, lastRows, cover: seen.cover, rule, ruleTop: rule >= 0 ? seen.rows[rule].top : null });
  if (!seen.layer.includes(above)) fail(kit, 'tci-normal-reserve.png', 'the row above the live box is hidden too', { above });
  await page.js(P.set('o1', IDLE));
  await page.wait(1000);
  return { sizes: [before, after], rows: [lastRows, last.rows], cover: seen.cover, file: m.file };
}

// ---------- (j) the home, and (h) a paired computer ----------

async function stepHome(kit) {
  const page = P.told(await kit.open({ path: P.PAGE, width: P.WIDTH, height: P.HEIGHT, background: '#0a0f0e' }));
  try {
    await page.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act=\"main-tab\"][data-tab=\"term\"]')");
    await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
    await page.until("(() => { const s = window.__render.sizes.filter(x => x.orb === 'main').slice(-1)[0], r = document.querySelector('[data-part=\"chat\"] .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows); })()", 20000);
    await page.js(P.set('main', IDLE));
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    const home = await P.shot(kit, page, 'tci-home.png', { part: HOME, orb: 'main', screen: IDLE });
    P.judgeCrop(kit, home);
    const sizes = await sizesOf(page, 'main');
    await page.js(`document.querySelector('[data-part="chat"] .term-compose-box').focus({ preventScroll: true }); window.__keyboard(${P.KEYBOARD_PX}); true`);
    await page.wait(1200);
    const kb = await P.shot(kit, page, 'tci-home-keyboard.png', { part: HOME, orb: 'main' });
    const card = await page.js("(() => { const c = document.querySelector('.main-card'), b = document.querySelector('[data-part=\"chat\"] .term-compose').getBoundingClientRect(); return { position: getComputedStyle(c).position, bottom: Math.round(b.bottom), view: window.visualViewport.height }; })()");
    if (card.position !== 'fixed' || card.bottom > card.view + 1 || !kb.focused) fail(kit, 'tci-home-keyboard.png', 'the card is not fixed to the visible screen with Covort\'s box right above the keyboard', card);
    const up = await sizesOf(page, 'main');
    await page.js('window.__keyboard(0); document.activeElement && document.activeElement.blur(); true');
    await page.wait(1200);
    const down = await sizesOf(page, 'main');
    if (up !== sizes || down !== sizes) fail(kit, 'tci-home-keyboard.png', 'the keyboard opening or closing on the home made a size post (TD 9)', { before: sizes, up, down });
    return { card, sizes: [sizes, up, down], files: [home.file, kb.file] };
  } finally { page.close(); }
}

async function stepFine(kit) {
  const page = await open(kit, P.WIDTH, FINE);
  try {
    await page.wait(1200);
    const seen = await page.js(`(() => { const v = document.querySelector('.sheet .term-view'), s = window.__render.streams.filter(x => x.orb === 'o1').slice(-1)[0];
      return { url: s.url, heard: s.heard, dock: !!v.querySelector('.term-dock .term-attach'), compose: !!v.querySelector('.term-compose'), status: !!v.querySelector('.term-status'),
        cropped: v.classList.contains('is-cropped'), cover: !!v.querySelector('.term-crop'), hasCompose: v.classList.contains('has-compose') }; })()`);
    await page.wait(400);
    await page.shot('tci-fine.png');
    P.pageErrors(kit, page, 'tci-fine.png');
    if (/meter/.test(seen.url) || seen.heard.includes('meter') || !seen.dock || seen.compose || seen.status || seen.cropped || seen.cover || seen.hasCompose) fail(kit, 'tci-fine.png', 'a paired computer is not as it was', seen);
    return seen;
  } finally { page.close(); }
}

module.exports = async function tcInt(kit) {
  P.routes(kit);
  kit.route(`GET ${FINE}`, () => finePage());
  const page = await open(kit, P.WIDTH);
  await page.wait(1500);
  const out = { window: { width: P.WIDTH, height: P.HEIGHT, scale: kit.scale, keyboard: P.KEYBOARD_PX } };
  try {
    out.idle = await stepIdle(kit, page);
    out.type = await stepType(kit, page);
    out.growKeyboard = await stepGrowKeyboard(kit, page);
    out.slash = await stepSlash(kit, page);
    out.own = await stepOwn(kit, page);
    out.copy = await stepCopy(kit, page);
    out.keysWait = await stepKeysWait(kit, page);
    out.trust = await stepTrust(kit, page);
    out.picker = await stepPicker(kit, page);
    out.meter = await stepMeter(kit, page);
    out.status = { 390: await statusShots(kit, page, 390) };
    await page.js(`window.__tc.emit('o1', 'replay', { data: '', running: true, startedAt: 1, ended: 0, cols: window.__tc.grid('o1').cols, rows: window.__tc.grid('o1').rows })`);
    await page.js(`window.__tc.emit('o1', 'meter', ${JSON.stringify(METER)})`);
    out.mic = await stepMic(kit, page);
    out.normal = await stepNormal(kit, page);
  } finally { page.close(); }
  for (const w of STATUS_WIDTHS.filter(x => x !== 390)) out.status[w] = await statusAt(kit, w);
  out.home = await stepHome(kit);
  out.fine = await stepFine(kit);
  kit.write('tc-int.json', out);
  return { steps: Object.keys(out) };
};
