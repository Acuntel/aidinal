'use strict';
// The models part: which models can be used on this computer now (ctx.models), GET /api/models and POST
// /api/models/pull for the picker, and the main orb's model picking: its brief's model lines, its propose command and
// the Yes on a model line in Needs you. A Claude model is connected when Claude Code is there and an account is signed
// in and ready, read from the accounts part and usage.json, which run nothing; a local one when Ollama answers on this
// computer and the model is on its disk (lib/model-pick.js). Ollama is asked only on this computer, when the facts are
// older than a few seconds, and while a download runs. A download starts only after a Yes, the main orb's or the
// picker's, and never in the self-check. A download that ends without its model, or still runs after two hours,
// drops the job its Yes was for, and one notice says so.
const fs = require('fs');
const path = require('path');
const pick = require('../lib/model-pick');

const OLLAMA_WAIT_MS = 1500;
const FRESH_MS = 5000;
const PULL_LOOK_MS = 20000;
const PULL_WAIT_MS = 2 * 60 * 60 * 1000;      // a download that still runs after this is given up
const BRIEF_TITLE = 'Models now';             // the name hub.md gives this section of the brief
const BRIEF_MAX = 1000;
const GB = 2 ** 30;
const LOOPBACK = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/;
const SAY = Object.freeze({
  smoke: 'The self-check downloads no models.',
  notLocal: 'Only a local model can be downloaded.',
  off: 'Ollama is not running, so nothing can be downloaded.',
  failed: 'Aidinal could not start the download.',
  noJob: 'Say what the job is, so the orb starts with it after the Yes.',
  noNeeds: 'The Needs you list is not running.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && (e.code || e.message)) || e).replace(/[.\s]+$/, '');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const oneLine = v => str(v).replace(/\s+/g, ' ').trim();

const modelsOf = state => (isObj(state.ctx.cfg) && Array.isArray(state.ctx.cfg.models) ? state.ctx.cfg.models.filter(m => isObj(m) && str(m.id)) : []);
const baseOf = state => str(isObj(state.ctx.cfg) ? state.ctx.cfg.ollama : '').replace(/\/+$/, '');
const tell = (state, line) => { if (typeof state.ctx.notice === 'function') state.ctx.notice(line); };

// usage.json as the accounts part keeps it, for whether a slot is ready; a file that cannot be read says nothing.
function readUsage(state) {
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(str(state.ctx.dataDir), 'usage.json'), 'utf8'));
    return isObj(doc) && isObj(doc.accounts) ? doc.accounts : {};
  } catch {
    return {};
  }
}

// The accounts as model-pick reads them: signed in from the accounts part, ready from usage.json (Main always is).
// Without the accounts part the accounts are not known, and Claude Code alone decides.
function accountsNow(state) {
  const accounts = state.ctx.accounts;
  if (!isObj(accounts) || typeof accounts.menu !== 'function') return null;
  let menu;
  try { menu = accounts.menu(); } catch { return null; }
  const usage = readUsage(state);
  return (Array.isArray(menu) ? menu : []).filter(isObj).map(a => ({
    id: str(a.id), provider: str(a.provider), on: a.on !== false, signedIn: a.signedIn === true,
    ready: !str(a.slot) || (isObj(usage[a.id]) && usage[a.id].ready === true),
  }));
}

function factsNow(state) {
  return { models: modelsOf(state), accounts: accountsNow(state), ollama: { up: state.ollama.up, disk: { ...state.ollama.disk } }, tools: isObj(state.ctx.tools) ? state.ctx.tools : {} };
}

async function readOllama(state) {
  const base = baseOf(state);
  if (!LOOPBACK.test(base) || typeof state.d.fetch !== 'function') return { up: false, disk: {} };
  try {
    const r = await state.d.fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(OLLAMA_WAIT_MS) });
    const j = await r.json();
    const list = isObj(j) && Array.isArray(j.models) ? j.models : [];
    return { up: true, disk: Object.fromEntries(list.filter(m => isObj(m) && str(m.name)).map(m => [m.name, Math.round((Number(m.size) || 0) / GB)])) };
  } catch {
    return { up: false, disk: {} };
  }
}

const sameDisk = (a, b) => a.up === b.up && JSON.stringify(Object.keys(a.disk).sort()) === JSON.stringify(Object.keys(b.disk).sort());

/** Asks Ollama again; one read at a time. When what it has changed, the bus hears 'models'. */
function refresh(state) {
  if (state.reading) return state.reading;
  state.reading = readOllama(state).then(next => {
    const changed = !sameDisk(state.ollama, next);
    state.ollama = next;
    state.at = state.d.now();
    state.reading = null;
    if (changed) {
      if (isObj(state.ctx.bus) && typeof state.ctx.bus.emit === 'function') state.ctx.bus.emit('models', connectedNow(state, false));
      openArrived(state);
    }
    return next;
  });
  return state.reading;
}

const stale = state => state.d.now() - state.at > FRESH_MS;
const onDisk = (state, m) => has(state.ollama.disk, str(m.model));

function connectedNow(state, look = true) {
  if (look && stale(state)) refresh(state);
  return pick.connected(factsNow(state));
}

/** Each model with what the picker and the brief show: connected or why not, and whether a Yes may download it. */
function listNow(state) {
  const facts = factsNow(state);
  return facts.models.map(m => {
    const s = pick.status(m, facts);
    const local = m.kind === 'local';
    return {
      id: m.id, name: str(m.name), full: str(m.full), kind: str(m.kind), color: str(m.color), tag: str(m.model), size: Number(m.size) || 0,
      goodAt: pick.pickList([m], [m.id])[0].goodAt, cost: str(m.cost), connected: s.connected, why: s.why,
      download: local && facts.ollama.up && !onDisk(state, m), pulling: state.pulling.has(m.id),
    };
  });
}

// ---------- downloads ----------

// What the app's own server still downloads (the pulls its /api/state gives), or null when it could not say.
async function serverPulls(state) {
  const token = str(state.d.env().AIDINAL_TOKEN);
  if (typeof state.ctx.url !== 'function' || !token || typeof state.d.fetch !== 'function') return null;
  try {
    const r = await state.d.fetch(state.ctx.url('/api/state'), { headers: { 'x-aidinal': token }, signal: AbortSignal.timeout(OLLAMA_WAIT_MS) });
    const j = await r.json();
    return r.ok && isObj(j) && isObj(j.pulls) ? Object.keys(j.pulls) : null;
  } catch {
    return null;
  }
}

// Ollama read from now on: a read already under way may have started before a download ended.
async function freshRead(state) {
  if (state.reading) await state.reading;
  return refresh(state);
}

// Where one download is: 'done' once its model is on disk, 'failed' once the server no longer downloads it or it has
// run past two hours, else '' while it runs.
function pullState(state, id, since, running) {
  const m = modelsOf(state).find(x => x.id === id);
  if (!m || onDisk(state, m)) return 'done';
  const stopped = Array.isArray(running) && !running.includes(id);
  return stopped || state.d.now() - since >= PULL_WAIT_MS ? 'failed' : '';
}

// A download that did not bring its model: the job its Yes was for is dropped, so it never starts later, and said once.
function gaveUp(state, id) {
  const m = modelsOf(state).find(x => x.id === id) || { id };
  const waited = state.waiting.some(w => w.id === id);
  state.waiting = state.waiting.filter(w => w.id !== id);
  if (waited) tell(state, `${str(m.name) || id} did not finish downloading, so the orb you said Yes to did not start.`);
}

function stopWatch(state) {
  if (state.timer) state.d.clearInterval(state.timer);
  state.timer = null;
}

// One look while downloads run: first what the server still downloads, then Ollama's disk, so a download that ended
// between the two reads is on disk by the second. A model on disk starts the orb waiting for it (refresh).
async function lookAtPulls(state) {
  const running = await serverPulls(state);
  await freshRead(state);
  const seen = [...state.pulling].map(([id, since]) => [id, pullState(state, id, since, running)]);
  seen.filter(([, where]) => where === 'failed').forEach(([id]) => gaveUp(state, id));
  const over = new Set(seen.filter(([, where]) => where).map(([id]) => id));
  state.pulling = new Map([...state.pulling].filter(([id]) => !over.has(id)));
  if (!state.pulling.size) stopWatch(state);
}

// While a download runs, Ollama and the server are asked again now and then, so the orb waiting for it starts once its
// model is there, and a download that ends without it is said.
function watchPulls(state) {
  if (state.timer || !state.pulling.size) return;
  state.timer = state.d.setInterval(() => lookAtPulls(state).catch(e => tell(state, `Aidinal could not check a model download (${why(e)}).`)), PULL_LOOK_MS);
  if (state.timer && typeof state.timer.unref === 'function') state.timer.unref();
}

/** Starts a local model's download through the app's own server, which shows its progress to the pages. */
async function pull(state, id) {
  const ctx = state.ctx;
  if (ctx.SMOKE) return { error: SAY.smoke };
  const m = modelsOf(state).find(x => x.id === id);
  if (!m || m.kind !== 'local') return { error: SAY.notLocal };
  if (!state.ollama.up) await refresh(state);
  if (!state.ollama.up) return { error: SAY.off };
  const token = str(state.d.env().AIDINAL_TOKEN);
  if (typeof ctx.url !== 'function' || !token || typeof state.d.fetch !== 'function') return { error: SAY.failed };
  try {
    const r = await state.d.fetch(ctx.url('/api/pull'), { method: 'POST', headers: { 'x-aidinal': token, 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
    if (!r.ok) return { error: SAY.failed };
  } catch (e) {
    return { error: `${SAY.failed.replace(/\.$/, '')} (${why(e)}).` };
  }
  if (!state.pulling.has(id)) state.pulling = new Map([...state.pulling, [id, state.d.now()]]);
  watchPulls(state);
  return { ok: true };
}

// ---------- the main orb's model picking ----------

const hubOf = state => (isObj(state.ctx.hub) ? state.ctx.hub : null);

// An orb the person said Yes to starts with its job, through the main orb's own open, which checks it is connected.
function openWithJob(state, id, job) {
  const hub = hubOf(state);
  if (!hub || typeof hub.act !== 'function') { tell(state, 'The main orb is not running, so the orb you said Yes to did not start.'); return ''; }
  const r = hub.act('open', { a: id, b: job });
  if (isObj(r) && r.error) { tell(state, r.error); return ''; }
  return 'opened';
}

// The models a Yes downloaded start once Ollama has them.
function openArrived(state) {
  const ready = state.waiting.filter(w => { const m = modelsOf(state).find(x => x.id === w.id); return m && onDisk(state, m); });
  if (!ready.length) return;
  state.waiting = state.waiting.filter(w => !ready.includes(w));
  ready.forEach(w => openWithJob(state, w.id, w.job));
}

function onYes(state, line) {
  const id = str(line.data.model), job = str(line.data.job);
  const m = modelsOf(state).find(x => x.id === id);
  if (!m) { tell(state, `There is no model called ${id || 'that'} any more, so nothing started.`); return ''; }
  if (m.kind !== 'local' || onDisk(state, m)) return openWithJob(state, id, job);
  state.waiting = [...state.waiting.filter(w => w.id !== id), { id, job }];
  pull(state, id).then(r => { if (r.error) { state.waiting = state.waiting.filter(w => w.id !== id); tell(state, r.error); } });
  return 'downloading';
}

// Yes on a model line starts its orb, after a download when it needs one; No starts nothing. ctx.needs is wrapped
// where it stands now, so every page that presses a line, through whatever wraps it later, reaches this.
function wrapNeeds(state) {
  const needs = state.ctx.needs;
  if (!isObj(needs) || typeof needs.act !== 'function' || typeof needs.list !== 'function') return;
  const base = needs.act;
  needs.act = (id, button, words) => {
    const line = needs.list().find(l => l.id === id);
    const r = base(id, button, words);
    if (!isObj(r) || !r.ok || !line || line.kind !== 'model' || button !== 'yes') return r;
    return { ...r, did: onYes(state, line) };
  };
}

/**
 * The propose command: a Needs you model line with the model's cost. Its job is shown whole on the line, so Yes types
 * only words the person read: a job longer than the line can show is refused. Nothing starts or downloads before Yes.
 */
function propose(state, id, job) {
  const m = modelsOf(state).find(x => x.id === id);
  if (!m) return { error: `There is no model called ${id || 'that'}. Ids: ${modelsOf(state).map(x => x.id).join(', ')}.` };
  const words = oneLine(job);
  if (!words) return { error: SAY.noJob };
  const facts = factsNow(state), s = pick.status(m, facts);
  const later = m.kind === 'local' && facts.ollama.up && !onDisk(state, m);
  if (!s.connected && !later) return { error: s.why };
  const there = m.kind === 'local' && onDisk(state, m);
  const room = pick.jobRoom(m, { onDisk: there });
  if (words.length > room) return { error: `The job is longer than its line can show, so give a job of at most ${room} characters and tell the orb the rest once it has started.` };
  const needs = state.ctx.needs;
  if (!isObj(needs) || typeof needs.add !== 'function') return { error: SAY.noNeeds };
  const r = needs.add(pick.proposalLine(m, { job: words, onDisk: there }));
  if (!isObj(r) || !r.ok) return { error: (isObj(r) && str(r.why)) || SAY.noNeeds };
  return { say: `Added a line to Needs you asking to start ${m.name}. Nothing starts${later ? ' or downloads' : ''} before Yes.` };
}

function joinHub(state) {
  const hub = hubOf(state);
  if (!hub) return;
  if (typeof hub.addCommand === 'function') hub.addCommand('propose', b => propose(state, str(b.a), str(b.b)));
  if (typeof hub.addBrief === 'function') hub.addBrief(() => ({ title: BRIEF_TITLE, lines: pick.briefLines(listNow(state)), max: BRIEF_MAX }));
}

/**
 * Starts the models part: ctx.models {list, connected, facts, refresh, pull}, GET /api/models, POST /api/models/pull,
 * and the main orb's propose command, brief lines and model-line Yes.
 * @param {object} ctx the shell context
 * @param {{fetch?: Function, now?: Function, env?: Function, setInterval?: Function, clearInterval?: Function}} [deps]
 *   stand-ins for tests
 * @returns {{refresh: Function}}
 */
function start(ctx, deps = {}) {
  const d = { fetch: globalThis.fetch, now: Date.now, env: () => process.env, setInterval, clearInterval, ...(isObj(deps) ? deps : {}) };
  const state = { ctx, d, ollama: { up: false, disk: {} }, at: 0, reading: null, pulling: new Map(), timer: null, waiting: [] };
  ctx.models = Object.freeze({
    list: () => listNow(state), connected: () => connectedNow(state), facts: () => factsNow(state), refresh: () => refresh(state), pull: id => pull(state, id),
  });
  if (isObj(ctx.http) && typeof ctx.http.add === 'function') {
    ctx.http.add('GET', '/api/models', async () => {
      if (stale(state)) await refresh(state);
      return { models: listNow(state), ollama: { up: state.ollama.up } };
    });
    ctx.http.add('POST', '/api/models/pull', (req, res, { body }) => pull(state, isObj(body) ? str(body.id) : ''));
  }
  wrapNeeds(state);
  joinHub(state);
  if (isObj(ctx.bus) && typeof ctx.bus.on === 'function') ctx.bus.on('quit', () => { if (state.timer) d.clearInterval(state.timer); });
  refresh(state);
  return { refresh: () => refresh(state) };
}

module.exports = { start, SAY };
