'use strict';
// An orb's helpers on the remote (web/phone-helpers.js, window.AidinalPhoneHelpers): the list in the helpers sheet (kind,
// what it does, running or done, minutes, Stop with its own words before it is pressed), a helper's newest output read
// only, Stop's answers with what else can be stopped, the whole orb's confirm and Resume. html is pure and escapes every
// word; act answers the sheet's presses through the helper routes (lib/remote-helper-routes.js) on a made-up page.
const test = require('node:test');
const assert = require('node:assert/strict');
const page = require('../web/phone-helpers.js');

const GLASS = '#e2620e';
const state = Object.freeze({ person: { id: 'sam' }, orbs: [{ id: 'o1', own: true, owner: 'sam', name: 'Estimates: room quantities', glass: GLASS, model: { id: 'fable', name: 'Fable' },
  sats: { agents: { running: 2, done: 1 }, shells: { running: 1, done: 0 } } }] });
const ASK_ORB = 'Stop asks the orb to end this background task and leave the rest running.';

function item(over = {}) {
  return { id: 'toolu_bg1', kind: 'shell', kindWord: 'shell', parent: '', state: 'running', running: true, minutes: 3, model: '', label: 'A shell is running. Run the build.',
    doing: 'Run the build.', step: '', terminal: 'live', stop: { how: 'ask-orb', say: ASK_ORB, offer: [] }, ...over };
}

const VIEW = Object.freeze({ v: 1, more: 0, items: [
  item({ id: 'wf1', kind: 'workflow', kindWord: 'workflow', doing: 'Restomo update.', step: 'Step 12 of 30', terminal: 'none', minutes: 7 }),
  item({ id: 'toolu_a2', kind: 'agent', kindWord: 'agent', parent: 'wf1', doing: 'Read the room sizes.', terminal: 'transcript', minutes: 2,
    stop: { how: 'cannot', say: 'This agent is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.', offer: [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb' }] } }),
  item(),
  item({ id: 'toolu_done', kind: 'agent', kindWord: 'agent', state: 'done', running: false, doing: 'Check the tax table.', terminal: 'transcript', minutes: 4,
    stop: { how: 'cannot', say: 'This agent has already finished.', offer: [] } }),
] });

const uiWith = (hp = null, extra = {}) => ({ state, sheet: { kind: 'helpers', id: 'o1', title: 'Helpers' }, rm: { helpers: VIEW, ...(hp ? { hp: { key: 'o1', ...hp } } : {}) }, ...extra });

// A made-up page (web/phone.js pageOf): its ui changes only through setUi, and every look and post is recorded.
function fakePage(answers = {}, ui = uiWith()) {
  const got = [], posted = [], timers = [];
  const p = {
    ui, got, posted, timers, opened: [], doc: { hidden: false, querySelector: () => null },
    win: { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].fn = null; } },
    setUi(patch) { p.ui = { ...p.ui, ...patch }; },
    get: async url => { got.push(url); return answers[`GET ${url}`] || { status: 200, json: {} }; },
    post: async (url, body) => { posted.push({ url, body }); return answers[`POST ${url}`] || { status: 200, json: { ok: true } }; },
    sending: run => run(), openSheet(sheet, opener) { p.opened.push({ sheet, opener }); }, closeSheet() {}, load: async () => undefined,
  };
  return p;
}

const el = (act, data = {}) => ({ dataset: { act, ...data }, disabled: false });

// ---------- the list ----------

test('the list shows each helper\'s kind, what it does, running or done, its minutes and its step, with the orb it belongs to', () => {
  const out = page.html(VIEW, uiWith());
  assert.match(out, /Estimates: room quantities/);
  assert.match(out, /<span class="num">3<\/span> running/);
  assert.match(out, /<span class="num">1<\/span> done/);
  for (const words of ['Workflow', 'Agent', 'Shell', 'Restomo update.', 'Read the room sizes.', 'Run the build.', 'Check the tax table.', 'Step 12 of 30']) assert.ok(out.includes(words), words);
  assert.match(out, /<span class="hp-min num">7 min<\/span>/);
  assert.equal((out.match(/class="hp-state is-running"/g) || []).length, 3);
  assert.equal((out.match(/class="hp-state is-done"/g) || []).length, 1);
  assert.ok(out.indexOf('Restomo update.') < out.indexOf('Read the room sizes.') && out.indexOf('Read the room sizes.') < out.indexOf('Run the build.'), 'the computer\'s order is kept');
  assert.match(out, /class="hp-item is-child[^"]*"[^>]*data-sat="toolu_a2"/, 'a workflow\'s agent sits under it');
  assert.match(out, new RegExp(`--c:${GLASS}`), 'its drops wear the orb\'s own glass');
});

test('Stop shows only on a helper that runs, with its own words under it before it is pressed; a finished one offers its output', () => {
  const out = page.html(VIEW, uiWith());
  assert.equal((out.match(/data-act="rm-hp-stop"/g) || []).length, 3);
  assert.doesNotMatch(out, /data-act="rm-hp-stop" data-sat="toolu_done"/);
  assert.ok(out.includes(ASK_ORB));
  assert.ok(out.includes('This agent is part of a workflow and cannot be stopped alone.'));
  assert.doesNotMatch(out, /This agent has already finished/, 'a finished helper says nothing about Stop');
  assert.match(out, /data-act="rm-hp-open" data-sat="toolu_done"[^>]*>Transcript</);
  assert.match(out, /data-act="rm-hp-open" data-sat="toolu_bg1"[^>]*>Output</);
  assert.doesNotMatch(out, /data-act="rm-hp-open" data-sat="wf1"/, 'a workflow has no output of its own');
});

test('every word is escaped, and nothing a helper wrote becomes a link or markup', () => {
  const evil = item({ id: 'toolu_x', doing: '<img src=x onerror=alert(1)> "quoted" & \'single\'', step: '<b>Step</b>', stop: { how: 'ask-orb', say: '<script>x()</script>', offer: [] } });
  const out = page.html({ v: 1, items: [evil], more: 0 }, uiWith());
  assert.doesNotMatch(out, /<img|<script|<b>/);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt; &quot;quoted&quot; &amp; &#39;single&#39;/);
  const named = page.html({ v: 1, items: [item({ id: 'a"b' })], more: 0 }, uiWith());
  assert.doesNotMatch(named, /data-sat="a"b"/, 'an id that is not one Covort gives draws no control');
});

test('an orb with no helpers says so, and helpers past the first 80 are counted', () => {
  assert.match(page.html({ v: 1, items: [], more: 0 }, uiWith()), /This orb has no helpers right now\. The agents and shells it starts show here\./);
  assert.match(page.html({ ...VIEW, more: 15 }, uiWith()), /<span class="num">15<\/span> more show on the computer\./);
  assert.match(page.html(null, uiWith()), /no helpers right now/);
});

// ---------- the output ----------

test('a helper\'s output opens read only: its newest lines in their colours as plain text, a way back, and Stop while it runs', () => {
  const text = 'ok \u001b[31mred\u001b[0m \u001b[1;32mbold green\u001b[0m\n<a href="javascript:alert(1)">x</a> [link](https://example.com)\nhalf\rwhole\n';
  const out = page.html(VIEW, uiWith({ open: 'toolu_bg1', log: { id: 'toolu_bg1', kind: 'live', live: true, cut: true, text, say: '' } }));
  assert.match(out, /data-act="rm-hp-back"/);
  assert.match(out, /<pre class="hp-term"/);
  assert.match(out, /<span class="hp-c1">red<\/span>/);
  assert.match(out, /<span class="hp-c2 hp-b">bold green<\/span>/);
  assert.match(out, /&lt;a href=&quot;javascript:alert\(1\)&quot;&gt;x&lt;\/a&gt; \[link\]\(https:\/\/example\.com\)/);
  assert.doesNotMatch(out, /<a /, 'no link in it is live');
  assert.match(out, /\nwhole\n/, 'a line a carriage return wrote over shows as it ended');
  assert.doesNotMatch(out, /half/);
  assert.match(out, /The newest part shows here/);
  assert.match(out, /data-act="rm-hp-stop" data-sat="toolu_bg1"/);
  assert.doesNotMatch(out, /Read the room sizes/, 'the list steps aside while one helper\'s output shows');
});

test('the output view says when there is nothing to show yet, and while it loads', () => {
  assert.match(page.html(VIEW, uiWith({ open: 'toolu_bg1', log: { id: 'toolu_bg1', kind: 'after', live: false, text: '', say: 'The output shows here when the command finishes.' } })),
    /The output shows here when the command finishes\./);
  assert.match(page.html(VIEW, uiWith({ open: 'toolu_bg1' })), /Asking your computer\./);
  assert.match(page.html(VIEW, uiWith({ open: 'toolu_bg1', logError: 'That helper is no longer on the map.' })), /That helper is no longer on the map\./);
});

test('termHtml keeps only colours it knows and drops every other control', () => {
  assert.equal(page.termHtml('a\u001b[38;5;200mb\u001b[0m\u0007c\u0000'), 'abc', 'a colour it does not know is left plain');
  assert.equal(page.termHtml('\u001b[38;2;1;2;3;31mx'), '<span class="hp-c1">x</span>', 'what follows a colour it skips is still read');
  assert.equal(page.termHtml('\u001b[1mbold\u001b[mplain\u001b[0;90mgrey'), '<span class="hp-b">bold</span>plain<span class="hp-c8">grey</span>');
  assert.equal(page.termHtml('\u001b[2Jx\u001b]8;;https://example.com\u0007y'), 'xy', 'cursor moves and links are dropped');
  assert.equal(page.termHtml('\u001b[91mx\u001b[39my'), '<span class="hp-c9">x</span>y');
  assert.equal(page.termHtml('\u001b[2mdim\u001b[22m'), '<span class="hp-d">dim</span>');
  assert.equal(page.termHtml(null), '');
});

// ---------- Stop and its answers ----------

test('Stop posts to that helper\'s route and says what happened under it', async () => {
  const p = fakePage({ 'POST /api/phone/orb/o1/helpers/toolu_bg1/stop': { status: 200, json: { ok: true, how: 'ask-orb', did: 'queued', said: 'The orb was asked to stop it.' } },
    'GET /api/phone/orb/o1/helpers': { status: 200, json: VIEW } });
  await page.run(p, el('rm-hp-stop', { sat: 'toolu_bg1' }));
  assert.deepEqual(p.posted, [{ url: '/api/phone/orb/o1/helpers/toolu_bg1/stop', body: {} }]);
  assert.deepEqual(p.got, ['/api/phone/orb/o1/helpers'], 'the list is asked again after');
  assert.match(page.html(p.ui.rm.helpers, p.ui), /The orb was asked to stop it\./);
});

test('a Stop that cannot go now says why and offers what can be stopped instead, and Keep it running puts it away', async () => {
  const why = 'This agent is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.';
  const p = fakePage({ 'POST /api/phone/orb/o1/helpers/toolu_a2/stop': { status: 409, json: { ok: false, how: 'cannot', why, offer: [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb' }] } },
    'POST /api/phone/orb/o1/helpers/wf1/stop': { status: 200, json: { ok: true, how: 'ask-orb', said: 'The orb was asked to stop it.' } } });
  await page.run(p, el('rm-hp-stop', { sat: 'toolu_a2' }));
  const out = page.html(VIEW, p.ui);
  assert.ok(out.includes(why));
  assert.match(out, /data-act="rm-hp-offer" data-sat="toolu_a2" data-kind="workflow" data-id="wf1"[^>]*>Stop its workflow</);
  assert.match(out, /data-act="rm-hp-offer" data-sat="toolu_a2" data-kind="orb"[^>]*>Stop the whole orb</);
  assert.match(out, /data-act="rm-hp-keep"[^>]*>Keep it running<\/button><button[^>]*data-act="rm-hp-offer"/, 'as every confirm on the remote: the safe choice first');
  await page.run(p, el('rm-hp-offer', { sat: 'toolu_a2', kind: 'workflow', id: 'wf1' }));
  assert.deepEqual(p.posted.map(x => x.url), ['/api/phone/orb/o1/helpers/toolu_a2/stop', '/api/phone/orb/o1/helpers/wf1/stop']);
  await page.run(p, el('rm-hp-stop', { sat: 'toolu_a2' }));
  assert.match(page.html(VIEW, p.ui), /class="hp-answer"/);
  await page.run(p, el('rm-hp-keep', { sat: 'toolu_a2' }));
  assert.doesNotMatch(page.html(VIEW, p.ui), /class="hp-answer"|data-act="rm-hp-offer"/, 'only the words before Stop is pressed are left');
});

test('the whole orb is asked first by the computer\'s own words, stops only on its confirm, and offers Resume after', async () => {
  const ask = 'Stop the whole orb? Claude Code ends, with every agent and shell it started. You can resume the chat after.';
  const stopped = 'The orb stopped, with everything it started. Resume starts it again on the same chat.';
  const url = '/api/phone/orb/o1/helpers/toolu_a2/stop';
  const p = fakePage({ [`POST ${url}`]: { status: 409, json: { ok: false, ask } }, 'POST /api/phone/orb/o1/start': { status: 200, json: { ok: true, said: 'Started again with the same chat.' } } });
  await page.run(p, el('rm-hp-offer', { sat: 'toolu_a2', kind: 'orb' }));
  assert.deepEqual(p.posted, [{ url, body: { whole: true } }], 'nothing stops before the person says so');
  let out = page.html(VIEW, p.ui);
  assert.ok(out.includes(ask));
  assert.match(out, /data-act="rm-hp-keep"[^>]*>Keep it running<\/button><button type="button" class="hp-btn hp-danger" data-act="rm-hp-yes" data-sat="toolu_a2"[^>]*>Stop the whole orb</);
  p.post = async (u, body) => { p.posted.push({ url: u, body }); return u === url ? { status: 200, json: { ok: true, stopped: true, said: stopped, offer: [{ kind: 'resume' }] } } : { status: 200, json: { ok: true, said: 'Started again with the same chat.' } }; };
  await page.run(p, el('rm-hp-yes', { sat: 'toolu_a2' }));
  assert.deepEqual(p.posted[1], { url, body: { whole: true, confirm: true } });
  out = page.html(VIEW, p.ui);
  assert.ok(out.includes(stopped));
  assert.match(out, /data-act="rm-hp-resume"[^>]*>Resume</);
  await page.run(p, el('rm-hp-resume'));
  assert.deepEqual(p.posted[2], { url: '/api/phone/orb/o1/start', body: {} });
  assert.match(page.html(VIEW, p.ui), /Started again with the same chat\./);
});

test('a Stop the computer refuses or cannot be reached for says so, and nothing is pressed twice while one is on its way', async () => {
  const p = fakePage({ 'POST /api/phone/orb/o1/helpers/toolu_bg1/stop': { status: 0, json: null } });
  await page.run(p, el('rm-hp-stop', { sat: 'toolu_bg1' }));
  assert.match(page.html(VIEW, p.ui), /Covort cannot be reached right now\./);
  const q = fakePage({ 'POST /api/phone/orb/o1/helpers/toolu_bg1/stop': { status: 429, json: { error: 'This device pressed too much in a minute, so wait a moment and try again.' } } });
  await page.run(q, el('rm-hp-stop', { sat: 'toolu_bg1' }));
  assert.match(page.html(VIEW, q.ui), /This device pressed too much in a minute/);
  const busy = fakePage({}, uiWith({ busy: 'toolu_bg1' }));
  assert.equal(page.act(busy, el('rm-hp-stop', { sat: 'toolu_bg1' })), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(busy.posted, []);
  assert.match(page.html(VIEW, busy.ui), /data-act="rm-hp-stop" data-sat="toolu_bg1" disabled/);
});

// ---------- the output, live ----------

test('opening a helper\'s output asks for it, then again every 2 s while it runs and its sheet shows, and Back stops that', async () => {
  const log = { v: 1, id: 'toolu_bg1', kind: 'live', live: true, cut: false, text: 'built\n', say: '' };
  const p = fakePage({ 'GET /api/phone/orb/o1/helpers/toolu_bg1/transcript': { status: 200, json: log } });
  await page.run(p, el('rm-hp-open', { sat: 'toolu_bg1' }));
  assert.deepEqual(p.got, ['/api/phone/orb/o1/helpers/toolu_bg1/transcript']);
  assert.match(page.html(VIEW, p.ui), /built/);
  assert.equal(p.timers.length, 1);
  assert.equal(p.timers[0].ms, 2000);
  await p.timers[0].fn();
  assert.equal(p.got.length, 2);
  await page.run(p, el('rm-hp-back'));
  assert.equal(p.ui.rm.hp.open, '');
  const last = p.timers.at(-1);
  if (last.fn) await last.fn();
  assert.equal(p.got.length, 2, 'a closed output is not asked for again');
});

test('a finished helper\'s output is asked for once, and a sheet that moved on stops the asking', async () => {
  const done = { v: 1, id: 'toolu_done', kind: 'transcript', live: false, cut: false, text: 'done\n', say: '' };
  const p = fakePage({ 'GET /api/phone/orb/o1/helpers/toolu_done/transcript': { status: 200, json: done } });
  await page.run(p, el('rm-hp-open', { sat: 'toolu_done' }));
  assert.equal(p.timers.length, 0);
  const live = fakePage({ 'GET /api/phone/orb/o1/helpers/toolu_bg1/transcript': { status: 200, json: { ...done, id: 'toolu_bg1', live: true } } });
  await page.run(live, el('rm-hp-open', { sat: 'toolu_bg1' }));
  live.setUi({ sheet: null });
  await live.timers[0].fn();
  assert.equal(live.got.length, 1);
  const gone = fakePage({ 'GET /api/phone/orb/o1/helpers/toolu_bg1/transcript': { status: 404, json: { error: 'That helper is no longer on the map.' } } });
  await page.run(gone, el('rm-hp-open', { sat: 'toolu_bg1' }));
  assert.match(page.html(VIEW, gone.ui), /That helper is no longer on the map\./);
});

// ---------- the way in, and what act takes ----------

test('the way in from an orb\'s sheet counts its helpers, and opens the helpers sheet', async () => {
  const entry = page.entryHtml(state.orbs[0]);
  assert.match(entry, /data-act="rm-helpers" data-orb="o1"/);
  assert.match(entry, /<span class="num">3<\/span> running/);
  assert.match(entry, /aria-label="Helpers: 2 agents and 1 shell running, 1 done\."/);
  assert.match(page.entryHtml({ id: 'o2', sats: { agents: { running: 0, done: 2 }, shells: { running: 0, done: 0 } } }), /<span class="num">2<\/span> done/);
  assert.equal(page.entryHtml({ id: 'o3', sats: { agents: { running: 0, done: 0 }, shells: { running: 0, done: 0 } } }), '', 'an orb with no helpers has no way in');
  assert.equal(page.entryHtml({ id: 'bad id', sats: { agents: { running: 1, done: 0 } } }), '');
  assert.equal(page.entryHtml(null), '');
  const p = fakePage({}, { state, sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates' }, rm: {} });
  await page.run(p, el('rm-helpers', { orb: 'o1' }));
  assert.deepEqual(p.opened, [{ sheet: { kind: 'helpers', id: 'o1', title: 'Helpers' }, opener: '[data-act="rm-helpers"][data-orb="o1"]' }]);
});

test('act takes only the helpers\' own presses, and only on the helpers sheet', async () => {
  const p = fakePage();
  assert.equal(page.act(p, el('rm-tool-stop')), false);
  assert.equal(page.act(p, el('close')), false);
  assert.equal(page.act(p, null), false);
  assert.equal(page.act(p, { dataset: { act: 'rm-hp-stop', sat: 'toolu_bg1' }, disabled: true }), true, 'a disabled button is still its own, and does nothing');
  const other = fakePage({}, { state, sheet: { kind: 'settings', id: 'settings' }, rm: {} });
  await page.run(other, el('rm-hp-stop', { sat: 'toolu_bg1' }));
  assert.deepEqual(other.posted, []);
  await page.run(p, el('rm-hp-stop', { sat: '../x' }));
  assert.deepEqual(p.posted, [], 'an id that is not one Covort gives is never sent');
});

test('follow asks for the list every 5 s while the helpers sheet shows and the page is seen, and stops after', async () => {
  const p = fakePage({ 'GET /api/phone/orb/o1/helpers': { status: 200, json: { ...VIEW, more: 1 } } });
  page.follow(p);
  page.follow(p);
  assert.equal(p.timers.length, 1, 'once a page');
  assert.equal(p.timers[0].ms, 5000);
  await p.timers[0].fn();
  assert.deepEqual(p.got, ['/api/phone/orb/o1/helpers']);
  assert.equal(p.ui.rm.helpers.more, 1);
  p.doc.hidden = true;
  await p.timers[1].fn();
  assert.equal(p.got.length, 1, 'a hidden page asks nothing');
  p.doc.hidden = false;
  p.setUi({ sheet: null });
  await p.timers[2].fn();
  assert.equal(p.got.length, 1);
  assert.equal(p.timers.length, 3, 'the asking ends with the sheet');
});

test('follow moves to another orb\'s helpers opened within the 5 s, and the first orb\'s asking ends', async () => {
  const p = fakePage({ 'GET /api/phone/orb/o1/helpers': { status: 200, json: VIEW }, 'GET /api/phone/orb/o2/helpers': { status: 200, json: { ...VIEW, more: 2 } } });
  page.follow(p);
  p.setUi({ sheet: { kind: 'helpers', id: 'o2', title: 'Helpers' } });
  page.follow(p);
  assert.equal(p.timers.length, 2, 'the second orb is followed at once');
  await p.timers[0].fn();
  await p.timers[1].fn();
  assert.deepEqual(p.got, ['/api/phone/orb/o2/helpers'], 'only the open orb is asked for');
  assert.equal(p.timers.length, 3, 'and only its asking goes on');
});

test('the words keep the copy rule: full sentences, no em dash, no exclamation mark, no emoji', () => {
  const all = JSON.stringify(page.WORDS) + page.html(VIEW, uiWith());
  assert.doesNotMatch(all, /—/);
  assert.doesNotMatch(all, /[\p{L}\p{N}]!(?![=\p{L}\p{N}])/u);
  assert.doesNotMatch(all, /\p{Emoji_Presentation}/u);
});

test('style adds the helpers\' styles to a document once', () => {
  const added = [];
  const doc = { head: { append: x => added.push(x) }, getElementById: id => added.find(x => x.id === id) || null, createElement: () => ({ id: '', textContent: '' }) };
  page.style(doc);
  page.style(doc);
  assert.equal(added.length, 1);
  assert.match(added[0].textContent, /\.hp-term/);
  assert.match(added[0].textContent, /prefers-reduced-motion/);
  page.style(null);
});
