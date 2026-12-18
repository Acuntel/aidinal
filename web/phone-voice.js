// The microphone in the phone's message boxes (TB decision 4). Every box marked data-voice, on the page now or added
// later, gets a mic button before its data-send button. A tap asks for the microphone once (getUserMedia, only from the
// tap, with the AudioContext resumed in it, as an iPhone needs), records, and shows a live level and a timer in the box
// with Stop and Cancel. Stop: the box says "Writing it down." and the words go in at the cursor, not sent, so they can
// be fixed first. The device's rate (usually 48 kHz) is resampled here to 16 kHz mono 16-bit PCM WAV, split at 110
// seconds into parts posted in order to /api/phone/voice (lib/phone-voice.js), at most 10 minutes in all. The tracks are
// stopped when it ends, so the phone's microphone light goes off, and a page that is hidden stops the recording and
// writes down what it heard. Nothing is kept on the device once the words are in. Under reduced motion the level holds
// still between slow steps. The sound is taken on the audio thread by an AudioWorklet, so a busy page (the water drops,
// a terminal) drops none of it; the worklet's module is this same file, as the page's CSP takes scripts from itself
// only. A browser without AudioWorklet (an iPhone before iOS 14.5) uses a script processor instead.
// In a page this is window.AidinalPhoneVoice and boots itself; loaded as an AudioWorklet module it registers its
// processor and nothing else; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const api = build(root);
  if (hasModule) module.exports = api;
  if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor === 'function') { api.registerWorklet(registerProcessor, AudioWorkletProcessor); return; }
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

  /** The 44-byte header of a WAV of this many bytes (whole samples) of 16 kHz mono 16-bit PCM. @param {number} bytes @returns {Uint8Array} */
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

  /** A whole WAV file: the header, then each sample little-endian. @param {Int16Array} pcm @returns {Uint8Array} */
  function encodeWav(pcm) {
    const out = new Uint8Array(HEADER_BYTES + pcm.length * 2);
    out.set(wavHeader(pcm.length * 2), 0);
    const view = new DataView(out.buffer);
    for (let i = 0; i < pcm.length; i++) view.setInt16(HEADER_BYTES + i * 2, pcm[i], true);
    return out;
  }

  /** Samples from -1 to 1 as 16-bit ones, held to full scale and rounded; not a number is silence. @param {ArrayLike<number>} samples @returns {Int16Array} */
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

  /** A timer's words, minutes and whole seconds: '0:07', '10:00'. @param {number} ms @returns {string} */
  function clock(ms) {
    const s = Math.floor(Math.max(0, finite(ms, 0)) / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  /** The root mean square of a frame of samples. @param {ArrayLike<number>} samples @returns {number} */
  function rms(samples) {
    if (!samples || !samples.length) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / samples.length);
  }

  /** A frame's RMS as a level from 0 (a quiet room) to 1 (a raised voice), even in decibels. @param {number} value @returns {number} */
  function levelOf(value) {
    const r = finite(value, 0);
    if (!(r > 0)) return 0;
    return clamp((20 * Math.log10(r) - FLOOR_DB) / (CEIL_DB - FLOOR_DB), 0, 1);
  }

  /** The level after a frame of dt 60 fps frames: quickly up, slower down. @param {number} prev @param {number} target @param {number} dt @returns {number} */
  function follow(prev, target, dt) {
    const from = finite(prev, 0), to = finite(target, 0), frames = clamp(finite(dt, 1), 0, FRAME_TOP);
    return from + (to - from) * (1 - Math.pow(1 - (to > from ? RISE : FALL), frames));
  }

  const SAY_BY_NAME = Object.freeze({
    NotAllowedError: 'permission', SecurityError: 'permission', PermissionDeniedError: 'permission',
    NotFoundError: 'noMic', DevicesNotFoundError: 'noMic', OverconstrainedError: 'noMic',
    NotReadableError: 'micBusy', TrackStartError: 'micBusy', AbortError: 'micBusy',
  });

  /** The sentence for a microphone that could not start, by the name of the browser's error. @param {*} err @returns {string} */
  function sayFor(err) {
    const name = err && typeof err.name === 'string' ? err.name : '';
    return WORDS[Object.hasOwn(SAY_BY_NAME, name) ? SAY_BY_NAME[name] : 'cannot'];
  }

  // ---------- the page ----------

  const BOX = '[data-voice]';
  const ROUTE = '/api/phone/voice';
  const PAGE_HEADERS = Object.freeze({ 'x-aidinal-page': 'reloads-itself' });   // lib/phone-view.js PAGE_HEADERS
  // The phone's own voice processing on: it is what its dictation hears, and it keeps the room's noise down.
  const AUDIO = Object.freeze({ channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  const MODULE_URL = '/web/phone-voice.js';      // this file, as the phone listener serves it, loaded as the worklet
  const WORKLET = 'covort-voice';
  const WORKLET_FRAMES = 2048;                   // the worklet hands the sound over in pieces of about 43 ms at 48 kHz
  const FLUSH_MS = 600;                          // how long Stop waits for the worklet's last piece
  const FIRST_SOUND_MS = 4000;                   // an open microphone that gives no sound by then could not start
  const PROCESS_FRAMES = 4096;                   // without a worklet, the sound arrives in pieces of about 85 ms
  // The level row: a bar every 70 ms, each as tall as the level then, curved so a normal voice is not always at the top.
  const BARS = 28, BAR_MS = 70, STILL_MS = 300, BAR_FLOOR = 0.08, BAR_CURVE = 1.6, FRAME_MS = 1000 / 60;
  const MIN_SAMPLES = Math.round(0.3 * RATE);   // Stop tapped at once holds no words, so nothing is sent
  const PART_LIMIT_MS = 4 * 60 * 1000;           // the computer's warm door, then its slower start, for one part
  const LIMIT_GRACE_MS = 2000;                   // the clock's own stop, should the sound ever stall before 10 minutes
  const RETRY_STATUS = Object.freeze([429, 502, 503, 504]);
  const WAIT_TOP_S = 10, WAIT_TRIES = 30;       // a part told to wait its turn goes again by itself, for about a minute
  const REDUCED = '(prefers-reduced-motion: reduce)';
  const OWN = '.voice-pill, .voice-note';
  const ICON = Object.freeze({
    mic: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="2.6" width="6" height="9.8" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/>'
      + '<path d="M4.7 9.4a5.3 5.3 0 0 0 10.6 0M10 14.8v2.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    stop: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><rect x="5.6" y="5.6" width="8.8" height="8.8" rx="2.2" fill="currentColor"/></svg>',
    cancel: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.2 6.2l7.6 7.6M13.8 6.2l-7.6 7.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  });

  const isBox = el => Boolean(el) && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(?:text|search|)$/i.test(el.getAttribute('type') || '')));
  const quietly = fn => { try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* already gone */ } };
  const stopTracks = stream => quietly(() => stream.getTracks().forEach(t => t.stop()));
  const without = (map, key) => new Map([...map].filter(([k]) => k !== key));
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

  function make(doc, tag, cls, attrs = {}) {
    const el = doc.createElement(tag);
    el.className = cls;
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
  }
  function button(doc, cls, label, icon) {
    const b = make(doc, 'button', cls, { type: 'button', 'aria-label': label });
    b.innerHTML = icon;
    return b;
  }

  // Where a recording's words go: the box by its id and the orb it texts, so the same box drawn again is the same box.
  function keyOf(st, box) {
    const orb = box.closest('[data-orb]');
    const named = [box.id, orb ? orb.getAttribute('data-orb') : '', box.getAttribute('data-voice') || ''].join('|');
    if (named !== '||') return named;
    if (!st.keys.has(box)) { st.seq += 1; st.keys.set(box, `voice-${st.seq}`); }
    return st.keys.get(box);
  }

  // The mic before the box's send button (or just after the box), Stop beside it, the recording's pill in the box's
  // place, and the line under the box.
  function makeUi(st, box) {
    const doc = st.doc, scope = box.closest('form') || box.parentElement, send = scope.querySelector('[data-send]');
    const ui = {
      key: keyOf(st, box), box, scope, send,
      mic: button(doc, 'voice-mic', WORDS.mic, ICON.mic), stop: button(doc, 'voice-stop', WORDS.stop, ICON.stop),
      pill: make(doc, 'div', 'voice-pill'), cancel: button(doc, 'voice-cancel', WORDS.cancel, ICON.cancel),
      status: make(doc, 'span', 'voice-status vh', { role: 'status' }), dot: make(doc, 'i', 'voice-dot', { 'aria-hidden': 'true' }),
      meter: make(doc, 'span', 'voice-meter', { 'aria-hidden': 'true' }), time: make(doc, 'span', 'voice-time num', { 'aria-hidden': 'true' }),
      writing: make(doc, 'span', 'voice-writing', { 'aria-hidden': 'true' }),
      note: make(doc, 'p', 'voice-note', { role: 'status' }), noteText: make(doc, 'span', 'voice-note-text'), retry: make(doc, 'button', 'voice-retry', { type: 'button' }),
    };
    ui.bars = Array.from({ length: BARS }, () => make(doc, 'i', 'voice-bar'));
    ui.meter.append(...ui.bars);
    ui.writing.textContent = WORDS.writing;
    ui.retry.textContent = WORDS.tryAgain;
    ui.pill.append(ui.cancel, ui.status, ui.dot, ui.meter, ui.time, ui.writing);
    ui.note.append(ui.noteText, ui.retry);
    [ui.stop, ui.pill, ui.note].forEach(el => { el.hidden = true; });
    if (send) send.before(ui.mic, ui.stop); else box.after(ui.mic, ui.stop);
    box.before(ui.pill);
    if (scope.parentNode) scope.after(ui.note);
    ui.mic.addEventListener('click', () => start(st, ui));
    ui.stop.addEventListener('click', () => endRecording(st, st.session));
    ui.cancel.addEventListener('click', () => cancel(st));
    ui.retry.addEventListener('click', () => retry(st, ui.key));
    return ui;
  }

  function uiFor(st, box) {
    const had = st.wired.get(box);
    if (had && had.mic.isConnected && had.pill.isConnected) {
      if (!had.note.isConnected && had.scope.parentNode) had.scope.after(had.note);
      return had;
    }
    if (had) [had.mic, had.stop, had.pill, had.note].forEach(el => el.remove());
    const ui = makeUi(st, box);
    st.wired.set(box, ui);
    return ui;
  }

  // Every data-voice box on the page now has its mic; a recording follows its box when the box is drawn again, and
  // stops when its box is gone; words that waited for a box go in once it is back.
  function scan(st) {
    if (!st.able) return;
    const before = st.uis;
    st.uis = [...st.doc.querySelectorAll(BOX)].filter(isBox).map(box => uiFor(st, box));
    before.filter(u => !st.uis.includes(u) && u.note.isConnected).forEach(u => u.note.remove());
    const s = st.session;
    const now = s ? st.uis.find(u => u.key === s.key) : null;
    if (s && now) s.ui = now;
    if (s && !now && s.phase === 'starting') { cancel(st); return; }
    if (s && !now && s.phase === 'recording') endRecording(st, s);
    st.uis.filter(u => st.waiting.has(u.key)).forEach(u => { put(st, u, st.waiting.get(u.key)); st.waiting = without(st.waiting, u.key); });
    render(st);
  }

  // ---------- what each box shows ----------

  function show(st, ui, phase) {
    const on = phase !== 'idle', live = phase === 'starting' || phase === 'recording';
    const send = ui.send && ui.send.isConnected ? ui.send : ui.scope.querySelector('[data-send]');
    ui.pill.hidden = !on;
    ui.pill.setAttribute('data-phase', phase);
    ui.box.classList.toggle('voice-away', on);
    ui.mic.hidden = on;
    ui.stop.hidden = !live;
    if (ui.stop.disabled !== (phase === 'starting')) ui.stop.disabled = phase === 'starting';
    if (send) { send.classList.toggle('voice-away', live); send.classList.toggle('voice-hold', phase === 'writing'); }
    [ui.dot, ui.meter, ui.time].forEach(el => { el.hidden = !live; });
    ui.writing.hidden = phase !== 'writing';
    setText(ui.status, live ? WORDS.recording : phase === 'writing' ? WORDS.writing : '');
  }

  function render(st) {
    const s = st.session;
    st.uis.forEach(ui => {
      const phase = s && s.key === ui.key ? s.phase : 'idle';
      show(st, ui, phase);
      if (phase === 'starting' || phase === 'recording') {
        setText(ui.time, clock(phase === 'recording' ? st.now() - s.startedAt : 0));
        drawBars(ui, s.bars);
      }
      const off = Boolean(ui.box.disabled || ui.box.readOnly || (s && s.key !== ui.key));
      if (ui.mic.disabled !== off) ui.mic.disabled = off;
      const n = st.notes.get(ui.key);
      ui.note.hidden = !n || phase !== 'idle';
      setText(ui.noteText, n ? n.text : '');
      ui.note.setAttribute('role', n && n.alert ? 'alert' : 'status');
      ui.retry.hidden = !(n && n.retry);
    });
  }

  function drawBars(ui, levels) {
    const pad = BARS - levels.length;
    ui.bars.forEach((b, i) => { b.style.transform = `scaleY(${(BAR_FLOOR + (1 - BAR_FLOOR) * Math.pow(i < pad ? 0 : levels[i - pad], BAR_CURVE)).toFixed(3)})`; });
  }

  // Each frame while it records: the level follows the sound, a new bar every 70 ms (under reduced motion the whole
  // row at one level, every 300 ms), and the timer.
  function frame(st, s) {
    const t = st.now(), dt = s.lastFrame ? (t - s.lastFrame) / FRAME_MS : 1;
    s.lastFrame = t;
    s.level = follow(s.level, s.target, dt);
    const still = st.reduced();
    if (t - s.lastBar >= (still ? STILL_MS : BAR_MS)) {
      s.lastBar = t;
      s.bars = still ? new Array(BARS).fill(s.level) : [...s.bars.slice(1 - BARS), s.level];
      drawBars(s.ui, s.bars);
    }
    setText(s.ui.time, clock(t - s.startedAt));
    if (t - s.startedAt > MAX_SECONDS * 1000 + LIMIT_GRACE_MS) { s.limit = true; endRecording(st, s); }
  }

  function loop(st) {
    if (st.raf || !st.raf$) return;
    const step = () => {
      st.raf = 0;
      const s = st.session;
      if (!s || s.phase !== 'recording') return;
      frame(st, s);
      if (st.session === s && s.phase === 'recording') st.raf = st.raf$(step);
    };
    st.raf = st.raf$(step);
  }

  // ---------- recording ----------

  // A tap: the AudioContext made and resumed in the tap itself, then the microphone asked for, as an iPhone needs.
  function start(st, ui) {
    if (st.session || ui.mic.disabled) return;
    st.notes = without(st.notes, ui.key);
    st.held = null;
    let ctx = null;
    try { ctx = new st.AC(); } catch { say(st, ui.key, { text: WORDS.cannot, alert: true }); return; }
    quietly(() => ctx.resume());
    const s = {
      key: ui.key, ui, phase: 'starting', ctx, stream: null, nodes: [], proc: null, port: null, resampler: null, parts: createParts(),
      pcm: [], texts: [], chain: Promise.resolve(), aborter: new st.AbortController(), failed: null, dropped: false, released: false,
      captured: false, flushTimer: 0, startedAt: st.now(), lastFrame: 0, lastBar: -Infinity, level: 0, target: 0, bars: [], limit: false,
      worklet: loadWorklet(st, ctx),
    };
    st.session = s;
    render(st);
    let asked;
    try { asked = st.getUserMedia({ audio: { ...AUDIO } }); } catch (e) { asked = Promise.reject(e); }
    Promise.resolve(asked).then(stream => open(st, s, stream), err => { if (st.session === s) end(st, s, { text: sayFor(err), alert: true }); });
  }

  // The worklet's module, asked for in the tap: true once it is loaded, false where there is none or it failed.
  function loadWorklet(st, ctx) {
    if (!ctx.audioWorklet || typeof ctx.audioWorklet.addModule !== 'function' || typeof st.Worklet !== 'function') return Promise.resolve(false);
    try { return Promise.resolve(ctx.audioWorklet.addModule(MODULE_URL)).then(() => true, () => false); } catch { return Promise.resolve(false); }
  }

  // The node that takes the sound: the worklet (its pieces come as messages, then done once told to stop), or the
  // script processor. Either is connected to the speakers with a silent output, as it runs only while connected.
  function sinkOf(st, s, worklet) {
    if (worklet) {
      const node = new st.Worklet(s.ctx, WORKLET, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1,
        channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      node.port.onmessage = e => { if (e.data === 'done') captured(st, s); else if (e.data && typeof e.data.length === 'number') heard(st, s, e.data); };
      s.port = node.port;
      return node;
    }
    const proc = s.ctx.createScriptProcessor(PROCESS_FRAMES, 1, 1);
    proc.onaudioprocess = e => heard(st, s, e.inputBuffer.getChannelData(0));
    s.proc = proc;
    return proc;
  }

  async function open(st, s, stream) {
    if (st.session !== s) { stopTracks(stream); return; }
    s.stream = stream;
    const worklet = await s.worklet;
    if (st.session !== s) return;   // cancelled while the worklet loaded: the stream was let go then
    try {
      quietly(() => s.ctx.resume());
      s.resampler = createResampler(s.ctx.sampleRate, RATE);
      const source = s.ctx.createMediaStreamSource(stream), sink = sinkOf(st, s, worklet);
      source.connect(sink);
      sink.connect(s.ctx.destination);
      s.nodes = [source, sink];
    } catch {
      end(st, s, { text: WORDS.cannot, alert: true });
      return;
    }
    quietly(() => stream.getTracks().forEach(t => t.addEventListener('ended', () => endRecording(st, s))));
    s.flushTimer = st.setTimer(() => { if (st.session === s && s.phase === 'starting') end(st, s, { text: WORDS.cannot, alert: true }); }, FIRST_SOUND_MS);
  }

  // It records from the first sound that arrives, not from the moment the nodes were joined: the audio device can take
  // a moment to start, and the timer and Stop must not say it records before it does.
  function begin(st, s) {
    quietly(() => st.clearTimer(s.flushTimer));
    Object.assign(s, { phase: 'recording', startedAt: st.now(), flushTimer: 0 });
    render(st);
    loop(st);
  }

  function heard(st, s, samples) {
    if (st.session !== s || s.captured || s.dropped || !s.resampler) return;
    if (s.phase === 'starting') begin(st, s);
    s.target = levelOf(rms(samples));
    const got = s.parts.add(toPcm16(s.resampler.push(samples)));
    got.parts.forEach(pcm => queue(st, s, pcm));
    if (got.full) { s.limit = true; endRecording(st, s); }
  }

  // Stop (or a hidden page, a microphone that ended, the 10 minutes): the microphone let go at once, so its light goes
  // off; the worklet hands over the piece it holds (or a moment passes), then the last part is sent.
  function endRecording(st, s) {
    if (!s || st.session !== s) return;
    if (s.phase === 'starting') { cancel(st); return; }
    if (s.phase !== 'recording') return;
    s.phase = 'writing';
    if (s.stream) stopTracks(s.stream);
    render(st);
    if (!s.port) { captured(st, s); return; }
    quietly(() => s.port.postMessage('stop'));
    s.flushTimer = st.setTimer(() => captured(st, s), FLUSH_MS);
  }

  function captured(st, s) {
    if (st.session !== s || s.dropped || s.captured) return;
    s.captured = true;
    release(st, s);
    s.parts.add(toPcm16(s.resampler.flush())).parts.forEach(pcm => queue(st, s, pcm));
    const last = s.parts.finish();
    if (s.parts.total() < MIN_SAMPLES) { end(st, s, { text: WORDS.noWords }); return; }
    if (last) queue(st, s, last);
    render(st);
    s.chain.then(() => written(st, s));
  }

  function release(st, s) {
    if (s.released) return;
    s.released = true;
    if (s.flushTimer) quietly(() => st.clearTimer(s.flushTimer));
    if (s.port) s.port.onmessage = null;
    if (s.proc) s.proc.onaudioprocess = null;
    s.nodes.forEach(n => quietly(() => n.disconnect()));
    if (s.stream) stopTracks(s.stream);
    if (s.ctx && s.ctx.state !== 'closed') quietly(() => s.ctx.close());
    if (st.raf) { quietly(() => st.caf(st.raf)); st.raf = 0; }
  }

  function cancel(st) {
    const s = st.session;
    if (!s) return;
    s.dropped = true;
    quietly(() => s.aborter.abort());
    end(st, s, null);
  }

  // The recording is over: the line under the box says why when it must, and the words go in.
  // The box shows again before its words go in, so a box that grows (web/grow.js) is laid out when it hears them.
  function end(st, s, note, words = '') {
    release(st, s);
    st.session = null;
    if (note) say(st, s.key, note);
    render(st);
    if (words) deliver(st, s.key, words);
  }

  function say(st, key, note) {
    st.notes = new Map([...st.notes, [key, note]]);
    render(st);
  }

  // ---------- writing it down ----------

  function queue(st, s, pcm) {
    const i = s.pcm.length;
    s.pcm = [...s.pcm, pcm];
    s.chain = s.chain.then(() => postAt(st, s, i)).catch(broke(s));
  }

  // A part that could not even be posted is a failure the person can see, never a recording stuck on Writing it down.
  const broke = s => () => { if (!s.failed) s.failed = { ok: false, error: WORDS.failed, retry: false }; };
  const pause = (st, ms) => new Promise(resolve => { st.setTimer(resolve, ms); });

  async function postAt(st, s, i) {
    if (s.failed || s.dropped || s.texts[i] !== undefined) return;
    let r = await postPart(st, encodeWav(s.pcm[i]), s.aborter.signal);
    for (let tries = 1; !r.ok && r.wait && tries < WAIT_TRIES && !s.dropped; tries += 1) {
      await pause(st, r.wait);
      if (s.dropped) return;
      r = await postPart(st, encodeWav(s.pcm[i]), s.aborter.signal);
    }
    if (s.dropped) return;
    if (!r.ok) { s.failed = r; return; }
    const texts = s.texts.slice();
    texts[i] = r.text;
    s.texts = texts;
  }

  /**
   * Posts one part and reads the answer: {ok, text}, or {ok: false, error, retry, wait} with the computer's own
   * sentence, wait being how long it said to wait (Retry-After) before the same part goes again, or 0.
   * @param {object} st
   * @param {Uint8Array} wav
   * @param {AbortSignal} signal
   * @returns {Promise<{ok: boolean, text?: string, error?: string, retry?: boolean, wait?: number}>}
   */
  async function postPart(st, wav, signal) {
    const ctrl = new st.AbortController();
    const quit = () => ctrl.abort();
    const timer = st.setTimer(quit, PART_LIMIT_MS);
    if (signal.aborted) quit(); else signal.addEventListener('abort', quit);
    try {
      const res = await st.fetch(ROUTE, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'audio/wav', ...PAGE_HEADERS }, body: wav, signal: ctrl.signal });
      const json = await Promise.resolve(res.json()).catch(() => null);
      if (res.status === 200 && json && typeof json.text === 'string') return { ok: true, text: json.text };
      const error = json && typeof json.error === 'string' && json.error.trim() ? json.error.trim() : res.status === 503 ? WORDS.speechDown : WORDS.failed;
      const after = res.status === 429 && res.headers && typeof res.headers.get === 'function' ? Number(res.headers.get('retry-after')) : 0;
      return { ok: false, error, retry: RETRY_STATUS.includes(res.status), wait: after > 0 ? Math.min(after, WAIT_TOP_S) * 1000 : 0 };
    } catch {
      return { ok: false, error: WORDS.offline, retry: true };
    } finally {
      st.clearTimer(timer);
      signal.removeEventListener('abort', quit);
    }
  }

  function written(st, s) {
    if (st.session !== s || s.dropped) return;
    if (s.failed) {
      if (s.failed.retry) st.held = s;
      end(st, s, { text: s.failed.error, alert: true, retry: s.failed.retry });
      return;
    }
    const words = s.texts.filter(w => typeof w === 'string' && w.trim()).map(w => w.trim()).join(' ');
    if (!words) { end(st, s, { text: WORDS.noWords }); return; }
    end(st, s, s.limit ? { text: WORDS.limit } : null, words);
  }

  // Try again: the parts the computer has not written down go again, in order.
  function retry(st, key) {
    const s = st.held;
    if (!s || s.key !== key || st.session) return;
    st.held = null;
    st.notes = without(st.notes, key);
    Object.assign(s, { failed: null, dropped: false, phase: 'writing', aborter: new st.AbortController(), chain: Promise.resolve() });
    st.session = s;
    s.pcm.forEach((pcm, i) => { if (s.texts[i] === undefined) s.chain = s.chain.then(() => postAt(st, s, i)).catch(broke(s)); });
    render(st);
    s.chain.then(() => written(st, s));
  }

  // The words go in at the box's cursor, and the box hears it as typing (so it grows); a box that is gone gets them
  // when it is back.
  function deliver(st, key, words) {
    const ui = st.uis.find(u => u.key === key && u.box.isConnected);
    if (ui) put(st, ui, words); else st.waiting = new Map([...st.waiting, [key, words]]);
  }

  function put(st, ui, words) {
    const box = ui.box;
    const next = insertWords(box.value, box.selectionStart, box.selectionEnd, words);
    box.value = next.value;
    quietly(() => box.setSelectionRange(next.caret, next.caret));
    quietly(() => box.dispatchEvent(new st.Event('input', { bubbles: true })));
  }

  // A page that is hidden mid-recording stops it, and what it heard is written down.
  function hide(st) {
    const s = st.session;
    if (s && s.phase === 'starting') cancel(st);
    else if (s && s.phase === 'recording') endRecording(st, s);
  }

  function depsOf(win, doc) {
    const md = win.navigator && win.navigator.mediaDevices;
    const AC = win.AudioContext || win.webkitAudioContext;
    const able = win.isSecureContext !== false && Boolean(md && typeof md.getUserMedia === 'function') && typeof AC === 'function';
    return {
      win, doc, able, AC, getUserMedia: constraints => md.getUserMedia(constraints), fetch: (url, init) => win.fetch(url, init),
      AbortController: win.AbortController || root.AbortController, Event: win.Event || root.Event, Worklet: win.AudioWorkletNode,
      setTimer: (fn, ms) => win.setTimeout(fn, ms), clearTimer: id => win.clearTimeout(id),
      raf$: typeof win.requestAnimationFrame === 'function' ? fn => win.requestAnimationFrame(fn) : null, caf: id => win.cancelAnimationFrame(id),
      now: () => (win.performance && typeof win.performance.now === 'function' ? win.performance.now() : Date.now()),
      reduced: () => { try { return Boolean(typeof win.matchMedia === 'function' && win.matchMedia(REDUCED).matches); } catch { return false; } },
    };
  }

  /**
   * The microphone for a page's data-voice boxes. scan adds what is missing; watch scans again whenever the page
   * changes; busy says whether a recording is on, being written down, or its words wait for their box.
   * @param {{win: Window, doc?: Document}} o
   * @returns {{scan: () => void, watch: () => void, busy: () => boolean, destroy: () => void}}
   */
  function createVoice(o) {
    const win = o && o.win, doc = (o && o.doc) || (win && win.document);
    if (!win || !doc) throw new Error('The microphone needs a page to draw in.');
    const st = { ...depsOf(win, doc), wired: new WeakMap(), keys: new WeakMap(), seq: 0, uis: [], session: null, notes: new Map(),
      held: null, waiting: new Map(), raf: 0, observer: null };
    const onVisibility = () => { if (doc.hidden) hide(st); };
    const onHide = () => hide(st);
    doc.addEventListener('visibilitychange', onVisibility);
    win.addEventListener('pagehide', onHide);
    return {
      scan: () => scan(st),
      watch() {
        if (st.observer || typeof win.MutationObserver !== 'function') { scan(st); return; }
        let queued = false;
        const mine = r => r.target && typeof r.target.closest === 'function' && r.target.closest(OWN);
        st.observer = new win.MutationObserver(records => {
          if (queued || records.every(mine)) return;
          queued = true;
          Promise.resolve().then(() => { queued = false; scan(st); });
        });
        st.observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'readonly', 'data-voice'] });
        scan(st);
      },
      busy: () => Boolean(st.session) || st.waiting.size > 0,   // words waiting for their box are held too
      destroy() {
        cancel(st);
        if (st.observer) st.observer.disconnect();
        st.observer = null;
        quietly(() => doc.removeEventListener('visibilitychange', onVisibility));
        quietly(() => win.removeEventListener('pagehide', onHide));
      },
    };
  }

  /**
   * Registers the worklet's processor (in an AudioWorkletGlobalScope, with its own registerProcessor and base class): it
   * hands the sound over in pieces of WORKLET_FRAMES, and when told stop, the piece it holds and then done.
   * @param {(name: string, ctor: Function) => void} register
   * @param {Function} Base AudioWorkletProcessor
   */
  function registerWorklet(register, Base) {
    register(WORKLET, class VoiceTaker extends Base {
      constructor() {
        super();
        this.piece = new Float32Array(WORKLET_FRAMES);
        this.held = 0;
        this.on = true;
        this.port.onmessage = e => { if (e.data === 'stop') { this.hand(); this.on = false; this.port.postMessage('done'); } };
      }
      hand() {
        if (this.held) this.port.postMessage(this.piece.slice(0, this.held));
        this.held = 0;
      }
      process(inputs) {
        const ch = this.on && inputs[0] && inputs[0][0];
        for (let i = 0; ch && i < ch.length; i++) {
          this.piece[this.held] = ch[i];
          this.held += 1;
          if (this.held === WORKLET_FRAMES) this.hand();
        }
        return this.on;
      }
    });
  }

  let booted = null;

  /**
   * Starts the microphone on a page, once: every data-voice box gets its mic, now and as boxes are drawn.
   * @param {Window} win
   * @returns {object|null}
   */
  function boot(win) {
    if (booted) return booted;
    try { booted = createVoice({ win, doc: win.document }); booted.watch(); } catch { booted = null; }
    return booted;
  }

  /** Whether a recording on this page is on or being written down, so a reload for a new shell waits for it. */
  const busy = () => Boolean(booted && booted.busy());

  return Object.freeze({
    RATE, PART_SECONDS, MAX_SECONDS, PART_SAMPLES, MAX_SAMPLES, WORDS,
    wavHeader, encodeWav, toPcm16, createResampler, createParts, insertWords, clock, rms, levelOf, follow, sayFor,
    createVoice, boot, busy, registerWorklet,
  });
}));
