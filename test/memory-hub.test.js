'use strict';
// hub.js and the memory guard (CTX decision 11): the main orb's start and tell let a fresh orb start wait for memory
// ({mayHold: true}). A held orb takes the job once it starts, so the answer says "Started <name>. It waits for free
// memory, then takes the job." and the words are queued; an orb whose start was refused still gets nothing. hub.js is
// loaded under plain Node with Electron faked (test/launch.hub-fake.js); nothing is started or shown.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const hubFake = require('./launch.hub-fake');
const { createDoors } = require('../lib/doors');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

function hubRec(id, name) {
  const win = { isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, getBounds: () => ({ x: 0, y: 0, width: 230, height: 204 }), close() {} };
  return { key: `${id}#1`, id, orbId: `pc-${id}1`, boardName: name, name: '', win, term: null, held: null, stateSeen: '' };
}

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-ctm-hub-'));
  temps.push(dir);
  const calls = [];
  const startHub = hubFake.loadHub({ cmd: path.join(dir, 'nothing-is-started.cmd'), calls });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const S = { ...hubFake.fakeCtx({ dir, tools: {}, config: require('../lib/config').validate({}).config, notices: [] }),
    doors: createDoors({ kindOf: sender => sender.kind }), orbs: new Map(), pty: require('./fixtures/main-term/pty').create() };
  const m = { low: true, starts: [], typed: [], refusal: '' };
  // As main.js: with mayHold and memory low the start is held; else it runs, or is refused with a sentence.
  S.startTerm = (r, cols, rows, opts) => {
    m.starts.push([r.id, opts]);
    if (m.refusal) return m.refusal;
    if (opts && opts.mayHold && m.low) { r.held = { cols, rows, at: Date.now(), say: 'Covort starts Claude Code here when memory frees up.' }; return ''; }
    r.term = { pid: 2, write() {} };
    return '';
  };
  S.typeWhenReady = (r, words, opts) => { m.typed.push([r.id, words, opts]); return 'queued'; };
  S.openOrb = id => { const r = hubRec(id, id === 'opus' ? 'Opus 1' : id); S.orbs.set(r.key, r); return r; };
  const sonnet = hubRec('sonnet', 'Sonnet 1');
  S.orbs.set(sonnet.key, sonnet);
  const hub = hubFake.startWithHome(startHub, S, dir);
  return { hub, S, m, sonnet };
}

test('the main orb\'s tell to an orb that is not running lets its start wait for memory, and queues the job', t => {
  const { hub, m } = setup(t);
  assert.deepEqual(hub.act('tell', { a: 'Sonnet 1', b: 'Fix the login page.' }), { say: 'Started Sonnet 1. It waits for free memory, then takes the job.' });
  assert.deepEqual(m.starts, [['sonnet', { mayHold: true }]]);
  assert.deepEqual(m.typed, [['sonnet', 'Fix the login page.', { enter: true }]]);
});

test('telling a held orb again queues the words and never starts it past the hold', t => {
  const { hub, m } = setup(t);
  hub.act('tell', { a: 'Sonnet 1', b: 'Fix the login page.' });
  m.low = false;
  assert.deepEqual(hub.act('tell', { a: 'Sonnet 1', b: 'And the logout.' }), { say: 'Started Sonnet 1. It waits for free memory, then takes the job.' });
  assert.equal(m.starts.length, 1, 'the second tell asked for another start');
  assert.deepEqual(m.typed.map(x => x[1]), ['Fix the login page.', 'And the logout.']);
});

test('the main orb\'s start of a new orb lets it wait for memory, with or without a job', t => {
  const { hub, m } = setup(t);
  const got = hub.act('open', { a: 'opus', b: 'Write the tests.' });
  assert.equal(got.say, 'Started Opus 1. It waits for free memory, then takes the job.');
  assert.deepEqual(m.starts, [['opus', { mayHold: true }]]);
  assert.deepEqual(m.typed, [['opus', 'Write the tests.', { enter: true }]]);
  assert.equal(hub.act('open', { a: 'opus' }).say, 'Started Opus 1. It waits for free memory.');
});

test('with memory to spare the answers are as before', t => {
  const { hub, m } = setup(t);
  m.low = false;
  assert.deepEqual(hub.act('tell', { a: 'Sonnet 1', b: 'Again.' }), { say: 'Sent to Sonnet 1.' });
  assert.match(hub.act('open', { a: 'opus', b: 'Docs.' }).say, /^Started Opus 1 and gave it the job\.$/);
});

test('a start that is refused, not held, still gets nothing', t => {
  const fresh = setup(t);
  fresh.m.refusal = 'Claude Code was not found on this computer, so orbs cannot start until it is installed.';
  assert.match(fresh.hub.act('tell', { a: 'Sonnet 1', b: 'Once more.' }).error, /could not start Claude Code, so nothing was sent/);
  assert.deepEqual(fresh.m.typed, []);
});

test('hub.js stays within its 720 lines', () => {
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'hub.js'), 'utf8').split('\n').length <= 721);
});
