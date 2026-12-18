'use strict';
// The workspace part: keeps each connected workspace's private repo in step through git (lib/git-sync.js). It writes
// this computer's public status, pooled accounts and messages into its own mailbox folder and reads its teammates'.
// Workspace orbs get their ship gate, check commands and rules file from workspace.json and rules/shared.md, and
// teammates' orbs reach their context while their beat is fresh. A teammate's suggestion becomes a Needs line that
// types nothing until its owner says Yes, and only for the owner's own orb in that workspace. ctx.mail is what the
// Suggest and Start mine screens use, with ownWrite and mainCopy for the workspace context part (42), and the bus hears
// workspace-main after each main sync and Connect. Settings gets a Workspace section. No git runs until the person connects a
// workspace in Settings, and only to a repo whose main holds this workspace's workspace.json; in the self-check only a
// temp bare repo named by AIDINAL_SYNC_TEST_REPO is ever used. Every write into a copy waits its turn behind the sync.
const fs = require('fs');
const os = require('os');
const path = require('path');
const atomic = require('../lib/atomic');
const gitSync = require('../lib/git-sync');
const mailbox = require('../lib/mailbox');
const notes = require('../lib/notes');
const paths = require('../lib/paths');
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
const HOOKS_DIR = '.no-hooks';                             // under workspaces/, kept empty: no workspace id has a dot
const TEST_REPO = 'AIDINAL_SYNC_TEST_REPO';
const WS_ID = /^[a-z0-9-]{1,40}$/;
const CONTEXT_SLOT = /\{\{\s*WORKSPACE_CONTEXT\s*\}\}/;       // where style.md takes the workspace's section
const ANSWER_BUTTONS = Object.freeze(['yes', 'no', 'reword', 'dismiss']);
const SAY = Object.freeze({
  section: 'The private repo keeps a workspace in step: who is working on what, suggestions, the shared rules, notes and the ship gate.',
  connect: 'Connect signs in to the private repo once, with you here. Windows may ask you to sign in to GitHub.',
  smoke: 'The self-check never connects to a private repo.',
  noRemote: 'Type the private repo first, then press Connect.',
  gate: 'Connect first. The gate is kept in the private repo, for everyone in it.',
  closed: 'That orb is closed, so nothing was typed. Open it, then answer again.',
  otherSpace: 'That orb is open outside the workspace the suggestion came through, so nothing was typed.',
  notConnected: 'Connect the workspace in Settings first.',
  noWorkspace: 'The private repo has no workspace.json for this workspace, so nothing syncs. Press Connect again once it has one.',
  notThisRepo: name => `That repo is not the private repo of ${name}, as it has no workspace.json for it, so nothing was sent to it. Check the address, then press Connect again.`,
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
const onlineNow = (p, now) => mailbox.isOnline(p.beat, p.working, now);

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

// Tells a line once for the key, however many syncs meet the same thing again.
function reportOnce(state, key, line) {
  if (state.reported.has(key)) return;
  state.reported = new Set([...state.reported, key]);
  report(state, line);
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

// The workspace.json of a copy of main when it is this workspace's: valid and with its id. Null for any other repo.
function readOwn(dir, id) {
  const loaded = workspace.readWorkspace(dir);
  return loaded.ok && loaded.workspace.id === id ? loaded.workspace : null;
}

// The workspace.json last read from the copy of main, read from disk the first time it is asked for.
function wsOf(state, id) {
  if (!isConnected(state, id)) return null;
  const sp = spaceOf(state, id);
  if (sp.wsRead) return sp.ws;
  return put(state, id, { ws: readOwn(sp.main, id), wsRead: true }).ws;
}

// A git runner for the copies. Hooks are looked for in an empty folder the app owns, outside every copy, so nothing a
// teammate commits and none of the person's own hooks ever runs; git itself is found by its full path (makeGit).
function gitFor(state, present = false) {
  const hooksDir = path.join(state.ctx.dataDir, 'workspaces', HOOKS_DIR);
  return (args, o) => {
    try { fs.mkdirSync(hooksDir, { recursive: true }); } catch { /* git finds no hooks in a folder that is not there */ }
    return state.d.makeGit({ env: state.d.env(), present, hooksDir })(args, o);
  };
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
    report(state, `Covort could not write its status for ${titleOf(state, sp.id)} (${why(e)}).`);
  }
}

// A notice from a teammate, in their color, or its plain sentence when the one naming them is refused (a name that
// cannot start a sentence). True when one was added.
function addNotice(state, n) {
  if (!n.text || !isObj(state.needs)) return false;
  const line = { kind: 'notice', text: n.text, detail: str(n.detail), from: suggest.nameOf(n.from, n.members), fromColor: suggest.colorOf(n.from, n.members), dedupe: n.dedupe };
  const added = state.needs.add(line);
  if (added && added.ok) return true;
  const plain = n.plain && n.plain !== n.text ? state.needs.add({ ...line, text: n.plain }) : null;
  return Boolean(plain && plain.ok);
}

// The orb a suggestion names, when it is this person's own orb in that workspace: open in it now, or saved there last
// with this person as its owner. Its name is the one this computer shows, never the words the sender wrote.
function ownOrb(state, sp, orbId) {
  if (!paths.isOrbId(orbId)) return null;
  const open = openOrbFor(state, orbId);
  if (open) {
    if (state.orbSpaces.get(open.key) !== sp.id) return null;
    const view = publicOf(open);
    return { name: str(view ? view.name : open.name) };
  }
  const view = publicOf({ dir: paths.orbDir(state.ctx.dataDir, orbId) });
  return view && view.owner === me(state) && view.workspace === sp.id ? { name: str(view.name) } : null;
}

// A suggestion becomes a Needs line only when its words are plain and seen and it names this person's own orb in that
// workspace; any other is answered No at once, so the sender is told. A line the store refuses is tried with the
// sentence that leaves the sender's name out, and one still refused is answered No and told once.
function takeSuggestion(state, sp, m, ctxs) {
  const { members, now } = ctxs;
  const orb = suggest.isPlainSuggestion(m) ? ownOrb(state, sp, m.orb) : null;
  if (!orb) { mailbox.ack(sp.repo, me(state), m.id, 'no', '', now); return; }
  if (!isObj(state.needs)) return;
  const line = suggest.toNeedsLine(m, members, sp.id, orb.name);
  const added = state.needs.add(line);
  if (added && added.ok) return;
  const plain = state.needs.add({ ...line, text: suggest.PLAIN_LINE });
  if (plain && plain.ok) return;
  mailbox.ack(sp.repo, me(state), m.id, 'no', '', now);
  reportOnce(state, `suggestion|${m.id}`, `Covort could not show a suggestion from ${suggest.nameOf(m.from, members)}, so it answered No.`);
}

// A message to me: a suggestion stays a Needs line until it is answered; anything else is told and then answered. One
// that cannot be told is not answered, so the next sync tries again, and it is reported once.
function takeMessage(state, sp, m, ctxs) {
  const { members, answered, lines, now } = ctxs;
  if (answered.has(m.id)) return;
  if (m.kind === 'suggestion') {
    if (!lines.has(`suggestion|${m.id}`)) takeSuggestion(state, sp, m, ctxs);
    return;
  }
  const n = suggest.messageNotice(m, members);
  const told = !n || !isObj(state.needs) || addNotice(state, { ...n, plain: suggest.plainNotice(m), from: m.from, members, dedupe: `message|${m.id}` });
  if (told) { mailbox.ack(sp.repo, me(state), m.id, 'yes', '', now); return; }
  reportOnce(state, `message|${m.id}`, `Covort could not show a message from ${suggest.nameOf(m.from, members)}.`);
}

function readBack(state, sp) {
  const now = state.d.now();
  try {
    const peers = mailbox.readPeers(sp.repo, me(state), now);
    const members = workspace.membersOf(sp.ws);
    const lines = new Set(isObj(state.needs) ? state.needs.list().map(l => l.dedupe) : []);
    const ctxs = { members, answered: mailbox.answered(sp.repo, me(state)), lines, now };
    peers.forEach(p => p.out.forEach(m => takeMessage(state, sp, m, ctxs)));
    for (const m of mailbox.sweep(sp.repo, me(state), peers)) {
      addNotice(state, { text: suggest.answerNotice(m, members), plain: suggest.plainNotice(m), detail: '', from: m.to, members, dedupe: `answer|${m.id}` });
    }
    put(state, sp.id, { peers });
  } catch (e) {
    report(state, `Covort could not read the mailbox of ${titleOf(state, sp.id)} (${why(e)}).`);
  }
}

// The person's own files the workspace context part keeps on this computer are kept out of the commit first. When that
// fails, main waits for the next round, so nothing it would keep out is ever pushed.
async function holdOut(state, sp) {
  const wc = state.ctx.workspaceContext;
  if (!isObj(wc) || typeof wc.beforeCommit !== 'function') return true;
  const git = gitFor(state);
  try {
    await wc.beforeCommit(sp.id, args => git(args, { cwd: sp.main }));
    return true;
  } catch (e) {
    reportOnce(state, `hold|${sp.id}|${why(e)}`, `Covort did not sync the notes and context of ${titleOf(state, sp.id)} this round, as it could not keep a file out of the private repo (${why(e)}).`);
    return false;
  }
}

// The bus hears workspace-main in the sync's turn, so a part reading the copy of main never meets git at work in it.
async function syncMain(state, sp) {
  if (!(await holdOut(state, sp))) return;
  const r = await sp.mainSync.cycle();
  put(state, sp.id, { mainAt: state.d.now(), mainDirty: r.ok ? false : sp.mainDirty, ws: readOwn(sp.main, sp.id) || sp.ws, wsRead: true });
  if (r.ok) state.ctx.bus.emit('workspace-main', { space: sp.id });
}

// The copies of main and of the mailbox branch, main first. A copy of main made before whose files are not this
// workspace's is made again from the remote, keeping this computer's own folder, as the private repo may have fixed its
// workspace.json since. When main still has no workspace.json for this workspace, the copies made now are taken away
// (a copy set aside is put back) and nothing is ever pushed to that repo. Gives the workspace read from main.
async function makeCopies(state, sp, w, url, git) {
  const name = titleOf(state, sp.id);
  const made = [];
  const copy = async (dir, branch, area, renew = false) => {
    const r = await gitSync.clone({ remote: url, dir, git, branch, name, me: me(state), area, renew });
    if (!r.ok) throw new Error(r.why);
    if (r.fresh) made.push({ dir, aside: r.aside });
    return r;
  };
  try {
    const main = await copy(sp.main, 'main', 'people');
    if (!main.fresh && !readOwn(sp.main, sp.id)) await copy(sp.main, 'main', 'people', true);
    const ws = readOwn(sp.main, sp.id);
    if (!ws) throw new Error(SAY.notThisRepo(name));
    await copy(sp.repo, branchOf(w), 'mailbox');
    return ws;
  } catch (e) {
    for (const madeCopy of [...made].reverse()) {
      try { gitSync.undoCopy(madeCopy); } catch { /* a copy set aside stays beside it, as <folder>.old */ }
    }
    throw e;
  }
}

// In the self-check the test repo is copied on first use, with no one there to sign in.
async function ensureCopies(state, sp, w, url) {
  if (markerUrl(sp) === url && hasGit(sp.repo) && hasGit(sp.main)) return true;
  if (!state.ctx.SMOKE) return false;
  try {
    const ws = await makeCopies(state, sp, w, url, gitFor(state));
    atomic.writeJsonAtomic(sp.marker, { v: 1, url, at: state.d.now() });
    put(state, sp.id, { ws, wsRead: true, why: '' });
    state.ctx.bus.emit('workspace-main', { space: sp.id, connected: true });
    return true;
  } catch (e) {
    put(state, sp.id, { why: `${why(e)}.` });
    return false;
  }
}

// One round for a workspace. Each copy stops on its own: a stuck copy of main never stops the heartbeat, and a stuck
// mailbox never stops the notes. A repo that is out of reach is tried again for both after the mailbox's delay.
async function tickSpace(state, w) {
  const url = remoteNow(state, w.id);
  if (!url || w.sync === false || !(await ensureCopies(state, spaceOf(state, w.id), w, url))) return null;
  if (!wsOf(state, w.id)) return null;
  let sp = syncsFor(state, spaceOf(state, w.id), w);
  let delay = null;
  if (!sp.sync.stuck()) {
    writeOwn(state, sp);
    const r = await sp.sync.cycle();
    sp = put(state, sp.id, r.ok ? { lastOk: state.d.now(), why: '' } : { why: str(r.why || r.stuck) });
    if (!r.ok && !r.stuck) return r.delay;
    if (r.ok) { readBack(state, sp); delay = r.delay; }
  }
  sp = spaceOf(state, sp.id);
  if (!sp.mainSync.stuck() && (sp.mainDirty || state.d.now() - sp.mainAt >= MAIN_EVERY_MS)) await syncMain(state, sp);
  return delay;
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
    report(state, `Covort could not save the accounts teammates pool (${why(e)}).`);
  }
}

// Runs fn after everything queued before it: sync rounds, Connect, settings changes and every write into a copy, so
// git never meets a file half written or one that changes under a rebase. After quit only writes still run.
function enqueue(state, fn, always = false) {
  const run = state.queue.then(() => (state.stopped && !always ? undefined : fn()));
  state.queue = run.catch(() => {});
  return run;
}

function schedule(state, ms) {
  if (state.stopped || !Number.isFinite(ms)) return;
  if (state.timer) state.d.clearTimeout(state.timer);
  state.timer = state.d.setTimeout(() => { state.timer = null; tick(state); }, Math.max(0, ms));
  if (state.timer && typeof state.timer.unref === 'function') state.timer.unref();
}

// Teammates are shown only while a copy syncs: a space that is off, stuck or not this workspace's keeps none.
function clearPeers(state, w) {
  const sp = state.spaces.get(w.id);
  const stuck = Boolean(sp && sp.sync && sp.sync.stuck());
  if (w.sync === false || stuck || !wsOf(state, w.id)) put(state, w.id, { peers: [] });
}

function tick(state) {
  const round = enqueue(state, async () => {
    const delays = [];
    for (const w of configured(state)) {
      try {
        delays.push(await tickSpace(state, w));
      } catch (e) {
        report(state, `Covort could not sync ${titleOf(state, w.id)} (${why(e)}).`);
      }
      clearPeers(state, w);
    }
    writePeerAccounts(state);
    return delays.filter(Number.isFinite);
  });
  return round.then(delays => schedule(state, delays && delays.length ? Math.min(...delays) : IDLE_MS), e => {
    report(state, `Covort could not sync the workspaces (${why(e)}).`);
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
    const ws = await makeCopies(state, sp, w, url, gitFor(state, true));
    atomic.writeJsonAtomic(sp.marker, { v: 1, url, at: state.d.now() });
    if (sp.sync) sp.sync.reset();
    if (sp.mainSync) sp.mainSync.reset();
    put(state, id, { ws, wsRead: true, why: '', mainDirty: true });
    state.ctx.bus.emit('workspace-main', { space: id, connected: true });
  });
  schedule(state, 0);
}

async function changeWorkspace(state, id, edit) {
  if (!isConnected(state, id)) throw new Error(SAY.notConnected);
  await enqueue(state, async () => {
    const sp = spaceOf(state, id);
    const r = await workspace.change(sp.main, edit, me(state), gitFor(state), { now: state.d.now, notice: line => report(state, line), name: titleOf(state, id) });
    put(state, id, { ws: r.workspace || readOwn(sp.main, id) || sp.ws, wsRead: true });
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
  return { AIDINAL_SHIP_GATE: workspace.gateFor(ws, me(state), str((wsConfig(state, space) || {}).ship)), AIDINAL_CHECKS: JSON.stringify(c.checks), AIDINAL_SHIP_SELF_CHECKING: JSON.stringify(c.selfChecking) };
}

// The person's own context for this workspace (the personal part): never another workspace's digest, so '' when the
// personal part is not there or fails.
function personalFor(state, space) {
  const personal = state.ctx.personal;
  if (!isObj(personal) || typeof personal.packFor !== 'function') return '';
  try { return str(personal.packFor(space)); } catch (e) {
    report(state, `Covort could not give a ${titleOf(state, space)} orb your own context (${why(e)}).`);
    return '';
  }
}

// The workspace's section (parts/42-workspace-context.js), or null when the workspace part is not there or fails, so
// the shared rules are appended as before. Each value is '' or starts and ends with a line break, as style.md's last
// line {{WORKSPACE_CONTEXT}}{{PERSONAL_CONTEXT}} expects.
function contextVars(state, space, rec) {
  const wc = state.ctx.workspaceContext;
  if (!isObj(wc) || typeof wc.section !== 'function') return null;
  try {
    const section = str(wc.section(space, rec)).trim();
    return { WORKSPACE_CONTEXT: section ? `\n${section}\n` : '' };
  } catch (e) {
    report(state, `Covort could not give a ${titleOf(state, space)} orb its workspace context (${why(e)}).`);
    return null;
  }
}

// Every configured workspace's orbs get their own rules file, connected or not: one not connected asks before
// anything ships. The section goes where style.md takes it, or at the end.
function rulesFor(state, rec) {
  const space = orbSpace(state, rec);
  if (space === 'personal' || !wsConfig(state, space)) return '';
  const ws = wsOf(state, space);
  const owner = myName(state);
  const ship = workspace.shipRule({ gate: workspace.gateFor(ws, me(state), str(wsConfig(state, space).ship)), owner, name: ws ? ws.name : titleOf(state, space), ...workspace.checksFor(ws, projectNow(state)) });
  const context = contextVars(state, space, rec);
  const vars = { ...state.ctx.rulesVars.all(), ...rulesFile.baseVars({ owner, root: state.ctx.ROOT }), SHIP_RULE: ship, WORKSPACE_CONTEXT: '',
    ...(context || {}), PERSONAL_CONTEXT: personalFor(state, space) };
  const template = fs.readFileSync(path.join(state.ctx.ROOT, 'style.md'), 'utf8');
  const shared = !context && ws ? workspace.rules(spaceOf(state, space).main, rulesFile.SHARED_CAP) : '';
  const text = rulesFile.build({ template, vars, sharedRules: shared });
  const section = context && !CONTEXT_SLOT.test(template) ? context.WORKSPACE_CONTEXT.trim() : '';
  return rulesFile.write(state.ctx.dataDir, `style-${space}.md`, section ? `${text}\n${section}\n` : text);
}

// Teammates' orbs for each workspace orb's context and overlap check, whatever Show says: Only mine changes only what
// is drawn. A teammate counts while their beat is fresh, judged now, so a sync that keeps failing never leaves their
// old work in anyone's way.
function contextFor(state, q) {
  const orb = isObj(q) && isObj(q.orb) ? q.orb : {};
  const space = str(orb.workspace);
  const sp = space && space !== 'personal' && wsConfig(state, space) ? state.spaces.get(space) : null;
  if (!sp) return {};
  const now = state.d.now();
  const members = workspace.membersOf(sp.ws);
  const orbs = sp.peers.filter(p => onlineNow(p, now)).flatMap(p => p.orbs.filter(o => o.workspace === space).map(o => ({
    id: o.id, owner: p.person, ownerName: suggest.nameOf(p.person, members), name: o.name, workspace: o.workspace, state: o.state, at: o.at,
    step: o.step, touching: o.touching, done: o.done, doing: o.doing, sats: o.sats, model: o.model, color: o.color, number: o.number,
  })));
  return orbs.length ? { orbs } : {};
}

// ---------- answering a suggestion ----------

function openOrbFor(state, orbId) {
  return [...state.ctx.orbs.values()].find(r => isObj(r) && r.orbId === orbId && !(r.win && typeof r.win.isDestroyed === 'function' && r.win.isDestroyed())) || null;
}

// The answer goes into the mailbox in its turn behind any sync, and a sync follows.
function sendAnswer(state, data, plan) {
  const sp = state.spaces.get(str(data.space));
  if (!sp) return;
  enqueue(state, () => mailbox.ack(sp.repo, me(state), str(data.msgId), plan.answer, plan.text, state.d.now()), true)
    .then(() => schedule(state, 0), e => report(state, `Covort could not send your answer to the suggestion (${why(e)}).`));
}

// Yes types the words into the orb as its owner's own instruction, Reword types the edited words and No types
// nothing; each sends the answer back. Nothing is typed into a closed orb, or into one open now outside the workspace
// the suggestion came through, and the line then stays.
function answer(state, id, button, words) {
  const base = state.needs;
  const line = ANSWER_BUTTONS.includes(button) ? base.list().find(l => l.id === id) : null;
  const plan = line ? suggest.onAnswer(line, button, words) : null;
  if (!plan) return base.act(id, button, words);
  const rec = plan.type ? openOrbFor(state, line.orb) : null;
  if (plan.type && !rec) return { ok: false, why: SAY.closed };
  if (rec && state.orbSpaces.get(rec.key) !== str(line.data.space)) return { ok: false, why: SAY.otherSpace };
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

// Each teammate as last read, judged online now: an offline one shows no orbs and no line of what it does.
function peersOf(state, space) {
  const sp = state.spaces.get(str(space) || spaceNow(state));
  if (!sp) return [];
  const now = state.d.now();
  const members = workspace.membersOf(sp.ws);
  return sp.peers.map(p => {
    const online = onlineNow(p, now);
    return {
      person: p.person, name: suggest.nameOf(p.person, members), color: suggest.colorOf(p.person, members), computer: p.computer, online,
      working: online && p.working, beat: p.beat, main: online ? { ...p.main } : { doing: '' }, orbs: online ? p.orbs.map(o => ({ ...o })) : [],
      pooled: p.pooled.map(a => ({ ...a })),
    };
  });
}

function messageFor(state, x) {
  if (x.kind !== 'started-from') return suggest.makeSuggestion({ from: me(state), to: x.to, orb: x.orb, orbName: x.orbName, text: x.text, now: state.d.now() });
  if (!mailbox.PERSON.test(me(state))) return { ok: false, why: 'This computer has no person id yet.' };
  const at = state.d.now();
  return mailbox.checkMessage({ v: 1, id: mailbox.newId(me(state), at), from: me(state), to: str(x.to), kind: 'started-from', orb: str(x.orb),
    orbName: mailbox.plainText(x.orbName, mailbox.LIMITS.name), text: '', re: '', answer: '', at });
}

// A write into a copy, in its turn behind any sync round; a sync follows. Gives what write gave, or why it failed.
function queuedWrite(state, write) {
  return enqueue(state, write, true).then(r => { schedule(state, 0); return r; }, e => ({ ok: false, why: `${why(e)}.` }));
}

function send(state, m) {
  const x = isObj(m) ? m : {};
  const space = str(x.space) || spaceNow(state);
  if (space === 'personal' || !isConnected(state, space)) return Promise.resolve({ ok: false, why: SAY.notConnected });
  const made = messageFor(state, x);
  if (!made.ok) return Promise.resolve(made);
  const repo = spaceOf(state, space).repo;
  return queuedWrite(state, () => {
    mailbox.writeOut(repo, me(state), made.msg);
    return { ok: true, id: made.msg.id };
  });
}

function writeNote(state, note, spaceGiven) {
  const space = str(spaceGiven) || spaceNow(state);
  if (space === 'personal' || !isConnected(state, space)) return Promise.resolve({ ok: false, why: SAY.notConnected });
  return queuedWrite(state, () => {
    const r = notes.write(spaceOf(state, space).main, me(state), note, state.d.now());
    put(state, space, { mainDirty: true });
    return { ok: true, file: r.file };
  });
}

// A write into this person's own folder of a workspace's copy of main (people/<me>), in its turn behind any sync round,
// marked to sync at once. fn(folder) runs in that turn and what it gives is given back; a workspace that is not
// connected here, or whose main is not its own, gives {ok: false, notConnected: true}.
function ownWrite(state, spaceGiven, fn) {
  const space = str(spaceGiven);
  if (typeof fn !== 'function') return Promise.resolve({ ok: false, why: 'A write into the workspace needs what to write.' });
  if (!wsConfig(state, space) || !mailbox.PERSON.test(me(state)) || !wsOf(state, space)) return Promise.resolve({ ok: false, why: SAY.notConnected, notConnected: true });
  return queuedWrite(state, () => {
    const r = fn(path.join(spaceOf(state, space).main, 'people', me(state)));
    put(state, space, { mainDirty: true });
    return r;
  });
}

// A context file in the copy of main, as git names it: the shared rules, in the repo's context/ folder or a member's own.
const CONTEXT_FILE = /^(?:rules\/shared\.md|(?:context|people\/[a-z][a-z0-9-]{0,31}\/workspace-context)\/[a-z0-9][a-z0-9-]{0,60}\.(?:md|txt))$/;
const STAT_LINE = /^(\d+|-)\t(\d+|-)\t/;

/**
 * Who made the last commit that touched a context file in a workspace's copy of main, by git's author name, and how
 * many lines it added and removed there: for the workspace context part's notices (security review S1). Read-only.
 * @returns {Promise<{author: string, lines: number|null}|null>} null when not connected, the name is not a context
 *   file's, or git cannot tell
 */
async function lastChange(state, spaceGiven, rel) {
  const space = str(spaceGiven);
  if (!CONTEXT_FILE.test(str(rel)) || !(wsConfig(state, space) && wsOf(state, space))) return null;
  const r = await gitFor(state)(['log', '-1', '--no-color', '--no-renames', '--format=%an', '--numstat', '--', rel], { cwd: spaceOf(state, space).main });
  if (!isObj(r) || r.code !== 0) return null;
  const lines = str(r.stdout).split('\n');
  const author = lines[0].trim();
  const stat = lines.slice(1).map(l => STAT_LINE.exec(l)).find(Boolean);
  const count = stat && stat[1] !== '-' ? Number(stat[1]) + Number(stat[2]) : null;
  return author ? { author, lines: count } : null;
}

// The copy of a workspace's main branch and its workspace.json, or null when it is not connected here or not its own.
// Read it only in a workspace-main listener or an ownWrite, when no git runs in it.
function mainCopy(state, spaceGiven) {
  const space = str(spaceGiven);
  const ws = wsConfig(state, space) ? wsOf(state, space) : null;
  return ws ? { dir: spaceOf(state, space).main, workspace: ws, me: mailbox.PERSON.test(me(state)) ? me(state) : '' } : null;
}

function ackFor(state, id, answerWord, text, spaceGiven) {
  const space = str(spaceGiven) || spaceNow(state);
  if (space === 'personal' || !isConnected(state, space)) return Promise.resolve({ ok: false, why: SAY.notConnected });
  return queuedWrite(state, () => ({ ok: true, acked: mailbox.ack(spaceOf(state, space).repo, me(state), id, answerWord, text, state.d.now()).acked }));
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
  if (value && !gitSync.remoteUrl(value)) throw new Error('That private repo address is not one Covort can use. Type it as github.com/owner/repo.');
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
  if (!wsOf(state, w.id)) return SAY.noWorkspace;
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
  const own = [str(w.ship), ws && isObj(ws.ownerRules) && Object.prototype.hasOwnProperty.call(ws.ownerRules, me(state)) ? str(ws.ownerRules[me(state)]) : ''].reduce((a, b) => (a === 'ask' || b === 'ask' ? 'ask' : a || b), '');
  if (!ws || (ws.shipping.gate !== 'owner' && !own)) return [gate];   // your own rule (kept here as ship too; Join sets ask) shows under any gate
  return [gate, { key: `${k}.mine`, label: label('Your own rule'), kind: 'choice', value: OWN_OPTIONS.some(o => o.value === own) ? own : '', options: OWN_OPTIONS,
    run: v => { state.ctx.setConfig(withWorkspace(cfg(state), w.id, { ship: v })); return edit((x, rule) => ({ ...x, ownerRules: { ...x.ownerRules, [me(state)]: rule } }))(v); } }];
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
  settingsModel.of(state.ctx).addSection({ id: 'workspace', title: 'Workspace', group: 'workspace', order: 60, say: SAY.section, rows: () => all().flatMap(w => rowsFor(state, w, all().length > 1)) });
}

// ---------- start ----------

/**
 * Starts the workspace part: the sync timer, ctx.orbEnv and ctx.rulesFileFor for workspace orbs, a context source with teammates'
 * orbs, the suggestion buttons on ctx.needs, ctx.mail and the Workspace settings section (ctx.mail.rows gives one workspace's rows,
 * for the team part to place its own among). ctx.mail's send, ack, note and ownWrite give a Promise of {ok, ...} or {ok: false, why}.
 * @param {object} ctx the shell context
 * @param {{env?: Function, now?: Function, setTimeout?: Function, clearTimeout?: Function, tmpdir?: Function, makeGit?: Function}} [deps]
 *   stand-ins for tests: the environment, the clock, the timer, the temp folder and the git runner maker
 * @returns {{tick: () => Promise<void>, stop: () => void, connect: (id: string) => Promise<void>}}
 */
function start(ctx, deps = {}) {
  if (!isObj(ctx) || !path.isAbsolute(str(ctx.dataDir))) throw new Error('The workspace part needs the app\'s data folder.');
  const d = { env: () => process.env, now: Date.now, setTimeout, clearTimeout, tmpdir: os.tmpdir, makeGit: gitSync.makeGit, ...(isObj(deps) ? deps : {}) };
  const state = { ctx, d, spaces: new Map(), orbSpaces: new Map(), queue: Promise.resolve(), timer: null, stopped: false, needs: null, peerBody: '', reported: new Set() };
  ctx.orbEnv(rec => envFor(state, rec));
  ctx.rulesFileFor(rec => rulesFor(state, rec));
  ctx.context.addSource(q => contextFor(state, q));
  wrapNeeds(state);
  ctx.mail = Object.freeze({
    peers: space => peersOf(state, space), send: msg => send(state, msg), ack: (id, a, text, space) => ackFor(state, id, a, text, space),
    note: (n, space) => writeNote(state, n, space), stuck: space => stuckOf(state, space), startFrom: (view, ownerName) => suggest.startFrom(view, ownerName),
    ownWrite: (space, fn) => ownWrite(state, space, fn), mainCopy: space => mainCopy(state, space), lastChange: (space, rel) => lastChange(state, space, rel), connect: id => connect(state, id), change: (id, edit) => changeWorkspace(state, id, edit),
    rows: (id, many) => [wsConfig(state, id)].filter(Boolean).flatMap(w => rowsFor(state, w, many === true)),
  });
  addSettings(state);
  ctx.bus.on('orb-open', rec => { if (isObj(rec)) state.orbSpaces.set(rec.key, spaceNow(state)); });
  ctx.bus.on('orb-closed', rec => { if (isObj(rec)) state.orbSpaces.delete(rec.key); });
  // A round starts at once only when what it reads changed: any other save, a paired device's 60 a minute included,
  // waits for the next round (RM check S12).
  const reads = () => JSON.stringify([cfg(state).person, cfg(state).computer, cfg(state).workspaces]);
  let seen = reads();
  ctx.bus.on('config', () => { const now = reads(); if (now !== seen) { seen = now; schedule(state, 0); } });
  ctx.bus.on('quit', () => { state.stopped = true; if (state.timer) d.clearTimeout(state.timer); });
  schedule(state, FIRST_MS);
  return { tick: () => tick(state), stop: () => { state.stopped = true; if (state.timer) d.clearTimeout(state.timer); }, connect: id => connect(state, id) };
}

module.exports = { start };
