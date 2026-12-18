'use strict';
// RM3 (2026-12-16): on the computer's Settings page, a change made from a paired device shows "Changed from iPhone."
// under its row for 8 seconds (web/settings.js), from the settings.changed event the settings part sends with the key
// and the device. A change made on the computer itself takes the line away at once. The page is plain functions and a
// made-up document; the clock is the test's own, and nothing opens a window.
const test = require('node:test');
const assert = require('node:assert/strict');
const page = require('../web/settings');

const SHOWN_MS = 8000;
const SAMPLE = Object.freeze([{ id: 'look', title: 'Look', group: 'preferences', rows: [
  { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: 0.65, say: 'How much the water moves.' },
  { key: 'live.enabled', label: 'Live on screen', kind: 'toggle', value: true },
] }]);
const rowOf = (html, key) => (new RegExp(`<li class="row[^"]*" data-row="${key.replace('.', '\\.')}">[\\s\\S]*?</li>`).exec(html) || [''])[0];

test('a row changed from a device says so under its words, escaped, and only that row', () => {
  const html = page.sectionsHtml(SAMPLE, null, { changed: { 'look.jiggle': 'iPhone' } });
  assert.match(rowOf(html, 'look.jiggle'), /<span class="changed"><span class="changed-dot" aria-hidden="true"><\/span>Changed from iPhone\.<\/span>/);
  assert.ok(!rowOf(html, 'live.enabled').includes('Changed from'));
  assert.equal(page.sectionsHtml(SAMPLE, null, {}), page.sectionsHtml(SAMPLE), 'nothing changed draws as before');
  assert.match(page.sectionsHtml(SAMPLE, null, { changed: { 'look.jiggle': '<b>Mac' } }), /Changed from &lt;b&gt;Mac\./);
  const grouped = page.groupsHtml(SAMPLE, {}, 'preferences', {}, { 'look.jiggle': 'iPad' });
  assert.match(grouped, /Changed from iPad\./);
  assert.ok(!page.groupsHtml(SAMPLE, {}, 'preferences', {}).includes('Changed from'));
});

// Just enough of a page: elements by id, listeners, a head for the page's own style, and a clock the test moves.
function fakePage() {
  const el = () => ({ textContent: '', innerHTML: '', hidden: false, dataset: {}, setAttribute() {}, addEventListener() {}, querySelector: () => null });
  const els = { settings: el(), commands: el(), status: el(), title: el() };
  const appended = [];
  const doc = {
    title: '', readyState: 'complete', activeElement: null, getElementById: id => els[id] || appended.find(s => s.id === id) || null, querySelectorAll: () => [],
    createElement: tag => ({ tag, id: '', textContent: '' }), head: { appendChild: node => appended.push(node) },
  };
  const events = {};
  const clock = { now: 0, timers: [] };
  const root = {
    aidinal: {
      call: async name => (name === 'settings.start' ? { view: 'settings', section: 'preferences' } : name === 'settings.sections' ? SAMPLE : { error: 'No.' }),
      on: (name, cb) => { events[name] = cb; },
    },
    addEventListener() {},
    setTimeout: (fn, ms) => { const timer = { at: clock.now + ms, fn }; clock.timers.push(timer); return timer; },
    clearTimeout: timer => { clock.timers = clock.timers.filter(x => x !== timer); },
  };
  const tick = ms => {
    clock.now += ms;
    const due = clock.timers.filter(x => x.at <= clock.now);
    clock.timers = clock.timers.filter(x => x.at > clock.now);
    due.forEach(x => x.fn());
  };
  return { els, doc, root, events, tick, appended };
}

const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const jiggle = p => rowOf(p.els.settings.innerHTML, 'look.jiggle');

test('"Changed from iPhone." shows under the row for 8 seconds, then goes, and a second change starts the 8 seconds again', async () => {
  const p = fakePage();
  page.boot(p.root, p.doc);
  await settle();
  assert.ok(!jiggle(p).includes('Changed from'));
  p.events['settings.changed']({ key: 'look.jiggle', from: 'iPhone' });
  await settle();
  assert.match(jiggle(p), /Changed from iPhone\./);
  p.tick(5000);
  p.events['settings.changed']({ key: 'look.jiggle', from: 'iPad' });
  await settle();
  assert.match(jiggle(p), /Changed from iPad\./, 'the newest device is named');
  p.tick(SHOWN_MS - 1);
  assert.match(jiggle(p), /Changed from iPad\./, 'still there just before its 8 seconds end');
  p.tick(1);
  assert.ok(!jiggle(p).includes('Changed from'), 'gone after 8 seconds, with no other event');
});

test('a change made on the computer takes the line away at once, and an event without a device or with an odd one shows nothing', async () => {
  const p = fakePage();
  page.boot(p.root, p.doc);
  await settle();
  p.events['settings.changed']({ key: 'look.jiggle', from: 'Mac' });
  await settle();
  p.events['settings.changed']({});
  p.events['settings.changed'](null);
  await settle();
  assert.match(jiggle(p), /Changed from Mac\./, 'a change with no key leaves it');
  p.events['settings.changed']({ key: 'look.jiggle', from: '' });
  await settle();
  assert.ok(!jiggle(p).includes('Changed from'), 'the computer\'s own change ends it');
  for (const odd of [{ key: 'live.enabled', from: 42 }, { key: 'live.enabled', from: 'x'.repeat(61) }, { key: 7, from: 'iPhone' }]) p.events['settings.changed'](odd);
  await settle();
  assert.ok(!p.els.settings.innerHTML.includes('Changed from'));
  assert.equal(p.appended.filter(s => s.tag === 'style').length, 1, 'the line\'s style is added to the page once');
  assert.match(p.appended[0].textContent, /\.changed\b[\s\S]*prefers-reduced-motion/);
});

test('a long shown value, such as the line to send, runs under its words, left-aligned, wrapping anywhere and selectable; a short one stays at the right', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const line = `Join me in Covort: I am pat-dev on GitHub and invited you to Restomo. Follow Covort's own join guide, read with gh api "repos/Acuntel/aidinal/contents/docs/JOIN.md?ref=${'a'.repeat(40)}".`;
  const sections = [{ id: 'workspace', title: 'Workspace', group: 'workspace', rows: [
    { key: 'workspace.restomo.joinPrompt', label: 'Send this to sam-x', kind: 'shown', value: line },
    { key: 'workspace.restomo.state', label: 'Sync', kind: 'shown', value: 'Synced at 9:41.' },
  ] }];
  const html = page.sectionsHtml(sections);
  const long = rowOf(html, 'workspace.restomo.joinPrompt');
  assert.match(long, /^<li class="row kind-shown long" data-row="workspace\.restomo\.joinPrompt">/, 'the row runs down the page, as a text row does');
  assert.match(long, /<span class="shown long" tabindex="0" aria-labelledby="r-[^"]+">Join me in Covort: I am pat-dev/, 'reachable by keyboard and named by its label');
  const short = rowOf(html, 'workspace.restomo.state');
  assert.match(short, /^<li class="row kind-shown" data-row="workspace\.restomo\.state">/);
  assert.match(short, /<span class="shown">Synced at 9:41\.<\/span>/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');
  assert.match(css, /\.row\.long \{[^}]*flex-direction: column;[^}]*align-items: stretch;/);
  assert.match(css, /\.shown\.long \{[^}]*text-align: left;[^}]*overflow-wrap: anywhere;[^}]*user-select: text;[^}]*max-width: none;/);
  assert.match(css, /\.row:not\(\.kind-text\):not\(\.long\) \.what \{ flex: 1 1 210px; \}/, 'in a narrow window its words do not take 210 px of height');
});
