'use strict';
// lib/stop-now.js: a helper's Stop types into its orb (a queued TaskStop message, or Esc) only while the orb waits on no
// menu or picker and no words wait unsent in its prompt. Otherwise it types nothing, says why in a plain sentence and
// offers the whole orb. The viewer part (parts/36-viewer.js) uses it for sat.view and sat.stop: test/viewer-part.test.js.
// A dialog is also held while lib/status.js has dropped keys at a helper's line but the call that was open when the
// dialog came has not reported back: those statuses are folded here by lib/status.js itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const stopNow = require('../lib/stop-now.js');
const S = require('../lib/status.js');

const ORB = 'pc1_mb2k1x9z_4c1a';
const WHOLE = Object.freeze([{ kind: 'orb', id: ORB }]);
const bg = Object.freeze({ id: 'toolu_bg1', kind: 'shell', state: 'running', bg: true, taskId: 'bsmoke1', parent: '' });
const fg = Object.freeze({ id: 'toolu_fg1', kind: 'shell', state: 'running', bg: false, taskId: '', parent: '' });
const agent = Object.freeze({ id: 'a1', kind: 'agent', state: 'running', bg: true, taskId: 'a1', parent: '' });
const inWorkflow = Object.freeze({ id: 'toolu_in', kind: 'shell', state: 'running', bg: false, taskId: '', parent: 'wf1' });
const workflow = Object.freeze({ id: 'wf1', kind: 'workflow', state: 'running', bg: true, taskId: 'wf1', parent: '' });
const done = Object.freeze({ ...bg, id: 'toolu_bg2', state: 'done' });
const SATS = [bg, fg, agent, inWorkflow, workflow, done];

const orb = (over = {}, local = {}) => ({ id: ORB, state: 'working', waiting: null, question: '', options: [], satellites: SATS, local, ...over });
// What the orb waits on: a dialog that asks for keys, a picker with its options, a picker known by its kind alone, and
// a question in words (no menu: its prompt takes words as any prompt does).
const MENUS = Object.freeze({
  keys: () => orb({ waiting: 'keys' }),
  picker: () => orb({ waiting: 'question', question: 'Deploy now?', options: ['Yes', 'No'] }, { ask: { id: 'toolu_ask1', kind: 'picker' } }),
  pickerByKind: () => orb({ waiting: 'question', question: 'Which one?', options: [] }, { ask: { id: 'toolu_ask2', kind: 'picker' } }),
});
const inWords = () => orb({ waiting: 'question', question: 'Should I update the tests too?', options: [] }, { ask: { id: '', kind: 'text' } });
const TYPES = new Set(['ask-orb', 'interrupt']);   // the only plans the viewer part types for

const SAY = {
  askWaiting: 'The orb is waiting for an answer, so Stop cannot ask it now. Answer it in the orb, or stop the whole orb.',
  escWaiting: 'The orb is waiting for an answer, so Stop cannot press Esc there now. Answer it in the orb, or stop the whole orb.',
  askUnsent: 'Words wait unsent in the orb\'s prompt, and Stop would send them with its own. Send or clear them in the orb, or stop the whole orb.',
  escUnsent: 'Words wait unsent in the orb\'s prompt, and Stop\'s Esc could go to them instead of the turn. Send or clear them in the orb, or stop the whole orb.',
};

// Hook lines (formats.md "Hook event line"), 10 ms apart, folded by lib/status.js into the status the orb publishes.
let clock = 1000;
const line = (e, f = {}) => ({ e, ...f, t: (clock += 10) });
const fold = (lines, from = S.empty({ id: ORB, name: 'Price book: import', model: { id: 'opus', name: 'Opus' } })) => lines.reduce((s, x) => S.reduce(s, x), from);
const satOf = (status, id) => status.satellites.find(x => x.id === id);
// The main agent starts a background agent, then calls an MCP tool whose server opens a dialog (an elicitation); with
// shell set, a foreground shell runs beside that call. The background agent then reads a file and reports back while the
// dialog is still on screen, and lib/status.js drops keys at that line.
function dialogThenHelperLine(shell) {
  return [
    line('session', { session: 's1', source: 'startup' }), line('prompt', { task: 'Import the price book' }),
    line('pre', { id: 'tA', tool: 'Agent', say: 'Check the totals', bg: true }), line('substart', { agent: 'ag1', id: 'tA' }),
    line('post', { id: 'tA', tool: 'Agent', bg: true, bgId: 'ag1' }),
    ...(shell ? [line('pre', { id: 'f1', tool: 'Bash', say: 'Running the tests' })] : []),
    line('pre', { id: 'm1', tool: 'mcp__docs__fetch', say: 'Fetching the price list' }), line('notify', { kind: 'elicitation_dialog' }),
    line('pre', { agent: 'ag1', id: 'r1', tool: 'Read', say: 'Reading the totals' }), line('post', { agent: 'ag1', id: 'r1', tool: 'Read' }),
  ];
}

test('free to type: a queued TaskStop message for a background task, Esc for a foreground one', () => {
  const ask = stopNow.planFor(bg, orb(), false);
  assert.deepEqual(ask, { how: 'ask-orb', text: 'Please use TaskStop to stop the background task bsmoke1 now, and leave every other task running.', offer: [] });
  assert.deepEqual(stopNow.previewOf(ask), { how: 'ask-orb', say: 'Stop asks the orb to end this background task and leave the rest running.', offer: [] });
  const esc = stopNow.planFor(fg, orb(), false);
  assert.deepEqual(esc, { how: 'interrupt', text: 'Stopping this shell also stops the orb\'s current turn.', offer: [] });
  assert.deepEqual(stopNow.previewOf(esc), { how: 'interrupt', say: 'Stopping this shell also stops the orb\'s current turn.', offer: [] });
});

test('a menu or a picker the orb waits on: no message and no Esc, a plain sentence, and the whole orb offered', () => {
  for (const [name, make] of Object.entries(MENUS)) {
    const ask = stopNow.planFor(bg, make(), false);
    assert.deepEqual(ask, { how: 'waiting', text: SAY.askWaiting, now: 'The orb is waiting for an answer, so Stop cannot ask it now.', offer: WHOLE }, name);
    const esc = stopNow.planFor(fg, make(), false);
    assert.deepEqual(esc, { how: 'waiting', text: SAY.escWaiting, now: 'The orb is waiting for an answer, so Stop cannot press Esc there now.', offer: WHOLE }, `${name}: Esc would answer it`);
    assert.deepEqual(stopNow.previewOf(esc), { how: 'waiting', say: 'The orb is waiting for an answer, so Stop cannot press Esc there now.', offer: WHOLE });
  }
});

test('words waiting unsent: no message, since its Enter would send them too, and no Esc, since it could go to them instead of the turn', () => {
  assert.deepEqual(stopNow.planFor(bg, orb(), true), { how: 'unsent', text: SAY.askUnsent, now: 'Words wait unsent in the orb\'s prompt, so Stop cannot ask it now.', offer: WHOLE });
  const esc = stopNow.planFor(fg, orb(), true);
  assert.deepEqual(esc, { how: 'unsent', text: SAY.escUnsent, now: 'Words wait unsent in the orb\'s prompt, so Stop cannot press Esc there now.', offer: WHOLE });
  assert.deepEqual(stopNow.previewOf(esc), { how: 'unsent', say: 'Words wait unsent in the orb\'s prompt, so Stop cannot press Esc there now.', offer: WHOLE });
  assert.equal(stopNow.planFor(bg, MENUS.keys(), true).how, 'waiting', 'a menu is said first: answering it comes before the words');
});

test('a question asked in words is no menu: Stop asks the orb or presses Esc as it would', () => {
  assert.equal(stopNow.planFor(bg, inWords(), false).how, 'ask-orb');
  assert.equal(stopNow.planFor(fg, inWords(), false).how, 'interrupt');
  assert.equal(stopNow.waitsOnMenu(inWords()), false);
});

test('no helper, whatever its kind, is typed for while the orb waits on a menu or words wait unsent', () => {
  const orbs = [orb(), inWords(), ...Object.values(MENUS).map(make => make())];
  for (const sat of SATS) {
    for (const status of orbs) {
      for (const unsent of [false, true]) {
        const plan = stopNow.planFor(sat, status, unsent);
        const held = unsent || stopNow.waitsOnMenu(status);
        if (held) assert.equal(TYPES.has(plan.how), false, `${sat.id} typed into an orb that waits (${status.waiting}, unsent ${unsent})`);
        const preview = stopNow.previewOf(plan);
        assert.match(preview.say, /^[A-Z][^]*\.$/, preview.say);
        assert.doesNotMatch(`${plan.text} ${preview.say}`, /[\u2014!]/);
      }
    }
  }
});

test('a helper that cannot be stopped alone keeps its own answer, which types nothing, whatever the orb waits on', () => {
  for (const status of [orb(), MENUS.keys()]) {
    const inner = stopNow.planFor(inWorkflow, status, true);
    assert.equal(inner.how, 'cannot');
    assert.deepEqual(inner.offer, [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb', id: ORB }]);
    assert.equal(stopNow.planFor(done, status, true).how, 'cannot');
  }
});

test('waitsOnMenu: keys, or a picker known by its options or by its kind; never a status that is not one', () => {
  assert.equal(stopNow.waitsOnMenu(MENUS.keys()), true);
  assert.equal(stopNow.waitsOnMenu(MENUS.picker()), true);
  assert.equal(stopNow.waitsOnMenu(MENUS.pickerByKind()), true);
  assert.equal(stopNow.waitsOnMenu(orb()), false);
  for (const bad of [null, undefined, 'keys', [], { waiting: 'question', options: 'Yes' }, { waiting: 'question', local: 'picker' }]) {
    assert.equal(stopNow.waitsOnMenu(bad), false, JSON.stringify(bad));
  }
  assert.equal(stopNow.planFor(bg, null, false).how, 'ask-orb', 'a status that is not one is no menu');
  assert.deepEqual(stopNow.planFor(bg, null, true).offer, [{ kind: 'orb', id: '' }], 'and names no orb');
});

test('a dialog a background agent\'s line cleared from the status still holds Stop until the call open when it came reports back', () => {
  const status = fold(dialogThenHelperLine(false));
  const helper = satOf(status, 'ag1');
  assert.deepEqual([status.state, status.waiting, helper.bg, helper.taskId], ['working', null, true, 'ag1'], 'lib/status.js no longer says keys');
  assert.deepEqual(stopNow.planFor(helper, status, false), { how: 'waiting', text: SAY.askWaiting, now: 'The orb is waiting for an answer, so Stop cannot ask it now.', offer: WHOLE },
    'no TaskStop message is typed into the dialog, and no Enter accepts it');
  assert.equal(stopNow.waitsOnMenu(status), true);
  const answered = fold([line('post', { id: 'm1', tool: 'mcp__docs__fetch' })], status);
  assert.equal(stopNow.planFor(helper, answered, false).how, 'ask-orb', 'once the MCP call reports back, its dialog is gone');
});

test('a foreground shell beside that call gets no Esc while its dialog may still be on screen', () => {
  const status = fold(dialogThenHelperLine(true));
  const shell = satOf(status, 'f1');
  assert.deepEqual([status.waiting, shell.bg, shell.state], [null, false, 'running']);
  assert.deepEqual(stopNow.planFor(shell, status, false), { how: 'waiting', text: SAY.escWaiting, now: 'The orb is waiting for an answer, so Stop cannot press Esc there now.', offer: WHOLE });
  assert.equal(stopNow.planFor(satOf(status, 'ag1'), status, false).how, 'waiting');
});

test('a dialog of an earlier turn, or one whose calls have all reported back, holds nothing', () => {
  const later = fold([
    line('session', { session: 's1', source: 'startup' }), line('prompt', { task: 'Import the price book' }),
    line('pre', { id: 'm1', tool: 'mcp__docs__fetch', say: 'Fetching the price list' }), line('notify', { kind: 'elicitation_dialog' }),
    line('post', { id: 'm1', tool: 'mcp__docs__fetch' }), line('stop', {}), line('prompt', { task: 'Run the tests' }),
    line('pre', { id: 'f2', tool: 'Bash', say: 'Running the tests' }),
  ]);
  assert.equal(stopNow.planFor(satOf(later, 'f2'), later, false).how, 'interrupt');
  // keysAt, turnAt and the calls in flight are read from status.json on disk. A dialog holds while a call that may have
  // been open when it came is still open: a turn start that is not a number cannot put the dialog in an earlier turn,
  // and a call whose start is not a number may have been open.
  const asked = { keysAt: 50, turnAt: 10, inFlight: { m1: { tool: 'mcp__docs__fetch', say: '', t: 40 } } };
  for (const local of [asked, { ...asked, turnAt: '10' }, { ...asked, inFlight: { m1: { t: '40' } } }]) {
    assert.equal(stopNow.waitsOnMenu(orb({}, local)), true, JSON.stringify(local));
  }
  // No dialog time, a dialog of an earlier turn, or only calls known to have started after it: nothing holds.
  const none = [{}, { ...asked, keysAt: '50' }, { ...asked, keysAt: 0, turnAt: 0, inFlight: { m1: { t: 0 } } }, { ...asked, turnAt: 60 }, { ...asked, inFlight: { m1: { t: 60 } } },
    { ...asked, inFlight: { m1: null } }, { ...asked, inFlight: [{ t: 40 }] }, { ...asked, inFlight: null }];
  for (const local of none) assert.equal(stopNow.waitsOnMenu(orb({}, local)), false, JSON.stringify(local));
});
