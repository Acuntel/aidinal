// The main orb (the Updates orb): the Needs you list, and one long-running Claude Code in a terminal (lib/main-session.js,
// on main.js's node-pty through ctx.pty), with its Plain feed and its chat log. Its window is the size of the orb, from
// the window factory: a square by default, a rectangle once a corner of its glass is dragged, and only the glass (and
// its corner grips) takes clicks. Its Claude Code starts when it is shown (in the self-check only through start()), on
// its own account, and a message goes into its prompt at once. It runs inside the desktop shell (main.js), which shares
// its context (ctx) and its orbs with it, and it gives ctx.hub (formats.md "Main orb chat"). Parts start after it, so
// every ctx member a part adds is looked up when it is used.
'use strict';
const { BrowserWindow, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const launch = require('./lib/launch');
const windows = require('./lib/windows');
const hubChat = require('./lib/hub-chat');
const mainLimit = require('./lib/main-limit');
const { createMainSession } = require('./lib/main-session');
const { createMainModel } = require('./lib/main-model');
const usageLib = require('./lib/usage');
const needsLib = require('./lib/needs');
const suggest = require('./lib/suggest');
const settingsModel = require('./lib/settings-model');
const resize = require('./lib/resize');
const identity = require('./lib/orb-identity');
const { isFullSentence, plain } = require('./lib/copy');
const termSizes = require('./lib/term-size');

const TERM_COLS = 53, TERM_ROWS = 18;      // the grid an orb's Claude Code starts with before its page opens
const SIDE = 580;                          // the window's side by default, a square; hub.html draws the glass inside it
const ROOM = 34;                           // px between the window's edge and the glass, for its orange glow (hub.html MARGIN)
const EDGE = SIDE / 4;                     // the orb's middle stays at least this far inside the screen
// The window round the main orb's smallest glass (lib/resize.js LIMITS.hub).
const MIN = Object.freeze({ w: resize.LIMITS.hub.min.w + 2 * ROOM, h: resize.LIMITS.hub.min.h + 2 * ROOM });
const WINDOW = Object.freeze({ side: SIDE, room: ROOM, min: MIN });
const CORNERS = Object.freeze(['nw', 'ne', 'sw', 'se']);
const MOVE_MAX = 4000;
const DRAG_MAX = 16384;                    // px a corner may be dragged since its press
const KEYS_MAX = 16 * 1024;                // characters of keys one hub.term.write carries
const NEEDS_SHOWN = 60;
const MODEL = 'claude-fable-5-2';
const DOING_MAX = 160;
const NOTE_TYPES = Object.freeze(['user', 'feedback', 'project', 'reference']);
const COMMAND = /^[a-z][a-z-]{0,30}$/;
const SPACE = /^[a-z0-9-]{1,40}$/;
const VIEWS = Object.freeze(['everyone', 'mine']);
const COMPUTER_KEY = 'hub';                               // the main orb's key in computer use (parts/82-computer.js HUB_KEY)
const LINKS = '/vendor/@xterm/addon-web-links';           // the terminal's link addon, served by parts/35-views.js
const BRIEF = Object.freeze({ owner: 300, orbs: 1100, peers: 600, usage: 200 });
const SAY = Object.freeze({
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
  tab: 'The tab is Needs you, Plain or Terminal.',
  keys: 'Keys for the terminal come as text of at most 16 KB.',
  grid: 'A terminal size needs two numbers.',
  screenStopped: 'Stopped what the main orb was doing on the screen.',
});
const MAIN_ACCOUNT = Object.freeze({ id: '', label: 'Main', slot: '' });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && (e.code || e.message)) || e).replace(/[.\s]+$/, '');
const sentenceOf = e => { const t = String((e && e.message) || e).trim(); return /[.?]$/.test(t) ? t : `${t}.`; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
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
  const first = models().find(m => m.model === modelFull) || { id: 'fable', name: 'Fable' };
  const chat = hubChat.createChat({ file: keepFile(S), onProblem: line => tellOnce(S, line) });
  if (chat.problem) tellOnce(S, chat.problem);
  // ranOn is the account its Claude Code last started on; told and feedTold hold the page's next event.
  // asked: ctx.hub.start() was called, which alone starts its Claude Code in the self-check; mainSeen: what the bus last
  // heard of it (main-orb).
  const hub = { win: null, ranOn: null, briefs: [], commands: {}, told: false, feedTold: false, needsHeard: false, size: null, resizing: null, asked: false, mainSeen: '' };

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

  // ---------- the brief its hook gives Claude Code (brief.txt, lib/hook-run.js) ----------
  const peersNow = space => (isObj(S.mail) && typeof S.mail.peers === 'function' ? callSafe(() => S.mail.peers(space), []) : []);
  function spaceLine() {
    const space = spaceNow(), label = (spaces().find(s => s.id === space) || {}).label;
    if (space === 'personal') return `${owner()} is in the personal space, where only ${owner()}'s own orbs are.`;
    return `${owner()} is in the ${label} space, ${viewNow() === 'mine' ? `showing only ${owner()}'s own orbs` : 'showing everyone\'s orbs'}.`;
  }
  const usageNow = () => session.facts().usage;
  function usageLines(account) {
    const lines = usageLib.linesFor(usageNow().windows, models(), {}).windows.map(w => `- ${w.say}`);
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

  // ---------- the session: one Claude Code in a terminal, its chat log, its feed ----------
  function changed(id) {
    if (isObj(S.bus) && typeof S.bus.emit === 'function') callSafe(() => S.bus.emit('hub.chat', { id }));
    told();
  }
  function answer(text) { const m = chat.add('main', text); changed(m.id); return m; }
  // Claude Code's start, checked by the start gate each time, on the account the main orb keeps, with computer use.
  function specFor({ resume }) {
    if (S.gate && typeof S.gate.recheck === 'function' && !S.gate.recheck()) return { error: callSafe(() => S.gate.refusal(), '') || SAY.gate };
    const ran = runAccount();
    hub.ranOn = ran.account;
    const generated = isObj(S.generated) ? S.generated : {};
    const mcp = typeof S.mcpConfigs === 'function' ? callSafe(() => S.mcpConfigs({ hub: true }), []) : [];   // computer use, as every orb has it
    return launch.mainOrbTermSpec({ model: str(own().model) || modelFull, config: config(), tools: S.tools, workdir: S.workdir, orbDir: mainDir, smoke: SMOKE, resume,
      port: str(process.env.AIDINAL_PORT), token: str(process.env.AIDINAL_TOKEN), files: { settings: generated.settings, rules: generated.hubRules, data: S.dataDir, mcp }, extraEnv: ran.env });
  }
  const mainDir = launch.mainOrbDir(S.dataDir);
  // The model it runs, kept in its folder and switched from the chip beside its name (lib/main-model.js).
  const mainModel = createMainModel({ dir: mainDir, models, fallback: first.id, session: () => session, facts: () => (isObj(S.models) ? callSafe(() => S.models.facts(), {}) : {}),
    usage: () => callSafe(() => JSON.parse(fs.readFileSync(path.join(S.dataDir, 'usage.json'), 'utf8')), null), send: (name, payload) => sendPage(name, payload), changed: () => told(),
    account: { current: () => accountNow(), next: id => { const c = nextAccount(accountNow().id, id); return c.action === 'wait' ? null : c.account; }, use: id => switchTo(id) }, onProblem: problem });
  const own = () => mainModel.model();
  const session = createMainSession({
    dir: mainDir, chat, spec: specFor, pty: () => S.pty, model: { id: own().id, name: own().name }, space: () => spaceNow(), onProblem: line => problem(line),
    send: (name, payload) => sendPage(name, payload), changed, told: () => { told(); mainChanged(); mainModel.look(); }, feedChanged: () => feedTold(), onLimit: () => limited(),
    onStop: () => limitOver(), onDriving: () => comeBack(), beforeSay: () => writeBrief(), exists: f => callSafe(() => fs.existsSync(f), false),
  });
  if (session.carried) tellOnce(S, session.carried);
  const writeBrief = () => session.writeBrief(callSafe(() => brief(), ''));
  // The bus hears main-orb when it starts or stops working, waiting for a key or running, so the home says so at once.
  function mainChanged() {
    const f = session.facts(), seen = `${f.busy}|${f.waiting}|${session.termState().running}`;
    if (seen === hub.mainSeen) return;
    hub.mainSeen = seen;
    if (isObj(S.bus) && typeof S.bus.emit === 'function') callSafe(() => S.bus.emit('main-orb'));
  }
  // A hidden main orb comes back, without taking the keyboard, when it starts to drive the screen.
  function comeBack() {
    if (live() && !SMOKE && typeof hub.win.isVisible === 'function' && !hub.win.isVisible()) callSafe(() => hub.win.showInactive());
    told();
  }
  // Stop: what the main orb does on the screen halts at once, every time (a sub-agent can drive after its turn ended),
  // as a sub orb's Stop does; Claude Code gets its one Esc only while its own turn is open.
  function stopTurn() {
    const driving = session.facts().driving;
    if (isObj(S.computer) && typeof S.computer.stop === 'function') callSafe(() => S.computer.stop(COMPUTER_KEY));
    const r = session.stop();
    return r.ok || !driving ? r : { ok: true, said: SAY.screenStopped };
  }
  // A quit, or Windows ending the app: its Claude Code ends, and every word not yet typed stays in hub.json.
  const stopForQuit = () => { mainModel.stop(); session.quit(); };

  // ---------- a usage limit: the next account, offered in Needs you or taken at once (lib/main-limit.js) ----------
  function nextAccount(from, model = own().id) {
    const a = accountsNow();
    if (!a || typeof a.next !== 'function') return { action: 'wait', account: null };
    return callSafe(() => a.next({ model, current: from }), { action: 'wait', account: null }) || { action: 'wait', account: null };
  }
  const pausedNow = () => { const needs = needsNow(); return Boolean(needs) && callSafe(() => needs.list(), []).some(mainLimit.isMainLimit); };
  // A turn stopped, so the main orb's usage limit is over and its line leaves by itself.
  function limitOver() {
    const needs = needsNow();
    if (!needs) return;
    for (const id of mainLimit.limitOver(callSafe(() => needs.list(), []))) {
      Promise.resolve().then(() => needs.act(id, 'dismiss')).then(() => told(), e => problem(`The main orb could not take its usage-limit line out of Needs you (${why(e)}).`));
    }
  }
  // The account its Claude Code started on is marked out; it moves at once, or the next account is offered.
  function limited() {
    const a = accountsNow(), from = hub.ranOn || accountNow();
    const r = mainLimit.limited({ from, own: own(), choice: nextAccount(from.id), accounts: accountList() });
    if (r.markOut && a && typeof a.markOut === 'function') callSafe(() => a.markOut(r.markOut.account, r.markOut.model));
    if (r.switchTo && switchTo(r.switchTo.id)) { answer(r.answer); goOn(); return; }
    const needs = needsNow(), added = r.line && needs ? callSafe(() => needs.add(r.line), null) : null;
    if (r.line && (!added || !added.ok)) tellOnce(S, r.line.text);
    answer(r.answer);
  }
  // On the account it moved to, its Claude Code starts again in the same conversation and goes on once ready; a start
  // that is refused is said, and its Terminal tab shows why.
  function goOn() {
    const r = session.restart();
    if (r.ok) session.own(mainLimit.SAY.continue); else tellOnce(S, r.error);
    told();
  }
  // Switch account on the main orb's own line moves it.
  function mainAccountButton(line, button) {
    const id = mainLimit.accountButton(line, button);
    if (!id || !switchTo(id)) return;
    answer(mainLimit.movedWords(accountNow().label, false));
    goOn();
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
  // after a guessed wait. An orb whose Claude Code could not start is given nothing, and the answer says why. A start may
  // wait for free memory (r.held, CTX decision 11): its words wait with it.
  const ensureStarted = r => {
    if (r.term || r.held) return '';
    const refused = S.startTerm(r, TERM_COLS, TERM_ROWS, { mayHold: true });
    return r.term || r.held ? '' : (typeof refused === 'string' ? refused : '');
  };
  const heldSay = (r, job) => `Started ${r.boardName}. It waits for free memory${job ? ', then takes the job' : ''}.`;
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
  function openModel(a, job, account = '') {
    const m = models().find(x => x.id === a);
    if (!m) return { error: `There is no model called ${hubChat.clip(a, 40) || 'that'}. Ids: ${models().map(x => x.id).join(', ')}.` };
    const refused = notConnected(m), words = typable(job);
    if (refused || words.error) return { error: refused || words.error };
    const r = S.openOrb(a, { quiet: true });
    if (!isObj(r)) return { error: `${m.name} could not open.` };
    const moved = account ? onAccount(r, account) : '';
    if (moved) return { error: moved };
    const no = ensureStarted(r);
    if (!r.term && !r.held) return notStarted(r, no, words.text);
    if (words.text) S.typeWhenReady(r, words.text, { enter: true });
    return { say: r.held ? heldSay(r, words.text) : `Started ${r.boardName}${words.text ? ' and gave it the job.' : '.'}`, ...(str(r.orbId) ? { orb: r.orbId } : {}) };
  }
  // A new orb goes on the account a person picked on a paired device (ctx.hub.open; hubctl.js never names one, RM S1),
  // by the accounts part's own switch, before it starts. A first start keeps the small orb for Needs you, else it closes.
  function onAccount(r, id) {
    const a = accountsNow(), got = a && typeof a.switchOrb === 'function' ? callSafe(() => a.switchOrb(r, id), null) : null;
    if (isObj(got) && got.firstStart) return str(got.say) || 'That account needs one first start in Terminal on the computer.';
    const said = isObj(got) ? str(got.error) : 'The accounts part is not running, so the orb did not start on that account.';
    if (said) callSafe(() => r.win.close());
    return said;
  }
  function tell(name, text) {
    const r = find(name), words = typable(text);
    if (!r) return noOrb(name);
    if (words.error || !words.text) return { error: words.error || 'Say what to tell it.' };
    const refused = ensureStarted(r);
    if (!r.term && !r.held) return notStarted(r, refused, words.text);
    S.typeWhenReady(r, words.text, { enter: true });
    return { say: r.held ? heldSay(r, true) : `Sent to ${r.boardName}.` };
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
    win.on('focus', () => sizes().used(termSizes.MAIN));   // the computer used again: a phone showing its terminal gives the size back
    // Windows restarting, shutting down or signing out ends the app without its quit; the main orb stops as it would
    // for one, so every message not yet typed stays in hub.json for the next start.
    win.on('session-end', () => stopForQuit());
    if (!SMOKE) start();
    return win;
  }
  // Its Claude Code starts, or is resized when it runs, with the brief written first.
  function start(p) {
    writeBrief();
    const r = session.start(isObj(p) ? p : {});
    told();
    return r;
  }
  // The page's start. In the self-check Claude Code starts only through ctx.hub.start(); until then the page's size is kept.
  // The page's size is the computer's own: a paired phone showing its terminal gives it back.
  function pageStart(p) {
    const g = gridOf(p);
    if (g) sizes().computer(termSizes.MAIN, g);
    if (!SMOKE || hub.asked) return start(g || {});
    if (g) session.resize(g.cols, g.rows);
    return { ok: true, started: false };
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
  // The page hears that its state or its feed changed, once a turn of the event loop; terminal output at once.
  const sendPage = (name, payload) => { if (live() && typeof S.send === 'function') callSafe(() => S.send('hub', name, payload)); };
  function told() {
    if (hub.told || !live()) return;
    hub.told = true;
    setImmediate(() => { hub.told = false; sendPage('hub', { at: Date.now() }); });
  }
  function feedTold() {
    if (hub.feedTold || !live()) return;
    hub.feedTold = true;
    setImmediate(() => { hub.feedTold = false; sendPage('hub.feed', { at: session.feedAt() }); });
  }

  // ---------- what the page and the phone read ----------
  const talkKey = () => { const e = isObj(S.engine) ? S.engine : {}; return str(e.talkKey).replace(/([a-z])([A-Z0-9])/g, '$1 $2'); };
  // The tab at open: the last used, else the look's view, else Plain.
  const tabNow = () => chat.meta().tab || (hubChat.TABS.includes(str((config().look || {}).view)) ? config().look.view : 'plain');
  function pageState() {
    const needs = needsView(), f = session.facts();
    return {
      v: 2, person: { id: str(person().id), name: owner(), color: str(person().color) }, space: spaceNow(), view: viewNow(), spaces: spaces(),
      busy: f.busy, driving: f.driving, paused: pausedNow(), queued: chat.queued(), needs: needs.slice(-NEEDS_SHOWN), needsCount: needs.length,
      glow: needs.length ? 'needs' : f.busy ? 'working' : '', look: isObj(config().look) ? config().look : null, talkKey: talkKey(), account: accountNow().label, model: mainModel.view(),
      orbs: look().map(o => ({ key: o.key, name: o.name, model: o.model, color: o.color, number: o.number, state: o.state })),
      tab: tabNow(), waiting: f.waiting, term: session.termState(), feedAt: session.feedAt(), links: LINKS,
    };
  }
  function state() {
    const f = session.facts(), t = session.termState();
    return { busy: f.busy, space: spaceNow(), view: viewNow(), queued: chat.queued(), paused: pausedNow(), account: chat.meta().account, waiting: f.waiting,
      running: t.running, ready: t.ready, usage: { account: accountNow().id, at: f.usage.at, windows: f.usage.windows.map(w => ({ ...w })) } };
  }
  function setTab(p) {
    const tab = isObj(p) ? p.tab : '';
    if (!hubChat.TABS.includes(tab)) return { error: SAY.tab };
    chat.set({ tab });
    return { ok: true, tab };
  }
  const keysOf = p => (isObj(p) && typeof p.data === 'string' && p.data && p.data.length <= KEYS_MAX ? p.data : '');
  const gridOf = p => (isObj(p) && [p.cols, p.rows].every(n => typeof n === 'number' && Number.isFinite(n)) ? { cols: p.cols, rows: p.rows } : null);

  // ---------- what the main orb is on, only where its message was written ----------
  // A workspace's mailbox hears the words of the message the main orb works on only when that message was written in
  // that workspace. Asked without a space (as 40-sync asks today), only when exactly one workspace is set up and the
  // message was written in it.
  function doingFor(space) {
    const t = session.current();
    if (!t || t.space === 'personal') return '';
    const ids = workspaces().map(w => w.id);
    const wanted = space === undefined ? (ids.length === 1 ? ids[0] : '') : str(space);
    return wanted && wanted === t.space ? hubChat.clip(t.text, DOING_MAX) : '';
  }
  // The orbs on this computer: a personal orb hears every message, as its context never leaves the computer; a
  // workspace's orb only a message written in its own workspace, as what it writes may reach that workspace.
  function contextFor(q) {
    const t = session.current();
    if (!t) return null;
    const orbSpace = isObj(q) && isObj(q.orb) && str(q.orb.workspace) ? q.orb.workspace : 'personal';
    return orbSpace === 'personal' || orbSpace === t.space ? { main: hubChat.clip(t.text, DOING_MAX) } : null;
  }

  // Its terminal's size and a paired phone's keys into it (lib/term-size.js, PT): the computer's page and window, or a phone.
  const sizes = () => termSizes.sizesIn(S);
  if (isObj(S.termSize) && typeof S.termSize.attach === 'function') S.termSize.attach(termSizes.MAIN, termSizes.mainDoor(session, k => mainModel.keys(k)));
  // ---------- doors, settings and the bus ----------
  const mine = caller => !isObj(caller) || !caller.win || caller.win === hub.win;
  function door(name, fn) {
    if (!isObj(S.doors) || typeof S.doors.handle !== 'function') return;
    S.doors.handle(name, ['hub'], (payload, caller) => (mine(caller) ? fn(payload) : { error: `The ${name} door answers only the main orb's own window.` }));
  }
  const say = (text, meta) => session.say(text, isObj(meta) && meta.from === 'phone' ? 'phone' : 'person');
  door('hub.state', () => pageState());
  door('hub.say', p => say(isObj(p) ? p.text : '', { from: 'person' }));
  door('hub.feed', () => session.feed());
  door('hub.tab', p => setTab(p));
  door('hub.term.start', p => pageStart(p));
  door('hub.term.write', p => { const k = keysOf(p); if (!k) return { error: SAY.keys }; sizes().used(termSizes.MAIN, k); const r = session.write(k); if (r && r.ok) mainModel.keys(k); return r; });   // keys its model switch counts (MS)
  door('hub.term.resize', p => { const g = gridOf(p); return g ? sizes().computer(termSizes.MAIN, g) || session.resize(g.cols, g.rows) : { error: SAY.grid }; });
  door('hub.term.replay', () => session.replay());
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
  door('hub.models', () => mainModel.menu());
  door('hub.switchModel', p => mainModel.pick(p));
  settingsModel.of(S).addSection({ id: 'main', title: 'Main orb', order: 70, say: 'The main orb holds Needs you, Plain and its terminal. New orbs join the space it shows.',
    rows: () => [
      { key: 'main.space', label: 'Space', kind: 'choice', value: spaceNow(), options: spaces().map(s => ({ value: s.id, label: s.label })), apply: (c, v) => ({ ...c, space: v }),
        say: 'The space the main orb shows. Orbs opened from now on join it.' },
      { key: 'main.account', label: 'Account', kind: 'shown', value: accountNow().label, say: 'A usage limit offers the next account in Needs you.' },
      { key: 'main.model', label: 'Model', kind: 'shown', value: own().name, say: 'Switch it from the model menu beside Main orb. It keeps its chat.' },
    ] });
  if (isObj(S.context) && typeof S.context.addSource === 'function') S.context.addSource(q => contextFor(q));
  if (isObj(S.bus) && typeof S.bus.on === 'function') {
    ['config', 'status', 'orb-open', 'orb-closed', 'models', 'engine'].forEach(event => S.bus.on(event, () => { writeBrief(); told(); }));
    S.bus.on('quit', () => stopForQuit());
  }

  return {
    // For a paired device's routes (RM): the doors' own functions, and open on the account a person picked.
    stop: () => stopTurn(), models: () => mainModel.menu(), switchModel: p => mainModel.pick(p), setSpace: p => setSpace(p), press: p => press(p),
    open: p => { const q = isObj(p) ? p : {}; return openModel(str(q.model), str(q.text).trim(), str(q.account)); },
    show, window: () => hub.win, page: () => fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8'), look, brief: () => brief(), act, account: () => chat.meta().account,
    state, say, chat: limit => chat.list(limit), tell: (name, words) => tell(name, words), doing: space => doingFor(space),
    start: () => { hub.asked = true; return start(); }, feed: () => session.feed(), termTap: () => session.tap(),
    // Restart all terminals (parts/78-restart.js): its Claude Code again on its own chat (or, with {fresh: true}, a new
    // one when that chat was never saved), the chat it would resume, its terminal and its turn as they are, and the words
    // typed in its Terminal that wait unsent in its prompt, which hold its restart.
    restartTerm: p => session.restart(p), chatId: () => str(chat.meta().session),
    termState: () => session.termState(), facts: () => session.facts(), unsent: () => mainModel.unsent(),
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
