'use strict';
// lib/github.js: GitHub through `gh api` only, with the person's own gh sign-in. A stand-in for gh
// (test/fixtures/github/fake-gh.js) answers every call; the real gh never runs, nothing goes on the network, and no
// token is read, written or asked for. Logins and orgs are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const gh = require('../lib/github.js');
const { fakeGh, printed, GH_FILE, SCOPES } = require('./fixtures/github/fake-gh.js');

// Every gh call any test made, checked at the end: none asks gh for a token or a sign-in, none deletes a repo.
const ALL = [];
test.after(() => {
  for (const c of ALL) {
    assert.equal(c.args[0], 'api', 'only gh api is ever run');
    assert.ok(!c.args.includes('auth'), 'gh auth is never run');
    assert.ok(!c.args.includes('token'), 'no token is asked for');
    const deletesRepo = c.req.method === 'DELETE' && /^repos\/[^/]+\/[^/?]+$/.test(c.req.route);
    assert.equal(deletesRepo, false, 'no repo is ever deleted');
  }
});

/** A gh runner on the stand-in, recording into calls (and ALL). */
function ghOn(table, calls = []) {
  const run = fakeGh(table, { calls });
  const recorded = async (file, args, o) => {
    const r = await run(file, args, o);
    ALL.push(calls[calls.length - 1]);
    return r;
  };
  return { gh: gh.makeGh({ run: recorded, file: GH_FILE, env: { PATH: '' } }), calls };
}

const ME = { status: 200, headers: SCOPES, body: { login: 'pat-dev', name: 'Pat Dev', type: 'User' } };
const NOT_FOUND = { status: 404, body: { message: 'Not Found' } };
// The at sign is put in at run time, so the repo's scan never reads an address here as an email.
const AT = '@';
// What api puts before the method of every call.
const HEAD = Object.freeze(['api', '-i', '--hostname', 'github.com', '-X']);
const SSO_URL = 'https://github.com/orgs/example-org/sso?authorization_request=A1B2';

// ---------- finding gh ----------

test('findGh takes the first gh in a PATH folder named with its drive, and never a bare name or a relative folder', () => {
  const root = os.tmpdir();
  const a = path.join(root, 'aidinal-gh-a');
  const b = path.join(root, 'aidinal-gh-b');
  const file = dir => path.join(dir, process.platform === 'win32' ? 'gh.exe' : 'gh');
  const env = { Path: ['tools', '.', `"${a}"`, b].join(path.delimiter) };
  const seen = [];
  const exists = f => { seen.push(f); return f === file(b) || f === file(a); };
  assert.equal(gh.findGh(env, { exists }), file(a));
  assert.ok(seen.every(f => path.isAbsolute(f)), 'only full paths are looked at');
  assert.equal(gh.findGh(env, { exists: f => f === file(b) }), file(b));
  assert.equal(gh.findGh(env, { exists: () => false }), '');
  assert.equal(gh.findGh({}, { exists: () => true }), '', 'no PATH and no Program Files gives nothing, never a bare gh');
  assert.equal(gh.findGh(null, { exists: () => true }), '');
});

test('findGh falls back to the GitHub CLI folder in Program Files on Windows', { skip: process.platform !== 'win32' }, () => {
  const pf = path.join(os.tmpdir(), 'aidinal-program-files');
  const want = path.join(pf, 'GitHub CLI', 'gh.exe');
  assert.equal(gh.findGh({ PATH: '', ProgramFiles: pf }, { exists: f => f === want }), want);
  assert.equal(gh.findGh({ PATH: '', PROGRAMFILES: pf }, { exists: f => f === want }), want, 'the name is read whatever its case');
  assert.equal(gh.findGh({ PATH: '', ProgramFiles: 'relative' }, { exists: () => true }), '', 'a Program Files that is not a full path is not used');
});

// ---------- the runner ----------

test('makeGh runs gh by its full path with an argument list, no window, 30 s and the quiet environment', async () => {
  const calls = [];
  const run = async (file, args, o) => { calls.push({ file, args, ...o }); return { code: 0, stdout: printed(200, { body: {} }), stderr: '', timedOut: false }; };
  const env = {
    PATH: 'x', Gh_Host: 'evil.example.com', GH_PAGER: 'less', PAGER: 'more', GH_BROWSER: 'b', BROWSER: 'b', GH_EDITOR: 'e', EDITOR: 'e', VISUAL: 'v',
    GH_DEBUG: 'api', DEBUG: '1', GH_FORCE_TTY: '1', CLICOLOR_FORCE: '1', KEEP_ME: 'yes',
  };
  const runner = gh.makeGh({ run, file: GH_FILE, env });
  await runner(['api', '-i', '--hostname', 'github.com', '-X', 'GET', 'user']);
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.file, GH_FILE);
  assert.deepEqual(c.args, ['api', '-i', '--hostname', 'github.com', '-X', 'GET', 'user']);
  assert.equal(c.timeout, 30000);
  assert.ok(path.isAbsolute(c.cwd), 'gh starts in a full folder');
  const keys = Object.keys(c.env).map(k => k.toUpperCase());
  for (const gone of ['GH_HOST', 'GH_PAGER', 'PAGER', 'GH_BROWSER', 'BROWSER', 'GH_EDITOR', 'EDITOR', 'VISUAL', 'GH_DEBUG', 'DEBUG', 'GH_FORCE_TTY', 'CLICOLOR_FORCE']) {
    assert.ok(!keys.includes(gone), `${gone} is dropped`);
  }
  assert.equal(c.env.GH_PROMPT_DISABLED, '1');
  assert.equal(c.env.GH_NO_UPDATE_NOTIFIER, '1');
  assert.equal(c.env.GH_SPINNER_DISABLED, '1');
  assert.equal(c.env.NO_COLOR, '1');
  assert.equal(c.env.KEEP_ME, 'yes', 'the rest of the person\'s environment is kept');
});

test('makeGh starts nothing and says noGh when gh is not on this computer', async () => {
  let ran = 0;
  const runner = gh.makeGh({ run: async () => { ran += 1; return {}; }, env: { PATH: '' } });
  const r = await runner([...HEAD, 'GET', 'user']);
  assert.equal(r.noGh, true);
  assert.equal(ran, 0);
});

test('makeGh runs only the layout api builds, for the calls Covort makes: no repo delete, graphql, file read or token', async () => {
  let ran = 0;
  const runner = gh.makeGh({ run: async () => { ran += 1; return { code: 0, stdout: '', stderr: '' }; }, file: GH_FILE, env: {} });
  const refused = [
    ['auth', 'token'], ['auth', 'login'], ['auth', 'refresh'], ['auth', 'setup-git'], ['repo', 'delete', 'example-org/x'],
    ['api', '-X', 'DELETE', 'repos/example-org/x'], ['api', '-X', 'delete', 'repos/example-org/x/'], ['api', '--method', 'DELETE', 'repos/example-org/x?a=1'],
    ['api', 'graphql', '-f', 'query=x'], ['api', '--input', 'secret.json', 'user'], ['api', '-F', 'body=@secret.txt', 'user'], ['api', '--field', 'a=@x', 'user'],
    ['api', 'user\u0000'], 'api user', [], ['api', 'auth', 'token'],
    [...HEAD, '-XDELETE', 'repos/example-org/x'], ['api', '-i', '--hostname', 'github.com', '--method=DELETE', 'repos/example-org/x'],
    [...HEAD, 'GET', '--input=secret.json', 'user'], [...HEAD, 'POST', 'user/repos', '--field=a=@x'], [...HEAD, 'POST', 'user/repos', '-F', 'a=@x'],
    [...HEAD, 'DELETE', 'repos/example-org/x//'], [...HEAD, 'DELETE', 'REPOS/example-org/x'], [...HEAD, 'DELETE', 'repos/example-org/x'],
    [...HEAD, 'PATCH', 'repos/example-org/x', '-f', 'visibility=public'], [...HEAD, 'DELETE', 'repos/example-org/x/git/refs/heads/main'],
    [...HEAD, 'DELETE', 'orgs/example-org/members/pat-dev'], [...HEAD, 'GET', 'repos//x'], [...HEAD, 'GET', 'user', '-f'], [...HEAD, 'GET', 'user', '-q', '.token'],
    ['api', '-i', '--hostname', 'evil.example.com', '-X', 'GET', 'user'], [...HEAD, 'GET', '-H', 'Accept: text/html', 'user'],
  ];
  for (const args of refused) {
    const r = await runner(args);
    assert.equal(r.refused, true, `refused: ${JSON.stringify(args)}`);
    assert.notEqual(r.code, 0);
  }
  assert.equal(ran, 0, 'none of them started gh');
  for (const ok of [[...HEAD, 'GET', 'user'], [...HEAD, 'GET', '-H', 'Accept: application/vnd.github.raw', 'repos/example-org/ops-covort/contents/JOIN.md?ref=main'],
    [...HEAD, 'POST', 'orgs/example-org/repos', '-f', 'name=ops-covort', '-F', 'private=true']]) {
    assert.equal((await runner(ok)).refused, undefined, JSON.stringify(ok));
  }
});

test('lib/github.js never names a token variable or a gh auth command of its own', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'lib', 'github.js'), 'utf8');
  assert.doesNotMatch(text, /GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN/);
  assert.doesNotMatch(text, /\[\s*'auth'/, 'no argument list starts with auth');
  assert.doesNotMatch(text, /console\.log/);
});

// ---------- reading gh's -i output ----------

test('parseResponse reads the status line, the headers by lowercase name, and the body', () => {
  const r = gh.parseResponse(printed(200, { headers: { 'X-Oauth-Scopes': 'repo, gist', 'X-Github-Request-Id': 'AB' }, body: { login: 'pat-dev' } }));
  assert.equal(r.status, 200);
  assert.equal(r.headers['x-oauth-scopes'], 'repo, gist');
  assert.equal(r.headers['x-github-request-id'], 'AB');
  assert.equal(JSON.parse(r.body).login, 'pat-dev');
  const none = gh.parseResponse(printed(204));
  assert.equal(none.status, 204);
  assert.equal(none.body, '');
  const http1 = gh.parseResponse('HTTP/1.1 404 Not Found\nContent-Type: text/plain\n\nNo such thing');
  assert.equal(http1.status, 404);
  assert.equal(http1.body, 'No such thing');
  const bare = gh.parseResponse('{"a":1}');
  assert.equal(bare.status, 0);
  assert.equal(bare.body, '{"a":1}');
  assert.equal(gh.parseResponse(undefined).status, 0);
  const colored = gh.parseResponse('\u001b[1;34mHTTP/2.0 200 OK\u001b[0m\n\u001b[1;34mX-Oauth-Scopes\u001b[0m: repo\r\n\r\n{}');
  assert.equal(colored.status, 200, 'color codes are stripped');
  assert.equal(colored.headers['x-oauth-scopes'], 'repo');
  const twice = gh.parseResponse('HTTP/2.0 200 OK\nVary: a\r\nvary: b\r\n\r\n');
  assert.equal(twice.headers.vary, 'a, b');
  const dirty = gh.parseResponse('HTTP/2.0 200 OK\nX-Note: a\u0007b\u202ec\r\n\r\n');
  assert.equal(dirty.headers['x-note'], 'abc', 'control and direction characters are removed from headers');
});

test('scopesOf gives the classic scopes, [] for none, and null when there is no such header (a fine-grained sign-in)', () => {
  assert.deepEqual(gh.scopesOf({ 'x-oauth-scopes': 'gist, read:org, repo' }), ['gist', 'read:org', 'repo']);
  assert.deepEqual(gh.scopesOf({ 'X-OAuth-Scopes': 'repo' }), ['repo']);
  assert.deepEqual(gh.scopesOf({ 'x-oauth-scopes': '' }), []);
  assert.equal(gh.scopesOf({}), null);
  assert.equal(gh.scopesOf(null), null);
  assert.deepEqual(gh.scopesOf({ 'x-oauth-scopes': 'repo, <b>bad</b>, admin:org' }), ['repo', 'admin:org'], 'a scope that is not a scope name is dropped');
});

// ---------- api ----------

test('api sends gh api -i --hostname github.com -X <method> <route> with -f for text, -F for true, false and numbers', async () => {
  const { gh: run, calls } = ghOn({ 'POST orgs/example-org/repos': { status: 201, body: { full_name: 'example-org/ops-covort' } } });
  const r = await gh.api(run, 'post', 'orgs/example-org/repos', { fields: { name: 'ops-covort', private: true, per_page: 5 } });
  assert.equal(r.ok, true);
  assert.equal(r.status, 201);
  assert.equal(r.data.full_name, 'example-org/ops-covort');
  assert.deepEqual(calls[0].args, ['api', '-i', '--hostname', 'github.com', '-X', 'POST', 'orgs/example-org/repos', '-f', 'name=ops-covort', '-F', 'private=true', '-F', 'per_page=5']);
  const raw = await gh.api(run, 'GET', 'repos/example-org/x/contents/JOIN.md?ref=main', { accept: 'application/vnd.github.raw' });
  assert.equal(raw.ok, false);
  assert.deepEqual(calls[1].args.slice(4, 9), ['-X', 'GET', '-H', 'Accept: application/vnd.github.raw', 'repos/example-org/x/contents/JOIN.md?ref=main']);
});

test('api refuses a method, route, field or Accept it does not know, before gh runs', async () => {
  const { gh: run, calls } = ghOn({});
  const bad = [
    ['TRACE', 'user', {}], ['GET', '', {}], ['GET', '-X', {}], ['GET', '/user', {}], ['GET', 'repos/a/../b', {}], ['GET', 'repos/{owner}/{repo}', {}],
    ['GET', 'repos/a/b c', {}], ['GET', 'graphql', {}], ['GET', 'repos/a/./b', {}], ['GET', 'https://evil.example.com/x', {}],
    ['POST', 'user/repos', { fields: { 'bad key': 'x' } }], ['POST', 'user/repos', { fields: { name: 'two\nlines' } }],
    ['POST', 'user/repos', { fields: { name: '@file' } }], ['POST', 'user/repos', { fields: { name: { a: 1 } } }], ['POST', 'user/repos', { fields: { n: 1.5 } }],
    ['GET', 'user', { accept: 'text/html' }], ['GET', 'user', { accept: 'application/vnd.github.raw\nX-Evil: 1' }],
    ['PATCH', 'repos/example-org/x', { fields: { visibility: 'public' } }], ['DELETE', 'orgs/example-org/members/pat-dev', {}], ['DELETE', 'repos/example-org/x', {}],
    ['DELETE', 'repos/example-org/x/git/refs/heads/main', {}], ['GET', 'repos//x', {}], ['GET', 'user/repos?affiliation=owner', {}],
  ];
  for (const [method, route, o] of bad) {
    const r = await gh.api(run, method, route, o);
    assert.equal(r.ok, false, `${method} ${route} ${JSON.stringify(o)}`);
    assert.equal(r.kind, 'shape');
    assert.ok(r.why.length > 10);
  }
  assert.equal(calls.length, 0);
  const noRunner = await gh.api(null, 'GET', 'user');
  assert.equal(noRunner.ok, false);
});

test('api never throws: a runner that throws or answers nothing becomes a failed result', async () => {
  const throwing = async () => { throw new Error('boom'); };
  const r = await gh.api(throwing, 'GET', 'user');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'failed');
  const empty = await gh.api(async () => undefined, 'GET', 'user');
  assert.equal(empty.ok, false);
});

test('a gh that is missing, not signed in, slow or refused is one sentence each, with the button named', async () => {
  const missing = await gh.me(gh.makeGh({ run: async () => ({}), env: { PATH: '' } }), { button: 'Create' });
  assert.equal(missing.kind, 'noGh');
  assert.equal(missing.why, 'Covort uses the GitHub CLI for this, and it is not on this computer. Install it with winget install --id GitHub.cli -e, run gh auth login once, start Covort again, then press Create again.');
  const notLogged = { code: 4, stdout: '', stderr: 'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the environment variable with a GitHub API authentication token.\n' };
  const out = await gh.me(ghOn({ 'GET user': notLogged }).gh, { button: 'Join' });
  assert.equal(out.kind, 'signedOut');
  assert.equal(out.why, 'The GitHub CLI on this computer is not signed in. Run gh auth login in a terminal, then press Join again.');
  const loggedOut = await gh.me(ghOn({ 'GET user': { code: 1, stderr: 'You are not logged into any GitHub hosts.' } }).gh, { button: 'Join' });
  assert.equal(loggedOut.kind, 'signedOut');
  const unauthorized = await gh.me(ghOn({ 'GET user': { status: 401, body: { message: 'Bad credentials' } } }).gh, { button: 'Invite' });
  assert.equal(unauthorized.kind, 'signedOut');
  assert.match(unauthorized.why, /press Invite again\.$/);
  const slow = await gh.me(ghOn({ 'GET user': { timedOut: true } }).gh, { button: 'Create' });
  assert.equal(slow.kind, 'timeout');
  assert.equal(slow.why, 'GitHub did not say who you are signed in as (it took longer than 30 seconds to answer).');
  const plain = await gh.me(ghOn({ 'GET user': notLogged }).gh);
  assert.match(plain.why, /then press the button again\.$/, 'without a button the sentence still reads');
});

test('a sign-in without the repo scope is refused before any change, and one without read:org skips the org checks', async () => {
  const noRepo = await gh.me(ghOn({ 'GET user': { ...ME, headers: { 'X-Oauth-Scopes': 'gist, read:org' } } }).gh, { button: 'Invite' });
  assert.equal(noRepo.ok, false);
  assert.equal(noRepo.kind, 'scope');
  assert.equal(noRepo.why, 'Your GitHub CLI sign-in cannot make or share private repos. Run gh auth refresh -h github.com -s repo in a terminal, then press Invite again.');
  const noOrg = await gh.me(ghOn({ 'GET user': { ...ME, headers: { 'X-Oauth-Scopes': 'repo' } } }).gh);
  assert.equal(noOrg.ok, true);
  assert.equal(noOrg.readOrg, false);
  const adminOrg = await gh.me(ghOn({ 'GET user': { ...ME, headers: { 'X-Oauth-Scopes': 'repo, admin:org' } } }).gh);
  assert.equal(adminOrg.readOrg, true, 'admin:org includes read:org');
  const fine = await gh.me(ghOn({ 'GET user': { ...ME, headers: {} } }).gh);
  assert.equal(fine.ok, true, 'a fine-grained sign-in with no scopes header acts');
  assert.equal(fine.scopes, null);
  assert.equal(fine.readOrg, true);
  const ok = await gh.me(ghOn({ 'GET user': ME }).gh);
  assert.deepEqual({ ok: ok.ok, login: ok.login, name: ok.name, readOrg: ok.readOrg }, { ok: true, login: 'pat-dev', name: 'Pat Dev', readOrg: true });
  assert.deepEqual(ok.scopes, ['gist', 'read:org', 'repo']);
  assert.equal(gh.sentences.noReadOrg('example-org', 'example-org/ops-covort'), 'Covort could not check who in example-org can read example-org/ops-covort, as your GitHub CLI sign-in lacks read:org.');
});

test('the text GitHub sends loses every invisible character, filler and direction mark', async () => {
  const hidden = ['\u061c', '\u180e', '\u3164', '\uffa0', '\u2800', '\u034f', '\ufe0f', '\u200d', '\u{e0041}', '\u{e0100}'].join('');
  const r = await gh.me(ghOn({ 'GET user': { ...ME, body: { login: 'pat-dev', name: `Pat${hidden}Dev` } } }).gh);
  assert.equal(r.name, 'PatDev');
  assert.equal('a\u3164b'.replace(gh.HIDDEN, ''), 'ab');
});

test('me refuses a login GitHub sent back that is not a GitHub name, and cleans the name', async () => {
  const odd = await gh.me(ghOn({ 'GET user': { ...ME, body: { login: '../x', name: 'Pat' } } }).gh);
  assert.equal(odd.ok, false);
  const dirty = await gh.me(ghOn({ 'GET user': { ...ME, body: { login: 'pat-dev', name: 'Pat\u0000 \u202eDev\u0007' } } }).gh);
  assert.equal(dirty.name, 'Pat Dev');
  const none = await gh.me(ghOn({ 'GET user': { ...ME, body: { login: 'pat-dev', name: null } } }).gh);
  assert.equal(none.name, 'pat-dev');
});

test('a 403 with single sign-on asked names the org and shows its address as text', async () => {
  const sso = { status: 403, headers: { 'X-Github-Sso': `required; url=${SSO_URL}` }, body: { message: 'Resource protected by organization SAML enforcement.' } };
  const r = await gh.repoInfo(ghOn({ 'GET repos/example-org/ops-covort': sso }).gh, 'example-org', 'ops-covort', { button: 'Create' });
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'sso');
  assert.equal(r.ssoUrl, SSO_URL);
  assert.equal(r.why, `example-org asks for single sign-on. Authorize your GitHub CLI sign-in for example-org on GitHub at ${SSO_URL}, then press Create again.`);
  assert.equal(gh.sentences.sso('example-org', 'Create'), 'example-org asks for single sign-on. Authorize your GitHub CLI sign-in for example-org on GitHub, then press Create again.');
  const evil = { ...sso, headers: { 'X-Github-Sso': 'required; url=https://evil.example.com/login' } };
  const r2 = await gh.repoInfo(ghOn({ 'GET repos/example-org/ops-covort': evil }).gh, 'example-org', 'ops-covort', { button: 'Create' });
  assert.equal(r2.ssoUrl, '', 'an address that is not on github.com is never shown');
  assert.doesNotMatch(r2.why, /evil/);
});

test('any other refusal is "GitHub did not <do it> (<message>)", cut at 160 characters, cleaned and with secrets taken out', async () => {
  const long = `Validation Failed ${'x'.repeat(300)}`;
  const r = await gh.repoInfo(ghOn({ 'GET repos/example-org/x': { status: 500, body: { message: long } } }).gh, 'example-org', 'x');
  assert.equal(r.kind, 'http');
  assert.match(r.why, /^GitHub did not show example-org\/x \(Validation Failed x+…?\)\.$/);
  const said = /\((.*)\)\.$/.exec(r.why)[1];
  assert.ok(said.length <= 160, `cut at 160, got ${said.length}`);
  const token = `gh${'p'}_${'A1b2C3d4E5'.repeat(4)}`;
  const leaky = await gh.repoInfo(ghOn({ 'GET repos/example-org/x': { status: 500, body: { message: `bad \u0007 ${token}` } } }).gh, 'example-org', 'x');
  assert.doesNotMatch(leaky.why, new RegExp(token));
  assert.doesNotMatch(leaky.why, /\u0007/);
  const errs = await gh.repoInfo(ghOn({ 'GET repos/example-org/x': { status: 500, body: { message: 'Validation Failed', errors: [{ message: 'name is too long' }] } } }).gh, 'example-org', 'x');
  assert.match(errs.why, /Validation Failed: name is too long/);
  const stderrOnly = await gh.repoInfo(ghOn({ 'GET repos/example-org/x': { code: 1, stderr: 'error connecting to api.github.com\ncheck your internet connection' } }).gh, 'example-org', 'x');
  assert.equal(stderrOnly.kind, 'failed');
  assert.equal(stderrOnly.why, 'GitHub did not show example-org/x (error connecting to api.github.com).');
  assert.equal(gh.sentences.failed('make example-org/x', ''), 'GitHub did not make example-org/x.');
});

// ---------- shapes ----------

test('owners, logins and repos are checked by GitHub\'s name rules, and ids are digits', () => {
  for (const ok of ['pat-dev', 'example-org', 'A1', 'a'.repeat(39), 'a-b-c']) assert.ok(gh.LOGIN.test(ok), ok);
  for (const bad of ['..', '-x', 'x-', 'a/b', 'a--b', '', 'a'.repeat(40), 'a b', 'a.b', 'a_b', '{owner}', 'é']) assert.ok(!gh.LOGIN.test(bad), bad);
  assert.equal(gh.OWNER.source, gh.LOGIN.source);
  for (const ok of ['restomo', 'restomo-covort', 'a.b_c-d', 'x'.repeat(100), '.github']) assert.ok(gh.isRepoName(ok), ok);
  for (const bad of ['.', '..', 'a/b', '', 'x'.repeat(101), 'a b', '{repo}', 'a?b']) assert.ok(!gh.isRepoName(bad), bad);
  assert.ok(gh.REPO.test('restomo'));
  assert.ok(gh.ID.test('123456'));
  assert.ok(!gh.ID.test('12a'));
});

test('every call refuses a bad owner, repo, login or id before gh runs', async () => {
  const { gh: run, calls } = ghOn({});
  const results = await Promise.all([
    gh.ownerKind(run, '-x'), gh.repoInfo(run, 'a/b', 'x'), gh.repoInfo(run, 'pat-dev', '..'), gh.createRepo(run, { owner: '..', name: 'ops-covort', org: true }),
    gh.basePermission(run, 'a b'), gh.hasAccess(run, 'example-org', 'x', '-x'), gh.grant(run, 'example-org', 'x', 'a/b'),
    gh.revoke(run, 'example-org', 'x', '..', { me: 'pat-dev' }), gh.invitationsOf(run, 'example-org', '.'), gh.cancelInvitation(run, 'example-org', 'x', '12a'),
    gh.orgMember(run, 'example-org', '..'), gh.collaborators(run, '..', 'x'), gh.acceptInvitation(run, '1; rm'), gh.readFile(run, 'example-org', 'x', '../secret'),
    gh.readFile(run, 'example-org', 'x', '.git/config'), gh.readFile(run, 'example-org', 'x', 'a//b'), gh.readFile(run, 'example-org', 'x', 'docs/con.md'), gh.readFile(run, 'example-org', 'x', 'NUL'), gh.myRepos(run, { suffix: '/x' }),
  ]);
  for (const r of results) {
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.kind, 'shape');
  }
  assert.equal(calls.length, 0, 'gh never ran');
});

test('parseRepo reads Owner/repo, github.com/Owner/repo and an https or ssh address, and nothing else', () => {
  const want = { owner: 'Restomo', name: 'restomo-covort' };
  for (const s of ['Restomo/restomo-covort', ' github.com/Restomo/restomo-covort ', 'https://github.com/Restomo/restomo-covort', 'https://github.com/Restomo/restomo-covort.git',
    'https://github.com/Restomo/restomo-covort/', `git${AT}github.com:Restomo/restomo-covort.git`, `ssh://git${AT}github.com/Restomo/restomo-covort.git`, 'https://www.github.com/Restomo/restomo-covort']) {
    assert.deepEqual(gh.parseRepo(s), want, s);
  }
  for (const s of ['', 'restomo', 'gitlab.com/Restomo/x', 'https://evil.example.com/Restomo/x', 'Restomo/x/y', '../x', '-x/y', 'a/..', 'http://github.com/a/b',
    `https://user:pass${AT}github.com/a/b`, 'a b/c', null, 42, 'github.com/a/b?x=1']) {
    assert.equal(gh.parseRepo(s), null, String(s));
  }
});

// ---------- the calls ----------

test('ownerKind tells an organization from a user, and says when there is no such account', async () => {
  const run = ghOn({ 'GET users/example-org': { status: 200, body: { login: 'example-org', type: 'Organization' } }, 'GET users/pat-dev': { status: 200, body: { login: 'pat-dev', type: 'User' } } }).gh;
  assert.deepEqual(await gh.ownerKind(run, 'example-org'), { ok: true, type: 'Organization', login: 'example-org' });
  assert.equal((await gh.ownerKind(run, 'pat-dev')).type, 'User');
  const none = await gh.ownerKind(run, 'nobody-here');
  assert.equal(none.ok, false);
  assert.equal(none.kind, 'notFound');
  assert.equal(none.why, 'GitHub has no account called nobody-here.');
  const odd = await gh.ownerKind(ghOn({ 'GET users/x': { status: 200, body: { login: 'x', type: 'Bot' } } }).gh, 'x');
  assert.equal(odd.ok, false);
});

test('repoInfo gives exists, private, admin and push, and a 404 is a repo that is missing or out of reach', async () => {
  const run = ghOn({
    'GET repos/example-org/ops-covort': { status: 200, body: { full_name: 'example-org/ops-covort', private: true, permissions: { admin: true, push: true, pull: true }, owner: { login: 'example-org', type: 'Organization' } } },
    'GET repos/example-org/open': { status: 200, body: { full_name: 'example-org/open', private: false, permissions: { admin: false, push: true } } },
    'GET repos/example-org/view': { status: 200, body: { full_name: 'example-org/view', private: true } },
  }).gh;
  const a = await gh.repoInfo(run, 'example-org', 'ops-covort');
  assert.deepEqual({ ok: a.ok, exists: a.exists, private: a.private, admin: a.admin, push: a.push, repo: a.repo, ownerType: a.ownerType },
    { ok: true, exists: true, private: true, admin: true, push: true, repo: 'example-org/ops-covort', ownerType: 'Organization' });
  const b = await gh.repoInfo(run, 'example-org', 'open');
  assert.deepEqual([b.private, b.admin, b.push], [false, false, true]);
  const c = await gh.repoInfo(run, 'example-org', 'view');
  assert.deepEqual([c.private, c.admin, c.push], [true, false, false], 'no permissions given is no permission');
  const d = await gh.repoInfo(run, 'example-org', 'missing');
  assert.deepEqual({ ok: d.ok, exists: d.exists, private: d.private, admin: d.admin, push: d.push }, { ok: true, exists: false, private: false, admin: false, push: false });
});

test('createRepo makes a private repo in an org or in your own account, with no issues, wiki or projects', async () => {
  const calls = [];
  const run = ghOn({
    'POST orgs/example-org/repos': { status: 201, body: { full_name: 'example-org/ops-covort', private: true } },
    'POST user/repos': { status: 201, body: { full_name: 'pat-dev/ops-covort', private: true } },
  }, calls).gh;
  const org = await gh.createRepo(run, { owner: 'example-org', name: 'ops-covort', org: true, description: 'The private Covort repo of X.' });
  assert.deepEqual({ ok: org.ok, created: org.created, repo: org.repo }, { ok: true, created: true, repo: 'example-org/ops-covort' });
  assert.deepEqual(calls[0].req.fields, { name: 'ops-covort', description: 'The private Covort repo of X.' });
  assert.deepEqual(calls[0].req.typed, { private: 'true', has_issues: 'false', has_wiki: 'false', has_projects: 'false' });
  const mine = await gh.createRepo(run, { owner: 'pat-dev', name: 'ops-covort', org: false, me: 'Pat-Dev' });
  assert.equal(mine.repo, 'pat-dev/ops-covort');
  assert.equal(calls[1].req.route, 'user/repos');
  assert.equal(calls[1].req.fields.description, 'The private Covort repo of a workspace. It holds no code.', 'a plain description by default');
  const at = await gh.createRepo(run, { owner: 'example-org', name: 'ops-covort', org: true, description: '@home team' });
  assert.equal(at.ok, true);
  assert.equal(calls[2].req.fields.description, 'home team');
});

test('createRepo refuses another name than <id>-covort, someone else\'s account, and never makes one twice', async () => {
  const calls = [];
  const run = ghOn({
    'POST orgs/example-org/repos': { status: 422, body: { message: 'Repository creation failed.', errors: [{ resource: 'Repository', code: 'custom', field: 'name', message: 'name already exists on this account' }] } },
    'POST orgs/locked-org/repos': { status: 403, body: { message: 'You need admin access to the organization before adding a repository to it.' } },
    'POST orgs/strict-org/repos': { status: 422, body: { message: 'Visibility can\'t be private.' } },
  }, calls).gh;
  const named = await gh.createRepo(run, { owner: 'example-org', name: 'restomo', org: true });
  assert.equal(named.kind, 'shape');
  assert.equal(named.why, 'Covort makes only repos whose name ends in -covort, so teammates\' Covort finds them.');
  assert.equal(gh.sentences.nameIt('restomo'), 'Name it restomo-covort, so teammates\' Covort finds it.');
  const other = await gh.createRepo(run, { owner: 'someone-else', name: 'ops-covort', org: false, me: 'pat-dev' });
  assert.equal(other.why, 'Covort makes the repo only in your own account or an organization you belong to.');
  const noMe = await gh.createRepo(run, { owner: 'pat-dev', name: 'ops-covort', org: false });
  assert.equal(noMe.ok, false);
  assert.equal(calls.length, 0, 'refused before gh ran');
  const twice = await gh.createRepo(run, { owner: 'example-org', name: 'ops-covort', org: true });
  assert.equal(twice.ok, false);
  assert.equal(twice.kind, 'exists');
  assert.equal(twice.why, 'example-org/ops-covort is already on GitHub, so Covort did not make it again.');
  for (const org of ['locked-org', 'strict-org']) {
    const refused = await gh.createRepo(run, { owner: org, name: 'ops-covort', org: true });
    assert.equal(refused.kind, 'refused');
    assert.equal(refused.why, `GitHub did not let you make a repo in ${org}. An owner of ${org} can make ops-covort as a private repo and add you as its admin, then press Create again.`);
  }
});

test('basePermission reads the org\'s base permission, or null when GitHub does not say', async () => {
  const run = ghOn({ 'GET orgs/example-org': { status: 200, body: { login: 'example-org', default_repository_permission: 'read' } }, 'GET orgs/quiet-org': { status: 200, body: { login: 'quiet-org' } } }).gh;
  assert.deepEqual(await gh.basePermission(run, 'example-org'), { ok: true, permission: 'read' });
  assert.deepEqual(await gh.basePermission(run, 'quiet-org'), { ok: true, permission: null });
  const odd = await gh.basePermission(ghOn({ 'GET orgs/x': { status: 200, body: { default_repository_permission: 'everything' } } }).gh, 'x');
  assert.equal(odd.permission, null);
});

test('hasAccess is 204 yes and 404 no', async () => {
  const run = ghOn({ 'GET repos/example-org/x/collaborators/pat-dev': { status: 204 } }).gh;
  assert.deepEqual(await gh.hasAccess(run, 'example-org', 'x', 'pat-dev'), { ok: true, access: true });
  assert.deepEqual(await gh.hasAccess(run, 'example-org', 'x', 'sam-dev'), { ok: true, access: false });
});

test('grant never sends a PUT for someone who has access already, so their permission is never changed', async () => {
  const calls = [];
  const run = ghOn({ 'GET repos/example-org/x/collaborators/pat-dev': { status: 204 } }, calls).gh;
  const r = await gh.grant(run, 'example-org', 'x', 'pat-dev');
  assert.deepEqual({ ok: r.ok, invited: r.invited, already: r.already, granted: r.granted, had: r.had }, { ok: true, invited: false, already: true, granted: false, had: true });
  assert.ok(calls.every(c => c.req.method === 'GET'), 'nothing written');
});

test('grant sends permission=push: 201 is an invitation, 204 is access through the org, and 403 or 422 is refused', async () => {
  const calls = [];
  const run = ghOn({
    'GET repos/example-org/x/invitations?per_page=100': { status: 200, body: [] },
    'GET repos/example-org/y/invitations?per_page=100': { status: 200, body: [] },
    'PUT repos/example-org/x/collaborators/new-dev': { status: 201, body: { id: 77, invitee: { login: 'new-dev' } } },
    'PUT repos/example-org/x/collaborators/org-owner': { status: 204 },
    'PUT repos/example-org/x/collaborators/blocked-dev': { status: 422, body: { message: 'Validation Failed', errors: [{ message: 'Outside collaborators are not allowed' }] } },
    'PUT repos/example-org/y/collaborators/new-dev': { status: 403, body: { message: 'Must have admin rights to Repository.' } },
  }, calls).gh;
  const invited = await gh.grant(run, 'example-org', 'x', 'new-dev');
  assert.deepEqual({ ok: invited.ok, invited: invited.invited, already: invited.already, granted: invited.granted, had: invited.had }, { ok: true, invited: true, already: false, granted: true, had: false });
  const put = calls.find(c => c.req.method === 'PUT');
  assert.deepEqual(put.req.fields, { permission: 'push' });
  assert.deepEqual(calls.slice(0, 2).map(c => c.req.route), ['repos/example-org/x/collaborators/new-dev', 'repos/example-org/x/invitations?per_page=100'], 'the access and the invitations are looked at first');
  assert.equal(calls.indexOf(put), 2);
  const owner = await gh.grant(run, 'example-org', 'x', 'org-owner');
  assert.deepEqual([owner.invited, owner.already, owner.granted], [false, true, true]);
  const blocked = await gh.grant(run, 'example-org', 'x', 'blocked-dev', { button: 'Invite' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.kind, 'refused');
  assert.equal(blocked.why, 'GitHub did not give blocked-dev access to example-org/x (Validation Failed: Outside collaborators are not allowed).');
  const notAdmin = await gh.grant(run, 'example-org', 'y', 'new-dev');
  assert.equal(notAdmin.kind, 'notAdmin');
  assert.equal(notAdmin.why, 'Only an admin of example-org/y can invite or remove people there. An owner of example-org can make you one on GitHub.');
});

test('grant sends nothing for someone with an invitation waiting, so an invitation a person sent is never changed', async () => {
  const calls = [];
  const run = ghOn({ 'GET repos/example-org/x/invitations?per_page=100': { status: 200, body: [{ id: 9, invitee: { login: 'New-Dev' }, permissions: 'admin' }] } }, calls).gh;
  const r = await gh.grant(run, 'example-org', 'x', 'new-dev');
  assert.deepEqual({ ok: r.ok, invited: r.invited, already: r.already, granted: r.granted, had: r.had, pending: r.pending }, { ok: true, invited: true, already: false, granted: false, had: false, pending: true });
  assert.ok(calls.every(c => c.req.method === 'GET'), 'no PUT');
  const blind = await gh.grant(ghOn({ 'GET repos/example-org/x/invitations?per_page=100': { status: 403, body: { message: 'Must have admin rights to Repository.' } } }).gh, 'example-org', 'x', 'new-dev');
  assert.equal(blind.kind, 'notAdmin', 'without the invitations look nothing is sent');
});

test('revoke never takes yourself, needs to know who you are, and a 404 removed nothing', async () => {
  const calls = [];
  const run = ghOn({ 'DELETE repos/example-org/x/collaborators/new-dev': { status: 204 }, 'DELETE repos/example-org/y/collaborators/new-dev': { status: 403, body: { message: 'Must have admin rights to Repository.' } } }, calls).gh;
  const self = await gh.revoke(run, 'example-org', 'x', 'Pat-Dev', { me: 'pat-dev' });
  assert.equal(self.ok, false);
  assert.equal(self.kind, 'self');
  assert.equal(self.why, 'You cannot remove yourself here.');
  const blind = await gh.revoke(run, 'example-org', 'x', 'new-dev');
  assert.equal(blind.ok, false);
  assert.equal(calls.length, 0);
  assert.deepEqual(await gh.revoke(run, 'example-org', 'x', 'new-dev', { me: 'pat-dev' }), { ok: true, removed: true });
  assert.deepEqual(await gh.revoke(run, 'example-org', 'x', 'gone-dev', { me: 'pat-dev' }), { ok: true, removed: false });
  const notAdmin = await gh.revoke(run, 'example-org', 'y', 'new-dev', { me: 'pat-dev' });
  assert.equal(notAdmin.kind, 'notAdmin');
});

test('invitationsOf and cancelInvitation list and take back a repo\'s pending invitations', async () => {
  const calls = [];
  const run = ghOn({
    'GET repos/example-org/x/invitations?per_page=100': { status: 200, body: [{ id: 5, invitee: { login: 'new-dev' }, permissions: 'write' }, { id: 'x', invitee: { login: 'odd' } }, { id: 6, invitee: { login: '../bad' } }, { id: 7, invitee: null }] },
    'DELETE repos/example-org/x/invitations/5': { status: 204 },
  }, calls).gh;
  const list = await gh.invitationsOf(run, 'example-org', 'x');
  assert.deepEqual(list, { ok: true, invitations: [{ id: 5, login: 'new-dev', permission: 'write' }] });
  assert.deepEqual(await gh.cancelInvitation(run, 'example-org', 'x', 5), { ok: true, cancelled: true });
  assert.deepEqual(await gh.cancelInvitation(run, 'example-org', 'x', '9'), { ok: true, cancelled: false });
});

test('orgMember is 204 a member and 404 not', async () => {
  const run = ghOn({ 'GET orgs/example-org/members/pat-dev': { status: 204 } }).gh;
  assert.deepEqual(await gh.orgMember(run, 'example-org', 'pat-dev'), { ok: true, member: true });
  assert.deepEqual(await gh.orgMember(run, 'example-org', 'new-dev'), { ok: true, member: false });
});

test('collaborators lists who can reach a repo, each checked', async () => {
  const run = ghOn({ 'GET repos/example-org/x/collaborators?affiliation=all&per_page=100': { status: 200, body: [
    { login: 'pat-dev', permissions: { admin: true, push: true }, role_name: 'admin' },
    { login: 'new-dev', permissions: { admin: false, push: true }, role_name: 'write\u0007' },
    { login: '-bad' }, 'nonsense',
  ] } }).gh;
  assert.deepEqual(await gh.collaborators(run, 'example-org', 'x'), { ok: true, people: [
    { login: 'pat-dev', admin: true, push: true, role: 'admin' }, { login: 'new-dev', admin: false, push: true, role: 'write' },
  ] });
});

test('myInvitations gives each pending invitation with its repo and inviter, and acceptInvitation accepts one', async () => {
  const calls = [];
  const run = ghOn({
    'GET user/repository_invitations?per_page=100': { status: 200, body: [
      { id: 11, repository: { full_name: 'example-org/ops-covort' }, inviter: { login: 'sam-dev', name: 'Sam\u202e Dev' } },
      { id: 12, repository: { full_name: 'example-org/restomo' }, inviter: { login: 'sam-dev' } },
      { id: 13, repository: { full_name: 'bad/../x' }, inviter: { login: 'sam-dev' } }, { id: 'nope', repository: { full_name: 'a/b' } },
    ] },
    'PATCH user/repository_invitations/11': { status: 204 },
  }, calls).gh;
  const r = await gh.myInvitations(run);
  assert.deepEqual(r, { ok: true, invitations: [
    { id: 11, repo: 'example-org/ops-covort', inviter: { login: 'sam-dev', name: 'Sam Dev' } },
    { id: 12, repo: 'example-org/restomo', inviter: { login: 'sam-dev', name: '' } },
  ] });
  assert.deepEqual(await gh.acceptInvitation(run, 11), { ok: true, accepted: true });
  assert.deepEqual(await gh.acceptInvitation(run, '99'), { ok: true, accepted: false });
  assert.equal(calls.find(c => c.req.method === 'PATCH').req.route, 'user/repository_invitations/11');
});

test('myRepos reads at most 3 pages of the repos you reach as a collaborator or org member, and keeps those with the suffix', async () => {
  const page = (n, count, covort) => Array.from({ length: count }, (_, i) => ({ full_name: `example-org/r${n}-${i}${i === 0 && covort ? '-covort' : ''}`, private: true, permissions: { admin: false, push: true } }));
  const calls = [];
  const table = {};
  for (let n = 1; n <= 4; n++) table[`GET user/repos?affiliation=collaborator,organization_member&per_page=100&page=${n}`] = { status: 200, body: page(n, 100, true) };
  const run = ghOn(table, calls).gh;
  const r = await gh.myRepos(run);
  assert.equal(r.ok, true);
  assert.deepEqual(r.repos.map(x => x.repo), ['example-org/r1-0-covort', 'example-org/r2-0-covort', 'example-org/r3-0-covort']);
  assert.deepEqual(r.repos[0], { repo: 'example-org/r1-0-covort', owner: 'example-org', name: 'r1-0-covort', private: true, admin: false, push: true });
  assert.equal(calls.length, 3, 'never a fourth page');
  const short = ghOn({ 'GET user/repos?affiliation=collaborator,organization_member&per_page=100&page=1': { status: 200, body: [{ full_name: 'example-org/A-COVORT' }, { full_name: 'example-org/plain' }] } });
  const one = await gh.myRepos(short.gh, { suffix: '-covort' });
  assert.deepEqual(one.repos.map(x => x.repo), ['example-org/A-COVORT'], 'the suffix is matched case aside');
  assert.equal(short.calls.length, 1, 'a short page is the last');
});

test('readFile reads one file on main as raw text, and a missing file is exists: false', async () => {
  const calls = [];
  const run = ghOn({
    'GET repos/example-org/ops-covort/contents/workspace.json?ref=main': { status: 200, headers: { 'Content-Type': 'application/vnd.github.raw' }, body: '\ufeff{"v":1}\n' },
    'GET repos/example-org/ops-covort/contents/claude/README.md?ref=main': { status: 200, body: '# Team' },
  }, calls).gh;
  const r = await gh.readFile(run, 'example-org', 'ops-covort', 'workspace.json');
  assert.deepEqual(r, { ok: true, exists: true, text: '{"v":1}\n' });
  assert.equal(calls[0].req.accept, 'application/vnd.github.raw');
  assert.equal((await gh.readFile(run, 'example-org', 'ops-covort', 'claude/README.md')).text, '# Team');
  assert.deepEqual(await gh.readFile(run, 'example-org', 'ops-covort', 'JOIN.md'), { ok: true, exists: false, text: '' });
  const big = ghOn({ 'GET repos/example-org/x/contents/a.md?ref=main': { status: 200, body: 'x'.repeat(300 * 1024) } }).gh;
  const tooBig = await gh.readFile(big, 'example-org', 'x', 'a.md');
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.kind, 'tooBig');
});

test('explain turns any failed result into its sentence for the button given', () => {
  assert.equal(gh.explain({ ok: false, kind: 'noGh' }, { button: 'Join' }), gh.sentences.noGh('Join'));
  assert.equal(gh.explain({ ok: false, kind: 'signedOut' }, { button: 'Join' }), gh.sentences.signedOut('Join'));
  assert.equal(gh.explain({ ok: false, kind: 'scope' }, { button: 'Join' }), gh.sentences.noRepoScope('Join'));
  assert.equal(gh.explain({ ok: false, kind: 'sso', org: 'example-org', ssoUrl: '' }, { button: 'Join' }), gh.sentences.sso('example-org', 'Join'));
  assert.equal(gh.explain({ ok: false, kind: 'http', said: 'Server Error' }, { doing: 'list your repos' }), 'GitHub did not list your repos (Server Error).');
  assert.equal(gh.explain({ ok: true }), '');
  for (const s of [gh.sentences.noGh('Create'), gh.sentences.notAdmin('a/b', 'a'), gh.sentences.orgRefused('a', 'b'), gh.sentences.failed('x', 'y')]) {
    assert.doesNotMatch(s, /[\u2014!]/, 'no em dash or exclamation mark');
  }
});
