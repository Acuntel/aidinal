'use strict';
// Stand-ins for the remote's New orb and orb tools tests (RM6): a made-up page as the plug-in contract gives it
// (ui, setUi, get, post, load, openSheet, closeSheet, sending), answers by "METHOD /path", a clock whose timers fire
// only when a test says so, buttons with their data, and the models route's answer. Every name and number is made up.

/**
 * A page as RM.md section 5 has it. answers maps "GET /api/..." or "POST /api/..." to an answer {status, json} or a
 * function (body, calls) giving one; anything else answers 404.
 * @param {{ui?: object, answers?: object, onLoad?: (page: object) => void}} o
 */
function fakePage({ ui = {}, answers = {}, onLoad } = {}) {
  let current = { rm: {}, ...ui };
  const calls = [];
  const reply = (method, url, body) => {
    calls.push({ method, url, ...(body === undefined ? {} : { body }) });
    const a = answers[`${method} ${url}`];
    const r = typeof a === 'function' ? a(body, calls) : a;
    return Promise.resolve(r || { status: 404, json: { error: 'There is nothing here.' } });
  };
  const page = {
    get ui() { return current; },
    setUi(patch) { current = { ...current, ...patch }; page.paints += 1; },
    get: url => reply('GET', url),
    post: (url, body) => reply('POST', url, body),
    load() { page.loads += 1; if (typeof onLoad === 'function') onLoad(page); return Promise.resolve(); },
    openSheet(sheet, opener) { current = { ...current, sheet }; page.opened.push({ sheet, opener }); },
    closeSheet() { current = { ...current, sheet: null }; page.closed += 1; },
    sending(run) { page.sent += 1; return run(); },
    setState(state) { current = { ...current, state }; },
    calls, paints: 0, loads: 0, opened: [], closed: 0, sent: 0,
  };
  return page;
}

/** A clock whose timers wait until fire(); pending() lists the waits asked for. */
function fakeClock() {
  let next = 1;
  let timers = new Map();
  return {
    set(fn, ms) { const id = next; next += 1; timers = new Map([...timers, [id, { fn, ms }]]); return id; },
    clear(id) { timers = new Map([...timers].filter(([k]) => k !== id)); },
    pending: () => [...timers.values()].map(t => t.ms),
    async fire() {
      const all = [...timers.values()];
      timers = new Map();
      for (const t of all) await t.fn();
    },
  };
}

/** A clock whose timers fire on the next turn. */
const quickClock = Object.freeze({ set(fn) { setImmediate(fn); return 1; }, clear() {} });

/** A button the page would hand on: its data-act and data, and where it sits (closest). */
function button(act, data = {}, o = {}) {
  return { tagName: 'BUTTON', disabled: o.disabled === true, value: o.value, dataset: { act, ...data }, closest: () => o.root || null };
}

/** A part of the page holding a text box with the given id and words. */
const rootWith = (id, value) => ({ querySelector: sel => (sel === `#${id}` ? { value } : null) });

const ok = json => ({ status: 200, json });

/** The models route's answer (R6): three Claude models, four local ones, the memory, two spaces and three accounts. */
function modelsAnswer(over = {}) {
  return {
    v: 1, space: { id: 'personal', name: 'Personal' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    memory: { used: 18, total: 32 },
    items: [
      { id: 'fable', name: 'Fable', short: 'Fable', color: '#e2620e', kind: 'claude', goodAt: 'Planning a large change and careful work across many files.',
        cost: 'Uses the Claude plan\'s weekly limit.', size: 0, connected: true, why: '', download: false, pulling: false },
      { id: 'opus', name: 'Opus', short: 'Opus', color: '#7c3aed', kind: 'claude', goodAt: 'Hard reasoning and long coding jobs.',
        cost: 'Uses the Claude plan\'s weekly limit and the weekly Opus limit.', size: 0, connected: false, why: 'No account on this computer has Opus left now.', download: false, pulling: false },
      { id: 'sonnet', name: 'Sonnet', short: 'Sonnet', color: '#2563eb', kind: 'claude', goodAt: 'Routine coding and quick fixes.',
        cost: 'Uses the Claude plan\'s weekly limit and the weekly Sonnet limit.', size: 0, connected: true, why: '', download: false, pulling: false },
      { id: 'qwen27', name: 'Qwen 27B', short: 'Qwen 27B', color: '#0e9e90', kind: 'local', goodAt: 'Drafts and summaries.', cost: 'Free on this computer.', size: 29,
        connected: true, why: '', download: false, pulling: false, inMemory: true },
      { id: 'glm', name: 'GLM Flash', short: 'GLM Flash', color: '#0891b2', kind: 'local', goodAt: 'Fast drafts.', cost: 'Free on this computer.', size: 32,
        connected: true, why: '', download: false, pulling: false, inMemory: false },
      { id: 'coder', name: 'Qwen Coder', short: 'Qwen Coder', color: '#15803d', kind: 'local', goodAt: 'Small coding jobs.', cost: 'Free on this computer.', size: 51,
        connected: false, why: 'Qwen Coder is not on this computer yet.', download: false, pulling: true, percent: 42 },
      { id: 'oss120', name: 'GPT OSS', short: 'GPT OSS', color: '#be185d', kind: 'local', goodAt: 'Longer reasoning.', cost: 'Free on this computer.', size: 65,
        connected: false, why: 'GPT OSS needs more memory than this computer has.', download: false, pulling: false },
      { id: 'gemma4', name: 'Gemma Small', short: 'Gemma Small', color: '#64748b', kind: 'local', goodAt: 'Tiny tasks.', cost: 'Free on this computer.', size: 6,
        connected: false, why: 'Gemma Small is not on this computer yet.', download: true, pulling: false },
    ],
    accounts: [
      { id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', ready: true, say: '' },
      { id: 'sam-pro', label: 'Sam Pro', tag: 'Yours', group: 'yours', ready: false, say: 'It needs a first start at the computer.' },
      { id: 'brady-max', label: 'Brady Max', tag: 'Pooled, from Brady', group: 'pooled', ready: true, say: '' },
    ],
    ...over,
  };
}

module.exports = { fakePage, fakeClock, quickClock, button, rootWith, ok, modelsAnswer };
