'use strict';
// Nothing secret or personal in the repo: tracked files and test/fixtures hold no keys, tokens, private key
// blocks, JWTs, real email addresses or real UUIDs, scrub-fixture output always passes the same checks,
// runtime files cannot be committed, and Brady's private notes and setup are not in this public repo.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { scrub, main } = require('../tools/scrub-fixture.js');

const ROOT = path.resolve(__dirname, '..');
const SCRUBBER = path.join(ROOT, 'tools', 'scrub-fixture.js');
const BINARY_SNIFF = 8000;
const MADE_UP_UUID = /^00000000-0000-/i;

// Pre-existing made-up address in a file no package of this build owns. Reported, not failed, until it moves
// to example.com.
// Joined at run time, so this file does not hold the address it reports.
const PENDING_EMAILS = new Map([['box/run.js', new Set([['box', 'aidinal.local'].join('@')])]]);

const SECRET_RULES = [
  { kind: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{8,}/g },
  { kind: 'sk- key', re: /\bsk-[A-Za-z0-9_-]{20,}/g },
  { kind: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { kind: 'GitHub fine-grained token', re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { kind: 'Slack token', re: /\bxox[abp]-[A-Za-z0-9-]{10,}/g },
  { kind: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'private key block', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g },
  { kind: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { kind: 'token value', re: /\b(?:access|refresh)_?token["']?\s*[:=]\s*["'][^"'\s<>${}]{12,}["']/gi },
];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const UUID = /(?<![0-9A-Fa-f])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f])/g;

function emailAllowed(address, nextChar) {
  const lower = address.toLowerCase();
  if (lower === 'noreply@anthropic.com') return true;
  const domain = lower.slice(lower.indexOf('@') + 1);
  if (domain === 'example.com' || domain.endsWith('.example.com')) return true;
  return lower.startsWith('git@') && nextChar === ':';   // a git SSH remote, not a mailbox
}

function secretsIn(text) {
  const hits = [];
  for (const { kind, re } of SECRET_RULES) for (const m of text.matchAll(re)) hits.push({ kind, found: m[0] });
  for (const m of text.matchAll(EMAIL)) {
    if (!emailAllowed(m[0], text[m.index + m[0].length])) hits.push({ kind: 'email', found: m[0] });
  }
  for (const m of text.matchAll(UUID)) if (!MADE_UP_UUID.test(m[0])) hits.push({ kind: 'UUID', found: m[0] });
  return hits;
}

// ---- made-up secrets, built from parts at run time so this file holds none

let seed = 1234567;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const chars = (n, set = ALNUM) => Array.from({ length: n }, () => set[rand() % set.length]).join('');

const MAKERS = {
  anthropic: () => `sk-${'ant'}-api03-${chars(40)}`,
  openai: () => `sk-${'proj'}-${chars(48)}`,
  ghp: () => `gh${'p'}_${chars(36)}`,
  gho: () => `gh${'o'}_${chars(36)}`,
  ghpat: () => `github${'_pat'}_${chars(22)}_${chars(40)}`,
  slack: () => `xo${'xb'}-${chars(12, '0123456789')}-${chars(24)}`,
  aws: () => `AK${'IA'}${chars(16, UPPER)}`,
  pem: () => `-----BEGIN ${'PRIVATE'} KEY-----\n${chars(64)}\n-----END ${'PRIVATE'} KEY-----`,
  jwt: () => `ey${'J'}${chars(24)}.ey${'J'}${chars(30)}.${chars(43)}`,
  email: () => `${chars(6).toLowerCase()}.smith${'@'}gmail.com`,
};
const anySecret = () => { const keys = Object.keys(MAKERS); return MAKERS[keys[rand() % keys.length]](); };

test('the checks catch every kind of secret', () => {
  for (const [name, make] of Object.entries(MAKERS)) {
    assert.ok(secretsIn(`before ${make()} after`).length > 0, `missed ${name}`);
  }
  assert.ok(secretsIn(JSON.stringify({ accessToken: chars(40) })).length > 0);
  assert.ok(secretsIn(`refresh_token = '${chars(30)}'`).length > 0);
  assert.ok(secretsIn(`id ${crypto.randomUUID()} here`).length > 0);
});

test('the checks leave plain code and allowed values alone', () => {
  const fine = [
    'sk-ant-', 'ghp_', 'AKIA', "'^(AKIA|ASIA)[A-Z0-9]{12,}$'", "'-----[A-Z ]+-----'", '/sk-ant-[\\w-]+/',
    'accessToken: "<scrubbed>"', 'refreshToken = getToken()', 'noreply@anthropic.com', 'pat@example.com',
    'a@sub.example.com', '@xterm/xterm@6.0.0', 'git@github.com:owner/repo.git', '@media (max-width: 9px)',
    '00000000-0000-4000-8000-000000000001', 'desk-background-and-more-words-here', 'task-notification-long-name',
  ];
  for (const text of fine) assert.deepEqual(secretsIn(text), [], `flagged ${text}`);
});

// ---- the repo

function listTracked() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

function listFixtures(dir = path.join(ROOT, 'test', 'fixtures')) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFixtures(full);
    return entry.isFile() ? [path.relative(ROOT, full).split(path.sep).join('/')] : [];
  });
}

function textOf(file) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  const buf = fs.readFileSync(full);
  return buf.subarray(0, BINARY_SNIFF).includes(0) ? null : buf.toString('utf8');
}

function scanRepo() {
  const files = [...new Set([...listTracked(), ...listFixtures()])];
  const failures = [];
  const pending = [];
  let scanned = 0;
  for (const file of files) {
    const text = textOf(file);
    if (text === null) continue;
    scanned += 1;
    for (const hit of secretsIn(text)) {
      const known = hit.kind === 'email' && (PENDING_EMAILS.get(file) || new Set()).has(hit.found);
      (known ? pending : failures).push(`${file}: ${hit.kind} ${hit.kind === 'email' || hit.kind === 'UUID' ? hit.found : '(value hidden)'}`);
    }
  }
  return { failures, pending, scanned };
}

test('tracked files and test/fixtures hold no secrets, real emails or real UUIDs', t => {
  const { failures, pending, scanned } = scanRepo();
  t.diagnostic(`scanned ${scanned} text files`);
  for (const line of pending) t.diagnostic(`PENDING ${line}`);
  assert.ok(scanned > 10, 'almost nothing was scanned');
  assert.deepEqual(failures, [], `found:\n${failures.join('\n')}`);
});

test('the known made-up address is reported until it moves to example.com', { todo: 'box/run.js is not owned by any package yet' }, () => {
  const { pending } = scanRepo();
  assert.deepEqual(pending, []);
});

// ---- scrub-fixture

// A hook input or transcript record full of private values. `hidden` lists raw values no shape rule can
// spot, which must be gone too.
function randomRecord() {
  const sid = crypto.randomUUID();
  const agent = chars(17, 'abcdef0123456789');
  const projects = ['C:', 'Users', 'pat', '.claude', 'projects', ['C', '', 'Users', 'pat', 'Claude'].join('-')].join('\\');
  const hidden = { bearer: chars(40), env: chars(30), password: chars(14), refresh: chars(40), access: chars(30) };
  const record = {
    session_id: sid,
    agent_id: agent,
    transcript_path: `${projects}\\${sid}.jsonl`,
    agent_transcript_path: `${projects}\\${sid}\\subagents\\agent-${agent}.jsonl`,
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_input: { command: `curl -H "Authorization: Bearer ${hidden.bearer}" -d '${anySecret()}' x`, description: 'Running the tests' },
    tool_response: { stdout: `${anySecret()}\n${crypto.randomUUID()} done ${anySecret()}`, backgroundTaskId: `b${chars(8)}` },
    [crypto.randomUUID()]: { email: MAKERS.email(), list: [anySecret(), { refreshToken: hidden.refresh, accessToken: hidden.access }] },
    uuid: crypto.randomUUID(),
    parentUuid: crypto.randomUUID(),
    message: { content: [{ type: 'text', text: `Mail ${MAKERS.email()} about ${anySecret()} and ${anySecret()}` }] },
    env: `GITHUB_TOKEN=${hidden.env} ANTHROPIC_API_KEY=${MAKERS.anthropic()} PASSWORD=${hidden.password}`,
  };
  return { record, hidden: Object.values(hidden) };
}

test('scrub-fixture output always passes the checks', () => {
  for (let run = 0; run < 300; run += 1) {
    const { record, hidden } = randomRecord();
    const out = JSON.stringify(scrub(record));
    assert.deepEqual(secretsIn(out), [], `left something in ${out}`);
    for (const value of hidden) assert.ok(!out.includes(value), `a raw token value survived in ${out}`);
  }
});

test('scrub-fixture keeps ids consistent, deterministic and in the made-up range', () => {
  const { record } = randomRecord();
  const out = scrub(record);
  assert.match(out.session_id, MADE_UP_UUID);
  assert.notEqual(out.session_id, record.session_id);
  assert.ok(out.transcript_path.includes(out.session_id), 'the session id inside the path follows the field');
  assert.notEqual(out.agent_id, record.agent_id);
  assert.equal(out.agent_id.length, record.agent_id.length);
  assert.ok(out.agent_transcript_path.endsWith(`agent-${out.agent_id}.jsonl`), 'the agent id inside the path follows the field');
  const again = scrub({ other: { session_id: record.session_id } });
  assert.equal(again.other.session_id, out.session_id, 'the same id maps to the same made-up id in another file');
});

test('scrub-fixture leaves clean data, allowed values and its input alone', () => {
  const clean = { tool_name: 'Bash', ok: true, ms: 412, list: [1, 'two', null], tool_use_id: 'toolu_01ABC', say: 'Running the tests' };
  assert.deepEqual(scrub(clean), clean);
  const allowed = { a: 'noreply@anthropic.com', b: 'pat@example.com', c: '00000000-0000-4000-8000-000000000007' };
  assert.deepEqual(scrub(allowed), allowed);
  const { record } = randomRecord();
  const before = JSON.stringify(record);
  scrub(record);
  assert.equal(JSON.stringify(record), before, 'scrub must not change its input');
});

test('scrub-fixture removes the credential from every form of an Authorization header', () => {
  const secret = chars(32);
  const lowercase = chars(24, 'abcdefghijklmnopqrstuvwxyz');
  const headers = [
    [`curl -H "Authorization: Bearer ${secret}" x`, secret],
    [`curl -H 'authorization: bearer ${secret}' x`, secret],
    [`Authorization: token ${secret}`, secret],
    [`{"Authorization":"Basic ${secret}"}`, secret],
    [`headers = { authorization = "${secret}" }`, secret],
    [`AUTHORIZATION: ${secret}`, secret],
    [`Proxy-Authorization: Bearer ${lowercase}`, lowercase],
  ];
  for (const [header, credential] of headers) {
    const out = scrub({ header }).header;
    assert.ok(!out.includes(credential), `the credential survived in ${out}`);
    assert.match(out, /authorization/i, `the header name is kept in ${out}`);
    assert.equal(scrub({ header: out }).header, out, `scrubbing ${out} again changes it`);
  }
});

test('scrub-fixture leaves ordinary words about tokens and auth alone', () => {
  const prose = {
    a: 'The basic configuration works, and the token expires in an hour.',
    b: 'Bearer tokens are explained in the authorization chapter.',
    c: 'Token counts: input_tokens 1200, output_tokens 300.',
    d: '{"authorization": {"type": "bearer", "in": "header"}, "scopes": ["read"]}',
    usage: { input_tokens: 1200, output_tokens: 300, max_tokens: 32000 },
  };
  assert.deepEqual(scrub(prose), prose);
});

test('scrub-fixture refuses a record that refers to itself', () => {
  const loop = { a: 1 };
  loop.self = loop;
  assert.throws(() => scrub(loop), /refers to itself/);
});

function runCli(args) {
  return spawnSync(process.execPath, [SCRUBBER, ...args], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
}

test('the scrub-fixture command line turns a JSON or JSON lines file into a clean fixture', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-scrub-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const one = path.join(dir, 'in.json');
  fs.writeFileSync(one, JSON.stringify(randomRecord().record, null, 2));
  const r1 = runCli([one, path.join(dir, 'out.json')]);
  assert.equal(r1.status, 0, r1.stderr);
  const out1 = fs.readFileSync(path.join(dir, 'out.json'), 'utf8');
  assert.deepEqual(secretsIn(out1), []);
  assert.equal(typeof JSON.parse(out1).session_id, 'string');

  const sid = crypto.randomUUID();
  const lines = path.join(dir, 'in.jsonl');
  fs.writeFileSync(lines, [{ sessionId: sid, n: 1 }, { sessionId: sid, n: 2, text: anySecret() }].map(r => JSON.stringify(r)).join('\n') + '\n');
  const r2 = runCli([lines, path.join(dir, 'out.jsonl')]);
  assert.equal(r2.status, 0, r2.stderr);
  const records = fs.readFileSync(path.join(dir, 'out.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(records.length, 2);
  assert.equal(records[0].sessionId, records[1].sessionId);
  assert.match(records[0].sessionId, MADE_UP_UUID);
  assert.deepEqual(secretsIn(JSON.stringify(records)), []);
});

test('the scrub-fixture command line explains what is wrong in a sentence', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-scrub-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const usage = runCli([]);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /Usage: node tools\/scrub-fixture\.js <in\.json> <out\.json>/);
  const missing = runCli([path.join(dir, 'nope.json'), path.join(dir, 'out.json')]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /could not be read/);
  const junk = path.join(dir, 'junk.json');
  fs.writeFileSync(junk, 'this is not json {');
  const bad = runCli([junk, path.join(dir, 'out.json')]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not JSON/);
  assert.equal(fs.existsSync(path.join(dir, 'out.json')), false, 'nothing is written after an error');
});

function fakeIo(text, writeError) {
  const said = { out: '', err: '', written: [] };
  const io = {
    read: () => text,
    write: (file, body) => {
      if (writeError) throw writeError;
      said.written.push({ file, body });
    },
    out: { write: chunk => { said.out += chunk; } },
    err: { write: chunk => { said.err += chunk; } },
  };
  return { io, said };
}

// A made-up Linux home, built with path.join so this file holds no user path.
const patHome = (...rest) => path.posix.join('/', 'home', 'pat', ...rest);

test('scrub-fixture main says so in a sentence when the fixture cannot be written', () => {
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
  const { io, said } = fakeIo(JSON.stringify({ cwd: patHome('app') }), denied);
  assert.equal(main(['in.json', 'out.json'], io), 1);
  assert.equal(said.err, 'The fixture could not be written to out.json (EACCES).\n');
  assert.equal(said.out, '');
});

test('scrub-fixture main refuses input nested too deep to scrub, in a sentence, and writes nothing', () => {
  const depth = 50000;
  const { io, said } = fakeIo(`${'['.repeat(depth)}${']'.repeat(depth)}`);
  assert.equal(main(['in.json', 'out.json'], io), 1);
  assert.match(said.err, /^The input could not be scrubbed: .+\.\n$/);
  assert.deepEqual(said.written, []);
});

test('scrub-fixture main writes one record per line for JSON lines input and counts them', () => {
  const { io, said } = fakeIo(`${JSON.stringify({ cwd: patHome('a') })}\n\n${JSON.stringify({ cwd: patHome('b') })}\n`);
  assert.equal(main(['in.jsonl', 'out.jsonl'], io), 0);
  assert.equal(said.written.length, 1);
  assert.equal(said.written[0].body, '{"cwd":"/home/example/a"}\n{"cwd":"/home/example/b"}\n');
  assert.equal(said.out, 'Wrote 2 scrubbed records to out.jsonl.\n');
});

// ---- runtime files and private notes stay out of git

const RUNTIME_FILES = ['hub.json', 'hub.png', 'hub-after.png', 'guard-log.txt', 'stopped.flag', 'smoke.txt', 'smoke.json', 'out/',
  'out/orb-open.png', 'box/decisions.jsonl', 'box/findings.json', 'box/replay-results.jsonl', 'box/alert-url.txt', 'box/paused.flag',
  'setup/pc/shortcuts-log.txt'];
const KEPT_FILES = ['web/phone-icon-180.png', 'test/fixtures/fake/smoke.json', 'test/fixtures/hub.json'];

function ignoreVerdicts(paths) {
  const r = spawnSync('git', ['check-ignore', '--no-index', '-v', '-n', '--stdin'],
    { cwd: ROOT, input: `${paths.join('\n')}\n`, encoding: 'utf8', windowsHide: true });
  assert.notEqual(r.status, 128, r.stderr);
  const verdicts = new Map();
  for (const line of r.stdout.split(/\r?\n/).filter(Boolean)) {
    const m = /^(.*):(\d+):(.*)\t(.*)$/.exec(line);
    const target = line.slice(line.lastIndexOf('\t') + 1);
    verdicts.set(target, m && !m[3].startsWith('!') ? { source: m[1], pattern: m[3] } : null);
  }
  return verdicts;
}

test('.gitignore keeps every runtime file out of git and lets the phone icon in', () => {
  const verdicts = ignoreVerdicts([...RUNTIME_FILES, ...KEPT_FILES]);
  for (const file of RUNTIME_FILES) {
    const v = verdicts.get(file);
    assert.ok(v, `${file} is not ignored`);
    assert.equal(v.source, '.gitignore', `${file} is ignored only by ${v.source}, which other clones do not have`);
  }
  for (const file of KEPT_FILES) assert.equal(verdicts.get(file), null, `${file} must not be ignored`);
});

test('no tracked file matches an ignore rule', () => {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--ignored', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  assert.deepEqual(out.split('\0').filter(Boolean), []);
});

test("context/ holds only its pointer to the private repo, and Brady's own setup is not here", () => {
  const out = execFileSync('git', ['ls-files', '--', 'context', 'setup/claude', 'setup/rules'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  assert.deepEqual(out.split(/\r?\n/).filter(Boolean), ['context/README.md']);
  const readme = fs.readFileSync(path.join(ROOT, 'context', 'README.md'), 'utf8');
  assert.match(readme, /private memory repo/i);
  assert.match(readme, /people\/brady\/context\//);
});
