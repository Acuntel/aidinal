'use strict';
// Teammates' orbs in the running app (parts/36-viewer.js over parts/40-sync.js), never shown. A temp bare repo named by
// AIDINAL_SYNC_TEST_REPO is a made-up workspace's private repo: its main holds workspace.json, whose members are this
// computer's person and a made-up teammate, Lee, and its mailbox branch holds Lee's public status with one orb and Lee's
// suggestion to an orb of this person's. Once the workspace syncs, Lee's orb opens as a small viewer window whose page
// gets only the public view, and clicking it opens its card. The card's Suggest writes a message in mailbox/<me>/out,
// which the sync pushes, and Lee's suggestion becomes a Needs line, answered No here, which types nothing. Git reads no
// settings of this computer's. Nothing is started or typed, so the step is the same with --no-prompt and the real
// Claude Code. The settings, the environment and the temp folders are put back as they were.
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('./20-status.js');
const gitSync = require('../../lib/git-sync.js');
const mailbox = require('../../lib/mailbox.js');
const statusLib = require('../../lib/status.js');
const suggest = require('../../lib/suggest.js');
const workspace = require('../../lib/workspace.js');

const MODEL = 'sonnet';
const WS = 'shop';                                       // a made-up workspace
const LEE = Object.freeze({ id: 'lee', name: 'Lee', color: '#e3a6ff' });
const LEE_PC = 'leepc5e1a';
const LEE_ORB = 'leepc5e1a_mb2k1y0a_7d3e';
const LEE_SAYS = 'Lead with the money collected this week.';
const I_SAY = 'Use the short job names in the table.';
const SYNC_MS = 150000;
const LOAD_MS = 45000;
const SETTLE_MS = 1500;                                  // for a sync round still running when the step ends
const REMOVE_MS = 5000;                                  // a git the sync started may hold the temp repo a little longer
const QUIET_AFTER_MS = 20000;                            // for the PC to settle after the git work (see putBack)
const PUBLIC = new Set([...statusLib.PUBLIC_KEYS, 'satellites', 'more']);

const call = (h, win, name, payload) => h.js(win, `window.aidinal.call(${JSON.stringify(name)}${payload === undefined ? '' : `, ${JSON.stringify(payload)}`})`);
const urlOf = w => { try { return w.webContents.getURL(); } catch { return ''; } };
const asOf = w => { try { return new URL(urlOf(w)).searchParams.get('as') || ''; } catch { return ''; } };
const viewers = (h, as) => h.windows().filter(w => !w.isDestroyed() && h.ctx.kindOf(w) === 'viewer' && asOf(w) === as);

// ---------- the made-up private repo ----------

/** The temp folders: the bare repo, an empty git settings file and an empty hooks folder, all under one. */
function makePlace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-peer-'));
  const place = { root, origin: path.join(root, 'origin.git'), gitconfig: path.join(root, 'gitconfig'), hooks: path.join(root, 'no-hooks') };
  fs.writeFileSync(place.gitconfig, '');
  fs.mkdirSync(place.hooks);
  return place;
}

// What git reads in the step and in the app while it runs: no system settings, and an empty file for the person's own.
const quietGit = place => ({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: place.gitconfig });

/** git by its full path with the quiet settings; gives what it printed, or throws a sentence. */
function gitIn(place) {
  const run = gitSync.makeGit({ env: { ...process.env, ...quietGit(place) }, hooksDir: place.hooks });
  return async (cwd, ...args) => {
    const r = await run(args, { cwd });
    if (r.noGit) throw new Error('The step needs git on PATH.');
    if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${String(r.stderr).trim()}`);
    return r.stdout;
  };
}

/** Commits files on a branch of the bare repo from a folder of its own, as Lee's computer would. */
async function seed(git, place, branch, files) {
  const dir = fs.mkdtempSync(path.join(place.root, 'seed-'));
  await git(dir, 'init', '-q');
  await git(dir, 'symbolic-ref', 'HEAD', `refs/heads/${branch}`);
  for (const [rel, body] of Object.entries(files)) {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(body, null, 2));
  }
  await git(dir, 'add', '--', ...Object.keys(files));
  await git(dir, '-c', `user.name=${LEE.name}`, '-c', 'user.email=lee@example.com', 'commit', '-q', '-m', 'Seed');
  await git(dir, 'push', '-q', place.origin, `HEAD:refs/heads/${branch}`);
}

/** workspace.json for the made-up workspace: this computer's person and Lee. */
function workspaceJson(person) {
  const me = { id: person.id, name: person.name || 'Me', color: /^#[0-9a-f]{6}$/i.test(String(person.color)) ? person.color : '#8ccbff' };
  const raw = { v: 1, id: WS, name: 'Shop', members: [me, { ...LEE }], shipping: { gate: 'ask' }, ownerRules: {}, projects: [], sync: { branch: 'mailbox' },
    inject: { maxChars: 1500 }, updatedBy: '', updatedAt: 0 };
  const checked = workspace.validate(raw);
  if (!checked.ok) throw new Error(`The made-up workspace.json is not valid: ${checked.problems.join(' ')}`);
  return raw;
}

/** Lee's mailbox folder: a fresh status with one working orb, and a suggestion to an orb of mine. */
function leeFiles(me, myOrb, now) {
  const orb = mailbox.cleanOrb({ v: 2, id: LEE_ORB, name: 'Owner report', owner: LEE.id, computer: LEE_PC, model: { id: 'opus', name: 'Opus' }, workspace: WS,
    state: 'working', step: { n: 3, of: 5 }, doing: 'Writing the Monday summary', done: ['Pulled last week\'s jobs and payments.'], minutes: 14, at: now });
  if (!orb) throw new Error('The made-up orb of Lee\'s is not one the mailbox takes.');
  const made = suggest.makeSuggestion({ from: LEE.id, to: me, orb: myOrb, orbName: 'Estimates', text: LEE_SAYS, now });
  if (!made.ok) throw new Error(`Lee's made-up suggestion is not valid: ${made.why}`);
  const status = { v: 1, person: LEE.id, computer: LEE_PC, seq: 1, at: now, beat: now, main: { doing: 'Reading the report' }, orbs: [orb] };
  return { msg: made.msg, files: { [`mailbox/${LEE.id}/status.json`]: status, [`mailbox/${LEE.id}/out/${made.msg.id}.json`]: made.msg } };
}

/** The repo paths on the bare repo's mailbox branch, or none while it has no such branch. */
async function pushed(git, place) {
  try { return (await git(place.origin, 'ls-tree', '-r', '--name-only', 'refs/heads/mailbox')).split('\n').filter(Boolean); } catch { return []; }
}

async function pushedText(git, place, rel) {
  try { return await git(place.origin, 'show', `refs/heads/mailbox:${rel}`); } catch { return ''; }
}

// ---------- the step ----------

function setEnv(changes) {
  const before = Object.fromEntries(Object.keys(changes).map(k => [k, process.env[k]]));
  Object.entries(changes).forEach(([k, v]) => { process.env[k] = v; });
  return () => Object.entries(before).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; });
}

/** Lee's orb as a small viewer window, hidden, whose page shows only the public view. */
async function peerWindow(h) {
  const win = await h.until(() => viewers(h, 'peer')[0], { timeout: SYNC_MS, what: "Lee's orb to open as a viewer window" });
  h.assert(!win.isVisible(), "The window of Lee's orb is on screen.");
  await h.until(() => h.js(win, "typeof window.__viewer === 'object' && Boolean(window.__viewer.state().orb)").catch(() => false), { timeout: LOAD_MS, what: "the page of Lee's orb to load" });
  const p = await call(h, win, 'peer.state');
  h.assert(p && p.as === 'peer' && p.person && p.person.id === LEE.id && p.person.name === LEE.name && p.orb && p.orb.id === LEE_ORB, `peer.state answered ${JSON.stringify(p)}.`);
  const extra = Object.keys(p.orb).filter(k => !PUBLIC.has(k));
  h.assert(!extra.length, `The page of Lee's orb got keys that are not public: ${extra.join(', ')}.`);
  return { win, keys: Object.keys(p.orb).length };
}

/** A click on Lee's orb opens its card, hidden; its Suggest sends my words and says what Lee sees. */
async function suggestFromCard(h, peer) {
  const before = new Set(h.windows());
  await h.js(peer, "document.querySelector('#blob').click(); true");
  const card = await h.until(() => h.windows().find(w => !before.has(w) && !w.isDestroyed() && asOf(w) === 'card'), { what: "the card of Lee's orb" });
  h.assert(!card.isVisible(), "The card of Lee's orb is on screen.");
  const button = sel => `(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (b) b.click(); return Boolean(b); })()`;
  await h.until(() => h.js(card, button('[data-act="suggest"]')).catch(() => false), { timeout: LOAD_MS, what: "the card's Suggest" });
  const typed = `(() => { const w = document.querySelector('#words'); if (!w) return false; w.value = ${JSON.stringify(I_SAY)}; document.querySelector('[data-act="send"]').click(); return true; })()`;
  await h.until(() => h.js(card, typed).catch(() => false), { what: "the card's suggestion box" });
  const shown = await h.until(() => h.js(card, "(() => { const s = window.__viewer.state().suggest; return s && (s.said || s.why) ? s : null; })()").catch(() => null), { timeout: SYNC_MS, what: 'the card to say what Suggest did' });
  h.assert(/^Lee sees it as From .+ and says yes or no\. Nothing changes in the orb until then\.$/.test(shown.said || ''), `After Send the card shows ${JSON.stringify(shown)}.`);
  return shown.said;
}

function myMessage(h, me) {
  const dir = path.join(h.ctx.dataDir, 'workspaces', WS, 'repo', 'mailbox', me, 'out');
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')); } catch { return null; }
  const read = n => { try { return JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch { return null; } };
  return names.map(read).find(m => m && m.kind === 'suggestion' && m.to === LEE.id && m.orb === LEE_ORB && m.text === I_SAY) || null;
}

/** Lee's suggestion as a Needs line on my orb; No takes it away and types nothing. */
async function answerLee(h, rec, msg) {
  const line = await h.until(() => h.ctx.needs.list().find(l => l.kind === 'suggestion' && l.dedupe === `suggestion|${msg.id}`), { timeout: SYNC_MS, what: "Lee's suggestion to become a Needs line" });
  h.assert(line.orb === rec.orbId && line.text === LEE_SAYS && line.data && line.data.space === WS, `Lee's suggestion became ${JSON.stringify(line)}.`);
  const answered = h.ctx.needs.act(line.id, 'no');
  h.assert(answered && answered.ok, `No on the suggestion answered ${JSON.stringify(answered)}.`);
  h.assert(!h.ctx.needs.list().some(l => l.id === line.id), 'The suggestion line stayed after No.');
  h.assert(!rec.term && Array.isArray(rec.queued) && !rec.queued.length, 'No typed or queued words in the orb.');
  return line;
}

async function steps(h, place, git, state) {
  const { ctx } = h;
  const me = ctx.config.person.id;
  h.assert(mailbox.PERSON.test(me) && me !== LEE.id, `This computer's person id is ${JSON.stringify(me)}, which the step cannot use beside Lee.`);
  await git(place.root, 'init', '-q', '--bare', place.origin);
  await git(place.origin, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  await seed(git, place, 'main', { 'workspace.json': workspaceJson(ctx.config.person) });
  ctx.setConfig({ ...state.config, space: WS, workspaces: [{ id: WS, remote: '', branch: 'mailbox', show: 'everyone', sync: true }] });
  state.rec = ctx.openOrb(MODEL, { quiet: true });
  const lee = leeFiles(me, state.rec.orbId, Date.now());
  await seed(git, place, 'mailbox', lee.files);
  state.undoEnv = setEnv({ ...quietGit(place), AIDINAL_SYNC_TEST_REPO: place.origin });
  ctx.setConfig(ctx.config);                             // the sync looks now, with the test repo named
  const peer = await peerWindow(h);
  const said = await suggestFromCard(h, peer.win);
  const msg = await h.until(() => myMessage(h, me), { what: 'my suggestion in mailbox/<me>/out' });
  const rel = `mailbox/${me}/out/${msg.id}.json`;
  await h.until(async () => (await pushed(git, place)).includes(rel), { timeout: SYNC_MS, every: 500, what: 'the sync to push my suggestion' });
  const line = await answerLee(h, state.rec, lee.msg);
  await h.until(async () => (await pushedText(git, place, `mailbox/${me}/acks.json`)).includes(lee.msg.id), { timeout: SYNC_MS, every: 500, what: 'the sync to push the answer No' });
  h.note(`Lee's orb opened as a hidden viewer whose page got ${peer.keys} public keys; its card's Suggest wrote ${rel}, which the sync pushed, and said: ${said} Lee's suggestion became the line "${line.text}"; No took it away, typed nothing, and its answer was pushed.`);
}

/** Puts back the environment first, so no sync reaches the test repo again, then the settings, the orb and the folders. */
async function putBack(h, place, state) {
  if (state.undoEnv) state.undoEnv();
  try { h.ctx.setConfig(state.config); } catch (e) { h.note(`The settings could not be put back: ${e.message}`); }
  await h.wait(SETTLE_MS);
  if (state.rec) await S.closeOrb(h, state.rec);
  await h.until(() => !viewers(h, 'peer').length && !viewers(h, 'card').length, { what: "Lee's windows to close once the workspace is gone" });
  // The app can hold the temp repo's folder until it quits; the run's own temp folder, which holds it, goes then.
  const removed = () => { try { fs.rmSync(place.root, { recursive: true, force: true }); return true; } catch { return false; } };
  try { await h.until(removed, { timeout: REMOVE_MS, every: 500, what: 'the temp repo to be removed' }); } catch {
    h.note('The app still held the temp repo, so it goes with the run\'s own temp folder when the app quits.');
  }
  // The git work above leaves hundreds of new files that keep a busy PC working for a while, and the next steps open
  // new hidden windows, whose pages run at background priority: started at once, the next step's settings page often
  // drew nothing for 45 s, while the app itself sat idle; after this pause it drew in seconds.
  await h.wait(QUIET_AFTER_MS);
}

module.exports = {
  timeout: 420000,
  async run(h) {
    const place = makePlace();
    const state = { config: h.ctx.config, rec: null, undoEnv: null };
    try {
      await steps(h, place, gitIn(place), state);
    } finally {
      await putBack(h, place, state);
    }
  },
};
