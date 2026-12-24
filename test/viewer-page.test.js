'use strict';
// web/viewer.js on its own, in plain Node: render draws a helper's viewer, a teammate's orb card and the Suggest box from
// data alone, the orb's account menu and usage lines draw from P13's doors and hide when they are absent, the Live panel,
// and the pages' own helpers. Split from test/viewer-part.test.js, which tests the part behind these pages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const VIEW = require('../web/viewer.js');
const { ORB_ID, NOW } = require('./fixtures/viewer-part/rig');

// ---------- web/viewer.js ----------

const SAT_VIEW = {
  as: 'sat', id: 'toolu_bg1', kind: 'shell', kindWord: 'shell', state: 'running', running: true, label: 'A shell is running. Run the build.', heading: 'Run the build <now>.',
  minutes: 3, model: '', step: null, done: ['Compiled the pages.'], touching: ['apps/web/build.ts'], orb: { name: 'Estimates: room quantities', model: 'Fable' },
  color: '#E2620E', glow: 'working', stop: { how: 'interrupt', say: 'Stopping this shell also stops the orb\'s current turn.', offer: [] }, terminal: 'after',
};

test('render draws a helper\'s viewer: both views, its Plain words escaped, how long it ran, what it touches and Stop', () => {
  const html = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain' });
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>Plain</);
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>Terminal</);
  assert.match(html, /Run the build &lt;now&gt;\./);
  assert.doesNotMatch(html, /<now>/);
  assert.match(html, /Compiled the pages\./);
  assert.match(html, /Shell · running · 3 minutes/);
  assert.match(html, /<p class="touch">Touching build\.<\/p>/, 'a file is named by its words, never its path');
  assert.doesNotMatch(html, /apps\/web|build\.ts/);
  const many = VIEW.render({ as: 'sat', sat: { ...SAT_VIEW, touching: ['estimates/tax.ts', 'estimates/price-book.ts', 'a1b2c3.js', 'web/roomList.js', 'x/y/z.md'] }, tab: 'plain' });
  assert.match(many, /<p class="touch">Touching tax, price book, room list and 2 more\.<\/p>/);
  const unnamed = VIEW.render({ as: 'sat', sat: { ...SAT_VIEW, touching: ['a1b2.js', 'c3d4.ts'] }, tab: 'plain' });
  assert.match(unnamed, /<p class="touch">Touching 2 files\.<\/p>/);
  assert.match(html, /data-act="stop"/);
  assert.match(html, /Stopping this shell also stops the orb&#39;s current turn\./);
  assert.match(html, /Estimates: room quantities/);
  const term = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'terminal' });
  assert.match(term, /aria-selected="true"[^>]*>Terminal</);
  assert.match(term, /Read only/);
});

test('render shows what Stop answered: a question for the whole orb, offers, and Resume', () => {
  const ask = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain', stop: { ask: 'Stop the whole orb?', offer: [] } });
  assert.match(ask, /Stop the whole orb\?/);
  assert.match(ask, /data-act="stop-orb-yes"/);
  const offers = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain', stop: { why: 'This shell is part of a workflow.', offer: [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb', id: ORB_ID }] } });
  assert.match(offers, /data-act="stop-other" data-id="wf1"[^>]*>Stop its workflow</);
  assert.match(offers, /data-act="stop-orb"[^>]*>Stop the whole orb</);
  const resume = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain', stop: { said: 'The orb stopped.', offer: [{ kind: 'resume' }] } });
  assert.match(resume, /data-act="resume"[^>]*>Resume</);
  assert.equal(VIEW.render({ as: 'sat', sat: { error: 'That helper is no longer on the map.' } }).includes('That helper is no longer on the map.'), true);
});

const PEER = { as: 'card', person: { id: 'lee', name: 'Lee', color: '#e3a6ff', online: true }, color: '#7C3AED',
  orb: { name: 'Romo: owner report', model: { id: 'opus', name: 'Opus' }, state: 'working', minutes: 14, step: { n: 3, of: 5 }, doing: 'Writing the Monday summary',
    done: ['Pulled last week\'s jobs.'] },
  view: { heading: 'Writing the Monday summary', step: { n: 3, of: 5, label: 'Step 3 of 5' }, done: ['Pulled last week\'s jobs.'], say: '', tone: 'working' }, sent: [] };

// Sam, 2026-12-11: a teammate's orb carries its owner's name in their own colour, as a small chip beside its title.
const OWNER_CHIP = '<span class="owner" style="--who:#e3a6ff">Lee</span>';

test('render draws a teammate\'s orb card in Plain only, with its owner\'s name in their colour, Suggest and Start mine', () => {
  const html = VIEW.render(PEER);
  assert.ok(html.includes(`<header class="who">${OWNER_CHIP}<span class="lock">View only</span>`), 'the owner\'s chip leads the card');
  assert.match(html, /Romo: owner report/);
  assert.match(html, /Opus · working · 14 min/);
  // Its Plain is the feed from its public view (PF1, 2026-12-12): what it finished, its plan as blocks, what it does now.
  assert.match(html, /<div class="fd-card" id="cardFeed"><p class="fd-st ok">Pulled last week&#39;s jobs\.<\/p><div class="fd-plan">.*<span class="fd-num">3 of 5<\/span><\/span><\/div><p class="fd-st run">Writing the Monday summary<\/p><\/div>/);
  assert.doesNotMatch(html, /It is working|fd-you/);
  assert.match(html, /data-act="suggest"[^>]*>Suggest a change</);
  assert.match(html, /data-act="start-mine"[^>]*>Start my own from this</);
  assert.match(html, /You can look and suggest\. Only Lee types into this orb\./);
  assert.doesNotMatch(html, /Terminal/);
  assert.match(VIEW.render({ as: 'card', gone: true, say: 'Lee\'s orb is not on the map now.' }), /Lee&#39;s orb is not on the map now\./);
  assert.ok(VIEW.render({ ...PEER, person: { ...PEER.person, color: 'red;background:url(x)' } }).includes('<span class="owner" style="--who:#9fb4ac">Lee</span>'), 'only a #rrggbb colour reaches a style');
  assert.ok(VIEW.render({ ...PEER, person: { id: 'x', name: '' } }).includes('<span class="owner" style="--who:#9fb4ac">Its owner</span>'));
});

test('a teammate\'s orb at rest carries its owner\'s name in their colour beside its title, and its state under it', () => {
  const small = VIEW.render({ ...PEER, as: 'peer' });
  assert.ok(small.includes(`<span class="tline"><b>Romo: owner report</b>${OWNER_CHIP}</span><small class="working">Opus · working</small>`));
  assert.doesNotMatch(small, /class="dot"/, 'the owner is named, not only dotted');
  assert.doesNotMatch(small, /Suggest a change/);
  assert.match(small, /<span title="Romo: owner report\. Lee&#39;s orb\. Opus · working\.">/, 'hovering a teammate\'s tag shows its whole title and whose it is');
  const long = 'Rebuild the estimates tab around rooms and line items for the whole team';
  assert.match(VIEW.render({ ...PEER, as: 'peer', orb: { ...PEER.orb, name: long } }), new RegExp(`<span title="${long}\\.`), 'a long title is whole on hover');
  assert.match(VIEW.render({ ...PEER, as: 'peer', orb: { ...PEER.orb, state: 'question' } }), /<small class="needs">Opus · needs Lee<\/small>/, 'its state lights its line, as on your own orbs');
  assert.match(VIEW.render({ ...PEER, as: 'peer', orb: { ...PEER.orb, state: 'done' } }), /<small>Opus · done<\/small>/);
  const numbered = VIEW.render({ ...PEER, as: 'peer', orb: { ...PEER.orb, name: '', number: 2 } });
  assert.match(numbered, /<b>Opus 2<\/b>/, 'an orb nothing named is called by its model and the number its own computer gave it');
  assert.match(VIEW.render({ ...PEER, as: 'peer', orb: { ...PEER.orb, name: '', number: 'x' } }), /<b>Opus<\/b>/);
});

test('a helper\'s head row shows the chip the page gives it before Close, and only a known chip', () => {
  const working = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain', chip: { word: 'Working', tone: 'working' } });
  assert.match(working, /<span class="end"><span class="state-chip working">Working<\/span><button type="button" class="rnd" data-act="close"/);
  assert.match(VIEW.render({ as: 'sat', sat: SAT_VIEW, chip: { word: 'Failed', tone: 'failed' } }), /<span class="state-chip failed">Failed<\/span>/);
  assert.match(VIEW.render({ as: 'sat', sat: SAT_VIEW, chip: { word: '<b>', tone: 'needs' } }), /<span class="state-chip needs">&lt;b&gt;<\/span>/);
  for (const chip of [null, { word: 'Working', tone: 'red" onclick="x' }, { word: '', tone: 'working' }, 'Working']) {
    assert.match(VIEW.render({ as: 'sat', sat: SAT_VIEW, chip }), /<span class="end"><button type="button" class="rnd" data-act="close"/, JSON.stringify(chip));
  }
});

test('render draws the Suggest box with what was sent earlier', () => {
  const html = VIEW.render({ ...PEER, suggest: { open: true, text: 'Lead <b>', said: '', why: '' }, sent: [{ text: 'Use the short job names.', at: NOW }] });
  assert.match(html, /Suggest to Lee/);
  assert.match(html, /What should change/);
  assert.match(html, /<textarea[^>]*>Lead &lt;b&gt;<\/textarea>/);
  assert.match(html, /data-act="send"[^>]*>Send to Lee</);
  assert.match(html, /Lee sees it as From you and says yes or no\. Nothing changes in the orb until then\./);
  assert.match(html, /Sent from here/);
  assert.match(html, /Use the short job names\./);
  assert.match(VIEW.render({ ...PEER, suggest: { open: true, text: '', why: 'Write what should change first.' } }), /class="said needs">Write what should change first\./);
});

test('the Suggest box shows the orb as a small drop of its glass, never a dot, says the person\'s own name, and gives the talk hint', () => {
  const html = VIEW.render({ ...PEER, me: { id: 'pat', name: 'Pat' }, hint: 'Hold Right Alt to talk', suggest: { open: true, text: '' } });
  assert.match(html, /<p class="orbline"><canvas class="mini" id="miniGlass" aria-hidden="true"><\/canvas><b>Romo: owner report<\/b>/);
  assert.doesNotMatch(html, /class="dot"/, 'a dot is a person, and this line names an orb');
  assert.match(html, /Lee sees it as From Pat and says yes or no\. Nothing changes in the orb until then\./);
  assert.match(html, /<span class="hint">Hold Right Alt to talk<\/span>/);
});

const ACCOUNTS = { current: 'pat-1', items: [
  { id: 'pat-1', label: 'Pat Max 1', owner: 'pat', group: 'yours', tag: 'Yours, pooled', on: true, signedIn: true, say: '' },
  { id: 'pat-2', label: 'Pat Max 2', owner: 'pat', group: 'yours', tag: 'Yours', on: true, signedIn: true, say: '' },
  { id: 'lee-3', label: 'Lee Max 3', owner: 'lee', group: 'pooled', tag: 'Pooled, from Lee', on: false, signedIn: false, say: 'Lee signs in to this account once on this computer, and then it works here.' },
] };
const PEOPLE = [{ id: 'pat', name: 'Pat', color: '#8ccbff' }, { id: 'lee', name: 'Lee', color: '#e3a6ff' }];
const USAGE = { at: NOW, week: { used: 0.38, resets: NOW + 86400000 }, account: { id: 'pat-1', label: 'Pat Max 1', tag: 'Yours, pooled' },
  windows: [{ key: 'seven_day', label: 'Weekly limit', used: 0.38, resetsAt: 0, say: 'Weekly limit: 38 percent used.', models: ['fable'] }],
  models: [{ model: 'fable', name: 'Fable', tokens: 0, costUsd: 0, limits: [], say: 'No separate limit is reported for it.' }], orb: { tokens: 48210, costUsd: 0, minutes: 6, model: 'fable', account: 'pat-1' } };

test('the account menu and its usage lines draw from the orb.accounts and orb.usage answers', () => {
  const html = VIEW.accountMenu({ accounts: ACCOUNTS, usage: USAGE });
  assert.match(html, /<h4>Yours<\/h4>/);
  assert.match(html, /<h4>Pooled<\/h4>/);
  assert.match(html, /data-account="pat-1"[^>]*aria-checked="true"/);
  assert.match(html, /data-account="pat-2"[^>]*aria-checked="false"/);
  assert.match(html, /data-account="lee-3"[^>]*disabled/);
  assert.match(html, /Yours, pooled/);
  assert.match(html, /Pooled, from Lee/);
  assert.match(html, /This orb is on it\./);
  assert.match(html, /Lee signs in to this account once on this computer, and then it works here\./);
  assert.match(html, /62% left/);
  assert.match(html, /Weekly limit: 38 percent used\./);
  assert.match(html, /Fable: No separate limit is reported for it\./);
  assert.match(html, /This orb has used 48,210 tokens\./);
  assert.match(VIEW.accountPill({ accounts: ACCOUNTS, usage: USAGE }), /Pat Max 1[\s\S]*Yours, pooled[\s\S]*62% left/);
});

const FIVE_WINDOWS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet', 'seven_day_oauth_apps'].map((key, i) => ({ key, label: key, used: i / 10, resetsAt: 0,
  say: `Limit ${key}: ${i * 10} percent used.`, models: [] }));

test('the menu\'s foot is one line, what this orb used, with every limit, each on its own line, behind Limits', () => {
  const usage = { ...USAGE, windows: FIVE_WINDOWS };
  const shut = VIEW.accountMenu({ accounts: ACCOUNTS, usage });
  assert.match(shut, /<div class="usehead"><p class="usesum num">This orb has used 48,210 tokens\.<\/p><button type="button" class="usemore" data-act="limits" aria-expanded="false" aria-controls="uselines">Limits<\/button><\/div>/,
    'a measurement, so it is set in Consolas (the num class)');
  const lines = [...FIVE_WINDOWS.map(w => w.say), 'Fable: No separate limit is reported for it.'];
  assert.ok(shut.includes(`<ul class="uselines" id="uselines" hidden>${lines.map(l => `<li>${l}</li>`).join('')}</ul>`), 'the limits wait behind the button, each window its own line');
  const open = VIEW.accountMenu({ accounts: ACCOUNTS, usage, limits: true });
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, /<ul class="uselines" id="uselines"><li>/);
  const noTokens = VIEW.accountMenu({ accounts: ACCOUNTS, usage: { ...usage, orb: null } });
  assert.match(noTokens, /<p class="usesum num">Limit five_hour: 0 percent used\.<\/p>/, 'without this orb\'s count the first limit stands in');
  const one = VIEW.accountMenu({ accounts: ACCOUNTS, usage: { ...usage, windows: [], models: [] } });
  assert.match(one, /<p class="usesum num">This orb has used 48,210 tokens\.<\/p><\/div>/);
  assert.doesNotMatch(one, /Limits|uselines/, 'nothing to open, no button');
});

test('the account menu and usage lines hide when P13\'s doors are absent', () => {
  const absent = { error: 'Covort has no door called orb.accounts.' };
  assert.equal(VIEW.accountMenu({ accounts: absent, usage: USAGE }), '');
  assert.equal(VIEW.accountPill({ accounts: absent, usage: USAGE }), '');
  assert.equal(VIEW.accountMenu({ accounts: { current: '', items: [] }, usage: null }), '');
  const noUsage = VIEW.accountMenu({ accounts: ACCOUNTS, usage: { error: 'Covort has no door called orb.usage.' } });
  assert.match(noUsage, /Pat Max 1/);
  assert.doesNotMatch(noUsage, /percent used|left|tokens/);
  assert.equal(VIEW.usageLines(null), '');
  assert.equal(VIEW.usageLines({ at: 0, week: null }), '');
  assert.match(VIEW.accountPill({ accounts: ACCOUNTS, usage: null }), /Pat Max 1/);
  assert.doesNotMatch(VIEW.accountMenu({ accounts: ACCOUNTS, usage: USAGE, said: 'Switching restarts the orb.' }), /Switching restarts|class="said"/,
    'what a switch said goes in the orb\'s own line, so the menu never gives up the accounts\' room for it');
});

// When a moment falls, in the words the menu uses: Fri 6 AM, or Fri 6:30 AM.
function resetWords(at) {
  const d = new Date(at), h = d.getHours(), m = d.getMinutes();
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

test('the account the orb is on says when its week starts again', () => {
  const html = VIEW.accountMenu({ accounts: ACCOUNTS, usage: USAGE });
  assert.match(html, new RegExp(`This orb is on it\\. Resets ${resetWords(USAGE.week.resets)}\\.`));
  const at = new Date(2027, 0, 8, 6, 30).getTime();
  assert.match(VIEW.accountMenu({ accounts: ACCOUNTS, usage: { ...USAGE, week: { used: 0.5, resets: at } } }), /This orb is on it\. Resets Fri 6:30 AM\./);
  const unknown = VIEW.accountMenu({ accounts: ACCOUNTS, usage: { ...USAGE, week: { used: 0.5, resets: 0 } } });
  assert.match(unknown, /This orb is on it\.<\/span>/, 'no reset time when the usage gives none');
  assert.doesNotMatch(VIEW.accountMenu({ accounts: { ...ACCOUNTS, current: 'pat-2' }, usage: USAGE }), /Resets/, 'only the account the usage is for');
});

test('each account\'s dot is its owner, in that person\'s colour: on the pill, and on a teammate\'s pooled account in the menu', () => {
  assert.match(VIEW.accountPill({ accounts: ACCOUNTS, usage: USAGE, people: PEOPLE }), /^<span class="dot" style="background:#8ccbff" aria-hidden="true"><\/span><span class="aname">Pat Max 1/);
  assert.match(VIEW.accountPill({ accounts: ACCOUNTS, usage: USAGE }), /class="dot" style="background:#9fb4ac"/, 'an owner with no colour known has the neutral dot');
  const menu = VIEW.accountMenu({ accounts: ACCOUNTS, usage: USAGE, people: PEOPLE });
  assert.match(menu, /data-account="lee-3"[^>]*>.*?<span class="chip"><span class="dot" style="background:#e3a6ff" aria-hidden="true"><\/span>Pooled, from Lee<\/span>/);
  assert.match(menu, /data-account="pat-2"[^>]*>.*?<span class="chip">Yours<\/span>/, 'your own accounts carry no dot in the menu');
});

test('the Live panel draws the orb\'s name, Live on screen with its model, what it is doing and Stop', () => {
  const html = VIEW.livePanel({ name: 'Calendar: sync <button>', model: 'Opus', doing: 'Clicking Save on the settings page.' });
  assert.match(html, /Calendar: sync &lt;button&gt;/);
  assert.match(html, /<span class="lmeta num">Live on screen · Opus<\/span>/, 'a measurement line, in Consolas as the Live board draws it');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8'), /\.lmeta\.num \{ font:10\.5px\/1\.3 Consolas,monospace;/);
  assert.match(html, /Clicking Save on the settings page\./);
  assert.match(html, /data-act="live-stop"[^>]*>Stop</);
  assert.match(VIEW.livePanel({}), /It is working on the screen\./);
});

// ---------- the pages' own helpers in web/viewer.js ----------

test('the Suggest box says it is sending, and takes no second send or new words until the answer comes', () => {
  const sending = VIEW.render({ ...PEER, suggest: { open: true, text: 'Lead with the money.', sending: true } });
  assert.match(sending, /<textarea class="words" id="words" rows="3" readonly>Lead with the money\.<\/textarea>/);
  assert.match(sending, /<button type="button" data-act="send" class="primary" disabled>Sending…<\/button>/);
  assert.doesNotMatch(VIEW.render({ ...PEER, suggest: { open: true, text: 'x' } }), /disabled|readonly/);
});

test('the read-only Terminal reads again at once after a capped read, on its beat while it runs, and later each time after a failure', () => {
  assert.equal(VIEW.termNext({ more: true, live: true }), 50);
  assert.equal(VIEW.termNext({ live: true }), 1000);
  assert.equal(VIEW.termNext({ running: true }), 1000);
  assert.equal(VIEW.termNext({ quiet: 3 }), 1000, 'a few reads after it ends, since its output can land just after');
  assert.equal(VIEW.termNext({ quiet: 4 }), -1);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map(fails => VIEW.termNext({ failed: true, running: true, fails })), [1000, 2000, 4000, 8000, 16000, 16000, 16000]);
  assert.deepEqual([1, 3, 4].map(fails => VIEW.termNext({ failed: true, live: true, fails })), [1000, 4000, -1], 'one that was live is tried a few times');
  assert.equal(VIEW.termNext({ failed: true, fails: 1 }), -1, 'nothing running and nothing live: no more reads');
  assert.equal(VIEW.termNext(null), 1000);
});

test('the keyboard goes back to the same control after the face is drawn again', () => {
  assert.equal(VIEW.focusSelector({ id: 'words', act: '' }), '[id="words"]');
  assert.equal(VIEW.focusSelector({ id: '', act: 'stop-other', dataId: 'wf1' }), '[data-act="stop-other"][data-id="wf1"]');
  assert.equal(VIEW.focusSelector({ act: 'suggest' }), '[data-act="suggest"]');
  assert.equal(VIEW.focusSelector({ id: 'a"]b' }), '', 'a name no selector can hold safely is not used');
  assert.equal(VIEW.focusSelector({}), '');
  assert.equal(VIEW.focusSelector(null), '');
});

test('the account menu\'s keys move between the accounts that can be picked, round and round', () => {
  assert.equal(VIEW.menuMove('ArrowDown', 3, -1), 0);
  assert.equal(VIEW.menuMove('ArrowUp', 3, -1), 2);
  assert.equal(VIEW.menuMove('ArrowDown', 3, 2), 0);
  assert.equal(VIEW.menuMove('ArrowUp', 3, 0), 2);
  assert.equal(VIEW.menuMove('ArrowDown', 3, 1), 2);
  assert.equal(VIEW.menuMove('Enter', 3, 1), -1);
  assert.equal(VIEW.menuMove('ArrowDown', 0, -1), -1);
});

test('a switch of account says what happened in a sentence', () => {
  assert.equal(VIEW.switchSaid({ ok: true, did: 'resumed' }), 'The orb is starting again on that account, on the same chat.');
  assert.equal(VIEW.switchSaid({ ok: true, did: 'same' }), 'This orb is already on that account.');
  assert.equal(VIEW.switchSaid({ ok: true, did: 'made-up' }), '');
  assert.equal(VIEW.switchSaid({ ok: false, say: 'That account is not signed in here.' }), 'That account is not signed in here.');
  assert.equal(VIEW.switchSaid({ error: 'Covort has no door called orb.switchAccount.' }), 'Covort has no door called orb.switchAccount.');
  assert.equal(VIEW.switchSaid(null), 'The account could not be switched. Try again in a moment.');
  assert.equal(VIEW.switchSaid({ ok: false }), 'The account could not be switched. Try again in a moment.');
});

test('the orb\'s page tells what waits unsent in Claude Code\'s prompt from what its terminal sends', () => {
  const after = (inputs, status = null) => inputs.reduce((p, d) => VIEW.promptAfter(p, d, status), null);
  const pair = p => [p.unsent, p.sent];
  assert.deepEqual(pair(VIEW.promptAfter(null, '', null)), [false, false]);
  assert.deepEqual(pair(after(['A', 'l', 's', 'o'])), [true, false]);
  assert.deepEqual(pair(after(['ab', '\x7f', '\x7f'])), [false, false], 'typed and erased, it is empty again');
  assert.deepEqual(pair(after(['Also fix the login page', '\r'])), [false, true], 'Enter sends it');
  assert.deepEqual(pair(after(['first line\\', '\r'])), [true, false], 'a backslash before Enter makes a new line and sends nothing');
  assert.deepEqual(pair(after(['draft', '\x03'])), [false, true], 'Ctrl+C clears it');
  assert.deepEqual(pair(after(['line one\rline two'])), [true, true], 'text with an Enter inside sends what came before it');
  assert.deepEqual(pair(after(['\x1b\r'])), [true, false], 'Alt+Enter is a new line');
  assert.equal(after(['\x1b[200~pasted\x1b[201~']).unsent, true, 'a paste');
  assert.equal(after(['\x1b[200~pasted\x1b[201~', ...Array(7).fill('\x7f')]).unsent, true, 'a paste can stand as one mark, so erasing is not counted');
  for (const k of ['\x1b[A', '\x1bOB', '\x1bv', '\x19', '\x12', '\x07']) assert.equal(after([k]).unsent, true, `${JSON.stringify(k)} can put words in`);
  for (const k of ['\x1b', '\x1b[C', '\x1b[D', '\x1b[1;5C', '\x1b[H', '\x1b[F', '\x1b[I', '\x1b[O', '\x1b[Z', '\x1b[12;1R', '\x1b[?1;2c', '\x1b]11;rgb:0000/0000/0000\x1b\\',
    '\x1b[<64;10;5M', '\x0c', '\x0f', '\x02', '\x1b[15~']) {
    assert.equal(after([k]).unsent, false, `${JSON.stringify(k)} moves, switches a mode or answers a query, and leaves the prompt empty`);
  }
  for (const k of ['\x1b[3~', '\x15', '\x17', '\x0b', '\t', '\x1b\x7f']) assert.equal(after([k]).unsent, false, `${JSON.stringify(k)} takes nothing from an empty prompt`);
  assert.equal(after(['ab', '\x15', '\x7f', '\x7f']).unsent, true, 'after Ctrl+U the count is not known, so only sending or clearing empties it');
  // The phone's terminal is typed straight into, so one post often carries Backspaces and letters together.
  assert.deepEqual(pair(after(['teh', '\x7f\x7fhe ', ...Array(4).fill('\x7f')])), [false, false], 'a predictive-bar fix is counted key by key, so erasing it all empties the prompt');
  assert.deepEqual(pair(after(['ab\x7f', '\x7f'])), [false, false], 'a quick Backspace merged with the letter before it');
  assert.deepEqual(pair(after(['fix it', `${'\x7f'.repeat(7)}fix it`, ...Array(6).fill('\x7f')])), [false, false], 'Backspace at the start of the box: the words go and come back');
  assert.deepEqual(pair(after(['draft\x7f\x7f\r'])), [false, true], 'Enter after Backspaces in the same post sends it');
  assert.deepEqual(pair(after(['ab\x08\x08'])), [false, false], 'Ctrl+H is a Backspace too');
  assert.equal(after(['\x1b[200~pasted\x1b[201~', 'x\x7f\x7f\x7f']).unsent, true, 'after a paste the count is not known, so erasing in one post is not counted either');
  assert.equal(after(['ab', 'c\x15']).unsent, true, 'another control key in the post still leaves the count unknown');
  const menu = { waiting: 'keys', options: [] }, picker = { waiting: 'question', options: ['Yes', 'No'] };
  assert.deepEqual(pair(after(['2', '\r'], menu)), [false, false], 'keys on a menu answer it and never reach the prompt');
  assert.deepEqual(pair(VIEW.promptAfter(after(['draft']), '\r', picker)), [true, false], 'Enter on a picker answers it, and the words wait on');
  assert.deepEqual(pair(after(['x', '\r'], { waiting: 'question', options: [] })), [false, true], 'a question asked in words is no menu');
  assert.deepEqual(pair(VIEW.promptAfter(after(['draft']), { clear: true }, null)), [false, true], 'the page cleared it (two quick slashes)');
  assert.deepEqual(pair(VIEW.promptAfter(after(['draft']), { clear: true }, menu)), [true, false]);
  assert.deepEqual(pair(VIEW.promptAfter({ n: -3, exact: 'yes' }, 7, 'busy')), [false, false], 'what it is given is checked');
  assert.ok(Object.isFrozen(after(['a'])));
});

test('the orb\'s page tells the viewer part only when whether words wait changes, or when they were sent or cleared', () => {
  const told = [], tell = x => told.push(x);
  let p = VIEW.promptTold(null, 'ab', null, tell);
  p = VIEW.promptTold(p, 'c', null, tell);
  assert.deepEqual(told, [{ unsent: true, sent: false }], 'one word for the first key, none for the next');
  p = VIEW.promptTold(p, '\r', null, tell);
  p = VIEW.promptTold(p, '\r', null, tell);
  assert.deepEqual(told.slice(1), [{ unsent: false, sent: true }, { unsent: false, sent: true }], 'Enter on an empty prompt still sends what this app typed there');
  p = VIEW.promptTold(p, null, null, tell);
  assert.equal(told.length, 3, 'a start with nothing waiting says nothing');
  p = VIEW.promptTold(VIEW.promptTold(p, 'x', null, tell), null, null, tell);
  assert.deepEqual(told.slice(3), [{ unsent: true, sent: false }, { unsent: false, sent: false }], 'an end takes the prompt with it');
  assert.equal(p.unsent, false);
  assert.doesNotThrow(() => VIEW.promptTold(null, 'y', null, null), 'no one to tell is no fault');
});

test('orb.html tells the viewer part when words are routed by voice into another orb', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8');
  assert.match(page, /await shell\.route\(to\.model\.id, to\.rest\);[^\n]*call\('sat\.prompt', \{ routed: to\.model\.id \}\)/,
    'main.js types routed words with no Enter, so the orb they went to holds them unsent');
});

test('the Live panel\'s words come as text, so the page can change them without drawing the panel again', () => {
  assert.deepEqual(VIEW.liveText({ name: 'Calendar: sync <b>', model: 'Opus', doing: 'clicking Save' }), { name: 'Calendar: sync <b>', doing: 'clicking Save.' });
  assert.deepEqual(VIEW.liveText({ model: 'Opus' }), { name: 'Opus', doing: 'It is working on the screen.' });
  assert.deepEqual(VIEW.liveText({ name: 'Fable 2', doing: 'clicking Send', waiting: true }), { name: 'Fable 2', doing: 'Waiting for your Approve in Needs you.' },
    'while its Approve waits, the panel says so instead of what it was doing');
});

// A stand-in for an element: its text, what it was set to, and the keyboard.
function fakeEl(over = {}) {
  const el = { textContent: '', innerHTML: '', hidden: true, attrs: {}, focused: 0, sets: 0, ...over };
  el.setAttribute = (k, v) => { el.attrs[k] = v; };
  el.focus = () => { el.focused += 1; };
  return el;
}

test('the Live panel\'s words change in place, and only the ones that changed', () => {
  const name = fakeEl({ textContent: 'Calendar: sync button' }), doing = fakeEl({ textContent: 'Clicking Save.' });
  let writes = 0;
  for (const el of [name, doing]) Object.defineProperty(el, 'textContent', { get: () => el.text, set: v => { writes += 1; el.text = v; } });
  name.text = 'Calendar: sync button'; doing.text = 'Clicking Save.';
  const panel = { querySelector: sel => ({ '.lname': name, '.ldoing': doing }[sel] || null) };
  VIEW.liveWords(panel, { name: 'Calendar: sync button', model: 'Opus', doing: 'Typing the event name' });
  assert.deepEqual([name.text, doing.text, writes], ['Calendar: sync button', 'Typing the event name.', 1]);
  VIEW.liveWords({ querySelector: () => null }, { name: 'x' });
});

test('the account doors\' answers come cleaned: a refused door is nothing, and the person\'s own dot stands in for people.colors', async () => {
  const answers = { 'orb.accounts': ACCOUNTS, 'orb.usage': { error: 'Covort has no door called orb.usage.' }, 'people.colors': null };
  const asked = [];
  const got = await VIEW.accountAnswers(async name => { asked.push(name); return answers[name]; }, PEOPLE[0]);
  assert.deepEqual(asked.sort(), ['orb.accounts', 'orb.usage', 'people.colors']);
  assert.deepEqual(got, { accounts: ACCOUNTS, usage: null, people: [PEOPLE[0]] });
  assert.deepEqual((await VIEW.accountAnswers(async name => (name === 'people.colors' ? { people: PEOPLE } : null), null)).people, PEOPLE);
  assert.deepEqual((await VIEW.accountAnswers(async () => null, null)).people, []);
});

test('the account menu opens with the keyboard on the ticked account, and closes', () => {
  const ticked = fakeEl(), first = fakeEl();
  const wrap = fakeEl({ querySelector: sel => (sel === '[aria-checked="true"]' ? ticked : first) }), pill = fakeEl();
  assert.equal(VIEW.menuShow(wrap, pill, '<div class="acmenu"></div>'), true);
  assert.deepEqual([wrap.innerHTML, wrap.hidden, pill.attrs['aria-expanded'], ticked.focused, first.focused], ['<div class="acmenu"></div>', false, 'true', 1, 0]);
  assert.equal(VIEW.menuShow(wrap, pill, ''), false);
  assert.deepEqual([wrap.hidden, pill.attrs['aria-expanded'], wrap.innerHTML], [true, 'false', '<div class="acmenu"></div>'], 'closing leaves the last menu drawn, only hidden');
  const none = fakeEl({ querySelector: sel => (sel === '[aria-checked="true"]' ? null : first) });
  VIEW.menuShow(none, pill, '<div></div>');
  assert.equal(first.focused, 1, 'with none ticked, the first account');
});

test('the account menu\'s keys: Escape asks to close it, Up and Down move between the accounts that can be picked', () => {
  const items = [fakeEl(), fakeEl(), fakeEl()], wrap = { querySelectorAll: sel => (sel === '.acitem:not(:disabled)' ? items : []) };
  const key = k => { const e = { key: k, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; } }; return e; };
  const esc = key('Escape');
  assert.equal(VIEW.menuKey(esc, wrap, items[0]), 'close');
  assert.equal(esc.stopped, 1, 'Escape stays with the menu, and never reaches the orb\'s own keys');
  const down = key('ArrowDown');
  assert.equal(VIEW.menuKey(down, wrap, items[2]), 'moved');
  assert.deepEqual([down.prevented, items[0].focused], [1, 1]);
  const other = key('a');
  assert.equal(VIEW.menuKey(other, wrap, items[0]), '');
  assert.equal(other.prevented, 0);
});

test('a small glass is drawn sized for its light: its water, then its state\'s light, on the canvas given', () => {
  const drawn = [];
  const water = { drawWater: (g, body, o) => { drawn.push(['water', o.extent, o.diameter]); return [[1, 0]]; }, drawGlow: (g, body, glow, o) => { drawn.push(['glow', glow, o.points]); } };
  const canvas = { style: {}, getContext: () => ({}) };
  assert.equal(VIEW.smallGlass(water, canvas, {}, { diameter: 50, gap: 3, blur: 6, width: 1.6, glow: 'working' }), true);
  assert.deepEqual(drawn, [['water', 1 + (3 + 2.2 * 6) / 25, 50], ['glow', 'working', [[1, 0]]]]);
  assert.equal(canvas.style.width, `${(50 * (1 + (3 + 2.2 * 6) / 25)).toFixed(1)}px`);
  assert.equal(VIEW.smallGlass(water, null, {}, { diameter: 50, gap: 3, blur: 6 }), false, 'no canvas, nothing drawn');
  VIEW.smallGlass(water, canvas, {}, { diameter: 18, gap: 1.5, blur: 3, width: 1, glow: '' });
  assert.equal(drawn.length, 3, 'no light for an orb at rest');
});

test('orb.html stays within the 800-line cap', () => {
  const lines = (fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8').match(/\n/g) || []).length;
  assert.ok(lines <= 800, `orb.html has ${lines} lines.`);
});
