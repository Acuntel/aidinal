'use strict';
// web/context-page.js: the Context section of the settings page, drawn from the list the context.list door gives.
// Groups keep Only you apart from everyone in a workspace; each file is a row that opens in place to read, with Open
// in editor and Show in folder, a long file in parts, and what looks like a key hidden. web/settings.js lists Context
// beside the other groups and hands its pane to this file. Everything shown is escaped; nothing here opens a window.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../web/context-page');
const page = require('../web/settings');
const T = require('../lib/context-text');

const LIST = Object.freeze({ v: 1, groups: [
  { id: 'personal', title: 'Only you', say: 'Nobody else sees them.', empty: 'None.', items: [
    { id: 'a00000000001', kind: 'file', label: 'Your instructions <b>', say: 'Claude Code reads these.', file: 'D:\\pat\\.claude\\CLAUDE.md', changed: 'Changed 2 hours ago', size: '4 KB' },
    { id: 'a00000000002', kind: 'prefs', label: 'Your Covort preferences', say: 'In words.', file: 'D:\\data\\config.json', changed: 'Changed yesterday', size: '2 KB' },
  ] },
  { id: 'projects', title: 'Where your orbs work', say: 'In the folders.', empty: 'None of the folders has one.', items: [
    { id: 'b00000000001', kind: 'file', label: 'CLAUDE.md in proj', say: 'Read here.', tag: 'Everyone with this repo', file: 'D:\\work\\proj\\CLAUDE.md', changed: 'Changed just now', size: '812 bytes' },
  ] },
  { id: 'workspace-restomo', title: 'Everyone in Restomo', say: 'Kept in the repo.', empty: 'Not connected yet.', items: [] },
  { id: 'covort', title: 'From Covort', say: 'Covort adds these.', empty: 'Nothing yet.', items: [
    { id: 'c00000000001', kind: 'missing', label: 'What an orb hears about the others', note: 'No orb has been told about others yet.', file: '' },
  ] },
] });

const READING = Object.freeze({ id: 'a00000000001', part: 1, parts: 3, lines: 900, hidden: 2, text: `# Heading\nPlain line.\nkey=${T.MASK}\n<script>` });

test('the pane draws each group with its title and sentence, a row for each file, and what an empty group says', () => {
  const html = C.paneHtml({ list: LIST });
  const titles = [...html.matchAll(/<h3><svg class="icon" viewBox="0 0 16 16" aria-hidden="true">[\s\S]*?<\/svg><span id="cx-([\w-]+)">([^<]+)<\/span><span class="count">([^<]+)<\/span><\/h3>/g)].map(m => [m[1], m[2], m[3]]);
  assert.deepEqual(titles, [['personal', 'Only you', '2 files'], ['projects', 'Where your orbs work', '1 file'], ['workspace-restomo', 'Everyone in Restomo', '0 files'], ['covort', 'From Covort', '0 files']]);
  assert.match(html, /<section class="group ctx-group" aria-labelledby="cx-personal" data-scope="personal">/);
  assert.match(html, /data-scope="workspace">/, 'a workspace group is marked as shared');
  assert.match(html, /<button type="button" class="doc" data-ctx="read" data-id="a00000000001" aria-expanded="false"><svg class="chev"/, 'a closed file points at no reader');
  assert.match(html, /Your instructions &lt;b&gt;/);
  assert.ok(!html.includes('<b>'), 'everything shown is escaped');
  assert.match(html, /<span class="doc-where" title="D:\\pat\\.claude\\CLAUDE.md">D:\\<wbr>pat\\<wbr>.claude\\<wbr>CLAUDE.md<\/span>/, 'a path wraps after a separator');
  assert.match(html, /<span class="doc-when">Changed 2 hours ago<\/span><span class="num">4 KB<\/span>/);
  assert.match(html, /<span class="tag">Everyone with this repo<\/span>/);
  assert.match(html, /<p class="empty">Not connected yet\.<\/p>/);
  assert.match(html, /<li class="ctx-item missing"><div class="doc"><svg class="chev"[^>]*><circle[^>]*\/><\/svg><span class="doc-main"><span class="doc-label">What an orb hears about the others<\/span><span class="doc-say">No orb has been told about others yet\.<\/span>/);
  assert.doesNotMatch(html, /data-ctx="read" data-id="c00000000001"/, 'what is not there yet cannot be opened');
  const short = C.paneHtml({ list: { groups: [{ ...LIST.groups[0], items: [{ ...LIST.groups[0].items[0], where: '~\\.claude\\CLAUDE.md' }] }] } });
  assert.match(short, /<span class="doc-where" title="D:\\pat\\.claude\\CLAUDE.md">~\\<wbr>.claude\\<wbr>CLAUDE.md<\/span>/, 'the short place is shown, the whole path on hover');
});

test('each orb a file reaches is named in its own colour, and a person\'s notes carry their colour', () => {
  const orbs = [{ name: 'Estimates <b>', color: '#ed4a78' }, { name: 'Fable 2', color: 'url(x)' }];
  const projects = { ...LIST.groups[1], items: [{ ...LIST.groups[1].items[0], orbs }] };
  const notes = { ...LIST.groups[2], items: [{ id: 'd00000000001', kind: 'file', label: 'Brady\'s notes', say: 'His notes.', file: 'D:\\n.md', changed: '', size: '', person: { name: 'Brady', color: '#e3a6ff' } }] };
  const html = C.paneHtml({ list: { groups: [projects, notes] } });
  assert.match(html, /<span class="doc-orbs"><span class="orb-chip" style="--orb:#ed4a78"><i aria-hidden="true"><\/i>Estimates &lt;b&gt;<\/span><span class="orb-chip"><i aria-hidden="true"><\/i>Fable 2<\/span><\/span>/,
    'each orb in its own colour; a colour that is not one is never put in a style');
  assert.match(html, /<span class="doc-label"><i class="who-dot" style="--who:#e3a6ff" aria-hidden="true"><\/i>Brady&#39;s notes/);
  const none = C.paneHtml({ list: { groups: [{ ...LIST.groups[1], items: [{ ...LIST.groups[1].items[0], orbs: [] }] }] } });
  assert.doesNotMatch(none, /doc-orbs/, 'no orbs, no row');
});

test('an open file shows its part with Open in editor, Show in folder, the keys it hides and the parts around it', () => {
  const html = C.paneHtml({ list: LIST, open: READING.id, reading: READING });
  assert.match(html, /data-id="a00000000001" aria-expanded="true" aria-controls="cr-a00000000001">/);
  assert.match(html, /<div class="reader" id="cr-a00000000001" role="region" aria-label="Your instructions &lt;b&gt;">/);
  assert.match(html, /<button type="button" class="btn" data-ctx="open" data-id="a00000000001">Open in editor<\/button>/);
  assert.match(html, /<button type="button" class="btn quiet" data-ctx="show" data-id="a00000000001">Show in folder<\/button>/);
  assert.match(html, /<p class="reader-note">2 lines that look like keys are hidden in this file\.<\/p>/);
  assert.match(html, /<pre class="text" tabindex="0" aria-label="Your instructions &lt;b&gt;, part 2 of 3"><span class="md-h"># Heading<\/span>\nPlain line\.\nkey=<span class="masked" title="Hidden, as it looks like a key">/);
  assert.match(html, /&lt;script&gt;<\/pre>/);
  assert.match(html, /data-ctx="part" data-id="a00000000001" data-part="0" data-dir="prev">Previous part<\/button><span class="num">Part 2 of 3<\/span><button[^>]*data-part="2" data-dir="next">Next part<\/button>/);
  const first = C.paneHtml({ list: LIST, open: READING.id, reading: { ...READING, part: 0, hidden: 1 } });
  assert.match(first, /data-part="-1" data-dir="prev" disabled>Previous part/);
  assert.match(first, /1 line that looks like a key is hidden in this file\./);
  const whole = C.paneHtml({ list: LIST, open: READING.id, reading: { ...READING, part: 0, parts: 1, hidden: 0 } });
  assert.doesNotMatch(whole, /class="pager"|reader-note/, 'a short file has no parts and nothing hidden to say');
});

test('the pane says when it is still looking, when a file is being read, when a read failed and when a file is empty', () => {
  assert.match(C.paneHtml({}), /<p class="empty">Looking at what your orbs are told\.<\/p>/);
  assert.match(C.paneHtml({ error: 'Covort did not answer.' }), /<p class="refused">Covort did not answer\.<\/p>/);
  assert.match(C.paneHtml({ list: LIST, open: READING.id, reading: { id: READING.id, loading: true } }), /<p class="reader-wait">Reading the file\.<\/p>/);
  assert.match(C.paneHtml({ list: LIST, open: READING.id, reading: { id: READING.id, error: 'This file is not text.' } }), /<p class="refused">This file is not text\.<\/p>/);
  assert.match(C.paneHtml({ list: LIST, open: READING.id, reading: { ...READING, parts: 1, part: 0, text: '' } }), /<p class="reader-wait">This file is empty\.<\/p>/);
  assert.match(C.paneHtml({ list: LIST, open: READING.id, reading: READING, said: { id: READING.id, text: 'Opened in your editor.', tone: 'ok' } }),
    /<span class="reader-said" role="status" data-tone="ok">Opened in your editor\.<\/span>/);
});

// ---------- the view: its doors and its clicks ----------

function shell(answers) {
  const calls = [];
  const call = async (name, payload) => { calls.push([name, payload]); const a = answers[name]; return typeof a === 'function' ? a(payload) : a; };
  return { calls, call };
}
const target = dataset => ({ dataset, closest: sel => (sel === '[data-ctx]' && dataset.ctx ? { dataset } : null) });
const settled = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };

test('the view reads the list, opens a file in place, moves through its parts, and closes it again', async () => {
  const s = shell({ 'context.list': LIST, 'context.read': p => ({ ...READING, part: p.part }) });
  let draws = 0;
  const view = C.createView({ call: s.call, draw: () => { draws += 1; } });
  await view.load();
  assert.match(view.html(), /Everyone in Restomo/);
  assert.equal(view.onClick(target({ ctx: 'read', id: 'a00000000001' })), true);
  assert.match(view.html(), /Reading the file\./, 'it says it is reading at once');
  await settled();
  assert.match(view.html(), /Part 1 of 3/);
  view.onClick(target({ ctx: 'part', id: 'a00000000001', part: '1' }));
  await settled();
  assert.match(view.html(), /Part 2 of 3/);
  assert.deepEqual(s.calls.filter(c => c[0] === 'context.read').map(c => c[1]), [{ id: 'a00000000001', part: 0 }, { id: 'a00000000001', part: 1 }]);
  view.onClick(target({ ctx: 'read', id: 'a00000000001' }));
  assert.doesNotMatch(view.html(), /class="reader"/, 'a second click closes it');
  assert.equal(view.onClick(target({})), false, 'a click elsewhere is not the view\'s');
  assert.equal(view.onClick(null), false);
  assert.ok(draws >= 5);
});

test('Open in editor and Show in folder call their doors and say what happened, beside the file', async () => {
  const s = shell({ 'context.list': LIST, 'context.read': READING, 'context.open': { ok: true }, 'context.show': { error: 'The self-check never opens files.' } });
  const view = C.createView({ call: s.call, draw: () => {} });
  await view.load();
  view.onClick(target({ ctx: 'read', id: 'a00000000001' }));
  await settled();
  view.onClick(target({ ctx: 'open', id: 'a00000000001' }));
  await settled();
  assert.match(view.html(), /data-tone="ok">Opened in your editor\./);
  view.onClick(target({ ctx: 'show', id: 'a00000000001' }));
  await settled();
  assert.match(view.html(), /data-tone="error">The self-check never opens files\./);
  assert.deepEqual(s.calls.filter(c => /open|show/.test(c[0])), [['context.open', { id: 'a00000000001' }], ['context.show', { id: 'a00000000001' }]]);
});

test('looking again keeps the open file and reads its part again, and closes it once the file has gone', async () => {
  let list = LIST;
  const s = shell({ 'context.list': () => list, 'context.read': p => ({ ...READING, part: p.part }) });
  const drawn = [];
  const view = C.createView({ call: s.call, draw: () => drawn.push(view.html()) });
  await view.load();
  view.onClick(target({ ctx: 'read', id: 'a00000000001' }));
  await settled();
  view.onClick(target({ ctx: 'part', id: 'a00000000001', part: '2' }));
  await settled();
  const before = drawn.length;
  await view.load();
  await settled();
  assert.deepEqual(s.calls.filter(c => c[0] === 'context.read').pop()[1], { id: 'a00000000001', part: 2 }, 'the same part is read again');
  assert.ok(drawn.length > before && drawn.slice(before).every(h => /<pre class="text"/.test(h) && !/Reading the file/.test(h)), 'the text stays on screen while it is read again');
  list = { ...LIST, groups: LIST.groups.map(g => ({ ...g, items: g.items.filter(i => i.id !== 'a00000000001') })) };
  await view.load();
  assert.doesNotMatch(view.html(), /class="reader"/);
  const broken = C.createView({ call: async () => { throw new Error('gone'); }, draw: () => {} });
  await broken.load();
  assert.match(broken.html(), /class="refused">Covort did not answer, so try again\./);
});

// ---------- in the settings page ----------

test('settings.html loads web/context-page.js as a plain script before web/settings.js, which finds it on the window', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const ROOT = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(ROOT, 'settings.html'), 'utf8');
  assert.match(html, /<script src="web\/context-page\.js"><\/script>\s*<script src="web\/settings\.js"><\/script>/);
  const win = { document: { getElementById: () => null, querySelectorAll: () => [], addEventListener() {} } };
  win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'web', 'context-page.js'), 'utf8'), win, { filename: 'context-page.js' });
  assert.equal(typeof win.AidinalContextPage.createView, 'function');
  assert.match(win.AidinalContextPage.paneHtml({}), /Looking at what your orbs are told/);
});

test('Settings lists Context as its fifth group, and groupsHtml takes a pane\'s body from the context view', () => {
  assert.deepEqual(page.GROUPS.map(g => g.id), ['account', 'preferences', 'devices', 'workspace', 'context']);
  const html = page.groupsHtml([], {}, 'context', { context: '<div class="ctx">drawn</div>' });
  assert.match(html, /<section class="pane" role="tabpanel" id="g-context" aria-labelledby="t-context">[\s\S]*<div class="ctx">drawn<\/div><\/section><!--\/g-context-->/);
  assert.match(html, /<h2 class="pane-title" id="h-context">Context<\/h2><p class="pane-say">What every orb is told/);
  assert.match(page.groupsHtml([], {}, 'account', {}), /id="g-context"[^>]*hidden>[\s\S]*<p class="empty">/, 'without a body the group says it is empty');
});

function pageEl({ dataset = {} } = {}) {
  const listeners = {}, found = {};
  const el = {
    textContent: '', innerHTML: '', hidden: false, dataset: { ...dataset }, found, attrs: {},
    classList: { contains: () => false }, setAttribute(n, v) { el.attrs[n] = v; }, getAttribute: n => el.attrs[n] || null, removeAttribute() {},
    addEventListener(n, f) { (listeners[n] = listeners[n] || []).push(f); }, fire(n, e) { (listeners[n] || []).forEach(f => f(e)); },
    closest: sel => (sel === '[data-section]' && el.dataset.section ? el : sel === '[data-ctx]' && el.dataset.ctx ? el : sel === '[data-key]' && el.dataset.key ? el : null),
    querySelector: sel => found[sel] || null, focus() {}, scrollIntoView() {},
  };
  return el;
}

test('in the live page, choosing Context reads the list once it is shown, and a file opens from a click in the pane', async () => {
  const els = { settings: pageEl(), commands: pageEl(), status: pageEl(), title: pageEl() };
  const tabs = ['settings', 'commands'].map(view => pageEl({ dataset: { view } }));
  const doc = { title: '', readyState: 'complete', activeElement: null, getElementById: id => els[id] || null, querySelectorAll: sel => (sel === '[data-view]' ? tabs : []) };
  const s = shell({ 'settings.start': { view: 'settings', section: 'account' }, 'settings.sections': [], 'settings.commands': { groups: [] }, 'context.list': LIST, 'context.read': READING });
  page.boot({ aidinal: { call: s.call, on() { return () => {}; } }, addEventListener() {}, scrollTo() {} }, doc);
  await settled();
  assert.ok(!s.calls.some(c => c[0] === 'context.list'), 'nothing is read until Context is chosen');
  els.settings.fire('click', { target: pageEl({ dataset: { section: 'context' } }) });
  await settled();
  assert.ok(s.calls.some(c => c[0] === 'context.list'));
  assert.match(els.settings.innerHTML, /id="g-context" aria-labelledby="t-context">[\s\S]*Everyone in Restomo/);
  els.settings.fire('click', { target: pageEl({ dataset: { ctx: 'read', id: 'a00000000001' } }) });
  await settled();
  assert.match(els.settings.innerHTML, /<pre class="text"/);
  // A redraw of the same part keeps where its text was scrolled to.
  const pre = top => ({ scrollTop: top, getAttribute: () => 'Your instructions, part 2 of 3' });
  const before = pre(120), after = pre(0), shown = [before, after];
  els.settings.querySelector = sel => (sel === 'pre.text' ? shown.shift() || null : null);
  els.settings.fire('click', { target: pageEl({ dataset: { ctx: 'open', id: 'a00000000001' } }) });
  await settled();
  assert.equal(after.scrollTop, 120);
});
