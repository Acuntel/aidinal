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
