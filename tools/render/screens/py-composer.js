'use strict';
// PY decisions 8 and 10 rendered hidden (see tools/render/harness.js): the message box runs across the bottom of the
// screen as one field, grows with its words and sits right on the keyboard. Since TD (decisions 13 and 14) the field is
// the terminal's box (web/phone-compose.js, loaded through tools/render/phone-with-compose.js until phone.html carries
// it): one row when empty with no send, the words on their own line above the +, the mic and send from the first
// letter, six lines at most. 390 by 844 unless said:
//   py-home-empty.png      the home bar, empty: dark glass from edge to edge and to the bottom, the field 8 px in, the + at
//                          its left, the mic at its right, no send (nothing to send)
//   py-home-3.png          three lines typed: the words on their own lines at the top, the +, the mic and send under them
//   py-home-8.png          eight lines: six show and the rest scroll inside, no word runs under a button
//   py-home-recording.png  recording inside the field: the level in the words' place (the words kept under it), the +
//                          hidden in place, Stop at the right
//   py-keyboard-home.png   the box focused with the keyboard up (a stubbed visual viewport): the bar right on the
//                          keyboard, no gap, placed ahead at the keyboard's last height on the second focus
//   py-keyboard-sheet.png  an orb's sheet on Plain, its box focused with the keyboard up: the sheet holds the visible part
//   py-sheet.png           an orb sheet's bar with three lines in its box
//   py-wide.png            1024 by 768: the main orb's bar inside the right pane, spanning it, the pane's reserve above it
//   py-new-orb.png         New orb: the first message in the field look with the mic inside at its right
// A stand-in visual viewport is injected before the page's scripts, so web/phone-viewport.js (which phone.html loads)
// follows it and the keyboard can be opened by hand (window.__keyboard). No microphone is opened: getUserMedia answers a made-up stream
// from the page's own Web Audio, and the voice route is held open. Every fact here is made up; nothing reaches an orb,
// nothing is sent, and nothing shows on screen.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const FEED = require('../feed-sample');
const { openWithCompose } = require('../phone-with-compose');

const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE = Object.freeze({ width: 390, height: 844 });
const WIDE = Object.freeze({ width: 1024, height: 768 });
const KEYBOARD_PX = 336;          // an iPhone's keyboard with its suggestion bar
const SETTLE_MS = 600;
const MINUTE = 60 * 1000;
const FIELD = Object.freeze({ min: 48, inset: 8, radius: '24px', button: 36, hit: 44, line: 22, pad: 14, rows: 6 });
const LINES = Object.freeze({
  three: 'Use the second price column.\nRound tax half up to the cent.\nThen run the tests again.',
  eight: ['Check the tax table for the Lincoln Park job.', 'Move overhead and profit above tax.', 'Keep the room notes as they are.', 'Use the second price column.',
    'Round tax half up to the cent.', 'Run the tests again.', 'Tell Brady the scan can wait.', 'Send me the new total when it is done.'].join('\n'),
});

function state(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'idle', done: ['Added the rooms'],
      at: now - MINUTE, feed: FEED.HISTORY },
    { id: 'o2', name: 'Calendar: sync button', model: { id: 'opus', name: 'Opus' }, color: PALETTE[1], number: 1, workspace: 'restomo', state: 'done', at: now - 3 * MINUTE }],
    peers: [], colors: {}, lines: [], mockable: new Set(), hub: { busy: false, chat: [] },
  });
}

const MODELS = Object.freeze({
  v: 1, space: { id: 'restomo', name: 'Restomo' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], memory: { used: 18, total: 32 },
  items: [{ id: 'fable', name: 'Fable', short: 'Fable', color: '#e2620e', kind: 'claude', goodAt: 'Planning a large change and careful work across many files.',
    cost: 'Uses the Claude plan\'s weekly limit.', size: 0, connected: true, why: '', download: false, pulling: false }],
  accounts: [{ id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', ready: true, say: '' }],
});

function routes(kit) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  kit.route('GET /api/phone/orb/main/feed', () => ({ v: 1, orb: 'main', items: FEED.HISTORY.slice(-6), earlier: [{ who: 'you', text: 'Is Brady on the room scan?' }] }));
  kit.route('GET /api/phone/orb/o1/feed', () => ({ v: 1, orb: 'o1', items: FEED.HISTORY, earlier: [] }));
  kit.route('GET /api/phone/orb/o1/model', () => ({ current: 'fable', items: [{ id: 'fable', name: 'Claude Fable 5.2', short: 'Fable', color: '#e2620e', kind: 'claude', on: true, say: '' }] }));
  kit.route('GET /api/phone/orb/main/model', () => ({ current: 'opus', items: [{ id: 'opus', name: 'Claude Opus', short: 'Opus', color: '#7c4dff', kind: 'claude', on: true, say: '' }] }));
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: 'sam-main', items: [{ id: 'sam-main', label: 'Main', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }],
    usage: { account: { id: 'sam-main' }, week: { used: 0.41 } } }));
  kit.route('GET /api/phone/models', () => MODELS);
  kit.route('POST /api/phone/voice', () => ({ sse: true }));   // held open: a recording is never written down here
}

// Runs in the page before its own scripts: a visual viewport the screen moves, and a drawn keyboard in its room.
function keyboardStub() {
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

// Runs in the page before its own scripts: getUserMedia answers a made-up stream (a tone whose loudness rises and
// falls), so a recording shows its level; no microphone is opened.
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

const script = fn => '(' + fn.toString() + ')();';
const injections = () => [script(keyboardStub), script(fakeMicrophone)];

// Runs in the page: a bar, its field and what is in it, as drawn (in the box's order: the words, the +, then the voice
// part's mic, Stop or pill and send; the hidden voice box left out).
const lookOf = barSel => `(() => {
  const bar = document.querySelector(${JSON.stringify(barSel)}), field = bar && bar.querySelector('.msg-box');
  if (!field) return null;
  const r = e => e.getBoundingClientRect(), box = e => { const b = r(e); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), height: Math.round(b.height) }; };
  const parts = [...field.children].flatMap(e => (e.classList.contains('msg-voice') ? [...e.children] : [e])).filter(e => !e.classList.contains('vh'));
  const shown = parts.filter(e => e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden');
  const name = e => e.matches('[data-attach]') ? 'attach' : e.matches('textarea') ? 'words' : e.classList.contains('voice-mic') ? 'mic' : e.classList.contains('voice-stop') ? 'stop'
    : e.matches('[data-send]') ? 'send' : e.classList.contains('voice-pill') ? 'pill' : e.className;
  const f = r(field), words = field.querySelector('.msg-words'), mic = field.querySelector('.voice-mic'), send = field.querySelector('[data-send]'), cs = getComputedStyle(field);
  const hit = e => { const b = getComputedStyle(e, '::before'); return Math.round(r(e).width - 2 * parseFloat(b.left || '0')); };
  return { edge: document.documentElement.clientWidth, view: innerHeight, bar: box(bar), field: box(field), radius: cs.borderTopLeftRadius, border: cs.borderTopColor, names: shown.map(name),
    shape: field.getAttribute('data-shape'), buttons: shown.filter(e => e.tagName === 'BUTTON').map(e => ({ name: name(e), w: Math.round(r(e).width), h: Math.round(r(e).height), hit: hit(e), gap: Math.round(f.bottom - r(e).bottom) })),
    words: words && words.getClientRects().length ? { ...box(words), lines: words.value ? words.value.split('\\n').length : 1, scrolls: words.scrollHeight > words.clientHeight + 1, ground: getComputedStyle(words).backgroundColor,
      line: parseFloat(getComputedStyle(words).lineHeight), size: parseFloat(getComputedStyle(words).fontSize), opacity: Number(getComputedStyle(words).opacity), overflow: getComputedStyle(words).overflowY } : null,
    micLeft: mic && mic.getClientRects().length ? Math.round(r(mic).left) : null, micTop: mic && mic.getClientRects().length ? Math.round(r(mic).top) : null,
    sendShown: Boolean(send && send.getClientRects().length && getComputedStyle(send).display !== 'none'), sendOpacity: send ? Number(getComputedStyle(send).opacity) : null,
    barPad: getComputedStyle(bar).paddingBottom, barGround: getComputedStyle(bar).backgroundColor, blur: getComputedStyle(bar).backdropFilter, edgeTop: getComputedStyle(bar).borderTopColor,
    keyboard: document.documentElement.dataset.keyboard || '', glide: document.documentElement.dataset.glide || '',
    vars: ['--vvh', '--kb', '--bar-h'].map(k => getComputedStyle(document.documentElement).getPropertyValue(k).trim()) };
})()`;

function noErrors(kit, file, page) {
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
}

async function shoot(kit, page, file, barSel) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(lookOf(barSel));
  const taken = await page.shot(file);
  noErrors(kit, file, page);
  if (!seen) kit.fail(`${file}: there is no field in ${barSel}.`);
  return { file, width: taken.width, height: taken.height, seen };
}

// The field is the visible box: 48 px at least, 8 px from each edge of its bar, a 24 px radius, buttons 36 px drawn
// with 44 px to tap and held to its bottom, the words 16 px on 22 px lines on no ground of their own, never under a button
// (beside the buttons in the row shape, above them in the stack shape), six lines at most and scrolling past them.
function judgeField(kit, shot, want) {
  const s = shot.seen;
  if (!s) return;
  const why = [];
  if (s.field.height < FIELD.min) why.push(`the field is ${s.field.height} px tall`);
  if (Math.abs(s.field.left - s.bar.left - FIELD.inset) > 1 || Math.abs(s.bar.right - s.field.right - FIELD.inset) > 1) why.push('the field is not 8 px from each side of its bar');
  if (s.radius !== FIELD.radius) why.push(`its radius is ${s.radius}`);
  if (want.names && s.names.join() !== want.names.join()) why.push(`it holds ${s.names.join(', ')}, not ${want.names.join(', ')}`);
  s.buttons.forEach(b => { if (b.w !== FIELD.button || b.h !== FIELD.button || b.hit !== FIELD.hit) why.push(`${b.name} is ${b.w} by ${b.h} with ${b.hit} px to tap`); if (Math.abs(b.gap - 6) > 1) why.push(`${b.name} is ${b.gap} px off the field's bottom`); });
  if (s.words && s.words.opacity > 0) {
    if (s.words.size !== 16 || s.words.line !== FIELD.line || s.words.ground !== 'rgba(0, 0, 0, 0)') why.push(`the words are ${JSON.stringify(s.words)}`);
    const shows = Math.min(want.lines || 1, FIELD.rows);
    if (Math.round(s.words.height) < shows * FIELD.line + FIELD.pad) why.push(`${want.lines || 1} lines get ${s.words.height} px`);
    if ((want.lines || 1) > FIELD.rows ? !s.words.scrolls || s.words.overflow !== 'auto' : s.words.scrolls) why.push(`${want.lines || 1} lines ${s.words.scrolls ? 'scroll' : 'do not scroll'} inside`);
    if (s.micLeft !== null && (s.shape === 'stack' ? s.words.bottom > s.micTop + 1 : s.words.right > s.micLeft + 1)) why.push('the words run under the microphone');
  }
  if (want.bleed && (s.bar.left !== 0 || s.bar.right !== s.edge)) why.push(`the bar runs from ${s.bar.left} to ${s.bar.right}, not edge to edge (${s.edge})`);
  if (want.bottom !== undefined && Math.abs(s.bar.bottom - want.bottom) > 1) why.push(`the bar's bottom is at ${s.bar.bottom}, not ${want.bottom}`);
  if (want.glass && (!/blur\(14px\)/.test(s.blur) || s.edgeTop !== 'rgba(255, 255, 255, 0.04)')) why.push(`the bar is not the glass with its hairline: ${s.blur}, ${s.edgeTop}`);
  if (want.send !== undefined && s.sendShown !== want.send) why.push(`send is ${s.sendShown ? 'shown' : 'hidden'}`);
  if (s.sendShown && s.sendOpacity !== 1) why.push(`send is drawn at ${s.sendOpacity} opacity`);
  why.forEach(w => kit.fail(`${shot.file}: ${w}. ${JSON.stringify(s)}`));
}

const typeInto = (sel, words) => `(() => { const b = document.querySelector(${JSON.stringify(sel)}); b.focus(); b.value = ${JSON.stringify(words)};
  b.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
// The hidden window never has the system's focus, so focus() there sends no focusin and :focus never matches (only
// :focus-within does); the screen sends the focusin and focusout a phone sends with them.
const focusBox = sel => `(() => { const b = document.querySelector(${JSON.stringify(sel)}); b.focus(); b.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  return document.activeElement === b; })()`;
const blurBox = sel => `(() => { const b = document.querySelector(${JSON.stringify(sel)}); b.blur(); b.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); return true; })()`;
const toFoot = "window.scrollTo(0, document.documentElement.scrollHeight); new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))";
const HOME_BAR = '[data-part="composer"]';
// The orb's feed scrolled to its newest line, as a person reading it, and whether it still is.
const FEED_TO_END = "(() => { const p = document.querySelector('.sheet .plain'); p.scrollTop = p.scrollHeight; p.dispatchEvent(new Event('scroll')); return true; })()";
const FEED_AT_END = "(() => { const p = document.querySelector('.sheet .plain'); return p.scrollTop + p.clientHeight >= p.scrollHeight - 2; })()";
const WITH_MIC = "!!document.querySelector('.msg-box .voice-mic')";

async function home(kit) {
  const page = await openWithCompose(kit, { width: PHONE.width, height: PHONE.height, background: '#0a0f0e', inject: injections() });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && ${WITH_MIC} && document.querySelectorAll('[data-part="chat"] .plain > *').length > 2`);
  await page.js(toFoot);
  const out = [];
  const empty = await shoot(kit, page, 'py-home-empty.png', HOME_BAR);
  judgeField(kit, empty, { names: ['words', 'attach', 'mic'], bleed: true, bottom: PHONE.height, glass: true, send: false });
  if (empty.seen && empty.seen.field.height !== FIELD.min) kit.fail(`py-home-empty.png: the empty field is ${empty.seen.field.height} px, not ${FIELD.min}.`);
  if (empty.seen && empty.seen.vars[2] !== `${empty.seen.bar.height}px`) kit.fail(`py-home-empty.png: --bar-h is ${empty.seen.vars[2]}, not the bar's ${empty.seen.bar.height} px.`);
  out.push(empty);
  await page.js(typeInto('#say-text', LINES.three));
  await page.js(toFoot);
  const three = await shoot(kit, page, 'py-home-3.png', HOME_BAR);
  judgeField(kit, three, { names: ['words', 'attach', 'mic', 'send'], bleed: true, bottom: PHONE.height, lines: 3, send: true });
  if (three.seen && three.seen.vars[2] !== `${three.seen.bar.height}px`) kit.fail(`py-home-3.png: --bar-h did not follow the bar as it grew: ${three.seen.vars[2]}.`);
  out.push(three);
  await page.js(typeInto('#say-text', LINES.eight));
  await page.js(toFoot);
  const eight = await shoot(kit, page, 'py-home-8.png', HOME_BAR);
  judgeField(kit, eight, { names: ['words', 'attach', 'mic', 'send'], bleed: true, bottom: PHONE.height, lines: 8, send: true });
  out.push(eight);
  await page.js("(() => { const b = document.querySelector('#say-text'); b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); b.blur(); return true; })()");
  await page.js("document.querySelector('.msg-box .voice-mic').click(); true");
  await page.until("(document.querySelector('.msg-box .voice-pill') || {}).dataset.phase === 'recording'");
  await page.wait(1800);
  const rec = await shoot(kit, page, 'py-home-recording.png', HOME_BAR);
  judgeField(kit, rec, { names: ['words', 'pill', 'stop'], bleed: true, bottom: PHONE.height });
  if (rec.seen && (!rec.seen.words || rec.seen.words.opacity !== 0)) kit.fail(`py-home-recording.png: the words are not kept in place under the pill: ${JSON.stringify(rec.seen.words)}.`);
  if (rec.seen && rec.seen.field.height !== FIELD.min) kit.fail(`py-home-recording.png: the field is ${rec.seen.field.height} px while it records.`);
  out.push(rec);
  await page.js("document.querySelector('.voice-cancel').click(); true");
  await page.until("!document.querySelector('.msg-box .voice-pill:not([hidden])')");
  out.push(await keyboardHome(kit, page));
  page.close();
  return out;
}

// The first focus finds no keyboard height yet: the bar moves when the keyboard says where it is. Closed and focused
// again, the bar goes at once to the last height (placed ahead, gliding), before the keyboard says anything.
async function keyboardHome(kit, page) {
  await page.js(toFoot);
  await page.js(focusBox('#say-text'));
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  await page.wait(SETTLE_MS);
  await page.js(blurBox('#say-text'));
  await page.js('window.__keyboard(0); true');
  await page.wait(SETTLE_MS);
  await page.js(focusBox('#say-text'));
  const ahead = await page.js("(() => { const h = document.documentElement; return { keyboard: h.dataset.keyboard || '', glide: h.dataset.glide || '', kb: getComputedStyle(h).getPropertyValue('--kb').trim() }; })()");
  if (ahead.keyboard !== 'open' || !ahead.glide || ahead.kb !== `${KEYBOARD_PX}px`) kit.fail(`py-keyboard-home.png: the second focus did not place the bar ahead at the last height: ${JSON.stringify(ahead)}.`);
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  const shot = await shoot(kit, page, 'py-keyboard-home.png', HOME_BAR);
  judgeField(kit, shot, { names: ['words', 'attach', 'mic'], bleed: true, bottom: PHONE.height - KEYBOARD_PX, send: false });
  if (shot.seen && (shot.seen.barPad !== '8px' || shot.seen.keyboard !== 'open')) kit.fail(`py-keyboard-home.png: with the keyboard up the bar keeps ${shot.seen.barPad} at its foot (${shot.seen.keyboard}).`);
  shot.ahead = ahead;
  return shot;
}

async function sheets(kit) {
  const page = await openWithCompose(kit, { width: PHONE.width, height: PHONE.height, background: '#0a0f0e', inject: injections() });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act="orb"][data-orb="0"]')`);
  await page.js("localStorage.setItem('aidinal-phone-tab', 'plain'); document.querySelector('[data-act=\"orb\"][data-orb=\"0\"]').click(); true");
  await page.until(`!!document.querySelector('.sheet #tell-text') && ${WITH_MIC} && document.querySelectorAll('.sheet .plain > *').length > 2`);
  await page.js(typeInto('#tell-text', LINES.three));
  await page.js("document.querySelector('#tell-text').blur(); true");
  await page.js(FEED_TO_END);
  const bar = await shoot(kit, page, 'py-sheet.png', '.sheet .tell-bar');
  judgeField(kit, bar, { names: ['words', 'attach', 'mic', 'send'], bleed: true, bottom: PHONE.height, lines: 3, glass: true, send: true });
  await page.js("(() => { const b = document.querySelector('#tell-text'); b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
  await page.js(FEED_TO_END);
  await page.wait(SETTLE_MS);
  await page.js(focusBox('#tell-text'));
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  const typing = await shoot(kit, page, 'py-keyboard-sheet.png', '.sheet .tell-bar');
  if (!await page.js(FEED_AT_END)) kit.fail('py-keyboard-sheet.png: the feed was at its newest line and lost it when the sheet gave room to the keyboard.');
  judgeField(kit, typing, { names: ['words', 'attach', 'mic'], bleed: true, bottom: PHONE.height - KEYBOARD_PX, send: false });
  const held = await page.js("(() => { const s = document.querySelector('.sheet').getBoundingClientRect(), p = document.querySelector('.sheet .plain').getBoundingClientRect(); return { top: Math.round(s.top), height: Math.round(s.height), plain: Math.round(p.height) }; })()");
  if (held.top !== 0 || held.height !== PHONE.height - KEYBOARD_PX || held.plain < 96) kit.fail(`py-keyboard-sheet.png: the sheet does not hold the visible part with its feed above the bar: ${JSON.stringify(held)}.`);
  typing.held = held;
  page.close();
  return [bar, typing];
}

// Two panes: the main orb's bar spans the right pane at its foot, and the pane keeps room for it (--bar-h).
async function wide(kit) {
  const page = await openWithCompose(kit, { width: WIDE.width, height: WIDE.height, background: '#0a0f0e', inject: injections() });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && document.getElementById('app').dataset.layout === 'wide' && ${WITH_MIC}`);
  await page.until("(() => { const p = document.querySelector('[data-part=\"chat\"] .plain'); return Boolean(p && p.textContent.trim()); })()");
  const shot = await shoot(kit, page, 'py-wide.png', HOME_BAR);
  judgeField(kit, shot, { names: ['words', 'attach', 'mic'], send: false });
  const pane = await page.js(`(() => { const c = document.querySelector('[data-part="chat"]').getBoundingClientRect(), b = document.querySelector('${HOME_BAR}').getBoundingClientRect(),
    p = document.querySelector('[data-part="chat"] .main-panel').getBoundingClientRect(), pad = getComputedStyle(document.querySelector('[data-part="chat"]')).paddingBottom;
    return { pane: [Math.round(c.left), Math.round(c.right), Math.round(c.bottom)], bar: [Math.round(b.left), Math.round(b.right), Math.round(b.bottom), Math.round(b.height)], panelBottom: Math.round(p.bottom), barTop: Math.round(b.top), pad }; })()`);
  if (Math.abs(pane.bar[0] - pane.pane[0] - 1) > 1 || Math.abs(pane.pane[1] - pane.bar[1] - 1) > 1 || Math.abs(pane.pane[2] - pane.bar[2] - 1) > 1) kit.fail(`py-wide.png: the bar does not span the right pane at its foot: ${JSON.stringify(pane)}.`);
  if (pane.panelBottom > pane.barTop + 1 || pane.pad !== `${pane.bar[3] + 12}px`) kit.fail(`py-wide.png: the pane's reserve does not follow the bar: ${JSON.stringify(pane)}.`);
  shot.pane = pane;
  page.close();
  return shot;
}

async function newOrb(kit) {
  const page = await openWithCompose(kit, { width: PHONE.width, height: PHONE.height, background: '#0a0f0e', inject: injections() });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act="rm-new"]')`);
  await page.js("document.querySelector('[data-act=\"rm-new\"]').click(); true");
  await page.until("!!document.querySelector('#rmn-text[data-voice] ~ .voice-mic')");
  await page.js("document.querySelector('#rmn-text').scrollIntoView({ block: 'center' }); true");
  await page.wait(SETTLE_MS);
  const seen = await page.js(`(() => { const row = document.querySelector('.rmn-row'), b = row.querySelector('textarea'), mic = row.querySelector('.voice-mic'), r = e => e.getBoundingClientRect(), cs = getComputedStyle(row);
    return { radius: cs.borderTopLeftRadius, height: Math.round(r(row).height), ground: cs.backgroundColor, words: getComputedStyle(b).backgroundColor, attach: Boolean(row.querySelector('[data-attach]')),
      mic: [Math.round(r(mic).width), Math.round(r(mic).height)], micInside: r(mic).right <= r(row).right - 4 && r(mic).left >= r(b).right - 1, micBottom: Math.round(r(row).bottom - r(mic).bottom) }; })()`);
  const taken = await page.shot('py-new-orb.png');
  noErrors(kit, 'py-new-orb.png', page);
  if (seen.radius !== FIELD.radius || seen.height !== FIELD.min || seen.words !== 'rgba(0, 0, 0, 0)' || seen.attach) kit.fail(`py-new-orb.png: the first message is not in the field look, with no +: ${JSON.stringify(seen)}.`);
  if (seen.mic.join() !== `${FIELD.button},${FIELD.button}` || !seen.micInside || Math.abs(seen.micBottom - 6) > 1) kit.fail(`py-new-orb.png: the mic is not inside the field at its right: ${JSON.stringify(seen)}.`);
  page.close();
  return { file: 'py-new-orb.png', width: taken.width, height: taken.height, seen };
}

module.exports = async function pyComposerScreen(kit) {
  routes(kit);
  const shots = [...await home(kit), ...await sheets(kit), await wide(kit), await newOrb(kit)];
  const summary = shots.map(s => ({ file: s.file, width: s.width, height: s.height, seen: s.seen, ahead: s.ahead, held: s.held, pane: s.pane }));
  kit.write('py-composer.json', { shots: summary });
  return { shots: summary };
};
