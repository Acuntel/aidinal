'use strict';
// parts/46-workspace-join.js on a fake ctx with a real Needs you list in a temp folder, a stand-in GitHub CLI
// (test/fixtures/github/fake-gh.js) and a stand-in ctx.mail: a pending invitation and a repo reached with no invitation
// each make one Join line, a connected or public repo none; Join accepts, sets the config, connects, accepts the code
// repos' invitations and adds the member once, and runs once when pressed twice; each refusal says why and changes
// nothing; Dismiss hides a line until Covort starts again; the self-check never calls GitHub; and a paired device's
// press of Join is refused by the phone listener. Logins and orgs are made up; nothing goes on the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { fakeCtx } = require('../test-support/fake-ctx.js');
const configLib = require('../lib/config.js');
const needsLib = require('../lib/needs.js');
const hubChat = require('../lib/hub-chat.js');
const workspace = require('../lib/workspace.js');
const { fakeGh, GH_FILE, SCOPES } = require('./fixtures/github/fake-gh.js');
const { phoneCtx, startServer, pairPhone, ask } = require('./fixtures/phone/stand-ins');
const joinPart = require('../parts/46-workspace-join.js');

const REPO = 'example-org/restomo-covort';
const REPOS_ROUTE = 'GET user/repos?affiliation=collaborator,organization_member&per_page=100&page=1';
const INVITES_ROUTE = 'GET user/repository_invitations?per_page=100';
const WS_ROUTE = `GET repos/${REPO}/contents/workspace.json?ref=main`;
const PAT = Object.freeze({ id: 'pat', name: 'Pat', color: '#e3a6ff' });
const JOINED = 'You joined Restomo. Covort syncs it now, and Restomo orbs get its context.';
const CHECKS_NOTE = 'Its checks are npm test. Your Restomo orbs ask you before anything ships until you change Your own rule in Settings > Workspace.';
const INVITED = 'GitHub user sam-dev invited you to Restomo in example-org.';

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
function tempDir(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-wsj-${name}-`));
  temps.push(dir);
  return dir;
}

/** Restomo's workspace.json as sam-dev's Create seeded it, with pat-dev invited. */
const wsOf = (over = {}) => ({
  v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'sam', name: 'Sam', color: '#8ccbff', github: 'sam-dev' }], shipping: { gate: 'checks' },
  projects: [{ id: 'restomo', remotes: ['github.com/example-org/restomo'], checks: ['npm test'], selfChecking: [] }], sync: { branch: 'mailbox' }, inject: { maxChars: 1500 },
  invites: [{ github: 'pat-dev', by: 'sam', at: 1, granted: [REPO, 'example-org/restomo'] }], updatedBy: 'sam', updatedAt: 1, ...over,
});
const raw = body => ({ status: 200, headers: { 'Content-Type': 'application/vnd.github.raw; charset=utf-8' }, body: JSON.stringify(body) });

/** GitHub as pat-dev sees it: invited to Restomo's Covort repo and its code repo, reaching nothing else yet. */
function github(over = {}) {
  return {
    'GET user': { status: 200, headers: SCOPES, body: { login: 'pat-dev', name: 'Pat' } },
    [INVITES_ROUTE]: { status: 200, body: [
      { id: 7, repository: { full_name: REPO }, inviter: { login: 'sam-dev', name: 'Sam' } },
      { id: 8, repository: { full_name: 'example-org/restomo' }, inviter: { login: 'sam-dev', name: 'Sam' } },
      { id: 9, repository: { full_name: 'example-org/payroll' }, inviter: { login: 'sam-dev', name: 'Sam' } },
    ] },
    [REPOS_ROUTE]: { status: 200, body: [] },
    'PATCH user/repository_invitations/7': { status: 204 },
    'PATCH user/repository_invitations/8': { status: 204 },
    [`GET repos/${REPO}`]: { status: 200, body: { full_name: REPO, private: true, owner: { type: 'Organization' }, permissions: { admin: false, push: true } } },
    [WS_ROUTE]: raw(wsOf()),
    ...over,
  };
}

/** The part on a fake ctx. box.ws is the workspace.json ctx.mail.change edits; box.connected the ids connected. */
// By default this computer already works with example-org (a code repo of it typed in Restomo), so Join goes at once.
function setup({ gh = github(), workspaces = [{ id: 'restomo', remote: '', repos: ['example-org/restomo'] }], person = PAT, mail, smoke = false, lines = [] } = {}) {
  const dataDir = tempDir('data');
  const calls = [];
  const box = { ws: wsOf(), connected: [], changes: 0, connectGate: null };
  let ctx = null;
  const setConfig = next => {
    const checked = configLib.validate(next);
    if (checked.problems.length) throw new Error(checked.problems[0]);
    ctx.config = checked.config;
    ctx.bus.emit('config', ctx.config);
    return ctx.config;
  };
  const stub = {
    connect: async id => { if (box.connectGate) await box.connectGate; if (box.connectFails) throw new Error(box.connectFails); box.connected.push(id); },
    change: async (id, edit) => {
      box.changes += 1;
      const v = workspace.validate(edit(structuredClone(box.ws)));
      if (!v.ok) throw new Error(v.problems[0]);
      box.ws = v.workspace;
    },
  };
  const store = needsLib.createStore({ file: path.join(dataDir, 'needs.json') });
  for (const l of lines) store.add(l);
  ctx = fakeCtx({ dataDir, config: configLib.validate({ person: { ...person }, workspaces }).config, setConfig, needs: store, mail: mail === undefined ? stub : mail, SMOKE: smoke });
  const timers = [];
  const handle = joinPart.start(ctx, { run: fakeGh(gh, { calls }), ghFile: GH_FILE, env: () => ({ PATH: '' }), setTimeout: (fn, ms) => { timers.push(ms); return { unref() {} }; }, clearTimeout: () => {} });
  return { ctx, handle, calls, box, timers, store };
}

const routes = s => s.calls.map(c => `${c.req.method} ${c.req.route}`);
const joinLines = s => s.ctx.needs.list().filter(l => l.dedupe.startsWith('join|'));
const texts = s => s.ctx.needs.list().map(l => l.text);
const press = (s, line, button = 'join') => s.ctx.needs.act(line.id, button);

test('a pending invitation and a reachable repo with no invitation each make one Join line; connected and public repos none', async () => {
  const field = { v: 1, id: 'field', name: 'Field Ops', members: [{ id: 'lee', name: 'Lee', color: '#c2efd0', github: 'lee-dev' }], invites: [{ github: 'pat-dev', by: 'lee', at: 1, granted: [] }] };
  const s = setup({
    workspaces: [{ id: 'restomo', remote: '' }, { id: 'ops', remote: 'https://github.com/Example-Org/Ops-Covort.git' }],
    gh: github({
      [REPOS_ROUTE]: { status: 200, body: [
        { full_name: 'other-org/field-covort', private: true, permissions: { push: true } }, { full_name: 'example-org/ops-covort', private: true },
        { full_name: 'example-org/open-covort', private: false }, { full_name: 'example-org/restomo', private: true },
      ] },
      'GET repos/other-org/field-covort/contents/workspace.json?ref=main': raw(field),
    }),
  });
  assert.deepEqual(s.timers, [30000], 'the first look is 30 s after start');
  const r = await s.handle.look();
  assert.deepEqual(r, { ok: true, lines: 2 });
  const lines = joinLines(s);
  assert.deepEqual(lines.map(l => [l.text, l.buttons, l.data.repo]), [
    [INVITED, ['join', 'dismiss'], REPO],
    ['Lee invited you to Field Ops in other-org.', ['join', 'dismiss'], 'other-org/field-covort'],
  ]);
  assert.match(lines[0].detail, /^Join connects this computer to example-org\/restomo-covort, the private Covort repo of Restomo, and accepts the invitations to its code repos in example-org\. Its rules, checks and ship gate steer your Restomo orbs/);
  assert.match(lines[0].detail, /Press it only if you know who invited you and expected a workspace in example-org\.$/);
  assert.deepEqual(hubChat.lineView(lines[0]).buttons, [{ id: 'join', label: 'Join', words: false }, { id: 'dismiss', label: 'Dismiss', words: false }]);
  assert.ok(!routes(s).includes(WS_ROUTE), 'a repo still behind an invitation is not read');
  assert.ok(!routes(s).some(r2 => /ops-covort|open-covort/.test(r2)), 'a connected or public repo is never read');
  assert.ok(!routes(s).some(r2 => /^(?:PATCH|PUT|POST|DELETE) /.test(r2)), 'a look changes nothing on GitHub');
  await s.handle.look();
  assert.equal(joinLines(s).length, 2, 'a second look adds no doubles');
  assert.equal(routes(s).filter(x => x.includes('field-covort/contents')).length, 1, 'workspace.json is read once per repo');
  assert.equal(s.timers.at(-1), 600000, 'then every 10 minutes');
});

test('Join accepts, sets the config, connects, accepts the code repo\'s invitation and adds the member once', async () => {
  const s = setup();
  await s.handle.look();
  const [line] = joinLines(s);
  const r = press(s, line);
  assert.deepEqual([r.ok, r.did], [true, 'joining'], 'the press answers at once');
  assert.equal(joinLines(s).length, 0, 'the line goes at once');
  await s.handle.joined();
  const changed = routes(s).filter(x => /^(?:PATCH|PUT|POST|DELETE) /.test(x));
  assert.deepEqual(changed, ['PATCH user/repository_invitations/7', 'PATCH user/repository_invitations/8'], 'the Covort repo and its listed code repo only, never another');
  assert.deepEqual(s.ctx.config.workspaces.find(w => w.id === 'restomo'), { id: 'restomo', remote: 'github.com/example-org/restomo-covort', branch: 'mailbox', show: 'everyone', sync: true,
    repos: ['example-org/restomo'], joined: 'github.com/example-org/restomo-covort', ship: 'ask' });
  assert.deepEqual(s.box.connected, ['restomo']);
  assert.deepEqual(s.box.ws.members.map(m => [m.id, m.github]), [['sam', 'sam-dev'], ['pat', 'pat-dev']]);
  assert.deepEqual(s.box.ws.ownerRules, { pat: 'ask' }, 'your own ship rule is ask, so nothing ships from your orbs without your Yes');
  assert.equal(workspace.gateFor(s.box.ws, 'pat'), 'ask', 'though the workspace\'s gate is checks');
  assert.equal(s.ctx.needs.list().find(l => l.text === JOINED).detail, CHECKS_NOTE, 'the joined notice shows the checks');
  assert.deepEqual(texts(s), [JOINED], 'the joining line went, the joined notice stays');
  await s.handle.look();
  assert.equal(joinLines(s).length, 0, 'a connected repo makes no line');
  await s.ctx.mail.change('restomo', require('../lib/ws-join.js').memberEdit(PAT, 'pat-dev'));
  assert.equal(s.box.ws.members.length, 2, 'the member is added once');
});

// Security review M3: Join of a repo whose owner this computer has no workspace or code repo with asks a separate yes
// that names the owner first; one it works with already goes at once.
test('Join of an owner this computer does not work with asks a separate yes naming it, and only that yes joins', async () => {
  const s = setup({ workspaces: [{ id: 'restomo', remote: '' }] });
  await s.handle.look();
  const [line] = joinLines(s);
  const r = press(s, line);
  assert.deepEqual([r.ok, r.did], [true, 'asking']);
  const [ask] = joinLines(s);
  assert.equal(ask.text, 'Join Restomo in example-org? None of your workspaces or code repos are there yet.');
  assert.match(ask.detail, /^example-org owns example-org\/restomo-covort\./);
  assert.deepEqual(ask.buttons, ['join', 'dismiss']);
  assert.deepEqual(routes(s).filter(x => !x.startsWith('GET ')), [], 'nothing changed on GitHub yet');
  assert.deepEqual(s.box.connected, []);
  await s.handle.look();
  assert.equal(joinLines(s)[0].text, ask.text, 'a look keeps the question');
  // Only a press on the question itself joins: the same repo's plain line, put back in its place, asks again.
  s.store.add(require('../lib/ws-join.js').lineFor({ repo: REPO, owner: 'example-org', name: 'Restomo', invitation: { id: 7, inviter: { login: 'sam-dev', name: 'Sam' } } }));
  assert.equal(press(s, joinLines(s)[0]).did, 'asking', 'a line that is not the question never joins an owner not known here');
  assert.deepEqual(s.box.connected, []);
  const go = press(s, joinLines(s)[0]);
  assert.deepEqual([go.ok, go.did], [true, 'joining']);
  await s.handle.joined();
  assert.deepEqual(s.box.connected, ['restomo']);

  const dismissed = setup({ workspaces: [{ id: 'restomo', remote: '' }] });
  await dismissed.handle.look();
  press(dismissed, joinLines(dismissed)[0]);
  press(dismissed, joinLines(dismissed)[0], 'dismiss');
  assert.equal(joinLines(dismissed).length, 0);
  assert.deepEqual(dismissed.box.connected, []);

  const known = setup({ workspaces: [{ id: 'restomo', remote: '' }, { id: 'field', remote: '', repos: ['Example-Org/field-app'] }] });
  await known.handle.look();
  assert.equal(press(known, joinLines(known)[0]).did, 'joining', 'a code repo of example-org here: no separate yes');
  await known.handle.joined();
  assert.deepEqual(known.box.connected, ['restomo']);
});

test('a repo an org owner reaches with no invitation joins too, named by who invited that login, by name only', async () => {
  const s = setup({ gh: github({ [INVITES_ROUTE]: { status: 200, body: [] }, [REPOS_ROUTE]: { status: 200, body: [{ full_name: REPO, private: true }] } }) });
  await s.handle.look();
  assert.deepEqual(joinLines(s).map(l => l.text), ['Sam invited you to Restomo in example-org.']);
  assert.match(joinLines(s)[0].detail, /This computer's own Restomo workspace connects to it; context files waiting for it here stay on this computer\./, 'it says what of this computer stays');
  press(s, joinLines(s)[0]);
  await s.handle.joined();
  assert.ok(!routes(s).some(x => x.startsWith('PATCH ')), 'no invitation, nothing to accept');
  assert.deepEqual([s.box.connected, texts(s)], [['restomo'], [JOINED]]);
});

test('Join runs once when pressed twice, and shows that it is joining while it runs', async () => {
  const s = setup();
  let open;
  s.box.connectGate = new Promise(resolve => { open = resolve; });
  await s.handle.look();
  const [line] = joinLines(s);
  assert.equal(press(s, line).ok, true);
  const second = press(s, line);
  assert.deepEqual([second.ok, second.why], [false, 'That line is no longer in the list.']);
  for (let i = 0; i < 50 && !s.ctx.needs.list().some(l => l.dedupe.startsWith('joining|')); i++) await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(texts(s), ['Covort is joining Restomo in example-org.']);
  await s.handle.look();
  assert.equal(joinLines(s).length, 0, 'a look while it joins shows no line for it');
  open();
  await s.handle.joined();
  assert.equal(routes(s).filter(x => x === 'PATCH user/repository_invitations/7').length, 1);
  assert.deepEqual([s.box.connected, s.box.changes, texts(s)], [['restomo'], 1, [JOINED]]);
});

/** Presses Join on the one line and gives the notice that came of it. */
async function joinAndRead(s) {
  await s.handle.look();
  const [line] = joinLines(s);
  assert.ok(line, 'there is a Join line to press');
  assert.equal(press(s, line).ok, true);
  await s.handle.joined();
  return s.ctx.needs.list().find(l => l.dedupe.startsWith('joined|'));
}
const nothingChanged = (s, config) => {
  assert.deepEqual(s.ctx.config.workspaces, config.workspaces);
  assert.deepEqual([s.box.connected, s.box.changes], [[], 0]);
};

test('each refusal says why, changes nothing here, and the Join line shows again', async () => {
  const cases = [
    { name: 'another remote', workspaces: [{ id: 'restomo', remote: 'github.com/other-org/restomo-covort', repos: ['example-org/restomo'] }],
      want: 'This computer already connects Restomo to github.com/other-org/restomo-covort. Change its private repo in Settings first. Press Join again when it shows.' },
    { name: 'a member with my id', gh: github({ [WS_ROUTE]: raw(wsOf({ members: [{ id: 'sam', name: 'Sam', color: '#8ccbff', github: 'sam-dev' }, { id: 'pat', name: 'Pat', color: '#e3a6ff', github: 'other-pat' }] })) }),
      want: 'Restomo already has a member called pat. Change who you are in Settings > Account first. Press Join again when it shows.' },
    { name: 'no workspace yet', gh: github({ [WS_ROUTE]: { status: 404, body: { message: 'Not Found' } } }),
      want: 'example-org/restomo-covort has no Covort workspace yet. Ask GitHub user sam-dev to press Create in Covort. Press Join again when it shows.' },
    { name: 'an expired invitation', gh: github({ 'PATCH user/repository_invitations/7': { status: 404, body: { message: 'Not Found' } }, [`GET repos/${REPO}`]: { status: 404, body: { message: 'Not Found' } } }),
      want: 'The invitation to example-org/restomo-covort has expired or was taken back, so your GitHub account cannot reach it. Ask GitHub user sam-dev to invite you again. Press Join again when it shows.' },
    { name: 'a public repo', gh: github({ [`GET repos/${REPO}`]: { status: 200, body: { full_name: REPO, private: false } } }),
      want: 'example-org/restomo-covort is public, so Covort will not keep a workspace in it. Press Join again when it shows.' },
    { name: 'workspace.json Covort cannot read', gh: github({ [WS_ROUTE]: { status: 200, body: '{"v": 2' } }),
      want: 'example-org/restomo-covort has a workspace.json Covort cannot read, so Covort did not join it. Press Join again when it shows.' },
    { name: 'no person yet', person: { id: '', name: '', color: '' },
      want: 'Covort does not know who you are on this computer yet. Choose it in Settings > Account, then press Join again.' },
  ];
  for (const c of cases) {
    const s = setup(c);
    const before = structuredClone(s.ctx.config);
    const notice = await joinAndRead(s);
    assert.deepEqual([notice.text, notice.detail], ['Covort could not join Restomo.', c.want], c.name);
    nothingChanged(s, before);
    await s.handle.look();
    assert.equal(joinLines(s).length, 1, `${c.name}: the Join line shows again`);
    assert.ok(!s.ctx.needs.list().some(l => l.dedupe.startsWith('joining|')), c.name);
  }
});

test('gh missing at the press, or a Covort that cannot connect from Needs you, stops before anything changes', async () => {
  const flags = { noGh: false };
  const table = github({ 'GET user': () => (flags.noGh ? { code: -1, noGh: true } : { status: 200, headers: SCOPES, body: { login: 'pat-dev' } }) });
  const s = setup({ gh: table });
  const before = structuredClone(s.ctx.config);
  await s.handle.look();
  flags.noGh = true;
  press(s, joinLines(s)[0]);
  await s.handle.joined();
  const notice = s.ctx.needs.list().find(l => l.dedupe.startsWith('joined|'));
  assert.equal(notice.detail, 'Covort uses the GitHub CLI for this, and it is not on this computer. Install it with winget install --id GitHub.cli -e, run gh auth login once, start Covort again, then press Join again.');
  nothingChanged(s, before);
  assert.equal(joinLines(s).length, 0, 'with gh missing the look is silent and takes its lines away');

  const old = setup({ mail: { peers: () => [] } });
  await old.handle.look();
  press(old, joinLines(old)[0]);
  await old.handle.joined();
  assert.equal(old.ctx.needs.list().find(l => l.dedupe.startsWith('joined|')).detail, 'Update Covort: this one cannot connect workspaces from Needs you. Press Join again when it shows.');
  assert.ok(!routes(old).some(x => x.startsWith('PATCH ')), 'no invitation was accepted');

  const locked = setup();
  locked.ctx.setConfig = () => { throw new Error('Covort could not read your settings file when it started, so it saves no settings until it starts again.'); };
  const said = await joinAndRead(locked);
  assert.equal(said.detail, 'Covort could not read your settings file when it started, so it saves no settings until it starts again. Press Join again when it shows.');
  assert.deepEqual(locked.box.connected, [], 'nothing connects without the settings saved');
});

test('a Connect that fails puts the config back and says why; a code repo or member that fails is told on the joined notice', async () => {
  const s = setup();
  s.box.connectFails = 'Connect could not reach the private repo (made up)';
  const notice = await joinAndRead(s);
  assert.equal(notice.detail, 'Connect could not reach the private repo (made up). Press Join again when it shows.');
  assert.deepEqual(s.ctx.config.workspaces, [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true, repos: ['example-org/restomo'] }], 'the empty remote is back, joined with it');

  const field = [{ id: 'field', remote: '', branch: 'mailbox', show: 'everyone', sync: true, repos: ['example-org/field'] }];
  const added = setup({ workspaces: field });
  added.box.connectFails = 'No';
  await joinAndRead(added);
  assert.deepEqual(added.ctx.config.workspaces, field, 'a new entry is taken out again');

  const partly = setup({ gh: github({ 'PATCH user/repository_invitations/8': { status: 403, body: { message: 'Must have admin rights' } } }) });
  partly.box.ws = wsOf({ members: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: '#8ccbff' })) });
  const done = await joinAndRead(partly);
  assert.equal(done.text, JOINED);
  assert.equal(done.detail, `${CHECKS_NOTE} Covort could not accept the invitation to example-org/restomo (Must have admin rights). Covort could not add you to the members of Restomo. Restomo already has 20 members, so Covort cannot add you.`);
});

test('Dismiss hides a Join line until Covort starts again; a signed-out gh is silent and takes the lines away', async () => {
  const s = setup();
  await s.handle.look();
  const r = press(s, joinLines(s)[0], 'dismiss');
  assert.equal(r.ok, true);
  await s.handle.look();
  assert.equal(joinLines(s).length, 0, 'dismissed lines stay hidden');
  assert.ok(!routes(s).some(x => x.startsWith('PATCH ')), 'Dismiss accepts nothing');
  const again = joinPart.start(s.ctx, { run: fakeGh(github()), ghFile: GH_FILE, env: () => ({}), setTimeout: () => ({ unref() {} }), clearTimeout: () => {} });
  await again.look();
  assert.equal(joinLines(s).length, 1, 'after a start it shows again');

  const out = setup({ gh: github({ 'GET user': { status: 401, body: { message: 'Bad credentials' } } }) });
  out.store.add({ kind: 'notice', text: INVITED, buttons: ['join', 'dismiss'], dedupe: `join|${REPO}`, data: { repo: REPO } });
  const look = await out.handle.look();
  assert.equal(look.ok, false);
  assert.equal(joinLines(out).length, 0);
  assert.deepEqual(routes(out), ['GET user'], 'nothing else is asked');
});

test('a line left from a Join that never finished goes at start; other buttons and lines go on as before', async () => {
  const left = { kind: 'notice', text: 'Covort is joining Restomo in example-org.', buttons: ['dismiss'], dedupe: `joining|${REPO}`, data: { repo: REPO } };
  const other = { kind: 'notice', text: 'Something else to read.', dedupe: 'other|1' };
  const s = setup({ lines: [left, other] });
  assert.deepEqual(texts(s), ['Something else to read.']);
  const [line] = s.ctx.needs.list();
  assert.equal(press(s, line, 'join').why, 'That button is not on this line.');
  assert.equal(press(s, line, 'dismiss').ok, true);
  assert.deepEqual(texts(s), []);
  const forged = setup({ lines: [{ kind: 'notice', text: 'Join this.', buttons: ['join'], dedupe: 'join|example-org/a-covort', data: { repo: 'example-org/other-covort' } }] });
  const r = press(forged, forged.ctx.needs.list()[0]);
  assert.equal(r.ok, true, 'a line whose dedupe and repo disagree is not a Join line, and the press joins nothing');
  await forged.handle.joined();
  assert.deepEqual(routes(forged), []);
});

test('a change of person or workspaces looks at once; any other change of settings does not', async () => {
  const s = setup();
  await s.handle.look();
  const users = () => routes(s).filter(x => x === 'GET user').length;
  const n = users();
  s.ctx.setConfig({ ...s.ctx.config, look: { ...s.ctx.config.look, jiggle: 0.5 } });
  await s.handle.look();
  assert.equal(users(), n + 1, 'only the look asked for');
  s.ctx.setConfig({ ...s.ctx.config, workspaces: [...s.ctx.config.workspaces, { id: 'notes', remote: '' }] });
  await s.handle.look();
  assert.ok(users() >= n + 3, 'the change looked at once');
  s.ctx.bus.emit('quit');
  const t = s.timers.length;
  await s.handle.look();
  assert.equal(s.timers.length, t, 'after quit nothing is scheduled');
});

test('the self-check never calls GitHub and leaves Needs you as it was', async () => {
  const s = setup({ smoke: true });
  const r = await s.handle.look();
  assert.deepEqual(r, { ok: false, why: 'The self-check never calls GitHub.' });
  assert.deepEqual([s.calls, s.timers], [[], []]);
  assert.equal(s.ctx.needs, s.store, 'Needs you is not wrapped');
});

test('a paired device sees the Join line without Join, and its press of Join is refused by the phone listener', async t => {
  const ctx = phoneCtx(t, { config: configLib.validate({ person: { ...PAT }, space: 'restomo', workspaces: [{ id: 'restomo', remote: '' }] }).config });
  const calls = [];
  const handle = joinPart.start(ctx, { run: fakeGh(github(), { calls }), ghFile: GH_FILE, env: () => ({}), setTimeout: () => ({ unref() {} }), clearTimeout: () => {} });
  await handle.look();
  const [line] = ctx.needs.list();
  assert.equal(line.text, INVITED);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const state = (await ask(port, { path: '/api/phone/state', cookie })).json;
  const seen = state.needs.find(l => l.id === line.id);
  assert.deepEqual(seen.buttons, ['dismiss'], 'the phone offers Dismiss only');
  assert.equal(seen.text, INVITED);
  const post = body => ask(port, { method: 'POST', path: `/api/phone/needs/${line.id}`, body, cookie });
  const refused = await post({ button: 'join' });
  assert.deepEqual([refused.status, refused.json.error], [400, 'That button is not one the phone has.']);
  assert.equal(ctx.needs.list().length, 1, 'the line is still there');
  assert.ok(!calls.some(c => c.req.method === 'PATCH'), 'nothing was accepted');
  assert.equal((await post({ button: 'dismiss' })).status, 200);
  await handle.look();
  assert.deepEqual(ctx.needs.list(), [], 'dismissed from the phone, it stays hidden');
});

test('a look that waited on GitHub while Join or Dismiss was pressed never brings that line back, and Join never runs twice', async () => {
  const field = { v: 1, id: 'field', name: 'Field Ops', members: [{ id: 'lee', name: 'Lee', color: '#c2efd0' }] };
  const gh = github({ [REPOS_ROUTE]: { status: 200, body: [{ full_name: 'other-org/field-covort', private: true }] }, 'GET repos/other-org/field-covort/contents/workspace.json?ref=main': raw(field) });
  const s = setup({ gh });
  await s.handle.look();
  assert.equal(joinLines(s).length, 2);
  let open;
  s.box.connectGate = new Promise(resolve => { open = resolve; });
  const pending = s.handle.look();
  const [restomo, fieldLine] = joinLines(s);
  assert.equal(press(s, restomo).ok, true);
  assert.equal(press(s, fieldLine, 'dismiss').ok, true);
  await pending;
  assert.equal(joinLines(s).length, 0, 'neither came back');
  s.store.add({ ...restomo, id: undefined });
  const again = press(s, joinLines(s)[0]);
  assert.deepEqual([again.ok, again.did], [true, 'joining'], 'a line that slipped back answers, and starts nothing');
  open();
  await s.handle.joined();
  assert.equal(routes(s).filter(x => x === 'PATCH user/repository_invitations/7').length, 1);
  assert.deepEqual(s.box.connected, ['restomo']);
});

test('Join acts only on a line this part made since it started; a line GitHub could not be asked about stays', async () => {
  const stale = { kind: 'notice', text: INVITED, buttons: ['join', 'dismiss'], dedupe: `join|${REPO}`, data: { repo: REPO } };
  const code = { kind: 'notice', text: 'Join this.', buttons: ['join', 'dismiss'], dedupe: 'join|example-org/restomo', data: { repo: 'example-org/restomo' } };
  const s = setup({ lines: [stale, code] });
  for (const line of s.ctx.needs.list()) {
    const r = press(s, line);
    assert.deepEqual([r.ok, r.why], [false, 'Covort is still checking this invitation with GitHub. Press Join again in a minute.']);
  }
  assert.equal(s.ctx.needs.list().length, 2, 'the lines stay');
  assert.deepEqual(routes(s), [], 'nothing was asked of GitHub');

  const slow = setup({ lines: [{ ...stale, text: 'Lee invited you to Field Ops in other-org.', dedupe: 'join|other-org/field-covort', data: { repo: 'other-org/field-covort' } }],
    gh: github({ [INVITES_ROUTE]: { status: 200, body: [] }, [REPOS_ROUTE]: { status: 200, body: [{ full_name: 'other-org/field-covort', private: true }] },
      'GET repos/other-org/field-covort/contents/workspace.json?ref=main': { code: -1, timedOut: true } }) });
  const r = await slow.handle.look();
  assert.deepEqual([r.ok, joinLines(slow).length], [true, 1], 'a read GitHub did not answer keeps the line as it was');
});

test('a listed code repo of another owner is never accepted by Join; the joined notice says it waits on GitHub', async () => {
  const ws = wsOf({ projects: [...wsOf().projects, { id: 'tool', remotes: ['github.com/evil-org/tool'], checks: [], selfChecking: [] }] });
  const gh = github({
    [WS_ROUTE]: raw(ws),
    [INVITES_ROUTE]: { status: 200, body: [{ id: 7, repository: { full_name: REPO }, inviter: { login: 'sam-dev' } }, { id: 10, repository: { full_name: 'evil-org/tool' }, inviter: { login: 'x-dev' } }] },
  });
  const s = setup({ gh });
  const done = await joinAndRead(s);
  assert.equal(done.text, JOINED);
  assert.equal(done.detail, `${CHECKS_NOTE} The invitation to evil-org/tool waits on GitHub, as that repo is outside example-org. Accept it there only if you expected it.`);
  assert.deepEqual(routes(s).filter(x => x.startsWith('PATCH ')), ['PATCH user/repository_invitations/7']);
});
