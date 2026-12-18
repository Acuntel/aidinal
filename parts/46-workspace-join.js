'use strict';
// Join (WS brief decision 9, and the trust rules of 2026-12-18 14:20): this computer finds the private Covort repos
// its person was invited to, or already reaches as an organization member (an org owner gets no invitation), and each
// becomes one Needs you line, "GitHub user <login> invited you to <Workspace> in <owner>.", with Join and Dismiss. Join
// accepts the invitation, checks the repo and its workspace.json, sets the workspace in this computer's config,
// connects it through ctx.mail.connect, accepts the invitations to its code repos, and adds the person to its members
// through ctx.mail.change. When none of this computer's own workspaces or code repos is in the repo's owner, the first
// Join turns the line into a separate yes that names the owner, and only Join on that joins (security review M3).
// Join never moves context files waiting on this computer into the repo (config's joined marks it). Join is pressed on
// the computer only: a paired device's buttons never include it.
// GitHub is reached only through lib/github.js, with the person's own gh sign-in; while gh is missing or signed out,
// nothing shows. The self-check never calls GitHub, so in it this part does nothing.
const github = require('../lib/github');
const guide = require('../lib/join-guide');
const join = require('../lib/ws-join');
const workspace = require('../lib/workspace');

const FIRST_MS = 30 * 1000;                 // the first look, after start
const EVERY_MS = 10 * 60 * 1000;            // and every 10 minutes after
const BUTTON = 'Join';
const WS_FILE = 'workspace.json';
// A failed GitHub answer that stops a Join where it is: gh missing, signed out, a scope, single sign-on, slow, refused.
const STOPS = Object.freeze(['noGh', 'signedOut', 'scope', 'sso', 'timeout', 'refused', 'shape', 'failed']);
// The look stays silent and takes its lines away while gh cannot be used at all.
const SILENT = Object.freeze(['noGh', 'signedOut', 'scope']);
const SAY_QUIT = 'Covort is quitting.';

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const lower = v => str(v).toLowerCase();
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const sentence = e => `${why(e)}.`;
const cfg = state => (isObj(state.ctx.config) ? state.ctx.config : {});
const personOf = state => (isObj(cfg(state).person) ? cfg(state).person : {});

function report(state, line) {
  try { state.ctx.notice(line); } catch { /* a notice that cannot be shown never stops a Join */ }
}

const ghOf = state => github.makeGh({ run: state.d.run, env: state.d.env(), file: state.d.ghFile });

// ---------- the Needs you lines ----------

const isJoinLine = l => isObj(l) && l.kind === 'notice' && isObj(l.data) && Boolean(github.parseRepo(l.data.repo))
  && str(l.dedupe) === `${join.DEDUPE.join}${l.data.repo}`;
const linesWith = (state, prefix) => list(state.base.list()).filter(l => isObj(l) && str(l.dedupe).startsWith(prefix));

function addLine(state, line) {
  try {
    const r = state.base.add(line);
    if (!r || !r.ok) report(state, line.text);
  } catch (e) {
    report(state, `Covort could not show a Join line (${why(e)}).`);
  }
}

// Takes lines away as Covort itself, so a line Covort removes is never counted as dismissed by the person.
function removeLines(state, keep) {
  for (const l of linesWith(state, join.DEDUPE.join).filter(l => !keep.has(l.dedupe))) {
    try { state.base.act(l.id, 'dismiss'); } catch { /* the line stays for the person to put away */ }
  }
}

function removeOne(state, dedupe) {
  for (const l of list(state.base.list()).filter(x => isObj(x) && x.dedupe === dedupe)) {
    try { state.base.act(l.id, 'dismiss'); } catch { /* the line stays for the person to put away */ }
  }
}

// ---------- the look ----------

// workspace.json of a repo Covort can read, read once per repo while Covort runs; none (or one Covort cannot read) is
// tried again at the next look. failed: GitHub did not answer, so a line already shown for it stays as it is.
async function wsFor(state, gh, cand) {
  const key = lower(cand.repo);
  if (state.wsCache.has(key)) return { ws: state.wsCache.get(key), failed: false };
  const r = github.parseRepo(cand.repo);
  const file = await github.readFile(gh, r.owner, r.name, WS_FILE, { button: BUTTON });
  const ws = file.ok && file.exists ? checked(file.text) : null;
  if (ws) state.wsCache.set(key, ws);
  return { ws, failed: !file.ok };
}

function checked(text) {
  try {
    const v = workspace.validate(JSON.parse(text));
    return v.ok ? v.workspace : null;
  } catch {
    return null;
  }
}

// The repos no line may show for now: dismissed since Covort started, or joining.
const held = state => [...state.dismissed, ...state.joining];

async function lookOnce(state) {
  const gh = ghOf(state);
  const who = await github.me(gh, { button: BUTTON });
  if (!who.ok) {
    if (SILENT.includes(who.kind)) removeLines(state, new Set());
    return { ok: false, why: who.why };
  }
  const invited = await github.myInvitations(gh);
  const reached = invited.ok ? await github.myRepos(gh, { suffix: github.REPO_SUFFIX }) : invited;
  if (!reached.ok) return { ok: false, why: reached.why };
  const cands = guide.candidates({ invitations: invited.invitations, repos: reached.repos.filter(r => r.private), connected: join.remotesOf(cfg(state)), dismissed: held(state) });
  const me = { id: str(personOf(state).id), login: who.login };
  state.login = who.login;
  const shown = [];
  const kept = new Set();
  for (const cand of cands) {
    const read = cand.invitation ? { ws: null, failed: false } : await wsFor(state, gh, cand);
    if (read.failed) kept.add(cand.dedupe);
    if (!cand.invitation && !read.ws) continue;
    state.cands.set(lower(cand.repo), cand);
    shown.push(state.asked.has(lower(cand.repo)) ? join.askLine(cand, join.spaceName(read.ws || state.wsCache.get(lower(cand.repo)), cand)) : join.lineFor(cand, { ws: read.ws, me, config: cfg(state) }));
  }
  if (state.stopped) return { ok: false, why: SAY_QUIT };
  // A line pressed or dismissed while this look waited on GitHub stays away.
  const now = new Set(held(state));
  const fresh = shown.filter(l => !now.has(lower(l.data.repo)));
  for (const line of fresh) addLine(state, line);
  removeLines(state, new Set([...fresh.map(l => l.dedupe), ...kept]));
  return { ok: true, lines: fresh.length };
}

// One look at a time: a look asked for while one runs runs once more after it. The next look is 10 minutes after.
function look(state) {
  if (state.stopped) return Promise.resolve({ ok: false, why: SAY_QUIT });
  if (state.looking) {
    state.again = true;
    return state.looking;
  }
  state.looking = lookOnce(state).catch(e => ({ ok: false, why: sentence(e) })).then(r => {
    state.looking = null;
    if (state.again && !state.stopped) {
      state.again = false;
      return look(state);
    }
    schedule(state, EVERY_MS);
    return r;
  });
  return state.looking;
}

function schedule(state, ms) {
  if (state.stopped) return;
  if (state.timer) state.d.clearTimeout(state.timer);
  state.timer = state.d.setTimeout(() => { state.timer = null; look(state); }, ms);
  if (state.timer && typeof state.timer.unref === 'function') state.timer.unref();
}

// ---------- Join ----------

const fail = text => ({ ok: false, why: str(text) || 'Something went wrong.' });

// The repo reached: its invitation accepted, private, with a workspace.json Covort can read.
async function reach(state, gh, cand) {
  const who = await github.me(gh, { button: BUTTON });
  if (!who.ok) return fail(who.why);
  const pending = await github.myInvitations(gh, { button: BUTTON });
  if (!pending.ok) return fail(pending.why);
  const named = github.parseRepo(cand.repo);
  if (!named || !lower(named.name).endsWith(github.REPO_SUFFIX)) return fail(join.SAY.notRepo);
  const { owner, name } = named;
  const own = pending.invitations.find(i => lower(i.repo) === lower(cand.repo));
  const inviter = own ? own.inviter : isObj(cand.invitation) ? cand.invitation.inviter : null;
  if (own) {
    const accepted = await github.acceptInvitation(gh, own.id, { button: BUTTON });
    if (!accepted.ok && STOPS.includes(accepted.kind)) return fail(accepted.why);
  }
  const info = await github.repoInfo(gh, owner, name, { button: BUTTON });
  if (!info.ok) return fail(info.why);
  if (!info.exists) return fail(join.SAY.gone(cand.repo, join.whoWords(inviter || {})));
  if (!info.private) return fail(join.SAY.isPublic(cand.repo));
  const file = await github.readFile(gh, owner, name, WS_FILE, { button: BUTTON });
  if (!file.ok) return fail(file.why);
  const ws = file.exists ? checked(file.text) : null;
  const by = join.whoWords(inviter || join.whoInvited(cand, ws, { id: str(personOf(state).id), login: who.login }));
  if (!file.exists) return fail(join.SAY.noWorkspace(cand.repo, by));
  if (!ws) return fail(join.SAY.unreadable(cand.repo));
  state.wsCache.set(lower(cand.repo), ws);
  return { ok: true, ws, login: who.login, pending: pending.invitations, repo: `${owner}/${name}` };
}

// The workspace set in this computer's config and connected; the config put back when Connect does not finish.
async function connectHere(state, ws, login, repo) {
  const config = cfg(state);
  const refused = join.refusal({ ws, config, login, repo });
  if (refused) return fail(refused);
  const set = join.configWith(config, { id: ws.id, repo });
  if (!set.ok) return fail(set.why);
  try {
    if (set.changed) state.ctx.setConfig(set.config);
  } catch (e) {
    return fail(sentence(e));
  }
  try {
    await state.ctx.mail.connect(ws.id);
    return { ok: true };
  } catch (e) {
    if (set.changed) putBack(state, ws.id, set.before, repo);
    return fail(sentence(e));
  }
}

const repoKey = text => {
  const r = github.parseRepo(text);
  return r ? lower(`${r.owner}/${r.name}`) : '';
};

// Only the entry as Join left it is put back: a change made since, in Settings, is kept.
function putBack(state, id, before, repo) {
  const now = cfg(state);
  const entry = list(now.workspaces).find(w => isObj(w) && w.id === id);
  if (!entry || repoKey(entry.remote) !== repoKey(repo)) return;
  try { state.ctx.setConfig(join.configBack(now, { id, before })); } catch (e) { report(state, `Covort could not put back the settings of ${id} (${why(e)}).`); }
}

// After Connect: the code repos' invitations, and you in workspace.json's members. Each one that fails is a sentence.
async function finish(state, gh, reached) {
  const owner = reached.repo.split('/')[0];
  const notes = [join.checksNote(reached.ws, join.spaceName(reached.ws, null)), ...join.outsideInvitations(reached.pending, reached.ws, owner).map(i => join.SAY.outside(i.repo, owner))];
  for (const inv of join.codeInvitations(reached.pending, reached.ws, owner)) {
    const r = await github.acceptInvitation(gh, inv.id, { button: BUTTON });
    if (!r.ok) notes.push(join.SAY.codeInvite(inv.repo, str(r.said) || why(r.why)));
  }
  try {
    await state.ctx.mail.change(reached.ws.id, join.memberEdit(personOf(state), reached.login));
  } catch (e) {
    notes.push(join.SAY.member(join.spaceName(reached.ws, null), sentence(e)));
  }
  return notes;
}

function canJoin(state) {
  const mail = state.ctx.mail;
  return isObj(mail) && typeof mail.connect === 'function' && typeof mail.change === 'function' && typeof state.ctx.setConfig === 'function';
}

async function joinSteps(state, cand) {
  if (!canJoin(state)) return fail(join.SAY.update);
  const gh = ghOf(state);
  const reached = await reach(state, gh, cand);
  if (!reached.ok) return reached;
  const connected = await connectHere(state, reached.ws, reached.login, cand.repo);
  if (!connected.ok) return { ...connected, ws: reached.ws };
  return { ok: true, ws: reached.ws, notes: await finish(state, gh, reached) };
}

async function runJoin(state, cand) {
  const key = lower(cand.repo);
  const progress = join.joiningLine(cand, join.spaceName(state.wsCache.get(key), cand));
  addLine(state, progress);
  let done;
  try {
    done = await joinSteps(state, cand);
  } catch (e) {
    done = fail(sentence(e));
  }
  removeOne(state, progress.dedupe);
  state.joining.delete(key);
  const name = join.spaceName(done.ws || state.wsCache.get(key), cand);
  if (done.ok) {
    addLine(state, join.joinedLine(cand, name, done.notes));
    return done;
  }
  state.dismissed.delete(key);
  addLine(state, join.failedLine(cand, name, done.why));
  look(state);
  return done;
}

// One Join at a time, in the order pressed.
function enqueue(state, fn) {
  const run = state.queue.then(fn);
  state.queue = run.catch(() => {});
  return run;
}

// The separate yes: the Join line becomes one naming the repo's owner, in its place, and Join on it joins.
function askFirst(state, key, cand) {
  state.asked.add(key);
  addLine(state, join.askLine(cand, join.spaceName(state.wsCache.get(key), cand)));
  return { ok: true, did: 'asking' };
}

// Join and Dismiss on a Join line act here; every other press goes on as it was. Join acts only on a line this part's
// own look made since Covort started, for a Covort repo, and never twice for one repo: any other line shaped like one
// (left from before a start, or added by something else) waits for the next look and joins nothing.
function act(state, id, button, words) {
  const line = list(state.base.list()).find(l => isObj(l) && l.id === id);
  if (!isJoinLine(line) || (button !== 'join' && button !== 'dismiss')) return state.base.act(id, button, words);
  const key = lower(line.data.repo);
  const cand = state.cands.get(key);
  if (button === 'join' && !cand) return { ok: false, why: join.SAY.checking };
  // Only a press on the question itself joins an owner this computer does not work with yet.
  if (button === 'join' && line.data.ask !== true && join.needsYes(cfg(state), state.login, line.data.repo)) return askFirst(state, key, cand);
  const r = state.base.act(id, button, words);
  if (!isObj(r) || !r.ok) return r;
  state.asked.delete(key);
  if (button === 'dismiss') {
    state.dismissed.add(key);
    return r;
  }
  if (state.joining.has(key)) return { ...r, did: 'joining' };
  state.joining.add(key);
  state.last = enqueue(state, () => runJoin(state, cand));
  return { ...r, did: 'joining' };
}

function wrapNeeds(state) {
  const base = state.ctx.needs;
  if (!isObj(base) || typeof base.act !== 'function' || typeof base.list !== 'function' || typeof base.add !== 'function') return false;
  state.base = base;
  state.ctx.needs = {
    list: () => base.list(), add: line => base.add(line), act: (id, button, words) => act(state, id, button, words),
    resolveFor: (orb, ev) => base.resolveFor(orb, ev), on: fn => base.on(fn), get problem() { return base.problem; },
  };
  return true;
}

// ---------- start ----------

/**
 * Starts the Join part: the look for Covort repos 30 s after start, every 10 minutes and at once when the person or
 * the workspaces change, and Join and Dismiss on their Needs you lines. In the self-check it does nothing.
 * @param {object} ctx the shell context
 * @param {{env?: Function, run?: Function, ghFile?: string, setTimeout?: Function, clearTimeout?: Function}} [deps]
 *   stand-ins for tests: the environment gh runs with, gh's runner, its full path, and the timer
 * @returns {{look: () => Promise<object>, joined: () => Promise<object>, stop: () => void}}
 */
function start(ctx, deps = {}) {
  if (!isObj(ctx)) throw new Error('The Join part needs the shell context.');
  const d = { env: () => process.env, run: undefined, ghFile: '', setTimeout, clearTimeout, ...(isObj(deps) ? deps : {}) };
  const state = { ctx, d, base: null, dismissed: new Set(), joining: new Set(), asked: new Set(), login: '', cands: new Map(), wsCache: new Map(), queue: Promise.resolve(),
    last: Promise.resolve(null), looking: null, again: false, timer: null, stopped: false };
  const idle = { look: async () => ({ ok: false, why: join.SAY.smoke }), joined: async () => null, stop: () => {} };
  if (ctx.SMOKE || !wrapNeeds(state)) return idle;
  for (const l of linesWith(state, join.DEDUPE.joining)) removeOne(state, l.dedupe);   // left by a Covort that quit mid-Join
  const reads = () => JSON.stringify([cfg(state).person, cfg(state).workspaces]);
  let seen = reads();
  ctx.bus.on('config', () => { const now = reads(); if (now !== seen) { seen = now; look(state); } });
  const stop = () => { state.stopped = true; if (state.timer) d.clearTimeout(state.timer); state.timer = null; };
  ctx.bus.on('quit', stop);
  schedule(state, FIRST_MS);
  return { look: () => look(state), joined: () => state.last, stop };
}

module.exports = { start };
