// page-safe
// What a key press in an orb does, decided from the shortcuts file and the dictation program's keys. An orb page asks
// decide() for every key event and does what it answers: action is what the page does ('swallow', 'toggle-view',
// 'send', 'copy', 'paste', 'native-paste', 'clear-box' or nothing), pass says whether xterm and Claude Code get the key,
// prevent whether the browser's own handling is stopped, and wait asks the page to call again with {type: 'settle'}
// after that many ms (a double tap waiting to be sure). The talk key and LocalFlow's masking key code 232 never reach
// Claude Code; plain Ctrl+T always does. Ctrl+V is left to the browser, so the page's paste event brings text or a
// picture. The double-tap rule is Brady's, ported from setup/pc/dictation-repaste.ahk (DotStep and DotConfirm).
// Pages load it from /x/orb-keys.js and find it at window.AidinalOrbKeys; Node loads it with require.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalOrbKeys = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const MASK_KEY_CODE = 232;               // 0xE8: LocalFlow sends it with the talk key, so letting go opens no menu
  const ENGINE_KEY = '{engine.talkKey}';
  const PLAIN_CTRL_T = 'Ctrl+T';
  const SETTLE_SLACK_MS = 30;              // DotConfirm checks SettleMs - 30, so a timer that fires a little early still counts
  const NEVER = -1e12;                     // a time long ago, and still a plain number in JSON
  const TIMINGS = Object.freeze({ fastMs: 70, holdMs: 160, comboQuietMs: 300, shotWaitMs: 300, tapMs: 300, settleMs: 250, quietMs: 500 });
  // The DOM codes of each key a dictation program can name, and the key a browser reports when an event has no code.
  const ENGINE_CODES = Object.freeze({
    LeftAlt: ['AltLeft'], RightAlt: ['AltRight'], Alt: ['AltLeft', 'AltRight'],
    LeftCtrl: ['ControlLeft'], RightCtrl: ['ControlRight'], Ctrl: ['ControlLeft', 'ControlRight'],
    LeftShift: ['ShiftLeft'], RightShift: ['ShiftRight'], LeftWin: ['MetaLeft'], RightWin: ['MetaRight'],
    CapsLock: ['CapsLock'], ScrollLock: ['ScrollLock'], Pause: ['Pause'],
  });
  const KEY_OF_CODE = Object.freeze({
    AltLeft: ['Alt'], AltRight: ['Alt', 'AltGraph'], ControlLeft: ['Control'], ControlRight: ['Control'], ShiftLeft: ['Shift'],
    ShiftRight: ['Shift'], MetaLeft: ['Meta', 'OS'], MetaRight: ['Meta', 'OS'], CapsLock: ['CapsLock'], ScrollLock: ['ScrollLock'], Pause: ['Pause'],
  });
  const F_KEY = /^F([1-9]|1[0-9]|2[0-4])$/;
  const MOD_NAMES = Object.freeze({ Ctrl: 'ctrl', Shift: 'shift', Alt: 'alt', Win: 'win' });
  const NAMED_KEYS = Object.freeze(['Enter', 'Insert', 'Tab', 'Escape', 'Space', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const ONE_CHAR = /^[A-Za-z0-9./,;'[\]\\=`-]$/;
  // The shortcuts file's actions for app keys, and what the page is told to do for each.
  const ACTIONS = Object.freeze({ 'orb.toggleView': 'toggle-view', 'orb.send': 'send', 'orb.copy': 'copy', 'orb.paste': 'native-paste',
    'orb.copyOrPaste': 'copy-or-paste', 'orb.clearBox': 'clear-box' });

  const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const answer = (action, pass, prevent, state, wait) => ({ action, pass, prevent, state, wait: wait || 0 });

  /** A key name as the shortcuts file writes it ('T', 'Enter', 'F13', '/'), or '' when it is not one. */
  function keyName(key) {
    if (typeof key !== 'string') return '';
    if (key.length === 1) return ONE_CHAR.test(key) ? key.toUpperCase() : '';
    return NAMED_KEYS.includes(key) || F_KEY.test(key) ? key : '';
  }

  /**
   * Reads 'Ctrl+Shift+T' into its modifiers and key, or null when it is not a key the file can name.
   * @param {string} text
   * @returns {{ctrl: boolean, shift: boolean, alt: boolean, win: boolean, key: string}|null}
   */
  function parseKey(text) {
    if (typeof text !== 'string' || !text || text.length > 40) return null;
    const parts = text.split('+');
    const key = keyName(parts.pop());
    const mods = { ctrl: false, shift: false, alt: false, win: false };
    for (const p of parts) {
      const m = MOD_NAMES[p];
      if (!m || mods[m]) return null;
      mods[m] = true;
    }
    return key ? { ...mods, key } : null;
  }

  /** The same key written back the way the file writes it, such as Ctrl+Shift+T. */
  function comboText(k) {
    return [k.ctrl && 'Ctrl', k.shift && 'Shift', k.alt && 'Alt', k.win && 'Win', k.key].filter(Boolean).join('+');
  }

  // A browser key event cut to what decide reads. t is the event's time in ms.
  function readEvent(ev) {
    const e = isObject(ev) ? ev : {};
    const str = v => (typeof v === 'string' ? v : '');
    const time = typeof e.t === 'number' && Number.isFinite(e.t) ? e.t : typeof e.timeStamp === 'number' ? e.timeStamp : 0;
    return { type: str(e.type), key: str(e.key), code: str(e.code), keyCode: typeof e.keyCode === 'number' ? e.keyCode : 0,
      ctrl: e.ctrlKey === true, shift: e.shiftKey === true, alt: e.altKey === true, win: e.metaKey === true,
      repeat: e.repeat === true, t: time, selected: e.selected === true, held: e.held === true };
  }

  /** The key event as the file writes keys, such as Ctrl+Shift+T, or '' for a key the file cannot name. */
  function comboOf(e) {
    const fromCode = /^Key([A-Z])$/.exec(e.code);
    const key = keyName(e.key === ' ' ? 'Space' : e.key) || (fromCode ? fromCode[1] : '');
    return key ? comboText({ ctrl: e.ctrl, shift: e.shift, alt: e.alt, win: e.win, key }) : '';
  }

  function isEngineKey(e, engineKey) {
    const names = (Array.isArray(engineKey) ? engineKey : [engineKey]).filter(n => typeof n === 'string' && n);
    return names.some(name => {
      const codes = ENGINE_CODES[name] || (F_KEY.test(name) ? [name] : []);
      if (e.code) return codes.includes(e.code);
      return codes.some(c => (KEY_OF_CODE[c] || [c]).includes(e.key));
    });
  }

  const shortcutsOf = file => (isObject(file) && Array.isArray(file.shortcuts) ? file.shortcuts : Array.isArray(file) ? file : []).filter(isObject);
  const timingsOf = file => ({ ...TIMINGS, ...(isObject(file) && isObject(file.timings) ? file.timings : {}) });
  const appKeys = (file, type) => shortcutsOf(file).filter(s => s.owner === 'app' && isObject(s.gesture) && s.gesture.type === type);

  // ---------- double taps, from dictation-repaste.ahk DotStep and DotConfirm ----------

  /** A fresh double-tap watch for one key, such as '/'. */
  function newDoubleState(target) {
    return { target: String(target || ''), run: 0, first: NEVER, last: NEVER };
  }

  /**
   * One step of a double-tap watch. key is the key that went down at time t, or {settle: true, held} when the page's
   * settle timer fired. A tap after a quiet moment starts a run, a second tap within tapMs arms it, and the settle check
   * fires only if no key came since, the key is not held, and settleMs (less 30) passed.
   * @returns {{state: object, armed: boolean, fire: boolean}}
   */
  function doubleStep(state, key, t, timings) {
    const s = isObject(state) ? state : newDoubleState('');
    const tm = { ...TIMINGS, ...(isObject(timings) ? timings : {}) };
    if (isObject(key) && key.settle) {
      const fire = s.run === 2 && key.held !== true && t - s.last >= tm.settleMs - SETTLE_SLACK_MS;
      return { state: { ...s, run: 0 }, armed: false, fire };
    }
    const quiet = t - s.last >= tm.quietMs;
    const base = { ...s, last: t };
    if (key !== s.target) return { state: { ...base, run: 0 }, armed: false, fire: false };
    if (s.run === 1 && t - s.first <= tm.tapMs) return { state: { ...base, run: 2 }, armed: true, fire: false };
    return { state: quiet ? { ...base, run: 1, first: t } : { ...base, run: 0 }, armed: false, fire: false };
  }

  // ---------- decide ----------

  /** A fresh state for decide: one double-tap watch per app double key, and the action waiting to settle. */
  function newState() {
    return { doubles: {}, armed: '' };
  }

  /** 'copy' when text is selected, else 'paste': the copy-or-paste rule. */
  function copyOrPaste(selected) {
    return selected === true ? 'copy' : 'paste';
  }

  // Watches every key that goes down for the app's double taps (such as '/' to clear the box).
  function watchDoubles(e, s, file) {
    const tm = timingsOf(file);
    let doubles = { ...s.doubles }, armed = '';
    for (const entry of appKeys(file, 'double')) {
      const target = keyName(entry.gesture.key);
      if (!target || entry.gesture.key === ENGINE_KEY) continue;
      const pressed = keyName(e.key) === target && !e.ctrl && !e.alt && !e.win ? target : e.key || '?';
      const r = doubleStep(doubles[target] || newDoubleState(target), pressed, e.t, tm);
      doubles = { ...doubles, [target]: r.state };
      if (r.armed) armed = entry.action;
    }
    return { state: { ...s, doubles, armed }, wait: armed ? tm.settleMs : 0 };
  }

  function settle(e, s, file) {
    const tm = timingsOf(file);
    const entry = appKeys(file, 'double').find(x => x.action === s.armed);
    const target = entry ? keyName(entry.gesture.key) : '';
    if (!target || !s.doubles[target]) return answer('', true, false, { ...s, armed: '' });
    const r = doubleStep(s.doubles[target], { settle: true, held: e.held }, e.t, tm);
    const state = { ...s, armed: '', doubles: { ...s.doubles, [target]: r.state } };
    return r.fire ? answer(ACTIONS[entry.action] || entry.action, false, false, state) : answer('', true, false, state);
  }

  function onPress(entry, e, view, s, wait) {
    const action = ACTIONS[entry.action] || entry.action;
    if (action === 'send') return view === 'plain' ? answer('send', false, true, s) : answer('', true, false, s, wait);
    if (action === 'copy') return e.selected ? answer('copy', false, true, s) : answer('', true, false, s, wait);
    if (action === 'native-paste') return answer('native-paste', false, false, s);
    if (action === 'copy-or-paste') return answer(copyOrPaste(e.selected), false, true, s);
    return answer(action, false, true, s);
  }

  /**
   * What the orb page does with one key event.
   * @param {object} keyEvent a browser KeyboardEvent, or {type: 'settle', t, held}; selected: text is selected; t: ms
   * @param {'plain'|'terminal'} view the orb's view
   * @param {object|null} state what the last answer gave, or null at first
   * @param {object} shortcuts the shortcuts file as loaded, {timings, shortcuts}
   * @param {string|string[]} engineKey the dictation program's talk key (and ask key), such as 'LeftAlt'
   * @returns {{action: string, pass: boolean, prevent: boolean, state: object, wait: number}}
   */
  function decide(keyEvent, view, state, shortcuts, engineKey) {
    const e = readEvent(keyEvent);
    const s = isObject(state) && isObject(state.doubles) ? state : newState();
    if (e.type === 'settle') return settle(e, s, shortcuts);
    if (e.keyCode === MASK_KEY_CODE || isEngineKey(e, engineKey)) return answer('swallow', false, true, s);
    if (e.type !== 'keydown') return answer('', true, false, s);
    const watched = e.repeat ? { state: s, wait: 0 } : watchDoubles(e, s, shortcuts);
    const combo = comboOf(e);
    if (!combo || combo === PLAIN_CTRL_T) return answer('', true, false, watched.state, watched.wait);
    const entry = appKeys(shortcuts, 'press').find(x => {
      const k = parseKey(x.gesture.key);
      return k && comboText(k) === combo;
    });
    if (entry) return onPress(entry, e, view, watched.state, watched.wait);
    return answer('', true, false, watched.state, watched.wait);
  }

  return Object.freeze({ decide, parseKey, comboText, keyName, doubleStep, newDoubleState, newState, copyOrPaste,
    ENGINE_CODES, ENGINE_KEY, MASK_KEY_CODE, TIMINGS, ACTIONS });
}));
