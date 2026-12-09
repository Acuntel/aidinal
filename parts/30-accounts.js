'use strict';
// The accounts part. Every orb, the main orb included, runs on an account: the person's own ~/.claude (Main) or a
// sign-in slot made with accounts.ps1, which keeps the person's own setup (lib/slots.js mirrors it before each launch,
// through ctx.orbEnv). The account an orb runs on is kept in rec.keep and in usage.json, so a reopened orb keeps it.
// Usage comes at no cost from what orbs already write: the status line's meter.json gives the windows and tokens, and a
// stopfail line with err limit in events.jsonl says an account ran out. Then the next ready account for the same model
// is offered in a Needs you line (Switch account, Wait), or taken at once with a notice when switching by itself is on.
// A switch restarts the orb on the slot with --resume once, and starts fresh from the orb's plain-words summary when no
// conversation is found; the words wait for session.json through ctx.typeWhenReady. A slot that needs a first start
// gets a line that opens it in Terminal with the person. This part starts no program of its own.
//
// It gives ctx.accounts, ctx.usage (which /api/usage answers from), the doors orb.accounts, orb.usage,
// orb.switchAccount and hub.accounts, the 'account' event to an orb's page, and the Accounts settings section.
const os = require('os');
const path = require('path');
const fs = require('fs');
const accountsLib = require('../lib/accounts');
const slots = require('../lib/slots');
const usageLib = require('../lib/usage');
const switcher = require('../lib/account-switch');
const launch = require('../lib/launch');
const atomic = require('../lib/atomic');
const configLib = require('../lib/config');
const settingsModel = require('../lib/settings-model');
const { createTail } = require('../lib/tail');

const FILES = Object.freeze({ usage: 'usage.json', peers: 'peer-accounts.json', meter: 'meter.json', events: 'events.jsonl', status: 'status.json' });
const TICK_MS = 1000;
const REFRESH_EVERY = 15;                  // ticks between looks at the slots, the sign-ins and teammates' lists
const RECHECK_MS = 60 * 60 * 1000;         // a usage limit an orb hit counts for an hour unless a window says longer
const OUTPUT_KEEP = 4000;
const LABEL_IN_TEXT = 30;
const ORBS_KEPT = 200;
const SECTION_ORDER = 50;
const DEFAULT_GRID = Object.freeze({ cols: 100, rows: 30 });

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const clip = (s, n = LABEL_IN_TEXT) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}...` : s);
const listOf = doc => (isObj(doc) && Array.isArray(doc.accounts) ? doc.accounts : []);
const fileThere = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const parse = text => { try { return JSON.parse(text); } catch { return null; } };
// A Needs you line starts with a capital letter, so a label that does not is named as "The account <label>".
const opening = label => (/^[A-Z0-9]/.test(label) ? label : `The account ${label}`);

// ---------- where things are ----------

function placesFor(ctx, deps) {
  if (ctx.SMOKE) {
    // The self-check's own Claude Code folder stands in for ~/.claude; there is no default slots folder.
    const smoke = launch.smokeClaudeDir(process.env);
    return { home: str(deps.home), homeClaude: deps.homeClaude || smoke, homeJson: deps.homeJson || (smoke ? path.join(smoke, '.claude.json') : '') };
  }
  const home = deps.home || os.homedir();
  return { home, homeClaude: deps.homeClaude || path.join(home, '.claude'), homeJson: deps.homeJson || path.join(home, '.claude.json') };
}

const me = state => str(state.ctx.config && state.ctx.config.person && state.ctx.config.person.id) || 'owner';
const models = state => (state.ctx.cfg && Array.isArray(state.ctx.cfg.models) ? state.ctx.cfg.models : []);
const modelName = (state, id) => str((models(state).find(m => m.id === id) || {}).name) || id;
const workdirOf = state => str(state.ctx.workdir) || str(state.ctx.config && state.ctx.config.workdir);
const orbName = (state, rec) => str(rec.name) || str(rec.boardName) || modelName(state, rec.id);

function slotsDirOf(state) {
  const given = str(isObj(state.ctx.config.accounts) ? state.ctx.config.accounts.slotsDir : '');
  if (given) return given;
  return state.places.home ? accountsLib.slotsDirFor(state.ctx.config, state.places.home) : '';
}
const configDirOf = (state, acc) => (acc.slot ? (slotsDirOf(state) ? path.join(slotsDirOf(state), acc.slot) : '') : state.places.homeClaude);

// ---------- the account list, the sign-ins and the menu ----------

function saveAccounts(state) {
  try { accountsLib.save(state.ctx.dataDir, state.doc); } catch (e) { state.ctx.notice(`Aidinal could not save the account list (${why(e)}).`); }
}

// Whether an account is signed in on this computer and would start with no first-run screen, from its files only.
function factsOf(state, acc, homeJson) {
  const dir = configDirOf(state, acc);
  if (!dir) return { signedIn: false, ready: false };
  const json = acc.slot ? atomic.readJson(path.join(dir, '.claude.json'), null) : homeJson;
  const signedIn = fileThere(path.join(dir, '.credentials.json')) || isObj(json && json.oauthAccount);
  const ready = !acc.slot || slots.ready(slots.syncGlobal(homeJson, json), workdirOf(state)).ok;
  return { signedIn, ready };
}

function withFacts(cache, id, f) {
  const prev = cache.accounts[id] || { at: 0, source: '', windows: [] };
  if (prev.signedIn === f.signedIn && prev.ready === f.ready) return cache;
  return { ...cache, accounts: { ...cache.accounts, [id]: { ...prev, signedIn: f.signedIn, ready: f.ready } } };
}

/** Looks again at the slots folder, teammates' pooled lists and every account's sign-in. */
function refresh(state) {
  const dir = slotsDirOf(state);
  const next = accountsLib.ensure(state.doc, me(state), dir ? accountsLib.findSlots(dir) : []);
  if (next !== state.doc) { state.doc = next; saveAccounts(state); }
  state.peers = accountsLib.readPeers(path.join(state.ctx.dataDir, FILES.peers));
  const homeJson = atomic.readJson(state.places.homeJson, null);
  state.facts = Object.fromEntries(listOf(state.doc).map(a => [a.id, factsOf(state, a, homeJson)]));
  const before = state.usage;
  state.usage = Object.entries(state.facts).reduce((u, [id, f]) => withFacts(u, id, f), state.usage);
  if (state.usage !== before) state.dirty = true;
}

function members(state) {
  const peers = state.peers.filter(p => p.name).map(p => ({ id: p.owner, name: p.name }));
  return [...configLib.PEOPLE.map(p => ({ id: p.id, name: p.name })), ...peers];
}

function menuItems(state) {
  const signedIn = Object.fromEntries(Object.entries(state.facts).map(([id, f]) => [id, f.signedIn]));
  return accountsLib.menuFor({ me: me(state), space: state.ctx.config.space, accounts: state.doc, peerPooled: state.peers, signedIn, members: members(state) });
}

const mainAccount = state => listOf(state.doc).find(a => a.owner === me(state) && a.slot === '') || listOf(state.doc)[0] || null;

/** The main orb's account: the one its part names (ctx.hub.account()), else Main. */
function mainAccountFor(state) {
  let id = '';
  try { id = state.ctx.hub && typeof state.ctx.hub.account === 'function' ? state.ctx.hub.account() : ''; } catch { id = ''; }
  return (typeof id === 'string' && accountsLib.byId(state.doc, id)) || mainAccount(state);
}

// ---------- each orb's account and its usage ----------

function accountOf(state, rec) {
  const kept = rec && rec.orbId && state.usage.orbs[rec.orbId] ? state.usage.orbs[rec.orbId].account : '';
  return accountsLib.byId(state.doc, kept) || mainAccount(state);
}

function orbEntry(state, rec) {
  const had = state.usage.orbs[rec.orbId];
  return had || { tokens: 0, costUsd: 0, minutes: 0, model: str(rec.id), account: '' };
}

function saveUsage(state) {
  const open = new Set([...state.ctx.orbs.values()].map(r => r.orbId));
  const ids = Object.keys(state.usage.orbs);
  const drop = new Set(ids.filter(id => !open.has(id)).slice(0, Math.max(0, ids.length - ORBS_KEPT)));
  const orbs = Object.fromEntries(Object.entries(state.usage.orbs).filter(([id]) => !drop.has(id)));
  state.usage = { ...state.usage, orbs, models: usageLib.perModel(orbs) };
  state.dirty = false;
  try { atomic.writeJsonAtomic(path.join(state.ctx.dataDir, FILES.usage), usageLib.normalize(state.usage)); } catch (e) {
    state.ctx.notice(`Aidinal could not save the usage record (${why(e)}).`);
  }
}

/** Puts an orb on an account from its next start, kept in rec.keep and in usage.json. */
function setAccount(state, rec, id) {
  state.usage = { ...state.usage, orbs: { ...state.usage.orbs, [rec.orbId]: { ...orbEntry(state, rec), account: id } } };
  rec.keep = { ...(isObj(rec.keep) ? rec.keep : {}), account: id };
  saveUsage(state);
}

// The orb's meter.json, written by its status line: the account's windows and the orb's tokens and cost.
function readMeter(state, rec) {
  const meter = atomic.readJson(path.join(rec.dir, FILES.meter), null);
  if (!isObj(meter) || meter.at === state.meterAt.get(rec.key)) return;
  state.meterAt.set(rec.key, meter.at);
  const acc = accountOf(state, rec);
  if (!acc) return;
  const windows = usageLib.parseStatusline(meter.limits);
  if (windows.length) state.usage = usageLib.merge(state.usage, acc.id, windows, Date.now(), 'statusline');
  const tokens = isObj(meter.tokens) ? (Number(meter.tokens.in) || 0) + (Number(meter.tokens.out) || 0) : 0;
  const status = atomic.readJson(path.join(rec.dir, FILES.status), null);
  const minutes = isObj(status) && Number.isFinite(status.minutes) ? status.minutes : 0;
  const entry = { tokens, costUsd: Number(meter.costUsd) || 0, minutes, model: str(rec.id), account: acc.id };
  state.usage = { ...state.usage, orbs: { ...state.usage.orbs, [rec.orbId]: entry } };
  state.dirty = true;
}

// ---------- a usage limit: the offer, the switch by itself, or the wait ----------

function addLine(state, line) {
  const needs = state.ctx.needs;
  if (isObj(needs) && typeof needs.add === 'function') return needs.add(line);
  state.ctx.notice(line.text);
  return { ok: false };
}

function dismissLines(state, rec, keep) {
  const needs = state.ctx.needs;
  if (!isObj(needs) || typeof needs.list !== 'function') return;
  needs.list().filter(l => l.kind === 'account' && l.orb === rec.orbId && !keep(l)).forEach(l => needs.act(l.id, 'dismiss'));
}

function limitLine(state, rec, from, choice) {
  const base = { kind: 'account', orb: rec.orbId, orbName: orbName(state, rec), dedupe: `account|${rec.orbId}|limit`, data: { from: from.id, model: rec.id, limit: true } };
  if (choice.action === 'wait') return addLine(state, { ...base, text: choice.say, buttons: ['wait'], data: { ...base.data, account: '' } });
  const text = `The ${clip(from.label)} account ran out for ${modelName(state, rec.id)}, and ${clip(choice.account.label)} still has it.`;
  return addLine(state, { ...base, text, buttons: ['switch-account', 'wait'], data: { ...base.data, account: choice.account.id } });
}

function nextFor(state, rec, current) {
  return switcher.next({
    model: rec.id, current, menu: menuItems(state), usage: state.usage, ready: id => Boolean(state.facts[id] && state.facts[id].ready),
    auto: isObj(state.ctx.config.accounts) && state.ctx.config.accounts.switchAutomatically === true, models: models(state), now: Date.now(),
  });
}

function onLimit(state, rec) {
  const from = accountOf(state, rec);
  if (!from) return;
  state.usage = usageLib.markOut(state.usage, from.id, rec.id, Date.now() + RECHECK_MS);
  state.dirty = true;
  const choice = nextFor(state, rec, from.id);
  if (choice.action === 'switch') {
    const r = switchOrb(state, rec, choice.account.id);
    if (r.did) {
      state.ctx.notice(`${orbName(state, rec)} ran out on ${clip(from.label)}, so it moved to ${clip(choice.account.label)} with the same model.`);
      return;
    }
  }
  limitLine(state, rec, from, choice.action === 'switch' ? { ...choice, action: 'offer' } : choice);
}

// A turn finished on this account and model, so the limit is over and its lines go.
function onTurnDone(state, rec) {
  const acc = accountOf(state, rec);
  if (!acc) return;
  const next = usageLib.clearOut(state.usage, acc.id, rec.id);
  if (JSON.stringify(next) !== JSON.stringify(usageLib.normalize(state.usage))) { state.usage = next; state.dirty = true; }
  dismissLines(state, rec, l => l.data.limit !== true);
}

function readEvents(state, rec) {
  const tail = state.tails.get(rec.key);
  if (!tail) return;
  do {
    for (const text of tail.read()) {
      const ev = parse(text);
      if (!isObj(ev)) continue;
      if (ev.e === 'stopfail' && ev.err === 'limit') onLimit(state, rec);
      else if (ev.e === 'stop') onTurnDone(state, rec);
    }
  } while (tail.more);
}

/** One beat: every open orb's meter and new hook lines, now and then the slots and sign-ins, then usage.json. */
function tick(state) {
  state.ticks += 1;
  if (state.ticks % REFRESH_EVERY === 0) refresh(state);
  for (const rec of [...state.ctx.orbs.values()]) {
    try { readMeter(state, rec); readEvents(state, rec); } catch (e) { state.ctx.notice(`Aidinal could not read the usage of ${orbName(state, rec)} (${why(e)}).`); }
  }
  if (state.dirty) saveUsage(state);
}

// ---------- switching an orb to another account ----------

function mirrorSlot(state, acc) {
  const dir = configDirOf(state, acc);
  if (!acc.slot || !dir) return;
  slots.mirror({ homeClaude: state.places.homeClaude, homeJson: state.places.homeJson, slotDir: dir }).problems.forEach(p => state.ctx.notice(p));
  state.facts = { ...state.facts, [acc.id]: factsOf(state, acc, atomic.readJson(state.places.homeJson, null)) };
}

function startFresh(state, rec, words) {
  const grid = isObj(rec.grid) ? rec.grid : DEFAULT_GRID;
  state.ctx.stopTerm(rec, { quiet: true });
  rec.session = '';
  const refused = state.ctx.startTerm(rec, grid.cols, grid.rows);
  // typeWhenReady types only once this start's session.json is there.
  if (!refused && words) state.ctx.typeWhenReady(rec, words, { enter: true });
  return refused ? 'refused' : 'fresh';
}

function carryChat(state, rec, acc) {
  const status = atomic.readJson(path.join(rec.dir, FILES.status), null);
  const p = switcher.plan({ canResume: slots.hasSession(configDirOf(state, acc), str(rec.session)), status });
  if (!p.resume) return startFresh(state, rec, p.words);
  state.switching.set(rec.key, { words: p.words, out: '' });
  return state.ctx.restartTerm(rec) === false ? 'refused' : 'resumed';
}

function firstStartLine(state, rec, acc) {
  addLine(state, {
    kind: 'account', orb: rec.orbId, orbName: orbName(state, rec), buttons: ['open-orb'], dedupe: `account|${rec.orbId}|first|${acc.id}`,
    text: `${opening(clip(acc.label))} needs one first start in Terminal before this orb can use it.`, data: { account: acc.id, firstStart: true },
  });
  return { firstStart: true, say: `${opening(clip(acc.label))} needs one first start in Terminal, so a line in Needs you opens it with you.` };
}

/**
 * Moves an orb to an account for the same model. A running orb restarts on it at once; one that is not running starts
 * on it next time. With firstStart the orb starts on a slot that still shows first-run screens, for the person.
 * @returns {{did: string} | {firstStart: true, say: string} | {error: string}}
 */
function switchOrb(state, rec, id, { firstStart = false } = {}) {
  const acc = accountsLib.byId(state.doc, id);
  if (!acc) return { error: `There is no account called ${clip(str(id), 41)}.` };
  const item = menuItems(state).find(i => i.id === id);
  if (!item) return { error: `${opening(clip(acc.label))} is not in the account menu on this computer.` };
  if (!item.on) return { error: item.say || `${opening(clip(acc.label))} cannot be used on this computer yet.` };
  mirrorSlot(state, acc);
  if (!firstStart && !(state.facts[acc.id] && state.facts[acc.id].ready)) return firstStartLine(state, rec, acc);
  setAccount(state, rec, acc.id);
  state.ctx.send(rec, 'account', { id: acc.id, label: acc.label, tag: item.tag });
  return { did: rec.term ? carryChat(state, rec, acc) : 'set' };
}

// A resume that found no conversation ends Claude Code; the orb then starts fresh from its summary.
function onTermExit(state, rec) {
  const entry = state.switching.get(rec && rec.key);
  if (!entry) return;
  state.switching.delete(rec.key);
  if (switcher.resumeFailed(entry.out)) startFresh(state, rec, entry.words);
}

function onTermData(state, rec, data) {
  const entry = state.switching.get(rec && rec.key);
  if (entry) state.switching.set(rec.key, { ...entry, out: (entry.out + str(data)).slice(-OUTPUT_KEEP) });
}

function onReady(state, rec) {
  state.switching.delete(rec.key);
  const current = accountOf(state, rec);
  dismissLines(state, rec, l => !(l.data.firstStart === true && current && l.data.account === current.id));
}

// ---------- the Needs you buttons, the doors, the settings and ctx ----------

function accountButton(state, line, button) {
  const rec = [...state.ctx.orbs.values()].find(r => r.orbId === line.orb);
  if (button === 'wait') return 'waiting';
  const asks = button === 'switch-account' || (button === 'open-orb' && line.data.firstStart === true);
  if (!rec || !asks) return '';
  const r = switchOrb(state, rec, str(line.data.account), { firstStart: button === 'open-orb' });
  if (r.error) state.ctx.notice(r.error);
  return r.did || '';
}

// Switch account, Wait and a first start's Open orb act here, after the status part's own act.
function wrapAct(state) {
  const needs = state.ctx.needs;
  if (!isObj(needs) || typeof needs.act !== 'function' || typeof needs.list !== 'function') return;
  const base = needs.act;
  needs.act = (id, button, words) => {
    const line = needs.list().find(l => l.id === id);
    const r = base(id, button, words);
    if (!isObj(r) || !r.ok || !line || line.kind !== 'account') return r;
    return { ...r, did: accountButton(state, line, button) };
  };
}

/** What /api/usage and the usage doors answer: an account's windows, its models, and the orb's own numbers. */
function readUsage(state, query) {
  const wanted = isObj(query) ? str(query.orb) : '';
  const rec = wanted ? [...state.ctx.orbs.values()].find(r => r.orbId === wanted || r.key === wanted) : null;
  const acc = rec ? accountOf(state, rec) : mainAccountFor(state);
  if (!acc) return { at: 0, week: null };
  const entry = state.usage.accounts[acc.id] || { at: 0, windows: [] };
  const now = Date.now();
  const windows = entry.windows.filter(w => !(w.resetsAt && w.resetsAt <= now));
  const lines = usageLib.linesFor(windows, models(state), usageLib.perModel(state.usage.orbs, acc.id));
  const week = windows.find(w => w.key === 'seven_day');
  const item = menuItems(state).find(i => i.id === acc.id);
  return {
    at: entry.at || 0, week: week ? { used: week.used, resets: week.resetsAt } : null, account: { id: acc.id, label: acc.label, tag: item ? item.tag : 'Yours' },
    windows: lines.windows, models: lines.models, orb: rec ? state.usage.orbs[rec.orbId] || null : null,
  };
}

function switchAnswer(state, rec, payload) {
  if (!rec) return { error: 'This window has no orb to switch.' };
  const id = isObj(payload) ? str(payload.account) : '';
  if (!id) return { error: 'Say which account to switch to.' };
  const r = switchOrb(state, rec, id);
  if (r.error) return { error: r.error };
  if (r.firstStart) return { ok: false, say: r.say };
  return { ok: true, did: r.did, account: id };
}

function openDoors(state) {
  const doors = state.ctx.doors;
  doors.handle('orb.accounts', ['orb'], (payload, caller) => ({ current: (accountOf(state, caller.rec) || {}).id || '', items: menuItems(state) }));
  doors.handle('orb.usage', ['orb'], (payload, caller) => readUsage(state, { orb: caller.rec ? caller.rec.orbId : '' }));
  doors.handle('orb.switchAccount', ['orb'], (payload, caller) => switchAnswer(state, caller.rec, payload));
  doors.handle('hub.accounts', ['hub'], () => ({ current: (mainAccountFor(state) || {}).id || '', items: menuItems(state), usage: readUsage(state, {}) }));
}

const rowKey = id => `a_${id.replace(/-/g, '_')}`;
function shownStatus(state, item) {
  const f = state.facts[item.id] || {};
  if (!f.signedIn) return 'Signed out on this computer.';
  return f.ready ? 'Signed in and ready.' : 'Signed in. It needs one first start in Terminal.';
}

function setPooled(state, id, on) {
  state.doc = accountsLib.setPooled(state.doc, id, on, me(state));
  saveAccounts(state);
}

function settingsRows(state) {
  const config = state.ctx.config;
  const a = isObj(config.accounts) ? config.accounts : {};
  const own = menuItems(state).filter(i => i.group === 'yours');
  const pooled = id => Boolean((accountsLib.byId(state.doc, id) || {}).pooled);
  return [
    { key: 'accounts.switchAutomatically', label: 'Switch account by itself', kind: 'toggle', value: a.switchAutomatically === true,
      say: 'When an account runs out, an orb moves to the next account that still has its model, yours first and then pooled. Off, it asks first. It never changes the model.' },
    { key: 'accounts.slotsDir', label: 'Sign-in slots folder', kind: 'text', value: str(a.slotsDir), placeholder: 'The .claude-accounts folder in your home folder',
      say: 'Each extra account signs in once in its own folder here. Run accounts.ps1 signin to make one.' },
    ...own.map(i => ({ key: `accounts.slot.${rowKey(i.id)}`, label: i.label, kind: 'shown', value: shownStatus(state, i) })),
    ...(accountsLib.inWorkspace(config.space) ? own.map(i => ({
      key: `accounts.pool.${rowKey(i.id)}`, label: `Pool ${i.label}`, kind: 'toggle', value: pooled(i.id), run: on => setPooled(state, i.id, on),
      say: 'Your teammates in this workspace can use it once you sign in to it on their computer.',
    })) : []),
  ];
}

// The variables a start on this account needs, with the slot mirrored first. This never throws: ctx.orbEnv would only
// report a throw, so a slot that cannot be used is said in a notice and the start goes on Main.
function slotEnvFor(state, acc, who = 'The main orb') {
  if (!acc || !acc.slot) return {};
  try {
    const dir = slotsDirOf(state);
    if (!dir) throw new Error('there is no slots folder');
    const env = accountsLib.envFor(acc, dir);
    mirrorSlot(state, acc);
    return env;
  } catch (e) {
    state.ctx.notice(`${who} starts on Main, since ${clip(acc.label)} could not be used (${why(e)}).`);
    return {};
  }
}

// An orb starts on the account it keeps. A teammate's account that is no longer pooled for you is not used: the orb
// goes back to Main and says so. Your own accounts are always used, and a signed-out one shows its own sign-in.
function orbEnvFor(state, rec) {
  const acc = accountOf(state, rec);
  if (!acc || !acc.slot) return {};
  if (acc.owner !== me(state) && !menuItems(state).some(i => i.id === acc.id && i.on)) {
    const main = mainAccount(state);
    if (main) setAccount(state, rec, main.id);
    state.ctx.notice(`${orbName(state, rec)} starts on Main, since ${clip(acc.label)} is no longer pooled for you on this computer.`);
    return {};
  }
  return slotEnvFor(state, acc, orbName(state, rec));
}

function ctxApi(state) {
  return {
    list: () => listOf(state.doc).map(a => ({ ...a })),
    menu: () => menuItems(state),
    accountOf: rec => accountOf(state, rec),
    setAccount: (rec, id) => setAccount(state, rec, id),
    switchOrb: (rec, id) => switchOrb(state, rec, id),
    envFor: id => slotEnvFor(state, accountsLib.byId(state.doc, id)),
    next: ({ model, current }) => switcher.next({ model, current, menu: menuItems(state), usage: state.usage, ready: id => Boolean(state.facts[id] && state.facts[id].ready),
      auto: isObj(state.ctx.config.accounts) && state.ctx.config.accounts.switchAutomatically === true, models: models(state) }),
    markOut: (id, model) => { state.usage = usageLib.markOut(state.usage, id, model, Date.now() + RECHECK_MS); saveUsage(state); },
    publishable: () => accountsLib.publishable(state.doc, me(state)),
    setPooled: (id, on) => setPooled(state, id, on),
    link: (peerAccount, slot) => { state.doc = accountsLib.link(state.doc, peerAccount, slot); saveAccounts(state); refresh(state); },
    refresh: () => refresh(state),
  };
}

function listen(state) {
  const bus = state.ctx.bus;
  bus.on('orb-open', rec => {
    const acc = accountOf(state, rec);
    if (acc) setAccount(state, rec, acc.id);
    state.tails.set(rec.key, createTail(path.join(rec.dir, FILES.events), { from: 'end' }));
  });
  bus.on('orb-ready', rec => onReady(state, rec));
  bus.on('term-data', (rec, data) => onTermData(state, rec, data));
  bus.on('term-exit', rec => onTermExit(state, rec));
  bus.on('orb-closed', rec => { state.tails.delete(rec.key); state.meterAt.delete(rec.key); state.switching.delete(rec.key); });
  bus.on('config', () => refresh(state));
  bus.on('quit', () => { clearInterval(state.timer); saveUsage(state); });
}

/**
 * Starts the accounts part. deps (for tests): home, homeClaude and homeJson in place of the person's own, and tickMs
 * (0 starts no timer; tick and refresh are then called by hand).
 * @param {object} ctx the shell context
 * @param {{home?: string, homeClaude?: string, homeJson?: string, tickMs?: number}} [deps]
 * @returns {{tick: Function, refresh: Function, setAccount: Function}}
 */
function start(ctx, deps = {}) {
  if (!isObj(ctx) || !path.isAbsolute(str(ctx.dataDir))) throw new Error('The accounts part needs the app\'s data folder.');
  const loaded = accountsLib.load(ctx.dataDir);
  if (loaded.problem) ctx.notice(loaded.problem);
  const state = {
    ctx, places: placesFor(ctx, deps), doc: loaded, usage: usageLib.normalize(atomic.readJson(path.join(ctx.dataDir, FILES.usage), null)),
    peers: [], facts: {}, tails: new Map(), meterAt: new Map(), switching: new Map(), ticks: 0, timer: null, dirty: false,
  };
  refresh(state);
  ctx.accounts = ctxApi(state);
  ctx.usage = { read: query => readUsage(state, query) };
  ctx.orbEnv(rec => orbEnvFor(state, rec));
  wrapAct(state);
  openDoors(state);
  settingsModel.of(ctx).addSection({ id: 'accounts', title: 'Accounts', order: SECTION_ORDER, rows: () => settingsRows(state),
    say: 'Each account is a sign-in on this computer. Orbs keep your own settings, rules, skills, agents and memory on every one.' });
  listen(state);
  const every = deps.tickMs === undefined ? TICK_MS : deps.tickMs;
  if (every > 0) {
    state.timer = setInterval(() => tick(state), every);
    if (typeof state.timer.unref === 'function') state.timer.unref();
  }
  return { tick: () => tick(state), refresh: () => refresh(state), setAccount: (rec, id) => setAccount(state, rec, id) };
}

module.exports = { start };
