// page-safe
// The page side of talking into a Covort window. createVoice knows who is talking into this window: the talk key (the
// word feed's listen until its end) opens the microphone only for that while, and a mouse hold meters the recording's
// own stream instead. Either way createMeter reads the loudness once per animation frame (Web Audio's AnalyserNode,
// RMS through lib/voice-level.js) and hands each step to the page, which pushes its water with it. Nothing is
// recorded or sent for this. A meter stops at the end, after 60 seconds, or when the window goes. pcmOf turns a mouse
// hold's recording into the 16 kHz mono PCM the transcribe door takes.
// In a page /x/voice-level.js loads first and this is window.AidinalVoiceMeter; Node loads it with require.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const fromPage = root && typeof root.AidinalVoiceLevel === 'object' ? root.AidinalVoiceLevel : null;
  const level = fromPage || (hasModule && typeof require === 'function' ? require('./voice-level.js') : null);
  if (!level) throw new Error('The voice meter needs /x/voice-level.js, so load it first.');
  const api = build(level, root);
  if (hasModule) module.exports = api;
  else root.AidinalVoiceMeter = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(VL, root) {
  'use strict';
  const MAX_MS = 60000;                 // a window is metered for at most a minute at a time
  const FFT = 1024;                     // samples per frame read: about 21 ms at 48 kHz
  const FRAME_MS = 1000 / 60;
  const RATE = 16000, MAX_SAMPLES = 45 * RATE, CHUNK = 16384;
  // The meter's own microphone is opened raw: Chromium's gain control would pull loud and quiet speech to one level, and
  // it may move the Windows input level of the microphone a dictation program is recording at the same time.
  const MIC = Object.freeze({ autoGainControl: false, echoCancellation: false, noiseSuppression: false });
  const noop = () => {};
  const call = (fn, ...args) => { try { fn(...args); } catch { /* a page that went away misses a step */ } };
  const stopTracks = s => { try { s.getTracks().forEach(t => t.stop()); } catch { /* already stopped */ } };

  // The browser's own parts, unless the caller gives its own (the tests do).
  function depsOf(o) {
    const g = root || {}, bound = name => (typeof g[name] === 'function' ? g[name].bind(g) : null);
    return {
      AudioContext: o.AudioContext || g.AudioContext,
      raf: o.raf || bound('requestAnimationFrame'),
      caf: o.caf || bound('cancelAnimationFrame') || noop,
      setTimer: o.setTimer || ((fn, ms) => setTimeout(fn, ms)),
      clearTimer: o.clearTimer || (t => clearTimeout(t)),
      open: o.open || (() => g.navigator.mediaDevices.getUserMedia({ audio: { ...MIC } })),
    };
  }

  /**
   * Meters one stream until it is stopped. onStep hears each frame's step from lib/voice-level.js, then once more with
   * done true and the drop set back; onEnd hears why it ended: end, limit (60 s) or failed.
   * @param {{stream?: object, settings?: () => {jiggle?: number, reduced?: boolean}, onStep?: Function, onEnd?: Function,
   *   rng?: () => number, maxMs?: number, noiseDb?: number}} opts stream is metered as given and left running; without it
   *   the microphone is opened raw (MIC) and stopped with the meter. noiseDb is the noise floor to start from.
   *   AudioContext, raf, caf, setTimer, clearTimer and open stand in for the browser's.
   * @returns {{ready: Promise<boolean>, stop: (why?: string) => void, running: () => boolean, noise: () => number}}
   *   noise is the noise floor it has learned, in dBFS, also after it stops
   */
  function createMeter(opts) {
    const o = opts || {}, d = depsOf(o), owned = !o.stream;
    const onStep = typeof o.onStep === 'function' ? o.onStep : noop, onEnd = typeof o.onEnd === 'function' ? o.onEnd : noop;
    const settings = typeof o.settings === 'function' ? o.settings : () => ({});
    const maxMs = o.maxMs > 0 ? o.maxMs : MAX_MS;
    let ended = false, stream = null, ctx = null, analyser = null, buf = null, frame = 0, timer = null, last = 0, state = VL.initial(o.noiseDb);

    function tick(t) {
      frame = 0;
      if (ended) return;
      analyser.getFloatTimeDomainData(buf);
      const dt = last ? (t - last) / FRAME_MS : 1, s = settings() || {};
      last = t;
      const out = VL.step(state, VL.rms(buf), { dt, jiggle: s.jiggle, reduced: s.reduced === true, rng: o.rng });
      state = out.state;
      call(onStep, out);
      frame = d.raf(tick);
    }

    function finish(why) {
      if (ended) return;
      ended = true;
      if (frame) d.caf(frame);
      if (timer !== null) d.clearTimer(timer);
      frame = 0; timer = null;
      if (ctx) ctx.close().catch(noop);
      if (owned && stream) stopTracks(stream);
      call(onStep, { state: VL.initial(), level: 0, push: null, scale: 1, done: true });
      call(onEnd, why);
    }

    async function begin() {
      try {
        stream = o.stream || await d.open();
        if (ended) { if (owned) stopTracks(stream); return false; }
        ctx = new d.AudioContext();
        analyser = ctx.createAnalyser();
        analyser.fftSize = FFT;
        ctx.createMediaStreamSource(stream).connect(analyser);   // to the analyser only: nothing is played or kept
        buf = new Float32Array(analyser.fftSize);
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume().catch(noop);
        timer = d.setTimer(() => finish('limit'), maxMs);
        frame = d.raf(tick);
        return true;
      } catch {
        finish('failed');
        return false;
      }
    }

    const ready = begin();
    return { ready, stop: (why = 'end') => finish(why), running: () => !ended, noise: () => state.noiseDb };
  }

  // A talk key's name as engines send it (LeftAlt, Right Alt, RightCtrl, CapsLock, F13) to the KeyboardEvent code of
  // that key. A combination such as Ctrl+F13 is its last key.
  const SIDES = Object.freeze({ alt: 'Alt', ctrl: 'Control', control: 'Control', shift: 'Shift', win: 'Meta', meta: 'Meta' });
  const squash = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  function codeOf(name) {
    const last = squash(String(name || '').split('+').pop());
    const sided = /^(left|right)(alt|ctrl|control|shift|win|meta)$/.exec(last);
    return sided ? squash(SIDES[sided[2]] + sided[1]) : last;
  }

  /**
   * Whether a key event is for the talk key named (or one of the names).
   * @param {{code?: string}|null} e
   * @param {string|string[]} names
   * @returns {boolean}
   */
  function keyMatches(e, names) {
    if (!e || typeof e.code !== 'string' || !e.code) return false;
    const code = squash(e.code);
    return [].concat(names).some(n => typeof n === 'string' && n.trim() !== '' && codeOf(n) === code);
  }

  /**
   * Who is talking into this window, and the one meter for it: key(true) opens the microphone while the talk key talks
   * into it, key(false) closes it; hold(stream) meters a mouse hold's recording instead, release() ends that. feed(p)
   * takes the word feed's listening event: {on: true} opens the microphone, {on: true, mic: false} (the talk key let
   * go) closes it while the listening look stays, {on: false} ends both. Letting go of the talk key in this window
   * closes the microphone too, so it never waits for the engine's full pass, cleanup and paste.
   * @param {object} opts createMeter's options without stream; win (the window whose pagehide ends it, and whose keyup
   *   of the talk key closes the microphone); talkKey () => the engine's talk key name(s), or '' when not known
   * @returns {{key: (on: boolean) => void, feed: (p: *) => boolean, hold: (stream: object) => void, release: () => void,
   *   end: () => void, active: () => string}} feed answers whether the listening look is on; active is key, hold or ''
   */
  function createVoice(opts) {
    const o = opts || {};
    let meter = null, kind = '', floors = {};
    // The noise floor each kind of talk learned, so the next talk of that kind starts from it, not from a quiet room. The
    // talk key's raw microphone and a hold's recording hear the room differently, so each keeps its own.
    const keep = (k, m) => { const n = m.noise(); if (Number.isFinite(n)) floors = { ...floors, [k]: n }; };
    function end() {
      const m = meter, k = kind;
      meter = null; kind = '';
      if (m) { keep(k, m); m.stop(); }
    }
    function start(k, stream) {
      end();
      const onEnd = why => { if (meter === m) { keep(k, m); meter = null; kind = ''; } if (typeof o.onEnd === 'function') call(o.onEnd, why); };
      const m = createMeter({ ...o, stream, noiseDb: floors[k], onEnd });
      meter = m; kind = k;
    }
    function key(on) { if (on === true) { if (!meter) start('key'); } else if (kind === 'key') end(); }
    const talkKey = () => { try { return typeof o.talkKey === 'function' ? o.talkKey() || '' : ''; } catch { return ''; } };
    const win = o.win || root;
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('pagehide', end);
      win.addEventListener('keyup', e => { if (kind === 'key' && keyMatches(e, talkKey())) end(); }, true);
    }
    return {
      key,
      feed(p) {
        const on = p === true || Boolean(p && p.on === true);
        key(on && !(p && p.mic === false));
        return on;
      },
      hold(stream) { if (stream) start('hold', stream); },
      release() { if (kind === 'hold') end(); },
      end,
      active: () => kind,
    };
  }

  // Sample i of a decoded recording, its channels averaged (the speakers' rule for mono), held to full scale.
  function monoAt(channels, i) {
    let sum = 0;
    for (const ch of channels) sum += ch[i];
    return Math.max(-1, Math.min(1, sum / channels.length));
  }

  /**
   * A recording as 16 kHz mono 16-bit little-endian PCM in base64, at most 45 seconds. An offline context decodes it
   * straight to 16 kHz: no audio device is opened and nothing is rendered, so letting go waits for neither.
   * @param {Blob} blob
   * @param {{OfflineAudioContext?: Function, btoa?: Function}} [deps] the browser's by default
   * @returns {Promise<string>}
   * @throws {Error} a sentence when the recording holds no sound
   */
  async function pcmOf(blob, deps) {
    const g = deps || root;
    const src = await new g.OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());
    const n = Math.min(MAX_SAMPLES, src.length);
    if (!(n > 0) || !(src.numberOfChannels > 0)) throw new Error('The recording held no sound. Hold again to talk.');
    const channels = Array.from({ length: src.numberOfChannels }, (_, c) => src.getChannelData(c));
    const pcm = new DataView(new ArrayBuffer(n * 2));
    for (let i = 0; i < n; i++) pcm.setInt16(i * 2, Math.round(monoAt(channels, i) * 32767), true);
    const bytes = new Uint8Array(pcm.buffer);
    let str = '';
    for (let i = 0; i < bytes.length; i += CHUNK) str += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    return g.btoa(str);
  }

  // Holding still anywhere in a bubble talks, except on a control: a press there is the control's own.
  const CONTROLS = 'button, a[href], input, textarea, select, label, [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="tab"], [contenteditable="true"]';

  /**
   * Whether a press on this element belongs to a control rather than to the bubble.
   * @param {Element|null} el
   * @returns {boolean}
   */
  function onControl(el) {
    return Boolean(el && typeof el.closest === 'function' && el.closest(CONTROLS));
  }

  return Object.freeze({ MAX_MS, MAX_SAMPLES, MIC, CONTROLS, createMeter, createVoice, keyMatches, pcmOf, onControl });
}));
