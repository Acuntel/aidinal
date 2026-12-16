'use strict';
// The main orb's session engine (lib/main-term.js), what goes in and out: words typed as one bracketed paste with Enter
// 600 ms later once this start's session.json is there, Enter only after its own paste, words a start leaves reported and
// kept, the person's keys, the size, and the output kept for a page that opens late and given in pieces a page event
// carries. It runs on the fake terminal (test/fixtures/main-term/pty.js) and a fake clock; folders are temp folders.
// Its start, resume, beat and end are in test/main-term-start.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sizeOf } = require('../lib/doors.js');
const { termRig: rig, paste } = require('./fixtures/main-term/rig.js');

test('words go as one bracketed paste once ready, and Enter follows 600 ms later; the next words wait for that Enter', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  const first = t.term.type('Plan the week.', { enter: true, id: 7 });
  const second = t.term.type('Then tell Sonnet.', { enter: true });
  assert.deepEqual([first.queued, second.queued, first.id], [true, true, 7]);
  t.ready();
  const p = t.pty.last();
  assert.deepEqual(p.written, [paste('Plan the week.')]);
  t.clock.tick(599);
  assert.deepEqual(p.written, [paste('Plan the week.')], 'no Enter before 600 ms');
  t.clock.tick(1);
  assert.deepEqual(p.written, [paste('Plan the week.'), '\r', paste('Then tell Sonnet.')]);
  t.clock.tick(600);
  assert.deepEqual(p.written.slice(-1), ['\r']);
  assert.deepEqual(t.of('typed').map(x => [x.id, x.words, x.enter]), [[7, 'Plan the week.', true], [second.id, 'Then tell Sonnet.', true]]);
  assert.equal(t.term.state().pending, 0);
  const now = t.term.type('One more.', { enter: true });
  assert.equal(now.queued, false, 'once ready, words go in at once');
  assert.equal(p.written[p.written.length - 1], paste('One more.'));
});

test('words without Enter are pasted and left in the prompt, and the next ones follow at once', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.term.type('half a thought ', {});
  t.term.type('and the rest', { enter: false });
  assert.deepEqual(t.pty.last().written, [paste('half a thought '), paste('and the rest')]);
  assert.deepEqual(t.of('typed').map(x => x.enter), [false, false]);
  assert.deepEqual(t.clock.active().timeouts, 0);
});

test('Enter follows only its own paste: a restart in between gives the new start the whole message again', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  const old = t.pty.last();
  t.term.type('Plan the week.', { enter: true, id: 'm1' });
  assert.deepEqual(old.written, [paste('Plan the week.')]);
  t.term.restart({ fresh: false });
  t.clock.tick(600);
  assert.deepEqual(old.written, [paste('Plan the week.')], 'the old start never gets the Enter');
  const now = t.pty.last();
  assert.notEqual(now, old);
  assert.deepEqual(now.written, [], 'nothing before the new start is ready');
  assert.equal(t.of('typed').length, 0, 'a paste without its Enter is not typed');
  t.ready();
  t.clock.tick(600);
  assert.deepEqual(now.written, [paste('Plan the week.'), '\r']);
  assert.deepEqual(t.of('typed').map(x => x.id), ['m1']);
});

test('words left when Claude Code exits are reported and kept for the next start, never dropped', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  t.term.type('Plan the week.', { enter: true, id: 'a' });
  t.term.type('Then tell Sonnet.', { enter: true, id: 'b' });
  t.pty.last().data('Goodbye.\r\n');
  t.pty.last().exit(1);
  const [ended] = t.of('exit');
  assert.deepEqual(ended.left.map(x => x.id), ['a', 'b']);
  assert.deepEqual([ended.code, ended.ready, ended.stopped], [1, false, false]);
  assert.equal(t.term.state().running, false);
  assert.equal(t.term.state().pending, 2);
  assert.equal(t.term.state().ended, t.clock.now());
  assert.deepEqual(t.term.state().exit, { code: 1, kind: 'other' });
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.clock.tick(600);
  assert.deepEqual(t.pty.last().written, [paste('Plan the week.'), '\r', paste('Then tell Sonnet.')]);
});

test('a paste whose Enter an exit cut is reported as left and goes again whole', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.term.type('Plan the week.', { enter: true, id: 'a' });
  t.pty.last().exit(0);
  assert.deepEqual(t.of('exit')[0].left, [{ id: 'a', words: 'Plan the week.', enter: true }]);
  assert.deepEqual(t.of('exit')[0].kind, 'none', 'a clean exit is no failure');
  t.clock.tick(600);
  assert.deepEqual(t.clock.active(), { timeouts: 0, intervals: 0 }, 'no Enter and no beat are left after an exit');
  assert.deepEqual(t.term.drop().map(x => x.id), ['a'], 'drop gives back what it drops');
  assert.equal(t.term.state().pending, 0);
});

test('words are refused with one sentence when empty, too long, holding a control character, or too many wait', () => {
  const t = rig();
  assert.match(t.term.type('', { enter: true }).error, /^Type something first\.$/);
  assert.match(t.term.type(42, { enter: true }).error, /^Type something first\.$/);
  assert.match(t.term.type('x'.repeat(16 * 1024 + 1), { enter: true }).error, /at most 16 KB\.$/);
  assert.match(t.term.type('Stop\x1b[201~\r/exit', { enter: true }).error, /^The words hold a control character, so nothing was typed\.$/);
  assert.match(t.term.type('a\u0007b', {}).error, /control character/);
  assert.equal(t.term.type('Two lines\nand a\ttab.', { enter: true }).ok, true, 'line breaks and tabs are words');
  for (let i = 1; i < 100; i += 1) assert.equal(t.term.type(`Message ${i}.`, {}).ok, true);
  assert.match(t.term.type('One too many.', {}).error, /^The main orb already has 100 messages waiting for its Claude Code to start\.$/);
});

test('keys go to Claude Code only while it runs, at most 16 KB at a time', () => {
  const t = rig();
  assert.match(t.term.write('y').error, /^The main orb's Claude Code is not running\.$/);
  t.term.start({ cols: 80, rows: 24 });
  assert.deepEqual(t.term.write('\x1b'), { ok: true }, 'keys go before the session starts too, for its own questions');
  assert.match(t.term.write('x'.repeat(16 * 1024 + 1)).error, /at most 16 KB/);
  assert.match(t.term.write(7).error, /^Keys for the terminal come as text\.$/);
  assert.match(t.term.write('').error, /^Keys for the terminal come as text\.$/);
  assert.deepEqual(t.pty.last().written, ['\x1b']);
});

test('a resize while running resizes the terminal, and before a start it is kept for the start', () => {
  const t = rig();
  assert.deepEqual(t.term.resize(120, 40), { ok: true, cols: 120, rows: 40 });
  t.term.start({});
  assert.deepEqual(t.pty.last().size, { cols: 120, rows: 40 }, 'a start with no size takes the last one');
  assert.deepEqual(t.term.resize(5, 2), { ok: true, cols: 20, rows: 6 }, 'never smaller than 20 by 6');
  assert.deepEqual(t.term.resize(9000, 9000), { ok: true, cols: 1000, rows: 500 });
  assert.deepEqual(t.pty.last().size, { cols: 1000, rows: 500 });
  assert.match(t.term.resize('80', 24).error, /^A terminal size needs two numbers\.$/);
  assert.match(t.term.resize(NaN, 24).error, /two numbers/);
});

test('a new size is said as resize, after the started of a start at a new size, and never when it stays the same', () => {
  const t = rig();
  const heard = [];
  for (const name of ['started', 'resize']) t.term.on(name, p => heard.push([name, p]));
  t.term.start({ cols: 90, rows: 30 });
  t.term.resize(90, 30);
  t.term.resize(100, 30);
  t.term.stop();
  t.term.start({ cols: 100, rows: 30 });
  assert.deepEqual(heard.map(h => h[0] === 'started' ? 'started' : `${h[1].cols}x${h[1].rows}`), ['started', '90x30', '100x30', 'started']);
  assert.throws(() => t.term.on('resized', () => {}), /no event called resized/);
});

test('the replay keeps the last 48 KB as a page event carries it, starting on a line, with no program titles', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  const p = t.pty.last();
  p.data('\x1b]0;claude.exe\x07Welcome to Claude Code.\r\n');
  assert.equal(t.term.replay().data, 'Welcome to Claude Code.\r\n', 'a console title naming its program is dropped');
  const line = `${'─'.repeat(70)} ⏺ working\r\n`;
  for (let i = 0; i < 1500; i += 1) p.data(line);
  const r = t.term.replay();
  assert.ok(sizeOf(r.data) <= 48 * 1024 + 16, `the replay is ${sizeOf(r.data)} bytes as a message`);
  assert.ok(sizeOf(r.data) > 40 * 1024, 'and holds close to 48 KB');
  assert.ok(r.data.startsWith('─'), 'it starts at the start of a line');
  assert.ok(r.data.endsWith(line));
  assert.deepEqual([r.running, r.startedAt, r.ended], [true, t.clock.now(), 0]);
  const ascii = rig();
  ascii.term.start({ cols: 80, rows: 24 });
  for (let i = 0; i < 2000; i += 1) ascii.pty.last().data(`line ${i} of plain words\r\n`);
  assert.ok(sizeOf(ascii.term.replay().data) <= 48 * 1024 + 16);
  assert.ok(ascii.term.replay().data.length > 40 * 1024, 'plain text keeps close to 48 K characters');
});

test('output reaches listeners in pieces of at most 32 KB as a message, split between whole characters', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  const big = '😀'.repeat(40 * 1024);
  t.pty.last().data(big);
  const pieces = t.of('data');
  assert.ok(pieces.length >= 3);
  assert.ok(pieces.every(d => sizeOf({ d }) <= 32 * 1024 + 32), 'each piece fits 32 KB');
  assert.equal(pieces.join(''), big, 'nothing is lost or cut inside a character');
  assert.ok(pieces.every(d => !/^[\udc00-\udfff]/.test(d)));
});

test('a terminal that cannot be written to or resized is reported once, and its words still wait', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.pty.last().write = () => { throw new Error('EPIPE'); };
  assert.deepEqual(t.term.write('y'), { ok: false, error: 'The main orb\'s Claude Code is not running.' });
  assert.equal(t.term.type('Plan the week.', { enter: true, id: 'a' }).ok, true);
  assert.deepEqual(t.term.left().map(x => x.id), ['a'], 'words that could not be typed still wait');
  assert.deepEqual(t.problems, ['Covort could not type into the main orb\'s Claude Code (EPIPE).']);
  t.pty.last().write = d => { t.pty.last().written.push(String(d)); };
  t.pty.last().resize = () => { throw new Error('closed'); };
  assert.deepEqual(t.term.resize(90, 30), { ok: true, cols: 90, rows: 30 });
  assert.match(t.problems[1], /^Covort could not resize the main orb's terminal \(closed\)\.$/);
  t.term.type('Then this.', { enter: true, id: 'b' });
  assert.equal(t.pty.last().written.slice(-1)[0], paste('Plan the week.'), 'the words that waited go first');
  t.pty.last().write = () => { throw new Error('EPIPE'); };
  t.clock.tick(600);
  assert.deepEqual(t.term.left().map(x => x.id), ['a', 'b'], 'an Enter that could not go leaves its words waiting');
  assert.equal(t.of('typed').length, 0);
});
