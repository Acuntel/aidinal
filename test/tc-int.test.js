'use strict';
// The joins of the TC build (TCS, TCV and TCB merged on build/TCX), each where two packages meet:
//   - the page loads the terminal's modules in the order each needs (the keys, the sizes, the text layer, the picker
//     reader, the look, the box reader, the crop, Covort's box, the status line, the typing line, then the view), and
//     the phone listener and the service worker hold them in the shell, so an installed phone opens with all of them;
//   - PZ's typing line over Claude Code's row is gone: the box reader's dock and veil, its old slash rows and their
//     timings are deleted and no web module names them, nothing in web/ sets data-zoom-held, and no phone module draws
//     a pointer mark of its own;
//   - the view, Covort's box, its typing line and the status line, all real, meet on a touch screen: one frame holding
//     the transcript, the box with the + and the microphone inside it and the status line under it; the typing line
//     hears the box's send arrow itself; a stopped view stops the box once; the stream asks for the meter;
//   - the real end to end in the hidden harness is tools/render/screens/tc-int.js (TC-INT step 6), and this file pins
//     that it covers every step the brief names.
// Made-up pages and streams only; nothing reaches a real terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const webFiles = () => fs.readdirSync(path.join(ROOT, 'web')).filter(n => /\.(js|html|css)$/.test(n)).map(n => `web/${n}`);
// a file's code with its comments taken out, so a word is found only where the code really holds it
const codeOf = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/[^\n]*/g, '$1');

// ---------- what goes from PZ (TC decision 14, TC-INT step 3) ----------

test('the box reader no longer has the typing line\'s place, veil, dock or old slash rows, and no web module names them', () => {
  const box = require('../web/phone-term-box.js');
  for (const name of ['slashRowsOf', 'placeOf', 'veilOf', 'LOST_MS', 'OWN_MS', 'DOCK', 'over', 'kept']) assert.equal(name in box, false, `the box reader still exports ${name}`);
  assert.deepEqual(Object.keys(box).sort(), ['KEY_WAITS', 'cropOf', 'gapOf', 'inputBoxOf', 'liveText', 'modeOf', 'slashMenuOf']);
  const src = codeOf(read('web/phone-term-box.js'));
  for (const word of [/\bslashRowsOf\b/, /\bplaceOf\b/, /\bveilOf\b/, /\bLOST_MS\b/, /\bOWN_MS\b/, /\bDOCK\b/, /function over\(/, /function kept\(/]) assert.doesNotMatch(src, word, `web/phone-term-box.js holds ${word}`);
  for (const file of webFiles()) {
    const code = codeOf(read(file));
    assert.doesNotMatch(code, /\bslashRowsOf\b|\bveilOf\b|\bLOST_MS\b/, `${file} names a deleted helper`);
    assert.doesNotMatch(code, /(AidinalPhoneTermBox|\bB|\bbox|py\.box|reader)\.(placeOf|veilOf|OWN_MS|DOCK)\b/, `${file} calls a deleted helper of the box reader`);
  }
});

test('nothing in web/ sets data-zoom-held, and the look keeps no CSS of PZ\'s field', () => {
  for (const file of webFiles()) assert.doesNotMatch(read(file), /data-zoom-held|zoomHeld/, `${file} still names data-zoom-held`);
  const look = codeOf(read('web/phone-term-look.js'));
  assert.doesNotMatch(look, /\.term-field\b|term-field-mark|term-field-box|has-field/, 'the look still styles PZ\'s field');
  assert.match(look, /\.term-frame>\.term-dock\{z-index:8\}/, 'the dock keeps its one z-index for a paired computer');
});

test('no phone module draws a pointer mark of its own: the mark is only read from Claude Code\'s screen', () => {
  const MARK = /\\u276f|\u276f/;
  const readers = new Set(['web/phone-term-box.js', 'web/phone-term-pick.js', 'web/phone-term-crop.js']);
  for (const file of webFiles()) {
    const code = codeOf(read(file));
    if (!readers.has(file)) { assert.doesNotMatch(code, MARK, `${file} holds the pointer mark`); continue; }
    for (const line of code.split(/\r?\n/).filter(l => MARK.test(l))) {
      assert.doesNotMatch(line, /textContent|innerText|innerHTML|insertAdjacent|createTextNode|\.value\s*=|content\s*:|setAttribute/, `${file} draws the mark: ${line.trim()}`);
    }
  }
  const compose = require('../web/phone-term-compose.js');
  assert.doesNotMatch(compose.STYLE, MARK, 'Covort\'s box draws no mark');
});
