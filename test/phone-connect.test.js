'use strict';
// Connect your phone (Settings, Devices): the card checks each step itself and shows only the next one. Tailscale on
// this computer, Tailscale on the phone, HTTPS certificates (the one step only the person can do), phone access, then
// a QR code of the phone page's address and pairing. lib/phone-connect.js decides the step from facts; parts/60-phone.js
// gathers them, from a recorded Tailscale stand-in here; the settings page draws the QR code. Tailscale never runs here.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const connect = require('../lib/phone-connect');
const T = require('../lib/tailscale');
const settingsModel = require('../lib/settings-model');
const settingsPage = require('../web/settings.js');
const qr = require('../lib/qr');
const phonePart = require('../parts/60-phone.js');
const { phoneCtx } = require('./fixtures/phone/stand-ins');

const DNS = 'pat-pc.example-tail.ts.net';
const URL = `https://${DNS}:8443/phone`;
const SENTENCE = /^[A-Z][^!]*\.$/s;
const UP = Object.freeze({ running: true, dnsName: DNS, certsOn: true, phones: 1, problem: '' });

function facts(over = {}) {
  return { smoke: false, installed: true, tailnet: UP, enabled: true, setup: { state: 'ok', steps: '' }, url: URL, paired: 0, code: null, full: false, ...over };
}
const keys = rows => rows.map(r => r.key);
const rowOf = (rows, key) => rows.find(r => r.key === key);

// ---------- Tailscale: phones in the tailnet ----------

test('status counts the phones in the tailnet from its peers, by their system', async () => {
  const status = { BackendState: 'Running', Self: { DNSName: `${DNS}.` }, CertDomains: [DNS], Peer: {
    a: { HostName: 'pat-iphone', OS: 'iOS', Online: false }, b: { HostName: 'pat-tablet', OS: 'android', Online: true },
    c: { HostName: 'pat-laptop', OS: 'windows', Online: true }, d: 'not a peer' } };
  const exec = async () => ({ code: 0, stdout: JSON.stringify(status), stderr: '' });
  assert.deepEqual(await T.status(exec), { running: true, dnsName: DNS, certsOn: true, phones: 2, problem: '' });
  const alone = async () => ({ code: 0, stdout: JSON.stringify({ ...status, Peer: null }), stderr: '' });
  assert.equal((await T.status(alone)).phones, 0);
  assert.equal((await T.status(async () => { throw new Error('gone'); })).phones, 0);
});

// ---------- the step, from facts ----------

test('each fact that is missing makes its step the one shown, in order', () => {
  assert.equal(connect.stepOf(facts({ smoke: true })), 'smoke');
  assert.equal(connect.stepOf(facts({ installed: false })), 'computer');
  assert.equal(connect.stepOf(facts({ tailnet: null })), 'looking');
  assert.equal(connect.stepOf(facts({ tailnet: { ...UP, running: false } })), 'computer');
  assert.equal(connect.stepOf(facts({ tailnet: { ...UP, phones: 0 } })), 'phone');
  assert.equal(connect.stepOf(facts({ tailnet: { ...UP, phones: 0 }, paired: 1 })), 'done', 'a paired phone is a phone in the tailnet');
  assert.equal(connect.stepOf(facts({ tailnet: { ...UP, certsOn: false } })), 'certs');
  assert.equal(connect.stepOf(facts({ enabled: false })), 'access');
  assert.equal(connect.stepOf(facts({ setup: { state: 'needs-admin', steps: 'Run it as administrator.' } })), 'access');
  assert.equal(connect.stepOf(facts({ setup: null })), 'access');
  assert.equal(connect.stepOf(facts()), 'pair');
  assert.equal(connect.stepOf(facts({ paired: 2 })), 'done');
});

test('the card says which step of five it is on and what is done, then only the next step', () => {
  const certs = connect.connectRows(facts({ tailnet: { ...UP, certsOn: false } }));
  assert.deepEqual(keys(certs), ['phone.connect', 'phone.connect.dns', 'phone.connect.check']);
  assert.deepEqual([rowOf(certs, 'phone.connect').label, rowOf(certs, 'phone.connect').value], ['Connect your phone', 'Step 3 of 5']);
  assert.match(rowOf(certs, 'phone.connect').say, /Tailscale runs on this computer\. Your phone is in your tailnet\./);
  const step = rowOf(certs, 'phone.connect.dns');
  assert.deepEqual([step.label, step.kind, step.value, step.act], ['Turn on HTTPS certificates', 'button', 'Open the DNS page', 'open-dns']);
  assert.match(step.say, /only you can do/);
  assert.match(step.say, /HTTPS Certificates/);
  assert.match(step.say, /Enable HTTPS/);
  assert.deepEqual([rowOf(certs, 'phone.connect.check').value, rowOf(certs, 'phone.connect.check').act], ['Check again', 'check']);
  for (const r of certs) assert.equal(settingsModel.validateRow(r), '', r.key);
});

test('every step has its own words, all plain full sentences, and a way on', () => {
  const cases = {
    computer: facts({ tailnet: { ...UP, running: false } }), install: facts({ installed: false }), phone: facts({ tailnet: { ...UP, phones: 0 } }),
    access: facts({ enabled: false }), publishing: facts({ setup: null }), admin: facts({ setup: { state: 'needs-admin', steps: 'Open a terminal as administrator once.' } }),
    pair: facts(), done: facts({ paired: 1 }), looking: facts({ tailnet: null }), smoke: facts({ smoke: true }),
  };
  const seen = Object.fromEntries(Object.entries(cases).map(([name, f]) => [name, connect.connectRows(f)]));
  for (const [name, rows] of Object.entries(seen)) {
    for (const r of rows) {
      assert.equal(settingsModel.validateRow(r), '', `${name}: ${r.key}`);
      if (r.say) assert.match(r.say, SENTENCE, `${name}: ${r.key}`);
    }
  }
  assert.equal(rowOf(seen.install, 'phone.connect.check').label, 'Install Tailscale on this computer');
  assert.equal(rowOf(seen.computer, 'phone.connect.check').label, 'Start Tailscale on this computer');
  assert.match(rowOf(seen.phone, 'phone.connect.check').say, /App Store/);
  assert.deepEqual([rowOf(seen.access, 'phone.connect.on').value, rowOf(seen.access, 'phone.connect.on').act], ['Turn on', 'turn-on']);
  assert.match(rowOf(seen.access, 'phone.connect.on').say, /never on the open internet/);
  assert.equal(rowOf(seen.admin, 'phone.connect.check').say, 'Open a terminal as administrator once.');
  assert.match(rowOf(seen.publishing, 'phone.connect.check').say, /publish/);
  const code = rowOf(seen.pair, 'phone.connect.qr');
  assert.deepEqual([code.kind, code.value, rowOf(seen.pair, 'phone.connect').value], ['qr', URL, 'Step 5 of 5']);
  assert.deepEqual(keys(seen.pair), ['phone.connect', 'phone.connect.qr', 'phone.pair']);
  assert.deepEqual([rowOf(seen.done, 'phone.connect').value, rowOf(seen.done, 'phone.pair').label], ['Connected', 'Pair another phone']);
  assert.deepEqual(keys(seen.smoke), ['phone.connect', 'phone.pair'], 'the self-check publishes nothing and still pairs');
  assert.equal(rowOf(seen.looking, 'phone.connect').value, 'Looking');
});

test('each button key always does the same thing, whatever step the card is on', () => {
  const cases = [
    facts({ installed: false }), facts({ tailnet: { ...UP, running: false } }), facts({ tailnet: { ...UP, phones: 0 } }), facts({ tailnet: { ...UP, certsOn: false } }),
    facts({ enabled: false }), facts({ setup: null }), facts({ setup: { state: 'needs-admin', steps: 'Open a terminal as administrator once.' } }),
    facts(), facts({ paired: 1 }), facts({ smoke: true }),
  ];
  const acts = new Map();
  cases.flatMap(f => connect.connectRows(f)).filter(r => r.act).forEach(r => acts.set(r.key, new Set([...(acts.get(r.key) || []), r.act])));
  const mixed = [...acts].filter(([, set]) => set.size > 1).map(([key, set]) => `${key}: ${[...set].join(', ')}`);
  assert.deepEqual(mixed, [], 'a press is found again by its key when it lands, so a key that meant Check again must never mean Turn on');
  assert.deepEqual([...acts].map(([key, set]) => [key, [...set][0]]).sort(),
    [['phone.connect.check', 'check'], ['phone.connect.dns', 'open-dns'], ['phone.connect.on', 'turn-on'], ['phone.pair', 'make-code']]);
});

test('the phone\'s pairing screen sends the person to the card\'s own button, by the names settings shows', () => {
  const pair = require('../web/phone.js').render({ mode: 'pair', state: null }).pair;
  for (const words of ['Devices', connect.SAY.makeCode]) assert.ok(pair.includes(words), `the pairing screen names ${words}: ${pair}`);
  // The row is Pair your phone until one is paired and Pair another phone after, and the remote pairs the second device,
  // so the screen names the button only.
  assert.doesNotMatch(pair, /Pair your phone|Pair another phone/);
});

test('pairing shows the code while it works, and says when eight phones are paired already', () => {
  const live = connect.connectRows(facts({ code: { code: '123456' } }));
  assert.deepEqual([rowOf(live, 'phone.code').value, rowOf(live, 'phone.code').kind], ['123 456', 'shown']);
  const full = connect.connectRows(facts({ paired: 8, full: true }));
  assert.deepEqual([rowOf(full, 'phone.pair').disabled, rowOf(full, 'phone.pair').note], [true, 'Eight phones are paired already, so remove one first.']);
});

// ---------- the settings model and page: a QR row ----------

test('a qr row is valid with an address, is only shown, and goes to the page with its code already drawn', async () => {
  const model = settingsModel.createSettings({ read: () => ({}), save: () => {} });
  model.addSection({ id: 'phone', title: 'Phone', group: 'devices', rows: [{ key: 'phone.connect.qr', label: 'Open it on your iPhone', kind: 'qr', value: URL, say: 'Point the camera at it.' }] });
  const sym = qr.encode(URL);
  assert.deepEqual(model.sections()[0].rows[0], { key: 'phone.connect.qr', label: 'Open it on your iPhone', kind: 'qr', value: URL, say: 'Point the camera at it.',
    code: { box: sym.size + 2 * qr.QUIET, d: qr.pathOf(sym) } });
  await assert.rejects(model.set('phone.connect.qr', true), /is shown here/);
  assert.match(settingsModel.validateRow({ key: 'x.y', label: 'X', kind: 'qr', value: 'z'.repeat(300) }), /address/);
  assert.match(settingsModel.validateRow({ key: 'x.y', label: 'X', kind: 'qr', value: '' }), /address/);
});

test('the page draws a qr row as the code itself, with the address under it and a label a screen reader says', () => {
  const sym = qr.encode(URL);
  const code = { box: sym.size + 2 * qr.QUIET, d: qr.pathOf(sym) };
  const html = settingsPage.sectionsHtml([{ id: 'phone', title: 'Phone', rows: [{ key: 'phone.connect.qr', label: 'Open it on your iPhone', kind: 'qr', value: URL, code }] }], {});
  assert.match(html, new RegExp(`<svg class="qr" viewBox="0 0 ${code.box} ${code.box}" role="img" aria-label="A QR code of ${URL.replace(/[.]/g, '\\.')}"`));
  assert.ok(html.includes(`<path d="${code.d}"`), 'the code drawn is the encoder\'s own');
  const broken = URL.replace(/[./]/g, '$&<wbr>').replace(/[.]/g, '\\.');
  assert.match(html, new RegExp(`<span class="qr-address">${broken}</span>`), 'the address may break only after a dot or a slash, never inside a word');
  assert.match(html, /<li class="row kind-qr"/);
  for (const bad of [null, { box: 37, d: '"><script>' }, { box: -1, d: 'M1 1h1v1h-1z' }]) {
    const missing = settingsPage.sectionsHtml([{ id: 'phone', title: 'Phone', rows: [{ key: 'phone.connect.qr', label: 'Open it', kind: 'qr', value: URL, code: bad }] }], {});
    assert.doesNotMatch(missing, /<svg|<script/);
    assert.match(missing, /qr-address/, 'without a good code the page still shows the address');
  }
});

// ---------- the part ----------

function standIn(status) {
  const ran = [];
  const exec = async args => {
    ran.push(args.join(' '));
    if (args.join(' ') === 'status --json') return { code: 0, stdout: JSON.stringify(status), stderr: '' };
    if (args.join(' ') === 'serve status --json') return { code: 0, stdout: '{}', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };
  return { exec, ran };
}

const TAILNET = { BackendState: 'Running', Self: { DNSName: `${DNS}.` }, CertDomains: null, Peer: { a: { OS: 'iOS' } } };
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await new Promise(r => setTimeout(r, 15)); return fn(); };
const cardOf = ctx => settingsModel.of(ctx).sections().find(s => s.id === 'phone').rows;

test('with the phone page off the part reads Tailscale\'s status only, and shows the step it finds', async t => {
  const ctx = phoneCtx(t);
  const sent = [];
  ctx.send = (kind, name) => { sent.push([kind, name]); return 1; };
  const tail = standIn(TAILNET);
  phonePart.start(ctx, { runner: tail.exec });
  t.after(() => ctx.bus.emit('quit'));
  assert.ok(await until(() => rowOf(cardOf(ctx), 'phone.connect.dns') && rowOf(cardOf(ctx), 'phone.connect.dns').label === 'Turn on HTTPS certificates'));
  assert.deepEqual(tail.ran, ['status --json'], 'only a status read, never serve');
  assert.ok(sent.some(([kind, name]) => kind === 'settings' && name === 'settings.changed'), 'an open settings page is told');
  assert.equal(cardOf(ctx).some(r => r.key === 'phone.enabled'), false, 'no switch until it is on: the card turns it on');
});

test('Check again looks again, Open the DNS page opens Tailscale\'s page, and Turn on saves phone access', async t => {
  const saved = [];
  const opened = [];
  const ctx = phoneCtx(t);
  ctx.setConfig = next => { saved.push(next); ctx.config = next; ctx.bus.emit('config', next); };
  const tail = standIn(TAILNET);
  phonePart.start(ctx, { runner: tail.exec, openUrl: url => { opened.push(url); }, port: 0 });
  t.after(async () => { ctx.bus.emit('quit'); await ctx.phone.close(); });
  await until(() => tail.ran.length === 1);
  await settingsModel.of(ctx).set('phone.connect.dns', true);
  assert.deepEqual(opened, ['https://login.tailscale.com/admin/dns']);
  await settingsModel.of(ctx).set('phone.connect.check', true);
  assert.ok(await until(() => tail.ran.length === 2), `ran ${tail.ran.join(', ')}`);
  assert.ok(tail.ran.every(a => a === 'status --json'));
  const on = standIn({ ...TAILNET, CertDomains: [DNS] });
  const ctx2 = phoneCtx(t);
  ctx2.setConfig = next => { saved.push(next); ctx2.config = next; ctx2.bus.emit('config', next); };
  phonePart.start(ctx2, { runner: on.exec, port: 0 });
  t.after(async () => { ctx2.bus.emit('quit'); await ctx2.phone.close(); });
  assert.ok(await until(() => rowOf(cardOf(ctx2), 'phone.connect.on') && rowOf(cardOf(ctx2), 'phone.connect.on').value === 'Turn on'));
  await settingsModel.of(ctx2).set('phone.connect.on', true);
  assert.equal(saved[saved.length - 1].phone.enabled, true);
  assert.ok(await until(() => on.ran.some(a => a.startsWith('serve --bg'))), `ran ${on.ran.join(', ')}`);
  assert.ok(await until(() => rowOf(cardOf(ctx2), 'phone.connect.qr')), 'published, the card shows the QR code');
  assert.equal(rowOf(cardOf(ctx2), 'phone.connect.qr').value, `https://${DNS}:8443/phone`);
  assert.ok(cardOf(ctx2).some(r => r.key === 'phone.enabled' && r.kind === 'toggle'), 'once on, it can be turned off');
});

// Review fix (RM, 2026-12-16): every settings write from a paired device saves config, and the bus says config each
// time; only a change to the phone's own settings follows it again, so a device cannot make Tailscale run with each one.
test('a config change outside the phone\'s settings asks Tailscale nothing; a change to them follows it again', async t => {
  const ctx = phoneCtx(t);
  ctx.config = { ...ctx.config, phone: { ...(ctx.config.phone || {}), enabled: true } };
  const tail = standIn({ ...TAILNET, CertDomains: [DNS] });
  phonePart.start(ctx, { runner: tail.exec, port: 0 });
  t.after(async () => { ctx.bus.emit('quit'); await ctx.phone.close(); });
  assert.ok(await until(() => tail.ran.some(a => a.startsWith('serve --bg'))), `ran ${tail.ran.join(', ')}`);
  await new Promise(r => setTimeout(r, 100));
  const before = tail.ran.length;
  for (let i = 0; i < 10; i += 1) {
    ctx.config = { ...ctx.config, look: { ...(ctx.config.look || {}), jiggle: i % 2 ? 0.5 : 0.55 } };
    ctx.bus.emit('config', ctx.config);
  }
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(tail.ran.slice(before), [], 'ten jiggle changes ran no Tailscale');
  ctx.config = { ...ctx.config, phone: { ...ctx.config.phone, httpsPort: 8444 } };
  ctx.bus.emit('config', ctx.config);
  assert.ok(await until(() => tail.ran.slice(before).includes('status --json')), 'a phone setting is followed again');
});

// A stand-in whose status can change between looks, as Tailscale's does when the person turns HTTPS on in a browser.
function changing(status) {
  const ran = [];
  let now = status;
  const exec = async args => {
    ran.push(args.join(' '));
    if (args.join(' ') === 'status --json') return { code: 0, stdout: JSON.stringify(now), stderr: '' };
    return { code: 0, stdout: args.join(' ') === 'serve status --json' ? '{}' : '', stderr: '' };
  };
  return { exec, ran, become: next => { now = next; } };
}

test('a press that lands after the card moved on never turns phone access on: only Turn on does', async t => {
  const saved = [];
  const ctx = phoneCtx(t);
  ctx.setConfig = next => { saved.push(next); ctx.config = next; ctx.bus.emit('config', next); };
  const tail = changing(TAILNET);
  phonePart.start(ctx, { runner: tail.exec, openUrl: () => {}, port: 0 });
  t.after(async () => { ctx.bus.emit('quit'); await ctx.phone.close(); });
  assert.ok(await until(() => cardOf(ctx).some(r => r.value === 'Open the DNS page')));
  const pressed = cardOf(ctx).find(r => r.value === 'Open the DNS page').key;
  const again = cardOf(ctx).find(r => r.value === 'Check again').key;
  tail.become({ ...TAILNET, CertDomains: [DNS] });
  await settingsModel.of(ctx).set(again, true);
  assert.ok(await until(() => cardOf(ctx).some(r => r.value === 'Turn on')), 'the card moved on to phone access');
  // The person's second press on Open the DNS page arrives now, after the card was drawn again.
  await settingsModel.of(ctx).set(pressed, true).catch(() => {});
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(saved, [], 'phone access stays off until its own button is pressed');
  assert.ok(tail.ran.every(a => a === 'status --json'), `ran ${tail.ran.join(', ')}`);
});

test('in the self-check the card says so and Tailscale is never asked', async t => {
  const ctx = phoneCtx(t, { SMOKE: true });
  const tail = standIn(TAILNET);
  phonePart.start(ctx, { runner: tail.exec });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(rowOf(cardOf(ctx), 'phone.connect').value, 'Not in the self-check');
  await settingsModel.of(ctx).set('phone.pair', true);
  assert.deepEqual(tail.ran, []);
  assert.ok(path.isAbsolute(ctx.dataDir));
});
