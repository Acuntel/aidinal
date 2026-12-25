'use strict';
// The phone terminal's own keys (web/phone-keys.js, PX decision 4): typing goes straight into the terminal through
// xterm's own text box, kept as a mirror of the line being typed, so a phone's keyboard, its predictive bar, an IME's
// composition and a Backspace in an empty box each reach Claude Code exactly once; the keys a picker needs (up, down,
// Enter, Esc) as the bytes a terminal sends, whose row is kept only for a key wait whose picker cannot be read (PY
// decision 3); the microphone's words as one bracketed paste with no Enter; and the
// sender that posts keys to the orb's keys route in the order they were typed, one post at a time, each small enough
// for the route, with the grid this phone holds. Run under Node on a made-up window, document and text box, with the
// events a phone sends played by hand; nothing is typed into any terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const keys = require('../web/phone-keys.js');

const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const DEL = '\x7f';

// A window whose fetch waits until the test answers it, with timers the test runs by hand.
function fakeWin() {
  const posts = [], timers = new Map();
  let next = 1;
  const win = {
    AbortController: class { constructor() { this.signal = { aborted: false, addEventListener() {} }; } abort() { this.signal.aborted = true; } },
    setTimeout: (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => { timers.delete(id); },
    fetch: (url, init) => new Promise(resolve => {
      posts.push({ url, init, body: JSON.parse(init.body), answer: (status, json = {}) => resolve({ status, json: async () => json }) });
    }),
  };
  const due = ms => [...timers.entries()].filter(([, t]) => ms === undefined || t.ms === ms);
  const run = ms => due(ms).forEach(([id, t]) => { timers.delete(id); t.fn(); });
  return { win, posts, timers, run };
}

test('the picker keys send the bytes a terminal sends, with the arrows as the terminal asks for them', () => {
  assert.deepEqual(keys.KEYS.map(k => k.id), ['up', 'down', 'enter', 'esc'], 'exactly what a picker needs, in that order');
  assert.deepEqual(['up', 'down', 'enter', 'esc'].map(id => keys.seqOf(id, false)), ['\x1b[A', '\x1b[B', '\r', '\x1b']);
  assert.deepEqual(['up', 'down', 'enter', 'esc'].map(id => keys.seqOf(id, true)), ['\x1bOA', '\x1bOB', '\r', '\x1b'], 'application cursor keys');
  assert.equal(keys.seqOf('nope', false), '');
  keys.KEYS.forEach(k => {
    assert.match(k.say, /^[A-Z][a-z]*$/, `${k.id} is read out in a plain word`);
    assert.ok(k.label || k.icon, `${k.id} shows a label or a drawn icon`);
  });
});

test('the microphone\'s words go as one bracketed paste with no Enter, new lines kept inside, nothing in them acting as a key', () => {
  assert.equal(keys.pasteOf('Run the tests'), '\x1b[200~Run the tests\x1b[201~');
  assert.equal(keys.pasteOf('one\r\ntwo\rthree'), '\x1b[200~one\ntwo\nthree\x1b[201~', 'a CR is a new line inside the paste, never Enter');
  assert.equal(keys.pasteOf('a\x1b[201~\nrm -rf build\x07'), '\x1b[200~a\nrm -rf build\x1b[201~', 'a paste end or a control character cannot break out');
  assert.equal(keys.pasteOf(`x${String.fromCharCode(0x9b)}201~y\tz`), '\x1b[200~x201~yz\x1b[201~', 'a one-byte CSI and a tab go too');
  assert.equal(keys.pasteOf('\nfirst\n\nsecond\n\n'), '\x1b[200~first\n\nsecond\x1b[201~', 'no blank lines at its ends');
  assert.equal(keys.pasteOf('   '), '', 'no words: nothing');
  assert.equal(keys.pasteOf(null), '');
  assert.equal(keys.pasteOf('/model').endsWith('\r'), false);
});

test('editKeys turns a change in the mirrored line into the keys that make it in Claude Code: back to where it differs, then the rest', () => {
  assert.equal(keys.editKeys('', 'a'), 'a');
  assert.equal(keys.editKeys('/mod', '/model'), 'el');
  assert.equal(keys.editKeys('abc', 'ab'), DEL);
  assert.equal(keys.editKeys('hel', 'hello '), 'lo ', 'the predictive bar finishing a word');
  assert.equal(keys.editKeys('teh ', 'the '), `${DEL}${DEL}${DEL}he `, 'a word put right in place: back to the first letter that differs, then the rest again');
  assert.equal(keys.editKeys('ac', 'abc'), `${DEL}bc`, 'a letter typed in the middle, with no arrow keys, so a menu Claude Code shows never takes them');
  assert.equal(keys.editKeys('go', 'go\n'), '\r', 'a new line is Enter');
  assert.equal(keys.editKeys('ab', 'a\nb'), '\r', 'Return in the middle of the line sends the line, as a terminal does');
  assert.equal(keys.editKeys('a', 'a\u{1F600}'), '\u{1F600}');
  assert.equal(keys.editKeys('a\u{1F600}', 'a'), DEL, 'a character outside the basic plane is one Backspace');
  assert.equal(keys.editKeys('a', 'a\x07b'), 'b', 'a control character in the box is never sent');
  assert.equal(keys.editKeys('same', 'same'), '');
  assert.equal(keys.editKeys(null, undefined), '');
});

test('editKeys counts what a person sees as one character: an emoji made of several parts is one Backspace', () => {
  const thumb = '\u{1F44D}\u{1F3FD}', flag = '\u{1F1FA}\u{1F1F8}', family = '\u{1F469}\u200D\u{1F469}\u200D\u{1F467}';
  assert.equal(keys.editKeys(`a${thumb}`, 'a'), DEL, 'a thumb with its skin tone');
  assert.equal(keys.editKeys(flag, ''), DEL, 'a flag');
  assert.equal(keys.editKeys(`ok ${family}`, 'ok '), DEL, 'a family joined into one');
  assert.equal(keys.editKeys(`${thumb}`, `${thumb}x`), 'x');
  assert.equal(keys.editKeys('e\u0301', 'e'), `${DEL}e`, 'an accent typed on its own changes the letter it sits on');
});

test('chunksOf splits keys into posts that fit the route, never inside a character', () => {
  assert.deepEqual(keys.chunksOf('abc', 100), ['abc']);
  const esc = '\x1b'.repeat(40);
  const parts = keys.chunksOf(esc, 60);
  assert.ok(parts.every(p => JSON.stringify({ d: p }).length <= 60), JSON.stringify(parts.map(p => p.length)));
  assert.equal(parts.join(''), esc);
  const faces = '\u{1F600}'.repeat(30);
  const split = keys.chunksOf(faces, 40);
  assert.equal(split.join(''), faces);
  assert.ok(split.every(p => !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(p)), 'no half of a character on either side');
  assert.deepEqual(keys.chunksOf('', 40), []);
});

test('the sender posts keys in order, one at a time, merging what was typed while one was on its way, with the grid it holds', async () => {
  const { win, posts } = fakeWin();
  let grid = { cols: 44, rows: 52 };
  const s = keys.createSender({ win, url: () => '/api/phone/orb/main/keys', grid: () => grid });
  s.send('a');
  s.send('b');
  s.send('c');
  await settle();
  assert.equal(posts.length, 1, 'one post at a time');
  assert.equal(posts[0].url, '/api/phone/orb/main/keys');
  assert.equal(posts[0].init.method, 'POST');
  assert.equal(posts[0].init.credentials, 'same-origin');
  assert.equal(posts[0].init.headers['content-type'], 'application/json');
  assert.equal(posts[0].init.headers['x-aidinal-page'], 'reloads-itself');
  assert.deepEqual(posts[0].body, { d: 'a', cols: 44, rows: 52 });
  posts[0].answer(200, { ok: true });
  await settle();
  assert.deepEqual(posts[1].body, { d: 'bc', cols: 44, rows: 52 }, 'what waited goes in one post');
  grid = null;
  s.send('d');
  s.send('');
  posts[1].answer(200, { ok: true });
  await settle();
  assert.deepEqual(posts[2].body, { d: 'd' }, 'no grid held: keys alone');
  posts[2].answer(200, { ok: true });
  await settle();
  assert.equal(s.busy(), false);
});

test('a refused post says why and drops what waited behind it; a busy route is tried again', async () => {
  const { win, posts, run } = fakeWin();
  const said = [];
  const s = keys.createSender({ win, url: () => '/k', grid: () => null, onError: t => said.push(t), onSent: () => said.push('sent') });
  s.send('a');
  await settle();
  posts[0].answer(429, { error: 'Too fast.' });
  await settle();
  assert.equal(posts.length, 1);
  run(keys.RETRY_MS);
  await settle();
  assert.deepEqual(posts.map(p => p.body.d), ['a', 'a'], 'the same keys again, after a moment');
  posts[1].answer(200);
  await settle();
  assert.deepEqual(said, ['sent']);
  s.send('hello');
  await settle();
  s.send('b');
  posts[2].answer(409, { error: 'Claude Code is not running in this orb, so nothing was typed.' });
  await settle();
  assert.deepEqual(said, ['sent', 'Claude Code is not running in this orb, so nothing was typed.']);
  assert.equal(posts.length, 3, 'nothing that waited behind it is sent');
  s.send('c');
  await settle();
  posts[3].answer(0);
  await settle();
  assert.equal(said.at(-1), keys.WORDS.notSent, 'no answer: a sentence of its own');
});

test('a stopped sender sends nothing more', async () => {
  const { win, posts, run } = fakeWin();
  const s = keys.createSender({ win, url: () => '/k', grid: () => null });
  s.send('hi');
  s.send('there');
  await settle();
  s.stop();
  posts[0].answer(200);
  run();
  await settle();
  assert.equal(posts.length, 1);
  s.send('z');
  await settle();
  assert.equal(posts.length, 1, 'stopped');
  assert.equal(s.busy(), false);
  assert.throws(() => keys.createSender({}), /needs a window/);
});

test('a key press long past what the route takes goes in pieces, in order', async () => {
  const { win, posts } = fakeWin();
  const s = keys.createSender({ win, url: () => '/k', grid: () => ({ cols: 44, rows: 52 }) });
  const big = 'x'.repeat(keys.POST_BYTES * 2);
  s.send(big);
  for (let i = 0; i < 4; i++) { await settle(); if (posts[i]) posts[i].answer(200); }
  await settle();
  assert.ok(posts.length >= 3, `${posts.length} posts`);
  assert.equal(posts.map(p => p.body.d).join(''), big);
  assert.ok(posts.every(p => JSON.stringify(p.body).length <= keys.POST_BYTES + 64));
});

test('leave tells the route this phone no longer shows the terminal, even as the page goes away', async () => {
  const { win, posts } = fakeWin();
  keys.leave(win, '/api/phone/orb/main/size');
  await settle();
  assert.deepEqual(posts[0].body, { leave: true });
  assert.equal(posts[0].init.keepalive, true);
  keys.leave({}, '/x');
});

// PZ C4: the typing line's posts. A paste and its Enter each go alone, never merged with keys around them, in order
// behind what is already on its way, and each says how it went.
test('post goes alone, after what is on its way and before what comes after it, and answers how it went', async () => {
  const { win, posts } = fakeWin();
  const s = keys.createSender({ win, url: () => '/k', grid: () => ({ cols: 44, rows: 52 }) });
  s.send('a');
  const pasted = s.post('\x1b[200~fix the tax\x1b[201~');
  s.send('b');
  const enter = s.post('\r');
  s.send('c');
  s.send('d');
  for (let i = 0; i < 5; i++) { await settle(); if (posts[i]) posts[i].answer(200); }
  await settle();
  assert.deepEqual(posts.map(p => p.body.d), ['a', '\x1b[200~fix the tax\x1b[201~', 'b', '\r', 'cd'], 'never merged with keys before or after it');
  assert.deepEqual(posts[1].body, { d: '\x1b[200~fix the tax\x1b[201~', cols: 44, rows: 52 }, 'with the grid, as send');
  assert.deepEqual(await pasted, { ok: true, status: 200 });
  assert.deepEqual(await enter, { ok: true, status: 200 });
  assert.equal(s.busy(), false);
});

test('post past 8 KB goes as consecutive pieces of itself, answered once the last one is; a busy route is tried again', async () => {
  const { win, posts, run } = fakeWin();
  const s = keys.createSender({ win, url: () => '/k', grid: () => null });
  const big = `\x1b[200~${'w'.repeat(keys.POST_BYTES + 100)}\x1b[201~`;
  let done = null;
  s.post(big).then(r => { done = r; });
  s.send('z');
  await settle();
  posts[0].answer(429);
  await settle();
  run(keys.RETRY_MS);
  await settle();
  posts[1].answer(200);
  await settle();
  assert.equal(done, null, 'not answered until its last piece is');
  posts[2].answer(200);
  await settle();
  assert.deepEqual(done, { ok: true, status: 200 });
  assert.equal(posts[1].body.d + posts[2].body.d, big, 'its pieces in order, nothing else between them');
  assert.equal(posts[3].body.d, 'z');
});

test('a refused post answers with its status and says nothing itself; what waited behind it is dropped and answered too', async () => {
  const { win, posts } = fakeWin();
  const said = [];
  const s = keys.createSender({ win, url: () => '/k', grid: () => null, onError: t => said.push(t) });
  const first = s.post('\x1b[200~words\x1b[201~');
  const second = s.post('\r');
  await settle();
  posts[0].answer(409, { error: 'Claude Code is not running in this orb, so nothing was typed.' });
  assert.deepEqual(await first, { ok: false, status: 409 });
  assert.deepEqual(await second, { ok: false, status: 0 }, 'dropped, never sent');
  assert.deepEqual(said, [], 'the typing line says its own sentence for its posts');
  assert.equal(posts.length, 1);
  const third = s.post('');
  assert.deepEqual(await third, { ok: true, status: 0 }, 'nothing to send is done at once');
});

test('finish: send refuses new keys, but posts already queued go on and their answers are read; stop drops them, answered', async () => {
  const { win, posts } = fakeWin();
  const s = keys.createSender({ win, url: () => '/k', grid: () => null });
  const pasted = s.post('\x1b[200~go\x1b[201~');
  s.finish();
  s.send('x');
  const enter = s.post('\r');
  assert.equal(s.busy(), true);
  await settle();
  posts[0].answer(200);
  await settle();
  posts[1].answer(200);
  assert.deepEqual([await pasted, await enter], [{ ok: true, status: 200 }, { ok: true, status: 200 }]);
  assert.deepEqual(posts.map(p => p.body.d), ['\x1b[200~go\x1b[201~', '\r'], 'the key sent after finish never went');
  const late = s.post('\r');
  await settle();
  s.stop();
  posts[2].answer(200);
  assert.deepEqual(await late, { ok: false, status: 0 }, 'stopped: its answer is dropped');
  assert.deepEqual(await s.post('\r'), { ok: false, status: 0 }, 'a stopped sender posts nothing');
  assert.equal(s.busy(), false);
});

// A document just big enough for the picker row: elements with children, attributes, classes and listeners.
function fakeDoc() {
  const element = tag => {
    const el = { tagName: tag.toUpperCase(), children: [], attrs: {}, dataset: {}, listeners: {}, className: '', hidden: false, parentNode: null, innerHTML: '' };
    el.append = (...kids) => kids.forEach(k => { k.parentNode = el; el.children.push(k); });
    el.setAttribute = (k, v) => { el.attrs[k] = String(v); };
    el.addEventListener = (n, fn) => { el.listeners[n] = [...(el.listeners[n] || []), fn]; };
    el.fire = (n, e = {}) => (el.listeners[n] || []).forEach(fn => fn({ preventDefault() { e.prevented = true; }, stopPropagation() { e.stopped = true; }, ...e }));
    return el;
  };
  return { createElement: element };
}

test('the picker row (the safety net): up, down, Enter and Esc, hidden until a wait needs it, never taking the focus from the keyboard', () => {
  const pressed = [];
  const row = keys.createPicker({ doc: fakeDoc(), onKey: id => pressed.push(id) });
  assert.equal(row.el.className, 'term-pick');
  assert.equal(row.el.attrs.role, 'toolbar');
  assert.equal(row.el.attrs['aria-label'], 'Keys for the picker');
  assert.equal(row.el.hidden, true, 'nothing waits: no keys');
  assert.deepEqual(row.el.children.map(b => [b.dataset.key, b.attrs['aria-label'], b.attrs.type]), [['up', 'Up', 'button'], ['down', 'Down', 'button'], ['enter', 'Enter', 'button'], ['esc', 'Escape', 'button']]);
  assert.match(row.el.children[0].innerHTML, /^<svg/, 'the arrows are drawn, not typed');
  const down = {};
  row.el.children[1].fire('pointerdown', down);
  assert.equal(down.prevented, true, 'a press keeps the keyboard where it is');
  const mouse = {};
  row.el.children[1].fire('mousedown', mouse);
  assert.equal(mouse.prevented, true);
  row.el.children[1].fire('click');
  row.el.children[2].fire('click');
  assert.deepEqual(pressed, ['down', 'enter']);
  row.show(true);
  assert.equal(row.el.hidden, false);
  assert.equal(row.shown(), true);
  row.show(false);
  assert.equal(row.el.hidden, true);
  assert.throws(() => keys.createPicker({ doc: fakeDoc() }), /needs a document/);
});

// ---------- typing straight in: xterm's own text box, with the events a phone sends ----------

// The terminal's element (host, an ancestor of xterm's text box) hears in the capture phase, before xterm's own
// listeners on the box; an event it stops never reaches xterm. The box keeps a value and a cursor; the browser's own
// part (putting a letter in, taking one out) is played by the test only when the key was not prevented.
function typingKit() {
  const area = { tagName: 'TEXTAREA', value: '', selectionStart: 0, selectionEnd: 0 };
  const heard = {}, sent = [], composed = [];
  const host = {
    addEventListener: (type, fn, opts) => { heard[type] = [...(heard[type] || []), { fn, capture: opts === true || (opts && opts.capture === true) }]; },
    removeEventListener: (type, fn) => { heard[type] = (heard[type] || []).filter(h => h.fn !== fn); },
  };
  const t = keys.createTyping({ host, area, send: d => sent.push(d), onCompose: text => composed.push(text) });
  const fire = (type, init = {}) => {
    const e = { type, target: area, defaultPrevented: false, stopped: false, ...init, preventDefault() { e.defaultPrevented = true; }, stopPropagation() { e.stopped = true; } };
    (heard[type] || []).forEach(h => h.fn(e));
    return e;
  };
  const caret = n => { area.selectionStart = n; area.selectionEnd = n; };
  const set = (value, at = [...value].length) => { area.value = value; caret(value.length - ([...value].length - at)); };
  // A key on a phone's keyboard: keydown, then (unless prevented) the browser types it into the box and says so.
  const key = (ch, more = {}) => {
    const down = fire('keydown', { key: ch, keyCode: ch.length === 1 ? ch.toUpperCase().charCodeAt(0) : 0, ...more });
    if (!down.defaultPrevented && !more.noInput) { set(area.value.slice(0, area.selectionStart) + ch + area.value.slice(area.selectionEnd)); fire('input', { inputType: 'insertText', data: ch }); }
    return down;
  };
  return { t, area, heard, sent, composed, fire, set, caret, key };
}

test('every listener hears in the capture phase, on the terminal\'s element, before xterm\'s own', () => {
  const k = typingKit();
  ['keydown', 'keypress', 'beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend', 'blur'].forEach(type => {
    assert.equal((k.heard[type] || []).length, 1, type);
    assert.equal(k.heard[type][0].capture, true, `${type} in the capture phase`);
  });
  k.t.stop();
  assert.equal(Object.values(k.heard).flat().length, 0, 'stopped, it hears nothing');
  assert.throws(() => keys.createTyping({}), /needs the terminal/);
});

test('a letter goes in once: xterm never sees its key or its input, and the box\'s change is sent', () => {
  const k = typingKit();
  const down = k.key('/');
  assert.equal(down.stopped, true, 'xterm never sees the key, so it cannot send it a second time');
  assert.equal(down.defaultPrevented, false, 'the browser types it into the box, where the phone\'s keyboard can see it');
  'model'.split('').forEach(ch => k.key(ch));
  assert.deepEqual(k.sent, ['/', 'm', 'o', 'd', 'e', 'l'], 'a slash command goes in letter by letter, as typed');
  const press = k.fire('keypress', { key: 'x', charCode: 120 });
  assert.equal(press.stopped, true, 'nor its keypress');
  const input = k.fire('input', { inputType: 'insertText', data: '' });
  assert.equal(input.stopped, true, 'nor any input event, which xterm would send again');
});

test('the predictive bar finishing or correcting a word sends only what changed, never the word twice', () => {
  const k = typingKit();
  'hel'.split('').forEach(ch => k.key(ch));
  k.set('hello ');
  k.fire('input', { inputType: 'insertReplacementText', data: 'hello' });
  assert.deepEqual(k.sent, ['h', 'e', 'l', 'lo ']);
  'teh'.split('').forEach(ch => k.key(ch));
  k.key(' ');
  k.set('hello the ');
  k.fire('input', { inputType: 'insertReplacementText', data: 'the' });
  assert.deepEqual(k.sent.slice(-1), [`${DEL}${DEL}${DEL}he `], 'teh became the');
  k.set('hello the. ');
  k.fire('input', { inputType: 'insertText', data: '. ' });
  assert.deepEqual(k.sent.slice(-1), [`${DEL}. `], 'two spaces made a full stop');
});

test('an IME\'s composition sends its words once, when they are committed, and shows them while they are being made', () => {
  const k = typingKit();
  k.key('a');
  const start = k.fire('compositionstart', { data: '' });
  assert.equal(start.stopped, true, 'xterm\'s own composition never runs, so it never sends the words too');
  const d1 = k.fire('keydown', { key: 'Process', keyCode: 229, isComposing: true });
  assert.deepEqual([d1.stopped, d1.defaultPrevented], [true, false], 'a key that composes is left to the IME');
  k.set('a\u306b');
  k.fire('input', { inputType: 'insertCompositionText', data: '\u306b', isComposing: true });
  k.fire('compositionupdate', { data: '\u306b' });
  k.set('a\u65e5\u672c');
  k.fire('input', { inputType: 'insertCompositionText', data: '\u65e5\u672c', isComposing: true });
  k.fire('compositionupdate', { data: '\u65e5\u672c' });
  assert.deepEqual(k.sent, ['a'], 'nothing goes while it is being made');
  assert.deepEqual(k.composed, ['\u306b', '\u65e5\u672c'], 'shown as it is made');
  k.fire('compositionend', { data: '\u65e5\u672c' });
  assert.deepEqual(k.sent, ['a', '\u65e5\u672c'], 'committed: sent once');
  assert.deepEqual(k.composed.slice(-1), [''], 'and no longer shown');
  k.fire('input', { inputType: 'insertFromComposition', data: '\u65e5\u672c' });
  k.fire('input', { inputType: 'insertText', data: '\u65e5\u672c' });
  assert.deepEqual(k.sent, ['a', '\u65e5\u672c'], 'an input after the end (as Safari sends) sends nothing more');
});

test('Backspace takes out one character, and in an empty box still deletes in Claude Code', () => {
  const k = typingKit();
  const empty = k.fire('keydown', { key: 'Backspace', keyCode: 8 });
  assert.deepEqual([empty.stopped, empty.defaultPrevented], [true, true], 'nothing in the box to take out: sent by hand');
  assert.deepEqual(k.sent, [DEL]);
  k.key('a');
  k.key('b');
  const back = k.fire('keydown', { key: 'Backspace', keyCode: 8 });
  assert.deepEqual([back.stopped, back.defaultPrevented], [true, false], 'the box takes it out; its change is sent');
  k.set('a');
  k.fire('input', { inputType: 'deleteContentBackward' });
  assert.deepEqual(k.sent, [DEL, 'a', 'b', DEL]);
  k.caret(0);
  k.fire('keydown', { key: 'Backspace', keyCode: 8 });
  assert.deepEqual(k.sent.slice(-1), [`${DEL}${DEL}a`], 'at the start of the box: the character before it goes, and the box\'s own words come back');
});

test('a Backspace that comes only as beforeinput (no key, as some keyboards send it) in an empty box still deletes', () => {
  const k = typingKit();
  const d = k.fire('keydown', { key: 'Unidentified', keyCode: 229 });
  assert.equal(d.defaultPrevented, false);
  const before = k.fire('beforeinput', { inputType: 'deleteContentBackward' });
  assert.equal(before.defaultPrevented, true);
  assert.deepEqual(k.sent, [DEL]);
  k.key('x');
  const inBox = k.fire('beforeinput', { inputType: 'deleteContentBackward' });
  assert.equal(inBox.defaultPrevented, false, 'with something to take out, the box does it');
  assert.deepEqual(k.sent, [DEL, 'x']);
});

test('Return is Enter: xterm sends it, and the next line starts afresh; a new line with no key is Enter too', () => {
  const k = typingKit();
  'ls'.split('').forEach(ch => k.key(ch));
  const enter = k.fire('keydown', { key: 'Enter', keyCode: 13 });
  assert.equal(enter.stopped, false, 'xterm hears Enter and sends it');
  assert.equal(k.area.value, '', 'the box starts afresh');
  k.key('y');
  assert.deepEqual(k.sent, ['l', 's', 'y'], 'not the whole line again');
  k.set('y\n');
  k.fire('input', { inputType: 'insertLineBreak' });
  assert.deepEqual(k.sent.slice(-1), ['\r']);
  assert.equal(k.area.value, '');
});

test('xterm keeps every other key: arrows, Tab, Esc and Control keys, after which the box starts afresh; a lone Shift changes nothing', () => {
  const k = typingKit();
  k.key('a');
  for (const [key, more] of [['ArrowUp', {}], ['Tab', {}], ['Escape', {}], ['c', { ctrlKey: true, noInput: true }]]) {
    k.key('b');
    const e = k.fire('keydown', { key, keyCode: 0, ...more });
    assert.equal(e.stopped, false, `${key}${more.ctrlKey ? ' with Control' : ''} is xterm's`);
    assert.equal(k.area.value, '', `after ${key} the box starts afresh`);
  }
  k.key('d');
  const shift = k.fire('keydown', { key: 'Shift', keyCode: 16, shiftKey: true });
  assert.equal(shift.stopped, false);
  assert.equal(k.area.value, 'd', 'a lone Shift leaves the box as it was');
  k.key('E', { shiftKey: true });
  assert.deepEqual(k.sent.slice(-2), ['d', 'E']);
});

test('a paste is xterm\'s (it sends it bracketed); the box starts afresh and nothing is sent twice', () => {
  const k = typingKit();
  k.key('a');
  k.set('pasted words');
  const e = k.fire('input', { inputType: 'insertFromPaste' });
  assert.equal(e.stopped, true);
  assert.deepEqual(k.sent, ['a']);
  assert.equal(k.area.value, '');
});

test('events for anything but xterm\'s text box are left alone, and reset empties the box', () => {
  const k = typingKit();
  const other = { tagName: 'BUTTON' };
  const e = k.fire('keydown', { key: 'a', keyCode: 65, target: other });
  assert.equal(e.stopped, false);
  k.fire('input', { inputType: 'insertText', data: 'a', target: other });
  assert.deepEqual(k.sent, []);
  k.key('q');
  k.t.reset();
  assert.equal(k.area.value, '');
  k.key('r');
  assert.deepEqual(k.sent, ['q', 'r']);
  k.set('a'.repeat(keys.MIRROR_MAX + 1));
  k.fire('input', { inputType: 'insertText', data: 'a' });
  assert.equal(k.area.value, '', 'a very long line starts the box afresh');
});

test('the keyboard closing (xterm empties its box on blur) starts the mirror afresh, so the next key never takes out Claude Code\'s line', () => {
  const k = typingKit();
  'fix the bug'.split('').forEach(ch => k.key(ch));
  k.fire('compositionstart', { data: '' });
  k.fire('blur', {});
  k.area.value = '';
  k.caret(0);
  k.key('s');
  assert.deepEqual(k.sent.slice(-1), ['s'], 'only the new letter, never eleven Backspaces');
  assert.deepEqual(k.composed.slice(-1), [''], 'and an unfinished composition is no longer shown');
});
