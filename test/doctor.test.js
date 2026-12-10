'use strict';
// lib/doctor.js: the start gate. Orbs are refused with one sentence when something they need is missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const doctor = require('../lib/doctor');
const hookSettings = require('../lib/hook-settings');
const configLib = require('../lib/config');

const ROOT = path.join('D:', 'apps', 'aidinal');
const WORK = path.join('D:', 'work');
const HOME = path.join('C:', 'Users', 'pat');
const TOOLS = { claude: path.join('D:', 'bin', 'claude.exe'), claudeVersion: '2.1.339', node: path.join('D:', 'node', 'node.exe'), powershell: path.join('D:', 'ps', 'powershell.exe'), gitBash: path.join('D:', 'git', 'bin', 'bash.exe') };
// A made-up guard.ps1 that loads three parts, the way the real one lists them.
const PARTS = ['util', 'rules', 'window'];
const guardText = names => `# The guard's parts, loaded in this order.\n$script:Parts = @(${names.map(n => `'${n}'`).join(', ')})\nforeach ($script:Part in $script:Parts) { . (Join-Path $PSScriptRoot ('guard/' + $script:Part + '.ps1')) }\n`;
const partFile = name => path.join(ROOT, 'guard', `${name}.ps1`);
const STATUS_LINE = path.join(ROOT, 'lib', 'statusline.js');
const PRESENT = new Set([path.join(ROOT, 'guard.ps1'), path.join(ROOT, 'hook.js'), STATUS_LINE, ...PARTS.map(partFile)]);
const without = (...gone) => p => PRESENT.has(p) && !gone.includes(p);
// A stand-in for reading guard.ps1: the made-up text, or a missing file.
const guardReader = (text = guardText(PARTS)) => file => {
  if (path.normalize(file) === path.join(ROOT, 'guard.ps1')) return text;
  throw new Error('ENOENT: no such file');
};
const slashKey = p => p.replace(/\\/g, '/');
const TRUSTED = { projects: { [slashKey(WORK)]: { hasTrustDialogAccepted: true } } };
const USER_SETTINGS = path.join(HOME, '.claude', 'settings.json');
const PROJECT_SETTINGS = path.join(WORK, '.claude', 'settings.json');
const LOCAL_SETTINGS = path.join(WORK, '.claude', 'settings.local.json');

// A stand-in for atomic.readJson over a table of made-up settings files; it records each file it was asked for.
function settingsFiles(table = {}) {
  const asked = [];
  const read = (file, fallback) => {
    asked.push(path.normalize(file));
    return Object.prototype.hasOwnProperty.call(table, path.normalize(file)) ? table[path.normalize(file)] : fallback;
  };
  read.asked = asked;
  return read;
}

function run(over = {}) {
  return doctor.check({
    root: ROOT, tools: TOOLS, workdir: { dir: WORK, created: false, problem: '' },
    exists: p => PRESENT.has(p), readText: guardReader(), loadPty: () => ({ dir: '../prebuilds/win32-x64/' }), claudeJson: TRUSTED,
    readJson: settingsFiles(), home: HOME, userSettings: true,
    ...over,
  });
}
const byId = (results, id) => results.find(r => r.id === id);
const allOf = (results, id) => results.filter(r => r.id === id);

test('a ready computer passes every check and orbs can start', () => {
  const results = run();
  assert.deepEqual(results.map(r => r.id), ['claude', 'node', 'powershell', 'gitbash', 'workdir', 'guard', 'guardparts', 'hook', 'statusline', 'hooks', 'pty', 'trust']);
  for (const r of results) assert.equal(r.ok, true, r.say);
  assert.equal(doctor.canStartOrbs(results), true);
  assert.equal(doctor.refusal(results), '');
  assert.match(byId(results, 'claude').say, /2\.1\.339/);
  assert.match(byId(results, 'pty').say, /node-pty win32-x64/);
  assert.equal(byId(results, 'guardparts').say, 'The guard\'s 3 parts are in the app folder.');
  assert.equal(byId(results, 'statusline').say, `The status line file ${path.join('lib', 'statusline.js')} is in the app folder.`);
});

test('orbs are refused without guard.ps1, hook.js, Node, PowerShell, Claude Code or a usable work folder', () => {
  const cases = {
    guard: { exists: without(path.join(ROOT, 'guard.ps1')) },
    hook: { exists: without(path.join(ROOT, 'hook.js')) },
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
  const variants = [run(), run({ tools: {} , exists: () => false, loadPty: () => { throw new Error('x'); }, claudeJson: {} }), run({ tools: { ...TOOLS, claudeVersion: '1.0.0' } }),
    run({ exists: without(partFile('rules'), STATUS_LINE) }), run({ readText: guardReader('no list here') })];
  for (const results of variants) for (const r of results) assert.match(r.say, /^[A-Z][^]*\.$/, r.say);
});

// ---------- the guard's parts and the status line ----------

test('every guard part guard.ps1 lists is checked, with one sentence for each missing one', () => {
  const results = run({ exists: without(partFile('rules'), partFile('window')) });
  const parts = allOf(results, 'guardparts');
  assert.deepEqual(parts.map(r => [r.ok, r.required]), [[false, true], [false, true]]);
  assert.equal(parts[0].say, `The guard part ${path.join('guard', 'rules.ps1')} is missing from ${ROOT}, so the guard cannot run and orbs cannot start.`);
  assert.equal(parts[1].say, `The guard part ${path.join('guard', 'window.ps1')} is missing from ${ROOT}, so the guard cannot run and orbs cannot start.`);
  assert.equal(doctor.canStartOrbs(results), false);
  assert.equal(doctor.refusal(results), parts[0].say);
  assert.equal(byId(run({ exists: without(partFile('util')) }), 'guardparts').say, `The guard part ${path.join('guard', 'util.ps1')} is missing from ${ROOT}, so the guard cannot run and orbs cannot start.`);
});

test('the parts come from guard.ps1 itself: a part it gains is checked, and a list that cannot be read refuses orbs', () => {
  const gained = run({ readText: guardReader(guardText([...PARTS, 'sed'])) });
  assert.deepEqual(allOf(gained, 'guardparts').map(r => r.say), [`The guard part ${path.join('guard', 'sed.ps1')} is missing from ${ROOT}, so the guard cannot run and orbs cannot start.`]);
  assert.equal(byId(run({ readText: guardReader(guardText(['util'])) }), 'guardparts').say, 'The guard\'s one part is in the app folder.');
  const unreadable = 'Aidinal could not read the list of parts in the guard file guard.ps1, so orbs cannot start.';
  const broken = ['# no list at all\n', '$script:Parts = @()\n', '$script:Parts = @(\'util\', $extra)\n', '$script:Parts = @(\'..\\\\x\')\n', "$script:Parts = @('a b')\n"];
  for (const text of broken) {
    const results = run({ readText: guardReader(text) });
    assert.deepEqual(allOf(results, 'guardparts').map(r => [r.ok, r.required, r.say]), [[false, true, unreadable]], text);
    assert.equal(doctor.canStartOrbs(results), false, text);
  }
  const throws = run({ readText: () => { throw new Error('EACCES: permission denied'); } });
  assert.equal(byId(throws, 'guardparts').say, unreadable);
  // guard.ps1 itself missing: its own line says so, and the parts are not looked for.
  const noGuard = run({ exists: without(path.join(ROOT, 'guard.ps1')), readText: () => { throw new Error('should not be read'); } });
  assert.equal(byId(noGuard, 'guardparts'), undefined);
  assert.match(doctor.refusal(noGuard), /guard\.ps1 is missing/);
});

test('guardParts reads the list the way guard.ps1 writes it, on one line or several, with either quote', () => {
  // The guard follow-up's list, as it loads its parts: the doctor takes it from the file, never from a copy.
  const followUp = ['util', 'rules', 'paths', 'words', 'psread', 'pswalk', 'programs', 'ruletext', 'inner', 'runners', 'writes', 'sed', 'anywrite', 'capscan', 'commands', 'ships', 'drive', 'connectors', 'say', 'log', 'window', 'check'];
  assert.deepEqual(doctor.guardParts(guardText(followUp)), followUp);
  assert.deepEqual(doctor.guardParts('$Script:Parts=@(\n  "util",\n  \'rules\'\n)'), ['util', 'rules']);
  for (const bad of [null, '', '$script:Parts = @()', '$script:Parts = @(\'util\' + \'x\')', '$Parts = @(\'util\')']) assert.equal(doctor.guardParts(bad), null, String(bad));
});

test('the real guard.ps1 names its parts, every one is in the repo, and the real app folder passes both checks', () => {
  const root = path.join(__dirname, '..');
  const names = doctor.guardParts(fs.readFileSync(path.join(root, 'guard.ps1'), 'utf8'));
  assert.ok(Array.isArray(names) && names.length >= 10, `guard.ps1 lists ${JSON.stringify(names)}`);
  for (const name of names) assert.ok(fs.existsSync(path.join(root, 'guard', `${name}.ps1`)), `guard/${name}.ps1 is in the repo`);
  const results = doctor.check({ tools: TOOLS, workdir: { dir: WORK, created: false, problem: '' }, loadPty: () => ({ dir: '../prebuilds/win32-x64/' }), claudeJson: TRUSTED,
    readJson: settingsFiles(), home: HOME, userSettings: true });
  for (const id of ['guard', 'guardparts', 'hook', 'statusline']) assert.equal(byId(results, id).ok, true, byId(results, id).say);
  assert.equal(byId(results, 'guardparts').say, `The guard's ${names.length} parts are in the app folder.`);
});

test('lib/statusline.js missing is a notice that names what orbs lose, and it is not looked for when the status line is off', () => {
  const results = run({ exists: without(STATUS_LINE) });
  const line = byId(results, 'statusline');
  assert.deepEqual([line.ok, line.required], [false, false]);
  assert.equal(line.say, `The status line file ${path.join('lib', 'statusline.js')} is missing from ${ROOT}, so orbs cannot show their tokens, cost or usage limits.`);
  assert.equal(doctor.canStartOrbs(results), true);
  assert.equal(byId(run({ statusLine: false, exists: without(STATUS_LINE) }), 'statusline'), undefined);
  assert.equal(byId(run({ statusLine: true }), 'statusline').ok, true);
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
    exists: p => PRESENT.has(p), readText: guardReader(), loadPty: () => ({ dir: '../prebuilds/win32-x64/' }), claudeJson: { projects: {} },
    readJson: settingsFiles(), home: HOME, userSettings: true,
  });
  assert.equal(code, 0);
  assert.equal(lines.filter(l => l.startsWith('OK ')).length, 11);
  assert.equal(lines.filter(l => l.startsWith('Notice ')).length, 1);
  assert.match(lines.find(l => l.startsWith('Notice ')), /not trusted/);
  assert.match(lines[lines.length - 1], /Orbs can start on this computer\./);
  const blocked = [];
  assert.equal(doctor.cli({ write: l => blocked.push(l), root: ROOT, tools: { ...TOOLS, claude: '' }, workdir: { dir: WORK, problem: '' }, exists: () => true, readText: guardReader(), loadPty: () => ({ dir: 'x/win32-x64' }), claudeJson: TRUSTED, readJson: settingsFiles(), home: HOME, userSettings: true }), 1);
  assert.ok(blocked.some(l => l.startsWith('Blocked ')));
});

test('the command line names each missing guard part as Blocked, a missing status line as a Notice, and skips it when turned off', () => {
  const lines = [];
  const deps = { root: ROOT, tools: TOOLS, workdir: { dir: WORK, created: false, problem: '' }, readText: guardReader(), loadPty: () => ({ dir: '../prebuilds/win32-x64/' }),
    claudeJson: TRUSTED, readJson: settingsFiles(), home: HOME, userSettings: true };
  assert.equal(doctor.cli({ ...deps, write: l => lines.push(l), exists: without(partFile('rules'), STATUS_LINE) }), 1);
  assert.deepEqual(lines.filter(l => /guard part|status line/.test(l)), [
    `Blocked The guard part ${path.join('guard', 'rules.ps1')} is missing from ${ROOT}, so the guard cannot run and orbs cannot start.`,
    `Notice The status line file ${path.join('lib', 'statusline.js')} is missing from ${ROOT}, so orbs cannot show their tokens, cost or usage limits.`,
  ]);
  const off = [];
  assert.equal(doctor.cli({ ...deps, statusLine: false, write: l => off.push(l), exists: without(STATUS_LINE) }), 0);
  assert.equal(off.some(l => /status line/.test(l)), false);
});

test('the command line refuses when a settings file turns the hooks off', () => {
  const lines = [];
  const code = doctor.cli({
    write: l => lines.push(l), root: ROOT, tools: TOOLS, workdir: { dir: WORK, created: false, problem: '' },
    exists: p => PRESENT.has(p), readText: guardReader(), loadPty: () => ({ dir: '../prebuilds/win32-x64/' }), claudeJson: TRUSTED,
    readJson: settingsFiles({ [LOCAL_SETTINGS]: { disableAllHooks: true } }), home: HOME, userSettings: true,
  });
  assert.equal(code, 1);
  assert.ok(lines.some(l => l.startsWith('Blocked ') && l.includes('disableAllHooks')));
  assert.equal(lines.filter(l => l.startsWith('Blocked ')).length, 1, lines.join('\n'));
});

// ---------- hooks turned off by a settings file the orbs load ----------

test('disableAllHooks or allowManagedHooksOnly in any settings file the orbs load refuses orbs with one sentence', () => {
  const cases = [
    [USER_SETTINGS, { disableAllHooks: true }, 'disableAllHooks'],
    [PROJECT_SETTINGS, { allowManagedHooksOnly: true }, 'allowManagedHooksOnly'],
    [LOCAL_SETTINGS, { disableAllHooks: true, theme: 'dark' }, 'disableAllHooks'],
  ];
  for (const [file, settings, key] of cases) {
    const results = run({ readJson: settingsFiles({ [file]: settings }) });
    const hooks = byId(results, 'hooks');
    assert.equal(hooks.ok, false, file);
    assert.equal(hooks.required, true, file);
    assert.equal(doctor.canStartOrbs(results), false, file);
    assert.equal(doctor.refusal(results), hooks.say, file);
    assert.ok(hooks.say.includes(file), hooks.say);
    assert.ok(hooks.say.includes(key), hooks.say);
    assert.match(hooks.say, /^[A-Z][^]*\.$/);
  }
});

test('the hooks check reads the user settings only when orbs load them, and the work folder\'s settings always', () => {
  const read = settingsFiles({ [USER_SETTINGS]: { disableAllHooks: true } });
  const results = run({ readJson: read, userSettings: false });
  assert.equal(byId(results, 'hooks').ok, true);
  assert.deepEqual(read.asked.sort(), [LOCAL_SETTINGS, PROJECT_SETTINGS].sort());
  assert.equal(byId(run({ readJson: settingsFiles({ [USER_SETTINGS]: { disableAllHooks: false, allowManagedHooksOnly: 'yes' } }) }), 'hooks').ok, true);
  assert.equal(byId(run({ readJson: settingsFiles({ [LOCAL_SETTINGS]: null, [PROJECT_SETTINGS]: [true] }) }), 'hooks').ok, true);
  const noWork = run({ workdir: { dir: '', problem: 'The work folder does not exist.' }, readJson: settingsFiles({ [LOCAL_SETTINGS]: { disableAllHooks: true } }) });
  assert.equal(byId(noWork, 'hooks').ok, true);
});

// ---------- the person's own hooks are named without anything secret ----------

test('a hook that posts to a webhook is named by its program or script, never by any part of the address', () => {
  // Made-up addresses only: nothing here is a real webhook, topic or token.
  const commands = [
    'curl -fsS -X POST -d @- https://hooks.slack.com/services/TFAKE0/BFAKE0/fakeSECRETwebhookTOKEN',
    'curl -H "Content-Type: application/json" -d \'{"content":"Claude is done"}\' https://discord.com/api/webhooks/0000/fakeSECRETdiscordTOKEN',
    'curl -d "Claude needs you" ntfy.sh/pat-private-topic-8f2k',
    'curl -d "Claude needs you" https://ntfy.sh',
    'SLACK_TOKEN=notreal-SECRET-123 curl -d x https://slack.com/api/chat.postMessage',
    'powershell -NoProfile -Command "Invoke-RestMethod -Method Post -Uri https://hooks.slack.com/services/T1/B1/psSECRETtoken"',
    'node notify.js https://hooks.slack.com/services/T2/B2/nodeSECRETtoken',
    'python3 https://example.com/run/pySECRET.py',
  ];
  const settings = { hooks: {
    Stop: commands.map(command => ({ hooks: [{ type: 'command', command }] })),
    Notification: [{ hooks: [{ type: 'command', command: path.join('D:', 'tools', 'curl.exe'), args: ['-d', 'x', 'https://hooks.slack.com/services/T3/B3/execSECRET.js'] }] }],
  } };
  const r = doctor.noticeHooks(settings, { readFileSync: () => { throw new Error('no'); } }, { home: HOME });
  assert.deepEqual(r.unknown, [
    { event: 'Notification', name: 'curl.exe' },
    { event: 'Stop', name: 'curl' },
    { event: 'Stop', name: 'powershell' },
    { event: 'Stop', name: 'notify.js' },
    { event: 'Stop', name: 'python3' },
  ]);
  const said = doctor.hooksNotice(r.unknown).toLowerCase();
  for (const part of ['hooks.slack.com', 'tfake0', 'bfake0', 'secret', 'token', 'discord', 'webhook', 'ntfy', 'pat-private-topic', 'notreal', 'slack', 'example.com', 'services']) {
    assert.ok(!said.includes(part), `${part} is in: ${said}`);
  }
});

test('a hook is named by the program after a test, past VAR=value words, and a URL is never a name', () => {
  const name = command => doctor.hookName({ type: 'command', command });
  assert.equal(name('[ -x "$HOME/bin/notify" ] && "$HOME/bin/notify" done'), 'notify');
  assert.equal(name('TOKEN=abc123 LEVEL=2 "$HOME/bin/notify-me" now'), 'notify-me');
  assert.equal(name('https://hooks.slack.com/services/A/B/SECRET'), 'a command hook');
  assert.equal(name('hooks.example.com/notify/SECRET.sh'), 'a command hook');
  assert.equal(name(''), 'a command hook');
  assert.equal(name('powershell -NoProfile -File "C:/Tools/beep.ps1" -Url https://x.example.com/SECRET.ps1'), 'beep.ps1');
  assert.equal(doctor.hookName({ type: 'command', command: path.join('D:', 'node', 'node.exe'), args: ['-e', 'fetch("https://x.example.com/SECRET.js")'] }), 'node.exe');
});

// ---------- the start gate a running app keeps ----------

test('the start gate checks again on every run, so a file that went missing after start refuses the next orb', () => {
  let present = true;
  const gate = doctor.createGate({ check: () => run({ exists: p => present && PRESENT.has(p) }), now: () => 0 });
  assert.equal(doctor.canStartOrbs(gate.run()), true);
  assert.equal(gate.ok(), true);
  present = false;
  assert.equal(doctor.canStartOrbs(gate.run()), false);
  assert.equal(gate.ok(), false);
  assert.match(gate.refusal(), /guard\.ps1/);
  assert.ok(gate.results().some(r => r.id === 'guard' && !r.ok));
});

test('a refused gate looks for the tools again before it checks, at most once every 30 seconds', () => {
  let clock = 1000;
  let version = '2.1.300';
  let looked = 0;
  const gate = doctor.createGate({
    check: () => run({ tools: { ...TOOLS, claudeVersion: version } }),
    lookAgain: () => { looked += 1; },
    now: () => clock,
  });
  assert.equal(doctor.canStartOrbs(gate.run()), false);
  assert.equal(looked, 0);                 // the first run is the start's own check
  gate.run();
  assert.equal(looked, 1);                 // refused: the tools are looked for again first
  clock += 29000;
  gate.run();
  assert.equal(looked, 1);                 // not again within 30 seconds
  clock += 1000;
  version = '2.1.339';                     // claude update ran meanwhile
  assert.equal(doctor.canStartOrbs(gate.run()), true);
  assert.equal(looked, 2);
  gate.run();
  assert.equal(looked, 2);                 // an open gate never looks again
});

test('the app gate adds one Blocked line for each program or file the generated hook settings need that is missing', () => {
  const settings = hookSettings.build({ root: ROOT, tools: TOOLS, config: configLib.validate({}).config });
  const all = new Set([...PRESENT, TOOLS.node, TOOLS.powershell]);
  const ready = doctor.checkGate({ ...gateDeps(), settings, exists: p => all.has(p) });
  assert.equal(doctor.canStartOrbs(ready), true);
  assert.equal(ready.filter(r => r.id === 'hookfiles').length, 0);
  const noNode = doctor.checkGate({ ...gateDeps(), settings, exists: p => all.has(p) && p !== TOOLS.node });
  const missing = noNode.filter(r => r.id === 'hookfiles');
  assert.equal(missing.length, 1);
  assert.ok(missing[0].say.includes(TOOLS.node));
  assert.equal(missing[0].required, true);
  assert.equal(doctor.canStartOrbs(noNode), false);
  const unreadable = doctor.checkGate({ ...gateDeps(), settings: null, exists: p => all.has(p) });
  assert.equal(doctor.canStartOrbs(unreadable), false);
  assert.match(doctor.refusal(unreadable), /hook settings are missing or broken/);
});

function gateDeps() {
  return { root: ROOT, tools: TOOLS, workdir: { dir: WORK, created: false, problem: '' }, readText: guardReader(), loadPty: () => ({ dir: '../prebuilds/win32-x64/' }), claudeJson: TRUSTED, readJson: settingsFiles(), home: HOME, userSettings: true };
}
