'use strict';
// A message from the phone, rendered hidden (see tools/render/harness.js) at 390 by 844 (PT decisions 4 and 5):
//   phone-send-pending.png  the home's box sent to the main orb, which is not busy: the line shows in its Plain at
//                           once, dimmed while it is on its way, with the drop of water jiggling under it, and the box
//                           empty; the computer has not answered yet
//   phone-send-failed.png   the computer never answered: the line keeps its words, the drop goes, and Not sent. Tap to
//                           try again. is under it, a full-size tap target
//   phone-send-sent.png     tapped, the same words went again and the computer took them: the mark is gone
//   phone-send-slash.png    /compact sent from your own orb's sheet: it ran on the computer, its line left Plain, and
//                           the sheet shows that orb's Terminal
//   phone-send-files-wait.png  two files attached, one still going up (PY contract C4): send holds, the words wait in
//                           the box, and the line under it says Sending the files first.
//   phone-send-files.png    the files are in: the message went with their ids, its line says 2 files are attached.
// The files come from a stand-in for window.AidinalPhoneAttach, injected before the page's own scripts and put back once
// they have run (phone.html loads the real web/phone-attach.js, which tools/render/screens/py-int.js drives end to end);
// no file is picked or sent.
// The state is lib/phone-server.js phoneState from made-up orbs and chat, served by the harness's own server, so nothing
// listens on the phone port and nothing reaches a real orb. The say route answers as the screen says: held open (the
// page gives up after its 4 s limit), or taken.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const TERM = require('../term-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390;
const HEIGHT = 844;
const SETTLE_MS = 700;
const FAIL_WAIT_MS = 9000;         // the page's own 4 s limit on a post, and room for a busy machine
const TAP_MIN_PX = 44;
const SENT = 'Check the tax table, then send me the total for the Lincoln Park job.';
const STATUS = /\bis working\b|\bworking\b|\bsending\b|\bdone\b|\bFinished\b/i;
const SAID = /Not sent\. Tap to try again\.|Sending the files first\./g;   // the brief's own sentences, which name what happens
const WITH_FILES = 'Look at the two room photos.';
const FILE_IDS = Object.freeze(['AAAAAAAAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBBBBBBBB']);
const MAIN_FEED = Object.freeze({
  v: 1, orb: 'main',
  earlier: [{ who: 'you', text: 'Start a Sonnet orb for the owner report.' }, { who: 'main', text: 'Started Sonnet. It is writing the owner report now.' }],
  items: [{ id: 'y1', t: 1, k: 'you', who: 'phone', text: 'Is Brady on the room scan, and how far is the estimate?' },
    { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Looked at the orbs' },
    { id: 'e1', t: 3, k: 'end', dot: 'ok', text: 'Brady is on step 2 of 6 of the room scan. The estimate is on step 4 of 7.', meta: '40 s · 3.2k tokens' }],
});

function state(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', view: 'everyone', models, lines: [], mockable: new Set(), peers: [], colors: {},
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'idle',
      done: ['Added the rooms'], at: now - 60000 }],
    hub: { busy: false, chat: [] },
  });
}

function routes(kit, how) {
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'web/phone.js'), 'utf8') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: fs.readFileSync(path.join(ROOT, 'web/phone.webmanifest'), 'utf8') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  kit.route('GET /api/phone/orb/main/feed', () => MAIN_FEED);
  kit.route('GET /api/phone/orb/o1/feed', () => ({ v: 1, orb: 'o1', items: [{ id: 'd1', t: 1, k: 'step', dot: 'ok', text: 'Added the rooms' }], earlier: [] }));
  kit.route('GET /api/phone/orb/o1/term', () => ({ status: 200, type: 'text/event-stream', body: TERM.stream(TERM.SUB) }));
  kit.route('GET /api/phone/orb/main/term', () => ({ status: 200, type: 'text/event-stream', body: TERM.stream(TERM.MAIN) }));
  // What the orb's tools ask for (the remote's routes): its model chip's menu and its account pill's.
  kit.route('GET /api/phone/orb/o1/model', () => ({ current: 'fable', items: [{ id: 'fable', name: 'Claude Fable 5.2', short: 'Fable', color: '#e2620e', kind: 'claude', on: true, say: '' }] }));
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: 'sam-main', items: [{ id: 'sam-main', label: 'Main', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }],
    usage: { account: { id: 'sam-main' }, week: { used: 0.41 } } }));
  // Held open: the page's look gives up after its limit, as with a computer that went away mid-message.
  kit.route('POST /api/phone/say', (url, req) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => { try { how.bodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { how.bodies.push(null); } });
    return how.say === 'hold' ? { sse: true } : { ok: true, id: 7, queued: false };
  });
}

// Runs in the page before its own scripts: two files for the home's box, one still going up until the screen lets it in.
// The page's own web/phone-attach.js takes the name as it loads, so the stand-in takes it back once every script has run.
function attachStandIn(ids) {
  const st = window.__files = { count: 2, sending: 1, settles: 0, cleared: 0, release: null };
  const mine = (k, v) => (k === 'say' ? v : 0);
  const standIn = { LEAD: 'I attached', count: k => mine(k, st.count), sending: k => mine(k, st.sending), failed: () => 0, ready: k => (k === 'say' ? ids.slice(0, st.count) : []),
    settle: () => { st.settles += 1; return new Promise(r => { st.release = () => { st.sending = 0; r(); }; }); }, clear: () => { st.count = 0; st.cleared += 1; }, busy: () => st.count > 0 };
  window.AidinalPhoneAttach = standIn;
  document.addEventListener('DOMContentLoaded', () => { window.AidinalPhoneAttach = standIn; });
}

// Runs in the page: the line on its way in a part, its look, the drop under it, and the box it came from.
const lineScript = (part, box) => `(() => {
  const root = document.querySelector(${JSON.stringify(part)}), at = el => el.getBoundingClientRect();
  const line = root && root.querySelector('[data-pending]'), you = line && (line.matches('.fd-you') ? line : line.querySelector('.fd-you'));
  const retry = root && root.querySelector('.fd-retry'), drop = root && root.querySelector('.drop-slot canvas');
  const inked = c => { try { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; } catch { return false; } return false; };
  return { cls: line ? line.className : '', words: you ? you.textContent : '', opacity: line ? getComputedStyle(line).opacity : '',
    retry: retry ? { text: retry.textContent, height: Math.round(at(retry).height), seen: at(retry).bottom <= innerHeight } : null,
    drop: drop ? { inked: inked(drop), below: Boolean(you) && at(drop).top >= at(you).bottom - 2, seen: at(drop).bottom <= innerHeight } : null,
    box: (document.querySelector(${JSON.stringify(box)}) || {}).value, text: document.body.innerText,
    tab: (root && root.querySelector('[role="tab"][aria-selected="true"]') || {}).textContent || '' };
})()`;
const footScroll = "window.scrollTo(0, document.documentElement.scrollHeight); new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))";
const typeAndSend = (sel, words) => `(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(words)}; i.form.requestSubmit(); return true; })()`;

async function shot(kit, page, file, part, box) {
  await page.js(footScroll);
  await page.wait(SETTLE_MS);
  const seen = await page.js(lineScript(part, box));
  const taken = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  if (STATUS.test(seen.text.replace(SAID, ''))) kit.fail(`${file}: the phone says a state in words: ${JSON.stringify((STATUS.exec(seen.text) || [''])[0])}.`);
  return { file, width: taken.width, height: taken.height, seen: { ...seen, text: undefined } };
}

// The home: a line on its way, the same line failed, then sent again and taken.
async function home(kit, how) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e' });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && (document.querySelector('[data-part="chat"] .plain') || {}).textContent.includes('step 4 of 7')`);
  how.say = 'hold';
  await page.js(typeAndSend('#say-text', SENT));
  await page.until(`!!document.querySelector('[data-part="chat"] .fd-pending.is-sending')`);
  const pending = await shot(kit, page, 'phone-send-pending.png', '[data-part="chat"]', '#say-text');
  const p = pending.seen;
  if (!/is-sending/.test(p.cls) || Number(p.opacity) >= 1 || p.words !== `From your phone${SENT}`) kit.fail(`phone-send-pending.png: the line on its way is ${JSON.stringify(p)}.`);
  if (!p.drop || !p.drop.inked || !p.drop.below || !p.drop.seen) kit.fail(`phone-send-pending.png: the drop is not jiggling under the line: ${JSON.stringify(p.drop)}.`);
  if (p.box !== '') kit.fail(`phone-send-pending.png: the box still holds ${JSON.stringify(p.box)}.`);
  await page.until(`!!document.querySelector('[data-part="chat"] .fd-pending.is-failed')`, FAIL_WAIT_MS);
  const failed = await shot(kit, page, 'phone-send-failed.png', '[data-part="chat"]', '#say-text');
  const f = failed.seen;
  if (!f.retry || f.retry.text !== 'Not sent. Tap to try again.' || f.retry.height < TAP_MIN_PX || !f.retry.seen) kit.fail(`phone-send-failed.png: Try again is ${JSON.stringify(f.retry)}.`);
  if (f.words !== `From your phone${SENT}` || f.drop) kit.fail(`phone-send-failed.png: the failed line should keep its words with no drop: ${JSON.stringify(f)}.`);
  how.say = 'take';
  await page.js(`document.querySelector('[data-part="chat"] .fd-retry').click(); true`);
  await page.until(`!!document.querySelector('[data-part="chat"] .fd-pending') && !document.querySelector('[data-part="chat"] .fd-pending.is-sending, [data-part="chat"] .fd-pending.is-failed')`);
  const sent = await shot(kit, page, 'phone-send-sent.png', '[data-part="chat"]', '#say-text');
  if (Number(sent.seen.opacity) !== 1 || /is-sending|is-failed/.test(sent.seen.cls)) kit.fail(`phone-send-sent.png: the mark did not go: ${JSON.stringify(sent.seen)}.`);
  page.close();
  return [pending, failed, sent];
}

// Your own orb's sheet: /compact runs on the computer and the sheet shows that orb's Terminal.
async function slash(kit, how) {
  how.say = 'take';
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e' });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act="orb"][data-orb="0"]')`);
  await page.js(`document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until(`!!document.querySelector('.sheet #tell-text')`);
  await page.js(typeAndSend('#tell-text', '/compact'));
  await page.until("(() => { const r = document.querySelector('.sheet .xterm-rows'); return Boolean(r && r.textContent.includes('Welcome to Claude Code')); })()", 20000);
  await page.wait(SETTLE_MS);
  const seen = await page.js(lineScript('.sheet', '#tell-text'));
  const taken = await page.shot('phone-send-slash.png');
  if (seen.tab !== 'Terminal' || seen.cls !== '' || seen.box !== '') kit.fail(`phone-send-slash.png: after /compact the sheet shows ${JSON.stringify({ ...seen, text: undefined })}.`);
  page.close();
  return { file: 'phone-send-slash.png', width: taken.width, height: taken.height, seen: { ...seen, text: undefined } };
}

// A message with files (PY contract C4): it waits for the file still going up, then goes with both ids.
async function files(kit, how) {
  how.say = 'take';
  // the slash case above left the tab used last on Terminal, in this run's own storage
  const plain = "localStorage.setItem('aidinal-phone-tab', 'plain');";
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject: [plain, `(${attachStandIn.toString()})(${JSON.stringify(FILE_IDS)});`] });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && ((document.querySelector('[data-part="chat"] .plain') || {}).textContent || '').includes('step 4 of 7')`);
  const before = how.bodies.length;
  await page.js(typeAndSend('#say-text', WITH_FILES));
  await page.until(`!!document.querySelector('[data-part="composer"] [data-send][data-hold]')`);
  const wait = await shot(kit, page, 'phone-send-files-wait.png', '[data-part="chat"]', '#say-text');
  const held = await page.js(`(() => { const c = document.querySelector('[data-part="composer"]'), s = c && c.querySelector('[data-send]');
    return s ? { said: (c.querySelector('.say-error') || {}).textContent || '', opacity: getComputedStyle(s).opacity, taps: getComputedStyle(s).pointerEvents } : { html: c ? c.innerHTML.slice(0, 400) : '' }; })()`);
  if (wait.seen.box !== WITH_FILES || held.said !== 'Sending the files first.' || Number(held.opacity) > 0.5 || held.taps !== 'none' || how.bodies.length !== before) kit.fail(`phone-send-files-wait.png: the box does not hold for its files: ${JSON.stringify({ held, box: wait.seen.box, sent: how.bodies.length - before })}.`);
  wait.held = held;
  await page.js('window.__files.release(); true');
  await page.until(`!!document.querySelector('[data-part="chat"] .fd-pending .fd-attached')`);
  const went = await shot(kit, page, 'phone-send-files.png', '[data-part="chat"]', '#say-text');
  const body = how.bodies[how.bodies.length - 1] || {};
  const attached = await page.js(`(document.querySelector('[data-part="chat"] .fd-pending .fd-attached') || {}).textContent || ''`);
  if (attached !== '2 files are attached.' || went.seen.box !== '' || body.text !== WITH_FILES || JSON.stringify(body.files) !== JSON.stringify(FILE_IDS)) kit.fail(`phone-send-files.png: the message with files is ${JSON.stringify({ attached, box: went.seen.box, body })}.`);
  went.body = body;
  page.close();
  return [wait, went];
}

module.exports = async function phoneSendScreen(kit) {
  const how = { say: 'take', bodies: [] };
  routes(kit, how);
  const shots = [...await home(kit, how), await slash(kit, how), ...await files(kit, how)];
  kit.write('phone-send.json', { window: { width: WIDTH, height: HEIGHT, scale: kit.scale }, shots });
  return { shots };
};
