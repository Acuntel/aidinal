'use strict';
// The orb face's pieces outside lib/: web/plain.js and web/satellites.js draw the Plain face and the satellite drops'
// buttons from data alone (pure render functions, run here under Node), parts/35-views.js gives orb pages their doors
// (links, the view, the meter, the room for the drops) and the /vendor entry for @xterm/addon-web-links, and orb.html is
// wired to them: it opens Plain by default, starts Claude Code only when the person asks after it ended, and reads its
// keys from lib/orb-keys.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { fakeCtx } = require('../test-support/fake-ctx');
const configLib = require('../lib/config');
const { createDoors } = require('../lib/doors');
const place = require('../lib/place');
const P = require('../lib/plain-model');
const M = require('../lib/satellite-model');
const page = require('../web/plain.js');
const drops = require('../web/satellites.js');
const views = require('../parts/35-views.js');

const ROOT = path.join(__dirname, '..');
const ORB_HTML = fs.readFileSync(path.join(ROOT, 'orb.html'), 'utf8');
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir(name) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p14-${name}-`));
  temps.push(d);
  return d;
}

const working = (fields = {}) => P.view({ state: 'working', waiting: null, model: { name: 'Fable' }, doing: 'Wiring quantities to the room size',
  step: { n: 3, of: 7 }, done: ['Added the line item table.', 'Moved tax to the summary row.', 'Ran the tests.'], minutes: 12, ...fields }, null);

// ---------- web/plain.js ----------

test('web/plain.js draws the step, what it does and what it has done, with nothing a model wrote left unescaped', () => {
  const html = page.render({ view: working() });
  assert.match(html, /<span class="num">Step 3 of 7<\/span>/);
  assert.equal((html.match(/<i class="on"><\/i>/g) || []).length, 3, 'three of seven segments lit');
  assert.equal((html.match(/<i( class="on")?><\/i>/g) || []).length, 7);
  assert.match(html, /<h2 class="head">Wiring quantities to the room size<\/h2>/);
  assert.match(html, /<h3>Done so far<\/h3>/);
  assert.deepEqual([...html.matchAll(/<li>([^<]*)<\/li>/g)].map(m => m[1]), ['Added the line item table.', 'Moved tax to the summary row.', 'Ran the tests.']);
  assert.doesNotMatch(html, /class="said|data-act="restart"/, 'nothing waits and nothing ended');
  const odd = page.render({ view: { ...working(), heading: '<img src=x onerror=alert(1)>', done: ['a & b "c" \'d\''] } });
  assert.doesNotMatch(odd, /<img/);
  assert.match(odd, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(odd, /a &amp; b &quot;c&quot; &#39;d&#39;/);
});

test('web/plain.js: a wait is a sentence in the needs colour, a picker lists its choices, and Restart shows once Claude Code ended', () => {
  const asked = P.view({ state: 'question', waiting: 'question', question: 'Which way should I go?', options: ['Keep it', 'Change it'], model: { name: 'Fable' } }, null);
  const html = page.render({ view: asked });
  assert.match(html, /<p class="said needs">Which way should I go\?<\/p>/);
  assert.match(html, /<ol class="opts"><li>Keep it<\/li><li>Change it<\/li><\/ol>/);
  assert.match(html, /<p class="hint">Choose an answer in the terminal\.<\/p>/);
  const failed = P.view({ state: 'failed', mainFailed: 'Claude Code stopped unexpectedly with exit code 3.', model: { name: 'Fable' } }, null);
  const ended = page.render({ view: failed, ended: true });
  assert.match(ended, /<p class="said needs">Claude Code stopped unexpectedly with exit code 3\.<\/p>/);
  assert.match(ended, /<button type="button" class="restart" data-act="restart"[^>]*>Restart Claude Code<\/button>/);
  assert.match(page.render({ view: working({ sats: { agents: { running: 3, done: 2 }, shells: { running: 0, done: 0 } } }) }), /<p class="count">3 running, 2 done<\/p>/);
});

test('web/plain.js keeps the newest done lines that fit, draws a long plan on 12 segments, and never throws', () => {
  const two = page.render({ view: working(), doneShown: 2 });
  assert.deepEqual([...two.matchAll(/<li>([^<]*)<\/li>/g)].map(m => m[1]), ['Moved tax to the summary row.', 'Ran the tests.']);
  assert.doesNotMatch(page.render({ view: working(), doneShown: 0 }), /Done so far/);
  const long = page.render({ view: working({ step: { n: 10, of: 20 } }) });
  assert.equal((long.match(/<i( class="on")?><\/i>/g) || []).length, page.BAR_MOST);
  assert.equal((long.match(/<i class="on"><\/i>/g) || []).length, 6);
  assert.doesNotMatch(page.render({ view: working({ step: null }) }), /class="plan"/, 'no plan, no step');
  for (const odd of [null, undefined, 'x', {}, { view: null }, { view: { done: 'x', options: 7, step: 'y' } }]) {
    assert.equal(typeof page.render(odd), 'string');
  }
});

// ---------- web/satellites.js ----------

const GEOMETRY = { glass: 116, base: { width: 230, height: 204 }, center: { x: 115, y: 87 }, area: { width: 1920, height: 1040 } };
const sat = (id, fields = {}) => ({ id, kind: 'agent', parent: '', state: 'running', say: 'Look through the code', model: '', startedAt: 1000, endedAt: 0, ...fields });

test('web/satellites.js gives every drop a button on top of it, named by its own sentence', () => {
  const sats = [sat('a1'), sat('w1', { kind: 'workflow', say: 'Review the change' }), sat('s1', { kind: 'shell', state: 'done', endedAt: 2000 })];
  const laid = M.layout(sats, GEOMETRY);
  const html = drops.render({ drops: laid.drops, views: Object.fromEntries(sats.map(s => [s.id, M.view(s, 5000)])), center: { x: 140, y: 100 } });
  const buttons = [...html.matchAll(/<button [^>]*><\/button>/g)].map(m => m[0]);
  assert.equal(buttons.length, 3);
  for (const d of laid.drops) {
    const b = buttons.find(x => x.includes(`data-sat="${d.id}"`));
    assert.ok(b, d.id);
    const n = name => Number(new RegExp(`${name}:(-?[\\d.]+)px`).exec(b)[1]);
    const slop = drops.SLOP;
    assert.ok(Math.abs(n('left') - (140 + d.x - d.r - slop)) < 0.06 && Math.abs(n('top') - (100 + d.y - d.r - slop)) < 0.06, b);
    assert.ok(Math.abs(n('width') - 2 * (d.r + slop)) < 0.06 && Math.abs(n('height') - 2 * (d.r + slop)) < 0.06, b);
    assert.match(b, new RegExp(`data-state="${d.state}"`));
  }
  const flow = buttons.find(x => x.includes('data-sat="w1"'));
  assert.match(flow, /aria-label="A workflow is running\. Review the change\."/);
  assert.match(flow, /title="A workflow is running\. Review the change\."/);
  const named = drops.render({ drops: laid.drops.filter(d => d.id === 'a1'), views: { a1: { label: 'An agent <b>is</b> running.' } }, center: { x: 0, y: 0 } });
  assert.match(named, /aria-label="An agent &lt;b&gt;is&lt;\/b&gt; running\."/);
  assert.equal(drops.render({ drops: [], views: {}, center: { x: 0, y: 0 } }), '');
  for (const odd of [null, undefined, {}, { drops: 'x' }, { drops: [{ id: '<x>', x: 'a' }] }]) assert.equal(typeof drops.render(odd), 'string');
  assert.doesNotMatch(drops.render({ drops: [{ id: '"><script>', x: 1, y: 1, r: 5, state: 'running' }], views: {}, center: { x: 0, y: 0 } }), /<script>/);
});

test('web/plain.js and web/satellites.js load in a page as window.AidinalPlainPage and window.AidinalSatellitesPage', () => {
  for (const [file, name] of [['plain.js', 'AidinalPlainPage'], ['satellites.js', 'AidinalSatellitesPage']]) {
    const src = fs.readFileSync(path.join(ROOT, 'web', file), 'utf8');
    assert.doesNotMatch(src, /\brequire\(/, `${file} needs nothing from Node`);
    assert.doesNotMatch(src, /\(\?<[=!]/);
    const win = {};
    win.window = win;
    vm.runInNewContext(src, win, { filename: file });
    assert.equal(typeof win[name].render, 'function', name);
  }
});

// ---------- parts/35-views.js ----------

const orbRec = (dir, fields = {}) => ({ key: 'fable#1', orbId: 'pcone_orb_1', id: 'fable', dir, mode: 'small', term: null, startedAt: 0, ...fields });

function startPart(t, deps = {}, overrides = {}) {
  const opened = [];
  const doors = createDoors({ kindOf: s => (s && typeof s.kind === 'string' ? s.kind : null), callerOf: s => ({ rec: (s && s.rec) || null }) });
  const placed = [];
  const ctx = fakeCtx({ doors, place: rec => { placed.push({ ...rec }); return {}; }, ...overrides });
  const use = { openExternal: url => { opened.push(url); return Promise.resolve(); }, ...deps };
  views.start(ctx, use);
  const call = (name, payload, kind = 'orb', rec = null) => ctx.doors.run(name, payload, { kind, rec });
  return { ctx, call, opened, placed };
}

test('the part serves @xterm/addon-web-links at /vendor and opens its doors, leaving sat.open to the viewer part', t => {
  const { ctx } = startPart(t);
  assert.deepEqual(ctx.http.vendors(), ['@xterm/addon-web-links']);
  const file = ctx.http.vendorFile('@xterm/addon-web-links');
  assert.equal(file, path.join(ROOT, 'node_modules', '@xterm', 'addon-web-links', 'lib', 'addon-web-links.js'));
  assert.ok(fs.existsSync(file), 'the addon is installed');
  assert.match(fs.readFileSync(file, 'utf8'), /WebLinksAddon/);
  assert.deepEqual(ctx.doors.names(), ['link.open', 'views.meter', 'views.pad', 'views.set', 'views.state']);
  assert.ok(!ctx.doors.has('sat.open'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies['@xterm/addon-web-links'], '^0.12.0');
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.equal(lock.packages['node_modules/@xterm/addon-web-links'].version, '0.12.0');
});

test('link.open opens web links from an orb, the main orb and a viewer, and from no other window', async t => {
  const { call, opened } = startPart(t);
  for (const kind of ['orb', 'hub', 'viewer']) assert.deepEqual(await call('link.open', { uri: 'https://example.com/a b' }, kind), { ok: true, kind: 'web' });
  assert.deepEqual(opened, Array(3).fill('https://example.com/a%20b'));
  assert.equal((await call('link.open', { uri: 'https://example.com/' }, 'settings')).error, 'The link.open door is not open to this window.');
  for (const payload of [undefined, null, {}, { uri: 7 }, { uri: 'javascript:alert(1)' }, { uri: 'ms-settings:privacy' }]) {
    const r = await call('link.open', payload);
    assert.equal(typeof r.error, 'string', JSON.stringify(payload));
    assert.ok(P.sentence(r.error, '') === r.error, r.error);
  }
  assert.equal(opened.length, 3, 'nothing else was opened');
});

test('link.open opens a file that is there and shows a page, and says why it opens nothing else', async t => {
  const dir = tempDir('links');
  const html = path.join(dir, 'mock page.html'), bat = path.join(dir, 'run.bat'), sh = path.join(dir, 'deploy.sh'), py = path.join(dir, 'clean.pyw');
  fs.writeFileSync(html, '<p>A mock.</p>');
  for (const script of [bat, sh, py]) fs.writeFileSync(script, 'echo hi');
  const { call, opened } = startPart(t);
  const ref = file => new URL(`file:///${file.replace(/\\/g, '/')}`).href;
  assert.deepEqual(await call('link.open', { uri: ref(html) }), { ok: true, kind: 'file' });
  assert.deepEqual(opened, [ref(html)]);
  for (const script of [bat, sh, py]) assert.equal((await call('link.open', { uri: ref(script) })).error, P.WHY.type, script);
  assert.match((await call('link.open', { uri: ref(path.join(dir, 'gone.html')) })).error, /not there/);
  assert.match((await call('link.open', { uri: new URL(`file:///${dir.replace(/\\/g, '/')}/`).href })).error, /./, 'a folder is not a file');
  assert.equal(opened.length, 1);
});

test('the part tells an orb page of each start of Claude Code it sees output from, a restart by the shell included', t => {
  const dir = tempDir('starts');
  const { ctx } = startPart(t);
  const sent = () => ctx.called('send').filter(a => a[1] === 'views.started');
  const rec = orbRec(dir, { term: {}, startedAt: 5000 });
  // Only real Claude Code output comes on the bus (main.js termData); the shell's own lines to a page never do.
  ctx.bus.emit('term-data', rec, 'Claude Code 2.1');
  ctx.bus.emit('term-data', rec, '> ');
  assert.deepEqual(sent(), [[rec, 'views.started', { startedAt: 5000 }]], 'once for each start');
  // A quiet restart (an account switch): main.js startTerm gives the same orb a new start, and the page hears no exit.
  Object.assign(rec, { term: {}, startedAt: 9000 });
  ctx.bus.emit('term-data', rec, 'Claude Code 2.1');
  assert.deepEqual(sent().slice(1), [[rec, 'views.started', { startedAt: 9000 }]]);
  ctx.bus.emit('term-data', rec, 'more');
  assert.equal(sent().length, 2);
  const other = orbRec(dir, { key: 'fable#2', term: {}, startedAt: 5000 });
  ctx.bus.emit('term-data', other, 'x');
  assert.deepEqual(sent()[2], [other, 'views.started', { startedAt: 5000 }], 'each orb has its own starts');
  for (const odd of [orbRec(dir, { startedAt: 0 }), orbRec(dir, { startedAt: -4 }), orbRec(dir, { startedAt: 'soon' }), null, 'fable#1']) ctx.bus.emit('term-data', odd, 'x');
  assert.equal(sent().length, 3, 'nothing without a start');
  assert.deepEqual(ctx.problems, []);
});

test('link.open says so in a sentence when the browser cannot be reached', async t => {
  const { call } = startPart(t, { openExternal: () => Promise.reject(new Error('no handler')) });
  const r = await call('link.open', { uri: 'https://example.com/' });
  assert.equal(r.error, 'Covort could not open that link (no handler).');
});

test('views.state tells an orb page its view, whether Claude Code runs, the room it has, and where the link addon is', async t => {
  const dir = tempDir('state');
  const { call } = startPart(t);
  const rec = orbRec(dir, { view: 'terminal', term: {}, startedAt: 4242, viewsPad: 12 });
  const st = await call('views.state', undefined, 'orb', rec);
  assert.deepEqual(st, {
    key: 'fable#1', orbId: 'pcone_orb_1', view: 'terminal', running: true, startedAt: 4242, pad: 12, links: '/vendor/@xterm/addon-web-links',
    small: { width: place.SMALL.w, height: place.SMALL.h }, open: { trim: 22, pad: place.PAD, label: place.LABEL }, color: '', number: 0,
  });
  const own = await call('views.state', undefined, 'orb', orbRec(dir, { color: '#7CC61D', number: 2 }));
  assert.deepEqual([own.color, own.number], ['#7cc61d', 2], 'the page is given its orb\'s own glass colour and number');
  assert.deepEqual((await call('views.state', undefined, 'orb', orbRec(dir))).view, 'plain', 'Plain is the default');
  const termFirst = startPart(t, {}, { config: configLib.validate({ look: { view: 'terminal' } }).config });
  assert.equal((await termFirst.call('views.state', undefined, 'orb', orbRec(dir))).view, 'terminal', 'a new orb opens on the view the settings give');
  assert.equal((await termFirst.call('views.state', undefined, 'orb', orbRec(dir, { view: 'plain' }))).view, 'plain', 'an orb keeps its own view');
  assert.equal((await call('views.state', undefined, 'orb', null)).error, 'This door answers only an orb\'s own window.');
  assert.equal((await call('views.state', undefined, 'hub', rec)).error, 'The views.state door is not open to this window.');
});

test('views.meter gives the tokens from meter.json, never its money or limits', async t => {
  const dir = tempDir('meter');
  const { call } = startPart(t);
  const rec = orbRec(dir);
  assert.deepEqual(await call('views.meter', undefined, 'orb', rec), { meter: null }, 'no file, no meter');
  fs.writeFileSync(path.join(dir, 'meter.json'), JSON.stringify({ v: 1, at: 5, model: 'Fable', modelId: 'claude-fable-5-2', tokens: { in: 48000, out: 210 }, costUsd: 3.2,
    limits: { five_hour: { used_percentage: 40, resets_at: 1 } } }));
  assert.deepEqual(await call('views.meter', undefined, 'orb', rec), { meter: { v: 1, at: 5, model: 'Fable', tokens: { in: 48000, out: 210 } } });
  assert.equal(P.view({ state: 'working', minutes: 12 }, (await call('views.meter', undefined, 'orb', rec)).meter).meter, '48,210 tokens · 12 minutes');
  for (const bad of ['not json', JSON.stringify({ v: 2, tokens: { in: 1, out: 1 } }), JSON.stringify({ v: 1, tokens: { in: -1, out: 1 } }), '[]']) {
    fs.writeFileSync(path.join(dir, 'meter.json'), bad);
    assert.deepEqual(await call('views.meter', undefined, 'orb', rec), { meter: null }, bad);
  }
});

test('views.set keeps the view an orb shows, and views.pad gives its window room for the drops, small or open', async t => {
  const dir = tempDir('pad');
  const { call, placed } = startPart(t);
  const rec = orbRec(dir);
  assert.deepEqual(await call('views.set', { view: 'terminal' }, 'orb', rec), { ok: true, view: 'terminal' });
  assert.equal(rec.view, 'terminal');
  assert.equal((await call('views.set', { view: 'cards' }, 'orb', rec)).error, 'The views.set door needs a view: plain or terminal.');
  assert.deepEqual(await call('views.pad', { pad: 13 }, 'orb', rec), { pad: 13 });
  assert.deepEqual([rec.small, rec.pad, rec.viewsPad], [{ w: place.SMALL.w + 26, h: place.SMALL.h + 26 }, place.PAD + 26, 13]);
  assert.equal(placed.length, 1, 'the window was placed again');
  assert.deepEqual(place.bounds({ ...rec, cx: 500, cy: 400 }, { x: 0, y: 0, width: 1920, height: 1040 }), { x: 372, y: 285, width: 256, height: 230 });
  assert.deepEqual(place.bounds({ ...rec, mode: 'open', size: 540, cx: 500, cy: 400 }, { x: 0, y: 0, width: 1920, height: 1040 }),
    { x: 500 - (540 + 74) / 2, y: Math.round(400 - (540 + 74 + 30) / 2), width: 614, height: 644 });
  assert.deepEqual(await call('views.pad', { pad: 13 }, 'orb', rec), { pad: 13 });
  assert.equal(placed.length, 1, 'the same room again moves nothing');
  assert.deepEqual(await call('views.pad', { pad: 0 }, 'orb', rec), { pad: 0 });
  assert.deepEqual([rec.small, rec.pad, rec.viewsPad], [undefined, place.PAD, 0]);
  assert.deepEqual(await call('views.pad', { pad: 1e6 }, 'orb', rec), { pad: views.PAD_MOST });
  for (const payload of [{ pad: -2 }, { pad: 'wide' }, {}, null]) assert.equal((await call('views.pad', payload, 'orb', rec)).error, 'The views.pad door needs the room around the orb in whole pixels.', JSON.stringify(payload));
});

test('/api/state?orb=<key> carries the orb\'s meter, its status without the local part, and its view', t => {
  const dir = tempDir('extras');
  const { ctx } = startPart(t);
  assert.equal(ctx.seams.extendState.length, 1);
  const extra = ctx.seams.extendState[0];
  const rec = orbRec(dir, { view: 'terminal' });
  assert.deepEqual(extra(rec), { meter: null, status: null, view: 'terminal' });
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ v: 2, state: 'working', doing: 'Reading', at: 9, local: { turnAt: 1 } }));
  fs.writeFileSync(path.join(dir, 'meter.json'), JSON.stringify({ v: 1, at: 2, model: 'Fable', tokens: { in: 1, out: 2 } }));
  assert.deepEqual(extra(rec), { meter: { v: 1, at: 2, model: 'Fable', tokens: { in: 1, out: 2 } }, status: { v: 2, state: 'working', doing: 'Reading', at: 9 }, view: 'terminal' });
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ v: 1, state: 'working' }));
  assert.equal(extra(rec).status, null, 'only the status this version writes');
  assert.deepEqual(extra(null), {});
});

// ---------- orb.html ----------

test('orb.html loads the face\'s modules and keeps xterm\'s links to the link door', () => {
  for (const src of ['/x/copy.js', '/x/plain-model.js', '/x/satellite-model.js', '/x/orb-keys.js', '/x/voice-level.js', '/x/voice-meter.js','/web/plain.js', '/web/satellites.js']) {
    assert.ok(ORB_HTML.includes(`<script src="${src}"></script>`), src);
  }
  assert.match(ORB_HTML, /linkHandler:\s*\{[^}]*allowNonHttpProtocols:\s*true/);
  assert.match(ORB_HTML, /call\('link\.open'/);
  assert.match(ORB_HTML, /WebLinksAddon/);
  assert.doesNotMatch(ORB_HTML, /<script src="\/vendor\//, 'the addon loads only when the shell serves it');
});

test('orb.html starts Claude Code on open only the first time, and again only when the person asks', () => {
  const openFn = /async function openOrb\([^)]*\)\s*\{([\s\S]*?)\n\}/.exec(ORB_HTML);
  assert.ok(openFn, 'openOrb is there');
  assert.match(openFn[1], /startsOnOpen\(/);
  assert.doesNotMatch(openFn[1].replace(/if \([^)]*startsOnOpen\([^)]*\)[^)]*\)\s*begin\(\)/, ''), /\bbegin\(\)/, 'begin is called only behind startsOnOpen');
  assert.match(ORB_HTML, /data-act="restart"|act === 'restart'/, 'a Restart action');
  assert.match(ORB_HTML, /key === 'Enter'[^\n]*!started[^\n]*begin\(true\)/, 'Enter in the terminal starts it again');
  assert.doesNotMatch(ORB_HTML, /lastData > 10000/, 'the ten-second idle guess is gone');
  assert.doesNotMatch(ORB_HTML, /api\('usage'\)/, 'the usage poll is gone');
});

test('orb.html learns a start only from the shell: lines in its terminal never count as one', () => {
  const onData = /shell\.onTermData\(([^\n]*)\);/.exec(ORB_HTML);
  assert.ok(onData, 'the page writes what the terminal gets');
  assert.doesNotMatch(onData[1], /\b(?:started|ended|startedAt)\s*=/, 'output alone never makes a start');
  assert.match(ORB_HTML, /\.on\('views\.started',/, 'the shell names each start, its own restarts included');
});

test('orb.html pastes into the terminal only words without the controls that would act as keys inside a paste', () => {
  const pastes = ORB_HTML.match(/term\.paste\([^;]*\);/g) || [];
  assert.ok(pastes.length >= 3, `the box, the paste menu and Ctrl+V each paste: ${pastes.join(' ')}`);
  for (const p of pastes) assert.match(p, /^term\.paste\((?:s\.paste\)|P\.pasteText\()/, p);
  assert.match(ORB_HTML, /pasteIntoTerm\(e, text\)/, 'Ctrl+V in the terminal goes through the same paste, not xterm\'s own');
});

test('orb.html keeps the keys held down by where they are, so a key let go under another name is still let go', () => {
  assert.doesNotMatch(ORB_HTML, /down\.(?:add|delete)\(e\.key\)/, 'e.key changes with Shift and with an input method');
  assert.match(ORB_HTML, /down\.add\(heldKey\(e\)\)/);
  assert.match(ORB_HTML, /down\.delete\(heldKey\(e\)\)/);
  assert.match(ORB_HTML, /const heldKey = e => e\.code \|\| e\.key/);
});

test('orb.html takes its keys from lib/orb-keys.js and the shortcuts door, and never names the talk key itself', () => {
  assert.match(ORB_HTML, /AidinalOrbKeys\.decide\(/);
  assert.match(ORB_HTML, /call\('shortcuts\.get'\)/);
  assert.doesNotMatch(ORB_HTML, /Hold Alt|of Alt\b|'Alt'|"Alt"/);
  assert.match(ORB_HTML, /on\('look'/, 'the look applies at once');
  assert.match(ORB_HTML, /on\('status'/, 'the face is built from the status part\'s event');
});
