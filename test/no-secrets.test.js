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
const scrubber = require('../tools/scrub-fixture.js');
const redact = require('../lib/redact.js');

// The repo scan is the scrubber's own final check: one table of secret shapes (lib/redact.js) for the app, the
// scrubber and this file, so the two checks can never drift apart.
const { scrub, findProblems, secretsIn, main } = scrubber;

const ROOT = path.resolve(__dirname, '..');
const SCRUBBER = path.join(ROOT, 'tools', 'scrub-fixture.js');
const BINARY_SNIFF = 8000;
const MADE_UP_UUID = /^00000000-0000-/i;

// ---- made-up secrets, built from parts at run time so this file holds none

// Math.imul keeps the multiply exact (a plain multiply passes 2^53 and the low bits go flat), and the low
// bits of this generator repeat quickly, so the caller gets the higher ones.
let seed = 1234567;
const rand = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed >>> 8; };
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const HEX = '0123456789abcdef';
const AWS_SECRET_CHARS = `${ALNUM}/+`;
const chars = (n, set = ALNUM) => Array.from({ length: n }, () => set[rand() % set.length]).join('');

const MAKERS = {
  anthropic: () => `sk-${'ant'}-api03-${chars(40)}`,
  openai: () => `sk-${'proj'}-${chars(48)}`,
  ghp: () => `gh${'p'}_${chars(36)}`,
  gho: () => `gh${'o'}_${chars(36)}`,
  ghpat: () => `github${'_pat'}_${chars(22)}_${chars(40)}`,
  slack: () => `xo${'xb'}-${chars(12, '0123456789')}-${chars(24)}`,
  aws: () => `AK${'IA'}${chars(16, UPPER)}`,
  awsSecret: () => `aws_secret_access_key = ${chars(40, AWS_SECRET_CHARS)}`,
  stripe: () => `sk_${'live'}_${chars(24)}`,
  pem: () => `-----BEGIN ${'PRIVATE'} KEY-----\n${chars(64)}\n-----END ${'PRIVATE'} KEY-----`,
  pgp: () => `-----BEGIN PGP ${'PRIVATE'} KEY BLOCK-----\n\n${chars(64)}\n-----END PGP ${'PRIVATE'} KEY BLOCK-----`,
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

test('one table of secret shapes: the app, the scrubber and the repo scan judge every key alike', () => {
  assert.equal(scrubber.SECRET_SHAPES, redact.SECRET_SHAPES);
  assert.ok(Object.isFrozen(redact.SECRET_SHAPES) && redact.SECRET_SHAPES.length >= 14);
  for (const shape of redact.SECRET_SHAPES) {
    assert.equal(typeof shape.kind, 'string');
    assert.ok(shape.re instanceof RegExp && shape.re.global, shape.kind);
  }
  for (const [name, make] of Object.entries(MAKERS)) {
    const secret = make();
    assert.ok(redact.looksSecret(`before ${secret} after`), `the app missed ${name}`);
    assert.ok(findProblems(secret).length > 0, `the final check missed ${name}`);
    assert.deepEqual(secretsIn(JSON.stringify(scrub({ text: `before ${secret} after` }))), [], `the scrubber left ${name}`);
  }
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
  let scanned = 0;
  for (const file of files) {
    const text = textOf(file);
    if (text === null) continue;
    scanned += 1;
    for (const hit of secretsIn(text)) {
      failures.push(`${file}: ${hit.kind} ${hit.kind === 'email' || hit.kind === 'UUID' ? hit.found : '(value hidden)'}`);
    }
  }
  return { failures, scanned };
}

test('tracked files and test/fixtures hold no secrets, real emails or real UUIDs', t => {
  const { failures, scanned } = scanRepo();
  t.diagnostic(`scanned ${scanned} text files`);
  assert.ok(scanned > 10, 'almost nothing was scanned');
  assert.deepEqual(failures, [], `found:\n${failures.join('\n')}`);
});

// ---- scrub-fixture

// A hook input or transcript record full of private values. `hidden` lists raw values no shape rule can
// spot, which must be gone too.
function randomRecord() {
  const sid = crypto.randomUUID();
  const agent = chars(17, 'abcdef0123456789');
  const projects = ['C:', 'Users', 'pat', '.claude', 'projects', ['C', '', 'Users', 'pat', 'Claude'].join('-')].join('\\');
  const hidden = { bearer: chars(40), env: chars(30), password: chars(14), refresh: chars(40), access: chars(30), nested: chars(18) };
  const record = {
    session_id: sid,
    agent_id: agent,
    transcript_path: `${projects}\\${sid}.jsonl`,
    agent_transcript_path: `${projects}\\${sid}\\subagents\\agent-${agent}.jsonl`,
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_input: { command: `curl -H "Authorization: Bearer ${hidden.bearer}" -d '${anySecret()}' x`, description: 'Running the tests' },
    tool_response: {
      stdout: `${anySecret()}\n${crypto.randomUUID()} done ${anySecret()}`,
      stderr: JSON.stringify({ Payload: JSON.stringify({ password: hidden.nested }) }),
      backgroundTaskId: `b${chars(8)}`,
    },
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
    e: 'docker login --password-stdin, then aws secretsmanager get-secret-value --secret-id prod/db',
    f: 'claude --max-tokens 4096 --token-file t.txt; aws configure set region us-east-1; git push -u origin main',
    g: 'max_tokens=4096 and "input_tokens": 12, set by the Cookie counts: 3 rule.',
    h: 'aws s3api get-object --bucket b --key reports/2024.csv out.csv --access-key-id-file ids.txt --password-file pw.txt',
    i: 'curl -c jar.txt -o page.html --user-agent "Mozilla/5.0" --cookie-jar jar.txt https://example.com/a.b',
    j: 'docker run -u 1000:1000 img; echo x | docker login --password-stdin -u pat registry.example.com',
    k: 'node a.js \\\n  --verbose \\\n  --out build; Get-Item -Path C:\\tmp -Filter *.log',
    usage: { input_tokens: 1200, output_tokens: 300, max_tokens: 32000, cache_read_input_tokens: 5 },
  };
  assert.deepEqual(scrub(prose), prose);
});

// Each form a credential takes in a command, a config file or tool output, with the raw value that must go.
// `json` marks text that is also scrubbed as a parsed record.
function credentialForms() {
  const aws = chars(40, AWS_SECRET_CHARS);
  const hex = chars(32, HEX);
  const password = `Hunter2${chars(12)}`;
  const stripe = MAKERS.stripe();
  const restricted = `rk_${'test'}_${chars(24)}`;
  const google = `AI${'za'}${chars(35)}`;
  const pgpBody = chars(64);
  // No digit and one case, so only the flag rule can catch it, not the Bearer or token word rule.
  const lowercase = chars(24, 'abcdefghijklmnopqrstuvwxyz');
  const accountKey = `${chars(86, AWS_SECRET_CHARS)}==`;
  return [
    { name: 'AWS env export', text: `export AWS_SECRET_ACCESS_KEY=${aws}`, value: aws },
    { name: 'AWS credentials file', text: `[default]\naws_secret_access_key = ${aws}\nregion = us-east-1\n`, value: aws },
    { name: 'aws configure set', text: `aws configure set aws_secret_access_key ${aws}`, value: aws },
    { name: 'aws sts output', text: JSON.stringify({ Credentials: { SecretAccessKey: aws, SessionToken: chars(30) } }), value: aws, json: true },
    { name: 'Stripe env', text: `STRIPE_SECRET_KEY=${stripe}`, value: stripe },
    { name: 'SECRET_KEY', text: `SECRET_KEY=${hex}`, value: hex },
    { name: 'secretKey', text: JSON.stringify({ secretKey: hex }), value: hex, json: true },
    { name: 'signingKey', text: JSON.stringify({ signingKey: password }), value: password, json: true },
    { name: 'password flag', text: `docker login --password ${password} registry.example.com`, value: password },
    { name: 'api key flag', text: `deploy --api-key ${hex} --yes`, value: hex },
    { name: 'quoted secret flag', text: `tool --client-secret "${password}" run`, value: password },
    { name: 'passwd flag', text: `tool --passwd ${password} --host db`, value: password },
    { name: 'secret flag', text: `tool --secret ${hex} write`, value: hex },
    { name: 'token flag', text: `tool --token ${lowercase} list`, value: lowercase },
    { name: 'passphrase', text: JSON.stringify({ passphrase: password }), value: password, json: true },
    { name: 'access key', text: `ACCESS_KEY=${hex}`, value: hex },
    { name: 'account key', text: `AZURE_STORAGE_ACCOUNT_KEY=${accountKey}`, value: accountKey },
    { name: 'Stripe restricted key', text: `found ${restricted} in the log`, value: restricted },
    { name: 'cookie header', text: `curl -H "Cookie: theme=dark; sessionid=${hex}" https://example.com`, value: hex },
    { name: 'set-cookie header', text: `Set-Cookie: aidinal_phone=${hex}; HttpOnly; Secure`, value: hex },
    { name: 'custom cookie header', text: `X-Session-Cookie: ${hex}`, value: hex },
    { name: 'custom cookie header with a flag', text: `X-Session-Cookie: sid=${hex};HttpOnly`, value: hex },
    { name: 'PGP block', text: `-----BEGIN PGP ${'PRIVATE'} KEY BLOCK-----\n\n${pgpBody}\n-----END PGP ${'PRIVATE'} KEY BLOCK-----`, value: pgpBody },
    { name: 'curl user', text: `curl -u pat:${password} https://example.com`, value: password },
    { name: 'npm token', text: `found np${'m'}_${hex}${chars(4)} in the log`, value: hex },
    { name: 'Google key', text: `maps?key=${google}`, value: google },
    { name: 'Tailscale key', text: `tailscale up --authkey tskey-auth-${hex}`, value: hex },
    { name: 'voice header', text: `curl -H "x-aidinal-${'voice'}: ${hex}" http://127.0.0.1:4000/api/voice/words`, value: hex },
    ...commandForms(),
  ];
}

// A secret given to a command: after a line continuation (bash \, PowerShell `, cmd ^), as curl's user or cookie,
// after a flag named after a secret, or in a quote that never closes.
function commandForms() {
  const password = `Hunter2${chars(12)}`;
  const hex = chars(32, HEX);
  const aws = chars(40, AWS_SECRET_CHARS);
  const accountKey = `${chars(86, AWS_SECRET_CHARS)}==`;
  return [
    { name: 'curl -u after a bash continuation', text: `curl https://example.com/api \\\n  -u pat:${password}`, value: password },
    { name: 'curl --user after a PowerShell continuation', text: `curl.exe https://example.com/api \`\n  --user pat:${password}`, value: password },
    { name: 'curl -u after a cmd continuation', text: `curl https://example.com/api ^\r\n  -u pat:${password}`, value: password },
    { name: 'curl -u with its value on the next line', text: `curl -u \\\n  pat:${password} https://example.com`, value: password },
    { name: 'curl --user=', text: `curl --user=pat:${password} https://example.com`, value: password },
    { name: 'curl joined flags', text: `curl -su pat:${password} https://example.com`, value: password },
    { name: 'curl -u joined to its value', text: `curl -upat:${password} https://example.com`, value: password },
    { name: 'curl -u quoted with a space', text: `curl -u "pat:${password} ${hex}" https://example.com`, value: hex },
    { name: 'curl -u with no password part', text: `curl -u ${hex}: https://example.com`, value: hex },
    { name: 'curl -b quoted', text: `curl -b "sessionid=${hex}; theme=dark" https://example.com`, value: hex },
    { name: 'curl -b bare', text: `curl -sb sessionid=${hex} https://example.com`, value: hex },
    { name: 'curl --cookie', text: `curl --cookie sessionid=${hex} https://example.com`, value: hex },
    { name: 'password flag after a bash continuation', text: `docker login registry.example.com --username pat --password \\\n  ${password}`, value: password },
    { name: 'password flag after a PowerShell continuation', text: `tool --password \`\r\n    ${password} --yes`, value: password },
    { name: 'secret key flag', text: `tool --secret-key ${hex} --region x`, value: hex },
    { name: 'access key flag', text: `tool --access-key ${hex}`, value: hex },
    { name: 'account key flag', text: `az storage blob upload --account-name pat --account-key ${accountKey} -f x`, value: accountKey },
    { name: 'signing key flag', text: `tool sign --signing-key "${hex}" a.bin`, value: hex },
    { name: 's3 secret access key flag', text: `rclone config create s3 --s3-secret-access-key ${aws}`, value: aws },
    { name: 'create-secret', text: `aws secretsmanager create-secret --name prod/db --secret-string '{"username":"app","password":"${password}"}'`, value: password },
    { name: 'put-secret-value', text: `aws secretsmanager put-secret-value --secret-id prod/db --secret-string ${hex}`, value: hex },
    { name: 'PowerShell parameters', text: `Set-AWSCredential -AccessKey ${MAKERS.aws()} -SecretKey ${aws} -StoreAs default`, value: aws },
    { name: 'a quote that never closes', text: `the log ends with password="${password}`, value: password },
  ];
}

test('scrub-fixture removes a secret given to a command inside escaped JSON too, one and two levels deep', () => {
  for (const { name, text, value } of commandForms()) {
    const once = JSON.stringify({ command: text });
    for (const stdout of [once, JSON.stringify({ once })]) {
      const out = JSON.stringify(scrub({ tool_response: { stdout } }));
      assert.ok(!out.includes(value), `${name}: the value survived in ${out}`);
      assert.deepEqual(findProblems(out), [], `${name}: ${out}`);
      assert.equal(JSON.stringify(scrub(JSON.parse(out))), out, `${name}: scrubbing ${out} again changes it`);
    }
  }
});

// Long unbroken runs, and runs after the start of a rule, that make a backtracking rule try every start against the
// rest of the run. Run in a child process, so a rule that never finishes fails the test instead of hanging it.
const LINEAR_INPUTS = [
  ['letters', '', 'a'], ['dotted', '', 'a.'], ['ats', '', 'a@'], ['slashes', '', '/'], ['backslashes', '', '\\'],
  ['jwt-ish', '', 'eyJ-'], ['mixed', '', 'aB1/'], ['spaces', 'password', ' '], ['quotes', 'token', '"'],
  ['email domain', 'x@', 'a.'], ['url', 'x://', 'a.'], ['url login', 'x://a:', 'a'], ['bearer', 'Bearer ', 'a'],
  ['cookie pairs', 'Cookie: ', 'a'], ['cookie escapes', 'cookie: ', '\\'], ['auth escapes', 'authorization: ', '\\'],
  ['pair escapes', 'token=', '\\'], ['flag escapes', '--password ', '\\'], ['setting escapes', 'config set password ', '\\'],
  ['curl escapes', 'curl -u a:', '\\'], ['curl words', '', 'curl -u '], ['curl continued', 'curl ', '\\\n'],
  ['open quote', 'password="', 'a'], ['open quotes', '', 'token=\\"a '], ['gaps', '--secret-key', ' \\\n'],
  ['user paths', '', 'C:\\Users\\'], ['homes', '', '/home/'], ['key blocks', '', '-----BEGIN '], ['flags', '', '--a'],
];

test('every scrubber rule is linear: 1 MB runs finish in well under a few seconds each', { timeout: 600000 }, () => {
  const LIMIT_MS = 8000;
  const script = [
    `const { scrub, findProblems, secretsIn } = require(${JSON.stringify(SCRUBBER)});`,
    'const MB = 1024 * 1024;',
    'for (const [name, prefix, unit] of JSON.parse(process.argv[1])) {',
    '  const text = prefix + unit.repeat(Math.ceil(MB / unit.length)).slice(0, MB);',
    '  const started = Date.now();',
    '  scrub({ text }); findProblems(text); secretsIn(text);',
    "  process.stdout.write(name + '\\t' + (Date.now() - started) + '\\n');",
    '}',
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', script, JSON.stringify(LINEAR_INPUTS)], { encoding: 'utf8', windowsHide: true, timeout: 540000 });
  const done = new Map(String(r.stdout || '').split('\n').filter(Boolean).map(line => line.split('\t')));
  const stuck = LINEAR_INPUTS.find(([name]) => !done.has(name));
  assert.equal(stuck, undefined, `the scrubber did not finish the ${stuck && stuck[0]} run: ${r.stderr || (r.error && r.error.message) || ''}`);
  for (const [name, ms] of done) assert.ok(Number(ms) < LIMIT_MS, `${name} took ${ms} ms`);
});

test('scrub-fixture removes every common credential form, and its output passes both checks', () => {
  for (const { name, text, value, json } of credentialForms()) {
    for (const record of json ? [{ text }, JSON.parse(text)] : [{ text }]) {
      const out = JSON.stringify(scrub(record));
      assert.ok(!out.includes(value), `${name}: the value survived in ${out}`);
      assert.deepEqual(secretsIn(out), [], `${name}: ${out}`);
      assert.deepEqual(findProblems(out), [], `${name}: ${out}`);
      assert.equal(JSON.stringify(scrub(JSON.parse(out))), out, `${name}: scrubbing ${out} again changes it`);
    }
  }
});

test('the final check and the repo scan catch PGP blocks, AWS secret keys and Stripe keys', () => {
  const forms = new Map(credentialForms().map(form => [form.name, form.text]));
  for (const name of ['AWS env export', 'AWS credentials file', 'aws configure set', 'aws sts output', 'Stripe env', 'Stripe restricted key', 'PGP block']) {
    assert.ok(secretsIn(forms.get(name)).length > 0, `the repo scan missed ${name}`);
    assert.ok(findProblems(forms.get(name)).length > 0, `the final check missed ${name}`);
  }
  for (const name of ['npm token', 'Google key', 'Tailscale key', 'voice header']) {
    assert.ok(findProblems(forms.get(name)).length > 0, `the final check missed ${name}`);
  }
});

// What a shell or a JSON writer does to quotes inside a string.
const escapeQuotes = text => text.replace(/["\\]/g, '\\$&');

test('the checks find a token value behind escaped quotes, one and two levels deep', () => {
  const content = JSON.stringify({ accessToken: chars(32, HEX), refreshToken: chars(32, HEX) });
  const line = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content }] } });
  const sts = JSON.stringify({ stdout: JSON.stringify({ SecretAccessKey: chars(40, AWS_SECRET_CHARS) }) });
  for (const text of [line, JSON.stringify({ line })]) {
    assert.ok(secretsIn(text).some(hit => hit.kind === 'token value'), `the repo scan missed it in ${text}`);
    assert.ok(findProblems(text).includes('a token value'), `the final check missed it in ${text}`);
  }
  assert.ok(secretsIn(sts).some(hit => hit.kind === 'AWS secret key'), `the repo scan missed it in ${sts}`);
  assert.ok(findProblems(sts).length > 0, `the final check missed it in ${sts}`);
});

test('scrub-fixture removes secrets inside escaped JSON and shell-escaped commands, one and two levels deep', () => {
  const password = chars(20);
  const apiKey = chars(32, HEX);
  const token = chars(32, HEX);
  const raw = chars(32, HEX);
  const basic = Buffer.from(`pat:${chars(16)}`).toString('base64');
  const texts = [
    JSON.stringify({ Name: 'prod/db', SecretString: JSON.stringify({ username: 'app', password, api_key: apiKey }) }),
    JSON.stringify({ Name: 'prod/db', Payload: JSON.stringify({ username: 'app', password, api_key: apiKey }) }),
    `echo "${escapeQuotes(JSON.stringify({ token }))}" > t.json`,
    escapeQuotes(JSON.stringify({ Authorization: `Basic ${basic}` })),
    escapeQuotes(JSON.stringify({ authorization: raw })),
  ];
  for (const text of [...texts, ...texts.map(one => JSON.stringify({ one }))]) {
    const out = JSON.stringify(scrub({ tool_response: { stdout: text } }));
    for (const value of [password, apiKey, token, raw, basic]) assert.ok(!out.includes(value), `a value survived in ${out}`);
    assert.deepEqual(secretsIn(out), [], out);
    assert.deepEqual(findProblems(out), [], out);
  }
});

test('scrub-fixture keeps escaped JSON whole and is stable when run again', () => {
  const inner = JSON.stringify({ user: 'app', password: chars(20), note: 'a "quoted" word' });
  const stdout = JSON.stringify({ Payload: inner, after: 'kept' });
  const once = scrub({ stdout }).stdout;
  const parsed = JSON.parse(once);
  assert.equal(parsed.after, 'kept');
  assert.deepEqual(JSON.parse(parsed.Payload), { user: 'app', password: '<scrubbed>', note: 'a "quoted" word' });
  assert.deepEqual(scrub({ stdout: once }).stdout, once);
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
