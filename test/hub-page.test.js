'use strict';
// hub.html, the main orb's page: its chat as the page draws it (talkHtml), read from the page itself and run here with
// the page's own escaping, so the test follows the page. While the main orb works, 'Working on your message.' sits under
// the message it is answering, never under one that still waits for its turn; a message that waits for an account says
// so at the end. Its spacing, read from its own style: text in a bordered or filled box sits at least 8 px inside it,
// the rows of Needs you stay compact, Everyone and Only mine sit 4 px or more inside their round pill, and the head,
// Needs you, the chat and the box stand apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8');
const WORKING = '<p class="msg working">Working on your message.</p>';
const PAUSED = '<p class="msg you">Your message waits for an account. See Needs you.</p>';

// A function of the page's script, whole, by its name: from its first line to the brace that closes it.
function pageFunction(name) {
  const start = PAGE.indexOf(`\nfunction ${name}(`);
  assert.ok(start >= 0, `hub.html has function ${name}`);
  let depth = 0;
  for (let i = PAGE.indexOf('{', start); i < PAGE.length; i++) {
    if (PAGE[i] === '{') depth += 1;
    else if (PAGE[i] === '}' && (depth -= 1) === 0) return PAGE.slice(start + 1, i + 1);
  }
  throw new Error(`function ${name} in hub.html never closes`);
}

function pageTalk() {
  const esc = /^const esc = [^\n]*$/m.exec(PAGE);
  assert.ok(esc, 'hub.html escapes what it draws');
  const source = [esc[0], 'const LINK_ICON = "";', ...['linkLabel', 'msgHtml', 'talkHtml'].map(pageFunction), 'this.talkHtml = talkHtml;'].join('\n');
  const sandbox = {};
  vm.runInNewContext(source, sandbox);
  return sandbox.talkHtml;
}

const msg = (id, who, text, queued = false) => ({ id, who, text, at: id, queued, links: [] });
// The order the page draws: each message by its words, and the working and paused lines by name.
const order = html => [...html.matchAll(/<p class="msg[^"]*">(.*?)<\/p>/g)].map(m => (m[0] === WORKING ? 'WORKING' : m[0] === PAUSED ? 'PAUSED' : m[1].replace(/<[^>]+>/g, '')));

test('while the main orb works, its line sits under the message it is answering, above the ones that wait their turn', () => {
  const talkHtml = pageTalk();
  const chat = [msg(1, 'person', 'Is Brady on the room scan?'), msg(2, 'main', 'Yes. He is on step 2 of 6.'), msg(3, 'phone', 'Then start the summary.', true), msg(4, 'person', 'And the tests.', true)];
  assert.deepEqual(order(talkHtml(chat, true, false)), ['You: Is Brady on the room scan?', 'Yes. He is on step 2 of 6.', 'WORKING',
    'From your phone: Then start the summary.waits for its turn', 'You: And the tests.waits for its turn']);
  assert.deepEqual(order(talkHtml(chat.slice(0, 1), true, false)), ['You: Is Brady on the room scan?', 'WORKING'], 'with none waiting, it is the last line');
  assert.deepEqual(order(talkHtml([chat[2]], true, false)), ['WORKING', 'From your phone: Then start the summary.waits for its turn'], 'never under a message that waits');
});

test('a message that waits for an account says so at the end, and an idle main orb draws only the messages', () => {
  const talkHtml = pageTalk();
  const chat = [msg(1, 'person', 'Check the estimates.'), msg(2, 'main', 'The usage limit was reached.'), msg(3, 'person', 'Try again.', true)];
  assert.deepEqual(order(talkHtml(chat, false, true)), ['You: Check the estimates.', 'The usage limit was reached.', 'You: Try again.waits for its turn', 'PAUSED']);
  assert.deepEqual(order(talkHtml(chat, false, false)), ['You: Check the estimates.', 'The usage limit was reached.', 'You: Try again.waits for its turn']);
  assert.equal(talkHtml(chat, true, true).includes(PAUSED), false, 'working says it all while a turn runs');
});

test('the chat is escaped as the page escapes it', () => {
  const html = pageTalk()([msg(1, 'person', 'Use <b>bold</b> & "quotes".'), msg(2, 'main', '<script>x</script>')], true, false);
  assert.ok(html.includes('You: Use &lt;b&gt;bold&lt;/b&gt; &amp; &quot;quotes&quot;.'), html);
  assert.equal(/<script>|<b>/.test(html), false, html);
});

// ---------- spacing, from the page's own style ----------
const STYLE = (/<style>([^]*?)<\/style>/.exec(PAGE) || [])[1] || '';
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The declarations of the rule with exactly this selector, as { property: value }.
function rule(selector) {
  const found = new RegExp(`(?:^|[\\s;}])${escapeRe(selector)}\\s*\\{([^}]*)\\}`).exec(STYLE);
  assert.ok(found, `hub.html styles ${selector}`);
  return Object.fromEntries(found[1].split(';').map(d => d.split(':')).filter(p => p.length > 1).map(([k, ...v]) => [k.trim(), v.join(':').trim()]));
}

// A padding or margin in px as [top, right, bottom, left], from the last of the rules given that sets it (the cascade
// for an element with all of those classes).
function sides(property, ...selectors) {
  const value = selectors.map(s => rule(s)[property]).filter(Boolean).pop() || '0';
  const n = value.split(/\s+/).map(v => (v === '0' ? 0 : Number((/^(\d+(?:\.\d+)?)px$/.exec(v) || [])[1])));
  assert.ok(n.length <= 4 && n.every(Number.isFinite), `${selectors.join(' then ')} ${property}: ${value}`);
  const [top, right = top, bottom = top, left = right] = n;
  return [top, right, bottom, left];
}
const px = (property, selector) => Number((/^(\d+(?:\.\d+)?)px$/.exec(rule(selector)[property] || '0px') || [])[1]);

test('text in a bordered or filled box sits at least 8 px inside it, and the rows of Needs you stay compact', () => {
  const open = sides('padding', '.line', '.line.open');
  assert.ok(open.every(n => n >= 8), `the open Needs you line, a filled card, holds its text ${open.join(' ')} px from its edge`);
  const reply = sides('padding', '.reply input'), box = sides('padding', '.box');
  assert.ok(reply.every(n => n >= 8), `the answer box holds its words ${reply.join(' ')} px from its border`);
  assert.ok(box.every(n => n >= 8), `the chat box holds its words ${box.join(' ')} px from its border`);
  const views = sides('padding', '.views');
  assert.ok(views.every(n => n >= 3), `Everyone and Only mine sit ${views.join(' ')} px inside their track, as the board draws them`);
  const row = sides('padding', '.line');
  assert.ok(row[0] <= 6 && row[2] <= 6, `a closed line stays a compact row: ${row.join(' ')} px`);
});

// The Workspace board draws the pressed Everyone segment as tall as a Needs you button, with round ends, in a track that
// is round too. Its height here is its line box (font size times line height) and its padding.
test('Everyone and Only mine hold their words 4 px or more inside their pill, and the pill and its track keep round ends', () => {
  const seg = sides('padding', '.views button'), track = sides('padding', '.views')[0];
  assert.ok(seg[0] >= 4 && seg[2] >= 4, `Everyone and Only mine hold their words ${seg[0]} and ${seg[2]} px from the top and bottom of their pill`);
  assert.ok(seg[1] >= 12 && seg[3] >= 12, `Everyone and Only mine hold their words ${seg[1]} and ${seg[3]} px from the ends of their pill`);
  const own = rule('.views button'), height = px('font-size', '.views button') * Number(own['line-height']) + seg[0] + seg[2];
  assert.ok(height > 0, `the pill's height comes from its own style: ${JSON.stringify(own)}`);
  const radius = px('border-radius', '.views button'), outer = px('border-radius', '.views'), trackHeight = height + 2 * track + 2;
  assert.ok(radius >= height / 2, `the pill is ${height} px tall with a ${radius} px radius, so its ends are not round`);
  assert.ok(outer >= trackHeight / 2, `the track is ${trackHeight} px tall with a ${outer} px radius, so its ends are not round`);
});

test('the head, Needs you, the chat and the box stand apart, with less space under a heading than above it', () => {
  const head = px('padding-bottom', '.head'), rule0 = sides('margin', '.rule'), boxTop = px('margin-top', '.box');
  assert.ok(head >= 12, `the head is ${head} px above Needs you`);
  assert.ok(rule0[0] >= 12 && rule0[2] >= 12, `the rule between Needs you and the chat has ${rule0[0]} and ${rule0[2]} px round it`);
  assert.ok(boxTop >= 12, `the chat box is ${boxTop} px below the chat`);
  const underHeading = sides('margin', '.asks h2')[2];
  assert.ok(underHeading < head && underHeading <= 8, `Needs you's heading has ${underHeading} px under it and ${head} px above it`);
});
