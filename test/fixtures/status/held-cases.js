'use strict';
// Part of test/status-part.test.js, which runs these tests where it requires this file: a held prompt too long to show
// in its line, or one Claude Code would run as a command, keeps a way through. Go ahead anyway records a pass for that
// prompt in go-ahead.json and types nothing; the orb's next send of it goes through, once, and the status part spends
// the pass at that prompt and lets the turn it starts write past the other orb until that turn ends (go-ahead.json
// turn). Prompts and edits are sent through the real hook's prompt and prewrite steps (test/fixtures/status/overlap.js).
// Kept here so that no test file passes 800 lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const H = require('../status-part/helpers.js');
const O = require('./overlap.js');
const gates = require('../../../lib/hook-prewrite.js');
const atomic = require('../../../lib/atomic.js');

const lastPrompt = rec => H.readLines(rec).filter(l => l.e === 'prompt').pop();

test('Go ahead anyway on a held prompt too long to show records a pass and types nothing; the next send passes once with its turn\'s writes, and the third is held again', async () => {
  const t = H.setup();
  const { a, b, repo, tp } = O.overlapPair(t);
  const file = path.join(repo, 'src', 'prices.md');
  // 700 characters the line cannot show beside its sentence, and 70,000 that the hook could not keep at all.
  for (const words of [O.heldOf(700), O.heldOf(70000)]) {
    const name = `${words.length} characters`;
    const first = await O.sendPrompt(b, repo, tp, words);
    assert.equal(first.code, 2, name);
    assert.ok(first.err.endsWith(` ${O.HINTS.long}\n`), `${name}: ${first.err}`);
    t.beat(b);
    const line = O.ownLine(t, b, name);
    assert.deepEqual([line.buttons, line.data.prompt, line.data.unshown, line.data.hash], [['see-orb', 'suggest', 'go-ahead'], '', 'long', gates.promptHash(words)], name);
    assert.match(line.detail, /^Your orb "Shop: fix the prices" is also touching src\/prices\.md in shop\. /, name);
    assert.ok(line.detail.endsWith(` ${O.SAYS.long}`) && !line.detail.includes('email'), `${name}: none of the prompt is shown, and the line says what the button does`);
    const pressed = t.ctx.needs.act(line.id, 'go-ahead');
    assert.deepEqual([pressed.ok, pressed.did, t.typed, H.needsOf(t, 'overlap', b)], [true, 'recorded', [], []], `${name}: nothing is typed and the line is done`);
    const pass = H.readJson(O.goAheadFile(b));
    assert.deepEqual([pass.v, pass.ids, pass.once.map(o => [o.other, o.hash])], [1, [], [[a.orbId, gates.promptHash(words)]]], `${name}: the pass is for this prompt only`);
    assert.equal((await O.sendWrite(b, repo, tp, file)).code, 2, `${name}: a pass not yet spent lets no write through`);
    t.beat(b);
    O.putAway(t, O.ownLine(t, b, `${name}, the write before the send`), name);
    const second = await O.sendPrompt(b, repo, tp, words);
    assert.deepEqual([second.code, second.err], [0, ''], `${name}: the person sends it again, and it goes through`);
    t.beat(b);
    const turn = [{ other: a.orbId, at: lastPrompt(b).t }];
    assert.deepEqual(H.readJson(O.goAheadFile(b)), { v: 1, ids: [], turn }, `${name}: the prompt spent the pass, and the turn it started may write past that orb`);
    const inTurn = await O.sendWrite(b, repo, tp, file);
    assert.deepEqual([inTurn.code, inTurn.err], [0, ''], `${name}: the job the prompt started edits the file the other orb is touching`);
    H.hookLines(b, O.stop(tp, Date.now()));
    t.beat(b);
    assert.deepEqual(H.readJson(O.goAheadFile(b)), { v: 1, ids: [] }, `${name}: the turn ended at its Stop, and with it what the pass let through`);
    assert.equal((await O.sendWrite(b, repo, tp, file)).code, 2, `${name}: a write after that turn is held again`);
    t.beat(b);
    O.putAway(t, O.ownLine(t, b, `${name}, the write after the turn`), name);
    const third = await O.sendPrompt(b, repo, tp, words);
    assert.equal(third.code, 2, `${name}: the third send is held again`);
    t.beat(b);
    O.putAway(t, O.ownLine(t, b, name), name);
  }
  assert.deepEqual(t.typed, [], 'nothing was ever typed');
});

test('Go ahead anyway on a held prompt Claude Code would run as a command gives the same pass: the person sends it again, once, and nothing is typed', async () => {
  const t = H.setup();
  const { a, b, repo, tp } = O.overlapPair(t);
  // After spaces, after a line break, and 70,001 characters the hook could not keep, whose fate the hook gives.
  for (const words of ['  !del /q src\\prices.md', '\n!rm src/prices.md', `!${O.heldOf(70000)}`]) {
    const name = `${words.length} characters from ${JSON.stringify(words.slice(0, 8))}`;
    const first = await O.sendPrompt(b, repo, tp, words);
    assert.ok(first.code === 2 && first.err.endsWith(` ${O.HINTS.command}\n`), `${name}: ${first.err}`);
    t.beat(b);
    const line = O.ownLine(t, b, name);
    assert.deepEqual([line.buttons, line.data.prompt, line.data.unshown, line.data.hash], [['see-orb', 'suggest', 'go-ahead'], '', 'command', gates.promptHash(words)], name);
    assert.ok(line.detail.endsWith(` ${O.SAYS.command}`), `${name}: ${line.detail}`);
    assert.deepEqual([t.ctx.needs.act(line.id, 'go-ahead').did, t.typed], ['recorded', []], `${name}: the press types nothing`);
    assert.equal((await O.sendPrompt(b, repo, tp, words)).code, 0, `${name}: the person sends it again, and it goes through`);
    t.beat(b);
    assert.deepEqual(H.readJson(O.goAheadFile(b)).turn, [{ other: a.orbId, at: lastPrompt(b).t }], `${name}: its turn may write past that orb`);
    H.hookLines(b, O.stop(tp, Date.now()));
    t.beat(b);
    assert.equal((await O.sendPrompt(b, repo, tp, words)).code, 2, `${name}: the third send is held again`);
    t.beat(b);
    O.putAway(t, O.ownLine(t, b, name), name);
  }
  assert.deepEqual(t.typed, [], 'nothing was ever typed');
});

test('a line read back from needs.json that offers a pass never types, even with a prompt in it, and one with no fingerprint records nothing', () => {
  const first = H.setup();
  const b = H.openOrb(first);
  first.ctx.bus.emit('quit');
  const hash = gates.promptHash('Run the tests.');
  const command = gates.promptHash('!npm test');
  const line = (id, data, unshown = 'long') => ({
    id, kind: 'overlap', orb: b.orbId, orbName: 'Sonnet', text: 'A prompt for Sonnet was held so two orbs do not change the same files.', detail: O.SAYS[unshown],
    buttons: ['see-orb', 'go-ahead'], data: { prompt: 'Run the tests.', unshown, other: 'patpc0a1b_orb90', own: true, ...data }, dedupe: `overlap|${b.orbId}|${id}`, at: Date.now(),
  });
  const lines = [line('n1', { hash }), line('n2', { hash: 'not-a-fingerprint' }), line('n3', { prompt: '!npm test', hash: command }, 'command'), line('n4', { prompt: '!npm test' }, 'command')];
  fs.writeFileSync(path.join(first.data, 'needs.json'), JSON.stringify({ v: 1, lines }));
  const t = H.setup({ dataDir: first.data });
  t.ctx.orbs.set(b.key, b);
  t.ctx.bus.emit('orb-open', b);
  assert.deepEqual(t.ctx.needs.act('n2', 'go-ahead'), { ok: false, why: O.WHY.long });
  assert.deepEqual(t.ctx.needs.act('n4', 'go-ahead'), { ok: false, why: O.WHY.command });
  assert.equal(fs.existsSync(O.goAheadFile(b)), false);
  assert.equal(t.ctx.needs.act('n1', 'go-ahead').did, 'recorded');
  assert.equal(t.ctx.needs.act('n3', 'go-ahead').did, 'recorded');
  assert.deepEqual([t.typed, H.readJson(O.goAheadFile(b)).once.map(o => o.hash)], [[], [hash, command]]);
});

test('go-ahead.json from an earlier start is kept: Go ahead anyway adds to it, and a prompt spends only the passes given before it', () => {
  const t = H.setup();
  const { a, b, tp } = O.overlapPair(t);
  const old = { other: 'patpc0a1b_orb77', hash: gates.promptHash('Fix the old prices.'), at: O.ago(60000) };
  const later = { other: 'patpc0a1b_orb78', hash: gates.promptHash('Fix the new prices.'), at: Date.now() + 60000 };
  fs.writeFileSync(O.goAheadFile(b), JSON.stringify({ v: 1, ids: ['patpc0a1b_orb70'], once: [old, later, { other: 'x', hash: 'odd' }] }));
  const c = H.openOrb(t, { id: 'haiku', boardName: 'Haiku' });
  fs.writeFileSync(O.goAheadFile(c), JSON.stringify({ v: 1, ids: ['patpc0a1b_orb70'], once: [old, later] }));
  H.hookLines(c, O.session(tp, O.ago(5000)));
  t.beat(c);
  const at = O.ago(1000);
  H.hookLines(c, O.prompt(tp, at, 'Tidy the notes'));
  t.beat(c);
  assert.deepEqual(H.readJson(O.goAheadFile(c)), { v: 1, ids: ['patpc0a1b_orb70'], once: [later], turn: [{ other: old.other, at }] },
    'a prompt spends the passes given before it, and only those, and the turn it starts may write past their orbs');
  O.heldFile(b, 'Fix src/prices.md.', { orb: a.orbId, name: 'Shop: fix the prices', own: true, owner: 'pat' });
  t.beat(b);
  t.ctx.needs.act(H.needsOf(t, 'overlap', b)[0].id, 'go-ahead');
  assert.deepEqual(H.readJson(O.goAheadFile(b)), { v: 1, ids: ['patpc0a1b_orb70', a.orbId], once: [old, later] }, 'what an earlier start recorded stays');
});

test('the turn a pass let through ends at its Stop, a failed Stop or the exit, and the next prompt starts a turn of its own', () => {
  const t = H.setup();
  const b = H.openOrb(t);
  const { tp } = H.transcript(t);
  const t0 = O.ago(20000);
  const give = (other, at) => fs.writeFileSync(O.goAheadFile(b), JSON.stringify({ ...H.readJson(O.goAheadFile(b)),
    once: [{ other, hash: gates.promptHash(`Fix what ${other} is touching.`), at }] }));
  const send = (at, task) => { H.hookLines(b, O.prompt(tp, at, task)); t.beat(b); return H.readJson(O.goAheadFile(b)); };
  const line = (...lines) => { H.hookLines(b, ...lines); t.beat(b); return H.readJson(O.goAheadFile(b)); };
  fs.writeFileSync(O.goAheadFile(b), JSON.stringify({ v: 1, ids: ['patpc0a1b_orb70'] }));
  H.hookLines(b, O.session(tp, t0));
  give('patpc0a1b_orb81', t0 + 10);
  assert.deepEqual(send(t0 + 100, 'Fix the prices'), { v: 1, ids: ['patpc0a1b_orb70'], turn: [{ other: 'patpc0a1b_orb81', at: t0 + 100 }] });
  assert.deepEqual(line(O.stop(tp, t0 + 50)).turn, [{ other: 'patpc0a1b_orb81', at: t0 + 100 }], 'a Stop from before the turn leaves it');
  assert.deepEqual(line({ t: t0 + 200, e: 'stopfail', session: 's1', err: 'other' }), { v: 1, ids: ['patpc0a1b_orb70'] }, 'a failed Stop ends it');
  give('patpc0a1b_orb82', t0 + 300);
  assert.deepEqual(send(t0 + 400, 'Fix the totals').turn, [{ other: 'patpc0a1b_orb82', at: t0 + 400 }]);
  assert.deepEqual(send(t0 + 500, 'Tidy the notes'), { v: 1, ids: ['patpc0a1b_orb70'] }, 'a turn the person interrupted runs no Stop: the next prompt ends it');
  give('patpc0a1b_orb83', t0 + 600);
  assert.deepEqual(send(t0 + 700, 'Fix the rooms').turn, [{ other: 'patpc0a1b_orb83', at: t0 + 700 }]);
  t.ctx.bus.emit('term-exit', b, 0);
  assert.deepEqual([H.readJson(O.goAheadFile(b)), t.ctx.problems], [{ v: 1, ids: ['patpc0a1b_orb70'] }, []], 'the exit ends it');
});

test('a pass that cannot be spent, or a turn that cannot be closed, is told as a problem and go-ahead.json stays as it was', () => {
  const t = H.setup();
  const b = H.openOrb(t);
  const { tp } = H.transcript(t);
  const t0 = O.ago(20000);
  const had = { v: 1, ids: [], once: [{ other: 'patpc0a1b_orb81', hash: gates.promptHash('Fix the prices.'), at: t0 }] };
  fs.writeFileSync(O.goAheadFile(b), JSON.stringify(had));
  const real = atomic.writeJsonAtomic;
  const broken = (file, value) => { if (path.basename(file) === gates.GO_AHEAD_FILE) throw new Error('the disk is full'); return real(file, value); };
  const withBrokenDisk = lines => { atomic.writeJsonAtomic = broken; try { H.hookLines(b, ...lines); t.beat(b); } finally { atomic.writeJsonAtomic = real; } };
  withBrokenDisk([O.session(tp, t0 + 10), O.prompt(tp, t0 + 100, 'Fix the prices')]);
  assert.deepEqual(H.readJson(O.goAheadFile(b)), had);
  const turn = { v: 1, ids: [], turn: [{ other: 'patpc0a1b_orb81', at: t0 + 100 }] };
  fs.writeFileSync(O.goAheadFile(b), JSON.stringify(turn));
  withBrokenDisk([O.stop(tp, t0 + 200)]);
  assert.deepEqual(H.readJson(O.goAheadFile(b)), turn);
  assert.equal(t.ctx.problems.length, 2, t.ctx.problems.join(' '));
  assert.match(t.ctx.problems[0], /^Aidinal could not spend the pass Go ahead anyway gave \S.* \(the disk is full\)\.$/);
  assert.match(t.ctx.problems[1], /^Aidinal could not close the pass that let the last turn of \S.* write past another orb \(the disk is full\)\.$/);
});
