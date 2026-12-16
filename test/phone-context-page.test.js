'use strict';
// Context on the remote (web/phone-context.js, RM5, D5): what every orb is told, in the same groups as the computer, and
// a file opened in a reader with its keys hidden, in parts. Read only: no Open in editor, no Show in folder. A file is
// shown as escaped plain text, never as Markdown or HTML, with no link in it live, since it may be someone else's words.
// The remote never shows a full path. Pure HTML under Node, and the taps through a made-up page; everything is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const context = require('../web/phone-context.js');

const MASK = '\u2022'.repeat(8);
const ID1 = 'a1b2c3d4e5f6';
const ID2 = '0123456789ab';
const PATH_RE = /(^|[\s>"'(=,;])(?:[A-Za-z]:[\\/]|\\\\|\/\/)/;

const LIST = Object.freeze({ v: 1, groups: [
  { id: 'personal', title: 'Only you', say: 'Read by every orb you start.', empty: 'Nothing here yet.', items: [
    { id: ID1, kind: 'instructions', label: 'Your instructions', where: '~\\.claude\\CLAUDE.md', changed: '2 days ago', size: '1.2 KB', note: 'Read first.' },
    { id: ID2, kind: 'rule', label: 'Rule: common/testing.md', where: 'E:\\shared\\rules\\testing.md', changed: 'today', size: '880 B', orbs: [{ name: 'Estimates', color: '#7fd1c7' }, { name: 'Bad', color: 'red;x' }] },
    { id: 'nope', kind: 'missing', label: 'Your memory', note: 'There is no memory file yet.' },
  ] },
  { id: 'workspace-restomo', title: 'Everyone in Restomo', say: 'Shared with your teammates.', empty: 'Nothing is shared yet.', items: [
    { id: 'bbbbbbbbbbbb', kind: 'notes', label: 'Brady\'s notes', who: 'Brady', person: { color: '#e3a6ff' }, where: '\\\\server\\share\\notes\\MEMORY.md', changed: 'an hour ago', size: '2 KB' },
  ] },
  { id: 'projects', title: 'Where your orbs work', say: 'Read in that folder.', empty: 'No project folders yet.', items: [] },
] });

const READ = Object.freeze({ id: ID1, part: 0, parts: 2, lines: 9, hidden: 1, text: [
  '# How I like to work', 'Plain words.', `The token is ${MASK} for now.`, '<a href="javascript:alert(1)">click</a>', '[docs](javascript:alert(2))',
  '<script>alert(3)</script>', 'See https://example.com/x too.',
].join('\n') });

const uiOf = (rc = {}) => ({ rm: { context: { list: LIST, ...rc } } });
const draw = rc => context.html(null, uiOf(rc));

function madeUpPage(ui, answer = () => ({ status: 200, json: {} })) {
  const calls = [];
  const page = {
    ui,
    setUi(patch) { page.ui = { ...page.ui, ...patch }; },
    get: async url => { calls.push(['get', url]); return answer(url); },
    post: async () => { calls.push(['post']); return { status: 500, json: null }; },
    load: () => { calls.push(['load']); },
  };
  return { page, calls, gets: () => calls.filter(c => c[0] === 'get').map(c => c[1]) };
}
const el = (act, data = {}) => ({ dataset: { act, ...data }, disabled: false, closest() { return this; } });
const settle = () => new Promise(r => setImmediate(r));
const rc = page => page.ui.rm.context;

test('the list: each group with its files, who reads it, and a count in Consolas; a file is a button that opens it', () => {
  const html = draw();
  assert.match(html, /^<div class="rc">/);
  assert.match(html, /<h4 class="rc-h"><svg class="rc-icon"[^>]*>.*?<\/svg><span id="rc-g-personal">Only you<\/span><span class="num rc-count">2 files<\/span><\/h4><p class="rc-say">Read by every orb you start\.<\/p>/);
  assert.match(html, /<button type="button" class="rc-doc" data-act="rm-ctx-read" data-id="a1b2c3d4e5f6">/);
  assert.match(html, /<span class="rc-label">Your instructions<\/span><span class="rc-note">Read first\.<\/span>/);
  assert.match(html, /<span class="rc-meta"><span>2 days ago<\/span><span class="num">1\.2 KB<\/span><\/span>/);
  assert.match(html, /<li class="rc-item rc-missing"><div class="rc-doc">/, 'a file that is not there yet is not a button');
  assert.match(html, /<i class="rc-who" style="--who:#e3a6ff" aria-hidden="true"><\/i>Brady&#39;s notes<span class="rc-tag">Brady<\/span>/);
  assert.match(html, /<span class="rc-orb" style="--orb:#7fd1c7"><i aria-hidden="true"><\/i>Estimates<\/span><span class="rc-orb"><i aria-hidden="true"><\/i>Bad<\/span>/, 'a colour that is not one is never put in a style');
  assert.match(html, /<p class="rc-empty">No project folders yet\.<\/p>/);
  assert.match(html, /<span class="num rc-count">0 files<\/span>/);
  assert.match(html, /<span class="num rc-count">1 file<\/span>/);
});

test('no path that starts with a drive letter or two slashes ever appears: one outside the home folder shows its last two parts', () => {
  const html = draw();
  assert.doesNotMatch(html, PATH_RE);
  assert.match(html, /~\\<wbr>\.claude\\<wbr>CLAUDE\.md/, 'a path from the home folder shows as it is');
  assert.match(html, /rules\\<wbr>testing\.md/);
  assert.match(html, /notes\\<wbr>MEMORY\.md/);
  assert.doesNotMatch(html, /\bfile=|data-file/, 'no file field is ever drawn');
});

test('every word is escaped', () => {
  const nasty = '<img src=x onerror=alert(1)>';
  const html = context.html({ v: 1, groups: [{ id: 'x', title: nasty, say: nasty, empty: nasty, items: [{ id: ID1, label: nasty, note: nasty, who: nasty, where: nasty, changed: nasty, size: nasty }] }] }, uiOf());
  assert.doesNotMatch(html, /<img/);
});

test('the reader: back to the list, the file\'s name, where and when, that it changes on the computer, and its part', () => {
  const html = draw({ open: ID1, reading: READ });
  assert.match(html, /^<div class="rc-reader" role="region" aria-labelledby="rc-title">/);
  assert.match(html, /<button type="button" class="rc-back" data-act="rm-ctx-back"><svg[^>]*>.*?<\/svg>Context<\/button>/);
  assert.match(html, /<h4 class="rc-title" id="rc-title">Your instructions<\/h4>/);
  assert.match(html, /<p class="rc-edit">Open it in your editor on the computer to change it\.<\/p>/);
  assert.match(html, /<p class="rc-hidden">1 line that looks like a key is hidden in this file\.<\/p>/);
  assert.match(html, /<pre class="rc-text" tabindex="0" aria-label="Your instructions, part 1 of 2">/);
  assert.match(html, /<button type="button" class="btn" data-act="rm-ctx-part" data-id="a1b2c3d4e5f6" data-part="-1" disabled>Previous<\/button><span class="num rc-part">Part 1 of 2<\/span><button type="button" class="btn" data-act="rm-ctx-part" data-id="a1b2c3d4e5f6" data-part="1">Next<\/button>/);
  assert.doesNotMatch(html, /Open in editor<\/button>|Show in folder/, 'the computer\'s editor and folder buttons stay on the computer');
  assert.match(draw({ open: ID1, reading: { ...READ, hidden: 3 } }), /3 lines that look like keys are hidden in this file\./);
});

test('the reader\'s masked line reads "Hidden, as it looks like a key"', () => {
  const html = draw({ open: ID1, reading: READ });
  assert.match(html, /The token is <span class="rc-masked">Hidden, as it looks like a key<\/span> for now\./);
  assert.doesNotMatch(html, new RegExp(MASK));
});

test('a file\'s links and markup are plain text: no live link, no script, no Markdown made into HTML', () => {
  const html = draw({ open: ID1, reading: READ });
  assert.doesNotMatch(html, /<a[\s>]|href="|<script/i);
  assert.match(html, /&lt;a href=&quot;javascript:alert\(1\)&quot;&gt;click&lt;\/a&gt;/);
  assert.match(html, /\[docs\]\(javascript:alert\(2\)\)/);
  assert.match(html, /&lt;script&gt;alert\(3\)&lt;\/script&gt;/);
  assert.match(html, /See https:\/\/example\.com\/x too\./);
  assert.match(html, /<span class="rc-md"># How I like to work<\/span>/, 'a heading line is set apart, its # kept');
});

test('the reader while reading, after a refusal, and for an empty file', () => {
  assert.match(draw({ open: ID1, reading: { id: ID1, part: 0, loading: true } }), /<p class="rc-wait">Reading the file\.<\/p>/);
  assert.match(draw({ open: ID1, reading: { id: ID1, error: 'This file is 3 MB, more than Covort shows here.' } }), /<p class="rc-error" role="alert">This file is 3 MB, more than Covort shows here\.<\/p>/);
  assert.match(draw({ open: ID1, reading: { id: ID1, part: 0, parts: 1, text: '' } }), /This file is empty\./);
  assert.match(draw({ open: 'ffffffffffff', reading: null }), /^<div class="rc">/, 'a file no longer in the list shows the list');
});

test('handed something that is not the route\'s answer, html draws the list this page holds', () => {
  assert.match(context.html({ kind: 'settings' }, uiOf()), /Your instructions/);
});

test('the list while looking, after a failure with Try again', () => {
  assert.match(context.html(null, {}), /<p class="rc-wait">Looking at what your orbs are told\.<\/p>/);
  assert.match(context.html(null, uiOf({ list: null, error: 'Covort cannot be reached right now.' })), /<p class="rc-error" role="alert">Covort cannot be reached right now\.<\/p><button type="button" class="btn" data-act="rm-ctx-retry">Try again<\/button>/);
});

test('load asks the context route and keeps the open file only while it is still listed', async () => {
  const { page, gets } = madeUpPage({ rm: { context: { open: 'ffffffffffff', reading: READ } } }, () => ({ status: 200, json: LIST }));
  await context.load(page);
  assert.deepEqual(gets(), ['/api/phone/context']);
  assert.equal(rc(page).list, LIST);
  assert.equal(rc(page).open, '');
  const failed = madeUpPage({}, () => ({ status: 0, json: null }));
  await context.load(failed.page);
  assert.equal(rc(failed.page).error, 'Covort cannot be reached right now.');
  const lost = madeUpPage({}, () => ({ status: 401, json: null }));
  await context.load(lost.page);
  assert.ok(lost.calls.some(c => c[0] === 'load'));
});

test('a tap opens a file on its first part, Next reads the next, Back goes to the list', async () => {
  const { page, gets } = madeUpPage(uiOf(), url => ({ status: 200, json: { ...READ, part: Number(url.split('part=')[1]) } }));
  assert.equal(context.act(page, el('rm-ctx-read', { id: ID1 })), true);
  assert.equal(rc(page).reading.loading, true);
  await settle();
  assert.equal(rc(page).reading.text, READ.text);
  context.act(page, el('rm-ctx-part', { id: ID1, part: '1' }));
  await settle();
  assert.deepEqual(gets(), [`/api/phone/context/${ID1}?part=0`, `/api/phone/context/${ID1}?part=1`]);
  assert.equal(rc(page).reading.part, 1);
  context.act(page, el('rm-ctx-back'));
  assert.equal(rc(page).open, '');
  assert.equal(rc(page).reading, null);
});

test('a bad id or part asks nothing; a late answer for another file is dropped; a refusal shows its sentence', async () => {
  const waiting = [];
  const { page, gets } = madeUpPage(uiOf(), () => new Promise(r => waiting.push(r)));
  context.act(page, el('rm-ctx-read', { id: '../etc' }));
  context.act(page, el('rm-ctx-part', { id: ID1, part: '1e3' }));
  context.act(page, el('rm-ctx-part', { id: ID1, part: '-1' }));
  assert.deepEqual(gets(), []);
  context.act(page, el('rm-ctx-read', { id: ID1 }));
  context.act(page, el('rm-ctx-read', { id: ID2 }));
  waiting[1]({ status: 200, json: { ...READ, id: ID2 } });
  waiting[0]({ status: 200, json: READ });
  await settle();
  assert.equal(rc(page).open, ID2);
  assert.equal(rc(page).reading.id, ID2);
  context.act(page, el('rm-ctx-part', { id: ID2, part: '1' }));
  waiting[2]({ status: 404, json: { error: 'That file is not in the list any more.' } });
  await settle();
  assert.equal(rc(page).reading.error, 'That file is not in the list any more.');
  assert.equal(context.act(page, el('rm-set-flip')), false);
});

test('Try again reads the list again', async () => {
  const { page, gets } = madeUpPage(uiOf({ list: null, error: 'x' }), () => ({ status: 200, json: LIST }));
  assert.equal(context.act(page, el('rm-ctx-retry')), true);
  await settle();
  assert.deepEqual(gets(), ['/api/phone/context']);
});

test('style adds the styles once', () => {
  const added = [];
  const doc = { head: { append: e => added.push(e) }, getElementById: id => added.find(e => e.id === id) || null, createElement: () => ({}) };
  context.style(doc);
  context.style(doc);
  assert.equal(added.length, 1);
  assert.match(added[0].textContent, /\.rc-masked/);
});

// A made-up document for keepPlace: a body, a scroll listener, and a MutationObserver fired by hand.
function placeDoc() {
  const listeners = [], observers = [];
  const box = { scrollTop: 0, scrollHeight: 2000, clientHeight: 800, parentElement: null };
  const doc = { body: {}, addEventListener: (name, fn) => listeners.push(fn), view: null, querySelector: () => doc.view };
  box.parentElement = doc.body;
  doc.defaultView = { getComputedStyle: () => ({ overflowY: 'auto' }),
    MutationObserver: function Observer(fn) { this.observe = () => observers.push(fn); } };
  const copy = () => { const row = { scrollLeft: 0, matches: s => s === '.rs-groups' }; return { row, el: { parentElement: box, querySelector: () => row } }; };
  return { doc, box, copy, scroll: target => listeners.forEach(fn => fn({ target })), repaint: () => observers.forEach(fn => fn()) };
}

test('keepPlace keeps the sheet\'s scroll and the row\'s sideways scroll through a repaint, and forgets them when the view closes', () => {
  const t = placeDoc();
  context.keepPlace(t.doc, '.rs', '.rs-groups');
  const first = t.copy();
  t.doc.view = first.el;
  t.repaint();
  first.row.scrollLeft = 140;
  t.scroll(first.row);
  t.box.scrollTop = 620;
  t.scroll({ querySelector: s => (s === '.rs' ? first.el : null), scrollTop: 620 });
  t.scroll({ querySelector: s => (s === '.rs' ? first.el : null) });   // the document itself scrolled: no place of its own
  const second = t.copy();
  t.box.scrollTop = 0;
  t.doc.view = second.el;
  t.repaint();
  assert.equal(second.row.scrollLeft, 140);
  assert.equal(t.box.scrollTop, 620);
  t.repaint();
  const third = t.copy();
  third.row.scrollLeft = 30;
  t.box.scrollTop = 90;
  t.doc.view = third.el;
  t.repaint();
  assert.equal(third.row.scrollLeft, 30, 'a copy the view already scrolled itself keeps that');
  assert.equal(t.box.scrollTop, 90);
  t.doc.view = null;
  t.repaint();
  const reopened = t.copy();
  t.box.scrollTop = 0;
  t.doc.view = reopened.el;
  t.repaint();
  assert.equal(reopened.row.scrollLeft, 0, 'opened again, it starts at its top');
  assert.equal(t.box.scrollTop, 0);
  context.keepPlace(null, '.rs', '.rs-groups');
  context.keepPlace({ defaultView: {} }, '.rs', '.rs-groups');
});

test('shortPaths keeps web addresses and cuts full paths to their last two parts', () => {
  assert.equal(context.shortPaths('C:\\data\\pat\\Claude\\x.md'), 'Claude\\x.md');
  assert.equal(context.shortPaths('see \\\\host\\share\\a\\b.md now'), 'see a\\b.md now');
  assert.equal(context.shortPaths('//host/share/c.md'), 'share/c.md');
  assert.equal(context.shortPaths('https://example.com/a/b'), 'https://example.com/a/b');
  assert.equal(context.shortPaths('~\\.claude\\rules\\x.md'), '~\\.claude\\rules\\x.md');
  assert.equal(context.shortPaths(42), '');
});

test('the words follow the copy rules', () => {
  for (const w of Object.values(context.WORDS)) assert.doesNotMatch(String(w), /[\u2014!]/);
});
