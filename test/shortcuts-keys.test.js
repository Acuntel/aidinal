'use strict';
// The shortcuts file and what it drives. shortcuts.json validates; the Commands rows come from the same entries and the
// menus, with the talk key the dictation program reported and where to change it; chordStep and doubleStep follow
// Brady's AutoHotkey scripts (setup/pc/shortcuts.ahk Down and Up, dictation-repaste.ahk DotStep and DotConfirm); an
// orb's keys come from lib/orb-keys.js; and the AutoHotkey v2 key helper Aidinal writes is checked as text, since
// AutoHotkey is not installed here, with the rules for when it may start. Nothing here starts a program.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const S = require('../lib/shortcuts');
const K = require('../lib/orb-keys');
const { findProblems } = require('../tools/scrub-fixture.js');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'shortcuts.json');
const ORB_KEYS = path.join(ROOT, 'lib', 'orb-keys.js');
const FORMAT_TIMINGS = Object.freeze({ fastMs: 70, holdMs: 160, comboQuietMs: 300, shotWaitMs: 300, tapMs: 300, settleMs: 250, quietMs: 500 });
const LOCALFLOW = Object.freeze({ engine: 'localflow', talkKey: 'LeftAlt', askKey: 'RightAlt' });
const TALK_SAY = 'Hold the talk key and talk. Let go and the words land in the orb you clicked.';
const SENTENCE = /^[A-Z].*[.]$/s;

const raw = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const loaded = overrides => S.load(FILE, overrides || {});
const byId = (file, id) => file.shortcuts.find(s => s.id === id);
const entry = (id, owner, gesture, extra = {}) => ({ id, owner, group: 'orbs', label: 'A made-up key', gesture, ...extra });

// ---------- the file ----------

test('shortcuts.json validates and keeps the entries and timings the format names', () => {
  const { file, problems } = S.validate(raw());
  assert.deepEqual(problems, []);
  assert.deepEqual(file.timings, FORMAT_TIMINGS);
  const talk = byId(file, 'talk');
  assert.deepEqual(talk.gesture, { type: 'hold', key: '{engine.talkKey}' });
  assert.equal(talk.owner, 'engine');
  assert.equal(talk.say, TALK_SAY);
  assert.deepEqual([byId(file, 'send').gesture, byId(file, 'send').where, byId(file, 'send').action, byId(file, 'send').owner], [{ type: 'press', key: 'Enter' }, 'orb', 'orb.send', 'app']);
  assert.deepEqual([byId(file, 'view').gesture, byId(file, 'view').action, byId(file, 'view').owner], [{ type: 'press', key: 'Ctrl+Shift+T' }, 'orb.toggleView', 'app']);
  assert.deepEqual([byId(file, 'copy-or-paste').gesture, byId(file, 'copy-or-paste').owner], [{ type: 'chord', keys: ['Z', 'X'] }, 'ahk']);
  const ids = file.shortcuts.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length, 'every id once');
  const groups = new Set(S.GROUPS.map(g => g.id));
  for (const s of file.shortcuts) {
    assert.ok(groups.has(s.group), `${s.id} is in a group the Commands list shows`);
    assert.ok(s.label.length > 0 && s.label.length <= 60, `${s.id} has a short label`);
    if (s.say !== undefined) assert.match(s.say, SENTENCE, `${s.id} says a full sentence`);
  }
  assert.ok(file.shortcuts.some(s => s.owner === 'ahk' && s.gesture.type === 'chord'), 'the key helper has chords');
});

// formats.md's own example of the shortcuts file, word for word: no group and no label, and an ahk entry with no action.
const FORMAT_EXAMPLE = Object.freeze({ v: 1, timings: { ...FORMAT_TIMINGS }, shortcuts: [
  { id: 'talk', say: TALK_SAY, gesture: { type: 'hold', key: '{engine.talkKey}' }, owner: 'engine' },
  { id: 'send', gesture: { type: 'press', key: 'Enter' }, where: 'orb', action: 'orb.send', owner: 'app' },
  { id: 'view', gesture: { type: 'press', key: 'Ctrl+Shift+T' }, where: 'orb', action: 'orb.toggleView', owner: 'app' },
  { id: 'copy-or-paste', gesture: { type: 'chord', keys: ['Z', 'X'] }, owner: 'ahk' },
] });
const soOnce = p => assert.ok((p.match(/\bso\b/g) || []).length <= 1, `"so" once: ${p}`);

test('the shape formats.md writes validates: the group comes from the owner, the label from the say or the id, and an ahk entry named for its action does it', () => {
  const before = JSON.stringify(FORMAT_EXAMPLE);
  const { file, problems } = S.validate(FORMAT_EXAMPLE);
  assert.deepEqual(problems, []);
  assert.equal(JSON.stringify(FORMAT_EXAMPLE), before, 'the input is not changed');
  assert.deepEqual(file.shortcuts.map(s => s.id), ['talk', 'send', 'view', 'copy-or-paste'], 'all four entries are kept');
  assert.deepEqual(file.shortcuts.map(s => s.group), ['talking', 'orbs', 'orbs', 'anywhere']);
  assert.deepEqual(file.shortcuts.map(s => s.label), ['Hold the talk key and talk', 'Send', 'View', 'Copy or paste']);
  assert.equal(file.shortcuts[3].action, 'copy-or-paste');
  const rows = S.commandsList(FORMAT_EXAMPLE, {}, LOCALFLOW).groups.flatMap(g => g.rows);
  assert.deepEqual(rows.map(r => r.id), ['talk', 'send', 'view', 'copy-or-paste'], 'the Commands list shows the same shape as it is written');
  assert.ok(S.toAhk(file).includes('"zx", "copy-or-paste"'), 'and the key helper gets its chord');
  const lost = S.validate({ shortcuts: [{ id: 'mystery', gesture: { type: 'chord', keys: ['Q', 'W'] }, owner: 'ahk' }] });
  assert.deepEqual(lost.file.shortcuts, [], 'an ahk entry whose id names no action still needs one');
  assert.equal(lost.problems.length, 1);
  assert.match(lost.problems[0], /^The shortcut mystery needs an action the key helper knows/);
  lost.problems.forEach(soOnce);
});

test('validate leaves out each broken entry with one sentence, and keeps the rest', () => {
  const view = entry('view', 'app', { type: 'press', key: 'Ctrl+Shift+Y' }, { where: 'orb', action: 'orb.toggleView' });
  const bad = { v: 1, timings: { ...FORMAT_TIMINGS, fastMs: -5 }, shortcuts: [
    view,
    { ...view, label: 'The same id again' },
    entry('steal', 'app', { type: 'press', key: 'Ctrl+T' }, { where: 'orb', action: 'orb.steal' }),
    entry('who', 'nobody', { type: 'press', key: 'F2' }),
    entry('one', 'ahk', { type: 'chord', keys: ['Z'] }, { action: 'terminal' }),
    entry('eng', 'engine', { type: 'hold', key: 'F13' }),
    entry('same', 'app', { type: 'press', key: 'Ctrl+Shift+Y' }, { where: 'orb', action: 'orb.send' }),
    entry('helper', 'ahk', { type: 'chord', keys: ['Q', 'W'] }, { action: 'nothing-known' }),
    'not an entry',
  ] };
  const { file, problems } = S.validate(bad);
  assert.deepEqual(file.shortcuts.map(s => s.id), ['view']);
  assert.equal(file.timings.fastMs, 70, 'a bad timing goes back to its default');
  assert.equal(problems.length, 9, problems.join('\n'));
  problems.forEach(p => assert.match(p, SENTENCE));
  problems.forEach(soOnce);
  assert.ok(problems.some(p => p.includes('Plain Ctrl+T always reaches Claude Code')), 'Ctrl+T is never taken');
  assert.ok(problems.some(p => p.includes('same keys')), 'two app keys on one combination');
  const none = S.validate(null);
  assert.deepEqual(none.file.shortcuts, []);
  assert.deepEqual(none.file.timings, FORMAT_TIMINGS);
  assert.equal(none.problems.length, 1);
});

test('load applies the person\'s changes by id, keeps a default when a change is not valid, and says so once each', () => {
  const file = loaded({
    view: { gesture: { type: 'press', key: 'Ctrl+Shift+Y' } },
    talk: { gesture: { type: 'hold', key: 'F13' } },
    send: { gesture: { type: 'press', key: 'Ctrl+T' } },
    screenshot: { off: true },
    'last-shot': { gesture: { type: 'chord', keys: ['A', 'S'], twice: true } },
    nope: { off: true },
  });
  assert.equal(byId(file, 'view').gesture.key, 'Ctrl+Shift+Y');
  assert.deepEqual(byId(file, 'talk').gesture, { type: 'hold', key: '{engine.talkKey}' }, 'the talk key belongs to the dictation program');
  assert.equal(byId(file, 'send').gesture.key, 'Enter');
  assert.equal(byId(file, 'screenshot'), undefined, 'a shortcut turned off is gone');
  assert.equal(byId(file, 'last-shot'), undefined, 'and so is its second tap');
  assert.equal(file.problems.length, 4, file.problems.join('\n'));
  assert.ok(file.problems.some(p => /talk key/i.test(p) && /dictation program/.test(p)));
  assert.ok(file.problems.some(p => p.includes('nope')));
  assert.ok(file.problems.some(p => p.includes('last-shot') && p.includes('moves with')), 'a second tap follows its chord');
  file.problems.forEach(p => assert.match(p, SENTENCE));
  const missing = S.load(path.join(os.tmpdir(), `aidinal-p12-no-such-${process.pid}.json`), {});
  assert.deepEqual(missing.shortcuts, []);
  assert.equal(missing.problems.length, 1);
  assert.match(missing.problems[0], SENTENCE);
});

test('a change onto keys another shortcut has is refused and keeps its default, and a second tap never pairs with another chord', () => {
  const taken = loaded({ send: { gesture: { type: 'press', key: 'Ctrl+Shift+T' } } });
  assert.deepEqual([byId(taken, 'send').gesture.key, byId(taken, 'view').gesture.key], ['Enter', 'Ctrl+Shift+T'], 'the shortcut that has the keys keeps them');
  assert.deepEqual(taken.problems, ['The change to send uses the same keys as view, so its default is kept.']);
  const onto = loaded({ view: { gesture: { type: 'press', key: 'Enter' } } });
  assert.deepEqual([byId(onto, 'view').gesture.key, byId(onto, 'send').gesture.key], ['Ctrl+Shift+T', 'Enter'], 'refused, it keeps its default like any other change');
  assert.deepEqual(onto.problems, ['The change to view uses the same keys as send, so its default is kept.']);
  const shot = loaded({ screenshot: { gesture: { type: 'chord', keys: ['Z', 'X'] } } });
  assert.deepEqual(byId(shot, 'screenshot').gesture.keys, ['Z', 'C']);
  assert.deepEqual(byId(shot, 'last-shot').gesture, { type: 'chord', keys: ['Z', 'C'], twice: true }, 'the second tap stays with its own chord');
  assert.deepEqual(shot.problems, ['The change to screenshot uses the same keys as copy-or-paste, so its default is kept.']);
  const text = S.toAhk(shot);
  assert.ok(text.includes('twice := Map("screenshot", "last-shot")'), 'two taps of the screenshot chord still paste the last one');
  assert.ok(!text.includes('"copy-or-paste", "last-shot"'), 'and Z with X never waits for a second tap');
  assert.deepEqual(play([['z', 0], ['x', 30]], shot).outs, [{ do: 'fire', action: 'copy-or-paste', t: 30 }]);
  const freed = loaded({ send: { gesture: { type: 'press', key: 'Ctrl+Shift+T' } }, view: { off: true } });
  assert.deepEqual([byId(freed, 'send').gesture.key, byId(freed, 'view')], ['Ctrl+Shift+T', undefined], 'keys a shortcut turned off gave back can be taken, in any order');
  assert.deepEqual(freed.problems, []);
});

test('two changes may trade keys, and a second tap still follows its own chord', () => {
  const traded = loaded({ send: { gesture: { type: 'press', key: 'Ctrl+Shift+T' } }, view: { gesture: { type: 'press', key: 'Enter' } } });
  assert.deepEqual([byId(traded, 'send').gesture.key, byId(traded, 'view').gesture.key, traded.problems], ['Ctrl+Shift+T', 'Enter', []]);
  const chords = loaded({ screenshot: { gesture: { type: 'chord', keys: ['Z', 'X'] } }, 'copy-or-paste': { gesture: { type: 'chord', keys: ['Z', 'C'] } } });
  assert.deepEqual(chords.problems, []);
  assert.deepEqual([byId(chords, 'screenshot').gesture.keys, byId(chords, 'copy-or-paste').gesture.keys], [['Z', 'X'], ['Z', 'C']]);
  assert.deepEqual(byId(chords, 'last-shot').gesture, { type: 'chord', keys: ['Z', 'X'], twice: true });
  assert.ok(S.toAhk(chords).includes('twice := Map("screenshot", "last-shot")'));
  const both = loaded({ send: { gesture: { type: 'press', key: 'F5' } }, view: { gesture: { type: 'press', key: 'F5' } } });
  assert.deepEqual([byId(both, 'send').gesture.key, byId(both, 'view').gesture.key], ['F5', 'Ctrl+Shift+T'], 'two changes onto the same new keys: the first keeps them');
  assert.deepEqual(both.problems, ['The change to view uses the same keys as send, so its default is kept.']);
});

// ---------- the Commands list ----------

test('the Commands rows come from the same entries plus the menu items, with the engine\'s talk key and where to change it', () => {
  const file = loaded();
  const menus = { tray: [{ label: 'Settings', click() {} }, { label: 'Commands', click() {} }, { click() {} }], orb: [{ label: 'Switch account', click() {} }] };
  const list = S.commandsList(file, menus, LOCALFLOW);
  assert.deepEqual(list.groups.map(g => g.title), ['Talking', 'Text and pictures', 'Orbs', 'Anywhere on this computer', 'In the menus']);
  const rows = list.groups.flatMap(g => g.rows);
  const row = id => rows.find(r => r.id === id);
  assert.deepEqual(rows.filter(r => !r.id.startsWith('menu-')).map(r => r.id).sort(), file.shortcuts.map(s => s.id).sort(), 'every entry is one row');
  assert.deepEqual(row('talk').keys, ['Hold Left Alt']);
  assert.match(row('talk').note, /LocalFlow's tray menu, under Talk key/);
  assert.deepEqual(row('view').keys, ['Ctrl', 'Shift', 'T']);
  assert.deepEqual(row('clear').keys, ['/', '/']);
  assert.deepEqual(row('copy-or-paste').keys, ['Z', 'X']);
  assert.deepEqual([row('last-shot').keys, row('last-shot').after], [['Z', 'C'], 'twice']);
  assert.deepEqual(row('mouse-talk').keys, ['Hold the orb']);
  const menuRows = list.groups.find(g => g.id === 'menus').rows;
  assert.deepEqual(menuRows.map(r => [r.label, r.keys[0]]), [['Settings', 'Tray icon'], ['Commands', 'Tray icon'], ['Switch account', 'Right click']]);
  rows.forEach(r => assert.ok(Array.isArray(r.keys) && r.keys.length > 0 && r.label, `${r.id} shows keys and a label`));
  assert.doesNotThrow(() => JSON.stringify(list));
});

test('without a dictation program the talk row says so, and another engine names its own place', () => {
  const none = S.commandsList(loaded(), {}, null).groups.flatMap(g => g.rows).find(r => r.id === 'talk');
  assert.deepEqual(none.keys, ['Hold the talk key']);
  assert.match(none.note, /No dictation program has said hello yet/);
  const ptt = S.commandsList(loaded(), {}, { engine: 'ptt-dictate', talkKey: 'RightCtrl' }).groups.flatMap(g => g.rows);
  assert.deepEqual(ptt.find(r => r.id === 'talk').keys, ['Hold Right Ctrl']);
  assert.match(ptt.find(r => r.id === 'talk').note, /ptt-dictate/);
  assert.deepEqual(ptt.find(r => r.id === 'hands-free').keys, ['Right Ctrl', 'Right Ctrl']);
  const odd = S.commandsList(loaded(), {}, { engine: 'Bad Name!', talkKey: '<b>' }).groups.flatMap(g => g.rows).find(r => r.id === 'talk');
  assert.deepEqual(odd.keys, ['Hold the talk key'], 'a hello that is not valid is not shown');
  const moved = S.commandsList(loaded({ view: { gesture: { type: 'press', key: 'Ctrl+Shift+Y' } } }), {}, LOCALFLOW).groups.flatMap(g => g.rows);
  assert.deepEqual(moved.find(r => r.id === 'view').keys, ['Ctrl', 'Shift', 'Y'], 'a changed key shows as changed');
  assert.equal(S.keyLabel('LeftAlt'), 'Left Alt');
  assert.equal(S.keyLabel('CapsLock'), 'Caps Lock');
  assert.equal(S.keyLabel('F13'), 'F13');
});

// ---------- chords, ported from setup/pc/shortcuts.ahk Down (196-262) and Up ----------

function play(events, file = loaded()) {
  let state = S.newChordState(file);
  const outs = [];
  for (const [ev, t] of events) {
    const r = S.chordStep(state, ev, t, file.timings);
    state = r.state;
    outs.push(...r.out.map(o => ({ ...o, t })));
  }
  return { state, outs };
}

test('chordStep: two keys together, or one held and the other pressed, fire; in between is ordinary typing', () => {
  assert.deepEqual(play([['z', 0], ['x', 50]]).outs, [{ do: 'fire', action: 'copy-or-paste', t: 50 }]);
  assert.deepEqual(play([['z', 0], ['x', 200]]).outs, [{ do: 'fire', action: 'copy-or-paste', t: 200 }]);
  assert.deepEqual(play([['x', 0], ['c', 70]]).outs, [{ do: 'fire', action: 'terminal', t: 70 }], 'fastMs itself is together');
  assert.deepEqual(play([['c', 0], ['x', 160]]).outs, [{ do: 'fire', action: 'terminal', t: 160 }], 'holdMs itself is held');
  const typed = play([['z', 0], ['x', 100]]);
  assert.deepEqual(typed.outs, [{ do: 'type', key: 'z', t: 100 }]);
  assert.equal(typed.state.pend, 'x', 'the second key waits in its turn');
  assert.deepEqual(play([['z', 0], ['x', 71]]).outs, [{ do: 'type', key: 'z', t: 71 }]);
  assert.deepEqual(play([['z', 0], ['x', 159]]).outs, [{ do: 'type', key: 'z', t: 159 }]);
});

test('chordStep: auto-repeat waits, letting go types the letter, and both keys are held back after a combo until let go', () => {
  const held = play([['z', 0], ['z', 30], ['z', 60]]);
  assert.deepEqual(held.outs, []);
  assert.equal(held.state.pend, 'z');
  assert.deepEqual(play([['z', 0], ['z up', 40]]).outs, [{ do: 'type', key: 'z', t: 40 }]);
  const after = play([['z', 0], ['x', 50], ['z', 80], ['x up', 120], ['z up', 130], ['z', 500], ['z up', 520]]);
  assert.deepEqual(after.outs, [{ do: 'fire', action: 'copy-or-paste', t: 50 }, { do: 'type', key: 'z', t: 520 }]);
});

test('chordStep: with Ctrl, Alt or Win held a key passes at once, and another key types the waiting letter first', () => {
  assert.deepEqual(play([['z', 0], ['ctrl+x', 20]]).outs, [{ do: 'type', key: 'z', t: 20 }, { do: 'pass', key: 'x', t: 20 }]);
  assert.deepEqual(play([['ctrl+z', 0]]).outs, [{ do: 'pass', key: 'z', t: 0 }]);
  assert.deepEqual(play([['z', 0], ['a', 20]]).outs, [{ do: 'type', key: 'z', t: 20 }, { do: 'pass', key: 'a', t: 20 }]);
  assert.deepEqual(play([['a', 0]]).outs, [{ do: 'pass', key: 'a', t: 0 }]);
});

test('chordStep: a combo right after the last one is ignored, the screenshot waits for a second tap, and two taps paste the last one', () => {
  const soon = play([['z', 0], ['x', 50], ['x up', 60], ['z up', 70], ['x', 100], ['c', 120]]);
  assert.deepEqual(soon.outs, [{ do: 'fire', action: 'copy-or-paste', t: 50 }]);
  assert.deepEqual(play([['z', 0], ['c', 30], ['timer', 330]]).outs, [{ do: 'wait', ms: 300, t: 30 }, { do: 'fire', action: 'screenshot', t: 330 }]);
  const twice = play([['z', 0], ['c', 30], ['c up', 60], ['z up', 70], ['z', 150], ['c', 170], ['timer', 330]]);
  assert.deepEqual(twice.outs, [{ do: 'wait', ms: 300, t: 30 }, { do: 'fire', action: 'last-shot', t: 170 }]);
  assert.deepEqual(play([['timer', 10]]).outs, [], 'a timer with nothing waiting does nothing');
});

// ---------- double taps, ported from setup/pc/dictation-repaste.ahk DotStep (35-54) and DotConfirm (57-62) ----------

function taps(events, target = '/') {
  let s = S.newDoubleState(target);
  return events.map(([k, t]) => {
    const r = S.doubleStep(s, k, t, FORMAT_TIMINGS);
    s = r.state;
    return [r.armed, r.fire];
  });
}

test('doubleStep: two quick taps after a quiet moment arm, and the settle check fires only when nothing else came', () => {
  assert.deepEqual(taps([['/', 1000], ['/', 1200], [{ settle: true }, 1450]]), [[false, false], [true, false], [false, true]]);
  assert.deepEqual(taps([['/', 1000], ['/', 1400]]), [[false, false], [false, false]], 'further apart than tapMs');
  assert.deepEqual(taps([['a', 900], ['/', 1000], ['/', 1100], [{ settle: true }, 1400]]), [[false, false], [false, false], [false, false], [false, false]], 'typed right after other keys');
  assert.deepEqual(taps([['/', 1000], ['/', 1200], ['b', 1300], [{ settle: true }, 1450]]).pop(), [false, false], 'another key came');
  assert.deepEqual(taps([['/', 1000], ['/', 1200], [{ settle: true, held: true }, 1450]]).pop(), [false, false], 'still held');
  assert.deepEqual(taps([['/', 1000], ['/', 1200], [{ settle: true }, 1400]]).pop(), [false, false], 'before settleMs less 30');
  assert.deepEqual(taps([['/', 1000], ['/', 1100], ['/', 1200], [{ settle: true }, 1500]]), [[false, false], [true, false], [false, false], [false, false]], 'a third tap cancels');
  assert.deepEqual(taps([['.', 1000], ['.', 1200], [{ settle: true }, 1450]], '.').pop(), [false, true], 'any key can be the target');
});

// ---------- an orb's keys (lib/orb-keys.js) ----------

const ev = (key, code, extra = {}) => ({ type: 'keydown', key, code, keyCode: 0, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, repeat: false, t: 0, selected: false, ...extra });
const decide = (e, view = 'terminal', state = null, file = loaded(), engineKey = 'LeftAlt') => K.decide(e, view, state, file, engineKey);

test('orb keys: the engine\'s talk key alone and key code 232 are swallowed in both views', () => {
  for (const view of ['plain', 'terminal']) {
    for (const type of ['keydown', 'keyup', 'keypress']) {
      const talk = decide(ev('Alt', 'AltLeft', { type, altKey: type !== 'keyup' }), view);
      assert.deepEqual([talk.action, talk.pass, talk.prevent], ['swallow', false, true], `${type} of the talk key in ${view}`);
      const mask = decide(ev('Unidentified', '', { type, keyCode: 232 }), view);
      assert.deepEqual([mask.action, mask.pass], ['swallow', false], `${type} of key code 232 in ${view}`);
    }
    assert.equal(decide(ev('Alt', 'AltLeft', { altKey: true, repeat: true }), view).pass, false, 'a repeat of a held talk key');
  }
  assert.equal(decide(ev('Alt', ''), 'terminal').pass, false, 'an event without a code is matched by its key');
  assert.equal(decide(ev('Enter', 'Enter', { altKey: true })).pass, true, 'another key with Alt held still reaches Claude Code');
  assert.equal(decide(ev('Alt', 'AltLeft'), 'terminal', null, loaded(), 'RightAlt').pass, true, 'Left Alt is not a Right Alt talk key');
  assert.equal(decide(ev('AltGraph', 'AltRight'), 'terminal', null, loaded(), 'RightAlt').pass, false);
  assert.equal(decide(ev('F13', 'F13'), 'plain', null, loaded(), ['F13', 'RightAlt']).pass, false, 'the ask key is the engine\'s too');
  assert.equal(decide(ev('Alt', 'AltLeft'), 'terminal', null, loaded(), '').pass, true, 'no engine, no swallowed key');
});

test('orb keys: Ctrl+Shift+T toggles the view, and plain Ctrl+T passes to Claude Code', () => {
  for (const view of ['plain', 'terminal']) {
    for (const key of ['T', 't']) {
      const r = decide(ev(key, 'KeyT', { ctrlKey: true, shiftKey: true }), view);
      assert.deepEqual([r.action, r.pass, r.prevent], ['toggle-view', false, true]);
    }
    const plainT = decide(ev('t', 'KeyT', { ctrlKey: true }), view);
    assert.deepEqual([plainT.action, plainT.pass], ['', true]);
  }
  const moved = loaded({ view: { gesture: { type: 'press', key: 'Ctrl+Shift+Y' } } });
  assert.equal(decide(ev('Y', 'KeyY', { ctrlKey: true, shiftKey: true }), 'terminal', null, moved).action, 'toggle-view');
  assert.equal(decide(ev('T', 'KeyT', { ctrlKey: true, shiftKey: true }), 'terminal', null, moved).pass, true, 'the old key goes back to Claude Code');
});

test('orb keys: Ctrl+Insert copies, and with nothing selected it pastes; Ctrl+V is left to the native paste event', () => {
  const copy = decide(ev('Insert', 'Insert', { ctrlKey: true, selected: true }));
  assert.deepEqual([copy.action, copy.pass, copy.prevent], ['copy', false, true]);
  const paste = decide(ev('Insert', 'Insert', { ctrlKey: true, selected: false }), 'plain');
  assert.deepEqual([paste.action, paste.pass, paste.prevent], ['paste', false, true]);
  for (const view of ['plain', 'terminal']) {
    const v = decide(ev('v', 'KeyV', { ctrlKey: true }), view);
    assert.deepEqual([v.action, v.pass, v.prevent], ['native-paste', false, false], 'xterm never sees it and the page paste event comes');
  }
  assert.equal(decide(ev('c', 'KeyC', { ctrlKey: true, selected: true })).action, 'copy');
  const interrupt = decide(ev('c', 'KeyC', { ctrlKey: true, selected: false }));
  assert.deepEqual([interrupt.action, interrupt.pass], ['', true], 'with nothing selected Ctrl+C still reaches Claude Code');
  assert.equal(K.copyOrPaste(true), 'copy');
  assert.equal(K.copyOrPaste(false), 'paste');
});

test('orb keys: Enter sends from the plain box and reaches Claude Code in the terminal', () => {
  const plain = decide(ev('Enter', 'Enter'), 'plain');
  assert.deepEqual([plain.action, plain.pass, plain.prevent], ['send', false, true]);
  const term = decide(ev('Enter', 'Enter'), 'terminal');
  assert.deepEqual([term.action, term.pass], ['', true]);
  assert.equal(decide(ev('Enter', 'Enter', { shiftKey: true }), 'plain').pass, true, 'Shift+Enter is a new line');
});

test('orb keys: a double slash clears the box after the settle time, and not when another key came', () => {
  for (const view of ['plain', 'terminal']) {
    const first = decide(ev('/', 'Slash', { t: 1000 }), view);
    assert.deepEqual([first.pass, first.wait], [true, 0]);
    const second = decide(ev('/', 'Slash', { t: 1150 }), view, first.state);
    assert.deepEqual([second.pass, second.wait], [true, FORMAT_TIMINGS.settleMs], 'the page waits, then asks again');
    const settle = K.decide({ type: 'settle', t: 1400, held: false }, view, second.state, loaded(), 'LeftAlt');
    assert.deepEqual([settle.action, settle.pass], ['clear-box', false]);
    const other = decide(ev('a', 'KeyA', { t: 1200 }), view, second.state);
    const none = K.decide({ type: 'settle', t: 1400 }, view, other.state, loaded(), 'LeftAlt');
    assert.equal(none.action, '');
  }
  const repeat = decide(ev('/', 'Slash', { t: 1100, repeat: true }), 'terminal', decide(ev('/', 'Slash', { t: 1000 })).state);
  assert.equal(repeat.wait, 0, 'auto-repeat is not a tap');
});

test('orb keys: anything odd passes untouched and never throws', () => {
  for (const bad of [null, undefined, {}, 'x', { type: 'keydown' }, { type: 'settle' }]) {
    const r = K.decide(bad, 'terminal', 'not a state', null, undefined);
    assert.equal(r.pass, true);
    assert.equal(r.action, '');
  }
  assert.equal(K.decide(ev('Alt', 'AltLeft'), 'odd view', null, { shortcuts: 'no' }, 'LeftAlt').pass, false, 'the talk key is swallowed even with no shortcuts');
});

test('lib/orb-keys.js is page-safe: marked, no require, no lookbehind, and it loads as a plain script', () => {
  const src = fs.readFileSync(ORB_KEYS, 'utf8');
  assert.equal(src.split(/\r?\n/, 1)[0], '// page-safe');
  assert.doesNotMatch(src, /\brequire\s*\(/);
  assert.doesNotMatch(src, /\(\?<[=!]/);
  const page = {};
  page.window = page;
  vm.runInNewContext(src, page, { filename: 'orb-keys.js' });
  assert.equal(typeof page.AidinalOrbKeys.decide, 'function');
  const r = page.AidinalOrbKeys.decide({ type: 'keydown', key: 'Alt', code: 'AltLeft' }, 'plain', null, raw(), 'LeftAlt');
  assert.equal(r.pass, false);
});

// ---------- the key helper for AutoHotkey v2 ----------

test('toAhk holds every ahk-owned chord, the timings, and the double slash for Windows Terminal', () => {
  const file = loaded();
  const text = S.toAhk(file);
  assert.match(text, /^#Requires AutoHotkey v2\.0$/m);
  const chords = file.shortcuts.filter(s => s.owner === 'ahk' && s.gesture.type === 'chord' && !s.gesture.twice);
  assert.ok(chords.length >= 3);
  for (const s of chords) {
    const [a, b] = s.gesture.keys.map(k => k.toLowerCase());
    assert.ok(text.includes(`"${a}${b}", "${s.action}"`) && text.includes(`"${b}${a}", "${s.action}"`), `${s.id} in both orders`);
    for (const k of [a, b]) assert.ok(text.includes(`$*${k}::Down("${k}")`) && text.includes(`$*${k} up::Up("${k}")`), `the ${k} key is watched`);
  }
  assert.ok(text.includes('"screenshot", "last-shot"'), 'two taps of the screenshot chord paste the last one');
  for (const [name, ms] of Object.entries({ FastMs: 70, HoldMs: 160, ComboQuietMs: 300, ShotWaitMs: 300, TapMs: 300, SettleMs: 250, QuietMs: 500 })) {
    assert.ok(text.includes(`${name} := ${ms}`), `${name} from the file`);
  }
  assert.match(text, /#HotIf WinActive\("ahk_exe WindowsTerminal\.exe"\)\r?\n~\/::SlashDown\(\)/);
  assert.equal((text.match(/\{/g) || []).length, (text.match(/\}/g) || []).length, 'the braces balance');
});

test('toAhk treats Aidinal windows as terminals: Ctrl+Insert goes to the orb, which copies or pastes by itself', () => {
  const text = S.toAhk(loaded());
  assert.match(text, /IsTerminal\(\) \{[\s\S]*?IsAidinal\(\)[\s\S]*?\}/);
  assert.match(text, /if IsAidinal\(\) \{\s*CtrlKey\("\{Insert\}"\)\s*return\s*\}/, 'no Ctrl+V after it, so nothing pastes twice');
  assert.match(text, /AidinalExe := A_Args\.Length \? A_Args\[1\] : ""/, 'which program is Aidinal comes in when it starts');
});

test('toAhk holds no user path, and a changed chord moves in the script', () => {
  const text = S.toAhk(loaded());
  assert.deepEqual(findProblems(text), []);
  assert.doesNotMatch(text, /[A-Za-z]:\\/);
  assert.doesNotMatch(text, /[\\/]Users[\\/]/i);
  const file = loaded({ screenshot: { gesture: { type: 'chord', keys: ['Q', 'W'] } } });
  const moved = S.toAhk(file);
  assert.ok(moved.includes('"qw", "screenshot"') && moved.includes('$*q::Down("q")'));
  assert.ok(!moved.includes('"zc", "screenshot"'));
  assert.deepEqual(byId(file, 'last-shot').gesture.keys, ['Q', 'W'], 'the second tap moves with its chord');
  assert.ok(moved.includes('"screenshot", "last-shot"'));
  const empty = S.toAhk({ timings: FORMAT_TIMINGS, shortcuts: [] });
  assert.match(empty, /#Requires AutoHotkey v2\.0/);
  assert.doesNotMatch(empty, /::Down\(/);
});

test('the key helper starts only when AutoHotkey v2 is there, it is turned on and Brady\'s own scripts are not running', () => {
  const ahk = path.join('X:', 'Tools', 'AutoHotkey', 'v2', 'AutoHotkey64.exe');
  assert.deepEqual(S.helperPlan({ ahk, runAhk: true, ownRunning: false }), { start: true, why: '' });
  const off = S.helperPlan({ ahk, runAhk: false, ownRunning: false });
  const missing = S.helperPlan({ ahk: '', runAhk: true, ownRunning: false });
  const own = S.helperPlan({ ahk, runAhk: true, ownRunning: true });
  for (const r of [off, missing, own]) {
    assert.equal(r.start, false);
    assert.match(r.why, SENTENCE);
    assert.equal(r.why.split('. ').length, 1, 'one sentence');
  }
  assert.match(missing.why, /AutoHotkey v2 is not installed/);
  assert.match(own.why, /own AutoHotkey scripts are running/);
  assert.match(off.why, /off in settings/);
  assert.equal(new Set([off.why, missing.why, own.why]).size, 3);
});

test('ownScriptsRunning sees Brady\'s setup/pc scripts in AutoHotkey, and not Aidinal\'s own helper', () => {
  const ahk = cmd => ({ name: 'AutoHotkey64.exe', cmd });
  assert.equal(S.ownScriptsRunning([ahk('"X:\\Tools\\AutoHotkey64.exe" "D:\\code\\aidinal\\setup\\pc\\shortcuts.ahk"')]), true);
  assert.equal(S.ownScriptsRunning([ahk('AutoHotkey64.exe D:\\code\\aidinal\\setup\\pc\\dictation-repaste.ahk')]), true);
  assert.equal(S.ownScriptsRunning([ahk('AutoHotkey64.exe D:\\data\\generated\\aidinal.ahk D:\\app\\electron.exe')]), false);
  assert.equal(S.ownScriptsRunning([{ name: 'notepad.exe', cmd: 'notepad.exe D:\\code\\setup\\pc\\shortcuts.ahk' }]), false);
  assert.equal(S.ownScriptsRunning(null), false);
  assert.equal(S.ownScriptsRunning([null, 3, {}]), false);
});

test('findAhk looks where AutoHotkey v2 installs, the same way on every processor, and parseProcesses reads PowerShell\'s list', () => {
  const programs = path.join('X:', 'Programs');
  const local = path.join('X:', 'Local');
  const at = (...p) => path.join(...p);
  const want64 = at(programs, 'AutoHotkey', 'v2', 'AutoHotkey64.exe');
  assert.equal(S.findAhk({ env: { ProgramFiles: programs }, exists: f => f === want64 }), want64);
  const want32 = at(programs, 'AutoHotkey', 'v2', 'AutoHotkey32.exe');
  assert.equal(S.findAhk({ env: { ProgramFiles: programs }, exists: f => f === want32 }), want32);
  const user = at(local, 'Programs', 'AutoHotkey', 'v2', 'AutoHotkey64.exe');
  assert.equal(S.findAhk({ env: { LOCALAPPDATA: local }, exists: f => f === user }), user);
  assert.equal(S.findAhk({ env: { ProgramFiles: programs }, exists: () => false }), '');
  assert.equal(S.findAhk({ env: {}, exists: () => true }), '');
  const one = JSON.stringify({ ProcessId: 7, Name: 'AutoHotkey64.exe', CommandLine: 'AutoHotkey64.exe a.ahk' });
  assert.deepEqual(S.parseProcesses(one), [{ pid: 7, name: 'AutoHotkey64.exe', cmd: 'AutoHotkey64.exe a.ahk' }]);
  assert.equal(S.parseProcesses(`[${one},${one}]`).length, 2);
  assert.deepEqual(S.parseProcesses(''), []);
  assert.deepEqual(S.parseProcesses('not json'), []);
});
