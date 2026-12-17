// page-safe
// What the Covort home shows, as plain data (parts/85-home.js gives it to app.html through the home.state door). The
// main orb comes first, in a card of its own: its name, one line on what it does, its Needs you count, the glow of its
// state, a line that says when its terminal waits for a key, and one button that brings its window forward or opens
// it. The orbs now running come next as sub orbs, each with its own glass colour (its model's only when it has none),
// its name, its number and its state in a word. Five
// entries open Settings at Account, Preferences, Devices, Workspace and Context through the settings.open door, or at
// its top through the tray's Settings item while that door is
// missing or refuses this window. While memory is low and new work is held (parts/45-memory.js), a line says so, with
// how many wait and Let them run now. In a page this is window.AidinalHome, which the home uses to draw itself before the
// shell answers; in Node it is required like any other module.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.AidinalHome = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SECTIONS = Object.freeze(['account', 'preferences', 'devices', 'workspace', 'context']);
  const MAIN_NAME = 'Main orb';
  const NAME_MAX = 40;
  const MEMORY_MAX = 240;                    // the memory line's sentence; its count and button are shorter still
  const LET_RUN = 'Let them run now';
  const NO_COLOR = '#64748b';                // a sub orb whose model has no colour gets the quiet slate glass
  const HEX = /^#[0-9a-f]{6}$/i;
  const SETTINGS_DOOR = 'settings.open';
  const SETTINGS_ITEM = 'Settings';
  const STATE_WORDS = Object.freeze({ working: 'Working', waiting: 'Needs you', done: 'Done', idle: 'Ready', off: 'Not started' });
  // What the main orb's Claude Code can wait for in its terminal that only a key there answers (lib/main-watch.js): a
  // key, a picker or a sign-in. A question is answered in its Plain tab, so it is not one.
  const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);
  const SAY = Object.freeze({
    main: 'It holds Needs you, Plain and Terminal, and runs your orbs in plain English.',
    quiet: 'Nothing needs you right now.',
    working: 'Working on your message.',
    keyWait: 'Waiting for a key in its terminal.',
    bringForward: 'Bring the main orb forward',
    open: 'Open the main orb',
    newOrb: 'Start a new orb',
    settings: 'Settings',
    noSettings: 'Settings is not running, so it cannot open.',
    noSection: 'Settings has no section by that name.',
  });
  const ENTRY_SAY = Object.freeze({
    account: 'See who is signed in, each account as Yours or Pooled, and its usage.',
    preferences: 'Set the look, the keys and how orbs start.',
    devices: 'See this computer, your phone and your teammates\' computers.',
    workspace: 'Set up a workspace to share notes and orbs with your team.',
    context: 'Read what every orb is told.',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const count = v => (Number.isInteger(v) && v >= 0 ? v : 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
  const clip = s => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 3).trimEnd()}...` : s);
  const titleOf = id => str(id).split(/[-_\s]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  const listed = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

  // What the main orb's terminal waits for a key about: one of KEY_WAITS, or '' for none or while it is not running.
  const keyWaitOf = f => (f.running !== false && KEY_WAITS.includes(f.waiting) ? f.waiting : '');

  function statusOf(waiting, needsCount, busy) {
    if (waiting) return SAY.keyWait;                 // nothing typed goes in until a key answers it, so it comes first
    if (needsCount) return `${plural(needsCount, 'thing needs', 'things need')} you.`;
    return busy ? SAY.working : SAY.quiet;
  }

  /**
   * The main orb's card.
   * @param {{needsCount?: number, busy?: boolean, open?: boolean, waiting?: string, running?: boolean}} facts open: its
   *   window is there and shown; waiting: what its terminal waits for ('keys', 'picker', 'auth', 'question' or ''); running:
   *   false only when its terminal is not running (left out, it counts as running)
   * @returns {{name: string, say: string, needsCount: number, glow: string, status: string, button: string, open: boolean,
   *   waiting: string}} waiting is 'keys', 'picker' or 'auth' while only a key in its terminal answers it, else ''
   */
  function mainCard(facts) {
    const f = isObj(facts) ? facts : {};
    const needsCount = count(f.needsCount), open = f.open === true, waiting = keyWaitOf(f);
    const busy = f.busy === true && !waiting;
    // Its ring is orange because it is the main orb (PF2.4): its Needs you count says it needs you, so its glow is never
    // a second orange one, only its work.
    const glow = busy ? 'working' : 'idle';
    const status = statusOf(waiting, needsCount, busy);
    return { name: MAIN_NAME, say: SAY.main, needsCount, glow, status, button: open ? SAY.bringForward : SAY.open, open, waiting };
  }

  /**
   * The orbs now running, as sub orbs: key, name (its model's when it has none), model, its own glass colour, its number
   * among the orbs of its model (0 when it has none), state and the state's word.
   * @param {Array<object>} list what ctx.hub.look() gives
   * @returns {Array<{key: string, name: string, model: string, color: string, number: number, state: string, word: string}>}
   */
  function subOrbs(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(o => isObj(o) && str(o.key)).map(o => {
      const state = Object.prototype.hasOwnProperty.call(STATE_WORDS, o.state) ? o.state : 'idle';
      const model = clip(str(o.model).trim());
      const number = Number.isInteger(o.number) && o.number > 0 ? o.number : 0;
      return { key: o.key, name: clip(str(o.name).trim() || model), model, color: HEX.test(str(o.color)) ? o.color : NO_COLOR, number, state, word: STATE_WORDS[state] };
    });
  }

  function accountSay(f) {
    const name = isObj(f.person) ? str(f.person.name).trim() : '';
    return name ? `You are ${name}, with ${plural(count(f.accounts), 'account', 'accounts')} on this computer.` : ENTRY_SAY.account;
  }
  function devicesSay(f) {
    const phones = count(f.phones);
    return phones ? `This computer and ${plural(phones, 'phone', 'phones')} are linked.` : ENTRY_SAY.devices;
  }
  function workspaceSay(f) {
    const names = (Array.isArray(f.workspaces) ? f.workspaces : []).map(titleOf).filter(Boolean);
    return names.length ? `You work in ${listed(names)}.` : ENTRY_SAY.workspace;
  }

  /**
   * The five entries into Settings, each with one sentence from what is known.
   * @param {{person?: {name?: string}, accounts?: number, phones?: number, workspaces?: string[]}} facts
   * @returns {Array<{id: string, label: string, say: string, section: string}>}
   */
  function entries(facts) {
    const f = isObj(facts) ? facts : {};
    const say = { account: accountSay(f), preferences: ENTRY_SAY.preferences, devices: devicesSay(f), workspace: workspaceSay(f), context: ENTRY_SAY.context };
    return SECTIONS.map(id => ({ id, label: titleOf(id), say: say[id], section: id }));
  }

  /**
   * The line the home shows while memory is low (lib/memory-watch.js homeLine), cleaned, or null without a sentence.
   * @param {{say?: string, waiting?: string, button?: string}|null} line
   * @returns {{say: string, waiting: string, button: string}|null}
   */
  function memoryCard(line) {
    if (!isObj(line) || !str(line.say).trim()) return null;
    const cut = (s, n) => str(s).replace(/\s+/g, ' ').trim().slice(0, n);
    return { say: cut(line.say, MEMORY_MAX), waiting: cut(line.waiting, NAME_MAX), button: cut(line.button, NAME_MAX) || LET_RUN };
  }

  /**
   * Everything the home shows.
   * @param {{main?: object, orbs?: Array<object>, person?: object, accounts?: number, phones?: number, workspaces?: string[],
   *   memory?: object|null}} facts memory: the memory line while new work is held
   * @returns {{v: number, main: object, subs: Array<object>, entries: Array<object>, newOrb: string, settings: string,
   *   memory: object|null}}
   */
  function homeState(facts) {
    const f = isObj(facts) ? facts : {};
    return { v: 1, main: mainCard(f.main), subs: subOrbs(f.orbs), entries: entries(f), newOrb: SAY.newOrb, settings: SAY.settings, memory: memoryCard(f.memory) };
  }

  /**
   * The section a home.settings call asks for: '' for Settings at its top, a known section, or null for anything else.
   * @param {*} payload
   * @returns {string|null}
   */
  function sectionOf(payload) {
    if (payload === undefined || payload === null) return '';
    if (!isObj(payload)) return null;
    if (payload.section === undefined || payload.section === '') return '';
    return SECTIONS.includes(payload.section) ? payload.section : null;
  }

  // The tray's Settings item, which the settings part adds and which opens Settings at its top.
  function trayOpen(menus) {
    const tray = isObj(menus) && Array.isArray(menus.tray) ? menus.tray : [];
    const item = tray.find(i => isObj(i) && i.label === SETTINGS_ITEM && typeof i.click === 'function');
    if (!item) return { error: SAY.noSettings };
    try { item.click(); } catch (e) { return { error: `Settings could not open (${why(e)}).` }; }
    return { ok: true, section: '', via: 'tray' };
  }

  /**
   * Opens Settings at a section: through the settings.open door, as the calling page, when that door is there and
   * answers without an error; otherwise at its top through the tray's Settings item, so nothing breaks while the door is
   * missing.
   * @param {{doors?: object, menus?: object, section: string|null, sender?: object}} opts
   * @returns {Promise<{ok: true, section: string, via: string}|{error: string}>}
   */
  async function openSettings({ doors, menus, section, sender } = {}) {
    if (typeof section !== 'string') return { error: SAY.noSection };
    if (isObj(doors) && typeof doors.has === 'function' && doors.has(SETTINGS_DOOR) && typeof doors.run === 'function') {
      const r = await doors.run(SETTINGS_DOOR, section ? { section } : {}, sender);
      if (!(isObj(r) && r.error)) return { ok: true, section, via: SETTINGS_DOOR };
    }
    return trayOpen(menus);
  }

  return Object.freeze({ SECTIONS, MAIN_NAME, NAME_MAX, NO_COLOR, KEY_WAITS, SAY, mainCard, subOrbs, entries, memoryCard, homeState, sectionOf, openSettings });
});
