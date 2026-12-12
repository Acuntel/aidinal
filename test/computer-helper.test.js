'use strict';
// lib/computer-helper.js and lib/computer-input.ps1: the one input helper the main process owns. A stand-in process
// checks the protocol (start once, answer by id, time out, start again after it ends); the real helper runs only in
// its dry mode (AIDINAL_COMPUTER_DRY=1), where it compiles and answers but sends no input, moves nothing and brings
// nothing forward. No test here touches the screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const helperLib = require('../lib/computer-helper');

const SCRIPT = path.join(__dirname, '..', 'lib', 'computer-input.ps1');
const SLOW = { timeout: 180000 };

// A stand-in for the helper: reads request lines and answers as answer(req) says.
function fakeSpawn(answer, { ready = true } = {}) {
  const made = [];
  const spawn = (file, args, opts) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.killed = false;
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('exit', 1)); return true; };
    let buf = '';
    child.stdin.on('data', d => {
      buf += d.toString();
      let at;
      while ((at = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, at); buf = buf.slice(at + 1);
        const req = JSON.parse(line);
        const out = answer(req, child);
        if (out) child.stdout.write(JSON.stringify({ id: req.id, ...out }) + '\n');
      }
    });
    made.push({ file, args, opts, child });
    if (ready) setImmediate(() => child.stdout.write(JSON.stringify({ id: 0, ok: true, ready: true, dpi: 'per-monitor-v2' }) + '\n'));
    return child;
  };
  return { spawn, made };
}

test('the helper starts once, on the first request, hidden, with the script and the dry switch', async () => {
  const f = fakeSpawn(req => ({ ok: true, echo: req.op }));
  const h = helperLib.createHelper({ spawn: f.spawn, powershell: 'C:\\ps.exe', script: SCRIPT, dry: true, env: { Path: 'x', AIDINAL_COMPUTER_DRY: '' } });
  assert.equal(f.made.length, 0, 'nothing starts before a request');
  assert.deepEqual(await h.request('ping'), { ok: true, echo: 'ping', id: 1 });
  assert.deepEqual(await h.request('key', { vk: 13 }), { ok: true, echo: 'key', id: 2 });
  assert.equal(f.made.length, 1);
  const { file, args, opts } = f.made[0];
  assert.equal(file, 'C:\\ps.exe');
  assert.deepEqual(args, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT]);
  assert.equal(opts.windowsHide, true);
  assert.equal(opts.env.AIDINAL_COMPUTER_DRY, '1');
  assert.equal(h.info().dpi, 'per-monitor-v2');
  h.close();
});

test('requests go with their arguments, and answers match their request by id whatever order they come in', async () => {
  const held = [];
  const f = fakeSpawn((req, child) => { held.push({ req, child }); if (held.length === 2) held.reverse().forEach(x => x.child.stdout.write(JSON.stringify({ id: x.req.id, ok: true, op: x.req.op, x: x.req.x }) + '\n')); return null; });
  const h = helperLib.createHelper({ spawn: f.spawn, powershell: 'ps', script: SCRIPT });
  const [a, b] = await Promise.all([h.request('move', { x: 5 }), h.request('at', { x: 9 })]);
  assert.deepEqual([a.op, a.x, b.op, b.x], ['move', 5, 'at', 9]);
  h.close();
});

test('an answer that says no rejects with its sentence', async () => {
  const f = fakeSpawn(() => ({ ok: false, error: 'The request needs vk.' }));
  const h = helperLib.createHelper({ spawn: f.spawn, powershell: 'ps', script: SCRIPT });
  await assert.rejects(h.request('key'), /The request needs vk\./);
  h.close();
});

test('a request with no answer in time rejects, and a helper that never says ready is given up on', async () => {
  const f = fakeSpawn(() => null);
  const h = helperLib.createHelper({ spawn: f.spawn, powershell: 'ps', script: SCRIPT, timeoutMs: 30 });
  await assert.rejects(h.request('at'), /did not answer in time/);
  h.close();
  const silent = fakeSpawn(() => null, { ready: false });
  const h2 = helperLib.createHelper({ spawn: silent.spawn, powershell: 'ps', script: SCRIPT, startMs: 30 });
  await assert.rejects(h2.request('ping'), /could not start/);
  assert.equal(silent.made[0].child.killed, true, 'a helper that never got ready is stopped');
  h2.close();
});

test('a helper that stops answering is stopped, so what it still holds never runs late, and the next request starts a new one', async () => {
  let first = true;
  const f = fakeSpawn(req => { if (first) { first = false; return null; } return { ok: true, op: req.op }; });
  const h = helperLib.createHelper({ spawn: f.spawn, powershell: 'ps', script: SCRIPT, timeoutMs: 30 });
  await assert.rejects(h.request('button', { down: true }), /did not answer in time/);
  assert.equal(f.made[0].child.killed, true, 'the helper that did not answer is stopped');
  await new Promise(res => setImmediate(res));
  assert.equal((await h.request('ping')).op, 'ping');
  assert.equal(f.made.length, 2, 'a new helper answers the next request');
  h.close();
});

test('a helper that ends rejects what waits, and the next request starts a new one', async () => {
  const f = fakeSpawn((req, child) => { if (req.op === 'die') { child.emit('exit', 3); return null; } return { ok: true }; });
  const h = helperLib.createHelper({ spawn: f.spawn, powershell: 'ps', script: SCRIPT });
  await assert.rejects(h.request('die'), /input helper stopped/);
  assert.deepEqual(await h.request('ping'), { ok: true, id: 2 });
  assert.equal(f.made.length, 2);
  h.close();
});

test('a helper that cannot be started says so, and close stops it and refuses what comes after', async () => {
  const h = helperLib.createHelper({ spawn: () => { throw new Error('ENOENT'); }, powershell: 'ps', script: SCRIPT });
  await assert.rejects(h.request('ping'), /could not start \(ENOENT\)/);
  const f = fakeSpawn(() => ({ ok: true }));
  const h2 = helperLib.createHelper({ spawn: f.spawn, powershell: 'ps', script: SCRIPT });
  await h2.request('ping');
  h2.close();
  assert.equal(f.made[0].child.killed, true);
  await assert.rejects(h2.request('ping'), /closed/);
  assert.throws(() => helperLib.createHelper({ powershell: '', script: SCRIPT }), /PowerShell/);
});

test('text goes as UTF-16 units, so any language and any emoji arrives whole', () => {
  assert.deepEqual(helperLib.units('h\u00e9\u{1F600}'), [104, 233, 0xD83D, 0xDE00]);
  assert.deepEqual(helperLib.units(''), []);
});

// ---------- the real helper, dry ----------

test('the real helper compiles, is per-monitor DPI aware, and in dry mode only says what it would send', SLOW, async () => {
  const h = helperLib.createHelper({ powershell: 'powershell.exe', script: SCRIPT, dry: true, startMs: 120000, timeoutMs: 60000 });
  try {
    assert.deepEqual((await h.request('ping')).pong, true);
    assert.match(h.info().dpi, /per-monitor-v2/);
    assert.deepEqual((await h.request('key', { vk: 0x0D, down: true, ext: false })).would, ['k:13:28:0']);
    assert.deepEqual((await h.request('key', { vk: 0x26, down: false, ext: true })).would, ['k:38:72:3'], 'an arrow up is extended');
    assert.deepEqual((await h.request('text', { units: helperLib.units('h\u{1F600}') })).would, ['k:0:104:4', 'k:0:104:6', 'k:0:55357:4', 'k:0:55357:6', 'k:0:56832:4', 'k:0:56832:6']);
    assert.deepEqual((await h.request('move', { x: -1920, y: 300 })).would, ['p:-1920:300']);
    assert.deepEqual((await h.request('button', { button: 'left', down: true })).would, ['m:2:0']);
    assert.deepEqual((await h.request('button', { button: 'middle', down: false })).would, ['m:64:0']);
    assert.deepEqual((await h.request('wheel', { dir: 'right', notches: 1 })).would, ['m:4096:120']);
    assert.deepEqual((await h.request('wheel', { dir: 'up', notches: 50 })).would.length, 20, 'at most 20 notches');
    assert.equal((await h.request('activate', { hwnd: 1 })).front, true, 'dry brings nothing forward');
    await assert.rejects(h.request('nope'), /does not know that request/);
    await assert.rejects(h.request('text', { units: [] }), /list of text units/);
  } finally {
    h.close();
  }
});
