'use strict';
// web/hub-term.js, the main orb's Terminal tab and the rules for which tab its page shows (MT, MO4). The tab rules are
// pure: the tab at open, why Terminal shows by itself (a key, a picker, a sign-in, an exit, no session 20 s after a
// start), the person's choice held unless Terminal is wanted, never Needs you by itself, and a focused reply box keeping
// the tab where it is. The terminal is drawn by a stand-in xterm over stand-in doors: the replay first, the pieces that
// came while it was asked for dropped (they are in it), then live pieces; keys go to Claude Code through hub.term.write
// in pieces well under 16 KB; Enter after an exit starts it again; links go through link.open; a paste loses its
// controls; the keys pass lib/orb-keys.js, which keeps the talk key from Claude Code.
const test = require('node:test');
const assert = require('node:assert/strict');
const HT = require('../web/hub-term.js');
const KEYS = require('../lib/orb-keys.js');
const PLAIN = require('../lib/plain-model.js');

// ---------- the tab rules ----------

test('the page opens on the tab last used, else the view the settings give, else Plain', () => {
  assert.equal(HT.firstTab({ tab: 'needs', look: { view: 'terminal' } }), 'needs');
  assert.equal(HT.firstTab({ tab: 'terminal' }), 'terminal');
  assert.equal(HT.firstTab({ tab: 'chat', look: { view: 'terminal' } }), 'terminal', 'an unknown tab falls to the settings');
  assert.equal(HT.firstTab({ look: { view: 'needs' } }), 'plain', 'the settings never open on Needs you');
  assert.equal(HT.firstTab({}), 'plain');
  assert.equal(HT.firstTab(null), 'plain');
});

test('Terminal is wanted for a key, a picker, a sign-in, an exit, and a start with no session after 20 s, and for nothing else', () => {
  const at = 100000;
  assert.equal(HT.wantsTerminal({ waiting: 'keys', term: { running: true, ready: true } }, at), 'keys');
  assert.equal(HT.wantsTerminal({ waiting: 'picker' }, at), 'picker');
  assert.equal(HT.wantsTerminal({ waiting: 'auth' }, at), 'auth');
  assert.equal(HT.wantsTerminal({ waiting: 'question', term: { running: true, ready: true } }, at), '', 'a question is answered in Plain');
  assert.equal(HT.wantsTerminal({ waiting: '', term: { running: false, ended: at - 5 } }, at), 'exit');
  assert.equal(HT.wantsTerminal({ term: { running: false, ended: 0 } }, at), '', 'never started is no exit');
  const starting = { term: { running: true, ready: false, startedAt: at } };
  assert.equal(HT.wantsTerminal(starting, at + HT.STUCK_MS - 1), '', 'a start is given its 20 s');
  assert.equal(HT.wantsTerminal(starting, at + HT.STUCK_MS), 'starting');
  assert.equal(HT.wantsTerminal({ term: { running: true, ready: true, startedAt: at } }, at + 60000), '');
  assert.equal(HT.STUCK_MS, 20000);
  for (const bad of [null, 'x', { waiting: 7, term: 'x' }]) assert.equal(HT.wantsTerminal(bad, at), '');
});

test('the person\'s choice holds unless Terminal is wanted; picking away from it turns away from that reason until a new one', () => {
  let c = HT.chooseTab(null, '', null);
  assert.deepEqual(c, { chosen: 'plain', dismissed: '', shown: 'plain' });
  c = HT.chooseTab({ chosen: 'needs', dismissed: '', shown: 'needs' }, 'keys', null);
  assert.equal(c.shown, 'terminal', 'a key takes it to Terminal');
  c = HT.chooseTab(c, 'keys', { set: 'plain' });
  assert.deepEqual(c, { chosen: 'plain', dismissed: 'keys', shown: 'plain' }, 'the person went back to Plain');
  assert.equal(HT.chooseTab(c, 'keys', null).shown, 'plain', 'the same reason does not pull it back');
  assert.equal(HT.chooseTab(c, 'exit', null).shown, 'terminal', 'a new reason does');
  assert.equal(HT.chooseTab(c, '', null).shown, 'plain');
  assert.deepEqual(HT.chooseTab({ chosen: 'plain', dismissed: 'keys', shown: 'plain' }, '', null).dismissed, '', 'a reason gone is forgotten');
});

test('it never goes to Needs you by itself, a focused reply box keeps the tab, and Ctrl+Shift+T toggles Plain and Terminal', () => {
  const onNeeds = { chosen: 'needs', dismissed: '', shown: 'needs' };
  assert.equal(HT.chooseTab(onNeeds, '', null).shown, 'needs');
  assert.equal(HT.chooseTab({ chosen: 'plain', dismissed: '', shown: 'terminal' }, '', null).shown, 'plain', 'with the reason gone, back to the choice');
  assert.equal(HT.chooseTab(onNeeds, 'picker', null, true).shown, 'needs', 'held while a reply box is focused');
  assert.equal(HT.chooseTab(onNeeds, 'picker', null, false).shown, 'terminal', 'and goes once it is not');
  assert.equal(HT.chooseTab(onNeeds, '', { toggle: true }).shown, 'terminal');
  assert.equal(HT.chooseTab({ chosen: 'terminal', dismissed: '', shown: 'terminal' }, '', { toggle: true }).shown, 'plain');
  assert.equal(HT.chooseTab({ chosen: 'plain', dismissed: '', shown: 'plain' }, '', { toggle: true }).shown, 'terminal');
  const forced = HT.chooseTab({ chosen: 'plain', dismissed: '', shown: 'terminal' }, 'keys', { toggle: true });
  assert.deepEqual(forced, { chosen: 'plain', dismissed: 'keys', shown: 'plain' }, 'toggling away from a forced Terminal turns away from it');
  assert.deepEqual(HT.chooseTab(onNeeds, '', { set: 'terminal' }), { chosen: 'terminal', dismissed: '', shown: 'terminal' });
  assert.equal(HT.chooseTab(onNeeds, '', { set: 'chat' }).shown, 'needs', 'an unknown tab changes nothing');
});

test('the page\'s words: a message held until Claude Code starts, and the key Terminal waits for, never "waits for its turn"', () => {
  assert.equal(HT.WORDS.notYet, 'It goes in as soon as the main orb\'s Claude Code has started.');
  assert.equal(HT.WORDS.keys, 'The main orb is waiting for a key in Terminal, so answer it there first.');
  assert.equal(HT.holdWords({ waiting: 'keys' }), HT.WORDS.keys);
  assert.equal(HT.holdWords({ waiting: 'picker' }), HT.WORDS.keys);
  assert.match(HT.holdWords({ waiting: 'auth' }), /^The main orb needs you to sign in again in Terminal/);
  assert.equal(HT.holdWords({ waiting: 'question' }), '');
  assert.equal(HT.holdWords(null), '');
  for (const w of Object.values(HT.WORDS)) {
    assert.doesNotMatch(w, /—|!|waits for its turn|waiting for its turn/);
    assert.match(w, /^[A-Z].*\.$/, w);
  }
});

test('words for Claude Code go in pieces well under 16 KB, never splitting a character in two', () => {
  assert.deepEqual(HT.pieces(''), []);
  assert.deepEqual(HT.pieces(null), []);
  assert.deepEqual(HT.pieces('abc'), ['abc']);
  const long = 'x'.repeat(10000), parts = HT.pieces(long);
  assert.equal(parts.join(''), long);
  assert.ok(parts.every(p => p.length <= HT.PIECE && Buffer.byteLength(p) <= 16384), parts.map(p => p.length).join(' '));
  const pair = 'a'.repeat(HT.PIECE - 1) + '\u{1F600}b';
  const split = HT.pieces(pair);
  assert.equal(split.join(''), pair);
  assert.ok(split.every(p => !/[\uD800-\uDBFF]$/.test(p) && !/^[\uDC00-\uDFFF]/.test(p)), 'the pair stays whole');
});

// ---------- the terminal, drawn by a stand-in xterm over stand-in doors ----------

class FakeTerminal {
  constructor(options) { Object.assign(this, { options, written: [], pasted: [], addons: [], cols: 96, rows: 30, focused: 0, data: [], sized: [], keys: null, opened: null }); }
  loadAddon(a) { this.addons.push(a); }
  open(el) { this.opened = el; }
  write(d) { this.written.push(d); }
  onData(fn) { this.data.push(fn); }
  onResize(fn) { this.sized.push(fn); }
  attachCustomKeyEventHandler(fn) { this.keys = fn; }
  paste(t) { this.pasted.push(t); this.type(`\x1b[200~${t}\x1b[201~`); }
  type(d) { this.data.forEach(fn => fn(d)); }
  resize(cols, rows) { this.cols = cols; this.rows = rows; this.sized.forEach(fn => fn({ cols, rows })); }
  focus() { this.focused += 1; }
  hasSelection() { return false; }
}
class FakeFit { fit() { this.fitted = (this.fitted || 0) + 1; } }
const tick = () => new Promise(r => setImmediate(r));

// A stand-in shell: doors answer from the table (a function or a value), each call is kept, and emit plays an event.
function shellOf(answers = {}) {
  const calls = [], listeners = {};
  let replayAnswer = null;
  const shell = {
    calls, listeners,
    call(name, payload) {
      calls.push([name, payload]);
      if (name === 'hub.term.replay' && answers.holdReplay) return new Promise(r => { replayAnswer = r; });
      const a = answers[name];
      return Promise.resolve(typeof a === 'function' ? a(payload) : a === undefined ? { ok: true } : a);
    },
    on(name, fn) { (listeners[name] = listeners[name] || []).push(fn); return () => {}; },
    emit(name, payload) { (listeners[name] || []).forEach(fn => fn(payload)); },
    answerReplay(v) { replayAnswer(v); },
  };
  return shell;
}
function termOf(shell, more = {}) {
  const told = [], changes = [];
  const t = HT.createTerm({ el: { id: 'screen' }, Terminal: FakeTerminal, FitAddon: FakeFit, call: shell.call, on: shell.on, plain: PLAIN,
    tell: (w, bad) => told.push([w, bad]), onChange: f => changes.push(f), now: () => 5000, ...more });
  return { t, told, changes, xterm: t.term };
}
const named = (shell, name) => shell.calls.filter(c => c[0] === name).map(c => c[1]);

test('the terminal is the real one\'s look: Consolas, transparent glass, links through link.open, and fitted', async () => {
  const shell = shellOf({ 'link.open': { error: 'Only web links and files on this computer open from an orb.' } });
  const { t, told, xterm } = termOf(shell);
  assert.equal(xterm.options.fontFamily, 'Consolas, monospace');
  assert.equal(xterm.options.allowTransparency, true);
  assert.equal(xterm.options.theme.background, 'rgba(0,0,0,0)');
  assert.deepEqual(xterm.opened, { id: 'screen' });
  assert.ok(xterm.addons.some(a => a instanceof FakeFit));
  xterm.options.linkHandler.activate(null, 'https://example.com/report');
  await tick();
  assert.deepEqual(named(shell, 'link.open'), [{ uri: 'https://example.com/report' }]);
  assert.deepEqual(told, [['Only web links and files on this computer open from an orb.', true]]);
  t.fit();
  assert.ok(t.fitAddon.fitted >= 1);
  assert.throws(() => HT.createTerm({}), /needs/);
});

test('the replay comes first; pieces that came while it was asked for are in it and are dropped; then pieces come live', async () => {
  const shell = shellOf({ holdReplay: true });
  const { t, xterm } = termOf(shell);
  const booting = t.boot();
  shell.emit('hub.term', { d: 'IN THE REPLAY' });
  shell.answerReplay({ data: 'BEFORE IN THE REPLAY', running: true, startedAt: 4000, ended: 0 });
  await booting;
  shell.emit('hub.term', { d: 'LIVE 1' });
  shell.emit('hub.term', { d: 'LIVE 2' });
  shell.emit('hub.term', { d: 42 });
  shell.emit('hub.term', null);
  assert.deepEqual(xterm.written, ['BEFORE IN THE REPLAY', 'LIVE 1', 'LIVE 2']);
  assert.deepEqual(t.facts(), { running: true, startedAt: 4000, ended: 0 });
  assert.deepEqual(named(shell, 'hub.term.resize'), [{ cols: 96, rows: 30 }], 'running: the page gives its size');
  assert.equal(named(shell, 'hub.term.start').length, 0, 'and starts nothing');
});

test('never started: the page starts it at its size; ended: it says so and waits for Enter', async () => {
  const fresh = shellOf({ 'hub.term.replay': { data: '', running: false, startedAt: 0, ended: 0 } });
  await termOf(fresh).t.boot();
  assert.deepEqual(named(fresh, 'hub.term.start'), [{ cols: 96, rows: 30 }]);
  const ended = shellOf({ 'hub.term.replay': { data: 'old screen', running: false, startedAt: 3000, ended: 4000 } });
  const { t, xterm } = termOf(ended);
  await t.boot();
  assert.equal(named(ended, 'hub.term.start').length, 0, 'an ended Claude Code starts again only when asked');
  assert.match(xterm.written.join(''), /old screen[^]*Claude Code has ended\. Press Enter to start it again\./);
  assert.equal(xterm.keys({ type: 'keydown', key: 'Enter', shiftKey: false }), false, 'Enter goes nowhere else');
  await tick();
  assert.deepEqual(named(ended, 'hub.term.start'), [{ cols: 96, rows: 30 }]);
  assert.equal(xterm.keys({ type: 'keydown', key: 'a' }), true);
});

test('a start that is refused says why in the terminal itself, once, and Enter tries again', async () => {
  const shell = shellOf({ 'hub.term.replay': { data: '', running: false, startedAt: 0, ended: 0 }, 'hub.term.start': { ok: false, error: 'The start check found a problem,\x1b[2J so no orb starts.' } });
  const { t, xterm, told } = termOf(shell);
  await t.boot();
  await tick();
  assert.match(xterm.written.join(''), /The start check found a problem, so no orb starts\. Press Enter to try again\./, 'no control from the sentence reaches the terminal');
  assert.doesNotMatch(xterm.written.join(''), /\[2J/);
  assert.equal(told.length, 1);
  t.refused('The start check found a problem,\x1b[2J so no orb starts.');
  t.refused('');
  assert.equal(xterm.written.length, 1, 'the same sentence is said once');
  assert.equal(xterm.keys({ type: 'keydown', key: 'Enter', shiftKey: false }), false);
  await tick();
  assert.equal(named(shell, 'hub.term.start').length, 2, 'Enter tried again');
  shell.emit('hub.term.started', { startedAt: 6000 });
  t.refused('Another reason.');
  assert.equal(xterm.written.length, 1, 'nothing is said over a running Claude Code');
});

test('words that start with a slash are a slash command and words that start with an exclamation mark a shell command', () => {
  for (const w of ['/compact', '  /model', '\t/plugin']) assert.equal(HT.commandOf(w), 'slash', w);
  for (const w of ['!git status', '  !ls']) assert.equal(HT.commandOf(w), 'shell', w);
  for (const w of ['Plan the week.', 'a/b is fine', 'Why!', '', null, 7]) assert.equal(HT.commandOf(w), '', String(w));
});

test('keys go to Claude Code in order, in pieces, only while it runs; its size follows the glass', async () => {
  const shell = shellOf({ 'hub.term.replay': { data: '', running: true, startedAt: 4000, ended: 0 } });
  const { t, xterm, changes } = termOf(shell);
  await t.boot();
  xterm.type('h'); xterm.type('i'); xterm.type('\r');
  xterm.type('y'.repeat(10000));
  await tick(); await tick();
  const sent = named(shell, 'hub.term.write').map(p => p.data);
  assert.deepEqual(sent.slice(0, 3), ['h', 'i', '\r']);
  assert.equal(sent.slice(3).join(''), 'y'.repeat(10000));
  assert.ok(sent.every(d => d.length <= HT.PIECE));
  xterm.resize(120, 40);
  assert.deepEqual(named(shell, 'hub.term.resize').pop(), { cols: 120, rows: 40 });
  shell.emit('hub.term.exit', { code: 0 });
  assert.equal(t.facts().running, false);
  assert.equal(t.facts().ended, 5000);
  assert.ok(changes.length >= 1, 'the page hears the exit');
  const before = named(shell, 'hub.term.write').length;
  xterm.type('lost');
  await tick();
  assert.equal(named(shell, 'hub.term.write').length, before, 'nothing is sent with nothing running');
  shell.emit('hub.term.started', { startedAt: 6000 });
  assert.deepEqual(t.facts(), { running: true, startedAt: 6000, ended: 0 });
  shell.emit('hub.term.started', { startedAt: 'soon' });
  assert.equal(t.facts().startedAt, 6000, 'a start with no time is not one');
});

test('a paste loses its controls, talk words go into the prompt with no Enter, and both need Claude Code running', async () => {
  const shell = shellOf({ 'hub.term.replay': { data: '', running: true, startedAt: 4000, ended: 0 } });
  const { t, xterm } = termOf(shell);
  await t.boot();
  t.paste('one\r\ntwo\x1b[201~three\x07');
  assert.deepEqual(xterm.pasted, ['one\ntwo[201~three']);
  assert.equal(t.type('the estimates tab'), true);
  await tick();
  assert.equal(named(shell, 'hub.term.write').pop().data, 'the estimates tab ');
  assert.equal(t.type('  '), false);
  assert.ok(xterm.focused >= 1, 'words typed in leave the keys in the terminal');
  shell.emit('hub.term.exit', {});
  assert.equal(t.type('more'), false);
});

// ---------- keys ----------

function keysOf(view = 'plain') {
  const acted = [];
  const k = HT.createKeys({ decide: KEYS.decide, view: () => view, selected: () => false, shortcuts: () => ({ shortcuts: HT.DEFAULT_KEYS.shortcuts }),
    talkKeys: () => ['LeftAlt'], act: (a, e) => acted.push(a), later: (fn, ms) => { acted.push(`wait ${ms}`); return 0; }, stop: () => {} });
  return { k, acted };
}
const key = (over = {}) => {
  const e = { type: 'keydown', key: '', code: '', keyCode: 0, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, repeat: false, timeStamp: 1, stopped: 0, prevented: 0, ...over };
  e.stopPropagation = () => { e.stopped += 1; };
  e.preventDefault = () => { e.prevented += 1; };
  return e;
};

test('the keys pass lib/orb-keys.js: the talk key never reaches Claude Code, Ctrl+Shift+T toggles, Enter sends only from a box', () => {
  const { k, acted } = keysOf('terminal');
  const alt = key({ key: 'Alt', code: 'AltLeft', altKey: true });
  k.onKey(alt);
  assert.ok(alt.stopped && alt.prevented, 'the talk key is kept from Claude Code');
  const t = key({ key: 'T', code: 'KeyT', ctrlKey: true, shiftKey: true });
  k.onKey(t);
  assert.ok(acted.includes('toggle-view') && t.stopped);
  const enter = key({ key: 'Enter', code: 'Enter' });
  k.onKey(enter);
  assert.equal(enter.stopped, 0, 'in Terminal, Enter is Claude Code\'s');
  const plain = keysOf('plain'), sent = key({ key: 'Enter', code: 'Enter' });
  plain.k.onKey(sent);
  assert.ok(plain.acted.includes('send') && sent.prevented, 'in a box, Enter sends');
  const shiftEnter = key({ key: 'Enter', code: 'Enter', shiftKey: true });
  plain.k.onKey(shiftEnter);
  assert.equal(shiftEnter.prevented, 0, 'Shift with Enter starts a new line');
  assert.deepEqual(HT.DEFAULT_KEYS.shortcuts.map(s => s.action), ['orb.send', 'orb.copy', 'orb.paste', 'orb.copyOrPaste', 'orb.clearBox', 'orb.toggleView']);
});
