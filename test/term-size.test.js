'use strict';
// Who sets the size of an orb's terminal (lib/term-size.js, PT decision 2): the computer, or the paired phone whose
// Terminal tab is on screen, as tmux's latest client wins. A phone that opens or types takes the size; the computer gets
// its own size back, exactly as it was, the moment it is used again (keys typed there, its window resized or focused)
// or when the phone leaves. Keys from a phone (decision 3) go only to an orb whose Claude Code runs. Made-up doors only;
// nothing here starts a terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const sizes = require('../lib/term-size');

// A terminal door as main.js and hub.js attach one: what it was told, and whether its Claude Code runs.
function fakeDoor(start = { cols: 120, rows: 40 }) {
  const d = { grid: start ? { ...start } : null, on: true, writes: [], resizes: [] };
  return {
    d,
    door: {
      write: data => { if (!d.on) return false; d.writes.push(data); return true; },
      resize: (cols, rows) => { d.resizes.push([cols, rows]); d.grid = { cols, rows }; return { ok: true, cols, rows }; },
      running: () => d.on,
      grid: () => (d.grid ? { ...d.grid } : null),
    },
  };
}

const PHONE = { cols: 44, rows: 52 };
const OTHER = { cols: 40, rows: 30 };

test('a phone that opens takes the size, and leaving puts back the computer\'s own grid exactly', () => {
  const s = sizes.createTermSize();
  const { d, door } = fakeDoor();
  s.attach('main', door);
  assert.equal(s.holder('main'), '');
  assert.deepEqual(s.phone('main', 'p1', PHONE), { ok: true, cols: 44, rows: 52 });
  assert.equal(s.holder('main'), 'p1');
  assert.deepEqual(s.remembered('main'), { cols: 120, rows: 40 }, 'the computer\'s grid before the phone took it');
  assert.deepEqual(d.resizes, [[44, 52]]);
  assert.deepEqual(s.left('main', 'p1'), { cols: 120, rows: 40 });
  assert.deepEqual(d.resizes, [[44, 52], [120, 40]]);
  assert.equal(s.holder('main'), '');
  assert.equal(s.left('main', 'p1'), null, 'leaving twice changes nothing');
  assert.deepEqual(d.resizes.length, 2);
});

test('the computer takes its size back when it is used, resized or focused, and a report its terminal sent by itself is not a use', () => {
  const s = sizes.createTermSize();
  const { d, door } = fakeDoor();
  s.attach('k', door);
  s.phone('k', 'p1', PHONE);
  assert.equal(s.used('k', '\x1b[I'), null, 'a focus report is its terminal talking, not the person');
  assert.equal(s.used('k', '\x1b[?1;2c\x1b[12;40R'), null, 'nor are its answers to Claude Code\'s questions');
  assert.equal(s.holder('k'), 'p1');
  assert.deepEqual(s.used('k', 'a'), { cols: 120, rows: 40 }, 'a key typed on the computer');
  assert.equal(s.holder('k'), '');
  assert.equal(s.used('k', 'b'), null, 'the computer already holds it');
  s.phone('k', 'p1', PHONE);
  assert.deepEqual(s.used('k'), { cols: 120, rows: 40 }, 'its window focused');
  s.phone('k', 'p1', PHONE);
  assert.deepEqual(s.computer('k', { cols: 100, rows: 30 }), { ok: true, cols: 100, rows: 30 }, 'its window resized: the new size is the computer\'s');
  assert.deepEqual(s.remembered('k'), { cols: 100, rows: 30 });
  assert.equal(s.holder('k'), '');
  s.phone('k', 'p1', PHONE);
  assert.deepEqual(s.left('k', 'p1'), { cols: 100, rows: 30 }, 'the newest computer grid comes back');
  assert.deepEqual(d.resizes.at(-1), [100, 30]);
});

test('two phones: the last to open or type wins, and when it leaves the other one still on screen has it', () => {
  const s = sizes.createTermSize();
  const { d, door } = fakeDoor();
  s.attach('k', door);
  s.phone('k', 'p1', PHONE);
  s.phone('k', 'p2', OTHER);
  assert.equal(s.holder('k'), 'p2');
  assert.deepEqual(s.typed('k', 'p1', 'x', PHONE), { ok: true });
  assert.equal(s.holder('k'), 'p1', 'typing takes it back');
  assert.deepEqual(d.writes, ['x']);
  assert.deepEqual(s.left('k', 'p1'), OTHER, 'p2 is still on screen');
  assert.equal(s.holder('k'), 'p2');
  assert.deepEqual(s.left('k', 'p2'), { cols: 120, rows: 40 });
  assert.equal(s.holder('k'), '');
  s.phone('k', 'p1', PHONE);
  s.used('k', 'y');
  assert.equal(s.left('k', 'p2'), null, 'a phone that does not hold it leaves without a change');
  assert.deepEqual(s.typed('k', 'p1', 'z'), { ok: true }, 'typing with no size given takes it again at the size it last asked for');
  assert.equal(s.holder('k'), 'p1');
  assert.deepEqual(d.grid, PHONE);
});

test('typing at the size it holds does not resize again, and a new size while holding is taken at once', () => {
  const s = sizes.createTermSize();
  const { d, door } = fakeDoor();
  s.attach('k', door);
  s.phone('k', 'p1', PHONE);
  s.typed('k', 'p1', 'a', PHONE);
  s.typed('k', 'p1', 'b');
  assert.deepEqual(d.resizes, [[44, 52]]);
  s.typed('k', 'p1', 'c', { cols: 44, rows: 30 });
  assert.deepEqual(d.resizes, [[44, 52], [44, 30]], 'the keyboard opened: fewer rows');
  assert.deepEqual(d.writes, ['a', 'b', 'c']);
});

test('nothing is typed into or sized for an orb whose Claude Code is not running, or one that is not attached', () => {
  const s = sizes.createTermSize();
  const { d, door } = fakeDoor();
  s.attach('k', door);
  d.on = false;
  assert.deepEqual(s.typed('k', 'p1', 'ls\r', PHONE), { ok: false, why: 'off' });
  assert.deepEqual(s.phone('k', 'p1', PHONE), { ok: false, why: 'off' });
  assert.deepEqual([d.writes, d.resizes], [[], []]);
  assert.deepEqual(s.typed('nope', 'p1', 'x'), { ok: false, why: 'none' });
  assert.deepEqual(s.phone('nope', 'p1', PHONE), { ok: false, why: 'none' });
  assert.equal(s.used('nope', 'x'), null);
  assert.equal(s.left('nope', 'p1'), null);
  assert.equal(s.holder('nope'), '');
  assert.deepEqual(s.computer('nope', PHONE), null);
});

test('a write the terminal refuses is said, and keys and sizes that are not ones are refused before they reach it', () => {
  const s = sizes.createTermSize();
  const { d, door } = fakeDoor();
  s.attach('k', { ...door, write: () => false });
  assert.deepEqual(s.typed('k', 'p1', 'x'), { ok: false, why: 'off' });
  s.attach('j', door);
  assert.deepEqual(s.typed('j', 'p1', ''), { ok: false, why: 'keys' });
  assert.deepEqual(s.typed('j', 'p1', 42), { ok: false, why: 'keys' });
  assert.deepEqual(s.typed('j', 'p1', 'x'.repeat(sizes.KEYS_MAX + 1)), { ok: false, why: 'keys' });
  assert.deepEqual(s.typed('j', '', 'x'), { ok: false, why: 'keys' }, 'a phone is named');
  for (const g of [{ cols: 19, rows: 20 }, { cols: 44, rows: 5 }, { cols: 401, rows: 20 }, { cols: 44, rows: 201 }, { cols: 4.5, rows: 20 }, null, 'x']) {
    assert.deepEqual(s.phone('j', 'p1', g), { ok: false, why: 'grid' }, JSON.stringify(g));
  }
  assert.deepEqual(s.typed('j', 'p1', 'x', { cols: 2, rows: 2 }), { ok: false, why: 'grid' });
  assert.deepEqual(d.writes, []);
  assert.equal(s.computer('j', { cols: 0, rows: 0 }), null, 'a computer size that is not one is not taken');
});

test('a door that throws or gives no grid never stops the others, and a closed orb is forgotten', () => {
  const said = [];
  const s = sizes.createTermSize({ report: line => said.push(line) });
  const { door } = fakeDoor(null);
  s.attach('k', { ...door, resize: () => { throw new Error('gone'); } });
  assert.deepEqual(s.phone('k', 'p1', PHONE), { ok: true, cols: 44, rows: 52 });
  assert.equal(s.remembered('k'), null, 'no grid known: nothing to put back');
  assert.equal(s.left('k', 'p1'), null);
  assert.equal(said.length, 1);
  assert.match(said[0], /could not resize an orb's terminal \(gone\)\./);
  const off = s.attach('j', fakeDoor().door);
  s.phone('j', 'p1', PHONE);
  off();
  assert.equal(s.holder('j'), '');
  assert.deepEqual(s.typed('j', 'p1', 'x'), { ok: false, why: 'none' });
  off();
  assert.throws(() => s.attach('', door), /needs a key and a door/);
  assert.throws(() => s.attach('x', { write: 1 }), /needs a key and a door/);
});

test('a terminal started again under a phone that holds it gets the phone\'s size back when the phone asks again', () => {
  const s = sizes.createTermSize();
  const { d, door } = fakeDoor();
  s.attach('k', door);
  s.phone('k', 'p1', PHONE);
  d.grid = { cols: 120, rows: 40 };   // Claude Code ended and the computer's page started it again at its own grid
  assert.deepEqual(s.phone('k', 'p1', PHONE), { ok: true, cols: 44, rows: 52 });
  assert.deepEqual(d.resizes.at(-1), [44, 52], 'asked again at the same grid, the terminal is resized all the same');
  d.grid = { cols: 120, rows: 40 };
  s.typed('k', 'p1', 'x', PHONE);
  assert.deepEqual(d.grid, PHONE, 'and typing puts it right too');
});

test('a computer grid past what a phone may ask for is still put back exactly', () => {
  const s = sizes.createTermSize();
  const { d, door } = fakeDoor({ cols: 600, rows: 300 });
  s.attach('k', door);
  s.phone('k', 'p1', PHONE);
  assert.deepEqual(s.remembered('k'), { cols: 600, rows: 300 });
  assert.deepEqual(s.left('k', 'p1'), { cols: 600, rows: 300 });
  assert.deepEqual(d.grid, { cols: 600, rows: 300 });
});

test('keyOf names a sub orb by its record, never as the main orb', () => {
  assert.equal(sizes.keyOf({ key: 'fable#3' }), 'orb:fable#3');
  assert.equal(sizes.keyOf({ key: '' }), '');
  assert.equal(sizes.keyOf(null), '');
  assert.equal(sizes.MAIN, 'main');
});

test('isReport knows a terminal\'s own answers from keys a person typed', () => {
  const reports = ['\x1b[I', '\x1b[O', '\x1b[?62;22c', '\x1b[>1;10;0c', '\x1b[12;40R', '\x1b[0n', '\x1b[?2026;2$y', '\x1b]11;rgb:0000/0000/0000\x1b\\',
    '\x1b]10;rgb:ffff/ffff/ffff\x07', '\x1bP1$r0m\x1b\\', '\x1b[?0u', '\x1b[8;40;120t', '\x1b[I\x1b[?1;2c'];
  reports.forEach(r => assert.equal(sizes.isReport(r), true, JSON.stringify(r)));
  const keys = ['a', '\r', '\x1b', '\x1b[A', '\x1bOA', '\x1b[Z', '\x03', '\x1b[200~hi\x1b[201~', '\x1b[<0;10;5M', '\x1b[I a', '', 7];
  keys.forEach(k => assert.equal(sizes.isReport(k), false, JSON.stringify(k)));
});

test('a sub orb\'s door types only into a running terminal and keeps its size on the record for a restart', () => {
  const calls = [];
  const rec = { term: { write: d => calls.push(['write', d]), resize: (c, r) => calls.push(['resize', c, r]) }, grid: { cols: 80, rows: 24 } };
  const fit = (c, r) => ({ cols: Math.max(20, c), rows: Math.max(6, r) });
  const door = sizes.orbDoor(rec, fit);
  assert.equal(door.running(), true);
  assert.deepEqual(door.grid(), { cols: 80, rows: 24 });
  assert.equal(door.write('ls\r'), true);
  assert.deepEqual(door.resize(10, 52), { ok: true, cols: 20, rows: 52 });
  assert.deepEqual(rec.grid, { cols: 20, rows: 52 });
  assert.deepEqual(calls, [['write', 'ls\r'], ['resize', 20, 52]]);
  rec.term = null;
  assert.equal(door.write('x'), false, 'Claude Code ended: nothing is typed');
  assert.equal(door.running(), false);
  door.resize(100, 30);
  assert.deepEqual([rec.grid, calls.length], [{ cols: 100, rows: 30 }, 2], 'kept for its next start, and no terminal to resize');
  assert.equal(sizes.orbDoor({}, fit).grid(), null);
  assert.throws(() => sizes.orbDoor(null, fit), /needs its record/);
  const s = sizes.createTermSize();
  s.attach(sizes.keyOf({ key: 'fable#1' }), sizes.orbDoor({ ...rec, term: { write() {}, resize() { throw new Error('closed'); } } }, fit));
  assert.deepEqual(s.phone('orb:fable#1', 'p1', { cols: 44, rows: 52 }), { ok: true, cols: 44, rows: 52 }, 'a terminal that cannot resize stops nothing');
});

test('a sub orb\'s door hands the keys it typed on, so words a phone leaves unsent are counted as the main orb\'s are', () => {
  const counted = [], writes = [];
  const rec = { term: { write: d => writes.push(d), resize() {} }, grid: { cols: 80, rows: 24 } };
  const door = sizes.orbDoor(rec, (c, r) => ({ cols: c, rows: r }), k => counted.push(k));
  assert.equal(door.write('fix the'), true);
  assert.deepEqual([writes, counted], [['fix the'], ['fix the']]);
  rec.term = null;
  assert.equal(door.write(' tests'), false);
  assert.deepEqual(counted, ['fix the'], 'keys that went nowhere are not counted');
  rec.term = { write() { throw new Error('closed'); }, resize() {} };
  assert.throws(() => door.write('x'), /closed/);
  assert.deepEqual(counted, ['fix the'], 'nor keys the terminal refused');
  rec.term = { write() {}, resize() {} };
  assert.equal(sizes.orbDoor(rec, (c, r) => ({ cols: c, rows: r })).write('x'), true, 'a door with no one to tell still types');
  const quiet = sizes.orbDoor(rec, (c, r) => ({ cols: c, rows: r }), () => { throw new Error('broke'); });
  assert.equal(quiet.write('y'), true, 'a counter that breaks never stops the keys');
});

test('the main orb\'s door is its session\'s write and resize, and keys it took reach its model switch', () => {
  const said = [], counted = [];
  let running = true, wrote = { ok: true };
  const session = { write: d => { said.push(['write', d]); return wrote; }, resize: (c, r) => { said.push(['resize', c, r]); return { ok: true, cols: c, rows: r }; },
    termState: () => ({ running }), tap: () => ({ replay: () => ({ data: '', grid: { cols: 90, rows: 30 } }) }) };
  const door = sizes.mainDoor(session, k => counted.push(k));
  assert.equal(door.write('/model'), true);
  assert.deepEqual(door.resize(44, 52), { ok: true, cols: 44, rows: 52 });
  assert.deepEqual(door.grid(), { cols: 90, rows: 30 });
  assert.equal(door.running(), true);
  wrote = { ok: false, error: 'not running' };
  assert.equal(door.write('x'), false);
  running = false;
  assert.equal(door.running(), false);
  assert.deepEqual(counted, ['/model'], 'only keys it took are counted');
  assert.equal(sizes.mainDoor({ ...session, tap: () => null }, () => {}).grid(), null, 'no terminal here: no grid');
  assert.throws(() => sizes.mainDoor({}, () => {}), /needs its session/);
  const none = sizes.sizesIn({});
  assert.deepEqual([none.used('main', 'x'), none.computer('main', { cols: 80, rows: 24 })], [null, null]);
  const real = sizes.createTermSize();
  assert.equal(sizes.sizesIn({ termSize: real }), real);
});

// Security review fix 2: a phone's hold is a lease of LEASE_MS, kept by each size or keys post.
test('a phone that posts no size or keys for 60 s lets go, and the computer gets its own grid back; each post keeps the lease', () => {
  let now = 1000;
  const s = sizes.createTermSize({ now: () => now });
  const { d, door } = fakeDoor();
  s.attach('orb:k', door);
  s.attach('main', fakeDoor({ cols: 90, rows: 30 }).door);
  s.phone('orb:k', 'phone-a', PHONE);
  s.phone('main', 'phone-a', OTHER);
  now += sizes.LEASE_MS;
  assert.deepEqual(s.expire(), [], 'not past 60 s yet');
  assert.equal(s.typed('orb:k', 'phone-a', 'x').ok, true, 'keys keep the lease');
  now += 1;
  assert.deepEqual(s.expire(), [{ key: 'main', device: 'phone-a' }], 'the main orb\'s hold, with no post since, ran out');
  assert.equal(s.holder('main'), '');
  assert.equal(s.holder('orb:k'), 'phone-a');
  now += sizes.LEASE_MS - 1;
  s.phone('orb:k', 'phone-a', PHONE);
  now += sizes.LEASE_MS + 1;
  assert.deepEqual(s.expire(), [{ key: 'orb:k', device: 'phone-a' }]);
  assert.equal(s.holder('orb:k'), '');
  assert.deepEqual(d.resizes.at(-1), [120, 40], 'the computer\'s own grid, exactly');
  assert.deepEqual(s.expire(), [], 'nothing left to let go');
  assert.equal(sizes.LEASE_MS, 60000);
});

test('when the holding phone\'s lease runs out, another phone still on screen and posting keeps the size', () => {
  let now = 0;
  const s = sizes.createTermSize({ now: () => now });
  const { d, door } = fakeDoor();
  s.attach('orb:k', door);
  s.phone('orb:k', 'phone-a', OTHER);
  now += 30000;
  s.phone('orb:k', 'phone-b', PHONE);
  now += 31000;
  assert.deepEqual(s.expire(), [{ key: 'orb:k', device: 'phone-a' }]);
  assert.equal(s.holder('orb:k'), 'phone-b');
  assert.deepEqual(d.resizes.at(-1), [44, 52]);
});
