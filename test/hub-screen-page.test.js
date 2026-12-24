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
const GO = new Set(['answer', 'yes', 'switch-account', 'approve', 'join']);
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
  assert.match(PAGE, /const GO = new Set\(\['answer', 'yes', 'switch-account', 'approve', 'join', 'start-again'\]\);/, 'the page names the buttons that go');
  const join = NEEDS.lineHtml(line({ kind: 'notice', text: 'GitHub user pat-dev invited you to Restomo in example-org.', say: '',
    buttons: [{ id: 'join', label: 'Join' }, { id: 'dismiss', label: 'Dismiss' }] }), { asleep: false, go: GO });
  assert.match(join, /class="btn go" data-b="join" data-words="">Join</, 'Join draws mint, as the one to press');
  assert.match(join, /class="btn" data-b="dismiss" data-words="">Dismiss</);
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

// ---------- the list kept in the page, on a stand-in DOM that reads only what createNeeds draws ----------
class Classes {
  constructor() { this.on = new Set(); }
  add(c) { this.on.add(c); } remove(c) { this.on.delete(c); } contains(c) { return this.on.has(c); }
  toggle(c, want) { if (want === undefined ? !this.on.has(c) : want) this.on.add(c); else this.on.delete(c); }
}
const node = extra => ({ classList: new Classes(), heard: {}, addEventListener(n, fn) { (this.heard[n] = this.heard[n] || []).push(fn); }, ...extra });
function page() {
  const doc = { activeElement: null };
  const li = (id, html) => {
    const it = node({ dataset: { id }, form: null, buttons: [...html.matchAll(/data-b="([^"]*)" data-words="([^"]*)"/g)].map(m => ({ dataset: { b: m[1], words: m[2] }, hidden: false })) });
    it.append = f => { it.form = f; f.owner = it; };
    it.querySelector = sel => it.buttons.find(b => sel.includes(`"${b.dataset.b}"`)) || null;
    return it;
  };
  const list = node({ scrollHeight: 300, scrollTop: 0, clientHeight: 120, lines: [], drawn: 0 });
  Object.defineProperty(list, 'innerHTML', { set(h) { list.drawn += 1; list.lines = [...h.matchAll(/<li class="line[^"]*" data-id="([^"]*)"[^>]*>([^]*?)<\/li>/g)].map(m => li(m[1], m[2])); } });
  const forms = () => list.lines.map(l => l.form).filter(Boolean);
  list.querySelector = () => (forms()[0] || {}).input || null;
  list.querySelectorAll = sel => ({ '.line': list.lines, '.reply': forms(), '.line.open': list.lines.filter(l => l.classList.contains('open')) }[sel] || []);
  doc.createElement = () => {
    const f = node({ className: '', input: null, remove() { if (f.owner) f.owner.form = null; } });
    Object.defineProperty(f, 'innerHTML', { set(h) { f.input = node({ value: '', placeholder: (/placeholder="([^"]*)"/.exec(h) || [])[1], focus() { doc.activeElement = f.input; } }); } });
    f.querySelector = () => f.input;
    return f;
  };
  return { doc, list, count: node({ textContent: '', offsetWidth: 17 }) };
}
function needsOf(answers = {}) {
  const p = page(), calls = [], told = [], seen = { refresh: 0, reply: 0 };
  const call = (name, payload) => { calls.push([name, payload]); return Promise.resolve(answers[name] || { ok: true }); };
  const n = NEEDS.createNeeds({ doc: p.doc, list: p.list, count: p.count, call, tell: (w, bad) => told.push([w, Boolean(bad)]), go: GO,
    refresh: () => { seen.refresh += 1; }, still: () => false, hint: () => 'Hold anywhere or hold Alt to talk', onReply: () => { seen.reply += 1; } });
  const click = (id, b) => p.list.heard.click[0]({ target: { closest: s => (s.startsWith('button') ? p.list.lines.find(l => l.dataset.id === id).buttons.find(x => x.dataset.b === b) : p.list.lines.find(l => l.dataset.id === id)) } });
  return { ...p, n, calls, told, seen, click };
}
const tick = () => new Promise(r => setImmediate(r));
const ASK = line({ id: 'q1', buttons: [{ id: 'answer', label: 'Answer', words: true }] });
const MOCK = line({ id: 'm1', kind: 'finished', buttons: [{ id: 'open-mock', label: 'Open mock' }] });

test('the list draws again only when it changed, its count pulses once when a line arrives, and its edge fades', () => {
  const r = needsOf();
  r.n.render({ needs: [ASK], needsCount: 1 });
  assert.equal(r.count.textContent, '1');
  assert.equal(r.count.classList.contains('pulse'), false, 'the first count is no arrival');
  assert.ok(r.list.classList.contains('fade-bottom'), 'more below than it shows');
  r.n.render({ needs: [ASK], needsCount: 1 });
  assert.equal(r.list.drawn, 1, 'the same lines are not drawn again');
  r.n.render({ needs: [ASK, MOCK], needsCount: 2 });
  assert.equal(r.list.drawn, 2);
  assert.ok(r.count.classList.contains('pulse'));
  r.n.render({ needs: [], needsCount: 0 });
  assert.ok(r.count.classList.contains('zero'));
});

test('an answer opens in place with its box focused, keeps its words through a redraw, and goes through hub.act', async () => {
  const r = needsOf();
  r.n.render({ needs: [ASK, MOCK], needsCount: 2 });
  r.click('q1', 'answer');
  const box = r.n.input();
  assert.ok(box && r.n.replyFocused() && r.n.replyOpen(), 'the box is open and focused');
  assert.equal(box.placeholder, 'Hold anywhere or hold Alt to talk');
  assert.equal(r.list.lines[0].buttons[0].hidden, true, 'the box is the answer now');
  assert.ok(r.seen.reply >= 1, 'the page hears the box open');
  box.value = 'Column B';
  r.n.render({ needs: [ASK, MOCK, line({ id: 'n2' })], needsCount: 3 });
  assert.equal(r.n.input().value, 'Column B', 'a redraw keeps the words');
  assert.ok(r.n.replyFocused(), 'and the focus');
  r.n.input().heard.keydown[0]({ key: 'Escape' });
  assert.equal(r.n.replyOpen(), false, 'Escape closes it');
  r.click('q1', 'answer');
  r.n.input().value = 'Column B';
  r.list.lines[0].form.heard.submit[0]({ preventDefault() {} });
  await tick();
  assert.deepEqual(r.calls, [['hub.act', { id: 'q1', button: 'answer', words: 'Column B' }]]);
  assert.deepEqual(r.told, [['', false]]);
  assert.equal(r.seen.refresh, 1);
});

test('a button with no words goes at once, and a refusal is said in its own words', async () => {
  const r = needsOf({ 'hub.act': { ok: false, why: 'That line is gone.' } });
  r.n.render({ needs: [MOCK], needsCount: 1 });
  r.click('m1', 'open-mock');
  await tick();
  assert.deepEqual(r.calls, [['hub.act', { id: 'm1', button: 'open-mock' }]]);
  assert.deepEqual(r.told, [['That line is gone.', true]]);
});

test('Approve wakes by itself after its moment, and sleeps again when the window comes to the front', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 50000 });
  const r = needsOf();
  const approve = line({ id: 'a1', kind: 'approval', buttons: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }] });
  r.n.render({ needs: [approve], needsCount: 1 });
  assert.equal(r.list.drawn, 1);
  t.mock.timers.tick(NEEDS.WAKE_MS + 20);
  assert.equal(r.list.drawn, 2, 'drawn again awake');
  r.n.wake();
  assert.equal(r.list.drawn, 3, 'asleep again at the front');
  t.mock.timers.tick(NEEDS.WAKE_MS + 20);
  assert.equal(r.list.drawn, 4);
});
