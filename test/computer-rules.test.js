'use strict';
// lib/computer-rules.js: the tripwire in front of sends and spends. A click on a control named Send, Pay or Place order,
// Enter in a mail or chat app, ctrl+enter, a line break typed into a chat, and Enter in a terminal (which would run a
// command past the guard) wait for Approve; everything else runs without asking. Ported from the Mac version's
// AgentScreenRules.swift and AgentApps.swift, extended for Windows apps. Also: Covort's own windows are never driven,
// and the Needs you line an Approve shows. Made-up places only.
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../lib/computer-rules');
const tools = require('../lib/computer-tools');
const needs = require('../lib/needs');

const cmd = (name, args) => tools.parseCall(name, args).command;
const place = (over = {}) => ({ hwnd: 100, pid: 4000, process: 'notepad', cls: 'Notepad', title: 'notes.txt - Notepad', element: { name: '', type: '', label: '', value: '' }, ...over });
const at = (label, over = {}) => place({ element: { name: label, type: 'button', label, value: '' }, ...over });

test('a click on a control whose name sends or spends asks; an everyday control does not', () => {
  for (const [label, why] of [['Send', 'send'], ['Reply all', 'send'], ['Post', 'send'], ['Submit', 'send'], ['Publish', 'send'], ['Forward', 'send'],
    ['Pay now', 'spend'], ['Buy now', 'spend'], ['Place your order', 'spend'], ['Proceed to checkout', 'spend'], ['Confirm purchase', 'spend'], ['Transfer', 'spend'], ['Subscribe', 'spend']]) {
    const ask = rules.askFor(cmd('click', { x: 1, y: 1 }), at(label));
    assert.ok(ask, label);
    assert.equal(ask.why, why, label);
    assert.match(ask.action, /^press "/, label);
  }
  for (const label of ['Sign in', 'Sign out', 'Sender', 'Sort order', 'Payload', 'Compose', 'Bold', 'Senders list', '']) {
    assert.equal(rules.askFor(cmd('click', { x: 1, y: 1 }), at(label)), null, label);
  }
});

test('risky words are found through case, look-alike forms and characters no one can see', () => {
  assert.equal(rules.riskyWord('SEND').why, 'send');
  assert.equal(rules.riskyWord('S​end').why, 'send', 'a zero width space hides nothing');
  assert.equal(rules.riskyWord('Ｓend').why, 'send', 'a full width S reads as S');
  assert.equal(rules.riskyWord('Pay now').why, 'spend');
  assert.equal(rules.riskyWord('Buy it now and pay').why, 'spend', 'a spend wins over nothing');
  assert.equal(rules.riskyWord('Send money').why, 'spend', 'sending money is a spend');
  assert.equal(rules.riskyWord('Resend'), null);
});

test('Enter, ctrl+enter and alt+s ask where they send, and shift+enter never does', () => {
  const outlook = place({ process: 'outlook', title: 'Untitled - Message (HTML)' });
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), outlook).why, 'send');
  assert.equal(rules.askFor(cmd('key', { keys: 'ctrl+enter' }), outlook).why, 'send');
  assert.equal(rules.askFor(cmd('key', { keys: 'alt+s' }), outlook).why, 'send');
  assert.equal(rules.askFor(cmd('key', { keys: 'shift+enter' }), outlook), null);
  assert.equal(rules.askFor(cmd('key', { keys: 'ctrl+enter' }), place()).why, 'send', 'ctrl+enter sends in many apps, so it asks anywhere');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place()), null, 'Enter in Notepad is a line break');
  assert.equal(rules.askFor(cmd('key', { keys: 'alt+s' }), place()), null);
  assert.equal(rules.askFor(cmd('key', { keys: 'tab' }), outlook), null);
});

test('web mail and chat in a browser are known by the window title', () => {
  const gmail = place({ process: 'chrome', title: 'Inbox (3) - pat@example.com - Gmail - Google Chrome' });
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), gmail).why, 'send');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'msedge', title: 'WhatsApp - Personal - Microsoft Edge' })).why, 'send');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'msedge', title: 'Weather forecast - Microsoft Edge' })), null);
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'msedge', title: 'ChatGPT - Microsoft Edge' })), null, 'whole words only');
});

test('Windows chat and mail apps are known by their program, Phone Link included', () => {
  for (const app of ['olk', 'ms-teams', 'slack', 'discord', 'whatsapp', 'whatsapp.root', 'telegram', 'signal', 'phoneexperiencehost', 'thunderbird']) {
    assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: app, title: 'x' })).why, 'send', app);
  }
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'applicationframehost', title: 'WhatsApp' })).why, 'send', 'a store app is known by its title');
});

test('typing a line break into a chat asks, and so does typing one into a terminal; plain typing never does', () => {
  const teams = place({ process: 'ms-teams', title: 'Chat | Pat | Microsoft Teams' });
  assert.equal(rules.askFor(cmd('type', { text: 'See you at 3\n' }), teams).why, 'send');
  assert.equal(rules.askFor(cmd('type', { text: 'See you at 3' }), teams), null);
  const ps = place({ process: 'powershell', cls: 'ConsoleWindowClass', title: 'Windows PowerShell' });
  assert.equal(rules.askFor(cmd('type', { text: 'Send-MailMessage -To pat@example.com\n' }), ps).why, 'run');
  assert.equal(rules.askFor(cmd('type', { text: 'dir' }), ps), null);
  assert.equal(rules.askFor(cmd('type', { text: 'a\nb' }), place()), null, 'a line break in Notepad is a line break');
});

test('Enter in a terminal or the Run box runs a command past the guard, so it asks', () => {
  for (const p of [place({ process: 'windowsterminal', cls: 'CASCADIA_HOSTING_WINDOW_CLASS', title: 'PowerShell' }), place({ process: 'cmd', cls: 'ConsoleWindowClass', title: 'Command Prompt' }),
    place({ process: 'mintty', cls: 'mintty', title: 'MINGW64:/c/x' }), place({ process: 'explorer', cls: '#32770', title: 'Run' }),
    place({ process: 'code', title: 'x - Visual Studio Code', element: { name: 'Terminal 1, powershell', type: 'edit', label: 'Terminal 1, powershell', value: '' } })]) {
    assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), p).why, 'run', p.process);
  }
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'explorer', cls: 'CabinetWClass', title: 'Downloads' })), null);
});

test('irreversible true asks for a click, a key and typing, and says the orb marked it', () => {
  assert.equal(rules.askFor(cmd('click', { x: 3, y: 4, irreversible: true }), at('Next')).why, 'flagged');
  assert.equal(rules.askFor(cmd('click', { x: 3, y: 4, irreversible: true }), at('')).action, 'click at 3, 4');
  assert.equal(rules.askFor(cmd('key', { keys: 'f5', irreversible: true }), place()).why, 'flagged');
  assert.equal(rules.askFor(cmd('type', { text: 'x', irreversible: true }), place()).why, 'flagged');
});

test('moving, dragging, scrolling, opening apps and looking never ask', () => {
  for (const [name, args] of [['move', { x: 1, y: 1 }], ['drag', { from_x: 1, from_y: 1, to_x: 2, to_y: 2 }], ['scroll', { x: 1, y: 1, direction: 'down' }],
    ['open_app', { name: 'Outlook' }], ['focus_window', { app: 'outlook' }], ['screenshot', {}], ['list_windows', {}], ['element_at', { x: 1, y: 1 }], ['wait', { seconds: 1 }]]) {
    assert.equal(rules.askFor(cmd(name, args), at('Send')), null, name);
  }
});

test('Covort\'s own windows, and an Approve window the guard has open, are never driven', () => {
  const own = { pid: 4000, handles: [7], pids: [9000] };
  assert.equal(rules.isOwn(place(), own), true, 'the same process');
  assert.equal(rules.isOwn(place({ pid: 1, hwnd: 7 }), own), true, 'one of its windows');
  assert.equal(rules.isOwn(place({ pid: 9000, hwnd: 8 }), own), true, 'the guard\'s Approve window');
  assert.equal(rules.isOwn(place({ pid: 1, hwnd: 8 }), own), false);
  assert.equal(rules.isOwn(null, own), false);
  assert.equal(rules.isOwn(place(), null), false);
});

test('the app is named as people know it', () => {
  assert.equal(rules.appName(place({ process: 'msedge' })), 'Microsoft Edge');
  assert.equal(rules.appName(place({ process: 'olk' })), 'Outlook');
  assert.equal(rules.appName(place({ process: 'ms-teams' })), 'Teams');
  assert.equal(rules.appName(place({ process: 'applicationframehost', title: 'WhatsApp' })), 'WhatsApp');
  assert.equal(rules.appName(place({ process: 'acmecrm' })), 'Acmecrm');
  assert.equal(rules.appName(place({ process: '' , title: '' })), 'an app');
});

test('the Approve line names the orb, what it would do, the app and why, with the exact words and recipient', () => {
  const ask = rules.askFor(cmd('click', { x: 1, y: 1 }), at('Send', { process: 'olk', title: 'Lunch on Friday - Message' }));
  const line = rules.approvalLine({ ask, orbName: 'fable 2', orbId: 'pc_one', id: 'a1', context: { to: 'Pat Example', subject: 'Lunch on Friday', body: 'Are we\nstill on?' }, typed: '' });
  assert.equal(line.kind, 'approval');
  assert.equal(line.text, 'It wants to press "Send" in Outlook, which may send something to a person.');
  assert.equal(line.orbName, 'fable 2');
  assert.deepEqual(line.buttons, ['approve', 'deny']);
  assert.equal(line.orb, 'pc_one');
  assert.deepEqual(line.data, { computer: { ask: 'a1' } });
  assert.match(line.detail, /^To: Pat Example\nSubject: Lunch on Friday\nMessage: Are we still on\?\nButton: Send\nWindow: Lunch on Friday - Message\nNothing happens until you press Approve\.$/);
  const r = needs.validateLine(line);
  assert.equal(r.ok, true, r.why);
});

test('without words it could read, the line shows what the orb typed, and a key line names its keys', () => {
  const ask = rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'whatsapp', title: 'WhatsApp' }));
  const line = rules.approvalLine({ ask, orbName: '', orbId: 'pc_one', id: 'a2', context: {}, typed: 'On my way' });
  assert.equal(line.text, 'It wants to press Enter in WhatsApp, which may send something to a person.');
  assert.equal(line.orbName, 'An orb', 'a line always names who asks');
  assert.match(line.detail, /^Message: On my way\nKeys: Enter\nWindow: WhatsApp\n/);
  const typed = rules.askFor(cmd('type', { text: 'rm -rf build\n' }), place({ process: 'pwsh', cls: 'ConsoleWindowClass', title: 'PowerShell' }));
  const tl = rules.approvalLine({ ask: typed, orbName: 'Main orb', orbId: '', id: 'a3', context: null, typed: '' });
  assert.equal(tl.text, 'It wants to type and press Enter in PowerShell, which runs a command.');
  assert.match(tl.detail, /^Text: rm -rf build\nWindow: PowerShell\n/);
  assert.equal(needs.validateLine(tl).ok, true);
});

test('words from an app are cleaned: hidden characters show, long ones are cut, and the line always fits', () => {
  const ask = rules.askFor(cmd('click', { x: 1, y: 1 }), at('Se‮nd', { process: 'x'.repeat(200), title: `t\u0007${'y'.repeat(900)}` }));
  assert.ok(ask);
  const line = rules.approvalLine({ ask, orbName: `n\u0000${'o'.repeat(300)}`, orbId: 'pc', id: 'a4', context: { body: `b​${'z'.repeat(900)}` }, typed: '' });
  assert.ok(line.text.length <= 140, line.text.length);
  assert.ok(line.detail.length <= 600, line.detail.length);
  assert.ok(line.detail.includes('�'), 'a hidden character is shown, not dropped');
  assert.equal(needs.validateLine(line).ok, true, needs.validateLine(line).why);
});

test('what the orb is told when the person says no, or when the wait ran out', () => {
  const ask = rules.askFor(cmd('click', { x: 1, y: 1 }), at('Send'));
  assert.equal(rules.refusal(ask, 'deny'), 'The person did not approve: press "Send". Nothing was done. Ask them in words before trying again.');
  assert.match(rules.refusal(ask, 'timeout'), /^Nobody answered the Approve for press "Send" in time\. Nothing was done\./);
  assert.match(rules.refusal(ask, 'stopped'), /^The person pressed Stop\./);
  assert.match(rules.refusal(ask, 'unavailable'), /could not show the Approve/);
});
