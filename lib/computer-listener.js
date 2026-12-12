'use strict';
// The loopback door computer use's MCP server knocks on (lib/computer-mcp.js). It listens on 127.0.0.1 on a free port
// for this start of Covort and takes only POST /call with this computer's Host, no Origin (so no web page can reach
// it), a JSON body of {name, arguments} of at most 256 KB, and an orb's own token, which says which orb drives. Each
// orb (and the main orb) gets its own token when its Claude Code starts; a closed orb's token is dropped. A caller that
// goes away before its answer is heard (Claude Code stopped the call, or the orb ended), so its action stops.
const http = require('http');
const crypto = require('crypto');
const auth = require('./auth');

const HOST = '127.0.0.1';
const PATH = '/call';
const TOKEN_HEADER = 'x-aidinal-computer';
const MAX_BODY = 256 * 1024;
const RATE = Object.freeze({ max: 30, windowMs: 1000 });
const RECEIVE_MS = 30000;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

function answer(res, status, body) {
  if (res.headersSent || res.writableEnded) return;
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

/**
 * The door for one start of Covort.
 * @param {{onCall: (key: string, name: string, args: object) => Promise<object>, onGone?: (key: string) => void}} deps
 *   onCall gives the call's result; onGone hears an orb whose caller went away before its answer
 * @returns {{start: () => Promise<number>, port: () => number, add: (key: string) => string, drop: (key: string) => void, close: () => Promise<void>}}
 */
function createListener({ onCall, onGone = () => {} }) {
  let tokens = new Map();                  // key -> token
  let port = 0;
  const rate = auth.rateLimiter(RATE);
  const keyOf = token => { for (const [key, t] of tokens) if (auth.sameToken(token, t)) return key; return ''; };

  async function handle(req, res) {
    const url = new URL(req.url || '/', `http://${HOST}`);
    if (req.method !== 'POST' || url.pathname !== PATH) return answer(res, 404, { error: 'There is nothing here.' });
    const hosts = [`${HOST}:${port}`, `localhost:${port}`];
    if (!auth.hostAllowed(req.headers.host, hosts) || req.headers.origin !== undefined) return answer(res, 403, { error: 'Only computer use\'s own server may call here.' });
    const key = keyOf(String(req.headers[TOKEN_HEADER] || ''));
    if (!key) return answer(res, 403, { error: 'This orb\'s computer use is not known to Covort. Restart the orb.' });
    if (!rate.take(key)) return answer(res, 429, { error: 'Too many computer-use calls at once. Wait a moment.' });
    let body;
    try { body = await auth.readBody(req, MAX_BODY); } catch (e) { return answer(res, e.status || 400, { error: e.expose ? e.message : 'The request could not be read.' }); }
    const args = isObj(body) && body.arguments !== undefined ? body.arguments : {};
    if (!isObj(body) || typeof body.name !== 'string' || !body.name || !isObj(args)) return answer(res, 400, { error: 'A call needs a tool name and its arguments as an object.' });
    let finished = false;
    res.on('close', () => { if (!finished) { try { onGone(key); } catch { /* a listener that fails never stops the door */ } } });
    let result;
    try { result = await onCall(key, body.name, args); } catch (e) { result = { content: [{ type: 'text', text: `Covort could not do that (${why(e)}).` }], isError: true }; }
    finished = true;
    return answer(res, 200, result);
  }

  const server = http.createServer((req, res) => { handle(req, res).catch(() => answer(res, 500, { error: 'Covort could not do that.' })); });
  server.requestTimeout = RECEIVE_MS;

  return {
    start: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, HOST, () => { port = server.address().port; resolve(port); });
    }),
    port: () => port,
    add(key) {
      const token = crypto.randomBytes(24).toString('hex');
      tokens = new Map([...tokens, [String(key), token]]);
      return token;
    },
    drop(key) { tokens = new Map([...tokens].filter(([k]) => k !== key)); },
    close: () => new Promise(resolve => {
      tokens = new Map();
      if (!server.listening) { resolve(); return; }
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    }),
  };
}

module.exports = { createListener, TOKEN_HEADER, PATH, MAX_BODY };
