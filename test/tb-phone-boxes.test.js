'use strict';
// TB decisions 1 to 3 on the phone and any paired device. Every message box (the home's main orb box, an orb sheet's
// box, the New orb first message) is a textarea that starts one line high and grows (web/grow.js), with data-voice on
// it and data-send on its send button, so the microphone (web/phone-voice.js) can sit beside send without changing this
// markup; since PY decision 8 the textarea, its + and send share one field, the visible box, and since TD (decision 13,
// contract C8) that box is the terminal's own (web/phone-compose.js sizes the words; the microphone writes into a hidden
// voice box beside send). Return makes a new line on a touch device. The terminal has no box since PX decision 4 (it is typed straight
// into); its microphone's words keep a new line inside their one paste, with no Enter, and every other control
// character and paste mark is taken out. A multi-line message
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
// A growing box (TD contract C8): the words a textarea one row high that web/phone-compose.js grows, with no grow or
// voice mark of their own, and in the same form the hidden voice box the microphone writes into.
const WORDS_BOX = id => new RegExp(`<textarea class="msg-words" id="${id}"[^>]*\\brows="1"[^>]*>`);
const VOICE_BOX = act => new RegExp(`<textarea class="msg-voice-box vh" id="${act}-voice" data-voice="plain"`);
function growing(html, act) {
  const id = `${act}-text`, words = WORDS_BOX(id).exec(html);
  assert.ok(words, `${id}: the words, one row high`);
  assert.doesNotMatch(words[0], /\bdata-grow\b|\bdata-voice\b/, `${id}: no grow or voice mark on the words`);
  const form = html.slice(html.lastIndexOf('<form', words.index), html.indexOf('</form>', words.index));
  assert.match(form, VOICE_BOX(act), `${id}: the hidden voice box in the same form`);
}

test('the home\'s main orb box is a growing textarea with the hidden voice box beside it, its send button carries data-send', () => {
  const out = page.render(onlineUi(madeUpState()));
  growing(out.composer, 'say');
  assert.match(out.composer, /<textarea class="msg-words" id="say-text"[^>]*maxlength="2000"/);
  assert.match(out.composer, /<textarea class="msg-words" id="say-text"[^>]*enterkeyhint="enter"/, 'Return makes a new line on a phone');
  assert.match(out.composer, /<button type="submit" class="send" data-send aria-label="Send"/);
  assert.doesNotMatch(out.composer, /<input id="say-text"/);
  const off = page.render({ ...onlineUi(madeUpState()), mode: 'offline' });
  assert.match(off.composer, /<textarea class="msg-words" id="say-text"[^>]* disabled><\/textarea>/, 'offline the box is still there, but off');
});

test('an orb sheet\'s box and the main orb sheet\'s box grow, with the hidden voice box, and send by data-send', () => {
  const s = madeUpState();
  const orb = s.orbs.find(o => o.own === true);
  const own = sheet.sheetHtml(s, { sheet: { kind: 'orb', id: orb.id, owner: orb.owner, title: orb.name } }, true, () => '#2563eb');
  growing(own, 'tell');
  assert.match(own, /<button type="submit" class="send" data-send aria-label="Send"/);
  const main = sheet.sheetHtml({ ...s, main: { running: true, say: '' } }, { sheet: { kind: 'main', id: 'main', title: 'Main orb' } }, true, () => '#2563eb');
  growing(main, 'tell');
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

test('the terminal keeps no box of its own (PX decision 4): the key pad is gone, and the microphone\'s words keep a new line inside their one paste, with no Enter', () => {
  assert.equal(keys.createPad, undefined, 'no key bar and no "Type into the terminal" box');
  assert.equal(keys.lineOf, undefined);
  const paste = w => `${keys.PASTE_START}${w}${keys.PASTE_END}`;
  assert.equal(keys.pasteOf('git status\nand the log'), paste('git status\nand the log'));
  assert.equal(keys.pasteOf('one\r\ntwo\rthree'), paste('one\ntwo\nthree'), 'a CR is a new line, never Enter');
  assert.equal(keys.pasteOf(`a${ESC}[201~\nrm -rf build`), paste('a\nrm -rf build'), 'an embedded end of paste is taken out');
  assert.equal(keys.pasteOf(`a${ESC}${ESC}[201~[201~b`), paste('a[201~b'), 'and what is left of a nested one is only words');
  assert.equal(keys.pasteOf(`x${String.fromCharCode(0x9b)}201~y\tz`), paste('x201~yz'), 'a one-byte CSI and a tab go too');
  assert.equal(keys.pasteOf('\n\n'), '', 'only new lines: nothing');
  assert.equal(keys.pasteOf('\nfirst\n\nsecond\n\n'), paste('first\n\nsecond'), 'no blank lines at its ends, the ones inside kept');
});

test('the New orb first message is a growing textarea with data-voice in a row of its own; its words still go as one line', () => {
  const html = newOrb.html({ v: 1, items: [], spaces: [], space: '', accounts: [] }, { rm: { newOrb: { text: 'Plan the\nprice book' } } });
  assert.match(html, /<div class="composer rmn-row"><textarea id="rmn-text" name="text" rows="1" data-grow data-voice data-act="rm-new-text" data-keep [^>]*>Plan the\nprice book<\/textarea><\/div>/);
  const added = [];
  newOrb.style({ head: { append: el => added.push(el) }, createElement: () => ({}), getElementById: () => null });
  assert.match(added[0].textContent, /\.rmn textarea\{[^}]*min-height:36px/, 'a bare line inside the row, which has the field look (PY decision 8)');
  assert.match(added[0].textContent, /\.rmn \.rmn-row\{[^}]*min-height:48px;[^}]*border-radius:24px/);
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

test('the boxes keep the approved look in one box (PY decision 8, TD decision 13): the same radius, colours and type, send at the bottom right as a box grows', () => {
  const rules = require('../web/phone-compose.js').STYLE.split('}').map(r => r.trim());
  const box = rules.find(r => r.startsWith('form.composer .msg-box{')), words = rules.find(r => r.startsWith('form.composer .msg-words{'));
  for (const want of ['border-radius:24px', 'border:1px solid var(--edge)', 'background:var(--panel)', 'min-height:48px', 'align-items:end']) assert.ok(box.includes(want), want);
  for (const want of ['font-size:16px', 'line-height:22px', 'background:transparent', 'resize:none']) assert.ok(words.includes(want), want);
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
