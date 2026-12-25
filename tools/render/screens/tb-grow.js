'use strict';
// TB decisions 1 to 3 rendered hidden (see tools/render/harness.js): message boxes that grow with their words, and
// Jump to the newest line, on the phone (390 by 844) and on the computer's main orb (580 by 580).
//   tb-phone-home-box.png   the home's main orb box with four lines: one line taller each, the mic and send at its bottom right
//                           (since TD the terminal's box, web/phone-compose.js, loaded through tools/render/phone-with-compose.js
//                           until phone.html carries it: the words on their own lines above the +, the mic and send)
//   tb-phone-feed-jump.png  the home's Plain scrolled up after new lines came: the round button with its dot, above the box
//   tb-phone-sheet-box.png  an orb's sheet with three lines in its box
//   tb-phone-term-jump.png  the same orb's Terminal (typed straight into, no box since PX decision 4) scrolled up: the
//                           button in its corner, above the microphone
//   tb-hub-box.png          the computer's main orb on Plain with five lines in its box
//   tb-hub-feed-jump.png    its Plain scrolled up after new lines came: the button with its dot at the feed's bottom right
//   tb-hub-term-jump.png    its Terminal scrolled up: the button in the terminal's corner
// Every page gets made-up state through the harness's own routes or a stand-in window.aidinal; nothing reaches a real
// orb, nothing is sent, and nothing shows on screen. Each picture is checked: a box's height for its lines, the send
// button at the box's bottom right, the button inside its view, clear of the box and the terminal's microphone, and its dot.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const HT = require('../../../web/hub-term.js');
const { openWithCompose } = require('../phone-with-compose');

const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE = Object.freeze({ width: 390, height: 844 });
const HUB = Object.freeze({ side: 580 });
const SETTLE_MS = 700;
const FEED_LOOK_MS = 9000;           // the phone looks at an open feed every 3 s; room for a busy machine
const MINUTE = 60 * 1000;
const NOW = Date.now();
const LINES = Object.freeze({
  phone: 'Check the tax table for the Lincoln Park job.\nThen move overhead and profit above tax.\nKeep the room notes as they are.\nSend me the new total when it is done.',
  sheet: 'Use the second price column.\nRound tax half up to the cent.\nThen run the tests again.',
  hub: 'Ask the estimates orb where it stands.\nIf it is past step 4, have it check the tax table.\nThen tell Brady the room scan can wait.\nI want the owner report first.\nSend me one line when it is all done.',
});

// A long made-up feed, so the view scrolls: what was asked, steps and answers, turn after turn.
function feedItems(turns, from = 0) {
  return Array.from({ length: turns }, (_, n) => n + from).flatMap(i => [
    { id: `y${i}`, t: i * 10 + 1, k: 'you', text: `Step ${i + 1}: check the room quantities for the kitchen and the hall.` },
    { id: `s${i}`, t: i * 10 + 2, k: 'step', dot: 'ok', text: 'Read 3 files · Edited the room table · Ran the tests' },
    { id: `e${i}`, t: i * 10 + 3, k: 'end', dot: 'ok', text: `Turn ${i + 1} is in: the kitchen and the hall now take their size from the scan.`, meta: '2 min · 8.1k tokens' },
  ]);
}

// A long made-up terminal: Claude Code's own lines, so it scrolls back.
function termLines(n) {
  const E = '\x1b[', paint = (c, s) => `${E}${c}m${s}${E}0m`;
  return Array.from({ length: n }, (_, i) => (i % 3 === 0 ? `${paint('32', '\u25cf')} Read(lib/estimate/room-${i}.js)` : i % 3 === 1 ? `  ${paint('90', '\u23bf')}  Read ${40 + i} lines` : ''))
    .concat(['', `${paint('90', '>')} `]).join('\r\n');
}

// ---------- the phone ----------

function phoneStateNow(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'idle', done: ['Added the rooms'], at: now - MINUTE }],
    peers: [], colors: {}, lines: [], mockable: new Set(), hub: { busy: false, chat: [] },
  });
}

function phoneRoutes(kit, feeds) {
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'web/phone.js'), 'utf8') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: fs.readFileSync(path.join(ROOT, 'web/phone.webmanifest'), 'utf8') }));
  kit.route('GET /x/xterm-links.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'node_modules/@xterm/addon-web-links/lib/addon-web-links.js'), 'utf8') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => phoneStateNow(Date.now()));
  // The main orb's feed grows by a turn once the screen says so, as new output does.
  kit.route('GET /api/phone/orb/main/feed', () => ({ v: 1, orb: 'main', items: feedItems(feeds.main), earlier: [] }));
  kit.route('GET /api/phone/orb/o1/feed', () => ({ v: 1, orb: 'o1', items: feedItems(4), earlier: [] }));
  const replay = { data: termLines(150), running: true, startedAt: 1, ended: 0, cols: 64, rows: 24 };
  kit.route('GET /api/phone/orb/o1/term', () => ({ status: 200, type: 'text/event-stream', body: `retry: 600000\n\nevent: replay\ndata: ${JSON.stringify(replay)}\n\n` }));
  for (const at of ['POST /api/phone/orb/o1/size', 'POST /api/phone/orb/o1/keys']) kit.route(at, () => ({ ok: true }));
  kit.route('GET /api/phone/orb/o1/model', () => ({ current: 'fable', items: [] }));
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: '', items: [], usage: {} }));
}

// Runs in the page: a box's height and lines, its send button's place, and a jump button's place and look. On a phone
// box (the shared box, TD) send and the mic sit at the bottom of the box (.msg-box), inside its 1 px edge and 5 px padding,
// and the microphone records into the box's hidden voice box (data-voice), not the words.
const boxScript = sel => `(() => {
  const box = document.querySelector(${JSON.stringify(sel)}), send = box.form ? box.form.querySelector('[data-send]') : null, field = box.closest('.msg-box');
  const r = (field || box).getBoundingClientRect(), inset = field ? 6 : 0, foot = r.bottom - inset;
  const m = box.form ? box.form.querySelector('.voice-mic') : null;
  const s = send ? send.getBoundingClientRect() : null, cs = getComputedStyle(box);
  return { height: Math.round(box.getBoundingClientRect().height), lines: box.value.split('\\n').length, lineHeight: parseFloat(cs.lineHeight), scrolls: box.scrollHeight > box.clientHeight + 1,
    sendBottomGap: s ? Math.round(foot - s.bottom) : null, sendRight: s ? s.right >= r.right - inset - 2 : null, voice: Boolean(box.form && box.form.querySelector('.msg-voice-box[data-voice]')),
    sendMark: Boolean(send), mic: Boolean(m && m.offsetParent !== null && send && m.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING && Math.abs(m.getBoundingClientRect().bottom - foot) <= 2) };
})()`;
const jumpScript = (scope, under) => `(() => {
  const root = document.querySelector(${JSON.stringify(scope)}), b = root && root.querySelector('.jump'), bar = b && b.closest('.jump-bar'), prev = bar && bar.previousElementSibling;
  const view = b && (b.closest('.term-box, #pTerm, #plain') || (prev && prev.classList.contains('plain') ? prev : null) || root);
  if (!b) return null;
  const r = b.getBoundingClientRect(), v = view.getBoundingClientRect(), u = ${under ? `document.querySelector(${JSON.stringify(under)})` : 'null'};
  return { on: b.classList.contains('is-on'), dot: b.classList.contains('has-dot'), seen: getComputedStyle(b).visibility === 'visible', label: b.getAttribute('aria-label'),
    size: Math.round(r.width), inside: r.right <= v.right + 1 && r.bottom <= v.bottom + 1 && r.top >= v.top - 1, rightGap: Math.round(v.right - r.right), bottomGap: Math.round(v.bottom - r.bottom),
    clearOf: u ? r.bottom <= u.getBoundingClientRect().top + 1 : true };
})()`;
// How many jump buttons can be seen on the page: a hidden tab's never shows.
const VISIBLE_JUMPS = "[...document.querySelectorAll('.jump')].filter(b => getComputedStyle(b).visibility === 'visible').length";
const typeInto = (sel, words) => `(() => { const b = document.querySelector(${JSON.stringify(sel)}); b.focus(); b.value = ${JSON.stringify(words)};
  b.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
const footScroll = "window.scrollTo(0, document.documentElement.scrollHeight); new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))";

function checkBox(kit, file, seen, lines, mic = true) {
  const want = Math.round(seen.lineHeight * lines);
  if (seen.lines !== lines || seen.height < want || seen.scrolls) kit.fail(`${file}: the box with ${lines} lines is ${JSON.stringify(seen)}; it should show every line.`);
  if (seen.sendMark && (Math.abs(seen.sendBottomGap) > 2 || !seen.sendRight)) kit.fail(`${file}: the send button is not at the box's bottom right: ${JSON.stringify(seen)}.`);
  if (mic && (!seen.voice || !seen.mic)) kit.fail(`${file}: the microphone (web/phone-voice.js) is not before send at the box's bottom: ${JSON.stringify(seen)}.`);
}
function checkJump(kit, file, seen, dot) {
  if (!seen || !seen.on || !seen.seen || seen.label !== 'Jump to the newest line') kit.fail(`${file}: Jump to the newest line does not show: ${JSON.stringify(seen)}.`);
  else if (!seen.inside || !seen.clearOf) kit.fail(`${file}: the button is outside its view or over the box: ${JSON.stringify(seen)}.`);
  else if (seen.dot !== dot) kit.fail(`${file}: its dot is ${seen.dot}, not ${dot}.`);
}
function noErrors(kit, file, page) {
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
}

async function phoneHome(kit, feeds) {
  const page = await openWithCompose(kit, { width: PHONE.width, height: PHONE.height, background: '#0a0f0e' });
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-part=\"chat\"] .fd-end').length > 3");
  await page.js(typeInto('#say-text', LINES.phone));
  await page.js(footScroll);
  await page.wait(SETTLE_MS);
  const box = await page.js(boxScript('#say-text'));
  checkBox(kit, 'tb-phone-home-box.png', box, 4);
  await page.shot('tb-phone-home-box.png');
  // Scrolled up, then a new turn comes in: the button shows, with its dot.
  await page.js("document.activeElement.blur(); const p = document.querySelector('[data-part=\"chat\"] .plain'); p.scrollTop = 0; p.dispatchEvent(new Event('scroll')); true");
  await page.until("document.querySelector('[data-part=\"chat\"] .jump').classList.contains('is-on')");
  feeds.main += 1;
  await page.until("document.querySelector('[data-part=\"chat\"] .jump').classList.contains('has-dot')", FEED_LOOK_MS);
  await page.wait(SETTLE_MS);
  const jump = await page.js(jumpScript('[data-part="chat"]', '[data-part="composer"] .composer'));
  checkJump(kit, 'tb-phone-feed-jump.png', jump, true);
  await page.shot('tb-phone-feed-jump.png');
  // Tapped, the feed goes to its newest line and the button hides.
  await page.js("document.querySelector('[data-part=\"chat\"] .jump').click(); true");
  await page.until("!document.querySelector('[data-part=\"chat\"] .jump').classList.contains('is-on')");
  noErrors(kit, 'phone home', page);
  page.close();
  return { box, jump };
}

// Injected before the page's scripts: every xterm the page makes is kept, so the screen can scroll it back (a synthetic
// wheel does not move xterm). Nothing else about xterm changes.
function keepTerms() {
  let real;
  window.__terms = [];
  Object.defineProperty(window, 'Terminal', { configurable: true, get: () => real,
    set: T => { real = typeof T === 'function' ? class extends T { constructor(...a) { super(...a); window.__terms.push(this); } } : T; } });
}

async function phoneSheet(kit) {
  const page = await openWithCompose(kit, { width: PHONE.width, height: PHONE.height, background: '#0a0f0e', inject: [`(${keepTerms.toString()})();`] });
  await page.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act=\"orb\"][data-orb=\"0\"]')");
  await page.js("document.querySelector('[data-act=\"orb\"][data-orb=\"0\"]').click(); true");
  await page.until("!!document.querySelector('.sheet #tell-text') && document.querySelectorAll('.sheet .fd-end').length > 0");
  await page.js(typeInto('#tell-text', LINES.sheet));
  await page.wait(SETTLE_MS);
  const sheetBox = await page.js(boxScript('#tell-text'));
  checkBox(kit, 'tb-phone-sheet-box.png', sheetBox, 3);
  await page.shot('tb-phone-sheet-box.png');
  await page.js("document.activeElement.blur(); document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]').click(); true");
  await page.until("(() => { const r = document.querySelector('.sheet .xterm-rows'); return Boolean(r && r.textContent.includes('Read(lib/estimate/room-')); })()", 20000);
  // Scrolled back in the terminal: the button in its corner, above the microphone.
  // Scrolled back sixty rows, as a finger on the terminal would: the words' layer over xterm's rows is the terminal's
  // scroller (web/phone-term-text.js), which xterm follows; without the layer, the page's xterm (kept by the stand-in below).
  await page.js(`(() => { const l = document.querySelector('.sheet .term-text'), row = l && l.querySelector('.tt-row');
    if (!l || !row) { window.__terms.at(-1).scrollLines(-60); return true; }
    l.scrollTop = Math.max(0, l.scrollTop - 60 * row.getBoundingClientRect().height); l.dispatchEvent(new Event('scroll')); return true; })()`);
  await page.until("document.querySelector('.sheet .term-box .jump').classList.contains('is-on')");
  await page.wait(SETTLE_MS);
  const jump = await page.js(jumpScript('.sheet .term-box', '.sheet .term-voice'));
  checkJump(kit, 'tb-phone-term-jump.png', jump, false);
  await page.shot('tb-phone-term-jump.png');
  noErrors(kit, 'phone sheet', page);
  page.close();
  return { sheetBox, jump };
}

// ---------- the computer's main orb ----------

function hubShell(feed, replay) {
  const state = { v: 2, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space: 'personal', view: 'mine', spaces: [{ id: 'personal', label: 'Personal' }], busy: false, driving: false,
    paused: false, needs: [], needsCount: 0, glow: '', tab: 'plain', waiting: '', term: { running: true, ready: true, startedAt: NOW - 600000, ended: 0, pending: 0 }, feedAt: NOW,
    look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' }, talkKey: 'Alt', account: 'Main', orbs: [], model: { id: 'fable', short: 'Fable', pending: '', pendingShort: '' } };
  const doors = { 'hub.state': state, 'hub.feed': feed, 'hub.term.replay': replay, 'hub.term.start': { ok: true }, 'hub.models': { items: [] },
    'shortcuts.get': { timings: {}, shortcuts: HT.DEFAULT_KEYS.shortcuts, engine: { talkKey: 'LeftAlt', askKey: '' } } };
  return `(() => { const doors = ${JSON.stringify(doors).replace(/</g, '\\u003c')}; const listeners = {};
    window.__hub = { doors, emit(name, payload) { (listeners[name] || []).forEach(cb => cb(payload)); } };
    window.aidinal = { call: name => Promise.resolve(Object.prototype.hasOwnProperty.call(doors, name) ? doors[name] : { ok: true }),
      on: (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); return () => {}; }, copy: () => {}, clip: () => Promise.resolve({}) };
  })();`;
}

async function hub(kit) {
  const replay = { data: termLines(240), running: true, startedAt: NOW - 600000, ended: 0 };
  const page = await kit.open({ path: '/hub?test', width: HUB.side, height: HUB.side, transparent: true, inject: [hubShell({ v: 1, items: feedItems(8), earlier: [] }, replay)] });
  await page.until("document.querySelectorAll('#plain .fd-end').length > 3 && document.querySelector('.xterm-rows') && document.querySelector('.xterm-rows').textContent.trim().length > 0");
  await page.js(typeInto('#box', LINES.hub));
  await page.wait(SETTLE_MS);
  const box = await page.js(boxScript('#box'));
  checkBox(kit, 'tb-hub-box.png', { ...box, sendMark: false }, 5, false);   // the computer has no microphone button (LocalFlow's keys)
  await page.shot('tb-hub-box.png');
  await page.js("document.querySelector('#box').value = ''; fitBox(); document.activeElement.blur(); const p = document.querySelector('#plain'); p.scrollTop = 0; p.dispatchEvent(new Event('scroll')); true");
  await page.until("document.querySelector('#plain .jump').classList.contains('is-on')");
  await page.js("window.__hub.doors['hub.feed'] = { v: 1, items: window.__hub.doors['hub.feed'].items.concat([{ id: 'y99', t: 999, k: 'you', text: 'One more thing.' }]), earlier: [] }; window.__hub.emit('hub.feed'); true");
  await page.until("document.querySelector('#plain .jump').classList.contains('has-dot')");
  await page.wait(SETTLE_MS);
  const feedJump = await page.js(jumpScript('#plain', '#box'));
  checkJump(kit, 'tb-hub-feed-jump.png', feedJump, true);
  await page.shot('tb-hub-feed-jump.png');
  await page.js("document.querySelector('#tTerm').click(); true");
  await page.until("(document.querySelector('#tabs [aria-selected=\"true\"]') || {}).dataset.tab === 'terminal'");
  await page.wait(SETTLE_MS);
  await page.js('termView.term.scrollLines(-60); true');
  await page.until("document.querySelector('#pTerm .jump').classList.contains('is-on')");
  await page.wait(SETTLE_MS);
  const termJump = await page.js(jumpScript('#pTerm', ''));
  checkJump(kit, 'tb-hub-term-jump.png', termJump, false);
  const shown = await page.js(VISIBLE_JUMPS);
  if (shown !== 1) kit.fail(`tb-hub-term-jump.png: ${shown} jump buttons show; only the terminal's should, Plain's hides with its tab.`);
  await page.shot('tb-hub-term-jump.png');
  await page.js("document.querySelector('#pTerm .jump').click(); true");
  await page.until("!document.querySelector('#pTerm .jump').classList.contains('is-on')");
  // the glide's last frames end on the newest line
  try { await page.until('termView.term.buffer.active.viewportY === termView.term.buffer.active.baseY', 3000); } catch { /* said below */ }
  const back = await page.js('[termView.term.buffer.active.viewportY, termView.term.buffer.active.baseY]');
  if (back[0] !== back[1]) kit.fail(`tb-hub-term-jump.png: after the tap the terminal shows row ${back[0]}, not its newest line ${back[1]}.`);
  noErrors(kit, 'hub', page);
  page.close();
  return { box, feedJump, termJump };
}

module.exports = async function tbGrowScreen(kit) {
  const feeds = { main: 8 };
  phoneRoutes(kit, feeds);
  const out = { phoneHome: await phoneHome(kit, feeds), phoneSheet: await phoneSheet(kit), hub: await hub(kit) };
  kit.write('tb-grow.json', out);
  return out;
};
