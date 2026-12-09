'use strict';
// Usage per model, at no cost (formats.md "Accounts, slots and usage"). Windows come from what Claude Code already
// gives: the status line's rate_limits (used_percentage 0 to 100, resets_at in seconds) and stream-json
// rate_limit_event lines (unifiedWindows with utilization 0 to 1, resetsAt in seconds). Every window is its own line,
// keys this build does not know included. five_hour and seven_day count for every Claude model; any other window counts
// for a model only through models.json limitKeys. Tokens and cost per model are summed from the orbs' meters. Nothing
// here reads a file or starts a program.

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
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

function cleanWindows(list) {
  return sortWindows((Array.isArray(list) ? list : []).filter(w => isObj(w) && KEY.test(str(w.key)) && isNum(w.used))
    .map(w => ({ key: w.key, used: round(clamp01(w.used)), resetsAt: isNum(w.resetsAt) && w.resetsAt > 0 ? w.resetsAt : 0 })));
}

function cleanOut(out) {
  const kept = Object.entries(isObj(out) ? out : {}).filter(([k, until]) => KEY.test(k) && isNum(until));
  return kept.length ? Object.fromEntries(kept) : null;
}

function cleanAccount(a) {
  const e = isObj(a) ? a : {};
  const out = cleanOut(e.out);
  return {
    at: isNum(e.at) ? e.at : 0, source: str(e.source),
    ...(typeof e.signedIn === 'boolean' ? { signedIn: e.signedIn } : {}), ...(typeof e.ready === 'boolean' ? { ready: e.ready } : {}),
    windows: cleanWindows(e.windows), ...(out ? { out } : {}),
  };
}

const cleanTotals = t => ({ tokens: isNum(t.tokens) && t.tokens > 0 ? Math.round(t.tokens) : 0, costUsd: isNum(t.costUsd) && t.costUsd > 0 ? round(t.costUsd) : 0 });
function cleanOrb(o) {
  return { ...cleanTotals(o), minutes: isNum(o.minutes) && o.minutes > 0 ? Math.round(o.minutes) : 0, model: str(o.model).slice(0, 40), account: str(o.account).slice(0, 41) };
}
const mapOf = (v, fn) => Object.fromEntries(Object.entries(isObj(v) ? v : {}).filter(([, x]) => isObj(x)).map(([k, x]) => [k, fn(x)]));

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
  return { v: 1, accounts: mapOf(d.accounts, cleanAccount), models: mapOf(d.models, cleanTotals), orbs: mapOf(d.orbs, cleanOrb) };
}

/**
 * The record with an account's windows brought up to date: a new window replaces the one with its key, the others stay,
 * and any window whose reset has passed goes. The record given is never changed.
 * @param {object} cache
 * @param {string} accountId
 * @param {object[]} windows
 * @param {number} [now]
 * @param {string} [source] statusline, rate-event or probe
 * @returns {object}
 */
function merge(cache, accountId, windows, now = Date.now(), source = 'statusline') {
  const doc = normalize(cache);
  const prev = doc.accounts[accountId] || cleanAccount({});
  const fresh = cleanWindows(windows);
  const kept = prev.windows.filter(w => !fresh.some(n => n.key === w.key));
  const live = [...kept, ...fresh].filter(w => !(w.resetsAt && w.resetsAt <= now));
  return { ...doc, accounts: { ...doc.accounts, [accountId]: { ...prev, at: now, source, windows: sortWindows(live) } } };
}

/**
 * Tokens and cost by model, summed from the orbs' meters (usage.orbs), for one account or, with none, for all.
 * @param {object} meters {<orbId>: {tokens, costUsd, model, account}}
 * @param {string} [accountId]
 * @returns {object} {<model>: {tokens, costUsd}}
 */
function perModel(meters, accountId) {
  const totals = {};
  for (const o of Object.values(isObj(meters) ? meters : {})) {
    if (!isObj(o) || !str(o.model) || (accountId && o.account !== accountId)) continue;
    const t = cleanTotals(o);
    const had = totals[o.model] || { tokens: 0, costUsd: 0 };
    totals[o.model] = { tokens: had.tokens + t.tokens, costUsd: round(had.costUsd + t.costUsd) };
  }
  return totals;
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

module.exports = {
  parseStatusline, parseRateEvent, perModel, linesFor, merge, ranOut, markOut, clearOut, isOut, empty, normalize, labelFor, ACCOUNT_WIDE,
};
