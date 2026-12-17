'use strict';
// Settings on the remote (web/phone-settings.js, RM5): the five groups as a row of tabs, each group's sections with their
// rows drawn by kind, and a change sent through the settings route (R2). A row the remote may not change shows its
// value and its reason and no control; a computer-only button shows disabled with its reason; a one-way row draws the
// values it may not take greyed with "Loosen it at the computer."; a row that asks first opens a confirm under itself.
// Pure HTML under Node, and the clicks through a made-up page; every word, key and path here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const settings = require('../web/phone-settings.js');

const PATH_RE = /(^|[\s>"'(=,;])(?:[A-Za-z]:[\\/]|\\\\|\/\/)/;

const row = (key, kind, value, extra = {}) => ({ key, label: extra.label || key, kind, value, remote: 'yes', ...extra });
const viewOf = (group, sections) => ({ v: 1, group, groups: settings.GROUPS.map(g => ({ id: g.id, title: g.title, say: g.say })), sections, at: 1 });
const uiOf = (view, rs = {}) => ({ rm: { settings: { group: view ? view.group : 'account', view, ...rs } } });
const draw = (view, rs) => settings.html(view, uiOf(view, rs));
const rowHtml = (html, key) => {
  const at = html.indexOf(`data-row="${key}"`);
  assert.ok(at >= 0, `the row ${key} is drawn`);
  const end = html.indexOf('</li>', at);
  return html.slice(at, end);
};

const PREFS = viewOf('preferences', [
  { id: 'look', title: 'Look', rows: [row('look.jiggle', 'slider', 0.65, { label: 'Jiggle', min: 0, max: 1.2, step: 0.05 })] },
  { id: 'orbs', title: 'Orbs', say: 'How a new orb starts.', rows: [
    row('workdir', 'text', '~\\Claude', { label: 'Work folder', remote: 'read', why: 'Change it on the computer: a folder is picked there.' }),
    row('orb.userSettings', 'toggle', true, { label: 'Use my own Claude Code settings in orbs' }),
    row('engine.talkKey', 'shown', 'Hold Left Alt', { label: 'Talk key', remote: 'read', why: 'Set on the computer.' }),
    row('live.corner', 'choice', 'tr', { label: 'Corner', options: [{ value: 'tl', label: 'Top left' }, { value: 'tr', label: 'Top right' }, { value: 'bl', label: 'Bottom left' }, { value: 'br', label: 'Bottom right' }] }),
    row('note.text', 'text', 'plain words', { label: 'A note', placeholder: 'Type a note' }),
  ] },
]);

const DEVICES = viewOf('devices', [
  { id: 'phone', title: 'Phone', rows: [
    row('phone.pair', 'button', 'Make a code', { label: 'Pair another device', remote: 'computer', why: 'Pairing happens at the computer, so one lost device never adds another.' }),
    row('phone.connect.dns', 'button', 'Open the DNS page', { label: 'Turn on HTTPS certificates', remote: 'computer', why: 'It opens a browser.' }),
    row('phone.enabled', 'toggle', true, { label: 'Phone page', only: [false], confirm: 'Turn off phone access? Every paired device loses Covort until it is turned on at the computer.' }),
    row('phone.remove.d1', 'button', 'Remove', { label: 'iPhone', self: true, confirm: 'Remove this device? It signs out at once.' }),
    row('phone.remove.d2', 'button', 'Remove', { label: 'iPad', say: 'Last seen 2 hours ago.', confirm: 'Remove iPad? It signs out at once.' }),
    row('phone.code', 'shown', '418 207', { label: 'Code', remote: 'never' }),
    row('phone.connect.qr', 'qr', 'https://example.com/phone', { label: 'Open it on another device', remote: 'read', code: { box: 3, d: 'M1 1h1v1h-1z' } }),
  ] },
]);

const WORKSPACE = viewOf('workspace', [
  { id: 'workspace', title: 'Workspace', rows: [
    row('workspace.restomo.gate', 'choice', 'checks', { label: 'Ship gate', only: ['ask'], options: [{ value: 'checks', label: 'After its checks pass' }, { value: 'ask', label: 'Always ask' }, { value: 'owner', label: 'Each person\'s own rule' }] }),
    row('workspace.restomo.connect', 'button', 'Connect again', { label: 'Connect', remote: 'computer', why: 'Change it on the computer: it opens a GitHub sign-in there.' }),
  ] },
]);

const ACCOUNT = viewOf('account', [
  { id: 'accounts', title: 'Accounts', rows: [
    row('accounts.switchAutomatically', 'toggle', true, { label: 'Switch account by itself', only: [false] }),
    row('accounts.slot.a_one', 'shown', 'Signed in and ready.', { label: 'Main', remote: 'read', say: 'Yours. Weekly limit: 42 percent used.' }),
  ] },
]);

// A page as the plug-in hands one to a module: its ui, setUi, and get and post that answer from a table.
function madeUpPage(ui, answer = () => ({ status: 200, json: {} })) {
  const calls = [];
  const page = {
    ui,
    setUi(patch) { page.ui = { ...page.ui, ...patch }; calls.push(['setUi']); },
    get: async (url, o) => { calls.push(['get', url, o]); return answer('GET', url, undefined, o); },
    post: async (url, body) => { calls.push(['post', url, body]); return answer('POST', url, body); },
    load: () => { calls.push(['load']); },
    sending: async run => { calls.push(['sending']); await run(); },
  };
  return { page, calls, posts: () => calls.filter(c => c[0] === 'post'), gets: () => calls.filter(c => c[0] === 'get') };
}
const el = (act, data = {}, extra = {}) => ({ dataset: { act, ...data }, disabled: false, closest() { return this; }, ...extra });
const settle = () => new Promise(r => setImmediate(r));
const rs = page => page.ui.rm.settings;

test('the group row: five tabs, the open one aria-selected and the only one in the tab order', () => {
  const html = draw(PREFS);
  // the sticky block holds still with a solid ground; only the row inside it scrolls sideways, with its edges faded
  assert.match(html, /<nav class="rs-groups"><div class="rs-scroll"><div class="rs-seg" role="tablist" aria-label="Settings groups">/);
  for (const g of ['account', 'preferences', 'devices', 'workspace', 'context']) assert.match(html, new RegExp(`id="rs-tab-${g}"[^>]*data-act="rm-set-group" data-group="${g}"`));
  assert.match(html, /id="rs-tab-preferences" class="rs-tab" data-act="rm-set-group" data-group="preferences" aria-selected="true" aria-controls="rs-pane" tabindex="0"/);
  assert.match(html, /id="rs-tab-account" class="rs-tab" data-act="rm-set-group" data-group="account" aria-selected="false" aria-controls="rs-pane" tabindex="-1"/);
  assert.match(html, /<div class="rs-pane" id="rs-pane" role="tabpanel" aria-labelledby="rs-tab-preferences">/);
});

test('every word is escaped: labels, says, values, options and sentences', () => {
  const nasty = '<img src=x onerror=alert(1)> & "q"';
  const view = viewOf('preferences', [{ id: 'x', title: nasty, say: nasty, rows: [
    row('a.b', 'shown', nasty, { label: nasty, remote: 'read', say: nasty, why: nasty }),
    row('a.c', 'choice', 'v', { label: nasty, options: [{ value: 'v', label: nasty }, { value: '"><b>', label: 'two' }] }),
    row('a.d', 'text', nasty, { label: nasty, placeholder: nasty }),
  ] }]);
  const html = draw(view, { said: { 'a.b': { tone: 'error', text: nasty } }, confirm: null });
  assert.doesNotMatch(html, /<img|<b>|onerror=alert\(1\)>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;q&quot;/);
});

test('each kind is drawn: a switch, a slider with its number in Consolas, a segmented choice, a list with a check, a text box with Save, a value, a button and a QR code', () => {
  const prefs = draw(PREFS);
  assert.match(rowHtml(prefs, 'orb.userSettings'), /<button type="button" class="rs-switch" role="switch" aria-checked="true" aria-labelledby="rs-l-orb-userSettings" data-act="rm-set-flip" data-key="orb.userSettings"><span class="rs-knob"><\/span><\/button>/);
  const slider = rowHtml(prefs, 'look.jiggle');
  assert.match(slider, /<input type="range" class="rs-range" min="0" max="1.2" step="0.05" value="0.65" aria-labelledby="rs-l-look-jiggle" data-act="rm-set-slide" data-key="look.jiggle" style="--fill:54%">/);
  assert.match(slider, /<output class="num rs-out" data-out="look.jiggle">0.65<\/output>/);
  const list = rowHtml(prefs, 'live.corner');
  assert.match(list, /<div class="rs-list" role="radiogroup" aria-labelledby="rs-l-live-corner">/, 'four options make a list');
  assert.match(list, /role="radio" class="rs-item" aria-checked="true" data-act="rm-set-pick" data-key="live.corner" data-index="1">Top right<svg class="rs-check"/);
  const text = rowHtml(prefs, 'note.text');
  assert.match(text, /<form class="rs-text" data-act="rm-set-text" data-key="note.text" novalidate><input type="text" class="rs-field" name="value" value="plain words" placeholder="Type a note"/);
  assert.match(text, /<button type="submit" class="btn">Save<\/button><\/form>/, 'Save submits the form, as Enter does');
  const gate = rowHtml(draw(WORKSPACE), 'workspace.restomo.gate');
  assert.match(gate, /<div class="rs-segs" role="radiogroup" aria-labelledby="rs-l-workspace-restomo-gate" style="--n:3;--at:0">/, 'three options make a segmented control');
  const devices = draw(DEVICES);
  assert.match(rowHtml(devices, 'phone.remove.d2'), /<button type="button" class="btn rs-btn" data-act="rm-set-press" data-key="phone.remove.d2">Remove<\/button>/);
  assert.match(rowHtml(devices, 'phone.connect.qr'), /<svg class="rc-qr-code" viewBox="0 0 3 3" role="img"/);
  assert.match(rowHtml(draw(ACCOUNT), 'accounts.slot.a_one'), /<span class="rs-label" id="rs-l-accounts-slot-a-one">Main<\/span><span class="rs-value rs-sub">Signed in and ready\.<\/span><span class="rs-say">/,
    'a long value goes under its label, before its say line');
  assert.match(rowHtml(draw(ACCOUNT), 'accounts.slot.a_one'), /<div class="rs-ctl"><\/div>/);
  const short = viewOf('devices', [{ id: 'p', title: 'P', rows: [row('devices.peer.n0', 'shown', 'Online', { label: 'Brady\'s computer', remote: 'read' })] }]);
  assert.match(rowHtml(draw(short), 'devices.peer.n0'), /<div class="rs-ctl"><span class="rs-value">Online<\/span><\/div>/, 'a short one sits beside it');
});

test('numbers in a value or a say line are drawn in Consolas, never inside a word', () => {
  const html = rowHtml(draw(ACCOUNT), 'accounts.slot.a_one');
  assert.match(html, /Weekly limit: <span class="num">42<\/span> percent used\./);
  const word = rowHtml(draw(viewOf('account', [{ id: 's', title: 'S', rows: [row('a.b', 'shown', 'x', { remote: 'read', say: 'Run .\\accounts.ps1 for slot a_2.' })] }])), 'a.b');
  assert.doesNotMatch(word, /class="num"/);
});

test('a read-only row shows its value and its reason, and no control', () => {
  const html = rowHtml(draw(PREFS), 'workdir');
  assert.match(html, /<span class="rs-value">~\\Claude<\/span>/);
  assert.match(html, /<span class="rs-why" id="rs-w-workdir"><svg[^>]*>.*?<\/svg>Change it on the computer: a folder is picked there\.<\/span>/);
  assert.doesNotMatch(html, /<input|<button|<form|data-act=/);
  const talk = rowHtml(draw(PREFS), 'engine.talkKey');
  assert.doesNotMatch(talk, /rs-why/, 'a shown row is a fact: its reason is not repeated on it');
});

test('a computer-only button shows disabled, tied to its reason; it never posts', async () => {
  const html = rowHtml(draw(DEVICES), 'phone.pair');
  assert.match(html, /<button type="button" class="btn rs-btn" disabled aria-describedby="rs-w-phone-pair">Make a code<\/button>/);
  assert.match(html, /Pairing happens at the computer, so one lost device never adds another\./);
  const { page, posts } = madeUpPage(uiOf(DEVICES));
  assert.equal(settings.act(page, el('rm-set-press', { key: 'phone.pair' })), true);
  await settle();
  assert.equal(posts().length, 0);
});

test('Open the DNS page is a link that opens on the device and never reaches the computer', () => {
  const html = rowHtml(draw(DEVICES), 'phone.connect.dns');
  assert.match(html, /<a class="btn rs-btn" href="https:\/\/login\.tailscale\.com\/admin\/dns" target="_blank" rel="noopener noreferrer">Open the DNS page<\/a>/);
  assert.match(html, /Opens on this device\./);
  assert.doesNotMatch(html, /data-act=/);
});

test('this device\'s row says so, and a private row is never drawn', () => {
  const html = draw(DEVICES);
  assert.match(rowHtml(html, 'phone.remove.d1'), /iPhone<span class="rs-tag">This device<\/span>/);
  assert.doesNotMatch(rowHtml(html, 'phone.remove.d2'), /This device/);
  assert.doesNotMatch(html, /phone\.code|418 207/);
});

test('a one-way row draws what it may not take greyed with "Loosen it at the computer."', () => {
  const gate = rowHtml(draw(WORKSPACE), 'workspace.restomo.gate');
  assert.match(gate, /aria-checked="true" data-act="rm-set-pick" data-key="workspace.restomo.gate" data-index="0" disabled>After its checks pass/);
  assert.match(gate, /aria-checked="false" data-act="rm-set-pick" data-key="workspace.restomo.gate" data-index="1">Always ask/);
  assert.match(gate, /data-index="2" disabled>Each person&#39;s own rule/);
  assert.match(gate, /<span class="rs-loosen">Loosen it at the computer\.<\/span>/);
  const on = rowHtml(draw(ACCOUNT), 'accounts.switchAutomatically');
  assert.doesNotMatch(on, /disabled|Loosen/, 'on, it may be turned off from the remote');
  const offView = viewOf('account', [{ id: 'a', title: 'A', rows: [row('accounts.switchAutomatically', 'toggle', false, { only: [false] })] }]);
  const off = rowHtml(draw(offView), 'accounts.switchAutomatically');
  assert.match(off, /aria-checked="false"[^>]*disabled/);
  assert.match(off, /Loosen it at the computer\./);
});

test('a row that asks first opens its confirm in place, under itself, with the action and Cancel', () => {
  const html = rowHtml(draw(DEVICES, { confirm: { key: 'phone.remove.d1', value: true, say: 'Remove this device? It signs out at once.' } }), 'phone.remove.d1');
  assert.match(html, /<div class="rs-confirm" role="group" aria-labelledby="rs-c-phone-remove-d1"><p id="rs-c-phone-remove-d1">Remove this device\? It signs out at once\.<\/p>/);
  assert.match(html, /<button type="button" class="btn" data-act="rm-set-no">Cancel<\/button><button type="button" class="btn rs-danger" data-act="rm-set-yes" data-key="phone.remove.d1">Remove<\/button>/);
  const toggle = rowHtml(draw(DEVICES, { confirm: { key: 'phone.enabled', value: false, say: 'Turn it off?' } }), 'phone.enabled');
  assert.match(toggle, /data-act="rm-set-yes" data-key="phone.enabled">Turn off<\/button>/);
});

test('no path that starts with a drive letter or two slashes ever appears', () => {
  const view = viewOf('preferences', [{ id: 'p', title: 'Paths', say: 'Kept in \\\\server\\share\\pat\\slots.', rows: [
    row('workdir', 'text', 'D:\\work\\pat\\Claude', { label: 'Work folder', remote: 'read', why: 'Folders change at C:\\data\\pat\\x on the computer.' }),
    row('a.b', 'shown', '//server/share/notes', { remote: 'read', say: 'See https://example.com/a for more.' }),
  ] }]);
  const html = draw(view);
  assert.doesNotMatch(html, PATH_RE);
  assert.match(html, /pat\\Claude/, 'a full path keeps its last two parts');
  assert.match(html, /share\/notes/);
  assert.match(html, /https:\/\/example\.com\/a/, 'a web address stays whole');
});

test('a group still loading says so; one that failed says why with Try again; the old group never shows under a new tab', () => {
  assert.match(draw(null), /<p class="rs-wait">Looking at the settings on the computer\.<\/p>/);
  assert.match(settings.html(null, uiOf(null, { error: 'Covort cannot be reached right now.' })), /<p class="rs-error" role="alert">Covort cannot be reached right now\.<\/p><button type="button" class="btn" data-act="rm-set-retry">Try again<\/button>/);
  const switched = settings.html(PREFS, uiOf(PREFS, { group: 'devices' }));
  assert.match(switched, /data-group="devices" aria-selected="true"/);
  assert.doesNotMatch(switched, /data-row="look\.jiggle"/);
  assert.match(switched, /Looking at the settings on the computer\./);
});

test('an empty group says what it says on the computer', () => {
  const html = draw(viewOf('workspace', []));
  assert.match(html, /No workspace is set up on this computer yet\./);
});

test('a switch sends its new value; the answer\'s row is drawn in its place', async () => {
  const saved = row('orb.userSettings', 'toggle', false, { label: 'Use my own Claude Code settings in orbs' });
  const { page, posts, calls } = madeUpPage(uiOf(PREFS), () => ({ status: 200, json: { ok: true, row: saved, at: 2 } }));
  assert.equal(settings.act(page, el('rm-set-flip', { key: 'orb.userSettings' })), true);
  await settle();
  assert.deepEqual(posts(), [['post', '/api/phone/settings', { key: 'orb.userSettings', value: false }]]);
  assert.ok(calls.some(c => c[0] === 'sending'), 'the post runs inside page.sending, so a new shell waits for it');
  assert.match(rowHtml(settings.html(null, page.ui), 'orb.userSettings'), /aria-checked="false"/);
  assert.equal(rs(page).busy, '');
});

test('the slider sends only when it is let go, as a number; moving it only moves its number', async () => {
  const { page, posts } = madeUpPage(uiOf(PREFS), () => ({ status: 200, json: { ok: true, row: PREFS.sections[0].rows[0] } }));
  const out = { textContent: '0.65' };
  const range = el('rm-set-slide', { key: 'look.jiggle' }, { value: '0.8', style: { setProperty() {} }, parentNode: { querySelector: () => out } });
  assert.equal(settings.input(page, range), true);
  assert.equal(out.textContent, '0.80');
  await settle();
  assert.equal(posts().length, 0, 'moving sends nothing');
  assert.equal(settings.change(page, range), true);
  await settle();
  assert.deepEqual(posts(), [['post', '/api/phone/settings', { key: 'look.jiggle', value: 0.8 }]]);
  assert.equal(settings.change(page, el('other', { key: 'look.jiggle' })), false);
});

test('a text row saves on Save and on Enter (the form\'s submit), and a refusal keeps the words in the box', async () => {
  const { page, posts } = madeUpPage(uiOf(PREFS), () => ({ status: 400, json: { error: 'A note takes text of at most 2000 characters on one line.' } }));
  const form = el('rm-set-text', { key: 'note.text' }, { querySelector: () => ({ value: 'new words' }) });
  assert.equal(settings.submit(page, form), true);
  await settle();
  assert.deepEqual(posts(), [['post', '/api/phone/settings', { key: 'note.text', value: 'new words' }]]);
  const html = rowHtml(settings.html(null, page.ui), 'note.text');
  assert.match(html, /value="new words"/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /<p class="rs-said" data-tone="error" role="alert" id="rs-x-note-text">A note takes text of at most 2000 characters on one line\.<\/p>/);
  assert.equal(settings.submit(page, el('rm-set-other', {})), false);
});

test('a choice sends the option picked; the one already picked sends nothing', async () => {
  const { page, posts } = madeUpPage(uiOf(PREFS), () => ({ status: 200, json: { ok: true } }));
  settings.act(page, el('rm-set-pick', { key: 'live.corner', index: '1' }));
  await settle();
  assert.equal(posts().length, 0);
  settings.act(page, el('rm-set-pick', { key: 'live.corner', index: '3' }));
  settings.act(page, el('rm-set-pick', { key: 'live.corner', index: '9' }));
  settings.act(page, el('rm-set-pick', { key: 'live.corner', index: '1e0' }));
  await settle();
  assert.deepEqual(posts().map(p => p[2]), [{ key: 'live.corner', value: 'br' }]);
});

test('a value outside a one-way row\'s only is refused on the device and never sent', async () => {
  const { page, posts } = madeUpPage(uiOf(WORKSPACE));
  settings.act(page, el('rm-set-pick', { key: 'workspace.restomo.gate', index: '2' }));
  await settle();
  assert.equal(posts().length, 0);
  assert.equal(rs(page).said['workspace.restomo.gate'].text, 'Loosen it at the computer.');
  settings.act(page, el('rm-set-pick', { key: 'workspace.restomo.gate', index: '1' }));
  await settle();
  assert.deepEqual(posts()[0][2], { key: 'workspace.restomo.gate', value: 'ask' });
});

test('a row that asks first opens its confirm, sends confirm true on yes, and Cancel closes it', async () => {
  const { page, posts } = madeUpPage(uiOf(DEVICES), () => ({ status: 200, json: { ok: true } }));
  settings.act(page, el('rm-set-press', { key: 'phone.remove.d2' }));
  await settle();
  assert.equal(posts().length, 0, 'the first press only asks');
  assert.deepEqual(rs(page).confirm, { key: 'phone.remove.d2', value: true, say: 'Remove iPad? It signs out at once.' });
  settings.act(page, el('rm-set-no'));
  assert.equal(rs(page).confirm, null);
  settings.act(page, el('rm-set-flip', { key: 'phone.enabled' }));
  settings.act(page, el('rm-set-yes', { key: 'phone.enabled' }));
  await settle();
  assert.deepEqual(posts(), [['post', '/api/phone/settings', { key: 'phone.enabled', value: false, confirm: true }]]);
  assert.equal(rs(page).confirm, null);
});

test('the computer asks for a confirm (409): the confirm opens with its sentence', async () => {
  const { page } = madeUpPage(uiOf(PREFS), () => ({ status: 409, json: { confirm: 'Turn it off? It asks first.' } }));
  settings.act(page, el('rm-set-flip', { key: 'orb.userSettings' }));
  await settle();
  assert.deepEqual(rs(page).confirm, { key: 'orb.userSettings', value: false, say: 'Turn it off? It asks first.' });
});

test('a slow write says "Saving on the computer." under its row until the settings look again', async () => {
  const { page } = madeUpPage(uiOf(WORKSPACE), (method) => (method === 'POST' ? { status: 202, json: { ok: true, pending: true, say: 'Saving on the computer.' } } : { status: 200, json: WORKSPACE }));
  settings.act(page, el('rm-set-pick', { key: 'workspace.restomo.gate', index: '1' }));
  await settle();
  assert.match(rowHtml(settings.html(null, page.ui), 'workspace.restomo.gate'), /<p class="rs-said" data-tone="busy" role="status" id="rs-x-workspace-restomo-gate">Saving on the computer\.<\/p>/);
  await settings.load(page);
  assert.equal(rs(page).said['workspace.restomo.gate'], undefined, 'the new look ends the wait');
});

test('a slow write that then did not take comes back in the next look, and says why under its row', async () => {
  const failed = { ...WORKSPACE, failed: { 'workspace.restomo.gate': 'The workspace could not be written.', 'no.such': 'x' } };
  const { page } = madeUpPage(uiOf(WORKSPACE), method => (method === 'POST' ? { status: 202, json: { ok: true, pending: true, say: 'Saving on the computer.' } } : { status: 200, json: failed }));
  settings.act(page, el('rm-set-pick', { key: 'workspace.restomo.gate', index: '1' }));
  await settle();
  await settings.load(page);
  assert.deepEqual(rs(page).said, { 'workspace.restomo.gate': { tone: 'error', text: 'The workspace could not be written.' } }, 'only for a row it shows');
  assert.match(rowHtml(settings.html(null, page.ui), 'workspace.restomo.gate'), /data-tone="error" role="alert"[^>]*>The workspace could not be written\.<\/p>/);
});

test('a look again sends the ETag of the answer it holds, and a row changed in place from an answer drops it', async () => {
  const tags = [];
  let look = { status: 200, json: PREFS, etag: '"p1"' };
  const changed = { ...PREFS.sections[1].rows[1], value: false };
  const { page } = madeUpPage(uiOf(null, { group: 'preferences' }), (method, url, body, o) => {
    if (method === 'POST') return { status: 200, json: { ok: true, row: changed, at: 2 } };
    tags.push(o && o.etag);
    return look;
  });
  await settings.load(page);
  assert.equal(rs(page).etag, '"p1"');
  look = { status: 304, json: null };
  await settings.load(page);
  assert.deepEqual(tags, ['', '"p1"'], 'an unchanged group costs a 304');
  settings.act(page, el('rm-set-flip', { key: 'orb.userSettings' }));
  await settle();
  assert.equal(rs(page).etag, '', 'the view changed here, so its old tag could hide the same row turned back at the computer');
  await settings.load(page);
  assert.deepEqual(tags, ['', '"p1"', '']);
});

test('a refusal (403) shows its sentence under the row; no answer says nothing changed; 401 hands back to the page', async () => {
  let answer = { status: 403, json: { error: 'Change it on the computer for now.' } };
  const { page, calls } = madeUpPage(uiOf(PREFS), () => answer);
  settings.act(page, el('rm-set-flip', { key: 'orb.userSettings' }));
  await settle();
  assert.equal(rs(page).said['orb.userSettings'].text, 'Change it on the computer for now.');
  answer = { status: 0, json: null };
  settings.act(page, el('rm-set-flip', { key: 'orb.userSettings' }));
  await settle();
  assert.equal(rs(page).said['orb.userSettings'].text, 'Covort cannot be reached right now, so nothing changed.');
  answer = { status: 401, json: { error: 'Pair this device first.' } };
  settings.act(page, el('rm-set-flip', { key: 'orb.userSettings' }));
  await settle();
  assert.ok(calls.some(c => c[0] === 'load'), 'the page looks again and finds it is not paired');
});

test('a key the view does not hold, a row the remote may not change, and a busy row send nothing', async () => {
  const { page, posts } = madeUpPage(uiOf(PREFS, { busy: 'orb.userSettings' }));
  settings.act(page, el('rm-set-flip', { key: 'no.such' }));
  settings.act(page, el('rm-set-flip', { key: 'workdir' }));
  settings.act(page, el('rm-set-flip', { key: 'orb.userSettings' }, { disabled: true }));
  await settle();
  assert.equal(posts().length, 0);
  assert.equal(settings.act(page, el('rm-new-start')), false, 'another module\'s act is not taken');
  assert.equal(settings.act(page, null), false);
});

test('load asks for the group, keeps the newest answer only, keeps the view on a 304 and hands a 401 back', async () => {
  const answers = [];
  const { page, gets, calls } = madeUpPage(uiOf(null, { group: 'account' }), () => new Promise(r => answers.push(r)));
  const first = settings.load(page, 'devices');
  const second = settings.load(page, 'workspace');
  answers[1]({ status: 200, json: WORKSPACE });
  answers[0]({ status: 200, json: DEVICES });
  await Promise.all([first, second]);
  assert.deepEqual(gets().map(g => g[1]), ['/api/phone/settings?group=devices', '/api/phone/settings?group=workspace']);
  assert.equal(rs(page).view.group, 'workspace', 'a late answer for another group never wins');
  const again = settings.load(page);
  answers[2]({ status: 304, json: null });
  await again;
  assert.equal(rs(page).view, WORKSPACE);
  const lost = settings.load(page);
  answers[3]({ status: 401, json: null });
  await lost;
  assert.ok(calls.some(c => c[0] === 'load'));
  const bad = settings.load(page, 'nowhere');
  answers[4]({ status: 200, json: ACCOUNT });
  await bad;
  assert.equal(gets()[4][1], '/api/phone/settings?group=account', 'a group the page does not know is Account');
});

test('a load that fails with nothing shown says why; with the group shown it keeps it', async () => {
  const { page } = madeUpPage(uiOf(null, { group: 'preferences' }), () => ({ status: 503, json: { error: 'Covort cannot be reached right now.' } }));
  await settings.load(page);
  assert.equal(rs(page).error, 'Covort cannot be reached right now.');
  const kept = madeUpPage(uiOf(PREFS), () => ({ status: 0, json: null }));
  await settings.load(kept.page);
  assert.equal(rs(kept.page).view, PREFS);
  assert.equal(rs(kept.page).error, '');
});

test('a tab loads its group; Context loads the context list too; Try again loads again', async () => {
  const { page, gets } = madeUpPage(uiOf(PREFS), (m, url) => ({ status: 200, json: url.startsWith('/api/phone/context') ? { v: 1, groups: [] } : viewOf('context', []) }));
  assert.equal(settings.act(page, el('rm-set-group', { group: 'context' })), true);
  await settle(); await settle();
  assert.deepEqual(gets().map(g => g[1]).sort(), ['/api/phone/context', '/api/phone/settings?group=context']);
  assert.equal(rs(page).group, 'context');
  assert.match(settings.html(null, page.ui), /<div class="rc">/, 'the Context group is drawn by the Context view');
  settings.act(page, el('rm-set-group', { group: 'nowhere' }));
  settings.act(page, el('rm-set-retry'));
  await settle();
  assert.equal(gets().length, 4);
});

test('a settings event looks again at the open group while Settings is the open sheet; another event, or another sheet, is not taken', async () => {
  const { page, gets } = madeUpPage({ ...uiOf(PREFS), sheet: { kind: 'settings', group: 'preferences' } }, () => ({ status: 304, json: null }));
  assert.equal(settings.onEvent(page, 'settings', { at: 3 }), true);
  await settle();
  assert.deepEqual(gets().map(g => g[1]), ['/api/phone/settings?group=preferences']);
  assert.equal(settings.onEvent(page, 'state', {}), false);
  for (const ui of [uiOf(PREFS), { ...uiOf(PREFS), sheet: { kind: 'orb', id: 'o1' } }, {}]) {
    const closed = madeUpPage(ui);
    assert.equal(settings.onEvent(closed.page, 'settings', {}), false, 'Settings closed: nothing asked, though its last view is kept');
    await settle();
    assert.equal(closed.gets().length, 0);
  }
});

test('handed a sheet instead of the route\'s answer, html takes only its group and draws the kept view', () => {
  const kept = { rm: { settings: { view: DEVICES } } };
  assert.match(settings.html({ kind: 'settings', group: 'devices' }, kept), /data-row="phone\.remove\.d1"/);
  assert.match(settings.html({ kind: 'settings', group: 'workspace' }, kept), /data-group="workspace" aria-selected="true"[\s\S]*Looking at the settings on the computer\./);
});

test('Commands shows every key from the commands route, read only, and hides again', async () => {
  const view = viewOf('preferences', [{ id: 'keys', title: 'Keys', rows: [row('commands', 'button', 'Show every key', { label: 'Commands', remote: 'read', press: 'commands' })] }]);
  const list = { v: 1, groups: [{ title: 'Orbs', items: [{ keys: ['Hold Left Alt'], say: 'Talk to the orb under the mouse.' }, { keys: 'Esc', say: 'Stop.' }] }] };
  const { page, gets } = madeUpPage(uiOf(view), () => ({ status: 200, json: list }));
  assert.match(rowHtml(draw(view), 'commands'), /<button type="button" class="btn rs-btn" data-act="rm-set-keys" aria-expanded="false">Show every key<\/button>/);
  settings.act(page, el('rm-set-keys'));
  await settle();
  assert.deepEqual(gets().map(g => g[1]), ['/api/phone/commands']);
  const open = rowHtml(settings.html(null, page.ui), 'commands');
  assert.match(open, /aria-expanded="true">Hide the keys/);
  assert.match(open, /<kbd class="rc-cap">Hold Left Alt<\/kbd>/);
  assert.match(open, /<kbd class="rc-cap">Esc<\/kbd>/);
  settings.act(page, el('rm-set-keys'));
  assert.equal(rs(page).keys, false);
});

test('style adds its styles and the Context view\'s once, and only to a document that can take them', () => {
  const added = [];
  const doc = { head: { append: e => added.push(e) }, getElementById: id => added.find(e => e.id === id) || null, createElement: () => ({}) };
  settings.style(doc);
  settings.style(doc);
  assert.deepEqual(added.map(e => e.id), ['rc-style', 'rs-style']);
  const css = added[1].textContent;
  assert.match(css, /\.rs-switch/);
  assert.match(css, /@container rs \(min-width:620px\)/, 'wide (the docked pane of a window 1,100 px wide), the groups are a list down the left');
  assert.match(css, /prefers-reduced-motion/);
  // Scrolled, the title and Close stay, over the status bar's safe area, and nothing shows above or under the groups.
  assert.match(css, /\.sheet:has\(> \.rs\) > \.sheet-bar\{position:sticky;top:calc\(-1 \* var\(--sheet-pt,10px\)\)/);
  assert.match(css, /\.rs-groups\{position:sticky;top:calc\(var\(--rs-bar,56px\) - 1px\)/);
  assert.doesNotMatch(css, /\.rs-groups\{[^}]*mask-image/, 'the fade is on the row inside, never on the block that covers the rows');
  settings.style(null);
  settings.style({});
});

test('reveal brings the open tab into view, and the group\'s top when the sheet was scrolled past it', () => {
  const seen = [];
  const at = top => ({ scrollIntoView: o => seen.push(o), getBoundingClientRect: () => ({ top }) });
  settings.reveal({ querySelector: () => ({ scrollIntoView: o => seen.push(o) }) });
  settings.reveal({ querySelector: () => null });
  settings.reveal(null);
  assert.deepEqual(seen, [{ block: 'nearest', inline: 'nearest' }]);
  settings.reveal({ querySelector: s => at(s === '.rs' ? -300 : 40) });
  assert.deepEqual(seen.slice(1), [{ block: 'nearest', inline: 'nearest' }, { block: 'start' }]);
  settings.reveal({ querySelector: () => at(12) });
  assert.equal(seen.length, 4, 'a group already in view is not scrolled');
});

test('the words follow the copy rules: full sentences, no em dashes, no exclamation marks', () => {
  const words = [...Object.values(settings.WORDS), ...settings.GROUPS.flatMap(g => [g.title, g.hint, g.say, g.empty])].filter(Boolean);
  for (const w of words) {
    assert.doesNotMatch(w, /[\u2014!]/, w);
  }
  assert.equal(settings.GROUPS.find(g => g.id === 'context').say, 'What every orb is told, read from where it lives. It is never sent anywhere except to your own paired devices, when you open it there.');
});
