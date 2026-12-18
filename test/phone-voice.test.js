'use strict';
// The phone's microphone, its sound side (TB decision 4, web/phone-voice.js): the device's rate resampled to 16 kHz
// mono, 16-bit PCM in a WAV whose header is byte for byte the one Covort's own transcribe door writes, recordings split
// at 110 seconds and stopped at 10 minutes, the words put in at the cursor, the timer, the level and the sentences.
// Pure functions under Node: no microphone, no sound, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const voice = require('../web/phone-voice.js');
const transcribe = require('../lib/transcribe');

const TAU = Math.PI * 2;
const sine = (hz, rate, seconds, amp = 0.8) => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => amp * Math.sin(TAU * hz * i / rate));

// How much of a tone at hz a signal holds (its amplitude) and what is left over (the RMS of the rest), over [from, to).
function toneOf(x, hz, rate, from, to) {
  let s = 0, c = 0;
  for (let i = from; i < to; i++) { s += x[i] * Math.sin(TAU * hz * i / rate); c += x[i] * Math.cos(TAU * hz * i / rate); }
  const n = to - from, a = 2 * s / n, b = 2 * c / n;
  let rest = 0;
  for (let i = from; i < to; i++) { const e = x[i] - (a * Math.sin(TAU * hz * i / rate) + b * Math.cos(TAU * hz * i / rate)); rest += e * e; }
  return { amp: Math.hypot(a, b), phase: Math.atan2(b, a), rest: Math.sqrt(rest / n) };
}
const rmsOf = (x, from = 0, to = x.length) => { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / (to - from)); };
const concat = arrays => { const out = new Float32Array(arrays.reduce((n, a) => n + a.length, 0)); let at = 0; arrays.forEach(a => { out.set(a, at); at += a.length; }); return out; };

// ---------- the WAV ----------

test('the WAV header is the 44 bytes of 16 kHz mono 16-bit PCM, exactly, and the same as the transcribe door\'s', () => {
  const h = voice.wavHeader(6);
  assert.ok(h instanceof Uint8Array);
  assert.deepEqual([...h], [
    0x52, 0x49, 0x46, 0x46, 0x2a, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,   // RIFF, 36 + 6, WAVE
    0x66, 0x6d, 0x74, 0x20, 0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,   // fmt , 16, PCM, one channel
    0x80, 0x3e, 0x00, 0x00, 0x00, 0x7d, 0x00, 0x00, 0x02, 0x00, 0x10, 0x00,   // 16000 a second, 32000 bytes a second, 2 a block, 16 bits
    0x64, 0x61, 0x74, 0x61, 0x06, 0x00, 0x00, 0x00,                           // data, 6 bytes
  ]);
  for (const n of [0, 2, 3520000, 0x7ffffffe]) assert.deepEqual(Buffer.from(voice.wavHeader(n)), transcribe.wavHeader(n), `${n} bytes`);
  for (const bad of [-2, 3, 1.5, NaN, '8', 2 ** 32]) assert.throws(() => voice.wavHeader(bad), /whole number of 16-bit samples/, String(bad));
});

test('a WAV file is the header and then each sample little-endian, and the samples given are left as they were', () => {
  const pcm = Int16Array.from([0, 1, -1, 32767, -32768, 258]);
  const wav = voice.encodeWav(pcm);
  assert.equal(wav.length, 44 + 12);
  assert.deepEqual([...wav.subarray(0, 44)], [...voice.wavHeader(12)]);
  assert.deepEqual([...wav.subarray(44)], [0x00, 0x00, 0x01, 0x00, 0xff, 0xff, 0xff, 0x7f, 0x00, 0x80, 0x02, 0x01]);
  assert.deepEqual([...pcm], [0, 1, -1, 32767, -32768, 258]);
  assert.equal(voice.encodeWav(new Int16Array(0)).length, 44);
});

test('floats become 16-bit samples: held to full scale, rounded, and anything not a number is silence', () => {
  const x = Float32Array.from([0, 1, -1, 0.5, -0.5, 2, -2, NaN, 0.25]);
  assert.deepEqual([...voice.toPcm16(x)], [0, 32767, -32768, 16384, -16384, 32767, -32768, 0, 8192]);
  assert.deepEqual([...voice.toPcm16([0.1, Infinity, -Infinity])], [3277, 32767, -32768]);
  assert.equal(x[5], 2, 'the input is not changed');
});

// ---------- the resampler ----------

test('a 440 Hz tone at 48 kHz comes out at 16 kHz as the same tone, in phase, at the same loudness', () => {
  const r = voice.createResampler(48000, 16000);
  const out = concat([r.push(sine(440, 48000, 1)), r.flush()]);
  assert.equal(out.length, 16000, 'one second in, one second out');
  const tone = toneOf(out, 440, 16000, 400, 15600);
  assert.ok(Math.abs(tone.amp - 0.8) < 0.004, `amplitude ${tone.amp}`);
  assert.ok(Math.abs(tone.phase) < 0.01, `no delay: phase ${tone.phase}`);
  assert.ok(tone.rest < 0.002, `what is not the tone: ${tone.rest}`);
});

test('from 44.1 kHz and from 48 kHz, speech-band tones survive and a tone above 8 kHz does not fold back in', () => {
  for (const rate of [44100, 48000]) {
    for (const hz of [150, 1000, 3400]) {
      const r = voice.createResampler(rate, 16000);
      const out = concat([r.push(sine(hz, rate, 0.5)), r.flush()]);
      assert.equal(out.length, Math.ceil(rate * 0.5 / (rate / 16000)), `${rate} Hz length`);
      const tone = toneOf(out, hz, 16000, 300, out.length - 300);
      assert.ok(Math.abs(tone.amp - 0.8) < 0.008 && tone.rest < 0.004, `${hz} Hz from ${rate}: ${JSON.stringify(tone)}`);
    }
    const r = voice.createResampler(rate, 16000);
    const high = concat([r.push(sine(12000, rate, 0.5)), r.flush()]);
    assert.ok(rmsOf(high, 300, high.length - 300) < 0.004, `12 kHz from ${rate} Hz is filtered out: ${rmsOf(high, 300, high.length - 300)}`);
  }
});

test('the resampler gives the same samples whatever sizes the sound comes in, as the microphone hands it over', () => {
  const input = sine(523.25, 48000, 0.6);
  const whole = voice.createResampler(48000, 16000);
  const once = concat([whole.push(input), whole.flush()]);
  const parts = voice.createResampler(48000, 16000);
  const sizes = [1, 4096, 7, 333, 4096, 2048, 1, 12000];
  let at = 0;
  const pieces = [];
  for (let i = 0; at < input.length; i++) { const n = sizes[i % sizes.length]; pieces.push(parts.push(input.subarray(at, at + n))); at += n; }
  pieces.push(parts.flush());
  const chunked = concat(pieces);
  assert.equal(chunked.length, once.length);
  for (let i = 0; i < once.length; i++) assert.ok(Math.abs(chunked[i] - once[i]) < 1e-6, `sample ${i}: ${chunked[i]} and ${once[i]}`);
  assert.deepEqual([...input.subarray(0, 3)].map(v => Math.round(v * 1e6)), [...sine(523.25, 48000, 0.6).subarray(0, 3)].map(v => Math.round(v * 1e6)), 'the input is not changed');
});

test('at 16 kHz already the samples pass as they are; an odd rate, silence and an empty push are fine', () => {
  const same = voice.createResampler(16000, 16000);
  const x = Float32Array.from([0.1, -0.2, 0.3]);
  assert.deepEqual([...same.push(x)], [...x]);
  assert.notEqual(same.push(x), x, 'a copy, so the microphone may reuse its buffer');
  assert.equal(same.flush().length, 0);
  const up = voice.createResampler(8000, 16000);
  const out = concat([up.push(sine(440, 8000, 0.5)), up.flush()]);
  assert.equal(out.length, 8000);
  assert.ok(Math.abs(toneOf(out, 440, 16000, 400, 7600).amp - 0.8) < 0.01, 'a slower device is brought up to 16 kHz');
  const quiet = voice.createResampler(22050, 16000);
  assert.ok(rmsOf(concat([quiet.push(new Float32Array(5000)), quiet.flush()])) === 0);
  assert.equal(voice.createResampler(48000, 16000).push(new Float32Array(0)).length, 0);
  assert.equal(voice.createResampler(48000, 16000).flush().length, 0, 'nothing in, nothing out');
  for (const bad of [0, -1, NaN, 'x', 1000, 400000]) assert.throws(() => voice.createResampler(bad, 16000), /rate/, String(bad));
});

// ---------- parts and the limit ----------

test('a recording is split into parts of exactly 110 seconds, in order, and stops at 10 minutes', () => {
  assert.equal(voice.PART_SAMPLES, 110 * 16000);
  assert.equal(voice.MAX_SAMPLES, 600 * 16000);
  assert.ok(44 + voice.PART_SAMPLES * 2 <= 4 * 1024 * 1024, 'a whole part fits in the 4 MB the route takes');
  const parts = voice.createParts({ partSamples: 10, maxSamples: 25 });
  const seq = (from, n) => Int16Array.from({ length: n }, (_, i) => from + i);
  assert.deepEqual(parts.add(seq(0, 7)), { parts: [], full: false });
  const second = parts.add(seq(7, 7));
  assert.deepEqual(second.parts.map(p => [...p]), [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]]);
  assert.equal(second.full, false);
  const third = parts.add(seq(14, 20));
  assert.deepEqual(third.parts.map(p => [...p]), [[10, 11, 12, 13, 14, 15, 16, 17, 18, 19]]);
  assert.equal(third.full, true, 'the limit is reached');
  assert.deepEqual(parts.add(seq(99, 4)), { parts: [], full: true }, 'past the limit nothing more is kept');
  assert.equal(parts.total(), 25);
  assert.deepEqual([...parts.finish()], [20, 21, 22, 23, 24]);
  assert.equal(parts.finish(), null, 'finished once');
  const exact = voice.createParts({ partSamples: 4, maxSamples: 100 });
  assert.deepEqual(exact.add(seq(0, 8)).parts.map(p => [...p]), [[0, 1, 2, 3], [4, 5, 6, 7]]);
  assert.equal(exact.finish(), null, 'no empty last part');
});

// ---------- words, timer, level and sentences ----------

test('the words go in at the cursor, with a space on each side only where one is missing, and nothing else changes', () => {
  assert.deepEqual(voice.insertWords('', 0, 0, ' Check the tax table. '), { value: 'Check the tax table.', caret: 20 });
  assert.deepEqual(voice.insertWords('Then', 4, 4, 'send me the total.'), { value: 'Then send me the total.', caret: 23 });
  assert.deepEqual(voice.insertWords('Then send it.', 4, 4, 'quickly'), { value: 'Then quickly send it.', caret: 12 });
  assert.deepEqual(voice.insertWords('Then  send it.', 5, 5, 'quickly'), { value: 'Then quickly send it.', caret: 12 });
  assert.deepEqual(voice.insertWords('Fix the old words.', 8, 11, 'new'), { value: 'Fix the new words.', caret: 11 }, 'a selection is replaced');
  assert.deepEqual(voice.insertWords('Line one\n', 9, 9, 'Line two'), { value: 'Line one\nLine two', caret: 17 }, 'a new line counts as a space');
  assert.deepEqual(voice.insertWords('Keep', 2, 2, '   '), { value: 'Keep', caret: 2 }, 'no words, no change');
  assert.deepEqual(voice.insertWords('Keep', null, undefined, 'this'), { value: 'Keep this', caret: 9 }, 'no cursor: at the end');
  assert.deepEqual(voice.insertWords('Keep', 9, -3, 'this'), { value: 'Keep this', caret: 9 }, 'a cursor out of range goes to the end');
  assert.deepEqual(voice.insertWords(undefined, 0, 0, 'Hello there.'), { value: 'Hello there.', caret: 12 });
});

test('the timer reads minutes and seconds, in whole seconds', () => {
  assert.deepEqual([0, 999, 1000, 7400, 59999, 60000, 65000, 600000, -5, NaN].map(voice.clock),
    ['0:00', '0:00', '0:01', '0:07', '0:59', '1:00', '1:05', '10:00', '0:00', '0:00']);
});

test('the level is 0 in silence and a quiet room, 1 for a raised voice, and it follows quickly up and more slowly down', () => {
  assert.equal(voice.levelOf(0), 0);
  assert.equal(voice.levelOf(NaN), 0);
  assert.equal(voice.levelOf(0.0005), 0, 'about -66 dBFS is a quiet room');
  assert.equal(voice.levelOf(0.5), 1);
  const mid = voice.levelOf(0.03);
  assert.ok(mid > 0.3 && mid < 0.8, `a normal voice sits in the middle: ${mid}`);
  assert.ok(voice.levelOf(0.06) > mid, 'louder is higher');
  const up = voice.follow(0, 1, 1), down = voice.follow(1, 0, 1);
  assert.ok(up > 0.4 && up < 1 && down < 1 && down > 0.6, `rise ${up}, fall ${down}`);
  assert.ok(voice.follow(0, 1, 2) > up, 'a longer frame goes further');
  assert.equal(voice.follow(0.5, 0.5, 1), 0.5);
  assert.equal(voice.rms(Float32Array.from([0.5, -0.5, 0.5, -0.5])), 0.5);
  assert.equal(voice.rms(new Float32Array(0)), 0);
});

test('a microphone that could not start is said in a plain sentence, by what the browser said', () => {
  const err = name => Object.assign(new Error('x'), { name });
  assert.equal(voice.sayFor(err('NotAllowedError')), 'Covort needs the microphone. Allow it in Settings for this app, then try again.');
  assert.equal(voice.sayFor(err('SecurityError')), voice.WORDS.permission);
  assert.equal(voice.sayFor(err('NotFoundError')), voice.WORDS.noMic);
  assert.equal(voice.sayFor(err('OverconstrainedError')), voice.WORDS.noMic);
  assert.equal(voice.sayFor(err('NotReadableError')), voice.WORDS.micBusy);
  assert.equal(voice.sayFor(err('AbortError')), voice.WORDS.micBusy);
  assert.equal(voice.sayFor(err('TypeError')), voice.WORDS.cannot);
  assert.equal(voice.sayFor(null), voice.WORDS.cannot);
  const copy = Object.values(voice.WORDS).filter(v => typeof v === 'string');
  assert.ok(copy.length > 8);
  for (const say of copy) {
    assert.doesNotMatch(say, /\u2014|!|Aidinal/, say);
    assert.match(say, /^[A-Z0-9]/, say);
  }
  assert.equal(voice.WORDS.writing, 'Writing it down.');
  assert.ok(Object.isFrozen(voice) && Object.isFrozen(voice.WORDS));
});
