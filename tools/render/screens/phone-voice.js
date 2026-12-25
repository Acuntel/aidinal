'use strict';
// The phone's microphone (TB decision 4), rendered hidden (see tools/render/harness.js) at 390 by 844. Since TD
// (decision 14) the box is the terminal's box (web/phone-compose.js, loaded through tools/render/phone-with-compose.js
// until phone.html carries it): the mic records into the box's hidden voice box, the words keep the focus and their
// place while it records, and what it hears is moved into the words at the caret. Focus is emulated through CDP.
//   phone-voice-mic.png        the home's box for the main orb, empty: the mic inside its voice part, before send (hidden
//                              while there is nothing to send)
//   phone-voice-recording.png  recording: Cancel, the red dot, the live level and the timer across the box's row over the
//                              words (kept, focused, in view), the + hidden in place, Stop at the right
//   phone-voice-writing.png    Stop pressed: "Writing it down." in the box while the computer writes it down
//   phone-voice-words.png      the words put in at the cursor, after what was typed, not sent, the box grown to show them
//   phone-voice-denied.png     the microphone refused: the sentence under the box that says how to allow it
//   phone-voice-sheet.png      an orb's sheet: its box with the mic beside send
//   phone-voice-new.png        New orb: the first message's box with three lines and the mic at the end of its row
// No microphone is opened and nothing is heard: getUserMedia is replaced, before the page's own scripts run, with a
// made-up voice (noise whose loudness rises and falls like syllables) from the page's own Web Audio, and the window is
// muted. The boxes carry data-voice and data-send from the page's own markup (web/phone.js, web/phone-sheet.js,
// web/phone-new.js); nothing here adds them. The route answers as the screen says: held open, or the words. Each part
// posted is read back and its WAV header checked, the sound must have been taken by the page's AudioWorklet, and the
// first part must hold as many seconds as were recorded, so none was dropped.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const { openWithCompose } = require('../phone-with-compose');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390;
const HEIGHT = 844;
const SETTLE_MS = 500;
const RECORD_MS = 4600;
const ONE_LINE = 36;                 // the words' height with one line in them, inside the 48 px field (PY decision 8)
const BUTTON = 36;                   // the mic, Stop and the recording's pill inside a field, drawn (44 px to tap)
const TYPED = 'Check the tax table,';
const HEARD = 'then send me the total for the Lincoln Park job.';
const PERMISSION = 'Covort needs the microphone. Allow it in Settings for this app, then try again.';
const FIRST = 'Wire the room quantities to the scan.\nThen check the tax table.\nSend me the total.';
const MODELS = Object.freeze({
  v: 1, space: { id: 'restomo', name: 'Restomo' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], memory: { used: 18, total: 32 },
  items: [{ id: 'fable', name: 'Fable', short: 'Fable', color: '#e2620e', kind: 'claude', goodAt: 'Planning a large change and careful work across many files.',
    cost: 'Uses the Claude plan\'s weekly limit.', size: 0, connected: true, why: '', download: false, pulling: false }],
  accounts: [{ id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', ready: true, say: '' }],
});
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

// Runs in the page before its own scripts: getUserMedia answers a made-up voice, or refuses as a person who said no.
function fakeMicrophone() {
  const voice = window.__voice = { mode: 'allow', asked: 0, worklets: 0 };
  const RealNode = window.AudioWorkletNode;
  if (RealNode) window.AudioWorkletNode = class CountedNode extends RealNode { constructor(...a) { super(...a); voice.worklets += 1; } };
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
    voice.asked += 1;
    if (voice.mode === 'deny') throw new DOMException('Permission denied', 'NotAllowedError');
    const ac = new AudioContext(), n = ac.sampleRate * 2, buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    let seed = 11;
    for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; d[i] = (seed / 2147483647 * 2 - 1) * Math.sqrt(3); }
    const src = ac.createBufferSource(), level = ac.createGain(), out = ac.createMediaStreamDestination();
    src.buffer = buf; src.loop = true;
    const t0 = ac.currentTime + 0.02;
    for (let i = 0; i < 30 * 30; i++) {
      const t = i / 30, gap = (t % 1.7) > 1.35, syllable = Math.pow(Math.abs(Math.sin(Math.PI * 3.7 * t)), 1.4);
      level.gain.setValueAtTime(gap ? 0.004 : 0.01 + 0.11 * syllable, t0 + t);
    }
    src.connect(level).connect(out); src.start(t0);
    await ac.resume().catch(() => {});
    return out.stream;
  } });
}

const script = fn => '(' + fn.toString() + ')();';

function routes(kit, how) {
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'web/phone.js'), 'utf8') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: fs.readFileSync(path.join(ROOT, 'web/phone.webmanifest'), 'utf8') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  kit.route('GET /api/phone/orb/main/feed', () => MAIN_FEED);
  kit.route('GET /api/phone/orb/o1/feed', () => ({ v: 1, orb: 'o1', items: [{ id: 'd1', t: 1, k: 'step', dot: 'ok', text: 'Added the rooms' }], earlier: [] }));
  kit.route('GET /api/phone/orb/o1/model', () => ({ current: 'fable', items: [{ id: 'fable', name: 'Claude Fable 5.2', short: 'Fable', color: '#e2620e', kind: 'claude', on: true, say: '' }] }));
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: 'sam-main', items: [{ id: 'sam-main', label: 'Main', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }],
    usage: { account: { id: 'sam-main' }, week: { used: 0.41 } } }));
  kit.route('GET /api/phone/models', () => MODELS);
  // Each part is read whole and its header noted; then it is held open, or answered with the words.
  kit.route('POST /api/phone/voice', (url, req) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => { how.parts.push(headerOf(Buffer.concat(chunks), req.headers['content-type'])); });
    return how.voice === 'hold' ? { sse: true } : { text: HEARD };
  });
}

function headerOf(wav, type) {
  const ok = wav.length >= 44 && wav.toString('latin1', 0, 4) === 'RIFF' && wav.toString('latin1', 8, 16) === 'WAVEfmt ';
  return { type, bytes: wav.length, ok, rate: ok ? wav.readUInt32LE(24) : 0, channels: ok ? wav.readUInt16LE(22) : 0, bits: ok ? wav.readUInt16LE(34) : 0,
    seconds: ok ? wav.readUInt32LE(40) / 2 / wav.readUInt32LE(24) : 0, sized: ok && wav.readUInt32LE(40) === wav.length - 44 };
}

// Runs in the page: what the home's box and its mic show.
const look = sel => `(() => {
  const box = document.querySelector(${JSON.stringify(sel)}), form = box && box.closest('form'), r = el => el && el.getBoundingClientRect();
  const seen = el => Boolean(el) && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden';
  const q = c => form && form.querySelector(c), mic = q('.voice-mic'), send = q('[data-send]'), pill = q('.voice-pill'), stop = q('.voice-stop');
  const note = form && form.nextElementSibling && form.nextElementSibling.classList.contains('voice-note') ? form.nextElementSibling : null;
  const bars = form ? [...form.querySelectorAll('.voice-bar')].map(b => Number((/scaleY\\(([\\d.]+)\\)/.exec(b.style.transform) || [0, 0])[1])) : [];
  return { value: box ? box.value : null, box: seen(box), mic: seen(mic), send: seen(send), pill: seen(pill), stop: seen(stop),
    micBox: mic ? [Math.round(r(mic).width), Math.round(r(mic).height)] : null, micBeforeSend: Boolean(mic && send && mic.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING),
    micRight: mic && send ? Math.round(r(send).left - r(mic).right) : null, phase: pill ? pill.dataset.phase : '',
    time: (q('.voice-time') || {}).textContent || '', writing: seen(q('.voice-writing')) ? q('.voice-writing').textContent : '',
    barTop: bars.length ? Math.max(...bars) : 0, bars: bars.length, note: note && seen(note) ? note.querySelector('.voice-note-text').textContent : '',
    retry: Boolean(note && seen(note.querySelector('.voice-retry'))), noteRole: note ? note.getAttribute('role') : '',
    sendHeld: send ? send.classList.contains('voice-hold') : false, pillHeight: pill && seen(pill) ? Math.round(r(pill).height) : 0,
    boxHeight: box && seen(box) ? Math.round(r(box).height) : 0, boxScrolls: Boolean(box && box.scrollHeight > box.clientHeight + 1),
    attach: seen(q('[data-attach]')), focus: document.activeElement === box,
    inView: Boolean(box) && r(box).top >= 0 && r(box).bottom <= innerHeight,
    inField: Boolean(box && box.closest('.msg-box') && [mic, pill, stop].filter(Boolean).every(e => e.parentElement === box.closest('.msg-box').querySelector('.msg-voice'))) };
})()`;

async function shot(kit, page, file, sel) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(look(sel));
  const taken = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  return { file, width: taken.width, height: taken.height, seen };
}

const tap = sel => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el || el.disabled) return false; el.click(); return true; })()`;

// The page through the helper that adds the one box's script, with focus emulated, so a focus is real in the hidden window.
async function openPage(kit) {
  const page = await openWithCompose(kit, { width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject: [script(fakeMicrophone)] });
  const dbg = page.win.webContents.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  return page;
}

async function home(kit, how) {
  const page = await openPage(kit);
  await page.until(`document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-part="composer"] form.composer .msg-voice .voice-mic')`);
  await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
  const out = [];
  const mic = await shot(kit, page, 'phone-voice-mic.png', '#say-text');
  if (!mic.seen.mic || !mic.seen.micBeforeSend || mic.seen.send || mic.seen.micBox.join() !== `${BUTTON},${BUTTON}` || !mic.seen.inField) kit.fail(`phone-voice-mic.png: the mic is not a ${BUTTON} px button inside the box's voice part, before a hidden send: ${JSON.stringify(mic.seen)}.`);
  out.push(mic);

  await page.js("document.querySelector('#say-text').focus({ preventScroll: true }); true");
  if (!(await page.js(tap('.voice-mic')))) kit.fail('The mic could not be tapped.');
  await page.until(`(document.querySelector('.voice-pill') || {}).dataset.phase === 'recording'`);
  const began = await page.js('performance.now()');
  await page.wait(RECORD_MS);
  const rec = await shot(kit, page, 'phone-voice-recording.png', '#say-text');
  const r = rec.seen;
  if (!r.box || !r.focus || !r.inView || !r.pill || !r.stop || r.send || r.mic || r.pillHeight !== BUTTON || r.attach || !r.inField) kit.fail(`phone-voice-recording.png: the box does not show the recording over the words (kept, focused, in view) with the + hidden: ${JSON.stringify(r)}.`);
  if (!/^0:0[4-8]$/.test(r.time)) kit.fail(`phone-voice-recording.png: the timer reads ${JSON.stringify(r.time)}, not about four seconds.`);
  if (!(r.barTop > 0.3) || r.bars < 20) kit.fail(`phone-voice-recording.png: the level does not move with the voice: ${r.barTop} across ${r.bars} bars.`);
  out.push(rec);

  how.voice = 'hold';
  const recorded = ((await page.js('performance.now()')) - began) / 1000;
  await page.js(tap('.voice-stop'));
  await page.until(`(document.querySelector('.voice-pill') || {}).dataset.phase === 'writing'`);
  const writing = await shot(kit, page, 'phone-voice-writing.png', '#say-text');
  if (writing.seen.writing !== 'Writing it down.' || !writing.seen.sendHeld || !writing.seen.focus) kit.fail(`phone-voice-writing.png: ${JSON.stringify(writing.seen)}.`);
  out.push(writing);
  await page.until(`window.__voice.asked === 1`);

  // The held part is cancelled; the next recording is answered, and its words go in after what was typed.
  await page.js(tap('.voice-cancel'));
  how.voice = 'words';
  await page.js(`(() => { const b = document.querySelector('#say-text'); b.value = ${JSON.stringify(TYPED)}; b.setSelectionRange(b.value.length, b.value.length); return true; })()`);
  await page.js(tap('.voice-mic'));
  await page.until(`(document.querySelector('.voice-pill') || {}).dataset.phase === 'recording'`);
  await page.wait(2600);
  await page.js(tap('.voice-stop'));
  await page.until(`document.querySelector('#say-text').value.includes(${JSON.stringify(HEARD)})`, 10000);
  const words = await shot(kit, page, 'phone-voice-words.png', '#say-text');
  if (words.seen.value !== `${TYPED} ${HEARD}` || !words.seen.box || words.seen.pill || !words.seen.mic || !words.seen.send) kit.fail(`phone-voice-words.png: ${JSON.stringify(words.seen)}.`);
  // TB decision 1: the words written down grow the box as typed words do (web/phone-compose.js hears the input), so all show.
  if (!(words.seen.boxHeight > ONE_LINE) || words.seen.boxScrolls) kit.fail(`phone-voice-words.png: the box did not grow with the words: ${JSON.stringify(words.seen)}.`);
  out.push(words);

  await page.js('window.__voice.mode = "deny"; true');
  await page.js(tap('.voice-mic'));
  await page.until(`!!document.querySelector('.voice-note:not([hidden])')`);
  const denied = await shot(kit, page, 'phone-voice-denied.png', '#say-text');
  if (denied.seen.note !== PERMISSION || denied.seen.noteRole !== 'alert' || denied.seen.retry || !denied.seen.box || !denied.seen.mic) kit.fail(`phone-voice-denied.png: ${JSON.stringify(denied.seen)}.`);
  out.push(denied);

  const parts = how.parts.slice();
  const good = parts.length === 2 && parts.every(p => p.ok && p.sized && p.rate === 16000 && p.channels === 1 && p.bits === 16 && /^audio\/wav/.test(p.type));
  if (!good) kit.fail(`The parts posted are not 16 kHz mono 16-bit WAV: ${JSON.stringify(parts)}.`);
  if (!(parts[0] && Math.abs(parts[0].seconds - recorded) < 0.3)) kit.fail(`The first part holds ${parts[0] && parts[0].seconds} seconds of the ${recorded.toFixed(2)} recorded.`);
  const worklets = await page.js('window.__voice.worklets');
  if (worklets !== 2) kit.fail(`The page took the sound with ${worklets} AudioWorklet nodes, not one for each of its two recordings.`);
  await page.close();
  return { shots: out, parts, recorded, worklets };
}

// An orb's sheet: its box gets the mic too.
async function sheet(kit) {
  const page = await openPage(kit);
  await page.until(`document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act="orb"]')`);
  await page.js(tap('[data-act="orb"]'));
  await page.until(`!!document.querySelector('.sheet form.composer .msg-voice .voice-mic')`);
  const taken = await shot(kit, page, 'phone-voice-sheet.png', '#tell-text');
  if (!taken.seen.mic || !taken.seen.micBeforeSend || taken.seen.send || !taken.seen.inField) kit.fail(`phone-voice-sheet.png: ${JSON.stringify(taken.seen)}.`);
  await page.close();
  return taken;
}

// New orb: the first message's box grows with its lines, with the mic at the end of its row (it has no send of its own;
// Start is at the sheet's foot).
async function newOrb(kit) {
  const page = await openPage(kit);
  await page.until(`document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act="rm-new"]')`);
  await page.js(tap('[data-act="rm-new"]'));
  await page.until(`!!document.querySelector('#rmn-text[data-voice] ~ .voice-mic')`);
  await page.js(`(() => { const b = document.querySelector('#rmn-text'); b.focus(); b.value = ${JSON.stringify(FIRST)}; b.dispatchEvent(new Event('input', { bubbles: true }));
    b.scrollIntoView({ block: 'center' }); return true; })()`);
  await page.wait(SETTLE_MS);
  const seen = await page.js(`(() => { const b = document.querySelector('#rmn-text'), mic = b.parentElement.querySelector('.voice-mic'), r = e => e.getBoundingClientRect();
    return { lines: b.value.split('\\n').length, height: Math.round(r(b).height), scrolls: b.scrollHeight > b.clientHeight + 1, mic: Boolean(mic) && mic.offsetParent !== null,
      micAfter: Boolean(mic) && b.nextElementSibling === mic, micBottom: mic ? Math.round(r(b).bottom - r(mic).bottom) : null, micRight: mic ? r(mic).left >= r(b).right : null }; })()`);
  const taken = await page.shot('phone-voice-new.png');
  if (!seen.mic || !seen.micAfter || !seen.micRight || Math.abs(seen.micBottom) > 2) kit.fail(`phone-voice-new.png: the mic is not at the bottom right of the first message's box: ${JSON.stringify(seen)}.`);
  if (seen.lines !== 3 || !(seen.height > ONE_LINE) || seen.scrolls) kit.fail(`phone-voice-new.png: the first message's box did not grow to its three lines: ${JSON.stringify(seen)}.`);
  await page.close();
  return { file: 'phone-voice-new.png', width: taken.width, height: taken.height, seen };
}

module.exports = async function phoneVoice(kit) {
  const how = { voice: 'words', parts: [] };
  routes(kit, how);
  const h = await home(kit, how);
  const s = await sheet(kit);
  const n = await newOrb(kit);
  const summary = { ...h, sheet: s, newOrb: n };
  kit.write('phone-voice.json', summary);
  return summary;
};
