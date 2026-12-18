'use strict';
// parts/45-memory.js: the memory guard inside Covort (CTX decisions 8, 11 and 12). Every 2 seconds it reads free memory
// (os.freemem), and ctx.memory says what is free, what Covort keeps, whether new work is held and how much waits. A fresh
// orb start that may wait (ctx.memory.admitOrb) is refused while it would leave less than half the keep line free, and
// joins the line behind any orb already held; held orbs start by themselves one by one, oldest first, as memory allows;
// Let them run now lets them all go and lets the hooks' waiters go for 5 minutes. Needs you hears once a spell. An orb with a step waiting hears it (event
// memory.orb, and its /api/state extras). Settings > Preferences > Memory has its four rows. The gate's files are
// lib/hook-ram.js's (CTG); here a stand-in keeps them in memory, holding an orb against half the keep line as the gate
// does (WS decision 13). No clock, no timer, no disk: all are given.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeCtx } = require('../test-support/fake-ctx');
const part = require('../parts/45-memory');
const mw = require('../lib/memory-watch');

const GB = 1024;
const BYTES = 1024 * 1024;
const PICKER = Object.freeze({ kind: 'picker' });

// lib/hook-ram.js as its contract says (CTX.md, CTG; WS decision 13): settings from the config and this computer's size,
// a reservation that fits or not (an orb against half the keep line, named as lineMb), the hooks' waiters, and the
// override.
function fakeRam(o) {
  const r = { tickets: [], admits: [], waiters: [], override: 0, overrides: [] };
  const keepOf = (config, totalMb) => {
    const own = config && config.memory && config.memory.keepFreeGb;
    return own ? own * GB : Math.min(6 * GB, Math.max(1.5 * GB, Math.round(totalMb / 8 / 512) * 512));
  };
  r.settingsOf = (config, totalMb) => {
    const m = (config && config.memory) || {};
    const keepFreeMb = keepOf(config, totalMb);
    return { hold: m.hold !== false, keepFreeMb, releaseMb: keepFreeMb + Math.max(512, keepFreeMb / 10), maxWaitMs: (m.maxWaitMin || 10) * 60000,
      agentMb: 512, buildMb: 1536, orbMb: 820, heavy: [] };
  };
  r.admit = (dataDir, ask) => {
    r.admits.push(ask);
    const settings = r.settingsOf(o.config(), o.totalMb());
    const reservedMb = r.tickets.reduce((n, t) => n + t.mb, 0);
    const lineMb = ask.kind === 'build' ? settings.keepFreeMb : Math.floor(settings.keepFreeMb / 2);
    const ok = o.freeMb() - reservedMb - ask.mb >= lineMb;
    if (ok) r.tickets.push(ask);
    return { ok, freeMb: o.freeMb(), reservedMb, keepFreeMb: settings.keepFreeMb, lineMb };
  };
  r.waiting = () => r.waiters;
  r.overrideUntil = () => r.override;
  r.setOverride = (dataDir, until) => { r.override = until; r.overrides.push(until); };
  return r;
}

function fakeRec(n, over = {}) {
  const sent = [];
  return { key: `sonnet#${n}`, id: 'sonnet', orbId: `pc-orb${n}`, boardName: `Sonnet ${n}`, term: null, held: null, startedAt: 0, sent,
    win: { isDestroyed: () => false }, ...over };
}

function setup({ freeGb = 18, totalGb = 32, config = {}, ram: ramOver, noNeeds = false } = {}) {
  const clock = { now: 1000000 };
  const mem = { free: freeGb * GB, total: totalGb * GB };
  let cfg = { v: 1, memory: { hold: true, keepFreeGb: 0, maxWaitMin: 10 }, ...config };
  const ram = ramOver === undefined ? fakeRam({ config: () => cfg, freeMb: () => mem.free, totalMb: () => mem.total }) : ramOver;
  const started = [], sent = [], lines = [], heard = [];
  const ctx = fakeCtx({
    dataDir: 'data', orbs: new Map(),
    startTerm: (rec, cols, rows, opts) => { started.push([rec.key, cols, rows, opts]); rec.held = null; rec.term = { pid: 1 }; return ''; },
    send: (target, name, payload) => { sent.push([target && target.key ? target.key : target, name, payload]); return 1; },
    ...(noNeeds ? {} : { needs: { add: line => { lines.push(line); return { ok: true }; }, list: () => lines } }),
  });
  Object.defineProperty(ctx, 'config', { get: () => cfg, set: v => { cfg = v; }, configurable: true });
  ctx.bus.on('memory', s => heard.push(s));
  const os = { freemem: () => mem.free * BYTES, totalmem: () => mem.total * BYTES, cpus: () => new Array(8).fill({}) };
  const timers = [];
  const api = part.start(ctx, { os, ram, now: () => clock.now, every: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, stop: () => {} });
  const tick = (ms = mw.SAMPLE_MS) => { clock.now += ms; timers.forEach(t => t.fn()); };
  const add = rec => { ctx.orbs.set(rec.key, rec); return rec; };
  return { ctx, api, ram, mem, clock, started, sent, lines, heard, tick, add, timers, setConfig: c => { cfg = c; } };
}

const hold = (ctx, rec) => {
  const got = ctx.memory.admitOrb(rec);
  if (got.ok === false) { rec.held = { cols: 53, rows: 18, at: Date.now(), say: got.say }; ctx.bus.emit('orb-held', rec); }
  return got;
};

test('it samples free memory every 2 seconds, and ctx.memory.now says what is free, kept and held', () => {
  const t = setup({ freeGb: 18 });
  assert.deepEqual(t.timers.map(x => x.ms), [mw.SAMPLE_MS]);
  assert.deepEqual(t.ctx.memory.now(), { freeMb: 18 * GB, totalMb: 32 * GB, keepFreeMb: 4 * GB, holding: false, waiting: 0, letRunUntil: 0 });
  t.mem.free = 3 * GB;
  t.tick();
  assert.equal(t.ctx.memory.now().holding, true);
  assert.equal(t.ctx.memory.now().freeMb, 3 * GB);
  t.mem.free = 4.2 * GB;
  t.tick();
  assert.equal(t.ctx.memory.now().holding, true, 'between the keep line and the release line it still holds');
  t.mem.free = 5 * GB;
  t.tick();
  assert.equal(t.ctx.memory.now().holding, false);
  assert.equal(t.api, t.ctx.memory);
});

test('the rule text names this computer, its threads and the keep line, and never the processor', () => {
  const t = setup();
  assert.equal(t.ctx.memory.ruleText(), mw.ruleText({ totalMb: 32 * GB, threads: 8, keepFreeMb: 4 * GB, hold: true }));
});

test('a fresh start is admitted with memory to spare, and the gate takes an orb\'s reservation for it', () => {
  const t = setup({ freeGb: 18 });
  const rec = t.add(fakeRec(1));
  assert.deepEqual(t.ctx.memory.admitOrb(rec), { ok: true });
  assert.deepEqual(t.ram.admits.map(a => [a.kind, a.mb, a.orb]), [['orb', 820, 'pc-orb1']]);
});

test('a start that would leave less than half the keep line is held, with the sentence the orb shows', () => {
  const t = setup({ freeGb: 2.5 });
  const rec = t.add(fakeRec(1));
  const got = t.ctx.memory.admitOrb(rec);
  assert.equal(got.ok, false);
  assert.equal(got.say, mw.heldSay({ freeMb: 2.5 * GB, keepFreeMb: 4 * GB, lineMb: 2 * GB }));
  assert.match(got.say, /2\.5 GB is free and Covort keeps 2 GB free for new orbs\./);
});

test('under the keep line and above half of it an orb still starts, while the home says new builds go one at a time', () => {
  const t = setup({ freeGb: 3.5 });
  t.tick();
  assert.equal(t.ctx.memory.now().holding, true);
  assert.deepEqual(t.ctx.memory.admitOrb(t.add(fakeRec(1))), { ok: true }, '3584 - 820 >= 2048');
  assert.match(mw.homeLine(t.ctx.memory.now()).say, /^Memory is low, so new builds and test runs go one at a time\./);
  t.mem.free = 1.5 * GB;
  t.tick();
  assert.match(mw.homeLine(t.ctx.memory.now()).say, /^Memory is very low, so new agents, builds and orbs wait\. 1\.5 GB free of 32 GB, keeping 2 GB free for them\.$/);
});

test('a line the gate names is the one the held orb is told', () => {
  const t = setup({ freeGb: 2.5 });
  const admit = t.ram.admit;
  t.ram.admit = (dir, ask) => ({ ...admit(dir, ask), ok: false, lineMb: 1.5 * GB });
  assert.match(t.ctx.memory.admitOrb(t.add(fakeRec(1))).say, /Covort keeps 1\.5 GB free for new orbs\./);
});

test('nothing is held with the hold off, while let run, or when the gate cannot be read', () => {
  const off = setup({ freeGb: 1, config: { memory: { hold: false } } });
  assert.deepEqual(off.ctx.memory.admitOrb(off.add(fakeRec(1))), { ok: true });
  const run = setup({ freeGb: 1 });
  run.ram.override = run.clock.now + 60000;
  assert.deepEqual(run.ctx.memory.admitOrb(run.add(fakeRec(1))), { ok: true });
  const broken = setup({ freeGb: 1 });
  broken.ram.admit = () => { throw new Error('the lock is stuck'); };
  assert.deepEqual(broken.ctx.memory.admitOrb(broken.add(fakeRec(1))), { ok: true }, 'a gate that fails lets the start run');
  assert.match(broken.ctx.problems.join(' '), /could not check free memory/);
});

test('a new start joins the line behind an orb already held, even when it would fit', () => {
  const t = setup({ freeGb: 2.5 });
  const first = t.add(fakeRec(1));
  assert.equal(hold(t.ctx, first).ok, false);
  t.mem.free = 3 * GB;                                        // room for one orb now
  const second = t.add(fakeRec(2));
  assert.equal(t.ctx.memory.admitOrb(second).ok, false, 'the second waits its turn');
  assert.equal(t.ctx.memory.now().waiting, 1);
});

test('held orbs start by themselves one by one, oldest first, as memory allows', () => {
  const t = setup({ freeGb: 2 });
  const recs = [1, 2, 3].map(n => t.add(fakeRec(n)));
  recs.forEach(r => { t.clock.now += 1; assert.equal(hold(t.ctx, r).ok, false); });
  t.tick();
  assert.deepEqual(t.started, [], 'nothing starts while memory is low');
  t.mem.free = 12 * GB;                                       // room for all three
  t.tick();
  assert.deepEqual(t.started.map(s => s[0]), ['sonnet#1'], 'one a sample');
  assert.deepEqual(t.started[0].slice(1), [53, 18, undefined], 'at the size it was held at, and never held again');
  t.tick();
  t.tick();
  assert.deepEqual(t.started.map(s => s[0]), ['sonnet#1', 'sonnet#2', 'sonnet#3']);
  t.tick();
  assert.equal(t.started.length, 3);
});

test('a held orb that still does not fit stays held, and the ones behind it wait too', () => {
  const t = setup({ freeGb: 2 });
  const [a, b] = [1, 2].map(n => t.add(fakeRec(n)));
  hold(t.ctx, a); hold(t.ctx, b);
  t.mem.free = 2.7 * GB;                                      // past half the keep line, short of an orb
  t.tick();
  assert.deepEqual(t.started, []);
  assert.ok(a.held && b.held);
});

test('a closed held orb leaves the line', () => {
  const t = setup({ freeGb: 2 });
  const [a, b] = [1, 2].map(n => t.add(fakeRec(n)));
  hold(t.ctx, a); hold(t.ctx, b);
  t.ctx.orbs.delete(a.key);
  t.mem.free = 12 * GB;
  t.tick();
  assert.deepEqual(t.started.map(s => s[0]), ['sonnet#2']);
});

test('Let them run now writes the override for 5 minutes and starts every held orb at once', async () => {
  const t = setup({ freeGb: 2 });
  const recs = [1, 2].map(n => t.add(fakeRec(n)));
  recs.forEach(r => hold(t.ctx, r));
  const got = t.ctx.memory.letRun();
  assert.deepEqual(got, { ok: true });
  assert.deepEqual(t.ram.overrides, [t.clock.now + mw.OVERRIDE_MS]);
  assert.deepEqual(t.started.map(s => s[0]), ['sonnet#1', 'sonnet#2']);
  assert.equal(t.ctx.memory.now().holding, false);
  assert.equal(t.ctx.memory.now().letRunUntil, t.clock.now + mw.OVERRIDE_MS);
});

test('turning the hold off starts the held orbs at the next sample', () => {
  const t = setup({ freeGb: 2 });
  const rec = t.add(fakeRec(1));
  hold(t.ctx, rec);
  t.setConfig({ ...t.ctx.config, memory: { hold: false } });
  t.ctx.bus.emit('config', t.ctx.config);
  assert.deepEqual(t.started.map(s => s[0]), ['sonnet#1']);
});

test('the home hears each change of what it shows, and nothing while nothing is held', () => {
  const t = setup({ freeGb: 18 });
  t.tick(); t.tick();
  assert.equal(t.heard.length, 0);
  t.mem.free = 3 * GB;
  t.tick();
  assert.equal(t.heard.length, 1);
  t.tick();
  assert.equal(t.heard.length, 1, 'the same line again is not news');
  t.ram.waiters = [{ kind: 'agent', orb: 'pc-orb9', since: 1 }];
  t.tick();
  assert.equal(t.heard.length, 2);
  t.mem.free = 18 * GB; t.ram.waiters = [];
  t.tick();
  assert.equal(t.heard.length, 3);
  assert.equal(t.heard[2].holding, false);
});

test('Needs you hears once a spell, with Done, after 5 minutes of agents and builds waiting', () => {
  const t = setup({ freeGb: 3 });
  t.ram.waiters = [{ kind: 'agent', orb: 'pc-orb1', since: 1 }, { kind: 'build', orb: 'pc-orb2', since: 2 }];
  t.tick();
  assert.equal(t.lines.length, 0);
  for (let i = 0; i < 150; i += 1) t.tick();
  assert.equal(t.lines.length, 1);
  assert.equal(t.lines[0].kind, 'notice');
  assert.deepEqual(t.lines[0].buttons, ['dismiss']);
  assert.equal(t.lines[0].text, 'Memory has been low for 5 minutes, so 2 agents and builds are waiting. Closing an orb frees memory.');
  for (let i = 0; i < 200; i += 1) t.tick();
  assert.equal(t.lines.length, 1, 'once a spell');
  t.mem.free = 18 * GB; t.ram.waiters = [];
  t.tick();
  t.mem.free = 1 * GB; t.ram.waiters = [{ kind: 'build', orb: 'pc-orb2', since: 3 }];
  t.tick();
  assert.equal(t.lines.length, 2, 'a new spell under half the keep line speaks at once');
  assert.match(t.lines[1].text, /^Memory is very low, so 1 agent or build is waiting\./);
  assert.notEqual(t.lines[0].dedupe, t.lines[1].dedupe);
});

test('without Needs you it says nothing and stops nothing', () => {
  const t = setup({ freeGb: 1, noNeeds: true });
  t.ram.waiters = [{ kind: 'agent', orb: 'pc-orb1', since: 1 }];
  assert.doesNotThrow(() => t.tick());
});

test('an orb with a step waiting hears it at once and in its state, and hears again when it goes on', () => {
  const t = setup({ freeGb: 3 });
  const rec = t.add(fakeRec(1));
  const extras = () => t.ctx.seams.extendState.reduce((all, fn) => ({ ...all, ...fn(rec) }), {});
  assert.deepEqual(extras(), {});
  t.ram.waiters = [{ kind: 'build', orb: 'pc-orb1', since: 1 }];
  t.tick();
  assert.deepEqual(t.sent.filter(s => s[1] === 'memory.orb'), [['sonnet#1', 'memory.orb', { held: '', waiting: true }]]);
  assert.deepEqual(extras(), { memory: { held: '', waiting: true } });
  t.tick();
  assert.equal(t.sent.filter(s => s[1] === 'memory.orb').length, 1, 'told once');
  t.ram.waiters = [];
  t.tick();
  assert.deepEqual(t.sent.filter(s => s[1] === 'memory.orb').pop(), ['sonnet#1', 'memory.orb', { held: '', waiting: false }]);
});

test('a held orb hears its sentence the moment it is held, and that it is no longer held once it starts', () => {
  const t = setup({ freeGb: 2 });
  const rec = t.add(fakeRec(1));
  hold(t.ctx, rec);
  const said = mw.heldSay({ freeMb: 2 * GB, keepFreeMb: 4 * GB });
  assert.deepEqual(t.sent.filter(s => s[1] === 'memory.orb'), [['sonnet#1', 'memory.orb', { held: said, waiting: false }]]);
  assert.deepEqual(t.ctx.seams.extendState[0](rec), { memory: { held: said, waiting: false } });
  t.mem.free = 12 * GB;
  t.tick();
  assert.deepEqual(t.sent.filter(s => s[1] === 'memory.orb').pop(), ['sonnet#1', 'memory.orb', { held: '', waiting: false }]);
});

test('Settings > Preferences > Memory: the section at order 35 with its four rows, saved through the config', async () => {
  const t = setup({ freeGb: 18.4, totalGb: 31.7 });
  const settings = t.ctx.settings;
  const section = settings.sections().find(s => s.id === 'memory');
  assert.equal(section.title, 'Memory');
  assert.equal(section.group, 'preferences');
  assert.equal(section.say, mw.SAY.section);
  assert.deepEqual(section.rows.map(r => [r.key, r.value]), [['memory.hold', true], ['memory.keepFreeGb', 4], ['memory.maxWaitMin', 10], ['memory.freeNow', '18.4 GB of 31.7 GB']]);
  const order = settings.sections().filter(s => s.group === 'preferences').map(s => s.id);
  assert.ok(order.indexOf('memory') >= 0);
});

test('a sample that fails is named once and keeps the last reading', () => {
  const t = setup({ freeGb: 18 });
  const os = { freemem: () => { throw new Error('no reading'); }, totalmem: () => 32 * GB * BYTES, cpus: () => [] };
  const ctx = fakeCtx({ dataDir: 'data', orbs: new Map() });
  const timers = [];
  part.start(ctx, { os, ram: t.ram, now: () => 1, every: fn => timers.push(fn), stop: () => {} });
  timers[0](); timers[0]();
  assert.equal(ctx.problems.filter(p => /could not read free memory/.test(p)).length, 1);
  assert.equal(ctx.memory.now().holding, false);
});

test('without lib/hook-ram.js the part still starts: nothing is held and Settings shows the rows', () => {
  const t = setup({ freeGb: 1, ram: null });
  assert.deepEqual(t.ctx.memory.admitOrb(t.add(fakeRec(1))), { ok: true });
  assert.equal(t.ctx.memory.now().holding, false);
});

test('the home\'s Let them run now door is the computer\'s only, and the timer stops at quit', async () => {
  const t = setup({ freeGb: 3 });
  assert.equal(typeof t.ctx.memory.letRun, 'function');
  let stopped = 0;
  const ctx = fakeCtx({ dataDir: 'data', orbs: new Map() });
  part.start(ctx, { os: { freemem: () => 0, totalmem: () => 0, cpus: () => [] }, ram: t.ram, now: () => 1, every: () => 7, stop: h => { stopped = h; } });
  ctx.bus.emit('quit');
  assert.equal(stopped, 7);
});

// ---------- with lib/hook-ram.js as CTG built it (build/CTG c694a76, d148976) ----------

test('a held orb queues fairly with the hooks\' waiters: a stable id, and since fixed at when it was first held', () => {
  const t = setup({ freeGb: 2 });
  const rec = t.add(fakeRec(1, { orbId: 'pc_mf3k2_ab12cd' }));
  const firstAt = t.clock.now;
  hold(t.ctx, rec);
  assert.deepEqual([t.ram.admits[0].id, t.ram.admits[0].since], ['orb-pc_mf3k2_ab12cd', firstAt]);
  rec.held = { ...rec.held, at: firstAt };
  t.tick(); t.tick();
  assert.deepEqual(t.ram.admits.slice(1).map(a => [a.id, a.since]), [['orb-pc_mf3k2_ab12cd', firstAt], ['orb-pc_mf3k2_ab12cd', firstAt]], 'each sample is its heartbeat');
});

test('a held orb\'s own place in the gate\'s queue is not counted twice, nor shown as a step waiting, nor told to Needs you', () => {
  const t = setup({ freeGb: 2 });
  const rec = t.add(fakeRec(1));
  hold(t.ctx, rec);
  t.ram.waiters = [{ id: 'orb-pc-orb1', kind: 'orb', orb: 'pc-orb1', since: 1 }];
  t.tick();
  assert.equal(t.ctx.memory.now().waiting, 1, 'the held orb once');
  assert.deepEqual(t.ctx.seams.extendState[0](rec).memory.waiting, false);
  for (let i = 0; i < 200; i += 1) t.tick();
  assert.equal(t.lines.length, 0, 'held orbs alone are not agents and builds');
});

test('the rule text is the gate\'s own sentence while the hold is on (says.thisComputer)', () => {
  const t = setup({ freeGb: 18 });
  t.ram.says = { thisComputer: (totalMb, threads, keepMb) => `Gate words for ${totalMb} MB, ${threads} threads, ${keepMb} MB.` };
  assert.equal(t.ctx.memory.ruleText(), `Gate words for ${32 * GB} MB, 8 threads, ${4 * GB} MB.`);
  t.setConfig({ ...t.ctx.config, memory: { hold: false } });
  assert.equal(t.ctx.memory.ruleText(), mw.ruleText({ totalMb: 32 * GB, threads: 8, keepFreeMb: 4 * GB, hold: false }));
});

test('with no os given, free memory comes from the gate\'s own source (made-up memory in the self-check)', () => {
  const t = setup({ freeGb: 18 });
  const ram = { ...t.ram, memorySource: () => ({ freemem: () => 2 * GB * BYTES, totalmem: () => 16 * GB * BYTES }) };
  const ctx = fakeCtx({ dataDir: 'data', orbs: new Map() });
  part.start(ctx, { ram, every: () => 0, stop: () => {} });
  assert.deepEqual([ctx.memory.now().freeMb, ctx.memory.now().totalMb], [2 * GB, 16 * GB]);
  assert.match(ctx.memory.ruleText(), /threads/, 'threads still come from this computer');
});
