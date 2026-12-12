'use strict';
// An orb's own colour and number on the status part's paths (parts/20-status.js): status.json, evt:status and the board
// carry them, an orb with nothing to be named from is numbered from its first beat, and an orb brought back after a
// restart is named again once by today's rules from its saved event lines. All on a fake ctx with temp folders
// (test/fixtures/status-part/helpers.js): no window, no Claude Code, no real user folder. Last, the main orb's own list
// of orbs and Needs lines in each orb's colour and number, on the main orb's stand-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const H = require('./fixtures/status-part/helpers.js');
const { ago, session, prompt, stop } = require('./fixtures/status/overlap.js');

let seq = 0;
// An orb as main.js makes it: its folder, its own colour and number, and its numbered board name.
function ownOrb(t, { color = '#7cc61d', number = 2, files = () => ({}) } = {}) {
  seq += 1;
  const orbId = `patpc0a1b_id${seq}`;
  const dir = path.join(t.data, 'orbs', orbId);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files(orbId))) fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  const rec = { key: `sonnet#id${seq}`, id: 'sonnet', orbId, dir, boardName: `Sonnet ${number}`, color, number, mode: 'small', ready: true, name: '',
    win: { isDestroyed: () => false }, term: { write() {} } };
  t.ctx.orbs.set(rec.key, rec);
  t.ctx.bus.emit('orb-open', rec);
  return rec;
}
const lines = (...events) => events.map(e => JSON.stringify(e)).join('\n') + '\n';

test('a new orb is numbered from its first beat, and status.json, evt:status and the board carry its colour and number', () => {
  const t = H.setup();
  const rec = ownOrb(t);
  t.beat(rec);
  const first = H.statusOf(rec);
  assert.deepEqual([first.name, first.color, first.number], ['Sonnet 2', '#7cc61d', 2]);
  const tr = H.transcript(t);
  const t0 = ago(5000);
  H.hookLines(rec, session(tr.tp, t0), prompt(tr.tp, t0 + 10, 'ji'), stop(tr.tp, t0 + 20));
  t.beat(rec);
  assert.equal(H.statusOf(rec).name, 'Sonnet 2', 'a stray word leaves it numbered');
  const sent = t.ctx.called('send').filter(a => a[1] === 'status').map(a => a[2]);
  assert.deepEqual([sent[sent.length - 1].color, sent[sent.length - 1].number], ['#7cc61d', 2]);
  const onBoard = t.ctx.board.read().orbs[rec.key];
  assert.deepEqual([onBoard.name, onBoard.color, onBoard.number], ['Sonnet 2', '#7cc61d', 2]);
  H.hookLines(rec, prompt(tr.tp, t0 + 30, 'wheres the head model'), stop(tr.tp, t0 + 40, { questions: ['Do you mean the lead agent, or a file?'] }),
    prompt(tr.tp, t0 + 50, 'lead agent'));
  t.beat(rec);
  assert.equal(H.statusOf(rec).name, 'Wheres the head model', 'the answer to its question never names it');
  assert.equal(t.ctx.board.read().orbs[rec.key].name, 'Wheres the head model');
});

test('an orb brought back after a restart, named Lead agent by an answer, comes back named by today\'s rules', () => {
  const t = H.setup();
  const t0 = ago(60000);
  const older = lines(session('', t0), prompt('', t0 + 10, 'ji'), stop('', t0 + 20));
  const newer = lines(prompt('', t0 + 30, 'wheres the head model'), stop('', t0 + 40, { questions: ['Do you mean the lead agent, or a file?'] }),
    prompt('', t0 + 50, 'lead agent'), stop('', t0 + 60), { t: t0 + 70, e: 'exit', code: 0 }) + 'not json\n';
  const had = { v: 2, id: '', name: 'Lead agent', touching: { project: '' }, local: { task: 'lead agent', title: '' } };
  const rec = ownOrb(t, { color: '#1364b0', number: 1, files: id => ({ 'events.jsonl.1': older, 'events.jsonl': newer, 'status.json': { ...had, id } }) });
  t.beat(rec);
  const back = H.statusOf(rec);
  assert.deepEqual([back.name, back.local.task, back.color, back.number], ['Wheres the head model', 'wheres the head model', '#1364b0', 1]);
});

// A reviewer replayed Sam's account on the old code and never got "Lead agent" from his prompts: the title came from
// Claude Code's own terminal title, which the orb showed while its status name was the model's bare name. A numbered
// name is never the bare model name, so the terminal title no longer stands in for it.
test('a numbered orb shows its number, never the terminal title Claude Code gave it', () => {
  const LOOK = require('../lib/orb-look.js');
  const model = { name: 'Fable' };
  assert.equal(LOOK.titleOf({ status: { name: 'Fable' }, topic: 'Lead agent', model }), 'Lead agent', 'the old bare name let the terminal title through');
  assert.equal(LOOK.titleOf({ status: { name: 'Fable 1' }, topic: 'Lead agent', model }), 'Fable 1');
  assert.equal(LOOK.tagOf({ status: { name: 'Fable 2', state: 'idle' }, topic: 'Lead agent', model, state: 'idle' }).title, 'Fable 2');
});

test('an orb brought back with long saved logs is named from their ends only, and from what it carried when they start partway', () => {
  const t = H.setup();
  const t0 = ago(600000);
  const step = i => JSON.stringify({ t: t0 + 100 + i, e: 'pre', id: `toolu_${i}`, tool: 'Bash', say: 'Running the tests for the price book page' });
  const filler = (from, n) => Array.from({ length: n }, (_, i) => step(from + i)).join('\n') + '\n';
  const older = lines(session('', t0), prompt('', t0 + 10, 'Add the storm items to the price book')) + filler(0, 20000);
  const newer = filler(20000, 8000) + lines(prompt('', t0 + 90000, 'yes go ahead'), stop('', t0 + 90010));
  const had = { v: 2, name: 'Fix the tax rounding on the summary', touching: { project: '' }, local: { task: 'Fix the tax rounding on the summary', title: '' } };
  const rec = ownOrb(t, { number: 4, files: id => ({ 'events.jsonl.1': older, 'events.jsonl': newer, 'status.json': { ...had, id } }) });
  assert.ok(older.length + newer.length > 2_000_000, 'logs of a busy orb');
  const started = Date.now();
  t.beat(rec);
  assert.ok(Date.now() - started < 5000, 'restored without reading every line');
  assert.equal(H.statusOf(rec).name, 'Fix the tax rounding on the summary', 'the prompt that named it lies past what is read, so it keeps its carried name');
});

test('an orb brought back with nothing in its saved lines to name it is numbered, and keeps its project', () => {
  const t = H.setup();
  const plain = ownOrb(t, { number: 3, files: () => ({ 'events.jsonl': lines(prompt('', ago(9000), 'hi')) }) });
  t.beat(plain);
  assert.equal(H.statusOf(plain).name, 'Sonnet 3');
  const rec = ownOrb(t, { number: 1, files: id => ({ 'status.json': { v: 2, id, name: 'Lead agent', touching: { project: 'restomo' }, local: {} } }) });
  t.beat(rec);
  assert.equal(H.statusOf(rec).name, 'Restomo');
});

// ---------- the main orb's list (hub.js), on its own stand-ins (test/fixtures/main-orb) ----------

const MAIN = require('./fixtures/main-orb/stand-ins');

test('each orb the main orb lists, and its Needs lines, wear the orb\'s own colour and number, the model\'s only without one', async t => {
  const { S, hub } = MAIN.startMain(t);
  S.orbs.set('fable#1', MAIN.orbRec('fable', 1, { color: '#7cc61d', number: 1 }));
  S.orbs.set('fable#2', MAIN.orbRec('fable', 2, { color: '#ed4a78', number: 2 }));
  S.orbs.set('sonnet#1', MAIN.orbRec('sonnet', 1));
  const r = S.needs.add({ kind: 'finished', orb: 'desk1-fable-2', orbName: 'Fable 2', text: 'Fable 2 is done.' });
  assert.ok(r.ok, r.why);
  const looked = hub.look().map(o => [o.key, o.name, o.color, o.number]);
  assert.deepEqual(looked, [['fable#1', 'Fable 1', '#7cc61d', 1], ['fable#2', 'Fable 2', '#ed4a78', 2], ['sonnet#1', 'Sonnet 1', '#2563EB', 0]]);
  const state = await MAIN.hubDoor(S, 'hub.state');
  assert.deepEqual(state.orbs.map(o => [o.key, o.color, o.number]), [['fable#1', '#7cc61d', 1], ['fable#2', '#ed4a78', 2], ['sonnet#1', '#2563EB', 0]]);
  assert.equal(state.needs.find(l => l.text === 'Fable 2 is done.').color, '#ed4a78');
});
