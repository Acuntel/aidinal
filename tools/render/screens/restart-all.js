'use strict';
// Restart all terminals (PXR, Sam 2026-12-24), rendered hidden (see tools/render/harness.js):
//   restart-hub-button.png    the main orb on Plain, the restart button beside Hide in its head
//   restart-hub-confirm.png   the button pressed: its sheet asks first, "Restart all 6 terminals?", the 2 working ones marked
//   restart-hub-progress.png  the run going: "Restarted 2 of 6.", one waiting for free memory, two whose turn is not over
//                             ("Restarts when this turn ends."), the main orb next in line
//   restart-hub-done.png      the run done, one that could not resume in Needs you
//   restart-hub-small.png     the confirm in the smallest main orb
//   restart-orb-turn.png      an open orb working: its own line says "Restarts when this turn ends."
//   restart-phone-setting.png Settings > Preferences on a phone (390 by 844): Terminals first, with Restart all
//   restart-phone-confirm.png its confirm open under the row, with the count
//   restart-phone-progress.png the row during the run: Restarting, off, and how far the run is
// The plan and the run's views come from lib/restart-all.js itself over made-up terminals, and the phone's rows from
// parts/78-restart.js on a made-up shell through lib/remote-settings.js, so the pictures show what the code says. Nothing
// is started, nothing listens on the phone port, and every name is made up.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ra = require('../../../lib/restart-all');
const remoteSettings = require('../../../lib/remote-settings');
const { createBus } = require('../../../lib/parts');
const { createDoors } = require('../../../lib/doors');
const { PALETTE } = require('../../../lib/orb-identity.js');
const part = require('../../../parts/78-restart.js');
const SAMPLE = require('../hub-sample.js');
const FEED = require('../feed-sample.js');
const MODELS = require('../model-shots.js');
const HT = require('../../../web/hub-term.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const resize = require('../../../lib/resize');
const SIDE = 580, ROOM = 34;
const SMALL = Object.freeze({ w: resize.LIMITS.hub.min.w + 2 * ROOM, h: resize.LIMITS.hub.min.h + 2 * ROOM });   // hub.js MIN: the smallest main orb
const PHONE = Object.freeze({ width: 390, height: 844 });
const OPEN_ORB = Object.freeze({ width: 420 + 48, height: 420 + 78, glass: 398 });
const SETTLE_MS = 500;
const MAIN_COLOR = '#ff8a1f';

// ---------- the run's words, from the engine itself ----------
const TERMS = Object.freeze([
  { key: 'f1', name: 'Estimates: room quantities', color: PALETTE[0] }, { key: 's1', name: 'Drying report', color: PALETTE[2], midTurn: true },
  { key: 'o1', name: 'Calendar: sync button', color: PALETTE[4] }, { key: 'c1', name: 'Price book: import', color: PALETTE[6], midTurn: true },
  { key: 'q1', name: 'Qwen 27B 1', color: PALETTE[3] }, { key: 'main', name: 'The main orb', main: true, color: MAIN_COLOR },
]);
function engineOf(over = {}) {
  const terms = new Map(TERMS.map(t => [t.key, { running: true, midTurn: false, ...t }]));
  const e = ra.createRestartAll({ targets: () => [...terms.values()], admit: t => (over.memory && t.key === 'q1' ? { ok: false, say: 'Waiting for free memory: 3.4 GB free.' } : { ok: true }),
    restart: () => ({ ok: true }) });
  return { e, set: (key, f) => terms.set(key, { ...terms.get(key), ...f }) };
}
function runViews() {
  const a = engineOf({ memory: true });
  const plan = a.e.plan();
  const first = a.e.run().view;
  a.e.ready('f1'); a.e.ready('o1');
  const mid = a.e.view();
  const b = engineOf();
  b.e.run();
  b.e.ready('f1');
  b.e.output('o1', 'No conversation found with session ID: 00000000-0000-4000-8000-0000000000b2');
  b.e.exited('o1');
  b.e.ready('q1'); b.e.ready('main');
  b.set('s1', { midTurn: false }); b.set('c1', { midTurn: false });
  b.e.tick(); b.e.ready('s1'); b.e.ready('c1');
  return { plan, first, mid, done: b.e.view() };
}

// ---------- the main orb ----------
function hubState() {
  return { v: 2, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space: 'personal', view: 'mine', spaces: [{ id: 'personal', label: 'Personal' }], busy: false, driving: false,
    paused: false, needs: [], needsCount: 0, glow: '', tab: 'plain', waiting: '', term: { running: true, ready: true, startedAt: SAMPLE.NOW - 600000, ended: 0, pending: 0 }, feedAt: SAMPLE.NOW,
    look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' }, talkKey: 'Alt', account: 'Main', orbs: [], model: { id: 'fable', short: 'Fable', pending: '', pendingShort: '' } };
}
function hubShell(v) {
  const doors = { 'hub.state': hubState(), 'hub.feed': SAMPLE.FEED_MID, 'hub.term.replay': SAMPLE.REPLAY, 'hub.term.start': { ok: true }, 'hub.models': MODELS.menuFor({ main: true }),
    'shortcuts.get': { timings: {}, shortcuts: HT.DEFAULT_KEYS.shortcuts, engine: { talkKey: 'LeftAlt', askKey: '' } },
    'restart.plan': v.plan, 'restart.run': { ok: true, view: v.first }, 'restart.state': { id: 0 } };
  const json = JSON.stringify(doors).replace(/</g, '\\u003c');
  return `(() => { const doors = ${json}; const listeners = {}, calls = [];
    window.__hub = { calls, emit(name, payload) { (listeners[name] || []).forEach(cb => cb(payload)); } };
    window.aidinal = { call: (name, payload) => { calls.push([name, payload]); return Promise.resolve(Object.prototype.hasOwnProperty.call(doors, name) ? doors[name] : { ok: true }); },
      on: (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); return () => {}; }, copy: () => {}, clip: () => Promise.resolve({}) };
  })();`;
}
const HUB_DRAWN = "document.querySelector('#halo').style.opacity !== '' && !!document.querySelector('#rsa') && document.querySelectorAll('#plain .fd-end').length > 0";

// Runs in the page: where the button and the sheet sit against the face and the head, what overflows, the faces used.
function hubLooked() {
  const r = s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; }, face = r('#face'), pop = r('.rsa-pop'), btn = r('#rsa'), hide = r('#hide'), title = r('.title');
  const inFace = b => Boolean(b) && b.left >= face.left - 1 && b.right <= face.right + 1 && b.top >= face.top - 1 && b.bottom <= face.bottom + 1;
  const sheet = document.querySelector('.rsa-pop'), shown = sheet && !sheet.hidden;
  const font = s => { const e = document.querySelector(s); return e ? getComputedStyle(e).fontFamily : ''; };
  return { button: inFace(btn), beside: Boolean(btn && hide && Math.abs(btn.top - hide.top) < 2 && btn.right <= hide.left), oneRow: Boolean(title && btn && Math.abs(btn.top + btn.height / 2 - (title.top + title.height / 2)) < 12),
    shown, sheet: shown ? inFace(pop) : true, belowHead: shown ? pop.top >= btn.bottom - 1 : true, over: [...document.querySelectorAll('.head, .rsa-pop, .rsa-i, .rsa-acts')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.className),
    text: shown ? sheet.innerText : '', heading: font('.rsa-h'), num: font('.rsa-pop .num'), busy: document.querySelector('#rsa').classList.contains('busy'), expanded: document.querySelector('#rsa').getAttribute('aria-expanded'),
    focus: document.activeElement ? document.activeElement.textContent : '', scrolled: shown ? sheet.scrollTop : 0, opacity: shown ? getComputedStyle(sheet).opacity : '',
    covered: shown ? (() => { const e = document.elementFromPoint(pop.left + pop.width / 2, pop.bottom - 30); return Boolean(e && e.closest('.rsa-pop')); })() : true,
    anims: document.getAnimations().filter(a => a.animationName && /^rsa-/.test(a.animationName)).map(a => [a.animationName, a.playState, Math.round(a.currentTime || 0)]) };
}
async function hubShot(kit, page, file, want, checks = {}) {
  await page.wait(SETTLE_MS);
  const seen = await page.js('(' + hubLooked.toString() + ')()');
  const shot = await page.shot(file);
  if (!seen.button || !seen.beside || !seen.oneRow) kit.fail(`${file}: the button is not beside Hide in the head's one row: ${JSON.stringify({ button: seen.button, beside: seen.beside, oneRow: seen.oneRow })}.`);
  if (!seen.sheet || !seen.belowHead) kit.fail(`${file}: the sheet is not inside the glass under the head.`);
  if (seen.shown && (seen.scrolled > 0 || seen.opacity !== '1' || !seen.covered)) kit.fail(`${file}: the sheet is scrolled ${seen.scrolled} px, at opacity ${seen.opacity}, covering what is under it ${seen.covered}.`);
  if (seen.over.length) kit.fail(`${file}: wider than its room: ${seen.over.join(', ')}.`);
  if (/[\u2014!]/.test(seen.text)) kit.fail(`${file}: an em dash or an exclamation mark.`);
  if (seen.shown && (!/Georgia/.test(seen.heading) || !/Consolas/.test(seen.num))) kit.fail(`${file}: the heading is in ${seen.heading} and the counts in ${seen.num}.`);
  want.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: the sheet does not say ${JSON.stringify(w)}.`); });
  if (checks.shown !== undefined && seen.shown !== checks.shown) kit.fail(`${file}: the sheet is ${seen.shown ? 'open' : 'closed'}.`);
  if (checks.busy !== undefined && seen.busy !== checks.busy) kit.fail(`${file}: the button ${seen.busy ? 'turns' : 'does not turn'}.`);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  return { file: path.basename(shot.file), width: shot.width, height: shot.height, ...seen, text: seen.text.slice(0, 400) };
}

async function hubShots(kit, v) {
  const page = await kit.open({ path: '/hub?test', width: SIDE, height: SIDE, transparent: true, inject: [hubShell(v)] });
  await page.until(HUB_DRAWN);
  const shots = [await hubShot(kit, page, 'restart-hub-button.png', [], { shown: false, busy: false })];
  await page.js("document.querySelector('#rsa').click(); true");
  await page.until("!document.querySelector('.rsa-pop').hidden && !!document.querySelector('[data-rsa=\"go\"]')");
  shots.push(await hubShot(kit, page, 'restart-hub-confirm.png', ['Restart all 6 terminals?', 'Each one resumes where it was.', '2 are working and restart when their turn ends.',
    'Drying report', 'Working, so it restarts when its turn ends.', 'Cancel', 'Restart all'], { shown: true }));
  if (shots[1].focus !== 'Restart all') kit.fail(`restart-hub-confirm.png: the keyboard is on ${JSON.stringify(shots[1].focus)}, not Restart all.`);
  await page.js("document.querySelector('[data-rsa=\"go\"]').click(); true");
  await page.until("window.__hub.calls.some(c => c[0] === 'restart.run') && /Restarted/.test(document.querySelector('.rsa-h').textContent)");
  await page.js(`window.__hub.emit('restart', ${JSON.stringify(v.mid)}); true`);
  shots.push(await hubShot(kit, page, 'restart-hub-progress.png', ['Restarted 2 of 6.', 'Restarts when this turn ends.', 'Waiting for free memory: 3.4 GB free.', 'Restarts in a moment.',
    'Restarted.', 'The run goes on if you close this.'], { shown: true, busy: true }));
  await page.js(`window.__hub.emit('restart', ${JSON.stringify(v.done)}); true`);
  shots.push(await hubShot(kit, page, 'restart-hub-done.png', ['Restarted 5 of 6.', 'Calendar: sync button is in Needs you.', 'Could not resume its chat.'], { shown: true, busy: false }));
  page.close();
  const small = await kit.open({ path: '/hub?test', width: SMALL.w, height: SMALL.h, transparent: true, inject: [hubShell(v)] });
  await small.until(HUB_DRAWN);
  await small.js("document.querySelector('#rsa').click(); true");
  await small.until("!document.querySelector('.rsa-pop').hidden && !!document.querySelector('[data-rsa=\"go\"]')");
  shots.push(await hubShot(kit, small, 'restart-hub-small.png', ['Restart all 6 terminals?', 'Restart all'], { shown: true }));
  small.close();
  return shots;
}

// ---------- an open orb whose turn is not over ----------
async function orbShot(kit) {
  const own = '&own=' + PALETTE[2].slice(1) + '.1';
  const page = await kit.open({ path: '/orb?id=sonnet&open&test' + own, width: OPEN_ORB.width, height: OPEN_ORB.height, transparent: true, inject: [kit.shell({ glass: OPEN_ORB.glass })] });
  await page.until("!document.body.classList.contains('small') && document.querySelector('#water').width > 0 && !!window.__render");
  await page.js(FEED.emitFeed(FEED.feedFor('working')));
  const status = { v: 2, id: 'x', name: 'Drying report', state: 'working', waiting: null, at: Date.now() + 600000, done: [], satellites: [], step: { n: 2, of: 5 }, minutes: 6, question: '' };
  await page.js(`window.__render.emit('status', ${JSON.stringify(status)}); window.__render.emit('state', 'working'); true`);
  await page.wait(700);
  await page.js("window.__render.emit('model', { id: 'sonnet', short: 'Sonnet', number: 1, pending: '', pendingShort: '', say: 'Restarts when this turn ends.', tone: 'on' }); true");
  await page.wait(300);
  const said = await page.js("document.querySelector('#say').textContent");
  const shot = await page.shot('restart-orb-turn.png');
  if (said !== 'Restarts when this turn ends.') kit.fail(`restart-orb-turn.png: the orb's own line says ${JSON.stringify(said)}.`);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`restart-orb-turn.png: the page logged errors: ${errors.join(' ')}`);
  page.close();
  return { file: path.basename(shot.file), said };
}

// ---------- a paired device's Settings, from the part itself ----------
function phoneShell() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-pxr-render-'));
  const orbs = new Map();
  [['fable', 'Estimates: room quantities', 1, false], ['sonnet', 'Drying report', 2, true], ['opus', 'Calendar: sync button', 4, false]].forEach(([id, name, slot, working], i) => {
    const rec = { key: `${id}#${i + 1}`, id, orbId: `desk1-orb${i + 1}`, dir: path.join(dir, `orb${i + 1}`), number: 1, boardName: name, color: PALETTE[slot], session: '', term: {}, held: null };
    fs.mkdirSync(rec.dir, { recursive: true });
    fs.writeFileSync(path.join(rec.dir, 'status.json'), JSON.stringify({ v: 2, state: working ? 'working' : 'idle', name, local: { turn: working ? 'running' : 'none', exited: false } }));
    orbs.set(rec.key, rec);
  });
  const base = { sections: () => [
    { id: 'look', title: 'Look', group: 'preferences', rows: [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', value: 0.4, min: 0, max: 1.2, step: 0.05, say: 'How much an orb\'s water moves while it works.' }] },
    { id: 'orbs', title: 'Orbs', group: 'preferences', say: 'How a new orb starts.', rows: [
      { key: 'orb.userSettings', label: 'Use my own Claude Code settings in orbs', kind: 'toggle', value: true, say: 'Your own settings.json, hooks and plugins, as in your own terminal.' },
      { key: 'orb.todoTools', label: 'Keep a step list', kind: 'toggle', value: true, say: 'An orb keeps its plan as steps, shown as blocks in Plain.' }] },
  ], set: async () => ({}), commands: () => ({ groups: [] }) };
  const main = { startedAt: 1 };
  const ctx = { ROOT, cfg: JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')), orbs, bus: createBus(), doors: createDoors({ kindOf: () => null }), problems: [],
    send: () => {}, notice: () => {}, restartTerm: rec => { rec.term = {}; return true; }, typeWhenReady: () => 'queued', settingsApi: base,
    hub: { restartTerm: () => ({ ok: true }), termState: () => ({ running: true, ready: false, startedAt: main.startedAt }), facts: () => ({ busy: false, running: false }) } };
  const api = part.start(ctx, { tickMs: 0, modelsFile: path.join(ROOT, 'models.json') });
  return { ctx, api, dir };
}

function hostPage() {
  const phone = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const csp = (phone.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/) || [''])[0];
  const css = (phone.match(/<style>[\s\S]*?<\/style>/) || [''])[0];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${csp}<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
    + `<meta name="color-scheme" content="dark"><title>Covort</title>${css}</head><body class="has-sheet"><main id="host"></main>`
    + '<script src="/web/phone-context.js"></script><script src="/web/phone-settings-look.js"></script><script src="/web/phone-settings.js"></script>'
    + '<script src="/web/phone-nav-look.js"></script><script src="/render/restart-host.js"></script></body></html>';
}
// The plug-in host as page script (as tools/render/screens/remote-settings.js frames a sheet): taps go to the module.
function hostScript() {
  const S = window.AidinalPhoneSettings, host = document.getElementById('host');
  const call = async (url, init) => { const r = await fetch(url, { cache: 'no-store', ...init }); let json = null; try { json = await r.json(); } catch { json = null; } return { status: r.status, json }; };
  const page = { ui: { rm: {} }, setUi(p) { page.ui = { ...page.ui, ...p }; draw(); }, get: url => call(url), post: (url, body) => call(url, { method: 'POST', body: JSON.stringify(body) }), load() {}, sending: run => run() };
  function draw() {
    const was = host.querySelector('.sheet'), top = was ? was.scrollTop : 0;
    host.innerHTML = '<div class="sheet is-remote is-settings" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><h2 id="sheet-h">Settings</h2>'
      + `<button type="button" class="btn" data-act="close">Close</button></div>${S.html(null, page.ui)}</div>`;
    host.querySelector('.sheet').scrollTop = top;
  }
  S.style(document); window.AidinalPhoneNavLook.style(document);
  host.addEventListener('click', e => { const t = e.target.closest('[data-act^="rm-"]'); if (t) S.act(page, t); });
  window.__rm = { page, open: g => S.load(page, g) };
  draw();
}
const PHONE_MEASURE = `(() => {
  const row = document.querySelector('[data-row="terminals.restartAll"]'), sheet = document.querySelector('.sheet'), b = row ? row.querySelector('button') : null;
  const cut = [...document.querySelectorAll('.rs-label, .rs-say, .rs-note, .btn, .rs-confirm p')].filter(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.slice(0, 60));
  return { row: Boolean(row), first: Boolean(row) && document.querySelector('.rs-row') === row, text: document.body.innerText, cut, overflow: sheet.scrollWidth > sheet.clientWidth + 1,
    button: b ? b.textContent : '', disabled: b ? b.disabled : null, height: row ? Math.round(row.getBoundingClientRect().height) : 0,
    note: (() => { const n = row && row.querySelector('.rs-note .num'); return n ? getComputedStyle(n).fontFamily : ''; })() };
})()`;

async function phoneShot(kit, page, file, want) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(PHONE_MEASURE);
  const shot = await page.shot(file);
  if (!seen.row || !seen.first) kit.fail(`${file}: Restart all terminals is not the first row of Preferences.`);
  if (seen.overflow || seen.cut.length) kit.fail(`${file}: words are cut or the sheet is too wide: ${seen.cut.join(' | ')}.`);
  if (seen.height < 48) kit.fail(`${file}: the row is ${seen.height} px tall, under 48.`);
  if (/[\u2014!]/.test(seen.text)) kit.fail(`${file}: an em dash or an exclamation mark.`);
  want.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: the page does not say ${JSON.stringify(w)}.`); });
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  return { file: path.basename(shot.file), width: shot.width, height: shot.height, ...seen, height: shot.height, rowHeight: seen.height, text: undefined };
}

async function phoneShots(kit) {
  const s = phoneShell();
  kit.route('GET /restart-settings', () => ({ type: 'text/html', body: hostPage() }));
  kit.route('GET /render/restart-host.js', () => ({ type: 'text/javascript', body: `(${hostScript.toString()})();` }));
  kit.route('GET /api/phone/settings', url => remoteSettings.view(s.ctx.settingsApi.sections(), { group: url.searchParams.get('group') || 'preferences', home: path.join(os.tmpdir(), 'pat') }));
  const page = await kit.open({ path: '/restart-settings', width: PHONE.width, height: PHONE.height, background: '#0a0f0e' });
  await page.until('Boolean(window.__rm)');
  const drawn = "(() => { const st = window.__rm.page.ui.rm.settings || {}; return Boolean(st.view && st.view.group === 'preferences' && document.querySelector('[data-row=\"terminals.restartAll\"]')); })()";
  await page.js("window.__rm.open('preferences'); true");
  await page.until(drawn);
  const shots = [await phoneShot(kit, page, 'restart-phone-setting.png', ['Terminals', 'Restart all terminals', 'Restart all', 'Teammates\' orbs are never touched.'])];
  await page.js("document.querySelector('[data-act=\"rm-set-press\"][data-key=\"terminals.restartAll\"]').click(); true");
  await page.until("Boolean(document.querySelector('.rs-confirm'))");
  shots.push(await phoneShot(kit, page, 'restart-phone-confirm.png', ['Restart all 4 terminals? Each one resumes where it was. 1 is working and restarts when its turn ends.', 'Cancel']));
  await page.js("document.querySelector('[data-act=\"rm-set-no\"]').click(); true");
  s.api.run();
  s.ctx.bus.emit('orb-ready', s.ctx.orbs.get('fable#1'));
  s.ctx.bus.emit('orb-ready', s.ctx.orbs.get('opus#3'));
  await page.js("window.__rm.open('preferences'); true");
  await page.until("(() => { const b = document.querySelector('[data-row=\"terminals.restartAll\"] button'); return Boolean(b && b.disabled); })()");
  shots.push(await phoneShot(kit, page, 'restart-phone-progress.png', ['Restarting', 'Restarted 2 of 4.', 'Drying report restarts when this turn ends.']));
  if (shots[2].disabled !== true) kit.fail('restart-phone-progress.png: Restarting is not drawn off while the run goes.');
  page.close();
  fs.rmSync(s.dir, { recursive: true, force: true });
  return shots;
}

module.exports = async function restartAllScreen(kit) {
  const v = runViews();
  const shots = [...await hubShots(kit, v), await orbShot(kit), ...await phoneShots(kit)];
  kit.write('restart-all.json', { shots, plan: v.plan, mid: v.mid, done: v.done });
  return { shots: shots.map(s => ({ file: s.file, width: s.width, height: s.height })) };
};
