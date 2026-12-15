'use strict';
// The Plain feed kept by the status part (lib/feed-keeper.js in parts/20-status.js): every orb's feed is sent to its
// page as it changes, its turn's summary and tokens are written after each Stop as a sum line, /api/state carries the
// whole feed, ctx.feeds gives it to the phone, and an orb brought back after a restart has the same history. Everything
// runs on a fake ctx with temp folders: no window, no Claude Code, no real user folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('./fixtures/status-part/helpers.js');
const keeper = require('../lib/feed-keeper.js');
const feedLib = require('../lib/plain-feed.js');

const meter = (rec, total) => fs.writeFileSync(path.join(rec.dir, 'meter.json'), JSON.stringify({ v: 1, at: 1, model: 'Fable', tokens: { in: total - 10, out: 10 } }));
const feedsSent = (t, rec) => t.ctx.called('send').filter(a => a[0] === rec && a[1] === 'feed').map(a => a[2]);

test('the status part sends each orb its feed, writes the turn\'s summary and tokens after the Stop, and states the whole feed', async () => {
  const t = H.setup();
  const rec = H.openOrb(t);
  const tr = H.transcript(t);
  const now = Date.now();
  meter(rec, 1000);
  H.hookLines(rec, { t: now, e: 'session', source: 'startup', tp: tr.tp }, { t: now + 10, e: 'prompt', task: 'Fix the tax on the summary', tp: tr.tp },
    { t: now + 20, e: 'pre', id: 'r1', tool: 'Read', say: 'Reading src/tax.js' }, { t: now + 30, e: 'post', id: 'r1', tool: 'Read', ok: true });
  await t.beat(rec);
  const first = feedsSent(t, rec).pop();
  assert.ok(first, 'the page was sent its feed');
  assert.deepEqual(first.items.map(i => [i.k, i.text]), [['you', 'Fix the tax on the summary'], ['step', 'Read a file']]);
  meter(rec, 19400);
  tr.reply('I fixed the tax on the summary row. The tests pass.\n\n```js\nconst tax = 1;\n```', now + 50);
  H.hookLines(rec, { t: now + 60, e: 'stop', tp: tr.tp });
  await t.beat(rec);
  const sums = H.readLines(rec).filter(l => l.e === 'sum');
  assert.deepEqual(sums, [{ t: now + 60, e: 'sum', of: now + 60, text: 'I fixed the tax on the summary row. The tests pass.', tok: 18400 }]);
  const last = feedsSent(t, rec).pop();
  const end = last.items[last.items.length - 1];
  assert.deepEqual([end.k, end.text, end.meta], ['end', 'I fixed the tax on the summary row. The tests pass.', '18.4k tokens']);
  const status = t.ctx.called('send').filter(a => a[1] === 'status').pop()[2];
  assert.equal(status.summary, 'I fixed the tax on the summary row. The tests pass.', 'the status carries the summary, for a teammate\'s view');
  const count = feedsSent(t, rec).length;
  await t.beat(rec);
  assert.equal(feedsSent(t, rec).length, count, 'an unchanged feed is not sent again');
  const extra = t.ctx.seams.extendState.map(fn => fn(rec)).find(x => x && x.feed);
  assert.deepEqual(extra.feed, feedLib.wire({ items: [] }).concat(last.items), '/api/state carries the whole feed');
  assert.deepEqual(t.ctx.feeds.of(rec), extra.feed);
  assert.deepEqual(t.ctx.feeds.of({ key: 'nobody' }), []);
});

test('an orb brought back after a restart has the same history, its summaries included', async () => {
  const t = H.setup();
  const rec = H.openOrb(t);
  const now = Date.now();
  H.hookLines(rec, { t: now, e: 'prompt', task: 'Add the rooms' }, { t: now + 5, e: 'pre', id: 'e1', tool: 'Edit', files: ['C:/work/rooms-list.js'] },
    { t: now + 6, e: 'post', id: 'e1', tool: 'Edit', ok: true, files: ['C:/work/rooms-list.js'] }, { t: now + 9, e: 'stop', did: ['Added the rooms list.'] });
  await t.beat(rec);
  const before = t.ctx.feeds.of(rec);
  assert.deepEqual(before.map(i => i.text), ['Add the rooms', 'Edited the rooms list', 'Added the rooms list.']);
  const again = { rec: { key: 'k', dir: rec.dir }, status: null };
  const fresh = keeper.createFeeds({ send: () => 1 }, { write: () => {}, reply: () => '', tracker: () => again });
  await fresh.open(again);
  assert.deepEqual(feedLib.wire(again.feed), before);
});

test('a feed rebuilt at a restart is made true to the live status: work left running and a step in flight were stopped', async () => {
  const dir = H.tempDir('feed-restart');
  const t0 = Date.UTC(2026, 11, 12, 9, 0, 0);
  const saved = [
    { t: t0, e: 'prompt', task: 'Update Restomo' },
    { t: t0 + 1, e: 'pre', id: 'w1', tool: 'Workflow', say: 'Running a workflow' },
    { t: t0 + 2, e: 'post', id: 'w1', tool: 'Workflow', say: 'Running a workflow: Restomo update', ok: true, bg: true, bgId: 'wt1', wf: { taskId: 'wt1', runId: 'r1' } },
    { t: t0 + 3, e: 'pre', id: 'r1', tool: 'Read' },
  ];
  fs.writeFileSync(path.join(dir, 'events.jsonl'), saved.map(l => JSON.stringify(l)).join('\n') + '\n');
  const statusLib = require('../lib/status.js');
  const t = { rec: { key: 'again', dir }, status: statusLib.empty({ id: 'patpc_orb1' }) };
  const k = keeper.createFeeds({ send: () => 1 }, { write: () => {}, reply: () => '', tracker: () => t });
  await k.open(t);
  const items = feedLib.wire(t.feed);
  assert.deepEqual(items.filter(i => i.k === 'bg').map(i => [i.label, i.state]), [['Restomo update', 'stopped']]);
  assert.deepEqual(items.filter(i => i.k === 'step').map(i => [i.dot, i.text]), [['stop', 'Stopped reading a file']]);
});

test('a beat with nothing new does no work for the feed', async () => {
  const t = { rec: { key: 'quiet', dir: H.tempDir('feed-quiet') }, status: null };
  const sent = [];
  const k = keeper.createFeeds({ send: (rec, name, p) => { sent.push(p); return 1; } }, { write: () => {}, reply: () => '', tracker: () => t });
  await k.open(t);
  k.fold(t, { t: 5, e: 'prompt', task: 'Hello there' });
  const real = feedLib.part;
  let parts = 0;
  feedLib.part = (...a) => { parts += 1; return real(...a); };
  try {
    k.publish(t);
    for (let i = 0; i < 20; i += 1) k.publish(t);
    assert.equal(parts, 1, 'the feed is measured once, when it changed');
    k.fold(t, { t: 6, e: 'prompt', task: 'And again' });
    k.publish(t);
    assert.equal(parts, 2);
  } finally {
    feedLib.part = real;
  }
  assert.equal(sent.length, 2);
});

test('a long log is rebuilt in parts, and the lines that come meanwhile are held and folded after it, in order', async () => {
  const dir = H.tempDir('feed-long');
  const t0 = Date.UTC(2026, 11, 12, 9, 0, 0);
  const lines = Array.from({ length: Math.max(feedLib.MAX_ITEMS + 20, keeper.CHUNK * 2 + 7) }, (_, i) => JSON.stringify({ t: t0 + i, e: 'prompt', task: `Message ${i}` }));
  fs.writeFileSync(path.join(dir, 'events.jsonl'), lines.join('\n') + '\n');
  const turns = [], sent = [];
  const t = { rec: { key: 'long', dir }, status: null };
  const k = keeper.createFeeds({ send: (rec, name, p) => { sent.push(p); return 1; } }, { write: () => {}, reply: () => '', tracker: () => t, later: fn => turns.push(fn) });
  const done = k.open(t);
  assert.equal(turns.length, 1, 'the first part is read at once, the next on a later turn');
  k.fold(t, { t: t0 + 9999, e: 'prompt', task: 'A live message' });
  k.publish(t);
  assert.deepEqual(sent, [], 'nothing is sent while the feed is rebuilt');
  while (turns.length) turns.shift()();
  await done;
  const texts = feedLib.wire(t.feed).map(i => i.text);
  assert.equal(texts.length, feedLib.MAX_ITEMS);
  assert.deepEqual(texts.slice(-2), [`Message ${lines.length - 1}`, 'A live message'], 'the held line comes after the rebuilt ones');
  k.publish(t);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].items.length, feedLib.MAX_ITEMS, 'a feed that fits a page event is sent whole');
});

test('the keeper refuses to start without what it needs, and does nothing for a tracker with no feed or no folder', () => {
  assert.throws(() => keeper.createFeeds({}, {}), /line writer/);
  assert.throws(() => keeper.createFeeds(null, null), /line writer/);
  const sent = [];
  const k = keeper.createFeeds({ send: (...a) => { sent.push(a); return 0; } }, { write: () => {}, reply: () => '', tracker: () => undefined });
  const t = { rec: { key: 'x', dir: 'relative/dir' } };
  k.open(t);
  assert.equal(t.feed, undefined, 'a folder that is not a full path is not read');
  k.fold(t, { t: 1, e: 'prompt', task: 'Hi there' });
  k.publish(t);
  assert.deepEqual(sent, []);
  const u = { rec: { key: 'y' }, feed: feedLib.empty(), status: null };
  k.fold(u, { t: 1, e: 'prompt', task: 'Hello' });
  k.publish(u);
  k.publish(u);
  assert.equal(sent.length, 2, 'a refused event goes again');
  assert.equal(keeper.meterTotal(''), null);
});
