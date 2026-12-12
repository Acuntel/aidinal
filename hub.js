// The main orb (the Updates orb). It holds two things: the Needs you list and the chat with it. Its window is the size
// of the orb, from the window factory: a square by default, a rectangle once a corner of its glass is dragged, and only
// the glass (and its corner grips) takes clicks. It runs Claude Code one message at a time
// (claude -p, streamed), on its own account, and a message sent while its turn runs waits and goes when the turn ends.
// It runs inside the desktop shell (main.js), which shares its context (ctx) and its orbs with it, and it gives ctx.hub
// (formats.md "Main orb chat"). Parts start after it, so every ctx member a part adds is looked up when it is used.
'use strict';
const { BrowserWindow, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const launch = require('./lib/launch');
const windows = require('./lib/windows');
const hubChat = require('./lib/hub-chat');
const usageLib = require('./lib/usage');
const needsLib = require('./lib/needs');
const suggest = require('./lib/suggest');
const settingsModel = require('./lib/settings-model');
const resize = require('./lib/resize');
const identity = require('./lib/orb-identity');
const computerTools = require('./lib/computer-tools');
const { isFullSentence, plain } = require('./lib/copy');

const TERM_COLS = 53, TERM_ROWS = 18;      // the grid an orb's Claude Code starts with before its page opens
const SIDE = 580;                          // the window's side by default, a square; hub.html draws the glass inside it
const ROOM = 34;                           // px between the window's edge and the glass, for its water and rim (hub.html MARGIN)
const EDGE = SIDE / 4;                     // the orb's middle stays at least this far inside the screen
// The window round the main orb's smallest glass (lib/resize.js LIMITS.hub).
const MIN = Object.freeze({ w: resize.LIMITS.hub.min.w + 2 * ROOM, h: resize.LIMITS.hub.min.h + 2 * ROOM });
const WINDOW = Object.freeze({ side: SIDE, room: ROOM, min: MIN });
const CORNERS = Object.freeze(['nw', 'ne', 'sw', 'se']);
const MOVE_MAX = 4000;
const DRAG_MAX = 16384;                    // px a corner may be dragged since its press
const CHAT_SHOWN = 40;
const NEEDS_SHOWN = 60;
const MODEL = 'claude-fable-5-2';
const LABEL_MAX = 30;
const DOING_MAX = 160;
const NOTE_TYPES = Object.freeze(['user', 'feedback', 'project', 'reference']);
const COMMAND = /^[a-z][a-z-]{0,30}$/;
const SPACE = /^[a-z0-9-]{1,40}$/;
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEWS = Object.freeze(['everyone', 'mine']);
const DRIVING = new RegExp(computerTools.TOOL_PATTERN);   // a tool call that drives the screen (computer use)
const COMPUTER_KEY = 'hub';                               // the main orb's key in computer use (parts/82-computer.js HUB_KEY)
const BRIEF = Object.freeze({ owner: 300, orbs: 1100, peers: 600, usage: 200 });
const SAY = Object.freeze({
  noAnswer: 'I did not get an answer. Ask me again.',
  signIn: 'Claude Code needs a new sign-in on the main orb\'s account. Sign in once in an orb on that account, then ask me again.',
  tooLong: 'I stopped my turn after 15 minutes. Ask me again.',
  gate: 'The main orb cannot start Claude Code right now.',
  link: 'The main orb opens only the links in its own answers.',
  noNeeds: 'The Needs you list is not running.',
  noMail: 'The workspace part is not running, so notes cannot be written.',
  notSaved: 'Covort cannot save settings here.',
  numbers: 'A move needs two numbers.',
  corner: 'A resize starts at one of the four corners: nw, ne, sw or se.',
  drag: 'A corner drag needs two numbers.',
  square: 'Keeping it square is either true or false.',
  sentence: 'Write one full sentence of at most 140 characters, such as: Sonnet needs your eyes on the login page.',
  hidden: 'The words hold a control or hidden character, so nothing was sent.',
  command: 'Words that start with an exclamation mark or a slash run as a command in Claude Code, so nothing was sent.',
  stopping: 'Stopping the main orb.',
  stopped: 'You pressed Stop, so I stopped. Nothing more happens on the screen until you ask me again.',
  notBusy: 'The main orb is not working on anything, so there was nothing to stop.',
});
const MAIN_ACCOUNT = Object.freeze({ id: '', label: 'Main', slot: '' });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && (e.code || e.message)) || e).replace(/[.\s]+$/, '');
const sentenceOf = e => { const t = String((e && e.message) || e).trim(); return /[.?]$/.test(t) ? t : `${t}.`; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clipLabel = s => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 3).trimEnd()}...` : s);
const titleOf = id => id.split('-').map(w => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
const callSafe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

// The main orb file moved from the app folder to userData; the old one is copied over once.
function keepFile(S) {
  if (process.env.AIDINAL_HUB_KEEP) return process.env.AIDINAL_HUB_KEEP;
  const file = path.join(S.dataDir, 'hub.json'), old = path.join(S.ROOT, 'hub.json');
  if (!fs.existsSync(file) && fs.existsSync(old)) {
    try { fs.mkdirSync(S.dataDir, { recursive: true }); fs.copyFileSync(old, file, fs.constants.COPYFILE_EXCL); }
    catch (e) { tellOnce(S, `The main orb could not copy its earlier conversation into Covort's data folder (${why(e)}), so it starts fresh.`); }
  }
  return file;
}
function tellOnce(S, line) { if (typeof S.notice === 'function') S.notice(line); }

module.exports = function startHub(S) {
  const { ROOT, cfg, orbs, SMOKE } = S;
  const models = () => (isObj(cfg) && Array.isArray(cfg.models) ? cfg.models : []);
  const modelFull = (isObj(cfg) && isObj(cfg.hub) && str(cfg.hub.model)) || MODEL;
  const own = models().find(m => m.model === modelFull) || { id: 'fable', name: 'Fable' };
  const chat = hubChat.createChat({ file: keepFile(S), onProblem: line => tellOnce(S, line) });
  if (chat.problem) tellOnce(S, chat.problem);
  // paused is null until a saved usage-limit line was looked for; turn is the running turn's message, its space and
  // account; written is the space each waiting or running message was written in (memory only).
  const hub = { win: null, busy: false, child: null, ready: false, paused: null, turn: null, quitting: false, written: {}, usage: { at: 0, windows: [] },
    briefs: [], commands: {}, told: false, needsHeard: false, size: null, resizing: null, driving: false, stopping: null };

  // ---------- what the shell knows now ----------
  const config = () => (isObj(S.config) ? S.config : {});
  const person = () => (isObj(config().person) ? config().person : {});
  const owner = () => str(person().name) || 'the person';
  const modelOf = id => models().find(m => m.id === id) || { id, name: id };
  const needsNow = () => (isObj(S.needs) && typeof S.needs.act === 'function' && typeof S.needs.list === 'function' ? S.needs : null);
  const accountsNow = () => (isObj(S.accounts) && typeof S.accounts.list === 'function' ? S.accounts : null);
  const boardOrbs = () => callSafe(() => { const b = S.board.read(); return isObj(b) && isObj(b.orbs) ? b.orbs : {}; }, {});
  const problem = line => { if (Array.isArray(S.problems) && !S.problems.includes(line)) S.problems.push(line); };

  // ---------- the orbs on this computer, in words ----------
  function stateOf(r) {
    const word = str(r.stateSeen).split(' ')[0];
    const state = ['working', 'waiting', 'done', 'idle'].includes(word) ? word : 'idle';
    if (!r.term && state === 'working') return 'idle';
    return !r.term && !word ? 'off' : state;
  }
  // An orb's own glass colour (lib/orb-identity.js), or its model's when it has none.
  const glassOf = r => identity.cleanColor(r.color) || str(modelOf(r.id).color);
  function look() {
    const board = boardOrbs();
    return [...orbs.values()].map(r => {
      const o = isObj(board[r.key]) ? board[r.key] : {}, m = modelOf(r.id), topic = str(r.name).split(' · ')[0];
      const name = str(o.name) || (topic && topic !== m.name ? topic : '') || str(r.boardName) || m.name;
      const mock = str(o.mock) && fs.existsSync(o.mock) ? o.mock : '';
      return { key: r.key, orbId: str(r.orbId), name, boardName: str(r.boardName), model: str(m.name) || r.id, color: glassOf(r), number: identity.cleanNumber(r.number), state: stateOf(r),
        task: str(o.task), last: str(o.last), mock };
    });
  }
  const colorOf = orbId => { const r = orbId ? [...orbs.values()].find(x => x.orbId === orbId) : null; return r ? glassOf(r) : ''; };
  // Only this computer's orbs: a teammate's orb is never steered from here.
  function find(name) {
    const want = str(name).trim().toLowerCase();
    if (!want) return null;
    const list = look(), named = o => [o.key, o.name, o.boardName].map(x => x.toLowerCase());
    const hit = list.find(o => named(o).includes(want)) || list.find(o => named(o).some(x => x.startsWith(want))) || list.find(o => named(o).some(x => x.includes(want)));
    return hit ? orbs.get(hit.key) : null;
  }

  // ---------- space and view ----------
  const workspaces = () => (Array.isArray(config().workspaces) ? config().workspaces.filter(w => isObj(w) && SPACE.test(str(w.id))) : []);
  const spaces = () => [{ id: 'personal', label: 'Personal' }, ...workspaces().map(w => ({ id: w.id, label: titleOf(w.id) }))];
  const spaceNow = () => (spaces().some(s => s.id === config().space) ? config().space : 'personal');
  function viewNow() {
    const space = spaceNow();
    const w = workspaces().find(x => x.id === space);
    return space === 'personal' || !w ? 'mine' : w.show === 'mine' ? 'mine' : 'everyone';
  }
  const withView = (c, space, view) => ({ ...c, workspaces: (Array.isArray(c.workspaces) ? c.workspaces : []).map(w => (isObj(w) && w.id === space ? { ...w, show: view } : w)) });
  function setSpace(p) {
    const q = isObj(p) ? p : {};
    const space = q.space === undefined ? spaceNow() : str(q.space);
    if (!spaces().some(s => s.id === space)) return { error: `There is no space called ${hubChat.clip(space, 40) || 'that'}. Pick one from the list.` };
    if (q.view !== undefined && !VIEWS.includes(q.view)) return { error: 'The view is Everyone or Only mine.' };
    const next = q.view && space !== 'personal' ? withView({ ...config(), space }, space, q.view) : { ...config(), space };
    if (typeof S.setConfig !== 'function') return { error: SAY.notSaved };
    try { S.setConfig(next); } catch (e) { return { error: sentenceOf(e) }; }
    chat.set({ space: spaceNow(), show: viewNow() });
    told();
    return { ok: true, space: spaceNow(), view: viewNow() };
  }

  // ---------- the account it runs on ----------
  const accountList = () => { const a = accountsNow(); return a ? callSafe(() => a.list().filter(isObj), []) : []; };
  const accountView = acc => ({ id: str(acc.id), label: str(acc.label) || 'Main', slot: str(acc.slot) });
  function mainOf(list) {
    const main = list.find(a => !a.slot && a.owner === person().id) || list.find(a => !a.slot) || null;
    return main ? accountView(main) : MAIN_ACCOUNT;
  }
  // Whether the main orb may start on an account in the space shown, by the accounts part's own rule (usable): one
  // with no slot always, a sign-in nobody has said is theirs never, the person's own always, and a teammate's only
  // while the account menu offers it on.
  function mayUse(acc) {
    if (!str(acc.slot)) return true;
    if (acc.found === true) return false;
    if (str(acc.owner) && acc.owner === str(person().id)) return true;
    const a = accountsNow();
    const menu = a && typeof a.menu === 'function' ? callSafe(() => a.menu(), []) : [];
    return Array.isArray(menu) && menu.some(i => isObj(i) && i.id === acc.id && i.on === true);
  }
  // The account the main orb keeps, while it may be used in the space shown, else Main.
  function accountNow() {
    const list = accountList(), kept = list.find(a => a.id === chat.meta().account);
    return kept && mayUse(kept) ? accountView(kept) : mainOf(list);
  }
  // The account a turn runs on, and its variables. When the accounts part gives no slot folder for a slot account, the
  // turn runs on Main, and Main is the account it ran on.
  function runAccount() {
    const acc = accountNow(), a = accountsNow();
    const got = a && acc.id && typeof a.envFor === 'function' ? callSafe(() => a.envFor(acc.id), {}) : {};
    const env = isObj(got) ? got : {};
    return { env, account: acc.slot && !str(env.CLAUDE_CONFIG_DIR) ? mainOf(accountList()) : acc };
  }
  function switchTo(id) {
    if (!accountList().some(a => a.id === id)) return false;
    chat.set({ account: id });
    return true;
  }

  // ---------- the brief each message starts with ----------
  const peersNow = space => (isObj(S.mail) && typeof S.mail.peers === 'function' ? callSafe(() => S.mail.peers(space), []) : []);
  function spaceLine() {
    const space = spaceNow(), label = (spaces().find(s => s.id === space) || {}).label;
    if (space === 'personal') return `${owner()} is in the personal space, where only ${owner()}'s own orbs are.`;
    return `${owner()} is in the ${label} space, ${viewNow() === 'mine' ? `showing only ${owner()}'s own orbs` : 'showing everyone\'s orbs'}.`;
  }
  function usageLines(account) {
    const lines = usageLib.linesFor(hub.usage.windows, models(), {}).windows.map(w => `- ${w.say}`);
    return [`- The main orb runs on the ${account.label} account.`, ...lines];
  }
  function partBriefs() {
    return hub.briefs.map(fn => {
      try { const s = fn(); return isObj(s) && str(s.title) && Array.isArray(s.lines) ? s : null; } catch (e) {
        problem(`A part could not add to the main orb's brief (${why(e)}).`);
        return null;
      }
    }).filter(Boolean);
  }
  // The brief a message starts with; account is the one its turn runs on.
  function brief(account = accountNow()) {
    const views = look(), space = spaceNow();
    return hubChat.briefText([
      { title: 'Owner', lines: [hubChat.countsLine(owner(), views), spaceLine()], max: BRIEF.owner },
      { title: 'Orbs on this computer', lines: views.map(v => hubChat.orbLine(v, owner())), max: BRIEF.orbs },
      { title: 'Teammates\' orbs', lines: space === 'personal' ? [] : hubChat.peerLines(peersNow(space)), max: BRIEF.peers },
      ...partBriefs(),
      { title: 'Usage', lines: usageLines(account), max: BRIEF.usage },
    ]);
  }

  // ---------- the chat: one turn at a time, the rest waiting in order ----------
  function changed(id) {
    if (isObj(S.bus) && typeof S.bus.emit === 'function') callSafe(() => S.bus.emit('hub.chat', { id }));
    told();
  }
  function answer(text, links = []) { const m = chat.add('main', text, { links }); changed(m.id); return m; }
  function answerFrom(text) {
    const split = hubChat.splitLinks(text, f => callSafe(() => fs.existsSync(f), false));
    return answer(split.text, split.links);
  }
  // The space each message was written in, kept while it waits or runs; after a restart it is not known, and a message
  // whose space is not known counts as personal.
  const remember = (id, space) => { hub.written = { ...hub.written, [id]: space }; };
  const forget = id => { hub.written = Object.fromEntries(Object.entries(hub.written).filter(([k]) => k !== String(id))); };
  // A usage limit met before a restart still holds the main orb: its line in Needs you is saved, and says so.
  const isMainLimit = l => isObj(l) && isObj(l.data) && l.data.main === true && l.data.limit === true;
  function pausedNow() {
    if (hub.paused !== null) return hub.paused;
    const needs = needsNow();
    if (!needs) return false;
    hub.paused = callSafe(() => needs.list(), []).some(isMainLimit);
    return hub.paused;
  }
  const canGo = () => !hub.busy && hub.ready && !hub.quitting && !pausedNow();
  function say(text, meta) {
    const checked = hubChat.checkText(text);
    if (!checked.ok) return { ok: false, error: checked.error };
    const from = isObj(meta) && meta.from === 'phone' ? 'phone' : 'person';
    const space = spaceNow();
    if (!canGo() || chat.queued()) {
      const q = chat.enqueue(from, checked.text);
      if (!q) return { ok: false, error: hubChat.SAY.full };
      remember(q.id, space);
      changed(q.id);
      hub.paused = false;                  // a new message tries again after a usage limit
      drain();
      return { ok: true, id: q.id, queued: true };
    }
    const m = chat.add(from, checked.text);
    remember(m.id, space);
    changed(m.id);
    turn(m.text, m.id);
    return { ok: true, id: m.id, queued: false };
  }
  // The oldest waiting message goes, when nothing runs, nothing holds the main orb and the app is not quitting. True
  // when it went.
  function drain() {
    if (!canGo()) return false;
    const q = chat.next();
    if (!q) return false;
    const m = chat.take(q.id);
    changed(m.id);
    turn(m.text, m.id);
    return true;
  }
  function specFor(fresh) {
    if (S.gate && typeof S.gate.recheck === 'function' && !S.gate.recheck()) return { error: callSafe(() => S.gate.refusal(), '') || SAY.gate };
    const ran = runAccount();
    const generated = isObj(S.generated) ? S.generated : {};
    const extraEnv = { ...ran.env, AIDINAL_HUB: '1', AIDINAL_PORT: process.env.AIDINAL_PORT || '', AIDINAL_TOKEN: process.env.AIDINAL_TOKEN || '' };
    const mcp = typeof S.mcpConfigs === 'function' ? callSafe(() => S.mcpConfigs({ hub: true }), []) : [];   // computer use, as every orb has it
    const spec = launch.mainOrbSpec({ model: modelFull, config: config(), tools: S.tools, workdir: S.workdir, smoke: SMOKE, resume: fresh ? '' : chat.meta().session,
      files: { settings: generated.settings, rules: generated.hubRules, data: S.dataDir, mcp }, extraEnv });
    return spec.error ? spec : { spec, account: ran.account };
  }
  // One message to Claude Code, on the account it is recorded to run on. A refused start is the answer, and the next
  // message goes. Nothing starts while the app quits.
  function turn(text, id, fresh = false) {
    if (hub.quitting) return;
    const got = specFor(fresh);
    if (got.error) { forget(id); answer(got.error); drain(); return; }
    const t = { id, text, space: hub.written[id] || 'personal', account: got.account, answered: false };
    Object.assign(hub, { busy: true, turn: t });
    told();
    const run = hubChat.runTurn({ start: spawn, spec: { ...got.spec, args: hubChat.streamArgs(got.spec.args) }, input: brief(t.account) + text, onLine: line => heard(line, id) });
    hub.child = run.child;
    run.done.then(r => ended(r, t, fresh), e => ended({ code: null, seen: hubChat.readStream(''), stderr: '', error: why(e) }, t, fresh));
  }
  const keepSession = s => { if (SESSION.test(str(s)) && s !== chat.meta().session) chat.set({ session: s }); };
  // What the stream says as it comes: each answer at once, the conversation it is in, and the usage windows. Once the
  // app quits, nothing more is taken from it.
  function heard(line, id) {
    if (hub.quitting) return;
    if (!hub.driving && drives(line)) startDriving();
    if (line.type === 'rate_limit_event') { const w = usageLib.parseRateEvent(line); if (w.length) hub.usage = { at: Date.now(), windows: w }; told(); }
    if (line.type !== 'result' || line.is_error === true || !str(line.result).trim()) return;
    keepSession(line.session_id);
    if (hub.turn && hub.turn.id === id) hub.turn = { ...hub.turn, answered: true };
    answerFrom(str(line.result).trim());
    if (id) changed(id);
  }
  // The turn ended: an answer came, or why not. Only a conversation Claude Code no longer has starts fresh, once; a
  // usage limit keeps the conversation and offers the next account. A turn a quit cut gets no answer: its message
  // waits in the queue for the next start.
  function ended(r, t, fresh) {
    Object.assign(hub, { busy: false, child: null, turn: null, driving: false });
    told();
    if (hub.quitting) return;
    if (hub.stopping && hub.stopping === t.id) { hub.stopping = null; forget(t.id); answer(SAY.stopped); drain(); return; }
    const seen = r.seen;
    if (seen.results.some(x => !x.isError && x.text.trim())) { keepSession(seen.session); forget(t.id); limitOver(); drain(); return; }
    if (r.error && !seen.results.length && !seen.rejected) { forget(t.id); answer(r.error === 'timeout' ? SAY.tooLong : `I could not start Claude Code (${r.error}).`); drain(); return; }
    const kind = seen.rejected ? 'limit' : hubChat.classifyFailure(seen.last, r.stderr).kind;
    if (kind === 'resume' && !fresh) { chat.set({ session: '' }); turn(t.text, t.id, true); return; }
    if (kind !== 'resume') keepSession(seen.session);
    if (kind === 'limit') { limited(t); return; }
    forget(t.id);
    answer(kind === 'auth' ? SAY.signIn : SAY.noAnswer);
    drain();
  }
  // Live on screen for the main orb: from its turn's first computer-use tool call to the turn's end, its page shows a bar
  // with Stop, and a hidden main orb comes back (without the keyboard) so the bar can be seen.
  const drives = line => line.type === 'assistant' && isObj(line.message) && Array.isArray(line.message.content)
    && line.message.content.some(c => isObj(c) && c.type === 'tool_use' && DRIVING.test(str(c.name)));
  function startDriving() {
    hub.driving = true;
    if (live() && !SMOKE && typeof hub.win.isVisible === 'function' && !hub.win.isVisible()) callSafe(() => hub.win.showInactive());
    told();
  }
  // Stop: what the main orb does on the screen halts at once (its action and its Approve), and its turn ends.
  function stopTurn() {
    if (!hub.busy || !hub.turn) return { ok: false, why: SAY.notBusy };
    hub.stopping = hub.turn.id;
    if (isObj(S.computer) && typeof S.computer.stop === 'function') callSafe(() => S.computer.stop(COMPUTER_KEY));
    if (hub.child) callSafe(() => hub.child.kill());
    return { ok: true, said: SAY.stopping };
  }
  // A quit cuts the running turn. Its message, when no answer came yet, waits again at the head of the queue, and
  // nothing more starts, so every waiting message is still in hub.json for the next start.
  function stopForQuit() {
    hub.quitting = true;
    const t = hub.turn;
    if (t && !t.answered && chat.putBack(t.id)) changed(t.id);
    if (hub.child) callSafe(() => hub.child.kill());
  }

  // ---------- a usage limit: the next account, offered in Needs you or taken at once ----------
  function nextAccount(from) {
    const a = accountsNow();
    if (!a || typeof a.next !== 'function') return { action: 'wait', account: null };
    return callSafe(() => a.next({ model: own.id, current: from }), { action: 'wait', account: null }) || { action: 'wait', account: null };
  }
  // A turn was answered, so the main orb's usage limit is over and its line leaves by itself.
  function limitOver() {
    const needs = needsNow();
    if (!needs) return;
    for (const l of callSafe(() => needs.list(), []).filter(isMainLimit)) {
      Promise.resolve().then(() => needs.act(l.id, 'dismiss'))
        .catch(e => problem(`The main orb could not take its usage-limit line out of Needs you (${why(e)}).`));
    }
  }
  // The message that met the limit waits at the head of the queue, in hub.json, until the main orb goes on. The
  // account the turn ran on is the one marked out.
  function limited(t) {
    const a = accountsNow(), from = t.account;
    hub.paused = true;
    if (chat.putBack(t.id)) changed(t.id);
    if (a && from.id && typeof a.markOut === 'function') callSafe(() => a.markOut(from.id, own.id));
    const choice = nextAccount(from.id);
    const to = isObj(choice.account) ? { id: str(choice.account.id), label: str(choice.account.label) || str(choice.account.id) } : null;
    if (choice.action === 'switch' && to && switchTo(to.id)) {
      answer(`The ${clipLabel(from.label)} account ran out of ${own.name}, so I moved to ${clipLabel(to.label)} with the same model.`);
      hub.paused = false;
      drain();
      return;
    }
    limitLine(from, choice.action === 'wait' || !to ? null : to);
    answer(to ? `The ${clipLabel(from.label)} account ran out of ${own.name}. Press Switch account in Needs you to go on with ${clipLabel(to.label)}, or Wait.`
      : `No other account has ${own.name} left, so I wait for the ${clipLabel(from.label)} account to reset. Your message goes again with your next one.`);
  }
  function limitLine(from, to) {
    const text = to ? `The ${clipLabel(from.label)} account ran out of ${own.name} for the main orb, and ${clipLabel(to.label)} still has it.`
      : `No other account has ${own.name} left for the main orb, so it waits for its own to reset.`;
    const line = { kind: 'account', orb: '', orbName: 'Main orb', text, buttons: to ? ['switch-account', 'wait'] : ['wait'], dedupe: 'account|main|limit',
      data: { main: true, from: from.id, account: to ? to.id : '', model: own.id, limit: true } };
    const needs = needsNow();
    const r = needs ? callSafe(() => needs.add(line), { ok: false }) : { ok: false };
    if (!r || !r.ok) tellOnce(S, text);
  }
  // Switch account moves the main orb, and says the held message goes again only when drain sends it now.
  function mainAccountButton(line, button) {
    if (button !== 'switch-account' || !switchTo(str(line.data.account))) return;
    hub.paused = false;
    const moved = `I moved to ${clipLabel(accountNow().label)}.`;
    answer(canGo() && chat.queued() > 0 ? `${moved} Your last message goes again now.` : moved);
    drain();
  }

  // ---------- the Needs you list: each press goes through ctx.needs as it is at that moment ----------
  async function press(p) {
    const q = isObj(p) ? p : {}, button = str(q.button), needs = needsNow();
    if (!needs) return { ok: false, why: SAY.noNeeds };
    if (!needsLib.BUTTONS.includes(button)) return { ok: false, why: 'That button is not one the Needs you list knows.' };
    let r;
    try { r = await needs.act(str(q.id), button, typeof q.words === 'string' ? q.words : undefined); } catch (e) { r = { ok: false, why: `That button could not finish (${why(e)}).` }; }
    const line = isObj(r) && r.ok && isObj(r.line) ? r.line : null;
    if (line && line.kind === 'account' && isObj(line.data) && line.data.main === true) mainAccountButton(line, button);
    told();
    if (!isObj(r) || r.ok !== true) return { ok: false, why: isObj(r) && str(r.why) ? r.why : 'That did not work.' };
    return { ok: true, did: str(r.did) };
  }
  function needsView() {
    const needs = needsNow();
    if (!needs) return [];
    if (!hub.needsHeard && typeof needs.on === 'function') { hub.needsHeard = true; callSafe(() => needs.on(() => told())); }
    const lines = callSafe(() => needs.list(), []).filter(isObj);
    const boxes = new Map(lines.some(l => l.kind === 'approval') ? askBoxes() : []);   // computer use's Approve, shown whole
    return lines.map(l => hubChat.lineView(l, { colorOf, me: str(person().id), boxOf: id => boxes.get(id) || '' }));
  }
  // The exact text of each ask waiting for Approve (ctx.asks, lib/asks.js), by its id.
  function askBoxes() {
    const asks = isObj(S.asks) && typeof S.asks.list === 'function' ? S.asks : null;
    return asks ? callSafe(() => asks.list(), []).filter(isObj).map(a => [str(a.id), str(a.box)]) : [];
  }

  // ---------- the hands: what hubctl.js asks for ----------
  // Words for an orb are typed, with Enter, once its Claude Code has started its session (ctx.typeWhenReady), never
  // after a guessed wait. An orb whose Claude Code could not start is given nothing, and the answer says why.
  const ensureStarted = r => {
    if (r.term) return '';
    const refused = S.startTerm(r, TERM_COLS, TERM_ROWS);
    return r.term ? '' : (typeof refused === 'string' ? refused : '');
  };
  const notStarted = (r, refused, words) => ({ error: `${r.boardName} could not start Claude Code${words ? ', so nothing was sent' : ''}.${refused ? ' ' + refused : ''}` });
  // Words typed into an orb go as one message: every run of spaces, tabs and line breaks becomes one space, so a tab
  // never arrives as the Tab key; a character that would act as a key is refused, and so are words that start with !
  // or /, which Claude Code runs itself as a shell or slash command, outside the model and its hooks.
  function typable(words) {
    const text = str(words).replace(/\s+/g, ' ').trim();
    if (needsLib.HIDDEN.test(text)) return { error: SAY.hidden };
    if (text && !suggest.isTypable(text)) return { error: SAY.command };
    return { text };
  }
  const noOrb = name => ({ error: str(name).trim() ? `No orb is called ${hubChat.clip(name, 80)}. Run list to see the names.` : 'Say which orb, by its name. Run list to see the names.' });
  function notConnected(m) {
    const part = S.models;
    if (!isObj(part) || typeof part.connected !== 'function') return '';
    const ids = callSafe(() => part.connected(), null);
    if (!Array.isArray(ids) || ids.includes(m.id)) return '';
    const names = ids.map(id => modelOf(id).name).join(', ');
    return `${m.name} is not connected on this computer, so it cannot start. ${names ? `Connected now: ${names}.` : 'No model is connected now.'}`;
  }
  function openModel(a, job) {
    const m = models().find(x => x.id === a);
    if (!m) return { error: `There is no model called ${hubChat.clip(a, 40) || 'that'}. Ids: ${models().map(x => x.id).join(', ')}.` };
    const refused = notConnected(m), words = typable(job);
    if (refused || words.error) return { error: refused || words.error };
    const r = S.openOrb(a, { quiet: true });
    if (!isObj(r)) return { error: `${m.name} could not open.` };
    const no = ensureStarted(r);
    if (!r.term) return notStarted(r, no, words.text);
    if (words.text) S.typeWhenReady(r, words.text, { enter: true });
    return { say: `Started ${r.boardName}${words.text ? ' and gave it the job.' : '.'}` };
  }
  function tell(name, text) {
    const r = find(name), words = typable(text);
    if (!r) return noOrb(name);
    if (words.error || !words.text) return { error: words.error || 'Say what to tell it.' };
    const refused = ensureStarted(r);
    if (!r.term) return notStarted(r, refused, words.text);
    S.typeWhenReady(r, words.text, { enter: true });
    return { say: `Sent to ${r.boardName}.` };
  }
  // The main orb's own words follow the copy rules on the page and the phone, as its chat does.
  function need(name, text) {
    const r = find(name), words = plain(str(text)).trim(), needs = needsNow();
    if (!r) return noOrb(name);
    if (!needs) return { error: SAY.noNeeds };
    if (words.length > 140 || !isFullSentence(words)) return { error: SAY.sentence };
    const named = (look().find(o => o.key === r.key) || {}).name || r.boardName;
    const added = callSafe(() => needs.add({ kind: 'notice', orb: str(r.orbId), orbName: named, text: words, buttons: ['open-orb', 'dismiss'], dedupe: `need|${r.orbId}|${words}` }), null);
    if (!added || !added.ok) return { error: (added && added.why) || SAY.sentence };
    told();
    return { say: `Added a line to Needs you about ${named}.` };
  }
  // A note's body may end with a Why line and a How to apply line, as feedback and project notes need.
  function noteOf(type, description, body) {
    const lines = str(body).split(/\r?\n/);
    const pickLine = re => (lines.find(l => re.test(l)) || '').replace(re, '').trim();
    const rest = lines.filter(l => !/^\s*(why|how to apply)\s*:/i.test(l)).join('\n').trim();
    const slug = str(description).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
    const reason = pickLine(/^\s*why\s*:\s*/i), how = pickLine(/^\s*how to apply\s*:\s*/i);
    return { type, slug, description: str(description).trim(), body: rest, ...(reason ? { why: reason } : {}), ...(how ? { howToApply: how } : {}) };
  }
  function note(type, description, body) {
    if (!NOTE_TYPES.includes(type)) return { error: `A note type is ${NOTE_TYPES.join(', ')}.` };
    if (!str(description).trim() || !str(body).trim()) return { error: 'A note needs a description and a body.' };
    if (!isObj(S.mail) || typeof S.mail.note !== 'function') return { error: SAY.noMail };
    return Promise.resolve(S.mail.note(noteOf(type, description, body), spaceNow()))
      .then(r => (isObj(r) && r.ok ? { say: `Wrote the note ${str(r.file) || 'to the workspace'}.` } : { error: (isObj(r) && str(r.why)) || 'The note could not be written.' }),
        e => ({ error: `The note could not be written (${why(e)}).` }));
  }
  function list() {
    const views = look();
    return { say: views.length ? `Orbs on this computer:\n${views.map(v => hubChat.orbLine(v, owner())).join('\n')}` : 'No orbs are open on this computer.' };
  }
  function onOrb(name, fn) { const r = find(name); return r ? fn(r) : noOrb(name); }
  const BUILT_IN = Object.freeze({
    list: () => list(),
    tell: b => tell(b.a, b.b),
    open: b => openModel(b.a, b.b.trim()),
    need: b => need(b.a, b.b),
    note: b => note(b.a, b.b, b.c),
    stop: b => onOrb(b.a, r => { if (r.term) r.term.write('\x1b'); return { say: `Stopped ${r.boardName}.` }; }),
    close: b => onOrb(b.a, r => { const name = r.boardName; r.win.close(); return { say: `Closed ${name}.` }; }),
    mock: b => onOrb(b.a, r => { const f = S.openMock(r); return f ? { say: `Opened ${f}` } : { error: `${r.boardName} has not made a mock yet.` }; }),
  });
  /**
   * Runs one of the main orb's commands, as hubctl.js asks for it: list, tell, open, need, note, stop, close, mock, and
   * those parts add. body holds the command's words as a, b and c.
   * @returns {{say: string} | {error: string} | Promise<{say: string} | {error: string}>}
   */
  function act(cmd, body) {
    const given = isObj(body) ? body : {};
    const b = { a: str(given.a).trim(), b: str(given.b), c: str(given.c) };
    const fn = Object.prototype.hasOwnProperty.call(BUILT_IN, cmd) ? BUILT_IN[cmd] : Object.prototype.hasOwnProperty.call(hub.commands, cmd) ? hub.commands[cmd] : null;
    if (!fn) return { error: `I do not know how to ${hubChat.clip(String(cmd), 40)}.` };
    try { return fn(b); } catch (e) { return { error: `The ${cmd} command could not finish (${why(e)}).` }; }
  }

  // ---------- the window: the orb's size, from the factory, where it was left; outside the glass clicks fall through ----------
  function areaNear(pos) {
    const point = pos ? { x: Math.round(pos.cx), y: Math.round(pos.cy) } : null;
    const d = point && typeof screen.getDisplayNearestPoint === 'function' ? callSafe(() => screen.getDisplayNearestPoint(point), null) : null;
    return (d || screen.getPrimaryDisplay()).workArea;
  }
  const middleOf = b => ({ cx: b.x + b.width / 2, cy: b.y + b.height / 2 });
  const sizeOfArea = area => ({ w: area.width, h: area.height });
  // The size the person left the window at: the one chosen in this run, else the one kept beside its place (an old
  // place with none is today's square).
  const askedSize = () => hub.size || resize.sizeFrom(chat.meta().pos, SIDE) || { w: SIDE, h: SIDE };
  // The size the window opens at: the size it was left at, fitted with its ratio kept (a square stays a square)
  // between the window round the smallest glass and the work area. The fitted size is never kept in its place.
  function sizeIn(area) {
    const held = resize.fitted(askedSize(), { min: MIN, max: sizeOfArea(area) });
    return held.error ? { w: SIDE, h: SIDE } : held;
  }
  function placeFor() {
    const pos = chat.meta().pos, area = areaNear(pos), size = sizeIn(area);
    const cx = pos ? clamp(pos.cx, area.x + EDGE, area.x + area.width - EDGE) : area.x + area.width / 2;
    const cy = pos ? clamp(pos.cy, area.y + EDGE, area.y + area.height - EDGE) : area.y + area.height / 2;
    return { x: Math.round(cx - size.w / 2), y: Math.round(cy - size.h / 2), width: size.w, height: size.h };
  }
  const live = () => hub.win && !hub.win.isDestroyed();
  function show() {
    if (live()) { if (!SMOKE) { hub.win.show(); hub.win.focus(); } return hub.win; }
    const win = windows.makeWindow({ kind: 'hub', smoke: SMOKE, electron: { BrowserWindow }, opts: { ...placeFor(), frame: false, transparent: true,
      backgroundColor: '#00000000', hasShadow: false, resizable: false, maximizable: false, fullscreenable: false, title: 'Updates · Covort', icon: S.icon(), webPreferences: S.prefs } });
    hub.win = win;
    win.setIgnoreMouseEvents(true, { forward: true });
    Promise.resolve(win.loadURL(S.url('/hub'))).catch(e => { if (!/ERR_ABORTED/.test(String(e && e.message))) tellOnce(S, `The main orb could not load its page (${why(e)}).`); });
    win.once('ready-to-show', () => { if (!SMOKE && live()) win.showInactive(); });
    win.on('closed', () => { if (hub.win === win) Object.assign(hub, { win: null, resizing: null }); });
    // Windows restarting, shutting down or signing out ends the app without its quit; the main orb stops as it would
    // for one, so a waiting message never starts then and every message stays in hub.json for the next start.
    win.on('session-end', () => stopForQuit());
    hub.ready = true;
    drain();
    return win;
  }
  function move(p) {
    const q = isObj(p) ? p : {};
    if (![q.dx, q.dy].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= MOVE_MAX)) return { error: SAY.numbers };
    if (!live()) return { ok: false };
    const b = hub.win.getBounds();
    hub.win.setBounds({ x: Math.round(b.x + q.dx), y: Math.round(b.y + q.dy), width: b.width, height: b.height });
    return { ok: true };
  }
  // The place and the size are kept together: the size beside the place in the chat state. Only a size the person chose
  // (a corner dragged, or made square) is taken from the window; a move keeps the size it was left at, so a window
  // fitted to a smaller display never shrinks what is kept.
  function settle(chosen = false) {
    if (!live()) return { ok: false };
    const b = hub.win.getBounds();
    if (chosen) hub.size = { w: b.width, h: b.height };
    const size = askedSize();
    chat.set({ pos: { ...middleOf(b), w: size.w, h: size.h } });
    return { ok: true };
  }

  // ---------- the corners: the page drags a grip and sends, at most once a frame, how far the pointer went since the
  // press; the shell sizes the window from its bounds at the press, so a message merged or lost changes nothing ----------
  function resizeStart(p) {
    const corner = isObj(p) && typeof p.corner === 'string' ? p.corner : '';
    if (!CORNERS.includes(corner)) return { error: SAY.corner };
    if (!live()) return { ok: false };
    hub.resizing = { start: hub.win.getBounds(), corner };
    return { ok: true };
  }
  const isDrag = n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= DRAG_MAX;
  function resizeDrag(p) {
    const q = isObj(p) ? p : {};
    if (!isDrag(q.dx) || !isDrag(q.dy)) return { error: SAY.drag };
    if (q.square !== undefined && typeof q.square !== 'boolean') return { error: SAY.square };
    if (!live() || !hub.resizing) return { ok: false };
    const { start, corner } = hub.resizing;
    const b = resize.fromCorner({ start, corner, dx: q.dx, dy: q.dy, min: MIN, max: areaNear(middleOf(start)), keepSquare: q.square === true });
    if (b.error) return { error: b.error };
    hub.win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    return { ok: true, width: b.width, height: b.height, square: b.square };
  }
  function resizeEnd() {
    const was = hub.resizing;
    hub.resizing = null;
    return was ? settle(true) : { ok: false };
  }
  // Bounds moved onto the work area along each side where they fit.
  function heldIn(b, area) {
    const along = (at, size, lo, room) => (size <= room ? clamp(at, lo, lo + room - size) : at);
    return { ...b, x: along(b.x, b.width, area.x, area.width), y: along(b.y, b.height, area.y, area.height) };
  }
  // A double-click on a grip: both sides their average, around the same middle, held on the display, and kept.
  function makeSquare() {
    if (!live()) return { ok: false };
    hub.resizing = null;
    const b = hub.win.getBounds(), mid = middleOf(b), area = areaNear(mid);
    if (b.width === b.height) return { ok: true };
    const s = resize.squared({ w: b.width, h: b.height }, { min: MIN, max: sizeOfArea(area) });
    if (s.error) return { error: s.error };
    hub.win.setBounds(heldIn({ x: Math.round(mid.cx - s.w / 2), y: Math.round(mid.cy - s.h / 2), width: s.w, height: s.h }, area));
    return settle(true);
  }
  function openLink(p) {
    const link = str(isObj(p) ? p.link : '');
    if (!link || !chat.has(link)) return { error: SAY.link };
    if (!SMOKE) Promise.resolve(/^https?:\/\//.test(link) ? shell.openExternal(link) : shell.openPath(link)).catch(() => {});
    return { ok: true };
  }
  function told() {
    if (hub.told || !live() || typeof S.send !== 'function') return;
    hub.told = true;
    setImmediate(() => { hub.told = false; if (live()) callSafe(() => S.send('hub', 'hub', { at: Date.now() })); });
  }

  // ---------- what the page and the phone read ----------
  const talkKey = () => { const e = isObj(S.engine) ? S.engine : {}; return str(e.talkKey).replace(/([a-z])([A-Z0-9])/g, '$1 $2'); };
  function pageState() {
    const needs = needsView();
    return {
      v: 1, person: { id: str(person().id), name: owner(), color: str(person().color) }, space: spaceNow(), view: viewNow(), spaces: spaces(),
      busy: hub.busy, driving: hub.driving, paused: pausedNow(), queued: chat.queued(), needs: needs.slice(-NEEDS_SHOWN), needsCount: needs.length, chat: chat.list(CHAT_SHOWN, { links: true }),
      glow: needs.length ? 'needs' : hub.busy ? 'working' : '', look: isObj(config().look) ? config().look : null, talkKey: talkKey(), account: accountNow().label,
      orbs: look().map(o => ({ key: o.key, name: o.name, model: o.model, color: o.color, number: o.number, state: o.state })),
    };
  }
  const state = () => ({ busy: hub.busy, space: spaceNow(), view: viewNow(), queued: chat.queued(), paused: pausedNow(), account: chat.meta().account,
    usage: { account: accountNow().id, at: hub.usage.at, windows: hub.usage.windows.map(w => ({ ...w })) } });

  // ---------- what the main orb is on, only where its message was written ----------
  // A workspace's mailbox hears the words of the message the main orb works on only when that message was written in
  // that workspace. Asked without a space (as 40-sync asks today), only when exactly one workspace is set up and the
  // message was written in it.
  function doingFor(space) {
    const t = hub.turn;
    if (!t || t.space === 'personal') return '';
    const ids = workspaces().map(w => w.id);
    const wanted = space === undefined ? (ids.length === 1 ? ids[0] : '') : str(space);
    return wanted && wanted === t.space ? hubChat.clip(t.text, DOING_MAX) : '';
  }
  // The orbs on this computer: a personal orb hears every message, as its context never leaves the computer; a
  // workspace's orb only a message written in its own workspace, as what it writes may reach that workspace.
  function contextFor(q) {
    const t = hub.turn;
    if (!t) return null;
    const orbSpace = isObj(q) && isObj(q.orb) && str(q.orb.workspace) ? q.orb.workspace : 'personal';
    return orbSpace === 'personal' || orbSpace === t.space ? { main: hubChat.clip(t.text, DOING_MAX) } : null;
  }

  // ---------- doors, settings and the bus ----------
  const mine = caller => !isObj(caller) || !caller.win || caller.win === hub.win;
  function door(name, fn) {
    if (!isObj(S.doors) || typeof S.doors.handle !== 'function') return;
    S.doors.handle(name, ['hub'], (payload, caller) => (mine(caller) ? fn(payload) : { error: `The ${name} door answers only the main orb's own window.` }));
  }
  door('hub.state', () => pageState());
  door('hub.say', p => say(isObj(p) ? p.text : '', { from: 'person' }));
  door('hub.act', p => press(p));
  door('hub.space', p => setSpace(p));
  door('hub.link', p => openLink(p));
  door('hub.move', p => move(p));
  door('hub.settle', () => settle());
  door('hub.resize.start', p => resizeStart(p));
  door('hub.resize.drag', p => resizeDrag(p));
  door('hub.resize.end', () => resizeEnd());
  door('hub.resize.square', () => makeSquare());
  door('hub.through', p => { if (live()) hub.win.setIgnoreMouseEvents(!(isObj(p) && p.on === false), { forward: true }); return { ok: true }; });
  door('hub.hide', () => { if (live()) hub.win.hide(); return { ok: true }; });
  door('hub.stop', () => stopTurn());
  settingsModel.of(S).addSection({ id: 'main', title: 'Main orb', order: 70, say: 'The main orb holds Needs you and the chat. New orbs join the space it shows.',
    rows: () => [
      { key: 'main.space', label: 'Space', kind: 'choice', value: spaceNow(), options: spaces().map(s => ({ value: s.id, label: s.label })), apply: (c, v) => ({ ...c, space: v }),
        say: 'The space the main orb shows. Orbs opened from now on join it.' },
      { key: 'main.account', label: 'Account', kind: 'shown', value: accountNow().label, say: 'A usage limit offers the next account in Needs you.' },
      { key: 'main.model', label: 'Model', kind: 'shown', value: own.name },
    ] });
  if (isObj(S.context) && typeof S.context.addSource === 'function') S.context.addSource(q => contextFor(q));
  if (isObj(S.bus) && typeof S.bus.on === 'function') {
    ['config', 'status', 'orb-open', 'orb-closed', 'models', 'engine'].forEach(event => S.bus.on(event, () => told()));
    S.bus.on('quit', () => stopForQuit());
  }

  return {
    show, window: () => hub.win, page: () => fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8'), look, brief: () => brief(), act, account: () => chat.meta().account,
    state, say, chat: limit => chat.list(limit), tell: (name, words) => tell(name, words), doing: space => doingFor(space),
    addBrief(fn) { if (typeof fn !== 'function') throw new Error('A brief section must come from a function.'); hub.briefs = [...hub.briefs, fn]; },
    addCommand(name, fn) {
      if (typeof name !== 'string' || !COMMAND.test(name) || typeof fn !== 'function') throw new Error('A command needs a short lowercase name and a function.');
      if (Object.prototype.hasOwnProperty.call(BUILT_IN, name) || Object.prototype.hasOwnProperty.call(hub.commands, name)) throw new Error(`The main orb already has a command called ${name}.`);
      hub.commands = { ...hub.commands, [name]: fn };
    },
  };
};
// The window's sizes, for the tests and the render screen: the default side, the room round the glass, the smallest.
module.exports.WINDOW = WINDOW;
