'use strict';
// The phone's live status line (TC decision 12, C11): the four facts it shows under Covort's box in the Terminal tab,
// from the orb's meter.json as lib/statusline.js saves it: the model, the tokens (in plus out, the count the computer's
// footer prints), Claude Code's effort and its own context percentage. True or nothing: live only while Claude Code
// runs and only for a meter this start reported (its modified time at or after the start, which the status line
// command sets on every run); a fact Claude Code has not reported is left out, and a model Covort runs locally keeps
// no effort or context. A fixed whitelist: never money, limits, the model id, a path, a session or an account. The
// orb's folder is found as lib/phone-uploads.js finds it (your own orb at its own folder in the data folder, the main
// orb while there is one), never from a request. lib/phone-orbs.js sends it as the terminal stream's meter event.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const launch = require('./launch');
const { samePath } = require('./paths');
const { looksSecret } = require('./redact');

const MAIN = 'main';
const MODEL_MAX = 40;
const MODEL_SCAN = 256;                   // the most of a model's name looked at, so a huge one costs nothing to clean
const METER_MOST_BYTES = 64 * 1024;       // a meter.json larger than this is not read (an orb's Claude Code can write any file there)
const TOKENS_MAX = 1e12;
const PCT_MAX = 999.9;
const PCT_STEPS = 10;
const CACHE_MAX = 64;                     // meter files the reader keeps, one per orb
const EFFORT = /^[a-z]{1,12}$/;           // as lib/statusline.js keeps it
const CLAUDE_ID = /^claude-/;             // a model Claude Code runs on Anthropic's own window
const UNSAFE_IN_QUOTES = /["$`%]/;        // as lib/hook-settings.js: an app folder holding one gets no status line
const NOT_PLAIN = /[@/\\$]/;              // an account, a path or money never reaches the phone as a model's name
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const isCount = v => Number.isInteger(v) && v >= 0;
const fresh = (startedAt, mtimeMs) => Number.isFinite(startedAt) && startedAt > 0 && Number.isFinite(mtimeMs) && mtimeMs >= startedAt;
const readable = m => isObj(m) && m.v === 1 && isObj(m.tokens) && isCount(m.tokens.in) && isCount(m.tokens.out);

// One plain line of at most 40 characters, or '' when it holds an @, a slash, a backslash, a dollar or a secret shape;
// only its first 256 characters are looked at.
function modelOf(v) {
  const text = str(v).slice(0, MODEL_SCAN).replace(/\s+/g, ' ').replace(CONTROLS, '').trim();
  if (!text || NOT_PLAIN.test(text) || looksSecret(text)) return '';
  return text.slice(0, MODEL_MAX).trim();
}

function contextOf(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  const pct = Math.round(v * PCT_STEPS) / PCT_STEPS;
  return pct <= PCT_MAX ? pct : null;
}

/**
 * What the phone's status line may show, from an orb's meter.
 * @param {object|null} meter meter.json as lib/statusline.js writes it
 * @param {{running: boolean, startedAt: number, mtimeMs: number, statusLineOn: boolean}} run this start of Claude
 *   Code, the meter file's modified time, and whether Covort's status line is on
 * @returns {{v: 1, live: true, model: string, tokens: number, effort: string, context: number|null}|
 *   {v: 1, live: false, why: 'none'|'off'|'stopped'}}
 */
function phoneMeter(meter, run) {
  const r = isObj(run) ? run : {};
  if (r.running !== true) return { v: 1, live: false, why: 'stopped' };
  if (!fresh(r.startedAt, r.mtimeMs) || !readable(meter)) return { v: 1, live: false, why: r.statusLineOn === false ? 'off' : 'none' };
  const claude = CLAUDE_ID.test(str(meter.modelId));
  const effort = typeof meter.effort === 'string' && EFFORT.test(meter.effort) ? meter.effort : '';
  return {
    v: 1, live: true, model: modelOf(meter.model), tokens: Math.min(TOKENS_MAX, meter.tokens.in + meter.tokens.out),
    effort: claude ? effort : '', context: claude ? contextOf(meter.contextPct) : null,
  };
}

/**
 * Whether Covort's status line is in the settings orbs start with: not when config.orb.statusLine is false, and not
 * when the app folder holds a quote, a dollar, a backtick or a percent (the same two causes as lib/hook-settings.js).
 * A context without the app folder or the config counts as on.
 * @param {{ROOT?: string, config?: object}} ctx
 * @returns {boolean}
 */
function statusLineOn(ctx) {
  const c = isObj(ctx) ? ctx : {};
  const off = isObj(c.config) && isObj(c.config.orb) && c.config.orb.statusLine === false;
  return !off && !UNSAFE_IN_QUOTES.test(str(c.ROOT));
}

const ownRec = (ctx, id) => (ctx.orbs instanceof Map ? [...ctx.orbs.values()].find(r => isObj(r) && r.orbId === id) || null : null);
const hasHub = ctx => isObj(ctx.hub) && typeof ctx.hub.say === 'function';

/**
 * The folder whose meter.json the phone may read, as lib/phone-uploads.js finds an orb's folder: the main orb's while
 * there is a main orb; your own orb's only through ctx.orbs, at its own folder in the data folder. Never a path from
 * the request.
 * @param {{dataDir?: string, hub?: object, orbs?: Map}} ctx
 * @param {string} orb an orb id or 'main'
 * @returns {string|null}
 */
function meterDirOf(ctx, orb) {
  const c = isObj(ctx) ? ctx : {};
  const dataDir = path.isAbsolute(str(c.dataDir)) ? path.resolve(c.dataDir) : '';
  if (!dataDir) return null;
  if (orb === MAIN) return hasHub(c) ? launch.mainOrbDir(dataDir) : null;
  const rec = ownRec(c, orb);
  const dir = rec && path.isAbsolute(str(rec.dir)) ? path.resolve(rec.dir) : '';
  return dir && samePath(dir, path.join(dataDir, 'orbs', str(orb))) ? dir : null;
}

/**
 * Reads orbs' meter.json files for the phone, again only when a file's modified time or size changed.
 * @param {{statSync?: Function, readJson?: Function}} [deps]
 * @returns {{look: (ctx: object, orb: string, run: {running: boolean, startedAt: number}) => object}} look gives
 *   phoneMeter's payload for that orb now
 */
function createMeterReader(deps = {}) {
  const d = isObj(deps) ? deps : {};
  const statSync = typeof d.statSync === 'function' ? d.statSync : fs.statSync;
  const readJson = typeof d.readJson === 'function' ? d.readJson : atomic.readJson;
  let cache = new Map();
  const statOf = file => { try { const s = statSync(file); return isObj(s) ? s : null; } catch { return null; } };

  // Only a read that gave an object is kept for its stamp: a failed one (a sharing violation, a lock, a read racing the
  // status line's rename) is read again on the next look instead of hiding a valid meter until Claude Code's next run.
  // A file over 64 KB is no meter, and is never read.
  function meterAt(file, st) {
    if (!(Number(st.size) <= METER_MOST_BYTES)) return null;
    const had = cache.get(file);
    if (had && had.mtimeMs === st.mtimeMs && had.size === st.size) return had.meter;
    const meter = readJson(file, null);
    if (!isObj(meter)) return null;
    const kept = [...cache].filter(([f]) => f !== file).slice(-(CACHE_MAX - 1));
    cache = new Map([...kept, [file, { mtimeMs: st.mtimeMs, size: st.size, meter }]]);
    return meter;
  }

  function look(ctx, orb, run) {
    const r = isObj(run) ? run : {};
    const dir = meterDirOf(ctx, orb);
    const file = dir ? path.join(dir, 'meter.json') : '';
    const st = file ? statOf(file) : null;
    const meter = st ? meterAt(file, st) : null;
    return phoneMeter(meter, { running: r.running === true, startedAt: r.startedAt, mtimeMs: st ? st.mtimeMs : 0, statusLineOn: statusLineOn(ctx) });
  }

  return { look };
}

module.exports = { phoneMeter, statusLineOn, meterDirOf, createMeterReader, MAIN };
