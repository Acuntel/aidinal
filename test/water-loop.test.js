'use strict';
// lib/water-loop.js: the frame loop runs only while something moves, and the one safety step-down it may take is
// counted and logged, then undone once frames are quick again.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../lib/water-loop.js');

const SLOW = 15, QUICK = 3, MIDDLE = 8;
const feed = (start, times, ms) => {
  let r = start;
  const logs = [];
  for (let i = 0; i < times; i++) { r = L.nextLevel(r.level, ms, r.counters); if (r.log) logs.push(r.log); }
  return { ...r, logs };
};
const fresh = () => ({ level: 0, counters: undefined });

test('the loop does not run while the window is hidden or the person asked for reduced motion, whatever else is going on', () => {
  const busy = { dragging: true, listening: true, working: true, moving: true, energy: 1 };
  assert.equal(L.shouldRun({ ...busy, hidden: true }), false);
  assert.equal(L.shouldRun({ ...busy, reducedMotion: true }), false);
});

test('the loop does not run at rest', () => {
  assert.equal(L.shouldRun({}), false);
  assert.equal(L.shouldRun(undefined), false);
  assert.equal(L.shouldRun({ energy: 0 }), false);
  assert.equal(L.shouldRun({ energy: L.REST / 2, moving: false }), false);
  assert.equal(L.shouldRun({ energy: NaN }), false);
  assert.equal(L.shouldRun({ working: 'yes' }), false, 'only true counts');
});

test('the loop runs while dragging, listening, working or moving', () => {
  for (const fact of ['dragging', 'listening', 'working', 'moving']) assert.equal(L.shouldRun({ [fact]: true }), true, fact);
  assert.equal(L.shouldRun({ energy: L.REST * 2 }), true, 'water that has not settled is moving');
});

test('LEVELS start at the full drawing and only get lighter', () => {
  assert.ok(L.LEVELS.length >= 2);
  assert.deepEqual(L.LEVELS[0], { name: 'full', samples: 128, dpr: 1.8 });
  for (let i = 1; i < L.LEVELS.length; i++) {
    assert.ok(L.LEVELS[i].samples < L.LEVELS[i - 1].samples && L.LEVELS[i].dpr < L.LEVELS[i - 1].dpr);
  }
  assert.ok(Object.isFrozen(L.LEVELS) && Object.isFrozen(L.LEVELS[1]));
});

test('nextLevel steps down after 30 slow frames in a row, and logs it in a plain sentence', () => {
  const before = feed(fresh(), 29, SLOW);
  assert.equal(before.level, 0);
  assert.deepEqual(before.logs, []);
  const after = feed(before, 1, SLOW);
  assert.equal(after.level, 1);
  assert.equal(after.counters.stepDowns, 1);
  assert.equal(after.logs.length, 1);
  assert.match(after.logs[0], /^Aidinal drew the water lighter/);
  assert.match(after.logs[0], /\.$/);
  assert.doesNotMatch(after.logs[0], /[!—]/);
});

test('a frame that is not slow breaks the run of slow frames', () => {
  let r = feed(fresh(), 29, SLOW);
  r = feed(r, 1, MIDDLE);
  r = feed(r, 29, SLOW);
  assert.equal(r.level, 0);
  assert.equal(r.counters.stepDowns, 0);
});

test('nextLevel steps back up after 120 quick frames, without a log', () => {
  const down = feed(fresh(), 30, SLOW);
  const almost = feed(down, 119, QUICK);
  assert.equal(almost.level, 1);
  const up = feed(almost, 1, QUICK);
  assert.equal(up.level, 0);
  assert.equal(up.counters.stepUps, 1);
  assert.deepEqual(up.logs, []);
  assert.equal(feed(up, 500, QUICK).level, 0, 'never above the full drawing');
});

test('frames that are neither slow nor quick hold the level where it is', () => {
  const down = feed(fresh(), 30, SLOW);
  assert.equal(feed(down, 400, MIDDLE).level, 1);
});

test('the lightest level is the floor, and it is not logged again', () => {
  const r = feed(fresh(), 30 * (L.LEVELS.length + 3), SLOW);
  assert.equal(r.level, L.LEVELS.length - 1);
  assert.equal(r.counters.stepDowns, L.LEVELS.length - 1);
  assert.equal(r.logs.length, L.LEVELS.length - 1);
});

test('nextLevel never changes the counters it was given and shrugs off bad input', () => {
  const counters = Object.freeze({ slow: 29, quick: 0, stepDowns: 0, stepUps: 0 });
  const r = L.nextLevel(0, SLOW, counters);
  assert.equal(r.level, 1);
  assert.equal(counters.slow, 29);
  assert.deepEqual(L.nextLevel(0, NaN, counters), { level: 0, counters: { ...counters }, log: '' });
  assert.deepEqual(L.nextLevel(0, -4, undefined).counters, { slow: 0, quick: 0, stepDowns: 0, stepUps: 0 });
  assert.equal(L.nextLevel(99, MIDDLE, {}).level, L.LEVELS.length - 1);
  assert.equal(L.nextLevel(-3, MIDDLE, {}).level, 0);
  assert.equal(L.nextLevel(1.7, MIDDLE, {}).level, 1);
  assert.equal(L.nextLevel(NaN, MIDDLE, {}).level, 0, 'a level that is not a number is the full drawing');
  assert.equal(L.nextLevel(0, MIDDLE, { slow: 'many' }).counters.slow, 0);
});

test('the loop module is page-safe', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'water-loop.js'), 'utf8');
  assert.equal(source.split(/\r?\n/, 1)[0], '// page-safe', 'the first line, read the same on an LF or a CRLF checkout');
  assert.doesNotMatch(source, /require\(|process\.|console\.log/);
});
