'use strict';
// The settings page, rendered hidden (see tools/render/harness.js):
//   settings-<group>-900.png  each of the four groups (account, preferences, devices, workspace) in a window 900 px
//                      wide, the list of groups on the left, as the window shows it when it opens at that group
//   settings-<group>-600.png  the same at 600 px, the narrowest width that keeps the list on the left
//   settings-tabs-520.png     the Devices group at 520 px, where the list becomes tabs along the top
//   commands.png       the Commands list, with the talk key LocalFlow reported in its hello
//   commands-end.png   the same list scrolled to its end
//   settings-refused.png  Preferences after two refused changes: a work folder that does not exist, typed in its box,
//                      and a switch that could not be saved because the settings file could not be read
//   settings-phone-certs-900.png  Devices with Connect your phone at step 3 of 5, the one step only the person can do:
//                      HTTPS certificates in the Tailscale admin console, with Open the DNS page and Check again
//   settings-phone-scan-900.png and -520.png  Connect your phone at step 5 of 5: the phone page's address as a QR code
//                      to open on the iPhone, and pairing (lib/phone-connect.js rows for a made-up tailnet; the self-check
//                      never asks Tailscale, so these two steps come from made-up facts)
//   settings-changed-900.png and -520.png  Preferences a moment after Jiggle was set to 0.65 from a paired iPhone:
//                      "Changed from iPhone." under its row, from the settings.changed event the part sends (RM)
//   settings-memory-900.png and -600.png  Preferences opened at Memory (CTX decision 12), from parts/45-memory.js on a
//                      made-up 31.7 GB computer with 18.4 GB free: the hold, the keep line with its default, the longest
//                      wait and what is free now
// The Context group reads files from its own doors, so tools/render/screens/context.js draws it, with its sentence.
// The data comes from the real parts where they need nothing on disk: parts/70-settings.js, parts/65-devices.js (with a
// made-up computer name and two made-up teammates) and parts/60-phone.js (in the self-check, so it never listens or
// asks Tailscale, with a temp data folder that is removed after). The Accounts and Workspace sections need sign-ins
// and a private repo, so stand-ins give rows in the shape parts/30-accounts.js and parts/40-sync.js give them. Nothing
// is written outside the temp folder, no program starts and no window opens. The page gets the data through a
// stand-in window.aidinal that answers the settings doors. Each view is checked for overflow and cut-off words.
const fs = require('fs');
const os = require('os');
const path = require('path');
const configLib = require('../../../lib/config');
const { createDoors } = require('../../../lib/doors');
const { createBus } = require('../../../lib/parts');
const settingsModel = require('../../../lib/settings-model');
const part = require('../../../parts/70-settings');
const devicesPart = require('../../../parts/65-devices');
const phonePart = require('../../../parts/60-phone');
const phoneConnect = require('../../../lib/phone-connect');
const memoryPart = require('../../../parts/45-memory');

const ROOT = path.join(__dirname, '..', '..', '..');
const HEIGHT = 820;
const WIDTHS = Object.freeze([900, 600]);
const TABS_WIDTH = 520;
const SETTLE_MS = 450;        // the panel's arrival takes 280 ms
const SCROLL_MS = 200;
const MINUTE_MS = 60 * 1000;
const LOCALFLOW = Object.freeze({ v: 1, engine: 'localflow', type: 'hello', talkKey: 'LeftAlt', askKey: 'RightAlt' });
const GROUPS = Object.freeze(settingsModel.GROUPS.map(g => g.id).filter(id => id !== 'context'));
const COMMANDS = Object.freeze({ view: 'commands', file: 'commands.png', rows: 18, width: 600 });
const REFUSED_FILE = 'settings-refused.png';
// A work folder that does not exist on any computer, at the top of the drive the temp folder is on.
const MISSING = path.join(path.parse(os.tmpdir()).root, 'Covort render', 'No such folder');
const SWITCH = 'orb.userSettings';
// The render screen saves nothing: its setConfig refuses as main.js does when the settings file could not be read.
const READ_ONLY = 'Covort could not read your settings file when it started, so it saves no settings until it starts again.';

// Stand-ins in the shape the accounts and workspace parts give their rows, with made-up accounts and a made-up repo.
function standIns(model) {
  model.addSection({ id: 'accounts', title: 'Accounts', group: 'account', order: 50,
    say: 'Each account is a sign-in on this computer. Orbs keep your own settings, rules, skills, agents and memory on every one.', rows: [
      { key: 'accounts.switchAutomatically', label: 'Switch account by itself', kind: 'toggle', value: true,
        say: 'When an account runs out, an orb moves to the next account that still has its model, yours first and then pooled. Off, it asks first. It never changes the model.' },
      { key: 'accounts.slotsDir', label: 'Sign-in slots folder', kind: 'text', value: '', placeholder: 'The .claude-accounts folder in your home folder',
        say: 'Each extra account signs in once in its own folder here. Run .\\accounts.ps1 to make one.' },
      { key: 'accounts.slot.a_sam_main', label: 'Main', kind: 'shown', value: 'Signed in and ready.',
        say: 'Yours. Weekly limit: 42 percent used. Used so far: Opus, 1,204,300 tokens; Sonnet, 88,120 tokens.' },
      { key: 'accounts.slot.a_sam_2', label: 'Sam Max 2', kind: 'shown', value: 'Signed in and ready.', say: 'Yours, pooled. Weekly limit: 8 percent used. Nothing is counted on it yet.' },
      { key: 'accounts.slot.a_brady_1', label: 'Brady Max', kind: 'shown', value: 'Signed in and ready.', say: 'Pooled, from Brady. Used so far: Sonnet, 22,400 tokens.' },
      { key: 'accounts.pool.a_sam_2', label: 'Pool Sam Max 2', kind: 'toggle', value: true, say: 'Your teammates in this workspace can use it once you sign in to it on their computer.' },
    ] });
  const options = (...pairs) => pairs.map(([value, label]) => ({ value, label }));
  model.addSection({ id: 'main', title: 'Main orb', order: 70, say: 'The main orb holds Needs you, Plain and its terminal. New orbs join the space it shows.', rows: [
    { key: 'main.space', label: 'Space', kind: 'choice', value: 'restomo', options: options(['personal', 'Personal'], ['restomo', 'Restomo']) },
  ] });
  model.addSection({ id: 'workspace', title: 'Workspace', group: 'workspace', order: 60,
    say: 'The private repo keeps a workspace in step: who is working on what, suggestions, the shared rules, notes and the ship gate.', rows: [
      { key: 'workspace.restomo.remote', label: 'Private repo', kind: 'text', value: 'github.com/example/restomo-space', placeholder: 'github.com/owner/repo' },
      { key: 'workspace.restomo.connect', label: 'Connect', kind: 'button', value: 'Connect again', say: 'Copies the private repo to this computer and starts syncing it.' },
      { key: 'workspace.restomo.state', label: 'Sync', kind: 'shown', value: 'Synced at 9:41.' },
      { key: 'workspace.restomo.gate', label: 'Ship gate', kind: 'choice', value: 'checks', options: options(['checks', 'When checks pass'], ['ask', 'Always ask'], ['owner', 'Each owner']) },
      { key: 'workspace.restomo.show', label: 'Show', kind: 'choice', value: 'everyone', options: options(['everyone', 'Everyone'], ['mine', 'Mine']) },
      { key: 'workspace.restomo.syncOn', label: 'Sync on this computer', kind: 'toggle', value: true },
    ] });
}

// The memory gate for the Memory rows: lib/hook-ram.js once it is in this build (CTG), else a stand-in with its defaults
// for this computer's size. Nothing is reserved and nothing waits.
const GB = 1024;
const MEMORY_OS = Object.freeze({ freemem: () => 18.4 * GB * GB * GB, totalmem: () => 31.7 * GB * GB * GB, cpus: () => new Array(8).fill({}) });
function memoryGate() {
  try { return require('../../../lib/hook-ram'); } catch {
    const keepOf = (config, totalMb) => { const own = ((config && config.memory) || {}).keepFreeGb; return own ? own * GB : Math.min(6 * GB, Math.max(1.5 * GB, Math.round(totalMb / 8 / 512) * 512)); };
    return { settingsOf: (config, totalMb) => ({ hold: ((config && config.memory) || {}).hold !== false, keepFreeMb: keepOf(config, totalMb), releaseMb: keepOf(config, totalMb) + 512,
      maxWaitMs: 10 * MINUTE_MS, agentMb: 512, buildMb: 1536, orbMb: 820, heavy: [] }), admit: () => ({ ok: true }), waiting: () => [], overrideUntil: () => 0, setOverride: () => {} };
  }
}
const MEMORY_WORDS = Object.freeze(['Memory', 'Covort checks free memory every 2 seconds.', 'Hold new work when memory is low', 'Keep this much memory free',
  'Covort keeps 4 GB free, the default for 31.7 GB.', 'Longest wait for one step', 'Free now', '18.4 GB of 31.7 GB']);

// Connect your phone at a step, for a made-up tailnet: the card's own rows, cleaned by the settings model as the page
// gets them, in the place of the self-check's Phone section.
const MADE_UP_URL = 'https://studio-pc.tail0000.ts.net:8443/phone';
const CARD_STEPS = Object.freeze({
  certs: { smoke: false, installed: true, tailnet: { running: true, dnsName: 'studio-pc.tail0000.ts.net', certsOn: false, phones: 1 }, enabled: false, setup: null,
    url: '', paired: 0, code: null, full: false },
  scan: { smoke: false, installed: true, tailnet: { running: true, dnsName: 'studio-pc.tail0000.ts.net', certsOn: true, phones: 1 }, enabled: true,
    setup: { state: 'ok', steps: '' }, url: MADE_UP_URL, paired: 0, code: { code: '418207' }, full: false },
});

function withCard(data, step) {
  const shown = data.sections.find(s => s.id === 'phone');
  const model = settingsModel.createSettings({});
  model.addSection({ id: 'phone', title: shown.title, group: 'devices', say: shown.say,
    rows: phoneConnect.connectRows(CARD_STEPS[step]).map(({ act, ...row }) => (act ? { ...row, run: () => {} } : row)) });
  const card = model.sections()[0];
  return { ...data, sections: data.sections.map(s => (s.id === 'phone' ? card : s)) };
}

function peers(now) {
  return [
    { person: 'brady', name: 'Brady', color: '#e3a6ff', computer: 'bradyarm1', online: true, working: true, beat: now - MINUTE_MS },
    { person: 'lee', name: 'Lee', color: '#9fe0c8', computer: 'leepc2', online: false, working: false, beat: now - 3 * 60 * MINUTE_MS },
  ];
}

// The sections and the Commands list as the parts answer them, and what the part says to the two refused changes.
async function pageData(dataDir) {
  const config = { ...configLib.validate({ v: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' } }).config, computer: 'sampc0a1', workspaces: [{ id: 'restomo' }] };
  const ctx = {
    ROOT, SMOKE: true, config, engine: LOCALFLOW, dataDir, tools: {}, menus: { tray: [], orb: [] }, problems: [], notices: [],
    notice(line) { this.notices.push(line); }, send: () => 0, bus: createBus(), doors: createDoors({ kindOf: s => (s && s.kind) || null }),
    openWindow() { throw new Error('The render screen opens no windows.'); },
    setConfig() { throw new Error(READ_ONLY); },
    mail: { peers: space => (space === 'restomo' ? peers(Date.now()) : []) },
  };
  standIns(settingsModel.of(ctx));
  phonePart.start(ctx, { runner: () => { throw new Error('The render screen never asks Tailscale.'); } });
  devicesPart.start(ctx, { hostname: () => 'STUDIO-PC' });
  memoryPart.start(ctx, { os: MEMORY_OS, ram: memoryGate(), every: () => 0, stop: () => {} });
  const noProgram = () => { throw new Error('The render screen starts no programs.'); };
  await part.start(ctx, { home: os.tmpdir(), findAhk: () => '', listProcesses: async () => [], spawn: noProgram });
  const ask = (name, payload) => ctx.doors.run(name, payload, { kind: 'settings' });
  const sections = await ask('settings.sections');
  const commands = await ask('settings.commands');
  const flip = sections.flatMap(s => s.rows).find(r => r.key === SWITCH);
  const folder = await ask('settings.set', { key: 'workdir', value: MISSING });
  const toggle = await ask('settings.set', { key: SWITCH, value: !(flip && flip.value) });
  const refused = { workdir: folder.error || '', [SWITCH]: toggle.error || '' };
  ctx.bus.emit('quit');
  return { sections, commands, refused, problems: [...ctx.problems] };
}

// A stand-in for preload.js's window.aidinal that answers the settings doors from data, and refuses the two changes
// with the part's own sentences.
function shellScript(data, start) {
  const json = JSON.stringify({ data, start }).replace(/</g, '\\u003c');
  return `(() => { const { data, start } = ${json}; const listeners = {};
    const answers = { 'settings.start': start, 'settings.sections': data.sections, 'settings.commands': data.commands };
    const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
    const refuse = p => ({ error: p && has(data.refused, p.key) ? data.refused[p.key] : 'The render screen saves no settings.' });
    window.aidinal = {
      call: (name, payload) => Promise.resolve(name === 'settings.set' ? refuse(payload)
        : has(answers, name) ? answers[name] : { error: 'The render screen does not answer ' + name + '.' }),
      on: (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); return () => {}; },
    };
    window.__settingsEmit = (name, payload) => (listeners[name] || []).forEach(cb => cb(payload));
  })();`;
}

const drawnCommands = rows => `document.querySelectorAll('#commands .row').length >= ${rows} && !document.getElementById('commands').hidden`;
const drawnGroup = group => `(() => { const p = document.getElementById('g-${group}'); return Boolean(p && !p.hidden && p.querySelector('.row, .empty')); })()`;

// What the page looks like once drawn: its height, overflow, title, which group is in view, where the list is, and
// any words cut off in the part on screen.
async function measure(page, view) {
  return page.js(`(() => {
    const doc = document.documentElement, pane = document.getElementById('${view}');
    const shown = [...pane.querySelectorAll('.pane:not([hidden]), .group')].filter(e => e.offsetParent !== null);
    const side = document.querySelector('.side'), sideBox = side ? side.getBoundingClientRect() : null;
    const selected = document.querySelector('.side-item[aria-selected="true"]');
    return { height: Math.ceil(doc.scrollHeight), overflow: doc.scrollWidth > innerWidth, title: document.getElementById('title').textContent,
      rows: shown.reduce((n, e) => n + e.querySelectorAll('.row').length, 0), status: document.getElementById('status').textContent,
      group: selected ? selected.dataset.section : '', listOnTop: Boolean(sideBox && sideBox.width > innerWidth / 2),
      clipped: [...pane.querySelectorAll('.label, .cap, .shown, .opt, .side-name')].filter(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent) };
  })()`);
}

async function shoot(kit, data, { view, section, anchor, width, file, ready, card }) {
  const page = await kit.open({ path: '/settings', width, height: HEIGHT, inject: [shellScript(data, section ? { view, section, ...(anchor ? { anchor } : {}) } : { view })] });
  await page.until(ready);
  await page.wait(SETTLE_MS);
  const seen = await measure(page, view);
  const shot = await page.shot(file);
  if (anchor === 'memory') await judgeMemory(kit, shot, page);   // before the page is scrolled to its end
  let end = null;
  if (seen.height > HEIGHT) {
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    await page.wait(SCROLL_MS);
    end = await page.shot(file.replace(/\.png$/, '-end.png'));
  }
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (card) await judgeCard(kit, { card, shot }, page);
  page.close();
  return { view, section: section || '', width, shot, end, seen, errors };
}

function judge(kit, result) {
  const { view, section, width, seen, errors } = result;
  const what = `The ${section || view} view at ${width} px`;
  const wanted = view === 'commands' ? 'Commands' : 'Settings';
  if (seen.title !== wanted) kit.fail(`${what} is headed ${JSON.stringify(seen.title)}, not ${wanted}.`);
  if (section && seen.group !== section) kit.fail(`${what} shows the ${seen.group} group.`);
  if (section && seen.listOnTop !== (width < 600)) kit.fail(`${what} has the list of groups ${seen.listOnTop ? 'along the top' : 'on the left'}.`);
  if (seen.overflow) kit.fail(`${what} is wider than its window.`);
  if (seen.clipped.length) kit.fail(`${what} cuts off ${seen.clipped.join(', ')}.`);
  if (seen.status) kit.fail(`${what} says ${JSON.stringify(seen.status)} instead of nothing.`);
  if (errors.length) kit.fail(`${what} logged errors: ${errors.join(' ')}`);
}

// The two refused changes, made as the person makes them: the path typed in the work folder box, then the switch.
const typeMissing = `(() => { const box = document.querySelector('.field[data-key="workdir"]'); box.value = ${JSON.stringify(MISSING)};
  box.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
const pressSwitch = `(() => { document.querySelector('.switch[data-key="${SWITCH}"]').click(); return true; })()`;
const reasons = n => `document.querySelectorAll('#settings .refused').length >= ${n}`;

// Where each refusal is: the box's text and mark, the reasons the controls point at, which reasons are on screen
// without scrolling, and whether the status line shows its sentence on screen as well.
async function measureRefused(page) {
  return page.js(`(() => {
    const doc = document.documentElement, status = document.getElementById('status'), at = status.getBoundingClientRect();
    const box = document.querySelector('.field[data-key="workdir"]'), flip = document.querySelector('.switch[data-key="${SWITCH}"]');
    const reasonOf = e => { const r = e && document.getElementById(e.getAttribute('aria-describedby') || ''); return r ? r.textContent : ''; };
    const inView = e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.top >= 0 && r.bottom <= innerHeight; };
    return { height: Math.ceil(doc.scrollHeight), overflow: doc.scrollWidth > innerWidth,
      value: box ? box.value : '', invalid: box ? box.getAttribute('aria-invalid') : '', tied: [reasonOf(box), reasonOf(flip)],
      onScreen: [...document.querySelectorAll('#settings .refused')].filter(inView).map(e => e.textContent),
      status: status.textContent, statusShown: at.width > 1 && at.height > 1 };
  })()`);
}

async function shootRefused(kit, data) {
  const page = await kit.open({ path: '/settings', width: WIDTHS[0], height: HEIGHT, inject: [shellScript(data, { view: 'settings', section: 'preferences' })] });
  await page.until(drawnGroup('preferences'));
  await page.js(typeMissing);
  await page.until(reasons(1));
  await page.js(pressSwitch);
  await page.until(reasons(2));
  await page.wait(SETTLE_MS);
  const seen = await measureRefused(page);
  const shot = await page.shot(REFUSED_FILE);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  return { view: 'refused', section: 'preferences', width: WIDTHS[0], shot, end: null, seen, errors };
}

function judgeRefused(kit, data, { seen, errors }) {
  const said = [data.refused.workdir, data.refused[SWITCH]];
  if (!said[0].includes(MISSING) || said[1] !== READ_ONLY) kit.fail(`The settings part did not refuse the two changes as expected: ${JSON.stringify(said)}.`);
  if (seen.value !== MISSING || seen.invalid !== 'true') kit.fail('The refused work folder is not kept in its box, marked as refused.');
  if (seen.tied.join('|') !== said.join('|')) kit.fail(`The refused controls do not point at their reasons: ${JSON.stringify(seen.tied)}.`);
  if (said.some(s => !seen.onScreen.includes(s))) kit.fail('A refusal is not on screen, by its setting, when the window is at its top.');
  if (seen.status !== said[1] || seen.statusShown) kit.fail('The status line shows the refusal on screen a second time, or does not keep it for screen readers.');
  if (seen.overflow) kit.fail('The refused settings are wider than their window.');
  if (errors.length) kit.fail(`The refused settings logged errors: ${errors.join(' ')}`);
}

// ---------- Changed from iPhone (RM) ----------

const CHANGED = Object.freeze({ key: 'look.jiggle', from: 'iPhone', value: 0.65, words: 'Changed from iPhone.', widths: [900, TABS_WIDTH] });

// The sections as they are once the iPhone set Jiggle: the row's value moved.
function withJiggle(data) {
  const sections = data.sections.map(s => ({ ...s, rows: s.rows.map(r => (r.key === CHANGED.key ? { ...r, value: CHANGED.value } : r)) }));
  return { ...data, sections };
}

// Where the line is: its words, the row it sits in, whether it is on screen and under the row's own words.
async function measureChanged(page) {
  return page.js(`(() => {
    const line = document.querySelector('#settings .changed'), row = line && line.closest('.row'), what = line && line.closest('.what');
    const box = line ? line.getBoundingClientRect() : null, label = row ? row.querySelector('.label').getBoundingClientRect() : null;
    return { text: line ? line.textContent : '', row: row ? row.dataset.row : '', inWhat: Boolean(what), lines: document.querySelectorAll('#settings .changed').length,
      onScreen: Boolean(box && box.width > 1 && box.top >= 0 && box.bottom <= innerHeight), below: Boolean(box && label && box.top >= label.bottom),
      overflow: document.documentElement.scrollWidth > innerWidth, opacity: line ? Number(getComputedStyle(line).opacity) : 0 };
  })()`);
}

async function shootChanged(kit, data, width) {
  const page = await kit.open({ path: '/settings', width, height: HEIGHT, inject: [shellScript(withJiggle(data), { view: 'settings', section: 'preferences' })] });
  await page.until(drawnGroup('preferences'));
  await page.js(`window.__settingsEmit('settings.changed', ${JSON.stringify({ key: CHANGED.key, from: CHANGED.from })}); true`);
  await page.until(`Boolean(document.querySelector('#settings .changed'))`);
  await page.wait(SETTLE_MS);
  const seen = await measureChanged(page);
  const shot = await page.shot(`settings-changed-${width}.png`);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  return { view: 'changed', section: 'preferences', width, shot, end: null, seen: { ...seen, height: 0, rows: 0 }, errors };
}

function judgeChanged(kit, { width, seen, errors }) {
  const what = `"${CHANGED.words}" at ${width} px`;
  if (seen.text !== CHANGED.words || seen.lines !== 1) kit.fail(`${what} reads ${JSON.stringify(seen.text)} on ${seen.lines} rows.`);
  if (seen.row !== CHANGED.key || !seen.inWhat || !seen.below) kit.fail(`${what} is not under the words of the Jiggle row.`);
  if (!seen.onScreen || seen.opacity < 0.99) kit.fail(`${what} is not on screen, whole, once it settled.`);
  if (seen.overflow) kit.fail(`${what} makes the page wider than its window.`);
  if (errors.length) kit.fail(`${what} logged errors: ${errors.join(' ')}`);
}

function specs() {
  const groups = GROUPS.flatMap(section => WIDTHS.map(width => ({ view: 'settings', section, width, file: `settings-${section}-${width}.png`, ready: drawnGroup(section) })));
  const tabs = { view: 'settings', section: 'devices', width: TABS_WIDTH, file: `settings-tabs-${TABS_WIDTH}.png`, ready: drawnGroup('devices') };
  const card = (step, width) => ({ view: 'settings', section: 'devices', width, file: `settings-phone-${step}-${width}.png`, ready: drawnGroup('devices'), card: step });
  const memory = width => ({ view: 'settings', section: 'preferences', anchor: 'memory', width, file: `settings-memory-${width}.png`, ready: drawnGroup('preferences') });
  return [...groups, tabs, card('certs', 900), card('scan', 900), card('scan', TABS_WIDTH), ...WIDTHS.map(memory), { ...COMMANDS, ready: drawnCommands(COMMANDS.rows) }];
}

// What a Connect your phone view must show, and that its QR code is drawn.
const CARD_WORDS = Object.freeze({
  certs: ['Connect your phone', 'Step 3 of 5', 'Turn on HTTPS certificates', 'Enable HTTPS', 'Open the DNS page', 'Check again'],
  scan: ['Connect your phone', 'Step 5 of 5', 'Open it on your iPhone', MADE_UP_URL, 'Make a code', '418 207'],
});

// Preferences opened at Memory: every word of its section, and its heading brought into view.
async function judgeMemory(kit, shot, page) {
  const text = await page.js("document.getElementById('settings').innerText");
  MEMORY_WORDS.forEach(w => { if (!String(text).includes(w)) kit.fail(`${path.basename(shot.file)}: Memory does not say ${JSON.stringify(w)}.`); });
  const top = await page.js("(() => { const s = document.getElementById('s-memory'); return s ? Math.round(s.getBoundingClientRect().top) : -1; })()");
  if (!(top > -24 && top < HEIGHT / 2)) kit.fail(`${path.basename(shot.file)}: the Memory section is not brought into view (its top at ${top} px).`);
}

async function judgeCard(kit, result, page) {
  const words = CARD_WORDS[result.card] || [];
  const text = await page.js('document.getElementById(\'settings\').innerText');
  words.forEach(w => { if (!String(text).includes(w)) kit.fail(`${result.shot.file}: Connect your phone does not say ${JSON.stringify(w)}.`); });
  const drawn = await page.js(`(() => { const s = document.querySelector('svg.qr'); return s ? Math.round(s.getBoundingClientRect().width) : 0; })()`);
  if (result.card === 'scan' && drawn < 150) kit.fail(`${result.shot.file}: the QR code is ${drawn} px wide, too small for a camera at a glance.`);
}

module.exports = async function settingsScreen(kit) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-render-settings-'));
  let data;
  try { data = await pageData(dataDir); } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
  if (data.problems.length) kit.fail(`The settings parts named problems: ${data.problems.join(' ')}`);
  const talk = data.commands.groups.flatMap(g => g.rows).find(r => r.id === 'talk');
  if (!talk || talk.keys[0] !== 'Hold Left Alt') kit.fail('The Commands list does not show the talk key LocalFlow reported.');
  const results = [];
  for (const spec of specs()) {
    const result = await shoot(kit, spec.card ? withCard(data, spec.card) : data, spec);
    judge(kit, result);
    results.push(result);
  }
  const refusedResult = await shootRefused(kit, data);
  judgeRefused(kit, data, refusedResult);
  results.push(refusedResult);
  for (const width of CHANGED.widths) {
    const changed = await shootChanged(kit, data, width);
    judgeChanged(kit, changed);
    results.push(changed);
  }
  const summary = results.map(r => ({ view: r.view, section: r.section, files: [r.shot, r.end].filter(Boolean).map(s => path.basename(s.file)), width: r.width,
    pageHeight: r.seen.height, rows: r.seen.rows }));
  kit.write('settings.json', { views: summary, sections: data.sections.map(s => `${s.group}: ${s.title}`) });
  return { views: summary };
};
