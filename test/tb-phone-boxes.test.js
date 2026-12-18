'use strict';
// TB decisions 1 to 3 on the phone and any paired device. Every message box (the home's main orb box, an orb sheet's
// box, the terminal's "Type into the terminal" box, the New orb first message) is a textarea that starts one line high
// and grows (web/grow.js), with data-voice on it and data-send on its send button, so the microphone (web/phone-voice.js)
// can sit beside send without changing this markup. Return makes a new line on a touch device; the terminal box keeps a
// new line inside its one paste and takes out every other control character and paste mark. A multi-line message
// shows whole in Plain, its line breaks kept. Every Plain feed carries the Jump to the newest line button, and the page
// and its offline shell load the two new scripts. Pure renders and made-up pages under Node.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const page = require('../web/phone.js');
const sheet = require('../web/phone-sheet.js');
const keys = require('../web/phone-keys.js');
const newOrb = require('../web/phone-new.js');
const phoneServer = require('../lib/phone-server.js');
const { onlineUi, madeUpState } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
const ESC = String.fromCharCode(27);
// A growing box: a textarea one row high that grows, takes a microphone, never sends on Return by itself.
const GROWING = id => new RegExp(`<textarea id="${id}"[^>]*\\brows="1"[^>]*\\bdata-grow\\b[^>]*\\bdata-voice\\b[^>]*>`);

test('the home\'s main orb box is a growing textarea with data-voice, its send button carries data-send', () => {
  const out = page.render(onlineUi(madeUpState()));
  assert.match(out.composer, GROWING('say-text'));
  assert.match(out.composer, /<textarea id="say-text"[^>]*maxlength="2000"/);
  assert.match(out.composer, /<textarea id="say-text"[^>]*enterkeyhint="enter"/, 'Return makes a new line on a phone');
  assert.match(out.composer, /<button type="submit" class="send" data-send aria-label="Send"/);
  assert.doesNotMatch(out.composer, /<input id="say-text"/);
  const off = page.render({ ...onlineUi(madeUpState()), mode: 'offline' });
  assert.match(off.composer, /<textarea id="say-text"[^>]* disabled><\/textarea>/, 'offline the box is still there, but off');
});

test('an orb sheet\'s box and the main orb sheet\'s box grow, with data-voice, and send by data-send', () => {
  const s = madeUpState();
  const orb = s.orbs.find(o => o.own === true);
  const own = sheet.sheetHtml(s, { sheet: { kind: 'orb', id: orb.id, owner: orb.owner, title: orb.name } }, true, () => '#2563eb');
  assert.match(own, GROWING('tell-text'));
  assert.match(own, /<button type="submit" class="send" data-send aria-label="Send"/);
  const main = sheet.sheetHtml({ ...s, main: { running: true, say: '' } }, { sheet: { kind: 'main', id: 'main', title: 'Main orb' } }, true, () => '#2563eb');
  assert.match(main, GROWING('tell-text'));
});

test('every Plain feed on the phone carries the Jump to the newest line button at its foot, hidden until it is scrolled up', () => {
  const s = madeUpState();
  const orb = s.orbs.find(o => o.own === true), theirs = s.orbs.find(o => o.own !== true);
  for (const sh of [{ kind: 'orb', id: orb.id, owner: orb.owner, title: orb.name }, { kind: 'orb', id: theirs.id, owner: theirs.owner, title: theirs.name },
    { kind: 'main', id: 'main', title: 'Main orb' }]) {
    const html = sheet.sheetHtml({ ...s, main: { running: true, say: '' } }, { sheet: sh }, true, () => '#2563eb');
    assert.match(html, /<\/div><div class="jump-bar is-after"><button type="button" class="jump" data-act="jump" aria-label="Jump to the newest line"[^>]*tabindex="-1">/, sh.kind + ': right after the feed, outside what scrolls');
    const at = html.indexOf('class="jump-bar is-after"');
    assert.ok(at > 0 && (at < html.indexOf('class="tell-bar"') || !/tell-bar/.test(html)), 'after the feed, above the box');
  }
  assert.match(page.render(onlineUi({ ...s, main: { running: true, say: '' } })).chat, /class="jump-bar is-after"/, 'and the home\'s main orb panel');
});

test('a message on its way keeps its line breaks, escaped, and the phone shows them whole', () => {
  const lines = [sheet.pendingLine({ id: 'p1', key: 'main', text: 'First line.\nSecond <b>line</b>.', box: 'say' })];
  const html = sheet.plainHtml({ key: 'main', items: [], pending: lines, whole: true });
  assert.match(html, /<p class="fd-you fd-pending is-sending" data-pending="p1"><span class="fd-who">From your phone<\/span>First line\.\nSecond &lt;b&gt;line&lt;\/b&gt;\.<\/p>/);
  assert.match(HTML, /\.plain \.fd-you \{[^}]*white-space:pre-wrap/, 'its line breaks show');
  assert.match(sheet.plainHtml({ key: 'main', items: sheet.chatItems([{ id: 1, who: 'you', text: 'One\nTwo' }]), whole: true }), /One\nTwo/);
});

test('the terminal box is a growing textarea with data-voice, and its send button carries data-send', () => {
  const made = [];
  const el = tag => { const e = { tag, attrs: {}, kids: [], dataset: {}, style: {}, setAttribute(k, v) { e.attrs[k] = v; }, append(...k) { e.kids.push(...k); }, addEventListener() {} }; made.push(e); return e; };
  const pad = keys.createPad({ doc: { createElement: el }, onKey() {}, onLine: () => Promise.resolve(true) });
  const area = made.find(e => e.tag === 'textarea');
  assert.ok(area, 'a textarea');
  assert.equal(pad.input, area);
  assert.deepEqual([area.attrs.rows, area.attrs['data-grow'], area.attrs['data-voice'], area.attrs.enterkeyhint], ['1', '', '', 'enter']);
  assert.deepEqual([area.attrs.autocorrect, area.attrs.autocapitalize, area.attrs.spellcheck], ['off', 'off', 'false'], 'still typed like a terminal');
  const send = made.find(e => e.tag === 'button' && e.type === 'submit');
  assert.equal(send.attrs['data-send'], '');
  assert.equal(made.some(e => e.tag === 'input'), false);
});

test('the terminal box keeps a new line inside its one paste, and takes out every other control character and paste mark', () => {
  const paste = w => `${keys.PASTE_START}${w}${keys.PASTE_END}`;
  assert.deepEqual(keys.lineOf('git status\nand the log'), [{ data: paste('git status\nand the log') }, { wait: keys.ENTER_AFTER_MS }, { data: '\r' }]);
  assert.deepEqual(keys.lineOf('one\r\ntwo\rthree'), [{ data: paste('one\ntwo\nthree') }, { wait: keys.ENTER_AFTER_MS }, { data: '\r' }], 'a CR is a new line, never Enter');
  assert.equal(keys.lineOf(`a${ESC}[201~\nrm -rf build`)[0].data, paste('a\nrm -rf build'), 'an embedded end of paste is taken out');
  assert.equal(keys.lineOf(`a${ESC}${ESC}[201~[201~b`)[0].data, paste('a[201~b'), 'and what is left of a nested one is only words');
  assert.equal(keys.lineOf(`x${String.fromCharCode(0x9b)}201~y\tz`)[0].data, paste('x201~yz'), 'a one-byte CSI and a tab go too');
  assert.deepEqual(keys.lineOf('\n\n'), [{ data: '\r' }], 'only new lines: Enter alone');
  assert.equal(keys.lineOf('\nfirst\n\nsecond\n\n')[0].data, paste('first\n\nsecond'), 'no blank lines at its ends, the ones inside kept');
});

test('the New orb first message is a growing textarea with data-voice in a row of its own; its words still go as one line', () => {
  const html = newOrb.html({ v: 1, items: [], spaces: [], space: '', accounts: [] }, { rm: { newOrb: { text: 'Plan the\nprice book' } } });
  assert.match(html, /<div class="composer rmn-row"><textarea id="rmn-text" name="text" rows="1" data-grow data-voice data-act="rm-new-text" data-keep [^>]*>Plan the\nprice book<\/textarea><\/div>/);
  const added = [];
  newOrb.style({ head: { append: el => added.push(el) }, createElement: () => ({}), getElementById: () => null });
  assert.match(added[0].textContent, /\.rmn textarea\{[^}]*min-height:50px/);
  assert.deepEqual(newOrb.checkWords('Plan the\nprice book'), { ok: true, text: 'Plan the price book' }, 'the first message still goes as one line');
});

test('the page loads the box and the jump button before what uses them, and the offline shell keeps both', () => {
  const at = src => HTML.indexOf(`<script src="${src}"></script>`);
  for (const src of ['/web/grow.js', '/web/jump.js']) assert.ok(at(src) > 0, src);
  assert.ok(at('/web/plain-feed.js') < at('/web/jump.js') && at('/web/jump.js') < at('/web/phone-term.js'), 'jump after the feed, before the terminal');
  assert.ok(at('/web/grow.js') < at('/phone.js'));
  const served = phoneServer.ROUTES.filter(r => r.method === 'GET').map(r => r.path);
  assert.ok(served.includes('/web/grow.js') && served.includes('/web/jump.js'), 'the listener serves both');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'phone-sw.js'), 'utf8');
  assert.match(sw, /'\/web\/grow\.js'/);
  assert.match(sw, /'\/web\/jump\.js'/);
});

test('the boxes keep the approved look: the same radius, colours and type, the send button at the bottom right as a box grows', () => {
  assert.match(HTML, /\.composer \{ display:flex; align-items:flex-end;/);
  assert.match(HTML, /\.composer textarea \{[^}]*min-height:48px;[^}]*border-radius:24px;[^}]*background:var\(--panel\);[^}]*font-size:16px;[^}]*resize:none/);
  assert.match(HTML, /button, input, select, textarea \{ font:inherit; color:inherit; \}/);
  assert.match(HTML, /textarea::placeholder/);
});

const flushAll = async b => { for (let i = 0; i < 3; i++) await b.flush(); };

test('in a page: a multi-line message from the home box shows whole at once, goes whole, and the box empties', async () => {
  const b = bootPage({ win: { CustomEvent: class { constructor(type) { this.type = type; } } } });
  await flushAll(b);
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await flushAll(b);
  b.say('First line.\nSecond line.');
  assert.match(b.parts.chat.innerHTML, /fd-pending is-sending[^>]*>(?:<span[^>]*>[^<]*<\/span>)?First line\.\nSecond line\.<\/p>/, 'drawn at once with its line break');
  assert.equal(b.parts.composer.querySelector('#say-text').value, '', 'the box emptied');
  await flushAll(b);
  const sent = b.fetches.filter(c => c.url === '/api/phone/say');
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(sent[0].init.body).text, 'First line.\nSecond line.');
});
