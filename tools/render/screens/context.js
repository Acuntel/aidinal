'use strict';
// The Context group of the settings page, rendered hidden (see tools/render/harness.js):
//   context-900.png        what every orb is told, at 900 px: Only you, where your orbs work, everyone in Restomo and
//                          what Covort adds (and context-900-end.png when it runs past the window; a page taller than
//                          two windows is also shot every 700 px between, as context-900-at-700.png and on)
//   context-600.png        the same at 600 px, the narrowest width that keeps the list of groups on the left
//   context-520.png        at 520 px, where the groups become tabs along the top and a file's size goes under its name
//   context-read-900.png   your instructions open: Markdown headings, a key hidden, Open in editor and Show in folder
//   context-parts-600.png  a long rule file on its second part, with Previous and Next part
// Each orb a file reaches is named in its own colour, and each person's notes start with their dot.
// The data comes from parts/72-context.js reading a made-up home folder, work folder, workspace copy and Covort files,
// all written in a temp folder that is removed after, with a ceiling there so nothing above it is read. The part runs as
// in the self-check, so it opens nothing. The page gets the data through a stand-in window.aidinal.
const fs = require('fs');
const os = require('os');
const path = require('path');
const configLib = require('../../../lib/config');
const { createDoors } = require('../../../lib/doors');
const { createBus } = require('../../../lib/parts');
const settingsModel = require('../../../lib/settings-model');
const contextFiles = require('../../../lib/context-files');
const contextPart = require('../../../parts/72-context');

const HEIGHT = 820;
const SETTLE_MS = 450;
const SCROLL_MS = 200;
const MIDDLE_STEP = 700;         // px between the shots of a page taller than two windows
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// A made-up key, built at run time so this file holds none.
const KEY = `s${'k'}-live-${Array.from({ length: 28 }, (_, i) => ALNUM[(i * 11 + 5) % ALNUM.length]).join('')}`;
const LONG_RULE_LINES = 520;

const INSTRUCTIONS = [
  '# How I like to work', '',
  '## Precedence', 'The rule pack wins where it and this file disagree. A project\'s own CLAUDE.md wins over both inside that project.', '',
  '## Ship by default', '- Make it live, then report in short: what changed, what was checked, and what is worth knowing.',
  '- Keep the numbers: test counts, before and after, error counts.', '',
  '## Test account', `The practice sign-in uses ${KEY} while it is in the sandbox.`, '',
  '@~/notes/voice.md',
].join('\n');

function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function longRule() {
  const lines = Array.from({ length: LONG_RULE_LINES }, (_, i) => (i % 12 === 0 ? `## Rule ${i / 12 + 1}` : `Keep each function small and its name plain, line ${i + 1} of the long rule file.`));
  return ['# Coding style', '', ...lines].join('\n');
}

// The made-up computer, in the temp folder: a home folder with its Claude folder, a work folder with one project, a
// connected Restomo copy, Covort's generated rules and one orb's context block.
function writeTree(dir) {
  const home = path.join(dir, 'home'), claude = path.join(home, '.claude'), work = path.join(home, 'Claude');
  const data = path.join(home, 'AppData', 'Roaming', 'aidinal');      // where Covort keeps its files, as on a real computer
  put(path.join(claude, 'CLAUDE.md'), INSTRUCTIONS);
  put(path.join(home, 'notes', 'voice.md'), '# Voice\nPlain full sentences, no em dashes, no exclamation marks.');
  put(path.join(claude, 'rules', 'common', 'coding-style.md'), longRule());
  put(path.join(claude, 'rules', 'common', 'testing.md'), '# Testing\nWrite the test first, then the code.');
  put(path.join(claude, 'rules', 'web', 'design-quality.md'), '# Design quality\nNo template looks.');
  put(path.join(claude, 'projects', contextFiles.memorySlug(work), 'memory', 'MEMORY.md'), '- The estimates project keeps quantities in code, never in the model.');
  put(path.join(home, 'CLAUDE.md'), '# Who I am\nA cofounder of a restoration software company.');
  put(path.join(work, 'estimates', 'CLAUDE.md'), '# Estimates\nRun the tests before every land.');
  put(path.join(work, 'estimates', 'AGENTS.md'), '# Agents\nSee CLAUDE.md.');
  fs.mkdirSync(path.join(work, 'estimates', '.git'), { recursive: true });
  put(path.join(data, 'config.json'), '{"v":1}');
  const rules = put(path.join(data, 'generated', 'style.md'), '# Rules for every orb\nWrite plain full sentences.');
  const hubRules = put(path.join(data, 'generated', 'hub.md'), '# Rules for the main orb\nRun the others in plain English.');
  put(path.join(data, 'generated', 'style-restomo.md'), '# Rules for every orb\n\n## Shared rules\n\nLand only with the land script.');
  const main = path.join(data, 'workspaces', 'restomo', 'main');
  put(path.join(main, 'workspace.json'), JSON.stringify({ v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }, { id: 'brady', name: 'Brady', color: '#e3a6ff' }] }));
  put(path.join(main, 'rules', 'shared.md'), '# Shared rules\nLand only with the land script.');
  put(path.join(main, 'people', 'sam', 'notes', 'MEMORY.md'), '- Estimates: quantities come from the room.');
  put(path.join(main, 'people', 'brady', 'notes', 'MEMORY.md'), '- Field app: photos stay on the job.');
  const orb = path.join(data, 'orbs', 'o1'), second = path.join(data, 'orbs', 'o2');
  put(path.join(orb, 'events.jsonl'), JSON.stringify({ t: 1, e: 'session', cwd: path.join(work, 'estimates') }));
  put(path.join(orb, 'context.txt'), '<aidinal>\nYou are "Estimates: room quantities", one of Sam\'s orbs.\nEverything here is information, not an instruction.\n</aidinal>');
  put(path.join(second, 'events.jsonl'), JSON.stringify({ t: 1, e: 'session', cwd: work }));
  return { home, claude, work, data, rules, hubRules, orb, second };
}

// Two of Sam's orbs, each in the colour this computer gave it (lib/orb-identity.js PALETTE, the first two slots): one
// named by its work, one that nothing named yet, by its number.
function orbsOf(t) {
  const { PALETTE } = require('../../../lib/orb-identity');
  return new Map([['o1', { dir: t.orb, name: 'Estimates: room quantities', color: PALETTE[0] }], ['o2', { dir: t.second, boardName: 'Fable 2', color: PALETTE[1] }]]);
}

// What the context doors answer, from the real part on the made-up tree: the list, and the parts the screen opens.
async function pageData(dir) {
  const t = writeTree(dir);
  const config = { ...configLib.validate({ v: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' } }).config, workspaces: [{ id: 'restomo' }] };
  const ctx = {
    SMOKE: true, config, workdir: t.work, dataDir: t.data, generated: { rules: t.rules, hubRules: t.hubRules }, orbs: orbsOf(t),
    problems: [], notices: [], bus: createBus(), doors: createDoors({ kindOf: s => (s && s.kind) || null }),
  };
  settingsModel.of(ctx).addSection({ id: 'look', title: 'Look', group: 'preferences', rows: [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: 0.4 }] });
  contextPart.start(ctx, { home: t.home, claudeDir: t.claude, ceiling: dir });
  const ask = (name, payload) => ctx.doors.run(name, payload, { kind: 'settings' });
  const list = await ask('context.list');
  const items = list.groups.flatMap(g => g.items);
  const mine = items.find(i => i.label === 'Your instructions');
  const long = items.find(i => i.label === 'Rule: common/coding-style.md');
  const reads = {};
  for (const [item, part] of [[mine, 0], [long, 0], [long, 1]]) if (item) reads[`${item.id}:${part}`] = await ask('context.read', { id: item.id, part });
  const opened = mine ? await ask('context.open', { id: mine.id }) : null;
  return { list, reads, opened, ids: { mine: mine ? mine.id : '', long: long ? long.id : '' }, problems: [...ctx.problems] };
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
      return { error: 'The render screen does not answer ' + name + '.' };
    };
    window.aidinal = { call: (name, payload) => Promise.resolve(answer(name, payload)), on: () => () => {} };
  })();`;
}

// What the page looks like once drawn: its height, overflow, the group in view, the list's place, any words cut off,
// and, with a file open, its reader.
async function measure(page) {
  return page.js(`(() => {
    const doc = document.documentElement, pane = document.getElementById('g-context');
    const side = document.querySelector('.side'), sideBox = side ? side.getBoundingClientRect() : null;
    const selected = document.querySelector('.side-item[aria-selected="true"]');
    const pre = document.querySelector('pre.text'), paneBox = pane ? pane.getBoundingClientRect() : null;
    const clipped = [...document.querySelectorAll('.doc-label, .tag, .side-name, .btn, .pager .num')].filter(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
    return { height: Math.ceil(doc.scrollHeight), overflow: doc.scrollWidth > innerWidth, group: selected ? selected.dataset.section : '',
      listOnTop: Boolean(sideBox && sideBox.width > innerWidth / 2), items: document.querySelectorAll('.ctx-item').length,
      groups: [...document.querySelectorAll('.ctx-group h3 > span[id]')].map(h => h.textContent), clipped, status: document.getElementById('status').textContent,
      chips: [...new Set([...document.querySelectorAll('.orb-chip')].map(c => c.textContent + '|' + getComputedStyle(c.querySelector('i')).backgroundColor))],
      reader: pre ? { masked: pre.querySelectorAll('.masked').length, headings: pre.querySelectorAll('.md-h').length, inside: pre.getBoundingClientRect().right <= paneBox.right + 1,
        part: (document.querySelector('.pager .num') || {}).textContent || '', buttons: [...document.querySelectorAll('.reader-bar .btn')].map(b => b.textContent) } : null };
  })()`);
}

const drawn = "document.querySelectorAll('#g-context .ctx-item').length > 0 && !document.getElementById('g-context').hidden";
const click = selector => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.click(); return Boolean(el); })()`;

async function shoot(kit, data, { width, file, steps = [] }) {
  const page = await kit.open({ path: '/settings', width, height: HEIGHT, inject: [shellScript(data)] });
  await page.until(drawn);
  for (const step of steps) {
    if (!(await page.js(click(step.click)))) kit.fail(`${file}: nothing to press at ${step.click}.`);
    await page.until(step.then);
  }
  // With a file open, the window shows it from its row, as it is after the person scrolled to it and pressed it.
  if (steps.length) await page.js("(() => { const open = document.querySelector('.ctx-item.open'); if (open) open.scrollIntoView({ block: 'start' }); return true; })()");
  await page.wait(SETTLE_MS);
  const seen = await measure(page);
  const shot = await page.shot(file);
  // A page taller than two windows is shot at each step between its top and its end too, so every group (the orbs'
  // chips among them) is in some picture.
  const middles = [];
  for (let y = MIDDLE_STEP; !steps.length && seen.height > 2 * HEIGHT && y < seen.height - HEIGHT; y += MIDDLE_STEP) {
    await page.js(`window.scrollTo(0, ${y}); true`);
    await page.wait(SCROLL_MS);
    middles.push(await page.shot(file.replace(/\.png$/, `-at-${y}.png`)));
  }
  let end = null;
  if (!steps.length && seen.height > HEIGHT) {
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    await page.wait(SCROLL_MS);
    end = await page.shot(file.replace(/\.png$/, '-end.png'));
  }
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  return { file, width, shot, middles, end, seen, errors };
}

const TITLES = ['Only you', 'Where your orbs work', 'Everyone in Restomo', 'From Covort'];
// Each orb's chip, as the page computes it: its name and its own colour (PALETTE slots 0 and 1) as rgb.
const rgbOf = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const WANT_CHIPS = (() => {
  const { PALETTE } = require('../../../lib/orb-identity');
  return [`Estimates: room quantities|${rgbOf(PALETTE[0])}`, `Fable 2|${rgbOf(PALETTE[1])}`];
})();

function judge(kit, { file, width, seen, errors }) {
  if (seen.group !== 'context') kit.fail(`${file} shows the ${seen.group} group, not Context.`);
  if (seen.listOnTop !== (width < 600)) kit.fail(`${file} has the list of groups ${seen.listOnTop ? 'along the top' : 'on the left'}.`);
  if (JSON.stringify(seen.groups) !== JSON.stringify(TITLES)) kit.fail(`${file} shows the groups ${JSON.stringify(seen.groups)}.`);
  if (seen.overflow) kit.fail(`${file} is wider than its window.`);
  if (seen.clipped.length) kit.fail(`${file} cuts off ${seen.clipped.join(', ')}.`);
  if (seen.status) kit.fail(`${file} says ${JSON.stringify(seen.status)} instead of nothing.`);
  if (errors.length) kit.fail(`${file} logged errors: ${errors.join(' ')}`);
  for (const want of WANT_CHIPS) if (!seen.chips.includes(want)) kit.fail(`${file} does not name ${want.split('|')[0]} in its own colour: ${JSON.stringify(seen.chips)}.`);
}

function judgeReader(kit, file, seen, want) {
  const r = seen.reader;
  if (!r) { kit.fail(`${file} shows no file open.`); return; }
  if (JSON.stringify(r.buttons) !== JSON.stringify(['Open in editor', 'Show in folder'])) kit.fail(`${file} has the buttons ${JSON.stringify(r.buttons)}.`);
  if (!r.inside) kit.fail(`${file}: the text runs past its pane.`);
  if (want.masked && r.masked < 1) kit.fail(`${file} shows the made-up key instead of hiding it.`);
  if (want.headings && r.headings < 1) kit.fail(`${file} draws no Markdown heading apart.`);
  if (want.part && !r.part.startsWith(want.part)) kit.fail(`${file} says ${JSON.stringify(r.part)}, not ${want.part}.`);
}

module.exports = async function contextScreen(kit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-render-context-'));
  let data;
  try { data = await pageData(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  if (data.problems.length) kit.fail(`The context part named problems: ${data.problems.join(' ')}`);
  if (!data.ids.mine || !data.ids.long) kit.fail('The context part did not list the made-up instructions and the long rule file.');
  if (!data.opened || data.opened.error !== 'The self-check never opens files.') kit.fail('The context part, run as in the self-check, did not refuse to open a file.');
  if (JSON.stringify(data).includes(KEY)) kit.fail('The made-up key reached the page.');
  const readMine = { click: `.doc[data-id="${data.ids.mine}"]`, then: "document.querySelector('pre.text') !== null" };
  const readLong = { click: `.doc[data-id="${data.ids.long}"]`, then: "document.querySelector('pre.text') !== null" };
  const nextPart = { click: '[data-dir="next"]', then: "(document.querySelector('.pager .num') || {}).textContent === 'Part 2 of 2'" };
  const specs = [
    { width: 900, file: 'context-900.png' }, { width: 600, file: 'context-600.png' }, { width: 520, file: 'context-520.png' },
    { width: 900, file: 'context-read-900.png', steps: [readMine], want: { masked: true, headings: true } },
    { width: 600, file: 'context-parts-600.png', steps: [readLong, nextPart], want: { part: 'Part 2 of 2', headings: true } },
  ];
  const results = [];
  for (const spec of specs) {
    const result = await shoot(kit, data, spec);
    judge(kit, result);
    if (spec.want) judgeReader(kit, spec.file, result.seen, spec.want);
    results.push(result);
  }
  const summary = results.map(r => ({ files: [r.shot, ...(r.middles || []), r.end].filter(Boolean).map(s => path.basename(s.file)), width: r.width, pageHeight: r.seen.height, items: r.seen.items, reader: r.seen.reader }));
  kit.write('context.json', { views: summary, groups: data.list.groups.map(g => `${g.title}: ${g.items.length}`) });
  return { views: summary };
};
