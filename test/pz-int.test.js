'use strict';
// The joins of the PZ build (PZT and PZH merged on build/PZX), each where two packages meet:
//   - the page loads Covort's typing line, its box reader then its field, after the terminal's look and before its
//     view (which takes the field module as it loads), and the phone listener and the service worker hold both in the
//     shell, so an installed phone opens with them;
//   - the viewport tag holds maximum-scale=1, and every render check that fails a field under 16 px lets the field's
//     data-zoom-held off only while it does (PZ contract C6);
//   - a new shell's reload waits for the field module (C9), and the field module's busy() counts a send outliving its
//     view and the words such a send gave back for that orb's next field;
//   - the render screens that inject the field's modules no longer do, since the page loads them;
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
const NEW_WEB = ['/web/phone-term-box.js', '/web/phone-term-field.js'];
const scriptsOf = html => [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/gi)].map(m => m[1]);

// ---------- the shell ----------

test('the page loads the box reader then the field after the terminal\'s look and before its view, each once', () => {
  const srcs = scriptsOf(read('phone.html'));
  NEW_WEB.forEach(src => assert.equal(srcs.filter(s => s === src).length, 1, `${src} is loaded once`));
  const at = src => srcs.indexOf(src);
  assert.ok(at('/web/phone-term-look.js') < at('/web/phone-term-box.js'), 'after the look');
  assert.ok(at('/web/phone-term-box.js') < at('/web/phone-term-field.js'), 'the field needs the box reader, so it comes first');
  assert.ok(at('/web/phone-term-field.js') < at('/web/phone-term.js'), 'the view takes the field module as it loads');
  assert.equal(at('/web/phone-term-field.js') + 1, at('/web/phone-term.js'), 'nothing sits between the field and the view');
  assert.ok(at('/web/phone-term-pick.js') < at('/web/phone-term-field.js'), 'the field reads rows with the picker reader\'s rowOf when it is there');
});

test('both modules are in the listener\'s shell and the service worker\'s, in the same place, and the listener serves the files themselves', async t => {
  const served = phoneServer.ROUTES.filter(r => r.method === 'GET').map(r => r.path);
  NEW_WEB.forEach(src => assert.ok(served.includes(src), `the listener serves ${src}`));
  NEW_WEB.forEach(src => assert.ok(sw.SHELL.includes(src), `the service worker caches ${src}`));
  const order = list => list.filter(p => /^\/web\/phone-term/.test(p));
  assert.deepEqual(order(sw.SHELL), ['/web/phone-term.js', '/web/phone-term-text.js', '/web/phone-term-pick.js', '/web/phone-term-look.js', ...NEW_WEB]);
  assert.deepEqual(order(served).slice(-NEW_WEB.length - 1), ['/web/phone-term-look.js', ...NEW_WEB]);
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  for (const src of NEW_WEB) {
    const r = await ask(port, { path: src });
    assert.equal(r.status, 200, `${src} answered ${r.status}`);
    assert.match(r.headers['content-type'], /^text\/javascript/);
    assert.equal(r.text, read(src.slice(1)), `${src} is the file itself`);
  }
});

test('no render screen injects the typing line\'s modules any more: the page loads them, so each runs once', () => {
  const dir = path.join(ROOT, 'tools', 'render', 'screens');
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = read(path.join('tools', 'render', 'screens', name));
    assert.doesNotMatch(src, /read\(['"]web\/phone-term-(box|field)\.js['"]\)/, `${name} reads a typing line module to inject it`);
  }
});

// ---------- the map ----------

const NEW_FILES = ['web/phone-term-box.js', 'web/phone-term-field.js', 'test/pz-term-box.test.js', 'test/pz-term-field.test.js', 'test/pz-term-send.test.js',
  'test/pz-term-mic.test.js', 'test/pz-header.test.js', 'test/pz-page.test.js', 'test/pz-int.test.js', 'tools/render/screens/pz-field.js', 'tools/render/screens/pz-header.js',
  'tools/render/screens/pz-int.js'];
const rowOf = (readme, file) => (new RegExp(`^\\| \`${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\` \\| (.+) \\|\\r?$`, 'm').exec(readme) || [])[1] || '';

test('every new file of the PZ build has its line in the README map, the lanes\' lines as they wrote them', () => {
  const readme = read('README.md');
  NEW_FILES.forEach(f => assert.ok(rowOf(readme, f), `${f} has a row`));
  assert.match(rowOf(readme, 'web/phone-term-box.js'), /^Claude Code's input line read from the phone terminal's screen: its box \(the 2\.x rules or the old rounded one\)/);
  assert.match(rowOf(readme, 'web/phone-term-field.js'), /^Covort's own typing line in the phone terminal on a touch screen: one native text box over Claude Code's line with iOS's own caret and selection/);
  assert.match(rowOf(readme, 'test/pz-page.test.js'), /narrow home's scroll bar kept so a growing box never wraps again under a new one\.$/);
  assert.match(rowOf(readme, 'tools/render/screens/pz-header.js'), /at 320, 375, 390 and 430 px and docked two panes wide\.$/);
});

test('the map puts the main orb\'s chip beside its name, not under it, and names what each changed module now does', () => {
  const readme = read('README.md');
  assert.match(rowOf(readme, 'web/phone-model-chip.js'), /the main orb's chip beside its name and each own orb's model under its name in the orbs row/);
  assert.equal(rowOf(readme, 'web/phone-orb-tools.js'), 'An orb\'s controls on the remote: the model chip beside its name in the sheet\'s bar, then under it the account pill, Stop, Start again and Close; the main orb\'s chip, Stop and space; and a teammate\'s Suggest and Start my own.');
  assert.match(rowOf(readme, 'test/px-home-models.test.js'), /the main orb's chip beside its name/);
  assert.match(rowOf(readme, 'tools/render/screens/px-home.js'), /an orb's sheet with its chip beside its name\.$/);
  assert.match(rowOf(readme, 'web/phone-viewport.js'), /, and the home's scroll kept while its terminal holds the keyboard\.$/);
  assert.match(rowOf(readme, 'web/phone-term.js'), /Covort's own typing line/);
  assert.match(rowOf(readme, 'web/phone-keys.js'), /never merged/);
  assert.match(rowOf(readme, 'web/phone-term-look.js'), /typing line/);
  assert.match(rowOf(readme, 'web/phone-term-text.js'), /typing line/);
  assert.match(rowOf(readme, 'tools/render/screens/py-int.js'), /coarse pointer/);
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

test('the page\'s viewport tag holds maximum-scale=1, and every render check that fails a text box under 16 px lets data-zoom-held off only under it', () => {
  const tag = /<meta name="viewport" content="([^"]+)">/.exec(read('phone.html'));
  assert.ok(tag, 'phone.html has its viewport tag');
  assert.deepEqual(tag[1].split(/,\s*/), ['width=device-width', 'initial-scale=1', 'maximum-scale=1', 'viewport-fit=cover']);
  const dir = path.join(ROOT, 'tools', 'render', 'screens');
  const checks = [];
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = read(path.join('tools', 'render', 'screens', name));
    for (const m of src.matchAll(/querySelectorAll\('([^']*textarea[^']*)'\)\]\.filter\(([^\n]*?fontSize\) < [^\n]*)/g)) checks.push({ name, filter: m[2], src });
  }
  assert.ok(checks.length >= 4, `the zoom checks found: ${checks.map(c => c.name).join(', ')}`);
  for (const c of checks) {
    assert.match(c.filter, /!\(held && e\.hasAttribute\('data-zoom-held'\)\)/, `${c.name} lets the held field off only under maximum-scale=1`);
    assert.match(c.src, /const held = \(\(document\.querySelector\('meta\[name=viewport\]'\) \|\| \{\}\)\.content \|\| ''\)\.includes\('maximum-scale=1'\)/, `${c.name} reads the tag`);
  }
  assert.ok(checks.some(c => c.name === 'py-int.js'), 'py-int.js is one of them');
});

test('py-int renders on the real page with a coarse pointer that changes nothing else, and proves the zoom check fails on a copy of the page without maximum-scale=1', () => {
  const src = read('tools/render/screens/py-int.js');
  assert.match(src, /function coarsePointer\(\)/, 'its own coarse-pointer stand-in');
  const stub = /function coarsePointer\(\) \{([\s\S]*?)\n\}/.exec(src)[1];
  assert.doesNotMatch(stub, /viewport|meta/, 'the stand-in never touches the viewport tag: the proof is on the real one');
  assert.match(src, /maximum-scale=1/);
  assert.match(src, /kit\.route\('GET \/phone-copy'/, 'a copy of the page is served for the failing half');
});

// ---------- the field on xterm's own rows (found in the full pass: the home with the keyboard up) ----------

test('over the line, the field lies on the row xterm draws, even when the layer rests a device pixel above it', () => {
  const F = require('./fixtures/phone/pz-term-fakes');
  const topWith = st => {
    const r = F.fieldRig({ screen: F.LINE_SCREEN, make: false });
    const text = { ...r.layer, scrollTop: () => st };
    const field = r.fieldMod.createTermField({ win: r.w.win, doc: r.doc, frame: r.frame, box: r.box, dock: r.dock, term: r.term, text, keys: r.keys, sender: r.sender, waits: () => '' });
    r.w.frame();
    const at = { place: field.el.getAttribute('data-place'), top: parseFloat(field.el.style.top), pitch: r.layer.pitch() };
    field.stop();
    return at;
  };
  const whole = topWith(0), past = topWith(0.4), short = topWith(-0.4);
  assert.deepEqual([whole.place, past.place, short.place], ['over', 'over', 'over']);
  assert.ok(Math.abs(past.top - (whole.top - 0.4)) < 0.01, `past a whole row xterm is shifted up by the rest, and the field with it: ${past.top} for ${whole.top}`);
  assert.ok(Math.abs(short.top - whole.top) < 0.01, `a hair above the row xterm shows leaves xterm where it is, so the field stays on its row: ${short.top} for ${whole.top}`);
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

test('the line caps hold: the terminal\'s view, its text layer and the page script at most 800, the field 700, the box reader 350', () => {
  const caps = { 'web/phone-term.js': 800, 'web/phone-term-text.js': 800, 'web/phone.js': 800, 'web/phone-voice.js': 800, 'web/phone-term-field.js': 700, 'web/phone-term-box.js': 350,
    'web/phone-sheet.js': 800, 'web/phone-orb-tools.js': 800, 'web/phone-viewport.js': 800, 'web/phone-keys.js': 800, 'phone.html': 800 };
  for (const [f, most] of Object.entries(caps)) assert.ok(lineCount(f) <= most, `${f} has ${lineCount(f)} lines, more than ${most}`);
});
