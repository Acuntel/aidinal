'use strict';
// The phone. When the phone page is on in settings, this part runs the phone listener (lib/phone-server.js) on
// 127.0.0.1 at config.phone.port and publishes it inside the person's tailnet through P12's library (lib/tailscale.js),
// at https://<MagicDNS name>:<httpsPort>/phone. It only ever calls that library, which runs `tailscale status`,
// `tailscale serve status` and the one `tailscale serve --bg` for the phone port, never funnel. A setup step the person
// has to take (HTTPS certificates, an administrator, another site on the port) is said once as a notice, and Tailscale
// is asked again now and then, so the page is published by itself once that step is done. Pairing is a six-digit code
// made in settings and typed in the app on the phone; phone.json keeps only hashes. In the self-check nothing listens
// until ctx.phone.listen is called, and Tailscale is never asked.
const path = require('path');
const phoneAuth = require('../lib/phone-auth');
const tailscale = require('../lib/tailscale');
const settingsModel = require('../lib/settings-model');
const { lastSeenText } = require('../lib/phone-view');
const { createPhoneServer, readPhone, writePhone, SAY: SERVER_SAY } = require('../lib/phone-server');

const RECHECK_MS = 5 * 60 * 1000;          // while the page is not published, Tailscale is asked again this often
const SETTLED_MS = 30 * 60 * 1000;         // and once it is, now and then in case its name or the serve config changed
const DEVICES_MAX = 8;
const DEFAULTS = Object.freeze({ enabled: false, port: 47318, httpsPort: 8443 });
const SAY = Object.freeze({
  section: 'Your phone shows your orbs, Needs you and the main orb inside your tailnet only. Approving stays on the computer.',
  toggle: 'Runs the phone page on this computer and publishes it in your tailnet with Tailscale.',
  off: 'The phone page is off.',
  asking: 'Covort is asking Tailscale for the address of this computer.',
  smoke: 'The self-check never publishes the phone page.',
  pair: 'Makes a six-digit code to type in the Covort app on the phone. It works once, for 5 minutes.',
  code: 'Type this code in the Covort app on the phone. It works once, for 5 minutes.',
  full: 'Eight phones are paired already, so remove one first.',
  address: 'Open this address on the phone, then choose Add to Home Screen.',
  inUse: port => `The phone port ${port} is used by another program, so the phone page is off. Choose another phone port in config.json.`,
  noListen: e => `The phone page could not start (${e}).`,
  noFile: 'The phone part needs the app\'s data folder.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const spaced = code => `${code.slice(0, 3)} ${code.slice(3)}`;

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

// ---------- the listener ----------

function serverOf(state) {
  if (state.server) return state.server;
  state.server = createPhoneServer({
    ctx: state.ctx, file: state.file, now: state.d.now, dnsName: () => state.dns, httpsPort: () => phoneConfig(state.ctx).httpsPort,
    report: line => problem(state, line),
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

async function outcomeOf(state, exec, httpsPort, port) {
  const st = await tailscale.status(exec);
  state.dns = st.dnsName;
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
  const data = readOf(state);
  if (data.unreadable) return outcome;   // the next look at Tailscale saves the setup and says its step
  const told = tailscale.noticeFor(data.setup, outcome, state.d.now());
  writePhone(state.file, { ...data, setup: told.setup });
  if (told.say) notice(state, told.say);
  return outcome;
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
  if (!cfg.enabled) { schedule(state, 0); state.setup = null; await close(state); return; }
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

// ---------- settings ----------

function addressOf(state, cfg) {
  if (!cfg.enabled) return SAY.off;
  if (state.ctx.SMOKE) return SAY.smoke;
  if (state.setup && state.setup.state === 'ok' && state.url) return state.url;
  if (state.setup && state.setup.steps) return state.setup.steps;
  return SAY.asking;
}

function rows(state) {
  const cfg = phoneConfig(state.ctx);
  const now = state.d.now();
  const paired = devices(state);
  const code = state.code && state.code.until > now ? state.code : null;
  const full = paired.length >= DEVICES_MAX;
  return [
    { key: 'phone.enabled', label: 'Phone page', kind: 'toggle', value: cfg.enabled, say: SAY.toggle },
    { key: 'phone.address', label: 'Address', kind: 'shown', value: addressOf(state, cfg), say: SAY.address },
    { key: 'phone.pair', label: 'Pair a phone', kind: 'button', value: 'Make a code', say: SAY.pair, disabled: full, ...(full ? { note: SAY.full } : {}),
      run: () => { const r = newCode(state); if (r.error) throw new Error(r.error); } },
    ...(code ? [{ key: 'phone.code', label: 'Code', kind: 'shown', value: spaced(code.code), say: SAY.code }] : []),
    ...paired.map(d => ({ key: `phone.remove.d${d.id}`, label: d.name, kind: 'button', value: 'Remove', say: lastSeenText(d.lastSeen, now),
      run: () => { const r = revoke(state, d.id); if (r.why) throw new Error(r.why); } })),
  ];
}

// ---------- start ----------

/**
 * Starts the phone part: ctx.phone, the Phone section in settings, and the listener while the phone page is on.
 * @param {object} ctx the shell context
 * @param {{now?: Function, runner?: Function, port?: number, setTimeout?: Function, clearTimeout?: Function}} [deps]
 *   stand-ins for tests: the clock, the Tailscale runner (never the real one in a test), the port the part listens on
 *   instead of config.phone.port, and the timer
 * @returns {object} ctx.phone
 */
function start(ctx, deps = {}) {
  if (!isObj(ctx) || !path.isAbsolute(String(ctx.dataDir || ''))) throw new Error(SAY.noFile);
  const d = { now: Date.now, setTimeout, clearTimeout, ...(isObj(deps) ? deps : {}) };
  const state = {
    ctx, d, file: path.join(ctx.dataDir, 'phone.json'), server: null, listenedFor: null, dns: '', url: '', setup: null, code: null,
    timer: null, queue: Promise.resolve(), stopped: false, said: new Set(),
  };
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
  ctx.bus.on('config', () => { follow(state); });
  ctx.bus.on('quit', () => { state.stopped = true; schedule(state, 0); close(state); });
  follow(state);
  return ctx.phone;
}

module.exports = { start };
