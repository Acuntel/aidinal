'use strict';
// lib/voice-meter.js: the page side of talking. A meter opens the microphone only while a window is being talked
// into, reads its loudness once per animation frame through lib/voice-level.js, and stops on end, after 60 seconds, or
// when the window goes; a mouse hold meters the recording's own stream and leaves that stream to the recorder. pcmOf
// turns a recording into the 16 kHz PCM the transcribe door takes. Everything here runs on fakes: no microphone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const M = require('../lib/voice-meter.js');
const V = require('../lib/voice-level.js');

const ROOT = path.join(__dirname, '..');
const LOUD = 0.2;

// A stand-in for the browser: a microphone stream with tracks, an AudioContext whose analyser hands out a frame at the
// level the test sets, animation frames the test runs by hand, and timers the test fires.
function fakeBrowser() {
  const b = { level: 0, opened: 0, contexts: [], frames: new Map(), nextFrame: 1, timers: new Map(), nextTimer: 1, t: 0 };
  b.stream = () => { const tracks = [{ stopped: false, stop() { this.stopped = true; } }]; return { tracks, getTracks: () => tracks }; };
  b.open = () => { b.opened++; b.lastStream = b.stream(); return Promise.resolve(b.lastStream); };
  b.AudioContext = function FakeContext() {
    const ctx = { state: 'suspended', closed: false, sources: [], resumed: 0 };
    ctx.resume = () => { ctx.resumed++; ctx.state = 'running'; return Promise.resolve(); };
    ctx.close = () => { ctx.closed = true; return Promise.resolve(); };
    ctx.createMediaStreamSource = s => { const src = { stream: s, connect(n) { src.to = n; } }; ctx.sources.push(src); return src; };
    ctx.createAnalyser = () => ({ fftSize: 2048, getFloatTimeDomainData(buf) { for (let i = 0; i < buf.length; i++) buf[i] = i % 2 ? b.level : -b.level; } });
    b.contexts.push(ctx);
    return ctx;
  };
  b.raf = fn => { const id = b.nextFrame++; b.frames.set(id, fn); return id; };
  b.caf = id => b.frames.delete(id);
  b.setTimer = (fn, ms) => { const id = b.nextTimer++; b.timers.set(id, { fn, ms }); return id; };
  b.clearTimer = id => b.timers.delete(id);
  b.tick = (n = 1) => { for (let i = 0; i < n; i++) { b.t += 1000 / 60; const due = [...b.frames]; b.frames.clear(); due.forEach(([, fn]) => fn(b.t)); } };
  b.fire = () => { const due = [...b.timers.values()]; b.timers.clear(); due.forEach(t => t.fn()); };
  b.deps = () => ({ open: b.open, AudioContext: b.AudioContext, raf: b.raf, caf: b.caf, setTimer: b.setTimer, clearTimer: b.clearTimer });
  return b;
}

const settled = () => new Promise(r => setImmediate(r));

test('a meter opens the microphone, reads it once per frame, and pushes while there is sound', async () => {
  const b = fakeBrowser(), steps = [];
  const m = M.createMeter({ ...b.deps(), settings: () => ({ jiggle: 0.4, reduced: false }), onStep: s => steps.push(s), rng: () => 0.5 });
  assert.equal(await m.ready, true);
  assert.equal(b.opened, 1);
  const ctx = b.contexts[0];
  assert.equal(ctx.resumed, 1, 'a context that starts suspended is resumed');
  assert.ok(ctx.sources[0].to, 'the microphone goes to the analyser');
  b.tick(3);
  assert.equal(steps.length, 3);
  assert.ok(steps.every(s => s.push === null), 'silence pushes nothing');
  b.level = LOUD; b.tick(3);
  assert.ok(steps.slice(-2).every(s => s.push && s.push.power > 0), 'sound pushes every frame');
  assert.equal(m.running(), true);
  m.stop();
  assert.equal(m.running(), false);
});

test('stopping a meter closes its context, stops the microphone it opened, and sets the drop back', async () => {
  const b = fakeBrowser(), steps = [], ends = [];
  const m = M.createMeter({ ...b.deps(), settings: () => ({ reduced: true }), onStep: s => steps.push(s), onEnd: why => ends.push(why) });
  await m.ready;
  b.level = LOUD; b.tick(30);
  assert.ok(steps[steps.length - 1].scale > 1, 'under reduced motion it swells');
  m.stop(); m.stop();
  assert.equal(b.contexts[0].closed, true);
  assert.equal(b.lastStream.tracks[0].stopped, true);
  assert.deepEqual(ends, ['end'], 'it ends once');
  const last = steps[steps.length - 1];
  assert.equal(last.done, true);
  assert.equal(last.scale, 1);
  assert.equal(last.push, null);
  assert.equal(b.frames.size, 0, 'no frame is left waiting');
  assert.equal(b.timers.size, 0, 'nor the 60 second limit');
});

test('a meter stops by itself after 60 seconds', async () => {
  const b = fakeBrowser(), ends = [];
  const m = M.createMeter({ ...b.deps(), onEnd: why => ends.push(why) });
  await m.ready;
  assert.deepEqual([...b.timers.values()].map(t => t.ms), [M.MAX_MS]);
  assert.equal(M.MAX_MS, 60000);
  b.fire();
  assert.deepEqual(ends, ['limit']);
  assert.equal(m.running(), false);
  assert.equal(b.lastStream.tracks[0].stopped, true);
});

test('a meter on a given stream leaves its tracks to the recorder and opens no microphone', async () => {
  const b = fakeBrowser(), stream = b.stream();
  const m = M.createMeter({ ...b.deps(), stream });
  await m.ready;
  assert.equal(b.opened, 0);
  assert.equal(b.contexts[0].sources[0].stream, stream);
  m.stop();
  assert.equal(stream.tracks[0].stopped, false);
  assert.equal(b.contexts[0].closed, true);
});

test('a meter stopped before the microphone opens stops it as soon as it opens', async () => {
  const b = fakeBrowser(), ends = [];
  const m = M.createMeter({ ...b.deps(), onEnd: why => ends.push(why) });
  m.stop();
  assert.equal(await m.ready, false);
  assert.equal(b.lastStream.tracks[0].stopped, true);
  assert.equal(b.contexts.length, 0, 'no context was made');
  assert.deepEqual(ends, ['end']);
});

test('a microphone that cannot open ends the meter quietly', async () => {
  const b = fakeBrowser(), ends = [];
  const m = M.createMeter({ ...b.deps(), open: () => Promise.reject(new Error('denied')), onEnd: why => ends.push(why) });
  assert.equal(await m.ready, false);
  assert.deepEqual(ends, ['failed']);
  assert.equal(m.running(), false);
  const broken = M.createMeter({ ...b.deps(), AudioContext: function Broken() { throw new Error('no audio'); }, onEnd: why => ends.push(why) });
  assert.equal(await broken.ready, false);
  assert.equal(b.lastStream.tracks[0].stopped, true, 'the microphone it opened is stopped');
});

test('a step listener that throws never stops the meter', async () => {
  const b = fakeBrowser();
  const m = M.createMeter({ ...b.deps(), onStep: () => { throw new Error('page gone'); } });
  await m.ready;
  b.tick(2);
  assert.equal(m.running(), true);
  assert.equal(b.frames.size, 1);
  m.stop();
});

test('the frames carry the time between them, so the level moves the same at any frame rate', async () => {
  const b = fakeBrowser(), steps = [];
  const m = M.createMeter({ ...b.deps(), onStep: s => steps.push(s) });
  await m.ready;
  b.level = LOUD; b.tick(1);
  const fn = [...b.frames.values()][0]; b.frames.clear(); b.t += 2000 / 60; fn(b.t);
  const want = V.step(steps[0].state, LOUD, { dt: 2 }).level;   // the fake frame's RMS is its level
  assert.ok(Math.abs(steps[1].level - want) < 1e-9, steps[1].level + ' against ' + want);
  m.stop();
});

test('the meter\'s own microphone is opened raw, with no gain control, echo cancelling or noise suppression', async () => {
  // Chromium's gain control may move the Windows input level of the microphone a dictation program records meanwhile.
  assert.deepEqual(M.MIC, { autoGainControl: false, echoCancellation: false, noiseSuppression: false });
  const asked = [], b = fakeBrowser();
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'voice-meter.js'), 'utf8');
  const page = { navigator: { mediaDevices: { getUserMedia: c => { asked.push(c); return b.open(); } } } };
  page.globalThis = page; page.window = page;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'lib', 'voice-level.js'), 'utf8'), page);
  vm.runInNewContext(src, page, { filename: 'voice-meter.js' });
  const deps = b.deps();
  delete deps.open;
  const m = page.AidinalVoiceMeter.createMeter(deps);
  assert.equal(await m.ready, true);
  assert.equal(asked.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(asked[0])), { audio: { autoGainControl: false, echoCancellation: false, noiseSuppression: false } });
  m.stop();
});

test('a meter starts from a noise floor it is given, and tells the floor it learned', async () => {
  const b = fakeBrowser(), steps = [];
  const m = M.createMeter({ ...b.deps(), noiseDb: -45, onStep: s => steps.push(s), rng: () => 0.5 });
  await m.ready;
  b.level = Math.pow(10, -45 / 20); b.tick(60);
  assert.ok(steps.every(s => s.push === null), 'a fan it already knows is silence from the first frame');
  assert.ok(Math.abs(m.noise() - -45) < 0.5, 'the floor it holds is the fan ' + m.noise());
  m.stop();
  assert.ok(Math.abs(m.noise() - -45) < 0.5, 'and it still tells it after it stops');
  const top = M.createMeter({ ...b.deps(), noiseDb: -10 });
  assert.ok(top.noise() <= V.FLOOR_TOP_DB, 'a floor given too high is held under the top, so a voice still moves the water');
  top.stop();
});

// ---------- the voice: who is talking into this window ----------

test('the talk key carries the noise floor it learned from one talk to the next', async () => {
  const b = fakeBrowser(), steps = [];
  const voice = M.createVoice({ ...b.deps(), onStep: s => steps.push(s), rng: () => 0.5 });
  b.level = Math.pow(10, -45 / 20);           // a steady fan, and nobody talking
  voice.key(true);
  await settled();
  b.tick(60 * 8);                             // a long first talk learns the fan
  voice.key(false);
  steps.length = 0;
  voice.key(true);
  await settled();
  b.tick(60 * 4);
  const pushed = steps.filter(s => s.push).length;
  assert.equal(pushed, 0, `the fan pushed the water on ${pushed} of ${steps.length} frames of the second talk`);
  voice.key(false);
});

test('the talk key opens the microphone while it talks into the window, and closes it at the end', async () => {
  const b = fakeBrowser(), steps = [];
  const voice = M.createVoice({ ...b.deps(), onStep: s => steps.push(s) });
  voice.key(true); voice.key(true);
  await settled();
  assert.equal(b.opened, 1, 'one microphone for one talk');
  assert.equal(voice.active(), 'key');
  voice.key(false);
  assert.equal(voice.active(), '');
  assert.equal(b.lastStream.tracks[0].stopped, true);
  voice.key(false);
  assert.equal(b.opened, 1);
});

test('a mouse hold meters its recording, and the talk key does not open a second microphone meanwhile', async () => {
  const b = fakeBrowser(), stream = b.stream();
  const voice = M.createVoice({ ...b.deps() });
  voice.hold(stream);
  await settled();
  assert.equal(voice.active(), 'hold');
  voice.key(true); voice.key(false);
  assert.equal(b.opened, 0);
  assert.equal(voice.active(), 'hold');
  voice.release();
  assert.equal(voice.active(), '');
  assert.equal(stream.tracks[0].stopped, false, 'the recorder stops its own stream');
});

test('a hold takes over from the talk key, and the 60 second limit ends either', async () => {
  const b = fakeBrowser();
  const voice = M.createVoice({ ...b.deps() });
  voice.key(true);
  await settled();
  const keyed = b.lastStream;
  voice.hold(b.stream());
  await settled();
  assert.equal(keyed.tracks[0].stopped, true);
  assert.equal(voice.active(), 'hold');
  b.fire();
  assert.equal(voice.active(), '', 'after 60 seconds nothing is metered');
  voice.release();
});

test('the window going away ends the voice', async () => {
  const b = fakeBrowser(), listeners = {};
  const win = { addEventListener: (name, fn) => { listeners[name] = fn; } };
  const voice = M.createVoice({ ...b.deps(), win });
  voice.key(true);
  await settled();
  assert.equal(typeof listeners.pagehide, 'function');
  listeners.pagehide();
  assert.equal(voice.active(), '');
  assert.equal(b.lastStream.tracks[0].stopped, true);
});

test('the feed\'s listening event opens the microphone, its release closes it while the look stays, and its end ends both', async () => {
  const b = fakeBrowser();
  const voice = M.createVoice({ ...b.deps() });
  assert.equal(voice.feed({ on: true }), true, 'the listening look is on');
  await settled();
  assert.equal(voice.active(), 'key');
  const first = b.lastStream;
  assert.equal(voice.feed({ on: true, mic: false }), true, 'the talk key was let go: the look stays on');
  assert.equal(voice.active(), '', 'and the microphone is closed at once');
  assert.equal(first.tracks[0].stopped, true);
  assert.equal(voice.feed({ on: false }), false);
  assert.equal(voice.feed(true), true, 'a plain true still means on');
  await settled();
  assert.equal(voice.active(), 'key');
  assert.equal(voice.feed(null), false);
  assert.equal(voice.active(), '');
  assert.equal(b.opened, 2);
});

test('letting go of the talk key in the window closes the microphone before the engine ends the utterance', async () => {
  const b = fakeBrowser(), listeners = {};
  const win = { addEventListener: (name, fn, capture) => { listeners[name] = { fn, capture }; } };
  let talkKey = 'Right Alt';
  const voice = M.createVoice({ ...b.deps(), win, talkKey: () => talkKey });
  assert.equal(listeners.keyup.capture, true, 'it hears the key before the page can stop it');
  voice.key(true);
  await settled();
  listeners.keyup.fn({ type: 'keyup', code: 'KeyA', key: 'a' });
  assert.equal(voice.active(), 'key', 'another key changes nothing');
  listeners.keyup.fn({ type: 'keyup', code: 'AltLeft', key: 'Alt' });
  assert.equal(voice.active(), 'key', 'nor the other Alt');
  listeners.keyup.fn({ type: 'keyup', code: 'AltRight', key: 'Alt' });
  assert.equal(voice.active(), '');
  assert.equal(b.lastStream.tracks[0].stopped, true);
  const hold = b.stream();
  voice.hold(hold);
  listeners.keyup.fn({ type: 'keyup', code: 'AltRight', key: 'Alt' });
  assert.equal(voice.active(), 'hold', 'a mouse hold is not the key\'s to end');
  voice.release();
  talkKey = '';
  voice.key(true);
  await settled();
  listeners.keyup.fn({ type: 'keyup', code: 'AltRight', key: 'Alt' });
  assert.equal(voice.active(), 'key', 'with no talk key known it waits for the engine');
  voice.end();
});

test('keyMatches knows the talk key names engines send', () => {
  const up = code => ({ code, key: '' });
  const pairs = [['LeftAlt', 'AltLeft'], ['RightAlt', 'AltRight'], ['Right Alt', 'AltRight'], ['RightCtrl', 'ControlRight'], ['LeftCtrl', 'ControlLeft'],
    ['RightShift', 'ShiftRight'], ['CapsLock', 'CapsLock'], ['ScrollLock', 'ScrollLock'], ['Pause', 'Pause'], ['F13', 'F13'], ['F24', 'F24'], ['Ctrl+F13', 'F13']];
  for (const [name, code] of pairs) assert.equal(M.keyMatches(up(code), name), true, name);
  assert.equal(M.keyMatches(up('AltLeft'), 'RightAlt'), false);
  assert.equal(M.keyMatches(up('F1'), 'F13'), false);
  assert.equal(M.keyMatches(up('AltRight'), ''), false);
  assert.equal(M.keyMatches(null, 'RightAlt'), false);
  assert.equal(M.keyMatches(up('AltRight'), ['LeftAlt', 'RightAlt']), true, 'a list of names');
});

test('a press on a control is the control\'s, and anywhere else in the bubble may talk', () => {
  const at = hits => ({ closest: sel => (hits.some(h => sel.split(',').map(s => s.trim()).includes(h)) ? {} : null) });
  for (const control of ['button', 'a[href]', 'input', 'textarea', 'select', '[role="menu"]', '[role="menuitemradio"]', '[role="tab"]']) assert.equal(M.onControl(at([control])), true, control);
  assert.equal(M.onControl(at(['.talk'])), false, 'the chat is the bubble');
  assert.equal(M.onControl(null), false);
  assert.equal(M.onControl({}), false);
});

// ---------- the recording, for the transcribe door ----------

// A decoder as an OfflineAudioContext at 16 kHz gives it: the recording already at the context's rate, in channels.
function offlineDecoder(made, channels) {
  return function O(ch, n, rate) {
    made.push([ch, n, rate]);
    return { decodeAudioData: async buf => {
      const length = buf.byteLength * 16;                            // a byte here stands for a millisecond of sound
      const data = channels.map(f => Float32Array.from({ length }, (_, i) => f(i)));
      return { length, sampleRate: rate, numberOfChannels: data.length, getChannelData: c => data[c] };
    } };
  };
}

test('pcmOf turns a recording into 16 kHz mono 16-bit PCM in base64, at most 45 seconds', async () => {
  const made = [];
  const deps = {
    AudioContext: function A() { throw new Error('letting go must not open the speakers'); },
    OfflineAudioContext: offlineDecoder(made, [i => (i === 0 ? 1 : i === 1 ? -1 : 2)]),
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
  };
  const blob = { arrayBuffer: async () => new ArrayBuffer(2) };     // 2 ms of sound: 32 samples
  const bytes = Buffer.from(await M.pcmOf(blob, deps), 'base64');
  assert.equal(bytes.length, 64);
  assert.equal(bytes.readInt16LE(0), 32767);
  assert.equal(bytes.readInt16LE(2), -32767);
  assert.equal(bytes.readInt16LE(4), 32767, 'past full scale is held at it');
  assert.deepEqual(made[0], [1, 1, 16000], 'decoded straight to 16 kHz by an offline context, with no device opened');
  const long = { arrayBuffer: async () => new ArrayBuffer(60000) };  // a minute
  assert.equal(Buffer.from(await M.pcmOf(long, deps), 'base64').length, M.MAX_SAMPLES * 2);
  await assert.rejects(M.pcmOf({ arrayBuffer: async () => new ArrayBuffer(0) }, deps), /no sound/);
});

test('pcmOf mixes a stereo recording to mono, as the speakers rule does', async () => {
  const deps = { OfflineAudioContext: offlineDecoder([], [() => 0.5, () => -0.25]), btoa: s => Buffer.from(s, 'binary').toString('base64') };
  const bytes = Buffer.from(await M.pcmOf({ arrayBuffer: async () => new ArrayBuffer(1) }, deps), 'base64');
  assert.equal(bytes.length, 32);
  assert.equal(bytes.readInt16LE(0), Math.round(0.125 * 32767));
  assert.equal(bytes.readInt16LE(30), Math.round(0.125 * 32767));
});

test('voice-meter is page-safe and loads as window.AidinalVoiceMeter after voice-level.js', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'voice-meter.js'), 'utf8');
  assert.equal(src.split(/\r?\n/, 1)[0], '// page-safe');
  assert.doesNotMatch(src, /console\.log|process\./);
  const page = {};
  page.globalThis = page; page.window = page;
  assert.throws(() => vm.runInNewContext(src, page, { filename: 'voice-meter.js' }), /voice-level/);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'lib', 'voice-level.js'), 'utf8'), page);
  vm.runInNewContext(src, page, { filename: 'voice-meter.js' });
  assert.equal(typeof page.AidinalVoiceMeter.createVoice, 'function');
});
