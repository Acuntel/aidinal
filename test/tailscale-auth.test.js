'use strict';
// The phone's setup and pairing. lib/tailscale.js reads `tailscale status --json` and `tailscale serve status --json`
// and decides what to do, here on recorded outputs with a made-up tailnet: it publishes the phone listener with
// `tailscale serve` only when certificates are on and nothing else is served on the HTTPS port, never with funnel and
// never over another entry, and says each setup state's exact steps once. lib/phone-auth.js pairs a phone with a short
// code and keeps hashes only. Tailscale is never run here: every command goes to a recorded stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const T = require('../lib/tailscale');
const A = require('../lib/phone-auth');

const HTTPS = 8443;
const PHONE = 47318;
const DNS = 'pat-pc.example-tail.ts.net';
const SENTENCE = /^[A-Z].*\.$/s;
const MIN = 60 * 1000;

// Recorded shapes, with a made-up tailnet: what Tailscale 1.106 prints, cut to the fields Covort reads.
const STATUS = Object.freeze({ Version: '1.106.4', BackendState: 'Running', Self: { DNSName: `${DNS}.`, HostName: 'pat-pc', TailscaleIPs: ['100.64.0.7'] },
  CertDomains: [DNS], MagicDNSSuffix: 'example-tail.ts.net', CurrentTailnet: { Name: 'example tailnet', MagicDNSSuffix: 'example-tail.ts.net', MagicDNSEnabled: true } });
const NO_CERTS = Object.freeze({ ...STATUS, CertDomains: null });
const STOPPED = Object.freeze({ ...STATUS, BackendState: 'Stopped' });
const served = (port, target, extra = {}) => ({ TCP: { [port]: { HTTPS: true } }, Web: { [`${DNS}:${port}`]: { Handlers: { '/': { Proxy: target } } } }, ...extra });
const OURS = served(HTTPS, `http://127.0.0.1:${PHONE}`);
const OTHER = served(HTTPS, 'http://127.0.0.1:3000');
const ELSEWHERE = served(443, 'http://127.0.0.1:3000');
const DENIED = Object.freeze({ code: 1, stdout: '', stderr: 'Access denied: serve config denied' });

const ok = json => ({ code: 0, stdout: JSON.stringify(json), stderr: '' });
/** A stand-in for running tailscale: answers by the arguments, and keeps every call. */
function recorded(answers) {
  const calls = [];
  const exec = async args => {
    calls.push(args);
    const answer = answers[args.join(' ')];
    if (answer instanceof Error) throw answer;
    return answer || { code: 1, stdout: '', stderr: 'unknown command' };
  };
  return { exec, calls };
}
const neverFunnel = calls => calls.forEach(args => assert.ok(!args.some(a => /funnel/i.test(a)), `funnel was asked for: ${args.join(' ')}`));

// ---------- reading Tailscale ----------

test('status reads the recorded output: running, the MagicDNS name without its trailing dot, and whether certificates are on', async () => {
  assert.deepEqual(await T.status(recorded({ 'status --json': ok(STATUS) }).exec), { running: true, dnsName: DNS, certsOn: true, phones: 0, problem: '' });
  const none = await T.status(recorded({ 'status --json': ok(NO_CERTS) }).exec);
  assert.deepEqual([none.running, none.dnsName, none.certsOn], [true, DNS, false], 'CertDomains null means no certificates');
  assert.equal((await T.status(recorded({ 'status --json': ok(STOPPED) }).exec)).running, false);
  const broken = await T.status(recorded({ 'status --json': { code: 0, stdout: 'not json', stderr: '' } }).exec);
  assert.equal(broken.running, false);
  assert.match(broken.problem, SENTENCE);
  const gone = await T.status(recorded({ 'status --json': new Error('spawn tailscale ENOENT') }).exec);
  assert.equal(gone.running, false);
  assert.match(gone.problem, /could not run/);
  const odd = await T.status(recorded({ 'status --json': ok({ BackendState: 'Running', Self: { DNSName: 'bad name!.' } }) }).exec);
  assert.equal(odd.dnsName, '', 'a name that is not a host name is not used');
});

test('serveStatus lists what is served on each port, and says when access was denied', async () => {
  assert.deepEqual(await T.serveStatus(recorded({ 'serve status --json': ok({}) }).exec), { entries: [], denied: false, problem: '' });
  assert.deepEqual((await T.serveStatus(recorded({ 'serve status --json': ok(OURS) }).exec)).entries, [{ port: HTTPS, target: `http://127.0.0.1:${PHONE}`, funnel: false }]);
  const both = await T.serveStatus(recorded({ 'serve status --json': ok({ ...ELSEWHERE, TCP: { ...ELSEWHERE.TCP, ...OTHER.TCP }, Web: { ...ELSEWHERE.Web, ...OTHER.Web } }) }).exec);
  assert.deepEqual(both.entries.map(e => e.port).sort(), [443, HTTPS]);
  const funnel = await T.serveStatus(recorded({ 'serve status --json': ok(served(HTTPS, 'http://127.0.0.1:9', { AllowFunnel: { [`${DNS}:${HTTPS}`]: true } })) }).exec);
  assert.equal(funnel.entries[0].funnel, true);
  const tcpOnly = await T.serveStatus(recorded({ 'serve status --json': ok({ TCP: { [HTTPS]: { TCPForward: '127.0.0.1:22' } } }) }).exec);
  assert.deepEqual(tcpOnly.entries, [{ port: HTTPS, target: '127.0.0.1:22', funnel: false }]);
  const denied = await T.serveStatus(recorded({ 'serve status --json': DENIED }).exec);
  assert.equal(denied.denied, true);
});

// ---------- the plan ----------

test('plan: certificates on and nothing on the HTTPS port means publish, with serve only', () => {
  const p = T.plan({ status: { running: true, dnsName: DNS, certsOn: true }, entries: [], httpsPort: HTTPS, phonePort: PHONE });
  assert.equal(p.state, 'publish');
  assert.deepEqual(p.args, ['serve', '--bg', `--https=${HTTPS}`, `http://127.0.0.1:${PHONE}`]);
  assert.equal(p.url, `https://${DNS}:${HTTPS}/phone`);
  const elsewhere = T.plan({ status: { running: true, dnsName: DNS, certsOn: true }, entries: [{ port: 443, target: 'http://127.0.0.1:3000', funnel: false }], httpsPort: HTTPS, phonePort: PHONE });
  assert.equal(elsewhere.state, 'publish', 'a site on another port is no reason to wait');
  const done = T.plan({ status: { running: true, dnsName: DNS, certsOn: true }, entries: [{ port: HTTPS, target: `http://127.0.0.1:${PHONE}`, funnel: false }], httpsPort: HTTPS, phonePort: PHONE });
  assert.deepEqual([done.state, done.args], ['ok', null]);
  assert.equal(done.url, `https://${DNS}:${HTTPS}/phone`);
});

test('plan: CertDomains null means needs-certs with the exact steps', () => {
  const p = T.plan({ status: { running: true, dnsName: DNS, certsOn: false }, entries: [], httpsPort: HTTPS, phonePort: PHONE });
  assert.deepEqual([p.state, p.args], ['needs-certs', null]);
  assert.match(p.steps, /Tailscale admin console/);
  assert.match(p.steps, /DNS page/);
  assert.match(p.steps, /HTTPS Certificates/);
  assert.match(p.steps, /MagicDNS/);
  assert.match(p.steps, SENTENCE);
});

test('plan: access denied means needs-admin with the one command to run, and another site on the port means other-serve and nothing changes', () => {
  const admin = T.plan({ status: { running: true, dnsName: DNS, certsOn: true }, entries: [], denied: true, httpsPort: HTTPS, phonePort: PHONE });
  assert.deepEqual([admin.state, admin.args], ['needs-admin', null]);
  assert.ok(admin.steps.includes(`tailscale serve --bg --https=${HTTPS} http://127.0.0.1:${PHONE}`), admin.steps);
  assert.match(admin.steps, /administrator/);
  const other = T.plan({ status: { running: true, dnsName: DNS, certsOn: true }, entries: [{ port: HTTPS, target: 'http://127.0.0.1:3000', funnel: false }], httpsPort: HTTPS, phonePort: PHONE });
  assert.deepEqual([other.state, other.args], ['other-serve', null]);
  assert.match(other.steps, /left it alone/);
  const ourFunnel = T.plan({ status: { running: true, dnsName: DNS, certsOn: true }, entries: [{ port: HTTPS, target: `http://127.0.0.1:${PHONE}`, funnel: true }], httpsPort: HTTPS, phonePort: PHONE });
  assert.equal(ourFunnel.state, 'other-serve', 'a funnel on the port is never taken as the phone page');
  for (const status of [null, { running: false, dnsName: '', certsOn: false }, { running: true, dnsName: '', certsOn: true }]) {
    const none = T.plan({ status, entries: [], httpsPort: HTTPS, phonePort: PHONE });
    assert.deepEqual([none.state, none.args], ['no-tailscale', null]);
    assert.match(none.steps, SENTENCE);
  }
  assert.throws(() => T.plan({ status: STATUS, entries: [], httpsPort: 0, phonePort: PHONE }), /HTTPS port/);
  assert.throws(() => T.plan({ status: STATUS, entries: [], httpsPort: HTTPS, phonePort: 80 }), /phone port/);
});

test('publish runs serve once on the phone port, never funnel, and never over another entry', async () => {
  const fresh = recorded({ 'serve status --json': ok({}), [`serve --bg --https=${HTTPS} http://127.0.0.1:${PHONE}`]: { code: 0, stdout: 'Available within your tailnet', stderr: '' } });
  assert.deepEqual(await T.publish(fresh.exec, HTTPS, PHONE), { state: 'ok', steps: '' });
  assert.deepEqual(fresh.calls, [['serve', 'status', '--json'], ['serve', '--bg', `--https=${HTTPS}`, `http://127.0.0.1:${PHONE}`]]);
  const taken = recorded({ 'serve status --json': ok(OTHER) });
  const left = await T.publish(taken.exec, HTTPS, PHONE);
  assert.equal(left.state, 'other-serve');
  assert.deepEqual(taken.calls, [['serve', 'status', '--json']], 'nothing is changed over another site');
  const ours = recorded({ 'serve status --json': ok(OURS) });
  assert.equal((await T.publish(ours.exec, HTTPS, PHONE)).state, 'ok');
  assert.equal(ours.calls.length, 1, 'already published, nothing to run');
  const denied = recorded({ 'serve status --json': ok({}), [`serve --bg --https=${HTTPS} http://127.0.0.1:${PHONE}`]: DENIED });
  assert.equal((await T.publish(denied.exec, HTTPS, PHONE)).state, 'needs-admin');
  const notOn = recorded({ 'serve status --json': ok({}), [`serve --bg --https=${HTTPS} http://127.0.0.1:${PHONE}`]: { code: 1, stdout: '', stderr: 'Serve is not enabled on your tailnet.' } });
  assert.equal((await T.publish(notOn.exec, HTTPS, PHONE)).state, 'needs-certs');
  [fresh, taken, ours, denied, notOn].forEach(r => neverFunnel(r.calls));
});

test('a Funnel that puts the phone listener on the open internet is never ok and never published over, on any port', async () => {
  const listener = `http://127.0.0.1:${PHONE}`;
  const running = { running: true, dnsName: DNS, certsOn: true };
  const funneled = (port, target) => served(port, target, { AllowFunnel: { [`${DNS}:${port}`]: true } });
  const funnelSteps = (steps, port) => {
    assert.match(steps, /open internet/, steps);
    assert.ok(steps.includes(`Funnel on port ${port}`), steps);
    assert.ok(steps.includes(`tailscale funnel --https=${port} off`), steps);
    assert.doesNotMatch(steps, /Something else/, 'the phone page is not someone else\'s site');
    assert.match(steps, SENTENCE);
  };
  // Another port: 443 forwards to the phone listener with Funnel on, and nothing is on 8443 yet.
  const other = recorded({ 'serve status --json': ok(funneled(443, listener)) });
  const entries = (await T.serveStatus(other.exec)).entries;
  const planned = T.plan({ status: running, entries, httpsPort: HTTPS, phonePort: PHONE });
  assert.deepEqual([planned.state, planned.args], ['other-serve', null], 'not publish');
  funnelSteps(planned.steps, 443);
  const published = await T.publish(other.exec, HTTPS, PHONE);
  assert.equal(published.state, 'other-serve', 'not ok');
  funnelSteps(published.steps, 443);
  assert.deepEqual(other.calls, [['serve', 'status', '--json'], ['serve', 'status', '--json']], 'serve never runs while the listener is on the open internet');
  // The same port: Funnel is on the phone's own entry on 8443.
  const same = recorded({ 'serve status --json': ok(funneled(HTTPS, listener)) });
  const samePlan = T.plan({ status: running, entries: (await T.serveStatus(same.exec)).entries, httpsPort: HTTPS, phonePort: PHONE });
  assert.equal(samePlan.state, 'other-serve');
  funnelSteps(samePlan.steps, HTTPS);
  funnelSteps((await T.publish(same.exec, HTTPS, PHONE)).steps, HTTPS);
  // Other ways to name the listener, a TCP forward included.
  for (const target of [`http://localhost:${PHONE}`, `http://127.0.0.1:${PHONE}/`, `127.0.0.1:${PHONE}`]) {
    const p = T.plan({ status: running, entries: [{ port: 443, target, funnel: true }], httpsPort: HTTPS, phonePort: PHONE });
    assert.equal(p.state, 'other-serve', target);
  }
  const tcp = recorded({ 'serve status --json': ok({ TCP: { 443: { TCPForward: `127.0.0.1:${PHONE}` } }, AllowFunnel: { [`${DNS}:443`]: true } }) });
  assert.equal((await T.publish(tcp.exec, HTTPS, PHONE)).state, 'other-serve');
  // A Funnel to some other site, or the listener inside the tailnet only, is no reason to wait.
  assert.equal(T.plan({ status: running, entries: [{ port: 443, target: 'http://127.0.0.1:3000', funnel: true }], httpsPort: HTTPS, phonePort: PHONE }).state, 'publish');
  assert.equal(T.plan({ status: running, entries: [{ port: 443, target: listener, funnel: false }], httpsPort: HTTPS, phonePort: PHONE }).state, 'publish');
  assert.equal(T.plan({ status: running, entries: [{ port: 443, target: `http://127.0.0.1:${PHONE + 1}`, funnel: true }], httpsPort: HTTPS, phonePort: PHONE }).state, 'publish');
  [other, same, tcp].forEach(r => neverFunnel(r.calls));
});

test('the runner refuses funnel and anything but status and serve, before any program starts', async () => {
  const run = T.runner(process.execPath);
  await assert.rejects(run(['funnel', '--bg', '8443']), /never uses funnel/);
  await assert.rejects(run(['serve', '--bg', '--set-path=/', 'funnel']), /never uses funnel/);
  await assert.rejects(run(['up', '--reset']), /only reads its status and serves the phone page/);
  await assert.rejects(T.runner('')(['status', '--json']), /Tailscale was not found/);
});

test('the runner gives the exit code and output, and refuses when tailscale cannot start or does not answer in time', async () => {
  const runs = [];
  const fakeExec = answer => (file, args, opts, done) => { runs.push({ file, args, opts }); answer(done); };
  const file = path.join('X:', 'Tailscale', 'tailscale.exe');
  const ok = await T.runner(file, { execFile: fakeExec(done => done(null, '{"BackendState":"Running"}', '')) })(['status', '--json']);
  assert.deepEqual(ok, { code: 0, stdout: '{"BackendState":"Running"}', stderr: '' });
  assert.deepEqual([runs[0].file, runs[0].args, runs[0].opts.windowsHide], [file, ['status', '--json'], true]);
  const exitErr = Object.assign(new Error('Command failed'), { code: 1 });
  const denied = await T.runner(file, { execFile: fakeExec(done => done(exitErr, '', 'Access denied: serve config denied')) })(['serve', 'status', '--json']);
  assert.deepEqual(denied, { code: 1, stdout: '', stderr: 'Access denied: serve config denied' });
  const missing = Object.assign(new Error('spawn tailscale.exe ENOENT'), { code: 'ENOENT' });
  await assert.rejects(T.runner(file, { execFile: fakeExec(done => done(missing, '', '')) })(['status', '--json']), /ENOENT/);
  const slow = Object.assign(new Error('killed'), { killed: true, signal: 'SIGTERM', code: null });
  await assert.rejects(T.runner(file, { execFile: fakeExec(done => done(slow, '', '')) })(['status', '--json']), /did not answer in time/);
  const publishArgs = ['serve', '--bg', `--https=${HTTPS}`, `http://127.0.0.1:${PHONE}`];
  assert.equal((await T.runner(file, { execFile: fakeExec(done => done(null, '', '')) })(publishArgs)).code, 0);
  await assert.rejects(T.runner(file, { execFile: fakeExec(done => done(null, '', '')) })(['serve', '--bg', '--https=8443', 'http://192.168.1.9:80']), /only reads its status/);
  neverFunnel(runs.map(r => r.args));
});

test('a serve config that cannot be read, a failed publish and an answer that is not known each say so in a sentence', async () => {
  const unreadable = await T.serveStatus(recorded({ 'serve status --json': { code: 1, stdout: '', stderr: 'something broke\nmore' } }).exec);
  assert.deepEqual([unreadable.entries, unreadable.denied], [[], false]);
  assert.match(unreadable.problem, /something broke/);
  const gone = await T.serveStatus(recorded({ 'serve status --json': new Error('spawn tailscale ENOENT') }).exec);
  assert.match(gone.problem, /could not run Tailscale/);
  const foreground = await T.serveStatus(recorded({ 'serve status --json': ok({ Foreground: { s1: served(HTTPS, 'http://127.0.0.1:5000') } }) }).exec);
  assert.deepEqual(foreground.entries, [{ port: HTTPS, target: 'http://127.0.0.1:5000', funnel: false }], 'a foreground session counts too');
  const odd = await T.publish(recorded({ 'serve status --json': ok({}), [`serve --bg --https=${HTTPS} http://127.0.0.1:${PHONE}`]: { code: 1, stdout: '', stderr: 'unexpected trouble' } }).exec, HTTPS, PHONE);
  assert.equal(odd.state, 'no-tailscale');
  assert.match(odd.steps, /did not publish the phone page \(unexpected trouble\)\./);
  const noRun = await T.publish(recorded({ 'serve status --json': new Error('spawn tailscale ENOENT') }).exec, HTTPS, PHONE);
  assert.equal(noRun.state, 'no-tailscale');
  const throws = recorded({ 'serve status --json': ok({}), [`serve --bg --https=${HTTPS} http://127.0.0.1:${PHONE}`]: new Error('spawn failed') });
  assert.match((await T.publish(throws.exec, HTTPS, PHONE)).steps, /could not run Tailscale \(spawn failed\)/);
  const deniedRead = await T.publish(recorded({ 'serve status --json': DENIED }).exec, HTTPS, PHONE);
  assert.equal(deniedRead.state, 'needs-admin');
  assert.equal(T.plan({ status: { running: true, dnsName: DNS, certsOn: true }, entries: [], httpsPort: 443, phonePort: PHONE }).url, `https://${DNS}/phone`, 'port 443 is left out of the address');
  for (const state of T.SETUP_STATES) assert.equal(typeof T.stepsFor(state, HTTPS, PHONE), 'string');
});

test('each setup state says its steps once, and again only after the state changed', () => {
  const first = T.noticeFor(null, { state: 'needs-certs', steps: 'Turn them on.' }, 1000);
  assert.deepEqual(first, { setup: { state: 'needs-certs', noticeAt: 1000 }, say: 'Turn them on.' });
  const again = T.noticeFor(first.setup, { state: 'needs-certs', steps: 'Turn them on.' }, 9000);
  assert.deepEqual(again, { setup: { state: 'needs-certs', noticeAt: 1000 }, say: '' });
  const okNow = T.noticeFor(again.setup, { state: 'ok', steps: '' }, 10000);
  assert.deepEqual(okNow, { setup: { state: 'ok', noticeAt: 1000 }, say: '' }, 'working needs no notice');
  const back = T.noticeFor(okNow.setup, { state: 'needs-certs', steps: 'Turn them on.' }, 20000);
  assert.equal(back.say, 'Turn them on.');
  assert.equal(T.noticeFor(null, { state: 'publish', steps: '' }, 1).say, '');
});

test('find uses the tailscale Covort found at start, else the usual install folder, else nothing', () => {
  const programs = path.join('X:', 'Programs');
  const usual = path.join(programs, 'Tailscale', 'tailscale.exe');
  assert.equal(T.find({ tools: { tailscale: path.join('Y:', 'ts', 'tailscale.exe') }, env: {}, exists: () => true }), path.join('Y:', 'ts', 'tailscale.exe'));
  assert.equal(T.find({ tools: {}, env: { ProgramFiles: programs }, exists: f => f === usual }), usual);
  assert.equal(T.find({ tools: { tailscale: '' }, env: { ProgramFiles: programs }, exists: () => false }), '');
  assert.equal(T.find({ env: {}, exists: () => true }), '');
});

// ---------- pairing (lib/phone-auth.js) ----------

let seed = 7;
const rng = n => { const out = Buffer.alloc(n); for (let i = 0; i < n; i += 1) { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; out[i] = seed >>> 16; } return out; };

test('a pairing code works once, within 5 minutes, and only its hash is kept', () => {
  const { code, state } = A.newCode(0, rng);
  assert.match(code, /^\d{6}$/);
  assert.deepEqual(Object.keys(state).sort(), ['hash', 'tries', 'until']);
  assert.equal(state.until, 5 * MIN);
  assert.equal(state.hash, A.hash(code));
  assert.ok(!JSON.stringify(state).includes(code), 'the code itself is not stored');
  const good = A.redeem(state, code, 4 * MIN);
  assert.equal(good.ok, true);
  assert.equal(good.state.hash, '', 'used up');
  const twice = A.redeem(good.state, code, 4 * MIN + 1);
  assert.equal(twice.ok, false);
  assert.match(twice.say, SENTENCE);
  const late = A.redeem(A.newCode(0, rng).state, code, 5 * MIN + 1);
  assert.equal(late.ok, false);
  const fresh = A.newCode(0, rng);
  assert.equal(A.redeem(fresh.state, fresh.code, 5 * MIN + 1).ok, false, 'a code is over after 5 minutes');
  assert.equal(A.redeem(fresh.state, ` ${fresh.code} `, 1000).ok, true, 'spaces around it are fine');
});

test('5 wrong codes lock pairing for 10 minutes, the right code included, and no new code is made meanwhile', () => {
  const { code, state } = A.newCode(0, rng);
  const wrong = code === '000000' ? '111111' : '000000';
  let s = state;
  for (let i = 1; i <= 5; i += 1) {
    const r = A.redeem(s, wrong, i * 1000);
    assert.equal(r.ok, false);
    s = r.state;
  }
  assert.equal(s.tries, 5);
  assert.equal(A.locked(s, 6000), true);
  const right = A.redeem(s, code, 6000);
  assert.equal(right.ok, false);
  assert.match(right.say, /locked for 10 minutes/);
  assert.match(A.newCode(7000, rng, s).error, /locked/);
  assert.equal(A.locked(s, 5000 + 10 * MIN + 1), false);
  const after = A.newCode(5000 + 10 * MIN + 1, rng, s);
  assert.equal(after.error, undefined);
  assert.equal(A.redeem(after.state, after.code, 5000 + 10 * MIN + 2).ok, true);
  assert.equal(A.redeem({ hash: 'x', until: 1e15, tries: 0 }, 'abc', 1).ok, false, 'a code that is not six digits is wrong');
  assert.equal(A.redeem(null, '123456', 1).ok, false);
});

test('codes are spread evenly, and a broken random source stops instead of making a weak code', () => {
  const high = n => Buffer.alloc(n, 0xff);
  assert.throws(() => A.newCode(0, high), /random numbers/);
  const counts = new Array(10).fill(0);
  for (let i = 0; i < 2000; i += 1) counts[Number(A.newCode(0).code[0])] += 1;
  assert.ok(counts.every(c => c > 120), `first digits: ${counts.join(' ')}`);
  assert.throws(() => A.newDevice({ name: 'Pat phone', token: 'short', now: 1 }), /not a phone token/);
});

test('each phone gets its own token, only hashes are stored, the cookie is checked in constant time, and one phone is removed alone', () => {
  const token = A.newDeviceToken(rng);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(A.newDeviceToken(rng), token);
  assert.equal(A.hash(token), crypto.createHash('sha256').update(token).digest('hex'));
  const phone = A.newDevice({ name: 'Pat phone', token, now: 1000, rng });
  assert.deepEqual(Object.keys(phone).sort(), ['hash', 'id', 'lastSeen', 'name', 'pairedAt']);
  assert.ok(!JSON.stringify(phone).includes(token), 'no token in the record');
  const other = A.newDevice({ name: 'Old phone', token: A.newDeviceToken(rng), now: 2000, rng });
  const devices = [phone, other];
  assert.equal(A.check(`theme=dark; aidinal_phone=${token}`, devices), phone);
  assert.equal(A.check(`aidinal_phone=${A.newDeviceToken(rng)}`, devices), null);
  assert.equal(A.check('', devices), null);
  assert.equal(A.check(`aidinal_phone=${token}`, null), null);
  assert.equal(A.check(`aidinal_phone=${token}x`, devices), null);
  const left = A.revoke(devices, phone.id);
  assert.deepEqual(left, [other]);
  assert.equal(devices.length, 2, 'the list given is not changed');
  assert.equal(A.check(`aidinal_phone=${token}`, left), null, 'a removed phone is refused');
  assert.deepEqual(A.revoke(devices, 'no-such-id'), devices);
  assert.equal(A.cookieFor(token), `aidinal_phone=${token}; HttpOnly; Secure; SameSite=Strict; Max-Age=31536000`, 'the cookie as formats.md writes it');
  assert.throws(() => A.cookieFor('not a token'), /not a phone token/);
  assert.equal(A.newDevice({ name: '', token, now: 1, rng }).name, 'Phone');
});
