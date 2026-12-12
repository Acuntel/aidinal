'use strict';
// The small stdio MCP server an orb's Claude Code (and the main orb's) starts for computer use: newline-delimited
// JSON-RPC 2.0, one request answered at a time so actions never overlap. It answers initialize, ping and tools/list
// itself and takes every tools/call to Covort's main process over loopback (127.0.0.1, the port and the orb's own
// token Covort put in this server's environment), so Covort always knows which orb drives and can stop it. A line
// that is not JSON-RPC is skipped and a failed call is an error result, so a bad call never stops the server. Nothing
// is logged. Ported from the Mac version's MCPServer.swift; computer-mcp.js at the app's root runs it.
const http = require('http');
const tools = require('./computer-tools');

const PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = Object.freeze({ name: 'covort-computer', version: '1.0' });
const CALL_PATH = '/call';
const TOKEN_HEADER = 'x-aidinal-computer';
const CALL_MS = 20 * 60 * 1000;       // an Approve may wait up to 14 minutes, then the action itself runs
const MAX_ANSWER = 24 * 1024 * 1024;
const CODE = Object.freeze({ invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602 });
const SAY = Object.freeze({
  noCovort: 'Covort is not running, so the computer cannot be used just now.',
  noEnv: 'Covort did not give this server its port and token, so the computer cannot be used from here. Restart the orb.',
  garbled: 'Covort answered with something this server did not understand, so it may not have been done.',
  cancelled: 'The call was cancelled, so Covort stopped it.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const success = (id, result) => ({ jsonrpc: '2.0', id, result });
const failure = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

function parseLine(line) {
  try { return JSON.parse(line); } catch { return null; }
}

/**
 * The server's answers, over a call(name, args) that takes a tool call to Covort and gives its result.
 * @param {{call: (name: string, args: object) => Promise<object>}} deps
 * @returns {{reply: (line: string) => Promise<string|null>}} reply gives the answer line, or null when there is none
 */
function createServer({ call }) {
  async function toolCall(id, params) {
    if (typeof params.name !== 'string' || !params.name) return failure(id, CODE.invalidParams, 'tools/call needs a tool name.');
    const args = params.arguments === undefined || params.arguments === null ? {} : params.arguments;
    if (!isObj(args)) return success(id, tools.error('arguments must be an object.'));
    try {
      const result = await call(params.name, args);
      return success(id, tools.isResult(result) ? result : tools.error(SAY.garbled));
    } catch (e) {
      return success(id, tools.error(`${params.name.slice(0, 40)} failed: ${why(e)}.`));
    }
  }

  async function respond(id, method, params) {
    if (method === 'initialize') {
      const version = typeof params.protocolVersion === 'string' && params.protocolVersion ? params.protocolVersion : PROTOCOL_VERSION;
      return success(id, { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { ...SERVER_INFO }, instructions: tools.INSTRUCTIONS });
    }
    if (method === 'ping') return success(id, {});
    if (method === 'tools/list') return success(id, { tools: tools.TOOLS });
    if (method === 'tools/call') return toolCall(id, params);
    return failure(id, CODE.methodNotFound, `Method not found: ${String(method).slice(0, 60)}`);
  }

  return {
    async reply(line) {
      const msg = parseLine(line);
      if (!isObj(msg) || msg.id === undefined || msg.id === null) return null;
      if (typeof msg.method !== 'string') return 'result' in msg || 'error' in msg ? null : JSON.stringify(failure(msg.id, CODE.invalidRequest, 'Invalid request'));
      return JSON.stringify(await respond(msg.id, msg.method, isObj(msg.params) ? msg.params : {}));
    },
  };
}

/**
 * One tool call to Covort's main process over loopback. It always settles with a result: Covort's own, or an error
 * result that says why there is none.
 * @param {{port: number, token: string, name: string, args: object, timeoutMs?: number}} spec
 * @returns {Promise<object>}
 */
function postCall({ port, token, name, args, timeoutMs = CALL_MS, signal }) {
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || typeof token !== 'string' || !token) return Promise.resolve(tools.error(SAY.noEnv));
  const body = JSON.stringify({ name, arguments: args });
  return new Promise(resolve => {
    if (signal && signal.aborted) { resolve(tools.error(SAY.cancelled)); return; }
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: CALL_PATH, timeout: timeoutMs,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), [TOKEN_HEADER]: token } }, res => {
      let chunks = [], size = 0;
      res.on('data', d => { size += d.length; if (size <= MAX_ANSWER) chunks = [...chunks, d]; });
      res.on('end', () => {
        const got = size <= MAX_ANSWER ? parseLine(Buffer.concat(chunks).toString('utf8')) : null;
        if (res.statusCode !== 200) resolve(tools.error(isObj(got) && typeof got.error === 'string' ? got.error : SAY.garbled));
        else resolve(tools.isResult(got) ? got : tools.error(SAY.garbled));
      });
      res.on('error', () => resolve(tools.error(SAY.garbled)));
    });
    req.on('timeout', () => { req.destroy(); resolve(tools.error('Covort took too long to answer, so it may not have been done.')); });
    req.on('error', () => resolve(tools.error(signal && signal.aborted ? SAY.cancelled : SAY.noCovort)));
    // Going away tells Covort to stop this orb's action and take its Approve away.
    if (signal) signal.addEventListener('abort', () => req.destroy(), { once: true });
    req.end(body);
  });
}

// A notifications/cancelled for the request in flight: Claude Code stopped that tool call (Esc in the orb).
function cancelledId(line) {
  const msg = parseLine(line);
  return isObj(msg) && msg.method === 'notifications/cancelled' && isObj(msg.params) ? msg.params.requestId : undefined;
}

/**
 * Runs the server on stdin and stdout until stdin ends, one request at a time. A cancellation of the request in
 * flight is heard at once, not after it.
 * @param {{stdin: object, stdout: object, env: object}} io
 * @returns {Promise<void>}
 */
function main({ stdin, stdout, env }) {
  const port = Number(env.AIDINAL_COMPUTER_PORT);
  const token = String(env.AIDINAL_COMPUTER_TOKEN || '');
  let current = null;                      // {id, abort} of the call in flight
  const server = createServer({ call: (name, args) => postCall({ port, token, name, args, signal: current && current.abort.signal }) });
  let chain = Promise.resolve();
  let buf = '';
  const run = line => {
    const msg = parseLine(line);
    current = isObj(msg) && msg.method === 'tools/call' ? { id: msg.id, abort: new AbortController() } : null;
    return server.reply(line);
  };
  const take = line => {
    const cancel = cancelledId(line);
    if (cancel !== undefined) { if (current && current.id === cancel) current.abort.abort(); return; }
    chain = chain.then(() => run(line)).then(out => { current = null; if (out) stdout.write(out + '\n'); }, () => { current = null; });
  };
  return new Promise(resolve => {
    stdin.setEncoding('utf8');
    stdin.on('data', d => {
      buf += d;
      let at;
      while ((at = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, at).replace(/\r$/, ''); buf = buf.slice(at + 1); if (line.trim()) take(line); }
    });
    stdin.on('end', () => { if (buf.trim()) take(buf); chain.then(resolve); });
  });
}

module.exports = { createServer, postCall, main, PROTOCOL_VERSION, CALL_PATH, TOKEN_HEADER, SERVER_INFO };
