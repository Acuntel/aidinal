'use strict';
// Usage per model, at no cost (formats.md "Accounts, slots and usage"). Windows come from what Claude Code already
// gives: the status line's rate_limits (used_percentage 0 to 100, resets_at in seconds) and stream-json
// rate_limit_event lines (unifiedWindows with utilization 0 to 1, resetsAt in seconds). Every window is its own line,
// keys this build does not know included, and keeps when it was seen, so an older reading never replaces a newer one.
// five_hour and seven_day count for every Claude model; any other window counts for a model only through models.json
// limitKeys. Tokens and cost are running totals counted from the orbs' meters: the orb's own, and per model for each
// account and for all, so moving an orb moves none of them. Only load reads a file; nothing here starts a program.
const fs = require('fs');
const path = require('path');

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
// A models.json id (config.extraModels allows dashes and a leading digit), as usage limits are kept by model.
const MODEL_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ACCOUNT_WIDE = Object.freeze(['five_hour', 'seven_day']);
const LABELS = Object.freeze({
  five_hour: 'Five-hour limit', seven_day: 'Weekly limit', seven_day_overage_included: 'Weekly limit with extra usage', spend_limit: 'Spend limit',
});
const OUT_AT = 1;
const MS_FROM = 1e11;          // a time below this is in seconds, above it already in milliseconds
const DIGITS = 4;
const MAX_WINDOWS = 20;
const NO_OWN_LIMIT = 'No separate limit is reported for it.';

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const round = n => Math.round(n * 10 ** DIGITS) / 10 ** DIGITS;
const clamp01 = n => Math.min(1, Math.max(0, n));
const toMs = t => (isNum(t) && t > 0 ? Math.round(t < MS_FROM ? t * 1000 : t) : 0);
const pct = used => Math.round(used * 100);
const isClaude = m => isObj(m) && m.kind !== 'local';

const rank = key => (ACCOUNT_WIDE.includes(key) ? ACCOUNT_WIDE.indexOf(key) : ACCOUNT_WIDE.length);
const byKey = (a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key);
const sortWindows = list => [...list].sort(byKey).slice(0, MAX_WINDOWS);

function windowOf(key, used, resetsAt, status) {
  const out = status === 'rejected';
  if (!KEY.test(str(key)) || (!isNum(used) && !out)) return null;
  return { key, used: out ? OUT_AT : round(clamp01(used)), resetsAt: toMs(resetsAt) };
}

/**
 * The windows in a status line's rate_limits, each its own window.
 * @param {object} rateLimits {<key>: {used_percentage, resets_at}}
 * @returns {Array<{key: string, used: number, resetsAt: number}>} used from 0 to 1, resetsAt in ms (0 when not given)
 */
function parseStatusline(rateLimits) {
  if (!isObj(rateLimits)) return [];
  const list = Object.entries(rateLimits).filter(([, w]) => isObj(w))
    .map(([k, w]) => windowOf(k, isNum(w.used_percentage) ? w.used_percentage / 100 : NaN, w.resets_at)).filter(Boolean);
  return sortWindows(list);
}

function parseLine(line) {
  if (isObj(line)) return line;
  try { return JSON.parse(String(line)); } catch { return null; }
}

/**
 * The windows in one stream-json rate_limit_event line: its unifiedWindows, and its own rateLimitType when those do not
 * name it. A rejected status means that window ran out.
 * @param {string|object} line
 * @returns {Array<{key: string, used: number, resetsAt: number}>}
 */
function parseRateEvent(line) {
  const ev = parseLine(line);
  if (!isObj(ev) || ev.type !== 'rate_limit_event' || !isObj(ev.rate_limit_info)) return [];
  const info = ev.rate_limit_info;
  const unified = isObj(info.unifiedWindows) ? Object.entries(info.unifiedWindows).filter(([, w]) => isObj(w))
    .map(([k, w]) => windowOf(k, w.utilization, w.resetsAt, w.status)).filter(Boolean) : [];
  const found = new Map(unified.map(w => [w.key, w]));
  const own = windowOf(str(info.rateLimitType), info.utilization, info.resetsAt, info.status);
  // The event's own window counts when unifiedWindows does not name it, or when it says that window ran out.
  if (own && (!found.has(own.key) || own.used === OUT_AT)) found.set(own.key, own);
  return sortWindows([...found.values()]);
}

const seenAt = w => (isNum(w.at) && w.at > 0 ? { at: w.at } : {});
function cleanWindows(list) {
  return sortWindows((Array.isArray(list) ? list : []).filter(w => isObj(w) && KEY.test(str(w.key)) && isNum(w.used))
    .map(w => ({ key: w.key, used: round(clamp01(w.used)), resetsAt: isNum(w.resetsAt) && w.resetsAt > 0 ? w.resetsAt : 0, ...seenAt(w) })));
}

function cleanOut(out) {
  const kept = Object.entries(isObj(out) ? out : {}).filter(([k, until]) => MODEL_ID.test(k) && isNum(until));
  return kept.length ? Object.fromEntries(kept) : null;
}

const cleanTotals = t => ({ tokens: isNum(t.tokens) && t.tokens > 0 ? Math.round(t.tokens) : 0, costUsd: isNum(t.costUsd) && t.costUsd > 0 ? round(t.costUsd) : 0 });
const mapOf = (v, fn) => Object.fromEntries(Object.entries(isObj(v) ? v : {}).filter(([, x]) => isObj(x)).map(([k, x]) => [k, fn(x)]));
const totalsOf = v => Object.fromEntries(Object.entries(mapOf(v, cleanTotals)).filter(([k]) => MODEL_ID.test(k)));

function cleanAccount(a) {
  const e = isObj(a) ? a : {};
  const out = cleanOut(e.out);
  const models = totalsOf(e.models);
  return {
    at: isNum(e.at) ? e.at : 0, source: str(e.source),
    ...(typeof e.signedIn === 'boolean' ? { signedIn: e.signedIn } : {}), ...(typeof e.ready === 'boolean' ? { ready: e.ready } : {}),
    windows: cleanWindows(e.windows), ...(out ? { out } : {}), ...(Object.keys(models).length ? { models } : {}),
  };
}

// The last meter counted for an orb: when it was written, the start it belongs to, the account that start ran on and
// its counters, so the next meter adds only what is new.
function cleanSeen(m) {
  if (!isObj(m) || !isNum(m.at) || m.at <= 0) return null;
  return { at: m.at, start: isNum(m.start) && m.start > 0 ? m.start : 0, account: str(m.account).slice(0, 41), ...cleanTotals(m) };
}

function cleanOrb(o) {
  const seen = cleanSeen(o.meter);
  return {
    ...cleanTotals(o), minutes: isNum(o.minutes) && o.minutes > 0 ? Math.round(o.minutes) : 0, model: str(o.model).slice(0, 40), account: str(o.account).slice(0, 41),
    ...(seen ? { meter: seen } : {}),
  };
}

/** An empty usage record. */
function empty() {
  return { v: 1, accounts: {}, models: {}, orbs: {} };
}

/**
 * A usage record in its saved shape: what is not valid is left out.
 * @param {object} doc
 * @returns {{v: number, accounts: object, models: object, orbs: object}}
 */
function normalize(doc) {
  const d = isObj(doc) ? doc : {};
  return { v: 1, accounts: mapOf(d.accounts, cleanAccount), models: totalsOf(d.models), orbs: mapOf(d.orbs, cleanOrb) };
}

// Of two readings of one window, the one seen later; the one given second wins a tie.
const newer = (had, fresh) => (!had || (fresh.at || 0) >= (had.at || 0) ? fresh : had);

/**
 * The record with an account's windows brought up to date: a window seen at a later time replaces the one with its key
 * (an older reading never does), the others stay, and any window whose reset has passed by now goes. The account's at
 * and source say when its newest reading was seen and where it came from. The record given is never changed.
 * @param {object} cache
 * @param {string} accountId
 * @param {object[]} windows each may carry its own at
 * @param {number} [now] the clock, for resets that passed
 * @param {string} [source] statusline, rate-event or probe
 * @param {number} [at] when these windows were seen, as a meter's at; now when not given
 * @returns {object}
 */
function merge(cache, accountId, windows, now = Date.now(), source = 'statusline', at = now) {
  const doc = normalize(cache);
  const prev = doc.accounts[accountId] || cleanAccount({});
  const seen = isNum(at) && at > 0 ? at : now;
  const fresh = cleanWindows(windows).map(w => ({ ...w, at: w.at || seen }));
  const byKey = new Map(prev.windows.map(w => [w.key, w]));
  fresh.forEach(w => byKey.set(w.key, newer(byKey.get(w.key), w)));
  const live = [...byKey.values()].filter(w => !(w.resetsAt && w.resetsAt <= now));
  const latest = seen >= prev.at;
  return { ...doc, accounts: { ...doc.accounts, [accountId]: { ...prev, at: latest ? seen : prev.at, source: latest ? source : prev.source, windows: sortWindows(live) } } };
}

const ZERO = Object.freeze({ tokens: 0, costUsd: 0 });
const plus = (a, b) => ({ tokens: a.tokens + b.tokens, costUsd: round(a.costUsd + b.costUsd) });
const addModel = (totals, model, added) => ({ ...totals, [model]: plus(totals[model] || ZERO, added) });

// What a meter added to the orb's last counted one, and the account it counts for. A meter of the same start (written
// before the start under way, or of the start the last one belonged to) goes on from it; a meter of a newer start, or
// one with a lower counter, is a new start counted from 0 for the account given.
function stepOf(seen, m, start, account) {
  const ofThisStart = start > 0 && m.at >= start;
  const goesOn = Boolean(seen) && (!ofThisStart || seen.start === start) && m.tokens >= seen.tokens && m.costUsd >= seen.costUsd;
  const base = goesOn ? seen : ZERO;
  return {
    added: { tokens: m.tokens - base.tokens, costUsd: round(m.costUsd - base.costUsd) },
    seen: { at: m.at, start: ofThisStart ? start : goesOn ? seen.start : 0, account: goesOn ? seen.account || account : account, tokens: m.tokens, costUsd: m.costUsd },
  };
}

/**
 * The record with one meter of an orb counted: what it added since the last meter counted goes to the orb's own totals,
 * to the per-model totals of the account its start ran on, and to the per-model totals for all accounts. A meter no
 * newer than the last one counted is skipped. The orb's current account is never changed here, so moving an orb to
 * another account moves none of its usage. The record given is never changed.
 * @param {object} cache
 * @param {{orbId: string, model: string, account: string, meter: {at: number, tokens: number, costUsd: number},
 *   start?: number, minutes?: number}} o model is the models.json id; tokens are in and out together; start is when the
 *   orb's Claude Code started this time (0 when not known)
 * @returns {object}
 */
function countMeter(cache, { orbId, model, account, meter, start = 0, minutes }) {
  const doc = normalize(cache);
  if (!str(orbId) || !MODEL_ID.test(str(model)) || !isObj(meter) || !isNum(meter.at) || meter.at <= 0) return doc;
  const m = { at: meter.at, ...cleanTotals(meter) };
  const had = doc.orbs[orbId] || { ...ZERO, minutes: 0, model, account: str(account) };
  if (had.meter && m.at <= had.meter.at) return doc;
  const step = stepOf(had.meter || null, m, isNum(start) ? start : 0, str(account));
  const counted = step.seen.account;
  const accounts = counted ? { ...doc.accounts, [counted]: { ...(doc.accounts[counted] || cleanAccount({})), models: addModel((doc.accounts[counted] || {}).models || {}, model, step.added) } } : doc.accounts;
  const orb = { ...had, ...plus(had, step.added), ...(isNum(minutes) ? { minutes } : {}), meter: step.seen };
  return normalize({ ...doc, accounts, models: addModel(doc.models, model, step.added), orbs: { ...doc.orbs, [orbId]: orb } });
}

/**
 * Tokens and cost by model as counted from the orbs' meters: for one account, or with none for all accounts.
 * @param {object} cache the usage record
 * @param {string} [accountId]
 * @returns {object} {<model>: {tokens, costUsd}}
 */
function perModel(cache, accountId) {
  const doc = normalize(cache);
  if (!accountId) return doc.models;
  return (doc.accounts[accountId] && doc.accounts[accountId].models) || {};
}

const addTotals = (totals, added) => Object.entries(added).reduce((t, [model, a]) => addModel(t, model, a), totals);
const laterOut = (out, added, now) => Object.entries(added).filter(([, until]) => until > now)
  .reduce((o, [model, until]) => ({ ...o, [model]: Math.max(until, o[model] || 0) }), out);

// One account of the run's record put on the record read: its windows (a later reading wins), its usage limits still
// on, its facts and what it counted.
function carryAccount(doc, id, a, now) {
  const seen = a.windows.length ? merge(doc, id, a.windows, now, a.source || 'statusline', a.at) : doc;
  const had = seen.accounts[id] || cleanAccount({});
  const out = laterOut(had.out || {}, a.out || {}, now);
  const facts = { ...(typeof a.signedIn === 'boolean' ? { signedIn: a.signedIn } : {}), ...(typeof a.ready === 'boolean' ? { ready: a.ready } : {}) };
  const account = { ...had, ...facts, ...(Object.keys(out).length ? { out } : {}), models: addTotals(had.models || {}, a.models || {}) };
  return { ...seen, accounts: { ...seen.accounts, [id]: account } };
}

/**
 * The record read from the file once it can be read again, with what this run kept while it could not. The run's
 * record began empty, so all it counted is new: it is added to the totals read. Windows seen later replace older ones,
 * usage limits still on stay, and each orb the run has keeps its account, model and minutes as the run has them, and
 * the last meter the run counted for it (else the one in the file), so counting goes on from there. Neither record is
 * changed.
 * @param {object} read the record in the file
 * @param {object} run the record this run kept meanwhile
 * @param {number} [now]
 * @returns {object}
 */
function carryOver(read, run, now = Date.now()) {
  const mine = normalize(run);
  const doc = Object.entries(mine.accounts).reduce((d, [id, a]) => carryAccount(d, id, a, now), normalize(read));
  const orbs = Object.entries(mine.orbs).reduce((all, [id, o]) => ({ ...all, [id]: { ...(all[id] || {}), ...o, ...plus(all[id] || ZERO, o) } }), doc.orbs);
  return normalize({ ...doc, models: addTotals(doc.models, mine.models), orbs });
}

const ownKeys = m => (isObj(m) && Array.isArray(m.limitKeys) ? m.limitKeys.filter(k => KEY.test(str(k))) : []);
const keysFor = (modelId, models) => [...ACCOUNT_WIDE, ...ownKeys((Array.isArray(models) ? models : []).find(m => isObj(m) && m.id === modelId))];

/** A window's name: Weekly limit, Five-hour limit, Weekly Opus limit, Monthly spend limit. */
function labelFor(key) {
  if (LABELS[key]) return LABELS[key];
  const words = str(key).split('_').filter(Boolean);
  const head = words.slice(0, 2).join('_');
  if (head === 'seven_day' || head === 'five_hour') {
    return `${LABELS[head].replace(/ limit$/, '')} ${words.slice(2).map(w => w[0].toUpperCase() + w.slice(1)).join(' ')} limit`;
  }
  return `${words.join(' ').replace(/^./, c => c.toUpperCase())} limit`;
}

function modelSay(own) {
  if (!own.length) return NO_OWN_LIMIT;
  const parts = own.map(w => `the ${labelFor(w.key)}, at ${pct(w.used)} percent`);
  return own.length === 1 ? `Its own limit is ${parts[0]}.` : `Its own limits are ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}.`;
}

/**
 * The lines to show: each window with its name and the Claude models it counts for, and each Claude model with its
 * tokens, cost and own limit, or the sentence that none is reported.
 * @param {object[]} windows
 * @param {object[]} models models.json models
 * @param {object} totals perModel's result
 * @returns {{windows: object[], models: object[]}}
 */
function linesFor(windows, models, totals) {
  const list = cleanWindows(windows);
  const claude = (Array.isArray(models) ? models : []).filter(isClaude);
  const sums = isObj(totals) ? totals : {};
  return {
    windows: list.map(w => ({
      key: w.key, label: labelFor(w.key), used: w.used, resetsAt: w.resetsAt, say: `${labelFor(w.key)}: ${pct(w.used)} percent used.`,
      models: claude.filter(m => ACCOUNT_WIDE.includes(w.key) || ownKeys(m).includes(w.key)).map(m => m.id),
    })),
    models: claude.map(m => {
      const own = list.filter(w => ownKeys(m).includes(w.key));
      const t = isObj(sums[m.id]) ? sums[m.id] : { tokens: 0, costUsd: 0 };
      return { model: m.id, name: str(m.name) || m.id, tokens: t.tokens, costUsd: t.costUsd, limits: own.map(w => w.key), say: modelSay(own) };
    }),
  };
}

/**
 * Whether a model has run out on an account by its windows: a window that counts for the model is full and its reset
 * has not passed.
 * @param {object[]} windows
 * @param {string} model models.json id
 * @param {object[]} models
 * @param {number} [now]
 * @returns {boolean}
 */
function ranOut(windows, model, models, now = Date.now()) {
  const keys = keysFor(model, models);
  return cleanWindows(windows).some(w => keys.includes(w.key) && w.used >= OUT_AT && !(w.resetsAt && w.resetsAt <= now));
}

/** The record with a usage limit an orb hit on this account and model, kept until the time given. */
function markOut(cache, accountId, model, until) {
  const doc = normalize(cache);
  const prev = doc.accounts[accountId] || cleanAccount({});
  return { ...doc, accounts: { ...doc.accounts, [accountId]: { ...prev, out: { ...(prev.out || {}), [model]: until } } } };
}

/** The record with that limit ended, as when a later turn on the account and model finished. */
function clearOut(cache, accountId, model) {
  const doc = normalize(cache);
  const prev = doc.accounts[accountId];
  if (!prev || !prev.out || !(model in prev.out)) return doc;
  const { [model]: gone, ...rest } = prev.out;
  const { out, ...without } = prev;
  return { ...doc, accounts: { ...doc.accounts, [accountId]: Object.keys(rest).length ? { ...without, out: rest } : without } };
}

/** Whether an orb hit a usage limit on this account and model that has not timed out. */
function isOut(cache, accountId, model, now = Date.now()) {
  const a = isObj(cache) && isObj(cache.accounts) ? cache.accounts[accountId] : null;
  const until = a && isObj(a.out) ? a.out[model] : undefined;
  return isNum(until) && until > now;
}

const BAD_SUFFIX = '.bad';
const parseJson = text => { try { return JSON.parse(text.replace(/^\ufeff/, '')); } catch { return undefined; } };

/**
 * The usage record in a file. A missing file is an empty record. One that cannot be read just now (held by another
 * program, no access) is blocked: nothing may be saved over it until a read works. One that is not a usage record is
 * kept as <name>.bad and the record starts again; when it cannot be set aside, it is blocked too.
 * @param {string} file
 * @returns {{doc: object, blocked: boolean, problem: string}}
 */
function load(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { doc: empty(), blocked: false, problem: '' };
    return { doc: empty(), blocked: true, problem: `The usage record could not be read (${why(e)}), so nothing is saved to it until it can be.` };
  }
  const raw = parseJson(text);
  if (isObj(raw)) return { doc: normalize(raw), blocked: false, problem: '' };
  try { fs.renameSync(file, file + BAD_SUFFIX); } catch (e) {
    return { doc: empty(), blocked: true, problem: `The usage record could not be read or set aside (${why(e)}), so nothing is saved to it until it can be.` };
  }
  return { doc: empty(), blocked: false, problem: `The usage record could not be read, so it was kept as ${path.basename(file)}${BAD_SUFFIX} and starts again.` };
}

module.exports = {
  parseStatusline, parseRateEvent, perModel, countMeter, carryOver, linesFor, merge, ranOut, markOut, clearOut, isOut, empty, normalize, load, labelFor,
  ACCOUNT_WIDE,
};
