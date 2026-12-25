'use strict';
// The joins of the PY build (PYC, PYT and PYF merged on build/PYX), each where two packages meet:
//   - the page loads the five new modules where each needs to be, and the phone listener and the service worker hold
//     them in the shell, so an installed phone opens with all of them;
//   - phone.html keeps no rule for the picker keys or xterm's own scroll bar, and no word of keys at the dock's left:
//     web/phone-term-look.js carries the picker keys, which a key wait whose picker cannot be read still uses;
//   - LEAD is one string in the sheet, the attach module and the files route, and a line on its way with files is
//     settled by the very words the computer typed for it, with or without words of its own;
//   - send dims while the box is empty and holds no chip, so a refusal line with no chip leaves it dimmed;
//   - every new file has its README line, and the line caps hold.
// The server runs on port 0 with temp folders and a made-up computer; nothing reaches a real terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const uploads = require('../lib/phone-uploads');
const phoneServer = require('../lib/phone-server');
const sw = require('../web/phone-sw.js');
const look = require('../web/phone-term-look.js');
const { phoneCtx, addOrb, standInHub, ask, startServer, pairPhone } = require('./fixtures/phone/stand-ins');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const NEW_WEB = ['/web/phone-viewport.js', '/web/phone-term-text.js', '/web/phone-term-pick.js', '/web/phone-term-look.js', '/web/phone-attach.js'];
const NEW_FILES = ['lib/phone-uploads.js', 'web/phone-viewport.js', 'web/phone-term-text.js', 'web/phone-term-pick.js', 'web/phone-term-look.js', 'web/phone-attach.js',
  'test/py-composer.test.js', 'test/py-viewport.test.js', 'test/py-term-text.test.js', 'test/py-term-pick.test.js', 'test/py-term-caret.test.js',
  'test/phone-uploads.test.js', 'test/py-say-files.test.js', 'test/phone-attach-page.test.js', 'test/py-int.test.js',
  'tools/render/screens/py-composer.js', 'tools/render/screens/py-attach.js', 'tools/render/screens/py-int.js'];
const ORB = 'pc1_orb_estimates';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x20), Buffer.from('\n%%EOF\n')]);
const scriptsOf = html => [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/gi)].map(m => m[1]);
const lineCount = rel => read(rel).split(/\r?\n/).length - (read(rel).endsWith('\n') ? 1 : 0);
// phone.html's style block with its comments taken out, so a rule is found only where it really is
const phoneCss = () => (/<style>([\s\S]*?)<\/style>/i.exec(read('phone.html')) || ['', ''])[1].replace(/\/\*[\s\S]*?\*\//g, '');

// ---------- the shell ----------

test('the page loads the viewport before the page script, the terminal\'s three modules between its keys and its view, and the attach module after the microphone', () => {
  const srcs = scriptsOf(read('phone.html'));
  NEW_WEB.forEach(src => assert.equal(srcs.filter(s => s === src).length, 1, `${src} is loaded once`));
  const at = src => srcs.indexOf(src);
  assert.ok(at('/web/phone-viewport.js') < at('/phone.js'), 'the visible part of the screen is followed before the page draws');
  assert.ok(at('/web/phone-viewport.js') < at('/web/phone-term.js'), 'and is there whenever the terminal asks it to look again');
  for (const src of ['/web/phone-term-text.js', '/web/phone-term-pick.js', '/web/phone-term-look.js']) {
    assert.ok(at('/web/phone-keys.js') < at(src) && at(src) < at('/web/phone-term.js'), `${src} sits after the keys and before the view`);
  }
  assert.ok(at('/web/phone-voice.js') < at('/web/phone-attach.js'), 'the + boots after the microphone, which puts itself in the same field');
});

test('every script the page loads is in the listener\'s shell and the service worker\'s, so an installed phone opens with all of them', async t => {
  const srcs = scriptsOf(read('phone.html'));
  const served = new Set(phoneServer.ROUTES.filter(r => r.method === 'GET').map(r => r.path));
  srcs.forEach(src => assert.ok(served.has(src), `the listener serves ${src}`));
  srcs.forEach(src => assert.ok(sw.SHELL.includes(src), `the service worker caches ${src}`));
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  for (const src of NEW_WEB) {
    const r = await ask(port, { path: src });
    assert.equal(r.status, 200, `${src} answered ${r.status}`);
    assert.equal(r.text, read(src.slice(1)), `${src} is the file itself`);
  }
});

// ---------- the terminal's look ----------

test('phone.html keeps no picker keys, no rule for xterm\'s own scroll bar and no microphone pushed right; the look module carries what is still needed', () => {
  const css = phoneCss();
  assert.doesNotMatch(css, /\.term-pick|\.term-key/, 'the picker row\'s look is the look module\'s alone');
  assert.doesNotMatch(css, /xterm-scrollable-element/, 'the text layer is the scroller: xterm\'s bar is not drawn');
  const voice = /\.term-voice\s*\{([^}]*)\}/.exec(css);
  assert.ok(voice, 'the microphone\'s box keeps its own rule');
  assert.doesNotMatch(voice[1], /margin-left/, 'the dock lines the + and the microphone up at its right');
  assert.doesNotMatch(read('phone.html'), /picker keys at its left|picker keys give way/, 'no comment speaks of keys at the dock\'s left');
  assert.match(look.STYLE, /\.term-pick\{/);
  assert.match(look.STYLE, /\.term-key\{/);
  assert.match(look.STYLE, /\.term-key-enter\{/);
  assert.match(look.STYLE, /\.term-box \.xterm-scrollable-element>\.scrollbar\{display:none !important\}/);
  assert.match(look.STYLE, /\.term-dock\{justify-content:flex-end\}/);
  assert.match(look.STYLE, /prefers-reduced-motion:reduce\)\{.*\.term-pick,\.term-key\{transition:none\}/, 'the keys still keep still under reduced motion');
});

test('send shows only with something to send: hidden in the row shape, shown with a chip (a refusal line with no chip leaves it hidden), never dimmed', () => {
  const rules = require('../web/phone-compose.js').STYLE.split('}').map(r => r.trim());
  assert.ok(rules.includes('form.composer .msg-box[data-shape="row"] .send{display:none'), 'empty: no arrow');
  assert.ok(rules.includes('form.composer:has(.attach-chip) .msg-box[data-shape="row"] .send{display:grid'), 'a photo or file attached: the arrow');
  assert.doesNotMatch(phoneCss(), /attach-chips > \*/, 'the chips box holds a hidden refusal row even with no chip');
  assert.match(read('web/phone-attach.js'), /make\(doc, 'div', 'attach-chip', /, 'the attach module draws each chip as .attach-chip, so a refusal row is no chip');
});

// ---------- LEAD ----------

async function computer(t) {
  const typed = [];
  const ctx = phoneCtx(t, { typeWhenReady: (rec, words) => { typed.push({ orb: rec.orbId, words }); return 'typed'; } });
  ctx.hub = standInHub(ctx.bus);
  addOrb(ctx, { orbId: ORB, status: { name: 'Estimates: room quantities', workspace: 'restomo', state: 'idle' } }).term = { write() {} };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const origin = `http://127.0.0.1:${port}`;
  const file = (orb, bytes, type) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: `/api/phone/orb/${orb}/files`, setHost: false,
      headers: { host: `127.0.0.1:${port}`, origin, cookie, 'content-type': type, 'content-length': bytes.length } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
    });
    req.on('error', reject);
    req.end(bytes);
  });
  const say = body => ask(port, { method: 'POST', path: '/api/phone/say', body, cookie, origin });
  return { ctx, typed, file, say };
}

// The words a bracketed paste carries, as Claude Code's transcript keeps them.
const unpasted = words => words.replace(/^\u001b\[200~/, '').replace(/\u001b\[201~$/, '');

test('LEAD is one string in the sheet, the attach module and the files route, and the computer starts its file lines with it', () => {
  globalThis.window = globalThis;
  try {
    delete require.cache[require.resolve('../web/phone-attach.js')];
    const attach = require('../web/phone-attach.js');
    const sheet = require('../web/phone-sheet.js');
    assert.equal(uploads.LEAD, 'I attached');
    assert.deepEqual([attach.LEAD, sheet.LEAD], [uploads.LEAD, uploads.LEAD]);
  } finally { delete globalThis.window; delete globalThis.AidinalPhoneAttach; }
});

test('a line on its way with files is settled by the very words the computer typed for it, with words of its own or none', async t => {
  const sheet = require('../web/phone-sheet.js');
  const { ctx, typed, file, say } = await computer(t);
  const photo = await file(ORB, PNG, 'image/png');
  const pdf = await file(ORB, PDF, 'application/pdf');
  assert.equal((await say({ text: 'Price the drying from these.', to: ORB, id: '00000000-0000-4000-8000-0000000000c1', files: [photo.id, pdf.id] })).status, 200);
  const main = await file('main', PDF, 'application/pdf');
  assert.equal((await say({ text: '', id: '00000000-0000-4000-8000-0000000000c2', files: [main.id] })).status, 200);
  const own = unpasted(typed[0].words), toMain = ctx.hub.calls[0][0];
  assert.match(own, /^Price the drying from these\.\n\nI attached 2 files through Covort\./);
  assert.match(toMain, /^I attached a file through Covort\./);
  const line = (id, key, text, files) => ({ id, key, text, files, state: 'sent', sentAt: 1, seen: [] });
  const pending = [line('p1', ORB, 'Price the drying from these.', [photo.id, pdf.id]), line('p2', 'main', '', [main.id])];
  const state = feed => ({ orbs: [{ id: ORB, own: true, feed }], chat: [] });
  const none = sheet.settlePending(state([]), { pending, mainFeed: { key: 'main', items: [] } }, 2);
  assert.deepEqual(none.map(l => l.id), ['p1', 'p2'], 'with no real line yet, both stay');
  // Each orb's Plain shows the line the computer typed for it: the lines on their way are settled by those.
  const left = sheet.settlePending(state([{ id: 'f1', k: 'you', text: own }]), { pending, mainFeed: { key: 'main', items: [{ id: 'm1', k: 'you', text: toMain }] } }, 2);
  assert.deepEqual(left.map(l => l.id), [], 'both lines found their real lines');
  const other = sheet.settlePending(state([{ id: 'f2', k: 'you', text: 'Price the drying from these. And the hall too.' }]), { pending, mainFeed: { key: 'main', items: [] } }, 2);
  assert.deepEqual(other.map(l => l.id), ['p1', 'p2'], 'a message that only starts with the same words is another one');
});

// ---------- the map and the caps ----------

test('every new file of the PY build has its line in the README map', () => {
  const readme = read('README.md');
  NEW_FILES.forEach(f => assert.match(readme, new RegExp(`^\\| \`${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\` \\| \\S`, 'm'), `${f} has a row`));
});

test('the line caps hold: the page script and main.js at most 800 lines, the New orb page at most 400, and every new module under 800', () => {
  assert.ok(lineCount('web/phone.js') <= 800, `web/phone.js has ${lineCount('web/phone.js')} lines`);
  assert.ok(lineCount('main.js') <= 800, `main.js has ${lineCount('main.js')} lines`);
  assert.ok(lineCount('web/phone-new.js') <= 400, `web/phone-new.js has ${lineCount('web/phone-new.js')} lines`);
  ['lib/phone-uploads.js', 'lib/phone-server.js', 'web/phone-sheet.js', 'web/phone-term.js', 'web/phone-term-text.js', 'web/phone-attach.js', 'web/phone-viewport.js']
    .forEach(f => assert.ok(lineCount(f) <= 800, `${f} has ${lineCount(f)} lines`));
});
