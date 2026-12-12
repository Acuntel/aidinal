'use strict';
// A made-up Plain feed for the render screens (tools/render/screens/*.js), as lib/plain-feed.js wire() gives it: two
// finished turns with their summaries, then a seven step update still running: its plan at 4 of 7, an agent that
// finished, a workflow of 30 agents with 12 done, and the step it is on now. QUESTION ends on a question in words,
// FAILED on a turn that failed. part(items) is the event 'feed' the status part sends an orb's page.
let seq = 0;
const T0 = Date.UTC(2026, 11, 12, 8, 0, 0);
const item = (k, fields) => { seq += 1; return Object.freeze({ id: `${k[0]}${seq}`, t: T0 + seq * 1000, k, ...fields }); };
const you = text => item('you', { text });
const step = (dot, text) => item('step', { dot, text });
const end = (dot, text, meta) => item('end', { dot, text, meta });

const DONE_TURNS = Object.freeze([
  you('Add a line item table to the Estimates tab, the way Xactimate lays it out'),
  step('ok', 'Read 6 files'), step('ok', 'Searched the files 3 times'), step('ok', 'Edited the estimate table'), step('ok', 'Wrote the line items'),
  step('ok', 'Ran the tests'),
  end('ok', 'I added the line item table to the Estimates tab, with rooms, quantities and notes in the order Xactimate uses. The tests pass.', '6 min · 41.2k tokens'),
  you('Move overhead and profit above tax in the summary'),
  step('ok', 'Read 2 files'), step('ok', 'Edited the summary row'), step('bad', 'Ran the tests'), step('ok', 'Edited the summary row'), step('ok', 'Ran the tests'),
  end('ok', 'Overhead and profit now sit above tax in the summary, and the totals match the old estimate.', '3 min · 18.4k tokens'),
]);

const RUNNING_TURN = Object.freeze([
  you('Do the seven step Restomo update: quantities from the room scan, then tax, then the summary'),
  item('plan', { title: 'Wire quantities to the room size', n: 4, of: 7 }),
  step('ok', 'Read 4 files'),
  item('bg', { kind: 'agent', label: 'Check the tax table', state: 'done', n: 0, of: 0 }),
  item('bg', { kind: 'workflow', label: 'Restomo update', state: 'running', n: 12, of: 30 }),
  step('ok', 'Edited the room quantities'),
  step('run', 'Run the tests'),
]);

/** A long history and the turn running now. */
const HISTORY = Object.freeze([...DONE_TURNS, ...RUNNING_TURN]);

/** The same turns, the last one stopped on a question in words. */
const QUESTION = Object.freeze([...DONE_TURNS, ...RUNNING_TURN.slice(0, -1), step('ok', 'Ran the tests'),
  end('ok', 'The room quantities now come from the scan, and tax is next.', '9 min · 52.7k tokens'),
  item('ask', { text: 'Should overhead and profit sit above tax in the summary, or below it?', options: [], open: true })]);

/** The same turns, the last one failed. */
const FAILED = Object.freeze([...DONE_TURNS, ...RUNNING_TURN.slice(0, -1), step('bad', 'Ran the tests'),
  end('bad', 'Claude Code stopped unexpectedly with exit code 3.', '')]);

/** The same turns, the last one finished with its summary. */
const DONE = Object.freeze([...DONE_TURNS, ...RUNNING_TURN.slice(0, -1).map(i => (i.k === 'bg' ? Object.freeze({ ...i, state: 'done', n: i.of }) : i)),
  step('ok', 'Ran the tests'), end('ok', 'The room quantities now come from the scan, and tax and the summary follow them.', '12 min · 64.9k tokens')]);

/**
 * The feed an orb in a given state shows: working, done, a question, failed, or for any other state the finished turns.
 * @param {string} state
 * @returns {object[]}
 */
const feedFor = state => ({ working: HISTORY, done: DONE, question: QUESTION, failed: FAILED }[state] || DONE_TURNS);

/**
 * The event 'feed' carrying these items, as the status part sends it.
 * @param {object[]} items
 * @returns {{v: number, from: string, items: object[], live: object[]}}
 */
const part = items => ({ v: 1, from: items.length ? items[0].id : '', items: [...items], live: [] });

/**
 * Page script: the shell's stand-in fires the event 'feed' with these items.
 * @param {object[]} items
 * @returns {string}
 */
const emitFeed = items => `window.__render.emit('feed', ${JSON.stringify(part(items))}); true`;

module.exports = { HISTORY, QUESTION, FAILED, DONE, feedFor, part, emitFeed };
