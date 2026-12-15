'use strict';
// A made-up Plain feed for the render screens (tools/render/screens/*.js), as lib/plain-feed.js wire() gives it: three
// finished turns, each folded to one counted line of steps (a failed step kept on its own orange dot) and its summary,
// then a seven step update still running: its plan at 4 of 7, an agent that finished, a workflow of 30 agents with 12
// done, and the step it is on now. QUESTION ends on a question in words, FAILED on a turn that failed. part(items) is
// the event 'feed' the status part sends an orb's page.
let seq = 0;
const T0 = Date.UTC(2026, 11, 12, 8, 0, 0);
const item = (k, fields) => { seq += 1; return Object.freeze({ id: `${k[0]}${seq}`, t: T0 + seq * 1000, k, ...fields }); };
const you = text => item('you', { text });
const step = (dot, text) => item('step', { dot, text });
const end = (dot, text, meta) => item('end', { dot, text, meta });

/** What the drop at the foot says while the running turn runs its tests. */
const NOW_WORDS = 'Running the tests';

const DONE_TURNS = Object.freeze([
  you('Add a line item table to the Estimates tab, the way Xactimate lays it out'),
  step('ok', 'Read 6 files · Searched the files 3 times · Edited the estimate table · Wrote the line items · Ran the tests'),
  end('ok', 'I added the line item table to the Estimates tab, with rooms, quantities and notes in the order Xactimate uses. The tests pass.', '6 min · 41.2k tokens'),
  you('Move overhead and profit above tax in the summary'),
  step('ok', 'Read 2 files · Edited the summary row · Ran the tests'), step('bad', 'Could not run the tests'),
  end('ok', 'Overhead and profit now sit above tax in the summary, and the totals match the old estimate.', '3 min · 18.4k tokens'),
  you('Round tax half up on the summary row'),
  step('ok', 'Read 3 files · Edited the tax rounding · Ran 6 commands'),
  end('ok', 'Tax now rounds half up to the cent, and the estimate total went from $12,450.74 to $12,450.75.', '2 min · 9.1k tokens'),
]);

const RUNNING_TURN = Object.freeze([
  you('Do the seven step Restomo update: quantities from the room scan, then tax, then the summary'),
  item('plan', { title: 'Wire quantities to the room size', n: 4, of: 7 }),
  step('ok', 'Read 4 files'),
  item('bg', { kind: 'agent', label: 'Check the tax table', state: 'done', n: 0, of: 0 }),
  item('bg', { kind: 'workflow', label: 'Restomo update', state: 'running', n: 12, of: 30 }),
  step('ok', 'Edited the room quantities'),
  step('run', NOW_WORDS),
]);
// The running turn's opening lines, and its finished steps folded as its end folds them.
const ENDED_HEAD = Object.freeze(RUNNING_TURN.slice(0, 2));
const workDone = state => RUNNING_TURN.filter(i => i.k === 'bg').map(i => (state ? Object.freeze({ ...i, state: i.state === 'running' ? state : i.state, n: state === 'done' ? i.of : i.n }) : i));

/** A long history and the turn running now. */
const HISTORY = Object.freeze([...DONE_TURNS, ...RUNNING_TURN]);

/** The same turns, the last one stopped on a question in words. */
const QUESTION = Object.freeze([...DONE_TURNS, ...ENDED_HEAD, step('ok', 'Read 4 files · Edited the room quantities · Ran the tests'), ...workDone(''),
  end('ok', 'The room quantities now come from the scan, and tax is next.', '9 min · 52.7k tokens'),
  item('ask', { text: 'Should overhead and profit sit above tax in the summary, or below it?', options: [], open: true })]);

/** The same turns, the last one failed. */
const FAILED = Object.freeze([...DONE_TURNS, ...ENDED_HEAD, step('ok', 'Read 4 files · Edited the room quantities'), ...workDone('stopped'),
  step('stop', 'Stopped running the tests'), end('bad', 'Claude Code stopped unexpectedly with exit code 3.', '')]);

/** The same turns, the last one finished with its summary. */
const DONE = Object.freeze([...DONE_TURNS, ...ENDED_HEAD, step('ok', 'Read 4 files · Edited the room quantities · Ran the tests'), ...workDone('done'),
  end('ok', 'The room quantities now come from the scan, and tax and the summary follow them.', '12 min · 64.9k tokens')]);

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

module.exports = { HISTORY, QUESTION, FAILED, DONE, NOW_WORDS, feedFor, part, emitFeed };
