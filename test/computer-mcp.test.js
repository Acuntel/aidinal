'use strict';
// lib/computer-mcp.js and computer-mcp.js: the small stdio MCP server an orb's Claude Code starts. It answers
// initialize, ping and tools/list itself and takes every tools/call to Covort's main process over loopback with the
// orb's own token. Ported from the Mac version's MCPServer.swift. A test listener stands in for Covort.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const mcp = require('../lib/computer-mcp');
const tools = require('../lib/computer-tools');

const ROOT = path.join(__dirname, '..');
const TOKEN = 'tok-1234567890abcdef';

const parse = s => (s === null ? null : JSON.parse(s));

test('initialize gives the version the client speaks, the tools capability, the server name and its instructions', async () => {
  const s = mcp.createServer({ call: async () => tools.text('x') });
  const r = parse(await s.reply(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })));
  assert.deepEqual(r, { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'covort-computer', version: '1.0' }, instructions: tools.INSTRUCTIONS } });
  const d = parse(await s.reply(JSON.stringify({ jsonrpc: '2.0', id: 'a', method: 'initialize' })));
  assert.equal(d.result.protocolVersion, mcp.PROTOCOL_VERSION);
  assert.deepEqual(parse(await s.reply('{"jsonrpc":"2.0","id":2,"method":"ping"}')), { jsonrpc: '2.0', id: 2, result: {} });
});

test('tools/list gives every tool, and tools/call takes the name and arguments to Covort', async () => {
  const calls = [];
  const s = mcp.createServer({ call: async (name, args) => { calls.push([name, args]); return tools.text('Clicked.'); } });
  const list = parse(await s.reply('{"jsonrpc":"2.0","id":3,"method":"tools/list"}'));
  assert.deepEqual(list.result.tools.map(t => t.name), tools.TOOLS.map(t => t.name));
  const r = parse(await s.reply(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'click', arguments: { x: 1, y: 2 } } })));
  assert.deepEqual(r, { jsonrpc: '2.0', id: 4, result: tools.text('Clicked.') });
  await s.reply(JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'screenshot' } }));
  assert.deepEqual(calls, [['click', { x: 1, y: 2 }], ['screenshot', {}]]);
});

test('a bad call is an answer, never a crash: no name, arguments that are not an object, an unknown method', async () => {
  const s = mcp.createServer({ call: async () => { throw new Error('boom'); } });
  assert.equal(parse(await s.reply('{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{}}')).error.code, -32602);
  assert.deepEqual(parse(await s.reply('{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"click","arguments":[1]}}')).result, tools.error('arguments must be an object.'));
  assert.deepEqual(parse(await s.reply('{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"click","arguments":{}}}')).result, tools.error('click failed: boom.'));
  assert.equal(parse(await s.reply('{"jsonrpc":"2.0","id":9,"method":"resources/list"}')).error.code, -32601);
  assert.equal(parse(await s.reply('{"jsonrpc":"2.0","id":10}')).error.code, -32600);
});

test('notifications, answers and lines that are not JSON get no reply', async () => {
  const s = mcp.createServer({ call: async () => tools.text('x') });
  for (const line of ['{"jsonrpc":"2.0","method":"notifications/initialized"}', '{"jsonrpc":"2.0","id":3,"result":{}}', 'not json', '[1,2]', '{"id":null,"method":"ping"}']) {
    assert.equal(await s.reply(line), null, line);
  }
});

// ---------- the loopback call ----------

function listener(t, answer) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, token: req.headers['x-aidinal-computer'], type: req.headers['content-type'], body: JSON.parse(body || '{}') });
      const [status, out] = answer(seen[seen.length - 1]);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(typeof out === 'string' ? out : JSON.stringify(out));
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => { t.after(() => server.close()); resolve({ port: server.address().port, seen }); }));
}

test('a call goes to /call with the orb\'s token and its name and arguments, and the answer is the result', async t => {
  const l = await listener(t, () => [200, tools.text('Typed 5 characters.')]);
  const r = await mcp.postCall({ port: l.port, token: TOKEN, name: 'type', args: { text: 'hello' } });
  assert.deepEqual(r, tools.text('Typed 5 characters.'));
  assert.deepEqual(l.seen[0], { method: 'POST', url: '/call', token: TOKEN, type: 'application/json', body: { name: 'type', arguments: { text: 'hello' } } });
});

test('a refusal, an answer that is not a result, and a Covort that is not running are error results', async t => {
  const l = await listener(t, s => (s.body.name === 'a' ? [403, { error: 'This orb\'s computer use is not known to Covort.' }] : s.body.name === 'b' ? [200, '{"content":[]}'] : [200, 'nope']));
  assert.deepEqual(await mcp.postCall({ port: l.port, token: TOKEN, name: 'a', args: {} }), tools.error('This orb\'s computer use is not known to Covort.'));
  assert.match((await mcp.postCall({ port: l.port, token: TOKEN, name: 'b', args: {} })).content[0].text, /did not understand/);
  assert.match((await mcp.postCall({ port: l.port, token: TOKEN, name: 'c', args: {} })).content[0].text, /did not understand/);
  const closed = await new Promise(resolve => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  assert.match((await mcp.postCall({ port: closed, token: TOKEN, name: 'click', args: {} })).content[0].text, /Covort is not running/);
  assert.match((await mcp.postCall({ port: 0, token: '', name: 'click', args: {} })).content[0].text, /did not give this server/);
});

// ---------- the script, as Claude Code starts it ----------

function runScript(env, lines) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'computer-mcp.js')], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.on('error', reject);
    child.on('exit', code => resolve({ code, lines: out.split('\n').filter(Boolean).map(l => JSON.parse(l)) }));
    child.stdin.end(lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  });
}

test('computer-mcp.js answers in order on stdout and ends when its input ends', { timeout: 60000 }, async t => {
  const l = await listener(t, s => [200, tools.text(`Did ${s.body.name}.`)]);
  const r = await runScript({ AIDINAL_COMPUTER_PORT: String(l.port), AIDINAL_COMPUTER_TOKEN: TOKEN }, [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'click', arguments: { x: 1, y: 1 } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'key', arguments: { keys: 'enter' } } },
  ]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.lines.map(x => x.id), [1, 2, 3, 4]);
  assert.deepEqual(r.lines[2].result, tools.text('Did click.'));
  assert.deepEqual(r.lines[3].result, tools.text('Did key.'));
  assert.equal(l.seen[0].token, TOKEN);
});

test('Esc in the orb cancels the call in flight: Covort hears the caller go, and the call answers that it stopped', { timeout: 60000 }, async t => {
  const listenerLib = require('../lib/computer-listener');
  const gone = [];
  let release;
  const l = listenerLib.createListener({ onCall: () => new Promise(res => { release = res; }), onGone: key => gone.push(key) });
  const port = await l.start();
  t.after(() => { if (release) release(tools.text('late')); return l.close(); });
  const token = l.add('fable#1');
  const child = spawn(process.execPath, [path.join(ROOT, 'computer-mcp.js')], { env: { ...process.env, AIDINAL_COMPUTER_PORT: String(port), AIDINAL_COMPUTER_TOKEN: token }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'click', arguments: { x: 1, y: 1 } } }) + '\n');
  await new Promise(res => { const look = setInterval(() => { if (release) { clearInterval(look); res(); } }, 10); });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7, reason: 'The person pressed Esc.' } }) + '\n');
  await new Promise(res => { const look = setInterval(() => { if (out.includes('\n')) { clearInterval(look); res(); } }, 10); });
  child.stdin.end();
  await new Promise(res => child.on('exit', res));
  const answer = JSON.parse(out.split('\n')[0]);
  assert.equal(answer.id, 7);
  assert.deepEqual(answer.result, tools.error('The call was cancelled, so Covort stopped it.'));
  assert.deepEqual(gone, ['fable#1']);
});

test('without its port and token the script still lists its tools, and every call says why it cannot act', { timeout: 60000 }, async () => {
  const r = await runScript({ AIDINAL_COMPUTER_PORT: '', AIDINAL_COMPUTER_TOKEN: '' }, [
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'screenshot', arguments: {} } },
  ]);
  assert.equal(r.lines[0].result.tools.length, tools.TOOLS.length);
  assert.equal(r.lines[1].result.isError, true);
  assert.match(r.lines[1].result.content[0].text, /did not give this server/);
});
