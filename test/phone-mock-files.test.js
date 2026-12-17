'use strict';
// lib/phone-mock.js with the files an orb writes beside its pages: .png, .jpg, .jpeg, .webp, .svg and .pdf open from a
// finished line too, under the same folder and size rules, a PDF without the sandbox that keeps a browser from drawing
// it, and each mock says what it is (a page, a picture or a PDF). Temp folders only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../lib/phone-mock.js');

const temps = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-pta-mock-'));
  temps.push(dir);
  return dir;
}
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

const finished = mock => ({ id: 'l1', kind: 'finished', orb: 'o1', data: { mock } });
const SAY = { noMock: 'There is no mock for this line.', notHere: 'There is nothing here.', bigMock: 'That file is larger than 5 MB, so it opens only on the computer.' };

function fakeRes() {
  const r = { status: 0, headers: {}, body: null };
  return Object.assign(r, { writeHead(status, headers) { r.status = status; r.headers = { ...headers }; }, end(body) { r.body = body === undefined ? null : body; } });
}

function mocksFor(page) {
  const sent = [];
  const mocks = M.createMocks({ now: () => 1000, pageFor: () => page, send: (res, status, json) => { sent.push({ status, json }); res.writeHead(status, {}); res.end(); }, security: { 'x-content-type-options': 'nosniff' }, say: SAY });
  return { mocks, sent };
}

test('a picture or a PDF an orb wrote in the work folder is a mock; other files and other folders are not', () => {
  const work = tempDir(), away = tempDir();
  const names = ['shot.png', 'photo.jpg', 'photo.JPEG', 'art.webp', 'icon.svg', 'plan.pdf', 'page.html', 'notes.txt', 'data.json', 'clip.gif'];
  names.forEach(n => fs.writeFileSync(path.join(work, n), 'x'));
  fs.writeFileSync(path.join(away, 'plan.pdf'), 'x');
  const ok = names.filter(n => M.mockOf(finished(path.join(work, n)), work));
  assert.deepEqual(ok, ['shot.png', 'photo.jpg', 'photo.JPEG', 'art.webp', 'icon.svg', 'plan.pdf', 'page.html']);
  assert.equal(M.mockOf(finished(path.join(away, 'plan.pdf')), work), '', 'outside the work folder');
  assert.equal(M.mockOf(finished('plan.pdf'), work), '', 'not a whole path');
  assert.equal(M.mockOf({ ...finished(path.join(work, 'plan.pdf')), kind: 'question' }, work), '', 'only a finished line');
});

test('mockKindOf names what a mock is', () => {
  assert.equal(M.mockKindOf('C:/w/page.html'), 'page');
  assert.equal(M.mockKindOf('/w/page.HTM'), 'page');
  for (const n of ['a.png', 'a.jpg', 'a.jpeg', 'a.webp', 'a.svg']) assert.equal(M.mockKindOf(`/w/${n}`), 'picture', n);
  assert.equal(M.mockKindOf('/w/a.pdf'), 'pdf');
  assert.equal(M.mockKindOf('/w/a.txt'), '');
  assert.equal(M.mockKindOf(undefined), '');
});

test('a PDF opens as its own page by its key, without the sandbox that keeps a browser from drawing it, and runs no script', () => {
  const work = tempDir();
  const pdf = path.join(work, 'plan.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4 made up');
  const { mocks } = mocksFor(pdf);
  const start = fakeRes();
  mocks.start(start, 'l1');
  assert.equal(start.status, 302);
  const m = /^\/api\/phone\/mock\/l1\/([A-Za-z0-9_-]{22})\/plan\.pdf$/.exec(start.headers.location);
  assert.ok(m, start.headers.location);
  assert.equal(mocks.granted({ id: 'l1', key: m[1] }), true);
  const got = fakeRes();
  mocks.file(got, { id: 'l1', key: m[1], rel: 'plan.pdf' });
  assert.equal(got.status, 200);
  assert.equal(got.headers['content-type'], 'application/pdf');
  assert.equal(String(got.body), '%PDF-1.4 made up');
  const csp = got.headers['content-security-policy'];
  assert.doesNotMatch(csp, /sandbox/);
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /script-src/, 'no script may run');
  assert.equal(got.headers['x-content-type-options'], 'nosniff');
});

test('a picture is served as itself, sandboxed as a page is', () => {
  const work = tempDir();
  const png = path.join(work, 'shot.png');
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const { mocks } = mocksFor(png);
  const got = fakeRes();
  mocks.file(got, { id: 'l1', key: 'k', rel: 'shot.png' });
  assert.equal(got.status, 200);
  assert.equal(got.headers['content-type'], 'image/png');
  assert.equal(got.headers['content-security-policy'], 'sandbox allow-scripts');
});

test('a picture or a PDF over 5 MB opens only on the computer, as a page does', () => {
  const work = tempDir();
  const big = path.join(work, 'big.pdf');
  fs.writeFileSync(big, Buffer.alloc(M.MOCK_MAX + 1));
  const { mocks, sent } = mocksFor(big);
  mocks.file(fakeRes(), { id: 'l1', key: 'k', rel: 'big.pdf' });
  assert.deepEqual(sent, [{ status: 413, json: { error: SAY.bigMock } }]);
});
