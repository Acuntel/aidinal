// The Updates orb: one big orb in the middle of the screen with a line out to every worker orb. It shows, in plain
// English, what each orb is doing, turns orange when one needs its person, and is the orchestrator they talk to.
// It runs inside the desktop shell (main.js), which shares its context (ctx) and its orbs with it.
'use strict';
const { BrowserWindow, ipcMain, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');
const launch = require('./lib/launch');
const windows = require('./lib/windows');

const TERM_COLS = 53, TERM_ROWS = 18;                                // the grid an orb's Claude Code starts with before its page opens

// The main orb file moved from the app folder to userData; the old one is copied over once.
function keepFile(S) {
  if (process.env.AIDINAL_HUB_KEEP) return process.env.AIDINAL_HUB_KEEP;
  const file = path.join(S.dataDir, 'hub.json'), old = path.join(S.ROOT, 'hub.json');
  if (!fs.existsSync(file) && fs.existsSync(old)) {
    try { fs.mkdirSync(S.dataDir, { recursive: true }); fs.copyFileSync(old, file, fs.constants.COPYFILE_EXCL); }
    catch (e) { S.notice(`The main orb could not copy its earlier conversation into Aidinal's data folder (${e.code || e.message}), so it starts fresh.`); }
  }
  return file;
}

module.exports = function startHub(S) {
  const { ROOT, cfg, orbs, SMOKE } = S;
  const BOARD = S.board.file;
  const KEEP = keepFile(S);                                          // the hub's own conversation and its last messages
  const SLOTS = path.join(os.homedir(), '.claude-accounts');        // accounts.ps1 keeps one Claude Code profile per sign-in here
  const MODEL = (cfg.hub && cfg.hub.model) || 'claude-fable-5-2';
  let win = null, feed = [], session = '', busy = false, n = 0;
  const mem = {};                                                    // orb key -> megabytes its Claude Code is using
  const accounts = [{ label: 'Main', dir: '', signed: true, week: null, at: 0 }];
  for (let i = 1; i <= 5; i++) accounts.push({ label: String(i), dir: path.join(SLOTS, 'account-' + i), signed: false, week: null, at: 0 });
  try { const s = JSON.parse(fs.readFileSync(KEEP, 'utf8')); session = s.session || ''; feed = (s.feed || []).filter(m => m.kind !== 'needs').slice(-12); } catch { }
  const keep = () => { try { fs.writeFileSync(KEEP, JSON.stringify({ session, feed: feed.filter(m => m.kind !== 'needs').slice(-12) })); } catch { } };
  const clip = (s, len) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > len ? s.slice(0, len - 1) + '…' : s; };
  const readBoard = () => { try { const b = JSON.parse(fs.readFileSync(BOARD, 'utf8')); return { orbs: b.orbs || {} }; } catch { return { orbs: {} }; } };
  // The same clean environment orbs get: nothing inherited from another Claude Code session or from Aidinal itself.
  const cleanEnv = extra => launch.buildEnv({ base: process.env, tools: S.tools, keepAnthropicEnv: S.config.orb.keepAnthropicEnv === true, extra });
  const owner = () => S.config.person.name || 'the person';
  // Starting a program can throw at once (Node refuses some files outright); that becomes one sentence, never a crash.
  const whyNot = e => (e && e.code) || String((e && e.message) || e).replace(/[.\s]+$/, '');
  const probeFailed = e => S.notice(`Aidinal could not start Claude Code to check the accounts (${whyNot(e)}).`);

  // ---------- what every orb is doing, in words ----------
  function look() {
    const b = readBoard(), hb = win && !win.isDestroyed() ? win.getBounds() : { x: 0, y: 0 };
    return [...orbs.values()].map(r => {
      const o = b.orbs[r.key] || {}, m = cfg.models.find(x => x.id === r.id) || {}, wb = r.win.getBounds();
      let state = (r.stateSeen || '').split(' ')[0] || 'idle'; if (!r.term && state === 'working') state = 'idle';
      const needs = (state === 'done' || state === 'waiting') && r.ack !== r.stateSeen;
      const first = String(r.name || '').split(' · ')[0], topic = first && first !== m.name ? first : '';
      const line = state === 'working' ? 'Working on: ' + clip(o.task, 64) : state === 'waiting' ? 'Waiting on you' : o.last ? clip(o.last, 76) : r.term ? 'Idle' : 'Not started';
      return { key: r.key, name: r.boardName, label: topic || r.boardName, model: m.name || r.id, color: m.color || '#9fe0b8', state, needs, line, task: o.task || '', last: o.last || '',
        mock: o.mock && fs.existsSync(o.mock) ? o.mock : '', mb: mem[r.key] || 0, shown: !r.win.isMinimized() && r.win.isVisible(),
        x: wb.x + wb.width / 2 - hb.x, y: wb.y + wb.height / 2 - 15 - hb.y };
    });
  }
  function tick() {
    const list = look();
    for (const o of list) {
      const r = orbs.get(o.key), had = feed.some(m => m.kind === 'needs' && m.key === o.key);
      if (o.needs && !had && r.told !== r.stateSeen) { r.told = r.stateSeen; feed.push({ id: ++n, kind: 'needs', key: o.key, text: o.label + (o.state === 'waiting' ? ' needs you.' : ' is done.'), mock: o.mock, at: Date.now() }); }
      if (!o.needs && had) feed = feed.filter(m => !(m.kind === 'needs' && m.key === o.key));
    }
    feed = feed.filter(m => m.kind !== 'needs' || orbs.has(m.key)).slice(-30);
    if (win && !win.isDestroyed()) win.webContents.send('hub-data', { orbs: list, feed, busy, ram: { free: os.freemem(), total: os.totalmem() },
      accounts: accounts.filter(a => a.signed).map(a => ({ label: a.label, week: a.week })), empty: accounts.filter(a => !a.signed).length });
  }

  // ---------- memory: how much each orb's Claude Code and everything it started is using ----------
  function readMemory() {
    execFile('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.WorkingSetSize)" }'], { windowsHide: true, maxBuffer: 8e6, timeout: 20000 }, (err, out) => {
      if (err) return; const kids = {}, size = {};
      for (const l of String(out).split(/\r?\n/)) { const [p, pp, ws] = l.trim().split(' ').map(Number); if (!p) continue; size[p] = ws || 0; (kids[pp] = kids[pp] || []).push(p); }
      for (const r of orbs.values()) { if (!r.term) { delete mem[r.key]; continue; } let sum = 0; const todo = [r.term.pid], seen = new Set(); while (todo.length) { const p = todo.pop(); if (seen.has(p)) continue; seen.add(p); sum += size[p] || 0; for (const k of kids[p] || []) todo.push(k); } mem[r.key] = Math.round(sum / 1048576); }
    });
  }

  // ---------- the accounts: which are signed in, and how much of each one's week is used ----------
  // Claude Code reports the week's use with every answer, so this asks the smallest model for one word per account.
  function readWeek(a) {
    if (!S.tools.claude || a.busy) return; a.busy = true;
    let p;
    try { p = spawn(S.tools.claude, ['-p', '--model', 'claude-haiku-5-5', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'], { cwd: os.tmpdir(), env: cleanEnv(a.dir ? { CLAUDE_CONFIG_DIR: a.dir } : {}), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); }
    catch (e) { a.busy = false; probeFailed(e); return; }
    let buf = ''; const kill = setTimeout(() => { try { p.kill(); } catch { } }, 60000);
    p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { buf += d; });
    p.on('error', () => { a.busy = false; clearTimeout(kill); });
    p.on('exit', () => { clearTimeout(kill); a.busy = false; a.at = Date.now();
      for (const line of buf.split('\n')) { if (!line.includes('"rate_limit_event"')) continue; try { const w = JSON.parse(line).rate_limit_info.unifiedWindows.seven_day; if (w && typeof w.utilization === 'number') a.week = { used: w.utilization, resets: w.resetsAt * 1000 }; } catch { } } });
    p.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content: 'Reply with only: ok' } }) + '\n');
  }
  function readAccounts() {
    for (const a of accounts) {
      if (!a.dir) { if (Date.now() - a.at > 20 * 60 * 1000) readWeek(a); continue; }
      if (!fs.existsSync(a.dir) || !S.tools.claude) { a.signed = false; continue; }
      try {
        execFile(S.tools.claude, ['auth', 'status'], { env: cleanEnv({ CLAUDE_CONFIG_DIR: a.dir }), windowsHide: true, timeout: 20000 }, (err, out) => {
          try { a.signed = !!JSON.parse(out).loggedIn; } catch { a.signed = false; }
          if (a.signed && Date.now() - a.at > 20 * 60 * 1000) readWeek(a);
        });
      } catch (e) { a.signed = false; probeFailed(e); }
    }
  }

  // ---------- the hub's own mind: Claude Code, asked one message at a time, answering in plain English ----------
  function brief() {
    const list = look(), out = [];
    for (const o of list) out.push(`- ${o.name}${o.label !== o.name ? ' ("' + o.label + '")' : ''}, ${o.model}: ${o.state === 'working' ? 'working now' : o.state === 'waiting' ? 'waiting on ' + owner() : o.state === 'done' ? 'finished its turn' : 'idle'}` +
      (o.task ? `. Asked: "${clip(o.task, 160)}"` : '') + (o.last ? `. Last result: ${clip(o.last, 300)}` : '') + (o.mock ? `. Last mock: ${o.mock}` : '') + (o.mb ? `. Memory: ${o.mb} MB` : ''));
    if (!list.length) out.push('No worker orbs are open.');
    out.push(`Computer memory: ${Math.round((os.totalmem() - os.freemem()) / 2 ** 30)} of ${Math.round(os.totalmem() / 2 ** 30)} GB in use.`);
    for (const a of accounts) if (a.signed) out.push(`Claude account ${a.label}: ` + (a.week ? Math.round(a.week.used * 100) + '% of this week used, resets ' + new Date(a.week.resets).toString().slice(0, 21) : 'weekly use not read yet'));
    return '<orbs>\n' + out.join('\n') + '\n</orbs>\n\n';
  }
  function buttons(text) {
    const found = []; for (const m of String(text).matchAll(/(?:[A-Za-z]:[\\/][^\s"'`<>)]+\.(?:html?|png|pdf))|(?:https?:\/\/[^\s"'`<>)]+)/g)) { const t = m[0].replace(/[.,;]+$/, ''); if (!found.includes(t) && (/^https?:/.test(t) || fs.existsSync(t))) found.push(t); }
    return found.slice(0, 4);
  }
  function ask(text, fresh) {
    text = String(text || '').trim(); if (!text) return Promise.resolve(''); if (busy) return Promise.resolve('');
    // The main orb is held to the same start gate as orbs, checked again for each message, and is refused with the
    // same one sentence.
    const resumed = !!session && !fresh;
    const spec = S.gate.recheck() ? launch.mainOrbSpec({ model: MODEL, config: S.config, tools: S.tools, workdir: S.workdir, smoke: SMOKE, resume: resumed ? session : '',
      files: { settings: S.generated.settings, rules: S.generated.hubRules, data: S.dataDir },
      extraEnv: { AIDINAL_HUB: '1', AIDINAL_PORT: process.env.AIDINAL_PORT || '', AIDINAL_TOKEN: process.env.AIDINAL_TOKEN || '' } }) : { error: S.gate.refusal() };
    if (spec.error) { feed.push({ id: ++n, kind: 'hub', text: spec.error, at: Date.now() }); tick(); return Promise.resolve(''); }
    busy = true; if (!fresh) feed.push({ id: ++n, kind: 'you', text: clip(text, 400), at: Date.now() }); tick();
    return new Promise(resolve => {
      let p;
      try { p = spawn(spec.file, spec.args, { cwd: spec.cwd, env: spec.env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); }
      catch (e) { busy = false; feed.push({ id: ++n, kind: 'hub', text: `I could not start Claude Code (${whyNot(e)}).`, at: Date.now() }); tick(); return resolve(''); }
      let buf = ''; const kill = setTimeout(() => { try { p.kill(); } catch { } }, 15 * 60 * 1000);
      p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { buf += d; });
      p.on('error', e => { clearTimeout(kill); busy = false; feed.push({ id: ++n, kind: 'hub', text: 'I could not start: ' + e.message, at: Date.now() }); tick(); resolve(''); });
      p.on('exit', () => {
        clearTimeout(kill); let j = null; try { j = JSON.parse(buf.trim().split('\n').pop()); } catch { }
        if ((!j || j.is_error) && resumed) { busy = false; session = ''; return resolve(ask(text, true)); }   // the old conversation is gone: start a new one
        busy = false; const say = j && typeof j.result === 'string' && j.result.trim() ? j.result.trim() : 'I did not get an answer. Ask me again.';
        if (j && j.session_id) session = j.session_id;
        feed.push({ id: ++n, kind: 'hub', text: say, links: buttons(say), at: Date.now() }); keep(); tick(); resolve(say);
      });
      p.stdin.end(brief() + text);
    });
  }

  // ---------- the hub's hands: what hubctl.js asks for ----------
  const find = name => { const want = String(name || '').trim().toLowerCase(); if (!want) return null; const list = look();
    const hit = list.find(o => o.key.toLowerCase() === want || o.name.toLowerCase() === want || o.label.toLowerCase() === want) || list.find(o => o.name.toLowerCase().startsWith(want) || o.label.toLowerCase().includes(want));
    return hit ? orbs.get(hit.key) : null; };
  // Words for an orb are typed, with Enter, once its Claude Code has started its session (ctx.typeWhenReady), never
  // after a guessed wait. An orb whose Claude Code could not start is given nothing, and the answer says why:
  // ensureStarted gives '' once Claude Code runs, else the sentence its start was refused with.
  const ensureStarted = r => {
    if (r.term) return '';
    const refused = S.startTerm(r, TERM_COLS, TERM_ROWS);
    return r.term ? '' : (typeof refused === 'string' ? refused : '');
  };
  const notStarted = (r, refused, words) => ({ error: `${r.boardName} could not start Claude Code${words ? ', so nothing was sent' : ''}.${refused ? ' ' + refused : ''}` });
  function act(cmd, b) {
    const a = String(b.a || ''), words = String(b.b || '').trim();
    if (cmd === 'list') return { say: brief() };
    if (cmd === 'open') {
      if (!cfg.models.some(m => m.id === a)) return { error: 'There is no model called ' + a + '. Ids: ' + cfg.models.map(m => m.id).join(', ') };
      const r = S.openOrb(a, { quiet: true });
      const refused = ensureStarted(r);
      if (!r.term) return notStarted(r, refused, words);
      if (words) S.typeWhenReady(r, words, { enter: true });
      return { say: 'Started ' + r.boardName + (words ? ' and gave it the job.' : '.') };
    }
    const r = find(a); if (!r) return { error: 'No orb is called ' + a + '. Run list to see the names.' };
    if (cmd === 'tell') {
      if (!words) return { error: 'Say what to tell it.' };
      const refused = ensureStarted(r);
      if (!r.term) return notStarted(r, refused, words);
      S.typeWhenReady(r, words, { enter: true });
      return { say: 'Sent to ' + r.boardName + '.' };
    }
    if (cmd === 'stop') { if (r.term) r.term.write('\x1b'); return { say: 'Stopped ' + r.boardName + '.' }; }
    if (cmd === 'close') { const name = r.boardName; r.win.close(); return { say: 'Closed ' + name + '.' }; }
    if (cmd === 'mock') { const f = S.openMock(r); return f ? { say: 'Opened ' + f } : { error: r.boardName + ' has not made a mock yet.' }; }
    return { error: 'I do not know how to ' + cmd + '.' };
  }

  // ---------- the window: as large as the screen and see-through. Only the orb in its middle takes clicks ----------
  // The window comes from the factory (lib/windows.js), made with the Electron this file was loaded with.
  function show() {
    if (win && !win.isDestroyed()) { if (!SMOKE) { win.show(); win.focus(); } return win; }
    const wa = screen.getPrimaryDisplay().workArea;
    win = windows.makeWindow({ kind: 'hub', smoke: SMOKE, electron: { BrowserWindow }, opts: { x: wa.x, y: wa.y, width: wa.width, height: wa.height, frame: false, transparent: true,
      backgroundColor: '#00000000', hasShadow: false, resizable: false, maximizable: false, fullscreenable: false, title: 'Updates · Aidinal', icon: S.icon(), webPreferences: S.prefs } });
    win.setIgnoreMouseEvents(true, { forward: true });
    Promise.resolve(win.loadURL(S.url('/hub'))).catch(e => { if (!/ERR_ABORTED/.test(String(e && e.message))) S.notice(`The Updates orb could not load its page (${whyNot(e)}).`); });
    win.once('ready-to-show', () => { if (!SMOKE) win.showInactive(); });
    win.on('closed', () => { win = null; });
    return win;
  }
  const mine = e => win && !win.isDestroyed() && BrowserWindow.fromWebContents(e.sender) === win;
  // What the hub page shows, for the hub window only: every orb in words, the messages, and whether it is busy.
  if (S.doors && typeof S.doors.handle === 'function') S.doors.handle('hub.state', ['hub'], () => ({ orbs: look(), feed, busy }));
  ipcMain.on('hub-through', (e, on) => { if (mine(e)) win.setIgnoreMouseEvents(!!on, { forward: true }); });
  ipcMain.on('hub-ask', (e, text) => { if (mine(e)) ask(text); });
  ipcMain.on('hub-hide', e => { if (mine(e)) win.hide(); });
  ipcMain.on('hub-go', (e, key) => {
    const r = orbs.get(String(key)); if (!mine(e) || !r) return;
    if (!SMOKE) { if (r.win.isMinimized()) r.win.restore(); r.win.show(); r.win.focus(); }
    r.win.webContents.send('orb-open'); r.ack = r.stateSeen;
  });
  ipcMain.on('hub-mock', (e, key) => { const r = orbs.get(String(key)); if (mine(e) && r) { S.openMock(r); r.ack = r.stateSeen; } });
  ipcMain.on('hub-link', (e, link) => { if (!mine(e)) return; link = String(link); if (!feed.some(m => (m.links || []).includes(link))) return; if (/^https?:\/\//.test(link)) shell.openExternal(link); else shell.openPath(link); });

  setInterval(tick, 600);
  setInterval(readMemory, 30000); setTimeout(readMemory, 4000);
  if (!SMOKE) { setInterval(readAccounts, 5 * 60 * 1000); setTimeout(readAccounts, 6000); }
  return { show, ask, act, look, window: () => win, page: () => fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8') };
};
