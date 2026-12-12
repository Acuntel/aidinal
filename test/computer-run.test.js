'use strict';
// lib/computer-run.js: one tool call from an orb, from its arguments to its result. Screenshots set the mapping every
// later point goes through; Covort's own windows are never driven; a send or a spend waits for Approve and the screen
// is looked at again before it acts; acting calls from every orb run one at a time; Stop halts at once. A recorder
// stands in for the input helper, a made-up screen for the displays, and the real Needs you store for Approve.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const runLib = require('../lib/computer-run');
const screen = require('../lib/computer-screen');
const needsLib = require('../lib/needs');
const askLib = require('../lib/computer-ask');
const actionsLib = require('../lib/computer-actions');

const DISPLAYS = screen.displays([
  { id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1.5 },
  { id: 2, bounds: { x: 2560, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
], { primaryId: 1, physical: d => (d.id === 1 ? { x: 0, y: 0, width: 3840, height: 2160 } : { x: 3840, y: 0, width: 1920, height: 1080 }) });
const NOTEPAD = { hwnd: 50, pid: 300, process: 'notepad', cls: 'Notepad', title: 'notes.txt - Notepad', element: { name: 'Text editor', type: 'document', label: 'Text editor', value: '' } };
const OWN = { pid: 999, handles: [7], pids: [] };
const FABLE = { key: 'fable#1', name: 'Fable 2', orbId: 'pc_one' };
const BRADY = { key: 'fable#2', name: 'Fable 3', orbId: 'pc_two' };

function rig(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = needsLib.createStore({ file: path.join(dir, 'needs.json') });
  const needs = { list: () => store.list(), add: l => store.add(l), act: (id, b, w) => store.act(id, b, w), on: fn => store.on(fn) };
  const asks = askLib.createAsks({ needs, store: over.store || null });
  const sent = [];
  const places = { at: over.at || NOTEPAD, focus: over.focus || NOTEPAD };
  const answers = {
    at: () => places.at, focus: () => places.focus, context: () => over.context || {},
    windows: () => ({ windows: over.windows || [] }), open: a => ({ opened: String.fromCharCode(...a.name), how: 'start' }), activate: () => ({ front: true }),
  };
  const request = async (op, args) => {
    sent.push([op, args]);
    if (over.fail && over.fail(op)) throw new Error('Windows took no input from Covort just now.');
    if (over.during) await over.during(op, args);
    return { ok: true, ...(answers[op] ? answers[op](args) : {}) };
  };
  const shots = [];
  const runner = runLib.createRunner({
    request, displays: () => over.displays || DISPLAYS, capture: async x => { shots.push(x); return 'QUJD'; },
    own: () => OWN, guardOpen: () => Boolean(over.guardOpen && over.guardOpen()), asks, sleep: async (ms, signal) => { if (signal && signal.aborted) throw actionsLib.stopped(); },
  });
  t.after(() => asks.close());
  return { runner, sent, shots, needs, places, asks };
}
const textOf = r => r.content.map(c => c.text || '').join(' ');
const inputs = sent => sent.filter(([op]) => ['move', 'button', 'key', 'text', 'wheel'].includes(op));

test('a screenshot is of the primary display unless another is named, and its note says how to use it', async t => {
  const r = rig(t);
  const shot = await r.runner.call(FABLE, 'screenshot', {});
  assert.equal(shot.content[0].type, 'image');
  assert.equal(shot.content[0].data, 'QUJD');
  assert.match(textOf(shot), /^ Display 1 of 2 \(primary\), 1280 by 720\./);
  assert.deepEqual({ ...r.shots[0].mapping.image }, { width: 1280, height: 720 });
  const second = await r.runner.call(FABLE, 'screenshot', { display: 2 });
  assert.match(textOf(second), /Display 2 of 2, 1280 by 720/);
  assert.equal(r.shots[1].display.id, 2);
  assert.match(textOf(await r.runner.call(FABLE, 'screenshot', { display: 3 })), /There is no display 3/);
  const region = await r.runner.call(FABLE, 'screenshot', { region: { x: 0, y: 0, width: 640, height: 360 } });
  assert.match(textOf(region), /A region of display 1, 1280 by 720/);
});

test('a click lands on the real pixel the latest screenshot shows, and before any screenshot the primary display is used', async t => {
  const r = rig(t);
  const first = await r.runner.call(FABLE, 'click', { x: 640, y: 360 });
  assert.equal(first.isError, undefined, textOf(first));
  assert.match(textOf(first), /^Clicked left at 640,360\.$/);
  assert.deepEqual(r.sent.find(([op]) => op === 'move')[1], { x: 1921, y: 1081 });
  await r.runner.call(FABLE, 'screenshot', { display: 2 });
  r.sent.length = 0;
  await r.runner.call(FABLE, 'click', { x: 0, y: 0, clicks: 2 });
  assert.deepEqual(r.sent.find(([op]) => op === 'move')[1], { x: 3840, y: 0 });
  assert.equal(r.sent.filter(([op, a]) => op === 'button' && a.down).length, 2);
  await r.runner.call(BRADY, 'click', { x: 0, y: 0 });
  assert.deepEqual(r.sent.filter(([op]) => op === 'move').pop()[1], { x: 1, y: 1 }, 'each orb has its own latest screenshot');
});

test('a point outside the screenshot, or bad arguments, send nothing', async t => {
  const r = rig(t);
  assert.match(textOf(await r.runner.call(FABLE, 'click', { x: 1280, y: 0 })), /outside the screenshot/);
  assert.match(textOf(await r.runner.call(FABLE, 'click', { x: 'a', y: 0 })), /x must be a whole number/);
  assert.match(textOf(await r.runner.call(FABLE, 'teleport', {})), /Unknown tool/);
  assert.deepEqual(r.sent, []);
});

test('Covort\'s own windows are never clicked or typed into', async t => {
  const r = rig(t, { at: { ...NOTEPAD, pid: 999 }, focus: { ...NOTEPAD, hwnd: 7 } });
  const click = await r.runner.call(FABLE, 'click', { x: 5, y: 5 });
  assert.equal(click.isError, true);
  assert.match(textOf(click), /one of Covort's own windows/);
  const typed = await r.runner.call(FABLE, 'type', { text: 'hello' });
  assert.match(textOf(typed), /Covort's own windows has the keyboard/);
  assert.match(textOf(await r.runner.call(FABLE, 'key', { keys: 'enter' })), /Covort's own windows has the keyboard/);
  assert.deepEqual(inputs(r.sent), []);
});

test('a click on Send waits for Approve, looks again, and only then clicks', async t => {
  const send = { ...NOTEPAD, process: 'olk', title: 'Lunch - Message', element: { name: 'Send', type: 'button', label: 'Send', value: '' } };
  const r = rig(t, { at: send, context: { to: 'Pat Example', subject: 'Lunch', body: 'See you at noon.' } });
  const pending = r.runner.call(FABLE, 'click', { x: 10, y: 10 });
  await new Promise(res => setImmediate(res));
  const [line] = r.needs.list();
  assert.equal(line.kind, 'approval');
  assert.equal(line.text, 'It wants to press "Send" in Outlook, which may send something to a person.');
  assert.equal(line.orbName, 'Fable 2');
  assert.match(line.detail, /^To: Pat Example\nSubject: Lunch\nMessage: See you at noon\./);
  assert.deepEqual(inputs(r.sent), [], 'nothing is clicked while it waits');
  r.needs.act(line.id, 'approve');
  const done = await pending;
  assert.match(textOf(done), /^Clicked left at 10,10\.$/);
  assert.equal(r.sent.filter(([op]) => op === 'at').length, 2, 'the screen is looked at again after Approve');
  assert.equal(inputs(r.sent).filter(([op, a]) => op === 'button' && a.down).length, 1);
});

test('a send waits as one ask the phone sees too, in the orb\'s own colour, and the phone\'s Approve lets the click go', async t => {
  const sharedLib = require('../lib/asks');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-run-shared-')), sharedLib.ASK_DIR);
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const shared = sharedLib.createAsks({ dir, pollMs: 5, setInterval: (fn, ms) => ({ t: setInterval(fn, ms) }), clearInterval: h => clearInterval(h.t) });
  const send = { ...NOTEPAD, process: 'olk', title: 'Lunch - Message', element: { name: 'Send', type: 'button', label: 'Send', value: '' } };
  const r = rig(t, { at: send, context: { to: 'pat@example.com', subject: 'Lunch' }, store: shared });
  const pending = r.runner.call({ ...FABLE, model: 'Fable', color: '#2f7fe0' }, 'click', { x: 10, y: 10 });
  for (let i = 0; i < 50 && !shared.list().length; i += 1) await new Promise(res => setTimeout(res, 5));
  const [ask] = shared.list();
  assert.ok(ask, 'the phone can see the ask');
  assert.deepEqual([ask.why, ask.orb, ask.color, ask.tool, ask.header], ['send', 'pc_one', '#2f7fe0', 'mcp__computer__click', `Fable 2 ${String.fromCharCode(0xb7)} Fable`]);
  assert.equal(sharedLib.phoneView(ask).to, 'pat@example.com');
  assert.equal(r.needs.list().length, 1, 'and the computer shows it once');
  assert.deepEqual(inputs(r.sent), [], 'nothing is clicked while it waits');
  shared.answer(ask.id, 'approve', 'phone');
  assert.match(textOf(await pending), /^Clicked left at 10,10\.$/);
  assert.deepEqual([r.needs.list(), shared.list()], [[], []]);
});

test('Deny sends nothing and tells the orb to ask in words', async t => {
  const r = rig(t, { at: { ...NOTEPAD, element: { name: 'Pay now', type: 'button', label: 'Pay now', value: '' } } });
  const pending = r.runner.call(FABLE, 'click', { x: 10, y: 10 });
  await new Promise(res => setImmediate(res));
  r.needs.act(r.needs.list()[0].id, 'deny');
  const done = await pending;
  assert.equal(done.isError, true);
  assert.equal(textOf(done), 'The person did not approve: press "Pay now". Nothing was done. Ask them in words before trying again.');
  assert.deepEqual(inputs(r.sent), []);
});

test('when the screen changed while Approve waited, nothing is clicked', async t => {
  const r = rig(t, { at: { ...NOTEPAD, element: { name: 'Send', type: 'button', label: 'Send', value: '' } } });
  const pending = r.runner.call(FABLE, 'click', { x: 10, y: 10 });
  await new Promise(res => setImmediate(res));
  r.places.at = { ...NOTEPAD, hwnd: 51, element: { name: 'Send', type: 'button', label: 'Send', value: '' } };
  r.needs.act(r.needs.list()[0].id, 'approve');
  assert.match(textOf(await pending), /screen changed while Approve waited/);
  assert.deepEqual(inputs(r.sent), []);
});

test('what an orb typed into a chat is the message its Enter would send', async t => {
  const chat = { ...NOTEPAD, process: 'whatsapp', title: 'WhatsApp', element: { name: 'Type a message', type: 'edit', label: 'Type a message', value: '' } };
  const r = rig(t, { focus: chat });
  assert.match(textOf(await r.runner.call(FABLE, 'type', { text: 'On my way' })), /^Typed 9 characters\.$/);
  const pending = r.runner.call(FABLE, 'key', { keys: 'enter' });
  await new Promise(res => setImmediate(res));
  assert.match(r.needs.list()[0].detail, /^Message: On my way\nKeys: Enter\nWindow: WhatsApp\n/);
  r.needs.act(r.needs.list()[0].id, 'approve');
  assert.match(textOf(await pending), /^Pressed enter\.$/);
});

// A shared store (lib/asks.js) in a temp folder, polled fast.
function sharedStore(t) {
  const sharedLib = require('../lib/asks');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-run-shared-')), sharedLib.ASK_DIR);
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  return sharedLib.createAsks({ dir, pollMs: 5, setInterval: (fn, ms) => ({ t: setInterval(fn, ms) }), clearInterval: h => clearInterval(h.t) });
}
async function firstAsk(shared) {
  for (let i = 0; i < 100 && !shared.list().length; i += 1) await new Promise(res => setTimeout(res, 5));
  return shared.list()[0];
}

test('Enter in a terminal shows the command typed before it, and after a click or another key it is approved on the computer only', async t => {
  const sharedLib = require('../lib/asks');
  const ps = { ...NOTEPAD, process: 'powershell', cls: 'ConsoleWindowClass', title: 'Windows PowerShell', element: { name: '', type: '', label: '', value: '' } };
  for (const [between, phone, words] of [[null, true, /\nCommand: npm run build\n/], [['click', { x: 5, y: 5 }], false, /\nCovort could not read the command\.\n/],
    [['key', { keys: 'up' }], false, /\nCovort could not read the command\.\n/], [['key', { keys: 'ctrl+v' }], false, /\nCovort could not read the command\.\n/]]) {
    const shared = sharedStore(t);
    const r = rig(t, { focus: ps, at: ps, store: shared });
    await r.runner.call(FABLE, 'type', { text: 'npm run build' });
    if (between) await r.runner.call(FABLE, ...between);
    const pending = r.runner.call(FABLE, 'key', { keys: 'enter' });
    const ask = await firstAsk(shared);
    assert.ok(ask, `an ask after ${between ? between[1].keys || 'a click' : 'typing'}`);
    assert.equal(ask.phone, phone, `after ${between ? between[1].keys || 'a click' : 'typing'}`);
    assert.match(ask.box, words);
    assert.equal(sharedLib.phoneView(ask).can, phone);
    assert.equal(r.sent.some(([op]) => op === 'context'), false, 'a terminal has no mail fields to read');
    shared.answer(ask.id, 'deny', 'computer');
    await pending;
  }
});

test('a command that names Covort\'s own files waits for the computer, never the phone', async t => {
  const sharedLib = require('../lib/asks');
  const ps = { ...NOTEPAD, process: 'powershell', cls: 'ConsoleWindowClass', title: 'Windows PowerShell', element: { name: '', type: '', label: '', value: '' } };
  const shared = sharedStore(t);
  const r = rig(t, { focus: ps, store: shared });
  await r.runner.call(FABLE, 'type', { text: "Set-Content C:\\app\\guard-rules.json '{}'" });
  const pending = r.runner.call(FABLE, 'key', { keys: 'enter' });
  const ask = await firstAsk(shared);
  assert.deepEqual([ask.why, ask.phone, sharedLib.phoneView(ask).can], ['protected', false, false]);
  assert.equal(shared.answer(ask.id, 'approve', 'computer').ok, true);
  assert.match(textOf(await pending), /^Pressed enter\.$/);
});

test('while an Approve waits anywhere, or the guard has its window open, nothing acts, but looking still works', async t => {
  let guard = true;
  const r = rig(t, { guardOpen: () => guard });
  assert.match(textOf(await r.runner.call(FABLE, 'click', { x: 1, y: 1 })), /An Approve is waiting/);
  assert.equal((await r.runner.call(FABLE, 'screenshot', {})).content[0].type, 'image');
  guard = false;
  const ask = r.runner.call(BRADY, 'click', { x: 1, y: 1, irreversible: true });
  await new Promise(res => setImmediate(res));
  assert.match(textOf(await r.runner.call(FABLE, 'key', { keys: 'a' })), /An Approve is waiting/);
  r.needs.act(r.needs.list()[0].id, 'deny');
  await ask;
  assert.match(textOf(await r.runner.call(FABLE, 'key', { keys: 'a' })), /^Pressed a\.$/);
});

test('Stop halts an action in flight and lets go of what it held, and stops an Approve that waits', async t => {
  let runner, once = true;
  const r = rig(t, { during: (op, a) => { if (once && op === 'button' && a.down) { once = false; runner.stop('fable#1'); } } });
  runner = r.runner;
  const stopped = await r.runner.call(FABLE, 'drag', { from_x: 1, from_y: 1, to_x: 100, to_y: 100 });
  assert.equal(stopped.isError, true);
  assert.match(textOf(stopped), /pressed Stop/);
  assert.deepEqual(r.sent.filter(([op]) => op === 'button').map(([, a]) => a.down), [true, false], 'the held button is let go');
  assert.match(textOf(await r.runner.call(FABLE, 'click', { x: 1, y: 1 })), /^Clicked/, 'the next call after Stop runs');
  const ask = rig(t, { at: { ...NOTEPAD, element: { name: 'Send', type: 'button', label: 'Send', value: '' } } });
  const pending = ask.runner.call(FABLE, 'click', { x: 1, y: 1 });
  await new Promise(res => setImmediate(res));
  ask.runner.stop('fable#1');
  assert.equal(textOf(await pending), 'The person pressed Stop. Nothing was done.');
  assert.deepEqual(ask.needs.list(), []);
});

test('acting calls from different orbs run one at a time, never mixed', async t => {
  const r = rig(t);
  await Promise.all([r.runner.call(FABLE, 'click', { x: 1, y: 1 }), r.runner.call(BRADY, 'type', { text: 'abc' })]);
  const order = inputs(r.sent).map(([op]) => op);
  assert.deepEqual(order, ['move', 'button', 'button', 'text']);
});

test('a control the helper could not read is read once more, and judged by what that second look finds', async t => {
  const send = { ...NOTEPAD, process: 'olk', title: 'Lunch - Message', element: { name: 'Send', type: 'button', label: 'Send', value: '' } };
  const unread = { ...send, element: { name: '', type: '', label: '', value: '', unread: true } };
  const reads = [unread, send, send];
  const r = rig(t, { at: unread });
  const answers = { at: () => reads.shift() || send };
  const runner = runLib.createRunner({
    request: async (op, args) => { r.sent.push([op, args]); return { ok: true, ...(answers[op] ? answers[op]() : {}) }; },
    displays: () => DISPLAYS, capture: async () => 'QUJD', own: () => OWN, guardOpen: () => false, asks: r.asks, sleep: async () => {},
  });
  const pending = runner.call(FABLE, 'click', { x: 10, y: 10 });
  await new Promise(res => setImmediate(res));
  const [line] = r.needs.list();
  assert.ok(line, 'the second look found Send, so it asks');
  assert.equal(line.text, 'It wants to press "Send" in Outlook, which may send something to a person.');
  r.needs.act(line.id, 'approve');
  assert.match(textOf(await pending), /^Clicked left at 10,10\.$/);
});

test('a click Covort could not read in a chat app asks, and once approved it clicks the same window even when it can read it now', async t => {
  const unread = { ...NOTEPAD, process: 'slack', title: 'general - Slack', element: { name: '', type: '', label: '', value: '', unread: true } };
  const r = rig(t, { at: unread });
  const pending = r.runner.call(FABLE, 'click', { x: 10, y: 10 });
  await new Promise(res => setImmediate(res));
  const [line] = r.needs.list();
  assert.match(line.text, /could not read what is there/);
  assert.equal(r.sent.filter(([op]) => op === 'at').length, 2, 'it looked twice before asking');
  r.places.at = { ...unread, element: { name: 'Send now', type: 'button', label: 'Send now', value: '' } };
  r.needs.act(line.id, 'approve');
  assert.match(textOf(await pending), /^Clicked left at 10,10\.$/);
});

test('an acting call that queued behind another orb\'s Approve does not act while that Approve is being raised', async t => {
  const r = rig(t, { at: { ...NOTEPAD, element: { name: 'Send', type: 'button', label: 'Send', value: '' } } });
  const asking = r.runner.call(FABLE, 'click', { x: 1, y: 1 });
  const other = await r.runner.call(BRADY, 'key', { keys: 'a' });
  assert.match(textOf(other), /An Approve is waiting/);
  assert.deepEqual(inputs(r.sent), [], 'nothing was pressed while the Approve waited');
  await new Promise(res => setImmediate(res));
  r.needs.act(r.needs.list()[0].id, 'deny');
  await asking;
  assert.match(textOf(await r.runner.call(BRADY, 'key', { keys: 'a' })), /^Pressed a\.$/);
});

test('Stop also stops an open_app or focus_window that waits its turn', async t => {
  let release;
  const gate = new Promise(res => { release = res; });
  let held = true;
  const r = rig(t, { during: async op => { if (held && op === 'button') { held = false; await gate; } }, windows: [{ hwnd: 50, pid: 300, process: 'olk', title: 'Inbox - Outlook' }] });
  const click = r.runner.call(FABLE, 'click', { x: 1, y: 1 });
  const open = r.runner.call(FABLE, 'open_app', { name: 'Outlook' });
  const focus = r.runner.call(FABLE, 'focus_window', { app: 'olk' });
  await new Promise(res => setImmediate(res));
  r.runner.stop('fable#1');
  release();
  await click;
  assert.match(textOf(await open), /pressed Stop/);
  assert.match(textOf(await focus), /pressed Stop/);
  assert.equal(r.sent.filter(([op]) => op === 'open' || op === 'activate').length, 0);
});

test('element_at says when Covort could not read the control', async t => {
  const r = rig(t, { at: { ...NOTEPAD, element: { name: '', type: '', label: '', value: '', unread: true } } });
  assert.equal(textOf(await r.runner.call(FABLE, 'element_at', { x: 3, y: 4 })), 'At 3,4: Covort could not read the control, in the window "notes.txt - Notepad" (Notepad).');
});

test('list_windows names what is open and in front, without Covort\'s own, and the displays', async t => {
  const r = rig(t, { windows: [
    { hwnd: 50, pid: 300, process: 'olk', title: 'Inbox - Outlook', front: true, minimized: false },
    { hwnd: 7, pid: 999, process: 'electron', title: 'Covort', front: false, minimized: false },
    { hwnd: 60, pid: 301, process: 'msedge', title: 'News - Microsoft Edge', front: false, minimized: true },
  ] });
  const text = textOf(await r.runner.call(FABLE, 'list_windows', {}));
  assert.match(text, /^In front: Inbox - Outlook \(Outlook\)\./);
  assert.match(text, /- News - Microsoft Edge \(Microsoft Edge\), minimized/);
  assert.ok(!text.includes('Covort ('), text);
  assert.match(text, /Displays: display 1 \(primary\) 3840 by 2160 pixels; display 2 1920 by 1080 pixels\./);
});

test('focus_window brings the first match forward by title or app, never one of Covort\'s own', async t => {
  const r = rig(t, { windows: [
    { hwnd: 7, pid: 999, process: 'electron', title: 'Outlook notes - Covort' },
    { hwnd: 50, pid: 300, process: 'olk', title: 'Inbox - Outlook' },
  ] });
  assert.match(textOf(await r.runner.call(FABLE, 'focus_window', { title: 'outlook' })), /^Brought Inbox - Outlook to the front\.$/);
  assert.deepEqual(r.sent.find(([op]) => op === 'activate')[1], { hwnd: 50 });
  assert.match(textOf(await r.runner.call(FABLE, 'focus_window', { app: 'olk' })), /Inbox - Outlook/);
  assert.match(textOf(await r.runner.call(FABLE, 'focus_window', { title: 'excel' })), /No open window matches/);
});

test('element_at says what is under a point without clicking', async t => {
  const r = rig(t, { at: { ...NOTEPAD, process: 'olk', title: 'Lunch - Message', element: { name: 'Send', type: 'button', label: 'Send', value: '' } } });
  assert.equal(textOf(await r.runner.call(FABLE, 'element_at', { x: 3, y: 4 })), 'At 3,4: a button named "Send" in the window "Lunch - Message" (Outlook).');
  assert.deepEqual(inputs(r.sent), []);
});

test('open_app sends the name as text units, wait waits, and a step the helper refuses is said plainly', async t => {
  const r = rig(t, { fail: op => op === 'text' });
  assert.match(textOf(await r.runner.call(FABLE, 'open_app', { name: 'Outlook' })), /^Opened Outlook\.$/);
  assert.deepEqual(r.sent.find(([op]) => op === 'open')[1], { name: [79, 117, 116, 108, 111, 111, 107] });
  assert.match(textOf(await r.runner.call(FABLE, 'wait', { seconds: 1 })), /^Waited 1 second\.$/);
  const failed = await r.runner.call(FABLE, 'type', { text: 'x' });
  assert.equal(failed.isError, true);
  assert.match(textOf(failed), /Windows took no input from Covort just now\./);
});

test('a display that went away, or changed its size, asks for a new screenshot', async t => {
  const r = rig(t);
  let list = DISPLAYS;
  const runner = runLib.createRunner({ request: async () => ({ ok: true, ...NOTEPAD }), displays: () => list, capture: async () => 'QUJD', own: () => OWN, guardOpen: () => false, asks: r.asks, sleep: async () => {} });
  await runner.call(FABLE, 'screenshot', { display: 2 });
  list = [DISPLAYS[0]];
  assert.match(textOf(await runner.call(FABLE, 'click', { x: 1, y: 1 })), /^The display this orb last saw is not connected any more, or changed its size\. Take a new screenshot\.$/);
  await runner.call(FABLE, 'screenshot', {});
  assert.match(textOf(await runner.call(FABLE, 'click', { x: 1, y: 1 })), /^Clicked/);
});
