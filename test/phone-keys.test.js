'use strict';
// The phone terminal's own keys (web/phone-keys.js, PT decision 3): the key bar (Esc, Tab, Shift+Tab, the four arrows,
// Ctrl+C, Enter) as the bytes a terminal sends, the one-line box whose Enter sends its words as one bracketed paste and
// then Enter, and the sender that posts keys to the orb's keys route in the order they were pressed, one post at a
// time, each small enough for the route, with the grid this phone holds. Run under Node on a made-up window and
// document; nothing is typed into any terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const keys = require('../web/phone-keys.js');

const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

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

test('the key bar sends the bytes a terminal sends, with the arrows as the terminal asks for them', () => {
  assert.deepEqual(keys.KEYS.map(k => k.id), ['esc', 'tab', 'backtab', 'up', 'down', 'left', 'right', 'ctrlc', 'enter']);
  const seq = id => keys.seqOf(id, false);
  assert.deepEqual(['esc', 'tab', 'backtab', 'up', 'down', 'left', 'right', 'ctrlc', 'enter'].map(seq),
    ['\x1b', '\t', '\x1b[Z', '\x1b[A', '\x1b[B', '\x1b[D', '\x1b[C', '\x03', '\r']);
  assert.deepEqual(['up', 'down', 'left', 'right'].map(id => keys.seqOf(id, true)), ['\x1bOA', '\x1bOB', '\x1bOD', '\x1bOC'], 'application cursor keys');
  assert.equal(keys.seqOf('nope', false), '');
  keys.KEYS.forEach(k => {
    assert.match(k.say, /^[A-Z][a-z]*(?: [A-Z][a-z]*)?$/, `${k.id} is read out in plain words`);
    assert.ok(k.label || k.icon, `${k.id} shows a label or a drawn icon`);
  });
});

test('a line goes as one bracketed paste, then Enter a moment later, so a slash command runs; an empty line is Enter alone', () => {
  assert.deepEqual(keys.lineOf('/model'), [{ data: '\x1b[200~/model\x1b[201~' }, { wait: keys.ENTER_AFTER_MS }, { data: '\r' }]);
  assert.deepEqual(keys.lineOf('   '), [{ data: '\r' }]);
  assert.deepEqual(keys.lineOf(''), [{ data: '\r' }]);
  assert.deepEqual(keys.lineOf('a\x1b[201~b\x07'), [{ data: '\x1b[200~ab\x1b[201~' }, { wait: keys.ENTER_AFTER_MS }, { data: '\r' }],
    'a paste end or a control character typed in the box cannot break out of the paste');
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
  posts[1].answer(200, { ok: true });
  await settle();
  assert.deepEqual(posts[2].body, { d: 'd' }, 'no grid held: keys alone');
  posts[2].answer(200, { ok: true });
  await settle();
  assert.equal(s.busy(), false);
});

test('a line waits for its paste before Enter, and says whether it went', async () => {
  const { win, posts, run } = fakeWin();
  const s = keys.createSender({ win, url: () => '/k', grid: () => null });
  const went = s.line('/compact');
  s.send('x');
  await settle();
  assert.deepEqual(posts.map(p => p.body.d), ['\x1b[200~/compact\x1b[201~']);
  posts[0].answer(200);
  await settle();
  assert.equal(posts.length, 1, 'Enter waits a moment after the paste');
  run(keys.ENTER_AFTER_MS);
  await settle();
  assert.deepEqual(posts.map(p => p.body.d), ['\x1b[200~/compact\x1b[201~', '\r'], 'keys typed after the line wait for its Enter');
  posts[1].answer(200);
  assert.equal(await went, true);
  await settle();
  assert.equal(posts[2].body.d, 'x');
  posts[2].answer(200);
});

test('a refused post says why, drops what waited behind it and leaves the line to be sent again; a busy route is tried again', async () => {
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
  const went = s.line('hello');
  s.send('b');
  await settle();
  posts[2].answer(409, { error: 'Claude Code is not running in this orb, so nothing was typed.' });
  assert.equal(await went, false);
  await settle();
  assert.deepEqual(said, ['sent', 'Claude Code is not running in this orb, so nothing was typed.']);
  assert.equal(posts.length, 3, 'nothing that waited behind it is sent');
  s.send('c');
  await settle();
  posts[3].answer(0);
  await settle();
  assert.equal(said.at(-1), keys.WORDS.notSent, 'no answer: a sentence of its own');
});

test('a post that never answers gives up, and a stopped sender sends nothing more', async () => {
  const { win, posts, run } = fakeWin();
  const said = [];
  const s = keys.createSender({ win, url: () => '/k', grid: () => null, onError: t => said.push(t) });
  const went = s.line('hi');
  await settle();
  s.stop();
  posts[0].answer(200);
  assert.equal(await went, false);
  run();
  await settle();
  assert.equal(posts.length, 1);
  s.send('z');
  await settle();
  assert.equal(posts.length, 1, 'stopped');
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

// A document just big enough for the pad: elements with children, attributes and listeners.
function fakeDoc() {
  const element = tag => {
    const el = { tagName: tag.toUpperCase(), children: [], attrs: {}, dataset: {}, listeners: {}, value: '', className: '', parentNode: null, innerHTML: '' };
    el.append = (...kids) => kids.forEach(k => { k.parentNode = el; el.children.push(k); });
    el.setAttribute = (k, v) => { el.attrs[k] = String(v); };
    el.addEventListener = (n, fn) => { el.listeners[n] = [...(el.listeners[n] || []), fn]; };
    el.fire = (n, e = {}) => (el.listeners[n] || []).forEach(fn => fn({ preventDefault() { e.prevented = true; }, stopPropagation() { e.stopped = true; }, ...e }));
    el.focus = () => { el.focused = true; };
    return el;
  };
  return { createElement: element };
}

test('the pad: a key bar that never takes the focus from the keyboard, and a box that sends its line and keeps it if it did not go', async () => {
  const doc = fakeDoc();
  const pressed = [], lines = [];
  let answer = true;
  const pad = keys.createPad({ doc, onKey: id => pressed.push(id), onLine: words => { lines.push(words); return Promise.resolve(answer); } });
  const [bar, form] = pad.el.children;
  assert.equal(pad.el.className, 'term-pad');
  assert.equal(bar.attrs.role, 'toolbar');
  assert.equal(bar.attrs['aria-label'], 'Keys for the terminal');
  assert.equal(bar.children.length, keys.KEYS.length);
  const up = bar.children[3];
  assert.equal(up.attrs['aria-label'], 'Up');
  assert.match(up.innerHTML, /^<svg/, 'the arrows are drawn, not typed');
  const down = {};
  up.fire('pointerdown', down);
  assert.equal(down.prevented, true, 'a press keeps the keyboard where it is');
  up.fire('click');
  assert.deepEqual(pressed, ['up']);
  const input = pad.input;
  ['autocorrect', 'autocapitalize'].forEach(k => assert.equal(input.attrs[k], 'off', k));
  assert.equal(input.attrs.spellcheck, 'false');
  assert.equal(input.attrs.autocomplete, 'off');
  assert.equal(input.attrs.enterkeyhint, 'enter', 'Return makes a new line on a phone; the send button sends (TB decision 2)');
  input.value = '/model';
  const sent = {};
  form.fire('submit', sent);
  assert.deepEqual([sent.prevented, sent.stopped], [true, true], 'the page around it never takes the submit (it would close the keyboard)');
  assert.deepEqual(lines, ['/model']);
  assert.equal(input.value, '', 'the box clears at once');
  answer = false;
  input.value = 'hello';
  form.fire('submit');
  await settle();
  assert.equal(input.value, 'hello', 'a line that did not go comes back');
  assert.throws(() => keys.createPad({ doc }), /needs a document/);
});
