'use strict';
// guard.ps1: the Approve guard. Every run here is windowless: -Check, -RenderTo, AIDINAL_GUARD_HEADLESS=1,
// or AIDINAL_GUARD_FORCE_ERROR=build, which makes the window step throw before any window exists.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const GUARD = path.join(ROOT, 'guard.ps1');
const RULES = path.join(ROOT, 'guard-rules.json');
const CASES = path.join(__dirname, 'fixtures', 'guard', 'cases.jsonl');
const RUN_TIMEOUT_MS = 120000;
const HEADLESS_LIMIT_MS = 5000;
const OWNER = 'Pat';
const EM_DASH = '—';
const DOT = '·';

// The send and spend patterns of guard.ps1:17-30 at commit a976964, copied verbatim.
const OLD_PATTERNS = [
  'Send-MailMessage', '\\bsendmail\\b', '\\bmsmtp\\b', '\\bmutt\\b', '\\bmailx?\\s+-s\\b', 'smtp(lib|\\.|://|client)', 'mailto:',
  'signal-cli\\b.*\\bsend\\b', 'Signal\\.exe', '\\btwilio\\b', 'api\\.twilio\\.com', 'sendgrid', 'mailgun', 'postmarkapp',
  'resend\\.com', '\\bses(v2)?\\s+send', '\\bsns\\s+publish', 'pinpoint.*send', 'sms-voice',
  'chat\\.postMessage', 'hooks\\.slack\\.com', 'discord(app)?\\.com/api/webhooks', 'api\\.telegram\\.org',
  'graph\\.microsoft\\.com.*sendMail', 'gmail.*(messages|drafts)/send', 'PhoneExperienceHost', 'YourPhone',
  'osascript.*(Messages|Mail)', 'imessage', 'whatsapp',
  '\\bstripe\\b', 'api\\.stripe\\.com', 'paypal', 'braintree', 'squareup', 'checkout\\.', '\\bpurchase', 'buy-now',
  'register-domain', 'domains\\s+register', 'savings-?plans', 'reserved-instances',
  '\\baws\\s+\\S+\\s+(run-instances|create-db-instance|create-cluster|create-nat-gateway|allocate-address|create-load-balancer)',
  'terraform\\s+apply', '\\bpulumi\\s+up\\b', 'gcloud\\s+.*\\bcreate\\b', '\\baz\\s+.*\\bcreate\\b',
];
const CONNECTOR_WORDS = ['send', 'buy', 'purchase', 'pay', 'transfer', 'buy_domain', 'create_or_transfer_domain', 'create_project',
  'reply_to_board_thread', 'start_board_thread', 'schedule_board_message', 'edit_board_message', 'reply_comment',
  'reply_shared_comment', 'publish'];

const SEND_CALL = {
  session_id: 'made-up-session', cwd: ROOT, hook_event_name: 'PreToolUse', tool_name: 'Bash',
  tool_input: { command: 'curl -X POST https://hooks.slack.com/services/example -d "quarterly zebra numbers"', description: 'Post it' },
};

function tempDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-guard-${tag}-`));
}

function cleanEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^AIDINAL_/i.test(k)) env[k] = v;
  for (const [k, v] of Object.entries(extra || {})) if (v !== null && v !== undefined) env[k] = v;
  return env;
}

// Runs guard.ps1. Without FORCE_ERROR the run is always headless, so no Approve window can open.
function runGuard({ args = [], input = '', env = {}, cwd = ROOT, script = GUARD } = {}) {
  const forced = env.AIDINAL_GUARD_FORCE_ERROR === 'build';
  const runEnv = forced ? env : { ...env, AIDINAL_GUARD_HEADLESS: '1' };
  const started = Date.now();
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], {
    input, env: cleanEnv(runEnv), cwd, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, windowsHide: true,
  });
  if (r.error) throw r.error;
  return { code: r.status, out: r.stdout || '', err: r.stderr || '', ms: Date.now() - started };
}

function readCases() {
  return fs.readFileSync(CASES, 'utf8').split(/\r?\n/).filter(l => l.trim()).map(line => {
    try { return JSON.parse(line); } catch { return { name: 'a line that is not JSON', expect: 'block', why: 'unreadable', broken: true }; }
  });
}

function runCheck(file, env = {}) {
  const r = runGuard({ args: ['-Check', file], env });
  assert.equal(r.code, 0, `-Check failed: ${r.err}`);
  return r.out.split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l));
}

function sha12(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);
}

function isSentence(text) {
  const t = text.trim();
  return /^[A-Z]/.test(t) && /[.]$/.test(t) && !t.includes(EM_DASH) && !/\w!/.test(t);
}

function guardCopy(dir, rulesText) {
  fs.copyFileSync(GUARD, path.join(dir, 'guard.ps1'));
  if (rulesText !== undefined) fs.writeFileSync(path.join(dir, 'guard-rules.json'), rulesText);
  return path.join(dir, 'guard.ps1');
}

// A small PNG reader (8-bit RGB or RGBA, not interlaced), enough to check the rendered picture.
function readPng(buf) {
  assert.equal(buf.toString('latin1', 1, 4), 'PNG');
  let pos = 8; let width = 0; let height = 0; let type = 0; const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos); const kind = buf.toString('latin1', pos + 4, pos + 8); const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9]; assert.equal(data[8], 8); assert.equal(data[12], 0); }
    if (kind === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp; const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]; const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0; const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
      px[y * stride + x] = (v + [0, a, b, (a + b) >> 1, paeth][f]) & 255;
    }
  }
  return { width, height, at: (x, y) => { const i = (Math.round(y) * width + Math.round(x)) * bpp; return [px[i], px[i + 1], px[i + 2]]; } };
}

function hex(rgb) { return '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase(); }
function near(rgb, want, tol) {
  const w = [1, 3, 5].map(i => parseInt(want.slice(i, i + 2), 16));
  return rgb.every((v, i) => Math.abs(v - w[i]) <= tol);
}

test('-Check runs every case in one PowerShell start and prints one expected verdict per case', () => {
  const cases = readCases();
  const results = runCheck(CASES);
  assert.equal(results.length, cases.length, 'one verdict line per case');
  const wrong = [];
  cases.forEach((c, i) => {
    const got = results[i];
    const whyOk = c.why === undefined || got.why === c.why;
    if (got.verdict !== c.expect || !whyOk) wrong.push(`${c.name}: expected ${c.expect}/${c.why}, got ${got.verdict}/${got.why}`);
    assert.deepEqual(Object.keys(got).sort(), ['verdict', 'why']);
  });
  assert.deepEqual(wrong, []);
});

test('every send and spend pattern of the old guard has a case that asks', () => {
  const shell = readCases().filter(c => (c.tool_name === 'Bash' || c.tool_name === 'PowerShell') && c.tool_input && c.tool_input.command);
  const missing = OLD_PATTERNS.filter(p => !shell.some(c => c.expect === 'ask' && new RegExp(p, 'i').test(c.tool_input.command)));
  assert.deepEqual(missing, []);
  const named = name => readCases().find(c => c.name === name);
  assert.equal(named('git status is allowed').expect, 'allow');
  assert.equal(named('aws with a profile still asks').tool_input.command, 'aws --profile restomo ec2 run-instances --image-id ami-1');
  assert.equal(named('vercel domains buy asks').expect, 'ask');
});

test('the brief connector names ask and list, get and read tools pass', () => {
  const mcp = readCases().filter(c => /^mcp__/.test(c.tool_name || ''));
  const toolOf = c => c.tool_name.split('__').slice(2).join('__');
  const words = c => toolOf(c).replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[_-]+/);
  for (const w of CONNECTOR_WORDS) {
    const hit = mcp.find(c => c.expect === 'ask' && (toolOf(c) === w || words(c).includes(w)));
    assert.ok(hit, `no asking case for ${w}`);
  }
  for (const verb of ['list', 'get', 'read']) assert.ok(mcp.some(c => c.expect === 'allow' && words(c)[0] === verb), `no passing ${verb} case`);
});

test('driving, protected and ship cases cover every mode the brief names', () => {
  const cases = readCases();
  const has = (fn, msg) => assert.ok(cases.some(fn), msg);
  has(c => c.why === 'drive' && c.env.AIDINAL_DRIVE_LEASE === 'each' && c.files['drive-lease.json'], 'each with a lease');
  has(c => c.expect === 'allow' && c.env.AIDINAL_DRIVE_LEASE === 'turn' && c.files['drive-lease.json'], 'turn with a lease');
  for (const f of ['guard.ps1', 'guard-rules.json', 'hook.js', 'lib/hook-run.js', 'lib/statusline.js', 'generated/']) {
    has(c => c.why === 'protected' && JSON.stringify(c.tool_input).includes(f), `protected ${f}`);
  }
  for (const t of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) has(c => c.why === 'protected' && c.tool_name === t, `protected ${t}`);
  has(c => c.why === 'ship-unchecked' && c.files['checks.json'] && c.files['checks.json'].at < -7200000, 'a stale check');
  has(c => c.expect === 'allow' && c.env.AIDINAL_SHIP_SELF_CHECKING, 'a self-checking command');
});

test('an allowed call exits 0 quickly and says nothing', () => {
  const call = { ...SEND_CALL, tool_input: { command: 'git status' } };
  const r = runGuard({ input: JSON.stringify(call) });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out + r.err, '');
});

test('HEADLESS blocks a send within 5 s, names the owner, and logs no command text', () => {
  const data = tempDir('data');
  try {
    const r = runGuard({ input: JSON.stringify(SEND_CALL), env: { AIDINAL_DATA: data, AIDINAL_OWNER: OWNER } });
    assert.equal(r.code, 2);
    assert.ok(r.ms < HEADLESS_LIMIT_MS, `took ${r.ms} ms`);
    assert.ok(r.err.includes(OWNER), r.err);
    assert.ok(isSentence(r.err), r.err);
    const log = fs.readFileSync(path.join(data, 'guard-log.txt'), 'utf8').trim().split(/\r?\n/);
    assert.equal(log.length, 1);
    const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) {2}BLOCKED {2}send {2}Bash {2}sha256:([0-9a-f]{12})$/.exec(log[0]);
    assert.ok(m, log[0]);
    assert.ok(Math.abs(Date.parse(m[1]) - Date.now()) < 120000);
    assert.equal(m[2], sha12(SEND_CALL.tool_input.command));
    for (const word of ['curl', 'slack', 'zebra', 'quarterly']) assert.ok(!log[0].toLowerCase().includes(word), word);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('HEADLESS never loads WPF', () => {
  const ps = `$env:AIDINAL_GUARD_HEADLESS = '1'; & '${GUARD}'; $code = $LASTEXITCODE; ` +
    `$wpf = @([AppDomain]::CurrentDomain.GetAssemblies() | Where-Object { $_.GetName().Name -like 'Presentation*' }).Count; ` +
    `[Console]::Out.WriteLine("code=$code wpf=$wpf")`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
    input: JSON.stringify(SEND_CALL), env: cleanEnv({ AIDINAL_GUARD_HEADLESS: '1' }), cwd: ROOT, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, windowsHide: true,
  });
  assert.match(r.stdout, /code=2 wpf=0/);
});

test('a log over 1 MB moves aside to guard-log.txt.old before the next line', () => {
  const data = tempDir('data');
  try {
    const log = path.join(data, 'guard-log.txt');
    fs.writeFileSync(log, 'x'.repeat(1048577));
    const r = runGuard({ input: JSON.stringify(SEND_CALL), env: { AIDINAL_DATA: data } });
    assert.equal(r.code, 2);
    assert.equal(fs.statSync(path.join(data, 'guard-log.txt.old')).size, 1048577);
    assert.match(fs.readFileSync(log, 'utf8'), /^\S+Z {2}BLOCKED {2}send {2}Bash {2}sha256:[0-9a-f]{12}\r?\n$/);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('the refusal says the owner when AIDINAL_OWNER is not set', () => {
  const r = runGuard({ input: JSON.stringify(SEND_CALL) });
  assert.equal(r.code, 2);
  assert.match(r.err, /the owner/i);
  assert.ok(isSentence(r.err), r.err);
});

test('unreadable stdin blocks with a sentence and a BLOCKED unreadable line', () => {
  const data = tempDir('data');
  try {
    for (const input of ['not json at all', '', '[1,2]', '{"tool_input":{"command":"ls"}}']) {
      const r = runGuard({ input, env: { AIDINAL_DATA: data } });
      assert.equal(r.code, 2, `input ${JSON.stringify(input)}`);
      assert.ok(isSentence(r.err), r.err);
    }
    const lines = fs.readFileSync(path.join(data, 'guard-log.txt'), 'utf8').trim().split(/\r?\n/);
    assert.equal(lines.length, 4);
    for (const l of lines) assert.match(l, /^\S+Z {2}BLOCKED {2}unreadable {2}\S+ {2}sha256:[0-9a-f]{12}$/);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('a missing, broken or wrongly shaped rules file blocks even a harmless call', () => {
  const harmless = JSON.stringify({ ...SEND_CALL, tool_input: { command: 'git status' } });
  const good = JSON.parse(fs.readFileSync(RULES, 'utf8'));
  const variants = [undefined, '{"v":1,', JSON.stringify({ v: 1 }), JSON.stringify({ ...good, v: 2 }),
    JSON.stringify({ ...good, commands: [{ why: 'send', say: 'send a message', patterns: ['(unclosed'] }] })];
  for (const rules of variants) {
    const dir = tempDir('rules');
    try {
      const r = runGuard({ input: harmless, script: guardCopy(dir, rules) });
      assert.equal(r.code, 2, `rules ${String(rules).slice(0, 40)}`);
      assert.ok(isSentence(r.err), r.err);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('FORCE_ERROR=build makes the window step throw: exit 2, no window, leases revoked', () => {
  const data = tempDir('data');
  try {
    const own = path.join(data, 'orbs', 'own'); const other = path.join(data, 'orbs', 'other');
    for (const d of [own, other]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'drive-lease.json'), JSON.stringify({ v: 1, at: Date.now() })); }
    const r = runGuard({ input: JSON.stringify(SEND_CALL), env: { AIDINAL_GUARD_FORCE_ERROR: 'build', AIDINAL_DATA: data, AIDINAL_ORB_DIR: own, AIDINAL_OWNER: OWNER } });
    assert.equal(r.code, 2);
    assert.ok(r.ms < 20000, `took ${r.ms} ms`);
    assert.ok(isSentence(r.err), r.err);
    assert.ok(r.err.includes(OWNER), r.err);
    assert.equal(fs.existsSync(path.join(own, 'drive-lease.json')), false);
    assert.equal(fs.existsSync(path.join(other, 'drive-lease.json')), false);
    assert.match(fs.readFileSync(path.join(data, 'guard-log.txt'), 'utf8'), /BLOCKED {2}send {2}Bash/);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('FORCE_ERROR=build never touches an allowed call', () => {
  const call = { ...SEND_CALL, tool_input: { command: 'npm test' } };
  const r = runGuard({ input: JSON.stringify(call), env: { AIDINAL_GUARD_FORCE_ERROR: 'build' } });
  assert.equal(r.code, 0, r.err);
});

test('without AIDINAL_DATA the guard writes no log anywhere', () => {
  const cwd = tempDir('cwd');
  try {
    const before = fs.existsSync(path.join(ROOT, 'guard-log.txt'));
    const r = runGuard({ input: JSON.stringify({ ...SEND_CALL, cwd }), cwd });
    assert.equal(r.code, 2);
    assert.deepEqual(fs.readdirSync(cwd), []);
    assert.equal(fs.existsSync(path.join(ROOT, 'guard-log.txt')), before);
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test('-Check never approves, writes no lease and no log', () => {
  const dir = tempDir('check');
  try {
    const orb = path.join(dir, 'orb'); const data = path.join(dir, 'data');
    fs.mkdirSync(orb); fs.mkdirSync(data);
    const lines = [
      { tool_name: 'mcp__computer-use__left_click', tool_input: {}, env: { AIDINAL_ORB_DIR: orb }, files: {}, expect: 'ask' },
      { tool_name: 'Bash', tool_input: { command: 'git push origin main' }, env: { AIDINAL_SHIP_GATE: 'ask' }, files: {}, expect: 'ask' },
      { tool_name: 'Bash', tool_input: { command: 'sendmail pat@example.com' }, env: {}, files: {}, expect: 'ask' },
    ];
    const file = path.join(dir, 'cases.jsonl');
    fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n'));
    const results = runCheck(file, { AIDINAL_DATA: data });
    assert.deepEqual(results.map(r => r.verdict), ['ask', 'ask', 'ask']);
    assert.deepEqual(fs.readdirSync(orb), []);
    assert.deepEqual(fs.readdirSync(data), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

function render(env, extraArgs = []) {
  const dir = tempDir('render');
  const png = path.join(dir, 'guard.png');
  const r = runGuard({ args: ['-RenderTo', png, ...extraArgs], env });
  assert.equal(r.code, 0, r.err);
  const report = JSON.parse(r.out.trim().split(/\r?\n/).pop());
  const image = readPng(fs.readFileSync(png));
  fs.rmSync(dir, { recursive: true, force: true });
  return { report, image };
}

function modelColor(id) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models.find(x => x.id === id);
    return m ? m.color.toUpperCase() : null;
  } catch { return null; }
}

test('-RenderTo renders the dark Approve dialog off screen with the orb name and model', () => {
  const { report, image } = render({ AIDINAL_ORB_NAME: 'Estimates: room quantities', AIDINAL_ORB_MODEL: 'fable' });
  const p = report.parts;
  assert.equal(report.sources, 0, 'no window or HWND was created');
  assert.equal(image.width, report.width); assert.equal(image.height, report.height);
  assert.equal(p.header.text, `Estimates: room quantities ${DOT} Fable`);
  assert.equal(p.title.text, 'Fable wants to send an email');
  assert.equal(p.title.font, 'Georgia');
  assert.equal(p.reason.text, 'This looks like sending a message to a person.');
  assert.equal(p.reason.font, 'Segoe UI');
  assert.equal(p.note.text, 'Nothing leaves this computer until you approve.');
  assert.equal(p.boxLabel.text, 'Exactly what will run');
  assert.equal(p.box.font, 'Consolas');
  assert.match(p.box.text, /Send-MailMessage/);
  assert.equal(p.deny.text, 'Deny');
  assert.equal(p.approve.text, 'Approve and send');
  assert.equal(p.approve.background, '#C2EFD0');
  const inside = b => [b.x + 6, b.y + b.h / 2];
  assert.ok(near(image.at(...inside(p.approve)), '#C2EFD0', 8), `approve is ${hex(image.at(...inside(p.approve)))}`);
  assert.ok(near(image.at(...inside(p.deny)), '#0A0F0E', 8), `deny is ${hex(image.at(...inside(p.deny)))}`);
  assert.ok(near(image.at(p.card.x + 8, p.card.y + p.card.h - 8), '#0D1413', 8), 'card body');
  const want = modelColor('fable');
  if (want) assert.ok(near(image.at(p.dot.x + p.dot.w / 2, p.dot.y + p.dot.h / 2), want, 24), `dot is ${hex(image.at(p.dot.x + 4, p.dot.y + 4))}`);
});

test('-RenderTo falls back to the sample orb when the orb variables are unset', () => {
  const { report } = render({ AIDINAL_ORB_NAME: null, AIDINAL_ORB_MODEL: null });
  assert.equal(report.parts.header.text, `Owner report: email draft ${DOT} Sonnet`);
  assert.equal(report.parts.title.text, 'Sonnet wants to send an email');
});

test('-RenderTo -Sample renders a driving request with a turn lease button', () => {
  const dir = tempDir('sample');
  try {
    const sample = path.join(dir, 'call.json');
    fs.writeFileSync(sample, JSON.stringify({ tool_name: 'mcp__claude-in-chrome__navigate', tool_input: { url: 'https://example.com' } }));
    const { report } = render({ AIDINAL_DRIVE_LEASE: 'turn', AIDINAL_ORB_MODEL: 'sonnet' }, ['-Sample', sample]);
    assert.equal(report.parts.title.text, 'Sonnet wants to use your browser');
    assert.equal(report.parts.approve.text, 'Approve for this turn');
    assert.equal(report.parts.note.text, 'Nothing on your screen is touched until you approve.');
    assert.match(report.parts.box.text, /navigate/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the rules file copy holds no em dash or exclamation mark', () => {
  const text = fs.readFileSync(RULES, 'utf8');
  assert.ok(!text.includes(EM_DASH));
  const says = [...text.matchAll(/"say":\s*"([^"]*)"/g)].map(m => m[1]);
  assert.ok(says.length > 10);
  for (const s of says) assert.ok(!/!/.test(s) && /^[a-z]/.test(s), s);
});
