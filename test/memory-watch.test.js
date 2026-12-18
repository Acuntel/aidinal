'use strict';
// lib/memory-watch.js: the memory guard's words and decisions inside Covort (CTX decisions 8, 11 and 12, WS decision
// 13). The level keeps hold until free memory is past the release line, so it never flickers at the keep line; the home
// line shows only while new work is held, and says builds go one at a time down to half the keep line and that agents,
// builds and orbs wait below it; Needs you speaks once a spell, after 5 minutes or at once when free is under half the
// keep line; the orb's held sentence and the rule text name both lines; the Settings rows change config without
// touching the one given. Pure: no clock, no os, no file.
const test = require('node:test');
const assert = require('node:assert/strict');
const mw = require('../lib/memory-watch');

const GB = 1024;
const SETTINGS = Object.freeze({ hold: true, keepFreeMb: 4 * GB, releaseMb: 4.5 * GB, maxWaitMs: 10 * 60000, agentMb: 512, buildMb: 1536, orbMb: 820, heavy: [] });
const snap = over => mw.snapshotOf({ settings: SETTINGS, freeMb: 3 * GB, totalMb: 32 * GB, level: 'low', waiting: 2, overrideUntil: 0, now: 1000, ...over });

test('gbText: one decimal, a whole number without it, and nothing below zero', () => {
  assert.equal(mw.gbText(3174), '3.1');
  assert.equal(mw.gbText(4 * GB), '4');
  assert.equal(mw.gbText(32460), '31.7');
  assert.equal(mw.gbText(-5), '0');
  assert.equal(mw.gbText(NaN), '0');
});

test('the level holds below the keep line and lets go only past the release line', () => {
  const at = freeMb => ({ freeMb, keepFreeMb: 4 * GB, releaseMb: 4.5 * GB });
  assert.equal(mw.levelOf('ok', at(4.2 * GB)), 'ok');
  assert.equal(mw.levelOf('ok', at(3.9 * GB)), 'low');
  assert.equal(mw.levelOf('low', at(4.2 * GB)), 'low', 'between the lines it keeps what it was');
  assert.equal(mw.levelOf('low', at(4.5 * GB)), 'ok');
  assert.equal(mw.levelOf('nonsense', at(4.2 * GB)), 'ok');
  assert.equal(mw.levelOf('low', { freeMb: NaN, keepFreeMb: 4 * GB, releaseMb: 4.5 * GB }), 'low', 'a reading that failed changes nothing');
});

test('the snapshot holds while memory is low or something waits, never with the hold off or while let run', () => {
  assert.deepEqual(snap(), { freeMb: 3 * GB, totalMb: 32 * GB, keepFreeMb: 4 * GB, holding: true, waiting: 2, letRunUntil: 0 });
  assert.equal(snap({ level: 'ok', waiting: 0 }).holding, false);
  assert.equal(snap({ level: 'ok', waiting: 1 }).holding, true, 'a step waiting is held, whatever the level says');
  assert.equal(snap({ settings: { ...SETTINGS, hold: false } }).holding, false);
  assert.equal(snap({ overrideUntil: 5000, now: 4000 }).holding, false);
  assert.equal(snap({ overrideUntil: 5000, now: 4000 }).letRunUntil, 5000);
  assert.equal(snap({ overrideUntil: 5000, now: 6000 }).holding, true, 'an override that ran out holds again');
  assert.equal(snap({ waiting: -3 }).waiting, 0);
});

test('the home line shows only while holding, with the numbers, the count and the button', () => {
  assert.equal(mw.homeLine(snap({ level: 'ok', waiting: 0 })), null);
  assert.equal(mw.homeLine(null), null);
  assert.deepEqual(mw.homeLine(snap()), {
    say: 'Memory is low, so new builds and test runs go one at a time. 3 GB free of 32 GB, keeping 4 GB free.',
    waiting: '2 waiting.', button: 'Let them run now',
  });
  assert.equal(mw.homeLine(snap({ waiting: 0 })).waiting, '', 'nothing waiting says no count');
});

test('the home line says builds go one at a time down to half the keep line, and that agents, builds and orbs wait below it', () => {
  assert.equal(mw.homeLine(snap({ freeMb: 2 * GB })).say, 'Memory is low, so new builds and test runs go one at a time. 2 GB free of 32 GB, keeping 4 GB free.',
    'at half the keep line exactly, agents and orbs still start');
  assert.equal(mw.homeLine(snap({ freeMb: 1.5 * GB })).say, 'Memory is very low, so new agents, builds and orbs wait. 1.5 GB free of 32 GB, keeping 2 GB free for them.');
  const sams = { ...SETTINGS, keepFreeMb: 8 * GB };
  assert.equal(mw.homeLine(snap({ settings: sams, freeMb: 6.2 * GB })).say, 'Memory is low, so new builds and test runs go one at a time. 6.2 GB free of 32 GB, keeping 8 GB free.');
  assert.equal(mw.homeLine(snap({ settings: sams, freeMb: 3.9 * GB })).say, 'Memory is very low, so new agents, builds and orbs wait. 3.9 GB free of 32 GB, keeping 4 GB free for them.');
  assert.equal(mw.homeLine({ ...snap({ freeMb: 2.5 * GB }), lineMb: 3 * GB }).say, 'Memory is very low, so new agents, builds and orbs wait. 2.5 GB free of 32 GB, keeping 3 GB free for them.',
    'a line given is the one named');
});

test('a held orb says what is free, what Covort keeps for new orbs, and that Enter starts it anyway', () => {
  assert.equal(mw.heldSay({ freeMb: 1.5 * GB, keepFreeMb: 4 * GB }),
    'Covort starts Claude Code here when memory frees up. 1.5 GB is free and Covort keeps 2 GB free for new orbs. Press Enter to start it now anyway.');
  assert.equal(mw.heldSay({ freeMb: 4.5 * GB, keepFreeMb: 8 * GB, lineMb: 4 * GB }),
    'Covort starts Claude Code here when memory frees up. 4.5 GB is free and Covort keeps 4 GB free for new orbs. Press Enter to start it now anyway.');
  assert.match(mw.heldSay({ freeMb: GB, keepFreeMb: 1.5 * GB }), /keeps 0\.8 GB free for new orbs\./, 'half of 1536 MB is 768 MB, as the gate counts it');
  assert.equal(mw.halfLine(1537), 768, 'half the keep line is rounded down to whole megabytes, as the gate rounds it');
  assert.equal(mw.halfLine(NaN), 0);
});

test('Needs you speaks once a spell: after 5 minutes, or at once under half the keep line, and only with work waiting', () => {
  const spell = { at: 0, told: false };
  const low = { freeMb: 3 * GB, keepFreeMb: 4 * GB };
  assert.equal(mw.needsDue(spell, low, 2, mw.LONG_MS - 1), '');
  assert.equal(mw.needsDue(spell, low, 2, mw.LONG_MS), 'Memory has been low for 5 minutes, so 2 agents and builds are waiting. Closing an orb frees memory.');
  assert.equal(mw.needsDue(spell, low, 1, mw.LONG_MS), 'Memory has been low for 5 minutes, so 1 agent or build is waiting. Closing an orb frees memory.');
  assert.equal(mw.needsDue(spell, { freeMb: 1.9 * GB, keepFreeMb: 4 * GB }, 3, 10), 'Memory is very low, so 3 agents and builds are waiting. Closing an orb frees memory.');
  assert.equal(mw.needsDue(spell, low, 0, mw.LONG_MS * 2), '', 'nothing waiting, nothing said');
  assert.equal(mw.needsDue({ at: 0, told: true }, low, 2, mw.LONG_MS), '', 'once a spell');
  assert.equal(mw.needsDue(null, low, 2, mw.LONG_MS), '');
});

test('the rule text names this computer and both lines, and leaves them out with the hold off', () => {
  assert.equal(mw.ruleText({ totalMb: 32 * GB, threads: 8, keepFreeMb: 4 * GB, hold: true }),
    'This computer has 32 GB of memory and 8 threads. Covort keeps 4 GB free for builds and test runs and 2 GB for new agents and orbs: below that they wait, '
    + 'and when nothing heavy runs, one build or test run may still go alone. Start agents a few at a time, and do not start several builds at once.');
  assert.match(mw.ruleText({ totalMb: 31.7 * GB, threads: 8, keepFreeMb: 8 * GB, hold: true }), /Covort keeps 8 GB free for builds and test runs and 4 GB for new agents and orbs:/);
  assert.match(mw.ruleText({ totalMb: 32 * GB, threads: 8, keepFreeMb: 8 * GB, lineMb: 3 * GB, hold: true }), /and 3 GB for new agents and orbs:/, 'a line given is the one named');
  assert.equal(mw.ruleText({ totalMb: 16 * GB, threads: 0, keepFreeMb: 2 * GB, hold: false }),
    'This computer has 16 GB of memory. Start agents a few at a time, and do not start several builds at once.');
});

test('the Memory rows: the hold, the keep line with its default, the longest wait and what is free now', () => {
  const config = { v: 1, look: { jiggle: 0.4 }, memory: { hold: true, keepFreeGb: 0, maxWaitMin: 10 } };
  const rows = mw.memoryRows({ config, settings: SETTINGS, defaultKeepMb: 4 * GB, freeMb: 18.4 * GB, totalMb: 31.7 * GB });
  assert.deepEqual(rows.map(r => [r.key, r.kind, r.label, r.value]), [
    ['memory.hold', 'toggle', 'Hold new work when memory is low', true],
    ['memory.keepFreeGb', 'slider', 'Keep this much memory free', 4],
    ['memory.maxWaitMin', 'slider', 'Longest wait for one step', 10],
    ['memory.freeNow', 'shown', 'Free now', '18.4 GB of 31.7 GB'],
  ]);
  const keep = rows[1];
  assert.deepEqual([keep.min, keep.max, keep.step], [1, 16, 0.5]);
  assert.equal(keep.say, 'Covort keeps 4 GB free, the default for 31.7 GB.');
  assert.deepEqual([rows[2].min, rows[2].max, rows[2].step], [1, 30, 1]);
  const moved = keep.apply(config, 6);
  assert.deepEqual(moved.memory, { hold: true, keepFreeGb: 6, maxWaitMin: 10 });
  assert.deepEqual(config.memory, { hold: true, keepFreeGb: 0, maxWaitMin: 10 }, 'the config given is not changed');
  assert.equal(keep.apply(moved, 4).memory.keepFreeGb, 0, 'the default is kept as 0, so it follows this computer');
  assert.equal(rows[0].apply(config, false).memory.hold, false);
  assert.equal(rows[2].apply(config, 3).memory.maxWaitMin, 3);
  assert.equal(rows[2].apply({}, 3).memory.maxWaitMin, 3, 'a config with no memory part gets one');
  const own = mw.memoryRows({ config: { memory: { keepFreeGb: 6 } }, settings: { ...SETTINGS, keepFreeMb: 6 * GB }, defaultKeepMb: 4 * GB, freeMb: 10 * GB, totalMb: 31.7 * GB });
  assert.equal(own[1].say, 'Covort keeps 6 GB free. The default for 31.7 GB is 4 GB.');
  assert.equal(own[2].say, 'A step waits at most 10 minutes, then it is refused and its orb is told why.');
});

test('every sentence is plain: no em dash, no exclamation mark, ends with a period', () => {
  const rows = mw.memoryRows({ config: {}, settings: SETTINGS, defaultKeepMb: 4 * GB, freeMb: GB, totalMb: 8 * GB });
  const words = [mw.SAY.section, mw.homeLine(snap()).say, mw.homeLine(snap({ freeMb: GB })).say, mw.heldSay({ freeMb: GB, keepFreeMb: 4 * GB }),
    mw.ruleText({ totalMb: 8 * GB, threads: 4, keepFreeMb: GB, hold: true }),
    mw.needsDue({ at: 0, told: false }, { freeMb: 1, keepFreeMb: 4 * GB }, 2, 0), mw.SAY.waitLine, ...rows.map(r => r.say).filter(Boolean)];
  for (const w of words) {
    assert.match(w, /^[A-Z0-9].*\.$/, w);
    assert.doesNotMatch(w, /—|–|!/, w);
  }
  assert.equal(mw.SAY.section, 'Covort checks free memory every 2 seconds. While it is low, new builds and test runs go one at a time; when it is very low, '
    + 'new agents and orbs wait too. They go on by themselves once memory frees up.');
  assert.equal(rows[0].say, 'While memory is low, a new build or test run waits its turn; below half of the keep line, a new agent or orb waits too.');
  assert.equal(mw.SAY.waitLine, 'Waiting for free memory.');
});
