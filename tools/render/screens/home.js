'use strict';
// The Covort home and the main orb's own window, rendered hidden (see tools/render/harness.js):
//   home.png         the home at 1180 by 720: the main orb first with its one orange ring and its count of the two
//                    things in Needs you, three Fable sub orbs working, waiting and done, each a drop of its own colour
//                    and the two nothing named called Fable 2 and Fable 3, the four entries into Settings, and
//                    Start a new orb. Every door is pressed once, and focus must stay on an entry and on a sub row over
//                    a refresh.
//   home-small.png   the same at 760 by 520, where the home is one column and the main orb sits beside its words
//   home-quiet.png   at 1180 by 720 with nothing running and nothing waiting: no glow, the ring only, and the list says so
//   home-six.png     six orbs at 1180 by 720: the list holds what it can and fades where it is cut
//   home-short.png, home-six-short.png   three and six orbs at 1000 by 520: the short main card, and nothing spills
//                    over the entries
//   home-key.png     at 1180 by 720 with nothing in Needs you while the main orb's terminal waits for a key: its card
//                    says "Waiting for a key in its terminal." and has no working glow
//   home-key-needs.png the same with two lines in Needs you: the line still shows, beside the count
//   home-working.png at 760 by 520 with nothing in Needs you while the main orb works: its card says so, beside its drop
//   main-orb.png     the main orb's window: named Main orb, with its Home button and its edge in the same orange
//   home-memory.png, home-memory-small.png  while memory is low (CTX decision 12): the top says why new work waits,
//                    "3 waiting." and Let them run now, in place of the memory reading; on one line at 1180, on its own
//                    row under the mark at 760. Let them run now calls home.letRun once.
//   phone-home-memory.png  the phone's home at 390 by 844 while memory is low on the computer: the main orb's card opens
//                    with the same line and count, read-only (no Let them run now: a paired device never loosens a gate)
// Every home view fails if the lead column runs into the entries, if a sub row is cut with no fade, or if fewer than
// two sub orbs show in full while two or more run. The main orb is orange (Sam, 2026-12-12): the home's round preview
// keeps its drop with an orange ring a little thicker than the 1.5 px steel ring it had, its own window's edge is the
// same orange, and no sub orb's drop is orange.
// The home's page gets its state through a stand-in window.aidinal that answers home.state with what lib/home.js makes,
// so the page draws what the shell would give it, and records every door it calls. Nothing is started or shown.
const path = require('path');
const home = require('../../../lib/home');
const memoryWatch = require('../../../lib/memory-watch');
const fs = require('fs');
const { phoneState } = require('../../../lib/phone-state');
const modelPick = require('../../../lib/model-pick');
const CFG = require('../../../models.json');

const SIDE = 580;
const SETTLE_MS = 700;
const ON_DISK = 'gemma4:e4b-it-qat';
// Each orb has its own glass colour (lib/orb-identity.js), so three Fable orbs are three colours; the two nothing named
// yet are called by their number (ID, 2026-12-11).
const identity = require('../../../lib/orb-identity.js');
const { PALETTE } = identity;
const BUSY = Object.freeze({
  main: { needsCount: 2, busy: false, open: true },
  orbs: [
    { key: 'fable#1', name: 'Estimates: room quantities', model: 'Fable', color: PALETTE[0], number: 1, state: 'working' },
    { key: 'fable#2', name: 'Fable 2', model: 'Fable', color: PALETTE[1], number: 2, state: 'waiting' },
    { key: 'fable#3', name: 'Fable 3', model: 'Fable', color: PALETTE[2], number: 3, state: 'done' },
  ],
  person: { name: 'Sam' }, accounts: 2, phones: 1, workspaces: ['restomo'],
});
const QUIET = Object.freeze({ main: { needsCount: 0, busy: false, open: false }, orbs: [], person: { name: 'Sam' }, accounts: 1 });
// Six orbs running: more than the lead column holds at once, so its list must fade where it is cut.
const SIX = Object.freeze({ ...BUSY, orbs: [...BUSY.orbs,
  { key: 'opus#4', name: 'Calendar: sync button', model: 'Opus', color: PALETTE[3], number: 1, state: 'working' },
  { key: 'haiku#5', name: 'Chat: read receipts', model: 'Haiku', color: PALETTE[4], number: 1, state: 'idle' },
  { key: 'sonnet#6', name: 'Romo: estimate review', model: 'Sonnet', color: PALETTE[5], number: 1, state: 'waiting' }] });
// Nothing in Needs you, so the card's own line shows: the main orb's terminal waiting for a key (its work stops there),
// and the main orb at work.
const KEY = Object.freeze({ ...BUSY, main: { needsCount: 0, busy: true, open: true, waiting: 'keys', running: true } });
// A key wait stops its work, so its line shows beside the count of lines in Needs you too.
const KEY_NEEDS = Object.freeze({ ...BUSY, main: { needsCount: 2, busy: true, open: true, waiting: 'keys', running: true } });
const WORKING = Object.freeze({ ...BUSY, main: { needsCount: 0, busy: true, open: true, waiting: '', running: true } });
// Memory is low on a 32 GB computer: 3.1 GB free, 4 GB kept, two agents and a held orb waiting.
const LOW = Object.freeze({ ...BUSY, memory: memoryWatch.homeLine({ freeMb: 3.1 * 1024, totalMb: 31.7 * 1024, keepFreeMb: 4096, holding: true, waiting: 3 }) });
// What each view is: its file, size and state. press: every door is pressed once and focus is checked over a refresh.
const VIEWS = Object.freeze([
  { file: 'home.png', width: 1180, height: 720, facts: BUSY, press: true },
  { file: 'home-small.png', width: 760, height: 520, facts: BUSY },
  { file: 'home-quiet.png', width: 1180, height: 720, facts: QUIET },
  { file: 'home-six.png', width: 1180, height: 720, facts: SIX },
  { file: 'home-short.png', width: 1000, height: 520, facts: BUSY },
  { file: 'home-six-short.png', width: 1000, height: 520, facts: SIX },
  { file: 'home-key.png', width: 1180, height: 720, facts: KEY },
  { file: 'home-key-needs.png', width: 1180, height: 720, facts: KEY_NEEDS },
  { file: 'home-working.png', width: 760, height: 520, facts: WORKING },
  { file: 'home-memory.png', width: 1180, height: 720, facts: LOW, letRun: true },
  { file: 'home-memory-small.png', width: 760, height: 520, facts: LOW },
]);
const ORANGE = Object.freeze([255, 138, 31]);
const FADES = Object.freeze({ list: '.sub-list', lead: '.lead' });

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

// After the harness's stand-in shell: home.state answers with the made-up state, which window.__state can replace, and
// every door call is kept.
function homeShell(state) {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `(() => { window.__state = ${json}; const shell = window.aidinal; window.__doors = [];
    shell.call = (name, payload) => { window.__doors.push([name, payload]); return Promise.resolve(name === 'home.state' ? window.__state : { ok: true }); }; })();`;
}

// Runs in the page: where the lead column and its sub rows sit, what clips them, and whether each cut edge fades.
function cuts(fades) {
  const rect = e => e.getBoundingClientRect(), clips = e => getComputedStyle(e).overflowY !== 'visible';
  const lead = document.querySelector(fades.lead), list = document.querySelector(fades.list), entries = rect(document.querySelector('.entries'));
  const boxes = [lead, list].filter(clips).map(e => ({ e, r: rect(e) }));
  const rows = [...document.querySelectorAll('.sub')].map(b => rect(b)), unfaded = [];
  let whole = 0;
  rows.forEach((r, i) => {
    let seen = r.top >= 0 && r.bottom <= innerHeight + 1;
    for (const { e, r: c } of boxes) {
      const below = r.bottom > c.bottom + 1, above = r.top < c.top - 1;
      if (below || above) seen = false;
      if (below && !e.classList.contains('fade-bottom')) unfaded.push(`row ${i + 1} cut at the bottom of ${e.className}`);
      if (above && !e.classList.contains('fade-top')) unfaded.push(`row ${i + 1} cut at the top of ${e.className}`);
    }
    if (seen) whole += 1;
  });
  // What the lead shows (its glow canvases aside) must end above the entries, unless the lead itself scrolls and clips it.
  const shown = ['.main-card', '#subsHead', '#subs', '#noSubs'].map(s => document.querySelector(s)).filter(e => e && !e.hidden);
  const spills = clips(lead) ? [] : shown.filter(e => rect(e).bottom > entries.top + 1 && rect(e).top < entries.bottom).map(e => e.id || e.className);
  // A list that shows every row whole has nothing to fade; a fade there would hide a row that is in full view.
  const needless = clips(list) && rows.length > 0 && whole === rows.length && list.classList.contains('fade-bottom');
  return { rows: rows.length, whole, unfaded, spills, needless, leadBottom: Math.round(rect(lead).bottom), entriesTop: Math.round(entries.top) };
}

// Runs in the page: the main orb's ring on the home, which marks it apart from every sub orb.
function rimOf(selector) {
  const css = getComputedStyle(document.querySelector(selector), '::before');
  return { content: css.content, color: css.borderTopColor, width: css.borderTopWidth };
}
// Runs in the main orb's own page: its face's edge, any ring left round its glass, and the page's scale.
function edgeOf() {
  const face = getComputedStyle(document.querySelector('#face'));
  return { color: face.borderTopColor, width: face.borderTopWidth, ring: getComputedStyle(document.querySelector('#blob'), '::before').content, scale: devicePixelRatio };
}

// Runs in the page: sizes, the ring's pixels just outside the main drop, what overflows, and the words shown.
function looked(fades) {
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
    statusShown: !document.querySelector('#mainStatus').hidden && document.querySelector('#mainStatus').getBoundingClientRect().width > 0,
    statusBox: box('#mainStatus'), rowBox: box('.asks-row'),
    button: document.querySelector('#mainGo').textContent, subs: [...document.querySelectorAll('.sub b')].map(b => b.textContent),
    entries: [...document.querySelectorAll('.entry')].map(b => b.dataset.section), settings: document.querySelector('#settings').textContent.trim(),
    newOrb: document.querySelector('#newHead').textContent, models: document.querySelectorAll('.orb').length, scroll: document.querySelector('.home').scrollHeight,
    cut: window.__cuts(fades), rim: window.__rim('#mainOrb'), subRim: document.querySelector('.sub .drop') ? window.__rim('.sub .drop') : null,
    subColors: [...document.querySelectorAll('.sub')].map(b => (window.__state.subs || []).find(s => s.key === b.dataset.key)).filter(Boolean).map(s => s.color),
    low: (() => {
      const el = document.querySelector('#low'), say = document.querySelector('.low-say'), shown = !el.hidden && el.getBoundingClientRect().height > 0;
      const r = e => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
      return { shown, text: say.textContent.replace(/\s+/g, ' ').trim(), button: document.querySelector('#lowGo').textContent, box: r(el), mark: r(document.querySelector('.mark')),
        gear: r(document.querySelector('#settings')), lines: Math.round(say.getBoundingClientRect().height / parseFloat(getComputedStyle(say).lineHeight)),
        memShown: getComputedStyle(document.querySelector('#mem')).display !== 'none', nums: [...say.querySelectorAll('.num')].map(n => getComputedStyle(n).fontFamily) };
    })(),
  };
}
const measure = page => page.js(`window.__cuts = ${cuts.toString()}; window.__rim = ${rimOf.toString()}; (${looked.toString()})(${JSON.stringify(FADES)})`);

const rgbOf = css => (String(css).match(/[\d.]+/g) || []).map(Number);
const isOrange = rgb => rgb.slice(0, 3).join(',') === ORANGE.join(',');
const RING_BEFORE = 1.5;                // px, the steel ring the home's main orb had before it was orange
const EDGE_PX = 3;                      // px, the main orb's own window's edge (an open sub orb's is 1.5)
const NOT_ORANGE = 0.17;                // the least OKLab distance any orb colour keeps from the main orb's orange
const ORANGE_HEX = '#ff8a1f';
// The main orb's ring on the home is there, orange, and a little thicker than before; a sub orb has none.
function judgeRim(kit, file, rim, subRim) {
  const rgb = rgbOf(rim.color), alpha = rgb.length > 3 ? rgb[3] : 1;
  if (rim.content === 'none' || alpha < 0.9) kit.fail(`${file}: the main orb has no ring of its own (${JSON.stringify(rim)}).`);
  if (!isOrange(rgb)) kit.fail(`${file}: the main orb's ring is not its orange (${rim.color}).`);
  if (!(parseFloat(rim.width) > RING_BEFORE)) kit.fail(`${file}: the main orb's ring is ${rim.width}, no thicker than the ${RING_BEFORE} px it was.`);
  if (subRim && subRim.content !== 'none' && parseFloat(subRim.width) > 0) kit.fail(`${file}: a sub orb has the main orb's ring.`);
}
// No sub orb's drop is orange: each colour keeps its distance from the main orb's (lib/orb-identity.js).
function judgeSubColors(kit, file, colors) {
  const near = colors.filter(c => !(identity.distance(c, ORANGE_HEX) >= NOT_ORANGE));
  if (near.length) kit.fail(`${file}: a sub orb is drawn near the main orb's orange (${near.join(', ')}).`);
}
// The main orb's own window: a 3 px edge in its orange (drawn in whole device pixels), and no ring round its glass.
function judgeEdge(kit, file, edge) {
  if (!isOrange(rgbOf(edge.color))) kit.fail(`${file}: the main orb's edge is ${edge.color}, not its orange.`);
  if (!(Math.abs(parseFloat(edge.width) - EDGE_PX) < 1 / edge.scale)) kit.fail(`${file}: the main orb's edge is ${edge.width}, not ${EDGE_PX} px.`);
  if (edge.ring !== 'none') kit.fail(`${file}: the main orb still has a ring round its glass.`);
}
// The glow just outside the main drop is its work only: its orange ring says it is the main orb and its count says it
// needs you, so an orange glow there would draw a second orange ring round the first (PF2.4).
function judgeGlow(kit, file, ring) {
  const [r, g, b, a] = ring;
  if (a > 12 && r > g && g > b) kit.fail(`${file}: the main orb glows orange inside its orange ring, a doubled ring (${ring.join(',')}).`);
}
// The lead column holds the main orb and its sub orbs without spilling, and a cut row fades.
function judgeCuts(kit, file, cut, width) {
  if (cut.spills.length) kit.fail(`${file}: the lead column runs into the entries with ${cut.spills.join(', ')}.`);
  if (width > 900 && cut.leadBottom > cut.entriesTop + 1) kit.fail(`${file}: the lead column (to ${cut.leadBottom} px) overlaps the entries (from ${cut.entriesTop} px).`);
  if (cut.unfaded.length) kit.fail(`${file}: ${cut.unfaded.join('; ')}, with no fade.`);
  if (cut.needless) kit.fail(`${file}: the sub orbs' list fades at the bottom though every row shows in full.`);
  const want = Math.min(cut.rows, 2);
  if (cut.whole < want) kit.fail(`${file}: only ${cut.whole} of ${cut.rows} sub orbs show in full; at least ${want} should.`);
}
// The card's own line is lib/home.js's words for the main orb now, shown in full on its row whenever Needs you is empty
// (the count says it otherwise); while it works it glows, and while its terminal waits for a key it does not.
function judgeCard(kit, file, seen, main) {
  const card = home.mainCard(main);
  if (seen.status !== card.status) kit.fail(`${file}: the main orb's card says ${JSON.stringify(seen.status)}, not ${JSON.stringify(card.status)}.`);
  if (!card.needsCount && !seen.statusShown) kit.fail(`${file}: the main orb's card hides its line ${JSON.stringify(card.status)} with nothing in Needs you.`);
  if (card.waiting && !seen.statusShown) kit.fail(`${file}: the main orb's terminal waits for a key and its card hides ${JSON.stringify(card.status)}.`);
  const [sx, , sw] = seen.statusBox, [rx, , rw] = seen.rowBox;
  if (seen.statusShown && (sx < rx - 1 || sx + sw > rx + rw + 1)) kit.fail(`${file}: the main orb's line runs past its row (${seen.statusBox} in ${seen.rowBox}).`);
  const [r, g, , a] = seen.ring, lit = a > 12 && g > r;
  if (card.glow === 'working' && !lit) kit.fail(`${file}: the main orb works and does not glow mint (${seen.ring.join(',')}).`);
  if (card.waiting && a > 12) kit.fail(`${file}: the main orb waits for a key and still glows (${seen.ring.join(',')}).`);
}
// The top while memory is low: the sentence and count whole, Let them run now, numbers in Consolas, the memory reading
// gone, inside the window, clear of the mark and of Settings, and on one line when the window is wide.
function judgeLow(kit, file, low, memory, width) {
  if (!memory) { if (low.shown) kit.fail(`${file} shows the low memory line with memory to spare.`); return; }
  const want = `${memory.say} ${memory.waiting}`.trim();
  if (!low.shown || low.text !== want) kit.fail(`${file}: the low memory line says ${JSON.stringify(low.text)}, not ${JSON.stringify(want)}.`);
  if (low.button !== memory.button) kit.fail(`${file}: the low memory line has no ${memory.button} button (${JSON.stringify(low.button)}).`);
  if (low.memShown) kit.fail(`${file} shows the memory reading beside the low memory line.`);
  if (low.nums.length < 3 || low.nums.some(f => !/Consolas/.test(f))) kit.fail(`${file}: the sizes in the low memory line are not all in Consolas (${low.nums.join(', ')}).`);
  const [l, t, r, b] = low.box, meets = o => l < o[2] && o[0] < r && t < o[3] && o[1] < b;
  if (l < 0 || r > width) kit.fail(`${file}: the low memory line runs out of the window (${low.box}).`);
  if (meets(low.mark) || meets(low.gear)) kit.fail(`${file}: the low memory line runs into the mark or Settings.`);
  if (width > 1100 && low.lines > 1) kit.fail(`${file}: the low memory line takes ${low.lines} lines at ${width} px.`);
}
const READY = "document.querySelectorAll('.orb canvas').length > 0 && document.querySelector('#mainWater').width > 0 && window.__doors.some(d => d[0] === 'home.state')";

function judge(kit, file, seen, { width, height, facts }) {
  const [, top, side] = seen.main;
  if (seen.name !== 'Main orb') kit.fail(`${file} names the main orb ${JSON.stringify(seen.name)}.`);
  if (seen.glass[3] < 200) kit.fail(`${file} drew no glass at the main orb's rim (alpha ${seen.glass[3]}).`);
  judgeGlow(kit, file, seen.ring);
  judgeCard(kit, file, seen, facts.main);
  judgeRim(kit, file, seen.rim, seen.subRim);
  judgeSubColors(kit, file, seen.subColors);
  if (seen.subColors.length !== (facts.orbs || []).length) kit.fail(`${file} reads ${seen.subColors.length} sub orb colours for ${(facts.orbs || []).length} sub orbs.`);
  judgeCuts(kit, file, seen.cut, width);
  if (seen.sub && !(side > seen.sub[2] * 2.5)) kit.fail(`${file}: the main orb (${side} px) is not clearly larger than a sub orb (${seen.sub[2]} px).`);
  if (!(side > seen.model[2] * 1.6)) kit.fail(`${file}: the main orb (${side} px) is not clearly larger than a model's drop (${seen.model[2]} px).`);
  if (top + side > height || seen.go[1] + seen.go[3] > height) kit.fail(`${file}: the main orb or its button is below the first view.`);
  if (seen.over.length) kit.fail(`${file} is wider than its room in: ${seen.over.join(', ')}.`);
  if (seen.touching) kit.fail(`${file}: the models' labels run into each other.`);
  if (JSON.stringify(seen.entries) !== JSON.stringify(home.SECTIONS) || seen.settings !== 'Settings') kit.fail(`${file} does not reach Settings and its four sections.`);
  if (seen.newOrb !== 'Start a new orb' || seen.models !== CFG.models.length) kit.fail(`${file} does not offer every model under Start a new orb.`);
  if (seen.count !== String(facts.main.needsCount) || seen.subs.length !== (facts.orbs || []).length) kit.fail(`${file} shows ${seen.count} in Needs you and ${seen.subs.length} sub orbs.`);
  if (width > 900 && seen.scroll > height) kit.fail(`${file} needs a scroll at ${width} by ${height}.`);
  judgeLow(kit, file, seen.low, facts.memory || null, width);
}

// Let them run now, pressed once: it calls home.letRun.
async function letRun(kit, page) {
  await page.js("document.querySelector('#lowGo').click(); true");
  await page.until("window.__doors.some(d => d[0] === 'home.letRun')");
  const n = await page.js("window.__doors.filter(d => d[0] === 'home.letRun').length");
  if (n !== 1) kit.fail(`Let them run now called home.letRun ${n} times.`);
  return n;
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
  await page.js(`document.querySelector('#mainGo').click(); document.querySelector('.sub[data-key="fable#2"]').click();
    document.querySelector('.entry[data-section="devices"]').click(); document.querySelector('#settings').click(); true`);
  await page.js('(' + clickModel.toString() + ')("opus")');
  await page.until("window.__render.calls.some(c => c[0] === 'pick')");
  const doors = await page.js("window.__doors.filter(d => d[0] !== 'home.state')");
  const picks = await page.js("window.__render.calls.filter(c => c[0] === 'pick').map(c => c[1])");
  const want = [['home.main', null], ['home.orb', { key: 'fable#2' }], ['home.settings', { section: 'devices' }], ['home.settings', {}]];
  const got = doors.map(([n, p]) => [n, p === undefined ? null : p]);
  if (JSON.stringify(got) !== JSON.stringify(want)) kit.fail(`The home called ${JSON.stringify(got)}, not ${JSON.stringify(want)}.`);
  if (JSON.stringify(picks) !== '["opus"]') kit.fail(`A click on a connected model did not pick it: ${JSON.stringify(picks)}.`);
  return { doors: got, picks };
}

// A refresh with new facts, as home.changed brings: the page reads home.state again and draws what it answers.
async function changeTo(page, facts) {
  const asked = await page.js("window.__doors.filter(d => d[0] === 'home.state').length");
  await page.js(`window.__state = ${JSON.stringify(home.homeState(facts))}; window.__render.emit('home.changed'); true`);
  await page.until(`window.__doors.filter(d => d[0] === 'home.state').length > ${asked}`);
  await page.wait(120);
}
const focused = page => page.js("(e => e === document.body ? 'body' : (e.dataset.section || e.dataset.key || e.id || e.className))(document.activeElement)");

// Focus stays where the person put it over a refresh: on an entry when the accounts change, and on a sub row when its
// own state and another orb's state change.
async function keepsFocus(kit, page, facts) {
  const orbs = facts.orbs.map(o => (o.key === 'fable#1' ? { ...o, state: 'done' } : o.key === 'fable#2' ? { ...o, state: 'working' } : o));
  await page.js("document.querySelector('.entry[data-section=\"devices\"]').focus(); true");
  await changeTo(page, { ...facts, accounts: 3, phones: 2 });
  const entry = await focused(page);
  await page.js("document.querySelector('.sub[data-key=\"fable#2\"]').focus(); true");
  await changeTo(page, { ...facts, orbs });
  const row = await focused(page);
  await changeTo(page, facts);
  if (entry !== 'devices') kit.fail(`A refresh moved focus from the Devices entry to ${entry}.`);
  if (row !== 'fable#2') kit.fail(`A refresh moved focus from a sub orb's row to ${row}.`);
  return { entry, row };
}

async function shootHome(kit, spec, models) {
  const facts = spec.facts;
  kit.route('GET /api/models', () => ({ models, ollama: { up: true } }));
  const page = await kit.open({ path: '/?pick', width: spec.width, height: spec.height, inject: [kit.shell({}), homeShell(home.homeState(facts))] });
  await page.until(READY);
  await page.wait(SETTLE_MS);
  const seen = await measure(page);
  const shot = await page.shot(spec.file);
  const focus = spec.press ? await keepsFocus(kit, page, facts) : null;
  const pressed = spec.press ? await press(kit, page) : spec.letRun ? await letRun(kit, page) : null;
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  judge(kit, spec.file, seen, { width: spec.width, height: spec.height, facts });
  if (errors.length) kit.fail(`${spec.file} logged errors: ${errors.join(' ')}`);
  return { file: path.basename(shot.file), width: shot.width, height: shot.height, focus, pressed, ...seen };
}

// The main orb's own window: its name, its Home button, which calls home.show, and its orange edge.
async function shootMain(kit) {
  const state = { v: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space: 'personal', view: 'mine', spaces: [{ id: 'personal', label: 'Personal' }], busy: false, paused: false,
    queued: 0, needs: [], needsCount: 0, chat: [], glow: '', look: { jiggle: 0.4, openDepth: 0.3 }, talkKey: 'Alt', account: 'Main', orbs: [] };
  const page = await kit.open({ path: '/hub?test', width: SIDE, height: SIDE, transparent: true, inject: [homeShell(state).replace("name === 'home.state'", "name === 'hub.state'")
    .replace('const shell = window.aidinal;', 'window.aidinal = { on: () => () => {} }; const shell = window.aidinal;')] });
  await page.until("document.querySelector('#halo').style.opacity !== ''");
  await page.wait(SETTLE_MS);
  const seen = await page.js(`window.__edge = ${edgeOf.toString()}; ({ title: document.title, name: document.querySelector('.title').textContent,
    home: document.querySelector('#home').getAttribute('aria-label'), edge: window.__edge() })`);
  const shot = await page.shot('main-orb.png');
  await page.js("document.querySelector('#home').click(); true");
  const called = await page.js("window.__doors.filter(d => d[0] === 'home.show').length");
  page.close();
  if (seen.title !== 'Main orb' || seen.name !== 'Main orb') kit.fail(`The main orb's window says ${JSON.stringify(seen)}.`);
  if (called !== 1) kit.fail('The Home button did not call home.show.');
  judgeEdge(kit, 'main-orb.png', seen.edge);
  return { file: path.basename(shot.file), ...seen, homeShow: called };
}

// ---------- the phone's home while memory is low ----------

const PHONE = Object.freeze({ width: 390, height: 844 });
const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE_LOW = Object.freeze({ freeMb: 3.1 * 1024, totalMb: 31.7 * 1024, keepFreeMb: 4096, holding: true, waiting: 3 });
const MINUTE = 60 * 1000;

// A made-up phone state, as lib/phone-server.js gathers it, with the memory line lib/phone-state.js memoryOf reads.
function phoneMemoryState(now) {
  const memory = { now: () => PHONE_LOW };
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone',
    models: CFG.models, colors: {}, peers: [], mockable: new Set(), lines: [], memory: require('../../../lib/phone-state').memoryOf({ memory }),
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', at: now - MINUTE },
      { id: 'o2', name: 'Fable 2', model: { id: 'fable', name: 'Fable' }, color: PALETTE[1], number: 2, workspace: 'restomo', state: 'idle', at: now - MINUTE }],
    hub: { busy: false, chat: [{ id: 1, who: 'person', text: 'Start a Sonnet orb for the owner report.', at: now - 5 * MINUTE, queued: false },
      { id: 2, who: 'main', text: 'Started Sonnet 1. It waits for free memory, then takes the job.', at: now - 5 * MINUTE + 3000, queued: false }] },
  });
}

function phoneRoutes(kit) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => phoneMemoryState(Date.now()));
  kit.route('GET /api/phone/orb/main/feed', () => ({ v: 1, orb: 'main', earlier: [], items: [{ id: 'y1', t: 1, k: 'you', text: 'Start a Sonnet orb for the owner report.' },
    { id: 'e1', t: 2, k: 'end', dot: 'ok', text: 'Started Sonnet 1. It waits for free memory, then takes the job.', meta: '' }] }));
}

// Runs in the phone page: the memory line's words, where it sits, its sizes' font, any button in it, and overflow.
function readPhone() {
  const line = document.querySelector('.main-mem'), r = line ? line.getBoundingClientRect() : null, open = document.querySelector('.main-open');
  return { shown: Boolean(r && r.height > 0), text: line ? line.textContent.replace(/\s+/g, ' ').trim() : '', role: line ? line.getAttribute('role') : '',
    buttons: line ? line.querySelectorAll('button').length : -1, nums: line ? [...line.querySelectorAll('.num')].map(n => getComputedStyle(n).fontFamily) : [],
    above: Boolean(r && open && r.bottom <= open.getBoundingClientRect().top + 1), inside: Boolean(r && r.left >= 0 && r.right <= innerWidth),
    overflow: document.documentElement.scrollWidth > innerWidth, color: line ? getComputedStyle(line).color : '' };
}

async function shootPhone(kit) {
  phoneRoutes(kit);
  const page = await kit.open({ path: '/phone', width: PHONE.width, height: PHONE.height, background: '#0a0f0e' });
  await page.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('.main-mem')");
  await page.wait(SETTLE_MS);
  const seen = await page.js('(' + readPhone.toString() + ')()');
  const shot = await page.shot('phone-home-memory.png');
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker|404/i.test(l.message)).map(l => l.message);
  page.close();
  const want = `${memoryWatch.homeLine(PHONE_LOW).say} ${memoryWatch.homeLine(PHONE_LOW).waiting}`;
  if (!seen.shown || seen.text !== want) kit.fail(`phone-home-memory.png says ${JSON.stringify(seen.text)}, not ${JSON.stringify(want)}.`);
  if (seen.role !== 'status' || seen.buttons !== 0) kit.fail(`phone-home-memory.png: the memory line is not a read-only status (${seen.role}, ${seen.buttons} buttons).`);
  if (seen.nums.length !== 4 || seen.nums.some(f => !/Consolas/.test(f))) kit.fail(`phone-home-memory.png: its sizes and count are not in Consolas (${seen.nums.join(', ')}).`);
  if (!seen.above || !seen.inside || seen.overflow) kit.fail(`phone-home-memory.png: the memory line is not whole at the top of the main orb's card.`);
  if (errors.length) kit.fail(`phone-home-memory.png logged errors: ${errors.join(' ')}`);
  return { file: path.basename(shot.file), ...seen };
}

module.exports = async function homeScreen(kit) {
  const { state, models } = modelsFor(kit);
  kit.route('GET /api/state', () => state);
  const views = [];
  for (const spec of VIEWS) views.push(await shootHome(kit, spec, models));
  const main = await shootMain(kit);
  const phone = await shootPhone(kit);
  if (views[0].rim.color !== main.edge.color) kit.fail(`The home draws the main orb's ring ${views[0].rim.color}, and its own window its edge ${main.edge.color}.`);
  kit.write('home.json', { views, main, phone });
  return { views: views.map(v => ({ file: v.file, main: v.main, sub: v.sub, model: v.model, ring: v.ring, rim: v.rim, cut: v.cut, over: v.over, focus: v.focus, pressed: v.pressed })), main };
};
