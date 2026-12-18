// The microphone in the phone's message boxes (TB decision 4). Every box marked data-voice, on the page now or added
// later, gets a mic button before its data-send button. A tap asks for the microphone once (getUserMedia, only from the
// tap, with the AudioContext resumed in it, as an iPhone needs), records, and shows a live level and a timer in the box
// with Stop and Cancel. Stop: the box says "Writing it down." and the words go in at the cursor, not sent, so they can
// be fixed first. The device's rate (usually 48 kHz) is resampled here to 16 kHz mono 16-bit PCM WAV, split at 110
// seconds into parts posted in order to /api/phone/voice (lib/phone-voice.js), at most 10 minutes in all. The tracks are
// stopped when it ends, so the phone's microphone light goes off, and a page that is hidden stops the recording and
// writes down what it heard. Nothing is kept on the device once the words are in. Under reduced motion the level holds
// still between slow steps.
// In a page this is window.AidinalPhoneVoice and boots itself; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const api = build(root);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneVoice = api;
  if (!hasModule && typeof document === 'object' && document.documentElement) api.boot(root);
}(typeof globalThis === 'object' ? globalThis : this, function build(root) {
  'use strict';
  const RATE = 16000;                       // what LocalFlow's door takes: 16 kHz mono 16-bit PCM WAV
  const PART_SECONDS = 110, MAX_SECONDS = 600;
  const PART_SAMPLES = PART_SECONDS * RATE, MAX_SAMPLES = MAX_SECONDS * RATE;
  const HEADER_BYTES = 44;
  const MIN_RATE = 3000, MAX_RATE = 384000;  // the rates Web Audio allows
  // The low-pass that keeps sound above 8 kHz from folding back in: a Blackman-windowed sinc with 12 zero crossings a
  // side, its edge at 45 percent of the slower rate (7.2 kHz here), read from a table 256 steps to an input sample.
  const ZEROS = 12, CUT = 0.45, STEPS = 256;
  // The level: dBFS from a quiet room to a raised voice, rising fast and falling slower (shares per 60 fps frame).
  const FLOOR_DB = -55, CEIL_DB = -12, RISE = 0.5, FALL = 0.12, FRAME_TOP = 4;

  const WORDS = Object.freeze({
    mic: 'Speak your message', stop: 'Stop and write it down', cancel: 'Cancel the recording', recording: 'Recording.',
    writing: 'Writing it down.', tryAgain: 'Try again',
    permission: 'Covort needs the microphone. Allow it in Settings for this app, then try again.',
    noMic: 'Covort could not find a microphone on this device.',
    micBusy: 'Another app is using the microphone, so try again when it is free.',
    cannot: 'Covort could not start the microphone on this device, so type your message.',
    offline: 'Covort cannot be reached right now, so the recording was not written down.',
    speechDown: 'Covort could not write this down because the speech model on the computer is not running.',
    noWords: 'Covort did not hear any words, so nothing was added.',
    limit: 'A recording stops at 10 minutes, so this one stopped there.',
    failed: 'Something went wrong in Covort, so the recording was not written down.',
  });

  const finite = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

  // ---------- the WAV ----------

  /**
   * The 44-byte header of a WAV holding this many bytes of 16 kHz mono 16-bit PCM.
   * @param {number} bytes the data's length, a whole number of samples
   * @returns {Uint8Array}
   */
  function wavHeader(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes % 2 || bytes > 0xffffffff - 36) throw new Error('A recording must be a whole number of 16-bit samples.');
    const h = new DataView(new ArrayBuffer(HEADER_BYTES));
    const text = (at, s) => [...s].forEach((c, i) => h.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); h.setUint32(4, bytes + 36, true); text(8, 'WAVEfmt ');
    h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
    h.setUint32(24, RATE, true); h.setUint32(28, RATE * 2, true); h.setUint16(32, 2, true);
    h.setUint16(34, 16, true); text(36, 'data'); h.setUint32(40, bytes, true);
    return new Uint8Array(h.buffer);
  }

  /**
   * A whole WAV file: the header, then each sample little-endian.
   * @param {Int16Array} pcm
   * @returns {Uint8Array}
   */
  function encodeWav(pcm) {
    const out = new Uint8Array(HEADER_BYTES + pcm.length * 2);
    out.set(wavHeader(pcm.length * 2), 0);
    const view = new DataView(out.buffer);
    for (let i = 0; i < pcm.length; i++) view.setInt16(HEADER_BYTES + i * 2, pcm[i], true);
    return out;
  }

  /**
   * Samples from -1 to 1 as 16-bit ones: held to full scale and rounded; anything not a number is silence.
   * @param {ArrayLike<number>} samples
   * @returns {Int16Array}
   */
  function toPcm16(samples) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const v = Number(samples[i]);
      const s = Number.isNaN(v) ? 0 : clamp(v, -1, 1);
      out[i] = Math.round(s < 0 ? s * 0x8000 : s * 0x7fff);
    }
    return out;
  }

  // ---------- the resampler ----------

  const sinc = z => (z === 0 ? 1 : Math.sin(Math.PI * z) / (Math.PI * z));
  const blackman = u => 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);

  // The low-pass's weight at each distance from an output sample, in input samples, STEPS to a sample.
  function kernelTable(fc, half) {
    const table = new Float32Array(Math.ceil(half * STEPS) + 2);
    for (let i = 0; i < table.length; i++) {
      const x = i / STEPS;
      table[i] = x >= half ? 0 : 2 * fc * sinc(2 * fc * x) * blackman(x / half);
    }
    return table;
  }

  const joined = (a, b) => { const out = new Float32Array(a.length + b.length); out.set(a, 0); out.set(b, a.length); return out; };
  const validRate = r => typeof r === 'number' && Number.isFinite(r) && r >= MIN_RATE && r <= MAX_RATE;

  /**
   * Turns sound at the device's rate into sound at 16 kHz as it arrives, in pieces of any size: the same samples come
   * out whatever the pieces were. Output sample n is the filtered input at n times the ratio, so nothing is delayed.
   * @param {number} fromRate the AudioContext's rate
   * @param {number} [toRate] 16000
   * @returns {{push: (samples: ArrayLike<number>) => Float32Array, flush: () => Float32Array}} flush ends it, the sound
   *   after the last sample taken as silence
   */
  function createResampler(fromRate, toRate = RATE) {
    if (!validRate(fromRate) || !validRate(toRate)) throw new Error('The microphone gave a rate Covort cannot use.');
    if (fromRate === toRate) return { push: samples => Float32Array.from(samples), flush: () => new Float32Array(0) };
    const ratio = fromRate / toRate, fc = CUT / Math.max(ratio, 1), half = ZEROS / (2 * fc), table = kernelTable(fc, half);
    let buf = new Float32Array(0), base = 0, made = 0, seen = 0, done = false;

    // One output sample at input position t; inputs past what was seen are silence.
    function sampleAt(t) {
      const lo = Math.floor(t - half) + 1, hi = Math.floor(t + half);
      let acc = 0, sum = 0;
      for (let k = lo; k <= hi; k++) {
        const d = Math.abs(t - k) * STEPS, i = Math.floor(d), w = table[i] + (table[i + 1] - table[i]) * (d - i);
        sum += w;
        if (k >= 0 && k < seen) acc += w * buf[k - base];
      }
      return sum ? acc / sum : 0;
    }

    // Every output whose inputs are all here (or, at the end, every one before the last input), then what is no
    // longer needed is let go.
    function emit(ending) {
      const out = [];
      for (let t = made * ratio; t < seen && (ending || Math.floor(t + half) < seen); t = made * ratio) {
        out.push(sampleAt(t));
        made += 1;
      }
      const drop = clamp(Math.floor(made * ratio - half) - base, 0, buf.length);
      buf = buf.subarray(drop).slice();
      base += drop;
      return Float32Array.from(out);
    }

    return {
      push(samples) {
        if (done || !samples || !samples.length) return new Float32Array(0);
        buf = joined(buf, Float32Array.from(samples));
        seen += samples.length;
        return emit(false);
      },
      flush() {
        if (done) return new Float32Array(0);
        done = true;
        return emit(true);
      },
    };
  }

  // ---------- parts and the limit ----------

  /**
   * Gathers 16 kHz samples into parts of partSamples, in order, and keeps no more than maxSamples in all.
   * @param {{partSamples?: number, maxSamples?: number}} [o] 110 seconds and 10 minutes by default
   * @returns {{add: (pcm: Int16Array) => {parts: Int16Array[], full: boolean}, finish: () => Int16Array|null,
   *   total: () => number}} add gives each part it filled and whether the limit is reached; finish gives the last part,
   *   or null when it holds nothing
   */
  function createParts(o = {}) {
    const size = Number.isSafeInteger(o.partSamples) && o.partSamples > 0 ? o.partSamples : PART_SAMPLES;
    const most = Number.isSafeInteger(o.maxSamples) && o.maxSamples > 0 ? o.maxSamples : MAX_SAMPLES;
    let current = new Int16Array(size), fill = 0, total = 0, finished = false;
    return {
      add(pcm) {
        const parts = [];
        const take = finished ? 0 : Math.min(pcm.length, most - total);
        for (let at = 0; at < take;) {
          const n = Math.min(size - fill, take - at);
          current.set(pcm.subarray(at, at + n), fill);
          fill += n; at += n;
          if (fill === size) { parts.push(current); current = new Int16Array(size); fill = 0; }
        }
        total += take;
        return { parts, full: total >= most };
      },
      finish() {
        if (finished || !fill) { finished = true; return null; }
        finished = true;
        return current.slice(0, fill);
      },
      total: () => total,
    };
  }

  // ---------- words, timer, level and sentences ----------

  /**
   * The box's words with new words put in at the cursor (or over the selection), a space added on either side only
   * where there is none, and where the cursor goes after them.
   * @param {string} value
   * @param {number} start
   * @param {number} end
   * @param {string} words
   * @returns {{value: string, caret: number}}
   */
  function insertWords(value, start, end, words) {
    const v = typeof value === 'string' ? value : '';
    const ok = n => Number.isSafeInteger(n) && n >= 0 && n <= v.length;
    const [s, e] = ok(start) && ok(end) && start <= end ? [start, end] : [v.length, v.length];
    const said = typeof words === 'string' ? words.trim() : '';
    if (!said) return { value: v, caret: e };
    const before = v.slice(0, s), after = v.slice(e);
    const lead = before && !/\s$/.test(before) ? ' ' : '', trail = after && !/^\s/.test(after) ? ' ' : '';
    const head = before + lead + said;
    return { value: head + trail + after, caret: head.length };
  }

  /**
   * A timer's words: minutes and whole seconds.
   * @param {number} ms
   * @returns {string} '0:07', '1:05', '10:00'
   */
  function clock(ms) {
    const s = Math.floor(Math.max(0, finite(ms, 0)) / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  /** The root mean square of a frame of samples. */
  function rms(samples) {
    if (!samples || !samples.length) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / samples.length);
  }

  /**
   * One frame's loudness as a level from 0 (a quiet room) to 1 (a raised voice), even in decibels.
   * @param {number} value the frame's RMS
   * @returns {number}
   */
  function levelOf(value) {
    const r = finite(value, 0);
    if (!(r > 0)) return 0;
    return clamp((20 * Math.log10(r) - FLOOR_DB) / (CEIL_DB - FLOOR_DB), 0, 1);
  }

  /**
   * The level after a frame of dt (in 60 fps frames): quickly up, slower down.
   * @param {number} prev
   * @param {number} target
   * @param {number} dt
   * @returns {number}
   */
  function follow(prev, target, dt) {
    const from = finite(prev, 0), to = finite(target, 0), frames = clamp(finite(dt, 1), 0, FRAME_TOP);
    return from + (to - from) * (1 - Math.pow(1 - (to > from ? RISE : FALL), frames));
  }

  const SAY_BY_NAME = Object.freeze({
    NotAllowedError: 'permission', SecurityError: 'permission', PermissionDeniedError: 'permission',
    NotFoundError: 'noMic', DevicesNotFoundError: 'noMic', OverconstrainedError: 'noMic',
    NotReadableError: 'micBusy', TrackStartError: 'micBusy', AbortError: 'micBusy',
  });

  /**
   * The sentence for a microphone that could not start, by the name of the browser's error.
   * @param {*} err
   * @returns {string}
   */
  function sayFor(err) {
    const name = err && typeof err.name === 'string' ? err.name : '';
    return WORDS[Object.hasOwn(SAY_BY_NAME, name) ? SAY_BY_NAME[name] : 'cannot'];
  }

  function boot() { /* the page side comes next */ }

  return Object.freeze({
    RATE, PART_SECONDS, MAX_SECONDS, PART_SAMPLES, MAX_SAMPLES, WORDS,
    wavHeader, encodeWav, toPcm16, createResampler, createParts, insertWords, clock, rms, levelOf, follow, sayFor, boot,
  });
}));
