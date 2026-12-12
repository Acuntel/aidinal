'use strict';
// lib/computer-listener.js: the loopback door the computer-use MCP server knocks on. It listens on 127.0.0.1 only,
// takes POST /call with this computer's Host, no Origin (no web page can reach it), and one orb's own token, which
// tells Covort which orb drives. A caller that goes away mid-call is heard, so its action stops.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const listenerLib = require('../lib/computer-listener');
const tools = require('../lib/computer-tools');

function post(port, { path = '/call', token, body = { name: 'screenshot', arguments: {} }, headers = {}, method = 'POST' } = {}) {
  return new Promise((resolve, reject) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'content-type': 'application/json', ...(token ? { 'x-aidinal-computer': token } : {}), ...headers } }, res => {
      let out = '';
      res.on('data', d => { out += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: out ? JSON.parse(out) : null }));
    });
    req.on('error', reject);
    req.end(text);
  });
}

async function rig(t, onCall) {
  const calls = [], gone = [];
  const l = listenerLib.createListener({ onCall: async (key, name, args) => { calls.push([key, name, args]); return onCall ? onCall(key, name, args) : tools.text(`${key} ${name}`); }, onGone: key => gone.push(key) });
  const port = await l.start();
  t.after(() => l.close());
  return { l, port, calls, gone };
}

test('a call with an orb\'s token reaches Covort as that orb', async t => {
  const r = await rig(t);
  const a = r.l.add('fable#1'), b = r.l.add('hub');
  assert.match(a, /^[0-9a-f]{48}$/);
  assert.notEqual(a, b);
  assert.deepEqual(await post(r.port, { token: a, body: { name: 'click', arguments: { x: 1 } } }), { status: 200, body: tools.text('fable#1 click') });
  assert.deepEqual((await post(r.port, { token: b })).body, tools.text('hub screenshot'));
  assert.deepEqual(r.calls, [['fable#1', 'click', { x: 1 }], ['hub', 'screenshot', {}]]);
  assert.equal(r.l.port(), r.port);
});

test('no token, a wrong one, a dropped one or a replaced one is refused', async t => {
  const r = await rig(t);
  const old = r.l.add('fable#1');
  const fresh = r.l.add('fable#1');
  for (const token of ['', 'x'.repeat(48), old]) assert.equal((await post(r.port, { token })).status, 403, token);
  assert.equal((await post(r.port, { token: fresh })).status, 200);
  r.l.drop('fable#1');
  assert.equal((await post(r.port, { token: fresh })).status, 403);
  assert.deepEqual(r.calls.length, 1);
});

test('only POST /call from this computer, with no web page\'s Origin, and a JSON body of a name and arguments', async t => {
  const r = await rig(t);
  const token = r.l.add('fable#1');
  assert.equal((await post(r.port, { token, path: '/other' })).status, 404);
  assert.equal((await post(r.port, { token, method: 'PUT' })).status, 404);
  assert.equal((await post(r.port, { token, headers: { origin: 'https://example.com' } })).status, 403);
  assert.equal((await post(r.port, { token, headers: { host: 'example.com' } })).status, 403);
  assert.equal((await post(r.port, { token, body: 'not json' })).status, 400);
  assert.equal((await post(r.port, { token, body: { arguments: {} } })).status, 400);
  assert.equal((await post(r.port, { token, body: { name: 'click', arguments: [1] } })).status, 400);
  assert.equal((await post(r.port, { token, body: { name: 'click', arguments: { text: 'x'.repeat(300 * 1024) } } })).status, 413);
  assert.deepEqual(r.calls, []);
});

test('a caller that goes away before its answer is heard, so Covort stops what it was doing for that orb', async t => {
  let release;
  const r = await rig(t, () => new Promise(res => { release = res; }));
  const token = r.l.add('fable#1');
  await new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port: r.port, path: '/call', method: 'POST', headers: { 'x-aidinal-computer': token, 'content-type': 'application/json' } });
    req.on('error', () => {});
    req.end(JSON.stringify({ name: 'wait', arguments: { seconds: 5 } }));
    const look = setInterval(() => { if (r.calls.length) { clearInterval(look); req.destroy(); setTimeout(resolve, 100); } }, 10);
  });
  assert.deepEqual(r.gone, ['fable#1']);
  release(tools.text('late'));
});

test('a call that throws is an error result, and too many calls in a second are slowed', async t => {
  const r = await rig(t, () => { throw new Error('boom'); });
  const token = r.l.add('fable#1');
  assert.deepEqual((await post(r.port, { token })).body, tools.error('Covort could not do that (boom).'));
  const many = await Promise.all(Array.from({ length: 40 }, () => post(r.port, { token })));
  assert.ok(many.some(x => x.status === 429), 'some calls were slowed');
});

test('close stops listening', async t => {
  const r = await rig(t);
  const token = r.l.add('fable#1');
  await r.l.close();
  await assert.rejects(post(r.port, { token }));
});
