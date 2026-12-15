'use strict';
// The Plain feed as pages draw it (web/plain-feed.js): every kind of line, escaped; a newer part merged in; the step it
// is on now; a teammate's orb from its public status, never its owner's words; following the newest line; and the drop
// at the foot that jiggles while the orb works, with its frames and clock given so nothing runs on a real screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const FEED = require('../web/plain-feed.js');
const WATER = require('../lib/water.js');

const ITEMS = Object.freeze([
  { id: 'y1', t: 1, k: 'you', text: 'Wire the <room> quantities' },
  { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Read 6 files' },
  { id: 's2', t: 3, k: 'step', dot: 'bad', text: 'Ran the tests' },
  { id: 'p1', t: 4, k: 'plan', title: 'Move tax to the summary row', n: 4, of: 7 },
  { id: 'g1', t: 5, k: 'bg', kind: 'workflow', label: 'Restomo update', state: 'running', n: 12, of: 30 },
  { id: 'q1', t: 6, k: 'ask', text: 'Should overhead sit above tax?', options: ['Above', 'Below'], open: true },
  { id: 's3', t: 7, k: 'step', dot: 'run', text: 'Run the tests' },
  { id: 'e1', t: 8, k: 'end', dot: 'ok', text: 'I moved tax.', meta: '4 min · 18.4k tokens' },
]);

test('render draws each line: your words, dots for steps, blocks for a plan and for work, a question, the summary', () => {
  const html = FEED.render({ items: ITEMS, mine: true });
  assert.match(html, /<p class="fd-you" title="Wire the &lt;room&gt; quantities">Wire the &lt;room&gt; quantities<\/p>/);
  assert.match(html, /<p class="fd-st ok">Read 6 files<\/p><p class="fd-st bad">Ran the tests<\/p>/);
  assert.match(html, /<div class="fd-plan"><span class="fd-label">Move tax to the summary row<\/span><span class="fd-bar"><span class="fd-blocks" aria-hidden="true">(<i class="on"><\/i>){4}(<i><\/i>){3}<\/span><span class="fd-num">4 of 7<\/span><\/span><\/div>/);
  assert.match(html, /<div class="fd-bg run"><span class="fd-kind">Workflow<\/span><span class="fd-label">Restomo update<\/span><span class="fd-bar"><span class="fd-blocks"[^>]*>(<i class="on"><\/i>){5}(<i><\/i>){7}<\/span><span class="fd-num">12 of 30<\/span><\/span>/,
    'thirty agents are drawn on twelve blocks');
  assert.match(html, /<div class="fd-ask open"><p class="fd-q">Should overhead sit above tax\?<\/p><ol class="fd-opts"><li>Above<\/li><li>Below<\/li><\/ol><p class="fd-hint">Choose an answer in the terminal\.<\/p><\/div>/);
  assert.match(html, /<p class="fd-st run">Run the tests<\/p>/);
  const ended = FEED.render({ items: [{ id: 'a', k: 'bg', kind: 'agent', label: 'Review the diff', state: 'done', n: 0, of: 0 },
    { id: 'w', k: 'bg', kind: 'workflow', label: '', state: 'failed', n: 7, of: 9 }] });
  assert.equal(ended, '<div class="fd-bg ok"><span class="fd-kind">Agent done:</span><span class="fd-label">Review the diff</span></div>'
    + '<div class="fd-bg bad"><span class="fd-kind">Workflow failed</span><span class="fd-bar"><span class="fd-blocks" aria-hidden="true">' + '<i class="on"></i>'.repeat(7)
    + '<i></i>'.repeat(2) + '</span><span class="fd-num">7 of 9</span></span></div>', 'work that ended says so in its own line');
  assert.match(html, /<div class="fd-end ok"><p class="fd-sum">I moved tax\.<\/p><p class="fd-meta">4 min · 18\.4k tokens<\/p><\/div>$/);
  assert.doesNotMatch(html, /It is working|It is done|It is ready/);
});

test('render leaves out your words for a teammate, the step the drop stands for, and empty lines; says Restart and empty', () => {
  const html = FEED.render({ items: ITEMS, mine: false, skip: 's3' });
  assert.doesNotMatch(html, /fd-you|Run the tests|fd-hint/);
  assert.match(FEED.render({ items: [], ended: true }), /data-act="restart"[^>]*>Restart Claude Code<\/button>/);
  assert.equal(FEED.render({ items: [] }), '');
  assert.equal(FEED.render({ items: [], empty: 'Nothing yet.' }), '<p class="fd-empty">Nothing yet.</p>');
  assert.equal(FEED.render({ items: [{ id: 'a', k: 'end', dot: 'ok', text: '', meta: '' }, { id: 'b', k: 'plan', n: 1, of: 0 }, { id: 'c', k: 'nope' }, null, { k: 'step' }] }), '');
  assert.match(FEED.render({ items: [{ id: 'q', k: 'ask', text: 'Which?', options: [], open: true }], mine: true }), /Answer in the box below\./);
  assert.match(FEED.render({ items: [{ id: 'p', k: 'plan', title: '', n: 9, of: 7 }] }), /<span class="fd-label">Plan<\/span>.*7 of 7/);
  assert.equal(FEED.render(null), '');
});

test('merge puts a newer part in from where it starts, keeps running work in place and lines newer than the part', () => {
  const held = ITEMS.slice(0, 5);
  const part = { v: 1, from: 's2', items: [{ ...ITEMS[2], dot: 'ok' }, ITEMS[3], ITEMS[5]], live: [] };
  const merged = FEED.merge(held, part);
  assert.deepEqual(merged.map(i => i.id), ['y1', 's1', 's2', 'p1', 'q1']);
  assert.equal(merged[2].dot, 'ok');
  const live = FEED.merge(ITEMS, { from: 'e1', items: [ITEMS[7]], live: [{ ...ITEMS[4], n: 20 }] });
  assert.equal(live.find(i => i.id === 'g1').n, 20);
  const unknownFrom = FEED.merge(ITEMS.slice(0, 2), { from: 'zz', items: [ITEMS[2]] });
  assert.deepEqual(unknownFrom.map(i => i.id), ['y1', 's1', 's2']);
  const newer = FEED.merge([...ITEMS, { id: 'n9', t: 99, k: 'step', dot: 'ok', text: 'Later' }], ITEMS);
  assert.deepEqual(newer.map(i => i.id).slice(-2), ['e1', 'n9'], 'a line that came first by event stays after a whole feed');
  assert.deepEqual(FEED.merge(ITEMS, { from: '', items: [] }), []);
  assert.deepEqual(FEED.merge(ITEMS, undefined).length, ITEMS.length);
  const many = Array.from({ length: 320 }, (_, i) => ({ id: `m${i}`, t: i, k: 'step', dot: 'ok', text: 'x' }));
  assert.equal(FEED.merge([], many).length, 300);
});

test('nowOf gives the newest running step and its words', () => {
  assert.deepEqual(FEED.nowOf(ITEMS.slice(0, 7)), { id: 's3', words: 'Run the tests' });
  assert.equal(FEED.nowOf(ITEMS), null, 'nothing after the turn ended');
  assert.equal(FEED.nowOf(ITEMS.slice(0, 2)), null);
  assert.equal(FEED.nowOf(null), null);
});

test('a command left running in the background never speaks for the drop, and the drop shows only in an open turn', () => {
  const bg = { id: 'sb', t: 2, k: 'step', dot: 'run', text: 'Starting the dev server', bg: true };
  const ended = [{ id: 'y1', t: 1, k: 'you', text: 'Start it' }, bg, { id: 'e1', t: 3, k: 'end', dot: 'ok', text: 'Started it.', meta: '' }];
  assert.equal(FEED.nowOf(ended), null);
  assert.equal(FEED.turnOpen(ended), false, 'after the summary the drop stays away, though the server keeps the orb working');
  const next = [...ended, { id: 'y2', t: 4, k: 'you', text: '' }];
  assert.equal(FEED.turnOpen(next), true, 'a turn Covort started, with no words, is open');
  assert.equal(FEED.nowOf(next), null, 'thinking between tools, the drop says nothing old');
  assert.match(FEED.render({ items: next, mine: true }), /<p class="fd-st run">Starting the dev server<\/p>/, 'the background step stays in its place');
  assert.equal(FEED.turnOpen([]), true, 'with nothing known, a working orb shows its drop');
});

test('a step the person stopped has a quiet dot of its own', () => {
  assert.equal(FEED.render({ items: [{ id: 's', k: 'step', dot: 'stop', text: 'Stopped reading a file' }] }), '<p class="fd-st stop">Stopped reading a file</p>');
  assert.match(FEED.STYLE, /\.fd-st\.stop::before\{background:#[0-9a-f]{6}\}/);
});

test('the feed\'s own buttons show a ring when the keyboard reaches them, and an empty block still reads against the glass', () => {
  assert.match(FEED.STYLE, /\.fd-latest:focus-visible[^}]*outline:2px solid #c2efd0/);
  assert.match(FEED.STYLE, /\.fd-restart:focus-visible[^}]*outline:2px solid #c2efd0/);
  assert.match(FEED.STYLE, /\.fd-blocks i\{[^}]*inset 0 0 0 1px #4a5f55/);
  assert.match(FEED.STYLE, /\.fd-plan,\.fd-bg\{display:flex;flex-wrap:wrap/, 'in a narrow feed the blocks and count go under the name');
  assert.match(FEED.STYLE, /\.fd-bar\{flex:none;[^}]*margin-left:auto\}/, 'as one piece, to the right');
});

test('fromStatus makes a teammate\'s feed from the public status alone, with no path, no code and none of their words', () => {
  const items = FEED.fromStatus({
    state: 'working', waiting: 'question', step: { n: 3, of: 5 }, doing: 'Reading lib/tax.js', question: 'Which column is the list price?', options: ['A', 'B'],
    done: ['Pulled the jobs.', 'Ran npm test'.replace('npm test', '`npm test`'), 'Wrote the summary.'],
    satellites: [{ kind: 'workflow', state: 'running', say: 'Running a workflow' }, { kind: 'agent', state: 'done', say: 'Asking a helper: Check the tax table' },
      { kind: 'shell', state: 'running', say: 'Run the build' }, { kind: 'agent', state: 'failed', say: 'Read C:/x/y.js' }],
    task: 'The words its owner typed', mainFailed: '',
  });
  assert.deepEqual(items.map(i => [i.k, i.text || i.kind || '', i.dot || i.state || '']), [
    ['step', 'Pulled the jobs.', 'ok'], ['step', 'Wrote the summary.', 'ok'], ['plan', '', ''],
    ['step', 'Agent failed', 'bad'], ['step', 'Agent done: Check the tax table', 'ok'], ['bg', 'workflow', 'running'], ['ask', 'Which column is the list price?', ''],
  ], 'finished helpers come newest first in a public status, and show oldest first');
  assert.doesNotMatch(JSON.stringify(items), /typed|tax\.js|npm/);
  assert.deepEqual(FEED.fromStatus({ state: 'failed', failed: 'Claude Code stopped.' }).map(i => [i.k, i.dot, i.text]), [['end', 'bad', 'Claude Code stopped.']]);
  assert.deepEqual(FEED.fromStatus({ state: 'working', doing: 'Checking the totals' }).map(i => [i.k, i.dot, i.text]), [['step', 'run', 'Checking the totals']]);
  assert.deepEqual(FEED.fromStatus(null), []);
  const named = FEED.fromStatus({ state: 'working', satellites: [{ kind: 'workflow', state: 'running', say: 'Running a workflow: Restomo update' },
    { kind: 'workflow', state: 'done', say: 'Running a workflow: Monday report' }] });
  assert.deepEqual(named.map(i => [i.k, i.label || i.text]), [['step', 'Workflow done: Monday report'], ['bg', 'Restomo update']], 'a workflow is labelled by its name');
  const summed = FEED.fromStatus({ state: 'done', done: ['Moved tax.'], summary: 'Tax now sits under overhead and profit on the summary row.' });
  assert.deepEqual(summed.map(i => [i.k, i.dot, i.text]), [['step', 'ok', 'Moved tax.'], ['end', 'ok', 'Tax now sits under overhead and profit on the summary row.']],
    'a teammate sees the turn\'s summary at its end');
  assert.deepEqual(FEED.fromStatus({ state: 'done', summary: 'Edited C:/x/tax.js today.' }), [], 'a summary with a path does not show');
});

test('atEnd says whether a scrolled box shows its newest line', () => {
  assert.equal(FEED.atEnd({ scrollTop: 488, clientHeight: 200, scrollHeight: 700 }), true);
  assert.equal(FEED.atEnd({ scrollTop: 100, clientHeight: 200, scrollHeight: 700 }), false);
  assert.equal(FEED.atEnd(null), true);
});

// A canvas that records nothing but its size, and a frame clock the test turns by hand.
function rig({ still = false } = {}) {
  const frames = [], cancelled = [], classes = new Set();
  const g = new Proxy({}, { get: (t, k) => (k === 'canvas' ? canvas : k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
  const canvas = { width: 0, height: 0, getContext: () => g, classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
  const painted = [];
  const water = { ...WATER, drawWater: (pen, body, o) => { painted.push(o.paused); return []; } };
  const loader = FEED.createLoader({ canvas, water, color: () => [159, 180, 172], still: () => still, jiggle: () => 0.4,
    raf: cb => { frames.push(cb); return frames.length; }, caf: id => cancelled.push(id), random: () => 0.5, dpr: () => 1.8 });
  const turn = t => { const cb = frames.shift(); if (cb) cb(t); };
  return { loader, frames, cancelled, classes, painted, turn };
}

test('the drop jiggles in its own frames while the orb works, is knocked now and then, and stops when it is done', () => {
  const r = rig();
  r.loader.set(true);
  assert.equal(r.loader.mode(), 'move');
  assert.equal(r.frames.length, 1);
  for (let t = 16; t < 16 * 200; t += 16) r.turn(t);
  assert.ok(r.painted.length >= 150 && r.painted.every(p => p === false), 'it is drawn moving every frame');
  r.loader.set(true);
  assert.equal(r.frames.length, 1, 'asking again starts no second loop');
  r.loader.set(false);
  assert.equal(r.loader.mode(), 'off');
  assert.equal(r.cancelled.length, 1);
  r.turn(9999);
  assert.equal(r.frames.length, 0, 'a frame already asked for draws nothing once it is off');
});

test('under reduced motion the drop is drawn still and swells instead', () => {
  const r = rig({ still: true });
  r.loader.set(true);
  assert.equal(r.loader.mode(), 'still');
  assert.deepEqual(r.painted, [true]);
  assert.equal(r.frames.length, 0);
  assert.ok(r.classes.has('calm'));
  assert.throws(() => FEED.createLoader({}), /canvas/);
});

test('style adds the feed\'s styles once, and its words keep the copy rule', () => {
  const added = [];
  const doc = { getElementById: id => added.find(e => e.id === id) || null, createElement: () => ({}), head: { append: e => added.push(e) } };
  FEED.style(doc);
  FEED.style(doc);
  assert.equal(added.length, 1);
  assert.match(added[0].textContent, /\.fd-st\.ok::before/);
  FEED.style(null);
  for (const w of Object.values(FEED.WORDS)) {
    assert.doesNotMatch(w, /\u2014|!/);
    assert.match(w, /^[A-Z]/);
  }
});
