'use strict';
// lib/ws-team.js: who is in a workspace and which repos they reach, as pure data. The code repos typed in Settings,
// the Covort repo Create aims at, the invites and members edits of workspace.json, the remove plan, the line the
// inviter sends (naming Covort's own join guide, never a workspace repo's JOIN.md), the team files Create may put in
// claude/, the row keys and the Settings rows. Logins and orgs are made up (pat-dev, example-org).
const test = require('node:test');
const assert = require('node:assert/strict');

const team = require('../lib/ws-team.js');
const workspace = require('../lib/workspace.js');
const policy = require('../lib/remote-policy.js');
const settingsModel = require('../lib/settings-model.js');

const WS = Object.freeze({
  v: 1, id: 'restomo', name: 'Restomo',
  members: [{ id: 'pat', name: 'Pat', color: '#8ccbff', github: 'pat-dev' }, { id: 'lee', name: 'Lee', color: '#e3a6ff', github: 'lee-gh' }],
  shipping: { gate: 'owner' }, ownerRules: { pat: 'checks', lee: 'ask' },
  projects: [
    { id: 'restomo', remotes: ['github.com/example-org/restomo'], checks: ['npm test'], selfChecking: [] },
    { id: 'restomo-ios', remotes: ['github.com/example-org/restomo-ios'], checks: [], selfChecking: [] },
    { id: 'local', remotes: ['C:/code/local'], checks: [], selfChecking: [] },
  ],
  sync: { branch: 'mailbox' }, inject: { maxChars: 1500 },
  invites: [{ github: 'lee-gh', by: 'pat', at: 1, granted: ['example-org/restomo-covort', 'example-org/restomo'] }],
  updatedBy: 'pat', updatedAt: 1,
});
const NO_EM_DASH_OR_BANG = /[\u2014]|[\p{L}\p{N}]!/u;

// ---------- keys ----------

test('row key segments: the workspace as 40-sync names it, a repo by its name, a login with u, and every key decided', () => {
  assert.equal(team.keyId('restomo'), 'restomo');
  assert.equal(team.keyId('2024-team'), 'w2024_team');
  const segs = team.repoSegs(['example-org/restomo', 'example-org/restomo-ios', 'other-org/restomo', 'example-org/1password', 'example-org/web.site']);
  assert.deepEqual([...segs.values()], ['restomo', 'restomo_ios', 'r3', 'r4', 'web_site']);
  assert.equal(segs.get('other-org/restomo'), 'r3', 'a clash falls back to r<n>');
  assert.equal(team.loginSeg('pat-dev'), 'upat_dev');
  assert.equal(team.memberSeg('pat-2'), 'mpat_2');
  const k = `workspace.${team.keyId('restomo')}`;
  for (const [key, remote] of [
    ['workspace.new', 'computer'], ['workspace.add', 'computer'], [`${k}.repos`, 'computer'], [`${k}.create`, 'computer'],
    [`${k}.inviteWho`, 'computer'], [`${k}.give.restomo_ios`, 'computer'], [`${k}.invite`, 'computer'], [`${k}.remove.upat_dev`, 'computer'],
    [`${k}.joinPrompt`, 'read'], [`${k}.copyPrompt`, 'computer'], [`${k}.person.upat_dev`, 'read'], [`${k}.person.mpat`, 'read'], [`${k}.githubToo`, 'read'],
  ]) {
    const d = policy.decide({ key, kind: 'button', label: 'A row', value: '' });
    assert.equal(d.remote, remote, `${key} is ${d.remote}`);
  }
});

// ---------- code repos ----------

test('parseRepos takes Owner/repo with commas or spaces between, once each, and refuses anything else with a sentence', () => {
  assert.deepEqual(team.parseRepos('example-org/restomo, github.com/example-org/restomo-ios  https://github.com/example-org/restomo.git'),
    { ok: true, repos: ['example-org/restomo', 'example-org/restomo-ios'] });
  assert.deepEqual(team.parseRepos('  '), { ok: true, repos: [] });
  const bad = team.parseRepos('example-org/restomo, not a repo');
  assert.equal(bad.ok, false);
  assert.match(bad.why, /^"not" is not a repo\. Type each code repo as Owner\/repo, with commas between\.$/);
  assert.match(team.parseRepos('example-org/restomo-covort').why, /is the private Covort repo of a workspace, not a code repo/);
  const eleven = Array.from({ length: 11 }, (_, i) => `example-org/r${i}`).join(', ');
  assert.equal(team.parseRepos(eleven).why, 'A workspace lists at most 10 code repos.');
  assert.equal(team.parseRepos('example-org/../x').ok, false);
});

test('reposOf gives the GitHub code repos of workspace.json, and withRepos keeps checks, drops unlisted GitHub projects and never touches the others', () => {
  assert.deepEqual(team.reposOf(WS), ['example-org/restomo', 'example-org/restomo-ios']);
  assert.deepEqual(team.reposOf(null), []);
  const next = team.withRepos(WS, ['example-org/restomo', 'example-org/restomo-data']);
  assert.deepEqual(next.projects.map(p => p.id), ['restomo', 'restomo-data', 'local']);
  assert.deepEqual(next.projects[0].checks, ['npm test']);
  assert.equal(WS.projects.length, 3, 'the input is not changed');
  assert.equal(workspace.validate(next).ok, true);
  assert.deepEqual(team.unionRepos(['example-org/a', 'Example-Org/B'], ['example-org/b', 'example-org/c']), ['example-org/a', 'Example-Org/B', 'example-org/c']);
});

test('targetOf takes a typed github.com private repo named <id>-covort, else the first code repo\'s owner, else asks for one', () => {
  assert.deepEqual(team.targetOf({ id: 'restomo', remote: '', repos: ['example-org/restomo'] }),
    { ok: true, owner: 'example-org', name: 'restomo-covort', repo: 'example-org/restomo-covort', derived: true });
  assert.deepEqual(team.targetOf({ id: 'restomo', remote: 'github.com/pat-dev/Restomo-Covort', repos: ['example-org/restomo'] }),
    { ok: true, owner: 'pat-dev', name: 'Restomo-Covort', repo: 'pat-dev/Restomo-Covort', derived: false });
  assert.deepEqual(team.targetOf({ id: 'restomo', remote: 'github.com/example-org/space', repos: [] }),
    { ok: false, why: 'Name it restomo-covort, so teammates\' Covort finds it.' });
  assert.deepEqual(team.targetOf({ id: 'restomo', remote: '', repos: [] }), { ok: false, why: 'Type the code repos or the private repo first.' });
  const local = team.targetOf({ id: 'restomo', remote: 'C:/repos/space.git', repos: ['example-org/restomo'] });
  assert.equal(local.repo, 'example-org/restomo-covort', 'a typed folder is not a GitHub repo, so the code repos decide');
});

// ---------- workspace.json edits ----------

test('withInvite adds or updates one entry per login, keeps what was granted before, and keeps at most 20', () => {
  const again = team.withInvite(WS, { github: 'Lee-GH', by: 'pat', at: 5, granted: ['example-org/restomo-ios'] });
  assert.deepEqual(again.invites, [{ github: 'Lee-GH', by: 'pat', at: 5, granted: ['example-org/restomo-covort', 'example-org/restomo', 'example-org/restomo-ios'] }]);
  const added = team.withInvite(WS, { github: 'sam-x', by: 'pat', at: 6, granted: [] });
  assert.equal(added.invites.length, 2);
  assert.equal(WS.invites.length, 1, 'the input is not changed');
  let many = { ...WS, invites: [] };
  for (let i = 0; i < 25; i += 1) many = team.withInvite(many, { github: `p${i}`, by: 'pat', at: i, granted: [] });
  assert.equal(many.invites.length, 20);
  assert.equal(many.invites[0].github, 'p5', 'the oldest go first');
  assert.equal(workspace.validate(again).ok, true);
  assert.throws(() => team.withInvite(WS, { github: 'not ok', by: 'pat', at: 1, granted: [] }), /not a GitHub username/);
});

test('withoutPerson drops the member with that login, their own rule and their invite, and nothing else', () => {
  const next = team.withoutPerson(WS, 'LEE-gh');
  assert.deepEqual(next.members.map(m => m.id), ['pat']);
  assert.deepEqual(next.ownerRules, { pat: 'checks' });
  assert.deepEqual(next.invites, []);
  assert.deepEqual(next.projects, WS.projects);
  assert.equal(WS.members.length, 2, 'the input is not changed');
  const kept = team.withoutPerson(WS, 'lee-gh', { keep: ['example-org/restomo'] });
  assert.deepEqual(kept.members.map(m => m.id), ['pat']);
  assert.deepEqual(kept.invites, [{ github: 'lee-gh', by: 'pat', at: 1, granted: ['example-org/restomo'] }], 'a repo not taken back stays recorded');
});

// Security review (M2): what Remove takes comes from this computer's own ledger of what Covort gave, never from
// workspace.json, and only repos of the Covort repo's owner.
test('removePlan takes back only what the ledger says Covort gave, of the Covort repo\'s owner, and says whether that includes the Covort repo', () => {
  const covort = 'example-org/restomo-covort';
  assert.deepEqual(team.removePlan([covort, 'example-org/restomo', 'other-org/payroll', 'Example-Org/restomo-ios'], covort),
    { covort: true, codeRepos: ['example-org/restomo', 'Example-Org/restomo-ios'], elsewhere: ['other-org/payroll'] });
  assert.deepEqual(team.removePlan(['example-org/restomo'], covort), { covort: false, codeRepos: ['example-org/restomo'], elsewhere: [] }, 'Covort did not add them to the Covort repo');
  assert.deepEqual(team.removePlan([], covort), { covort: false, codeRepos: [], elsewhere: [] });
  assert.deepEqual(team.removePlan(['not a repo', 'EXAMPLE-ORG/RESTOMO-COVORT'], covort), { covort: true, codeRepos: [], elsewhere: [] });
  assert.equal(team.SAY.askRemove('lee-gh', covort), 'Covort did not give lee-gh access to example-org/restomo-covort. Press again to remove them from it anyway.');
});

// ---------- the notices ----------

test('the invite notice says who GitHub emailed, or that no invitation went out, and one sentence per failed repo', () => {
  const sent = team.inviteNotice({ login: 'lee-gh', covort: 'example-org/restomo-covort', ownerType: 'Organization', results: [
    { repo: 'example-org/restomo-covort', ok: true, invited: true, granted: true },
    { repo: 'example-org/restomo', ok: true, invited: true, granted: true },
    { repo: 'example-org/restomo-ios', ok: false, why: 'Only an admin of example-org/restomo-ios can invite or remove people there. An owner of example-org can make you one on GitHub.' },
  ] });
  assert.equal(sent, 'Covort invited lee-gh to example-org/restomo-covort and 1 code repo. GitHub emails them the invitations. '
    + 'Only an admin of example-org/restomo-ios can invite or remove people there. An owner of example-org can make you one on GitHub.');
  const none = team.inviteNotice({ login: 'brady-x', covort: 'example-org/restomo-covort', ownerType: 'Organization', results: [
    { repo: 'example-org/restomo-covort', ok: true, invited: false, already: true, granted: true },
    { repo: 'example-org/restomo', ok: true, invited: false, already: true, had: true },
  ] });
  assert.equal(none, 'brady-x already has access to example-org/restomo-covort through example-org on GitHub, so GitHub sent no invitation. Send them the message below.');
  const user = team.inviteNotice({ login: 'lee-gh', covort: 'pat-dev/restomo-covort', ownerType: 'User', results: [{ repo: 'pat-dev/restomo-covort', ok: true, had: true, already: true }] });
  assert.equal(user, 'lee-gh already has access to pat-dev/restomo-covort on GitHub, so GitHub sent no invitation. Send them the message below.');
  const two = team.inviteNotice({ login: 'lee-gh', covort: 'example-org/restomo-covort', ownerType: 'Organization', results: [
    { repo: 'example-org/restomo-covort', ok: true, pending: true }, { repo: 'example-org/a', ok: true, invited: true, granted: true }, { repo: 'example-org/b', ok: true, pending: true },
  ] });
  assert.match(two, /^Covort invited lee-gh to example-org\/restomo-covort and 2 code repos\./);
});

test('the remove notice counts the code repos taken and adds one sentence per failed repo', () => {
  assert.equal(team.removeNotice({ login: 'lee-gh', covort: 'example-org/restomo-covort', results: [
    { repo: 'example-org/restomo-covort', ok: true }, { repo: 'example-org/restomo', ok: true }, { repo: 'example-org/x', ok: false, why: 'GitHub did not answer.' },
  ] }), 'Covort removed lee-gh from example-org/restomo-covort and 1 code repo. GitHub did not answer.');
  assert.equal(team.removeNotice({ login: 'lee-gh', covort: 'example-org/restomo-covort', results: [{ repo: 'example-org/restomo-covort', ok: true }] }),
    'Covort removed lee-gh from example-org/restomo-covort and 0 code repos.');
});

// ---------- the team files ----------

test('teamRel puts only Markdown and text from the kit\'s agents, skills and rules/ecc into claude/, never hooks, settings or dot names', () => {
  assert.equal(team.teamRel('agents/planner.md'), 'claude/agents/planner.md');
  assert.equal(team.teamRel('skills/tdd/SKILL.md'), 'claude/skills/tdd/SKILL.md');
  assert.equal(team.teamRel('skills/tdd/references/notes.txt'), 'claude/skills/tdd/references/notes.txt');
  assert.equal(team.teamRel('rules/ecc/common/agents.md'), 'claude/rules/ecc/common/agents.md');
  for (const rel of ['hooks/stop.md', 'settings.json', 'agents/run.ps1', 'skills/x/script.js', 'restomo/notes.md', 'rules/other/a.md', 'agents/.hidden.md',
    'skills/x/hooks/a.md', 'skills/a/b/c/d/e.md', 'agents/con.md', 'agents/a b.md', 'scripts/x.md', 'agents/x.MD.exe']) {
    assert.equal(team.teamRel(rel), '', `${rel} stays out`);
  }
  // Security review (WSA): front matter that runs commands, starts a program or skips permission prompts stays out.
  assert.equal(team.teamTextOk('# Planner\nPlans.\n'), true);
  assert.equal(team.teamTextOk('---\nname: planner\ntools: Read, Grep\n---\n# Planner\n'), true, 'a tools list only narrows what an agent may use');
  for (const key of ['hooks', 'permissionMode', 'allowed-tools', 'mcpServers']) {
    assert.equal(team.teamTextOk(`---\r\nname: x\r\n${key}: anything\r\n---\r\nbody\n`), false, key);
  }
  assert.equal(team.teamTextOk('\ufeff---\nname: x\n  hooks:\n    Stop: run\n'), false, 'front matter that never closes is read whole');
  assert.equal(team.teamTextOk('---\nname: x\n---\nThe hooks: section of the docs explains them.\n'), true, 'the body may talk about hooks');
  const batches = team.batches(['a', 'b', 'c', 'd', 'e'], 2);
  assert.deepEqual(batches, [['a', 'b'], ['c', 'd'], ['e']]);
});

// ---------- New workspace and the config entry ----------

test('a new workspace gets an unused id from its name, its name, and the defaults, and at most 20', () => {
  const config = { workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }] };
  const made = team.newWorkspace(config, '  Restomo  ');
  assert.equal(made.ok, true);
  assert.deepEqual(made.config.workspaces[1], { id: 'restomo-2', name: 'Restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true });
  assert.equal(config.workspaces.length, 1, 'the input is not changed');
  assert.equal(team.newWorkspace(config, 'Side Projects & Co').config.workspaces[1].id, 'side-projects-co');
  assert.equal(team.newWorkspace(config, '').why, 'Type the new workspace\'s name first.');
  assert.equal(team.newWorkspace(config, 'x'.repeat(61)).why, 'A workspace name is one line of at most 60 characters.');
  assert.equal(team.newWorkspace(config, '+++').config.workspaces[1].id, 'workspace');
  const full = { workspaces: Array.from({ length: 20 }, (_, i) => ({ id: `w${i}` })) };
  assert.equal(team.newWorkspace(full, 'One more').why, 'Covort keeps at most 20 workspaces.');
  const withRepos = team.withConfigRepos(config, 'restomo', ['example-org/restomo']);
  assert.deepEqual(withRepos.workspaces[0].repos, ['example-org/restomo']);
  assert.equal('repos' in team.withoutConfigRepos(withRepos, 'restomo').workspaces[0], false);
});

// ---------- the people ----------

test('people come from workspace.json and the last look at GitHub: members, then invited and not joined, at most 10', () => {
  const look = { pending: ['new-one'], collaborators: ['pat-dev', 'lee-gh', 'org-reader', 'new-one'], ownerType: 'Organization' };
  const ws = { ...WS, invites: [...WS.invites, { github: 'sam-x', by: 'pat', at: 2, granted: [] }], members: [...WS.members, { id: 'kim', name: 'K\u202eim\u200b', color: '#9fe0c8' }] };
  const people = team.peopleOf(ws, look);
  assert.deepEqual(people.map(p => [p.seg, p.name, p.joined]), [
    ['upat_dev', 'Pat', true], ['ulee_gh', 'Lee', true], ['mkim', 'Kim', true], ['usam_x', 'sam-x', false], ['unew_one', 'new-one', false],
  ]);
  assert.deepEqual(team.alsoOnGithub(people, look), ['org-reader']);
  assert.deepEqual(team.alsoOnGithub(people, { ...look, ownerType: 'User' }), []);
  const crowd = { ...WS, invites: Array.from({ length: 15 }, (_, i) => ({ github: `p${i}`, by: 'pat', at: i, granted: [] })) };
  assert.equal(team.peopleOf(crowd, null).length, 10);
});

// ---------- the rows ----------

const noop = () => {};
const ACT = Object.freeze({ repos: noop, create: noop, who: noop, give: noop, invite: noop, copy: noop, remove: noop, newName: noop, add: noop });

function rowsAre(rows) {
  const model = settingsModel.createSettings({});
  model.addSection({ id: 'workspace', title: 'Workspace', rows });
  return model.sections()[0].rows;
}

test('not connected: Code repos and Create, with the Covort repo it makes in its words, disabled with a sentence when it cannot run', () => {
  const view = { id: 'restomo', title: 'Restomo', connected: false, reposText: 'example-org/restomo', target: 'example-org/restomo-covort' };
  const rows = rowsAre(team.slotRows(view, ACT));
  assert.deepEqual(rows.map(r => r.key), ['workspace.restomo.repos', 'workspace.restomo.create']);
  assert.equal(rows[0].label, 'Code repos');
  assert.equal(rows[0].placeholder, 'Restomo/restomo, Restomo/restomo-ios');
  assert.equal(rows[0].say, 'The repos orbs work in, as Owner/repo with commas between. Invites can give access to them too.');
  assert.deepEqual([rows[1].label, rows[1].value, rows[1].disabled], ['Private repo for Covort', 'Create', false]);
  assert.equal(rows[1].say, 'Makes example-org/restomo-covort as a private repo with your GitHub sign-in when it is not there yet, puts Covort\'s files in it and connects it. It holds the context, notes and mailbox, never code.');
  const noGh = rowsAre(team.slotRows({ ...view, noGh: true }, ACT))[1];
  assert.equal(noGh.disabled, true);
  assert.match(noGh.note, /^Covort uses the GitHub CLI for this, and it is not on this computer\..*press Create again\.$/);
  const smoke = rowsAre(team.slotRows({ ...view, smoke: true }, ACT))[1];
  assert.deepEqual([smoke.disabled, smoke.note], [true, 'The self-check never calls GitHub.']);
  const none = rowsAre(team.slotRows({ ...view, target: '', reposText: '' }, ACT))[1];
  assert.deepEqual([none.disabled, none.note], [true, 'Type the code repos or the private repo first.']);
  assert.match(none.say, /^Makes restomo-covort as a private repo/);
  const many = rowsAre(team.slotRows({ ...view, many: true }, ACT));
  assert.deepEqual(many.map(r => r.label), ['Code repos (Restomo)', 'Private repo for Covort (Restomo)']);
  const parts = team.slotParts(view, ACT);
  assert.deepEqual([parts.before.map(r => r.key), parts.after], [['workspace.restomo.repos', 'workspace.restomo.create'], []], 'both go before Connect');
});

test('connected: Code repos goes before Connect and the rest after the workspace part\'s rows', () => {
  const parts = team.slotParts({ id: 'restomo', title: 'Restomo', connected: true, covort: 'example-org/restomo-covort', repos: [], people: [] }, ACT);
  assert.deepEqual(parts.before.map(r => r.key), ['workspace.restomo.repos']);
  assert.deepEqual(parts.after.map(r => r.key), ['workspace.restomo.inviteWho', 'workspace.restomo.invite']);
  assert.deepEqual(team.slotRows({ id: 'restomo', title: 'Restomo', connected: true, covort: 'example-org/restomo-covort', repos: [], people: [] }, ACT).map(r => r.key),
    [...parts.before, ...parts.after].map(r => r.key), 'slotRows is the two in order');
});

test('connected: Invite, a toggle per code repo, the line to send with Copy, people with Remove only for an admin and never yourself, and Also on GitHub', () => {
  const view = {
    id: 'restomo', title: 'Restomo', connected: true, reposText: 'example-org/restomo, example-org/restomo-ios', covort: 'example-org/restomo-covort',
    repos: ['example-org/restomo', 'example-org/restomo-ios'], give: { restomo_ios: false }, who: 'lee-gh', admin: true, me: 'pat-dev',
    prompt: { login: 'lee-gh', line: 'Join me in Covort: a line.' },
    people: team.peopleOf(WS, { pending: [], collaborators: ['org-reader'], ownerType: 'Organization' }), githubToo: ['org-reader'], org: 'example-org',
    armed: { login: 'lee-gh', until: 2000 }, now: 1000,
  };
  const rows = rowsAre(team.slotRows(view, ACT));
  assert.deepEqual(rows.map(r => r.key), [
    'workspace.restomo.repos', 'workspace.restomo.inviteWho', 'workspace.restomo.give.restomo', 'workspace.restomo.give.restomo_ios', 'workspace.restomo.invite',
    'workspace.restomo.joinPrompt', 'workspace.restomo.copyPrompt', 'workspace.restomo.person.upat_dev', 'workspace.restomo.person.ulee_gh',
    'workspace.restomo.remove.ulee_gh', 'workspace.restomo.githubToo',
  ]);
  const by = key => rows.find(r => r.key === key);
  assert.deepEqual([by('workspace.restomo.inviteWho').label, by('workspace.restomo.inviteWho').placeholder, by('workspace.restomo.inviteWho').value], ['Invite', 'GitHub username', 'lee-gh']);
  assert.equal(by('workspace.restomo.inviteWho').say, 'They get access to example-org/restomo-covort and to the code repos left on below, and Covort gives you one line to send them.');
  assert.deepEqual([by('workspace.restomo.give.restomo').label, by('workspace.restomo.give.restomo').value], ['Also give them example-org/restomo', true]);
  assert.equal(by('workspace.restomo.give.restomo_ios').value, false);
  assert.deepEqual([by('workspace.restomo.invite').label, by('workspace.restomo.invite').value], ['Send the invitations', 'Invite']);
  assert.deepEqual([by('workspace.restomo.joinPrompt').label, by('workspace.restomo.joinPrompt').value], ['Send this to lee-gh', 'Join me in Covort: a line.']);
  assert.deepEqual([by('workspace.restomo.copyPrompt').label, by('workspace.restomo.copyPrompt').value], ['Copy the line', 'Copy']);
  assert.deepEqual([by('workspace.restomo.person.upat_dev').label, by('workspace.restomo.person.upat_dev').value, by('workspace.restomo.person.upat_dev').dot], ['Pat', 'In Restomo.', '#8ccbff']);
  assert.equal(by('workspace.restomo.remove.ulee_gh').value, 'Press again to remove lee-gh');
  assert.deepEqual([by('workspace.restomo.githubToo').label, by('workspace.restomo.githubToo').value], ['Also on GitHub', 'org-reader can read example-org/restomo-covort through example-org.']);
  const later = rowsAre(team.slotRows({ ...view, now: 3000 }, ACT));
  assert.equal(later.find(r => r.key === 'workspace.restomo.remove.ulee_gh').value, 'Remove', 'the second press waits 10 s at most');
  const notAdmin = rowsAre(team.slotRows({ ...view, admin: false }, ACT));
  assert.equal(notAdmin.some(r => r.key.includes('.remove.')), false);
  const invite = notAdmin.find(r => r.key === 'workspace.restomo.invite');
  assert.deepEqual([invite.disabled, invite.note], [true, 'Only an admin of example-org/restomo-covort can invite or remove people there. An owner of example-org can make you one on GitHub.']);
  for (const row of rows) for (const text of [row.label, row.say, row.note, row.value].filter(v => typeof v === 'string')) assert.doesNotMatch(text, NO_EM_DASH_OR_BANG);
});

test('New workspace is a text row and an Add button, with its sentence', () => {
  const rows = rowsAre(team.newRows({ newName: 'Side' }, ACT));
  assert.deepEqual(rows.map(r => [r.key, r.label, r.kind, r.value]), [['workspace.new', 'New workspace', 'text', 'Side'], ['workspace.add', 'Add it', 'button', 'Add']]);
  assert.equal(rows[0].placeholder, 'Its name, such as Restomo');
  assert.equal(rows[0].say, 'A workspace is a project you share. Covort keeps its context, notes and mailbox in a private repo of its own, never in the code repos.');
});

test('a code repo of another owner than the Covort repo\'s is off by default and says so; chosenRepos gives only what is on', () => {
  const view = {
    id: 'restomo', title: 'Restomo', connected: true, covort: 'example-org/restomo-covort', admin: true, me: 'pat-dev', people: [],
    repos: ['example-org/restomo', 'Other-Org/payroll', 'EXAMPLE-ORG/restomo-ios'], give: {},
  };
  const rows = rowsAre(team.slotRows(view, ACT));
  const by = key => rows.find(r => r.key === key);
  assert.deepEqual([by('workspace.restomo.give.restomo').value, by('workspace.restomo.give.restomo').say], [true, undefined], 'the workspace\'s own owner: on');
  assert.equal(by('workspace.restomo.give.restomo_ios').value, true, 'the owner matches with case aside');
  assert.deepEqual([by('workspace.restomo.give.payroll').value, by('workspace.restomo.give.payroll').say], [false, 'Other-Org is not this workspace\'s owner.']);
  assert.deepEqual(team.chosenRepos(view.repos, view.covort, {}), ['example-org/restomo', 'EXAMPLE-ORG/restomo-ios'], 'another owner\'s repo is given only when turned on');
  assert.deepEqual(team.chosenRepos(view.repos, view.covort, { payroll: true, restomo: false }), ['Other-Org/payroll', 'EXAMPLE-ORG/restomo-ios']);
  assert.equal(rowsAre(team.slotRows({ ...view, give: { payroll: true } }, ACT)).find(r => r.key === 'workspace.restomo.give.payroll').value, true);
  assert.equal(team.SAY.notAdminSkip('Other-Org/payroll'), 'Covort did not give access to Other-Org/payroll, as you are not an admin of it on GitHub.');
});

test('Remove armed for someone Covort did not add to the Covort repo asks first, by name, under its button', () => {
  const view = {
    id: 'restomo', title: 'Restomo', connected: true, covort: 'example-org/restomo-covort', admin: true, me: 'pat-dev', repos: [],
    people: team.peopleOf(WS, null), armed: { login: 'lee-gh', until: 2000, ask: true }, now: 1000,
  };
  const remove = rowsAre(team.slotRows(view, ACT)).find(r => r.key === 'workspace.restomo.remove.ulee_gh');
  assert.deepEqual([remove.value, remove.note], ['Press again to remove lee-gh', 'Covort did not give lee-gh access to example-org/restomo-covort. Press again to remove them from it anyway.']);
  const plain = rowsAre(team.slotRows({ ...view, armed: { login: 'lee-gh', until: 2000 } }, ACT)).find(r => r.key === 'workspace.restomo.remove.ulee_gh');
  assert.equal(plain.note, undefined);
});

test('Create makes a workspace the person\'s own: the remote it derived set, and joined dropped, so its waiting context files go in', () => {
  const config = { person: { id: 'pat' }, workspaces: [{ id: 'restomo', remote: 'github.com/example-org/restomo-covort', joined: 'github.com/example-org/restomo-covort' }, { id: 'side', remote: '' }] };
  assert.deepEqual(team.ownEntry(config, 'restomo', '').workspaces[0], { id: 'restomo', remote: 'github.com/example-org/restomo-covort' });
  assert.deepEqual(team.ownEntry(config, 'side', 'github.com/pat-dev/side-covort').workspaces[1], { id: 'side', remote: 'github.com/pat-dev/side-covort' });
  assert.equal(config.workspaces[0].joined, 'github.com/example-org/restomo-covort', 'the config given is not changed');
});
