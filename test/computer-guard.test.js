'use strict';
// The guard and computer use (Sam, 2026-12-11: "Never ask"): Covort's own computer tools (mcp__computer__*) pass the
// guard, since they carry their own Approve for sends and spends (lib/computer-rules.js), while every other screen
// and browser tool still asks as it did. Run windowless through guard.ps1 -Check (test/fixtures/guard/harness.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const h = require('./fixtures/guard/harness');

test.before(h.preflight);

test('every computer tool passes the guard, whatever it is given, and other screen tools still ask', { timeout: 180000 }, () => {
  const dir = h.tempDir('computer');
  try {
    const own = [
      ['screenshot', {}], ['click', { x: 640, y: 420 }], ['click', { x: 1, y: 1, irreversible: true }], ['move', { x: 1, y: 1 }],
      ['drag', { from_x: 1, from_y: 1, to_x: 2, to_y: 2 }], ['scroll', { x: 1, y: 1, direction: 'down' }], ['type', { text: 'Send-MailMessage -To pat@example.com' }],
      ['key', { keys: 'ctrl+enter' }], ['open_app', { name: 'Outlook' }], ['list_windows', {}], ['focus_window', { app: 'olk' }], ['element_at', { x: 1, y: 1 }], ['wait', { seconds: 1 }],
    ].map(([name, input]) => ({ tool_name: `mcp__computer__${name}`, tool_input: input, env: { AIDINAL_DRIVE_LEASE: 'turn' } }));
    const others = [{ tool_name: 'mcp__computer-use__left_click', tool_input: { coordinate: [1, 1] } }, { tool_name: 'mcp__claude-in-chrome__computer', tool_input: { action: 'left_click' } }];
    const results = h.checkCases(dir, [...own, ...others]);
    assert.deepEqual(results.slice(0, own.length).map(r => r.verdict), own.map(() => 'allow'), JSON.stringify(results));
    assert.deepEqual(results.slice(own.length).map(r => `${r.verdict}/${r.why}`), ['ask/drive', 'ask/drive']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
