'use strict';
// Claude Code's status line command for an orb (the generated settings' statusLine, their one shell-form command).
// It reads the status JSON on stdin, saves the model, tokens, effort, Claude Code's own context percentage, cost and
// limits to <AIDINAL_ORB_DIR>/meter.json when they changed (formats.md "Meter file"), and on a run that changed nothing
// sets the file's modified time to now, so a time at or after an orb's start means this start's Claude Code reported it
// (the phone's live status line, lib/phone-meter.js); `at` keeps meaning the last change. It prints one short line. It
// needs only fs, path and crypto, so it starts fast and runs the same from any folder, under cmd, PowerShell or Git
// Bash. It keeps no account name or email.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const NAME_MAX = 60;
const ID_MAX = 80;
const LIMIT_TEXT_MAX = 80;
const LIMIT_DEPTH = 3;
const LIMIT_KEYS = 20;
const LIMIT_ITEMS = 10;
const LIMITS_MAX_BYTES = 2048;
const STDIN_MAX_BYTES = 1024 * 1024;
const MONEY_STEPS = 1e6;
const THOUSAND = 1000;
const MILLION = 1000000;
const FALLBACK_NAME = 'Claude Code';
const KEY = /^[A-Za-z0-9_]{1,40}$/;
const EFFORT = /^[a-z]{1,12}$/;           // Claude Code's effort words: low, medium, high, xhigh, max
const PCT_MAX = 1000;                     // the most a context percentage may be and still be kept
const PCT_STEPS = 10;                     // kept to a tenth

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const objOf = v => (isObj(v) ? v : {});
// Plain text only: one line, clipped, and never anything with an @ (an account or an email).
const plainText = (v, n) => { const t = str(v).replace(/\s+/g, ' ').trim(); return t.includes('@') ? '' : t.slice(0, n); };
const count = v => (Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
const money = v => (Number.isFinite(v) && v >= 0 ? Math.round(v * MONEY_STEPS) / MONEY_STEPS : null);
const effortOf = v => (typeof v === 'string' && EFFORT.test(v) ? v : '');
// Claude Code's own used_percentage only: since 2.1.336 it is a share of the auto-compact window, which the status JSON
// does not give, so it is never worked out from current_usage and the window's size.
const pctOf = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= PCT_MAX ? Math.round(v * PCT_STEPS) / PCT_STEPS : null);

function envGet(env, name) {
  const key = Object.keys(env || {}).find(k => k.toUpperCase() === name);
  return key === undefined ? '' : str(env[key]);
}

// The rate limits as Claude Code gave them, keeping only numbers, flags and short plain words, three levels deep.
function plain(v, depth) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean' || v === null) return v;
  if (typeof v === 'string') return v.length <= LIMIT_TEXT_MAX && !v.includes('@') ? v : undefined;
  if (!v || typeof v !== 'object' || depth <= 0) return undefined;
  if (Array.isArray(v)) return v.slice(0, LIMIT_ITEMS).map(x => plain(x, depth - 1)).filter(x => x !== undefined);
  const kept = Object.entries(v).filter(([k]) => KEY.test(k)).slice(0, LIMIT_KEYS)
    .map(([k, x]) => [k, plain(x, depth - 1)]).filter(([, x]) => x !== undefined && !(isObj(x) && !Object.keys(x).length));
  return Object.fromEntries(kept);
}

function limitsOf(v) {
  const kept = plain(v, LIMIT_DEPTH);
  if (!isObj(kept) || !Object.keys(kept).length) return null;
  return Buffer.byteLength(JSON.stringify(kept)) <= LIMITS_MAX_BYTES ? kept : null;
}

/**
 * The meter an orb shows, from Claude Code's status JSON.
 * @param {object} input the status JSON
 * @param {number} [now]
 * @returns {{v: number, at: number, model: string, modelId: string, tokens: {in: number, out: number}, effort: string,
 *   contextPct: number|null, costUsd: number|null, limits: object|null}}
 */
function toMeter(input, now = Date.now()) {
  const i = objOf(input);
  const model = isObj(i.model) ? i.model : { id: str(i.model) };
  const window = objOf(i.context_window);
  return {
    v: 1, at: now, model: plainText(model.display_name, NAME_MAX), modelId: plainText(model.id, ID_MAX),
    tokens: { in: count(window.total_input_tokens), out: count(window.total_output_tokens) },
    effort: effortOf(objOf(i.effort).level), contextPct: pctOf(window.used_percentage),
    costUsd: money(objOf(i.cost).total_cost_usd), limits: limitsOf(i.rate_limits),
  };
}

function tokensText(n) {
  if (n < THOUSAND) return String(n);
  return n < MILLION ? `${(n / THOUSAND).toFixed(1)}k` : `${(n / MILLION).toFixed(1)}M`;
}

function lineOf(meter) {
  const parts = [meter.model || FALLBACK_NAME, `${tokensText(meter.tokens.in + meter.tokens.out)} tokens`];
  return [...parts, ...(meter.costUsd === null ? [] : [`$${meter.costUsd.toFixed(2)}`])].join('  ');
}

const digest = meter => crypto.createHash('sha256').update(JSON.stringify({ ...meter, at: 0 })).digest('hex');

function readMeter(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// Saves the meter whole (a temp file, then a rename) only when it changed; a run that changed nothing sets the file's
// modified time to now instead, so the time says this Claude Code reported it and `at` says when it last changed.
function saveIfChanged(file, meter) {
  const before = readMeter(file);
  if (isObj(before) && digest(before) === digest(meter)) {
    const now = new Date();
    fs.utimesSync(file, now, now);
    return false;
  }
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(meter) + '\n');
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return true;
}

function readAll(stream) {
  return new Promise(resolve => {
    if (!stream || typeof stream.on !== 'function') return resolve('');
    const chunks = [];
    let size = 0;
    stream.on('data', d => {
      size += d.length;
      if (size <= STDIN_MAX_BYTES) chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d)));
    });
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', () => resolve(''));
    return undefined;
  });
}

function parse(raw) {
  try {
    const v = JSON.parse(String(raw).replace(/^﻿/, ''));
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * The status line command: reads the status JSON, saves meter.json in the orb's folder when it changed, prints a line.
 * @param {import('stream').Readable} [stdin]
 * @param {{write: Function}} [stdout]
 * @param {object} [env]
 * @param {{write: Function}} [stderr]
 * @returns {Promise<number>} always 0, so the status line never breaks Claude Code
 */
async function main(stdin = process.stdin, stdout = process.stdout, env = process.env, stderr = process.stderr) {
  const input = parse(await readAll(stdin));
  if (!input) {
    stdout.write(`${FALLBACK_NAME}\n`);
    return 0;
  }
  const meter = toMeter(input);
  const dir = envGet(env, 'AIDINAL_ORB_DIR').trim();
  if (dir && path.isAbsolute(dir)) {
    try {
      saveIfChanged(path.join(dir, 'meter.json'), meter);
    } catch (e) {
      stderr.write(`The meter could not be saved: ${e.message}\n`);
    }
  }
  stdout.write(lineOf(meter) + '\n');
  return 0;
}

module.exports = { toMeter, main };

if (require.main === module) main().then(code => { process.exitCode = code; });
