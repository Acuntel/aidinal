'use strict';
// Create, Invite and Join end to end, on two computers that share one temp bare repo: Sam's Covort (the workspace
// part, the workspace context part and the team part) presses Create, which makes the private repo with a stand-in
// gh, seeds it with the team's Claude Code files, connects it and moves Sam's waiting context file in; then Invite,
// whose grants the stand-in gh records. Brady's Covort (the workspace part, the context part and the Join part) shows
// the Join line, and Join accepts, sets the config and connects. Then each computer reads the other's mailbox status
// and the workspace context. Both computers name the repo by its github.com address as the app does; git reads a temp
// settings file that points that address at the temp bare repo, and may use no protocol but local files, so nothing
// goes on the network. The real gh never runs; logins and orgs are made up (sam-dev, brady-dev, example-org).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('./fixtures/git-sync/repos.js');
const { fakeGh, GH_FILE, SCOPES } = require('./fixtures/github/fake-gh.js');
const { fakeCtx } = require('../test-support/fake-ctx.js');
const configLib = require('../lib/config.js');
const gitSync = require('../lib/git-sync.js');
const guide = require('../lib/join-guide.js');
const statusPart = require('../parts/20-status.js');
const syncPart = require('../parts/40-sync.js');
const contextPart = require('../parts/42-workspace-context.js');
const teamPart = require('../parts/44-workspace-team.js');
const joinPart = require('../parts/46-workspace-join.js');

const SLOW = { timeout: 300000 };
const ORG = 'example-org';
const COVORT = `${ORG}/restomo-covort`;
const CODE = `${ORG}/restomo`;
const K = 'workspace.restomo';
const COMMIT = 'c0ffee'.padEnd(40, '0');
const MINUTE = 60 * 1000;
const PEOPLE = Object.freeze({ sam: { id: 'sam', name: 'Sam', color: '#8ccbff' }, brady: { id: 'brady', name: 'Brady', color: '#e3a6ff' } });
const INVITES = '?per_page=100';

const stops = [];
test.after(() => { for (const stop of stops) stop(); });

/**
 * git's settings for both computers: the github.com address of the Covort repo read as the temp bare repo, and no
 * protocol but local files, so a fetch that missed the rewrite fails at once instead of reaching GitHub.
 */
function gitEnvFor(origin) {
  const file = path.join(R.tempDir('e2e-gitconfig'), 'gitconfig');
  const local = origin.replace(/\\/g, '/');
  fs.writeFileSync(file, `[url "${local}"]\n\tinsteadOf = https://github.com/${COVORT}.git\n`);
  return Object.freeze({ ...R.ENV, GIT_CONFIG_GLOBAL: file, GIT_ALLOW_PROTOCOL: 'file' });
}

/** One computer: a fake ctx with the status, workspace and context parts, and its clock a box can move. */
function computer(me, { env, workspaces }) {
  const box = { skew: 0 };
  let ctx = null;
  const setConfig = next => {
    const checked = configLib.validate(next);
    if (checked.problems.length) throw new Error(checked.problems[0]);
    ctx.config = checked.config;
    ctx.bus.emit('config', ctx.config);
    return ctx.config;
  };
  const config = { ...configLib.validate({}).config, person: { ...PEOPLE[me] }, computer: `${me}pc0a1b`, space: 'restomo', workspaces };
  ctx = fakeCtx({ dataDir: R.tempDir(`e2e-${me}`), config, setConfig });
  statusPart.start(ctx);
  const sync = syncPart.start(ctx, { env: () => env, now: () => Date.now() + box.skew, setTimeout: () => null, clearTimeout: () => {}, makeGit: opts => gitSync.makeGit({ ...opts }) });
  contextPart.start(ctx);
  stops.push(() => ctx.bus.emit('quit'));
  return { ctx, box, sync, me };
}

/** GitHub as sam-dev sees it: Restomo's Covort repo missing until Create makes it, and brady-dev with no access yet. */
function samGithub(origin) {
  const ok = body => ({ status: 200, body });
  const repo = { full_name: COVORT, private: true, permissions: { admin: true, push: true }, owner: { type: 'Organization', login: ORG } };
  return {
    'GET user': { status: 200, headers: SCOPES, body: { login: 'sam-dev', name: 'Sam' } },
    [`GET repos/${COVORT}`]: [{ status: 404, body: { message: 'Not Found' } }, ok(repo)],
    [`GET users/${ORG}`]: ok({ login: ORG, type: 'Organization' }),
    [`POST orgs/${ORG}/repos`]: { status: 201, body: repo },
    [`GET orgs/${ORG}`]: ok({ login: ORG, default_repository_permission: 'none' }),
    [`GET repos/${COVORT}/contents/workspace.json?ref=main`]: () => {
      const text = R.showFile(origin, 'main', 'workspace.json');
      return text === null ? { status: 404, body: { message: 'Not Found' } } : { status: 200, body: text };
    },
    [`GET repos/${COVORT}/collaborators/brady-dev`]: { status: 404, body: {} }, [`GET repos/${COVORT}/invitations${INVITES}`]: ok([]),
    [`PUT repos/${COVORT}/collaborators/brady-dev`]: { status: 201, body: { id: 7 } },
    [`GET repos/${CODE}`]: ok({ ...repo, full_name: CODE }),
    [`GET repos/${CODE}/collaborators/brady-dev`]: { status: 404, body: {} }, [`GET repos/${CODE}/invitations${INVITES}`]: ok([]),
    [`PUT repos/${CODE}/collaborators/brady-dev`]: { status: 201, body: { id: 8 } },
  };
}

/** GitHub as brady-dev sees it once Sam has invited him: the two invitations Sam's Invite sent, and the seeded repo. */
function bradyGithub(origin) {
  const invitation = (id, full) => ({ id, repository: { full_name: full }, inviter: { login: 'sam-dev', name: 'Sam' } });
  return {
    'GET user': { status: 200, headers: SCOPES, body: { login: 'brady-dev', name: 'Brady' } },
    'GET user/repository_invitations?per_page=100': { status: 200, body: [invitation(7, COVORT), invitation(8, CODE)] },
    'GET user/repos?affiliation=collaborator,organization_member&per_page=100&page=1': { status: 200, body: [] },
    'PATCH user/repository_invitations/7': { status: 204 },
    'PATCH user/repository_invitations/8': { status: 204 },
    [`GET repos/${COVORT}`]: { status: 200, body: { full_name: COVORT, private: true, owner: { type: 'Organization', login: ORG }, permissions: { admin: false, push: true } } },
    [`GET repos/${COVORT}/contents/workspace.json?ref=main`]: () => {
      const text = R.showFile(origin, 'main', 'workspace.json');
      return text === null ? { status: 404, body: { message: 'Not Found' } } : { status: 200, headers: { 'Content-Type': 'application/vnd.github.raw; charset=utf-8' }, body: text };
    },
  };
}

function kitFolder() {
  const kit = R.tempDir('e2e-kit');
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(kit, rel)), { recursive: true }); fs.writeFileSync(path.join(kit, rel), text); };
  put('agents/planner.md', '# Planner\n');
  put('skills/tdd/SKILL.md', '# TDD\n');
  put('rules/ecc/common/testing.md', '# Testing\n');
  put('hooks/stop.js', 'process.exit(0)\n');
  return kit;
}

const rowsOf = t => t.ctx.settings.sections().find(s => s.id === 'workspace').rows;
const row = (t, key) => rowsOf(t).find(r => r.key === key);
const press = (t, key, value = true) => t.ctx.settings.set(key, value);
const wc = t => t.ctx.workspaceContext;
/** A sync, then one a minute later, as each computer's timer would run them: the mailbox, then main as well. */
async function syncs(...sides) {
  for (const t of sides) {
    await t.sync.tick();
    t.box.skew += 2 * MINUTE;
    await t.sync.tick();
  }
}
async function until(check, what, ms = 30000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Waited ${ms} ms for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

test('Sam creates and invites, Brady joins from Needs you, and each computer reads the other\'s status and the workspace context', SLOW, async () => {
  const origin = R.bareOrigin();
  const env = gitEnvFor(origin);

  // Sam's computer: the code repos typed and a know-how file waiting before the private repo exists.
  const sam = computer('sam', { env, workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true, repos: [CODE], teamKit: kitFolder() }] });
  const samCalls = [];
  teamPart.start(sam.ctx, {
    findGh: () => GH_FILE, run: fakeGh(samGithub(origin), { calls: samCalls }), env: () => env, now: Date.now, sleep: async () => {}, copy: () => {},
    source: async () => ({ branch: 'main', commit: COMMIT }),
  });
  const waiting = await wc(sam).add('restomo', { title: 'How we build Restomo', text: 'We ship small pieces every day.' });
  assert.deepEqual([waiting.ok, waiting.pending], [true, true], waiting.why);

  // Create: the repo is made, seeded with workspace.json and the team set, connected, and the waiting file moves in.
  await press(sam, `${K}.create`);
  assert.equal(sam.ctx.config.workspaces[0].remote, `github.com/${COVORT}`, 'Sam\'s computer names the repo as GitHub does');
  const seeded = JSON.parse(R.showFile(origin, 'main', 'workspace.json'));
  assert.deepEqual(seeded.members.map(m => [m.id, m.github]), [['sam', 'sam-dev']]);
  assert.deepEqual(seeded.projects.map(p => p.remotes[0]), [`github.com/${CODE}`]);
  for (const rel of ['README.md', 'JOIN.md', 'claude/agents/planner.md', 'claude/skills/tdd/SKILL.md', 'claude/rules/ecc/common/testing.md']) {
    assert.notEqual(R.showFile(origin, 'main', rel), null, `${rel} is on main`);
  }
  assert.equal(R.showFile(origin, 'main', 'claude/hooks/stop.js'), null, 'never a hook');
  assert.ok(sam.ctx.mail.mainCopy('restomo'), 'Sam is connected');
  await syncs(sam);
  await until(() => R.showFile(origin, 'main', 'people/sam/workspace-context/how-we-build-restomo.md') !== null, 'Sam\'s know-how file on main');

  // Invite: the stand-in gh records the grants on the Covort repo and the code repo, and the line to send is shown.
  await press(sam, `${K}.inviteWho`, 'brady-dev');
  await press(sam, `${K}.invite`);
  const granted = samCalls.filter(c => c.req.method === 'PUT').map(c => [c.req.route, c.req.fields.permission]);
  assert.deepEqual(granted, [[`repos/${COVORT}/collaborators/brady-dev`, 'push'], [`repos/${CODE}/collaborators/brady-dev`, 'push']]);
  assert.deepEqual(JSON.parse(R.showFile(origin, 'main', 'workspace.json')).invites.map(i => [i.github, i.by, i.granted]), [['brady-dev', 'sam', [COVORT, CODE]]]);
  const line = row(sam, `${K}.joinPrompt`).value;
  assert.equal(line, guide.promptFor(COVORT, { branch: 'main', commit: COMMIT, login: 'sam-dev', name: 'Restomo' }));
  assert.match(line, new RegExp(`repos/Acuntel/aidinal/contents/docs/JOIN\\.md\\?ref=${COMMIT}"`), 'Covort\'s own guide at Sam\'s commit');
  assert.doesNotMatch(line, /restomo-covort\/contents\/JOIN\.md/, 'never the workspace repo\'s JOIN.md');

  // Brady's computer, after the line ran there: the Join line in Needs you, and Join.
  const brady = computer('brady', { env, workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }] });
  const bradyCalls = [];
  const join = joinPart.start(brady.ctx, { run: fakeGh(bradyGithub(origin), { calls: bradyCalls }), ghFile: GH_FILE, env: () => ({ PATH: '' }), setTimeout: () => ({ unref() {} }), clearTimeout: () => {} });
  const kept = await wc(brady).add('restomo', { title: 'Brady private', text: 'My own Restomo notes.' });
  assert.equal(kept.pending, true, 'a file Brady kept for Restomo before he was invited');
  await join.look();
  const joinLine = () => brady.ctx.needs.list().find(l => l.dedupe === `join|${COVORT}`);
  assert.equal(joinLine().text, 'GitHub user sam-dev invited you to Restomo in example-org.');
  assert.equal(brady.ctx.needs.act(joinLine().id, 'join').did, 'asking', 'Brady works with nothing in example-org yet, so Join asks first');
  assert.equal(joinLine().text, 'Join Restomo in example-org? None of your workspaces or code repos are there yet.');
  const pressed = brady.ctx.needs.act(joinLine().id, 'join');
  assert.deepEqual([pressed.ok, pressed.did], [true, 'joining'], 'the press answers at once');
  await join.joined();
  assert.deepEqual(bradyCalls.filter(c => c.req.method === 'PATCH').map(c => c.req.route), ['user/repository_invitations/7', 'user/repository_invitations/8']);
  assert.equal(brady.ctx.config.workspaces[0].remote, `github.com/${COVORT}`);
  assert.ok(brady.ctx.mail.mainCopy('restomo'), 'Brady is connected');
  assert.ok(brady.ctx.needs.list().some(l => l.text === 'You joined Restomo. Covort syncs it now, and Restomo orbs get its context.'));
  assert.deepEqual(JSON.parse(R.showFile(origin, 'main', 'workspace.json')).members.map(m => [m.id, m.github]), [['sam', 'sam-dev'], ['brady', 'brady-dev']]);
  assert.equal(brady.ctx.config.workspaces[0].joined, `github.com/${COVORT}`);
  assert.deepEqual(JSON.parse(R.showFile(origin, 'main', 'workspace.json')).ownerRules, { brady: 'ask' }, 'Brady\'s own ship rule is ask once he joins');
  assert.equal(row(brady, `${K}.mine`).value, 'ask', 'and he sees it, under the checks gate, to change it');
  assert.match(brady.ctx.needs.list().find(l => l.text.startsWith('You joined Restomo.')).detail, /^It lists no checks\. Your Restomo orbs ask you before anything ships/);

  // Brady adds his own know-how; then each computer syncs and reads the other.
  const his = await wc(brady).add('restomo', { title: 'Field checks', text: 'Photos before and after every room.' });
  assert.equal(his.ok, true, his.why);
  await syncs(brady, sam, brady, sam);
  const samSees = sam.ctx.mail.peers('restomo');
  const bradySees = brady.ctx.mail.peers('restomo');
  assert.deepEqual(samSees.map(p => [p.person, p.name, p.computer, p.online]), [['brady', 'Brady', 'bradypc0a1b', true]], 'Sam reads Brady\'s mailbox status');
  assert.deepEqual(bradySees.map(p => [p.person, p.name, p.computer, p.online]), [['sam', 'Sam', 'sampc0a1b', true]], 'Brady reads Sam\'s mailbox status');
  await until(() => wc(brady).list('restomo').length === 3 && wc(sam).list('restomo').length === 2, 'both know-how files on both computers');
  assert.equal(R.showFile(origin, 'main', 'people/brady/workspace-context/brady-private.md'), null, 'Join never moved Brady\'s waiting file into Sam\'s repo');
  assert.deepEqual(wc(brady).list('restomo').filter(f => f.pending).map(f => f.title), ['Brady private'], 'it stays on Brady\'s computer');
  for (const t of [sam, brady]) {
    assert.deepEqual(wc(t).list('restomo').filter(f => !f.pending).map(f => f.title).sort(), ['Field checks', 'How we build Restomo'], `${t.me} reads the workspace context`);
    assert.match(wc(t).section('restomo'), /We ship small pieces every day\.[\s\S]*Photos before and after every room\.|Photos before and after every room\.[\s\S]*We ship small pieces every day\./);
  }
});
