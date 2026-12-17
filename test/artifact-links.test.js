'use strict';
// lib/artifact-links.js: claude.ai artifact links found in answers and terminal output (escape codes, pieces split
// across chunks, lines the terminal wrapped), each new one once, the Needs you line it makes, and the links a phone may
// be given. Temp folders only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('../lib/artifact-links.js');
const { looksSecret, stripPaths } = require('../lib/redact.js');
const needs = require('../lib/needs.js');
const { createBus } = require('../lib/parts.js');

const SHORT = 'https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM';
const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const SITE = 'https://claude.site/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const ESC = '\u001b';

const temps = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-pta-links-'));
  temps.push(dir);
  return dir;
}
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

function scanner() {
  const found = [];
  return { found, s: A.createScanner({ onLink: l => found.push(l) }) };
}

test('artifactLink knows the three real shapes and gives each in one written form', () => {
  assert.equal(A.artifactLink(SHORT), SHORT);
  assert.equal(A.artifactLink(PUBLIC), PUBLIC);
  assert.equal(A.artifactLink(SITE), SITE);
  assert.equal(A.artifactLink('http://www.Claude.AI/Public/Artifacts/00000000-0000-4E8A-9B1C-2D3E4F5A6B7C/?utm=x#top'), PUBLIC, 'https, no www, lower case, no query');
  assert.equal(A.artifactLink(`${SHORT}?via=share`), SHORT, 'the short id keeps its case');
  for (const bad of ['https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJARe', 'https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReMx', 'https://claude.ai/chat/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c',
    'https://evil.example.com/claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM', 'https://claude.ai.example.com/artifact/XWVaU5EF6df1Z3nTMJAReM', 'ftp://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM',
    'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7', '', null, 42, `${SHORT} and more`]) {
    assert.equal(A.artifactLink(bad), '', String(bad));
  }
  assert.equal(A.isArtifactLink(PUBLIC), true);
  assert.equal(A.isArtifactLink('https://example.com/page'), false);
});

test('findArtifactLinks gives each link in a text once, in order, and never a piece of a longer word', () => {
  const text = `Here it is: ${PUBLIC}. Also (${SHORT}) and again ${PUBLIC}\nand ${SITE}, not https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReMtoo.`;
  assert.deepEqual(A.findArtifactLinks(text), [PUBLIC, SHORT, SITE]);
  assert.deepEqual(A.findArtifactLinks('nothing here'), []);
  assert.deepEqual(A.findArtifactLinks(undefined), []);
});

test('real artifact links survive the secret checks and path cutting once spared, and nothing else is spared', () => {
  // The bare checks: the public UUID link reads as a key to looksSecret, which is why the phone spares artifact links.
  assert.equal(looksSecret(PUBLIC), true, 'the check this module exists to answer');
  for (const link of [SHORT, PUBLIC, SITE]) {
    const said = `The page is ready at ${link} for you.`;
    assert.equal(looksSecret(A.spareArtifacts(said)), false, link);
    assert.equal(stripPaths(said), said, `${link} is not a path`);
    assert.equal(A.looksSecretBut(said), false);
  }
  const key = 'sk-ant-' + 'a'.repeat(30);
  assert.equal(A.looksSecretBut(`${PUBLIC} ${key}`), true, 'a real key beside a link is still caught');
  assert.equal(A.looksSecretBut('https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7cZZZZ'), true, 'only whole links are spared');
});

test('webLinksIn gives the https and http links of an answer, cut of trailing marks, capped', () => {
  const text = `See ${PUBLIC}, and https://example.com/a?b=1. Also http://example.org/x) and C:/work/page.html and https://example.com/a?b=1`;
  assert.deepEqual(A.webLinksIn(text), [PUBLIC, 'https://example.com/a?b=1', 'http://example.org/x']);
  const many = Array.from({ length: 12 }, (_, i) => `https://example.com/${i}`).join(' ');
  assert.equal(A.webLinksIn(many).length, A.LINKS_MAX);
  assert.equal(A.webLinksIn(`https://example.com/${'a'.repeat(500)}`).length, 0, 'an address too long to be a button');
  assert.deepEqual(A.webLinksIn(null), []);
});

test('the scanner finds a link inside colour codes, cursor moves and an OSC 8 hyperlink', () => {
  const { s, found } = scanner();
  s.push(`${ESC}[2K${ESC}[1A${ESC}[38;2;200;200;200m  Your page: ${ESC}[4m${SHORT}${ESC}[24m${ESC}[39m\r\n`);
  s.push(`${ESC}]8;;${SITE}${ESC}\\Open the page${ESC}]8;;${ESC}\\\r\n`);
  assert.deepEqual(found, [SHORT, SITE]);
});

test('the scanner joins a link split across chunks, even inside an escape code', () => {
  const { s, found } = scanner();
  const raw = `  ${ESC}[1mDone.${ESC}[22m The page: ${PUBLIC}${ESC}[0m\r\n`;
  for (let i = 0; i < raw.length; i += 7) s.push(raw.slice(i, i + 7));
  assert.deepEqual(found, [PUBLIC]);
});

test('the scanner reads a link the terminal wrapped over two or three lines, as a phone-sized grid does', () => {
  const { s, found } = scanner();
  s.push(`  The page is at\r\n  ${PUBLIC.slice(0, 40)}\r\n  ${PUBLIC.slice(40)}\r\n  Open it on your phone.\r\n`);
  s.push(`${ESC}[2K  https://claude.ai/arti\r\n${ESC}[2K  fact/XWVaU5E\r\n${ESC}[2K  F6df1Z3nTMJAReM and more\r\n`);
  assert.deepEqual(found, [PUBLIC, SHORT]);
});

test('the scanner never makes a link from a cut-off one, and tells each link once however often it is drawn', () => {
  const { s, found } = scanner();
  s.push(`  ${PUBLIC.slice(0, 50)}\r\n  and then other words\r\n`);
  s.push(`https://claude.ai/artifact/XWVaU5EF6df1\r\nZ3nTMJAReMtail is longer\r\n`);
  assert.deepEqual(found, [], 'nothing whole was written');
  for (let i = 0; i < 5; i += 1) s.push(`${ESC}[H${ESC}[2J  ${SHORT}\r\n`);
  assert.deepEqual(found, [SHORT], 'a repaint tells it once');
});

test('the scanner keeps a line without its end until it ends, or until flush', () => {
  const { s, found } = scanner();
  s.push(`  ${SHORT}`);
  assert.deepEqual(found, [], 'a line still being written may grow');
  s.flush();
  assert.deepEqual(found, [SHORT]);
});

test('the scanner stays small: a run with no line end is cut, and a listener that throws stops nothing', () => {
  let calls = 0;
  const s = A.createScanner({ onLink: () => { calls += 1; throw new Error('boom'); } });
  s.push('x'.repeat(A.LINE_MAX * 3));
  s.push(`${ESC}]8;;${'y'.repeat(A.LINE_MAX * 3)}`);
  s.push(`\r\n${SHORT}\r\n${PUBLIC}\r\n`);
  assert.equal(calls, 2);
  assert.throws(() => A.createScanner({}), /needs a function/);
});

test('the seen list remembers links on disk, at most SEEN_MAX, and starts empty from a broken file', () => {
  const dir = tempDir();
  const file = path.join(dir, 'artifacts.json');
  const seen = A.createSeen({ file });
  assert.equal(seen.has(SHORT), false);
  assert.equal(seen.add(SHORT), true, 'new');
  assert.equal(seen.add(SHORT), false, 'already seen');
  assert.equal(A.createSeen({ file }).has(SHORT), true, 'kept on disk');
  const many = A.createSeen({ file, max: 3 });
  ['a', 'b', 'c', 'd'].forEach(x => many.add(`${SHORT}?${x}`));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).seen.length, 3);
  fs.writeFileSync(file, '{not json');
  assert.equal(A.createSeen({ file }).has(SHORT), false);
  assert.throws(() => A.createSeen({}), /needs the file/);
  const lost = A.createSeen({ file: path.join(dir, 'missing-folder', 'x', '\u0000bad') });
  assert.equal(lost.add(SHORT), true, 'a file that cannot be written still remembers for this run');
  assert.equal(lost.has(SHORT), true);
});

test('lineFor makes one Needs you line the list takes, the same for the same link', () => {
  const line = A.lineFor({ orb: 'o1', orbName: 'calendar: sync button', link: PUBLIC });
  assert.equal(line.kind, 'artifact');
  assert.equal(line.text, 'Calendar shared a claude.ai page.', 'a link seen only in raw terminal output claims no more than that');
  assert.equal(A.lineFor({ orb: 'o1', orbName: 'calendar: sync button', link: PUBLIC, from: 'answer' }).text, 'Calendar made a page for you to review.', 'the orb\'s own answer gave it');
  assert.equal(A.lineFor({ orb: 'o1', orbName: 'Shop', link: SITE }).text, 'Shop shared a claude.site page.');
  assert.deepEqual(line.buttons, ['open-link', 'dismiss']);
  assert.equal(line.data.link, PUBLIC);
  assert.equal(line.detail, 'It opens on claude.ai.');
  assert.equal(A.lineFor({ orb: 'o1', orbName: 'Shop', link: SITE }).detail, 'It opens on claude.site.');
  assert.equal(line.dedupe, `artifact|${PUBLIC}`);
  assert.equal(needs.validateLine({ ...line, id: 'x' }).ok, true);
  assert.equal(A.lineFor({ orb: 'main', orbName: 'Main orb', link: SHORT }).text, 'The main orb shared a claude.ai page.');
  assert.equal(A.lineFor({ orb: 'o2', orbName: '', link: SHORT, from: 'answer' }).text, 'An orb made a page for you to review.');
  assert.equal(A.lineFor({ orb: 'o2', orbName: '§§§', link: SHORT }).text, 'An orb shared a claude.ai page.');
  for (const from of ['answer', 'terminal']) assert.equal(needs.validateLine({ ...A.lineFor({ orb: 'o2', orbName: 'Shop', link: SITE, from }), id: 'x' }).ok, true, from);
  assert.equal(A.lineFor({ orb: 'o2', orbName: 'x'.repeat(200), link: SHORT }).text.length <= 140, true);
  assert.equal(A.lineFor({ orb: 'o2', orbName: 'Shop', link: 'https://example.com' }), null, 'only artifact links');
});

// ---------- the watch a part starts: each orb's terminal and the main orb's, into Needs you ----------
function watchRig(t, more = {}) {
  const dataDir = tempDir();
  const problems = [];
  const store = needs.createStore({ file: path.join(dataDir, 'needs.json') });
  const timers = [];
  const listeners = {};
  const tap = { on: (name, fn) => { listeners[name] = fn; return () => { delete listeners[name]; }; } };
  let tapNow = null;
  const waits = new Map();
  let waitId = 0, scans = 0;
  const ctx = { dataDir, problems, bus: createBus(l => problems.push(l)), needs: store, hub: { termTap: () => tapNow }, ...more };
  const w = A.startWatch(ctx, {
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearInterval: id => { timers[id - 1] = null; },
    setTimeout: (fn, ms) => { waitId += 1; waits.set(waitId, { fn, ms }); return waitId; }, clearTimeout: id => waits.delete(id),
    onScan: () => { scans += 1; },
  });
  t.after(() => w.stop());
  // The scan's moment passes: every waiting scan runs.
  const tick = () => { const due = [...waits.values()]; waits.clear(); due.forEach(x => x.fn()); };
  return { ctx, w, store, timers, waits, listeners, problems, tick, scans: () => scans, giveTap: () => { tapNow = tap; }, file: path.join(dataDir, 'artifacts.json') };
}
const rec = (orbId, name) => ({ key: `fable#${orbId}`, orbId, name, boardName: 'Fable 2' });

test('a link in an orb\'s terminal makes one Needs you line, named for the orb, and is remembered on disk', t => {
  const r = watchRig(t);
  const calendar = rec('o1', 'Calendar: sync button');
  r.ctx.bus.emit('term-data', calendar, `  Published: ${PUBLIC}\r\n`);
  r.ctx.bus.emit('term-data', calendar, `${ESC}[2K  Published: ${PUBLIC}\r\n`);
  r.ctx.bus.emit('term-data', rec('o2', 'Shop'), `  same page ${PUBLIC}\r\n`);
  assert.equal(r.store.list().length, 0, 'nothing is scanned until its moment');
  r.tick();
  const lines = r.store.list();
  assert.equal(lines.length, 1, 'one link, one line, whichever orb draws it again');
  assert.deepEqual([lines[0].kind, lines[0].orb, lines[0].text, lines[0].data.link], ['artifact', 'o1', 'Calendar shared a claude.ai page.', PUBLIC]);
  assert.deepEqual(JSON.parse(fs.readFileSync(r.file, 'utf8')).seen, [PUBLIC]);
  r.store.act(lines[0].id, 'dismiss');
  r.ctx.bus.emit('term-data', rec('o3', 'Other'), `  again ${PUBLIC}\r\n`);
  r.tick();
  assert.equal(r.store.list().length, 0, 'Done stays done when the link is drawn again');
  r.ctx.bus.emit('term-data', { key: 'k', orbId: 'o9', name: '', boardName: 'Fable 2' }, `${SHORT}`);
  r.ctx.bus.emit('term-exit', { key: 'k', orbId: 'o9' }, 0);
  assert.equal(r.store.list()[0].text, 'Fable 2 shared a claude.ai page.', 'a line still being written counts once its terminal exits');
});

test('the main orb\'s terminal is heard once it has one, asked again every few seconds until then', t => {
  const r = watchRig(t);
  assert.equal(r.timers.length, 1);
  assert.equal(r.timers[0].ms, A.RETRY_MS);
  r.timers[0].fn();
  assert.equal(r.listeners.data, undefined, 'no terminal yet');
  r.giveTap();
  r.timers[0].fn();
  assert.equal(typeof r.listeners.data, 'function');
  assert.equal(r.timers[0], null, 'it stops asking once it hears');
  r.listeners.data(`  ${SHORT}\r\n`);
  r.tick();
  assert.equal(r.store.list()[0].text, 'The main orb shared a claude.ai page.');
  assert.equal(r.store.list()[0].orb, 'main');
});

test('a link a closed orb drew stays seen; without the Needs you list nothing is lost for good', t => {
  const r = watchRig(t, { needs: null });
  r.ctx.bus.emit('term-data', rec('o1', 'Calendar'), `  ${PUBLIC}\r\n`);
  r.tick();
  assert.equal(fs.existsSync(r.file), false, 'not seen until a line was made');
  r.ctx.needs = r.store;
  r.ctx.bus.emit('orb-closed', rec('o1', 'Calendar'));
  r.ctx.bus.emit('term-data', rec('o1', 'Calendar'), `  ${PUBLIC}\r\n`);
  r.tick();
  assert.equal(r.store.list().length, 1, 'a new scanner for the orb, and the list now takes it');
  assert.ok(r.problems.some(p => /Needs you list/.test(p)), r.problems.join(' | '));
});

test('startWatch refuses a shell without a bus or a data folder, and stop ends every listener', t => {
  assert.throws(() => A.startWatch({}), /needs the shell's bus and data folder/);
  assert.throws(() => A.startWatch({ bus: createBus(), dataDir: 'relative' }), /needs the shell's bus and data folder/);
  const r = watchRig(t);
  r.giveTap();
  r.timers[0].fn();
  r.w.stop();
  assert.equal(r.listeners.data, undefined);
  assert.equal(r.ctx.bus.emit('term-data', rec('o1', 'C'), `${PUBLIC}\r\n`), 0);
});

test('a repaint storm costs one scan a moment, of its newest part only, and a burst with no claude.ai in it is not scanned', t => {
  const r = watchRig(t);
  const orb = rec('o1', 'Calendar');
  const frame = `${ESC}[H${ESC}[2J${'  a line the screen draws again and again\r\n'.repeat(40)}`;
  for (let i = 0; i < 2000; i += 1) r.ctx.bus.emit('term-data', orb, frame);
  assert.equal(r.waits.size, 1, 'one scan waits for the whole burst');
  assert.equal([...r.waits.values()][0].ms, A.SCAN_MS);
  r.tick();
  assert.equal(r.scans(), 0, 'no claude.ai in it: nothing to look for');
  for (let i = 0; i < 2000; i += 1) r.ctx.bus.emit('term-data', orb, frame);
  r.ctx.bus.emit('term-data', orb, `  Your page: ${PUBLIC}\r\n`);
  r.tick();
  assert.equal(r.scans(), 1);
  assert.equal(r.store.list().length, 1, 'the newest part, which holds the link, is the part scanned');
  assert.ok(r.w.scanned() <= A.SCAN_MAX, `${r.w.scanned()} characters scanned`);
});

test('a link split between two bursts is still found, and an orb that exits is scanned at once', t => {
  const r = watchRig(t);
  const orb = rec('o1', 'Calendar');
  r.ctx.bus.emit('term-data', orb, '  Your page: https://cla');
  r.tick();
  r.ctx.bus.emit('term-data', orb, `ude.ai/artifact/${SHORT.split('/').pop()}\r\n`);
  r.tick();
  assert.equal(r.store.list().length, 1);
  r.ctx.bus.emit('term-data', rec('o2', 'Shop'), `  ${PUBLIC}`);
  r.ctx.bus.emit('term-exit', rec('o2', 'Shop'), 0);
  assert.equal(r.store.list().length, 2, 'no wait at exit');
});

test('an answer\'s links on the board make their lines at the orb\'s next status, each answer read once', t => {
  let reads = 0;
  const answers = [{ at: 5, links: [SHORT, 'https://example.com/a'] }];
  const board = { read: () => { reads += 1; return { orbs: { 'fable#o1': { name: 'Calendar', answers: [...answers] } } }; } };
  const r = watchRig(t, { board });
  r.ctx.bus.emit('status', rec('o1', 'Calendar'), 'done');
  assert.deepEqual(r.store.list().map(l => [l.orb, l.data.link]), [['o1', SHORT]]);
  r.ctx.bus.emit('status', rec('o1', 'Calendar'), 'idle');
  assert.equal(r.store.list().length, 1, 'the same answer adds nothing');
  answers.push({ at: 9, links: [`${PUBLIC}?from=answer`] }, 'junk');
  r.ctx.bus.emit('status', rec('o1', 'Calendar'), 'done');
  assert.deepEqual(r.store.list().map(l => l.data.link), [SHORT, PUBLIC]);
  r.ctx.board = { read: () => { throw new Error('busy'); } };
  r.ctx.bus.emit('status', rec('o1', 'Calendar'), 'done');
  r.ctx.board = null;
  r.ctx.bus.emit('status', rec('o1', 'Calendar'), 'done');
  r.ctx.bus.emit('status', null, 'done');
  assert.equal(r.store.list().length, 2, 'a board that cannot be read changes nothing');
  assert.ok(reads >= 3);
});

// Security review fix 1: a link only seen in raw terminal output claims less, and the orb's own answer is preferred.
test('a link its terminal showed first is told again in the answer\'s words when the answer gives it, in the same place; Done stays done', t => {
  const answers = [];
  const board = { read: () => ({ orbs: { 'fable#o1': { name: 'Calendar', answers: [...answers] } } }) };
  const r = watchRig(t, { board });
  const calendar = rec('o1', 'Calendar');
  r.ctx.bus.emit('term-data', calendar, `  Published: ${PUBLIC}\r\n  also ${SHORT}\r\n`);
  r.tick();
  assert.deepEqual(r.store.list().map(l => l.text), ['Calendar shared a claude.ai page.', 'Calendar shared a claude.ai page.']);
  r.store.act(r.store.list()[1].id, 'dismiss');
  answers.push({ at: 7, links: [SHORT, PUBLIC] });
  r.ctx.bus.emit('status', calendar, 'done');
  assert.deepEqual(r.store.list().map(l => [l.data.link, l.text]), [[PUBLIC, 'Calendar made a page for you to review.']],
    'the answer\'s words replace the line still listed; the one cleared with Done does not come back');
  r.ctx.bus.emit('term-data', calendar, `  again ${PUBLIC}\r\n`);
  r.tick();
  assert.equal(r.store.list()[0].text, 'Calendar made a page for you to review.', 'the terminal drawing it again changes nothing');
  answers.push({ at: 9, links: [PUBLIC] });
  r.ctx.bus.emit('status', calendar, 'done');
  assert.equal(r.store.list().length, 1, 'told once from the answer');
});
