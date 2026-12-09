'use strict';
// The settings page in the running app, hidden. The tray's Settings item opens it through ctx.openWindow as a window of
// kind settings, loaded from settings.html with the app's preload and never shown. A Jiggle change made from the page
// through the settings.set door is saved, reaches an orb as the look event and reads back from /api/state; an unknown
// setting is refused with a sentence; a switch pressed in the page saves its setting; the Commands view lists the keys
// with the talk key. The key helper is written but never started, and Tailscale is never run.
const fs = require('fs');
const path = require('path');
const http = require('http');
const childProcess = require('child_process');

const JIGGLE = 0.75;
const MODEL = 'sonnet';
const PRE_P10_BUILD = 'aidinal-orb-6';          // what /build answers until P10's server takes it away
const RUNNERS = Object.freeze(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']);
const HTTP_TIMEOUT_MS = 5000;
const LOAD_MS = 45000;                         // a page can take long to load while other builds run on this computer

// Keeps a line for every program Node starts while the step runs, and still starts it.
function watchPrograms() {
  const seen = [], originals = {};
  for (const name of RUNNERS) {
    const original = childProcess[name];
    if (typeof original !== 'function') continue;
    originals[name] = original;
    childProcess[name] = function watched(...args) {
      seen.push([name, ...args.filter(a => typeof a === 'string' || Array.isArray(a)).map(a => (Array.isArray(a) ? a.join(' ') : a))].join(' '));
      return original.apply(this, args);
    };
  }
  return { seen, stop: () => Object.entries(originals).forEach(([name, fn]) => { childProcess[name] = fn; }) };
}

function get(url, token) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers: token ? { 'x-aidinal': token } : {}, timeout: HTTP_TIMEOUT_MS }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error(`no answer in ${HTTP_TIMEOUT_MS} ms`)));
    req.on('error', reject);
  });
}

const call = (h, win, name, payload) => h.js(win, `window.aidinal.call(${JSON.stringify(name)}${payload === undefined ? '' : `, ${JSON.stringify(payload)}`})`);

async function openPage(h) {
  const { ctx } = h;
  const item = name => ctx.menus.tray.find(i => i && i.label === name);
  h.assert(item('Settings') && item('Commands'), 'The tray menu has no Settings and Commands items.');
  const before = new Set(h.windows());
  item('Settings').click(null);
  const win = await h.until(() => h.windows().find(w => !before.has(w) && !w.isDestroyed() && ctx.kindOf(w) === 'settings'), { what: 'the settings window' });
  h.assert(!win.isVisible(), 'The settings window is on screen.');
  try {
    await h.until(() => h.js(win, "document.querySelectorAll('#settings .row').length >= 10").catch(() => false), { timeout: LOAD_MS, what: 'the settings rows' });
  } catch (e) {
    const said = await h.js(win, "JSON.stringify({ status: (document.getElementById('status') || {}).textContent, rows: document.querySelectorAll('#settings .row').length })").catch(err => err.message);
    h.fail(`${e.message} The page shows ${said}.`);
  }
  const url = win.webContents.getURL();
  h.assert(url.startsWith('file:') && url.endsWith('/settings.html'), `The settings page came from ${url}, not settings.html.`);
  const prefs = win.webContents.getLastWebPreferences() || {};
  if (typeof prefs.preload === 'string') h.assert(path.resolve(prefs.preload) === path.join(ctx.ROOT, 'preload.js'), `The settings page has the preload ${prefs.preload}.`);
  h.assert(await h.js(win, "typeof window.aidinal === 'object' && typeof window.aidinal.call === 'function'"), 'The settings page has no window.aidinal.');
  h.note(`The settings window opened hidden from ${path.basename(url)} with the preload, ${await h.js(win, "document.querySelectorAll('#settings .row').length")} rows.`);
  return win;
}

// /api/state carries the look once P10's server is in; before that the saved settings are read where they are kept.
async function readBack(h) {
  const { ctx } = h;
  const saved = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'config.json'), 'utf8'));
  h.assert(saved.look.jiggle === JIGGLE && ctx.config.look.jiggle === JIGGLE, `Jiggle was saved as ${saved.look.jiggle} and is used as ${ctx.config.look.jiggle}.`);
  const state = await get(ctx.url('/api/state'), process.env.AIDINAL_TOKEN);
  h.assert(state.status === 200, `/api/state answered ${state.status}.`);
  const look = JSON.parse(state.body).look;
  if (look) {
    h.assert(look.jiggle === JIGGLE, `/api/state reads Jiggle ${look.jiggle}, not ${JIGGLE}.`);
    h.note(`/api/state reads Jiggle ${look.jiggle}.`);
    return;
  }
  const build = await get(ctx.url('/build'));
  h.assert(build.status === 200 && build.body === PRE_P10_BUILD, '/api/state carries no look, and this is not the server from before P10.');
  h.note(`/api/state carries no look until P10's server is in, so Jiggle ${JIGGLE} was read from config.json and the settings in use.`);
}

async function jiggle(h, win) {
  const { ctx } = h;
  const rec = ctx.openOrb(MODEL, { quiet: true });
  await h.until(() => h.js(rec.win, "typeof window.aidinal === 'object' && typeof window.aidinal.on === 'function'").catch(() => false), { timeout: LOAD_MS, what: 'the orb page to load' });
  await h.js(rec.win, "window.smokeLook = []; window.smokeLookStop = window.aidinal.on('look', p => window.smokeLook.push(p)); 1");
  const answer = await call(h, win, 'settings.set', { key: 'look.jiggle', value: JIGGLE });
  h.assert(answer && answer.ok === true, `The settings door answered ${JSON.stringify(answer)}.`);
  const heard = await h.until(() => h.js(rec.win, 'window.smokeLook.length ? window.smokeLook : null'), { what: 'the orb to hear the look event' });
  h.assert(heard[0].jiggle === JIGGLE, `The orb heard the look ${JSON.stringify(heard[0])}.`);
  h.note(`An orb heard the look event with Jiggle ${heard[0].jiggle}.`);
  await readBack(h);
  await h.js(rec.win, 'window.smokeLookStop(); 1');
  h.assert(!rec.term, 'A quiet orb started Claude Code.');
  rec.win.close();
  await h.until(() => !ctx.orbs.has(rec.key), { what: 'the orb to close' });
}

async function pageWorks(h, win) {
  const { ctx } = h;
  const refused = await call(h, win, 'settings.set', { key: 'no.such', value: 1 });
  h.assert(refused && refused.error === 'There is no setting called no.such.', `An unknown setting answered ${JSON.stringify(refused)}.`);
  await h.js(win, "document.querySelector('.switch[data-key=\"orb.todoTools\"]').click(); 1");
  await h.until(() => ctx.config.orb.todoTools === true, { what: 'the step list switch to save' });
  await h.until(() => h.js(win, "document.querySelector('.switch[data-key=\"orb.todoTools\"]').getAttribute('aria-checked') === 'true'"), { what: 'the switch to show on' });
  await h.js(win, "document.querySelector('[data-view=\"commands\"]').click(); 1");
  const talk = await h.until(() => h.js(win, "(() => { const r = [...document.querySelectorAll('#commands .row')].find(x => x.textContent.includes('Talk to the orb you are in')); return r ? [r.querySelector('.label').textContent, ...[...r.querySelectorAll('.cap')].map(c => c.textContent)].join(', ') : ''; })()"), { what: 'the Commands list' });
  h.note(`The page saved the step list switch, and the Commands list shows ${JSON.stringify(talk.trim().replace(/\s+/g, ' '))}.`);
  const start = await call(h, win, 'settings.start');
  h.assert(start && start.view === 'settings', `settings.start answered ${JSON.stringify(start)}.`);
}

function helperWritten(h) {
  const file = path.join(h.ctx.dataDir, 'generated', 'aidinal.ahk');
  h.assert(fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('#Requires AutoHotkey v2.0'), 'The key helper was not written to generated/aidinal.ahk.');
}

module.exports = {
  timeout: 110000,
  async run(h) {
    const programs = watchPrograms();
    try {
      helperWritten(h);
      const win = await openPage(h);
      await jiggle(h, win);
      await pageWorks(h, win);
      win.close();
      await h.until(() => win.isDestroyed(), { what: 'the settings window to close' });
    } finally {
      programs.stop();
    }
    const odd = programs.seen.filter(line => /tailscale|autohotkey/i.test(line));
    h.assert(!odd.length, `The settings step ran ${odd.join('; ')}.`);
    h.note(`Programs started during the step: ${programs.seen.length ? programs.seen.join('; ') : 'none'}.`);
  },
};
