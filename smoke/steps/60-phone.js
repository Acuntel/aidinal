'use strict';
// The phone in the running app, hidden. The phone part (parts/60-phone.js) listens only when asked in the self-check,
// so the step asks it to listen on 127.0.0.1 at port 0, pairs a phone with a code made the way settings makes one, and
// then uses the phone's own routes as the installed app does: the state, Needs you (an answer and a dismiss work; a
// picker question, approving a line and buttons the phone does not have are refused), an ask waiting for Approve
// (raised through ctx.asks, shown whole on the phone, and approved there), a message to an orb that is not open
// (refused, so nothing is typed), and a finished line's mock, served
// sandboxed with the files beside it. The chat: without the main orb's chat (formats.md 'Main orb chat') the phone
// says the main orb is not running and say answers 503 with that sentence; with it, and with the fake Claude Code and a
// prompt allowed, the main orb's Claude Code is started (in the self-check only through start()), and a message posted
// while its turn runs goes in at once: answered 200 with queued false, in its terminal before the turn's Stop, then
// taken by Claude Code as its next prompt (its line in events.jsonl) and answered. Nothing is typed into any sub orb,
// no window opens, and no program runs but the fake Claude Code and its hooks: Tailscale least of all.
const fs = require('fs');
const path = require('path');
const http = require('http');
const childProcess = require('child_process');

const HTTP_TIMEOUT_MS = 10000;
const TURN_START_MS = 60000;            // the main orb's Claude Code starts, and its turn
const TURN_END_MS = 120000;             // its turn ends, and the phone's message is answered after it
const COOKIE = /^aidinal_phone=[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Strict; Max-Age=31536000$/;
const NO_MAIN = 'The main orb is not running.';
const RUNNERS = Object.freeze(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']);
// A turn of the fake Claude Code long enough to post into: each marker is a tool call it plays, with its hooks.
const TURN_START = 'The phone check needs a turn that takes a moment.';
const TURN_WORDS = `${TURN_START} ${'[bash] '.repeat(12).trim()}`;
const PHONE_WORDS = 'This message comes from the phone check.';
// Its turn starts right after the step's own Stop; two tool calls make its answer come seconds later, as a real
// model's does, so each turn keeps its own answer (the fake answers a turn with no tool call at once).
const PHONE_TEXT = `${PHONE_WORDS} [bash] [bash]`;
const MOCK_MARK = 'The phone check mock';
// An iPhone's Safari as it names itself: the listener names the device by its kind from this, never from the body.
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

// Keeps a line for every program Node starts while the step runs, and still starts it.
function watchPrograms() {
  const seen = [], originals = {};
  for (const name of RUNNERS) {
    const original = childProcess[name];
    if (typeof original !== 'function') continue;
    originals[name] = original;
    childProcess[name] = function watched(...args) {
      seen.push([name, ...args.filter(a => typeof a === 'string' || Array.isArray(a)).map(a => (Array.isArray(a) ? a.join(' ') : a))].join(' '));
      return original.apply(this, args);
    };
  }
  return { seen, stop: () => Object.entries(originals).forEach(([name, fn]) => { childProcess[name] = fn; }) };
}

// One request to the phone listener, with this computer's Host, as the installed app sends it.
function asker(port) {
  return ({ method = 'GET', at, cookie, body, headers: more = {} }) => new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const headers = { host: `127.0.0.1:${port}`, ...(cookie ? { cookie } : {}), ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...more };
    const req = http.request({ host: '127.0.0.1', port, method, path: at, headers, setHost: false, timeout: HTTP_TIMEOUT_MS }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`no answer in ${HTTP_TIMEOUT_MS} ms`)));
    req.on('error', reject);
    req.end(data || undefined);
  });
}

const hubOf = ctx => (ctx.hub && ['say', 'chat', 'state'].every(k => typeof ctx.hub[k] === 'function') ? ctx.hub : null);

async function pair(h, ask) {
  const made = h.ctx.phone.newCode();
  h.assert(made && /^\d{6}$/.test(made.code), `The phone part made no pairing code: ${JSON.stringify(made)}.`);
  const r = await ask({ method: 'POST', at: '/api/phone/pair', body: { code: made.code, name: 'Smoke phone' }, headers: { 'user-agent': IPHONE_UA } });
  h.assert(r.status === 200, `Pairing answered ${r.status}: ${r.text}`);
  const set = [].concat(r.headers['set-cookie'] || [])[0] || '';
  h.assert(COOKIE.test(set), `The pairing cookie is ${JSON.stringify(set.replace(/=[^;]+/, '=<token>'))}.`);
  const devices = h.ctx.phone.devices();
  h.assert(devices.length === 1 && devices[0].name === 'iPhone', `The paired phones are ${JSON.stringify(devices)}.`);
  h.note('A phone paired with a six-digit code, named iPhone by its browser, and got its own cookie, HttpOnly, Secure and SameSite Strict.');
  return { cookie: set.split(';')[0], device: devices[0].id };
}

async function stateIsClean(h, ask, cookie) {
  const r = await ask({ at: '/api/phone/state', cookie });
  h.assert(r.status === 200 && r.json && r.json.v === 1, `The state answered ${r.status}: ${r.text.slice(0, 200)}`);
  // The folders whole, as written and as JSON escapes them, and the keys that only the computer keeps.
  const folders = [h.ctx.dataDir, h.ctx.workdir].filter(d => typeof d === 'string' && path.isAbsolute(d)).flatMap(d => [d, JSON.stringify(d).slice(1, -1)]);
  const leaks = [...folders, '"local"', '"satellites"', '"data"', '"dedupe"'].filter(w => r.text.includes(w));
  h.assert(!leaks.length, `The phone's state holds ${leaks.join(', ')}.`);
  h.note(`The state has ${r.json.orbs.length} orbs, ${r.json.needs.length} Needs lines and the spaces ${r.json.spaces.map(s => s.name).join(', ')}, and no path or line data.`);
  return r.json;
}

function addLine(h, line) {
  const r = h.ctx.needs.add(line);
  h.assert(r && r.ok, `The step could not add a Needs line: ${JSON.stringify(r)}.`);
  return r.line.id;
}

const inList = (h, id) => h.ctx.needs.list().some(l => l.id === id);

async function needsWork(h, ask, cookie) {
  const act = (id, body) => ask({ method: 'POST', at: `/api/phone/needs/${id}`, body, cookie });
  const notice = addLine(h, { kind: 'notice', text: 'The phone check added this line.' });
  const free = addLine(h, { kind: 'question', orb: 'smoke_phone_orb', orbName: 'Phone check', text: 'Phone check has a question for you.', detail: 'Which way should the phone check go?' });
  const picker = addLine(h, { kind: 'question', orb: 'smoke_phone_pick', orbName: 'Phone check', text: 'Phone check has a question for you.', detail: 'Which one?', options: ['Keep it', 'Change it'] });
  try {
    const approve = await ask({ method: 'POST', at: '/api/phone/approve', body: {}, cookie });
    h.assert(approve.status === 404, `An approve route answered ${approve.status}.`);
    const unknown = await act(free, { button: 'approve' });
    h.assert(unknown.status === 400, `Approve on a line answered ${unknown.status}.`);
    const pick = await act(picker, { button: 'answer', text: 'Keep it' });
    h.assert(pick.status === 403 && pick.json.error === 'Answer this question on the computer.', `A picker answered from the phone: ${pick.status} ${pick.text}`);
    h.assert(inList(h, picker), 'The picker question left the list.');
    const answered = await act(free, { button: 'answer', text: 'Go the first way.' });
    h.assert(answered.status === 200 && !inList(h, free), `The answer answered ${answered.status}: ${answered.text}`);
    const dismissed = await act(notice, { button: 'dismiss' });
    h.assert(dismissed.status === 200 && !inList(h, notice), `Dismiss answered ${dismissed.status}: ${dismissed.text}`);
    h.note('From the phone an answer and a dismiss worked; approving, unknown buttons and a picker question were refused.');
  } finally {
    [notice, free, picker].filter(id => inList(h, id)).forEach(id => h.ctx.needs.act(id, 'dismiss'));
  }
}

const ASK_BOX = "Send-MailMessage -To pat@example.com -Subject 'Phone check' -Body 'The phone check says hello.'";

// An ask as the guard's window writes one, raised in the app's own data folder: the phone shows it whole and its
// Approve answers it, which the one waiting reads. A message to an orb that is not open is refused and types nothing.
async function asksWork(h, ask, cookie) {
  const store = h.ctx.asks;
  h.assert(store && typeof store.raise === 'function', 'The phone part did not start the asks: there is no ctx.asks.');
  const raised = store.raise({ why: 'send', tool: 'Bash', orb: '', header: 'Phone check', title: 'The phone check wants to send a message',
    reason: 'This looks like sending a message to a person.', approve: 'Approve and send', box: ASK_BOX, lines: '1 line', cut: false, phone: true });
  h.assert(raised.id, `The step could not raise an ask: ${raised.why}`);
  try {
    const s = await ask({ at: '/api/phone/state', cookie });
    const shown = (s.json && Array.isArray(s.json.asks) ? s.json.asks : []).find(a => a.id === raised.id);
    h.assert(shown && shown.can === true && shown.text === ASK_BOX && shown.to === 'pat@example.com', `The phone shows the ask as ${JSON.stringify(shown)}.`);
    const r = await ask({ method: 'POST', at: `/api/phone/asks/${raised.id}`, body: { answer: 'approve' }, cookie });
    h.assert(r.status === 200, `Approve on the phone answered ${r.status}: ${r.text}`);
    h.assert(await raised.decided === 'approve', 'The one waiting did not read the phone\'s Approve.');
    const told = await ask({ method: 'POST', at: '/api/phone/say', body: { text: 'The phone check says hello.', to: 'smoke_no_such_orb' }, cookie });
    h.assert(told.status === 404, `A message to an orb that is not open answered ${told.status}.`);
    h.note('An ask waiting for Approve showed on the phone whole, with who it goes to, and Approve on the phone answered it; a message to an orb that is not open was refused.');
  } finally { store.withdraw(raised.id); }
}

// A finished line whose page is in the work folder: the page and a file beside it, from the sandbox the page runs in.
async function mockServed(h, ask, cookie) {
  h.assert(path.isAbsolute(String(h.ctx.workdir || '')) && fs.existsSync(h.ctx.workdir), `The self-check has no work folder for the mock: ${JSON.stringify(h.ctx.workdir)}.`);
  const dir = fs.mkdtempSync(path.join(h.ctx.workdir, 'phone-check-'));
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><link rel="stylesheet" href="site.css"><h1>${MOCK_MARK}</h1>`);
  fs.writeFileSync(path.join(dir, 'site.css'), 'h1 { color: teal; }');
  const id = addLine(h, { kind: 'finished', orb: 'smoke_phone_mock', orbName: 'Phone check', text: 'Phone check is done.', data: { mock: path.join(dir, 'index.html') } });
  try {
    const start = await ask({ at: `/api/phone/mock/${id}`, cookie });
    h.assert(start.status === 302 && /^\/api\/phone\/mock\//.test(String(start.headers.location)), `Opening the mock answered ${start.status}.`);
    const page = await ask({ at: start.headers.location });
    h.assert(page.status === 200 && page.text.includes(MOCK_MARK), `The mock page answered ${page.status}.`);
    h.assert(page.headers['content-security-policy'] === 'sandbox allow-scripts', `The mock page came with the policy ${page.headers['content-security-policy']}.`);
    const css = await ask({ at: start.headers.location.replace(/index\.html$/, 'site.css') });
    h.assert(css.status === 200 && /^text\/css/.test(css.headers['content-type']), `The file beside the mock answered ${css.status}.`);
    const outside = await ask({ at: start.headers.location.replace(/index\.html$/, '..%2F..%2Fconfig.json') });
    h.assert(outside.status === 404, `A way out of the mock's folder answered ${outside.status}.`);
    h.note('The finished line\'s mock and the file beside it were served sandboxed, and nothing outside its folder.');
  } finally {
    if (inList(h, id)) h.ctx.needs.act(id, 'dismiss');
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function noMainOrb(h, ask, cookie, s) {
  h.assert(s.main && s.main.running === false && s.main.say === NO_MAIN, `Without the main orb's chat the state says ${JSON.stringify(s.main)}.`);
  const r = await ask({ method: 'POST', at: '/api/phone/say', body: { text: PHONE_WORDS }, cookie });
  h.assert(r.status === 503 && r.json && r.json.error === NO_MAIN, `Say answered ${r.status}: ${r.text}`);
  h.note('The main orb\'s chat is not in this build, so the phone says the main orb is not running and say answers 503 with that sentence.');
}

// What the main orb's hooks wrote in its own folder (<data>/main-orb), each whole line; a line still being written is
// passed over until it is whole.
function mainEvents(h) {
  let text = '';
  try { text = fs.readFileSync(path.join(String(h.ctx.dataDir || ''), 'main-orb', 'events.jsonl'), 'utf8'); } catch { return []; }
  return text.split('\n').flatMap(line => { try { return line.trim() ? [JSON.parse(line)] : []; } catch { return []; } });
}
const inTerminal = (hub, words) => { const tap = typeof hub.termTap === 'function' ? hub.termTap() : null; return Boolean(tap) && String(tap.replay().data).includes(words); };
const answeredWith = (hub, id, words) => { const chat = hub.chat(200), at = chat.findIndex(m => m.id === id); return at >= 0 && !chat[at].queued && chat.slice(at + 1).some(m => m.who === 'main' && m.text.includes(words)); };

// The main orb's Claude Code, started and ready. It starts in the self-check only through start(), and its page is
// shown first, hidden like every window in the check.
async function mainReady(h, hub) {
  if (typeof hub.window === 'function' && !hub.window() && typeof hub.show === 'function') hub.show();
  if (typeof hub.start === 'function') hub.start();
  await h.until(() => hub.state().ready === true, { timeout: TURN_START_MS, what: "the main orb's Claude Code to start" });
}

// The phone's message goes into the main orb's Claude Code at once while its turn runs: answered 200 with queued
// false, its words in the terminal before the turn's Stop, then Claude Code takes them as its next prompt and answers.
async function strictChat(h, ask, cookie, hub) {
  await mainReady(h, hub);
  const said = await hub.say(TURN_WORDS, { from: 'person' });
  h.assert(said && said.ok === true && said.queued === false, `The main orb did not take the step's message at once: ${JSON.stringify(said)}.`);
  const turn = await h.until(() => mainEvents(h).find(e => e.e === 'prompt' && String(e.task).startsWith(TURN_START)), { timeout: TURN_START_MS, what: "the step's turn to start" });
  const posted = await ask({ method: 'POST', at: '/api/phone/say', body: { text: PHONE_TEXT }, cookie });
  h.assert(posted.status === 200 && posted.json.ok === true && posted.json.queued === false, `A message posted while the main orb worked answered ${posted.status}: ${posted.text}`);
  const seen = await h.until(() => (inTerminal(hub, PHONE_WORDS) ? { ended: mainEvents(h).some(e => ['stop', 'stopfail'].includes(e.e) && e.t >= turn.t) } : false),
    { every: 25, timeout: TURN_END_MS, what: "the phone's words in the main orb's terminal" });
  h.assert(!seen.ended, "The phone's words reached the main orb's terminal only after its turn had ended.");
  const own = await h.until(() => mainEvents(h).find(e => e.e === 'prompt' && e.t > turn.t && String(e.task).startsWith(PHONE_WORDS)), { timeout: TURN_END_MS, what: "Claude Code to take the phone's words as its next prompt" });
  await h.until(() => answeredWith(hub, posted.json.id, PHONE_WORDS), { timeout: TURN_END_MS, what: "the answer to the phone's message" });
  await h.until(() => hub.state().busy === false && !hub.chat(200).some(m => m.queued), { timeout: TURN_END_MS, what: 'the main orb to finish' });
  h.note(`A message posted from the phone while the main orb worked answered 200 with queued false, was in its terminal before the turn's Stop, and became its next prompt ${own.t - turn.t} ms after the turn began, then was answered.`);
}

async function chat(h, ask, cookie, s) {
  const hub = hubOf(h.ctx);
  if (!hub) return noMainOrb(h, ask, cookie, s);
  h.assert(s.main && s.main.running === true, `With the main orb's chat the state says ${JSON.stringify(s.main)}.`);
  if (h.real || process.env.AIDINAL_SMOKE_NO_PROMPT === '1') {
    h.note('The main orb\'s chat is here, but this run types nothing into Claude Code, so a message was not checked against a turn.');
    return undefined;
  }
  return strictChat(h, ask, cookie, hub);
}

async function phoneChecks(h, ask) {
  const { ctx } = h;
  const { cookie, device } = await pair(h, ask);
  const s = await stateIsClean(h, ask, cookie);
  await needsWork(h, ask, cookie);
  await asksWork(h, ask, cookie);
  await mockServed(h, ask, cookie);
  await chat(h, ask, cookie, s);
  ctx.phone.revoke(device);
  const gone = await ask({ at: '/api/phone/state', cookie });
  h.assert(gone.status === 401 && ctx.phone.devices().length === 0, `A removed phone still got ${gone.status}.`);
  h.note('The phone was removed, and its cookie no longer opens the state.');
}

module.exports = {
  timeout: 300000,
  asker,
  pair,
  chat,
  strictChat,
  mainReady,
  answeredWith,
  async run(h) {
    const { ctx } = h;
    h.assert(ctx.phone && typeof ctx.phone.listen === 'function', 'The phone part did not start: there is no ctx.phone.');
    h.assert(ctx.phone.url() === '' && ctx.phone.setup() === null, 'The phone part asked Tailscale in the self-check.');
    const programs = watchPrograms();
    try {
      const { port } = await ctx.phone.listen({ port: 0 });
      h.assert(Number.isInteger(port) && port > 0 && ctx.phone.port() === port, `The phone listener is on port ${port}.`);
      h.note(`The phone listener runs on 127.0.0.1 at port ${port}, picked by the system.`);
      await phoneChecks(h, asker(port));
    } finally {
      await ctx.phone.close();
      programs.stop();
    }
    h.assert(ctx.phone.port() === 0, 'The phone listener is still open.');
    const odd = programs.seen.filter(line => /tailscale|funnel/i.test(line));
    h.assert(!odd.length, `The phone step ran ${odd.join('; ')}.`);
    h.note(`Programs started during the step: ${programs.seen.length ? programs.seen.join('; ') : 'none'}. Tailscale was never run.`);
  },
};
