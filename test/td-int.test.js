'use strict';
// The joins of the TD build (TDF, TDT and TDP merged on build/TDX), each where two packages meet:
//   - the page loads the one message box (web/phone-compose.js) right after web/grow.js, which it needs, and before
//     Covort's box in the terminal and the page script, which need it; the phone listener and the service worker hold
//     it in their shells, so an installed phone opens with it;
//   - no render file names the page helper the lanes opened the page through (the page loads the box itself now);
//   - the viewport's keyboard hold (web/phone-viewport.js, TDF) and the terminal's (web/phone-term-size.js, TDT) are
//     the same 40 px, so the page rests and the terminal reads the keyboard down at the same shortness;
//   - Plain's markup (web/phone-sheet.js boxHtml, TDP) uses the shared box's class names, phone.html keeps no rule of
//     the old field and no grid for a composer, and the box's shape is written only by the shared module;
//   - the line caps hold, and tools/render/screens/td-int.js covers every end-to-end step (TD-INT step 6).
// Nothing here starts a window, a terminal or a network connection but the listener on 127.0.0.1 port 0.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phoneServer = require('../lib/phone-server');
const sw = require('../web/phone-sw.js');
const viewport = require('../web/phone-viewport.js');
const size = require('../web/phone-term-size.js');
const compose = require('../web/phone-compose.js');
const termCompose = require('../web/phone-term-compose.js');
const sheet = require('../web/phone-sheet.js');
const { phoneCtx, ask, startServer } = require('./fixtures/phone/stand-ins');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const COMPOSE = '/web/phone-compose.js';
const HELPER = 'phone-with-compose';
const scriptsOf = html => [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/gi)].map(m => m[1]);
const filesUnder = rel => fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })
  .flatMap(d => (d.isDirectory() ? filesUnder(path.join(rel, d.name)) : [path.join(rel, d.name)]));
const webScripts = () => fs.readdirSync(path.join(ROOT, 'web')).filter(n => n.endsWith('.js')).map(n => `web/${n}`);
// phone.html's style rules, as {selector, body}, with comments taken out
const rulesOf = html => {
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].trim(), body: m[2] }));
};

// ---------- the shell ----------

test('the page loads the one message box once, right after web/grow.js and before Covort\'s box in the terminal and the page script', () => {
  const srcs = scriptsOf(read('phone.html'));
  assert.equal(srcs.filter(s => s === COMPOSE).length, 1, 'loaded once');
  assert.equal(srcs.indexOf(COMPOSE), srcs.indexOf('/web/grow.js') + 1, 'right after web/grow.js, which it needs');
  assert.ok(srcs.indexOf(COMPOSE) < srcs.indexOf('/web/phone-viewport.js'), 'before the viewport');
  assert.ok(srcs.indexOf(COMPOSE) < srcs.indexOf('/web/phone-term-compose.js'), 'before Covort\'s box in the terminal, which needs it');
  assert.ok(srcs.indexOf(COMPOSE) < srcs.indexOf('/phone.js'), 'before the page script, which wires it');
});

test('the listener and the service worker hold the one message box in their shells, and the listener serves the file itself', async t => {
  const served = phoneServer.ROUTES.filter(r => r.method === 'GET').map(r => r.path);
  assert.ok(served.includes(COMPOSE), 'the listener serves it');
  assert.ok(sw.SHELL.includes(COMPOSE), 'the service worker caches it');
  assert.equal(sw.SHELL.indexOf(COMPOSE), sw.SHELL.indexOf('/web/grow.js') + 1, 'beside web/grow.js in the worker\'s list');
  for (const rel of ['test/phone-offline.test.js', 'test/phone-server.test.js']) assert.match(read(rel), /'\/web\/grow\.js', '\/web\/phone-compose\.js'/, `${rel} lists it after web/grow.js`);
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const r = await ask(port, { path: COMPOSE });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/javascript/);
  assert.equal(r.text, read('web/phone-compose.js'), 'the file itself');
});

test('no file under tools/render/ names the lanes\' page helper, and the helper is gone: the page loads the box itself', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'tools', 'render', `${HELPER}.js`)), false, 'the helper is deleted');
  const files = filesUnder(path.join('tools', 'render')).filter(f => f.endsWith('.js'));
  assert.ok(files.length > 20, `the render files found: ${files.length}`);
  for (const f of files) assert.equal(read(f).includes(HELPER), false, `${f} names ${HELPER}`);
  for (const f of files) assert.doesNotMatch(read(f), /openWithCompose|pageWithCompose/, `${f} calls the helper`);
});

// ---------- where the lanes meet ----------

test('the viewport\'s keyboard hold and the terminal\'s are the same 40 px', () => {
  assert.equal(viewport.KB_HOLD_PX, 40);
  assert.equal(size.KB_HOLD_PX, viewport.KB_HOLD_PX, 'web/phone-term-size.js holds the grid from the shortness the page stops resting at');
  assert.equal(size.PART_MIN, 0.02);
  assert.equal(viewport.BOX, 'form.composer textarea, .term-compose-box', 'a focus in either box places the page ahead');
});

test('Plain\'s markup uses the shared box\'s class names, for the home\'s box and an orb sheet\'s', () => {
  const cls = sel => sel.replace(/^\./, '');
  for (const o of [{ act: 'say', id: 'say-text', hint: 'Message the main orb' }, { act: 'tell', orb: 'o1', id: 'tell-text', hint: 'Message Estimates' }]) {
    const html = sheet.boxHtml(o);
    assert.match(html, new RegExp(`^<${compose.PLAIN.scope.trim().replace('.', ' class="')}" data-act="${o.act}"`), 'the form is the scope');
    assert.match(html, new RegExp(`<div class="${cls(compose.PLAIN.box)}" data-shape="row">`), 'the box, one row when empty');
    assert.match(html, new RegExp(`<textarea class="${cls(compose.PLAIN.words)}" id="${o.id}"`), 'the words');
    assert.match(html, new RegExp(`<div class="${cls(compose.PLAIN.voice)}"><textarea class="${cls(compose.PLAIN.voiceBox)} vh" id="${o.act}-voice" data-voice="plain"`), 'the voice part and its hidden box');
    const classes = [...html.matchAll(/class="([^"]+)"/g)].flatMap(m => m[1].split(' '));
    for (const name of ['composer-field', 'term-compose', 'term-compose-box']) assert.equal(classes.includes(name), false, `no ${name}`);
  }
  assert.equal(termCompose.shapeOf, compose.shapeOf, 'Covort\'s box in the terminal takes the shared shape');
  assert.equal(termCompose.capOf, compose.capOf, 'and the shared cap');
});

test('no .composer-field anywhere in phone.html or web/, and no grid in phone.html\'s composer rules', () => {
  assert.doesNotMatch(read('phone.html'), /composer-field/);
  for (const f of webScripts()) assert.doesNotMatch(read(f), /composer-field/, f);
  const composerRules = rulesOf(read('phone.html')).filter(r => /composer|msg-/.test(r.selector));
  assert.ok(composerRules.length >= 4, `the composer rules found: ${composerRules.map(r => r.selector).join(' | ')}`);
  for (const r of composerRules) assert.doesNotMatch(r.body, /grid-template|display\s*:\s*grid/, `${r.selector} draws a grid of its own`);
  assert.ok(composerRules.some(r => r.selector === '.composer textarea' && /font-size:16px; line-height:22px;/.test(r.body)), 'the words keep 16 px on 22 px');
});

test('the shared module is the only place a box\'s shape is written: its grid, its stack rule and how it is chosen', () => {
  const others = webScripts().filter(f => f !== 'web/phone-compose.js');
  for (const f of others) {
    const src = read(f);
    assert.doesNotMatch(src, /grid-template-areas:\s*"(?:plus|own)/, `${f} lays out a box's grid of its own`);
    assert.doesNotMatch(src, /\[data-shape="stack"\]\{grid-template/, `${f} writes the stack shape's grid`);
  }
  // a shape is chosen only by the shared shapeOf; the terminal's box re-exports that same function
  for (const f of others.filter(n => n !== 'web/phone-term-box.js')) assert.doesNotMatch(read(f), /function shapeOf\b/, `${f} has its own shapeOf`);
  // and set from it: the terminal's box from shapeOf, Plain's markup only as the empty row
  for (const f of others) {
    for (const m of read(f).matchAll(/setAttribute\('data-shape', ([^)]+)\)/g)) assert.equal(m[1], 'shape', `${f} sets a shape it did not take from shapeOf`);
    for (const m of read(f).matchAll(/data-shape="([a-z]+)"(?!\])/g)) assert.equal(m[1], 'row', `${f} draws a box in the ${m[1]} shape`);
  }
  assert.match(read('web/phone-term-compose.js'), /const shape = shapeOf\(/);
});

// ---------- the caps ----------

const lineCount = rel => read(rel).split(/\r?\n/).length - (read(rel).endsWith('\n') ? 1 : 0);

test('the line caps hold for every file the TD round changed, and the voice module is untouched at 791 lines', () => {
  const caps = { 'web/phone-term.js': 800, 'web/phone.js': 800, 'web/phone-new.js': 400, 'web/phone-compose.js': 340, 'web/phone-term-compose.js': 330,
    'web/phone-term-size.js': 270, 'web/phone-term-crop.js': 330, 'web/phone-term-look.js': 175, 'web/phone-viewport.js': 330, 'web/phone-sheet.js': 640,
    'web/phone-nav-look.js': 95, 'phone.html': 490 };
  for (const [f, most] of Object.entries(caps)) assert.ok(lineCount(f) <= most, `${f} has ${lineCount(f)} lines, more than ${most}`);
  assert.equal(lineCount('web/phone-voice.js'), 791, 'web/phone-voice.js is not changed');
});

// ---------- the end to end ----------

test('tools/render/screens/td-int.js runs every step on the real page with a coarse pointer, focus emulation and the per-frame sampler', () => {
  const src = read('tools/render/screens/td-int.js');
  for (const step of ['(a)', '(b)', '(c)', '(d)', '(e)', '(f)']) assert.ok(src.includes(step), `td-int.js names step ${step}`);
  assert.match(src, /setFocusEmulationEnabled/, 'it turns focus emulation on, so :focus-visible matches in the hidden window');
  assert.match(src, /MessageChannel/, 'frames are sampled after paint');
  assert.match(src, /path: '\/phone'|PAGE/, 'it opens the real page');
  assert.equal(src.includes(HELPER), false);
});
