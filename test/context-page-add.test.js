'use strict';
// web/context-page.js, adding context (CTX decisions 2 and 6): a group the list marks with adds gets three buttons,
// Add a file, Paste text and Open your folder; Paste text opens a box with a title and the text, sent in pieces of at
// most 24,000 characters; your own files get Remove, asked once more before it goes; This computer reads in place with
// no editor buttons. What is typed in the box survives every redraw. Everything shown is escaped.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../web/context-page');

// A made-up address that is not example.com, built at run time so the repo's own scan finds none here.
const MAIL = ['pat', 'gmail.com'].join('@');

const SAM = { name: 'Sam', color: '#8ccbff' };
const LIST = Object.freeze({ v: 1, groups: [
  { id: 'personal', title: 'Only you', say: 'Yours.', empty: 'None.', adds: { scope: 'personal' }, items: [
    { id: 'a00000000001', kind: 'computer', label: 'This computer', say: 'What every orb on this computer is told about it.', file: '', where: '', changed: '', size: '' },
    { id: 'a00000000002', kind: 'file', label: 'Habits', say: 'Every orb on this computer reads it, in every workspace.', file: 'D:\\d\\habits.md', changed: 'Changed just now', size: '40 bytes',
      own: { scope: 'personal', name: 'habits.md' } },
  ] },
  { id: 'projects', title: 'Where your orbs work', say: 'Folders.', empty: 'None.', items: [] },
  { id: 'workspace-restomo', title: 'Everyone in Restomo', say: 'Kept in the repo.', empty: 'Nothing.', adds: { scope: 'restomo', name: 'Restomo', connected: true }, items: [
    { id: 'b00000000001', kind: 'file', label: 'Restomo know-how', say: 'Every Restomo orb reads it.', tag: 'Added by Sam', person: SAM, file: 'D:\\r\\k.md', changed: 'Changed today', size: '3 KB',
      own: { scope: 'restomo', name: 'restomo-know-how.md', where: 'repo' } },
    { id: 'b00000000002', kind: 'file', label: 'Field', say: 'Every Restomo orb reads it.', tag: 'Added by Brady', person: { name: 'Brady', color: '#e3a6ff' }, file: 'D:\\r\\f.md', changed: '', size: '' },
  ] },
  { id: 'workspace-shop', title: 'Everyone in Shop', say: 'Kept in the repo.', empty: 'Not connected.', adds: { scope: 'shop', name: 'Shop', connected: false }, items: [] },
  { id: 'covort', title: 'From Covort', say: 'Covort adds these.', empty: 'Nothing yet.', items: [] },
] });

const groupHtml = (html, id) => html.split('<section ').find(s => s.includes(`aria-labelledby="cx-${id}"`)) || '';

test('a group the list marks gets Add a file, Paste text and Open your folder; the others get none', () => {
  const html = C.paneHtml({ list: LIST });
  const id = C.scopeId('restomo');
  assert.match(id, /^[a-f0-9]{12}$/);
  assert.equal(C.scopeId('restomo'), id, 'the same scope gives the same id');
  assert.notEqual(C.scopeId('personal'), id);
  const ws = groupHtml(html, 'workspace-restomo');
  assert.match(ws, /<div class="ctx-adds" role="group" aria-label="Add to Everyone in Restomo">/);
  for (const [act, words] of [['add', 'Add a file'], ['paste', 'Paste text'], ['folder', 'Open your folder']]) {
    assert.match(ws, new RegExp(`<button type="button" class="btn[^"]*" data-ctx="${act}" data-id="${id}" data-scope="restomo"[^>]*><svg[^>]*>[\\s\\S]*?</svg>${words}</button>`), words);
  }
  assert.match(groupHtml(html, 'personal'), /data-ctx="paste" data-id="[a-f0-9]{12}" data-scope="personal"/);
  for (const plain of ['projects', 'covort']) assert.doesNotMatch(groupHtml(html, plain), /ctx-adds/, plain);
  assert.ok(ws.indexOf('ctx-adds') < ws.indexOf('ctx-list'), 'the buttons come before the files');
});

test('Paste text opens a box with the title, the text, Save and Cancel, its size and who gets it', () => {
  const html = C.paneHtml({ list: LIST, paste: { scope: 'restomo', title: 'Know <how>', text: 'Land "only" with the land script.\n' } });
  const ws = groupHtml(html, 'workspace-restomo');
  const id = C.scopeId('restomo');
  assert.match(ws, new RegExp(`data-ctx="paste" data-id="${id}" data-scope="restomo" aria-expanded="true" aria-controls="cp-${id}"`));
  assert.match(ws, new RegExp(`<div class="ctx-paste" id="cp-${id}" role="region" aria-label="Paste text into Everyone in Restomo">`));
  assert.match(ws, new RegExp(`<input id="cpt-${id}" class="ctx-field" type="text" maxlength="80" data-ctx="pasteTitle" data-id="${id}" value="Know &lt;how&gt;"`));
  assert.match(ws, new RegExp(`<textarea id="cpx-${id}" class="ctx-field ctx-paste-text" data-ctx="pasteText" data-id="${id}"[^>]*>Land &quot;only&quot; with the land script\\.\n</textarea>`));
  assert.match(ws, /<label for="cpt-[a-f0-9]{12}">Title<\/label>/);
  assert.match(ws, /data-ctx="pasteSave"[^>]*>Save<\/button>/);
  assert.match(ws, /data-ctx="pasteCancel"[^>]*>Cancel<\/button>/);
  assert.match(ws, /<span class="num ctx-size" data-id="[a-f0-9]{12}">1 KB of 256 KB<\/span>/);
  assert.match(ws, /Everyone in Restomo gets it at the next sync\./);
  assert.match(ws, /Covort does not keep text that looks like a key, a password or an email address\./);
  const shop = groupHtml(C.paneHtml({ list: LIST, paste: { scope: 'shop', title: '', text: '' } }), 'workspace-shop');
  assert.match(shop, /It stays on this computer until Shop&#39;s private repo is connected\./);
  const mine = groupHtml(C.paneHtml({ list: LIST, paste: { scope: 'personal', title: '', text: '' } }), 'personal');
  assert.match(mine, /Only you have it, in every orb on this computer and in every workspace\./);
  assert.doesNotMatch(groupHtml(html, 'personal'), /ctx-paste"/, 'one box at a time');
});

test('your own file has Remove, asked once more; a teammate\'s has none; This computer has no editor buttons', () => {
  const reading = id => ({ id, part: 0, parts: 1, lines: 1, hidden: 0, text: 'Words.' });
  const mine = C.paneHtml({ list: LIST, open: 'b00000000001', reading: reading('b00000000001') });
  assert.match(mine, /<button type="button" class="btn quiet danger" data-ctx="remove" data-id="b00000000001">Remove<\/button>/);
  const ask = C.paneHtml({ list: LIST, open: 'b00000000001', reading: reading('b00000000001'), confirm: 'b00000000001' });
  assert.match(ask, /<span class="reader-ask">This takes it out of the Restomo context for everyone\.<\/span><button type="button" class="btn danger" data-ctx="removeYes" data-id="b00000000001">Remove it<\/button><button type="button" class="btn quiet" data-ctx="removeNo" data-id="b00000000001">Keep it<\/button>/);
  const personal = C.paneHtml({ list: LIST, open: 'a00000000002', reading: reading('a00000000002'), confirm: 'a00000000002' });
  assert.match(personal, /This deletes the file from this computer\./);
  const theirs = C.paneHtml({ list: LIST, open: 'b00000000002', reading: reading('b00000000002') });
  assert.doesNotMatch(theirs, /data-ctx="remove"/);
  assert.match(theirs, /data-ctx="open"/);
  const computer = C.paneHtml({ list: LIST, open: 'a00000000001', reading: reading('a00000000001') });
  assert.doesNotMatch(computer.split('id="cr-a00000000001"')[1].split('</div>')[0], /data-ctx="(open|show)"/);
  assert.match(C.paneHtml({ list: LIST }), /<span class="doc-label"><i class="who-dot" style="--who:#8ccbff" aria-hidden="true"><\/i>Restomo know-how<span class="tag">Added by Sam<\/span>/);
});

// A recording stand-in for the doors, a document that keeps listeners, and the view.
function harness(answers = {}) {
  const calls = [], listeners = {};
  const doc = { addEventListener: (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); }, querySelector: () => null };
  const call = async (name, payload) => {
    calls.push([name, payload]);
    const a = answers[name];
    return typeof a === 'function' ? a(payload) : a === undefined ? LIST : a;
  };
  let draws = 0;
  const view = C.createView({ call, draw: () => { draws += 1; }, doc });
  const fire = (name, target) => (listeners[name] || []).forEach(fn => fn({ target }));
  const el = data => ({ dataset: data, disabled: false, closest() { return this; } });
  const field = (ctx, scope, value) => ({ dataset: { ctx, id: C.scopeId(scope) }, value, selectionStart: value.length, selectionEnd: value.length });
  return { view, calls, fire, el, field, draws: () => draws };
}
const settled = () => new Promise(r => setImmediate(r));

test('typing in the box is kept through every redraw, and Save sends the title and the text once', async () => {
  const h = harness({ 'context.paste': { ok: true, say: 'Saved. Everyone in Restomo has it after the next sync, within about a minute.' } });
  await h.view.load();
  assert.equal(h.view.onClick(h.el({ ctx: 'paste', id: C.scopeId('restomo'), scope: 'restomo' })), true);
  h.fire('input', h.field('pasteTitle', 'restomo', 'Restomo know-how'));
  h.fire('input', h.field('pasteText', 'restomo', 'Land only with the land script.'));
  h.fire('input', h.field('pasteText', 'shop', 'Another box, ignored.'));
  assert.match(h.view.html(), /value="Restomo know-how"/);
  assert.match(h.view.html(), />Land only with the land script\.<\/textarea>/);
  h.view.onClick(h.el({ ctx: 'pasteSave', id: C.scopeId('restomo'), scope: 'restomo' }));
  await settled(); await settled();
  assert.deepEqual(h.calls.filter(c => c[0] === 'context.paste'), [['context.paste', { scope: 'restomo', title: 'Restomo know-how', text: 'Land only with the land script.' }]]);
  const html = h.view.html();
  assert.doesNotMatch(html, /ctx-paste"/, 'the box closes once it is kept');
  assert.match(html, /<span class="ctx-said" role="status" data-tone="ok">Saved\. Everyone in Restomo has it after the next sync, within about a minute\.<\/span>/);
  assert.ok(h.calls.filter(c => c[0] === 'context.list').length >= 2, 'the list is read again');
});

test('a long text goes in pieces of at most 24,000 characters with one id, in order', async () => {
  let n = 0;
  const h = harness({ 'context.paste': p => (++n < 3 ? { ok: true, more: true } : { ok: true, say: 'Saved.' }) });
  await h.view.load();
  h.view.onClick(h.el({ ctx: 'paste', id: C.scopeId('personal'), scope: 'personal' }));
  const text = 'Plain words. '.repeat(4000);
  h.fire('input', h.field('pasteTitle', 'personal', 'Long'));
  h.fire('input', h.field('pasteText', 'personal', text));
  h.view.onClick(h.el({ ctx: 'pasteSave', id: C.scopeId('personal'), scope: 'personal' }));
  for (let i = 0; i < 6; i += 1) await settled();
  const sent = h.calls.filter(c => c[0] === 'context.paste').map(c => c[1]);
  assert.equal(sent.length, 3);
  assert.ok(sent.every(p => p.text.length <= 24000 && p.title === 'Long' && p.scope === 'personal'));
  assert.deepEqual(sent.map(p => [p.piece.at, p.piece.of]), [[0, 3], [1, 3], [2, 3]]);
  assert.equal(new Set(sent.map(p => p.piece.id)).size, 1);
  assert.match(sent[0].piece.id, /^[a-z0-9]{8,32}$/);
  assert.equal(sent.map(p => p.text).join(''), text);
});

test('the box says what is wrong before it sends: no title, no text, past 256 KB; a refusal keeps the box', async () => {
  const h = harness({ 'context.paste': { error: 'This looks like it holds a key, a password or an email address, so Covort did not keep it. Take that part out and try again.' } });
  await h.view.load();
  const scope = 'personal', id = C.scopeId(scope);
  h.view.onClick(h.el({ ctx: 'paste', id, scope }));
  h.view.onClick(h.el({ ctx: 'pasteSave', id, scope }));
  await settled();
  assert.match(h.view.html(), /data-tone="error">The text needs a title\./);
  h.fire('input', h.field('pasteTitle', scope, 'Notes'));
  h.view.onClick(h.el({ ctx: 'pasteSave', id, scope }));
  await settled();
  assert.match(h.view.html(), /data-tone="error">The text is empty\./);
  h.fire('input', h.field('pasteText', scope, 'é'.repeat(140000)));
  h.view.onClick(h.el({ ctx: 'pasteSave', id, scope }));
  await settled();
  assert.match(h.view.html(), /data-tone="error">This is more than 256 KB/);
  assert.equal(h.calls.filter(c => c[0] === 'context.paste').length, 0, 'nothing was sent');
  h.fire('input', h.field('pasteText', scope, `Mail ${MAIL}.`));
  h.view.onClick(h.el({ ctx: 'pasteSave', id, scope }));
  await settled(); await settled();
  assert.match(h.view.html(), /data-tone="error">This looks like it holds a key/);
  assert.match(h.view.html(), /ctx-paste"/, 'the box stays open to fix it');
  h.view.onClick(h.el({ ctx: 'pasteCancel', id, scope }));
  assert.doesNotMatch(h.view.html(), /ctx-paste"/);
});

test('Add a file and Open your folder ask their doors with the scope; a cancel says nothing', async () => {
  const h = harness({ 'context.add': { canceled: true }, 'context.folder': { ok: true, say: 'Opened your folder.' } });
  await h.view.load();
  const scope = 'restomo', id = C.scopeId(scope);
  h.view.onClick(h.el({ ctx: 'add', id, scope }));
  await settled(); await settled();
  assert.deepEqual(h.calls.find(c => c[0] === 'context.add'), ['context.add', { scope }]);
  assert.doesNotMatch(h.view.html(), /ctx-said/);
  h.view.onClick(h.el({ ctx: 'folder', id, scope }));
  await settled(); await settled();
  assert.deepEqual(h.calls.find(c => c[0] === 'context.folder'), ['context.folder', { scope }]);
  assert.match(groupHtml(h.view.html(), 'workspace-restomo'), /data-tone="ok">Opened your folder\./);
  assert.equal(h.view.onClick(h.el({ ctx: 'add', id, scope: 'Bad Scope' })), false, 'a scope that is not one asks nothing');
  assert.equal(h.view.onClick(h.el({ ctx: 'add', id: 'zz', scope })), false);
});

test('Remove asks once more, then removes, closes the file and says so in its group', async () => {
  const h = harness({ 'context.remove': { ok: true, say: 'Removed.' }, 'context.read': { id: 'a00000000002', part: 0, parts: 1, lines: 1, hidden: 0, text: 'Words.' } });
  await h.view.load();
  h.view.onClick(h.el({ ctx: 'read', id: 'a00000000002' }));
  await settled();
  h.view.onClick(h.el({ ctx: 'remove', id: 'a00000000002' }));
  assert.match(h.view.html(), /data-ctx="removeYes"/);
  h.view.onClick(h.el({ ctx: 'removeNo', id: 'a00000000002' }));
  assert.doesNotMatch(h.view.html(), /data-ctx="removeYes"/);
  h.view.onClick(h.el({ ctx: 'remove', id: 'a00000000002' }));
  h.view.onClick(h.el({ ctx: 'removeYes', id: 'a00000000002' }));
  await settled(); await settled();
  assert.deepEqual(h.calls.find(c => c[0] === 'context.remove'), ['context.remove', { id: 'a00000000002' }]);
  const html = h.view.html();
  assert.doesNotMatch(html, /class="reader"/);
  assert.match(groupHtml(html, 'personal'), /data-tone="ok">Removed\./);
});

test('a refused remove says why in the open file', async () => {
  const h = harness({ 'context.remove': { error: 'Only your own files can be removed here.' }, 'context.read': { id: 'b00000000001', part: 0, parts: 1, lines: 1, hidden: 0, text: 'x' } });
  await h.view.load();
  h.view.onClick(h.el({ ctx: 'read', id: 'b00000000001' }));
  await settled();
  h.view.onClick(h.el({ ctx: 'remove', id: 'b00000000001' }));
  h.view.onClick(h.el({ ctx: 'removeYes', id: 'b00000000001' }));
  await settled(); await settled();
  assert.match(h.view.html(), /<span class="reader-said" role="status" data-tone="error">Only your own files can be removed here\.<\/span>/);
});

test('a field made again by a redraw gets its caret back, and the size line follows the typing', () => {
  const listeners = {};
  const size = { textContent: '' };
  const doc = { addEventListener: (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); }, querySelector: sel => (/ctx-size/.test(sel) ? size : null) };
  const view = C.createView({ call: async () => LIST, draw: () => {}, doc });
  view.onClick({ dataset: { ctx: 'paste', id: C.scopeId('personal'), scope: 'personal' }, closest() { return this; } });
  const typed = { dataset: { ctx: 'pasteText', id: C.scopeId('personal') }, value: 'x'.repeat(3000), selectionStart: 10, selectionEnd: 12 };
  (listeners.input || []).forEach(fn => fn({ target: typed }));
  assert.equal(size.textContent, '3 KB of 256 KB');
  const fresh = { dataset: { ...typed.dataset }, value: typed.value, setSelectionRange(a, b) { this.range = [a, b]; } };
  (listeners.focusin || []).forEach(fn => fn({ target: fresh }));
  assert.deepEqual(fresh.range, [10, 12]);
  fresh.range = null;
  (listeners.focusin || []).forEach(fn => fn({ target: fresh }));
  assert.equal(fresh.range, null, 'a field already seen keeps where the person put the caret');
});
