'use strict';
// The workspace part: keeps each connected workspace's private repo in step through git (lib/git-sync.js). It writes
// this computer's public status, pooled accounts and messages into its own mailbox folder and reads its teammates'.
// Workspace orbs get their ship gate, check commands and rules file from workspace.json and rules/shared.md, and
// teammates' orbs reach their context. A teammate's suggestion becomes a Needs line that types nothing until its owner
// says Yes. ctx.mail is what the Suggest and Start mine screens use, and Settings gets a Workspace section. No git
// runs until the person connects a workspace in Settings; in the self-check only a temp bare repo named by
// AIDINAL_SYNC_TEST_REPO is ever used.
const fs = require('fs');
const os = require('os');
const path = require('path');
const atomic = require('../lib/atomic');
const gitSync = require('../lib/git-sync');
const mailbox = require('../lib/mailbox');
const notes = require('../lib/notes');
const rulesFile = require('../lib/rules-file');
const settingsModel = require('../lib/settings-model');
const statusLib = require('../lib/status');
const suggest = require('../lib/suggest');
const touching = require('../lib/touching');
const workspace = require('../lib/workspace');

const FIRST_MS = 3000;
const IDLE_MS = 30 * 1000;                                 // with nothing to sync, the part looks again this often
const MAIN_EVERY_MS = 60 * 1000;                           // workspace.json, the shared rules and notes sync this often
const STATUS_BYTES = 256 * 1024;
const PEER_FILE = 'peer-accounts.json';
const MARKER = 'connected.json';
const TEST_REPO = 'AIDINAL_SYNC_TEST_REPO';
const WS_ID = /^[a-z0-9-]{1,40}$/;
const ANSWER_BUTTONS = Object.freeze(['yes', 'no', 'reword', 'dismiss']);
const SAY = Object.freeze({
  section: 'The private repo keeps a workspace in step: who is working on what, suggestions, the shared rules, notes and the ship gate.',
  connect: 'Connect signs in to the private repo once, with you here. Windows may ask you to sign in to GitHub.',
  smoke: 'The self-check never connects to a private repo.',
  noRemote: 'Type the private repo first, then press Connect.',
  gate: 'Connect first. The gate is kept in the private repo, for everyone in it.',
  closed: 'That orb is closed, so nothing was typed. Open it, then answer again.',
  notConnected: 'Connect the workspace in Settings first.',
});
const GATE_OPTIONS = Object.freeze([{ value: 'checks', label: 'After its checks pass' }, { value: 'ask', label: 'Always ask' }, { value: 'owner', label: 'Each person\'s own rule' }]);
const OWN_OPTIONS = Object.freeze([{ value: 'checks', label: 'After its checks pass' }, { value: 'ask', label: 'Always ask' }]);
const SHOW_OPTIONS = Object.freeze([{ value: 'everyone', label: 'Everyone\'s orbs' }, { value: 'mine', label: 'Only mine' }]);

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const upperFirst = t => (t ? `${t[0].toUpperCase()}${t.slice(1)}` : t);
const hasGit = dir => fs.existsSync(path.join(dir, '.git'));

// ---------- config and spaces ----------

const cfg = state => (isObj(state.ctx.config) ? state.ctx.config : {});
const me = state => str(isObj(cfg(state).person) ? cfg(state).person.id : '');
const myName = state => str(isObj(cfg(state).person) ? cfg(state).person.name : '').trim() || upperFirst(me(state));
const spaceNow = state => str(cfg(state).space) || 'personal';
const configured = state => list(cfg(state).workspaces).filter(w => isObj(w) && WS_ID.test(str(w.id)));
const wsConfig = (state, id) => configured(state).find(w => w.id === id) || null;
const branchOf = w => (gitSync.BRANCH.test(str(w.branch)) && w.branch !== 'main' ? w.branch : 'mailbox');
const keyId = id => `${/^[a-z]/.test(id) ? '' : 'w'}${id.replace(/-/g, '_')}`;

function spaceOf(state, id) {
  if (!state.spaces.has(id)) {
    const dir = path.join(state.ctx.dataDir, 'workspaces', id);
    state.spaces.set(id, { id, dir, repo: path.join(dir, 'repo'), main: path.join(dir, 'main'), marker: path.join(dir, MARKER), ws: null, wsRead: false,
      peers: [], lastOk: 0, why: '', mainAt: 0, mainDirty: true, key: '', sync: null, mainSync: null });
  }
  return state.spaces.get(id);
}

function put(state, id, changes) {
  const next = { ...spaceOf(state, id), ...changes };
  state.spaces.set(id, next);
  return next;
}

function report(state, line) {
  try { state.ctx.notice(line); } catch { /* a notice that cannot be shown never stops the sync */ }
}

const titleOf = (state, id) => {
  const sp = state.spaces.get(id);
  return (sp && sp.ws && sp.ws.name) || upperFirst(id);
};

function markerUrl(sp) {
  try { return str(JSON.parse(fs.readFileSync(sp.marker, 'utf8')).url); } catch { return ''; }
}

// The self-check's only remote: a bare repo inside the temp folder, read from the environment at each look.
function testRepo(state) {
  if (!state.ctx.SMOKE) return '';
  const value = str(state.d.env()[TEST_REPO]);
  if (!value || !path.isAbsolute(value)) return '';
  try {
    const real = fs.realpathSync.native(value);
    const rel = path.relative(fs.realpathSync.native(state.d.tmpdir()), real);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
    const bare = ['HEAD', 'objects', 'refs'].every(n => fs.existsSync(path.join(real, n))) && !fs.existsSync(path.join(real, '.git'));
    return bare ? real : '';
  } catch {
    return '';
  }
}

// The remote a workspace syncs with now, or '' when it is not connected on this computer.
function remoteNow(state, id) {
  if (state.ctx.SMOKE) {
    const first = configured(state)[0];
    return first && first.id === id ? testRepo(state) : '';
  }
  const w = wsConfig(state, id);
  return w ? gitSync.remoteUrl(w.remote) : '';
}

function isConnected(state, id) {
  const url = remoteNow(state, id);
  const sp = state.spaces.get(id) || spaceOf(state, id);
  return Boolean(url) && markerUrl(sp) === url && hasGit(sp.repo) && hasGit(sp.main);
}

// The workspace.json last read from the copy of main, read from disk the first time it is asked for.
function wsOf(state, id) {
  if (!isConnected(state, id)) return null;
  const sp = spaceOf(state, id);
  if (sp.wsRead) return sp.ws;
  const loaded = workspace.readWorkspace(sp.main);
  return put(state, id, { ws: loaded.ok ? loaded.workspace : null, wsRead: true }).ws;
}

function gitFor(state, present = false) {
  return (args, o) => state.d.makeGit({ env: state.d.env(), present })(args, o);
}

// The two syncs of a space, made again when the person, the branch or the name changes.
function syncsFor(state, sp, w) {
  const name = titleOf(state, sp.id);
  const key = [me(state), branchOf(w), name].join('|');
  if (sp.key === key && sp.sync && sp.mainSync) return sp;
  const common = { me: me(state), author: myName(state), name, git: gitFor(state), now: state.d.now, log: line => report(state, line) };
  return put(state, sp.id, {
    key,
    sync: gitSync.createSync({ ...common, repoDir: sp.repo, branch: branchOf(w), area: 'mailbox' }),
    mainSync: gitSync.createSync({ ...common, repoDir: sp.main, branch: 'main', area: 'people' }),
  });
}

// ---------- one sync round ----------

function publicOf(rec) {
  try {
    const file = path.join(str(rec.dir), 'status.json');
    if (!path.isAbsolute(file) || fs.statSync(file).size > STATUS_BYTES) return null;
    return statusLib.publicView(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

function hubDoing(state) {
  const hub = state.ctx.hub;
  if (!hub || typeof hub.doing !== 'function') return '';
  try { const v = hub.doing(); return typeof v === 'string' ? v : ''; } catch { return ''; }
}

function pooledNow(state) {
  const a = state.ctx.accounts;
  const fn = a && (typeof a.publishable === 'function' ? a.publishable : typeof a.pooled === 'function' ? a.pooled : null);
  if (!fn) return null;
  try {
    const got = fn.call(a);
    return Array.isArray(got) ? got.filter(isObj).map(x => ({ id: x.id, label: x.label, provider: x.provider })) : null;
  } catch {
    return null;
  }
}

// This computer's status and pooled accounts into its own mailbox folder; the cycle commits them when they changed.
function writeOwn(state, sp) {
  const orbs = [...state.ctx.orbs.values()].map(publicOf).filter(o => o && o.workspace === sp.id).slice(0, mailbox.LIMITS.orbs);
  try {
    mailbox.writeStatus(sp.repo, me(state), { computer: str(cfg(state).computer), main: { doing: hubDoing(state) }, orbs }, state.d.now());
    const pooled = pooledNow(state);
    if (pooled) mailbox.writePooled(sp.repo, me(state), pooled);
  } catch (e) {
    report(state, `Aidinal could not write its status for ${titleOf(state, sp.id)} (${why(e)}).`);
  }
}

function addNotice(state, text, detail, from, members, dedupe) {
  if (!text || !isObj(state.needs)) return;
  state.needs.add({ kind: 'notice', text, detail: str(detail), from: suggest.nameOf(from, members), fromColor: suggest.colorOf(from, members), dedupe });
}

// A message to me: a suggestion stays a Needs line until it is answered; anything else is told once and answered.
function takeMessage(state, sp, m, ctxs) {
  const { members, answered, lines, now } = ctxs;
  if (answered.has(m.id)) return;
  if (m.kind === 'suggestion') {
    if (!suggest.isTypable(m.text)) { mailbox.ack(sp.repo, me(state), m.id, 'no', '', now); return; }
    if (!lines.has(`suggestion|${m.id}`) && isObj(state.needs)) state.needs.add(suggest.toNeedsLine(m, members, sp.id));
    return;
  }
  const n = suggest.messageNotice(m, members);
  if (n) addNotice(state, n.text, n.detail, m.from, members, `message|${m.id}`);
  mailbox.ack(sp.repo, me(state), m.id, 'yes', '', now);
}

function readBack(state, sp) {
  const now = state.d.now();
  try {
    const peers = mailbox.readPeers(sp.repo, me(state), now);
    const members = workspace.membersOf(sp.ws);
    const lines = new Set(isObj(state.needs) ? state.needs.list().map(l => l.dedupe) : []);
    const ctxs = { members, answered: mailbox.answered(sp.repo, me(state)), lines, now };
    peers.forEach(p => p.out.forEach(m => takeMessage(state, sp, m, ctxs)));
    for (const m of mailbox.sweep(sp.repo, me(state), peers)) addNotice(state, suggest.answerNotice(m, members), '', m.to, members, `answer|${m.id}`);
    put(state, sp.id, { peers });
  } catch (e) {
    report(state, `Aidinal could not read the mailbox of ${titleOf(state, sp.id)} (${why(e)}).`);
  }
}

async function syncMain(state, sp) {
  const r = await sp.mainSync.cycle();
  const loaded = workspace.readWorkspace(sp.main);
  put(state, sp.id, { mainAt: state.d.now(), mainDirty: r.ok ? false : sp.mainDirty, ws: loaded.ok ? loaded.workspace : sp.ws, wsRead: true });
}

// In the self-check the test repo is cloned on first use, with no one there to sign in.
async function ensureCopies(state, sp, w, url) {
  if (markerUrl(sp) === url && hasGit(sp.repo) && hasGit(sp.main)) return true;
  if (!state.ctx.SMOKE) return false;
  for (const [dir, branch] of [[sp.repo, branchOf(w)], [sp.main, 'main']]) {
    const made = await gitSync.clone({ remote: url, dir, git: gitFor(state), branch, name: titleOf(state, sp.id) });
    if (!made.ok) { put(state, sp.id, { why: made.why }); return false; }
  }
  atomic.writeJsonAtomic(sp.marker, { v: 1, url, at: state.d.now() });
  return true;
}

async function tickSpace(state, w) {
  const url = remoteNow(state, w.id);
  if (!url || w.sync === false || !(await ensureCopies(state, spaceOf(state, w.id), w, url))) return null;
  let sp = syncsFor(state, spaceOf(state, w.id), w);
  if (sp.sync.stuck() || sp.mainSync.stuck()) return null;
  writeOwn(state, sp);
  const r = await sp.sync.cycle();
  sp = put(state, sp.id, r.ok ? { lastOk: state.d.now(), why: '' } : { why: str(r.why || r.stuck) });
  if (!r.ok) return r.delay;
  readBack(state, sp);
  sp = spaceOf(state, sp.id);
  if (sp.mainDirty || state.d.now() - sp.mainAt >= MAIN_EVERY_MS) await syncMain(state, sp);
  return r.delay;
}

function writePeerAccounts(state) {
  const pooled = [...state.spaces.values()].flatMap(sp => {
    const members = workspace.membersOf(sp.ws);
    return sp.peers.flatMap(p => p.pooled.map(a => ({ ...a, owner: p.person, ownerName: suggest.nameOf(p.person, members), workspace: sp.id })));
  });
  const body = JSON.stringify(pooled);
  const file = path.join(state.ctx.dataDir, PEER_FILE);
  if (body === state.peerBody || (!pooled.length && !fs.existsSync(file))) { state.peerBody = body; return; }
  try {
    atomic.writeJsonAtomic(file, { v: 1, at: state.d.now(), pooled });
    state.peerBody = body;
  } catch (e) {
    report(state, `Aidinal could not save the accounts teammates pool (${why(e)}).`);
  }
}

function enqueue(state, fn) {
  const run = state.queue.then(() => (state.stopped ? undefined : fn()));
  state.queue = run.catch(() => {});
  return run;
}

function schedule(state, ms) {
  if (state.stopped || !Number.isFinite(ms)) return;
  if (state.timer) state.d.clearTimeout(state.timer);
  state.timer = state.d.setTimeout(() => { state.timer = null; tick(state); }, Math.max(0, ms));
  if (state.timer && typeof state.timer.unref === 'function') state.timer.unref();
}

function tick(state) {
  const round = enqueue(state, async () => {
    const delays = [];
    for (const w of configured(state)) {
      try {
        delays.push(await tickSpace(state, w));
      } catch (e) {
        report(state, `Aidinal could not sync ${titleOf(state, w.id)} (${why(e)}).`);
      }
      if (!isConnected(state, w.id) || w.sync === false) put(state, w.id, { peers: [] });
    }
    writePeerAccounts(state);
    return delays.filter(Number.isFinite);
  });
  return round.then(delays => schedule(state, delays && delays.length ? Math.min(...delays) : IDLE_MS), e => {
    report(state, `Aidinal could not sync the workspaces (${why(e)}).`);
    schedule(state, IDLE_MS);
  });
}

// ---------- connecting and changing workspace.json ----------

async function connect(state, id) {
  if (state.ctx.SMOKE) throw new Error(SAY.smoke);
  const w = wsConfig(state, id);
  const url = w ? gitSync.remoteUrl(w.remote) : '';
  if (!url) throw new Error(SAY.noRemote);
  await enqueue(state, async () => {
    const sp = spaceOf(state, id);
    for (const [dir, branch] of [[sp.repo, branchOf(w)], [sp.main, 'main']]) {
      const made = await gitSync.clone({ remote: url, dir, git: gitFor(state, true), branch, name: titleOf(state, id) });
      if (!made.ok) throw new Error(made.why);
    }
    atomic.writeJsonAtomic(sp.marker, { v: 1, url, at: state.d.now() });
    if (sp.sync) sp.sync.reset();
    if (sp.mainSync) sp.mainSync.reset();
    const loaded = workspace.readWorkspace(sp.main);
    put(state, id, { ws: loaded.ok ? loaded.workspace : null, wsRead: true, why: '', mainDirty: true });
  });
  schedule(state, 0);
}

async function changeWorkspace(state, id, edit) {
  if (!isConnected(state, id)) throw new Error(SAY.notConnected);
  await enqueue(state, async () => {
    const sp = spaceOf(state, id);
    const r = await workspace.change(sp.main, edit, me(state), gitFor(state), { now: state.d.now, notice: line => report(state, line), name: titleOf(state, id) });
    const loaded = workspace.readWorkspace(sp.main);
    put(state, id, { ws: r.workspace || (loaded.ok ? loaded.workspace : sp.ws), wsRead: true });
    if (!r.ok) throw new Error(r.why);
  });
}

// ---------- what each workspace orb is given ----------

function orbSpace(state, rec) {
  return (isObj(rec) && state.orbSpaces.get(rec.key)) || spaceNow(state);
}

function projectNow(state) {
  const wd = str(state.ctx.workdir);
  if (!path.isAbsolute(wd)) return '';
  const found = touching.repoOf(path.join(wd, 'aidinal-probe'));
  return found ? found.project : '';
}

function envFor(state, rec) {
  const space = orbSpace(state, rec);
  if (space === 'personal') return { AIDINAL_SHIP_GATE: 'ask' };
  const ws = wsOf(state, space);
  const c = ws ? workspace.checksFor(ws, projectNow(state)) : { checks: [], selfChecking: [] };
  return { AIDINAL_SHIP_GATE: workspace.gateFor(ws, me(state)), AIDINAL_CHECKS: JSON.stringify(c.checks), AIDINAL_SHIP_SELF_CHECKING: JSON.stringify(c.selfChecking) };
}

function rulesFor(state, rec) {
  const space = orbSpace(state, rec);
  const ws = space === 'personal' ? null : wsOf(state, space);
  if (!ws) return '';
  const owner = myName(state);
  const ship = workspace.shipRule({ gate: workspace.gateFor(ws, me(state)), owner, name: ws.name, ...workspace.checksFor(ws, projectNow(state)) });
  const vars = { ...state.ctx.rulesVars.all(), ...rulesFile.baseVars({ owner, root: state.ctx.ROOT }), SHIP_RULE: ship };
  const template = fs.readFileSync(path.join(state.ctx.ROOT, 'style.md'), 'utf8');
  const text = rulesFile.build({ template, vars, sharedRules: workspace.rules(spaceOf(state, space).main, rulesFile.SHARED_CAP) });
  return rulesFile.write(state.ctx.dataDir, `style-${space}.md`, text);
}

function contextFor(state, q) {
  const orb = isObj(q) && isObj(q.orb) ? q.orb : {};
  const space = str(orb.workspace);
  const w = space && space !== 'personal' ? wsConfig(state, space) : null;
  const sp = w && w.show !== 'mine' ? state.spaces.get(space) : null;
  if (!sp) return {};
  const members = workspace.membersOf(sp.ws);
  const orbs = sp.peers.filter(p => p.online).flatMap(p => p.orbs.filter(o => o.workspace === space).map(o => ({
    id: o.id, owner: p.person, ownerName: suggest.nameOf(p.person, members), name: o.name, workspace: o.workspace, state: o.state, at: o.at,
    step: o.step, touching: o.touching, done: o.done, doing: o.doing, sats: o.sats, model: o.model,
  })));
  return orbs.length ? { orbs } : {};
}

// ---------- answering a suggestion ----------

function openOrbFor(state, orbId) {
  return [...state.ctx.orbs.values()].find(r => isObj(r) && r.orbId === orbId && !(r.win && typeof r.win.isDestroyed === 'function' && r.win.isDestroyed())) || null;
}

function sendAnswer(state, data, plan) {
  const sp = state.spaces.get(str(data.space));
  if (!sp) return;
  try {
    mailbox.ack(sp.repo, me(state), str(data.msgId), plan.answer, plan.text, state.d.now());
  } catch (e) {
    report(state, `Aidinal could not send your answer to the suggestion (${why(e)}).`);
  }
  schedule(state, 0);
}

// Yes types the words into the orb as its owner's own instruction, Reword types the edited words and No types
// nothing; each sends the answer back. Nothing is typed into a closed orb, and the line then stays.
function answer(state, id, button, words) {
  const base = state.needs;
  const line = ANSWER_BUTTONS.includes(button) ? base.list().find(l => l.id === id) : null;
  const plan = line ? suggest.onAnswer(line, button, words) : null;
  if (!plan) return base.act(id, button, words);
  const rec = plan.type ? openOrbFor(state, line.orb) : null;
  if (plan.type && !rec) return { ok: false, why: SAY.closed };
  const r = base.act(id, button, words);
  if (!r.ok) return r;
  if (plan.type) state.ctx.typeWhenReady(rec, plan.type, { enter: true });
  sendAnswer(state, line.data, plan);
  return { ...r, did: plan.type ? 'typed' : '' };
}

function wrapNeeds(state) {
  const base = state.ctx.needs;
  if (!isObj(base) || typeof base.act !== 'function' || typeof base.list !== 'function') return;
  state.needs = base;
  state.ctx.needs = {
    list: () => base.list(), add: line => base.add(line), act: (id, button, words) => answer(state, id, button, words),
    resolveFor: (orb, ev) => base.resolveFor(orb, ev), on: fn => base.on(fn), get problem() { return base.problem; },
  };
}

// ---------- ctx.mail ----------

function peersOf(state, space) {
  const sp = state.spaces.get(str(space) || spaceNow(state));
  if (!sp) return [];
  const members = workspace.membersOf(sp.ws);
  return sp.peers.map(p => ({
    person: p.person, name: suggest.nameOf(p.person, members), color: suggest.colorOf(p.person, members), computer: p.computer, online: p.online,
    working: p.working, beat: p.beat, main: { ...p.main }, orbs: p.orbs.map(o => ({ ...o })), pooled: p.pooled.map(a => ({ ...a })),
  }));
}

function messageFor(state, x) {
  if (x.kind !== 'started-from') return suggest.makeSuggestion({ from: me(state), to: x.to, orb: x.orb, orbName: x.orbName, text: x.text, now: state.d.now() });
  if (!mailbox.PERSON.test(me(state))) return { ok: false, why: 'This computer has no person id yet.' };
  const at = state.d.now();
  return mailbox.checkMessage({ v: 1, id: mailbox.newId(me(state), at), from: me(state), to: str(x.to), kind: 'started-from', orb: str(x.orb),
    orbName: statusLib.text.safeText(x.orbName, mailbox.LIMITS.name), text: '', re: '', answer: '', at });
}

function send(state, m) {
  const x = isObj(m) ? m : {};
  const space = str(x.space) || spaceNow(state);
  if (space === 'personal' || !isConnected(state, space)) return { ok: false, why: SAY.notConnected };
  const made = messageFor(state, x);
  if (!made.ok) return made;
  try {
    mailbox.writeOut(spaceOf(state, space).repo, me(state), made.msg);
  } catch (e) {
    return { ok: false, why: `${why(e)}.` };
  }
  schedule(state, 0);
  return { ok: true, id: made.msg.id };
}

function writeNote(state, note, spaceGiven) {
  const space = str(spaceGiven) || spaceNow(state);
  if (space === 'personal' || !isConnected(state, space)) return { ok: false, why: SAY.notConnected };
  try {
    const r = notes.write(spaceOf(state, space).main, me(state), note, state.d.now());
    put(state, space, { mainDirty: true });
    schedule(state, 0);
    return { ok: true, file: r.file };
  } catch (e) {
    return { ok: false, why: `${why(e)}.` };
  }
}

function ackFor(state, id, answerWord, text, spaceGiven) {
  const space = str(spaceGiven) || spaceNow(state);
  if (space === 'personal' || !isConnected(state, space)) return { ok: false, why: SAY.notConnected };
  try {
    const r = mailbox.ack(spaceOf(state, space).repo, me(state), id, answerWord, text, state.d.now());
    schedule(state, 0);
    return { ok: true, acked: r.acked };
  } catch (e) {
    return { ok: false, why: `${why(e)}.` };
  }
}

function stuckOf(state, space) {
  const sp = state.spaces.get(str(space) || spaceNow(state));
  return (sp && ((sp.sync && sp.sync.stuck()) || (sp.mainSync && sp.mainSync.stuck()))) || '';
}

// ---------- the Workspace settings section ----------

function withWorkspace(config, id, changes) {
  return { ...config, workspaces: list(config.workspaces).map(w => (w.id === id ? { ...w, ...changes } : w)) };
}

function withRemote(config, id, value) {
  if (value && !gitSync.remoteUrl(value)) throw new Error('That private repo address is not one Aidinal can use. Type it as github.com/owner/repo.');
  return withWorkspace(config, id, { remote: value });
}

const clock = ms => {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function stateText(state, w) {
  const sp = state.spaces.get(w.id);
  if (!remoteNow(state, w.id)) return state.ctx.SMOKE ? 'The self-check syncs only with a test repo.' : 'Type the private repo, then press Connect.';
  if (!isConnected(state, w.id)) return state.ctx.SMOKE ? 'The test repo is copied at the next sync.' : 'Not connected on this computer.';
  if (w.sync === false) return 'Sync is off on this computer.';
  const stuck = stuckOf(state, w.id);
  if (stuck || (sp && sp.why)) return stuck || sp.why;
  return sp && sp.lastOk ? `Synced at ${clock(sp.lastOk)}.` : 'Connected. The first sync runs in a moment.';
}

function connectRow(state, w, key, label) {
  const off = state.ctx.SMOKE ? SAY.smoke : gitSync.remoteUrl(w.remote) ? '' : SAY.noRemote;
  return { key, label, kind: 'button', value: isConnected(state, w.id) ? 'Connect again' : 'Connect', say: SAY.connect, disabled: Boolean(off),
    ...(off ? { note: off } : {}), run: () => connect(state, w.id) };
}

function gateRows(state, w, k, label) {
  const ws = wsOf(state, w.id);
  const edit = change => value => changeWorkspace(state, w.id, x => change(x, value));
  const gate = { key: `${k}.gate`, label: label('Ship gate'), kind: 'choice', value: ws ? ws.shipping.gate : '', options: GATE_OPTIONS, disabled: !ws,
    ...(ws ? {} : { note: SAY.gate }), run: edit((x, v) => ({ ...x, shipping: { ...x.shipping, gate: v } })) };
  if (!ws || ws.shipping.gate !== 'owner') return [gate];
  const own = isObj(ws.ownerRules) && Object.prototype.hasOwnProperty.call(ws.ownerRules, me(state)) ? ws.ownerRules[me(state)] : '';
  return [gate, { key: `${k}.mine`, label: label('Your own rule'), kind: 'choice', value: OWN_OPTIONS.some(o => o.value === own) ? own : '', options: OWN_OPTIONS,
    run: edit((x, v) => ({ ...x, ownerRules: { ...x.ownerRules, [me(state)]: v } })) }];
}

function rowsFor(state, w, many) {
  const k = `workspace.${keyId(w.id)}`;
  const label = text => (many ? `${text} (${titleOf(state, w.id)})` : text);
  return [
    { key: `${k}.remote`, label: label('Private repo'), kind: 'text', value: str(w.remote), placeholder: 'github.com/owner/repo', apply: (config, v) => withRemote(config, w.id, v) },
    connectRow(state, w, `${k}.connect`, label('Connect')),
    { key: `${k}.state`, label: label('Sync'), kind: 'shown', value: stateText(state, w) },
    ...gateRows(state, w, k, label),
    { key: `${k}.show`, label: label('Show'), kind: 'choice', value: w.show === 'mine' ? 'mine' : 'everyone', options: SHOW_OPTIONS, apply: (config, v) => withWorkspace(config, w.id, { show: v }) },
    { key: `${k}.syncOn`, label: label('Sync on this computer'), kind: 'toggle', value: w.sync !== false, apply: (config, v) => withWorkspace(config, w.id, { sync: v }) },
  ];
}

function addSettings(state) {
  const all = () => configured(state);
  settingsModel.of(state.ctx).addSection({ id: 'workspace', title: 'Workspace', order: 60, say: SAY.section, rows: () => all().flatMap(w => rowsFor(state, w, all().length > 1)) });
}

// ---------- start ----------

/**
 * Starts the workspace part: the sync timer, ctx.orbEnv and ctx.rulesFileFor for workspace orbs, a context source
 * with teammates' orbs, the suggestion buttons on ctx.needs, ctx.mail and the Workspace settings section.
 * @param {object} ctx the shell context
 * @param {{env?: Function, now?: Function, setTimeout?: Function, clearTimeout?: Function, tmpdir?: Function, makeGit?: Function}} [deps]
 *   stand-ins for tests: the environment, the clock, the timer, the temp folder and the git runner maker
 * @returns {{tick: () => Promise<void>, stop: () => void, connect: (id: string) => Promise<void>}}
 */
function start(ctx, deps = {}) {
  if (!isObj(ctx) || !path.isAbsolute(str(ctx.dataDir))) throw new Error('The workspace part needs the app\'s data folder.');
  const d = { env: () => process.env, now: Date.now, setTimeout, clearTimeout, tmpdir: os.tmpdir, makeGit: gitSync.makeGit, ...(isObj(deps) ? deps : {}) };
  const state = { ctx, d, spaces: new Map(), orbSpaces: new Map(), queue: Promise.resolve(), timer: null, stopped: false, needs: null, peerBody: '' };
  ctx.orbEnv(rec => envFor(state, rec));
  ctx.rulesFileFor(rec => rulesFor(state, rec));
  ctx.context.addSource(q => contextFor(state, q));
  wrapNeeds(state);
  ctx.mail = Object.freeze({
    peers: space => peersOf(state, space), send: msg => send(state, msg), ack: (id, a, text, space) => ackFor(state, id, a, text, space),
    note: (n, space) => writeNote(state, n, space), stuck: space => stuckOf(state, space), startFrom: (view, ownerName) => suggest.startFrom(view, ownerName),
  });
  addSettings(state);
  ctx.bus.on('orb-open', rec => { if (isObj(rec)) state.orbSpaces.set(rec.key, spaceNow(state)); });
  ctx.bus.on('orb-closed', rec => { if (isObj(rec)) state.orbSpaces.delete(rec.key); });
  ctx.bus.on('config', () => schedule(state, 0));
  ctx.bus.on('quit', () => { state.stopped = true; if (state.timer) d.clearTimeout(state.timer); });
  schedule(state, FIRST_MS);
  return { tick: () => tick(state), stop: () => { state.stopped = true; if (state.timer) d.clearTimeout(state.timer); }, connect: id => connect(state, id) };
}

module.exports = { start };
