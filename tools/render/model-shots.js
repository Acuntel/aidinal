'use strict';
// The model chip's pictures (MS, 2026-12-16), for the orb and hub screens (tools/render/screens): the models menu as
// the model part answers it on a computer with Claude signed in and two local models on disk, a stand-in for the
// switch doors, and the open orb's shots, each read back from the page and judged:
//   orb-model-chip.png      an open orb: "Fable 2", the chevron right after it (the name says the model), then its title
//   orb-model-menu.png      the menu open under the chip: Claude, then the models on this computer, Fable ticked, the
//                           local ones not on disk dimmed with their sentence; the keyboard on a model in it once the
//                           models door answered, Down moving it, Escape closing it and giving the chip the keyboard
//   orb-model-held.png      a switch held while a turn runs: the chip quiet on Opus, and "Switches to Opus when this
//                           turn ends." in the orb's own line
//   orb-model-held-later.png the same 6 s later: the line still says why it waits
//   orb-model-pending.png   a switch typed and on its way: the chip dashed on Opus, "Switching to Opus in the same chat."
//   orb-model-done.png      confirmed: "Opus 2" and the chevron, the glass still in its own colour
//   orb-model-smallest.png  the smallest open glass, 340 by 260, with the menu open inside it
//   orb-model-row-*.png     Terminal with Needs you at glasses 444 and 480, at rest and with a long model on its way:
//                           the model chip never under the state chip
// Nothing is started or shown on screen; every press is an in-page event.
const ms = require('../../lib/model-switch.js');
const CFG = require('../../models.json');
const FEED = require('./feed-sample.js');

// This computer, made up: Claude Code there, a Claude account signed in and ready, Ollama with two models on its disk.
const FACTS = Object.freeze({ accounts: [{ id: 'sam-main', provider: 'claude', signedIn: true, ready: true }],
  ollama: { up: true, disk: { 'qwen3.8:27b-q8_0': 29, 'gemma4:e4b-it-qat': 6 } }, tools: { claude: 'claude.exe' } });
const SAYS = Object.freeze({
  held: { ok: true, did: 'held', say: ms.heldSay('turn', 'Opus') }, typed: { ok: true, did: 'typed', say: ms.SAY.typed('Opus') },
  done: ms.SAY.done('Opus'),
});
// The smallest open glass (lib/resize.js LIMITS.orb) in its window: the glass plus 70 by the glass plus 100 (main.js).
const SMALLEST = Object.freeze({ width: 340 + 70, height: 260 + 100, glass: 340 });
const MENU_MOST = 320;
const ROW_GLASSES = Object.freeze([444, 480]);   // where the name's row was tightest beside a state chip in Terminal
const ROW_HEIGHT = 400;
const HELD_LATER_MS = 6000;                       // past the 5 s a sentence of the moment stays in the orb's line

/**
 * The models door's answer as the model part gives it here; for the main orb, a local model says it runs Claude only.
 * @param {{current?: string, pending?: string, main?: boolean}} [o]
 * @returns {{current: string, pending: string, items: object[]}}
 */
function menuFor({ current = 'fable', pending = '', main = false } = {}) {
  const menu = ms.menuOf({ models: CFG.models, current, pending, facts: FACTS });
  return main ? { ...menu, items: menu.items.map(i => (i.kind === 'claude' ? i : { ...i, on: false, say: ms.SAY.mainLocal })) } : menu;
}

// Runs in a page before its own scripts, after the stand-in shell: the models doors answer the menu, and the switch
// doors answer window.__modelAnswer (set by the screen), keeping what was asked. As the model part does, a switch on
// its way is the menu's pending one from then on, and a held one says why it waits (a turn, here).
function modelDoors(menu) {
  const call = window.aidinal.call;
  let now = menu;
  window.__modelAnswer = { ok: true, did: 'typed', say: '' };
  window.__picked = [];
  window.aidinal.call = (name, payload) => {
    if (name === 'orb.models' || name === 'hub.models') return Promise.resolve(now);
    if (name !== 'orb.switchModel' && name !== 'hub.switchModel') return call(name, payload);
    window.__picked.push(payload);
    const a = window.__modelAnswer, going = a && a.ok === true && ['held', 'typed', 'restarted'].includes(a.did), held = going && a.did === 'held';
    now = { ...now, pending: going ? String(payload && payload.model) : '', held: held ? 'turn' : '', heldSay: held ? a.say : '' };
    return Promise.resolve(a);
  };
}
/** @param {object} menu @returns {string} a script to inject */
const doorsScript = menu => '(' + modelDoors.toString() + ')(' + JSON.stringify(menu).replace(/</g, '\\u003c') + ');';

// Runs in the page: the chip, its menu and the orb's own line, read back with where each sits.
function readChip() {
  const q = s => document.querySelector(s), box = el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
  const chip = q('#mchip'), wrap = q('#mwrap'), face = q('#face') || q('.face'), name = chip.previousElementSibling;
  const items = [...document.querySelectorAll('#mwrap .mitem')];
  return {
    shown: !chip.hidden && chip.getBoundingClientRect().width > 0, text: chip.textContent.trim(), pending: chip.classList.contains('pending'), held: chip.classList.contains('held'),
    label: chip.getAttribute('aria-label') || '', after: name ? name.id || name.className : '', dot: !!chip.querySelector('.mdot'),
    chip: box(chip), face: box(face), blob: box(q('#blob')), open: !wrap.hidden, menu: wrap.hidden ? null : box(wrap),
    items: items.map(b => ({ id: b.dataset.model, ticked: b.getAttribute('aria-checked') === 'true', off: b.disabled, say: (b.querySelector('.msay') || {}).textContent || '' })),
    notes: [...document.querySelectorAll('#mwrap .mnote')].map(n => n.textContent),
    nameFont: items.length ? getComputedStyle(items[0].querySelector('.mname')).fontFamily : '', menuBg: wrap.hidden ? '' : getComputedStyle(q('.mmenu')).backgroundColor,
    say: (q('#say') || {}).textContent || '', full: (q('#full') || q('.title') || {}).textContent || '', glass: getComputedStyle(document.body).getPropertyValue('--glass').trim(),
    placeholder: (q('#box') || {}).placeholder || '', headOver: (el => (el ? el.scrollWidth > el.clientWidth + 1 : false))(q('.lead') || q('.named')),
  };
}
const READ = '(' + readChip.toString() + ')()';

const inside = (r, outer, slop = 1) => r[0] >= outer[0] - slop && r[1] >= outer[1] - slop && r[2] <= outer[2] + slop && r[3] <= outer[3] + slop;

/**
 * What a picture of the chip and its menu must show; each problem is one phrase.
 * @param {object} seen readChip's answer
 * @param {{text: string, pending?: boolean, open?: boolean, say?: string, main?: boolean}} want
 * @returns {string[]}
 */
function chipProblems(seen, want) {
  const out = [];
  if (!seen.shown || seen.text !== want.text) out.push(`the chip shows ${JSON.stringify(seen.text)}${seen.shown ? '' : ' hidden'}, not ${JSON.stringify(want.text)}`);
  if (seen.pending !== Boolean(want.pending)) out.push(`the chip is ${seen.pending ? '' : 'not '}dashed as on its way`);
  if (seen.held !== Boolean(want.held)) out.push(`the chip is ${seen.held ? '' : 'not '}quiet as held`);
  if (want.label && seen.label !== want.label) out.push(`the chip's label reads ${JSON.stringify(seen.label)}`);
  if (seen.dot) out.push('the chip carries a colour dot, which belongs in the menu');
  if (seen.after !== (want.main ? 'title' : 'full')) out.push(`the chip follows ${JSON.stringify(seen.after)}, not the name`);
  if (!inside(seen.chip, seen.face) || seen.headOver) out.push('the chip runs out of the head row');
  if (want.say !== undefined && seen.say !== want.say) out.push(`the line says ${JSON.stringify(seen.say)}, not ${JSON.stringify(want.say)}`);
  if (seen.open !== Boolean(want.open)) out.push(`the menu is ${seen.open ? 'open' : 'shut'}`);
  if (!want.open) return out;
  if (seen.items.length !== CFG.models.length) out.push(`the menu lists ${seen.items.length} models, not ${CFG.models.length}`);
  const ticked = seen.items.filter(i => i.ticked).map(i => i.id), off = seen.items.filter(i => i.off);
  if (JSON.stringify(ticked) !== JSON.stringify(['fable'])) out.push(`the menu ticks ${JSON.stringify(ticked)}`);
  const reason = want.main ? /^The main orb runs only Claude models\.$/ : /is not on this computer yet\./;
  if (!off.length || !off.every(i => reason.test(i.say) || seen.notes.some(n => reason.test(n)))) out.push('a model that cannot be picked is not dimmed with its sentence');
  if (!inside(seen.menu, seen.blob) || seen.menu[2] - seen.menu[0] > MENU_MOST + 1) out.push(`the menu sits at ${seen.menu.join(',')}, outside the glass ${seen.blob.join(',')}`);
  if (!/Georgia/.test(seen.nameFont) || seen.menuBg !== 'rgb(11, 16, 15)') out.push(`the menu is not the account menu's dark glass with Georgia names (${seen.nameFont}, ${seen.menuBg})`);
  return out;
}

// An open orb's status after its Claude Code started (at in the future), so it shows Plain with its feed.
const statusOf = (state, name) => ({ v: 2, id: 'x', name, state, waiting: null, at: Date.now() + 600000, done: [], satellites: [], step: state === 'working' ? { n: 2, of: 5 } : null,
  minutes: state === 'working' ? 4 : 0, question: '' });
const emitStatus = (state, name) => `window.__render.emit('feed', ${JSON.stringify(FEED.part(FEED.feedFor(state))).replace(/</g, '\\u003c')}); window.__render.emit('status', ${JSON.stringify(statusOf(state, name))}); window.__render.emit('state', ${JSON.stringify(state)}); true`;
const OPENED = "!document.body.classList.contains('small') && !!window.__render && !document.querySelector('#mchip').hidden";

async function openFable(kit, o, win, name = 'Estimates: room quantities') {
  const page = await kit.open({ path: '/orb?id=fable&open&test' + o.ownOf(o.slot, o.number), width: win.width, height: win.height, transparent: true,
    inject: [kit.shell({ glass: win.glass }), o.OWN_SCRIPT, doorsScript(menuFor())] });
  await page.until(OPENED);
  await page.js(emitStatus('idle', name));
  await page.wait(500);
  return page;
}
// A shot, then what the page shows; its problems are said with the file's name.
async function snap(kit, page, file, want) {
  await page.wait(350);
  const shot = await page.shot(file), seen = await page.js(READ), problems = chipProblems(seen, want);
  if (problems.length) kit.fail(`${file}: ${problems.join('; ')}.`);
  return { file: shot.file, seen };
}
// Runs in the page: the chip opens its menu (unless it is open already), then a click on one model; answers what the
// switch door was asked, or null when there was no such model to click.
function pickIn(id, answer) {
  window.__modelAnswer = answer;
  if (document.querySelector('#mwrap').hidden) document.querySelector('#mchip').click();
  return new Promise(done => setTimeout(() => {
    const item = document.querySelector(`.mitem[data-model="${id}"]`);
    if (!item) { done(null); return; }
    item.click();
    setTimeout(() => done(window.__picked.slice(-1)[0] || null), 150);
  }, 150));
}
const pick = (page, id, answer) => page.js('(' + pickIn.toString() + ')(' + JSON.stringify(id) + ', ' + JSON.stringify(answer) + ')');
const event = (page, payload) => page.js(`window.__render.emit('model', ${JSON.stringify(payload)}); true`);

/**
 * The open orb's model shots and their checks.
 * @param {object} kit the render kit
 * @param {{open: {width: number, height: number, glass: number}, slot: number, number: number, color: string, ownOf: Function, OWN_SCRIPT: string}} o
 * @returns {Promise<object>} the files and what each showed
 */
// Runs in the page: the keyboard after the menu opened and its models door answered, after Down, and after Escape
// pressed where the keyboard is; each as the element's model or id.
function keysIn() {
  const where = () => { const a = document.activeElement; return a ? (a.dataset && a.dataset.model) || a.id || a.tagName : ''; };
  const press = key => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));
  return new Promise(done => setTimeout(() => {
    const opened = where(), inMenu = !!document.activeElement && !!document.activeElement.closest('#mwrap');
    press('ArrowDown');
    const moved = where();
    press('Escape');
    done({ opened, inMenu, moved, closed: document.querySelector('#mwrap').hidden, after: where() });
  }, 300));
}
// The keyboard in the menu, as a person opens it with a click: on a model once the models door answered, Down moves it,
// and Escape closes the menu and gives the chip the keyboard.
async function keyboard(kit, page) {
  const k = await page.js('(' + keysIn.toString() + ')()');
  if (!k.inMenu || k.moved === k.opened || !k.closed || k.after !== 'mchip') kit.fail(`The model menu's keys: ${JSON.stringify(k)}; the keyboard must stay in it, Down must move and Escape must close it.`);
  return k;
}

// Runs in the page: how far the model chip runs under the state chip, and whether the name's row runs over.
function readRow() {
  const box = s => document.querySelector(s).getBoundingClientRect(), a = box('#mchip'), b = box('#chip'), state = document.querySelector('#chip'), lead = document.querySelector('.lead');
  const across = Math.min(a.right, b.right) - Math.max(a.left, b.left), down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return { overlap: state.hidden || down <= 0 ? 0 : Math.max(0, Math.round(across)), state: state.hidden ? '' : state.textContent, leadOver: lead.scrollWidth > lead.clientWidth + 1,
    crowded: document.body.classList.contains('crowded'), terminal: !document.body.classList.contains('plain') };
}
// Terminal with Needs you, where the head row is tightest: the model chip at rest and with a long model on its way is
// never drawn under the state chip.
async function rowShots(kit, o) {
  const out = [];
  for (const glass of ROW_GLASSES) {
    const page = await openFable(kit, o, { width: glass + 70, height: ROW_HEIGHT + 100, glass });
    await page.js("document.querySelector('#vTerm').click(); true");
    await page.js(emitStatus('waiting', 'Estimates: room quantities'));
    for (const [file, view] of [[`orb-model-row-${glass}.png`, null], [`orb-model-row-${glass}-pending.png`, { pending: 'coder', pendingShort: 'Qwen Coder' }]]) {
      if (view) await event(page, { id: 'fable', short: 'Fable', number: o.number, ...view });
      await page.wait(350);
      const shot = await page.shot(file), row = await page.js('(' + readRow.toString() + ')()');
      if (!row.terminal || row.state !== 'Needs you') kit.fail(`${file} shows ${row.terminal ? 'Terminal' : 'Plain'} with ${JSON.stringify(row.state)}, not Terminal with Needs you.`);
      if (row.overlap > 0 || row.leadOver) kit.fail(`${file}: the model chip runs ${row.overlap} px under the state chip${row.leadOver ? ', and the name\'s row runs over' : ''}.`);
      out.push({ file: shot.file, ...row });
    }
    page.close();
  }
  return out;
}

async function orbShots(kit, o) {
  const page = await openFable(kit, o, o.open), out = {};
  const rest = 'The model, Fable. Press to switch it in the same chat.';
  out.chip = await snap(kit, page, 'orb-model-chip.png', { text: '', say: '', label: rest });
  await page.js("document.querySelector('#mchip').focus(); document.querySelector('#mchip').click(); true");
  await page.until("!!document.querySelector('#mwrap .mmenu')");
  out.menu = await snap(kit, page, 'orb-model-menu.png', { text: '', open: true });
  const keys = await keyboard(kit, page);
  await page.js(emitStatus('working', 'Estimates: room quantities'));
  const asked = await pick(page, 'opus', SAYS.held);
  await event(page, { id: 'fable', short: 'Fable', number: o.number, pending: 'opus', pendingShort: 'Opus', held: 'turn', heldSay: SAYS.held.say });
  const held = { text: 'Opus', held: true, say: SAYS.held.say, label: `${SAYS.held.say} Press to pick again.` };
  out.held = await snap(kit, page, 'orb-model-held.png', held);
  if (JSON.stringify(asked) !== '{"model":"opus"}') kit.fail(`The open orb asked to switch with ${JSON.stringify(asked)}.`);
  await page.wait(HELD_LATER_MS);
  out.heldLater = await snap(kit, page, 'orb-model-held-later.png', held);
  await page.js(emitStatus('idle', 'Estimates: room quantities'));
  await pick(page, 'opus', SAYS.typed);
  await event(page, { id: 'fable', short: 'Fable', number: o.number, pending: 'opus', pendingShort: 'Opus' });
  out.pending = await snap(kit, page, 'orb-model-pending.png', { text: 'Opus', pending: true, say: SAYS.typed.say, label: 'Switching to Opus. Press to pick again.' });
  await event(page, { id: 'opus', short: 'Opus', number: 2, pending: '', pendingShort: '', say: SAYS.done, tone: 'on' });
  out.done = await snap(kit, page, 'orb-model-done.png', { text: '', say: SAYS.done, label: 'The model, Opus. Press to switch it in the same chat.' });
  const titles = await page.js("window.__render.calls.filter(c => c[0] === 'title').map(c => c[1])");
  page.close();
  const d = out.done.seen;
  if (d.full !== 'Opus 2' || d.glass !== o.color || d.placeholder !== 'Tell Opus what to do') kit.fail(`After the switch the orb reads ${JSON.stringify([d.full, d.glass, d.placeholder])}, not Opus 2 in its own ${o.color}.`);
  if (!/Opus/.test(titles[titles.length - 1] || '')) kit.fail(`The window title stays ${JSON.stringify(titles[titles.length - 1])} after the switch.`);
  const small = await openFable(kit, o, SMALLEST, 'Owner report: email draft');
  await small.js("document.querySelector('#mchip').click(); true");
  await small.until("!!document.querySelector('#mwrap .mmenu')");
  out.smallest = await snap(kit, small, 'orb-model-smallest.png', { text: '', open: true });
  small.close();
  const shots = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { file: v.file, text: v.seen.text, say: v.seen.say, menu: v.seen.menu }]));
  return { ...shots, keys, rows: await rowShots(kit, o) };
}

module.exports = { FACTS, SAYS, SMALLEST, menuFor, doorsScript, chipProblems, orbShots, READ };
