'use strict';
// The listening look while someone talks, rendered hidden (see tools/render/harness.js): a small round orb, an open
// square, an open rectangle (a corner dragged) and the main orb, each at silence, at a normal voice and at a loud voice,
// plus each under reduced motion with a loud voice.
//   voice-<surface>-<silence|normal|loud>.png   the water as the voice moves it; on an open orb, its glow in its own colour,
//                                               and on the main orb its orange glow
//   voice.json                                  how much the skin (open and main: the glow) moved at each level, and the swell
//                                               under reduced motion
//   holds.json                                  holding still anywhere talks on the main orb, a small orb, an open orb in
//                                               Terminal and in Plain, an open rectangle and a Suggest card, but not on a
//                                               control (a corner grip is one) or when moving
// No microphone is opened: each page's getUserMedia is replaced, before its own scripts run, with a stream made in the
// page from a level track shaped like speech (levels.json, 60 values a second: syllables about 4 a second, a short
// breath every 1.6 s, at a normal or a loud peak; silence is a quiet room). The page meters that stream with its own
// code (lib/voice-meter.js), exactly as it meters a microphone, and nothing is played, kept or sent.
const SMALL = Object.freeze({ width: 230, height: 204 });
// Each orb page its own colour and number (orb-states.js): the open square is Fable 2, the rectangle Sonnet 1.
const { OWN_SCRIPT, ownOf } = require('./orb-states.js');
const FEED = require('../feed-sample.js');
// main.js: an open orb's window is its glass plus 70 wide and plus 100 high; the 540 square's glass is 518.
const OPEN = Object.freeze({ width: 588, height: 618, glass: 518 });
const RECT = Object.freeze({ width: 830, height: 530, glass: 760 });
const HUB = 580;
const FPS = 60, SECONDS = 8, LISTEN_MS = 1400, SAMPLE_FRAMES = 90, FRAME_MS = 1000 / FPS;
const NORMAL_GLOW_PX = 0.4;   // the least a normal voice spreads an open glow on average, with room for a busy machine
const LEVELS = Object.freeze({ silence: { room: -62, peak: -62 }, normal: { room: -62, peak: -24 }, loud: { room: -62, peak: -12 } });
const NOW = Date.UTC(2026, 11, 10, 15, 0, 0);

const rmsOf = db => Math.pow(10, db / 20);
const round = n => Math.round(n * 10000) / 10000;

// A level track shaped like speech: syllables at about 4.3 a second, a 0.3 s breath every 1.6 s, between the room's
// level and the peak, in RMS values 60 a second.
function trackOf({ room, peak }) {
  return Array.from({ length: FPS * SECONDS }, (_, i) => {
    const t = i / FPS, breath = (t % 1.6) > 1.3, syllable = Math.pow(Math.abs(Math.sin(Math.PI * 4.3 * t)), 1.5);
    const db = breath || peak <= room ? room : room + (peak - room) * (0.55 + 0.45 * syllable);
    return round(rmsOf(db));
  });
}

// Runs in the page before its own scripts: getUserMedia answers noise whose loudness follows the track.
function fakeMicrophone(track, fps) {
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
    const ac = new AudioContext(), n = ac.sampleRate * 2, buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    let seed = 7;
    for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; d[i] = (seed / 2147483647 * 2 - 1) * Math.sqrt(3); }   // RMS 1
    const src = ac.createBufferSource(), level = ac.createGain(), out = ac.createMediaStreamDestination();
    src.buffer = buf; src.loop = true;
    const t0 = ac.currentTime + 0.02;
    track.forEach((v, i) => level.gain.setValueAtTime(v, t0 + i / fps));
    src.connect(level).connect(out); src.start(t0);
    await ac.resume().catch(() => {});
    return out.stream;
  } });
}
const micScript = track => '(' + fakeMicrophone.toString() + ')(' + JSON.stringify(track) + ', ' + FPS + ');';

// A page that asks for reduced motion is told yes, before its own scripts run.
const REDUCED_MOTION = '(() => { const real = window.matchMedia.bind(window); window.matchMedia = q => (/prefers-reduced-motion:\\s*reduce/.test(q) ? ' +
  '{ matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } : real(q)); })();';

// The main orb's stand-in shell: a quiet personal space on its Plain tab (hub.state v2), one question and its answer in
// its feed (hub.feed), and the listeners the render emits to.
function hubShell() {
  const state = {
    v: 2, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space: 'personal', view: 'mine', spaces: [{ id: 'personal', label: 'Personal' }],
    busy: false, driving: false, paused: false, queued: 0, needs: [], needsCount: 0, glow: '', talkKey: 'Right Alt', account: 'Main', orbs: [],
    look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' },
    tab: 'plain', waiting: '', term: { running: false, ready: false, startedAt: 0, ended: 0, pending: 0, stuck: false, refused: '' }, feedAt: NOW,
  };
  const feed = { v: 1, earlier: [], items: [{ id: `y${NOW - 120000}`, t: NOW - 120000, k: 'you', who: 'you', text: 'What is left on the estimates tab?' },
    { id: `e${NOW - 60000}`, t: NOW - 60000, k: 'end', dot: 'ok', text: 'Three steps: quantities, notes, then the summary.', meta: '1 min', whole: true, links: [] }] };
  const answers = { 'hub.state': state, 'hub.feed': feed };
  return `(() => { const answers = ${JSON.stringify(answers)}, listeners = {}, calls = [];
    window.__render = { calls, listeners, emit(name, payload) { (listeners[name] || []).forEach(cb => cb(payload)); } };
    window.aidinal = { call: (name, payload) => { calls.push([name, payload]); return Promise.resolve(Object.prototype.hasOwnProperty.call(answers, name) ? answers[name] : { ok: true }); },
      on: (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); return () => {}; } };
  })();`;
}

const SURFACES = Object.freeze([
  { name: 'small', path: '/orb?id=fable&test' + ownOf(1, 2), width: SMALL.width, height: SMALL.height, ready: "!!window.__render && document.querySelector('#water').width > 0" },
  { name: 'open', open: true, path: '/orb?id=fable&open&test' + ownOf(1, 2), width: OPEN.width, height: OPEN.height, glass: OPEN.glass,
    ready: "!!window.__render && !document.body.classList.contains('small') && document.querySelector('#water').width > 0" },
  { name: 'rect', open: true, path: '/orb?id=sonnet&open&test' + ownOf(6, 1), width: RECT.width, height: RECT.height, glass: RECT.glass,
    ready: "!!window.__render && !document.body.classList.contains('small') && document.querySelector('#water').width > 0" },
  // The main orb wears an open orb's dark glass with an orange glow (PF2): a voice moves its glow, as on an open orb.
  { name: 'hub', path: '/hub?test', width: HUB, height: HUB, hub: true, glow: true,
    ready: "!!window.__render && document.querySelectorAll('#plain .fd-end').length === 1 && document.querySelector('#halo').style.opacity !== ''" },
]);

// Runs in the page: how far the skin strays from round each frame, the water's swell, and on an open glass how many px
// its glow spread past its rest (lib/open-glass.js: the wider glow's strength, --far, times the most it spreads), over a
// number of frames. The main orb has no water (PF2): it is an open glass, read by its glow alone.
function sampleSkin(frames, growTop) {
  return new Promise(resolve => {
    const W = window.AidinalWater, out = [], scales = [], grows = [], times = [], halo = document.querySelector('#halo'), water = document.querySelector('#water');
    const body = typeof drop === 'object' && drop ? drop : null;   // drop: an orb page's own water body
    const open = Boolean(halo) && ((typeof pane === 'object' && Boolean(pane)) || !body);   // pane: an orb page's open glass
    const growOf = () => (open ? (parseFloat(halo.style.getPropertyValue('--far')) || 0) * growTop : 0);
    const strayOf = () => (body ? Math.max(...W.skinPoints(body, W.ANGLES, { paused: true }).map(([x, y]) => Math.abs(Math.hypot(x, y) - 1))) : 0);
    const step = () => {
      out.push(strayOf());
      scales.push(water ? parseFloat(water.style.scale) || 1 : 1);
      grows.push(growOf()); times.push(performance.now());
      if (out.length < frames) requestAnimationFrame(step); else resolve({ out, scales, grows, times, active: voice.active(), listening: typeof listening === 'boolean' ? listening : null });
    };
    requestAnimationFrame(step);
  });
}

async function listenOn(kit, surface, level, reduced) {
  const inject = [surface.hub ? hubShell() : kit.shell({ glass: surface.glass || 518 }), OWN_SCRIPT, micScript(trackOf(LEVELS[level])), ...(reduced ? [REDUCED_MOTION] : [])];
  const page = await kit.open({ path: surface.path, width: surface.width, height: surface.height, transparent: true, inject });
  await page.until(surface.ready);
  // An open orb shows Plain, its feed's long history: a status after its start lets Plain show instead of the terminal.
  if (surface.open) await page.js("window.__render.emit('status', { v: 2, state: 'idle', satellites: [], at: Date.now() + 600000 }); true");
  await page.wait(300);
  await page.js("window.__render.emit('listening', { on: true }); true");
  await page.wait(LISTEN_MS);
  const seen = await page.js('(' + sampleSkin.toString() + ')(' + SAMPLE_FRAMES + ', ' + GROW_TOP + ')');
  const shot = reduced ? null : await page.shot('voice-' + surface.name + '-' + level + (reduced ? '-still' : '') + '.png');
  await page.js("window.__render.emit('listening', { on: false }); true");
  await page.wait(200);
  const closed = await page.js("voice.active() === '' && (w => !w || (w.style.scale || '') === '')(document.querySelector('#water'))");
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  // A step is counted per 60 fps frame of time passed, so a busy machine that paints fewer frames does not make a smooth
  // swell look like jitter.
  const avg = list => list.reduce((a, b) => a + b, 0) / list.length;
  const steps = seen.grows.slice(1).map((g, i) => Math.abs(g - seen.grows[i]) / Math.max(1, (seen.times[i + 1] - seen.times[i]) / FRAME_MS));
  const glow = { mean: round(avg(seen.grows)), max: round(Math.max(...seen.grows)), step: round(Math.max(0, ...steps)) };
  return { shot: shot ? shot.file : '', active: seen.active, mean: round(avg(seen.out)), max: round(Math.max(...seen.out)), swell: round(Math.max(...seen.scales)), glow, closed, errors };
}

// An open orb has no water band: a voice grows its glow (lib/open-glass.js VOICE.grow px at most), never past it, and
// under reduced motion the glow swells slowly with no jitter.
const GROW_TOP = require('../../../lib/open-glass.js').VOICE.grow;
function judgeGlow(fail, r) {
  if (!(r.silence.glow.max < 0.5)) fail('silence moved the glow (' + r.silence.glow.max + ' px).');
  if (!(r.normal.glow.mean > NORMAL_GLOW_PX)) fail('a normal voice hardly moved the glow (' + r.normal.glow.mean + ' px).');
  if (!(r.loud.glow.mean > r.normal.glow.mean * 1.2)) fail('a loud voice did not move the glow more than a normal one (' + r.loud.glow.mean + ' and ' + r.normal.glow.mean + ' px).');
  if (!(r.loud.glow.max <= GROW_TOP + 0.01)) fail('a loud voice grew the glow past its most (' + r.loud.glow.max + ' px).');
  if (!(r.still.glow.max > 1 && r.still.glow.step < 0.5)) fail('reduced motion did not swell the glow gently without jitter (' + JSON.stringify(r.still.glow) + ').');
}

function judge(kit, name, r, open = false) {
  const fail = sentence => kit.fail('On the ' + name + ', ' + sentence);
  if (r.silence.active !== 'key' || r.loud.active !== 'key') fail('the talk key did not open the page\'s meter.');
  if (open) judgeGlow(fail, r);
  for (const level of ['silence', 'normal', 'loud', 'still']) {
    if (!r[level].closed) fail('the meter was still on after the end, at ' + level + '.');
    if (r[level].errors.length) fail('the page logged errors at ' + level + ': ' + r[level].errors.join(' '));
  }
  if (open) return;
  if (!(r.silence.max < 0.02)) fail('silence moved the water (' + r.silence.max + ').');
  if (!(r.normal.mean > 0.01)) fail('a normal voice hardly moved the water (' + r.normal.mean + ').');
  if (!(r.loud.mean > r.normal.mean * 1.2)) fail('a loud voice did not move it more than a normal one (' + r.loud.mean + ' and ' + r.normal.mean + ').');
  if (!(r.loud.max < 0.25)) fail('a loud voice made a spike (' + r.loud.max + ').');
  if (!(r.still.max < 0.02 && r.still.swell > 1.01 && r.still.swell <= 1.036)) fail('reduced motion did not swell gently without jitter (' + JSON.stringify(r.still) + ').');
}

// ---------- holding still anywhere talks, except on a control; pressing and moving does not ----------

// A teammate's orb for the Suggest card, and the doors the card asks.
const PEER = Object.freeze({ as: 'card', person: { id: 'lee', name: 'Lee', color: '#e3a6ff', online: true }, color: '#7C3AED', me: { id: 'pat', name: 'Pat' },
  orb: { id: 'lee_orb_1', name: 'Owner report', model: { id: 'opus', name: 'Opus' }, state: 'working', minutes: 14, done: [], touching: { files: [] } },
  view: { heading: 'Writing the Monday summary', step: null, done: [], say: '', tone: 'working' }, sent: [] });
function doorsScript(answers) {
  return `(() => { const answers = ${JSON.stringify(answers)};
    window.aidinal.call = (name, ...a) => { window.__render.calls.push(['call', name, ...a]); return Promise.resolve(Object.prototype.hasOwnProperty.call(answers, name) ? answers[name] : undefined); };
  })();`;
}

// Runs in the page: presses the element (moving 30 px first when asked), waits, and lets go. Answers whether the page
// was talking (metering a hold) while it was held, and whether it stopped after.
function tryHold(sel, move, ms) {
  const el = document.querySelector(sel);
  if (!el) return Promise.resolve({ missing: sel });
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 14);
  // Each event goes to what is under the pointer then, as a real one does: a page may draw its face again meanwhile.
  const fire = (type, dx) => (type === 'pointerdown' ? el : document.elementFromPoint(x + dx, y) || document.body).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 21, pointerType: 'mouse', isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x + dx, clientY: y, screenX: 600 + x + dx, screenY: 300 + y }));
  fire('pointerdown', 0);
  if (move) fire('pointermove', 30);
  return new Promise(resolve => setTimeout(() => {
    const talking = voice.active() === 'hold';
    fire('pointerup', move ? 30 : 0);
    setTimeout(() => resolve({ talking, after: voice.active() }), 200);
  }, ms));
}

const readyOf = name => SURFACES.find(s => s.name === name).ready;
const HOLDS = Object.freeze([
  { name: 'main orb', path: '/hub?test', width: HUB, height: HUB, hub: true, ready: readyOf('hub'), tries: [
    ['the Plain feed', '#plain', false, true], ['the head', '.title', false, true], ['the Plain feed, moving', '#plain', true, false],
    ['the Needs you tab', '#tNeeds', false, false], ['the message box', '#box', false, false], ['the hide button', '#hide', false, false], ['the space menu', '#space', false, false]] },
  { name: 'small orb', path: '/orb?id=fable&test', width: SMALL.width, height: SMALL.height, ready: readyOf('small'), wait: 2000, tries: [['the glass', '#blob', false, true]] },
  { name: 'open orb in Terminal', path: '/orb?id=fable&open&test', width: OPEN.width, height: OPEN.height, glass: OPEN.glass, ready: readyOf('open'), tries: [
    ['the terminal', '#screen', false, true], ['the terminal, moving', '#screen', true, false], ['the Plain tab', '#vPlain', false, false], ['the close button', '#close', false, false],
    ['a corner grip', '.grip[data-corner="se"]', false, false]] },
  { name: 'open orb in Plain', path: '/orb?id=fable&open&test', width: OPEN.width, height: OPEN.height, glass: OPEN.glass, ready: readyOf('open'), plain: true, tries: [
    ['the Plain face', '#plainwrap', false, true], ['the box', '#box', false, false], ['the Terminal tab', '#vTerm', false, false]] },
  { name: 'open rectangle in Plain', path: '/orb?id=sonnet&open&test', width: RECT.width, height: RECT.height, glass: RECT.glass, ready: readyOf('rect'), plain: true, tries: [
    ['the Plain face', '#plainwrap', false, true], ['the head row', '.lead b', false, true], ['the top left grip', '.grip[data-corner="nw"]', false, false], ['the fold button', '#fold', false, false]] },
  { name: 'Suggest card', path: '/viewer?as=card&test', width: 380, height: 440, card: true, ready: "!!document.querySelector('.card [data-act=\"suggest\"]')", tries: [
    ['the orb line', '.orbline', false, true], ['the card, moving', '.orbline', true, false], ['the words box', '#words', false, false], ['the Send button', '[data-act="send"]', false, false]] },
]);

async function holdsOn(kit, spec) {
  const shell = spec.hub ? hubShell() : kit.shell({ glass: spec.glass || 518 });
  const doors = spec.card ? [doorsScript({ 'peer.state': PEER, 'viewer.fit': { ok: true, height: 400 }, 'shortcuts.get': { engine: { talkKey: 'RightAlt' } } })] : [];
  const page = await kit.open({ path: spec.path, width: spec.width, height: spec.height, transparent: true, inject: [shell, ...doors, micScript(trackOf(LEVELS.normal))] });
  await page.until(spec.ready);
  await page.wait(300);
  if (spec.plain) await page.js("document.querySelector('#vPlain').click(); true");
  if (spec.card) { await page.js("document.querySelector('[data-act=\"suggest\"]').click(); true"); await page.until("!!document.querySelector('#words')"); }
  await page.wait(300);
  const seen = [];
  for (const [what, sel, move, talks] of spec.tries) {
    const got = await page.js('(' + tryHold.toString() + ')(' + JSON.stringify(sel) + ', ' + move + ', ' + (spec.wait || 1100) + ')');
    seen.push({ what, talks, ...got });
    if (got.missing) kit.fail('On the ' + spec.name + ', ' + what + ' (' + sel + ') is not on the page.');
    else if (got.talking !== talks) kit.fail('On the ' + spec.name + ', holding ' + what + (talks ? ' did not talk.' : ' talked, and it should not.'));
    else if (got.after !== '') kit.fail('On the ' + spec.name + ', the meter stayed on after letting go of ' + what + '.');
    await page.wait(300);
  }
  const errors = page.logs.filter(l => l.level === 'error' && !/orb-transcribe|404|Not Found/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail('The ' + spec.name + ' logged errors: ' + errors.join(' '));
  page.close();
  return seen;
}

// Other screens feed a page the same made-up microphone (plain.js drags the orb while a voice talks into it).
module.exports = Object.assign(async function voice(kit) {
  kit.route('GET /api/state', () => kit.state({ feed: FEED.HISTORY }));   // each orb's Plain feed, its long history (PF1)
  const holds = {};
  for (const spec of HOLDS) holds[spec.name] = await holdsOn(kit, spec);
  kit.write('holds.json', holds);
  kit.write('levels.json', { fps: FPS, levels: LEVELS, tracks: Object.fromEntries(Object.keys(LEVELS).map(k => [k, trackOf(LEVELS[k])])) });
  const result = {};
  for (const surface of SURFACES) {
    const r = {};
    for (const level of Object.keys(LEVELS)) r[level] = await listenOn(kit, surface, level, false);
    r.still = await listenOn(kit, surface, 'loud', true);
    judge(kit, surface.name, r, surface.open === true || surface.glow === true);
    result[surface.name] = r;
  }
  kit.write('voice.json', result);
  return { ...result, holds };
}, { micScript, trackOf, LEVELS });
