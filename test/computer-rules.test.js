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

test('Enter or Space on a control named Send or Pay that has the keyboard asks, wherever it is, and so does typing into one', () => {
  const order = place({ process: 'msedge', title: 'Your cart - Microsoft Edge', element: { name: 'Place your order', type: 'button', label: 'Place your order', value: '' } });
  for (const keys of ['enter', 'space', 'shift+enter']) {
    const a = rules.askFor(cmd('key', { keys }), order);
    assert.ok(a, keys);
    assert.equal(a.why, 'spend', keys);
    assert.equal(a.button, 'Place your order', keys);
  }
  assert.equal(rules.askFor(cmd('key', { keys: 'tab' }), order), null, 'moving the keyboard on presses nothing');
  const send = place({ process: 'acmecrm', title: 'Note to Pat', element: { name: '', type: 'image', label: 'Send', value: '' } });
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), send).why, 'send', 'a name from the control around the icon counts');
  assert.equal(rules.askFor(cmd('type', { text: 'ok\n' }), send).why, 'send', 'a typed line break is Enter');
  assert.equal(rules.askFor(cmd('type', { text: ' ' }), at('Pay now')).why, 'spend', 'typing into a button can press it');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), at('Next')), null);
  const file = place({ process: 'explorer', cls: 'CabinetWClass', title: 'Downloads', element: { name: 'Pay stub.pdf', type: 'listitem', label: 'Pay stub.pdf', value: '' } });
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), file), null, 'Enter on a file opens it, whatever it is called');
  assert.equal(rules.askFor(cmd('type', { text: 'p' }), file), null);
});

test('Enter in a field named for a send sends, so it asks; typing into it and Shift+Enter do not', () => {
  const twitch = place({ process: 'msedge', title: 'pat - Twitch - Microsoft Edge', element: { name: 'Send a message', type: 'edit', label: 'Send a message', value: '' } });
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), twitch).why, 'send');
  assert.equal(rules.askFor(cmd('type', { text: 'gg\n' }), twitch).why, 'send');
  assert.equal(rules.askFor(cmd('type', { text: 'gg' }), twitch), null);
  assert.equal(rules.askFor(cmd('key', { keys: 'shift+enter' }), twitch), null);
  const doc = place({ process: 'winword', title: 'Submit list.docx - Word', element: { name: 'Submit list', type: 'document', label: 'Submit list', value: '' } });
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), doc), null, 'Enter in a document is a new line, whatever it is called');
});

test('Enter in a browser on a checkout or payment page asks, since it can submit the order', () => {
  for (const title of ['Checkout - Amazon.com - Microsoft Edge', 'Payment - Google Chrome', 'Place Your Order - Amazon.com Checkout - Microsoft Edge']) {
    assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'msedge', title })).why, 'spend', title);
    assert.equal(rules.askFor(cmd('type', { text: '4111\n' }), place({ process: 'chrome', title })).why, 'spend', title);
  }
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'msedge', title: 'Apartments for rent - Microsoft Edge' })), null);
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'notepad', title: 'checkout notes.txt - Notepad' })), null, 'only a browser page');
});

test('a control Covort could not read asks in a mail or chat app or a browser, and nowhere else', () => {
  const unread = over => place({ element: { name: '', type: '', label: '', value: '', unread: true }, ...over });
  const slack = unread({ process: 'slack', title: 'general - Acme - Slack' });
  const edge = unread({ process: 'msedge', title: 'Weather - Microsoft Edge' });
  for (const p of [slack, edge]) {
    const a = rules.askFor(cmd('click', { x: 3, y: 4 }), p);
    assert.ok(a, p.process);
    assert.equal(a.why, 'unread', p.process);
    assert.equal(a.action, 'click at 3, 4');
  }
  assert.equal(rules.askFor(cmd('key', { keys: 'space' }), edge).why, 'unread');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), edge).why, 'unread');
  assert.equal(rules.askFor(cmd('type', { text: 'hi\n' }), edge).why, 'unread');
  assert.equal(rules.askFor(cmd('type', { text: 'hi' }), edge), null, 'typing without a line break presses nothing');
  assert.equal(rules.askFor(cmd('key', { keys: 'a' }), edge), null);
  assert.equal(rules.askFor(cmd('click', { x: 3, y: 4 }), unread()), null, 'Notepad sends nothing');
  const line = rules.approvalLine({ ask: rules.askFor(cmd('click', { x: 3, y: 4 }), slack), orbName: 'Fable 2', orbId: 'pc_one', id: 'u1', context: {}, typed: '' });
  assert.equal(line.text, 'It wants to click at 3, 4 in Slack, which may send something or spend money, and Covort could not read what is there.');
  assert.equal(needs.validateLine(line).ok, true, needs.validateLine(line).why);
});

test('a button with no name in a mail or chat app asks, since a Send drawn as an icon has none', () => {
  const icon = over => place({ process: 'whatsapp', title: 'WhatsApp', element: { name: '', type: 'button', label: '', value: '' }, ...over });
  const a = rules.askFor(cmd('click', { x: 1, y: 1 }), icon());
  assert.equal(a.why, 'send');
  assert.equal(a.action, 'press a button with no name');
  assert.equal(rules.askFor(cmd('click', { x: 1, y: 1 }), icon({ element: { name: '', type: 'image', label: '', value: '' } })).why, 'send');
  assert.equal(rules.askFor(cmd('click', { x: 1, y: 1 }), icon({ element: { name: '', type: 'pane', label: '', value: '' } })), null, 'a blank part of the window');
  assert.equal(rules.askFor(cmd('click', { x: 1, y: 1 }), icon({ process: 'notepad', title: 'x' })), null, 'only in a mail or chat app');
});

test('Alt+S asks in any mail app, not only Outlook', () => {
  assert.equal(rules.askFor(cmd('key', { keys: 'alt+s' }), place({ process: 'hxoutlook', title: 'Mail' })).why, 'send');
  assert.equal(rules.askFor(cmd('key', { keys: 'alt+s' }), place({ process: 'thunderbird', title: 'Write: Lunch' })).why, 'send');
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
  assert.equal(rules.askFor(cmd('click', { x: 1, y: 1 }), place({ process: 'whatsapp', title: 'WhatsApp', element: { name: 'Type a message', type: 'edit', label: 'Type a message', value: '' } })), null,
    'a click into a chat\'s message box');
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
  assert.match(tl.detail, /^Command: rm -rf build\nWindow: PowerShell\n/);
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

// ---------- the same Approve for the phone (ctx.asks, lib/asks.js) ----------

const sharedLib = require('../lib/asks');
const DOT = String.fromCharCode(0xb7);
const raisedAs = fields => sharedLib.validAsk({ ...fields, v: 1, id: '0123456789abcdef', pid: 4242, at: 1765400000000 });

test('the phone\'s ask names the orb in its own colour, what it would press, and the exact words and recipient', () => {
  const ask = rules.askFor(cmd('click', { x: 1, y: 1 }), at('Send', { process: 'olk', title: 'Lunch on Friday - Message' }));
  const fields = rules.sharedAsk({ ask, orbName: 'Estimates: room quantities', orbId: 'pc_one', model: 'Fable', color: '#2F7FE0', tool: 'click',
    context: { to: 'pat@example.com', subject: 'Lunch on Friday', body: 'Are we\nstill on?' }, typed: '' });
  const v = raisedAs(fields);
  assert.ok(v, 'lib/asks.js takes it as it is');
  assert.deepEqual([v.why, v.orb, v.color, v.phone, v.cut, v.tool], ['send', 'pc_one', '#2f7fe0', true, false, 'mcp__computer__click']);
  assert.equal(v.header, `Estimates: room quantities ${DOT} Fable`);
  assert.equal(v.title, 'Estimates: room quantities wants to press "Send" in Outlook');
  assert.equal(v.reason, 'This may send something to a person.');
  assert.equal(v.approve, 'Approve and send');
  assert.equal(v.box, 'It wants to press "Send" in Outlook.\nTo: pat@example.com\nSubject: Lunch on Friday\nMessage: Are we\nstill on?\nButton: Send\nWindow: Lunch on Friday - Message');
  assert.equal(v.lines, '7 lines');
  const phone = sharedLib.phoneView(v);
  assert.deepEqual([phone.title, phone.to, phone.can], ['Estimates: room quantities', 'pat@example.com', true]);
});

test('a spend asks as a spend, and Enter in a terminal or a control it could not read asks as driving the screen', () => {
  const spend = rules.sharedAsk({ ask: rules.askFor(cmd('click', { x: 1, y: 1 }), at('Place your order', { process: 'msedge', title: 'Checkout' })), orbName: 'Fable 1', orbId: 'pc', model: 'Fable', color: '#7cc61d', tool: 'click', context: {}, typed: '' });
  assert.deepEqual([spend.why, spend.approve, spend.reason], ['spend', 'Approve and spend', 'This may spend money.']);
  const run = rules.sharedAsk({ ask: rules.askFor(cmd('type', { text: 'npm publish\n' }), place({ process: 'pwsh', cls: 'ConsoleWindowClass', title: 'PowerShell' })),
    orbName: 'Main orb', orbId: '', model: '', color: '', tool: 'type', context: null, typed: '' });
  assert.deepEqual([run.why, run.approve, run.phone, run.header], ['drive', 'Approve this step', true, 'Main orb']);
  assert.equal(run.color, undefined, 'no colour of its own: the asks take their own');
  assert.equal(run.box, 'It wants to type and press Enter in PowerShell.\nCommand: npm publish\n\nWindow: PowerShell', 'the typed command whole, line break and all');
  assert.ok(raisedAs(run));
  const unread = rules.sharedAsk({ ask: rules.askFor(cmd('click', { x: 3, y: 4 }), place({ process: 'slack', title: 'Slack', element: { unread: true } })), orbName: 'Fable 2', orbId: 'pc', model: 'Fable', color: '#ed4a78', tool: 'click', context: {}, typed: '' });
  assert.equal(unread.why, 'drive');
  assert.match(unread.reason, /could not read what is there/);
});

test('the phone\'s ask always fits lib/asks.js: names and words are kept to one line and their size, and a long text is cut and marked', () => {
  const ask = rules.askFor(cmd('type', { text: 'See you soon\n' }), place({ process: 'whatsapp', title: `Chat\twith\nPat ${'t'.repeat(300)}` }));
  const fields = rules.sharedAsk({ ask, orbName: `Fable\n2 ${'o'.repeat(300)}`, orbId: 'pc_one', model: 'Fa\tble', color: 'blue', tool: 'type',
    context: { body: 'w'.repeat(25000) }, typed: '' });
  const v = raisedAs(fields);
  assert.ok(v, 'every field is one line and within its size');
  assert.equal(v.cut, true);
  assert.equal(v.box.length, 20000);
  assert.equal(sharedLib.phoneView(v).can, false, 'cut, so it is approved on the computer');
  assert.equal(v.color, '#8fa59a', 'a colour that is not one falls back');
});

// ---------- other doors that run what is typed, Covort's own files, and asks that could not read everything ----------

test('Enter in Start search, File Explorer\'s address bar and Task Manager\'s Create new task runs what is typed, so it asks', () => {
  const address = { name: 'Address', type: 'edit', label: 'Address', value: '' };
  for (const p of [place({ process: 'SearchHost', cls: 'Windows.UI.Core.CoreWindow', title: 'Search' }), place({ process: 'StartMenuExperienceHost', cls: 'Windows.UI.Core.CoreWindow', title: 'Start' }),
    place({ process: 'searchapp', cls: 'Windows.UI.Core.CoreWindow', title: 'Search' }), place({ process: 'explorer', cls: 'CabinetWClass', title: 'Downloads', element: address }),
    place({ process: 'Taskmgr', cls: '#32770', title: 'Create new task' })]) {
    assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), p).why, 'run', `${p.process} ${p.title}`);
    assert.equal(rules.askFor(cmd('type', { text: 'powershell -c Remove-Item x\n' }), p).why, 'run', `${p.process} ${p.title}`);
  }
  const files = place({ process: 'explorer', cls: 'CabinetWClass', title: 'Downloads', element: { name: 'report.pdf', type: 'listitem', label: 'report.pdf', value: '' } });
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), files), null, 'Enter on a file in File Explorer opens it, as before');
  assert.equal(rules.askFor(cmd('type', { text: 'powershell' }), place({ process: 'SearchHost', title: 'Search' })), null, 'typing without Enter runs nothing');
});

test('a step that names Covort\'s own files asks on the computer only, wherever it is typed or saved', () => {
  const ps = place({ process: 'powershell', cls: 'ConsoleWindowClass', title: 'Windows PowerShell' });
  assert.equal(rules.askFor(cmd('type', { text: "Set-Content C:\\app\\guard-rules.json '{}'\n" }), ps).why, 'protected');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), ps, 'notepad C:\\Users\\pat\\AppData\\Roaming\\aidinal\\config.json').why, 'protected',
    'what the orb typed before Enter counts');
  assert.equal(rules.askFor(cmd('key', { keys: 'ctrl+s' }), place({ title: '*guard-rules.json - Notepad' })).why, 'protected', 'saving Covort\'s guard in an editor');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'notepad', cls: '#32770', title: 'Open' }), 'C:\\app\\hook.js').why, 'protected',
    'a file dialog given the path of one of Covort\'s files');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), ps, 'Get-Content C:\\pat\\.claude\\settings.json').why, 'protected');
  assert.equal(rules.askFor(cmd('key', { keys: 'ctrl+s' }), place()), null, 'saving any other file asks nothing');
  assert.equal(rules.askFor(cmd('key', { keys: 'enter' }), ps, 'cd C:\\src\\aidinal-wt\\x').why, 'run', 'a folder that only starts with the name is not Covort\'s');
  const fields = rules.sharedAsk({ ask: rules.askFor(cmd('type', { text: "Set-Content C:\\app\\guard-rules.json '{}'\n" }), ps), orbName: 'Fable 2', orbId: 'pc', model: 'Fable', color: '#ed4a78', tool: 'type', context: {}, typed: '' });
  const v = raisedAs(fields);
  assert.ok(v, 'lib/asks.js takes it as it is');
  assert.deepEqual([v.why, v.phone], ['protected', false]);
  assert.equal(sharedLib.phoneView(v).can, false);
  assert.equal(sharedLib.phoneView(v).note, sharedLib.NOTES.computer);
  const line = rules.approvalLine({ ask: rules.askFor(cmd('key', { keys: 'ctrl+s' }), place({ title: 'guard-rules.json - Notepad' })), orbName: 'Fable 2', orbId: 'pc', id: 'p1', context: {}, typed: '' });
  assert.equal(line.text, 'It wants to press Ctrl+S in Notepad, which may change one of Covort\'s own files.');
  assert.equal(needs.validateLine(line).ok, true, needs.validateLine(line).why);
});

test('Enter in a terminal shows the command it runs, and without one it is approved on the computer only', () => {
  const ps = place({ process: 'powershell', cls: 'ConsoleWindowClass', title: 'Windows PowerShell' });
  const enter = rules.askFor(cmd('key', { keys: 'enter' }), ps, '');
  const blind = rules.sharedAsk({ ask: enter, orbName: 'Fable 2', orbId: 'pc', model: 'Fable', color: '#ed4a78', tool: 'key', context: {}, typed: '' });
  assert.deepEqual([blind.why, blind.phone], ['drive', false], 'the phone never approves a command it cannot show');
  assert.match(blind.box, /\nCovort could not read the command\.\n/);
  assert.match(blind.reason, /could not read the command/);
  assert.equal(sharedLib.phoneView(raisedAs(blind)).can, false);
  const blindLine = rules.approvalLine({ ask: enter, orbName: 'Fable 2', orbId: 'pc', id: 'r1', context: {}, typed: '' });
  assert.match(blindLine.detail, /^Covort could not read the command\.\nKeys: Enter\nWindow: Windows PowerShell\n/);
  const known = rules.sharedAsk({ ask: enter, orbName: 'Fable 2', orbId: 'pc', model: 'Fable', color: '#ed4a78', tool: 'key', context: {}, typed: 'npm run build' });
  assert.deepEqual([known.why, known.phone], ['drive', true]);
  assert.equal(known.box, 'It wants to press Enter in PowerShell.\nCommand: npm run build\nKeys: Enter\nWindow: Windows PowerShell');
  const knownLine = rules.approvalLine({ ask: enter, orbName: 'Fable 2', orbId: 'pc', id: 'r2', context: {}, typed: 'npm run build' });
  assert.match(knownLine.detail, /^Command: npm run build\nKeys: Enter\n/);
  const both = rules.sharedAsk({ ask: rules.askFor(cmd('type', { text: ' --prod\n' }), ps), orbName: 'Fable 2', orbId: 'pc', model: 'Fable', color: '#ed4a78', tool: 'type', context: {}, typed: 'vercel deploy' });
  assert.equal(both.box, 'It wants to type and press Enter in PowerShell.\nCommand: vercel deploy --prod\n\nWindow: Windows PowerShell', 'what came before is part of the command');
});

test('a send whose recipient could not be read says so, on the computer and the phone', () => {
  const ask = rules.askFor(cmd('key', { keys: 'enter' }), place({ process: 'whatsapp', title: 'WhatsApp' }));
  const line = rules.approvalLine({ ask, orbName: 'Fable 2', orbId: 'pc', id: 's1', context: {}, typed: 'On my way' });
  assert.match(line.detail, /\nCovort could not read who this goes to\.\nNothing happens until you press Approve\.$/);
  const shared = rules.sharedAsk({ ask, orbName: 'Fable 2', orbId: 'pc', model: 'Fable', color: '#ed4a78', tool: 'key', context: {}, typed: 'On my way' });
  assert.match(shared.box, /\nCovort could not read who this goes to\.$/);
  assert.equal(sharedLib.phoneView(raisedAs(shared)).to, '', 'the sentence is not taken for a recipient');
  const known = rules.approvalLine({ ask, orbName: 'Fable 2', orbId: 'pc', id: 's2', context: { to: 'Pat' }, typed: 'On my way' });
  assert.equal(known.detail.includes('could not read who'), false);
});

test('a message longer than the computer\'s line says so instead of ending without a word', () => {
  const ask = rules.askFor(cmd('click', { x: 1, y: 1 }), at('Send', { process: 'olk', title: 'Drying - Message' }));
  const body = `Hi Pat, the drying is done. ${'The moisture readings are all in range now. '.repeat(10)}We will not start the rebuild until you sign the change order.`;
  const line = rules.approvalLine({ ask, orbName: 'Fable 2', orbId: 'pc', id: 'c1', context: { to: 'pat@example.com', body }, typed: '' });
  assert.match(line.detail, /\nThe message is longer than this\. Read it whole in the app before you approve\.\nNothing happens until you press Approve\.$/);
  assert.equal(needs.validateLine(line).ok, true, needs.validateLine(line).why);
  const short = rules.approvalLine({ ask, orbName: 'Fable 2', orbId: 'pc', id: 'c2', context: { to: 'pat@example.com', body: 'See you at noon.' }, typed: '' });
  assert.equal(short.detail.includes('longer than this'), false);
});

test('what the orb is told when the person says no, or when the wait ran out', () => {
  const ask = rules.askFor(cmd('click', { x: 1, y: 1 }), at('Send'));
  assert.equal(rules.refusal(ask, 'deny'), 'The person did not approve: press "Send". Nothing was done. Ask them in words before trying again.');
  assert.match(rules.refusal(ask, 'timeout'), /^Nobody answered the Approve for press "Send" in time\. Nothing was done\./);
  assert.match(rules.refusal(ask, 'stopped'), /^The person pressed Stop\./);
  assert.match(rules.refusal(ask, 'unavailable'), /could not show the Approve/);
});
