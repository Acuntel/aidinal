'use strict';
// The Covort home and the main orb's own window, rendered hidden (see tools/render/harness.js):
//   home.png         the home at 1180 by 720: the main orb first with its ring, two things in Needs you, three sub orbs
//                    working, waiting and done, the four entries into Settings, and Start a new orb
//   home-small.png   the same at 760 by 520, where the home is one column and the main orb sits beside its words
//   home-quiet.png   at 1180 by 720 with nothing running and nothing waiting: the ring is quiet and the list says so
//   main-orb.png     the main orb's window: named Main orb, with its Home button
// The home's page gets its state through a stand-in window.aidinal that answers home.state with what lib/home.js makes,
// so the page draws what the shell would give it, and records every door it calls. Nothing is started or shown.
const path = require('path');
const home = require('../../../lib/home');
const modelPick = require('../../../lib/model-pick');
const CFG = require('../../../models.json');

const SIZES = Object.freeze([{ file: 'home.png', width: 1180, height: 720 }, { file: 'home-small.png', width: 760, height: 520 }]);
const SIDE = 580;
const SETTLE_MS = 700;
const ON_DISK = 'gemma4:e4b-it-qat';
const BUSY = Object.freeze({
  main: { needsCount: 2, busy: false, open: true },
  orbs: [
    { key: 'sonnet#1', name: 'Estimates: room quantities', model: 'Sonnet', color: '#2563EB', state: 'working' },
    { key: 'opus#2', name: 'Calendar: sync button', model: 'Opus', color: '#7C3AED', state: 'waiting' },
    { key: 'coder#3', name: 'Price book: import', model: 'Qwen Coder', color: '#15803D', state: 'done' },
  ],
  person: { name: 'Sam' }, accounts: 2, phones: 1, workspaces: ['restomo'],
});
const QUIET = Object.freeze({ main: { needsCount: 0, busy: false, open: false }, orbs: [], person: { name: 'Sam' }, accounts: 1 });

// The models as /api/models gives them (parts/75-models.js), with one local model on this computer.
function modelsFor(kit) {
  const state = kit.state({ ollama: { up: true, live: {}, disk: { [ON_DISK]: 6 } } });
  const models = state.models.map(m => {
    const local = m.kind === 'local', there = m.tag === ON_DISK, entry = CFG.models.find(x => x.id === m.id) || m;
    return { ...m, goodAt: modelPick.pickList([entry], [entry.id])[0].goodAt, connected: !local || there, download: local && !there,
      why: local && !there ? `${m.name} is not on this computer yet. It is a ${m.size} GB download.` : '' };
  });
  return { state, models };
}

// After the harness's stand-in shell: home.state answers with the made-up state, and every door call is kept.
function homeShell(state) {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `(() => { const state = ${json}; const shell = window.aidinal; window.__doors = [];
    shell.call = (name, payload) => { window.__doors.push([name, payload]); return Promise.resolve(name === 'home.state' ? state : { ok: true }); }; })();`;
}

// Runs in the page: sizes, the ring's pixels just outside the main drop, what overflows, and the words shown.
function looked() {
  const box = s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
  const c = document.querySelector('#mainWater'), g = c.getContext('2d'), n = c.width, rim = n / 2 / 1.65, dpr = devicePixelRatio;
  const px = (x, y) => Array.from(g.getImageData(Math.round(x), Math.round(y), 1, 1).data);
  const over = [...document.querySelectorAll('.lead, .main-card, .entry, .sub, .orb, .new, .top')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className);
  const labels = [...document.querySelectorAll('.orb')].map(o => { const r = o.querySelector(':scope > span').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
  const meet = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  return {
    main: box('#mainOrb'), sub: document.querySelector('.sub .drop') ? box('.sub .drop') : null, model: box('.orb .drop'), go: box('#mainGo'),
    ring: px(n / 2, n / 2 - rim - 8 * dpr), glass: px(n / 2, n / 2 - rim + 6 * dpr), over,
    touching: labels.some((a, i) => labels.slice(i + 1).some(b => meet(a, b))),
    name: document.querySelector('#mainName').textContent, status: document.querySelector('#mainStatus').textContent, count: document.querySelector('#needsCount').textContent,
    button: document.querySelector('#mainGo').textContent, subs: [...document.querySelectorAll('.sub b')].map(b => b.textContent),
    entries: [...document.querySelectorAll('.entry')].map(b => b.dataset.section), settings: document.querySelector('#settings').textContent.trim(),
    newOrb: document.querySelector('#newHead').textContent, models: document.querySelectorAll('.orb').length, scroll: document.querySelector('.home').scrollHeight,
  };
}
const measure = page => page.js('(' + looked.toString() + ')()');
const READY = "document.querySelectorAll('.orb canvas').length > 0 && document.querySelector('#mainWater').width > 0 && window.__doors.some(d => d[0] === 'home.state')";

function judge(kit, file, seen, { width, height, busy }) {
  const [, top, side] = seen.main;
  if (seen.name !== 'Main orb') kit.fail(`${file} names the main orb ${JSON.stringify(seen.name)}.`);
  if (seen.glass[3] < 200) kit.fail(`${file} drew no glass at the main orb's rim (alpha ${seen.glass[3]}).`);
  const [r, g, b, a] = seen.ring;
  if (!(a > 12 && r > g && g > b)) kit.fail(`${file} has no orange ring round the main orb (${seen.ring.join(',')}).`);
  if (seen.sub && !(side > seen.sub[2] * 2.5)) kit.fail(`${file}: the main orb (${side} px) is not clearly larger than a sub orb (${seen.sub[2]} px).`);
  if (!(side > seen.model[2] * 1.6)) kit.fail(`${file}: the main orb (${side} px) is not clearly larger than a model's drop (${seen.model[2]} px).`);
  if (top + side > height || seen.go[1] + seen.go[3] > height) kit.fail(`${file}: the main orb or its button is below the first view.`);
  if (seen.over.length) kit.fail(`${file} is wider than its room in: ${seen.over.join(', ')}.`);
  if (seen.touching) kit.fail(`${file}: the models' labels run into each other.`);
  if (JSON.stringify(seen.entries) !== JSON.stringify(home.SECTIONS) || seen.settings !== 'Settings') kit.fail(`${file} does not reach Settings and its four sections.`);
  if (seen.newOrb !== 'Start a new orb' || seen.models !== CFG.models.length) kit.fail(`${file} does not offer every model under Start a new orb.`);
  if (busy && (seen.count !== '2' || seen.subs.length !== 3)) kit.fail(`${file} shows ${seen.count} in Needs you and ${seen.subs.length} sub orbs.`);
  if (width > 900 && seen.scroll > height) kit.fail(`${file} needs a scroll at ${width} by ${height}.`);
}

// Runs in the page: a press and a let-go on one model's drop, as a click is, through in-page pointer events.
function clickModel(id) {
  const b = document.querySelector(`.orb[data-model="${id}"]`), r = b.getBoundingClientRect();
  const fire = type => b.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 23, pointerType: 'mouse', isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  fire('pointerdown'); fire('pointerup');
  return true;
}

// Every door the home calls, pressed once: the main orb, a sub orb, an entry, Settings, and a model.
async function press(kit, page) {
  await page.js(`document.querySelector('#mainGo').click(); document.querySelector('.sub[data-key="opus#2"]').click();
    document.querySelector('.entry[data-section="devices"]').click(); document.querySelector('#settings').click(); true`);
  await page.js('(' + clickModel.toString() + ')("opus")');
  await page.until("window.__render.calls.some(c => c[0] === 'pick')");
  const doors = await page.js("window.__doors.filter(d => d[0] !== 'home.state')");
  const picks = await page.js("window.__render.calls.filter(c => c[0] === 'pick').map(c => c[1])");
  const want = [['home.main', null], ['home.orb', { key: 'opus#2' }], ['home.settings', { section: 'devices' }], ['home.settings', {}]];
  const got = doors.map(([n, p]) => [n, p === undefined ? null : p]);
  if (JSON.stringify(got) !== JSON.stringify(want)) kit.fail(`The home called ${JSON.stringify(got)}, not ${JSON.stringify(want)}.`);
  if (JSON.stringify(picks) !== '["opus"]') kit.fail(`A click on a connected model did not pick it: ${JSON.stringify(picks)}.`);
  return { doors: got, picks };
}

async function shootHome(kit, spec, facts, models) {
  kit.route('GET /api/models', () => ({ models, ollama: { up: true } }));
  const page = await kit.open({ path: '/?pick', width: spec.width, height: spec.height, inject: [kit.shell({}), homeShell(home.homeState(facts))] });
  await page.until(READY);
  await page.wait(SETTLE_MS);
  const seen = await measure(page);
  const shot = await page.shot(spec.file);
  const pressed = spec.press ? await press(kit, page) : null;
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  judge(kit, spec.file, seen, { width: spec.width, height: spec.height, busy: facts === BUSY });
  if (errors.length) kit.fail(`${spec.file} logged errors: ${errors.join(' ')}`);
  return { file: path.basename(shot.file), width: shot.width, height: shot.height, pressed, ...seen };
}

// The main orb's own window: its name and its Home button, which calls home.show.
async function shootMain(kit) {
  const state = { v: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space: 'personal', view: 'mine', spaces: [{ id: 'personal', label: 'Personal' }], busy: false, paused: false,
    queued: 0, needs: [], needsCount: 0, chat: [], glow: '', look: { jiggle: 0.4, openDepth: 0.3 }, talkKey: 'Alt', account: 'Main', orbs: [] };
  const page = await kit.open({ path: '/hub?test', width: SIDE, height: SIDE, transparent: true, inject: [homeShell(state).replace("name === 'home.state'", "name === 'hub.state'")
    .replace('const shell = window.aidinal;', 'window.aidinal = { on: () => () => {} }; const shell = window.aidinal;')] });
  await page.until("document.querySelector('#water').width > 0");
  await page.wait(SETTLE_MS);
  const seen = await page.js("({ title: document.title, name: document.querySelector('.title').textContent, home: document.querySelector('#home').getAttribute('aria-label') })");
  const shot = await page.shot('main-orb.png');
  await page.js("document.querySelector('#home').click(); true");
  const called = await page.js("window.__doors.filter(d => d[0] === 'home.show').length");
  page.close();
  if (seen.title !== 'Main orb' || seen.name !== 'Main orb') kit.fail(`The main orb's window says ${JSON.stringify(seen)}.`);
  if (called !== 1) kit.fail('The Home button did not call home.show.');
  return { file: path.basename(shot.file), ...seen, homeShow: called };
}

module.exports = async function homeScreen(kit) {
  const { state, models } = modelsFor(kit);
  kit.route('GET /api/state', () => state);
  const views = [];
  for (const spec of SIZES) views.push(await shootHome(kit, { ...spec, press: spec.width > 900 }, BUSY, models));
  views.push(await shootHome(kit, { file: 'home-quiet.png', width: 1180, height: 720 }, QUIET, models));
  const main = await shootMain(kit);
  kit.write('home.json', { views, main });
  return { views: views.map(v => ({ file: v.file, main: v.main, sub: v.sub, model: v.model, ring: v.ring, over: v.over, pressed: v.pressed })), main };
};
