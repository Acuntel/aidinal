'use strict';
// One computer-use tool call from an orb (or the main orb), from its arguments to its result. Each orb has its own
// latest screenshot, whose mapping every later point goes through (lib/computer-screen.js). Acting calls from every orb
// run one at a time, and the screen is read in the same turn as the act, so another orb cannot change what a click
// lands on in between. Covort's own windows, and an Approve window the guard has open, are never driven; while any
// Approve waits, nothing acts (as the guard's own rule). A send or a spend (lib/computer-rules.js) waits for Approve in
// Needs you (lib/computer-ask.js) with the lock let go, and the screen is read again before it acts. Stop halts the
// orb's action between any two steps and ends its Approve. Every failure is a result in a plain sentence, never a crash.
const tools = require('./computer-tools');
const screen = require('./computer-screen');
const rules = require('./computer-rules');
const actionsLib = require('./computer-actions');
const { units } = require('./computer-helper');

const CONTEXT_MS = 3000;
const OPEN_MS = 30000;
const TYPED_KEEP = 600;
const SAY = Object.freeze({
  busy: 'An Approve is waiting for the person, so Covort does not drive the screen until it is answered. Wait, then try again.',
  ownClick: 'That point is on one of Covort\'s own windows, which an orb never clicks. Take a new screenshot and pick a point outside them.',
  ownLook: 'That point is on one of Covort\'s own windows.',
  ownKeys: 'One of Covort\'s own windows has the keyboard, so nothing was typed. Click the window to type into first.',
  changed: 'The screen changed while Approve waited, so nothing was done. Take a new screenshot.',
  gone: 'The display this orb last saw is not connected any more, or changed its size. Take a new screenshot.',
  stopped: 'The person pressed Stop, so it stopped there. Wait for them before driving the screen again.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const sentence = e => { const m = String((e && e.message) || e || 'That did not work').trim(); return /[.?]$/.test(m) ? m : `${m}.`; };
const samePhys = (a, b) => isObj(a) && isObj(b) && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const POINTED = new Set(['click', 'move', 'scroll', 'element_at']);

/**
 * The tool calls for one start of Covort.
 * @param {{request: Function, displays: () => object[], capture: (shot: {display: object, mapping: object}) => Promise<string>,
 *   own: () => {pid?: number, handles?: number[], pids?: number[]}, guardOpen: () => boolean, asks: object, sleep?: Function}} deps
 *   request is the input helper's; displays gives lib/computer-screen.js displays(); capture gives a JPEG as base64
 * @returns {{call: (who: {key: string, name?: string, orbId?: string, model?: string, color?: string}, name: string, args: *) => Promise<object>,
 *   stop: (key: string) => void, forget: (key: string) => void}} who.model and who.color name the orb on the phone's ask
 */
function createRunner(deps) {
  const sleep = typeof deps.sleep === 'function' ? deps.sleep : actionsLib.sleep;
  const actions = actionsLib.createActions({ request: deps.request, sleep });
  let sessions = new Map();
  let chain = Promise.resolve();
  let raising = 0;                         // Approves decided on under the lock but not yet in Needs you

  // Each orb's own record, replaced whole on every change: its latest mapping, the display it was of, what it typed
  // into the window in front since its last click, and the controller its Stop aborts.
  function session(key) {
    if (!sessions.has(key)) sessions = new Map([...sessions, [key, Object.freeze({ mapping: null, phys: null, typed: '', abort: new AbortController() })]]);
    return sessions.get(key);
  }
  const update = (key, patch) => { sessions = new Map([...sessions, [key, Object.freeze({ ...session(key), ...patch })]]); };
  function locked(fn) {
    const run = chain.then(() => fn());
    chain = run.then(() => {}, () => {});
    return run;
  }
  const busyNow = () => Boolean(deps.guardOpen()) || deps.asks.pending() > 0 || raising > 0;

  // The mapping a point goes through: the orb's latest screenshot, else the primary display's whole screen.
  function mappingOf(key) {
    const s = session(key), list = deps.displays();
    if (!s.mapping) { const p = screen.pick(list); return p.error ? { error: p.error } : { mapping: screen.mapping(p.display) }; }
    const now = list.find(d => d.id === s.mapping.id);
    return now && samePhys(now.phys, s.phys) ? { mapping: s.mapping } : { error: SAY.gone };
  }

  function pointsOf(key, cmd) {
    const m = mappingOf(key);
    if (m.error) return m;
    const raw = cmd.tool === 'drag' ? [cmd.from, cmd.to] : POINTED.has(cmd.tool) ? [{ x: cmd.x, y: cmd.y }] : [];
    const pts = raw.map(p => screen.toPhysical(m.mapping, p.x, p.y));
    const bad = pts.find(p => !p.ok);
    return bad ? { error: bad.error } : { points: pts.map(p => ({ x: p.x, y: p.y })) };
  }

  // ---------- looking ----------

  async function screenshot(key, cmd) {
    const list = deps.displays();
    const p = screen.pick(list, cmd.display);
    if (p.error) return tools.error(p.error);
    const r = cmd.region ? screen.regionMapping(p.display, cmd.region) : { ok: true, mapping: screen.mapping(p.display) };
    if (!r.ok) return tools.error(r.error);
    const data = await deps.capture({ display: p.display, mapping: r.mapping });
    update(key, { mapping: r.mapping, phys: p.display.phys });
    return tools.image(data, screen.describe(r.mapping, list));
  }

  const appOf = w => rules.appName({ process: w.process, title: w.title });
  async function windowsNow() {
    const got = await deps.request('windows', {});
    return (Array.isArray(got.windows) ? got.windows : []).filter(w => isObj(w) && !rules.isOwn(w, deps.own()));
  }

  async function listWindows() {
    const list = await windowsNow();
    const front = list.find(w => w.front === true);
    const head = front ? `In front: ${rules.shown(front.title, 120)} (${appOf(front)}).` : 'No window is in front.';
    const rows = list.map(w => `- ${rules.shown(w.title, 120)} (${appOf(w)})${w.minimized ? ', minimized' : ''}`);
    const shown = deps.displays().map(d => `display ${d.n}${d.primary ? ' (primary)' : ''} ${d.phys.width} by ${d.phys.height} pixels`);
    return tools.text([head, 'Open windows:', ...rows, `Displays: ${shown.join('; ')}.`].join('\n'));
  }

  async function elementAt(key, cmd) {
    const t = pointsOf(key, cmd);
    if (t.error) return tools.error(t.error);
    const place = await readPlace('at', t.points[0]);
    if (rules.isOwn(place, deps.own())) return tools.text(SAY.ownLook);
    const el = isObj(place.element) ? place.element : {};
    const label = rules.shown(el.label || el.name, 60);
    const what = rules.isUnread(place) ? 'Covort could not read the control,' : `a ${rules.shown(el.type, 30) || 'control'} ${label ? `named "${label}"` : 'with no name'}`;
    return tools.text(`At ${cmd.x},${cmd.y}: ${what} in the window "${rules.shown(place.title, 120)}" (${rules.appName(place)}).`);
  }

  async function look(key, cmd, signal) {
    if (cmd.tool === 'screenshot') return screenshot(key, cmd);
    if (cmd.tool === 'list_windows') return listWindows();
    if (cmd.tool === 'element_at') return elementAt(key, cmd);
    await sleep(cmd.seconds * 1000, signal);
    return tools.text(`Waited ${cmd.seconds} second${cmd.seconds === 1 ? '' : 's'}.`);
  }

  // ---------- acting ----------

  // Where an action lands. A control the helper could not read in time (UI Automation is slow the first time a
  // browser or chat app is asked) is read once more before it is judged.
  async function readPlace(op, args) {
    const first = await deps.request(op, args);
    return rules.isUnread(first) ? deps.request(op, args) : first;
  }

  async function placeFor(cmd, points) {
    if (cmd.tool === 'type' || cmd.tool === 'key') return { places: [await readPlace('focus', {})] };
    if (cmd.tool === 'click' || cmd.tool === 'drag') return { places: await Promise.all(points.map(p => readPlace('at', p))) };
    return { places: [] };
  }

  function ownRefusal(cmd, places) {
    if (!places.some(p => rules.isOwn(p, deps.own()))) return '';
    return cmd.tool === 'type' || cmd.tool === 'key' ? SAY.ownKeys : SAY.ownClick;
  }

  // The same window, and the same control unless the one asked about could not be read: then the person approved a
  // press at that point in that window, whatever it turns out to be called.
  const sameTarget = (now, asked) => isObj(now) && isObj(asked) && now.hwnd === asked.hwnd
    && (rules.isUnread(asked) || str(isObj(now.element) && now.element.label) === str(isObj(asked.element) && asked.element.label));

  async function focusWindow(cmd) {
    const title = cmd.title.toLowerCase(), app = cmd.app.toLowerCase().replace(/\.exe$/, '');
    const hit = (await windowsNow()).find(w => (title && str(w.title).toLowerCase().includes(title)) || (app && str(w.process).toLowerCase().includes(app)));
    if (!hit) return tools.error(`No open window matches "${rules.shown(cmd.title || cmd.app, 60)}". Call list_windows to see what is open.`);
    const r = await deps.request('activate', { hwnd: hit.hwnd });
    const name = rules.shown(hit.title, 120);
    return r.front === false ? tools.error(`Windows did not let Covort bring ${name} to the front. Click it instead.`) : tools.text(`Brought ${name} to the front.`);
  }

  const DONE = Object.freeze({
    click: c => `${{ 2: 'Double-clicked', 3: 'Triple-clicked' }[c.clicks] || 'Clicked'} ${c.button} at ${c.x},${c.y}.`,
    move: c => `Moved to ${c.x},${c.y}.`,
    drag: c => `Dragged from ${c.from.x},${c.from.y} to ${c.to.x},${c.to.y}.`,
    scroll: c => `Scrolled ${c.direction} ${c.amount} at ${c.x},${c.y}.`,
    type: c => `Typed ${[...c.text].length} characters.`,
    key: c => `Pressed ${c.keys}.`,
  });

  async function perform(key, cmd, points, signal) {
    if (signal && signal.aborted) throw actionsLib.stopped();
    if (cmd.tool === 'open_app') { const r = await deps.request('open', { name: units(cmd.name) }, { timeoutMs: OPEN_MS }); return tools.text(`Opened ${rules.shown(r.opened || cmd.name, 120)}.`); }
    if (cmd.tool === 'focus_window') return focusWindow(cmd);
    if (cmd.tool === 'click') await actions.click(points[0], cmd, signal);
    if (cmd.tool === 'move') await actions.move(points[0], signal);
    if (cmd.tool === 'drag') await actions.drag(points[0], points[1], signal);
    if (cmd.tool === 'scroll') await actions.scroll(points[0], cmd.direction, cmd.amount, signal);
    if (cmd.tool === 'type') await actions.type(cmd.text, signal);
    if (cmd.tool === 'key') await actions.press(cmd.combo, signal);
    // What the orb typed since its last click or key: any key (Up, Ctrl+V, Backspace) can change the line, so after one
    // Covort no longer knows what an Enter would send or run.
    const sent = (cmd.tool === 'type' && /[\r\n]/.test(cmd.text)) || cmd.tool === 'key' || cmd.tool === 'click';
    const was = session(key).typed;
    update(key, { typed: sent ? '' : cmd.tool === 'type' ? (was + cmd.text).slice(-TYPED_KEEP) : was });
    return tools.text(DONE[cmd.tool](cmd));
  }

  async function readContext(place) {
    try { return await deps.request('context', { hwnd: place.hwnd }, { timeoutMs: CONTEXT_MS }); } catch { return {}; }
  }

  // One Approve, on the computer's Needs you and the phone: the line, and the shared ask with the orb's own colour.
  async function approve(who, a, place, tool, signal) {
    const context = a.why === 'run' || a.why === 'protected' ? {} : await readContext(place);
    const typed = session(who.key).typed;
    const build = id => rules.approvalLine({ ask: a, place, orbName: who.name, orbId: who.orbId, id, context, typed });
    const shared = rules.sharedAsk({ ask: a, place, orbName: who.name, orbId: who.orbId, model: who.model, color: who.color, tool, context, typed });
    return deps.asks.ask(build, { key: who.key, signal, shared });
  }

  async function act(who, cmd, signal) {
    if (busyNow()) return tools.error(SAY.busy);
    const t = pointsOf(who.key, cmd);
    if (t.error) return tools.error(t.error);
    const first = await locked(async () => {
      if (busyNow()) return { result: tools.error(SAY.busy) };
      const { places } = await placeFor(cmd, t.points);
      const own = ownRefusal(cmd, places);
      if (own) return { result: tools.error(own) };
      const a = rules.askFor(cmd, places[0], session(who.key).typed);
      if (!a) return { result: await perform(who.key, cmd, t.points, signal) };
      raising += 1;                        // set under the lock, so a call queued behind this one sees the Approve
      return { ask: a, places };
    });
    if (first.result) return first.result;
    let outcome;
    try { outcome = await approve(who, first.ask, first.places[0], cmd.tool, signal); } finally { raising -= 1; }
    if (outcome !== 'approve') return tools.error(rules.refusal(first.ask, outcome));
    return locked(async () => {
      if (deps.guardOpen()) return tools.error(SAY.busy);
      const { places } = await placeFor(cmd, t.points);
      if (!places.every((p, i) => sameTarget(p, first.places[i]))) return tools.error(SAY.changed);
      return perform(who.key, cmd, t.points, signal);
    });
  }

  function stop(key) {
    const s = sessions.get(key);
    if (s) { s.abort.abort(); update(key, { abort: new AbortController() }); }
    deps.asks.cancel(key);
  }

  return {
    async call(who, name, args) {
      const parsed = tools.parseCall(name, args);
      if (!parsed.ok) return tools.error(parsed.error);
      const w = isObj(who) ? { ...who, key: str(who.key) } : { key: '' };
      const signal = session(w.key).abort.signal;
      try {
        return tools.ACTS.has(parsed.command.tool) ? await act(w, parsed.command, signal) : await look(w.key, parsed.command, signal);
      } catch (e) {
        return tools.error(e && e.stopped ? SAY.stopped : sentence(e));
      }
    },
    stop,
    forget(key) {
      stop(key);
      sessions = new Map([...sessions].filter(([k]) => k !== key));
    },
  };
}

module.exports = { createRunner, SAY };
