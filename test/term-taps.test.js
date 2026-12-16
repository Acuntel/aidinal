'use strict';
// Read-only taps of each open orb's terminal output (lib/term-taps.js), heard from the bus main.js already emits on
// (term-data, term-exit, orb-closed): the last 48 KB starting at a line for a phone that opens late, then live pieces of
// 32 KB or less; a new start empties it and says so, an exit and a size change are told, a closed orb's listeners hear
// it go. Nothing here writes to a terminal. Made-up orbs on the app's own bus; no terminal runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBus } = require('../lib/parts');
const { createTermTaps, REPLAY_BYTES, PIECE_BYTES, LISTENERS_MAX } = require('../lib/term-taps');

const T0 = 1_700_000_000_000;
const orb = (key, more = {}) => ({ key, orbId: `pc1_${key}`, term: {}, startedAt: T0, grid: { cols: 72, rows: 20 }, ...more });

function rig() {
  const bus = createBus(), problems = [];
  let now = T0 + 1000;
  const taps = createTermTaps({ bus, now: () => now, report: line => problems.push(line) });
  return { bus, taps, problems, tick: ms => { now += ms; return now; }, now: () => now };
}

test('a tap gives the output so far, then each new piece, and never writes to the terminal', () => {
  const { bus, taps } = rig();
  const rec = orb('a');
  bus.emit('term-data', rec, 'Welcome to Claude Code\r\n');
  const tap = taps.tap(rec);
  assert.deepEqual(tap.replay(), { data: 'Welcome to Claude Code\r\n', running: true, startedAt: T0, ended: 0, grid: { cols: 72, rows: 20 } });
  const heard = [];
  const off = tap.on('data', d => heard.push(d));
  bus.emit('term-data', rec, '> ');
  bus.emit('term-data', orb('b'), 'another orb');
  assert.deepEqual(heard, ['> ']);
  off();
  bus.emit('term-data', rec, 'later');
  assert.deepEqual(heard, ['> '], 'off stops the listener');
  assert.equal(tap.replay().data, 'Welcome to Claude Code\r\n> later');
  assert.equal(typeof tap.write, 'undefined', 'a tap has no way to type');
  assert.equal(typeof tap.resize, 'undefined', 'and no way to resize');
});

test('the replay is the last 48 KB, starting at a line, and live pieces are 32 KB at most', () => {
  const { bus, taps } = rig();
  const rec = orb('a');
  const tap = taps.tap(rec);
  const pieces = [];
  tap.on('data', d => pieces.push(d));
  const line = `${'x'.repeat(99)}\n`;
  bus.emit('term-data', rec, line.repeat(1000));
  assert.ok(pieces.every(p => p.length <= PIECE_BYTES), 'each piece fits a page event');
  assert.equal(pieces.join(''), line.repeat(1000));
  const data = tap.replay().data;
  assert.ok(data.length <= REPLAY_BYTES && data.length > REPLAY_BYTES - 200, `${data.length} characters`);
  assert.ok(data.startsWith('x') && line.repeat(1000).endsWith(data), 'it starts at a line');
});

test('a new start empties the output and says so; an exit says its code; a new size is told', () => {
  const { bus, taps, tick } = rig();
  const rec = orb('a');
  const tap = taps.tap(rec), heard = [];
  for (const name of ['started', 'exit', 'resize']) tap.on(name, e => heard.push([name, e]));
  bus.emit('term-data', rec, 'old run');
  const end = tick(500);
  bus.emit('term-exit', { ...rec, term: null }, 3);
  assert.deepEqual(tap.replay(), { data: 'old run', running: false, startedAt: T0, ended: end, grid: { cols: 72, rows: 20 } });
  const again = { ...rec, startedAt: T0 + 9000, grid: { cols: 90, rows: 30 } };
  bus.emit('term-data', again, 'new run');
  assert.deepEqual(heard, [['exit', { code: 3 }], ['started', { startedAt: T0 + 9000 }], ['resize', { cols: 90, rows: 30 }]]);
  assert.deepEqual(taps.tap(again).replay(), { data: 'new run', running: true, startedAt: T0 + 9000, ended: 0, grid: { cols: 90, rows: 30 } });
  bus.emit('term-data', { ...again, grid: { cols: 90, rows: 31 } }, '.');
  assert.deepEqual(heard.slice(-1), [['resize', { cols: 90, rows: 31 }]]);
});

test('a closed orb\'s listeners hear it go, and its output is forgotten', () => {
  const { bus, taps } = rig();
  const rec = orb('a');
  const tap = taps.tap(rec), heard = [];
  tap.on('gone', () => heard.push('gone'));
  bus.emit('term-data', rec, 'something');
  bus.emit('orb-closed', rec);
  assert.deepEqual(heard, ['gone']);
  assert.equal(taps.tap(rec).replay().data, '', 'a new tap of that key starts empty');
});

test('each orb takes at most eight listeners, a listener that throws is reported once, and bad input is refused', () => {
  const { bus, taps, problems } = rig();
  const rec = orb('a');
  const tap = taps.tap(rec);
  for (let i = 0; i < LISTENERS_MAX; i++) tap.on('data', () => {});
  assert.throws(() => tap.on('data', () => {}), /at most 8/);
  const other = taps.tap(orb('b'));
  other.on('data', () => { throw new Error('boom'); });
  bus.emit('term-data', orb('b'), 'one');
  bus.emit('term-data', orb('b'), 'two');
  assert.equal(problems.length, 1, problems.join(' | '));
  assert.match(problems[0], /could not take a terminal piece \(boom\)/);
  assert.throws(() => tap.on('write', () => {}), /no event called write/);
  assert.throws(() => tap.on('data', 'nope'), /must be a function/);
  assert.equal(taps.tap(null), null);
  assert.equal(taps.tap({ key: '' }), null);
  bus.emit('term-data', null, 'nothing');
  bus.emit('term-data', rec, 42);
  assert.equal(tap.replay().data, '', 'only text from a known orb is kept');
  assert.throws(() => createTermTaps({}), /need the app's bus/);
});

test('close stops listening to the bus', () => {
  const { bus, taps } = rig();
  const rec = orb('a');
  const tap = taps.tap(rec);
  taps.close();
  bus.emit('term-data', rec, 'after close');
  assert.equal(tap.replay().data, '');
});
