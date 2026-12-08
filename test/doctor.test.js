'use strict';
// lib/doctor.js: the start gate. Orbs are refused with one sentence when something they need is missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const doctor = require('../lib/doctor');

const ROOT = path.join('D:', 'apps', 'aidinal');
const WORK = path.join('D:', 'work');
const HOME = path.join('C:', 'Users', 'pat');
const TOOLS = { claude: path.join('D:', 'bin', 'claude.exe'), claudeVersion: '2.1.339', node: path.join('D:', 'node', 'node.exe'), powershell: path.join('D:', 'ps', 'powershell.exe'), gitBash: path.join('D:', 'git', 'bin', 'bash.exe') };
const PRESENT = new Set([path.join(ROOT, 'guard.ps1'), path.join(ROOT, 'hook.js')]);
const slashKey = p => p.replace(/\\/g, '/');
const TRUSTED = { projects: { [slashKey(WORK)]: { hasTrustDialogAccepted: true } } };

function run(over = {}) {
  return doctor.check({
    root: ROOT, tools: TOOLS, workdir: { dir: WORK, created: false, problem: '' },
    exists: p => PRESENT.has(p), loadPty: () => ({ dir: '../prebuilds/win32-x64/' }), claudeJson: TRUSTED,
    ...over,
  });
}
const byId = (results, id) => results.find(r => r.id === id);

test('a ready computer passes every check and orbs can start', () => {
  const results = run();
  assert.deepEqual(results.map(r => r.id), ['claude', 'node', 'powershell', 'gitbash', 'workdir', 'guard', 'hook', 'pty', 'trust']);
  for (const r of results) assert.equal(r.ok, true, r.say);
  assert.equal(doctor.canStartOrbs(results), true);
  assert.equal(doctor.refusal(results), '');
  assert.match(byId(results, 'claude').say, /2\.1\.339/);
  assert.match(byId(results, 'pty').say, /node-pty win32-x64/);
});

test('orbs are refused without guard.ps1, hook.js, Node, PowerShell, Claude Code or a usable work folder', () => {
  const cases = {
    guard: { exists: p => p.endsWith('hook.js') },
    hook: { exists: p => p.endsWith('guard.ps1') },
    node: { tools: { ...TOOLS, node: '' } },
    powershell: { tools: { ...TOOLS, powershell: '' } },
    claude: { tools: { ...TOOLS, claude: '', claudeVersion: '' } },
    workdir: { workdir: { dir: '', created: false, problem: 'The work folder cannot be your home folder, because Claude Code never saves trust there.' } },
    pty: { loadPty: () => { throw new Error('Failed to load native module'); } },
  };
  for (const [id, over] of Object.entries(cases)) {
    const results = run(over);
    const failed = byId(results, id);
    assert.equal(failed.ok, false, id);
    assert.equal(failed.required, true, id);
    assert.equal(doctor.canStartOrbs(results), false, id);
    assert.equal(doctor.refusal(results), failed.say, id);
    assert.match(failed.say, /^[A-Z][^]*\.$/, id);
  }
});

test('Claude Code 2.1.329 is enough, 2.1.328 is not, and an unknown version is refused', () => {
  assert.equal(doctor.MIN_CLAUDE, '2.1.329');
  assert.equal(byId(run({ tools: { ...TOOLS, claudeVersion: '2.1.329' } }), 'claude').ok, true);
  assert.equal(byId(run({ tools: { ...TOOLS, claudeVersion: '2.2.0' } }), 'claude').ok, true);
  const old = byId(run({ tools: { ...TOOLS, claudeVersion: '2.1.328' } }), 'claude');
  assert.equal(old.ok, false);
  assert.match(old.say, /2\.1\.328 is older than 2\.1\.329/);
  assert.match(old.say, /claude update/);
  assert.equal(byId(run({ tools: { ...TOOLS, claudeVersion: '' } }), 'claude').ok, false);
  assert.equal(doctor.compareVersions('2.1.10', '2.1.9') > 0, true);
  assert.equal(doctor.compareVersions('2.1.329', '2.1.329'), 0);
});

test('node-pty: names the prebuild folder that loaded for this computer', () => {
  const arm = byId(run({ loadPty: () => ({ dir: '../prebuilds/win32-arm64/' }) }), 'pty');
  assert.equal(arm.ok, true);
  assert.match(arm.say, /node-pty win32-arm64/);
  const own = byId(run({ loadPty: () => ({ dir: '../build/Release/' }) }), 'pty');
  assert.equal(own.ok, true);
  assert.match(own.say, /built on this computer/);
});

test('Git Bash missing is a notice, not a refusal', () => {
  const results = run({ tools: { ...TOOLS, gitBash: '' } });
  const bash = byId(results, 'gitbash');
  assert.equal(bash.ok, false);
  assert.equal(bash.required, false);
  assert.equal(doctor.canStartOrbs(results), true);
});

test('trust: projects[workdir].hasTrustDialogAccepted, a trusted parent, and a notice when untrusted', () => {
  assert.equal(byId(run(), 'trust').ok, true);
  const untrusted = run({ claudeJson: { projects: { [slashKey(WORK)]: { hasTrustDialogAccepted: false } } } });
  const trust = byId(untrusted, 'trust');
  assert.equal(trust.ok, false);
  assert.equal(trust.required, false);
  assert.match(trust.say, /not trusted the work folder yet/);
  assert.equal(doctor.canStartOrbs(untrusted), true);
  assert.equal(byId(run({ claudeJson: {} }), 'trust').ok, false);
  assert.equal(byId(run({ claudeJson: null }), 'trust').ok, false);
  const parent = { projects: { 'd:/': { hasTrustDialogAccepted: true } } };
  assert.equal(byId(run({ claudeJson: parent }), 'trust').ok, true);
  assert.equal(doctor.trusted({ projects: { [slashKey(WORK).toUpperCase()]: { hasTrustDialogAccepted: true } } }, WORK), true);
  assert.equal(byId(run({ workdir: { dir: '', problem: 'The work folder does not exist.' } }), 'trust'), undefined);
});

test('every sentence the doctor says ends with a period', () => {
  const variants = [run(), run({ tools: {} , exists: () => false, loadPty: () => { throw new Error('x'); }, claudeJson: {} }), run({ tools: { ...TOOLS, claudeVersion: '1.0.0' } })];
  for (const results of variants) for (const r of results) assert.match(r.say, /\.$/, r.say);
});

test('noticeHooks finds claude-notify.mjs and returns CLAUDE_NOTIFY_DRY=1', () => {
  const settings = { hooks: {
    Stop: [{ hooks: [{ type: 'command', command: 'node "$HOME/.claude/scripts/pc/claude-notify.mjs" stop' }] }],
    Notification: [{ hooks: [{ type: 'command', command: 'node "$HOME/.claude/scripts/pc/claude-notify.mjs" input' }] }],
  } };
  const script = path.join(HOME, '.claude', 'scripts', 'pc', 'claude-notify.mjs');
  const fsLike = { readFileSync: p => { if (path.normalize(p) === script) return '// CLAUDE_NOTIFY_DRY=1 prints instead of showing.'; throw new Error('missing'); } };
  assert.deepEqual(doctor.noticeHooks(settings, fsLike, { home: HOME }), { env: { CLAUDE_NOTIFY_DRY: '1' }, unknown: [] });
});

test('noticeHooks names other hooks on Notification, Stop, SessionEnd and UserPromptSubmit as unknown, once each', () => {
  const settings = { hooks: {
    Stop: [
      { matcher: '*', hooks: [{ type: 'command', command: 'node -e "const fs=require(\'fs\');fs.readFileSync(0)"' }, { type: 'command', command: 'node -e "process.exit(0)"' }] },
      { hooks: [{ type: 'command', command: '[ ! -f "$HOME/.claude/skills/impeccable/scripts/impeccable" ] || "$HOME/.claude/skills/impeccable/scripts/impeccable" hook' }] },
    ],
    SessionEnd: [{ hooks: [{ type: 'command', command: path.join('D:', 'tools', 'node.exe'), args: [path.join('D:', 'tools', 'beep.js'), 'end'] }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'http', url: 'http://127.0.0.1:9/x' }] }],
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node guard-of-my-own.js' }] }],
    Notification: 'not a list',
  } };
  const r = doctor.noticeHooks(settings, { readFileSync: () => { throw new Error('no'); } }, { home: HOME });
  assert.deepEqual(r.env, {});
  assert.deepEqual(r.unknown, [
    { event: 'Stop', name: 'an inline Node script' },
    { event: 'Stop', name: 'impeccable' },
    { event: 'SessionEnd', name: 'beep.js' },
    { event: 'UserPromptSubmit', name: 'an http hook' },
  ]);
  const said = doctor.hooksNotice(r.unknown);
  assert.match(said, /Stop \(an inline Node script, impeccable\)/);
  assert.match(said, /\.$/);
  assert.equal(doctor.hooksNotice([]), '');
});

test('a claude-notify.mjs that ignores CLAUDE_NOTIFY_DRY is unknown, and broken settings give nothing', () => {
  const settings = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node C:/somewhere/claude-notify.mjs stop' }] }] } };
  const r = doctor.noticeHooks(settings, { readFileSync: () => 'no flag here' }, { home: HOME });
  assert.deepEqual(r.unknown, [{ event: 'Stop', name: 'claude-notify.mjs' }]);
  assert.deepEqual(doctor.noticeHooks(null), { env: {}, unknown: [] });
  assert.deepEqual(doctor.noticeHooks({ hooks: 5 }), { env: {}, unknown: [] });
});

test('the command line prints one line per check and exits 0 when orbs can start', () => {
  const lines = [];
  const code = doctor.cli({
    write: l => lines.push(l), root: ROOT, tools: TOOLS, workdir: { dir: WORK, created: false, problem: '' },
    exists: p => PRESENT.has(p), loadPty: () => ({ dir: '../prebuilds/win32-x64/' }), claudeJson: { projects: {} },
  });
  assert.equal(code, 0);
  assert.equal(lines.filter(l => l.startsWith('OK ')).length, 8);
  assert.equal(lines.filter(l => l.startsWith('Notice ')).length, 1);
  assert.match(lines.find(l => l.startsWith('Notice ')), /not trusted/);
  assert.match(lines[lines.length - 1], /Orbs can start on this computer\./);
  const blocked = [];
  assert.equal(doctor.cli({ write: l => blocked.push(l), root: ROOT, tools: { ...TOOLS, claude: '' }, workdir: { dir: WORK, problem: '' }, exists: () => true, loadPty: () => ({ dir: 'x/win32-x64' }), claudeJson: TRUSTED }), 1);
  assert.ok(blocked.some(l => l.startsWith('Blocked ')));
});
