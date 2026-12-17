'use strict';
// The phone. When the phone page is on in settings, this part runs the phone listener (lib/phone-server.js) on
// 127.0.0.1 at config.phone.port and publishes it inside the person's tailnet through P12's library (lib/tailscale.js),
// at https://<MagicDNS name>:<httpsPort>/phone. It only ever calls that library, which runs `tailscale status`,
// `tailscale serve status` and the one `tailscale serve --bg` for the phone port, never funnel. A setup step the person
// has to take (HTTPS certificates, an administrator, another site on the port) is said once as a notice, and Tailscale
// is asked again now and then, so the page is published by itself once that step is done.
// Settings, Devices shows Connect your phone (lib/phone-connect.js): each step checked by itself and only the next one
// shown, ending in a QR code of the phone page's address and a six-digit pairing code; phone.json keeps only hashes.
// While the page is off, the card reads `tailscale status` only; while it is on, the publishing above reads it.
// ctx.asks (lib/asks.js) is the asks waiting for Approve in <data>/guard-asks, which the phone shows and answers.
// Each open orb's terminal output is tapped from the part's start (lib/term-taps.js, read-only), so the phone's
// Terminal tab can show what an orb said before the phone looked.
// A paired device is a remote of this computer (briefs/RM.md): the listener also answers the remote's routes, Settings,
// Context, New orb and an orb's controls (lib/remote-routes.js) and an orb's helpers (lib/remote-helper-routes.js).
// In the self-check nothing listens until ctx.phone.listen is called, and Tailscale is never asked.
const path = require('path');
const phoneAuth = require('../lib/phone-auth');
const tailscale = require('../lib/tailscale');
const asksLib = require('../lib/asks');
const connect = require('../lib/phone-connect');
const settingsModel = require('../lib/settings-model');
const { lastSeenText } = require('../lib/phone-view');
const { createPhoneServer, readPhone, writePhone, SAY: SERVER_SAY } = require('../lib/phone-server');
const { createTermTaps } = require('../lib/term-taps');
const remoteRoutes = require('../lib/remote-routes');
const helperRoutes = require('../lib/remote-helper-routes');

/** The route modules the phone listener answers after its own and the orb routes: the remote's, then the helpers'. */
const REMOTE_MODULES = Object.freeze([remoteRoutes, helperRoutes]);

const RECHECK_MS = 5 * 60 * 1000;          // while the page is not published, Tailscale is asked again this often
const SETTLED_MS = 30 * 60 * 1000;         // and once it is, now and then in case its name or the serve config changed
const LOOK_STALE_MS = 15 * 1000;           // the card looks again when settings are read and its last look is older
const DEVICES_MAX = 8;
const DEFAULTS = Object.freeze({ enabled: false, port: 47318, httpsPort: 8443 });
const SAY = Object.freeze({
  section: 'Your phone shows your orbs, Needs you and the main orb, texts any of your orbs, and takes your Approve for sends, spends and the steps an orb asks about on the screen, inside your tailnet only.',
  toggle: 'Runs the phone page on this computer and publishes it in your tailnet with Tailscale. Off, the phone cannot reach Covort.',
  inUse: port => `The phone port ${port} is used by another program, so the phone page is off. Choose another phone port in config.json.`,
  noListen: e => `The phone page could not start (${e}).`,
  noFile: 'The phone part needs the app\'s data folder.',
  noBrowser: 'Covort could not open the Tailscale page, so open login.tailscale.com/admin/dns in your browser.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

function phoneConfig(ctx) {
  const p = isObj(ctx.config) && isObj(ctx.config.phone) ? ctx.config.phone : {};
  return { ...DEFAULTS, ...p, enabled: p.enabled === true };
}

function problem(state, line) {
  const list = Array.isArray(state.ctx.problems) ? state.ctx.problems : null;
  if (list && line && !list.includes(line)) list.push(line);
}

// phone.json as it is now. While it cannot be read, nothing is written back (unreadable), so a passing error never
// unpairs the phones it holds.
const readOf = state => readPhone(state.file, line => problem(state, line));

function notice(state, line) {
  if (!line || state.said.has(line)) return;
  state.said.add(line);
  try { state.ctx.notice(line); } catch (e) { problem(state, `Covort could not show a notice about the phone (${why(e)}).`); }
}

// An open settings page draws the card again whenever what it shows changed.
function tellSettings(state) {
  const seen = JSON.stringify({ t: state.tailnet, s: state.setup, u: state.url });
  if (seen === state.toldSettings) return;
  state.toldSettings = seen;
  try { state.ctx.send('settings', 'settings.changed', {}); } catch { /* no settings page is open */ }
}

// ---------- the listener ----------

function serverOf(state) {
  if (state.server) return state.server;
  state.server = createPhoneServer({
    ctx: state.ctx, file: state.file, now: state.d.now, dnsName: () => state.dns, httpsPort: () => phoneConfig(state.ctx).httpsPort,
    report: line => problem(state, line), taps: state.taps, modules: REMOTE_MODULES,
  });
  return state.server;
}

async function listen(state, port) {
  const server = serverOf(state);
  if (server.port()) return { port: server.port() };
  return server.listen({ port });
}

async function close(state) {
  const server = state.server;
  state.server = null;
  state.dns = '';
  if (server) await server.close();
}

// ---------- Tailscale: through P12's library only ----------

function runnerOf(state) {
  if (typeof state.d.runner === 'function') return state.d.runner;
  return tailscale.runner(tailscale.find({ tools: isObj(state.ctx.tools) ? state.ctx.tools : {} }));
}

const installed = state => typeof state.d.runner === 'function' || Boolean(tailscale.find({ tools: isObj(state.ctx.tools) ? state.ctx.tools : {} }));

async function outcomeOf(state, exec, httpsPort, port) {
  const st = await tailscale.status(exec);
  state.dns = st.dnsName;
  state.tailnet = st;
  const served = st.running && st.dnsName && st.certsOn ? await tailscale.serveStatus(exec) : { entries: [], denied: false };
  const p = tailscale.plan({ status: st, entries: served.entries, denied: served.denied, httpsPort, phonePort: port });
  state.url = p.url;
  return p.state === 'publish' ? tailscale.publish(exec, httpsPort, port) : { state: p.state, steps: p.steps };
}

async function publish(state, port) {
  const { httpsPort } = phoneConfig(state.ctx);
  let outcome;
  try { outcome = await outcomeOf(state, runnerOf(state), httpsPort, port); } catch (e) {
    outcome = { state: 'no-tailscale', steps: `Covort could not ask Tailscale about the phone page (${why(e)}).` };
  }
  state.setup = outcome;
  tellSettings(state);
  const data = readOf(state);
  if (data.unreadable) return outcome;   // the next look at Tailscale saves the setup and says its step
  const told = tailscale.noticeFor(data.setup, outcome, state.d.now());
  writePhone(state.file, { ...data, setup: told.setup });
  if (told.say) notice(state, told.say);
  return outcome;
}

// While the page is off, the card's own look: `tailscale status` and nothing else.
async function look(state) {
  if (state.ctx.SMOKE || state.stopped || state.looking || phoneConfig(state.ctx).enabled) return;
  state.looking = true;
  state.lookedAt = state.d.now();
  try {
    state.tailnet = installed(state) ? await tailscale.status(runnerOf(state)) : null;
  } catch (e) {
    state.tailnet = { running: false, dnsName: '', certsOn: false, phones: 0, problem: `Covort could not run Tailscale (${why(e)}).` };
  } finally { state.looking = false; }
  tellSettings(state);
}

function schedule(state, ms) {
  if (state.timer) state.d.clearTimeout(state.timer);
  state.timer = null;
  if (state.stopped || !ms) return;
  state.timer = state.d.setTimeout(() => { state.timer = null; follow(state); }, ms);
  if (state.timer && typeof state.timer.unref === 'function') state.timer.unref();
}

// The phone page as config.json says: listening and published while it is on, closed while it is off.
async function followNow(state) {
  const cfg = phoneConfig(state.ctx);
  if (state.stopped || state.ctx.SMOKE) return;
  if (!cfg.enabled) { schedule(state, 0); state.setup = null; await close(state); await look(state); return; }
  const want = Number.isInteger(state.d.port) ? state.d.port : cfg.port;
  if (state.server && state.listenedFor !== want) await close(state);
  try {
    const { port } = await listen(state, want);
    state.listenedFor = want;
    const outcome = await publish(state, port);
    schedule(state, outcome.state === 'ok' ? SETTLED_MS : RECHECK_MS);
  } catch (e) {
    await close(state);
    notice(state, e && e.code === 'EADDRINUSE' ? SAY.inUse(want) : SAY.noListen(why(e)));
  }
}

function follow(state) {
  state.queue = state.queue.then(() => followNow(state)).catch(e => problem(state, `The phone part could not follow its setting (${why(e)}).`));
  return state.queue;
}

// ---------- pairing and the paired phones ----------

function newCode(state) {
  const data = readOf(state);
  if (data.unreadable) return { error: SERVER_SAY.unreadPhones };
  const t = state.d.now();
  const made = phoneAuth.newCode(t, undefined, data.code);
  if (made.error) return { error: made.error };
  writePhone(state.file, { ...data, code: made.state });
  state.code = { code: made.code, until: made.state.until };
  return { ...state.code };
}

function devices(state) {
  return readOf(state).devices.map(d => ({ id: d.id, name: d.name, pairedAt: d.pairedAt, lastSeen: d.lastSeen }));
}

function revoke(state, id) {
  const data = readOf(state);
  if (data.unreadable) return { ok: false, why: SERVER_SAY.unreadPhones };
  const devicesLeft = phoneAuth.revoke(data.devices, id);
  writePhone(state.file, { ...data, devices: devicesLeft });
  return { ok: devicesLeft.length < data.devices.length };
}

// ---------- settings: Connect your phone ----------

// What each of the card's buttons does.
function actions(state) {
  const ctx = state.ctx;
  return {
    check: () => (phoneConfig(ctx).enabled ? follow(state) : look(state)),
    'open-dns': async () => {
      if (ctx.SMOKE) return;
      try { await state.d.openUrl(connect.DNS_PAGE); } catch { throw new Error(SAY.noBrowser); }
    },
    'turn-on': () => ctx.setConfig({ ...ctx.config, phone: { ...(isObj(ctx.config.phone) ? ctx.config.phone : {}), enabled: true } }),
    'make-code': () => { const r = newCode(state); if (r.error) throw new Error(r.error); },
  };
}

function factsOf(state, cfg, paired, now) {
  const code = state.code && state.code.until > now ? state.code : null;
  return {
    smoke: state.ctx.SMOKE === true, installed: state.ctx.SMOKE === true || installed(state), tailnet: state.tailnet, enabled: cfg.enabled,
    setup: state.setup, url: state.setup && state.setup.state === 'ok' ? state.url : '', paired: paired.length, code, full: paired.length >= DEVICES_MAX,
  };
}

function rows(state) {
  const cfg = phoneConfig(state.ctx);
  const now = state.d.now();
  const stale = !state.lookedAt || now - state.lookedAt > LOOK_STALE_MS;
  if (!cfg.enabled && stale && !state.ctx.SMOKE) look(state);
  const paired = devices(state);
  const acts = actions(state);
  const card = connect.connectRows(factsOf(state, cfg, paired, now)).map(({ act, ...row }) => (act ? { ...row, run: acts[act] } : row));
  return [
    ...card,
    ...(cfg.enabled ? [{ key: 'phone.enabled', label: 'Phone page', kind: 'toggle', value: true, say: SAY.toggle }] : []),
    ...paired.map(d => ({ key: `phone.remove.d${d.id}`, label: d.name, kind: 'button', value: 'Remove', say: lastSeenText(d.lastSeen, now),
      run: () => { const r = revoke(state, d.id); if (r.why) throw new Error(r.why); } })),
  ];
}

// ---------- start ----------

const openExternal = url => require('electron').shell.openExternal(url);

/**
 * Starts the phone part: ctx.phone, ctx.asks, Connect your phone in settings, and the listener while the phone page is on.
 * @param {object} ctx the shell context
 * @param {{now?: Function, runner?: Function, port?: number, setTimeout?: Function, clearTimeout?: Function,
 *   openUrl?: (url: string) => Promise<void>}} [deps] stand-ins for tests: the clock, the Tailscale runner (never the
 *   real one in a test), the port the part listens on instead of config.phone.port, the timer, and how a web page opens
 * @returns {object} ctx.phone
 */
function start(ctx, deps = {}) {
  if (!isObj(ctx) || !path.isAbsolute(String(ctx.dataDir || ''))) throw new Error(SAY.noFile);
  const d = { now: Date.now, setTimeout, clearTimeout, openUrl: openExternal, ...(isObj(deps) ? deps : {}) };
  const state = {
    ctx, d, file: path.join(ctx.dataDir, 'phone.json'), server: null, listenedFor: null, dns: '', url: '', setup: null, code: null,
    tailnet: null, lookedAt: 0, looking: false, toldSettings: '', timer: null, queue: Promise.resolve(), stopped: false, said: new Set(),
    taps: createTermTaps({ bus: ctx.bus, now: d.now, report: line => problem({ ctx }, line) }),
  };
  ctx.asks = asksLib.createAsks({ dir: path.join(ctx.dataDir, asksLib.ASK_DIR), now: d.now });
  ctx.asks.sweep();
  ctx.phone = Object.freeze({
    listen: (o = {}) => listen(state, isObj(o) && Number.isInteger(o.port) ? o.port : phoneConfig(ctx).port),
    close: () => close(state),
    url: () => (state.setup && state.setup.state === 'ok' ? state.url : ''),
    port: () => (state.server ? state.server.port() : 0),
    newCode: () => newCode(state),
    devices: () => devices(state),
    revoke: id => revoke(state, id),
    setup: () => (state.setup ? { ...state.setup } : null),
  });
  settingsModel.of(ctx).addSection({ id: 'phone', title: 'Phone', group: 'devices', order: 80, say: SAY.section, rows: () => rows(state) });
  // Only a change to the phone's own settings is followed: every other save (60 a minute from a paired device) would
  // otherwise run Tailscale each time, past Check again's limit (RM check S12).
  let seen = JSON.stringify(phoneConfig(ctx));
  ctx.bus.on('config', () => { const now = JSON.stringify(phoneConfig(ctx)); if (now !== seen) { seen = now; follow(state); } });
  ctx.bus.on('quit', () => { state.stopped = true; schedule(state, 0); close(state); state.taps.close(); });
  follow(state);
  return ctx.phone;
}

module.exports = { start, REMOTE_MODULES };
