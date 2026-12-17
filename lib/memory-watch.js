'use strict';
// The memory guard inside Covort (CTX decisions 8, 11 and 12), as plain decisions and words. lib/hook-ram.js holds the
// gate itself (what waits, the tickets, the override); parts/45-memory.js samples free memory every 2 seconds and asks
// these: the level, which keeps hold until free memory is past the release line so it never flickers at the keep line;
// whether new work is held now; the home's line and the orb's held sentence; when Needs you speaks; the rule text every
// orb is told; and the rows of Settings > Preferences > Memory. Pure: no clock, no os, no file, and no input changed.

const MB_PER_GB = 1024;
const MS_PER_MIN = 60000;
const SAMPLE_MS = 2000;                   // how often Covort reads free memory
const LONG_MS = 5 * MS_PER_MIN;           // a spell this long makes one Needs you line
const OVERRIDE_MS = 5 * MS_PER_MIN;       // Let them run now lets held work go for this long
const VERY_LOW = 0.5;                     // under this share of the keep line, Needs you speaks at once
const KEEP = Object.freeze({ min: 1, max: 16, step: 0.5 });
const WAIT = Object.freeze({ min: 1, max: 30, step: 1 });

const SAY = Object.freeze({
  section: 'Covort checks free memory every 2 seconds. While it is low, new agents, builds, test runs and orbs wait, and they go on by themselves once memory frees up.',
  hold: 'Hold new work when memory is low',
  keep: 'Keep this much memory free',
  wait: 'Longest wait for one step',
  free: 'Free now',
  button: 'Let them run now',
  waitLine: 'Waiting for free memory.',
  advice: 'Start agents a few at a time, and do not start several builds at once.',
  closing: 'Closing an orb frees memory.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
const count = v => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const toHalf = gb => Math.round(gb * 2) / 2;

/**
 * Megabytes as gigabytes in words: one decimal, none for a whole number.
 * @param {number} mb
 * @returns {string}
 */
function gbText(mb) {
  const n = num(mb);
  if (!(n > 0)) return '0';
  const gb = Math.round((n / MB_PER_GB) * 10) / 10;
  return Number.isInteger(gb) ? String(gb) : gb.toFixed(1);
}

/**
 * The level after a reading: low below the keep line, ok again only at the release line, else as it was.
 * @param {string} prev 'ok' or 'low'
 * @param {{freeMb: number, keepFreeMb: number, releaseMb: number}} reading
 * @returns {'ok'|'low'}
 */
function levelOf(prev, reading) {
  const was = prev === 'low' ? 'low' : 'ok';
  const r = isObj(reading) ? reading : {};
  const free = num(r.freeMb);
  if (Number.isNaN(free)) return was;
  if (free < num(r.keepFreeMb)) return 'low';
  return free >= num(r.releaseMb) ? 'ok' : was;
}

/**
 * What the memory guard says now (ctx.memory.now()): new work is held while the hold is on, nobody let it run, and
 * memory is low or something waits.
 * @param {{settings: object, freeMb: number, totalMb: number, level: string, waiting: number, overrideUntil: number, now: number}} o
 * @returns {{freeMb: number, totalMb: number, keepFreeMb: number, holding: boolean, waiting: number, letRunUntil: number}}
 */
function snapshotOf(o) {
  const x = isObj(o) ? o : {};
  const s = isObj(x.settings) ? x.settings : {};
  const until = num(x.overrideUntil) > 0 ? x.overrideUntil : 0;
  const letRun = until > num(x.now);
  const waiting = count(x.waiting);
  const holding = s.hold === true && !letRun && (x.level === 'low' || waiting > 0);
  return { freeMb: num(x.freeMb) || 0, totalMb: num(x.totalMb) || 0, keepFreeMb: num(s.keepFreeMb) || 0, holding, waiting, letRunUntil: until };
}

/**
 * The home's line, and the phone's, while new work is held; null otherwise.
 * @param {object|null} snapshot what snapshotOf gives
 * @returns {{say: string, waiting: string, button: string}|null}
 */
function homeLine(snapshot) {
  if (!isObj(snapshot) || snapshot.holding !== true) return null;
  const say = `Memory is low, so new agents, builds and orbs wait. ${gbText(snapshot.freeMb)} GB free of ${gbText(snapshot.totalMb)} GB, keeping ${gbText(snapshot.keepFreeMb)} GB free.`;
  const n = count(snapshot.waiting);
  return { say, waiting: n ? `${n} waiting.` : '', button: SAY.button };
}

/**
 * What a held orb says in its terminal.
 * @param {{freeMb: number, keepFreeMb: number}} reading
 * @returns {string}
 */
function heldSay(reading) {
  const r = isObj(reading) ? reading : {};
  return `Covort starts Claude Code here when memory frees up. ${gbText(r.freeMb)} GB is free and Covort keeps ${gbText(r.keepFreeMb)} GB free. Press Enter to start it now anyway.`;
}

/**
 * The Needs you line due now, or '': once a spell, while agents or builds wait, after LONG_MS or at once when free
 * memory is under half the keep line.
 * @param {{at: number, told: boolean}|null} spell when this spell of held work began, and whether it was said
 * @param {{freeMb: number, keepFreeMb: number}} reading
 * @param {number} waiters the agents and builds waiting in hooks
 * @param {number} now
 * @returns {string}
 */
function needsDue(spell, reading, waiters, now) {
  const n = count(waiters);
  if (!isObj(spell) || spell.told === true || !n) return '';
  const r = isObj(reading) ? reading : {};
  const long = num(now) - num(spell.at) >= LONG_MS;
  const veryLow = num(r.freeMb) < num(r.keepFreeMb) * VERY_LOW;
  if (!long && !veryLow) return '';
  const who = n === 1 ? '1 agent or build is' : `${n} agents and builds are`;
  return `${long ? 'Memory has been low for 5 minutes' : 'Memory is very low'}, so ${who} waiting. ${SAY.closing}`;
}

/**
 * This computer in the rule text every orb is told (Only you, This computer). Never the processor's kind.
 * @param {{totalMb: number, threads: number, keepFreeMb: number, hold: boolean}} o
 * @returns {string}
 */
function ruleText(o) {
  const x = isObj(o) ? o : {};
  const threads = count(x.threads);
  const has = `This computer has ${gbText(x.totalMb)} GB of memory${threads ? ` and ${threads} threads` : ''}.`;
  const keeps = x.hold === true ? ` Covort keeps at least ${gbText(x.keepFreeMb)} GB free: while less is free, new agents, builds and test runs wait.` : '';
  return `${has}${keeps} ${SAY.advice}`;
}

/**
 * A config with one memory setting changed; the config given is not changed.
 * @param {object} config
 * @param {string} key hold, keepFreeGb or maxWaitMin
 * @param {*} value
 * @returns {object}
 */
function withMemory(config, key, value) {
  const c = isObj(config) ? config : {};
  return { ...c, memory: { ...(isObj(c.memory) ? c.memory : {}), [key]: value } };
}

function keepSay(keepGb, defaultGb, totalMb) {
  const total = gbText(totalMb);
  if (keepGb === defaultGb) return `Covort keeps ${keepGb} GB free, the default for ${total} GB.`;
  return `Covort keeps ${keepGb} GB free. The default for ${total} GB is ${defaultGb} GB.`;
}

/**
 * The rows of Settings > Preferences > Memory. Each change goes through its apply, so nothing else in the config moves.
 * @param {{config: object, settings: object, defaultKeepMb: number, freeMb: number, totalMb: number}} o settings: what
 *   lib/hook-ram.js settingsOf gives for this config; defaultKeepMb: the keep line this computer has by default
 * @returns {object[]}
 */
function memoryRows(o) {
  const x = isObj(o) ? o : {};
  const s = isObj(x.settings) ? x.settings : {};
  const defaultGb = clamp(toHalf(num(x.defaultKeepMb) / MB_PER_GB) || KEEP.min, KEEP.min, KEEP.max);
  const keepGb = clamp(toHalf(num(s.keepFreeMb) / MB_PER_GB) || defaultGb, KEEP.min, KEEP.max);
  const waitMin = clamp(Math.round(num(s.maxWaitMs) / MS_PER_MIN) || WAIT.max, WAIT.min, WAIT.max);
  return [
    { key: 'memory.hold', label: SAY.hold, kind: 'toggle', value: s.hold === true, apply: (c, v) => withMemory(c, 'hold', v),
      say: 'While memory is low, a new agent, build, test run or orb waits until it frees up.' },
    { key: 'memory.keepFreeGb', label: SAY.keep, kind: 'slider', ...KEEP, value: keepGb, say: keepSay(keepGb, defaultGb, x.totalMb),
      apply: (c, v) => withMemory(c, 'keepFreeGb', v === defaultGb ? 0 : v) },
    { key: 'memory.maxWaitMin', label: SAY.wait, kind: 'slider', ...WAIT, value: waitMin, apply: (c, v) => withMemory(c, 'maxWaitMin', v),
      say: `A step waits at most ${waitMin} ${waitMin === 1 ? 'minute' : 'minutes'}, then it is refused and its orb is told why.` },
    { key: 'memory.freeNow', label: SAY.free, kind: 'shown', value: `${gbText(x.freeMb)} GB of ${gbText(x.totalMb)} GB` },
  ];
}

module.exports = Object.freeze({
  gbText, levelOf, snapshotOf, homeLine, heldSay, needsDue, ruleText, withMemory, memoryRows,
  SAY, SAMPLE_MS, LONG_MS, OVERRIDE_MS, MB_PER_GB,
});
