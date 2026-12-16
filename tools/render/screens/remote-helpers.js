'use strict';
// An orb's helpers on the remote (web/phone-helpers.js, RM8), rendered hidden (tools/render/harness.js) in the phone page
// itself at an iPhone's size, 390 by 844:
//   helpers-entry.png    an orb's sheet with the way in to its helpers under its name: how many run
//   helpers-list.png     the helpers sheet: 2 agents and 1 shell running and 1 agent done, each with its kind, running
//                        or done, its minutes, what it does and its step, and Stop with its own words while it runs
//   helpers-output.png   the shell's newest output, read only, in its colours, with the way back and its Stop
//   helpers-offer.png    the orb waits on a menu, so a helper's Stop says why not before it is pressed; pressed, it
//                        offers to stop the whole orb
//   helpers-confirm.png  the whole orb asked about first, in the computer's own words
//   helpers-stopped.png  the orb stopped with everything it started, and Resume
// The helpers sheet is drawn in the phone page's own sheet frame and look (phone.html), as the remote's navigation
// (web/phone-nav.js) draws it, through a stand-in for the page the plug-in is given (web/phone.js pageOf). The routes
// answer made-up helpers as lib/remote-helper-routes.js would; nothing listens on the phone port and nothing is paired.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const FEED = require('../feed-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390, HEIGHT = 844;
const SETTLE_MS = 700;
const TOUCH_PX = 44;          // the least a button is tall, so a thumb finds it; half a pixel goes to the 1.8 scale's rounding
const MINUTE = 60 * 1000;
const ORB = 'o1';
const ESC = '\u001b';
const ASK_ORB = 'Stop asks the orb to end this background task and leave the rest running.';
const WAITING_NOW = 'The orb is waiting for an answer, so Stop cannot ask it now.';
const WAITING = 'The orb is waiting for an answer, so Stop cannot ask it now. Answer it in the orb, or stop the whole orb.';
const ASK = 'Stop the whole orb? Claude Code ends, with every agent and shell it started. You can resume the chat after.';
const STOPPED = 'The orb stopped, with everything it started. Resume starts it again on the same chat.';
// What the page must never say: a word the copy rule forbids.
const BANNED = /—|[\p{L}\p{N}]!(?![=\p{L}\p{N}])|\p{Emoji_Presentation}/u;

function helper(over) {
  return { kind: 'agent', kindWord: 'agent', parent: '', state: 'running', running: true, model: '', label: '', step: '', terminal: 'transcript',
    stop: { how: 'ask-orb', say: ASK_ORB, offer: [] }, ...over };
}

// The orb's helpers as the list route gives them, in the computer's order: running first.
function helpers(stage) {
  const waiting = { how: 'waiting', say: WAITING_NOW, offer: [{ kind: 'orb' }] };
  const run = stage === 'waiting' ? { stop: waiting } : {};
  const ended = stage === 'stopped' ? { state: 'stopped', running: false } : {};
  const items = [
    helper({ id: 'toolu_ag1', doing: 'Read the room sizes from the scan and match each to its line items.', minutes: 4, step: 'Step 2 of 5', ...run, ...ended }),
    helper({ id: 'toolu_ag2', doing: 'Check the Illinois tax table for the job\'s city.', minutes: 2, ...run, ...ended }),
    helper({ id: 'toolu_bg1', kind: 'shell', kindWord: 'shell', doing: 'Run the estimate tests in the background.', minutes: 3, terminal: 'live', ...run, ...ended }),
    helper({ id: 'toolu_ag0', state: 'done', running: false, doing: 'Find where overhead and profit are added to the summary.', minutes: 6,
      stop: { how: 'cannot', say: 'This agent has already finished.', offer: [] } }),
  ];
  return { v: 1, items, more: 0 };
}

// The shell's newest output, as a terminal would show it: test results in their colours.
function output() {
  const ok = (t, ms) => `  ${ESC}[32m✔${ESC}[39m ${t} ${ESC}[2m(${ms}ms)${ESC}[22m`;
  const lines = ['> restomo@4.12.0 test', '> node --test test/estimate', '', `${ESC}[1m▶ estimate totals${ESC}[22m`,
    ok('adds overhead and profit above tax', '3.1'), ok('rounds tax half up to the cent', '0.8'), ok('keeps whole cents on every line', '0.6'), ok('sums materials once for tax', '1.2'),
    `${ESC}[1m▶ room quantities${ESC}[22m`, ok('takes the floor area from the room scan', '2.7'), ok('takes the wall area less doors and windows', '1.9'),
    `  ${ESC}[31m✖${ESC}[39m matches drywall to the wall area ${ESC}[2m(4.1ms)${ESC}[22m`,
    `    ${ESC}[31mExpected 412.5 square feet, got 398.0.${ESC}[39m`, ok('keeps a room\'s notes with its lines', '0.9'),
    `${ESC}[1m▶ summary${ESC}[22m`, ok('orders the summary as an estimator expects', '1.4'), ok('shows the price area on the summary', '0.7'), '',
    `${ESC}[36mℹ${ESC}[39m tests 12`, `${ESC}[36mℹ${ESC}[39m pass 11`, `${ESC}[36mℹ${ESC}[39m fail 1`, '', 'Watching for changes. Press Ctrl+C to stop.'];
  return { v: 1, id: 'toolu_bg1', kind: 'live', live: true, cut: false, text: `${lines.join('\n')}\n`, say: '' };
}

function state(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  const sats = { agents: { running: 2, done: 1 }, shells: { running: 1, done: 0 } };
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: ORB, name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working',
      step: { n: 3, of: 7 }, doing: 'Reading the room sizes', sats, at: now - MINUTE, feed: FEED.HISTORY }],
    peers: [], colors: {}, lines: [], mockable: new Set(), hub: { busy: false, chat: [] },
  });
}

function routes(kit, how) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  kit.route(`GET /api/phone/orb/${ORB}/feed`, () => ({ v: 1, orb: ORB, items: FEED.HISTORY, earlier: [] }));
  kit.route(`GET /api/phone/orb/${ORB}/helpers`, () => helpers(how.stage));
  kit.route(`GET /api/phone/orb/${ORB}/helpers/toolu_bg1/transcript`, () => output());
  // A helper's Stop, as the route answers it at each step: why not, the whole orb's question, then the whole orb stopped.
  kit.route(`POST /api/phone/orb/${ORB}/helpers/toolu_bg1/stop`, () => {
    const next = how.stops.shift();
    if (next === 'stopped') how.stage = 'stopped';
    return next === 'waiting' ? { status: 409, body: { ok: false, how: 'waiting', why: WAITING, offer: [{ kind: 'orb' }] } }
      : next === 'ask' ? { status: 409, body: { ok: false, ask: ASK } } : { status: 200, body: { ok: true, stopped: true, said: STOPPED, offer: [{ kind: 'resume' }] } };
  });
}

const modeOnline = "document.getElementById('app').dataset.mode === 'online'";

// The stand-in for the page the plug-in is given (web/phone.js pageOf), drawing the helpers sheet in the page's own frame.
const PAGE_SCRIPT = `(() => new Promise(resolve => {
  const s = document.createElement('script');
  s.src = '/web/phone-helpers.js';
  s.onload = () => {
    const H = window.AidinalPhoneHelpers, part = document.querySelector('[data-part="sheet"]');
    const ask = (url, init) => fetch(url, { cache: 'no-store', ...init }).then(async r => ({ status: r.status, json: await r.json().catch(() => null) })).catch(() => ({ status: 0, json: null }));
    const draw = () => {
      part.innerHTML = '<div class="sheet is-remote is-helpers" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><h2 id="sheet-h">Helpers</h2>'
        + '<button type="button" class="btn" data-act="close">Close</button></div>' + H.html(pg.ui.rm.helpers, pg.ui) + '</div>';
      document.body.classList.add('has-sheet');
    };
    const pg = { ui: { state: window.__state, sheet: { kind: 'helpers', id: '${ORB}', title: 'Helpers' }, rm: {} }, doc: document, win: window,
      setUi(patch) { pg.ui = { ...pg.ui, ...patch }; draw(); }, get: url => ask(url),
      post: (url, body) => ask(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      sending: run => run(), openSheet() {}, closeSheet() {}, load: async () => undefined };
    part.addEventListener('click', e => { const b = e.target.closest('[data-act^="rm-"]'); if (b) { e.stopPropagation(); H.act(pg, b); } }, true);
    H.style(document);
    window.__hp = { pg, H, draw };
    resolve(true);
  };
  document.head.append(s);
}))()`;

// Runs in the page: what it says, words cut off, the page wider than the phone, and the faces in use.
const MEASURE = `(() => {
  const doc = document.documentElement, font = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontFamily : ''; };
  const whole = '.hp-doing, .hp-say, .hp-why, .hp-said, .hp-btn, .hp-confirm p, .hp-whole p, .hp-note, .hp-count, .hp-step, .hp-entry';
  const clipped = [...document.querySelectorAll(whole)].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
  const small = [...document.querySelectorAll('.hp-btn, .hp-back, .hp-entry')].filter(e => e.getBoundingClientRect().height < ${TOUCH_PX} - 0.5).map(e => e.textContent);
  return { text: document.body.innerText, clipped, small, overflow: doc.scrollWidth > innerWidth,
    fonts: { kind: font('.hp-kind'), minutes: font('.hp-min'), words: font('.hp-doing'), term: font('.hp-term'), name: font('.hp-orb-name, .hp-entry-name') } };
})()`;

async function shoot(kit, page, file, words) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(MEASURE);
  const shot = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (seen.overflow) kit.fail(`${file}: the page is wider than the phone.`);
  if (seen.clipped.length) kit.fail(`${file}: words are cut off: ${seen.clipped.join(' | ')}.`);
  if (seen.small.length) kit.fail(`${file}: these buttons are under ${TOUCH_PX} px tall: ${seen.small.join(' | ')}.`);
  if (BANNED.test(seen.text)) kit.fail(`${file}: the page breaks the copy rule: ${JSON.stringify((BANNED.exec(seen.text) || [''])[0])}.`);
  words.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: the page does not say ${JSON.stringify(w)}.`); });
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  return { file, width: shot.width, height: shot.height, fonts: seen.fonts };
}

const press = sel => `(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`;
const says = words => `document.querySelector('[data-part="sheet"]').textContent.includes(${JSON.stringify(words)})`;

// An orb's sheet with the way in to its helpers under its name and model, where the orb's controls go.
async function entry(kit, page) {
  await page.js(press('[data-act="orb"][data-orb="0"]'));
  await page.until(`!!document.querySelector('.sheet .plain') && document.querySelector('.sheet .plain').textContent.includes(${JSON.stringify(FEED.NOW_WORDS)})`, 20000);
  await page.js(`(() => { const meta = document.querySelector('.sheet .sheet-meta'), row = document.createElement('div');
    row.style.cssText = 'margin:-4px 0 14px'; row.innerHTML = window.__hp.H.entryHtml(window.__state.orbs[0]); meta.after(row); return true; })()`);
  const r = await shoot(kit, page, 'helpers-entry.png', ['Estimates: room quantities', 'Helpers', '3 running', 'Plain', 'Terminal']);
  await page.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  await page.until("!document.querySelector('.sheet')");
  return r;
}

async function list(kit, page, how) {
  how.stage = 'running';
  await page.js("(async () => { const { pg } = window.__hp; const got = await pg.get('/api/phone/orb/o1/helpers'); pg.setUi({ rm: { helpers: got.json } }); return true; })()");
  await page.until(says('Find where overhead and profit are added to the summary.'));
  const r = await shoot(kit, page, 'helpers-list.png', ['Helpers', 'Estimates: room quantities', '3 running', '1 done', 'Agent', 'Shell', 'Running', 'Done', '4 min', 'Step 2 of 5',
    'Read the room sizes from the scan', 'Run the estimate tests in the background.', ASK_ORB, 'Transcript', 'Output', 'Stop']);
  const stops = await page.js("document.querySelectorAll('[data-act=\"rm-hp-stop\"]').length");
  if (stops !== 3) kit.fail(`helpers-list.png: Stop shows on ${stops} helpers, not on the 3 that run.`);
  if (!/Georgia/.test(r.fonts.kind) || !/Consolas/.test(r.fonts.minutes) || !/Segoe UI/.test(r.fonts.words)) kit.fail(`helpers-list.png: the faces are ${JSON.stringify(r.fonts)}.`);
  return r;
}

async function shell(kit, page) {
  await page.js(press('[data-act="rm-hp-open"][data-sat="toolu_bg1"]'));
  await page.until(says('Watching for changes.'));
  const r = await shoot(kit, page, 'helpers-output.png', ['All helpers', 'Shell', 'Running', 'adds overhead and profit above tax', 'Expected 412.5 square feet, got 398.0.',
    'Read only. The newest part shows here', 'Stop']);
  const colours = await page.js("[...document.querySelectorAll('.hp-term span')].map(s => s.className).filter((c, i, a) => a.indexOf(c) === i)");
  if (!colours.includes('hp-c2') || !colours.includes('hp-c1')) kit.fail(`helpers-output.png: the output is not in its colours: ${JSON.stringify(colours)}.`);
  if (!/Consolas/.test(r.fonts.term)) kit.fail(`helpers-output.png: the output is in ${r.fonts.term}, not Consolas.`);
  await page.js(press('[data-act="rm-hp-back"]'));
  await page.until(says('Find where overhead and profit are added to the summary.'));
  return r;
}

// The orb waits on a menu: Stop's words say so before it is pressed; pressed, it offers the whole orb, which the
// computer asks about first, and once stopped offers Resume.
async function whole(kit, page, how) {
  how.stage = 'waiting';
  how.stops = ['waiting', 'ask', 'stopped'];
  await page.js("(async () => { const { pg } = window.__hp; const got = await pg.get('/api/phone/orb/o1/helpers'); pg.setUi({ rm: { ...pg.ui.rm, helpers: got.json } }); return true; })()");
  await page.until(says(WAITING_NOW));
  await page.js(press('[data-act="rm-hp-stop"][data-sat="toolu_bg1"]'));
  await page.until("!!document.querySelector('.hp-answer')");
  await page.js("document.querySelector('[data-sat=\"toolu_ag2\"]').scrollIntoView({ block: 'start' }); true");
  const offer = await shoot(kit, page, 'helpers-offer.png', [WAITING_NOW, WAITING, 'Stop the whole orb', 'Keep it running']);
  await page.js(press('.hp-answer [data-act="rm-hp-offer"][data-kind="orb"]'));
  await page.until("!!document.querySelector('.hp-confirm')");
  await page.js("document.querySelector('.hp-confirm').scrollIntoView({ block: 'center' }); true");
  const confirm = await shoot(kit, page, 'helpers-confirm.png', [ASK, 'Keep it running', 'Stop the whole orb']);
  await page.js(press('[data-act="rm-hp-yes"]'));
  await page.until("!!document.querySelector('.hp-whole')");
  await page.until(says('Stopped'));
  await page.js("document.querySelector('.sheet').scrollTop = 0; true");
  const stopped = await shoot(kit, page, 'helpers-stopped.png', [STOPPED, 'Resume', 'Stopped']);
  const left = await page.js("document.querySelectorAll('[data-act=\"rm-hp-stop\"]').length");
  if (left !== 0) kit.fail(`helpers-stopped.png: ${left} helpers still offer Stop after the whole orb stopped.`);
  return [offer, confirm, stopped];
}

module.exports = async function remoteHelpersScreen(kit) {
  const how = { stage: 'running', stops: [] };
  routes(kit, how);
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e' });
  await page.until(`${modeOnline} && document.querySelectorAll('canvas[data-drop]').length === 1`, 20000);
  await page.js(`(async () => { const r = await fetch('/api/phone/state'); window.__state = await r.json(); return true; })()`);
  await page.js(PAGE_SCRIPT);
  const shots = [await entry(kit, page), await list(kit, page, how), await shell(kit, page), ...await whole(kit, page, how)];
  page.close();
  kit.write('remote-helpers.json', { window: { width: WIDTH, height: HEIGHT, scale: kit.scale }, shots });
  return { shots };
};
