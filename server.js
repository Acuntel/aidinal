// Aidinal: one window. This server runs the agents (Claude Code, headless), keeps the shared team board,
// and serves the screen. It listens on this computer only and needs a token on every call.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile, execFileSync } = require('child_process');

const ROOT = __dirname;
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));
let PORT = Number(process.env.AIDINAL_PORT || 4317);
const FIRST_PORT = PORT;
const BUILD = 'aidinal-orb-6';
const NO_WINDOW = process.env.AIDINAL_NO_WINDOW === '1';
const TOKEN = process.env.AIDINAL_TOKEN || crypto.randomBytes(18).toString('hex');
const STATE_FILE = path.join(ROOT, process.env.AIDINAL_STATE || 'state.json');
const LOG = path.join(ROOT, 'aidinal.log');

function log(...a) { try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + a.join(' ') + '\n'); } catch { } }

// The PATH a fresh shell would have, so tools installed today are found.
function fullPath() {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"],
      { encoding: 'utf8', windowsHide: true }).trim();
    return out || process.env.Path;
  } catch { return process.env.Path; }
}
const PATHVAR = fullPath();
function which(name) {
  try { return execFileSync('where.exe', [name], { encoding: 'utf8', env: { ...process.env, Path: PATHVAR }, windowsHide: true }).split(/\r?\n/)[0].trim(); }
  catch { return null; }
}
const CLAUDE = which('claude.exe') || which('claude');
const OLLAMA = which('ollama.exe') || 'ollama';

// ---------- state ----------
const agents = new Map();   // id -> agent (one per model)
let notes = [];             // team notes, newest last
let ollama = { up: false, live: {}, disk: {} };
let voice = { installed: false, on: false };
const pulls = {};           // modelId -> percent

function model(id) { return cfg.models.find(m => m.id === id); }

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    notes = Array.isArray(s.notes) ? s.notes : [];
    for (const [id, a] of Object.entries(s.agents || {})) {
      if (!model(id)) continue;
      agents.set(id, { id, sessionId: a.sessionId || null, messages: a.messages || [], task: a.task || '', last: a.last || '',
        status: 'idle', inbox: a.inbox || [], proc: null, buf: '', cur: null });
    }
  } catch { }
}
let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out = { notes: notes.slice(-40), agents: {} };
    for (const a of agents.values()) {
      out.agents[a.id] = { sessionId: a.sessionId, messages: a.messages.slice(-200), task: a.task, last: a.last, inbox: a.inbox };
    }
    fs.writeFile(STATE_FILE, JSON.stringify(out), () => { });
  }, 400);
}

// ---------- events to the screen ----------
const clients = new Set();
function emit(type, data) {
  const line = `data: ${JSON.stringify({ type, ...data })}\n\n`;
  for (const res of clients) { try { res.write(line); } catch { } }
}
function publicAgent(a) {
  return { id: a.id, status: a.status, task: a.task, last: a.last, messages: a.messages, waiting: a.inbox.length };
}
function snapshot() {
  return {
    models: cfg.models.map(m => ({ id: m.id, name: m.name, full: m.full, kind: m.kind, color: m.color, note: m.note, size: m.size || 0, tag: m.model })),
    agents: [...agents.values()].map(publicAgent),
    notes, ollama, voice, pulls,
    memory: { total: Math.round(os.totalmem() / 2 ** 30), used: Math.round((os.totalmem() - os.freemem()) / 2 ** 30) }
  };
}

// ---------- the team board ----------
function boardFor(a) {
  const me = model(a.id);
  const others = [...agents.values()].filter(o => o.id !== a.id && (o.task || o.last));
  const lines = [];
  if (others.length) {
    lines.push('Other agents working for Brady in Aidinal right now:');
    for (const o of others) {
      const m = model(o.id);
      let l = `- ${m.name} (${o.status === 'working' ? 'working now' : 'idle'})`;
      if (o.task) l += `: asked to "${o.task}"`;
      if (o.last) l += `. Its last result: ${o.last}`;
      lines.push(l);
    }
  }
  if (notes.length) {
    lines.push('Notes the team has posted:');
    for (const n of notes.slice(-12)) lines.push(`- ${n.from}: ${n.text}`);
  }
  if (a.inbox.length) {
    lines.push('Messages sent to you by other agents:');
    for (const n of a.inbox) lines.push(`- ${n.from}: ${n.text}`);
  }
  const roster = cfg.models.filter(m => m.id !== a.id).map(m => m.name).join(', ');
  if (!lines.length) lines.push('No other agent has started work yet.');
  return `<team-board>\nYou are ${me.name}. The other agents you can message with an @Name line: ${roster}.\n${lines.join('\n')}\n</team-board>\n\n`;
}

function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function section(text, title) {
  const re = new RegExp('\\*\\*' + title + '\\*\\*\\s*\\n((?:\\s*[-*] .*(?:\\n|$))+)', 'i');
  const m = re.exec(text || '');
  if (!m) return [];
  return m[1].split('\n').map(l => l.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean);
}

function finishTurn(a, text) {
  const me = model(a.id);
  const did = section(text, 'Did');
  const plain = String(text || '').split(/\*\*For the team\*\*/i)[0].replace(/\*\*/g, '').replace(/^\s*[-*]\s+/gm, '');
  a.last = did.length ? clip(did.join('; '), 320) : clip(plain, 200);
  for (const line of section(text, 'For the team')) {
    const to = /^@([^:]+):\s*(.+)$/.exec(line);
    if (to) {
      const want = to[1].trim().toLowerCase();
      const target = cfg.models.find(m => m.id === want || m.name.toLowerCase() === want || m.name.toLowerCase().startsWith(want) || m.full.toLowerCase().includes(want));
      if (target) {
        if (!agents.has(target.id)) agents.set(target.id, newAgent(target.id));
        agents.get(target.id).inbox.push({ from: me.name, text: clip(to[2], 400) });
        notes.push({ from: me.name, to: target.id, message: clip(to[2], 400), text: `to ${target.name}: ${clip(to[2], 300)}`, at: Date.now() });
        continue;
      }
    }
    notes.push({ from: me.name, text: clip(line, 300), at: Date.now() });
  }
  notes = notes.slice(-40);
}

// ---------- agents ----------
function newAgent(id) {
  return { id, sessionId: null, messages: [], task: '', last: '', status: 'idle', inbox: [], proc: null, buf: '', cur: null };
}

function describe(name, input) {
  input = input || {};
  const file = p => String(p || '').split(/[\\/]/).slice(-2).join('/');
  switch (name) {
    case 'Bash': case 'PowerShell': return 'Running: ' + clip(input.command, 90);
    case 'Read': return 'Reading ' + file(input.file_path);
    case 'Edit': case 'Write': case 'NotebookEdit': return 'Writing ' + file(input.file_path);
    case 'Grep': return 'Searching for ' + clip(input.pattern, 50);
    case 'Glob': return 'Finding files ' + clip(input.pattern, 50);
    case 'Agent': case 'Task': return 'Asking a helper: ' + clip(input.description, 60);
    case 'WebFetch': return 'Reading ' + clip(input.url, 70);
    case 'WebSearch': return 'Searching the web for ' + clip(input.query, 60);
    default: return name.replace(/^mcp__/, '').replace(/__/g, ': ').replace(/_/g, ' ');
  }
}

function start(a) {
  const m = model(a.id);
  const args = ['-p', '--model', m.model, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--dangerously-skip-permissions',
    '--settings', path.join(ROOT, 'settings.json'), '--append-system-prompt-file', path.join(ROOT, 'style.md')];
  if (a.sessionId) args.push('--resume', a.sessionId);
  const env = { ...process.env, Path: PATHVAR };
  if (m.kind === 'local') {
    Object.assign(env, { ANTHROPIC_BASE_URL: cfg.ollama, ANTHROPIC_AUTH_TOKEN: 'ollama', ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: m.model, ANTHROPIC_DEFAULT_SONNET_MODEL: m.model, ANTHROPIC_DEFAULT_OPUS_MODEL: m.model,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
  }
  const proc = spawn(CLAUDE, args, { cwd: cfg.workdir, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  a.proc = proc; a.buf = '';
  log('start', a.id, 'pid', proc.pid, a.sessionId ? 'resume' : 'new');
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => {
    a.buf += d;
    let i;
    while ((i = a.buf.indexOf('\n')) >= 0) {
      const line = a.buf.slice(0, i).trim(); a.buf = a.buf.slice(i + 1);
      if (line) { try { onEvent(a, JSON.parse(line)); } catch (e) { log('bad line', a.id, e.message); } }
    }
  });
  let err = '';
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', d => { err = (err + d).slice(-2000); });
  proc.on('error', e => { log('spawn error', a.id, e.message); fail(a, 'It could not start: ' + e.message); });
  proc.on('exit', code => {
    log('exit', a.id, code);
    if (a.proc === proc) a.proc = null;
    if (a.status === 'working' && !a.stopping) {
      const why = clip(err.split(/\r?\n/).filter(Boolean).pop() || '', 200);
      fail(a, 'It stopped before it finished.' + (why ? ' ' + why : '') + ' Send your message again to carry on.');
    }
    a.stopping = false;
  });
}

function fail(a, words) {
  a.status = 'idle'; a.cur = null;
  a.messages.push({ role: 'note', text: words, at: Date.now() });
  emit('agent', { agent: publicAgent(a) }); saveState();
}

// The transcript in the order things happened: what it wrote, each tool it ran, and what came back.
function addText(a, t) { const p = a.cur.parts, last = p[p.length - 1]; if (last && last.t === 'text' && !a.cur.fresh) last.v += t; else p.push({ t: 'text', v: t }); a.cur.fresh = false; }
function onEvent(a, ev) {
  if (ev.type === 'system' && ev.subtype === 'init') { a.sessionId = ev.session_id; saveState(); return; }
  if (!a.cur) return;
  if (ev.type === 'stream_event') {
    const e = ev.event || {};
    if (e.type === 'message_start') { if (a.cur.text && !a.cur.text.endsWith('\n\n')) a.cur.text += '\n\n'; a.cur.streamed = false; a.cur.fresh = true; }
    else if (e.type === 'content_block_start' && e.content_block && e.content_block.type === 'thinking') emit('step', { id: a.id, step: 'Thinking' });
    else if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'text_delta') {
      a.cur.text += e.delta.text; a.cur.streamed = true; addText(a, e.delta.text);
      emit('delta', { id: a.id, text: e.delta.text });
    }
    return;
  }
  if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
    if (ev.parent_tool_use_id) return;            // a helper's own chatter stays out of the thread
    for (const b of ev.message.content) {
      if (b.type === 'tool_use') { const s = describe(b.name, b.input); a.cur.steps.push(s); a.cur.parts.push({ t: 'tool', v: s }); emit('step', { id: a.id, step: s, count: a.cur.steps.length }); }
      else if (b.type === 'text' && !a.cur.streamed && b.text) { a.cur.text += b.text; addText(a, b.text); emit('delta', { id: a.id, text: b.text }); }
    }
    return;
  }
  if (ev.type === 'user' && ev.message && Array.isArray(ev.message.content)) {
    if (ev.parent_tool_use_id) return;
    for (const b of ev.message.content) {
      if (b.type !== 'tool_result') continue;
      const t = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map(c => c.text || '').join('\n') : '';
      const lines = t.split(/\r?\n/).filter(l => l.trim() && !/^Shell cwd was reset/.test(l));
      const v = lines.slice(0, 4).map(l => clip(l, 150)).join('\n') + (lines.length > 4 ? '\n… ' + (lines.length - 4) + ' more lines' : '');
      if (v) { const part = { t: 'res', v, bad: !!b.is_error }; a.cur.parts.push(part); a.cur.fresh = true; emit('res', { id: a.id, v, bad: part.bad }); }
    }
    return;
  }
  if (ev.type === 'result') {
    const text = (a.cur.text || ev.result || '').trim();
    a.cur.text = text; a.cur.done = true;
    if (ev.is_error) a.messages.push({ role: 'note', text: 'It ended with an error: ' + clip(ev.result || ev.subtype, 240), at: Date.now() });
    finishTurn(a, text);
    a.status = 'idle'; a.cur = null;
    emit('agent', { agent: publicAgent(a) }); emit('notes', { notes });
    saveState();
  }
}

async function send(a, text) {
  const m = model(a.id);
  if (m.kind === 'local') {
    // Only the chosen local model stays in memory.
    for (const name of Object.keys(ollama.live)) {
      if (name !== m.model) fetch(cfg.ollama + '/api/generate', { method: 'POST', body: JSON.stringify({ model: name, keep_alive: 0 }) }).catch(() => { });
    }
  }
  if (!a.proc) start(a);
  const board = boardFor(a);
  a.inbox = [];
  a.task = clip(text, 140);
  a.status = 'working';
  a.messages.push({ role: 'user', text, at: Date.now() });
  a.cur = { role: 'assistant', text: '', steps: [], parts: [], at: Date.now(), streamed: false };
  a.messages.push(a.cur);
  emit('agent', { agent: publicAgent(a) });
  a.proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: board + text } }) + '\n');
  saveState();
}

function stop(a) {
  if (a.proc) {
    a.stopping = true;
    try { execFile('taskkill', ['/PID', String(a.proc.pid), '/T', '/F'], { windowsHide: true }, () => { }); } catch { }
  }
  if (a.status === 'working') {
    if (a.cur) { a.cur.done = true; a.cur = null; }
    a.status = 'idle';
    a.messages.push({ role: 'note', text: 'You stopped it. It remembers the conversation.', at: Date.now() });
    emit('agent', { agent: publicAgent(a) }); saveState();
  }
}

// ---------- local models, memory, voice ----------
async function poll() {
  try {
    const sig = () => AbortSignal.timeout(1500);
    const ps = await (await fetch(cfg.ollama + '/api/ps', { signal: sig() })).json();
    const tags = await (await fetch(cfg.ollama + '/api/tags', { signal: sig() })).json();
    const live = {}, disk = {};
    for (const l of ps.models || []) live[l.name] = Math.round(l.size / 2 ** 30);
    for (const t of tags.models || []) disk[t.name] = Math.round(t.size / 2 ** 30);
    ollama = { up: true, live, disk };
  } catch { ollama = { up: false, live: {}, disk: {} }; }
  const handy = path.join(process.env.LOCALAPPDATA || '', 'Handy', 'handy.exe');
  voice.installed = fs.existsSync(handy);
  execFile('tasklist', ['/FI', 'IMAGENAME eq handy.exe', '/NH'], { windowsHide: true }, (e, out) => {
    voice.on = /handy\.exe/i.test(out || '');
    emit('status', { ollama, voice, pulls, memory: snapshot().memory });
  });
}

function pull(m) {
  if (pulls[m.id] !== undefined) return;
  pulls[m.id] = 0; emit('status', { ollama, voice, pulls, memory: snapshot().memory });
  const p = spawn(OLLAMA, ['pull', m.model], { env: { ...process.env, Path: PATHVAR }, windowsHide: true });
  const on = d => {
    const all = String(d).match(/(\d{1,3})%/g);
    if (all) { const pct = Number(all[all.length - 1].replace('%', '')); if (pct !== pulls[m.id]) { pulls[m.id] = pct; emit('status', { ollama, voice, pulls, memory: snapshot().memory }); } }
  };
  p.stdout.on('data', on); p.stderr.on('data', on);
  p.on('exit', code => { delete pulls[m.id]; log('pull', m.model, 'exit', code); poll(); });
}

// ---------- http ----------
// ---------- this account's weekly usage ----------
// Claude Code reports how much of the week's allowance is used with every answer. To read it, this asks the smallest
// model for one word, at most once every 20 minutes, and only while something on screen is showing the number.
let usage = { at: 0, week: null, busy: false };
function readUsage() {
  if (usage.busy || !CLAUDE) return; usage.busy = true;
  const env = { ...process.env, Path: PATHVAR }; for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_|AIDINAL_)/i.test(k)) delete env[k];
  const p = spawn(CLAUDE, ['-p', '--model', 'claude-haiku-5-5', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'], { cwd: os.tmpdir(), env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = ''; const kill = setTimeout(() => { try { p.kill(); } catch { } }, 60000);
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', d => { buf += d; });
  p.on('error', () => { usage.busy = false; clearTimeout(kill); });
  p.on('exit', () => {
    clearTimeout(kill); usage.busy = false; usage.at = Date.now();
    for (const line of buf.split('\n')) { if (!line.includes('"rate_limit_event"')) continue; try { const w = JSON.parse(line).rate_limit_info.unifiedWindows.seven_day; if (w && typeof w.utilization === 'number') usage.week = { used: w.utilization, resets: w.resetsAt * 1000 }; } catch { } }
    emit('usage', { usage: { at: usage.at, week: usage.week } });
  });
  p.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content: 'Reply with only: ok' } }) + '\n');
}

// ---------- tidy up dictated words ----------
// First a plain word list (box/words.json: what was heard -> what was meant). Then, only if the small tidy-up model
// is on this computer, it fixes obvious mishearings. It has five seconds and may not change the length much; if it
// fails either test, the words go through as heard.
async function tidy(text) {
  let out = String(text || '').trim(); if (!out) return out;
  let words = {}; try { words = JSON.parse(fs.readFileSync(path.join(ROOT, 'box', 'words.json'), 'utf8')); } catch { }
  for (const [heard, meant] of Object.entries(words)) out = out.replace(new RegExp('\\b' + heard.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi'), meant);
  const cleaner = cfg.cleaner; if (!cleaner || ollama.disk[cleaner] === undefined || out.split(/\s+/).length < 6) return out;
  try {
    const names = [...new Set(Object.values(words))].join(', ');
    const r = await (await fetch(cfg.ollama + '/api/generate', { method: 'POST', signal: AbortSignal.timeout(5000), body: JSON.stringify({ model: cleaner, stream: false, think: false, keep_alive: '60m', options: { temperature: 0, num_predict: 400 },
      prompt: 'This is a spoken instruction to a coding assistant, written down by a speech-to-text program. Fix only words that were clearly misheard, and add punctuation. Keep every idea, the order and the tone. Do not answer it, shorten it, explain it or add anything.' + (names ? ' Names that may appear: ' + names + '.' : '') + ' Return only the corrected text.\n\n' + out }) })).json();
    const fixed = String(r.response || '').trim().replace(/^["\u201c]|["\u201d]$/g, '');
    if (fixed && fixed.length > out.length * 0.7 && fixed.length < out.length * 1.3) return fixed;
  } catch { }
  return out;
}

function body(req) {
  return new Promise((resolve, reject) => {
    let b = ''; req.on('data', d => { b += d; if (b.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
  });
}
function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const host = req.headers.host || '';
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) { res.writeHead(403); return res.end(); }

  if (req.method === 'GET' && url.pathname === '/') {
    const html = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8').replace('__TOKEN__', TOKEN);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(html);
  }
  if (req.method === 'GET' && url.pathname === '/orbs') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    return res.end(fs.readFileSync(path.join(ROOT, 'orb-terminal-mock.html'), 'utf8').replace('__ORB_TOKEN__', TOKEN).replace('<style>', '<link rel="icon" href="/icon.svg"><style>'));
  }
  if (req.method === 'GET' && url.pathname === '/orb') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(path.join(ROOT, 'orb.html'), 'utf8').replace('__TOKEN__', TOKEN));
  }
  if (req.method === 'GET' && url.pathname === '/hub' && global.aidinalHub) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(global.aidinalHub.page().replace('__TOKEN__', TOKEN));
  }
  // The terminal screen's own files, served from this folder only.
  const X = { '/x/xterm.js': ['node_modules/@xterm/xterm/lib/xterm.js', 'text/javascript'], '/x/xterm.css': ['node_modules/@xterm/xterm/css/xterm.css', 'text/css'], '/x/fit.js': ['node_modules/@xterm/addon-fit/lib/addon-fit.js', 'text/javascript'],
    '/x/water.js': ['lib/water.js', 'text/javascript'], '/x/water-loop.js': ['lib/water-loop.js', 'text/javascript'] };   // the water, until P10's /x route serves every page-safe module
  if (req.method === 'GET' && X[url.pathname]) { res.writeHead(200, { 'content-type': X[url.pathname][1] + '; charset=utf-8', 'cache-control': 'no-store' }); return res.end(fs.readFileSync(path.join(ROOT, X[url.pathname][0]))); }
  if (req.method === 'GET' && url.pathname === '/build') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(BUILD); }
  if (req.method === 'GET' && url.pathname === '/icon.svg') {
    res.writeHead(200, { 'content-type': 'image/svg+xml' });
    return res.end(fs.readFileSync(path.join(ROOT, 'icon.svg')));
  }
  if (!url.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }

  const tok = req.headers['x-aidinal'] || url.searchParams.get('t');
  if (tok !== TOKEN) return json(res, 403, { error: 'no' });
  const origin = req.headers.origin;
  if (origin && origin !== `http://127.0.0.1:${PORT}` && origin !== `http://localhost:${PORT}`) return json(res, 403, { error: 'no' });

  try {
    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, snapshot());
    if (req.method === 'GET' && url.pathname === '/api/usage') { if (Date.now() - usage.at > 20 * 60 * 1000) readUsage(); return json(res, 200, { at: usage.at, week: usage.week }); }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 1500\n\n'); clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method !== 'POST') return json(res, 405, {});
    const b = await body(req);
    const m = model(b.id);
    // The Updates orb steering the other orbs (hubctl.js).
    if (url.pathname.startsWith('/api/hub/') && global.aidinalHub) { const r = global.aidinalHub.act(decodeURIComponent(url.pathname.slice(9)), b); return json(res, r.error ? 400 : 200, r); }
    if (url.pathname === '/api/orb-transcribe') {
      const audio = Buffer.from(String(b.pcm || ''), 'base64');
      if (!audio.length || audio.length % 2 || audio.length > 1440000) return json(res, 400, { error: 'Record up to 45 seconds at a time.' });
      const header = Buffer.alloc(44);
      header.write('RIFF'); header.writeUInt32LE(audio.length + 36, 4); header.write('WAVEfmt ', 8);
      header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
      header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32);
      header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(audio.length, 40);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-voice-'));
      try {
        const wav = path.join(dir, 'hold.wav');
        fs.writeFileSync(wav, Buffer.concat([header, audio]));
        const handy = path.join(process.env.LOCALAPPDATA || '', 'Handy', 'handy.exe');
        const output = await new Promise((resolve, reject) => execFile(handy, ['--transcribe-file', wav, '--json'], { windowsHide: true, timeout: 120000 }, (err, out) => err ? reject(err) : resolve(out)));
        const result = JSON.parse(output);
        if (typeof result.text !== 'string') throw Error('No transcription returned');
        return json(res, 200, { text: await tidy(result.text) });
      } catch { return json(res, 503, { error: 'Local dictation is unavailable. Check the installed Handy model or type your message.' }); }
      finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    if (url.pathname === '/api/send') {
      if (!m) return json(res, 400, { error: 'Unknown model.' });
      const text = String(b.text || '').trim();
      if (!text) return json(res, 400, { error: 'Nothing to send.' });
      if (!CLAUDE) return json(res, 500, { error: 'Claude Code was not found on this computer.' });
      if (m.kind === 'local' && !ollama.up) return json(res, 409, { error: 'Local models are off. Start Ollama, then send again.' });
      if (m.kind === 'local' && ollama.disk[m.model] === undefined) return json(res, 409, { error: 'This model is not downloaded yet.' });
      if (!agents.has(m.id)) agents.set(m.id, newAgent(m.id));
      const a = agents.get(m.id);
      if (a.status === 'working') return json(res, 409, { error: 'It is still working. Stop it first, or wait.' });
      await send(a, text);
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/stop') { const a = agents.get(b.id); if (a) stop(a); return json(res, 200, { ok: true }); }
    if (url.pathname === '/api/clear') {
      const a = agents.get(b.id);
      if (a) { stop(a); agents.delete(b.id); emit('cleared', { id: b.id }); saveState(); }
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/pull') { if (!m || m.kind !== 'local') return json(res, 400, {}); pull(m); return json(res, 200, { ok: true }); }
    if (url.pathname === '/api/voice') {
      const handy = path.join(process.env.LOCALAPPDATA || '', 'Handy', 'handy.exe');
      if (fs.existsSync(handy)) spawn(handy, [], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(poll, 1500);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, {});
  } catch (e) { log('http error', e.message); return json(res, 500, { error: 'Something went wrong: ' + e.message }); }
});

function shutdown() {
  for (const a of agents.values()) if (a.proc) { try { execFileSync('taskkill', ['/PID', String(a.proc.pid), '/T', '/F'], { windowsHide: true }); } catch { } }
  try {
    const out = { notes: notes.slice(-40), agents: {} };
    for (const a of agents.values()) out.agents[a.id] = { sessionId: a.sessionId, messages: a.messages.slice(-200), task: a.task, last: a.last, inbox: a.inbox };
    fs.writeFileSync(STATE_FILE, JSON.stringify(out));
  } catch { }
  process.exit(0);
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);

function openWindow(only) {
  const edges = [path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')];
  const edge = edges.find(e => fs.existsSync(e));
  if (!edge) { log('no edge'); return; }
  const profile = path.join(process.env.LOCALAPPDATA || ROOT, 'Aidinal', 'window');
  fs.mkdirSync(profile, { recursive: true });
  const w = spawn(edge, [`--app=http://127.0.0.1:${PORT}/`, `--user-data-dir=${profile}`, '--window-size=1320,860',
    '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--disable-features=msEdgeSidebarV2,Translate'], { stdio: 'ignore' });
  // A second guard: if the screen has been gone for 45 seconds, stop too.
  let seen = false, gone = 0;
  setInterval(() => {
    if (clients.size) { seen = true; gone = 0; return; }
    if (seen && ++gone >= 9) { log('screen gone'); shutdown(); }
  }, 5000);
  if (only) { w.unref(); return; }
  // The window and the app are one thing: when the window closes, everything stops.
  w.on('exit', () => { log('window closed'); shutdown(); });
}

server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    // Something holds this port. If it is this same build of Aidinal, show its window. If not, take the next port.
    const busy = PORT;
    fetch(`http://127.0.0.1:${busy}/build`, { signal: AbortSignal.timeout(1500) }).then(r => r.text()).catch(() => '').then(text => {
      if (text === BUILD) { log('already running on', busy); if (!NO_WINDOW) openWindow(true); setTimeout(() => process.exit(0), 1500); return; }
      if (PORT - FIRST_PORT >= 12) { log('no free port'); process.exit(1); }
      PORT = busy + 1; log('port', busy, 'is taken by something else, trying', PORT);
      server.listen(PORT, '127.0.0.1');
    });
    return;
  }
  log('server error', e.message); process.exit(1);
});
loadState();
server.on('listening', () => {
  log('listening', PORT, 'claude', CLAUDE);
  poll(); setInterval(poll, 5000);
  if (!NO_WINDOW) openWindow();
});
server.listen(PORT, '127.0.0.1');
