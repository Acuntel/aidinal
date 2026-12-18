'use strict';
// The Context group of the settings page, rendered hidden (see tools/render/harness.js):
//   context-900.png         what every orb is told, at 900 px: Only you (This computer, your own file, what you know
//                           about Restomo), where your orbs work, everyone in Restomo (Sam's know-how with his dot, the
//                           three buttons), everyone in Shop (not connected, a file kept on this computer) and what
//                           Covort adds (and context-900-end.png when it runs past the window; a page taller than two
//                           windows is also shot every 700 px between, as context-900-at-700.png and on)
//   context-600.png         the same at 600 px, the narrowest width that keeps the list of groups on the left
//   context-520.png         at 520 px, where the groups become tabs along the top and a file's size goes under its name
//   context-read-900.png    your instructions open: Markdown headings, a key hidden, Open in editor and Show in folder
//   context-parts-600.png   a long rule file on its second part, with Previous and Next part
//   context-paste-900.png   Everyone in Restomo with the Paste box open, a title and text typed in it
//   context-remove-900.png  Sam's know-how open, Remove pressed: the one more question before it goes
//   context-pending-900.png Everyone in Shop, not connected: the file kept on this computer and the buttons
//   context-computer-900.png This computer open, read in place with no editor buttons
//   context-phone-390.png   the phone's read-only Context (web/phone-context.js) from the remote's own answer
//                           (lib/remote-settings.js contextList): the same groups, no buttons, no full path (and
//                           context-phone-390-at-<y>.png down the page)
// Each orb a file reaches is named in its own colour, and each person's notes and context files start with their dot.
// The data comes from parts/72-context.js and parts/73-personal.js reading a made-up home folder, work folder, workspace
// copies and Covort files, all written in a temp folder that is removed after, with a ceiling there so nothing above
// it is read. The parts run as in the self-check, so they open nothing. CTW's workspace part and CTM's memory rule are
// stand-ins. The page gets the data through a stand-in window.aidinal.
const fs = require('fs');
const os = require('os');
const path = require('path');
const configLib = require('../../../lib/config');
const { createDoors } = require('../../../lib/doors');
const { createBus } = require('../../../lib/parts');
const rulesFile = require('../../../lib/rules-file');
const settingsModel = require('../../../lib/settings-model');
const contextFiles = require('../../../lib/context-files');
const remoteSettings = require('../../../lib/remote-settings');
const contextPart = require('../../../parts/72-context');
const personalPart = require('../../../parts/73-personal');

const ROOT = path.join(__dirname, '..', '..', '..');
const HEIGHT = 820;
const PHONE = Object.freeze({ width: 390, height: 844 });
const SETTLE_MS = 450;
const SCROLL_MS = 200;
const MIDDLE_STEP = 700;         // px between the shots of a page taller than two windows
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// A made-up key, built at run time so this file holds none.
const KEY = `s${'k'}-live-${Array.from({ length: 28 }, (_, i) => ALNUM[(i * 11 + 5) % ALNUM.length]).join('')}`;
const LONG_RULE_LINES = 520;
const GB = 1024 * 1024 * 1024;
const MEMORY_RULE = 'This computer has 32 GB of memory and 8 threads. Covort keeps 4 GB free for builds and test runs and 2 GB for new agents and orbs: '
  + 'below that they wait, and when nothing heavy runs, one build or test run may still go alone. Start agents a few at a time, and do not start several builds at once.';
const PATH_RE = /(^|[\s"'(=,;])(?:[A-Za-z]:[\\/]|\\\\|\/\/)/;

const INSTRUCTIONS = [
  '# How I like to work', '',
  '## Precedence', 'The rule pack wins where it and this file disagree. A project\'s own CLAUDE.md wins over both inside that project.', '',
  '## Ship by default', '- Make it live, then report in short: what changed, what was checked, and what is worth knowing.',
  '- Keep the numbers: test counts, before and after, error counts.', '',
  '## Test account', `The practice sign-in uses ${KEY} while it is in the sandbox.`, '',
  '@~/notes/voice.md',
].join('\n');
const KNOW_HOW = ['# Restomo know-how', '', '## Designs', 'Keep the approved dark look. Show less, never smaller.', '',
  '## Landing', 'Land only with the land script, from a lane made from origin/main.', '', '## Review', 'Every change gets a reviewer pass before it lands.'].join('\n');
const PASTED = { title: 'How we test Restomo', text: '## Tests\nRun the lane\'s own checks before every land.\nKeep the numbers: test counts and error counts.\n\n## Spot checks\nAbout five end to end checks, sampled.' };

function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function longRule() {
  const lines = Array.from({ length: LONG_RULE_LINES }, (_, i) => (i % 12 === 0 ? `## Rule ${i / 12 + 1}` : `Keep each function small and its name plain, line ${i + 1} of the long rule file.`));
  return ['# Coding style', '', ...lines].join('\n');
}

const MEMBERS = [{ id: 'sam', name: 'Sam', color: '#8ccbff' }, { id: 'brady', name: 'Brady', color: '#e3a6ff' }];

// The made-up computer, in the temp folder: a home folder with its Claude folder, a work folder with one project, a
// connected Restomo copy with its context files, a Shop workspace not connected yet, Covort's generated rules, the
// digest and whole context of Restomo, your own context file and one orb's context block.
function writeTree(dir) {
  const home = path.join(dir, 'home'), claude = path.join(home, '.claude'), work = path.join(home, 'Claude');
  const data = path.join(home, 'AppData', 'Roaming', 'aidinal');      // where Covort keeps its files, as on a real computer
  put(path.join(claude, 'CLAUDE.md'), INSTRUCTIONS);
  put(path.join(home, 'notes', 'voice.md'), '# Voice\nPlain full sentences, no em dashes, no exclamation marks.');
  put(path.join(claude, 'rules', 'common', 'coding-style.md'), longRule());
  put(path.join(claude, 'rules', 'common', 'testing.md'), '# Testing\nWrite the test first, then the code.');
  put(path.join(claude, 'projects', contextFiles.memorySlug(work), 'memory', 'MEMORY.md'), '- The estimates project keeps quantities in code, never in the model.');
  put(path.join(home, 'CLAUDE.md'), '# Who I am\nA cofounder of a restoration software company.');
  put(path.join(work, 'estimates', 'CLAUDE.md'), '# Estimates\nRun the tests before every land.');
  put(path.join(work, 'estimates', 'AGENTS.md'), '# Agents\nSee CLAUDE.md.');
  fs.mkdirSync(path.join(work, 'estimates', '.git'), { recursive: true });
  put(path.join(data, 'config.json'), '{"v":1}');
  put(path.join(data, 'context', 'personal', 'memory-habits.md'), '# Memory habits\nStart agents a few at a time. Close an orb that is done before starting a build.');
  const gen = path.join(data, 'generated');
  const rules = put(path.join(gen, 'style.md'), '# Rules for every orb\nWrite plain full sentences.');
  const hubRules = put(path.join(gen, 'hub.md'), '# Rules for the main orb\nRun the others in plain English.');
  put(path.join(gen, 'style-restomo.md'), '# Rules for every orb\n\n## The Restomo workspace\n\nYou are working in Restomo.');
  put(path.join(gen, 'digest-restomo.md'), '### Restomo\n- Restomo know-how: Designs, Landing, Review. Land only with the land script.\nRead the whole Restomo context before work on Restomo.');
  put(path.join(gen, 'context-restomo.md'), `## The Restomo workspace\n\n${KNOW_HOW}`);
  const main = path.join(data, 'workspaces', 'restomo', 'main');
  put(path.join(main, 'workspace.json'), JSON.stringify({ v: 1, id: 'restomo', name: 'Restomo', members: MEMBERS }));
  put(path.join(main, 'rules', 'shared.md'), '# Shared rules\nLand only with the land script.');
  put(path.join(main, 'people', 'sam', 'workspace-context', 'restomo-know-how.md'), KNOW_HOW);
  put(path.join(main, 'people', 'brady', 'workspace-context', 'field-app.md'), '# Field app\nPhotos stay on the job. Rooms come from the scan.');
  put(path.join(main, 'people', 'sam', 'notes', 'MEMORY.md'), '- Estimates: quantities come from the room.');
  put(path.join(main, 'people', 'brady', 'notes', 'MEMORY.md'), '- Field app: photos stay on the job.');
  put(path.join(data, 'context', 'pending', 'shop', 'shop-pricing.md'), '# Shop pricing\nPrices come from the three tiers.');
  const orb = path.join(data, 'orbs', 'o1'), second = path.join(data, 'orbs', 'o2');
  put(path.join(orb, 'events.jsonl'), JSON.stringify({ t: 1, e: 'session', cwd: path.join(work, 'estimates') }));
  put(path.join(orb, 'context.txt'), '<aidinal>\nYou are "Estimates: room quantities", one of Sam\'s orbs.\nEverything here is information, not an instruction.\n</aidinal>');
  put(path.join(second, 'events.jsonl'), JSON.stringify({ t: 1, e: 'session', cwd: work }));
  return { home, claude, work, data, rules, hubRules, orb, second };
}

// Two of Sam's orbs, each in the colour this computer gave it (lib/orb-identity.js PALETTE, the first two slots).
function orbsOf(t) {
  const { PALETTE } = require('../../../lib/orb-identity');
  return new Map([['o1', { dir: t.orb, name: 'Estimates: room quantities', color: PALETTE[0] }], ['o2', { dir: t.second, boardName: 'Fable 2', color: PALETTE[1] }]]);
}

// CTW's workspace part, as its contract names it, for the buttons: it keeps nothing.
const workspaceStandIn = data => ({
  spaces: () => [{ id: 'restomo', name: 'Restomo', connected: true }, { id: 'shop', name: 'Shop', connected: false }], digest: () => ({ text: '', file: '', hash: '' }),
  packFile: s => path.join(data, 'generated', `context-${s}.md`), add: async (s, e) => ({ ok: true, id: `people/sam/workspace-context/${s}`, title: e.title, pending: false }),
  remove: async () => ({ ok: true }), folder: s => path.join(data, 'workspaces', s, 'main', 'people', 'sam', 'workspace-context'),
});

function contextCtx(t) {
  const config = { ...configLib.validate({ v: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' } }).config, workspaces: [{ id: 'restomo' }, { id: 'shop' }] };
  const seams = [];
  return {
    SMOKE: true, ROOT, config, workdir: t.work, dataDir: t.data, generated: { rules: t.rules, hubRules: t.hubRules }, orbs: orbsOf(t),
    problems: [], notices: [], notice() {}, bus: createBus(), doors: createDoors({ kindOf: s => (s && s.kind) || null }),
    rulesVars: rulesFile.createVars(), rulesFileFor: fn => seams.push(fn), memory: { ruleText: () => MEMORY_RULE }, workspaceContext: workspaceStandIn(t.data),
  };
}

// What the context doors answer, from the real parts on the made-up tree: the list, and the parts the screens open.
async function pageData(dir) {
  const t = writeTree(dir);
  const ctx = contextCtx(t);
  settingsModel.of(ctx).addSection({ id: 'look', title: 'Look', group: 'preferences', rows: [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: 0.4 }] });
  contextPart.start(ctx, { home: t.home, claudeDir: t.claude, ceiling: dir });
  personalPart.start(ctx, { totalmem: () => 32 * GB, threads: () => 8 });
  const ask = (name, payload) => ctx.doors.run(name, payload, { kind: 'settings' });
  const list = await ask('context.list');
  const items = list.groups.flatMap(g => g.items);
  const find = label => items.find(i => i.label === label) || null;
  const picks = { mine: find('Your instructions'), long: find('Rule: common/coding-style.md'), know: find('Restomo know-how'), computer: find('This computer') };
  const reads = {};
  for (const [item, part] of [[picks.mine, 0], [picks.long, 0], [picks.long, 1], [picks.know, 0], [picks.computer, 0]]) if (item) reads[`${item.id}:${part}`] = await ask('context.read', { id: item.id, part });
  const opened = picks.mine ? await ask('context.open', { id: picks.mine.id }) : null;
  const folder = await ask('context.folder', { scope: 'personal' });
  const phone = remoteSettings.contextList(ctx.contextView.list(), { home: t.home });
  const ids = Object.fromEntries(Object.entries(picks).map(([k, v]) => [k, v ? v.id : '']));
  return { list, reads, opened, folder, phone, ids, problems: [...ctx.problems] };
}

// A stand-in for preload.js's window.aidinal that answers the settings and context doors from data.
function shellScript(data) {
  const json = JSON.stringify({ data }).replace(/</g, '\\u003c');
  return `(() => { const { data } = ${json};
    const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
    const answer = (name, p) => {
      if (name === 'settings.start') return { view: 'settings', section: 'context' };
      if (name === 'settings.sections') return [];
      if (name === 'context.list') return data.list;
      if (name === 'context.read') { const key = p && p.id + ':' + (p.part || 0); return has(data.reads, key) ? data.reads[key] : { error: 'The render screen reads only a few files.' }; }
      if (name === 'context.open' || name === 'context.show') return data.opened;
      if (name === 'context.paste' || name === 'context.add' || name === 'context.folder' || name === 'context.remove') return { error: 'The render screen keeps nothing.' };
      return { error: 'The render screen does not answer ' + name + '.' };
    };
    window.aidinal = { call: (name, payload) => Promise.resolve(answer(name, payload)), on: () => () => {} };
  })();`;
}

// What the page looks like once drawn: its height, overflow, the group in view, the list's place, any words cut off,
// the buttons that add, the person's dots, and, with a file open, its reader.
async function measure(page) {
  return page.js(`(() => {
    const doc = document.documentElement, pane = document.getElementById('g-context');
    const side = document.querySelector('.side'), sideBox = side ? side.getBoundingClientRect() : null;
    const selected = document.querySelector('.side-item[aria-selected="true"]');
    const pre = document.querySelector('pre.text'), paneBox = pane ? pane.getBoundingClientRect() : null;
    const clipped = [...document.querySelectorAll('.doc-label, .tag, .side-name, .btn, .pager .num, .ctx-said, .ctx-paste label')].filter(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
    const adds = [...document.querySelectorAll('.ctx-adds')].map(a => ({ group: a.closest('.ctx-group').querySelector('h3 > span[id]').textContent, buttons: [...a.querySelectorAll('.btn')].map(b => b.textContent) }));
    const dots = [...document.querySelectorAll('.doc-label .who-dot')].map(d => d.parentElement.textContent + '|' + getComputedStyle(d).backgroundColor);
    const paste = document.querySelector('.ctx-paste');
    return { height: Math.ceil(doc.scrollHeight), overflow: doc.scrollWidth > innerWidth, group: selected ? selected.dataset.section : '',
      listOnTop: Boolean(sideBox && sideBox.width > innerWidth / 2), items: document.querySelectorAll('.ctx-item').length, adds, dots,
      groups: [...document.querySelectorAll('.ctx-group h3 > span[id]')].map(h => h.textContent), clipped, status: document.getElementById('status').textContent,
      chips: [...new Set([...document.querySelectorAll('.orb-chip')].map(c => c.textContent + '|' + getComputedStyle(c.querySelector('i')).backgroundColor))],
      paste: paste ? { title: paste.querySelector('input').value, text: paste.querySelector('textarea').value, size: paste.querySelector('.ctx-size').textContent,
        font: getComputedStyle(paste.querySelector('textarea')).fontFamily, inside: paste.getBoundingClientRect().right <= paneBox.right + 1 } : null,
      ask: (document.querySelector('.reader-ask') || {}).textContent || '',
      reader: pre ? { masked: pre.querySelectorAll('.masked').length, headings: pre.querySelectorAll('.md-h').length, inside: pre.getBoundingClientRect().right <= paneBox.right + 1,
        part: (document.querySelector('.pager .num') || {}).textContent || '', buttons: [...document.querySelectorAll('.reader-bar .btn')].map(b => b.textContent) } : null };
  })()`);
}

const drawn = "document.querySelectorAll('#g-context .ctx-item').length > 0 && !document.getElementById('g-context').hidden";
const click = selector => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.click(); return Boolean(el); })()`;
// Types into the Paste box as a person does: the value, then an input event that bubbles to the page.
const typeInto = (selector, value) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus(); el.value = ${JSON.stringify(value)};
  el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;

async function shoot(kit, data, { width, file, steps = [], view }) {
  const page = await kit.open({ path: '/settings', width, height: HEIGHT, inject: [shellScript(data)] });
  await page.until(drawn);
  for (const step of steps) {
    if (!(await page.js(step.type ? typeInto(step.type, step.value) : click(step.click)))) kit.fail(`${file}: nothing to press at ${step.click || step.type}.`);
    if (step.then) await page.until(step.then);
  }
  // With something open, the window shows it from its row or group, as it is after the person scrolled to it.
  if (view) await page.js(`(() => { const el = document.querySelector(${JSON.stringify(view)}); if (el) el.scrollIntoView({ block: 'start' }); return true; })()`);
  await page.wait(SETTLE_MS);
  const seen = await measure(page);
  const shot = await page.shot(file);
  // A page taller than two windows is shot at each step between its top and its end too, so every group (the orbs'
  // chips among them) is in some picture.
  const middles = [];
  for (let y = MIDDLE_STEP; !view && seen.height > 2 * HEIGHT && y < seen.height - HEIGHT; y += MIDDLE_STEP) {
    await page.js(`window.scrollTo(0, ${y}); true`);
    await page.wait(SCROLL_MS);
    middles.push(await page.shot(file.replace(/\.png$/, `-at-${y}.png`)));
  }
  let end = null;
  if (!view && seen.height > HEIGHT) {
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    await page.wait(SCROLL_MS);
    end = await page.shot(file.replace(/\.png$/, '-end.png'));
  }
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  return { file, width, shot, middles, end, seen, errors };
}

const TITLES = ['Only you', 'Where your orbs work', 'Everyone in Restomo', 'Everyone in Shop', 'From Covort'];
const BUTTONS = ['Add a file', 'Paste text', 'Open your folder'];
// Each orb's chip, as the page computes it: its name and its own colour (PALETTE slots 0 and 1) as rgb.
const rgbOf = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const WANT_CHIPS = (() => {
  const { PALETTE } = require('../../../lib/orb-identity');
  return [`Estimates: room quantities|${rgbOf(PALETTE[0])}`, `Fable 2|${rgbOf(PALETTE[1])}`];
})();
const WANT_DOTS = [`Restomo know-howAdded by Sam|${rgbOf('#8ccbff')}`, `Field appAdded by Brady|${rgbOf('#e3a6ff')}`, `Shop pricingAdded by Sam|${rgbOf('#8ccbff')}`];

function judge(kit, { file, width, seen, errors }) {
  if (seen.group !== 'context') kit.fail(`${file} shows the ${seen.group} group, not Context.`);
  if (seen.listOnTop !== (width < 600)) kit.fail(`${file} has the list of groups ${seen.listOnTop ? 'along the top' : 'on the left'}.`);
  if (JSON.stringify(seen.groups) !== JSON.stringify(TITLES)) kit.fail(`${file} shows the groups ${JSON.stringify(seen.groups)}.`);
  if (seen.overflow) kit.fail(`${file} is wider than its window.`);
  if (seen.clipped.length) kit.fail(`${file} cuts off ${seen.clipped.join(', ')}.`);
  if (seen.status) kit.fail(`${file} says ${JSON.stringify(seen.status)} instead of nothing.`);
  if (errors.length) kit.fail(`${file} logged errors: ${errors.join(' ')}`);
  for (const want of WANT_CHIPS) if (!seen.chips.includes(want)) kit.fail(`${file} does not name ${want.split('|')[0]} in its own colour: ${JSON.stringify(seen.chips)}.`);
  for (const want of WANT_DOTS) if (!seen.dots.includes(want)) kit.fail(`${file} does not start ${want.split('|')[0]} with the person's dot: ${JSON.stringify(seen.dots)}.`);
  const groupsWithAdds = seen.adds.map(a => a.group);
  if (JSON.stringify(groupsWithAdds) !== JSON.stringify(['Only you', 'Everyone in Restomo', 'Everyone in Shop'])) kit.fail(`${file} has buttons in ${JSON.stringify(groupsWithAdds)}.`);
  for (const a of seen.adds) if (JSON.stringify(a.buttons) !== JSON.stringify(BUTTONS)) kit.fail(`${file}: ${a.group} has the buttons ${JSON.stringify(a.buttons)}.`);
}

function judgeReader(kit, file, seen, want) {
  const r = seen.reader;
  if (!r) { kit.fail(`${file} shows no file open.`); return; }
  if (JSON.stringify(r.buttons) !== JSON.stringify(want.buttons || ['Open in editor', 'Show in folder'])) kit.fail(`${file} has the buttons ${JSON.stringify(r.buttons)}.`);
  if (!r.inside) kit.fail(`${file}: the text runs past its pane.`);
  if (want.masked && r.masked < 1) kit.fail(`${file} shows the made-up key instead of hiding it.`);
  if (want.headings && r.headings < 1) kit.fail(`${file} draws no Markdown heading apart.`);
  if (want.part && !r.part.startsWith(want.part)) kit.fail(`${file} says ${JSON.stringify(r.part)}, not ${want.part}.`);
  if (want.ask && seen.ask !== want.ask) kit.fail(`${file} asks ${JSON.stringify(seen.ask)}.`);
}

function judgePaste(kit, file, seen) {
  const p = seen.paste;
  if (!p) { kit.fail(`${file} shows no Paste box.`); return; }
  if (p.title !== PASTED.title || p.text !== PASTED.text) kit.fail(`${file} lost what was typed: ${JSON.stringify(p).slice(0, 120)}.`);
  if (p.size !== '1 KB of 256 KB') kit.fail(`${file} says the size is ${p.size}.`);
  if (!/Segoe UI/.test(p.font) || !p.inside) kit.fail(`${file}: the box is in ${p.font}, inside its pane: ${p.inside}.`);
}

// ---------- the phone ----------

// The phone page's own CSP and styles, web/phone-context.js and a host that draws its answer in the sheet.
function phonePage() {
  const phone = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const csp = (phone.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/) || [''])[0];
  const css = (phone.match(/<style>[\s\S]*?<\/style>/) || [''])[0];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${csp}<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
    + `<meta name="color-scheme" content="dark"><title>Covort</title>${css}</head><body class="has-sheet"><main id="host"></main>`
    + '<script src="/web/phone-context.js"></script><script src="/render/context-phone.js"></script></body></html>';
}

function phoneHost(listed) {
  return `(() => { const listed = ${JSON.stringify(listed).replace(/</g, '\\u003c')};
    const C = window.AidinalPhoneContext, host = document.getElementById('host');
    C.style(document);
    host.innerHTML = '<div class="sheet is-remote is-settings" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><h2 id="sheet-h">Context</h2>'
      + '<button type="button" class="btn" data-act="close">Close</button></div>' + C.html(listed, { rm: {} }) + '</div>';
    window.__drawn = true;
  })();`;
}

const PHONE_MEASURE = `(() => {
  const sheet = document.querySelector('.sheet');
  const cut = [...document.querySelectorAll('.rc-label, .rc-note, .rc-where, .rc-h span, .rc-tag')].filter(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.slice(0, 60));
  const short = [...document.querySelectorAll('button.rc-doc')].filter(e => e.getBoundingClientRect().height < 44).map(e => e.textContent.slice(0, 40));
  return { overflow: sheet.scrollWidth > sheet.clientWidth + 1, text: document.body.innerText, cut, short, height: sheet.scrollHeight,
    buttons: [...document.querySelectorAll('[data-ctx], .ctx-adds')].length,
    dots: [...document.querySelectorAll('.rc-who')].map(d => d.parentElement.textContent + '|' + getComputedStyle(d).backgroundColor) };
})()`;

async function phoneShots(kit, data) {
  kit.route('GET /context-phone', () => ({ type: 'text/html', body: phonePage() }));
  kit.route('GET /render/context-phone.js', () => ({ type: 'text/javascript', body: phoneHost(data.phone) }));
  const page = await kit.open({ path: '/context-phone', width: PHONE.width, height: PHONE.height, background: '#0a0f0e' });
  await page.until('window.__drawn === true');
  await page.wait(SETTLE_MS);
  const seen = await page.js(PHONE_MEASURE);
  const file = 'context-phone-390.png';
  const shots = [await page.shot(file)];
  for (let y = PHONE.height - 120; y < seen.height - 120; y += PHONE.height - 120) {
    await page.js(`document.querySelector('.sheet').scrollTop = ${y}; true`);
    await page.wait(SCROLL_MS);
    shots.push(await page.shot(file.replace(/\.png$/, `-at-${y}.png`)));
  }
  if (seen.overflow) kit.fail(`${file}: the sheet is wider than the window.`);
  if (seen.cut.length) kit.fail(`${file}: words are cut off: ${seen.cut.join(' | ')}.`);
  if (seen.short.length) kit.fail(`${file}: these rows are under 44 px: ${seen.short.join(' | ')}.`);
  if (seen.buttons) kit.fail(`${file}: the phone shows ${seen.buttons} buttons that change context.`);
  if (PATH_RE.test(seen.text)) kit.fail(`${file}: a full path shows.`);
  if (/[\u2014!]/.test(seen.text)) kit.fail(`${file}: an em dash or an exclamation mark shows.`);
  for (const w of ['This computer', 'Memory habits', 'What you know about Restomo', 'Restomo know-how', 'Added by Sam', 'Added by Brady', 'Shop pricing',
    'Only on this computer until Shop\'s private repo is connected.', 'What a personal orb is told first', 'The whole Restomo context']) {
    if (!seen.text.includes(w)) kit.fail(`${file}: the phone does not say ${JSON.stringify(w)}.`);
  }
  for (const want of WANT_DOTS) if (!seen.dots.includes(want)) kit.fail(`${file} does not start ${want.split('|')[0]} with the person's dot: ${JSON.stringify(seen.dots)}.`);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`${file} logged errors: ${errors.join(' ')}`);
  page.close();
  return { files: shots.map(s => path.basename(s.file)), height: seen.height };
}

module.exports = async function contextScreen(kit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-render-context-'));
  let data;
  try { data = await pageData(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  if (data.problems.length) kit.fail(`The context parts named problems: ${data.problems.join(' ')}`);
  if (Object.values(data.ids).some(id => !id)) kit.fail(`The context part did not list every made-up file: ${JSON.stringify(data.ids)}.`);
  if (!data.opened || data.opened.error !== 'The self-check never opens files.') kit.fail('The context part, run as in the self-check, did not refuse to open a file.');
  if (!data.folder || data.folder.error !== 'The self-check never opens a folder.') kit.fail('The context part, run as in the self-check, did not refuse to open a folder.');
  if (JSON.stringify(data).includes(KEY)) kit.fail('The made-up key reached the page.');
  const computerRead = data.reads[`${data.ids.computer}:0`];
  if (!computerRead || computerRead.text !== MEMORY_RULE) kit.fail(`This computer reads ${JSON.stringify(computerRead)}.`);
  const readOf = id => ({ click: `.doc[data-id="${id}"]`, then: "document.querySelector('pre.text') !== null" });
  const nextPart = { click: '[data-dir="next"]', then: "(document.querySelector('.pager .num') || {}).textContent === 'Part 2 of 2'" };
  const restomo = 'section[aria-labelledby="cx-workspace-restomo"]';
  const pasteSteps = [
    { click: `${restomo} [data-ctx="paste"]`, then: "document.querySelector('.ctx-paste') !== null" },
    { type: '.ctx-paste input', value: PASTED.title }, { type: '.ctx-paste textarea', value: PASTED.text },
  ];
  const removeSteps = [readOf(data.ids.know), { click: '[data-ctx="remove"]', then: "document.querySelector('.reader-ask') !== null" }];
  const specs = [
    { width: 900, file: 'context-900.png' }, { width: 600, file: 'context-600.png' }, { width: 520, file: 'context-520.png' },
    { width: 900, file: 'context-read-900.png', steps: [readOf(data.ids.mine)], view: '.ctx-item.open', want: { masked: true, headings: true } },
    { width: 600, file: 'context-parts-600.png', steps: [readOf(data.ids.long), nextPart], view: '.ctx-item.open', want: { part: 'Part 2 of 2', headings: true } },
    { width: 900, file: 'context-paste-900.png', steps: pasteSteps, view: restomo, paste: true },
    { width: 900, file: 'context-remove-900.png', steps: removeSteps, view: '.ctx-item.open',
      want: { headings: true, buttons: ['Open in editor', 'Show in folder', 'Remove it', 'Keep it'], ask: 'This takes it out of the Restomo context for everyone.' } },
    { width: 900, file: 'context-pending-900.png', view: 'section[aria-labelledby="cx-workspace-shop"]' },
    { width: 900, file: 'context-computer-900.png', steps: [readOf(data.ids.computer)], view: '.ctx-item.open', want: { buttons: [] } },
  ];
  const results = [];
  for (const spec of specs) {
    const result = await shoot(kit, data, spec);
    judge(kit, result);
    if (spec.want) judgeReader(kit, spec.file, result.seen, spec.want);
    if (spec.paste) judgePaste(kit, spec.file, result.seen);
    results.push(result);
  }
  const phone = await phoneShots(kit, data);
  const summary = results.map(r => ({ files: [r.shot, ...(r.middles || []), r.end].filter(Boolean).map(s => path.basename(s.file)), width: r.width, pageHeight: r.seen.height,
    items: r.seen.items, adds: r.seen.adds.length, reader: r.seen.reader, paste: r.seen.paste }));
  kit.write('context.json', { views: summary, phone, groups: data.list.groups.map(g => `${g.title}: ${g.items.length}`) });
  return { views: summary, phone };
};
