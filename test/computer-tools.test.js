'use strict';
// lib/computer-tools.js: the computer tools as the orb's Claude Code sees them (tools/list), each call's arguments
// checked into a command, and what a call gives back. Ported from the Mac version's ComputerToolSchemas.swift and
// ComputerCommand.swift, with Windows' own tools for windows and the element under a point.
const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../lib/computer-tools');
const configLib = require('../lib/config');
const live = require('../lib/live-panel');

const names = tools.TOOLS.map(t => t.name);

test('every tool has a name, a description that is a sentence and an object input schema', () => {
  assert.deepEqual(names, ['screenshot', 'click', 'move', 'drag', 'scroll', 'type', 'key', 'open_app', 'list_windows', 'focus_window', 'element_at', 'wait']);
  for (const t of tools.TOOLS) {
    assert.match(t.description, /^[A-Z].*\.$/, t.name);
    assert.ok(!t.description.includes('\u2014'), `${t.name} has no em dash`);
    assert.equal(t.inputSchema.type, 'object', t.name);
    assert.ok(Array.isArray(t.inputSchema.required), t.name);
    for (const r of t.inputSchema.required) assert.ok(Object.hasOwn(t.inputSchema.properties, r), `${t.name}.${r}`);
  }
  assert.ok(Object.isFrozen(tools.TOOLS));
});

test('the server is called computer, so its tools are mcp__computer__ and the Live panel knows them', () => {
  assert.equal(tools.SERVER_NAME, 'computer');
  assert.equal(tools.TOOL_PATTERN, '^mcp__computer__');
  for (const n of names) assert.equal(live.drives(`mcp__computer__${n}`, [tools.TOOL_PATTERN]), true, n);
  assert.equal(live.drives('mcp__computer-use__click', [tools.TOOL_PATTERN]), false);
  assert.ok(configLib.DEFAULTS.live.tools.includes(tools.TOOL_PATTERN), 'a new config lists the pattern too');
});

test('acting tools send input; screenshot, list_windows, element_at and wait only look', () => {
  assert.deepEqual([...tools.ACTS].sort(), ['click', 'drag', 'focus_window', 'key', 'move', 'open_app', 'scroll', 'type']);
  for (const n of ['screenshot', 'list_windows', 'element_at', 'wait']) assert.equal(tools.ACTS.has(n), false, n);
});

test('click is checked into a command with its defaults', () => {
  assert.deepEqual(tools.parseCall('click', { x: 10, y: 20 }), { ok: true, command: { tool: 'click', x: 10, y: 20, button: 'left', clicks: 1, mods: [], irreversible: false } });
  assert.deepEqual(tools.parseCall('click', { x: 0, y: 0, button: 'Right', clicks: 2, modifiers: ['ctrl', 'Shift'], irreversible: true }).command,
    { tool: 'click', x: 0, y: 0, button: 'right', clicks: 2, mods: ['ctrl', 'shift'], irreversible: true });
  assert.deepEqual(tools.parseCall('click', { x: 1, y: 1, modifiers: ['cmd', 'option'] }).command.mods, ['ctrl', 'alt'], 'aliases read as the key tool reads them');
});

test('a bad argument names the field and what it must be', () => {
  const err = (name, args) => tools.parseCall(name, args).error;
  assert.match(err('click', { y: 2 }), /click needs x: a whole number of pixels in the screenshot\./);
  assert.match(err('click', { x: 1.5, y: 2 }), /x must be a whole number of pixels/);
  assert.match(err('click', { x: -1, y: 2 }), /x must be 0 or more/);
  assert.match(err('click', { x: 1, y: 2, button: 'side' }), /button must be one of left, right, middle/);
  assert.match(err('click', { x: 1, y: 2, clicks: 4 }), /clicks must be a whole number from 1 to 3/);
  assert.match(err('click', { x: 1, y: 2, modifiers: 'ctrl' }), /modifiers must be a list/);
  assert.match(err('click', { x: 1, y: 2, modifiers: ['hyper'] }), /Unknown modifier "hyper"/);
  assert.match(err('click', { x: 1, y: 2, irreversible: 'yes' }), /irreversible must be true or false/);
  assert.match(err('scroll', { x: 1, y: 2 }), /scroll needs direction: one of up, down, left, right/);
  assert.match(err('scroll', { x: 1, y: 2, direction: 'up', amount: 21 }), /amount must be a whole number from 1 to 20/);
  assert.match(err('type', { text: '' }), /type needs text: a non-empty string/);
  assert.match(err('type', { text: 'x'.repeat(5001) }), /too long \(over 5000 characters\)/);
  assert.match(err('key', { keys: 'ctrl+banana' }), /Unknown key "banana"/);
  assert.match(err('wait', { seconds: 11 }), /seconds must be a number from 0 to 10/);
  assert.match(err('open_app', { name: 'C:\\Windows\\notepad.exe' }), /an app name like Outlook or Notepad, not a path/);
  assert.match(err('open_app', { name: 'ms-settings:' }), /not a path/);
  for (const name of ['cleanup.bat', 'run.CMD', 'setup.ps1', 'x.vbs', 'go.js', 'a.lnk', 'b.hta', 'c.msi', 'tool.py']) {
    assert.match(err('open_app', { name }), /not a script or a file/, `${name} would run past the guard`);
  }
  assert.equal(tools.parseCall('open_app', { name: 'notepad.exe' }).ok, true, 'a program by its name still opens');
  assert.equal(tools.parseCall('open_app', { name: 'Notepad++' }).ok, true);
  assert.match(err('focus_window', {}), /focus_window needs title or app/);
  assert.match(err('screenshot', { display: 0 }), /display must be a whole number from 1/);
  assert.match(err('screenshot', { region: [1, 2] }), /region must be an object/);
  assert.match(err('nope', {}), /Unknown tool "nope"/);
  assert.match(err('click', null), /click needs x/);
});

test('every tool parses its good arguments', () => {
  assert.deepEqual(tools.parseCall('screenshot', {}).command, { tool: 'screenshot', display: null, region: null });
  assert.deepEqual(tools.parseCall('screenshot', { display: 2, region: { x: 1, y: 2, width: 3, height: 4 } }).command, { tool: 'screenshot', display: 2, region: { x: 1, y: 2, width: 3, height: 4 } });
  assert.deepEqual(tools.parseCall('move', { x: 3, y: 4 }).command, { tool: 'move', x: 3, y: 4 });
  assert.deepEqual(tools.parseCall('drag', { from_x: 1, from_y: 2, to_x: 3, to_y: 4 }).command, { tool: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } });
  assert.deepEqual(tools.parseCall('scroll', { x: 1, y: 2, direction: 'DOWN' }).command, { tool: 'scroll', x: 1, y: 2, direction: 'down', amount: 3 });
  assert.deepEqual(tools.parseCall('type', { text: 'hi\n' }).command, { tool: 'type', text: 'hi\n', irreversible: false });
  const key = tools.parseCall('key', { keys: ' ctrl+enter ' }).command;
  assert.equal(key.tool, 'key');
  assert.equal(key.keys, 'ctrl+enter');
  assert.deepEqual(key.combo, { key: 'return', vk: 0x0D, ext: false, mods: ['ctrl'] });
  assert.deepEqual(tools.parseCall('open_app', { name: ' Microsoft Edge ' }).command, { tool: 'open_app', name: 'Microsoft Edge' });
  assert.deepEqual(tools.parseCall('list_windows', undefined).command, { tool: 'list_windows' });
  assert.deepEqual(tools.parseCall('focus_window', { app: 'outlook' }).command, { tool: 'focus_window', title: '', app: 'outlook' });
  assert.deepEqual(tools.parseCall('element_at', { x: 5, y: 6 }).command, { tool: 'element_at', x: 5, y: 6 });
  assert.deepEqual(tools.parseCall('wait', { seconds: 1.5 }).command, { tool: 'wait', seconds: 1.5 });
});

test('results are MCP content: text, an error, and a JPEG with its note', () => {
  assert.deepEqual(tools.text('Clicked.'), { content: [{ type: 'text', text: 'Clicked.' }] });
  assert.deepEqual(tools.error('No.'), { content: [{ type: 'text', text: 'No.' }], isError: true });
  assert.deepEqual(tools.image('QUJD', 'Display 1.'), { content: [{ type: 'image', data: 'QUJD', mimeType: 'image/jpeg' }, { type: 'text', text: 'Display 1.' }] });
});

test('isResult accepts only what a call may give back', () => {
  assert.equal(tools.isResult(tools.text('a')), true);
  assert.equal(tools.isResult(tools.image('QUJD', 'n')), true);
  assert.equal(tools.isResult({ content: [{ type: 'text' }] }), false);
  assert.equal(tools.isResult({ content: [{ type: 'image', data: 'x', mimeType: 'image/png' }] }), false);
  assert.equal(tools.isResult({ content: [] }), false);
  assert.equal(tools.isResult(null), false);
});

test('the server tells the model to look first and that sends wait for Approve', () => {
  assert.match(tools.INSTRUCTIONS, /screenshot/);
  assert.match(tools.INSTRUCTIONS, /Approve/);
  assert.ok(!tools.INSTRUCTIONS.includes('\u2014'));
});
