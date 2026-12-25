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

// ---------- the real modules meet in the view (TC C7, C8, C9 and C13) ----------
// This file loads no stand-ins: web/phone-term.js takes the real crop, Covort's box, its typing line and the status line.
// The made-up page matches a tag and classes only, so attributes are read with getAttribute.

const T = require('./fixtures/phone/tc-term-fakes');
const termMod = require('../web/phone-term.js');
const fieldMod = require('../web/phone-term-field.js');
const composeMod = require('../web/phone-term-compose.js');
const keys = require('../web/phone-keys.js');

const rig = o => T.tcViewRig({ termMod, ...o });
const childClasses = el => el.children.map(c => String(c.className).split(' ')[0]);

test('on a touch screen the view holds the real box, typing line and status line in one frame, in Claude Code\'s order, with no dock', async t => {
  t.after(T.stopViews);
  const r = await rig();
  assert.equal(globalThis.AidinalPhoneTermCompose, undefined, 'no stand-in is installed in this file');
  assert.ok(r.v.el.classList.contains('has-compose'));
  assert.deepEqual(childClasses(r.q('.term-frame')).slice(0, 3), ['term-box', 'term-compose', 'term-status'], 'the transcript, Covort\'s box, the status line');
  assert.equal(r.q('.term-dock'), null, 'no dock on a touch screen');
  const compose = r.q('.term-compose');
  for (const sel of ['button.attach', 'div.term-compose-voice', 'textarea.term-voice-box', 'button.send', 'textarea.term-compose-box']) assert.ok(compose.querySelector(sel), `${sel} is inside Covort's box`);
  const plus = compose.querySelector('button.attach');
  assert.deepEqual([plus.getAttribute('data-attach-into'), plus.getAttribute('data-orb')], ['term', 'o1'], 'the + is the terminal\'s, for this orb');
  assert.ok(compose.querySelector('div.term-compose-voice').querySelector('textarea.term-voice-box'), 'the microphone\'s box is in the box\'s voice place');
  assert.equal(compose.querySelector('.term-compose-box').getAttribute('placeholder'), 'Message Claude Code');
  assert.equal(r.q('.term-status').tagName.toLowerCase(), 'p');
  assert.ok(r.q('.term-corner') && r.q('.term-corner').querySelector('.term-copy'), 'Copy all sits in the corner bar inside the box');
});

test('the stream asks for the meter on a touch screen, and the real status line shows its facts', async t => {
  t.after(T.stopViews);
  const r = await rig();
  assert.match(r.sources[0].url, /\/api\/phone\/orb\/o1\/term\?meter=1$/);
  assert.ok(r.sources[0].handlers.meter, 'the view listens for the meter');
  r.sources[0].fire('meter', { v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });
  assert.equal(r.q('.term-status-line').textContent, 'Opus 5.6 \u00b7 151.3k tokens \u00b7 xhigh effort \u00b7 15% context');
  r.sources[0].fire('meter', { v: 1, live: false, why: 'off' });
  assert.equal(r.q('.term-status-line').textContent, 'Covort\'s status line is turned off.');
  r.sources[0].fire('meter', { v: 1, live: true, model: 'Opus 5.6', tokens: 'lots', effort: 'xhigh' });
  assert.equal(r.q('.term-status').getAttribute('data-state'), 'none', 'a bad payload is nothing true to say');
});

test('the typing line hears Covort\'s box\'s send arrow itself: words go as one paste, then Enter alone after its answer', async t => {
  t.after(T.stopViews);
  const r = await rig();
  r.replay();
  r.w.pass(400);
  const area = r.q('.term-compose-box');
  area.value = 'fix the tax';
  area.dispatchEvent(new T.FakeEvent('input', { bubbles: true }));
  assert.equal(r.q('.term-compose').getAttribute('data-shape'), 'stack', 'the words take their own line at once');
  const send = r.q('.term-compose').querySelector('button.send');
  assert.equal(send.hidden, false, 'send shows while there are words');
  const before = r.keyPosts().length;
  send.dispatchEvent(new T.FakeEvent('click', { bubbles: true }));
  await T.settle();
  const posts = r.keyPosts().slice(before);
  assert.deepEqual(posts.map(p => p.body.d), [keys.pasteOf('fix the tax')], 'the paste goes alone');
  posts[0].answer(200);
  await T.settle();
  r.w.pass(fieldMod.ENTER_GAP_MS);
  await T.settle();
  assert.deepEqual(r.keyPosts().slice(before).map(p => p.body.d), [keys.pasteOf('fix the tax'), '\r'], 'then Enter alone 600 ms after its answer');
  assert.equal(area.value, '');
});

test('a stopped view stops Covort\'s box once, and the box\'s stop is safe to call again', async () => {
  const r = await rig();
  const compose = r.q('.term-compose');
  r.v.stop();
  assert.equal(compose.parentNode, null, 'the box left the page');
  const again = composeMod.createTermCompose({ win: r.w.win, doc: r.doc, orb: 'o2' });
  again.stop();
  assert.doesNotThrow(() => again.stop());
});

test('a paired computer keeps the dock and xterm\'s typing: no Covort box, no status line, no meter asked for or heard', async t => {
  t.after(T.stopViews);
  const r = await rig({ coarse: false });
  assert.equal(r.v.el.classList.contains('has-compose'), false);
  assert.ok(r.q('.term-dock') && r.q('.term-dock').querySelector('.term-attach'), 'the dock\'s + as before');
  assert.equal(r.q('.term-compose'), null);
  assert.equal(r.q('.term-status'), null);
  assert.match(r.sources[0].url, /\/term$/);
  assert.equal(r.sources[0].handlers.meter, undefined);
});

// ---------- the end to end in the hidden harness (TC-INT step 6) ----------

test('tools/render/screens/tc-int.js runs every step on the real page with a coarse pointer and the 2.1.358 shapes', () => {
  const src = read('tools/render/screens/tc-int.js');
  for (const step of ['(a)', '(b)', '(c)', '(d)', '(e)', '(f)', '(f2)', '(g)', '(h)', '(i)', '(j)', '(k)']) assert.ok(src.includes(step), `tc-int.js names step ${step}`);
  assert.match(src, /require\('\.\/tc-term'\)/, 'it feeds the 2.1.358 shapes through tc-term\'s stream stand-ins');
  assert.doesNotMatch(src, /AidinalPhoneTermCompose\s*=|AidinalPhoneTermField\s*=|AidinalPhoneTermStatus\s*=/, 'no stand-in for the box, the typing line or the status line');
  const term = read('tools/render/screens/tc-term.js');
  assert.match(term, /coarse/);
  assert.match(term, /unsteady/, 'the only thing added to the real page is the hold on the typing line\'s steadiness');
  assert.doesNotMatch(term, /AidinalPhoneTermCompose\s*=|AidinalPhoneTermStatus\s*=/, 'tc-term runs on the real box and status line now');
});
