'use strict';
// TB decision 2, end to end: a message with new lines shows in the phone's Plain feed whole, with its line breaks. The
// feed's "you" line keeps them (lib/plain-feed.js youText, onWho, phoneSay), as does the phone's feed route
// (lib/phone-orbs.js ITEM.you): runs of spaces and tabs in a line are still one space, no blank line at either end and at
// most one between lines. The secret checks and the clip lengths are exactly as before: a key split by a line break is
// still left out, and a long message is still cut at its length, line breaks counted. Every word here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const F = require('../lib/plain-feed.js');
const statusLib = require('../lib/status.js');
const orbs = require('../lib/phone-orbs.js');
const sheet = require('../web/phone-sheet.js');

const T0 = Date.UTC(2026, 11, 18, 9, 0, 0);
const TYPED = '  Check the tax table.\n\n\n\nThen   move overhead\tabove tax.  \n  Keep the notes.\n\n';
const KEPT = 'Check the tax table.\n\nThen move overhead above tax.\nKeep the notes.';
// A key made at run time, split by a line break, so no file holds it whole.
const SPLIT_KEY = ['Use ', 's' + 'k', '-ant-api03-', 'Q7'.repeat(12), '\n', 'Q7'.repeat(12), ' now'].join('');

function play(lines, feed = F.empty()) {
  let s = statusLib.empty({ id: 'patpc_orb1', name: 'Estimates' });
  let f = feed;
  for (const ev of lines) { s = statusLib.reduce(s, ev, {}); f = F.fold(f, ev, s); }
  return f;
}
const youOf = feed => F.wire(feed).filter(i => i.k === 'you');

test('an orb\'s "you" line keeps its line breaks, its spaces made one and at most one blank line', () => {
  const [you] = youOf(play([{ t: T0, e: 'prompt', task: TYPED }]));
  assert.equal(you.text, KEPT);
  const [one] = youOf(play([{ t: T0, e: 'prompt', task: 'Plan  the\tweek' }]));
  assert.equal(one.text, 'Plan the week', 'one line is as before');
  const [long] = youOf(play([{ t: T0, e: 'prompt', task: `${'word '.repeat(40)}\n${'more '.repeat(70)}` }]));
  assert.ok(long.text.length <= 300 && long.text.endsWith('\u2026'), 'cut at its 300 characters, line breaks counted');
  assert.match(long.text, /\n/);
});

test('the main orb\'s "you" line keeps them too, from its prompt and from the who line\'s whole words', () => {
  const feed = play([{ t: T0, e: 'prompt', task: 'Short start' }, { t: T0 + 1, e: 'who', of: T0, who: 'phone', text: TYPED }], F.empty({ main: true }));
  const [you] = youOf(feed);
  assert.deepEqual([you.who, you.text], ['phone', KEPT]);
  const named = play([{ t: T0, e: 'prompt', task: 'Hi' }, { t: T0 + 1, e: 'who', of: T0, who: 'teammate', name: 'Bo\nBrady', text: 'One\ntwo' }], F.empty({ main: true }));
  assert.deepEqual([youOf(named)[0].name, youOf(named)[0].text], ['Bo Brady', 'One\ntwo'], 'a name is still one line');
});

test('the phone gets the line breaks of a "you" line, and never a key a line break splits, nor more than its length', () => {
  const items = [{ id: 'y1', t: 1, k: 'you', text: KEPT }, { id: 'y2', t: 2, k: 'you', text: SPLIT_KEY },
    { id: 'y3', t: 3, k: 'you', text: `${'a'.repeat(250)}\n${'b'.repeat(250)}` }, { id: 'e1', t: 4, k: 'end', dot: 'ok', text: 'One\ntwo', meta: '' }];
  const out = F.phoneItems(items, 30);
  assert.equal(out[0].text, KEPT);
  assert.equal(out[1].text, '', 'a key split by a line break is still left out');
  assert.ok(out[2].text.length <= 300 && out[2].text.endsWith('\u2026'), out[2].text.length);
  assert.equal(out[3].text, 'One two', 'a summary is still one line');
  const routed = orbs.phoneFeed(items);
  assert.equal(routed[0].text, KEPT, 'the feed route keeps them');
  assert.equal(routed[1].text, '', 'and leaves the split key out');
  assert.ok(routed[2].text.length <= 300, routed[2].text.length);
  assert.equal(orbs.phoneFeed([{ id: 'y', t: 1, k: 'you', text: 'Look at ' + ['C:', 'Us' + 'ers', 'pat', 'notes.txt'].join('\\') + '\nplease' }])[0].text, 'Look at notes.txt\nplease',
    'paths are cut on every line');
});

test('a real multi-line message reaches the phone\'s Plain whole, with its breaks', () => {
  const feed = play([{ t: T0, e: 'prompt', task: TYPED }]);
  const items = orbs.phoneFeed(F.wire(feed));
  const html = sheet.plainHtml({ key: 'pc1_estimates', items, mine: true });
  assert.match(html, /<p class="fd-you" title="Check the tax table\.\n\nThen move overhead above tax\.\nKeep the notes\.">Check the tax table\.\n\nThen move overhead above tax\.\nKeep the notes\.<\/p>/);
  const page = fs.readFileSync(path.join(__dirname, '..', 'phone.html'), 'utf8');
  assert.match(page, /\.plain \.fd-you \{[^}]*white-space:pre-wrap/, 'and the phone draws them');
});
