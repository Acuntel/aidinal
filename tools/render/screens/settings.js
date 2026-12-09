'use strict';
// The settings page, rendered hidden (see tools/render/harness.js):
//   settings.png       the settings sections as parts/70-settings.js gives them, for Sam on a computer without
//                      AutoHotkey, as the window shows them when it opens
//   settings-end.png   the same page scrolled to its end
//   commands.png       the Commands list, with the talk key LocalFlow reported in its hello
//   commands-end.png   the same list scrolled to its end
//   settings-refused.png  the settings view after two refused changes: a work folder that does not exist, typed in
//                      its box, and a switch that could not be saved because the settings file could not be read
// The data comes from the real part, started on a small stand-in shell: nothing is written to disk, no program starts
// and no window opens (the refused work folder is a folder that does not exist, and the part only looks for it). The
// page gets the data through a stand-in window.aidinal that answers the settings doors. Each view is drawn at the
// window's own size (a window cannot be taller than the screen, so the rest of the page is a second picture), and
// checked at its narrowest width for overflow.
const os = require('os');
const path = require('path');
const configLib = require('../../../lib/config');
const { createDoors } = require('../../../lib/doors');
const { createBus } = require('../../../lib/parts');
const part = require('../../../parts/70-settings');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 600;            // parts/70-settings.js opens the page 600 by 820
const HEIGHT = 820;
const NARROW = 440;           // and lets it shrink to 440 by 520
const NARROW_HEIGHT = 520;
const SETTLE_MS = 450;        // the panel's arrival takes 280 ms
const SCROLL_MS = 200;
const LOCALFLOW = Object.freeze({ v: 1, engine: 'localflow', type: 'hello', talkKey: 'LeftAlt', askKey: 'RightAlt' });
const VIEWS = Object.freeze([{ view: 'settings', file: 'settings.png', rows: 12 }, { view: 'commands', file: 'commands.png', rows: 18 }]);
const REFUSED_FILE = 'settings-refused.png';
// A work folder that does not exist on any computer, at the top of the drive the temp folder is on.
const MISSING = path.join(path.parse(os.tmpdir()).root, 'Aidinal render', 'No such folder');
const SWITCH = 'orb.userSettings';
// The render screen saves nothing: its setConfig refuses as main.js does when the settings file could not be read.
const READ_ONLY = 'Aidinal could not read your settings file when it started, so it saves no settings until it starts again.';

// The sections and the Commands list as the part answers them, and what the part says to the two refused changes.
async function pageData() {
  const config = configLib.validate({ v: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' } }).config;
  const ctx = {
    ROOT, SMOKE: true, config, engine: LOCALFLOW, dataDir: '', tools: {}, menus: { tray: [], orb: [] }, problems: [], notices: [],
    notice(line) { this.notices.push(line); }, send: () => 0, bus: createBus(), doors: createDoors({ kindOf: s => (s && s.kind) || null }),
    openWindow() { throw new Error('The render screen opens no windows.'); },
    setConfig() { throw new Error(READ_ONLY); },
  };
  const noProgram = () => { throw new Error('The render screen starts no programs.'); };
  await part.start(ctx, { home: os.tmpdir(), findAhk: () => '', listProcesses: async () => [], spawn: noProgram });
  const ask = (name, payload) => ctx.doors.run(name, payload, { kind: 'settings' });
  const sections = await ask('settings.sections');
  const commands = await ask('settings.commands');
  const flip = sections.flatMap(s => s.rows).find(r => r.key === SWITCH);
  const folder = await ask('settings.set', { key: 'workdir', value: MISSING });
  const toggle = await ask('settings.set', { key: SWITCH, value: !(flip && flip.value) });
  const refused = { workdir: folder.error || '', [SWITCH]: toggle.error || '' };
  return { sections, commands, refused, problems: [...ctx.problems] };
}

// A stand-in for preload.js's window.aidinal that answers the settings doors from data, and refuses the two changes
// with the part's own sentences.
function shellScript(data, view) {
  const json = JSON.stringify({ data, view }).replace(/</g, '\\u003c');
  return `(() => { const { data, view } = ${json}; const listeners = {};
    const answers = { 'settings.start': { view }, 'settings.sections': data.sections, 'settings.commands': data.commands };
    const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
    const refuse = p => ({ error: p && has(data.refused, p.key) ? data.refused[p.key] : 'The render screen saves no settings.' });
    window.aidinal = {
      call: (name, payload) => Promise.resolve(name === 'settings.set' ? refuse(payload)
        : has(answers, name) ? answers[name] : { error: 'The render screen does not answer ' + name + '.' }),
      on: (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); return () => {}; },
    };
  })();`;
}

const drawn = (view, rows) => `document.querySelectorAll('#${view} .row').length >= ${rows} && !document.getElementById('${view}').hidden`;

// What the page looks like once drawn: its height, overflow, title and errors.
async function measure(page, view) {
  return page.js(`(() => {
    const doc = document.documentElement, pane = document.getElementById('${view}');
    return { height: Math.ceil(doc.scrollHeight), overflow: doc.scrollWidth > innerWidth, title: document.getElementById('title').textContent,
      rows: pane.querySelectorAll('.row').length, status: document.getElementById('status').textContent,
      clipped: [...pane.querySelectorAll('.label, .cap, .shown, .opt')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent) };
  })()`);
}

async function shoot(kit, data, { view, file, rows }) {
  const inject = [shellScript(data, view)];
  const narrow = await kit.open({ path: '/settings', width: NARROW, height: NARROW_HEIGHT, inject });
  await narrow.until(drawn(view, rows));
  const tight = await measure(narrow, view);
  narrow.close();
  const page = await kit.open({ path: '/settings', width: WIDTH, height: HEIGHT, inject });
  await page.until(drawn(view, rows));
  await page.wait(SETTLE_MS);
  const seen = await measure(page, view);
  const shot = await page.shot(file);
  let end = null;
  if (seen.height > HEIGHT) {
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    await page.wait(SCROLL_MS);
    end = await page.shot(file.replace(/\.png$/, '-end.png'));
  }
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  return { view, shot, end, seen, tight, errors };
}

function judge(kit, result) {
  const { view, seen, tight, errors } = result;
  const wanted = view === 'commands' ? 'Commands' : 'Settings';
  if (seen.title !== wanted) kit.fail(`The ${view} view is headed ${JSON.stringify(seen.title)}, not ${wanted}.`);
  if (seen.overflow || tight.overflow) kit.fail(`The ${view} view is wider than its window at ${seen.overflow ? WIDTH : NARROW} px.`);
  if (seen.clipped.length || tight.clipped.length) kit.fail(`The ${view} view cuts off ${[...seen.clipped, ...tight.clipped].join(', ')}.`);
  if (seen.status) kit.fail(`The ${view} view says ${JSON.stringify(seen.status)} instead of nothing.`);
  if (errors.length) kit.fail(`The ${view} view logged errors: ${errors.join(' ')}`);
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
    return { height: Math.ceil(doc.scrollHeight), rows: document.querySelectorAll('#settings .row').length, overflow: doc.scrollWidth > innerWidth,
      value: box ? box.value : '', invalid: box ? box.getAttribute('aria-invalid') : '', tied: [reasonOf(box), reasonOf(flip)],
      onScreen: [...document.querySelectorAll('#settings .refused')].filter(inView).map(e => e.textContent),
      status: status.textContent, statusShown: at.width > 1 && at.height > 1 };
  })()`);
}

async function refuseBoth(page) {
  await page.until(drawn('settings', VIEWS[0].rows));
  await page.js(typeMissing);
  await page.until(reasons(1));
  await page.js(pressSwitch);
  await page.until(reasons(2));
  await page.wait(SETTLE_MS);
  return measureRefused(page);
}

async function shootRefused(kit, data) {
  const inject = [shellScript(data, 'settings')];
  const narrow = await kit.open({ path: '/settings', width: NARROW, height: NARROW_HEIGHT, inject });
  const tight = await refuseBoth(narrow);
  narrow.close();
  const page = await kit.open({ path: '/settings', width: WIDTH, height: HEIGHT, inject });
  const seen = await refuseBoth(page);
  const shot = await page.shot(REFUSED_FILE);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  return { view: 'refused', shot, end: null, seen, tight, errors };
}

function judgeRefused(kit, data, { seen, tight, errors }) {
  const said = [data.refused.workdir, data.refused[SWITCH]];
  if (!said[0].includes(MISSING) || said[1] !== READ_ONLY) kit.fail(`The settings part did not refuse the two changes as expected: ${JSON.stringify(said)}.`);
  if (seen.value !== MISSING || seen.invalid !== 'true') kit.fail('The refused work folder is not kept in its box, marked as refused.');
  if (seen.tied.join('|') !== said.join('|')) kit.fail(`The refused controls do not point at their reasons: ${JSON.stringify(seen.tied)}.`);
  if (said.some(s => !seen.onScreen.includes(s))) kit.fail('A refusal is not on screen, by its setting, when the window is at its top.');
  if (seen.status !== said[1] || seen.statusShown) kit.fail('The status line shows the refusal on screen a second time, or does not keep it for screen readers.');
  if (seen.overflow || tight.overflow) kit.fail(`The refused settings are wider than their window at ${seen.overflow ? WIDTH : NARROW} px.`);
  if (errors.length) kit.fail(`The refused settings logged errors: ${errors.join(' ')}`);
}

module.exports = async function settingsScreen(kit) {
  const data = await pageData();
  if (data.problems.length) kit.fail(`The settings part named problems: ${data.problems.join(' ')}`);
  const talk = data.commands.groups.flatMap(g => g.rows).find(r => r.id === 'talk');
  if (!talk || talk.keys[0] !== 'Hold Left Alt') kit.fail('The Commands list does not show the talk key LocalFlow reported.');
  const results = [];
  for (const spec of VIEWS) {
    const result = await shoot(kit, data, spec);
    judge(kit, result);
    results.push(result);
  }
  const refusedResult = await shootRefused(kit, data);
  judgeRefused(kit, data, refusedResult);
  results.push(refusedResult);
  const summary = results.map(r => ({ view: r.view, files: [r.shot, r.end].filter(Boolean).map(s => path.basename(s.file)), width: r.shot.width, height: r.shot.height,
    pageHeight: r.seen.height, rows: r.seen.rows, narrowHeight: r.tight.height }));
  kit.write('settings.json', { views: summary, sections: data.sections.map(s => s.title) });
  return { views: summary };
};
