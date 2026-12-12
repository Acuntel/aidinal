'use strict';
// The phone's way in: Covort's phone listener on 127.0.0.1 is published inside the person's tailnet with
// `tailscale serve`, at https://<MagicDNS name>:<httpsPort>/phone. This reads `tailscale status --json` and
// `tailscale serve status --json`, decides what to do (plan), and publishes only when HTTPS certificates are on and
// nothing else is served on the HTTPS port. It never uses funnel, which would put the page on the open internet, and it
// never changes or removes another entry. A Funnel someone turned on that reaches the phone listener, on any port, is
// never taken as published: nothing is published, and the steps say how to turn it off. Each setup state comes with its
// exact steps, said once (noticeFor).
// The runner only ever runs those three commands; everything else is refused before a program starts.
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const LOCAL = '127.0.0.1';
const PHONE_PATH = '/phone';
const DEFAULT_HTTPS = 443;
const RUN_TIMEOUT_MS = 15000;
const RUN_BYTES = 1024 * 1024;
const SHOWN_MAX = 160;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
// The phone listener however a serve entry names it: proxied over http or https, or forwarded as TCP, at 127.0.0.1,
// localhost or ::1, with the port captured.
const LISTENER = /^(?:https?(?:\+insecure)?:\/\/)?(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})(?:\/.*)?$/i;
const DENIED = /access denied|permission denied|not permitted|requires? (?:root|admin)|as administrator|elevat/i;
const NOT_ENABLED = /serve is not enabled|https is not enabled|enable https|certificates? (?:are|is) (?:not enabled|disabled)/i;
const SETUP_STATES = Object.freeze(['ok', 'needs-certs', 'needs-admin', 'no-tailscale', 'other-serve']);
const NO_TAILSCALE = 'Tailscale is not running or not signed in on this computer, so the phone cannot reach Covort yet. Start Tailscale and sign in.';
const CERT_STEPS = 'Turn on HTTPS for your tailnet once: in the Tailscale admin console, open the DNS page, check that MagicDNS is on, '
  + 'then under HTTPS Certificates choose Enable HTTPS. Covort publishes the phone page by itself after that.';

const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPort = (v, min) => Number.isInteger(v) && v >= min && v <= 65535;
const firstLine = text => String(text || '').trim().split(/\r?\n/)[0].replace(/[\u0000-\u001f\u007f]/g, '').slice(0, SHOWN_MAX).replace(/[.\s]+$/, '');

function parseJson(text) {
  try { return JSON.parse(String(text || '')); } catch { return null; }
}

function checkPorts(httpsPort, phonePort) {
  if (!isPort(httpsPort, 1)) throw new Error('The HTTPS port for the phone must be a whole number from 1 to 65535.');
  if (!isPort(phonePort, 1024)) throw new Error('The phone port must be a whole number from 1024 to 65535.');
}

const targetOf = phonePort => `http://${LOCAL}:${phonePort}`;
const serveArgs = (httpsPort, phonePort) => ['serve', '--bg', `--https=${httpsPort}`, targetOf(phonePort)];
const urlOf = (dnsName, httpsPort) => `https://${dnsName}${httpsPort === DEFAULT_HTTPS ? '' : `:${httpsPort}`}${PHONE_PATH}`;

/** The exact steps for a setup state, as one or two sentences, or '' when there is nothing to do. */
function stepsFor(state, httpsPort, phonePort) {
  if (state === 'needs-certs') return CERT_STEPS;
  if (state === 'needs-admin') {
    return `Tailscale needs an administrator to publish the phone page: open a terminal as administrator and run tailscale ${serveArgs(httpsPort, phonePort).join(' ')} once.`;
  }
  if (state === 'other-serve') {
    return `Something else is published on port ${httpsPort} of this computer's Tailscale name, so Covort left it alone. `
      + `To give that port to the phone, run tailscale serve --https=${httpsPort} off, or choose another HTTPS port for the phone in config.json.`;
  }
  if (state === 'no-tailscale') return NO_TAILSCALE;
  return '';
}

// The steps when Funnel already puts the phone listener on the open internet: it is the phone page, not someone else's
// site, so the way back is to turn that Funnel off, never to move the phone to another port.
function funnelSteps(port) {
  return `The phone page is on the open internet through Funnel on port ${port}, so Covort leaves Tailscale alone until that is off. `
    + `Run tailscale funnel --https=${port} off, and Covort publishes the page inside your tailnet only.`;
}

/** The port of a Funnel that reaches the phone listener, on any port and in any form, or 0 when there is none. */
function funnelToListener(entries, phonePort) {
  const reaches = e => { const m = LISTENER.exec(String(e.target || '')); return Boolean(m) && Number(m[1]) === phonePort; };
  const open = (Array.isArray(entries) ? entries : []).find(e => isPlain(e) && e.funnel === true && reaches(e));
  return open ? open.port : 0;
}

/**
 * Where tailscale.exe is: the one Covort found at start (ctx.tools), else Tailscale's own install folder, else ''.
 * @param {{tools?: object, env?: object, exists?: Function}} [deps]
 * @returns {string}
 */
function find({ tools = {}, env = process.env, exists = fs.existsSync } = {}) {
  const known = isPlain(tools) && typeof tools.tailscale === 'string' ? tools.tailscale : '';
  if (known) return known;
  for (const root of [env.ProgramFiles, env.ProgramW6432].filter(r => typeof r === 'string' && r)) {
    const file = path.join(root, 'Tailscale', 'tailscale.exe');
    try { if (exists(file)) return file; } catch { /* a folder that cannot be read holds no Tailscale */ }
  }
  return '';
}

const ALLOWED = [
  list => list.length === 2 && list[0] === 'status' && list[1] === '--json',
  list => list.length === 3 && list[0] === 'serve' && list[1] === 'status' && list[2] === '--json',
  list => list.length === 4 && list[0] === 'serve' && list[1] === '--bg' && /^--https=\d{1,5}$/.test(list[2]) && /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(list[3]),
];

/**
 * Runs tailscale with arguments and answers {code, stdout, stderr}. Only status, serve status and the one serve that
 * publishes the phone page are run; funnel and anything else are refused before a program starts.
 * @param {string} file tailscale.exe
 * @param {{execFile?: Function}} [opts]
 * @returns {(args: string[]) => Promise<{code: number, stdout: string, stderr: string}>}
 */
function runner(file, { execFile = childProcess.execFile } = {}) {
  return async args => {
    const list = Array.isArray(args) ? args.map(String) : [];
    if (list.some(a => /funnel/i.test(a))) throw new Error('Covort never uses funnel, so the phone page stays inside your tailnet');
    if (!ALLOWED.some(ok => ok(list))) throw new Error('Covort only reads its status and serves the phone page with Tailscale');
    if (!file) throw new Error('Tailscale was not found on this computer');
    return new Promise((resolve, reject) => {
      execFile(file, list, { windowsHide: true, timeout: RUN_TIMEOUT_MS, maxBuffer: RUN_BYTES }, (err, stdout, stderr) => {
        if (err && typeof err.code !== 'number') return reject(err.killed ? new Error('Tailscale did not answer in time') : err);
        return resolve({ code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
    });
  };
}

// The phones in the tailnet: peers whose system is iOS or Android, whether they are online now or not.
const PHONE_OS = /^(?:ios|android)$/i;
const phonesOf = peers => (isPlain(peers) ? Object.values(peers).filter(p => isPlain(p) && PHONE_OS.test(String(p.OS || ''))).length : 0);

/**
 * What `tailscale status --json` says: running, the MagicDNS name without its trailing dot, whether HTTPS
 * certificates are on (CertDomains not empty), and how many phones are in the tailnet (for Connect your phone).
 * @param {Function} exec a runner
 * @returns {Promise<{running: boolean, dnsName: string, certsOn: boolean, phones: number, problem: string}>}
 */
async function status(exec) {
  const none = problem => ({ running: false, dnsName: '', certsOn: false, phones: 0, problem });
  let out;
  try { out = await exec(['status', '--json']); } catch (e) { return none(`Covort could not run Tailscale (${why(e)}).`); }
  const data = parseJson(out && out.stdout);
  if (!isPlain(data)) return none('Tailscale did not answer with its status, so the phone page is not published.');
  const self = isPlain(data.Self) ? data.Self : {};
  const dns = typeof self.DNSName === 'string' ? self.DNSName.replace(/\.$/, '').toLowerCase() : '';
  const certsOn = Array.isArray(data.CertDomains) && data.CertDomains.length > 0;
  return { running: data.BackendState === 'Running', dnsName: HOST.test(dns) ? dns : '', certsOn, phones: phonesOf(data.Peer), problem: '' };
}

const portOf = hostPort => { const m = /:(\d{1,5})$/.exec(String(hostPort)); return m ? Number(m[1]) : 0; };
function proxyOf(web) {
  const handlers = isPlain(web) && isPlain(web.Handlers) ? web.Handlers : {};
  const first = handlers['/'] || Object.values(handlers)[0];
  if (!isPlain(first)) return '';
  if (typeof first.Proxy === 'string') return first.Proxy;
  return typeof first.Path === 'string' ? first.Path : 'text';
}

// The ports a serve config publishes, each with what it serves and whether funnel is on for it.
function entriesOf(config) {
  const tcp = isPlain(config.TCP) ? config.TCP : {};
  const web = isPlain(config.Web) ? config.Web : {};
  const funnel = isPlain(config.AllowFunnel) ? config.AllowFunnel : {};
  const funnelOn = port => Object.keys(funnel).some(k => portOf(k) === port && funnel[k] === true);
  const ports = [...new Set([...Object.keys(tcp).map(Number), ...Object.keys(web).map(portOf)])].filter(p => isPort(p, 1)).sort((a, b) => a - b);
  return ports.map(port => {
    const site = Object.keys(web).find(k => portOf(k) === port);
    const forward = isPlain(tcp[port]) && typeof tcp[port].TCPForward === 'string' ? tcp[port].TCPForward : '';
    return { port, target: site ? proxyOf(web[site]) : forward, funnel: funnelOn(port) };
  });
}

/**
 * What `tailscale serve status --json` says: every port served, in the background or in a foreground session, and
 * whether this account may read and change the serve config.
 * @param {Function} exec a runner
 * @returns {Promise<{entries: Array<{port: number, target: string, funnel: boolean}>, denied: boolean, problem: string}>}
 */
async function serveStatus(exec) {
  let out;
  try { out = await exec(['serve', 'status', '--json']); } catch (e) { return { entries: [], denied: false, problem: `Covort could not run Tailscale (${why(e)}).` }; }
  const text = `${out.stdout || ''}\n${out.stderr || ''}`;
  if (out.code !== 0 && DENIED.test(text)) return { entries: [], denied: true, problem: '' };
  const data = String(out.stdout || '').trim() ? parseJson(out.stdout) : out.code === 0 ? {} : null;
  if (!isPlain(data)) return { entries: [], denied: false, problem: `Tailscale did not say what it serves (${firstLine(text) || 'no answer'}).` };
  const sessions = isPlain(data.Foreground) ? Object.values(data.Foreground).filter(isPlain) : [];
  return { entries: [data, ...sessions].flatMap(entriesOf), denied: false, problem: '' };
}

/**
 * What to do about the phone page, from what Tailscale said. publish: run args; ok: it is published; the other states
 * wait for the person, with the exact steps. A Funnel that reaches the phone listener on any port is never ok and never
 * published over: it is other-serve, with the steps to turn that Funnel off.
 * @param {{status: object, entries?: object[], denied?: boolean, httpsPort: number, phonePort: number}} facts
 * @returns {{state: string, args: string[]|null, url: string, steps: string}}
 */
function plan({ status: st, entries = [], denied = false, httpsPort, phonePort } = {}) {
  checkPorts(httpsPort, phonePort);
  const wait = (state, url = '') => ({ state, args: null, url, steps: stepsFor(state, httpsPort, phonePort) });
  if (!isPlain(st) || st.running !== true || !st.dnsName) return wait('no-tailscale');
  const url = urlOf(st.dnsName, httpsPort);
  if (!st.certsOn) return wait('needs-certs', url);
  if (denied) return wait('needs-admin', url);
  const open = funnelToListener(entries, phonePort);
  if (open) return { state: 'other-serve', args: null, url, steps: funnelSteps(open) };
  const onPort = (Array.isArray(entries) ? entries : []).filter(e => isPlain(e) && e.port === httpsPort);
  if (onPort.some(e => e.funnel || e.target !== targetOf(phonePort))) return wait('other-serve', url);
  if (onPort.length) return { state: 'ok', args: null, url, steps: '' };
  return { state: 'publish', args: serveArgs(httpsPort, phonePort), url, steps: '' };
}

/**
 * Publishes the phone page: reads the serve config again first, and runs serve only when nothing is on the HTTPS port.
 * Never funnel, never over another entry, and never while a Funnel reaches the phone listener on any port.
 * @param {Function} exec a runner
 * @param {number} httpsPort
 * @param {number} phonePort
 * @returns {Promise<{state: string, steps: string}>}
 */
async function publish(exec, httpsPort, phonePort) {
  checkPorts(httpsPort, phonePort);
  const done = state => ({ state, steps: stepsFor(state, httpsPort, phonePort) });
  const served = await serveStatus(exec);
  if (served.denied) return done('needs-admin');
  if (served.problem) return { state: 'no-tailscale', steps: served.problem };
  const open = funnelToListener(served.entries, phonePort);
  if (open) return { state: 'other-serve', steps: funnelSteps(open) };
  const onPort = served.entries.filter(e => e.port === httpsPort);
  if (onPort.some(e => e.funnel || e.target !== targetOf(phonePort))) return done('other-serve');
  if (onPort.length) return done('ok');
  let out;
  try { out = await exec(serveArgs(httpsPort, phonePort)); } catch (e) { return { state: 'no-tailscale', steps: `Covort could not run Tailscale (${why(e)}).` }; }
  if (out.code === 0) return done('ok');
  const text = `${out.stdout || ''}\n${out.stderr || ''}`;
  if (NOT_ENABLED.test(text)) return done('needs-certs');
  if (DENIED.test(text)) return done('needs-admin');
  return { state: 'no-tailscale', steps: `Tailscale did not publish the phone page (${firstLine(text) || 'no answer'}).` };
}

/**
 * Whether a setup state should be said now: once when it starts, and again only after the state changed. ok needs no
 * notice. setup is what phone.json keeps: {state, noticeAt}.
 * @param {{state: string, noticeAt: number}|null} setup the last one kept
 * @param {{state: string, steps: string}} outcome
 * @param {number} now ms
 * @returns {{setup: object|null, say: string}}
 */
function noticeFor(setup, outcome, now) {
  const prev = isPlain(setup) && SETUP_STATES.includes(setup.state) ? setup : null;
  const state = isPlain(outcome) ? outcome.state : '';
  if (!SETUP_STATES.includes(state)) return { setup: prev, say: '' };
  if (prev && prev.state === state) return { setup: prev, say: '' };
  const steps = typeof outcome.steps === 'string' ? outcome.steps : '';
  if (!steps) return { setup: { state, noticeAt: prev ? prev.noticeAt : 0 }, say: '' };
  return { setup: { state, noticeAt: now }, say: steps };
}

module.exports = { find, runner, status, serveStatus, plan, publish, noticeFor, stepsFor, SETUP_STATES };
