'use strict';
// Computer use's keyboard words: the key tool's text ("ctrl+shift+t", "return", "win") read as one Windows virtual key
// with the modifiers held for it, and typed text split into the steps the input helper sends. Ported from the "command"
// tools of LocalFlow for Mac (KeyCombo.swift, TypingChunks.swift) for Windows: key codes are the US layout's positions,
// as the Mac's are, and typed text goes as Unicode, so it is right on any layout. Pure functions of data.

const MAX_UNITS = 20;                       // UTF-16 units in one run of typed text, as the Mac sends them

/** Virtual-key codes for the named keys (winuser.h). */
const VK = Object.freeze({
  backspace: 0x08, tab: 0x09, return: 0x0D, shift: 0x10, ctrl: 0x11, alt: 0x12, pause: 0x13, capslock: 0x14,
  escape: 0x1B, space: 0x20, pageup: 0x21, pagedown: 0x22, end: 0x23, home: 0x24, left: 0x25, up: 0x26, right: 0x27,
  down: 0x28, printscreen: 0x2C, insert: 0x2D, delete: 0x2E, win: 0x5B, menu: 0x5D, numlock: 0x90, scrolllock: 0x91,
  volumemute: 0xAD, volumedown: 0xAE, volumeup: 0xAF, medianext: 0xB0, mediaprev: 0xB1, mediastop: 0xB2, mediaplay: 0xB3,
});

/** The modifiers, in the order they go down (and come up in reverse). */
const MODIFIERS = Object.freeze(['ctrl', 'alt', 'shift', 'win']);
const MOD_ALIASES = Object.freeze({
  ctrl: 'ctrl', control: 'ctrl', cmd: 'ctrl', command: 'ctrl',
  alt: 'alt', option: 'alt', opt: 'alt',
  shift: 'shift',
  win: 'win', windows: 'win', super: 'win', meta: 'win',
});

// Keys a real keyboard sends with the extended flag; without it an arrow can arrive as a number-pad key.
const EXTENDED = new Set(['pageup', 'pagedown', 'end', 'home', 'left', 'up', 'right', 'down', 'insert', 'delete', 'win', 'menu', 'numlock',
  'printscreen', 'volumemute', 'volumedown', 'volumeup', 'medianext', 'mediaprev', 'mediastop', 'mediaplay']);

const NAME_ALIASES = Object.freeze({
  enter: 'return', esc: 'escape', del: 'delete', forwarddelete: 'delete', fwddelete: 'delete', pgup: 'pageup', pgdn: 'pagedown',
  ins: 'insert', apps: 'menu', contextmenu: 'menu', caps: 'capslock', prtsc: 'printscreen', printscr: 'printscreen',
  arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', back: 'backspace',
  minus: '-', equal: '=', equals: '=', plus: '+', comma: ',', period: '.', slash: '/', backslash: '\\', semicolon: ';',
  quote: "'", grave: '`', bracketleft: '[', bracketright: ']',
});

// The US keys for characters: letters, digits and the OEM keys.
const PLAIN_OEM = Object.freeze({ ';': 0xBA, '=': 0xBB, ',': 0xBC, '-': 0xBD, '.': 0xBE, '/': 0xBF, '`': 0xC0, '[': 0xDB, '\\': 0xDC, ']': 0xDD, "'": 0xDE, ' ': 0x20 });
// Characters typed with shift held, by their unshifted key.
const SHIFTED = Object.freeze({
  '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
  _: '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`',
});

const FUNCTION_KEY = /^f([1-9]|1[0-9]|2[0-4])$/;
const SAY = Object.freeze({
  empty: 'keys is empty. Name a key, like return or ctrl+c.',
  missing: 'keys needs a key besides the modifiers, like ctrl+c.',
  tooMany: 'keys can press one key at a time (with modifiers). Send separate key calls.',
  unknown: name => `Unknown key "${name}". Use return, escape, tab, space, backspace, delete, insert, up, down, left, right, home, end, pageup, pagedown, f1 to f24, win, menu, or a single character, joined to ctrl, shift, alt or win with + (like ctrl+shift+t).`,
});

/**
 * The parts of a key text between "+", lowercased and trimmed, where a trailing "++" means the + key.
 * @param {string} text
 * @returns {string[]}
 */
function tokens(text) {
  const lowered = text.trim().toLowerCase();
  if (!lowered) return [];
  const parts = lowered.split('+').map(p => p.trim());
  const plusKey = parts.length >= 2 && parts[parts.length - 1] === '' && parts[parts.length - 2] === '';
  return plusKey ? [...parts.slice(0, -2), '+'] : parts;
}

function characterKey(ch) {
  if (/^[a-z]$/.test(ch)) return { vk: ch.toUpperCase().charCodeAt(0), mods: [] };
  if (/^[0-9]$/.test(ch)) return { vk: ch.charCodeAt(0), mods: [] };
  if (Object.hasOwn(PLAIN_OEM, ch)) return { vk: PLAIN_OEM[ch], mods: [] };
  if (Object.hasOwn(SHIFTED, ch)) return { vk: characterKey(SHIFTED[ch]).vk, mods: ['shift'] };
  return null;
}

// One non-modifier token as {key, vk, ext, mods}, or null when it names no key.
function keyNamed(token) {
  if ([...token].length === 1) {
    const c = characterKey(token);
    return c ? { key: token, vk: c.vk, ext: false, mods: c.mods } : null;
  }
  const bare = token.replace(/_/g, '');
  const name = Object.hasOwn(NAME_ALIASES, bare) ? NAME_ALIASES[bare] : bare;
  if ([...name].length === 1) return keyNamed(name);
  const fn = FUNCTION_KEY.exec(name);
  if (fn) return { key: name, vk: 0x6F + Number(fn[1]), ext: false, mods: [] };
  return Object.hasOwn(VK, name) && !MODIFIERS.includes(name) ? { key: name, vk: VK[name], ext: EXTENDED.has(name), mods: [] } : null;
}

const inOrder = mods => MODIFIERS.filter(m => mods.includes(m));
const fail = error => Object.freeze({ ok: false, error });

/**
 * Reads the key tool's text as one key and the modifiers held for it. A lone modifier (win, alt) is pressed as a key.
 * @param {string} text such as "ctrl+shift+t", "return" or "win"
 * @returns {{ok: true, combo: {key: string, vk: number, ext: boolean, mods: string[]}, shown: string} | {ok: false, error: string}}
 */
function parseKeys(text) {
  const parts = typeof text === 'string' ? tokens(text) : [];
  if (!parts.length) return fail(SAY.empty);
  const mods = [];
  const found = [];
  for (const token of parts) {
    if (Object.hasOwn(MOD_ALIASES, token)) { mods.push(MOD_ALIASES[token]); continue; }
    if (!token) return fail(SAY.missing);
    const key = keyNamed(token);
    if (!key) return fail(SAY.unknown(token.slice(0, 40)));
    found.push(key);
  }
  if (found.length > 1) return fail(SAY.tooMany);
  const held = inOrder([...new Set(mods)]);
  if (!found.length) {
    if (held.length !== 1) return fail(SAY.missing);
    const only = held[0];
    return Object.freeze({ ok: true, combo: Object.freeze({ key: only, vk: VK[only], ext: EXTENDED.has(only), mods: [] }), shown: only });
  }
  const key = found[0];
  const all = inOrder([...new Set([...held, ...key.mods])]);
  const combo = Object.freeze({ key: key.key, vk: key.vk, ext: key.ext, mods: all });
  return Object.freeze({ ok: true, combo, shown: [...held, key.key].join('+') });
}

// Whole characters (grapheme clusters), so an emoji or a letter with its mark is never cut in half.
function characters(text) {
  if (typeof Intl === 'object' && typeof Intl.Segmenter === 'function') {
    return Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text), s => s.segment);
  }
  return Array.from(text);
}

/**
 * Typed text as steps: runs of at most 20 UTF-16 units sent as Unicode, a Return for each line break (CR LF is one) and
 * a Tab for each tab. A character is never cut in half.
 * @param {string} text
 * @param {number} [maxUnits]
 * @returns {Array<{text: string} | {key: 'return'|'tab'}>}
 */
function typingSteps(text, maxUnits = MAX_UNITS) {
  const steps = [];
  let pending = '';
  const flush = () => { if (pending) steps.push(Object.freeze({ text: pending })); pending = ''; };
  const source = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (const ch of characters(source)) {
    if (ch === '\n' || ch === '\t') { flush(); steps.push(Object.freeze({ key: ch === '\n' ? 'return' : 'tab' })); continue; }
    if (pending && pending.length + ch.length > maxUnits) flush();
    pending += ch;
  }
  flush();
  return steps;
}

module.exports = { parseKeys, typingSteps, tokens, VK, MODIFIERS, MAX_UNITS };
