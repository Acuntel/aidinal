'use strict';
// hub.html, the main orb's page: its chat as the page draws it (talkHtml), read from the page itself and run here with
// the page's own escaping, so the test follows the page. While the main orb works, 'Working on your message.' sits under
// the message it is answering, never under one that still waits for its turn; a message that waits for an account says
// so at the end.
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
