'use strict';
// lib/step-words.js: a tool call in plain words from tool names and descriptions only.
// lib/redact.js: no secret, path or code leaves the computer, judged before any clipping, in linear time.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const words = require('../lib/step-words.js');
const redact = require('../lib/redact.js');
const status = require('../lib/status.js');

// Made-up keys, paths and names are built from parts so the repo scanners never see a literal one.
const label = (...p) => p.join('');
const winPath = (...p) => ['C:', 'Users', 'pat', ...p].join('\\');
const AWS_KEY = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/');
const DOTTED = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GhIjKl', 'MnOpQrStUvWxYz0123AbCdEfGhI'].join('.');
// A 40-character key that starts with '/' and holds another '/', so it reads like a path.
const SLASH_KEY = ['', 'wJalrXUtnFEMI', 'K7MDENGbPxRfiCYEXAMPLEKEY'].join('/');
const PLAIN = [
  'Refreshed the token cache for the session.', 'Rotated the secret afterwards successfully.', 'Editing apps/web/pricebook/items.ts now.',
  'Moved tax to the summary row.', 'Checked the password reset page.', 'Raised maxTokens: 4000 for the run.', 'Raised max_tokens: 4000 for the run.',
  'The token budget is 4000 for each turn.', 'Rewrote the tokenizer: it is faster now.', 'Edited packages/ui/src/Button2/variants/primary today.',
];

test('status.js uses the helpers of redact.js and keeps no copy of its own', () => {
  for (const name of ['clip', 'safeText', 'looksSecret', 'looksLikeCode', 'stripPaths']) assert.equal(status.text[name], redact[name], name);
  const src = require('node:fs').readFileSync(path.join(__dirname, '..', 'lib', 'status.js'), 'utf8');
  assert.doesNotMatch(src, /SECRET_PATTERNS|KEY_SHAPES|CODE_PATTERNS|WIN_PATH|POSIX_PATH/);
});

test('fused secret names are caught: PGPASSWORD, ADMINPASSWORD, AUTHTOKEN and the like', () => {
  const fused = [
    label('PGPASS', 'WORD=Winter2026'), label('Set ADMINPASS', 'WORD= hunter22 first.'), label('AUTHTO', 'KEN=abc123 in the file.'),
    label('export MYSQLPW', 'D=x9'), label('the dbpass', 'word: Winter2026'), label('SLACKBOTTO', 'KEN=abc'), label('gitlabapi', 'key=x9'),
  ];
  for (const text of fused) {
    assert.ok(redact.looksSecret(text), text);
    assert.equal(redact.safeText(text, 120), '', text);
    assert.equal(redact.keep(text, 120), '', text);
  }
});

test('quoted and bracketed secret names are caught, escaped or not', () => {
  const quoted = [
    label('{"pass', 'word": "Winter2026"}'), label("env['DB_PASS", "WORD'] = 'Winter2026'"), label('config["api_', 'key"]="x9"'),
    label('{\\"pass', 'word\\":\\"Winter2026\\"}'), label("settings('TO", "KEN') = abc"), label('"client_secret', '": "rk"'),
  ];
  for (const text of quoted) {
    assert.ok(redact.looksSecret(text), text);
    assert.equal(redact.keep(text, 60), '', text);
  }
});

test('a key that looks like a path is caught before its path is cut', () => {
  const text = 'Used ' + SLASH_KEY + ' for the deploy.';
  assert.equal(SLASH_KEY.length, 40);
  assert.ok(!redact.looksSecret(redact.stripPaths(text)), 'cutting the path alone hides the key');
  assert.ok(redact.looksSecret(text));
  assert.equal(redact.safeText(text, 120), '');
  assert.equal(redact.keep(text, 120), '');
});

test('a text is judged whole before it is clipped, so no piece of a key is kept', () => {
  const lead = 'Saved the settings for the staging deploy and then stored ';
  const cases = [[lead + AWS_KEY + ' in the vault.', 70], ['The bot runs on ' + DOTTED + ' for the deploy.', 60], [lead + label('s', 'k-ant-api03-') + 'a1B2c3D4e5F6g7H8i9J0k1L2' + '.', 64]];
  for (const [text, n] of cases) {
    const piece = redact.clip(text, n);
    assert.ok(!redact.looksSecret(piece), `the clipped piece alone passes for plain words: ${piece}`);
    assert.equal(redact.keep(text, n), '', text);
    assert.equal(redact.safeText(text, n), '', text);
  }
  assert.equal(redact.keep('Ran the unit tests and the lint step, all green.', 20), 'Ran the unit tests…');
  assert.equal(redact.keep(null, 20), '');
});

test('plain sentences, paths and numbers stay', () => {
  for (const text of PLAIN) {
    assert.ok(!redact.looksSecret(text), text);
    assert.equal(redact.keep(text, 200), text);
  }
  assert.equal(redact.safeText('Saved ' + winPath('notes.txt') + ' for later.', 120), 'Saved notes.txt for later.');
  assert.equal(redact.safeText('Write to noreply' + '@anthropic.com or team' + '@example.com today.', 120), 'Write to noreply@anthropic.com or team@example.com today.');
  assert.ok(redact.looksSecret('mail pat' + '@' + 'restomo.com'));
  assert.equal(redact.clip(42, 10), '42');
  assert.equal(redact.clip({}, 10), '');
});

// Long unbroken runs that make a backtracking rule try every start against the rest of the run.
function adversarial() {
  const MB = 1024 * 1024;
  const fill = (unit, n = MB) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
  return {
    letters: fill('a'), dotted: fill('a.'), ats: fill('a@'), jwtish: fill('ey' + 'J-'), backslashes: fill('\\'), tokens: fill('token '),
    tags: fill('<a '), imports: fill('import x '), selects: fill('SELECT a '), drives: fill('C:\\a '), slashes: fill(' /a a'), joined: fill('a_'),
    names: fill('password '), keys: fill('-----BEGIN '), domain: 'x@' + fill('a.'), digits: fill('1'), mixed: fill('aB1/'), longDomain: fill('a') + '@' + fill('b.') + '1',
    quotes: 'token' + fill('"'), spaces: 'password' + fill(' ') + 'x', words: fill('ab ') + '\\',
  };
}

test('every rule is linear: a 1 MB unbroken run is judged in well under a few seconds', { timeout: 120000 }, () => {
  const LIMIT_MS = 4000;
  for (const [name, text] of Object.entries(adversarial())) {
    const started = Date.now();
    redact.looksSecret(text);
    redact.looksLikeCode(text);
    redact.stripPaths(text);
    redact.safeText(text, 120);
    redact.keep(text, 120);
    const ms = Date.now() - started;
    assert.ok(ms < LIMIT_MS, `${name} took ${ms} ms`);
  }
});

test('shell steps are said from their description only, never from the command', () => {
  const cmd = 'curl -u pat:' + label('Hunter2', 'abcdef') + ' https://example.com';
  assert.equal(words.say('Bash', { command: cmd, description: 'Fetch the price list' }), 'Fetch the price list');
  assert.equal(words.say('Bash', { command: cmd }), 'Running a command');
  assert.equal(words.say('PowerShell', { command: 'Get-ChildItem', description: '' }), 'Running a PowerShell command');
  assert.equal(words.say('Monitor', { command: 'tail -f build.log' }), 'Watching a command');
  assert.equal(words.say('Monitor', { command: 'tail -f build.log', description: 'Watch the build log' }), 'Watch the build log');
  assert.equal(words.say('Bash', { command: 'x', description: label('Use TO', 'KEN=abc123 now') }), 'Running a command');
  assert.equal(words.say('Bash', { command: 'x', description: 'a'.repeat(300) }).length, 120);
  for (const tool of ['Bash', 'PowerShell', 'Monitor']) assert.ok(!words.say(tool, { command: cmd }).includes('curl'));
});

test('Grep and Glob never echo their pattern, and files are said by their last parts', () => {
  assert.equal(words.say('Grep', { pattern: 'apiKey\\s*=', path: winPath('code') }), 'Searching the files');
  assert.equal(words.say('Glob', { pattern: '**/*.secret' }), 'Finding files');
  assert.equal(words.say('Read', { file_path: winPath('code', 'web', 'a.ts') }), 'Reading web/a.ts');
  assert.equal(words.say('Read', { file_path: winPath('notes.txt') }), 'Reading notes.txt');
  assert.equal(words.say('Edit', { file_path: winPath('code', 'web', 'a.ts') }), 'Writing web/a.ts');
  assert.equal(words.say('MultiEdit', { file_path: ['', 'home', 'pat', 'x.md'].join('/') }), 'Writing x.md');
  assert.equal(words.say('Write', { file_path: 'docs/plan.md' }), 'Writing docs/plan.md');
  assert.equal(words.say('NotebookEdit', { notebook_path: winPath('nb', 'model.ipynb') }), 'Writing nb/model.ipynb');
  assert.equal(words.say('Read', {}), 'Reading a file');
  assert.equal(words.say('Edit', null), 'Writing a file');
});

test('other tools are said in plain words', () => {
  assert.equal(words.say('Agent', { description: 'Look through the code', prompt: 'secret plan' }), 'Asking a helper: Look through the code');
  assert.equal(words.say('Task', {}), 'Asking a helper');
  assert.equal(words.say('Workflow', { script: 'export default 1' }), 'Running a workflow');
  assert.equal(words.say('WebFetch', { url: 'https://docs.example.com/a?key=' + label('abc', '123') }), 'Reading a page on docs.example.com');
  assert.equal(words.say('WebFetch', { url: 'not a url' }), 'Reading a web page');
  assert.equal(words.say('WebSearch', { query: 'restomo price book' }), 'Searching the web for restomo price book');
  assert.equal(words.say('WebSearch', {}), 'Searching the web');
  assert.equal(words.say('AskUserQuestion', { questions: [] }), 'Asking you a question');
  assert.equal(words.say('TodoWrite', { todos: [] }), 'Updating the plan');
  assert.equal(words.say('TaskCreate', { subject: 'Step 1' }), 'Adding a step to the plan');
  assert.equal(words.say('TaskUpdate', { taskId: '1' }), 'Updating a step of the plan');
  assert.equal(words.say('mcp__claude-in-chrome__computer', {}), 'claude-in-chrome: computer');
  assert.equal(words.say('mcp__example__list_files', {}), 'example: list files');
  assert.equal(words.say('SomeNewTool', {}), 'SomeNewTool');
  assert.equal(words.say('', {}), 'A step');
  assert.equal(words.say(42, {}), 'A step');
});

test('failed says the step did not work, and filesOf names only the files a write touches', () => {
  assert.equal(words.failed('Bash', { command: 'npm test', description: 'Run the tests' }), 'Run the tests did not work.');
  assert.equal(words.failed('Edit', { file_path: winPath('web', 'a.ts') }), 'Writing web/a.ts did not work.');
  assert.equal(words.failed('Bash', { command: 'npm test' }), 'Running a command did not work.');
  const file = winPath('web', 'a.ts');
  for (const tool of ['Edit', 'Write', 'MultiEdit']) assert.deepEqual(words.filesOf(tool, { file_path: file }), [file]);
  assert.deepEqual(words.filesOf('NotebookEdit', { notebook_path: file }), [file]);
  assert.deepEqual(words.filesOf('Read', { file_path: file }), []);
  assert.deepEqual(words.filesOf('Bash', { command: 'echo > ' + file }), []);
  assert.deepEqual(words.filesOf('Edit', { file_path: '' }), []);
  assert.deepEqual(words.filesOf('Edit', { file_path: 7 }), []);
  assert.deepEqual(words.filesOf('Edit', null), []);
});

test('isShell and isAgent name the shell and agent tools', () => {
  for (const t of ['Bash', 'PowerShell', 'Monitor']) assert.equal(words.isShell(t), true, t);
  for (const t of ['Read', 'Agent', '', undefined, 'bash']) assert.equal(words.isShell(t), false, String(t));
  for (const t of ['Agent', 'Task']) assert.equal(words.isAgent(t), true, t);
  for (const t of ['Bash', 'Workflow', null]) assert.equal(words.isAgent(t), false, String(t));
});
