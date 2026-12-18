'use strict';
// hub.html, the main orb's page (MT, MO4), read from the page itself: three tabs under the head (Needs you with its
// count, Plain and Terminal), a pane each, a box for each tab but Terminal, and a hidden Terminal that keeps its size
// (visibility, never display:none). Words go in at once, or once its Claude Code has started, and never while it waits
// for a key; the tab a person picks is kept (hub.tab). Plain draws the main orb's whole answers with their links, who
// sent each message, and Earlier at the top (web/plain-feed.js). Its spacing and its look: an open sub orb's dark glass
// with no water band and no rim ring, its edge and glow orange, the edge twice a sub orb's and the glow a little
// stronger, breathing while it works and moving with a voice (lib/open-glass.js). Its geometry: a square by default,
// laid out from its window, its grips and what takes a click.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const FEED = require('../web/plain-feed.js');
const HT = require('../web/hub-term.js');

const ROOT = path.join(__dirname, '..');
const PAGE = fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8');
const SCRIPT = (/<script>\r?\n([^]*?)<\/script>/.exec(PAGE) || [])[1] || '';
const linesOf = file => fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/).length;

// A function of the page's script, whole, by its name: from its first line to the brace that closes it.
function pageFunction(name) {
  const at = PAGE.search(new RegExp(`\\n(?:async )?function ${name}\\(`));
  assert.ok(at >= 0, `hub.html has function ${name}`);
  let depth = 0;
  for (let i = PAGE.indexOf('{', at); i < PAGE.length; i++) {
    if (PAGE[i] === '{') depth += 1;
    else if (PAGE[i] === '}' && (depth -= 1) === 0) return PAGE.slice(at + 1, i + 1);
  }
  throw new Error(`function ${name} in hub.html never closes`);
}

// ---------- the tabs, their panes and their boxes ----------

test('three tabs under the head, Needs you with its count, Plain and Terminal, each with its own pane', () => {
  const tabs = [...PAGE.matchAll(/<button type="button" role="tab" id="(\w+)" data-tab="(\w+)" aria-controls="(\w+)"/g)].map(m => [m[1], m[2], m[3]]);
  assert.deepEqual(tabs, [['tNeeds', 'needs', 'pNeeds'], ['tPlain', 'plain', 'pPlain'], ['tTerm', 'terminal', 'pTerm']]);
  assert.match(PAGE, /<nav class="tabs" id="tabs" role="tablist" aria-label="What the main orb shows">/);
  assert.ok(PAGE.indexOf('</header>') < PAGE.indexOf('id="tabs"'), 'row 2, under the head');
  for (const [pane, inner] of [['pNeeds', 'needs'], ['pPlain', 'plain'], ['pTerm', 'screen']]) {
    assert.match(PAGE, new RegExp(`<section class="pane[^"]*" id="${pane}" role="tabpanel"[^>]*>\\s*<(?:ul|div) class="[^"]*" id="${inner}"`), pane);
  }
  assert.doesNotMatch(PAGE, /id="talk"|class="talk"|class="rule"/, 'the chat and its rule are gone: Plain is the history');
});

test('a hidden tab keeps its size: the panes are hidden by visibility, never display:none, so the terminal keeps its grid', () => {
  const style = (/<style>([^]*?)<\/style>/.exec(PAGE) || [])[1] || '';
  assert.match(style, /\.pane\.off \{ visibility:hidden; pointer-events:none; \}/);
  for (const sel of ['.pane', '.pane.off', '.screen', '.plain']) {
    const found = new RegExp(`(?:^|[\\s;}])${sel.replace(/\./g, '\\.')} \\{([^}]*)\\}`).exec(style);
    assert.ok(found, sel);
    assert.doesNotMatch(found[1], /display:none/, sel);
  }
  assert.match(pageFunction('showTab'), /classList\.toggle\('off', p !== t\)/);
  assert.doesNotMatch(pageFunction('showTab'), /\.hidden = [^;]*p(Term|Needs|Plain)/, 'no pane is hidden by the hidden attribute');
});

test('a box per tab: one on Needs you, one on Plain, both growing with their words (TB), none on Terminal, where keys go to Claude Code', () => {
  assert.match(PAGE, /<textarea class="box" id="nbox" rows="1" data-grow maxlength="4000"[^>]*aria-label="A message for the main orb\. Enter sends it, and Shift with Enter starts a new line\."/);
  assert.match(PAGE, /<textarea class="box" id="box" rows="1"[^>]*aria-label="A message for the main orb\. Enter sends it, and Shift with Enter starts a new line\."/);
  const show = pageFunction('showTab');
  assert.match(show, /\$\('#nbox'\)\.hidden = t !== 'needs';/);
  assert.match(show, /\$\('#box'\)\.hidden = t !== 'plain';/);
  assert.match(pageFunction('keyView'), /tab === 'terminal' \? 'terminal' : 'plain'/, 'in Terminal, Enter and every key are Claude Code\'s');
});

test('the page loads xterm, the feed, Needs you and the terminal modules, and every word it shows keeps the copy rule', () => {
  assert.match(PAGE, /<link rel="stylesheet" href="\/x\/xterm\.css">/);
  const srcs = [...PAGE.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  for (const src of ['/x/xterm.js', '/x/fit.js', '/x/water.js', '/x/copy.js', '/x/plain-model.js', '/x/orb-keys.js', '/web/plain-feed.js', '/web/hub-needs.js', '/web/hub-term.js']) {
    assert.ok(srcs.includes(src), src);
  }
  assert.ok(srcs.indexOf('/x/copy.js') < srcs.indexOf('/x/plain-model.js'), 'plain-model needs copy first');
  for (const file of ['hub.html', 'web/hub-term.js', 'web/hub-needs.js', 'web/plain-feed.js']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotMatch(text, /waits for its turn|waiting for its turn|\u2014/i, file);
  }
});

test('hub.html is 650 lines or fewer and each web module 400 or fewer', () => {
  assert.ok(linesOf('hub.html') <= 650, `hub.html has ${linesOf('hub.html')} lines`);
  for (const file of ['web/hub-term.js', 'web/hub-needs.js', 'web/plain-feed.js']) assert.ok(linesOf(file) <= 400, `${file} has ${linesOf(file)} lines`);
});

// The page's sendWords, run here with stand-ins for the shell, the state and what the page says.
function sender(state, answer) {
  const sandbox = { HT, H: state, choice: { chosen: 'plain', dismissed: 'keys', shown: 'plain' }, said: [], calls: [], tabs: [], refreshed: 0 };
  vm.runInNewContext(`${pageFunction('sendWords')}
    var tell = (w, bad) => said.push([w, Boolean(bad)]); var setTab = i => tabs.push(i); var refresh = () => { refreshed += 1; };
    var call = (name, p) => { calls.push([name, p]); return Promise.resolve(${JSON.stringify(answer)}); }; this.sendWords = sendWords;`, sandbox);
  return sandbox;
}

test('words go in at once, or as soon as its Claude Code has started, and never while it waits for a key', async () => {
  const plain = v => JSON.parse(JSON.stringify(v));   // out of the sandbox's own arrays
  const now = sender({ waiting: '' }, { ok: true, id: 4, queued: false });
  assert.equal(await now.sendWords('Check the estimates.'), true);
  assert.deepEqual(plain(now.calls), [['hub.say', { text: 'Check the estimates.' }]]);
  assert.deepEqual(plain(now.said), [['', false]]);
  assert.equal(now.refreshed, 1);
  const held = sender({ waiting: '' }, { ok: true, id: 5, queued: true });
  await held.sendWords('Check the estimates.');
  assert.deepEqual(plain(held.said), [['It goes in as soon as the main orb\'s Claude Code has started.', false]]);
  const keys = sender({ waiting: 'keys' }, { ok: true });
  assert.equal(await keys.sendWords('Yes.'), false);
  assert.deepEqual(plain(keys.calls), [], 'nothing is typed while it waits for a key');
  assert.deepEqual(plain(keys.said), [['The main orb is waiting for a key in Terminal, so answer it there first.', true]]);
  assert.equal(keys.choice.dismissed, '', 'and Terminal shows again');
  assert.deepEqual(plain(keys.tabs), [null]);
  const refused = sender({ waiting: '' }, { ok: false, error: 'The main orb takes at most 4,000 characters at once.' });
  assert.equal(await refused.sendWords('x'), false);
  assert.deepEqual(plain(refused.said), [['The main orb takes at most 4,000 characters at once.', true]]);
  const silent = sender({ waiting: '' }, null);
  await silent.sendWords('x');
  assert.deepEqual(plain(silent.said), [['The main orb did not take that.', true]], 'no answer at all still says so');
});

test('a message while its Claude Code could not start says why, and that the message is kept', async () => {
  const plain = v => JSON.parse(JSON.stringify(v));
  const r = sender({ waiting: '' }, { ok: true, id: 6, queued: true, refused: 'The start check found a problem, so no orb starts.' });
  assert.equal(await r.sendWords('Plan it.'), true);
  assert.deepEqual(plain(r.said), [[`The start check found a problem, so no orb starts. ${HT.WORDS.kept}`, true]]);
  assert.match(HT.WORDS.kept, /^[A-Z][^!]*\.$/);
});

// The page's sendPlain and toTerminal, run here with stand-ins for the box, the terminal, the tabs and sendWords.
function plainSender(state, typedOk = true, taken = true) {
  const sandbox = { HT, H: state, box: { value: '' }, typed: [], said: [], tabs: [], sent: [], LANDED: { term: 'Your words are typed in. Press Enter there to send them.' } };
  vm.runInNewContext(`${pageFunction('sendPlain')}\n${pageFunction('toTerminal')}
    var $ = () => box; var fitBox = () => {}; var termView = { type: t => { typed.push(t); return ${typedOk}; } };
    var tell = (w, bad) => said.push([w, Boolean(bad)]); var setTab = (i, asked) => tabs.push([i, Boolean(asked)]);
    var sendWords = async t => { sent.push(t); return ${taken}; }; this.sendPlain = sendPlain;`, sandbox);
  return sandbox;
}

test('Plain sends; a slash command runs at once and Terminal shows its answer; a ! command goes into Claude Code\'s prompt in Terminal with no Enter', async () => {
  const plain = v => JSON.parse(JSON.stringify(v));
  const cmd = plainSender({ waiting: '' });
  cmd.box.value = '/compact';
  await cmd.sendPlain();
  assert.deepEqual(plain([cmd.sent, cmd.typed, cmd.tabs, cmd.said, cmd.box.value]), [['/compact'], [], [[{ set: 'terminal' }, true]], [], ''],
    'sent with Enter as a message, then Terminal shows, where its picker or panel answers');
  const refused = plainSender({ waiting: '' }, true, false);
  refused.box.value = '/model';
  await refused.sendPlain();
  assert.deepEqual(plain([refused.sent, refused.tabs, refused.box.value]), [['/model'], [], '/model'], 'one the main orb did not take keeps its words, and Plain stays');
  const shell = plainSender({ waiting: '' });
  shell.box.value = '!git status';
  await shell.sendPlain();
  assert.deepEqual(plain([shell.typed, shell.sent, shell.tabs, shell.said, shell.box.value]),
    [['!git status'], [], [[{ set: 'terminal' }, true]], [['Your words are typed in. Press Enter there to send them.', false]], '']);
  const keys = plainSender({ waiting: 'keys' });
  keys.box.value = '!git status';
  await keys.sendPlain();
  assert.deepEqual(plain([keys.typed, keys.said, keys.box.value]), [[], [[HT.WORDS.keys, true]], '!git status'], 'nothing is typed over a key wait, and the words stay');
  const off = plainSender({ waiting: '' }, false);
  off.box.value = '!ls';
  await off.sendPlain();
  assert.deepEqual(plain([off.said, off.box.value]), [[[HT.WORDS.notRunning, true]], '!ls']);
  const words = plainSender({ waiting: '' });
  words.box.value = 'Plan the week.';
  await words.sendPlain();
  assert.deepEqual(plain([words.sent, words.typed, words.tabs, words.box.value]), [['Plan the week.'], [], [], '']);
  assert.match(pageFunction('sendNeeds'), /await sendWords\([^)]*\)\) \{[^}]*setTab\(\{ set: HT\.commandOf\(text\) === 'slash' \? 'terminal' : 'plain' \}/,
    'from Needs you a slash command shows Terminal too, and words show Plain');
});

test('the terminal keeps one size on every tab and under a one-line message: its pane ends one message line above the foot', () => {
  const rects = { '.inner': { bottom: 500 }, '.panes': { bottom: 448 } };
  const pTerm = { style: {} };
  const sandbox = { rects, pTerm, tab: 'plain' };
  vm.runInNewContext(`${pageFunction('reach')}
    var sayGap = () => 25; var $ = s => (s === '#pTerm' ? pTerm : { getBoundingClientRect: () => rects[s] });`, sandbox);
  const bottom = (tab, panes) => { sandbox.tab = tab; rects['.panes'].bottom = panes; vm.runInNewContext('reach()', sandbox); return pTerm.style.bottom; };
  assert.equal(bottom('plain', 448), '-27px', 'on Plain it reaches over the box, down to one message line above the foot');
  assert.equal(bottom('needs', 452), '-23px');
  assert.equal(bottom('terminal', 500), '25px', 'on Terminal with no message it keeps that line free');
  assert.equal(bottom('terminal', 475), '0px', 'so a one-line message under it changes nothing');
  assert.equal(bottom('terminal', 460), '0px', 'a longer message makes room, never covers the terminal');
  assert.match(pageFunction('showTab'), /reach\(\)/);
  assert.match(SCRIPT, /const sayGap = \(\) => \{ const s = getComputedStyle\(\$\('#say'\)\); return parseFloat\(s\.marginTop\) \+ parseFloat\(s\.lineHeight\); \};/);
  assert.match(SCRIPT, /new ResizeObserver\(reach\)\.observe\(\$\('\.panes'\)\)/, 'a box or a message that grows moves the reach, not the terminal');
});

test('Stop is pressed once at a time, See it hides on Needs you, and a refused start shows in Terminal', () => {
  assert.match(SCRIPT, /\$\('#stop'\)\.addEventListener\('click', async e => \{\s*const b = e\.currentTarget; if \(b\.disabled\) return; b\.disabled = true;\s*const r = await call\('hub\.stop'\); b\.disabled = false;/);
  assert.match(pageFunction('renderLive'), /\$\('#see'\)\.hidden = !v\.needs \|\| tab === 'needs';/);
  assert.match(pageFunction('showTab'), /renderLive\(\)/);
  assert.match(pageFunction('render'), /termView\.refused\(H\.term && H\.term\.refused\)/);
});

test('Enter in Needs you sends and shows Plain; the open reply box takes Enter for its line; Ctrl+Shift+T toggles', () => {
  const act = pageFunction('act');
  assert.match(act, /closest\('\.reply'\)/, 'an open reply box takes Enter for its line');
  assert.match(act, /action === 'toggle-view'\) setTab\(\{ toggle: true \}, true\)/, 'Ctrl+Shift+T toggles Plain and Terminal');
});

test('the tab a person picks is kept through hub.tab; one shown by itself is not', () => {
  const set = pageFunction('setTab');
  assert.match(set, /HT\.chooseTab\(choice, HT\.wantsTerminal\(/);
  assert.match(set, /if \(input && next\.chosen !== choice\.chosen\) call\('hub\.tab', \{ tab: next\.chosen \}\)/);
  assert.match(set, /needs\.replyFocused\(\)/, 'a focused reply box holds the tab');
  assert.match(pageFunction('refresh'), /s\.v === 2/);
  assert.match(SCRIPT, /choice = \{ chosen: HT\.firstTab\(H\), dismissed: '', shown: HT\.firstTab\(H\) \}/, 'it opens on the last tab used');
  assert.match(SCRIPT, /shell\.on\('hub\.feed', feedSoon\)/);
});

// ---------- Plain: the main orb's whole answers, who sent each message, and Earlier ----------

test('Plain draws the main orb\'s whole answers with their links, and who sent each message', () => {
  const items = [
    { id: 'y1', t: 1, k: 'you', text: 'Send the <report>.', who: 'phone' },
    { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Told Fable 2' },
    { id: 'e1', t: 3, k: 'end', dot: 'ok', text: 'Fable 2 has it.\nThe mock is ready.', meta: '1 min', links: ['https://example.com/report', 'D:/work/mock.html', 7] },
  ];
  const html = FEED.render({ items, mine: true, whole: true });
  assert.match(html, /<p class="fd-you" title="Send the &lt;report&gt;\."><span class="fd-who">From your phone<\/span>Send the &lt;report&gt;\.<\/p>/);
  assert.match(html, /<div class="fd-end ok"><p class="fd-sum fd-whole">Fable 2 has it\.\nThe mock is ready\.<\/p><div class="fd-links">/);
  assert.match(html, /<button type="button" class="fd-link" data-link="https:\/\/example\.com\/report" title="https:\/\/example\.com\/report">Open report<svg/);
  assert.match(html, /data-link="D:\/work\/mock\.html"[^>]*>Open mock\.html<svg/);
  assert.equal((html.match(/class="fd-link"/g) || []).length, 2, 'only links that are words');
  const sub = FEED.render({ items, mine: true });
  // An end item's links draw whenever it has them (PT 6a, test/plain-feed-links.test.js); a sub orb's items on the
  // computer carry none, so its Plain is as it was.
  assert.doesNotMatch(sub, /fd-whole|fd-who/, 'a sub orb\'s feed is as it was');
  assert.equal((sub.match(/class="fd-link"/g) || []).length, 2, 'links an item carries draw without whole');
  assert.match(FEED.STYLE, /\.fd-whole\{[^}]*white-space:pre-wrap/);
  assert.equal(FEED.linkLabel('https://example.com'), 'example.com');
  assert.equal(FEED.linkLabel('https://example.com/a/b.pdf?x=1'), 'b.pdf');
});

test('Earlier sits at the top of Plain: the older messages, yours and the main orb\'s, escaped, with their links', () => {
  const earlier = [{ who: 'person', text: 'What is left?', links: [] }, { who: 'main', text: 'Three <steps>.', links: ['https://example.com/plan'] },
    { who: 'phone', text: 'Start the summary.' }, null, { who: 'main', text: '' }];
  const html = FEED.render({ items: [{ id: 'y1', t: 1, k: 'you', text: 'Now the tests.' }], mine: true, whole: true, earlier });
  assert.match(html, /^<section class="fd-earlier" aria-label="Earlier"><p class="fd-head">Earlier<\/p>/);
  assert.match(html, /<p class="fd-you" title="What is left\?">What is left\?<\/p><div class="fd-end ok"><p class="fd-sum fd-whole">Three &lt;steps&gt;\.<\/p><div class="fd-links"><button[^>]*data-link="https:\/\/example\.com\/plan"/);
  assert.match(html, /<span class="fd-who">From your phone<\/span>Start the summary\.<\/p><\/section><p class="fd-you"/);
  assert.equal(FEED.render({ items: [], earlier: [] }), '');
  assert.match(FEED.render({ items: [], earlier: [{ who: 'person', text: 'Hi.' }], whole: true }), /fd-earlier/, 'Earlier alone still shows');
});

test('the page draws Plain as the main orb\'s whole feed, opens its links through hub.link and restarts through the terminal', () => {
  assert.match(pageFunction('drawFeed'), /feed\.draw\(\{[^}]*whole: true[^}]*earlier[^}]*\}\)/);
  assert.match(SCRIPT, /call\('hub\.link', \{ link: b\.dataset\.link \}\)/);
  assert.match(SCRIPT, /\[data-act="restart"\]'\)\) termView\.start\(\)/);
  assert.match(pageFunction('loadFeed'), /call\('hub\.feed'\)/);
});

// ---------- spacing, from the page's own style ----------
const STYLE = (/<style>([^]*?)<\/style>/.exec(PAGE) || [])[1] || '';
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The declarations of the rule with exactly this selector, as { property: value }.
function rule(selector) {
  const found = new RegExp(`(?:^|[\\s;}])${escapeRe(selector)}\\s*\\{([^}]*)\\}`).exec(STYLE);
  assert.ok(found, `hub.html styles ${selector}`);
  return Object.fromEntries(found[1].split(';').map(d => d.split(':')).filter(p => p.length > 1).map(([k, ...v]) => [k.trim(), v.join(':').trim()]));
}

// A padding or margin in px as [top, right, bottom, left], from the last of the rules given that sets it (the cascade
// for an element with all of those classes).
function sides(property, ...selectors) {
  const value = selectors.map(s => rule(s)[property]).filter(Boolean).pop() || '0';
  const n = value.split(/\s+/).map(v => (v === '0' ? 0 : Number((/^(\d+(?:\.\d+)?)px$/.exec(v) || [])[1])));
  assert.ok(n.length <= 4 && n.every(Number.isFinite), `${selectors.join(' then ')} ${property}: ${value}`);
  const [top, right = top, bottom = top, left = right] = n;
  return [top, right, bottom, left];
}
const px = (property, selector) => Number((/^(\d+(?:\.\d+)?)px$/.exec(rule(selector)[property] || '0px') || [])[1]);

test('text in a bordered or filled box sits at least 8 px inside it, and the rows of Needs you stay compact', () => {
  const open = sides('padding', '.line', '.line.open');
  assert.ok(open.every(n => n >= 8), `the open Needs you line, a filled card, holds its text ${open.join(' ')} px from its edge`);
  const reply = sides('padding', '.reply input'), box = sides('padding', '.box');
  assert.ok(reply.every(n => n >= 8), `the answer box holds its words ${reply.join(' ')} px from its border`);
  assert.ok(box.every(n => n >= 8), `the message box holds its words ${box.join(' ')} px from its border`);
  for (const track of ['.views', '.tabs']) {
    const s = sides('padding', track);
    assert.ok(s.every(n => n >= 3), `${track} hold their pills ${s.join(' ')} px inside their track`);
  }
  const row = sides('padding', '.line');
  assert.ok(row[0] <= 6 && row[2] <= 6, `a closed line stays a compact row: ${row.join(' ')} px`);
});

// The Workspace board draws the pressed Everyone segment as tall as a Needs you button, with round ends, in a track that
// is round too. The tabs are the open sub orb's (orb.html .views): the same pills on the same track.
test('Everyone and Only mine, and the tabs, hold their words inside round pills on a round track', () => {
  for (const [pill, track] of [['.views button', '.views'], ['.tabs button', '.tabs']]) {
    const seg = sides('padding', pill), t = sides('padding', track)[0];
    assert.ok(seg[0] >= 4 && seg[2] >= 4, `${pill} holds its words ${seg[0]} and ${seg[2]} px from its top and bottom`);
    assert.ok(seg[1] >= 12 && seg[3] >= 12, `${pill} holds its words ${seg[1]} and ${seg[3]} px from its ends`);
    const own = rule(pill), height = px('font-size', pill) * Number(own['line-height']) + seg[0] + seg[2];
    assert.ok(height > 0, `${pill}'s height comes from its own style: ${JSON.stringify(own)}`);
    const radius = px('border-radius', pill), outer = px('border-radius', track), trackHeight = height + 2 * t + 2;
    assert.ok(radius >= height / 2 - 1, `${pill} is ${height} px tall with a ${radius} px radius, so its ends are not round`);
    assert.ok(outer >= trackHeight / 2 - 1, `${track} is ${trackHeight} px tall with a ${outer} px radius, so its ends are not round`);
  }
  assert.equal(rule('.tabs button[aria-selected="true"]').background, '#e5f2ea', 'the shown tab is lit as an open sub orb\'s is');
});

test('the head, the tabs, the pane and the box stand apart', () => {
  assert.ok(px('padding-bottom', '.head') >= 10, 'the head stands over the tabs');
  assert.ok(sides('margin', '.tabs')[2] >= 12, 'the tabs stand over the pane');
  assert.ok(px('margin-top', '.box') >= 10, 'the box stands under the pane');
});

// ---------- the open square: laid out from the window's size, its corners, and what takes a click ----------
const WATER = require('../lib/water.js');
const OPEN = require('../lib/open-glass.js');
const ORB_PAGE = fs.readFileSync(path.join(ROOT, 'orb.html'), 'utf8');
const ORB_STYLE = (/<style>([^]*?)<\/style>/.exec(ORB_PAGE) || [])[1] || '';

// The page's constant, by its name, as written: const NAME = ...;
function pageConst(name) {
  const found = new RegExp(`^const ${name} = [^\\n]*;$`, 'm').exec(PAGE);
  assert.ok(found, `hub.html has const ${name}`);
  return found[0];
}
// The page's own layout and hit tests, run here with lib/water.js as the page loads it.
function pageGeometry() {
  const source = [...['MARGIN', 'LEAST', 'SLOP', 'GRIP', 'GRIPS'].map(pageConst), ...['glassOf', 'boxOf', 'gripAt', 'takes'].map(pageFunction),
    'this.out = { glassOf, boxOf, gripAt, takes };'].join('\n');
  const sandbox = { WATER };
  vm.runInNewContext(source, sandbox);
  return sandbox.out;
}

test('the glass is the window less 34 px on each side, square by default, with lib/water.js\'s corner, and the face fills all of it', () => {
  const { glassOf, boxOf } = pageGeometry();
  assert.deepEqual({ ...glassOf(580, 580) }, { w: 512, h: 512 }, 'the 580 window holds today\'s 512 glass, now a square');
  assert.deepEqual({ ...glassOf(828, 588) }, { w: 760, h: 520 }, 'a rectangle after a corner drag');
  assert.deepEqual({ ...glassOf(90, 120) }, { w: 200, h: 200 }, 'never smaller than 200 px a side');
  for (const [w, h] of [[580, 580], [828, 588], [488, 448], [1600, 900], [1600, 1000]]) {
    const g = glassOf(w, h), b = boxOf(w, h);
    assert.deepEqual({ ...b }, { w: g.w, h: g.h, round: WATER.roundOf(g.w, g.h) }, `${w} by ${h}: the glass and its corner`);
  }
  assert.deepEqual({ ...boxOf(580, 580) }, { w: 512, h: 512, round: 28 });
  assert.equal(rule('.face').inset, '0', 'no water band: the face is the whole glass');
  assert.equal(rule('.face')['border-radius'], 'var(--round)', 'with the glass\'s own corners');
});

// ---------- the main orb's look: a sub orb's open glass (lib/open-glass.js), but orange, its edge twice as thick ----------
const STYLE_OF = style => selector => {
  const found = new RegExp(`(?:^|[\\s;}])${escapeRe(selector)}\\s*\\{([^}]*)\\}`).exec(style);
  assert.ok(found, `the page styles ${selector}`);
  return Object.fromEntries(found[1].split(';').map(d => d.split(':')).filter(p => p.length > 1).map(([k, ...v]) => [k.trim(), v.join(':').trim()]));
};
const orbRule = STYLE_OF(ORB_STYLE);
// A box-shadow's layers as { blur, spread, alpha } in px and 0 to 1, in the order written.
const layersOf = value => [...String(value).matchAll(/0 0 (\d+(?:\.\d+)?)px(?: (\d+(?:\.\d+)?)px)? rgba\(var\(--[\w-]+\),\s*(\d*\.?\d+)\)/g)]
  .map(m => ({ blur: Number(m[1]), spread: Number(m[2] || 0), alpha: Number(m[3]) }));
const MAIN_ORANGE = '#ff8a1f';

test('the main orb has no water and no rim ring: no canvas, no drawn water, no steel, no ring outside its glass', () => {
  assert.doesNotMatch(PAGE, /<canvas/, 'no water canvas in the page itself (the feed\'s small drop is the feed\'s own)');
  assert.doesNotMatch(PAGE, /drawWater|drawGlow|stepBody|const GLASS = /, 'no water drawn and no steel glass');
  assert.doesNotMatch(STYLE, /\.blob::before/, 'no rim ring round the glass');
  assert.doesNotMatch(STYLE, /208,\s*224,\s*233,\s*\.78|--main-rim/, 'no steel rim colour');
  assert.match(PAGE, /<div class="halo" id="halo" aria-hidden="true"><\/div>/, 'a glow layer, as an open sub orb has');
});

test('its edge and its glow are orange #ff8a1f, and its edge is 3 px, twice an open sub orb\'s 1.5 px', () => {
  const blob = rule('.blob');
  assert.equal(blob['--main-color'], MAIN_ORANGE);
  assert.equal(blob['--main-rgb'], '255, 138, 31');
  assert.equal(rule('.face').border, '3px solid var(--main-color)');
  assert.equal(orbRule('.face').border, `${OPEN.EDGE}px solid var(--glass)`, 'an open sub orb\'s edge is lib/open-glass.js\'s');
  assert.equal(3, 2 * OPEN.EDGE, 'the main orb\'s edge is twice as thick');
  for (const layer of [rule('.halo')['box-shadow'], rule('.halo::before')['box-shadow']]) assert.match(layer, /rgba\(var\(--main-rgb\)/, 'the glow is the main orb\'s orange');
  assert.equal(rule('.face').background, orbRule('.face').background, 'the same dark glass face as a sub orb');
});

test('its glow is a little stronger than an open sub orb\'s: wider, further out and brighter, and it fits inside the window\'s 34 px', () => {
  const near = [layersOf(rule('.halo')['box-shadow']), layersOf(orbRule('.halo')['box-shadow'])];
  const far = [layersOf(rule('.halo::before')['box-shadow']), layersOf(orbRule('.halo::before')['box-shadow'])];
  for (const [main, sub] of [near, far]) {
    assert.equal(main.length, sub.length, 'as many layers as the sub orb\'s glow');
    main.forEach((m, i) => {
      for (const k of ['blur', 'spread', 'alpha']) assert.ok(m[k] >= sub[i][k], `layer ${i} ${k}: ${m[k]} against a sub orb's ${sub[i][k]}`);
    });
  }
  const outer = near[0][0], wider = far[0][0], subOuter = near[1][0];
  assert.ok(outer.blur + outer.spread > subOuter.blur + subOuter.spread, 'the near glow reaches further than a sub orb\'s');
  assert.ok(outer.alpha > subOuter.alpha, 'and is brighter');
  assert.ok(wider.blur + wider.spread <= 34, `the glow a voice spreads it into reaches ${wider.blur + wider.spread} px, inside the window's 34`);
});

// The page's glow at a moment, run here with lib/open-glass.js as the page loads it.
function pageGlow() {
  const source = [pageFunction('glowLook'), pageFunction('glowStyle'), 'this.out = { glowLook, glowStyle };'].join('\n');
  const sandbox = { OPEN };
  vm.runInNewContext(source, sandbox);
  return sandbox.out;
}

test('the glow breathes while the main orb works, rests when it does not, and moves with a voice, as a sub orb\'s does', () => {
  const { glowLook, glowStyle } = pageGlow();
  assert.equal(glowLook({ busy: true }, false), 'working');
  assert.equal(glowLook({ busy: false, glow: 'needs' }, false), 'idle', 'needing you is the Needs you count\'s to say, not the glow\'s');
  assert.equal(glowLook({ busy: true }, true), 'listening', 'while someone talks into it, the voice moves it');
  assert.equal(glowLook(null, false), 'idle');
  const quiet = { k: 0, swell: 1 };
  const idle = [0, 1, 2.1].map(s => glowStyle({ look: 'idle', seconds: s, paused: false, heard: quiet }));
  assert.ok(idle.every(s => s.opacity === idle[0].opacity && s.far === '0.000'), 'at rest it holds still');
  const busy = [0, 2.1].map(s => glowStyle({ look: 'working', seconds: s, paused: false, heard: quiet }).opacity);
  assert.notEqual(busy[0], busy[1], 'while it works it breathes');
  assert.equal(glowStyle({ look: 'working', seconds: 2.1, paused: true, heard: quiet }).opacity, idle[0].opacity, 'reduced motion: no breath');
  const loud = glowStyle({ look: 'listening', seconds: 0, paused: false, heard: { k: 1, swell: 1 } });
  assert.ok(Number(loud.opacity) > Number(idle[0].opacity) && loud.far === '1.000', `a loud voice brightens and spreads it: ${JSON.stringify(loud)}`);
  const swell = glowStyle({ look: 'listening', seconds: 0, paused: true, heard: { k: 0, swell: 1 + OPEN.VOICE.swellTop } });
  assert.equal(swell.far, '1.000', 'under reduced motion the slow swell spreads it');
  assert.deepEqual({ ...glowStyle({ look: 'idle', seconds: 0, paused: false, heard: null }) }, { ...idle[0] }, 'no voice yet is a quiet one');
});

test('the page loads lib/open-glass.js and feeds the voice meter\'s steps into the glow', () => {
  assert.match(PAGE, /<script src="\/x\/open-glass\.js"><\/script>/);
  assert.match(pageFunction('sound'), /OPEN\.heard\(heard, s\)/, 'each step of the voice moves the glow');
  assert.match(pageFunction('openGlow'), /glowStyle\(/);
});

test('a corner grip is a 20 px hit area on each corner of the glass, and nowhere else', () => {
  const { gripAt } = pageGeometry();
  const box = { w: 760, h: 520, round: 28 }, x = box.w / 2, y = box.h / 2;
  assert.equal(gripAt(x + 2, y + 2, box), 'se');
  assert.equal(gripAt(-x - 2, -y - 2, box), 'nw');
  assert.equal(gripAt(x + 2, -y - 2, box), 'ne');
  assert.equal(gripAt(-x - 2, y + 2, box), 'sw');
  assert.equal(gripAt(x + 12, y + 12, box), 'se', 'its outer edge');
  assert.equal(gripAt(x - 8, y - 8, box), 'se', 'its inner edge');
  for (const [px0, py] of [[x + 13, y], [x - 9, y - 9], [0, 0], [x, 0], [0, y + 2]]) assert.equal(gripAt(px0, py, box), '', `${px0}, ${py}`);
});

test('with no water band, it moves from its glow and anything on its face but the panes and the controls', () => {
  const down = (/window\.addEventListener\('pointerdown', e => \{([^]*?)\n\}\);/.exec(PAGE) || [])[1] || '';
  assert.ok(down, 'the page handles a press on the glass');
  assert.match(down, /!takes\(x, y, glass\)/, 'a press in the glow round the glass counts, as the window takes it');
  assert.match(down, /e\.target\.closest\(SCROLLS\)/, 'pressing Needs you, Plain or the terminal and moving scrolls or selects');
  assert.equal(pageConst('SCROLLS'), "const SCROLLS = '#needs, #plain, #screen';");
  assert.equal(rule('.face').cursor, 'grab', 'the face says it can be moved');
  for (const sel of ['.lines', '.plain']) assert.match(STYLE, new RegExp(`\\n\\s*${escapeRe(sel)} \\{[^}]*cursor:default;`), `${sel} scrolls and selects`);
});

test('the glass and 10 px round it take a click, and so do the grips; past that, clicks fall through to what is behind', () => {
  const { takes } = pageGeometry();
  const box = { w: 512, h: 512, round: 28 }, x = box.w / 2, y = box.h / 2;
  assert.equal(takes(0, 0, box), true, 'the middle');
  assert.equal(takes(x + 10, 0, box), true, 'within 10 px of a side');
  assert.equal(takes(x + 11, 0, box), false, 'past 10 px of a side');
  assert.equal(takes(0, -y - 11, box), false);
  assert.equal(takes(x, y, box), true, 'the corner of the box, outside the rounded glass, is its grip');
  assert.equal(takes(x + 13, y + 13, box), false, 'past the grip');
});

test('an open main orb is a rounded rectangle: its glow, face, Home and Hide follow the corner, and four grips show the resize cursors', () => {
  assert.doesNotMatch(PAGE, /\bcircle\b/i, 'no circle in the page, its words or its drawing');
  assert.doesNotMatch(PAGE, /inCircle|orbView/, 'the hit test is the box\'s');
  assert.equal(rule('.halo')['border-radius'], 'var(--round)', 'the glow follows the glass\'s corner');
  assert.equal(rule('.face')['border-radius'], 'var(--round)');
  for (const sel of ['.home', '.hide']) assert.equal(rule(sel)['border-radius'], '7px', `${sel} is a rounded square`);
  for (const sel of ['.blob', '.face', '.halo', '.home', '.hide']) assert.notEqual(rule(sel)['border-radius'], '50%', sel);
  const grips = [...PAGE.matchAll(/<span class="grip" data-corner="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(grips, ['nw', 'ne', 'sw', 'se']);
  for (const [corner, cursor] of [['nw', 'nwse-resize'], ['se', 'nwse-resize'], ['ne', 'nesw-resize'], ['sw', 'nesw-resize']]) {
    assert.equal(rule(`.grip[data-corner="${corner}"]`).cursor, cursor, corner);
  }
  assert.equal(rule('.grip').width, '20px');
  assert.equal(rule('.grip').height, '20px');
  assert.match(rule('.grip::after').opacity, /^0$/, 'the corner mark shows only on hover');
  assert.ok(/\.grip:hover::after/.test(STYLE), 'the corner mark shows on hover');
});

test('the page drags a grip through the resize doors, at most once a frame, and a double-click makes it square', () => {
  for (const name of ['hub.resize.start', 'hub.resize.drag', 'hub.resize.end', 'hub.resize.square']) assert.ok(SCRIPT.includes(`'${name}'`), name);
  assert.match(pageFunction('sendSize'), /call\('hub\.resize\.drag', \{ dx: [^,]+, dy: [^,]+, square: /, 'each drag is the whole way since the press, and Shift');
  assert.match(SCRIPT, /requestAnimationFrame\(sendSize\)/, 'a drag message waits for the next frame');
  assert.match(SCRIPT, /addEventListener\('dblclick'[^\n]*hub\.resize\.square/, 'a double-click on a grip makes it square');
  assert.match(SCRIPT, /window\.addEventListener\('resize', layout\)/, 'the page lays itself out again from its new size');
});

test('a grip dragged away and back to where it was pressed sends that place, so the size saved is the one shown', () => {
  const source = ['let sizing = null, sizePending = false; const sent = []; const call = (name, payload) => sent.push([name, payload]);', pageFunction('sendSize'),
    'this.out = { sendSize, sent, hold: s => { sizing = s; }, now: () => sizing };'].join('\n');
  const sandbox = {};
  vm.runInNewContext(source, sandbox);
  const { sendSize, sent, hold, now } = sandbox.out;
  hold({ dx: 0, dy: 0, square: false, sent: [0, 0, false] });
  sendSize();
  assert.equal(sent.length, 0, 'nothing moved yet, nothing sent');
  hold({ ...now(), dx: 40, dy: -25 });
  sendSize();
  assert.deepEqual(JSON.parse(JSON.stringify(sent.pop())), ['hub.resize.drag', { dx: 40, dy: -25, square: false }]);
  hold({ ...now(), dx: 0, dy: 0 });
  sendSize();
  assert.deepEqual(JSON.parse(JSON.stringify(sent.pop())), ['hub.resize.drag', { dx: 0, dy: 0, square: false }], 'back at the press is a place too');
  sendSize();
  assert.equal(sent.length, 0, 'the same place is sent once');
});
