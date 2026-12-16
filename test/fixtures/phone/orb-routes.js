'use strict';
// Stand-ins for the phone's orb routes (lib/phone-orbs.js): a terminal stream read event by event, a main orb's
// terminal tap as ctx.hub.termTap() gives one, and a main orb with a Plain feed (ctx.hub.feed()). Every name and
// word here is made up; nothing types into a terminal and nothing runs.
const http = require('http');

const WAIT_MS = 10000;

// A refused stream: its status and its JSON body.
function refusal(res, resolve) {
  let body = '';
  res.setEncoding('utf8');
  res.on('data', c => { body += c; });
  res.on('end', () => {
    let json = null;
    try { json = JSON.parse(body); } catch { json = null; }
    resolve({ status: res.statusCode, headers: res.headers, json, events: [] });
  });
}

// An open stream read as events: [{event, data}], data parsed from JSON.
function reader(req, res) {
  const events = [];
  let text = '', waiters = [], endedWith = null;
  const ended = new Promise(done => { endedWith = done; });
  res.setEncoding('utf8');
  res.on('data', chunk => {
    text += chunk;
    const blocks = text.split('\n\n');
    text = blocks.pop();
    blocks.forEach(b => {
      const event = (/^event: (.+)$/m.exec(b) || [])[1];
      const data = (/^data: (.+)$/m.exec(b) || [])[1];
      if (event) events.push({ event, data: data ? JSON.parse(data) : null });
      else if (/^retry: \d+/m.test(b)) events.push({ event: 'retry', data: Number(/^retry: (\d+)/m.exec(b)[1]) });
    });
    waiters = waiters.filter(w => !w());
  });
  res.on('end', () => endedWith());
  res.on('close', () => endedWith());
  const waitFor = (pred, what, ms = WAIT_MS) => new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error(`Waited for ${what}; the stream said ${JSON.stringify(events)}`)), ms);
    const w = () => { if (!pred(events)) return false; clearTimeout(timer); ok(events); return true; };
    if (!w()) waiters = [...waiters, w];
  });
  return { status: res.statusCode, headers: res.headers, events, waitFor, ended, close: () => req.destroy() };
}

/**
 * Opens the terminal stream of an orb. An open stream gives events, waitFor(pred, what), ended and close(); a refused
 * one gives its status and JSON.
 * @returns {Promise<object>}
 */
function openTerm(port, { orb, cookie, query = '', host, headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: `/api/phone/orb/${orb}/term${query}`, setHost: false,
      headers: { host: host || `127.0.0.1:${port}`, ...(cookie ? { cookie } : {}), ...headers } }, res => {
      if (res.statusCode !== 200) refusal(res, resolve);
      else resolve(reader(req, res));
    });
    req.on('error', reject);
    req.end();
  });
}

/** A terminal tap as ctx.hub.termTap() gives one: replay and on; emit(name, payload) plays the terminal. */
function fakeTap(start = {}) {
  let state = { data: '', running: true, startedAt: 1000, ended: 0, ...start };
  let listeners = {};
  return {
    replay: () => ({ ...state }),
    on(name, fn) {
      if (!['data', 'started', 'exit'].includes(name)) throw new Error(`The main orb's terminal has no event called ${name}.`);
      listeners = { ...listeners, [name]: [...(listeners[name] || []), fn] };
      return () => { listeners = { ...listeners, [name]: listeners[name].filter(f => f !== fn) }; };
    },
    emit(name, payload) {
      if (name === 'data') state = { ...state, data: state.data + payload };
      (listeners[name] || []).forEach(fn => fn(payload));
    },
    count: name => (listeners[name] || []).length,
  };
}

/** A main orb with a Plain feed and, when given, a terminal tap; say and chat as formats.md 'Main orb chat'. */
function mainHub({ feed, tap } = {}) {
  return {
    state: () => ({ busy: false, space: 'restomo', view: 'everyone', waiting: '', running: true }),
    say: () => ({ ok: true, id: 1, queued: false }),
    chat: () => [],
    feed: typeof feed === 'function' ? feed : () => ({ v: 1, items: [], earlier: [] }),
    termTap: () => (tap === undefined ? null : tap),
  };
}

module.exports = { openTerm, fakeTap, mainHub, WAIT_MS };
