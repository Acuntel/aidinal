'use strict';
// web/phone-term-status.js (TC decision 12, C13): the phone terminal's status line under Covort's box, one line with
// the four live facts the terminal stream's meter event carries: "{model} · {tokens} tokens · {effort} effort ·
// {percent} context". Tokens as the computer's footer prints them (lib/statusline.js), but 1.0M where it reads 1000.0k;
// percent whole, half up, and <1% above 0; a missing fact is left out with its separator; off says Covort's sentence;
// none and stopped leave the line empty at its height. A screen reader hears full sentences on demand (no live
// region), and everything is set as text. The document is a stand-in; every name and number is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { fakeWindow } = require('./fixtures/phone/voice-dom');
const statusline = require('../lib/statusline.js');

const ST = require('../web/phone-term-status.js');

const SOURCE = path.join(__dirname, '..', 'web', 'phone-term-status.js');
const OFF = 'Covort\'s status line is turned off.';
const LIVE = Object.freeze({ v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });
const textOf = parts => parts.map(p => p.text).join('');

// A stand-in document with a head and getElementById, for style(doc).
function page() {
  const { doc } = fakeWindow();
  doc.head = doc.createElement('head');
  doc.documentElement.append(doc.head);
  doc.getElementById = id => doc.documentElement.querySelector(`#${id}`);
  return doc;
}

// What lib/statusline.js prints for that many tokens: its line is "<model>  <tokens> tokens".
async function printed(tokens) {
  const stdin = new PassThrough();
  stdin.end(JSON.stringify({ model: { display_name: 'Opus 5.6' }, context_window: { total_input_tokens: tokens, total_output_tokens: 0 } }));
  let out = '';
  await statusline.main(stdin, { write: s => { out += s; } }, {});
  return /^Opus 5\.6 {2}(\S+) tokens\n$/.exec(out)[1];
}

test('tokensText prints tokens as the computer\'s footer does, except 1.0M where the footer reads 1000.0k', async () => {
  const cases = [[0, '0'], [812, '812'], [999, '999'], [1000, '1.0k'], [151348, '151.3k'], [999949, '999.9k'], [999950, '1.0M'], [999999, '1.0M'], [1234567, '1.2M']];
  for (const [n, want] of cases) assert.equal(ST.tokensText(n), want, String(n));
  for (const n of [0, 812, 151348, 999949, 1234567]) assert.equal(ST.tokensText(n), await printed(n), `${n} matches the computer`);
  assert.equal(await printed(999950), '1000.0k', 'the one deliberate difference');
});

test('percentText is whole and rounded half up, with <1% above 0 and under 1, and nothing for no number', () => {
  assert.equal(ST.percentText(0), '0%');
  assert.equal(ST.percentText(0.4), '<1%');
  assert.equal(ST.percentText(0.9), '<1%');
  assert.equal(ST.percentText(1), '1%');
  assert.equal(ST.percentText(15.5), '16%');
  assert.equal(ST.percentText(15.4), '15%');
  assert.equal(ST.percentText(100), '100%');
  assert.equal(ST.percentText(null), '');
  assert.equal(ST.percentText('15'), '');
});

test('lineOf gives the four facts in order, numbers apart from words, and the sentences a screen reader hears', () => {
  const { parts, heard } = ST.lineOf(LIVE);
  assert.equal(textOf(parts), 'Opus 5.6 · 151.3k tokens · xhigh effort · 15% context');
  assert.deepEqual(parts.map(p => p.kind), ['model', 'sep', 'num', 'word', 'sep', 'word', 'drop', 'sep', 'num', 'word']);
  assert.deepEqual(parts.filter(p => p.kind === 'num').map(p => p.text), ['151.3k', '15%']);
  assert.equal(parts.find(p => p.kind === 'drop').text, ' effort', 'the word that drops under 320 px; xhigh stays');
  assert.equal(heard, 'Model: Opus 5.6. 151,348 tokens. Effort: xhigh. 15 percent of the context used.');
});

test('each missing fact is left out with its separator', () => {
  const line = more => textOf(ST.lineOf({ ...LIVE, ...more }).parts);
  assert.equal(line({ context: null }), 'Opus 5.6 · 151.3k tokens · xhigh effort');
  assert.equal(line({ effort: '' }), 'Opus 5.6 · 151.3k tokens · 15% context');
  assert.equal(line({ model: '' }), '151.3k tokens · xhigh effort · 15% context');
  assert.equal(line({ model: '', effort: '', context: null }), '151.3k tokens');
  assert.equal(line({ tokens: 0, context: null }), 'Opus 5.6 · 0 tokens · xhigh effort', 'before the first answer: 0 tokens, no context');
  assert.equal(ST.lineOf({ ...LIVE, model: '', effort: '', context: null }).heard, '151,348 tokens.');
  assert.equal(ST.lineOf({ ...LIVE, context: 0.4 }).heard.split('. ').pop(), 'Under 1 percent of the context used.');
  assert.equal(ST.lineOf({ ...LIVE, context: 0 }).heard.split('. ').pop(), '0 percent of the context used.');
  assert.equal(ST.lineOf({ ...LIVE, tokens: 1234567 }).heard.split('. ')[1], '1,234,567 tokens');
});

test('off says Covort\'s sentence; none, stopped and anything that is not a payload say nothing', () => {
  assert.deepEqual(ST.lineOf({ v: 1, live: false, why: 'off' }), { parts: [{ kind: 'word', text: OFF }], heard: OFF });
  const nothing = { parts: [], heard: '' };
  [{ v: 1, live: false, why: 'none' }, { v: 1, live: false, why: 'stopped' }, null, 'live', { v: 2, live: true, model: 'Opus 5.6', tokens: 1, effort: '', context: null },
    { ...LIVE, tokens: -1 }, { ...LIVE, tokens: 1.5 }, { ...LIVE, tokens: 2e12 }, { ...LIVE, effort: 'X HIGH' }, { ...LIVE, context: 1000 }, { ...LIVE, context: '15' },
    { ...LIVE, model: 'M'.repeat(41) }, { ...LIVE, model: 'pat@example.com' }, { ...LIVE, model: '$0.42' }, { ...LIVE, model: 'a\u0007b' }, { v: 1, live: false, why: 'gone' }]
    .forEach(p => assert.deepEqual(ST.lineOf(p), nothing, JSON.stringify(p)));
  assert.equal(ST.stateOf({ ...LIVE, tokens: -1 }), 'none');
  assert.equal(ST.stateOf(LIVE), 'live');
  assert.equal(ST.stateOf({ v: 1, live: false, why: 'stopped' }), 'stopped');
});

test('the element: a paragraph with the seen line hidden from screen readers and the heard sentences beside it, no live region', () => {
  const doc = page();
  const s = ST.createTermStatus({ doc });
  assert.equal(s.el.tagName, 'P');
  assert.ok(s.el.classList.contains('term-status'));
  assert.equal(s.el.getAttribute('data-state'), 'none', 'empty until told');
  const line = s.el.querySelector('.term-status-line');
  const heard = s.el.querySelector('.vh');
  assert.equal(line.getAttribute('aria-hidden'), 'true');
  assert.ok(heard);
  [s.el, line, heard].forEach(e => { assert.equal(e.getAttribute('role'), null); assert.equal(e.getAttribute('aria-live'), null); });
  s.set(LIVE);
  assert.equal(s.el.getAttribute('data-state'), 'live');
  assert.deepEqual(line.children.map(c => [c.className, c.textContent]), [
    ['term-status-model', 'Opus 5.6'], ['term-status-sep', ' · '], ['term-status-num', '151.3k'], ['term-status-word', ' tokens'], ['term-status-sep', ' · '],
    ['term-status-word', 'xhigh'], ['term-status-word term-status-drop', ' effort'], ['term-status-sep', ' · '], ['term-status-num', '15%'], ['term-status-word', ' context']]);
  assert.equal(heard.textContent, 'Model: Opus 5.6. 151,348 tokens. Effort: xhigh. 15 percent of the context used.');
  s.set({ v: 1, live: false, why: 'off' });
  assert.equal(s.el.getAttribute('data-state'), 'off');
  assert.deepEqual(line.children.map(c => c.textContent), [OFF]);
  assert.equal(heard.textContent, OFF);
  s.set({ v: 1, live: false, why: 'stopped' });
  assert.equal(s.el.getAttribute('data-state'), 'stopped');
  assert.deepEqual(line.children, []);
  assert.equal(heard.textContent, '');
});

test('a bad payload is treated as none; words are text, never markup', () => {
  const doc = page();
  const s = ST.createTermStatus({ doc });
  s.set(LIVE);
  s.set({ ...LIVE, cost: 0.42, model: 'pat@example.com' });
  assert.equal(s.el.getAttribute('data-state'), 'none');
  assert.deepEqual(s.el.querySelector('.term-status-line').children, []);
  s.set({ ...LIVE, model: '<b>Opus</b' });
  assert.equal(s.el.getAttribute('data-state'), 'none', 'a slash is never a model');
  s.set({ ...LIVE, model: '<b>Opus' });
  assert.equal(s.el.querySelector('.term-status-model').textContent, '<b>Opus');
  assert.ok(s.el.all().every(e => e.innerHTML === ''), 'nothing is set as markup');
  assert.doesNotMatch(fs.readFileSync(SOURCE, 'utf8'), /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('stale dims the last line until the next replay unstales it; stop leaves it as it is', () => {
  const doc = page();
  const s = ST.createTermStatus({ doc });
  s.set(LIVE);
  s.stale(true);
  assert.equal(s.el.hasAttribute('data-stale'), true);
  assert.equal(s.el.querySelector('.term-status-num').textContent, '151.3k', 'the last line stays');
  s.stale(false);
  assert.equal(s.el.hasAttribute('data-stale'), false);
  s.stop();
  s.set({ v: 1, live: false, why: 'off' });
  s.stale(true);
  assert.equal(s.el.getAttribute('data-state'), 'live', 'a stopped status line changes no more');
  assert.equal(s.el.hasAttribute('data-stale'), false);
});

test('the same payload twice draws once', () => {
  const doc = page();
  const s = ST.createTermStatus({ doc });
  s.set(LIVE);
  const first = s.el.querySelector('.term-status-num');
  s.set({ ...LIVE });
  assert.equal(s.el.querySelector('.term-status-num'), first, 'nothing redrawn');
  s.set({ ...LIVE, tokens: 151349 });
  assert.notEqual(s.el.querySelector('.term-status-num'), first);
});

test('its look is added once: one line 16 px tall with its height kept, numbers tabular, the word effort dropped under 320 px, the model alone cut', () => {
  const doc = page();
  ST.createTermStatus({ doc });
  ST.createTermStatus({ doc });
  const styles = doc.head.querySelectorAll('style');
  assert.equal(styles.length, 1);
  assert.equal(styles[0].id, 'aidinal-phone-term-status');
  const css = ST.STYLE;
  assert.equal(styles[0].textContent, css);
  assert.match(css, /\.term-status\{[^}]*height:16px;[^}]*margin:6px 0 0;[^}]*padding:0 8px;/);
  // a child of the frame's column flexbox that never gives up its 16 px when the frame is short (decision 12)
  assert.match(css, /\.term-status\{[^}]*flex:none;/);
  assert.match(css, /\.term-status\{[^}]*font:11\.5px\/16px "Segoe UI"/);
  assert.match(css, /\.term-status\{[^}]*white-space:nowrap/);
  assert.match(css, /\.term-status\{[^}]*container-type:inline-size/);
  assert.match(css, /\.term-status-num\{[^}]*font-family:Consolas,[^}]*monospace;[^}]*font-variant-numeric:tabular-nums;[^}]*color:var\(--soft\)/);
  assert.match(css, /\.term-status\{[^}]*color:var\(--muted\)/);
  assert.match(css, /@container \(max-width:319\.98px\)\{\.term-status-drop\{display:none\}\}/);
  assert.match(css, /\.term-status-line>\.term-status-model\{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis\}/);
  assert.match(css, /\.term-status\[data-stale\]\{opacity:\.55\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.term-status\{transition:none\}\}/);
  assert.doesNotMatch(css, /!important|animation/);
  assert.equal(ST.style(null), false);
  assert.equal(ST.style({}), false);
});

test('without a document there is nothing to make', () => {
  assert.throws(() => ST.createTermStatus({}), /needs the page/);
  assert.throws(() => ST.createTermStatus(), /needs the page/);
});
