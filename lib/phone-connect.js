'use strict';
// Connect your phone (Settings, Devices): which step the phone's setup is on, from facts the phone part gathers, and
// the settings rows that show it. Five steps, in order: Tailscale on this computer, Tailscale on the phone, HTTPS
// certificates for the tailnet (the one step only the person can do, in the Tailscale admin console), phone access
// (Covort serves the phone page and publishes it in the tailnet), then the phone page's address as a QR code to open
// on the phone, and pairing. The card names the step it is on and what is done, and shows only the next step. Pure:
// the rows carry an act ('check', 'open-dns', 'turn-on', 'make-code') that the part turns into what the button does,
// each under a key of its own (KEYS).

const STEPS = Object.freeze(['computer', 'phone', 'certs', 'access', 'pair']);
const DNS_PAGE = 'https://login.tailscale.com/admin/dns';
const DONE_SAY = Object.freeze({
  computer: 'Tailscale runs on this computer.', phone: 'Your phone is in your tailnet.', certs: 'HTTPS certificates are on.',
  access: 'The phone page is published in your tailnet.',
});
const SAY = Object.freeze({
  title: 'Connect your phone', check: 'Check again', smoke: 'The self-check never asks Tailscale, so it shows no setup.',
  looking: 'Covort is asking Tailscale on this computer how things stand.',
  installLabel: 'Install Tailscale on this computer',
  install: 'Get Tailscale from tailscale.com/download, install it and sign in with the account your phone uses. Covort looks again by itself.',
  startLabel: 'Start Tailscale on this computer',
  start: 'Open Tailscale from the Start menu and sign in with the account your phone uses, then press Check again.',
  phoneLabel: 'Put Tailscale on your phone',
  phone: 'On the iPhone, get Tailscale from the App Store and sign in with the same account as this computer. Covort sees the phone by itself.',
  certsLabel: 'Turn on HTTPS certificates',
  certs: 'This is the one step only you can do, once. In the Tailscale admin console, open DNS, check that MagicDNS is on, '
    + 'then under HTTPS Certificates choose Enable HTTPS. Then press Check again.',
  openDns: 'Open the DNS page', afterCerts: 'Turned it on',
  accessLabel: 'Turn on phone access',
  access: 'Covort serves the phone page from this computer and publishes it inside your tailnet only, never on the open internet.',
  publishingLabel: 'Publishing the phone page', publishing: 'Covort is asking Tailscale to publish the phone page. This takes a moment.',
  qrLabel: 'Open it on your iPhone',
  qr: 'Point the iPhone camera at the code and open the link. In Safari choose Share, then Add to Home Screen, and open Covort from there.',
  qrAgain: 'Open this on another phone the same way, then pair it with a new code.',
  pairLabel: 'Pair your phone', pairAgain: 'Pair another phone', makeCode: 'Make a code',
  pair: 'Makes a six-digit code to type in the Covort app on the phone. It works once, for 5 minutes.',
  code: 'Type this code in the Covort app on the phone. It works once, for 5 minutes.',
  full: 'Eight phones are paired already, so remove one first.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = v => (Number.isInteger(v) && v > 0 ? v : 0);

/**
 * The step the phone's setup is on.
 * @param {{smoke?: boolean, installed?: boolean, tailnet?: {running: boolean, dnsName: string, certsOn: boolean,
 *   phones: number}|null, enabled?: boolean, setup?: {state: string}|null, url?: string, paired?: number}} f
 * @returns {'smoke'|'looking'|'computer'|'phone'|'certs'|'access'|'pair'|'done'}
 */
function stepOf(f) {
  const x = isObj(f) ? f : {};
  if (x.smoke === true) return 'smoke';
  if (x.installed === false) return 'computer';
  const net = isObj(x.tailnet) ? x.tailnet : null;
  if (!net) return 'looking';
  if (net.running !== true || !net.dnsName) return 'computer';
  if (count(net.phones) < 1 && count(x.paired) < 1) return 'phone';
  if (net.certsOn !== true) return 'certs';
  const published = x.enabled === true && isObj(x.setup) && x.setup.state === 'ok' && typeof x.url === 'string' && x.url;
  if (!published) return 'access';
  return count(x.paired) < 1 ? 'pair' : 'done';
}

function head(step) {
  const n = STEPS.indexOf(step);
  const value = step === 'done' ? 'Connected' : step === 'smoke' ? 'Not in the self-check' : step === 'looking' ? 'Looking' : `Step ${n + 1} of ${STEPS.length}`;
  const done = step === 'done' ? STEPS.slice(0, 4) : n > 0 ? STEPS.slice(0, n) : [];
  const say = step === 'smoke' ? SAY.smoke : step === 'looking' ? SAY.looking : done.map(s => DONE_SAY[s]).join(' ');
  return { key: 'phone.connect', label: SAY.title, kind: 'shown', value, ...(say ? { say } : {}) };
}

// The settings page finds a pressed button again by its key when the press lands, from the rows as they are then. So
// each key does one thing at every step: a press on Check again or Open the DNS page that lands after the card moved
// on can never become Turn on, and phone access is turned on only by its own button.
const KEYS = Object.freeze({ check: 'phone.connect.check', 'open-dns': 'phone.connect.dns', 'turn-on': 'phone.connect.on' });
const button = (act, value) => ({ key: KEYS[act], kind: 'button', value, act });
const stepRow = (label, say, act, value) => ({ label, say, ...button(act, value) });

function nextRows(step, f) {
  if (step === 'computer') {
    const installed = f.installed !== false;
    return [stepRow(installed ? SAY.startLabel : SAY.installLabel, installed ? SAY.start : SAY.install, 'check', SAY.check)];
  }
  if (step === 'phone') return [stepRow(SAY.phoneLabel, SAY.phone, 'check', SAY.check)];
  if (step === 'certs') return [stepRow(SAY.certsLabel, SAY.certs, 'open-dns', SAY.openDns), { label: SAY.afterCerts, ...button('check', SAY.check) }];
  if (step === 'access' && f.enabled !== true) return [stepRow(SAY.accessLabel, SAY.access, 'turn-on', 'Turn on')];
  if (step === 'access') {
    const steps = isObj(f.setup) && typeof f.setup.steps === 'string' && f.setup.steps ? f.setup.steps : SAY.publishing;
    return [stepRow(SAY.publishingLabel, steps, 'check', SAY.check)];
  }
  return [];
}

// Published: the address as a QR code, then pairing. The self-check, which publishes nothing, still pairs.
function pairRows(step, f) {
  if (step !== 'pair' && step !== 'done' && step !== 'smoke') return [];
  const again = step === 'done';
  const full = f.full === true;
  const code = isObj(f.code) && /^\d{6}$/.test(String(f.code.code)) ? String(f.code.code) : '';
  const qrRow = { key: 'phone.connect.qr', label: again ? 'Open it on another phone' : SAY.qrLabel, kind: 'qr', value: f.url, say: again ? SAY.qrAgain : SAY.qr };
  return [
    ...(step === 'smoke' ? [] : [qrRow]),
    { key: 'phone.pair', label: again ? SAY.pairAgain : SAY.pairLabel, kind: 'button', value: SAY.makeCode, say: SAY.pair, act: 'make-code',
      ...(full ? { disabled: true, note: SAY.full } : {}) },
    // The live code is the trust root of pairing: only this computer's own page shows it (private), never a paired
    // device and never "Your Covort preferences" in Context, so one lost device cannot enroll another (RM check S2).
    ...(code ? [{ key: 'phone.code', label: 'Code', kind: 'shown', value: `${code.slice(0, 3)} ${code.slice(3)}`, say: SAY.code, private: true }] : []),
  ];
}

/**
 * The card's rows: where the setup is, and only the next step (or the QR code and pairing once it is published).
 * @param {object} f the facts stepOf takes, and code {code}|null, full (eight phones paired)
 * @returns {object[]} settings rows, each with the act its button does
 */
function connectRows(f) {
  const x = isObj(f) ? f : {};
  const step = stepOf(x);
  const rows = [head(step), ...nextRows(step, x), ...pairRows(step, x)];
  return rows.map(r => ({ label: r.label || SAY.title, ...r }));
}

module.exports = { stepOf, connectRows, STEPS, DNS_PAGE, KEYS, SAY };
