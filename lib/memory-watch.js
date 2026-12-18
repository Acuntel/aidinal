'use strict';
// The memory guard inside Covort (CTX decisions 8, 11 and 12, WS decision 13), as plain decisions and words.
// lib/hook-ram.js holds the gate itself (what waits, the two lines, the tickets, the override): a build keeps the keep
// line free, or goes alone while half of it stays free; a new agent or orb keeps half of it free. parts/45-memory.js
// samples free memory every 2 seconds and asks these: the level, which keeps hold until free memory is past the release
// line so it never flickers at the keep line; whether new work is held now; the home's line and the orb's held sentence,
// which name the line that holds; when Needs you speaks; the rule text every orb is told; and the rows of Settings >
// Preferences > Memory. Pure: no clock, no os, no file, and no input changed.

const MB_PER_GB = 1024;
const MS_PER_MIN = 60000;
const SAMPLE_MS = 2000;                   // how often Covort reads free memory
const LONG_MS = 5 * MS_PER_MIN;           // a spell this long makes one Needs you line
const OVERRIDE_MS = 5 * MS_PER_MIN;       // Let them run now lets held work go for this long
const KEEP = Object.freeze({ min: 1, max: 16, step: 0.5 });
const WAIT = Object.freeze({ min: 1, max: 30, step: 1 });

const SAY = Object.freeze({
  section: 'Covort checks free memory every 2 seconds. While it is low, new builds and test runs go one at a time; when it is very low, '
    + 'new agents and orbs wait too. They go on by themselves once memory frees up.',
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
 * Half the keep line in whole megabytes, as the gate counts it (lib/hook-ram.js halfLine): what a new agent or orb, or a
 * build going alone, leaves free at least.
 * @param {number} keepFreeMb
 * @returns {number}
 */
function halfLine(keepFreeMb) {
  const keep = num(keepFreeMb);
  return keep > 0 ? Math.floor(keep / 2) : 0;
}

// The line new agents and orbs are held against: the one given (the gate's lineMb), else half the keep line.
const agentsLine = x => (num(x.lineMb) > 0 ? x.lineMb : halfLine(x.keepFreeMb));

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

// What the home says while new work is held: builds go one at a time while free memory is at or above the agents' line
// (half the keep line), and everything new waits below it.
function lowSay(x) {
  const sizes = `${gbText(x.freeMb)} GB free of ${gbText(x.totalMb)} GB`;
  const line = agentsLine(x);
  if (num(x.freeMb) >= line) return `Memory is low, so new builds and test runs go one at a time. ${sizes}, keeping ${gbText(x.keepFreeMb)} GB free.`;
  return `Memory is very low, so new agents, builds and orbs wait. ${sizes}, keeping ${gbText(line)} GB free for them.`;
}

/**
 * The home's line, and the phone's, while new work is held; null otherwise.
 * @param {{freeMb: number, totalMb: number, keepFreeMb: number, lineMb?: number, holding: boolean, waiting: number}|null} snapshot
 *   what snapshotOf gives; lineMb, the agents' and orbs' line, defaults to half the keep line
 * @returns {{say: string, waiting: string, button: string}|null}
 */
function homeLine(snapshot) {
  if (!isObj(snapshot) || snapshot.holding !== true) return null;
  const n = count(snapshot.waiting);
  return { say: lowSay(snapshot), waiting: n ? `${n} waiting.` : '', button: SAY.button };
}

/**
 * What a held orb says in its terminal: what is free and the line new orbs keep free.
 * @param {{freeMb: number, keepFreeMb: number, lineMb?: number}} reading lineMb: the gate's line for it, else half the keep line
 * @returns {string}
 */
function heldSay(reading) {
  const r = isObj(reading) ? reading : {};
  return `Covort starts Claude Code here when memory frees up. ${gbText(r.freeMb)} GB is free and Covort keeps ${gbText(agentsLine(r))} GB free for new orbs. `
    + 'Press Enter to start it now anyway.';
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
  const veryLow = num(r.freeMb) < agentsLine(r);
  if (!long && !veryLow) return '';
  const who = n === 1 ? '1 agent or build is' : `${n} agents and builds are`;
  return `${long ? 'Memory has been low for 5 minutes' : 'Memory is very low'}, so ${who} waiting. ${SAY.closing}`;
}

/**
 * This computer in the rule text every orb is told (Only you, This computer), with both lines while the hold is on.
 * Never the processor's kind.
 * @param {{totalMb: number, threads: number, keepFreeMb: number, lineMb?: number, hold: boolean}} o
 * @returns {string}
 */
function ruleText(o) {
  const x = isObj(o) ? o : {};
  const threads = count(x.threads);
  const has = `This computer has ${gbText(x.totalMb)} GB of memory${threads ? ` and ${threads} threads` : ''}.`;
  const keeps = x.hold === true ? ` Covort keeps ${gbText(x.keepFreeMb)} GB free for builds and test runs and ${gbText(agentsLine(x))} GB for new agents and orbs: `
    + 'below that they wait, and when nothing heavy runs, one build or test run may still go alone.' : '';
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
      say: 'While memory is low, a new build or test run waits its turn; below half of the keep line, a new agent or orb waits too.' },
    { key: 'memory.keepFreeGb', label: SAY.keep, kind: 'slider', ...KEEP, value: keepGb, say: keepSay(keepGb, defaultGb, x.totalMb),
      apply: (c, v) => withMemory(c, 'keepFreeGb', v === defaultGb ? 0 : v) },
    { key: 'memory.maxWaitMin', label: SAY.wait, kind: 'slider', ...WAIT, value: waitMin, apply: (c, v) => withMemory(c, 'maxWaitMin', v),
      say: `A step waits at most ${waitMin} ${waitMin === 1 ? 'minute' : 'minutes'}, then it is refused and its orb is told why.` },
    { key: 'memory.freeNow', label: SAY.free, kind: 'shown', value: `${gbText(x.freeMb)} GB of ${gbText(x.totalMb)} GB` },
  ];
}

module.exports = Object.freeze({
  gbText, halfLine, levelOf, snapshotOf, homeLine, heldSay, needsDue, ruleText, withMemory, memoryRows,
  SAY, SAMPLE_MS, LONG_MS, OVERRIDE_MS, MB_PER_GB,
});
