'use strict';
// The computer's orbs from a paired device (RM 2.1, D1, D3, D4, D6, D7; R6 to R16, R19, R20): New orb's models, a new
// orb, a download, an orb's model chip and account pill, Stop, Close, Start again, the main orb's space, and a teammate's
// orb's Suggest and Start my own. Each goes through the computer's own function behind the same button there, so a device
// never does more than a person at the computer. An own orb is found only in ctx.orbs and a teammate's only in
// ctx.mail.peers (the viewer's rule); ids are checked by shape before any lookup, words by the say route's rules, and a
// sentence from the computer reaches the device with no full path. lib/remote-routes.js checks the device, the request
// and the limits first. Each function gives a promise of {status, body}.
const path = require('path');
const atomic = require('./atomic');
const mailbox = require('./mailbox');
const paths = require('./paths');
const redact = require('./redact');
const suggestLib = require('./suggest');
const stopNow = require('./stop-now');
const { HIDDEN } = require('./needs');

/** @typedef {{status: number, body: object}} Answer what a route sends: its status and its JSON body */
const MAIN = 'main';
const ORB_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MODEL_ID = /^[A-Za-z0-9._-]{1,40}$/;
const SPACE_ID = /^[a-z0-9-]{1,40}$/;
const ACCOUNT_ID = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const VIEWS = Object.freeze(['everyone', 'mine']);
const LIMITS = Object.freeze({ orbs: 12, text: 2000, suggestion: suggestLib.WORDS_MAX });
const NAME_MAX = 60;
const PERSON_NAME_MAX = 40;
const SAY_MAX = 400;
const SERVER = Object.freeze({ freshMs: 5000, waitMs: 1500 });   // the app server's state is read at most every 5 s
const SAY = Object.freeze({
  noModel: 'There is no model by that name on this computer.', words: 'The first message is one line of words.', empty: 'Type a message first.',
  long: 'A message holds at most 2,000 characters.', command: 'Words that start with ! or / run as a command, so type them on the computer.',
  hidden: 'This message holds a control or hidden character, so it was not sent.', accountId: 'Say which account, by its id.',
  account: 'That account cannot start an orb on this computer now, so pick another or let the computer pick.',
  space: 'There is no space by that name on this computer.', view: 'The view is Everyone or Only mine.',
  from: 'Say which teammate\'s orb it starts from, in a workspace.', full: 'Twelve orbs are open on the computer, so close one first.',
  noMain: 'The main orb is not running.', noPart: what => `The ${what} part is not running on the computer.`, orbId: 'That is not an orb on this computer.',
  noOrb: 'That orb is not open any more.', confirm: 'Confirm is true, or left out.', failed: 'That did not work on the computer. Try again in a moment.',
  started: n => `Started ${n} on your computer.`, notLocal: 'Only a local model can be downloaded.', haveIt: n => `${n} is on this computer already.`,
  pulling: n => `${n} is downloading on your computer. Start it once it says On this computer.`,
  mainAccount: 'The main orb moves to another account from its usage line in Needs you.', mainClose: 'The main orb never closes.',
  mainStart: 'Start the main orb again on the computer.', same: 'This orb is on that account already.',
  set: w => `It starts on ${w} the next time Claude Code starts here.`, resumed: w => `Starting again on ${w}, with the same chat.`,
  fresh: w => `Starting again on ${w}, in a new chat that starts from where the last one stood.`,
  refused: 'Claude Code could not start again on that account, so press Enter in its terminal to try again.',
  menuWait: n => `${n} is waiting for a choice on the computer, so Stop would answer it. Answer it there.`,
  unsentStop: n => `Words wait unsent in ${n}'s prompt on the computer, so Stop could send them. Clear them there.`,
  screen: 'Anything it was doing on the screen has stopped.', idle: n => `${n} is not working, so there is nothing to stop.`, stopped: 'Stopped.',
  closeAsk: n => `Close ${n}? Its Claude Code ends, and anything still running in it stops.`, running: 'Claude Code is running in this orb already.',
  startedAgain: 'Started again with the same chat.', notStarted: 'Claude Code could not start again in this orb.',
  peerId: 'Say which teammate\'s orb, and the workspace it is in.', peerGone: 'That orb is not on the map now.',
  nothingToStart: 'That orb has nothing public to start from yet.', noModelHere: 'This computer has no model to start an orb with.',
  writeFirst: 'Write what should change first.', tooLong: `That is longer than ${suggestLib.WORDS_MAX} characters, so say it in fewer words.`,
  noMail: 'This computer is not connected to the workspace yet.', notSent: 'The suggestion could not be sent. Try again in a moment.',
  suggested: (peer, me) => `${peer} sees it as From ${me} and says yes or no. Nothing changes in the orb until then.`,
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const has = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const can = (o, k) => isObj(o) && typeof o[k] === 'function';
const answer = (status, body) => ({ status, body });
const tryOr = (run, fallback) => { try { return run(); } catch { return fallback; } };
const later = async (run, fallback) => { try { return await run(); } catch { return fallback; } };
// A sentence from the computer, as the device may see it: one line, with no full path in it.
const told = s => redact.clip(redact.stripPaths(str(s)), SAY_MAX);
const toldOr = (r, key, fallback) => told(isObj(r) ? r[key] : '') || fallback;
const configOf = ctx => (isObj(ctx.config) ? ctx.config : {});
const me = ctx => (isObj(configOf(ctx).person) ? configOf(ctx).person : {});
const recsOf = ctx => (ctx.orbs instanceof Map ? [...ctx.orbs.values()].filter(isObj) : []);
const modelsOf = ctx => list(isObj(ctx.cfg) ? ctx.cfg.models : []).filter(m => isObj(m) && MODEL_ID.test(str(m.id)));
const modelOf = (ctx, id) => (MODEL_ID.test(str(id)) ? modelsOf(ctx).find(m => m.id === id) || null : null);
const shortOf = m => str(m.name) || str(m.id);

// ---------- the orbs, the spaces and the people ----------
// An own orb by its id: {rec}, {main: true}, or {refused} with the answer.
function orbFor(ctx, id) {
  if (id === MAIN) return { main: true };
  if (!ORB_ID.test(str(id))) return { refused: answer(400, { error: SAY.orbId }) };
  const rec = recsOf(ctx).find(r => r.orbId === id);
  return rec ? { rec } : { refused: answer(404, { error: SAY.noOrb }) };
}
// A route on one of this computer's orbs: run gets {rec} or {main: true}; a bad or unknown id is answered here.
const onOrb = run => async (ctx, orb, ...rest) => { const o = orbFor(ctx, orb); return o.refused || run(ctx, o, ...rest); };
const objOr = v => (isObj(v) ? v : {});
const statusOf = rec => (path.isAbsolute(str(rec.dir)) ? objOr(atomic.readJson(path.join(rec.dir, 'status.json'), null)) : {});
const nameOf = (rec, st = statusOf(rec)) => mailbox.plainText(str(st.name), NAME_MAX) || mailbox.plainText(str(rec.boardName), NAME_MAX) || 'This orb';
// The spaces of this computer, as the main orb lists them: Personal, then each workspace.
function spacesOf(ctx) {
  const ids = list(configOf(ctx).workspaces).filter(w => isObj(w) && SPACE_ID.test(str(w.id)) && w.id !== 'personal').map(w => w.id);
  const titled = id => id.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  return [{ id: 'personal', name: 'Personal' }, ...[...new Set(ids)].map(id => ({ id, name: titled(id) }))];
}
const inSpaces = (ctx, id) => SPACE_ID.test(str(id)) && spacesOf(ctx).some(s => s.id === id);
// The space the main orb shows now, which new orbs join.
function spaceNow(ctx) {
  const st = can(ctx.hub, 'state') ? tryOr(() => ctx.hub.state(), null) : null;
  const shown = isObj(st) ? str(st.space) : '';
  if (inSpaces(ctx, shown)) return shown;
  return inSpaces(ctx, configOf(ctx).space) ? configOf(ctx).space : 'personal';
}
// Whose orbs the main orb shows in that space: everyone's, or only mine.
const viewNow = ctx => { const st = can(ctx.hub, 'state') ? tryOr(() => ctx.hub.state(), null) : null; return isObj(st) && VIEWS.includes(st.view) ? st.view : 'everyone'; };
const peerName = p => mailbox.plainText(str(p.name), PERSON_NAME_MAX) || p.person;
const peerShape = (owner, orb, space) => mailbox.PERSON.test(str(owner)) && paths.isOrbId(orb) && SPACE_ID.test(str(space)) && space !== 'personal';
// A teammate's online orb in a workspace, as ctx.mail.peers lists it (the viewer's peerOrb rule), or null.
function peerOrb(ctx, space, owner, orbId) {
  if (!peerShape(owner, orbId, space) || !can(ctx.mail, 'peers')) return null;
  const mine = str(me(ctx).id);
  const p = list(tryOr(() => ctx.mail.peers(space), [])).find(x => isObj(x) && x.person === owner && x.person !== mine);
  if (!p || p.online !== true) return null;
  const raw = list(p.orbs).find(o => isObj(o) && o.workspace === space && o.id === orbId);
  const orb = raw ? mailbox.cleanOrb(raw) : null;
  return orb ? { p, orb, space } : null;
}
// Words as the say route takes them: one plain line, 1 to max characters, not a command.
function wordsOf(given, { optional = false, max = LIMITS.text, empty = SAY.empty, long = SAY.long } = {}) {
  if (given === undefined && optional) return { text: '' };
  if (typeof given !== 'string') return { error: optional ? SAY.words : empty };
  const text = given.trim();
  if (!text) return optional ? { text: '' } : { error: empty };
  if (text.length > max) return { error: long };
  if (!suggestLib.isTypable(text)) return { error: SAY.command };
  if (HIDDEN.test(text) || /[\t\n]/.test(text)) return { error: SAY.hidden };
  return { text };
}

// ---------- R6: the models and accounts New orb shows ----------
const NO_SERVER = Object.freeze({ memory: Object.freeze({ used: 0, total: 0 }), pulls: Object.freeze({}), live: Object.freeze({}), disk: Object.freeze({}) });
const kept = new WeakMap();   // per shell context: the app server's last state, and when it was asked
const counts = (o, most = Infinity) => Object.fromEntries(Object.entries(isObj(o) ? o : {})
  .filter(([, v]) => Number.isFinite(v) && v >= 0).map(([k, v]) => [k, Math.min(most, Math.round(v))]));
const gb = v => (Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
function serverOf(j) {
  const mem = isObj(j.memory) ? j.memory : {}, ollama = isObj(j.ollama) ? j.ollama : {};
  return { memory: { used: gb(mem.used), total: gb(mem.total) }, pulls: counts(j.pulls, 100), live: counts(ollama.live), disk: counts(ollama.disk) };
}
// The app server's own state (/api/state with its token, as parts/75-models.js reads it): memory, the local models in
// memory and on disk, and each download's percent. Never fails: anything it cannot read is nothing.
async function readServer(ctx, d) {
  const token = str(isObj(d.env()) ? d.env().AIDINAL_TOKEN : '');
  if (!token || typeof ctx.url !== 'function' || typeof d.fetch !== 'function') return NO_SERVER;
  try {
    const r = await d.fetch(ctx.url('/api/state'), { headers: { 'x-aidinal': token }, signal: AbortSignal.timeout(SERVER.waitMs) });
    const j = r && r.ok ? await r.json() : null;
    return isObj(j) ? serverOf(j) : NO_SERVER;
  } catch {
    return NO_SERVER;
  }
}
function serverState(ctx, deps) {
  const d = { fetch: globalThis.fetch, env: () => process.env, now: Date.now, ...(isObj(deps) ? deps : {}) };
  const last = kept.get(ctx);
  if (last && d.now() - last.at < SERVER.freshMs) return last.reading;
  const reading = readServer(ctx, d);
  kept.set(ctx, { at: d.now(), reading });
  return reading;
}
function modelItem(m, server) {
  const tag = str(m.tag), local = m.kind === 'local', pct = has(server.pulls, str(m.id)) ? server.pulls[m.id] : null;
  const disk = local && has(server.disk, tag) ? server.disk[tag] : 0;
  return {
    id: str(m.id), name: str(m.full) || shortOf(m), short: shortOf(m), color: HEX.test(str(m.color)) ? m.color.toLowerCase() : '', kind: str(m.kind),
    goodAt: str(m.goodAt), cost: str(m.cost), size: disk || gb(m.size), connected: m.connected === true, why: told(m.why),
    download: m.download === true, pulling: m.pulling === true || pct !== null, ...(pct !== null ? { percent: pct } : {}), ...(local ? { inMemory: has(server.live, tag) } : {}),
  };
}
// The accounts the menu offers for the space shown, each ready only when it is on and the accounts part says so.
function accountItems(ctx) {
  if (!can(ctx.accounts, 'menu')) return [];
  const ready = id => can(ctx.accounts, 'ready') && tryOr(() => ctx.accounts.ready(id), false) === true;
  return list(tryOr(() => ctx.accounts.menu(), [])).filter(isObj)
    .map(a => ({ id: str(a.id), label: str(a.label), tag: str(a.tag), group: str(a.group), ready: a.on === true && ready(a.id), say: told(a.say) }));
}

/** R6: every model in models.json order with its words, cost and state, the memory line, and the accounts.
 * @param {object} ctx @param {{fetch?: Function, env?: Function, now?: Function}} [deps] stand-ins for tests @returns {Promise<Answer>} */
async function modelsView(ctx, deps) {
  if (!can(ctx.models, 'list')) return answer(503, { error: SAY.noPart('models') });
  if (can(ctx.models, 'connected')) tryOr(() => ctx.models.connected(), null);   // asks Ollama again when its facts are old
  const server = await serverState(ctx, deps);
  const items = list(tryOr(() => ctx.models.list(), [])).filter(isObj).map(m => modelItem(m, server));
  const spaces = spacesOf(ctx), now = spaceNow(ctx);
  return answer(200, { v: 1, space: { ...spaces.find(s => s.id === now), view: viewNow(ctx) }, spaces, memory: { ...server.memory }, items, accounts: accountItems(ctx) });
}

// ---------- R7 and R8: a new orb, and a download ----------
const fromOf = (ctx, f) => (f === undefined ? { from: null } : isObj(f) && peerShape(f.owner, f.orb, f.space) && inSpaces(ctx, f.space)
  ? { from: { owner: f.owner, orb: f.orb, space: f.space } } : { error: SAY.from });

function startAsked(ctx, p) {
  const model = modelOf(ctx, p.model);
  if (!model) return { error: SAY.noModel };
  const words = wordsOf(p.text, { optional: true });
  if (words.error) return words;
  if (p.account !== undefined && p.account !== '' && !ACCOUNT_ID.test(str(p.account))) return { error: SAY.accountId };
  if (p.space !== undefined && !inSpaces(ctx, p.space)) return { error: SAY.space };
  const f = fromOf(ctx, p.from);
  return f.error ? f : { model, text: words.text, account: str(p.account), space: str(p.space), from: f.from };
}
function joinSpace(ctx, space) {
  if (!space || space === spaceNow(ctx)) return null;
  const r = tryOr(() => ctx.hub.setSpace({ space }), null);
  return isObj(r) && r.ok === true ? null : answer(400, { error: toldOr(r, 'error', SAY.failed) });
}
// The started-from mail, from the teammate's record the server found; a mail that fails never undoes the start.
function mailStarted(ctx, peer) {
  const sent = tryOr(() => ctx.mail.send({ kind: 'started-from', to: peer.p.person, orb: peer.orb.id, orbName: peer.orb.name, space: peer.space }), null);
  if (sent && typeof sent.catch === 'function') sent.catch(() => {});
}

/** R7: a new orb through the main orb's own open, never ctx.hub.act (whose c the main orb's own Claude Code reaches).
 * @param {object} ctx @param {{model: string, text?: string, account?: string, space?: string, from?: {owner: string, orb: string,
 *   space: string}}} body @returns {Promise<Answer>} */
async function start(ctx, body) {
  const asked = startAsked(ctx, isObj(body) ? body : {});
  if (asked.error) return answer(400, { error: asked.error });
  if (!can(ctx.hub, 'open') || !can(ctx.hub, 'setSpace')) return answer(503, { error: SAY.noMain });
  if (recsOf(ctx).length >= LIMITS.orbs) return answer(409, { error: SAY.full });
  const moved = joinSpace(ctx, asked.space);
  if (moved) return moved;
  if (asked.account && !accountItems(ctx).some(a => a.id === asked.account && a.ready)) return answer(400, { error: SAY.account });
  const peer = asked.from ? peerOrb(ctx, asked.from.space, asked.from.owner, asked.from.orb) : null;
  const r = await later(() => ctx.hub.open({ model: asked.model.id, text: asked.text, account: asked.account }), null);
  const id = isObj(r) ? str(r.orb) : '', rec = id ? recsOf(ctx).find(x => x.orbId === id) : null;
  const orb = { id: rec ? id : '', name: rec ? nameOf(rec) : '' };
  if (!isObj(r) || str(r.error)) return answer(409, { error: toldOr(r, 'error', SAY.failed), ...(rec ? { orb } : {}) });
  if (peer) mailStarted(ctx, peer);
  return answer(200, { ok: true, orb, say: rec ? SAY.started(orb.name) : told(r.say) || SAY.started('the orb') });
}

/** R8: a local model's download, asked once, through the models part. @param {object} ctx @param {string} id @returns {Promise<Answer>} */
async function pull(ctx, id) {
  const m = modelOf(ctx, id);
  if (!m) return answer(400, { error: SAY.noModel });
  if (m.kind !== 'local') return answer(400, { error: SAY.notLocal });
  if (!can(ctx.models, 'pull')) return answer(503, { error: SAY.noPart('models') });
  const item = list(can(ctx.models, 'list') ? tryOr(() => ctx.models.list(), []) : []).find(x => isObj(x) && x.id === m.id) || {};
  if (item.pulling === true) return answer(200, { ok: true, say: SAY.pulling(shortOf(m)) });
  if (item.connected === true) return answer(409, { error: SAY.haveIt(shortOf(m)) });
  const r = await later(() => ctx.models.pull(m.id), null);
  if (!isObj(r) || r.ok !== true) return answer(409, { error: toldOr(r, 'error', SAY.failed) });
  return answer(200, { ok: true, say: SAY.pulling(shortOf(m)) });
}

// ---------- R9 and R10: the model chip ----------
/** R9: an orb's model menu (MS's), or the main orb's. @param {object} ctx @param {string} orb an orb id or 'main' @returns {Promise<Answer>} */
const modelMenu = onOrb(async (ctx, o) => {
  const seam = o.main ? (can(ctx.hub, 'models') ? () => ctx.hub.models() : null) : (can(ctx.orbModels, 'menu') ? () => ctx.orbModels.menu(o.rec) : null);
  if (!seam) return answer(503, { error: o.main ? SAY.noMain : SAY.noPart('model') });
  const menu = await later(seam, null);
  return isObj(menu) && !str(menu.error) ? answer(200, menu) : answer(409, { error: toldOr(menu, 'error', SAY.failed) });
});

/** R10: a model switch through the chip's own function on the computer; the device never says words wait unsent.
 * @param {object} ctx @param {string} orb an orb id or 'main' @param {{model: string}} body @returns {Promise<Answer>} */
const switchModel = onOrb(async (ctx, o, body) => {
  const m = modelOf(ctx, isObj(body) ? body.model : '');
  if (!m) return answer(400, { error: SAY.noModel });
  const seam = o.main ? (can(ctx.hub, 'switchModel') ? () => ctx.hub.switchModel({ model: m.id }) : null)
    : (can(ctx.orbModels, 'pick') ? () => ctx.orbModels.pick(o.rec, { model: m.id }) : null);
  if (!seam) return answer(503, { error: o.main ? SAY.noMain : SAY.noPart('model') });
  const r = await later(seam, null);
  if (isObj(r) && r.ok === true) return answer(200, { ok: true, did: str(r.did), say: told(r.say) });
  return answer(409, { ok: false, error: toldOr(r, 'error', SAY.failed) });
});

// ---------- R11 and R12: the account pill ----------
const menuItem = a => ({ id: str(a.id), label: str(a.label), tag: str(a.tag), group: str(a.group), owner: mailbox.PERSON.test(str(a.owner)) ? a.owner : '', on: a.on === true, say: told(a.say) });

/** R11: the account menu in the orb's own space, with its usage; the main orb's is the menu in use, with its usage.
 * @param {object} ctx @param {string} orb an orb id or 'main' @returns {Promise<Answer>} */
const accountMenu = onOrb(async (ctx, o) => {
  const a = ctx.accounts;
  if (!(o.main ? ['menu'] : ['menuFor', 'accountOf']).every(k => can(a, k))) return answer(503, { error: SAY.noPart('accounts') });
  const items = list(tryOr(() => (o.main ? a.menu() : a.menuFor(o.rec)), [])).filter(isObj).map(menuItem);
  const current = o.main ? null : tryOr(() => a.accountOf(o.rec), null);
  const usage = can(ctx.usage, 'read') ? tryOr(() => ctx.usage.read(o.main ? {} : { orb: o.rec.orbId }), null) : null;
  const usageAccount = isObj(usage) && isObj(usage.account) ? str(usage.account.id) : '';
  return answer(200, { current: o.main ? usageAccount : isObj(current) ? str(current.id) : '', items, usage: isObj(usage) ? usage : null });
});

function switchedSay(ctx, rec, id, did) {
  const item = list(tryOr(() => ctx.accounts.menuFor(rec), [])).find(a => isObj(a) && a.id === id) || {};
  const what = (item.group === 'pooled' ? str(item.tag) : str(item.label)) || 'that account';
  if (did === 'resumed' || did === 'fresh' || did === 'set') return SAY[did](what);
  return did === 'same' ? SAY.same : SAY.refused;
}
/** R12: an orb's account switch, the accounts part's own (a restart with --resume); the main orb moves only from its
 * usage line in Needs you. @param {object} ctx @param {string} orb an orb id @param {{account: string}} body @returns {Promise<Answer>} */
const switchAccount = onOrb(async (ctx, o, body) => {
  if (o.main) return answer(403, { error: SAY.mainAccount });
  const id = isObj(body) ? body.account : '';
  if (!ACCOUNT_ID.test(str(id))) return answer(400, { error: SAY.accountId });
  if (!can(ctx.accounts, 'switchOrb')) return answer(503, { error: SAY.noPart('accounts') });
  const r = tryOr(() => ctx.accounts.switchOrb(o.rec, id), null);
  if (!isObj(r) || str(r.error)) return answer(400, { error: toldOr(r, 'error', SAY.failed) });
  if (r.firstStart === true) return answer(409, { ok: false, say: told(r.say) });
  const did = str(r.did);
  return answer(200, { ok: true, did, account: id, say: switchedSay(ctx, o.rec, id, did) });
});

// ---------- R13 and R14: Stop and Close ----------
// Why Stop would act for the person at the computer: a menu or picker it would answer, or words it could send.
const heldWhy = (ctx, rec, st, n) => (stopNow.waitsOnMenu(st) || st.state === 'keys' ? SAY.menuWait(n)
  : typeof ctx.unsentIn === 'function' && tryOr(() => ctx.unsentIn(rec), false) === true ? SAY.unsentStop(n) : '');
const isWorking = (rec, st) => Boolean(rec.term) && (st.state === 'working' || str(rec.stateSeen).split(' ')[0] === 'working');
const stopped = (r, said = '') => (isObj(r) && r.ok === true ? answer(200, { ok: true, said: said || told(r.said) || SAY.stopped })
  : answer(409, { ok: false, why: told(isObj(r) ? r.why || r.error : '') || SAY.failed }));

/** R13: the Live panel's own Stop for a working orb (computer use halts, one Esc), refused with its reason when it waits on
 * a menu or holds unsent words, where computer use still halts; the main orb's own Stop for the main orb.
 * @param {object} ctx @param {string} orb an orb id or 'main' @returns {Promise<Answer>} */
const stop = onOrb(async (ctx, o) => {
  if (o.main) return can(ctx.hub, 'stop') ? stopped(await later(() => ctx.hub.stop(), null)) : answer(503, { error: SAY.noMain });
  const st = statusOf(o.rec), n = nameOf(o.rec, st);
  if (!o.rec.term) return answer(409, { ok: false, why: SAY.idle(n) });
  const held = heldWhy(ctx, o.rec, st, n);
  if (held) {
    tryOr(() => ctx.bus.emit('live-stop', o.rec), null);   // computer use halts this orb's action in flight at once
    return answer(409, { ok: false, why: `${held} ${SAY.screen}` });
  }
  if (!isWorking(o.rec, st)) return answer(409, { ok: false, why: SAY.idle(n) });
  if (!can(ctx.live, 'stop')) return answer(503, { error: SAY.noPart('Live') });
  return stopped(tryOr(() => ctx.live.stop(o.rec), null), SAY.stopped);   // the Live panel's own words are about its corner (D12)
});

/** R14: Close asks first, then closes that orb's window, as its Close button does. The main orb never closes.
 * @param {object} ctx @param {string} orb an orb id @param {{confirm?: true}} body @returns {Promise<Answer>} */
const close = onOrb(async (ctx, o, body) => {
  if (o.main) return answer(403, { error: SAY.mainClose });
  const confirm = isObj(body) ? body.confirm : undefined;
  if (confirm !== undefined && confirm !== true) return answer(400, { error: SAY.confirm });
  const win = o.rec.win;
  if (!can(win, 'close') || (can(win, 'isDestroyed') && win.isDestroyed())) return answer(404, { error: SAY.noOrb });
  if (confirm !== true) return answer(409, { confirm: SAY.closeAsk(nameOf(o.rec)) });
  return tryOr(() => { win.close(); return true; }, false) ? answer(200, { ok: true }) : answer(409, { error: SAY.failed });
});

// ---------- R19 and R20: the main orb's space, and starting Claude Code again ----------
/** R19: the main orb's space and view, through its own function.
 * @param {object} ctx @param {{space: string, view?: 'everyone'|'mine'}} body @returns {Promise<Answer>} */
async function mainSpace(ctx, body) {
  const p = isObj(body) ? body : {};
  if (!inSpaces(ctx, p.space)) return answer(400, { error: SAY.space });
  if (p.view !== undefined && !VIEWS.includes(p.view)) return answer(400, { error: SAY.view });
  if (!can(ctx.hub, 'setSpace')) return answer(503, { error: SAY.noMain });
  const r = tryOr(() => ctx.hub.setSpace(p.view === undefined ? { space: p.space } : { space: p.space, view: p.view }), null);
  if (isObj(r) && r.ok === true) return answer(200, { ok: true, space: str(r.space), view: str(r.view) });
  return answer(400, { error: toldOr(r, 'error', SAY.failed) });
}

/** R20: Claude Code started again on the same chat in an orb whose Claude Code ended, through the start gate.
 * @param {object} ctx @param {string} orb an orb id @returns {Promise<Answer>} */
const startAgain = onOrb(async (ctx, o) => {
  if (o.main) return answer(403, { error: SAY.mainStart });
  if (o.rec.term) return answer(409, { error: SAY.running });
  if (typeof ctx.restartTerm !== 'function') return answer(503, { error: SAY.notStarted });
  if (tryOr(() => ctx.restartTerm(o.rec), false) === true || o.rec.term) return answer(200, { ok: true, said: SAY.startedAgain });
  const gate = can(ctx.gate, 'refusal') ? tryOr(() => ctx.gate.refusal(), '') : '';
  return answer(409, { error: told(gate) || SAY.notStarted });
});

// ---------- R15 and R16: a teammate's orb ----------
// The teammate's model when this computer has it, else its first Claude model, else its first.
const modelFor = (ctx, id) => modelOf(ctx, id) || modelsOf(ctx).find(m => m.kind === 'claude') || modelsOf(ctx)[0] || null;

/** R15: the first words and model for Start my own, from a teammate's public orb. @param {object} ctx
 * @param {string} owner the teammate's id @param {string} orb their orb's id @param {string} space @returns {Promise<Answer>} */
async function peerStart(ctx, owner, orb, space) {
  if (!peerShape(owner, orb, space) || !inSpaces(ctx, space)) return answer(400, { error: SAY.peerId });
  const found = peerOrb(ctx, space, owner, orb);
  if (!found) return answer(404, { error: SAY.peerGone });
  const words = suggestLib.startFrom(found.orb, peerName(found.p));
  if (!words) return answer(409, { error: SAY.nothingToStart });
  const model = modelFor(ctx, found.orb.model.id);
  return model ? answer(200, { words, model: model.id }) : answer(409, { error: SAY.noModelHere });
}

/** R16: a suggestion to a teammate's orb in that space, with the viewer's checks and lib/suggest.js's cap. @param {object} ctx
 * @param {string} owner the teammate's id @param {string} orb their orb's id @param {{text: string, space: string}} body @returns {Promise<Answer>} */
async function suggest(ctx, owner, orb, body) {
  const p = isObj(body) ? body : {};
  const no = (status, why) => answer(status, { ok: false, why });
  if (!peerShape(owner, orb, p.space) || !inSpaces(ctx, p.space)) return no(400, SAY.peerId);
  const words = wordsOf(p.text, { max: LIMITS.suggestion, empty: SAY.writeFirst, long: SAY.tooLong });
  if (words.error) return no(400, words.error);
  const found = peerOrb(ctx, p.space, owner, orb);
  if (!found) return no(404, SAY.peerGone);
  if (!can(ctx.mail, 'send')) return no(503, SAY.noMail);
  const r = await later(() => ctx.mail.send({ to: found.p.person, orb: found.orb.id, orbName: found.orb.name, text: words.text, space: p.space }), null);
  if (!isObj(r) || r.ok !== true) return no(409, toldOr(r, 'why', SAY.notSent));
  const mine = mailbox.plainText(str(me(ctx).name), PERSON_NAME_MAX) || 'you';
  return answer(200, { ok: true, said: SAY.suggested(peerName(found.p), mine) });
}

module.exports = { modelsView, start, pull, modelMenu, switchModel, accountMenu, switchAccount, stop, close, startAgain, mainSpace, peerStart, suggest,
  SAY, LIMITS, MAIN };
