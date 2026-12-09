'use strict';
// The engine-neutral word feed: the body checks, the window a start is for, voice.json, the main-process feed that
// spreads word pushes in time, the page-safe schedule, the server's /api/voice/* door, and tools/feed-check.js.
// Every voice.json here is in a temp folder; the real one under LOCALAPPDATA is never read or written.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const wordFeed = require('../lib/word-feed');
const ws = require('../lib/word-schedule');
const feedCheck = require('../tools/feed-check');
const { request, tempDir, startServer } = require('./fixtures/server/http');

const ROOT = path.join(__dirname, '..');
const FAKE_ENGINE = path.join(__dirname, 'fixtures', 'word-feed', 'fake-engine.js');
const FEED_CHECK = path.join(ROOT, 'tools', 'feed-check.js');
const CHILD_WAIT_MS = 30000;
const VOICE = 'x-aidinal-voice';             // the header that carries the token from voice.json

const body = (type, extra = {}) => ({ v: 1, engine: 'localflow', type, ...extra });

// ---------- parse ----------

test('parse takes each body the format names and gives a clean copy', () => {
  const hello = wordFeed.parse(body('hello', { talkKey: 'LeftAlt', askKey: 'RightAlt' }));
  assert.deepEqual(hello, { ok: true, value: { v: 1, engine: 'localflow', type: 'hello', talkKey: 'LeftAlt', askKey: 'RightAlt' } });
  assert.equal(wordFeed.parse(body('start', { utterance: 'hold-12', hwnd: 263508 })).value.hwnd, 263508);
  assert.equal(wordFeed.parse(body('start', { utterance: 'hold-12' })).value.hwnd, 0, 'a start without a window is for the focused one');
  assert.equal(wordFeed.parse(body('listen', { utterance: 'free-3' })).ok, true);
  assert.deepEqual(wordFeed.parse(body('words', { utterance: 'hold-12', lens: [4, 2, 7] })).value.lens, [4, 2, 7]);
  for (const reason of ['final', 'cancel', 'empty', 'failed', 'loading']) assert.equal(wordFeed.parse(body('end', { utterance: 'hold-12', reason })).ok, true, reason);
  assert.equal(wordFeed.parse({ ...body('hello'), engine: 'ptt-dictate' }).ok, true, 'ptt-dictate posts the same shapes');
  assert.ok(Object.isFrozen(hello.value));
});

test('parse refuses text, unknown fields and wrong shapes, each with a sentence', () => {
  const refused = [
    [body('words', { utterance: 'hold-1', lens: [4], text: 'hello' }), /word lengths only/],
    [body('start', { utterance: 'hold-1', words: ['hello'] }), /word lengths only/],
    [body('hello', { utterance: 'hold-1' }), /does not take/],
    [null, /JSON object/],
    [[1, 2], /JSON object/],
    ['words', /JSON object/],
    [{ ...body('hello'), v: 2 }, /version 1/],
    [{ ...body('hello'), engine: 'windows-speech' }, /localflow or ptt-dictate/],
    [{ ...body('hello'), type: 'shout' }, /hello, start, listen, words or end/],
    [body('start', {}), /utterance/],
    [body('start', { utterance: 'Hold-1' }), /utterance/],
    [body('start', { utterance: 'hold-1234567890' }), /utterance/],
    [body('start', { utterance: 'hold-1', hwnd: -1 }), /window/],
    [body('start', { utterance: 'hold-1', hwnd: 1.5 }), /window/],
    [body('start', { utterance: 'hold-1', hwnd: '42' }), /window/],
    [body('words', { utterance: 'hold-1' }), /lens/],
    [body('words', { utterance: 'hold-1', lens: [] }), /lens/],
    [body('words', { utterance: 'hold-1', lens: new Array(13).fill(3) }), /lens/],
    [body('words', { utterance: 'hold-1', lens: [0] }), /lens/],
    [body('words', { utterance: 'hold-1', lens: [31] }), /lens/],
    [body('words', { utterance: 'hold-1', lens: [2.5] }), /lens/],
    [body('words', { utterance: 'hold-1', lens: ['4'] }), /lens/],
    [body('end', { utterance: 'hold-1', reason: 'bored' }), /final, cancel, empty, failed or loading/],
    [body('end', { utterance: 'hold-1' }), /final, cancel, empty, failed or loading/],
    [body('hello', { talkKey: 'Left\nAlt' }), /key/],
    [body('hello', { talkKey: 'x'.repeat(41) }), /key/],
    [body('hello', { askKey: 7 }), /key/],
  ];
  for (const [b, why] of refused) {
    const r = wordFeed.parse(b);
    assert.equal(r.ok, false, JSON.stringify(b));
    assert.match(r.error, why, JSON.stringify(b));
    assert.match(r.error, /^[A-Z].*\.$/, 'a plain sentence');
  }
});

// ---------- the window a start is for ----------

test('pickTarget matches the window handle, else the focused target when the engine gave none', () => {
  const orb = { name: 'orb' }, hub = { name: 'hub' }, other = { name: 'picker' };
  const targets = [{ win: orb, hwnd: 101 }, { win: hub, hwnd: 202 }];
  assert.equal(wordFeed.pickTarget({ hwnd: 202, targets, focused: orb }), hub);
  assert.equal(wordFeed.pickTarget({ hwnd: 303, targets, focused: orb }), null, 'another window of Aidinal that is not a target');
  assert.equal(wordFeed.pickTarget({ hwnd: 0, targets, focused: orb }), orb);
  assert.equal(wordFeed.pickTarget({ hwnd: 0, targets, focused: other }), null);
  assert.equal(wordFeed.pickTarget({ hwnd: 0, targets, focused: null }), null);
  assert.equal(wordFeed.pickTarget({}), null);
  assert.equal(wordFeed.pickTarget({ hwnd: 101, targets: 'nope' }), null);
});

test('handleOf reads a window handle of either width and never throws', () => {
  const wide = Buffer.alloc(8); wide.writeBigUInt64LE(0x5a0b2cn);
  const narrow = Buffer.alloc(4); narrow.writeUInt32LE(0x1234);
  assert.equal(wordFeed.handleOf({ getNativeWindowHandle: () => wide }), 0x5a0b2c);
  assert.equal(wordFeed.handleOf({ getNativeWindowHandle: () => narrow }), 0x1234);
  const huge = Buffer.alloc(8); huge.writeBigUInt64LE(2n ** 63n);
  assert.equal(wordFeed.handleOf({ getNativeWindowHandle: () => huge }), 0, 'a handle past what a number holds exactly');
  assert.equal(wordFeed.handleOf({ getNativeWindowHandle: () => Buffer.alloc(2) }), 0);
  assert.equal(wordFeed.handleOf({ getNativeWindowHandle: () => { throw new Error('gone'); } }), 0);
  assert.equal(wordFeed.handleOf({}), 0);
  assert.equal(wordFeed.handleOf(null), 0);
});

// ---------- voice.json ----------

test('discoveryFile: AIDINAL_VOICE_FILE, else LOCALAPPDATA/Aidinal/voice.json, else none', () => {
  const own = path.join(os.tmpdir(), 'somewhere', 'voice.json');
  const local = path.join(os.tmpdir(), 'local');
  assert.equal(wordFeed.discoveryFile({ AIDINAL_VOICE_FILE: own, LOCALAPPDATA: local }), own);
  assert.equal(wordFeed.discoveryFile({ aidinal_voice_file: own }), own, 'Windows names are not case sensitive');
  assert.equal(wordFeed.discoveryFile({ AIDINAL_VOICE_FILE: '  ', LocalAppData: local }), path.join(local, 'Aidinal', 'voice.json'));
  assert.equal(wordFeed.discoveryFile({}), '');
});

test('writeDiscovery writes the format; removeDiscovery removes only a file that is still ours', t => {
  const file = path.join(tempDir(t), 'deep', 'voice.json');
  const info = { port: 51234, token: 'a'.repeat(48), pid: 4321 };
  assert.equal(wordFeed.writeDiscovery(file, info), file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 1, ...info });
  assert.ok(fs.statSync(file).size <= 4096, 'LocalFlow reads at most 4096 bytes');
  assert.equal(wordFeed.removeDiscovery(file, 'b'.repeat(48)), false, 'another Aidinal wrote it since');
  assert.ok(fs.existsSync(file));
  assert.equal(wordFeed.removeDiscovery(file, info.token), true);
  assert.equal(fs.existsSync(file), false);
  assert.equal(wordFeed.removeDiscovery(file, info.token), false, 'already gone');
  assert.equal(wordFeed.removeDiscovery('', info.token), false);
  for (const bad of [{ ...info, port: 0 }, { ...info, port: 70000 }, { ...info, token: 'short' }, { ...info, token: 'has space here' }, { ...info, pid: -1 }, null]) {
    assert.throws(() => wordFeed.writeDiscovery(file, bad), /^Error: The word feed/, JSON.stringify(bad));
  }
  assert.throws(() => wordFeed.writeDiscovery('', info), /where to write/);
});

// ---------- the main-process feed ----------

// A feed on a clock the test moves; deliveries are kept as [at, target, name, payload].
function feedRig({ rng = () => 0, target = 'orb-win' } = {}) {
  let now = 1000;
  const timers = [];
  const sent = [];
  const hellos = [];
  const feed = wordFeed.createFeed({
    now: () => now, rng,
    deliver: (win, name, payload) => sent.push([now, win, name, payload]),
    pick: hwnd => (hwnd === 77 || hwnd === 0 ? target : null),
    onHello: h => hellos.push(h),
    timers: { set: (fn, ms) => { const tm = { fn, at: now + ms, live: true }; timers.push(tm); return tm; }, clear: tm => { if (tm) tm.live = false; } },
  });
  // Runs every live timer that is due by the new time, in time order.
  const tick = ms => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter(tm => tm.live && tm.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.live = false;
      now = Math.max(now, due.at);
      due.fn();
    }
    now = end;
  };
  const post = b => feed.handle(wordFeed.parse(b).value);
  return { feed, sent, hellos, tick, post, at: () => now };
}

test('the feed keeps the hello, answers whether a start has a target, and shows listening', () => {
  const r = feedRig();
  assert.deepEqual(r.post(body('hello', { talkKey: 'LeftAlt', askKey: 'RightAlt' })), { ok: true });
  assert.deepEqual(r.feed.engine(), { engine: 'localflow', talkKey: 'LeftAlt', askKey: 'RightAlt', at: 1000 });
  assert.equal(r.hellos.length, 1);
  assert.deepEqual(r.post(body('start', { utterance: 'hold-1', hwnd: 77 })), { ok: true, target: true });
  assert.deepEqual(r.post(body('start', { utterance: 'hold-2', hwnd: 99 })), { ok: true, target: false });
  assert.deepEqual(r.post(body('listen', { utterance: 'hold-1' })), { ok: true, target: true });
  assert.deepEqual(r.post(body('listen', { utterance: 'hold-1' })), { ok: true, target: true });
  assert.deepEqual(r.sent, [[1000, 'orb-win', 'listening', { on: true }]], 'listening is shown once');
  assert.deepEqual(r.post(body('listen', { utterance: 'hold-2' })), { ok: true, target: false });
  assert.deepEqual(r.post(body('words', { utterance: 'hold-9', lens: [3] })), { ok: true, target: false }, 'words for an utterance never started');
  assert.equal(r.sent.length, 1);
});

test('words are pushed one at a time, 240 to 500 ms apart, and at most 12 wait', () => {
  const r = feedRig({ rng: () => 1 });
  r.post(body('start', { utterance: 'hold-1', hwnd: 77 }));
  r.post(body('words', { utterance: 'hold-1', lens: [4, 2, 7] }));
  r.tick(5000);
  const words = r.sent.filter(s => s[2] === 'word');
  assert.deepEqual(words.map(s => s[3]), [{ lens: [4] }, { lens: [2] }, { lens: [7] }]);
  assert.deepEqual(words.map(s => s[0]), [1000, 1500, 2000], 'the first at once, then 500 ms apart with rng 1');
  r.post(body('words', { utterance: 'hold-1', lens: Array.from({ length: 12 }, (_, i) => i + 1) }));
  r.post(body('words', { utterance: 'hold-1', lens: [20, 21, 22] }));
  assert.equal(r.feed.waiting(), 12);
  r.tick(20000);
  const later = r.sent.filter(s => s[2] === 'word').slice(3);
  assert.deepEqual(later.map(s => s[3].lens[0]), [1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20, 21, 22], '1 went at once; 2 and 3 were the oldest waiting, so they were dropped');
  const times = later.map(s => s[0]);
  const gaps = times.slice(1).map((at, i) => at - times[i]);
  assert.ok(gaps.every(g => g >= 240 && g <= 500), `the words after the dropped ones moved up: ${gaps.join(',')}`);
});

test('end final delivers what waits within 600 ms, then listening goes off', () => {
  const r = feedRig({ rng: () => 1 });
  r.post(body('start', { utterance: 'hold-1', hwnd: 77 }));
  r.post(body('listen', { utterance: 'hold-1' }));
  r.post(body('words', { utterance: 'hold-1', lens: [1, 2, 3, 4, 5, 6, 7, 8] }));
  r.tick(100);
  const endAt = r.at();
  assert.deepEqual(r.post(body('end', { utterance: 'hold-1', reason: 'final' })), { ok: true });
  r.tick(5000);
  const after = r.sent.filter(s => s[0] >= endAt && s[2] === 'word');
  assert.deepEqual(after.flatMap(s => s[3].lens), [2, 3, 4, 5, 6, 7, 8]);
  assert.ok(after.every(s => s[0] - endAt <= 600), after.map(s => s[0] - endAt).join(','));
  const times = r.sent.filter(s => s[2] === 'word').map(s => s[0]);
  assert.ok(times.slice(1).every((at, i) => at - times[i] >= 240), 'batches stay at least 240 ms apart');
  const last = r.sent[r.sent.length - 1];
  assert.deepEqual(last.slice(1), ['orb-win', 'listening', { on: false }]);
  assert.ok(last[0] - endAt <= 600);
  assert.deepEqual(r.post(body('words', { utterance: 'hold-1', lens: [3] })), { ok: true, target: false }, 'a post after end moves nothing');
});

test('cancel and the other endings drop what waits and turn listening off at once', () => {
  for (const reason of ['cancel', 'empty', 'failed', 'loading']) {
    const r = feedRig();
    r.post(body('start', { utterance: 'hold-1', hwnd: 77 }));
    r.post(body('listen', { utterance: 'hold-1' }));
    r.post(body('words', { utterance: 'hold-1', lens: [5, 5, 5] }));
    r.post(body('end', { utterance: 'hold-1', reason }));
    r.tick(5000);
    assert.deepEqual(r.sent.map(s => [s[2], s[3]]), [['listening', { on: true }], ['word', { lens: [5] }], ['listening', { on: false }]], reason);
  }
  const quiet = feedRig();
  quiet.post(body('start', { utterance: 'hold-1', hwnd: 77 }));
  quiet.post(body('end', { utterance: 'hold-1', reason: 'empty' }));
  assert.deepEqual(quiet.sent, [], 'listening was never shown, so nothing turns it off');
  assert.deepEqual(quiet.post(body('end', { utterance: 'hold-1', reason: 'final' })), { ok: true }, 'a second end is answered and ignored');
});

test('the feed forgets the oldest of more than 8 open utterances, and one left open for 10 minutes', () => {
  const r = feedRig();
  for (let i = 1; i <= 9; i++) { r.post(body('start', { utterance: `hold-${i}`, hwnd: 77 })); r.post(body('listen', { utterance: `hold-${i}` })); }
  assert.deepEqual(r.post(body('words', { utterance: 'hold-1', lens: [2] })), { ok: true, target: false });
  assert.deepEqual(r.post(body('words', { utterance: 'hold-2', lens: [2] })), { ok: true, target: true });
  const offs = () => r.sent.filter(s => s[2] === 'listening' && !s[3].on).length;
  assert.equal(offs(), 1, 'the forgotten utterance turned its listening off');
  r.tick(10 * 60 * 1000 + 1);
  assert.equal(offs(), 9, 'utterances nobody ended stop listening after 10 minutes');
  assert.deepEqual(r.post(body('words', { utterance: 'hold-9', lens: [2] })), { ok: true, target: false });
});

test('a closed feed delivers nothing, and deliver failures never throw', () => {
  const r = feedRig();
  r.post(body('start', { utterance: 'hold-1', hwnd: 77 }));
  r.post(body('words', { utterance: 'hold-1', lens: [3, 3, 3] }));
  r.feed.close();
  const count = r.sent.length;
  r.tick(5000);
  assert.equal(r.sent.length, count);
  assert.deepEqual(r.post(body('words', { utterance: 'hold-1', lens: [3] })), { ok: false, error: 'The word feed is closed.' });
  const broken = wordFeed.createFeed({ deliver: () => { throw new Error('window gone'); }, pick: () => 'w', timers: { set: () => null, clear: () => {} } });
  assert.deepEqual(broken.handle(wordFeed.parse(body('start', { utterance: 'hold-1' })).value), { ok: true, target: true });
  assert.doesNotThrow(() => broken.handle(wordFeed.parse(body('listen', { utterance: 'hold-1' })).value));
  assert.throws(() => wordFeed.createFeed({ pick: () => null }), /reach a window/);
  assert.throws(() => wordFeed.createFeed({ deliver: () => {} }), /find the window/);
});

// ---------- the page-safe schedule ----------

test('schedule spreads one push per word 240 to 500 ms apart, never before now', () => {
  assert.deepEqual(ws.schedule([4, 2], -Infinity, 1000, () => 0), [{ at: 1000, lens: [4] }, { at: 1240, lens: [2] }]);
  assert.deepEqual(ws.schedule([4, 2], 900, 1000, () => 1), [{ at: 1400, lens: [4] }, { at: 1900, lens: [2] }]);
  assert.deepEqual(ws.schedule([4], 900, 1000, () => 0.5), [{ at: 1270, lens: [4] }]);
  const many = ws.schedule(Array.from({ length: 20 }, (_, i) => i + 1), 0, 10000, Math.random);
  assert.equal(many.length, 12, 'at most 12 wait');
  assert.deepEqual(many.map(p => p.lens[0]), [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  many.slice(1).forEach((p, i) => assert.ok(p.at - many[i].at >= 240 && p.at - many[i].at <= 500));
  assert.deepEqual(ws.schedule([99, 0, -3, 'x', NaN, 2.6], -Infinity, 0, () => 0).map(p => p.lens[0]), [30, 3], 'lengths are clamped and only real ones count');
  assert.deepEqual(ws.schedule('nope', 0, 0), []);
  assert.equal(ws.schedule([3], undefined, undefined, () => 0)[0].at, 0);
  assert.equal(ws.schedule([3, 3], -Infinity, 0, () => 7)[1].at, 500, 'a broken random source stays inside the range');
});

test('flush lands every waiting word within 600 ms, batches 240 ms apart', () => {
  assert.deepEqual(ws.flush([1, 2, 3, 4, 5], -Infinity, 1000), [{ at: 1000, lens: [1] }, { at: 1240, lens: [2, 3] }, { at: 1480, lens: [4, 5] }]);
  assert.deepEqual(ws.flush([1, 2, 3], 900, 1000), [{ at: 1140, lens: [1] }, { at: 1380, lens: [2, 3] }]);
  assert.deepEqual(ws.flush([7], 1000, 1000), [{ at: 1240, lens: [7] }]);
  assert.deepEqual(ws.flush([], 0, 1000), []);
  for (let last = 0; last <= 1000; last += 37) {
    const plan = ws.flush([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], last, 1000);
    assert.equal(plan.flatMap(p => p.lens).length, 12);
    assert.ok(plan.every(p => p.at >= 1000 && p.at <= 1600), JSON.stringify(plan));
  }
});

test('lensOf counts the words of pasted text the way LocalFlow counts live words', () => {
  assert.deepEqual(ws.lensOf('Fix the login page, then run the tests.'), [3, 3, 5, 4, 4, 3, 3, 5]);
  assert.deepEqual(ws.lensOf('  -- 42   ...  ok! '), [2, 2]);
  assert.deepEqual(ws.lensOf('Zażółć gęślą jaźń'), [6, 5, 4], 'letters in any language count');
  assert.deepEqual(ws.lensOf('a'.repeat(80)), [30]);
  assert.deepEqual(ws.lensOf(''), []);
  assert.deepEqual(ws.lensOf(null), []);
});

test('forPaste pushes pasted words only when no live words came in the last 10 s', () => {
  assert.deepEqual(ws.forPaste('one two', -Infinity, -Infinity, 50000, () => 0), [{ at: 50000, lens: [3] }, { at: 50240, lens: [3] }]);
  assert.deepEqual(ws.forPaste('one two', 45000, -Infinity, 50000, () => 0), []);
  assert.equal(ws.forPaste('one two', 40000, -Infinity, 50000, () => 0).length, 2);
  assert.equal(ws.LIVE_QUIET_MS, 10000);
});

test('word-schedule is page-safe and loads as window.AidinalWordSchedule', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'word-schedule.js'), 'utf8');
  assert.equal(src.split(/\r?\n/, 1)[0], '// page-safe');
  assert.doesNotMatch(src, /\brequire\s*\(|process\.|console\.log/);
  assert.doesNotMatch(src, /\(\?<[=!]/, 'lookbehind breaks older Safari on the phone');
  const page = {};
  vm.runInNewContext(src, page, { filename: 'word-schedule.js' });
  assert.deepEqual([...page.AidinalWordSchedule.lensOf('two words')], [3, 5]);
  assert.equal(typeof page.AidinalWordSchedule.schedule, 'function');
});

// ---------- the server's word feed door ----------

function windowWith(handle, name) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64LE(BigInt(handle));
  return { name, getNativeWindowHandle: () => buf, isDestroyed: () => false, webContents: {} };
}

async function startFeedServer(t, extra = {}) {
  const orb = windowWith(4242, 'orb'), hub = windowWith(5151, 'hub'), picker = windowWith(6161, 'picker'), viewer = windowWith(7171, 'viewer');
  const gone = { ...windowWith(8181, 'gone orb'), isDestroyed: () => true };
  const kinds = new Map([[orb, 'orb'], [hub, 'hub'], [picker, 'picker'], [viewer, 'viewer'], [gone, 'orb']]);
  const rig = await startServer(t, { ctx: { kindOf: w => kinds.get(w) || null }, opts: { windows: () => [orb, hub, picker, viewer, gone], focused: () => hub, ...extra.opts } });
  const engines = [];
  rig.ctx.bus.on('engine', hello => engines.push(hello));
  const voice = JSON.parse(fs.readFileSync(rig.voiceFile, 'utf8'));
  const post = (payload, headers = { [VOICE]: voice.token }) => request(rig.s.port, { method: 'POST', route: '/api/voice/words', payload, headers });
  return { ...rig, voice, post, orb, hub, picker, viewer, engines };
}

test('the server writes voice.json, keeps the hello as ctx.engine, and moves the window the start names', async t => {
  const rig = await startFeedServer(t);
  assert.deepEqual(Object.keys(rig.voice).sort(), ['pid', 'port', 'token', 'v']);
  assert.equal(rig.voice.port, rig.s.port);
  assert.equal(rig.voice.pid, process.pid);
  assert.notEqual(rig.voice.token, rig.s.token, 'the voice token is not the page token');
  assert.match(rig.voice.token, /^[\x21-\x7e]{8,512}$/, 'LocalFlow takes the token');
  const hello = await rig.post(body('hello', { talkKey: 'LeftAlt', askKey: 'RightAlt' }));
  assert.deepEqual([hello.status, hello.json], [200, { ok: true }]);
  assert.equal(rig.ctx.engine.talkKey, 'LeftAlt');
  assert.deepEqual(rig.engines.map(h => h.talkKey), ['LeftAlt'], 'parts hear the hello on the bus');
  const state = await request(rig.s.port, { method: 'GET', route: '/api/state', headers: { 'x-aidinal': rig.s.token } });
  assert.equal(state.json.engine.engine, 'localflow');
  const start = await rig.post(body('start', { utterance: 'hold-7', hwnd: 4242 }));
  assert.deepEqual(start.json, { ok: true, target: true });
  await rig.post(body('listen', { utterance: 'hold-7' }));
  await rig.post(body('words', { utterance: 'hold-7', lens: [6] }));
  const sent = rig.ctx.called('send');
  assert.deepEqual(sent.map(a => [a[0].name, a[1], a[2]]), [['orb', 'listening', { on: true }], ['orb', 'word', { lens: [6] }]]);
  const toPicker = await rig.post(body('start', { utterance: 'hold-8', hwnd: 6161 }));
  assert.deepEqual(toPicker.json, { ok: true, target: false }, 'the picker is not a window words move');
  assert.deepEqual((await rig.post(body('start', { utterance: 'hold-10', hwnd: 7171 }))).json, { ok: true, target: true }, 'a viewer is');
  assert.deepEqual((await rig.post(body('start', { utterance: 'hold-11', hwnd: 8181 }))).json, { ok: true, target: false }, 'a closed orb is not');
  assert.deepEqual((await rig.post(body('start', { utterance: 'hold-12', hwnd: 9999 }))).json, { ok: true, target: false }, 'nor another program');
  const unknown = await rig.post(body('start', { utterance: 'hold-9', hwnd: 0 }));
  assert.deepEqual(unknown.json, { ok: true, target: true }, 'no window given: the focused target, here the hub');
  await rig.post(body('listen', { utterance: 'hold-9' }));
  assert.equal(rig.ctx.called('send').at(-1)[0].name, 'hub');
  await rig.s.close();
  assert.equal(fs.existsSync(rig.voiceFile), false, 'voice.json goes when the server closes');
});

test('the voice token opens only /api/voice/*, and the page token never opens it', async t => {
  const rig = await startFeedServer(t);
  const withPage = await rig.post(body('hello'), { 'x-aidinal': rig.s.token });
  assert.equal(withPage.status, 403);
  const none = await rig.post(body('hello'), {});
  assert.equal(none.status, 403);
  const wrong = await rig.post(body('hello'), { [VOICE]: 'z'.repeat(48) });
  assert.equal(wrong.status, 403);
  const state = await request(rig.s.port, { method: 'GET', route: '/api/state', headers: { [VOICE]: rig.voice.token } });
  assert.equal(state.status, 403, 'the voice token is not a page token');
  const stateQuery = await request(rig.s.port, { method: 'GET', route: `/api/state?t=${rig.voice.token}` });
  assert.equal(stateQuery.status, 403);
  const other = await request(rig.s.port, { method: 'POST', route: '/api/voice/other', payload: body('hello'), headers: { [VOICE]: rig.voice.token } });
  assert.equal(other.status, 404);
  const get = await request(rig.s.port, { method: 'GET', route: '/api/voice/words', headers: { [VOICE]: rig.voice.token } });
  assert.equal(get.status, 405);
  const text = await rig.post(body('words', { utterance: 'hold-1', lens: [3], text: 'secret words' }));
  assert.equal(text.status, 400);
  assert.match(text.json.error, /word lengths only/);
  assert.doesNotMatch(text.text, /secret/, 'the words are never echoed');
  const broken = await rig.post('{"v":1,');
  assert.equal(broken.status, 400);
  const big = await rig.post({ ...body('hello'), talkKey: 'x'.repeat(5000) });
  assert.equal(big.status, 413);
  const foreign = await rig.post(body('hello'), { [VOICE]: rig.voice.token, origin: 'https://example.com' });
  assert.equal(foreign.status, 403);
});

test('a flood of posts is turned away with 429', async t => {
  const rig = await startFeedServer(t, { opts: { voiceRate: { max: 3, windowMs: 60000 } } });
  const answers = [];
  for (let i = 0; i < 5; i++) answers.push((await rig.post(body('hello'))).status);
  assert.deepEqual(answers, [200, 200, 200, 429, 429]);
});

test('a voice.json another Aidinal wrote after this one started is left alone at close', async t => {
  const rig = await startFeedServer(t);
  const theirs = { v: 1, port: 1234, token: 't'.repeat(48), pid: 99 };
  fs.writeFileSync(rig.voiceFile, JSON.stringify(theirs));
  await rig.s.close();
  assert.deepEqual(JSON.parse(fs.readFileSync(rig.voiceFile, 'utf8')), theirs);
});

// ---------- tools/feed-check.js ----------

const good = [body('hello', { talkKey: 'LeftAlt', askKey: 'RightAlt' }), body('start', { utterance: 'hold-1', hwnd: 5 }), body('listen', { utterance: 'hold-1' }),
  body('words', { utterance: 'hold-1', lens: [3, 4] }), body('words', { utterance: 'hold-1', lens: [5, 2, 6] }), body('end', { utterance: 'hold-1', reason: 'final' })];

test('feed-check passes a run in the format and counts its words', () => {
  const r = feedCheck.check(good, 5);
  assert.equal(r.ok, true, r.problems.join(' '));
  assert.equal(r.words, 5);
  assert.deepEqual(r.hello, { engine: 'localflow', talkKey: 'LeftAlt', askKey: 'RightAlt' });
  assert.deepEqual(r.utterances, [{ utterance: 'hold-1', engine: 'localflow', hwnd: 5, words: 5, reason: 'final' }]);
});

test('feed-check fails on text, wrong shapes, posts after end, a wrong count, a missing hello or end', () => {
  const failsWith = (records, expect, why) => {
    const r = feedCheck.check(records, expect);
    assert.equal(r.ok, false, why.source);
    assert.ok(r.problems.some(p => why.test(p)), r.problems.join(' | '));
    r.problems.forEach(p => assert.match(p, /^[A-Z].*\.$/));
  };
  failsWith([...good.slice(0, 3), { ...good[3], text: 'fix the login' }, ...good.slice(4)], 5, /word lengths only/);
  failsWith([...good.slice(0, 3), body('words', { utterance: 'hold-1', lens: [0] }), ...good.slice(4)], 5, /lens/);
  failsWith([...good, body('words', { utterance: 'hold-1', lens: [3] })], 5, /after its utterance ended/);
  failsWith(good, 4, /5 words; 4 were expected/);
  failsWith(good.slice(1), 5, /never sent a hello/);
  failsWith(good.slice(0, 5), 5, /never ended/);
  failsWith([good[0], body('words', { utterance: 'hold-1', lens: [3] })], 1, /before its start/);
  failsWith([good[0]], 0, /never started/);
  failsWith([...good, { bad: 'json', error: 'The request was not valid JSON.' }], 5, /not valid JSON/);
});

test('feed-check refuses a voice.json a running Aidinal owns, and needs its options', async t => {
  const dir = tempDir(t);
  const live = path.join(dir, 'voice.json');
  fs.writeFileSync(live, JSON.stringify({ v: 1, port: 1234, token: 'q'.repeat(48), pid: process.pid }));
  const errors = [];
  const code = await feedCheck.main(['--listen', live, '--expect', '2', '--out', path.join(dir, 'out.json')], { stderr: { write: s => errors.push(s) }, stdout: { write: () => {} } });
  assert.equal(code, 1);
  assert.match(errors.join(''), /is running and owns/);
  assert.equal(JSON.parse(fs.readFileSync(live, 'utf8')).pid, process.pid, 'its file is left as it was');
  const bad = [[], ['--listen', live], ['--listen', live, '--expect', 'x', '--out', 'o.json'], ['--nope'], ['--listen', '--expect', '2', '--out', 'o.json'],
    ['--listen', live, '--expect', '2', '--out', 'o.json', '--timeout', '0'], ['--listen', live, '--expect', '2', '--out', 'o.json', '--quiet', 'soon']];
  for (const argv of bad) {
    const errs = [];
    assert.equal(await feedCheck.main(argv, { stderr: { write: s => errs.push(s) }, stdout: { write: () => {} } }), 1, argv.join(' '));
    assert.match(errs.join(''), /\.\n$/);
  }
  assert.deepEqual(feedCheck.parseArgs(['--listen', 'v.json', '--expect', '0', '--out', 'r.json']).opts,
    { listen: path.resolve('v.json'), out: path.resolve('r.json'), expect: 0, timeout: 60000, quiet: 1500 });
});

// Starts a child process and resolves with its exit code and output.
function run(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${path.basename(args[0])} did not finish in ${CHILD_WAIT_MS} ms: ${out}`)); }, CHILD_WAIT_MS);
    child.on('exit', code => { clearTimeout(timer); resolve({ code, out }); });
  });
}

async function waitForFile(file) {
  const t0 = Date.now();
  while (!fs.existsSync(file)) {
    if (Date.now() - t0 > CHILD_WAIT_MS) throw new Error(`${file} never appeared.`);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

for (const [script, expect, ok, why] of [['good', 5, true, null], ['text', 5, false, /word lengths only/], ['after-end', 5, false, /after its utterance ended/], ['shape', 5, false, /lens/], ['good', 7, false, /5 words; 7 were expected/]]) {
  test(`node tools/feed-check.js against a scripted fake engine (${script}, expecting ${expect}) writes ok ${ok}`, { timeout: 60000 }, async t => {
    const dir = tempDir(t);
    const voice = path.join(dir, 'voice.json'), out = path.join(dir, 'out.json');
    const checking = run([FEED_CHECK, '--listen', voice, '--expect', String(expect), '--out', out, '--quiet', '300']);
    await waitForFile(voice);
    const engine = await run([FAKE_ENGINE, voice, script]);
    assert.equal(engine.code, 0, engine.out);
    const checked = await checking;
    const result = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(result.ok, ok, result.problems.join(' '));
    assert.equal(checked.code, ok ? 0 : 1, checked.out);
    if (why) assert.ok(result.problems.some(p => why.test(p)), result.problems.join(' | '));
    assert.equal(fs.existsSync(voice), false, 'feed-check removes its voice.json');
  });
}
