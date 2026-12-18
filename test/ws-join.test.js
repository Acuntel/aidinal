'use strict';
// lib/ws-join.js: the pure half of Join (WS brief decision 9 and the trust rules of 2026-12-18 14:20). The Needs you
// line for a Covort repo (who invited, by GitHub login when GitHub vouches for one, and which account owns the repo),
// the refusals before anything changes, the config entry Join sets and puts back, the member it adds once, the code
// repos' invitations it may accept, and the notices of a Join. Logins and orgs are made up.
const test = require('node:test');
const assert = require('node:assert/strict');

const J = require('../lib/ws-join.js');
const needsLib = require('../lib/needs.js');
const configLib = require('../lib/config.js');
const workspace = require('../lib/workspace.js');

const REPO = 'example-org/restomo-covort';
const ME = Object.freeze({ id: 'pat', name: 'Pat', color: '#e3a6ff' });
const LOGIN = 'pat-dev';

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); }
  return o;
}

/** A workspace.json made by sam-dev's Create, who then invited pat-dev, checked as the part reads it. */
function wsOf(over = {}) {
  const raw = {
    v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'sam', name: 'Sam', color: '#8ccbff', github: 'sam-dev' }], shipping: { gate: 'checks' },
    projects: [
      { id: 'restomo', remotes: ['github.com/example-org/restomo'], checks: ['npm test'], selfChecking: [] },
      { id: 'restomo-ios', remotes: ['github.com/Example-Org/Restomo-iOS'], checks: [], selfChecking: [] },
      { id: 'local', remotes: ['C:/code/local'], checks: [], selfChecking: [] },
    ],
    sync: { branch: 'mailbox' }, inject: { maxChars: 1500 }, invites: [{ github: 'pat-dev', by: 'sam', at: 1, granted: [REPO] }], updatedBy: 'sam', updatedAt: 1, ...over,
  };
  const v = workspace.validate(raw);
  assert.ok(v.ok, v.problems.join(' '));
  return deepFreeze(v.workspace);
}
const candidate = (invitation = null) => deepFreeze({ repo: REPO, owner: 'example-org', name: 'Restomo', dedupe: `join|${REPO}`, invitation });
const configOf = workspaces => deepFreeze(configLib.validate({ person: { ...ME }, workspaces }).config);
const valid = line => { const r = needsLib.validateLine(line); assert.ok(r.ok, `${r.why} ${JSON.stringify(line)}`); return r.line; };

test('a pending invitation makes a line naming the inviter by GitHub login and the account that owns the repo', () => {
  const line = valid(J.lineFor(candidate({ id: 7, inviter: { login: 'sam-dev', name: 'Sam' } }), { me: { id: 'pat', login: LOGIN } }));
  assert.equal(line.kind, 'notice');
  assert.equal(line.text, 'GitHub user sam-dev invited you to Restomo in example-org.');
  assert.equal(line.detail, 'Join connects this computer to example-org/restomo-covort, the private Covort repo of Restomo, and accepts the invitations to its code repos in example-org. '
    + 'Its rules, checks and ship gate steer your Restomo orbs, and Covort sets your own ship rule to ask, so nothing ships from them without your Yes. '
    + 'Covort shows its checks once you join. Press it only if you know who invited you and expected a workspace in example-org.');
  assert.deepEqual(line.buttons, ['join', 'dismiss']);
  assert.equal(line.dedupe, 'join|example-org/restomo-covort');
  assert.deepEqual(line.data, { repo: REPO });
});

test('a repo reached with no invitation names the member who invited this login by name only, else the first member', () => {
  const me = { id: 'pat', login: LOGIN };
  assert.equal(J.lineFor(candidate(), { ws: wsOf(), me }).text, 'Sam invited you to Restomo in example-org.', 'workspace.json is the team\'s to write, so a login there is never shown as GitHub\'s');
  const two = wsOf({ members: [{ id: 'sam', name: 'Sam', color: '#8ccbff', github: 'sam-dev' }, { id: 'lee', name: 'Lee', color: '#c2efd0' }], invites: [{ github: 'PAT-DEV', by: 'lee', at: 2, granted: [] }] });
  assert.equal(J.lineFor(candidate(), { ws: two, me }).text, 'Lee invited you to Restomo in example-org.', 'a member with no login is named by name, the login matched case aside');
  const none = wsOf({ invites: [] });
  assert.equal(J.lineFor(candidate(), { ws: none, me }).text, 'Sam invited you to Restomo in example-org.');
  const named = wsOf({ name: 'Lincoln Park Field' });
  assert.equal(J.lineFor(candidate(), { ws: named, me }).text, 'Sam invited you to Lincoln Park Field in example-org.', 'the workspace\'s own name once read');
  assert.equal(J.lineFor({ ...candidate(), repo: 'example-org/restomo' }, { ws: named, me }), null, 'only a Covort repo becomes a line');
  const waiting = J.lineFor(candidate(), { ws: wsOf(), me, config: configOf([{ id: 'restomo', remote: '' }]) });
  assert.match(waiting.detail, /This computer's own Restomo workspace connects to it; context files waiting for it here stay on this computer\./);
  assert.doesNotMatch(waiting.detail, /with any context files waiting in it/, 'Join never moves them (security review M3)');
  assert.doesNotMatch(J.lineFor(candidate(), { ws: wsOf(), me, config: configOf([{ id: 'field', remote: '' }]) }).detail, /This computer's own/);
});

test('your own workspace, reached from another computer, says to connect it here, only with your id and your login', () => {
  const line = valid(J.lineFor(candidate(), { ws: wsOf({ invites: [] }), me: { id: 'sam', login: 'Sam-Dev' } }));
  assert.equal(line.text, 'Connect Restomo in example-org on this computer.');
  assert.equal(J.lineFor(candidate(), { ws: wsOf({ invites: [] }), me: { id: 'sam', login: 'someone-else' } }).text, 'Sam invited you to Restomo in example-org.', 'your id alone is not enough');
  const noLogin = wsOf({ members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }], invites: [] });
  assert.equal(J.lineFor(candidate(), { ws: noLogin, me: { id: 'sam', login: 'sam-dev' } }).text, 'Sam invited you to Restomo in example-org.');
});

test('with nothing read yet the name comes from the repo, and hostile or long words still make a line the list takes', () => {
  assert.equal(J.lineFor(candidate(), { me: { id: 'pat', login: LOGIN } }).text, 'You were invited to Restomo in example-org.');
  const hostile = wsOf({ name: 'Rest\u202eomo\u200b', members: [{ id: 'sam', name: 'sam\u200b', color: '#8ccbff' }], invites: [] });
  assert.equal(valid(J.lineFor(candidate(), { ws: hostile, me: { id: 'pat', login: LOGIN } })).text, 'Sam invited you to Restomo in example-org.');
  const long = { ...candidate({ id: 1, inviter: { login: `a${'b'.repeat(38)}`, name: '' } }), owner: `o${'p'.repeat(38)}`, repo: `o${'p'.repeat(38)}/long-covort` };
  const line = valid(J.lineFor(long, { ws: wsOf({ name: `W${'x'.repeat(59)}` }), me: { id: 'pat', login: LOGIN } }));
  assert.ok(line.text.length <= 140);
  assert.equal(J.lineFor(null, {}), null);
  assert.equal(J.lineFor({ repo: 'not a repo' }, {}), null);
});

test('the refusals before anything changes: who you are, another remote for that id, a member with your id and another login', () => {
  const ws = wsOf();
  const config = configOf([{ id: 'restomo', remote: '' }]);
  assert.equal(J.refusal({ ws, config, login: LOGIN, repo: REPO }), '');
  assert.equal(J.refusal({ ws, config: configOf([{ id: 'restomo', remote: 'https://github.com/Example-Org/Restomo-Covort.git' }]), login: LOGIN, repo: REPO }), '', 'the same repo in another form is no other remote');
  assert.equal(J.refusal({ ws, config: configOf([{ id: 'restomo', remote: 'github.com/other-org/restomo-covort' }]), login: LOGIN, repo: REPO }),
    'This computer already connects Restomo to github.com/other-org/restomo-covort. Change its private repo in Settings first.');
  assert.equal(J.refusal({ ws, config: configOf([{ id: 'field', remote: 'github.com/example-org/restomo-covort' }]), login: LOGIN, repo: REPO }),
    'This computer already connects example-org/restomo-covort as another workspace, field. Remove that one in Settings first.');
  const taken = wsOf({ members: [{ id: 'sam', name: 'Sam', color: '#8ccbff', github: 'sam-dev' }, { id: 'pat', name: 'Pat', color: '#e3a6ff', github: 'other-pat' }] });
  assert.equal(J.refusal({ ws: taken, config, login: LOGIN, repo: REPO }), 'Restomo already has a member called pat. Change who you are in Settings > Account first.');
  const mine = wsOf({ members: [{ id: 'sam', name: 'Sam', color: '#8ccbff', github: 'sam-dev' }, { id: 'pat', name: 'Pat', color: '#e3a6ff', github: 'Pat-Dev' }] });
  assert.equal(J.refusal({ ws: mine, config, login: LOGIN, repo: REPO }), '', 'your own login, case aside');
  const nobody = deepFreeze({ ...config, person: { id: '', name: '', color: '' } });
  assert.equal(J.refusal({ ws, config: nobody, login: LOGIN, repo: REPO }), 'Covort does not know who you are on this computer yet. Choose it in Settings > Account, then press Join again.');
});

test('configWith adds the workspace or fills its empty remote, never changing the config it was given, and configBack puts it back', () => {
  const empty = configOf([{ id: 'restomo', remote: '', branch: 'mailbox', show: 'mine', sync: false }]);
  const filled = J.configWith(empty, { id: 'restomo', repo: REPO });
  assert.equal(filled.ok, true);
  assert.deepEqual(filled.config.workspaces, [{ id: 'restomo', remote: 'github.com/example-org/restomo-covort', branch: 'mailbox', show: 'mine', sync: false, joined: 'github.com/example-org/restomo-covort', ship: 'ask' }]);
  assert.equal(configLib.validate(filled.config).problems.length, 0, 'joined marks the repo Join set, so its context files stay here');
  assert.equal(empty.workspaces[0].remote, '', 'the given config is untouched');
  assert.deepEqual(J.configBack(filled.config, { id: 'restomo', before: filled.before }).workspaces, empty.workspaces);

  const other = configOf([{ id: 'personal-notes', remote: '' }]);
  const added = J.configWith(other, { id: 'restomo', repo: REPO });
  assert.deepEqual(added.config.workspaces.map(w => [w.id, w.remote, w.branch, w.show, w.sync, w.joined, w.ship]),
    [['personal-notes', '', 'mailbox', 'everyone', true, undefined, undefined], ['restomo', 'github.com/example-org/restomo-covort', 'mailbox', 'everyone', true, 'github.com/example-org/restomo-covort', 'ask']]);
  assert.equal(added.before, null);
  assert.deepEqual(J.configBack(added.config, { id: 'restomo', before: null }).workspaces, other.workspaces);
  assert.equal(configLib.validate(added.config).problems.length, 0);

  const same = configOf([{ id: 'restomo', remote: 'github.com/example-org/restomo-covort' }]);
  const kept = J.configWith(same, { id: 'restomo', repo: REPO });
  assert.deepEqual([kept.ok, kept.changed, kept.config], [true, false, same]);

  const full = configOf(Array.from({ length: 20 }, (_, i) => ({ id: `w${i}`, remote: '' })));
  assert.deepEqual(J.configWith(full, { id: 'restomo', repo: REPO }), { ok: false, why: 'This computer already has 20 workspaces, so Covort cannot add another. Remove one in Settings first.' });
  assert.equal(J.configWith(configOf([{ id: 'restomo', remote: 'github.com/x-org/y-covort' }]), { id: 'restomo', repo: REPO }).ok, false);
  assert.equal(J.configWith(empty, { id: 'Not An Id', repo: REPO }).ok, false);
  assert.equal(J.configWith(empty, { id: 'restomo', repo: 'nope' }).ok, false);
});

test('memberEdit adds you once with your login, fills a login you lacked, and refuses your id under another login', () => {
  const add = J.memberEdit(ME, LOGIN);
  const ws = wsOf();
  const next = add(structuredClone(ws));
  assert.deepEqual(next.members.at(-1), { id: 'pat', name: 'Pat', color: '#e3a6ff', github: 'pat-dev' });
  assert.deepEqual(next.ownerRules, { pat: 'ask' }, 'your own ship rule is ask once you join (security review M4)');
  assert.deepEqual(add(structuredClone({ ...ws, ownerRules: { sam: 'checks', pat: 'checks' } })).ownerRules, { sam: 'checks', pat: 'ask' }, 'a rule someone set for you before is made ask');
  assert.equal(ws.members.length, 1, 'the workspace given is untouched');
  assert.ok(workspace.validate(next).ok);
  assert.deepEqual(add(structuredClone(next)), next, 'pressed again, nothing changes');
  const without = wsOf({ members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }, { id: 'pat', name: 'Pat', color: '#e3a6ff' }] });
  assert.deepEqual(add(structuredClone(without)).members[1], { id: 'pat', name: 'Pat', color: '#e3a6ff', github: 'pat-dev' });
  const other = wsOf({ members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }, { id: 'pat', name: 'Pat', color: '#e3a6ff', github: 'other-pat' }] });
  assert.throws(() => add(structuredClone(other)), /Restomo already has a member called pat\./);
  const underOther = wsOf({ members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }, { id: 'pat-old', name: 'Pat', color: '#e3a6ff', github: 'PAT-DEV' }] });
  assert.deepEqual(add(structuredClone(underOther)).members.length, 2, 'a login already in under another id is not added twice');
  const unnamed = J.memberEdit({ id: 'pat', name: '', color: '' }, LOGIN)(structuredClone(ws));
  assert.deepEqual(unnamed.members.at(-1), { id: 'pat', name: 'Pat', color: '#8ccbff', github: 'pat-dev' });
  const crowd = wsOf({ members: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: '#8ccbff' })) });
  assert.throws(() => add(structuredClone(crowd)), /already has 20 members/);
});

test('codeInvitations keeps only the waiting invitations to listed code repos of the Covort repo\'s owner, case aside', () => {
  const invitations = [
    { id: 1, repo: REPO, inviter: { login: 'sam-dev', name: '' } },
    { id: 2, repo: 'example-org/restomo', inviter: { login: 'sam-dev', name: '' } },
    { id: 3, repo: 'example-org/restomo-ios', inviter: { login: 'sam-dev', name: '' } },
    { id: 4, repo: 'example-org/secret', inviter: { login: 'sam-dev', name: '' } },
    { id: 'x', repo: 'example-org/restomo', inviter: {} },
  ];
  assert.deepEqual(J.codeInvitations(invitations, wsOf(), 'Example-Org').map(i => i.id), [2, 3]);
  assert.deepEqual(J.codeInvitations(invitations, null, 'example-org'), []);
  const ws = wsOf({ projects: [...wsOf().projects, { id: 'tool', remotes: ['github.com/evil-org/tool'], checks: [], selfChecking: [] }] });
  const more = [...invitations, { id: 5, repo: 'evil-org/tool', inviter: { login: 'x-dev', name: '' } }];
  assert.deepEqual(J.codeInvitations(more, ws, 'example-org').map(i => i.id), [2, 3], 'a listed repo of another owner is never accepted unasked');
  assert.deepEqual(J.outsideInvitations(more, ws, 'example-org').map(i => i.id), [5]);
  assert.deepEqual(J.codeInvitations(more, ws, '').map(i => i.id), []);
  assert.equal(J.SAY.outside('evil-org/tool', 'example-org'), 'The invitation to evil-org/tool waits on GitHub, as that repo is outside example-org. Accept it there only if you expected it.');
  assert.deepEqual(J.codeRepos(wsOf()), ['example-org/restomo', 'example-org/restomo-ios']);
});

test('the notices of a Join: joining, joined and could not join, each a line the list takes', () => {
  const c = candidate();
  const joining = valid(J.joiningLine(c, 'Restomo'));
  assert.equal(joining.text, 'Covort is joining Restomo in example-org.');
  assert.equal(joining.detail, 'It accepts the invitations, makes this computer\'s copies of example-org/restomo-covort and connects it. This line goes when it is done.');
  assert.equal(joining.dedupe, 'joining|example-org/restomo-covort');
  const joined = valid(J.joinedLine(c, 'Restomo', ['Covort could not accept the invitation to example-org/restomo-ios (GitHub did not answer).']));
  assert.equal(joined.text, 'You joined Restomo. Covort syncs it now, and Restomo orbs get its context.');
  assert.equal(joined.detail, 'Covort could not accept the invitation to example-org/restomo-ios (GitHub did not answer).');
  assert.equal(valid(J.joinedLine(c, 'Restomo', [])).detail, '');
  const failed = valid(J.failedLine(c, 'Restomo', 'This computer already connects Restomo to github.com/x-org/y-covort. Change its private repo in Settings first.'));
  assert.equal(failed.text, 'Covort could not join Restomo.');
  assert.equal(failed.detail, 'This computer already connects Restomo to github.com/x-org/y-covort. Change its private repo in Settings first. Press Join again when it shows.');
  assert.equal(failed.dedupe, 'joined|example-org/restomo-covort');
  const signedOut = valid(J.failedLine(c, 'Restomo', 'The GitHub CLI on this computer is not signed in. Run gh auth login in a terminal, then press Join again.'));
  assert.doesNotMatch(signedOut.detail, /Press Join again when it shows/, 'a sentence that already says to press Join again is not told twice');
  const long = valid(J.joinedLine(c, `W${'x'.repeat(59)}`, []));
  assert.ok(long.text.length <= 140);
  assert.ok(valid(J.failedLine(c, 'Restomo', 'x'.repeat(900))).detail.length <= 600);
});

test('the sentences of a Join that GitHub refuses', () => {
  assert.equal(J.SAY.gone(REPO, 'GitHub user sam-dev'), 'The invitation to example-org/restomo-covort has expired or was taken back, so your GitHub account cannot reach it. Ask GitHub user sam-dev to invite you again.');
  assert.equal(J.SAY.noWorkspace(REPO, 'GitHub user sam-dev'), 'example-org/restomo-covort has no Covort workspace yet. Ask GitHub user sam-dev to press Create in Covort.');
  assert.equal(J.SAY.isPublic(REPO), 'example-org/restomo-covort is public, so Covort will not keep a workspace in it.');
  assert.equal(J.SAY.update, 'Update Covort: this one cannot connect workspaces from Needs you.');
  assert.equal(J.whoWords({ login: 'sam-dev' }), 'GitHub user sam-dev');
  assert.equal(J.whoWords({ name: 'Sam' }), 'Sam');
  assert.equal(J.whoWords({}), 'whoever invited you');
  for (const s of Object.values(J.SAY)) {
    const text = typeof s === 'function' ? s(REPO, 'Sam') : s;
    assert.doesNotMatch(text, /[\u2013\u2014!]/);
    assert.match(text, /\.$/);
  }
  assert.deepEqual(J.remotesOf(configOf([{ id: 'a', remote: 'github.com/x-org/a-covort' }, { id: 'b', remote: '' }])), ['github.com/x-org/a-covort']);
  assert.deepEqual(J.remotesOf(null), []);
});

// Security review M3: an owner this computer has no workspace or code repo with gets a separate yes that names it.
test('the owners this computer trusts: its own login, its typed code repos and its own private repos, never one it joined', () => {
  const config = configOf([
    { id: 'restomo', remote: 'github.com/example-org/restomo-covort', joined: 'github.com/example-org/restomo-covort' },
    { id: 'shop', remote: 'https://github.com/Pat-Shop/shop-covort.git' },
    { id: 'field', remote: '', repos: ['Field-Org/app'] },
    { id: 'local', remote: 'C:/repos/local' },
  ]);
  assert.deepEqual([...J.trustedOwners(config, 'Pat-Dev')].sort(), ['field-org', 'pat-dev', 'pat-shop']);
  assert.equal(J.needsYes(config, 'pat-dev', 'example-org/restomo-covort'), true, 'a joined workspace is not one of your own');
  assert.equal(J.needsYes(config, 'pat-dev', 'PAT-SHOP/other-covort'), false);
  assert.equal(J.needsYes(config, 'pat-dev', 'pat-dev/notes-covort'), false, 'your own account');
  assert.equal(J.needsYes(config, 'pat-dev', 'field-org/ops-covort'), false);
  assert.equal(J.needsYes(configOf([]), '', 'example-org/restomo-covort'), true);
  const ask = valid(J.askLine(candidate(), 'Restomo'));
  assert.equal(ask.text, 'Join Restomo in example-org? None of your workspaces or code repos are there yet.');
  assert.match(ask.detail, /^example-org owns example-org\/restomo-covort\. Its people can change the rules, checks and ship gate your Restomo orbs follow\. Press Join again only if you expected a workspace in example-org\.$/);
  assert.deepEqual([ask.buttons, ask.dedupe, ask.data], [['join', 'dismiss'], 'join|example-org/restomo-covort', { repo: REPO, ask: true }]);
  assert.ok(valid(J.askLine(candidate(), `W${'x'.repeat(59)}`)).text.length <= 140);
});

// Security review M4: joining puts the workspace's rules, checks and gate on your orbs, so Join says so, shows the
// checks it knows before you press it, and the joined notice lists them while your own rule keeps every ship asked.
test('the Join line says the workspace steers your orbs and names its checks when known; the joined notice lists them', () => {
  const me = { id: 'pat', login: LOGIN };
  const known = valid(J.lineFor(candidate(), { ws: wsOf({ projects: [{ id: 'restomo', remotes: ['github.com/example-org/restomo'], checks: ['npm test', 'npm run lint'], selfChecking: ['npm run land'] }] }), me }));
  assert.match(known.detail, /Its rules, checks and ship gate steer your Restomo orbs, and Covort sets your own ship rule to ask, so nothing ships from them without your Yes\./);
  assert.match(known.detail, /Its checks: npm test, npm run lint, npm run land\./);
  assert.match(known.detail, /Press it only if you know who invited you and expected a workspace in example-org\.$/, 'the last sentence is never cut');
  const invited = valid(J.lineFor(candidate({ id: 7, inviter: { login: 'sam-dev', name: 'Sam' } }), { me }));
  assert.match(invited.detail, /Covort shows its checks once you join\./);
  const many = wsOf({ projects: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, remotes: [`github.com/example-org/p${i}`], checks: [`npm run check-${i}-${'x'.repeat(40)}`], selfChecking: [] })) });
  const long = valid(J.lineFor(candidate(), { ws: many, me, config: configOf([{ id: 'restomo', remote: '' }]) }));
  assert.ok(long.detail.length <= 600);
  assert.match(long.detail, /and \d+ more\./);
  assert.match(long.detail, /Press it only if you know who invited you and expected a workspace in example-org\.$/);
  assert.equal(J.checksNote(wsOf(), 'Restomo'), 'Its checks are npm test. Your Restomo orbs ask you before anything ships until you change Your own rule in Settings > Workspace.');
  assert.equal(J.checksNote(wsOf({ projects: [] }), 'Restomo'), 'It lists no checks. Your Restomo orbs ask you before anything ships until you change Your own rule in Settings > Workspace.');
  const hostile = J.checksNote(wsOf({ projects: [{ id: 'r', remotes: ['github.com/example-org/r'], checks: [`rm -rf /${String.fromCodePoint(0x200B)}\u202e`], selfChecking: [] }] }), 'Restomo');
  assert.doesNotMatch(hostile, /[\u200b\u202e]/, 'hidden characters never show');
});
