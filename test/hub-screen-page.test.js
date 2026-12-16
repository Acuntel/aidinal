'use strict';
// The main orb's Needs you list and its Live bar (web/hub-needs.js, wired into hub.html): Approve wakes a moment after
// its line first shows or the window comes to the front, and only Approve; each line escaped, with its buttons and the
// whole message of computer use's Approve; the count on the Needs you tab, orange above 0, muted at 0, with one pulse
// when a line arrives (none under reduced motion); and the Live bar under the tabs while the main orb drives, which
// says when its Approve is in Needs you and has See it to open that tab, and Stop.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const NEEDS = require('../web/hub-needs.js');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8');
const GO = new Set(['answer', 'yes', 'switch-account', 'approve']);
const line = (over = {}) => ({ id: 'l1', kind: 'question', name: 'Price book', say: 'Which column is the list price?', text: 'Price book has a question for you.',
  options: [], buttons: [{ id: 'answer', label: 'Answer', words: true }], color: '#9ad1ff', from: '', ...over });

test('Approve sleeps 700 ms after its line first shows and after the window comes to the front, and only Approve', () => {
  assert.equal(NEEDS.WAKE_MS, 700, 'as the phone and the guard\'s window');
  const approve = { id: 'l1', kind: 'approval' };
  const seen = new Map([['l1', 10000]]);
  assert.equal(NEEDS.approveAsleep(approve, 10300, seen, 0), true, 'just shown');
  assert.equal(NEEDS.approveAsleep(approve, 10800, seen, 0), false, 'awake after 700 ms');
  assert.equal(NEEDS.approveAsleep(approve, 20100, seen, 20000), true, 'the window just came to the front');
  assert.equal(NEEDS.approveAsleep({ id: 'q', kind: 'question' }, 10300, new Map([['q', 10000]]), 0), false, 'only an Approve line');
  const kept = NEEDS.noteApproves([approve, { id: 'l2', kind: 'approval' }, { id: 'q', kind: 'question' }], 12000, seen);
  assert.deepEqual([...kept], [['l1', 10000], ['l2', 12000]], 'a line keeps when it was first seen; a new one is seen now; others are not watched');
  assert.equal(seen.size, 1, 'the map given is not changed');
  const asleep = NEEDS.lineHtml(line({ kind: 'approval', buttons: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }] }), { asleep: true, go: GO });
  assert.match(asleep, /<button type="button" class="btn go" data-b="approve" data-words="" disabled>Approve<\/button>/);
  assert.match(asleep, /data-b="deny" data-words="">Deny<\/button>/, 'Deny never sleeps');
  assert.match(PAGE, /window\.addEventListener\('focus', \(\) => needs\.wake\(\)\)/, 'coming to the front puts it to sleep again');
});

test('a line is escaped, its buttons go where they should, and computer use\'s whole message scrolls in its own box', () => {
  const html = NEEDS.lineHtml(line({ name: '<b>Fable</b>', say: 'Use "A" & B', from: 'Brady', color: '#e3a6ff',
    buttons: [{ id: 'answer', label: 'Answer', words: true }, { id: 'open-mock', label: 'Open the mock' }] }), { asleep: false, go: GO });
  assert.match(html, /^<li class="line k-question" data-id="l1" title="Price book has a question for you\.">/);
  assert.match(html, /<b class="name" style="color:#e3a6ff">&lt;b&gt;Fable&lt;\/b&gt;<\/b><span class="text">Use &quot;A&quot; &amp; B<\/span>/);
  assert.match(html, /class="btn go" data-b="answer" data-words="1">Answer</);
  assert.match(html, /data-b="open-mock" data-words="">Open the mock<svg/, 'a mock opens with the link mark');
  const whole = NEEDS.lineHtml(line({ kind: 'approval', more: 'To: pat@example.com\nMessage: all of it', whole: true, options: ['A'] }), { asleep: false, go: GO });
  assert.match(whole, /<p class="detail whole" tabindex="0" aria-label="The whole message">To: pat@example\.com\nMessage: all of it<\/p>/);
  assert.match(whole, /<ul class="opts" aria-label="Its choices, which you pick in the orb"><li>A<\/li><\/ul>/);
  assert.equal(NEEDS.listHtml([], { go: GO }), '<li class="calm">Nothing needs you right now.</li>');
  assert.equal(NEEDS.listHtml(null, { go: GO }), '<li class="calm">Nothing needs you right now.</li>');
  assert.match(PAGE, /const GO = new Set\(\['answer', 'yes', 'switch-account', 'approve'\]\);/, 'the page names the buttons that go');
});

test('the count on the Needs you tab: orange above 0, muted at 0, one pulse when a line arrives, none under reduced motion', () => {
  assert.deepEqual(NEEDS.countOf(3, 2, false), { text: '3', zero: false, pulse: true });
  assert.deepEqual(NEEDS.countOf(3, 3, false), { text: '3', zero: false, pulse: false });
  assert.deepEqual(NEEDS.countOf(2, 3, false), { text: '2', zero: false, pulse: false }, 'a line going is no news');
  assert.deepEqual(NEEDS.countOf(0, 1, false), { text: '0', zero: true, pulse: false });
  assert.equal(NEEDS.countOf(3, null, false).pulse, false, 'the first count is no arrival');
  assert.equal(NEEDS.countOf(4, 3, true).pulse, false, 'reduced motion');
  assert.deepEqual(NEEDS.countOf(-2, 0, false), { text: '0', zero: true, pulse: false });
  assert.match(PAGE, /<button type="button" role="tab" id="tNeeds"[^>]*>Needs you <span class="count zero" id="count"[^>]*>0<\/span><\/button>/);
  assert.match(PAGE, /\.count\.pulse \{[^}]*animation:/);
  assert.match(PAGE, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.count\.pulse \{ animation:none; \}/);
});

test('the Live bar shows while the main orb drives, says when its Approve is in Needs you with See it, and Stop calls hub.stop', () => {
  assert.deepEqual(NEEDS.liveView({ driving: false, needs: [line({ kind: 'approval' })] }), { shown: false, needs: false, say: '' });
  assert.deepEqual(NEEDS.liveView({ driving: true, needs: [line()] }), { shown: true, needs: false, say: 'The main orb is driving the screen.' });
  assert.deepEqual(NEEDS.liveView({ driving: true, needs: [line(), line({ id: 'a', kind: 'approval' })] }),
    { shown: true, needs: true, say: 'The main orb needs your Approve before it goes on.' });
  assert.deepEqual(NEEDS.liveView(null), { shown: false, needs: false, say: '' });
  for (const w of Object.values(NEEDS.WORDS)) assert.doesNotMatch(w, /—|!|waits/);
  assert.match(PAGE, /<div class="live" id="live" role="status" hidden>[^]*?<button class="see" id="see" type="button"[^>]*>See it<\/button>[^]*?<button class="stop" id="stop" type="button"/);
  assert.match(PAGE, /\$\('#see'\)\.addEventListener\('click', \(\) => setTab\(\{ set: 'needs' \}, true\)\)/, 'See it opens Needs you');
  assert.match(PAGE, /call\('hub\.stop'\)/);
  assert.ok(PAGE.indexOf('id="tabs"') < PAGE.indexOf('id="live"'), 'the bar sits under the tabs');
});
