'use strict';
// tools/fake-claude.js and /model (MS, 2026-12-16): typed into its terminal, as a bracketed paste or key by key, it
// moves to the model named, prints "Set model to <model>" as Claude Code says it, runs no hook and no turn, and runs
// the status line command, whose input then names the new model. Everything is in temp folders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const fake = require('../tools/fake-claude');

const FIX = path.join(__dirname, 'fixtures', 'fake');
const fwd = p => p.split(path.sep).join('/');
const TIMEOUT = { timeout: 90000 };
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-ms-fake-'));
  temps.push(root);
  const dirs = { root, config: path.join(root, 'config'), tmp: path.join(root, 'tmp'), work: path.join(root, 'work'), log: path.join(root, 'hooks.jsonl') };
  for (const d of [dirs.config, dirs.tmp, dirs.work]) fs.mkdirSync(d, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|AIDINAL|FAKE_)/i.test(k)));
  dirs.env = { ...env, CLAUDE_CONFIG_DIR: dirs.config, CLAUDE_CODE_TMPDIR: dirs.tmp, FAKE_CLAUDE_STEP_MS: '5', FAKE_HOOK_LOG: dirs.log };
  const text = fs.readFileSync(path.join(FIX, 'settings-log.json'), 'utf8').replace(/\{\{node\}\}/g, fwd(process.execPath)).replace(/\{\{fixtures\}\}/g, fwd(FIX));
  dirs.settings = path.join(root, 'settings.json');
  fs.writeFileSync(dirs.settings, text);
  return dirs;
}

function sink() { let text = ''; return { write(s) { text += String(s); return true; }, text: () => text, isTTY: false }; }
const readLog = file => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };

function terminal(sb, argv) {
  const stdin = new PassThrough(), stdout = sink();
  const done = fake.main(argv, { env: sb.env, cwd: sb.work, stdin, stdout, stderr: sink() });
  const until = async (test, what, ms = 20000) => {
    const t0 = Date.now();
    while (!test()) { if (Date.now() - t0 > ms) throw new Error(`Waited for ${what} in:\n${stdout.text()}`); await new Promise(r => setTimeout(r, 20)); }
  };
  return { stdout, done, until, type: s => stdin.write(s) };
}

test('/model as a paste then Enter moves the fake to that model, says Set model to, and runs the status line on it', TIMEOUT, async () => {
  const sb = sandbox();
  const t = terminal(sb, ['--settings', sb.settings, '--model', 'claude-fable-5-2']);
  await t.until(() => /> $/.test(t.stdout.text()), 'the prompt');
  t.type('\x1b[200~/model claude-opus-5-5\x1b[201~');
  t.type('\r');
  await t.until(() => /Set model to claude-opus-5-5/.test(t.stdout.text()), 'Set model to');
  await t.until(() => readLog(sb.log).some(e => e.event === 'statusline'), 'the status line');
  const line = readLog(sb.log).filter(e => e.event === 'statusline').at(-1).input;
  assert.deepEqual(line.model, { id: 'claude-opus-5-5', display_name: 'Opus 5.5' });
  assert.equal(readLog(sb.log).some(e => e.event === 'UserPromptSubmit'), false, '/model is no prompt: no hook runs and no turn');
  t.type('Hello there.\r');
  await t.until(() => readLog(sb.log).some(e => e.event === 'Stop'), 'the next turn');
  const transcript = fs.readdirSync(path.join(sb.config, 'projects')).flatMap(p => fs.readdirSync(path.join(sb.config, 'projects', p)).map(f => path.join(sb.config, 'projects', p, f)))
    .flatMap(f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
  assert.equal(transcript.filter(r => r.type === 'assistant').at(-1).message.model, 'claude-opus-5-5', 'the next answer comes from the new model, in the same session');
  t.type('/exit\r');
  assert.equal(await t.done, 0);
});

test('/model typed key by key with Claude Code\'s short name moves it too', TIMEOUT, async () => {
  const sb = sandbox();
  const t = terminal(sb, ['--settings', sb.settings]);
  await t.until(() => /> $/.test(t.stdout.text()), 'the prompt');
  for (const ch of '/model sonnet\r') t.type(ch);
  await t.until(() => /Set model to claude-sonnet-5-5/.test(t.stdout.text()), 'Set model to');
  t.type('/exit\r');
  assert.equal(await t.done, 0);
});
