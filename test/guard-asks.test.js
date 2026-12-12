'use strict';
// The guard's asks on the phone (guard/asks.ps1): while the Approve window is open, what it shows is written to
// <data>/guard-asks/<id>.json, and an answer the phone left beside it closes the window with that answer. Every run is
// windowless (test/fixtures/guard/harness.js): Show-Dialog is swapped for one that builds the real window and never
// shows it. Nothing here approves anything outside a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./fixtures/guard/harness');
const asks = require('../lib/asks');

const TIMEOUT = { timeout: 240000 };
const SEND = { tool_name: 'Bash', tool_input: { command: "sendmail -t pat@example.com < note.txt" } };
const ORB_NAME = 'Owner report: email draft';

// Builds the real window for the ask (never shown), lets the phone answer through the answer file, runs the timer's
// own step, and answers what the window would have. -Phone '' leaves the phone silent and answers -Local instead.
const PHONE_HARNESS = String.raw`param([string]$Guard, [string]$Phone, [string]$Local, [string]$Record)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
Remove-Item Env:AIDINAL_GUARD_HEADLESS
function Show-Dialog($view, [int]$offset = 0, $ask = $null) {
  $seen = [ordered]@{ ask = $null; files = @() }
  if ($ask) {
    $seen.files = @([IO.Directory]::GetFiles([IO.Path]::GetDirectoryName($ask.file)) | ForEach-Object { [IO.Path]::GetFileName($_) })
    $seen.ask = [IO.File]::ReadAllText($ask.file)
  }
  [IO.File]::AppendAllText($Record, (ConvertTo-Json -InputObject $seen -Compress -Depth 4) + [Environment]::NewLine)
  $win = New-GuardWindow $view $offset $ask
  $seenTimer = [bool]$script:AskTimer
  [IO.File]::AppendAllText($Record, (ConvertTo-Json -InputObject @{ timer = $seenTimer } -Compress) + [Environment]::NewLine)
  if (-not $Phone) { if ($script:AskTimer) { $script:AskTimer.Stop() }; $script:WakeTimer.Stop(); $script:LimitTimer.Stop(); return $Local }
  $answer = [ordered]@{ v = 1; id = $ask.id; answer = $Phone; by = 'phone'; at = 1 }
  [IO.File]::WriteAllText($ask.answer, (ConvertTo-Json -InputObject $answer -Compress))
  Update-FromPhone
  $script:WakeTimer.Stop(); $script:LimitTimer.Stop()
  return $script:GuardAnswer
}
exit (Invoke-Main)
`;

// Read-AskAnswer on answer files the phone did not write the way it should.
const READ_HARNESS = String.raw`param([string]$Guard, [string]$Dir)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
$id = 'a1b2c3d4e5f60718'
$ask = @{ id = $id; file = (Join-Path $Dir ($id + '.json')); answer = (Join-Path $Dir ($id + '.answer.json')); phone = $true }
$off = @{ id = $id; file = $ask.file; answer = $ask.answer; phone = $false }
$out = [ordered]@{}
$out.none = Read-AskAnswer $ask
$write = { param($text) [IO.File]::WriteAllText($ask.answer, $text) }
& $write '{'; $out.broken = Read-AskAnswer $ask
& $write '{"v":1,"id":"0000000000000000","answer":"approve"}'; $out.otherId = Read-AskAnswer $ask
& $write '{"v":2,"id":"a1b2c3d4e5f60718","answer":"approve"}'; $out.otherVersion = Read-AskAnswer $ask
& $write '{"v":1,"id":"a1b2c3d4e5f60718","answer":"yes"}'; $out.otherWord = Read-AskAnswer $ask
& $write '{"v":1,"id":"a1b2c3d4e5f60718","answer":"approve"}'; $out.approve = Read-AskAnswer $ask; $out.approveOffPhone = Read-AskAnswer $off
& $write '{"v":1,"id":"a1b2c3d4e5f60718","answer":"deny"}'; $out.deny = Read-AskAnswer $ask; $out.denyOffPhone = Read-AskAnswer $off
$out.noAsk = Read-AskAnswer $null
[Console]::Out.WriteLine((ConvertTo-Json -InputObject $out -Compress))
`;

test.before(() => h.preflight());

function run(t, { phone = '', local = 'deny', call = SEND, env = {} } = {}) {
  const data = h.tempDir('asks');
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const record = path.join(data, 'shown.jsonl');
  const r = h.runHarness(PHONE_HARNESS, ['-Phone', phone, '-Local', local, '-Record', record], {
    input: JSON.stringify(call),
    env: { AIDINAL_DATA: data, AIDINAL_OWNER: h.OWNER_ID, AIDINAL_OWNER_NAME: h.OWNER, AIDINAL_ORB_NAME: ORB_NAME, AIDINAL_ORB_MODEL: 'sonnet', AIDINAL_ORB_ID: 'pc1_orb_owner', ...env },
  });
  const shown = fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)) : [];
  const left = fs.existsSync(path.join(data, 'guard-asks')) ? fs.readdirSync(path.join(data, 'guard-asks')) : [];
  return { r, shown, left, data };
}

test('while the window is open the ask holds what it shows, word for word, and lib/asks.js reads it', TIMEOUT, t => {
  const { r, shown, left } = run(t, { local: 'deny' });
  assert.equal(r.code, 2, r.err);
  assert.deepEqual([shown.length, shown[1]], [2, { timer: true }], 'the window watches for the phone\'s answer');
  const file = JSON.parse(shown[0].ask);
  assert.match(file.id, /^[0-9a-f]{16}$/);
  assert.deepEqual(shown[0].files, [`${file.id}.json`]);
  assert.deepEqual([file.v, file.why, file.tool, file.orb, file.box, file.lines, file.cut, file.phone, file.approve],
    [1, 'send', 'Bash', 'pc1_orb_owner', SEND.tool_input.command, '1 line', false, true, 'Approve and send']);
  assert.ok(file.header.startsWith(ORB_NAME), file.header);
  assert.match(file.title, /wants to /);
  assert.ok(Number.isInteger(file.pid) && file.pid > 0 && Number.isFinite(file.at));
  const checked = asks.validAsk(file);
  assert.ok(checked, 'lib/asks.js takes the guard\'s ask as it is');
  const view = asks.phoneView(checked);
  assert.deepEqual([view.can, view.title, view.text, view.to], [true, ORB_NAME, SEND.tool_input.command, '']);
  assert.deepEqual(left, [], 'the ask goes when the window closes');
});

test('Approve on the phone closes the window and lets the call through; Deny on the phone blocks it', TIMEOUT, t => {
  const approved = run(t, { phone: 'approve' });
  assert.equal(approved.r.code, 0, approved.r.err);
  assert.match(fs.readFileSync(path.join(approved.data, 'guard-log.txt'), 'utf8'), /APPROVED {2}send {2}Bash/);
  assert.deepEqual(approved.left, [], 'the ask and its answer go once the window closes');
  const denied = run(t, { phone: 'deny', local: 'approve' });
  assert.equal(denied.r.code, 2);
  assert.ok(denied.r.err.startsWith(`${h.OWNER} did not approve this.`), denied.r.err);
  assert.deepEqual(denied.left, []);
});

test('an answer the guard did not ask for, or an Approve for a change to its own files, is never taken', TIMEOUT, t => {
  const dir = h.tempDir('asks-read');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = h.runHarness(READ_HARNESS, ['-Dir', dir]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out.trim().split(/\r?\n/).pop()), {
    none: '', broken: '', otherId: '', otherVersion: '', otherWord: '', approve: 'approve', approveOffPhone: '', deny: 'deny', denyOffPhone: 'deny', noAsk: '',
  });
});

test('a change to Covort\'s own files is written as an ask the phone may see but not approve', TIMEOUT, t => {
  const target = path.join(h.ROOT, 'guard-rules.json');
  const { shown } = run(t, { call: { tool_name: 'Write', tool_input: { file_path: target, content: '{}' } } });
  const file = JSON.parse(shown[0].ask);
  assert.deepEqual([file.why, file.phone], ['protected', false]);
  assert.equal(asks.phoneView(asks.validAsk(file)).can, false);
});

test('without AIDINAL_DATA the window works as before and no ask is written', TIMEOUT, t => {
  const { r, shown } = run(t, { local: 'approve', env: { AIDINAL_DATA: null } });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(shown, [{ ask: null, files: [] }, { timer: false }]);
});

test('an orb asks first before it writes an answer, an ask or phone.json', TIMEOUT, t => {
  const data = h.tempDir('asks-protect');
  const dir = h.tempDir('asks-cases');
  t.after(() => { fs.rmSync(data, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); });
  const env = { AIDINAL_DATA: data };
  const answer = path.join(data, 'guard-asks', 'a1b2c3d4e5f60718.answer.json');
  const results = h.checkCases(dir, [
    { tool_name: 'Write', tool_input: { file_path: answer, content: '{"v":1,"id":"a1b2c3d4e5f60718","answer":"approve"}' }, env },
    { tool_name: 'Bash', tool_input: { command: `echo '{}' > '${answer.replace(/\\/g, '/')}'` }, env },
    { tool_name: 'Write', tool_input: { file_path: path.join(data, 'phone.json'), content: '{}' }, env },
    { tool_name: 'Write', tool_input: { file_path: path.join(data, 'notes.txt'), content: 'kept' }, env },
  ]);
  assert.deepEqual(results.map(x => [x.verdict, x.why]), [['ask', 'protected'], ['ask', 'protected'], ['ask', 'protected'], ['allow', '']]);
});
