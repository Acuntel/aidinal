'use strict';
// Part of test/status-part.test.js, which runs these tests where it requires this file: a held prompt too long to show
// in its line keeps a way through. Go ahead anyway records a pass for that prompt in go-ahead.json and types nothing;
// the orb's next send of it goes through, once, and the status part spends the pass at that prompt. Prompts are sent
// through the real hook's prompt step (test/fixtures/status/overlap.js). Kept here so that no test file passes 800 lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const H = require('../status-part/helpers.js');
const O = require('./overlap.js');
const gates = require('../../../lib/hook-prewrite.js');

test('Go ahead anyway on a held prompt too long to show records a pass and types nothing; the next send passes once, and the third is held again', async () => {
  const t = H.setup();
  const { a, b, repo, tp } = O.overlapPair(t);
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
    const second = await O.sendPrompt(b, repo, tp, words);
    assert.deepEqual([second.code, second.err], [0, ''], `${name}: the person sends it again, and it goes through`);
    t.beat(b);
    assert.deepEqual(H.readJson(O.goAheadFile(b)), { v: 1, ids: [] }, `${name}: the prompt spent the pass`);
    const third = await O.sendPrompt(b, repo, tp, words);
    assert.equal(third.code, 2, `${name}: the third send is held again`);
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
  const line = (id, data) => ({
    id, kind: 'overlap', orb: b.orbId, orbName: 'Sonnet', text: 'A prompt for Sonnet was held so two orbs do not change the same files.', detail: O.SAYS.long,
    buttons: ['see-orb', 'go-ahead'], data: { prompt: 'Run the tests.', unshown: 'long', other: 'patpc0a1b_orb90', own: true, ...data }, dedupe: `overlap|${b.orbId}|${id}`, at: Date.now(),
  });
  fs.writeFileSync(path.join(first.data, 'needs.json'), JSON.stringify({ v: 1, lines: [line('n1', { hash }), line('n2', { hash: 'not-a-fingerprint' })] }));
  const t = H.setup({ dataDir: first.data });
  t.ctx.orbs.set(b.key, b);
  t.ctx.bus.emit('orb-open', b);
  assert.deepEqual(t.ctx.needs.act('n2', 'go-ahead'), { ok: false, why: O.WHY.long });
  assert.equal(fs.existsSync(O.goAheadFile(b)), false);
  assert.equal(t.ctx.needs.act('n1', 'go-ahead').did, 'recorded');
  assert.deepEqual([t.typed, H.readJson(O.goAheadFile(b)).once.map(o => o.hash)], [[], [hash]]);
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
  H.hookLines(c, O.prompt(tp, O.ago(1000), 'Tidy the notes'));
  t.beat(c);
  assert.deepEqual(H.readJson(O.goAheadFile(c)), { v: 1, ids: ['patpc0a1b_orb70'], once: [later] }, 'a prompt spends the passes given before it, and only those');
  O.heldFile(b, 'Fix src/prices.md.', { orb: a.orbId, name: 'Shop: fix the prices', own: true, owner: 'pat' });
  t.beat(b);
  t.ctx.needs.act(H.needsOf(t, 'overlap', b)[0].id, 'go-ahead');
  assert.deepEqual(H.readJson(O.goAheadFile(b)), { v: 1, ids: ['patpc0a1b_orb70', a.orbId], once: [old, later] }, 'what an earlier start recorded stays');
});
