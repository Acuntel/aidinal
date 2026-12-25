'use strict';
// The joins of the PZ build (PZT and PZH merged on build/PZX), as the TC build (TC-INT) left them, each where two
// packages meet:
//   - the page loads the terminal's modules in the order each needs, the typing line right before the view (which
//     takes every module as it loads), and the phone listener and the service worker hold them all in the shell, so an
//     installed phone opens with them;
//   - the real page loads every phone-term module once, and only made-up pages (tc-box.js, tc-status.js) inject them;
//   - the viewport tag still holds maximum-scale=1 and no field is under 16 px: nothing is marked data-zoom-held any
//     more, so no zoom check lets a field off;
//   - a new shell's reload waits for the typing line (C9), and the typing line's busy() counts a send outliving its
//     view and the words such a send gave back for that orb's next field;
//   - every new file has its README line, the rows that put the chip under a name say beside it, and the line caps hold.
// The server runs on port 0 with temp folders and a made-up computer; nothing reaches a real terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phoneServer = require('../lib/phone-server');
const sw = require('../web/phone-sw.js');
const { phoneCtx, ask, startServer } = require('./fixtures/phone/stand-ins');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
// The terminal's modules in the order the page loads them (TC-INT step 1): each after what it needs, the typing line
// right before the view.
const TERM_ORDER = ['/web/phone-keys.js', '/web/phone-term-size.js', '/web/phone-term-text.js', '/web/phone-term-pick.js', '/web/phone-term-look.js', '/web/phone-term-box.js',
  '/web/phone-term-crop.js', '/web/phone-term-compose.js', '/web/phone-term-status.js', '/web/phone-term-field.js', '/web/phone-term.js'];
const NEW_WEB = ['/web/phone-term-box.js', '/web/phone-term-field.js', '/web/phone-term-size.js', '/web/phone-term-crop.js', '/web/phone-term-compose.js', '/web/phone-term-status.js'];
const scriptsOf = html => [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/gi)].map(m => m[1]);

// ---------- the shell ----------

test('the page loads the terminal\'s modules in the order each needs, each once, the typing line right before the view', () => {
  const srcs = scriptsOf(read('phone.html'));
  TERM_ORDER.forEach(src => assert.equal(srcs.filter(s => s === src).length, 1, `${src} is loaded once`));
  const at = srcs.indexOf(TERM_ORDER[0]);
  assert.deepEqual(srcs.slice(at, at + TERM_ORDER.length), TERM_ORDER, 'the keys, the sizes, the text layer, the picker reader, the look, the box reader, the crop, Covort\'s box, the status line, the typing line, the view');
  assert.ok(srcs.indexOf('/web/grow.js') < srcs.indexOf('/web/phone-term-compose.js'), 'Covort\'s box sizes its words with web/grow.js, so it comes first');
  // the one message box (TD-INT step 1): right after grow.js, which it needs, and before the terminal's box and the page
  // script, which need it
  assert.equal(srcs.filter(s => s === '/web/phone-compose.js').length, 1, 'the one message box is loaded once');
  assert.equal(srcs.indexOf('/web/phone-compose.js'), srcs.indexOf('/web/grow.js') + 1, 'the one message box comes right after web/grow.js');
  assert.ok(srcs.indexOf('/web/phone-compose.js') < srcs.indexOf('/web/phone-term-compose.js'), 'Covort\'s box in the terminal takes the one message box, so it comes first');
  assert.ok(srcs.indexOf('/web/phone-compose.js') < srcs.indexOf('/phone.js'), 'the page script wires the one message box, so it comes first');
});

test('the terminal\'s new modules are in the listener\'s shell and the service worker\'s, and the listener serves the files themselves', async t => {
  const served = phoneServer.ROUTES.filter(r => r.method === 'GET').map(r => r.path);
  TERM_ORDER.forEach(src => assert.ok(served.includes(src), `the listener serves ${src}`));
  TERM_ORDER.forEach(src => assert.ok(sw.SHELL.includes(src), `the service worker caches ${src}`));
  const terms = list => list.filter(p => /^\/web\/phone-term/.test(p)).sort();
  assert.deepEqual(terms(sw.SHELL), terms(served), 'the same terminal files in both shells');
  assert.deepEqual(terms(sw.SHELL), TERM_ORDER.filter(p => /phone-term/.test(p)).sort());
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  for (const src of NEW_WEB) {
    const r = await ask(port, { path: src });
    assert.equal(r.status, 200, `${src} answered ${r.status}`);
    assert.match(r.headers['content-type'], /^text\/javascript/);
    assert.equal(r.text, read(src.slice(1)), `${src} is the file itself`);
  }
});

test('the real page loads every phone-term module once, and only made-up pages (tc-box.js, tc-status.js) inject them', () => {
  const srcs = scriptsOf(read('phone.html'));
  const all = fs.readdirSync(path.join(ROOT, 'web')).filter(n => /^phone-term(-[a-z]+)?\.js$/.test(n)).map(n => `/web/${n}`);
  all.forEach(src => assert.equal(srcs.filter(s => s === src).length, 1, `the page loads ${src} once`));
  const dir = path.join(ROOT, 'tools', 'render', 'screens');
  const MADE_UP = new Set(['tc-box.js', 'tc-status.js']);
  // a line that reads a file and names a terminal module, or a made-up page's loop over the web modules it serves
  const injects = src => src.split(/\r?\n/).some(l => /readFileSync|\bread\(/.test(l) && /phone-term[a-z-]*\.js|path\.join\(ROOT, 'web', name\)/.test(l));
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = read(path.join('tools', 'render', 'screens', name));
    if (MADE_UP.has(name)) { assert.ok(injects(src), `${name} builds its own made-up page with the modules it shows`); continue; }
    assert.equal(injects(src), false, `${name} reads a terminal module to inject it, but the real page loads them`);
    assert.doesNotMatch(src, /<script src=\\?"\/web\/phone-term[a-z-]*\.js/, `${name} adds a terminal module's script tag of its own`);
  }
});

// ---------- the map ----------

// pz-field.js and pz-int.js went with PZ's typing line (TC-INT step 5); tc-int.js replaces them
const NEW_FILES = ['web/phone-term-box.js', 'web/phone-term-field.js', 'test/pz-term-box.test.js', 'test/pz-term-field.test.js', 'test/pz-term-send.test.js',
  'test/pz-term-mic.test.js', 'test/pz-header.test.js', 'test/pz-page.test.js', 'test/pz-int.test.js', 'tools/render/screens/pz-header.js'];
const GONE = ['tools/render/screens/pz-field.js', 'tools/render/screens/pz-int.js'];
const rowOf = (readme, file) => (new RegExp(`^\\| \`${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\` \\| (.+) \\|\\r?$`, 'm').exec(readme) || [])[1] || '';

test('every new file of the PZ build has its line in the README map, the lanes\' lines as they wrote them, and the two screens TC replaced have none', () => {
  const readme = read('README.md');
  NEW_FILES.forEach(f => assert.ok(rowOf(readme, f), `${f} has a row`));
  GONE.forEach(f => { assert.equal(rowOf(readme, f), '', `${f} has no row`); assert.equal(fs.existsSync(path.join(ROOT, f)), false, `${f} is gone`); });
  assert.match(rowOf(readme, 'web/phone-term-box.js'), /^Claude Code's screen read for the phone terminal: its input box \(the 2\.1\.358 rules with a no-break space after the mark, or the old rounded box\)/);
  assert.match(rowOf(readme, 'web/phone-term-field.js'), /^Covort's typing in its own box in the phone terminal on a touch screen/);
  assert.match(rowOf(readme, 'test/pz-page.test.js'), /narrow home's scroll bar kept so a growing box never wraps again under a new one\.$/);
  assert.match(rowOf(readme, 'tools/render/screens/pz-header.js'), /at 320, 375, 390 and 430 px and docked two panes wide\.$/);
});

test('the map puts the main orb\'s chip beside its name, not under it, and names what each changed module now does', () => {
  const readme = read('README.md');
  assert.match(rowOf(readme, 'web/phone-model-chip.js'), /the main orb's chip beside its name and each own orb's model under its name in the orbs row/);
  assert.equal(rowOf(readme, 'web/phone-orb-tools.js'), 'An orb\'s controls on the remote: the model chip beside its name in the sheet\'s bar, then under it the account pill, Stop, Start again and Close; the main orb\'s chip, Stop and space; and a teammate\'s Suggest and Start my own.');
  assert.match(rowOf(readme, 'test/px-home-models.test.js'), /the main orb's chip beside its name/);
  assert.match(rowOf(readme, 'tools/render/screens/px-home.js'), /an orb's sheet with its chip beside its name\.$/);
  assert.match(rowOf(readme, 'web/phone-viewport.js'), /, and the home's scroll is kept while its terminal holds the keyboard\.$/);
  assert.match(rowOf(readme, 'web/phone-term.js'), /Covort's own box at its foot \(the \+ and the microphone inside it\)/);
  assert.match(rowOf(readme, 'web/phone-keys.js'), /never merged/);
  assert.match(rowOf(readme, 'web/phone-term-look.js'), /Covort's box/);
  assert.match(rowOf(readme, 'web/phone-term-text.js'), /never the rows Covort's box hides/);
  assert.match(rowOf(readme, 'tools/render/screens/py-int.js'), /coarse pointer Covort's own box/);
  for (const f of ['web/phone-term.js', 'web/phone-term-look.js', 'web/phone-term-box.js', 'web/phone-term-field.js']) assert.doesNotMatch(rowOf(readme, f), /docked|over Claude Code's line|typing line over/, `${f} still says PZ's typing line lies over Claude Code's line`);
  for (const f of ['web/phone-model-chip.js', 'web/phone-orb-tools.js', 'test/px-home-models.test.js']) assert.doesNotMatch(rowOf(readme, f), /main orb's chip under its name|chip first/, f);
});

// ---------- PZH's hand-off to the terminal's render ----------

test('the terminal render\'s history ends with a screen\'s worth of empty rows, so a resize\'s clear never reaches it', () => {
  const screen = require('../tools/render/screens/phone-terminal.js');
  assert.equal(typeof screen.earlier, 'function', 'the screen hands out its history for this check');
  const links = { wrapped: 'https://example.com/a', osc: 'https://example.com/b', label: 'the guide' };
  const rows = 34;
  const got = screen.earlier('o1', links, rows);
  assert.ok(got.endsWith(`See \x1b]8;;${links.osc}\x1b\\${links.label}\x1b]8;;\x1b\\.${'\r\n'.repeat(rows + 1)}`), JSON.stringify(got.slice(-120)));
  assert.equal(screen.earlier('main', links, rows), '', 'the main orb has no history');
  const src = read('tools/render/screens/phone-terminal.js');
  assert.match(src, /\(orb, \$\{JSON\.stringify\(LINKS\)\}, \$\{COMPUTER\.o1\.rows\}\)/, 'the injected history is given the computer\'s rows');
  const body = /function earlier\(orb, links, rows\) \{([\s\S]*?)\n\}/.exec(src);
  assert.ok(body && !/\/\//.test(body[1].replace(/https?:\/\//g, '')), 'no // comment inside earlier(): its source is injected');
});

// ---------- the viewport tag and the zoom checks (C6) ----------

test('the page\'s viewport tag still holds maximum-scale=1, no field is under 16 px, and no zoom check lets a field off any more', () => {
  const tag = /<meta name="viewport" content="([^"]+)">/.exec(read('phone.html'));
  assert.ok(tag, 'phone.html has its viewport tag');
  assert.deepEqual(tag[1].split(/,\s*/), ['width=device-width', 'initial-scale=1', 'maximum-scale=1', 'viewport-fit=cover']);
  const dir = path.join(ROOT, 'tools', 'render', 'screens');
  const checks = [];
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = read(path.join('tools', 'render', 'screens', name));
    for (const m of src.matchAll(/querySelectorAll\('([^']*textarea[^']*)'\)\]\.filter\(([^\n]*?fontSize\) < [^\n]*)/g)) checks.push({ name, filter: m[2] });
  }
  assert.ok(checks.length >= 4, `the zoom checks found: ${checks.map(c => c.name).join(', ')}`);
  for (const c of checks) {
    // an older check may still name data-zoom-held, but only as PZ's exact clause; nothing in the page carries it now
    if (/data-zoom-held/.test(c.filter)) assert.match(c.filter, /!\(held && e\.hasAttribute\('data-zoom-held'\)\)/, `${c.name} lets a field off some other way`);
  }
  for (const name of ['py-int.js', 'tc-int.js', 'tc-term.js', 'tc-box.js']) assert.ok(checks.some(c => c.name === name), `${name} checks every field`);
  const web = fs.readdirSync(path.join(ROOT, 'web')).filter(n => n.endsWith('.js'));
  web.forEach(n => assert.doesNotMatch(read(`web/${n}`), /data-zoom-held/, `web/${n} marks a field data-zoom-held`));
  assert.doesNotMatch(read('phone.html'), /data-zoom-held/);
  const compose = require('../web/phone-term-compose.js');
  assert.match(compose.STYLE, /\.term-compose-box\{[^}]*font:[^;}]*16px\/22px|\.term-compose-box\{[^}]*font-size:16px/, 'Covort\'s box writes at 16 px');
});

test('py-int renders on the real page with a coarse pointer that changes nothing else, and proves the zoom check passes on a copy of the page without maximum-scale=1 too', () => {
  const src = read('tools/render/screens/py-int.js');
  assert.match(src, /function coarsePointer\(\)/, 'its own coarse-pointer stand-in');
  const stub = /function coarsePointer\(\) \{([\s\S]*?)\n\}/.exec(src)[1];
  assert.doesNotMatch(stub, /viewport|meta/, 'the stand-in never touches the viewport tag: the proof is on the real one');
  assert.match(src, /maximum-scale=1/);
  assert.match(src, /kit\.route\('GET \/phone-copy'/, 'a copy of the page is served for the second half');
  assert.match(src, /term-compose-box/, 'it looks for Covort\'s own box');
  assert.doesNotMatch(src, /has-field|term-field-box/, 'PZ\'s typing line is gone');
});

// ---------- PZT's note for C9: refused words a stopped view gave back hold a new shell ----------

test('a send refused after its view stopped holds a new shell until that orb\'s terminal opens again and takes its words', async () => {
  const F = require('./fixtures/phone/pz-term-fakes');
  const { bootPage } = require('./fixtures/phone/fake-page');
  const { madeUpState } = require('./fixtures/phone/stand-ins');
  try {
    const r = F.fieldRig({ screen: F.LINE_SCREEN, field: { orb: 'oz' } });
    F.type(r.field.area, 'price the drying');
    F.key(r.field.area, 'Enter');
    const ended = r.field.finish();
    await r.answerAll(500);
    await ended;
    assert.equal(r.fieldMod.busy(), true, 'the refused words wait in the page for that orb\'s next field');
    let reloads = 0;
    const listeners = [], store = new Map();
    const sw = { controller: { state: 'activated' }, addEventListener: (type, fn) => { if (type === 'controllerchange') listeners.push(fn); }, register: () => Promise.resolve({ update: () => Promise.resolve() }) };
    const win = { navigator: { serviceWorker: sw }, location: { reload: () => { reloads += 1; } }, AidinalPhoneTermField: r.fieldMod,
      sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) } };
    const b = bootPage({ win });
    await b.flush();
    b.pending('/api/phone/state')[0].answer(200, madeUpState());
    await b.flush();
    listeners.forEach(fn => fn({}));
    b.advance(10 * 60 * 1000);
    assert.equal(reloads, 0, 'held for as long as the words wait, however long that is');
    const next = F.fieldRig({ screen: F.LINE_SCREEN, field: { orb: 'oz' } });
    assert.equal(next.field.area.value, 'price the drying', 'that orb\'s terminal opened again takes them');
    assert.equal(r.fieldMod.busy(), false);
    b.advance(1000);
    assert.equal(reloads, 1, 'in that field, the new shell comes in: the page keeps a terminal line\'s words across a reload');
  } finally { F.stopAll(); }
});

// ---------- the caps ----------

const lineCount = rel => read(rel).split(/\r?\n/).length - (read(rel).endsWith('\n') ? 1 : 0);

test('the line caps hold: the view, its text layer and the page script at most 800, the crop and Covort\'s box 420, the typing line 600, the box reader 350, the one message box 340, the sizes 270', () => {
  const caps = { 'web/phone-term.js': 800, 'web/phone-term-text.js': 800, 'web/phone.js': 800, 'web/phone-voice.js': 800, 'web/phone-term-field.js': 600, 'web/phone-term-box.js': 350,
    'web/phone-term-crop.js': 420, 'web/phone-term-size.js': 270, 'web/phone-term-compose.js': 420, 'web/phone-term-status.js': 260, 'web/phone-compose.js': 340,
    'web/phone-sheet.js': 800, 'web/phone-orb-tools.js': 800, 'web/phone-viewport.js': 800, 'web/phone-keys.js': 800, 'phone.html': 800 };
  for (const [f, most] of Object.entries(caps)) assert.ok(lineCount(f) <= most, `${f} has ${lineCount(f)} lines, more than ${most}`);
});
