'use strict';
// lib/computer-keys.js: the key tool's words read as Windows virtual keys, and typed text split into the steps the
// input helper sends, ported from the Mac version's KeyCombo and TypingChunks. Nothing here touches the keyboard.
const test = require('node:test');
const assert = require('node:assert/strict');
const keys = require('../lib/computer-keys');

const VK = keys.VK;

test('a key alone and a key with modifiers read as one virtual key with its modifiers in a fixed order', () => {
  assert.deepEqual(keys.parseKeys('return').combo, { key: 'return', vk: VK.return, ext: false, mods: [] });
  assert.deepEqual(keys.parseKeys('ctrl+c').combo, { key: 'c', vk: 0x43, ext: false, mods: ['ctrl'] });
  assert.deepEqual(keys.parseKeys('Shift+Ctrl+T').combo, { key: 't', vk: 0x54, ext: false, mods: ['ctrl', 'shift'] });
  assert.deepEqual(keys.parseKeys(' alt + f4 ').combo, { key: 'f4', vk: 0x73, ext: false, mods: ['alt'] });
  assert.deepEqual(keys.parseKeys('win+d').combo, { key: 'd', vk: 0x44, ext: false, mods: ['win'] });
  assert.equal(keys.parseKeys('ctrl+shift+t').shown, 'ctrl+shift+t');
});

test('the usual aliases are known: control, option, super, meta and cmd, which on Windows means ctrl', () => {
  assert.deepEqual(keys.parseKeys('control+a').combo.mods, ['ctrl']);
  assert.deepEqual(keys.parseKeys('option+left').combo.mods, ['alt']);
  assert.deepEqual(keys.parseKeys('super+e').combo.mods, ['win']);
  assert.deepEqual(keys.parseKeys('meta+e').combo.mods, ['win']);
  assert.deepEqual(keys.parseKeys('cmd+v').combo.mods, ['ctrl']);
  assert.deepEqual(keys.parseKeys('command+v').combo.mods, ['ctrl']);
});

test('arrows, home, end, page keys, insert and delete are extended keys', () => {
  for (const name of ['up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'insert', 'delete']) {
    const r = keys.parseKeys(name);
    assert.equal(r.ok, true, name);
    assert.equal(r.combo.ext, true, name);
  }
  assert.equal(keys.parseKeys('page_down').combo.vk, VK.pagedown, 'underscores are left out, as the Mac reads them');
  assert.equal(keys.parseKeys('Page_Up').combo.vk, VK.pageup);
  assert.equal(keys.parseKeys('backspace').combo.ext, false);
  assert.equal(keys.parseKeys('forwarddelete').combo.vk, VK.delete);
});

test('characters map to their US keys, and a shifted character holds shift', () => {
  assert.deepEqual(keys.parseKeys('ctrl+=').combo, { key: '=', vk: 0xBB, ext: false, mods: ['ctrl'] });
  assert.deepEqual(keys.parseKeys('ctrl++').combo, { key: '+', vk: 0xBB, ext: false, mods: ['ctrl', 'shift'] }, 'a trailing ++ is the plus key');
  assert.deepEqual(keys.parseKeys('?').combo, { key: '?', vk: 0xBF, ext: false, mods: ['shift'] });
  assert.deepEqual(keys.parseKeys('5').combo.vk, 0x35);
  assert.deepEqual(keys.parseKeys('space').combo.vk, 0x20);
  assert.deepEqual(keys.parseKeys('f12').combo.vk, 0x7B);
  assert.deepEqual(keys.parseKeys('f24').combo.vk, 0x87);
});

test('a modifier alone is pressed as a key, so win opens Start', () => {
  assert.deepEqual(keys.parseKeys('win').combo, { key: 'win', vk: 0x5B, ext: true, mods: [] });
  assert.deepEqual(keys.parseKeys('alt').combo, { key: 'alt', vk: 0x12, ext: false, mods: [] });
});

test('keys that cannot be read say why in a sentence the model can act on', () => {
  assert.match(keys.parseKeys('').error, /keys is empty/);
  assert.match(keys.parseKeys('   ').error, /keys is empty/);
  assert.match(keys.parseKeys('ctrl+banana').error, /Unknown key "banana"/);
  assert.match(keys.parseKeys('ctrl+shift').error, /besides the modifiers/);
  assert.match(keys.parseKeys('ctrl+a+b').error, /one key at a time/);
  assert.match(keys.parseKeys('ctrl+').error, /besides the modifiers/);
  assert.match(keys.parseKeys(7).error, /keys is empty/);
  assert.match(keys.parseKeys('é').error, /Unknown key/);
  for (const bad of ['', 'ctrl+banana', 'ctrl+shift']) assert.equal(keys.parseKeys(bad).ok, false);
});

test('typed text splits into runs of at most 20 UTF-16 units, Return for each line break and Tab for each tab', () => {
  assert.deepEqual(keys.typingSteps('hello'), [{ text: 'hello' }]);
  assert.deepEqual(keys.typingSteps('a\nb'), [{ text: 'a' }, { key: 'return' }, { text: 'b' }]);
  assert.deepEqual(keys.typingSteps('a\r\nb'), [{ text: 'a' }, { key: 'return' }, { text: 'b' }], 'CR LF is one Return');
  assert.deepEqual(keys.typingSteps('\n\n'), [{ key: 'return' }, { key: 'return' }]);
  assert.deepEqual(keys.typingSteps('a\tb'), [{ text: 'a' }, { key: 'tab' }, { text: 'b' }]);
  const long = 'x'.repeat(45);
  assert.deepEqual(keys.typingSteps(long).map(s => s.text.length), [20, 20, 5]);
  assert.deepEqual(keys.typingSteps(''), []);
});

test('a character is never cut in half, an emoji or an accented letter with its mark included', () => {
  const smile = '\u{1F600}';                                   // two UTF-16 units
  const steps = keys.typingSteps('x'.repeat(19) + smile + 'y');
  assert.deepEqual(steps.map(s => s.text), ['x'.repeat(19), smile + 'y']);
  const accent = 'é';                                     // e and its combining mark, one character
  const marked = keys.typingSteps('x'.repeat(19) + accent);
  assert.deepEqual(marked.map(s => s.text), ['x'.repeat(19), accent]);
  for (const s of keys.typingSteps('\u{1F468}‍\u{1F469}‍\u{1F467} family '.repeat(3))) assert.ok(s.text === undefined || s.text.length <= 20 || [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s.text)].length === 1);
});

test('the module never changes what it is given and its tables are frozen', () => {
  assert.ok(Object.isFrozen(keys.VK));
  assert.ok(Object.isFrozen(keys.MODIFIERS));
  const r = keys.parseKeys('ctrl+c');
  assert.ok(Object.isFrozen(r.combo));
});
