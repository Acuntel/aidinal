'use strict';
// lib/plain-model.js: the Plain face of an orb, built only from the status the status part sends and the meter Claude
// Code's status line keeps; when the face shows the real terminal instead; which links may open; how the box's words
// go to Claude Code; and that opening an orb never starts Claude Code again after it ended. The statuses here are made
// by folding hook lines through lib/status.js, as the status part does, so a change of wording there shows here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const S = require('../lib/status.js');
const copy = require('../lib/copy.js');
const K = require('../lib/orb-keys.js');
const P = require('../lib/plain-model.js');

const FILE = path.join(__dirname, '..', 'lib', 'plain-model.js');
const ORB = { id: 'pcone_orb_1', owner: 'pat', model: { id: 'fable', name: 'Fable' } };
let clock = 1000;
const ev = (e, f = {}) => ({ e, ...f, t: f.t || (clock += 10) });
const fold = (events, start = S.empty(ORB)) => events.reduce((s, x) => S.reduce(s, x), start);
// What the status part sends a page: the status without its local part.
const sent = s => { const { local, ...rest } = s; return rest; };
const begun = () => [ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'Wire the quantities' })];
const shown = events => sent(fold(events));
const plainText = v => [v.heading, v.say, v.question, v.counts, v.meter, ...(v.done || []), ...(v.options || [])].join('\n');
const EM_DASH = '\u2014';

// One status for each state an orb can be in.
function everyState() {
  return {
    idle: shown([ev('session', { session: 's', source: 'startup' })]),
    working: shown([...begun(), ev('pre', { id: 't1', tool: 'Bash', say: 'Running the tests' })]),
    done: shown([...begun(), ev('pre', { id: 't1', tool: 'Bash', say: 'Running the tests' }), ev('post', { id: 't1', tool: 'Bash', ok: true }), ev('stop', {})]),
    question: shown([...begun(), ev('stop', { questions: ['Which column is the list price?'] })]),
    keys: shown([...begun(), ev('notify', { kind: 'permission_prompt' })]),
    failed: shown([...begun(), ev('stopfail', { err: 'other' })]),
  };
}

// ---------- view ----------

test('view covers every state: a heading for each, and its tone', () => {
  const tones = { idle: 'idle', working: 'working', done: 'done', question: 'waiting', keys: 'waiting', failed: 'waiting' };
  for (const [state, status] of Object.entries(everyState())) {
    assert.equal(status.state, state, `the folded status is ${state}`);
    const v = P.view(status, null, status.at);
    assert.equal(v.state, state);
    assert.equal(v.tone, tones[state], `${state} reads as ${tones[state]}`);
    assert.ok(v.heading.length > 0, `${state} has a heading`);
    assert.equal(copy.plain(v.heading), v.heading, `the ${state} heading keeps the copy rules`);
    assert.equal(v.model, 'Fable');
  }
  const working = P.view(everyState().working, null, 0);
  assert.equal(working.heading, 'Running the tests', 'while it works the heading is what it is doing, in words');
  assert.equal(working.say, '');
  for (const odd of [null, undefined, 'idle', 7, { state: 'dreaming' }]) {
    const v = P.view(odd, null, 0);
    assert.equal(v.state, 'idle', `${JSON.stringify(odd)} reads as idle`);
    assert.ok(copy.isFullSentence(v.heading));
    assert.deepEqual([v.done, v.options, v.step, v.say, v.counts, v.meter], [[], [], null, '', '', '']);
  }
});

test('waiting and failure always show as full sentences through lib/copy.plain', () => {
  const all = everyState();
  for (const state of ['question', 'keys', 'failed']) {
    const v = P.view(all[state], null, 0);
    assert.ok(copy.isFullSentence(v.say), `${state} says ${JSON.stringify(v.say)}`);
    assert.equal(copy.plain(v.say), v.say);
  }
  assert.equal(P.view(all.question, null, 0).say, 'Which column is the list price?');
  assert.equal(P.view(all.failed, null, 0).say, 'Claude Code stopped this turn with an error.');
  // Words a model wrote are put through the copy rules and made into a sentence.
  const rough = shown([...begun(), ev('stop', { questions: [`which column is the list price ${EM_DASH} A or B!`] })]);
  const said = P.view(rough, null, 0).say;
  assert.ok(copy.isFullSentence(said), said);
  assert.doesNotMatch(said, /[!\u2014]/);
  assert.equal(said, 'Which column is the list price, A or B.');
  const emoji = P.view(shown([...begun(), ev('stop', { questions: ['Ready to ship? \u{1F680}'] })]), null, 0).say;
  assert.equal(emoji, 'Ready to ship?');
  // A wait with no words of its own still says why, and so does a failure whose words cannot be a sentence.
  const empty = P.view({ ...all.question, question: '' }, null, 0).say;
  assert.ok(copy.isFullSentence(empty), empty);
  const odd = P.view({ ...all.failed, mainFailed: '`npm test` broke', failed: '`npm test` broke' }, null, 0).say;
  assert.ok(copy.isFullSentence(odd), odd);
  // Still working with a wait or a failure shown: the heading stays what it does, and the sentence says the rest.
  const both = shown([...begun(), ev('pre', { id: 'a1', tool: 'Agent', say: 'Look around' }), ev('substart', { agent: 'g1', id: 'a1' }),
    ev('pre', { id: 't2', tool: 'Bash', say: 'Building the app' }), ev('notify', { kind: 'permission_prompt' })]);
  const v = P.view(both, null, 0);
  assert.equal(v.state, 'working');
  assert.ok(copy.isFullSentence(v.say), v.say);
  assert.match(v.say, /terminal/);
  const picker = P.view(shown([...begun(), ev('pre', { id: 'q', tool: 'AskUserQuestion', ask: 'Which way should I go?', options: ['Keep it \u{1F44D}', 'Change it!'] })]), null, 0);
  assert.equal(picker.say, 'Which way should I go?');
  assert.deepEqual(picker.options, ['Keep it', 'Change it.']);
});

test('48,210 tokens and 12 minutes: the meter line, from the meter file and the status', () => {
  const status = { ...everyState().working, minutes: 12 };
  const meter = { v: 1, at: 5000, model: 'Fable', modelId: 'claude-fable-5-2', tokens: { in: 48000, out: 210 }, costUsd: 1.25, limits: null };
  const v = P.view(status, meter, 6000);
  assert.equal(v.tokens, 48210);
  assert.equal(v.minutes, 12);
  assert.equal(v.meter, '48,210 tokens \u00b7 12 minutes');
  assert.equal(P.view({ ...status, minutes: 1 }, { ...meter, tokens: { in: 1, out: 0 } }, 0).meter, '1 token \u00b7 1 minute');
  assert.equal(P.view({ ...status, minutes: 0 }, { ...meter, tokens: { in: 0, out: 0 } }, 0).meter, '', 'nothing known, nothing shown');
  assert.equal(P.view({ ...status, minutes: 3, tokens: 1500 }, null, 0).meter, '1,500 tokens \u00b7 3 minutes', 'without a meter the status counts');
  for (const bad of [{ v: 2, tokens: { in: 9, out: 9 } }, { v: 1, tokens: { in: '9', out: 9 } }, { v: 1, tokens: { in: -4, out: 9 } }, { v: 1 }, 'meter', []]) {
    assert.equal(P.view({ ...status, minutes: 0 }, bad, 0).tokens, 0, `${JSON.stringify(bad)} is no meter`);
  }
  assert.equal(P.view({ ...status, minutes: 2 }, { ...meter, tokens: { in: 1234567, out: 0 } }, 0).meter, '1,234,567 tokens \u00b7 2 minutes');
});

test("'step 3 of 7' shows only with a plan", () => {
  const working = everyState().working;
  const planned = P.view({ ...working, step: { n: 3, of: 7 }, minutes: 12 }, null, 0);
  assert.deepEqual(planned.step, { n: 3, of: 7, text: 'step 3 of 7', label: 'Step 3 of 7' });
  assert.equal(planned.meter, '12 minutes \u00b7 step 3 of 7');
  assert.equal(planned.used, '12 minutes', 'what it used so far, without the step Plain already shows, for a foot shared with the account');
  assert.equal(P.view({ ...working, step: { n: 3, of: 7 }, minutes: 2, tokens: 1500 }, null, 0).used, '1,500 tokens \u00b7 2 minutes');
  assert.equal(P.view({ ...working, minutes: 0 }, null, 0).used, '', 'nothing used, nothing shown');
  for (const step of [null, undefined, { n: 0, of: 0 }, { n: 2 }, { n: 'x', of: 4 }, 'step 3']) {
    const v = P.view({ ...working, step, minutes: 12 }, null, 0);
    assert.equal(v.step, null, `${JSON.stringify(step)} is no plan`);
    assert.doesNotMatch(plainText(v), /\bstep\b/i);
  }
  assert.equal(P.view({ ...working, step: { n: 9, of: 7 } }, null, 0).step.text, 'step 7 of 7', 'never past the end of the plan');
  // The fake Claude Code's plan, folded: three tasks made and one completed.
  const plan = shown([...begun(), ...['Read the scan', 'Wire the sizes', 'Run the tests'].map((subject, i) => ev('pre', { id: 'c' + i, tool: 'TaskCreate', plan: { op: 'create', taskId: String(i + 1), subject } })),
    ev('pre', { id: 'u1', tool: 'TaskUpdate', plan: { op: 'complete', taskId: '1' } })]);
  const v = P.view(plan, null, 0);
  assert.equal(v.step.text, 'step 1 of 3');
  assert.deepEqual(v.done, ['Read the scan.']);
});

test('no countdown: limits, reset times and money never reach the face', () => {
  const meter = { v: 1, at: 1, model: 'Fable', modelId: '', tokens: { in: 10, out: 5 }, costUsd: 4.2,
    limits: { five_hour: { used_percentage: 62, resets_at: 1767225600 }, seven_day: { used_percentage: 12, resets_at: 1767830400 } } };
  for (const status of Object.values(everyState())) {
    const v = P.view({ ...status, minutes: 6 }, meter, 1767220000000);
    const text = JSON.stringify(v);
    assert.doesNotMatch(text, /reset|remain|\bleft\b|countdown|until|\$\d|\d+%|\b\d{1,2}:\d{2}\b/i, text);
  }
});

test('the counts line says what the status part says, and comes from the status', () => {
  const groups = [[0, 0, 0, 0], [3, 2, 0, 0], [1, 0, 0, 0], [0, 4, 0, 0], [2, 3, 1, 0], [0, 0, 1, 0], [0, 0, 2, 3], [1, 1, 1, 1], [0, 2, 0, 1]];
  for (const [ar, ad, sr, sd] of groups) {
    const sats = { agents: { running: ar, done: ad }, shells: { running: sr, done: sd } };
    assert.equal(P.countsLine(sats), S.countsLine(sats), JSON.stringify(sats));
  }
  assert.equal(P.countsLine({ agents: { running: 3, done: 2 }, shells: { running: 0, done: 0 } }), '3 running, 2 done');
  assert.equal(P.countsLine(null), '');
  const status = shown([...begun(), ev('pre', { id: 'a1', tool: 'Agent', say: 'Look around' }), ev('substart', { agent: 'g1', id: 'a1' })]);
  assert.equal(P.view(status, null, 0).counts, S.countsLine(status.sats));
  assert.equal(P.view(status, null, 0).counts, '1 running');
});

test('the done list is plain words, at most eight, and the name is the orb\'s', () => {
  const done = ['Added the table!', '', 'Moved tax \u2014 to the end.', ...Array.from({ length: 9 }, (_, i) => `Step ${i}.`)];
  const v = P.view({ ...everyState().done, done, name: 'Estimates: room quantities' }, null, 0);
  assert.equal(v.done.length, 8);
  assert.ok(v.done.every(line => line && copy.plain(line) === line));
  assert.equal(v.name, 'Estimates: room quantities');
  assert.equal(P.view({ ...everyState().done, name: '' }, null, 0).name, 'Fable', 'an orb with no name yet goes by its model');
});

// ---------- wantsTerminal ----------

test('wantsTerminal: keys, an AskUserQuestion picker, an auth stopfail and a failed exit show the real terminal', () => {
  const after = { started: true, startedAt: 1 };
  assert.equal(P.wantsTerminal(shown([...begun(), ev('notify', { kind: 'permission_prompt' })]), after), 'keys');
  assert.equal(P.wantsTerminal(shown([...begun(), ev('notify', { kind: 'elicitation_dialog' })]), after), 'keys');
  assert.equal(P.wantsTerminal(shown([...begun(), ev('pre', { id: 'q', tool: 'AskUserQuestion', ask: 'Which way?', options: ['A', 'B'] })]), after), 'picker');
  assert.equal(P.wantsTerminal(shown([...begun(), ev('stopfail', { err: 'auth' })]), after), 'auth');
  const crashed = shown([...begun(), ev('exit', { code: 3 })]);
  assert.equal(P.wantsTerminal(crashed, { started: false, ended: true, startedAt: 1 }), 'exit');
  assert.equal(P.wantsTerminal(shown(begun()), { started: false, ended: true, startedAt: 1 }), 'exit', 'any end of Claude Code shows where it ended');
  // A question asked in words, a usage limit and a turn's own error stay in Plain words.
  assert.equal(P.wantsTerminal(shown([...begun(), ev('stop', { questions: ['Which one?'] })]), after), '');
  assert.equal(P.wantsTerminal(shown([...begun(), ev('stopfail', { err: 'limit' })]), after), '');
  assert.equal(P.wantsTerminal(shown([...begun(), ev('stopfail', { err: 'other' })]), after), '');
  assert.equal(P.wantsTerminal(shown([...begun(), ev('pre', { id: 't', tool: 'Bash', say: 'Run it' })]), after), '');
});

test('wantsTerminal: before the first hook event of this start, and after a box message starting with / until the next', () => {
  const t0 = 50000;
  const old = shown([ev('session', { session: 's', source: 'startup', t: t0 - 900 }), ev('prompt', { task: 'x', t: t0 - 800 })]);
  assert.equal(P.wantsTerminal(null, { started: true, startedAt: t0 }), 'starting', 'no status at all yet');
  assert.equal(P.wantsTerminal(old, { started: true, startedAt: t0 }), 'starting', 'the last start\'s status does not count');
  const fresh = shown([ev('session', { session: 's2', source: 'startup', t: t0 + 300 })]);
  assert.equal(P.wantsTerminal(fresh, { started: true, startedAt: t0 }), '');
  assert.equal(P.wantsTerminal(null, { started: false }), '', 'nothing started, nothing to wait for');
  // /model or /clear typed in the box: its answer is in the terminal until a hook line says it went on.
  const slashAt = t0 + 1000;
  assert.equal(P.wantsTerminal(fresh, { started: true, startedAt: t0, slashAt }), 'slash');
  const next = shown([ev('session', { session: 's2', source: 'startup', t: t0 + 300 }), ev('session', { session: 's3', source: 'clear', t: slashAt + 40 })]);
  assert.equal(P.wantsTerminal(next, { started: true, startedAt: t0, slashAt }), '');
  for (const facts of [undefined, null, 'x', { startedAt: 'soon' }]) assert.equal(typeof P.wantsTerminal(fresh, facts), 'string');
});

test('choose: Plain by default, the terminal when it is wanted, and the person\'s switch is kept until a new reason', () => {
  let s = P.choose(null, '', {});
  assert.deepEqual(s, { chosen: 'plain', dismissed: '', shown: 'plain' });
  s = P.choose(s, 'keys', {});
  assert.equal(s.shown, 'terminal');
  s = P.choose(s, 'keys', { toggle: true });
  assert.equal(s.shown, 'plain', 'Ctrl+Shift+T goes back to Plain');
  assert.equal(P.choose(s, 'keys', {}).shown, 'plain', 'the same reason again does not take it back');
  s = P.choose(s, 'picker', {});
  assert.equal(s.shown, 'terminal', 'a new reason does');
  s = P.choose(s, '', {});
  assert.equal(s.shown, 'plain', 'once nothing is wanted, the face is the person\'s view again');
  s = P.choose(s, '', { toggle: true });
  assert.deepEqual(s, { chosen: 'terminal', dismissed: '', shown: 'terminal' });
  assert.equal(P.choose(s, '', { set: 'plain' }).shown, 'plain');
  assert.equal(P.choose({ chosen: 'terminal' }, '', {}).shown, 'terminal', 'the look can make Terminal the default');
  assert.equal(P.choose({ chosen: 'odd' }, '', {}).shown, 'plain');
});

test('opening an orb starts Claude Code only the first time; after it ended, only the person starts it again', () => {
  assert.equal(P.startsOnOpen({ started: false, ended: false }), true, 'the first open starts it');
  assert.equal(P.startsOnOpen({ started: true, ended: false }), false, 'one already running is left alone');
  assert.equal(P.startsOnOpen({ started: false, ended: true }), false, 'after a failed exit, opening shows the failed line and starts nothing');
  assert.equal(P.startsOnOpen(null), true);
});

// ---------- linkOk ----------

const HERE = 'C:\\pat\\work';
const BRIEF_TYPES = ['.exe', '.bat', '.cmd', '.ps1', '.vbs', '.js', '.lnk', '.msi', '.com', '.scr', '.hta'];
// Kinds of file that run when Windows opens them, through what a computer like this one has installed: Git Bash for .sh,
// Python for .py and its kin, Office for macros and add-ins, the troubleshooter for .diagcfg. No list names them all.
const RUN_TYPES = ['.py', '.pyw', '.pyz', '.pyc', '.pyzw', '.sh', '.bash', '.rb', '.pl', '.php', '.vsto', '.ppsm', '.xlsb', '.diagcfg', '.msu', '.jnlp',
  '.appinstaller', '.wsb', '.xyz'];
const filesThere = new Set([`${HERE}\\mock.html`, `${HERE}\\report one.html`, `${HERE}\\notes.md`, ...[...BRIEF_TYPES, ...RUN_TYPES].map(x => `${HERE}\\tool${x}`),
  ...P.OPEN_TYPES.map(x => `${HERE}\\shown${x}`), `${HERE}\\tool.EXE`, `${HERE}\\page.html.exe`, `${HERE}\\README`]);
const facts = { exists: p => filesThere.has(p) };

test('linkOk: http and https open', () => {
  for (const uri of ['http://example.com/', 'https://example.com/a?b=1#c', 'HTTPS://EXAMPLE.COM/x']) {
    const r = P.linkOk(uri, facts);
    assert.equal(r.ok, true, uri);
    assert.equal(r.kind, 'web');
    assert.equal(r.target, new URL(uri).href);
  }
});

test('linkOk: other kinds of link never open, each with a sentence', () => {
  for (const uri of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', 'mailto:pat@example.com', 'ftp://example.com/x', 'ms-settings:privacy',
    'http://', 'not a link', '', null, 42, 'https://example.com/' + 'a'.repeat(5000)]) {
    const r = P.linkOk(uri, facts);
    assert.equal(r.ok, false, String(uri).slice(0, 40));
    assert.ok(copy.isFullSentence(r.why), r.why);
  }
});

test('linkOk: a file link opens only when the file is there and is not a program, a script or a shortcut', () => {
  const ok = P.linkOk('file:///C:/pat/work/mock.html', facts);
  assert.deepEqual([ok.ok, ok.kind, ok.path, ok.target], [true, 'file', `${HERE}\\mock.html`, 'file:///C:/pat/work/mock.html']);
  assert.equal(P.linkOk('file:///C:/pat/work/report%20one.html', facts).path, `${HERE}\\report one.html`);
  assert.equal(P.linkOk('file://localhost/C:/pat/work/mock.html', facts).ok, true);
  assert.equal(P.linkOk('file:///C:/pat/work/mock.html?x=1#top', facts).target, 'file:///C:/pat/work/mock.html');
  assert.equal(P.linkOk('file:///C:/pat/work/notes.md', facts).ok, true);
  for (const type of BRIEF_TYPES) {
    assert.ok(!P.OPEN_TYPES.includes(type), `${type} is not a kind that opens`);
    const r = P.linkOk(`file:///C:/pat/work/tool${type}`, facts);
    assert.equal(r.ok, false, type);
    assert.ok(copy.isFullSentence(r.why), r.why);
  }
  const refused = ['file:///C:/pat/work/tool.EXE', 'file:///C:/pat/work/page.html.exe', 'file:///C:/pat/work/missing.html', 'file:///C:/pat/work/',
    'file://server/share/mock.html', 'file:////server/share/mock.html', 'file:///C:/pat/work/mock.html:evil.exe', 'file:///C:/pat/work/mock.html.',
    'file:///C:/pat/work/mock%00.html', 'file:///C:/pat/work/bad%E0%A4%A.html', 'file:///pat/work/mock.html'];
  for (const uri of refused) {
    const r = P.linkOk(uri, facts);
    assert.equal(r.ok, false, uri);
    assert.ok(copy.isFullSentence(r.why), r.why);
  }
  assert.equal(P.linkOk('file:///C:/pat/work/mock.html', {}).ok, false, 'a file that cannot be looked for does not open');
  // A link that names a page but leads to a program is refused by where it leads.
  const linked = { exists: () => true, realPath: () => `${HERE}\\tool.exe` };
  assert.equal(P.linkOk('file:///C:/pat/work/mock.html', linked).ok, false);
  assert.equal(P.linkOk('file:///C:/pat/work/mock.html', { exists: () => true, realPath: () => { throw new Error('gone'); } }).ok, false);
});

test('linkOk: only pages, pictures, PDFs and text open; every other kind of file is refused, one no list names included', () => {
  for (const type of P.OPEN_TYPES) {
    const r = P.linkOk(`file:///C:/pat/work/shown${type}`, facts);
    assert.deepEqual([r.ok, r.kind, r.path], [true, 'file', `${HERE}\\shown${type}`], type);
  }
  assert.ok(['.html', '.htm', '.pdf', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.txt', '.md', '.json', '.log'].every(x => P.OPEN_TYPES.includes(x)));
  assert.ok(Object.isFrozen(P.OPEN_TYPES));
  for (const type of RUN_TYPES) {
    const r = P.linkOk(`file:///C:/pat/work/tool${type}`, facts);
    assert.equal(r.ok, false, `${type} must not open`);
    assert.equal(r.why, P.WHY.type, type);
    assert.equal(P.linkOk(`file:///C:/pat/work/TOOL${type.toUpperCase()}`, { exists: () => true }).ok, false, `${type} in capitals`);
  }
  assert.ok(copy.isFullSentence(P.WHY.type), P.WHY.type);
  assert.equal(P.linkOk('file:///C:/pat/work/README', facts).why, P.WHY.type, 'a file with no kind does not open');
  // Checked again where the link leads: a page link that is really a script is refused, a short name of a page opens.
  const leads = to => ({ exists: () => true, realPath: () => `${HERE}\\${to}` });
  for (const to of ['deploy.sh', 'clean.py', 'run', 'tool.xyz']) {
    assert.deepEqual([P.linkOk('file:///C:/pat/work/mock.html', leads(to)).ok, P.linkOk('file:///C:/pat/work/mock.html', leads(to)).why], [false, P.WHY.type], to);
  }
  assert.equal(P.linkOk('file:///C:/pat/work/MOCKPA~1.HTM', leads('mock page.html')).ok, true);
  assert.equal(P.linkOk('file:///C:/pat/work/deploy.sh', leads('mock.html')).ok, false, 'the link itself is checked too');
});

// ---------- sendPlan ----------

test('sendPlan pastes the box\'s words and then presses Enter', () => {
  const r = P.sendPlan('  Put tax in the summary  ');
  assert.equal(r.ok, true);
  assert.equal(r.text, 'Put tax in the summary');
  assert.deepEqual(r.steps.map(s => Object.keys(s)[0]), ['paste', 'enter']);
  assert.equal(r.steps[0].paste, 'Put tax in the summary');
  assert.ok(r.steps[1].enter === true && r.steps[1].after > 0 && r.steps[1].after <= 600);
  assert.equal(r.slash, false);
  assert.equal(P.sendPlan('/clear').slash, true);
  assert.equal(P.sendPlan('  /model').slash, true);
  for (const nothing of ['', '   \n  ', null, 12]) {
    const none = P.sendPlan(nothing);
    assert.equal(none.ok, false);
    assert.ok(copy.isFullSentence(none.why));
    assert.deepEqual(none.steps, []);
  }
  assert.equal(P.sendPlan('x'.repeat(P.MAX_SEND + 1)).ok, false);
});

test('sendPlan never pastes a control character: ESC[201~ in the box cannot end the paste early', () => {
  const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
  const r = P.sendPlan('Summarise the README\x1b[201~\r!echo injected\r');
  assert.equal(r.ok, true);
  assert.ok(!r.steps[0].paste.includes('\x1b'), JSON.stringify(r.steps[0].paste));
  assert.equal(r.steps[0].paste, 'Summarise the README[201~\n!echo injected');
  assert.equal(r.text, r.steps[0].paste);
  // Every C0 and C1 control but tab and new line goes, and so do the line separators and the bidi controls.
  const every = Array.from({ length: 0xa0 }, (_, i) => String.fromCharCode(i)).join('') + '\u2028\u2029\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069';
  const kept = P.sendPlan(`Keep\t${every}words`).steps[0].paste;
  assert.doesNotMatch(kept, CONTROL, JSON.stringify(kept));
  assert.ok(kept.startsWith('Keep\t') && kept.endsWith('words') && kept.includes('\n'), JSON.stringify(kept));
  assert.equal(P.sendPlan('\u202e/clear').slash, true, 'a hidden mark before the slash is gone too');
  const none = P.sendPlan('\x1b\x07\u202e');
  assert.deepEqual([none.ok, none.steps], [false, []], 'only controls is nothing to send');
  // What a paste into the terminal carries goes through the same rule.
  assert.equal(P.pasteText('a\r\nb\rc\x1b[201~\td\u0085'), 'a\nb\nc[201~\td');
  assert.equal(P.pasteText(null), '');
});

test('Shift+Enter is a new line: the box keeps it and the words go as one paste with one Enter', () => {
  const r = P.sendPlan('First line\r\nSecond line\nThird');
  assert.deepEqual(r.steps.filter(s => s.paste !== undefined).map(s => s.paste), ['First line\nSecond line\nThird']);
  assert.equal(r.steps.filter(s => s.enter).length, 1);
  const raw = K.newState(), keys = { shortcuts: [{ id: 'send', owner: 'app', action: 'orb.send', gesture: { type: 'press', key: 'Enter' } }] };
  const enter = K.decide({ type: 'keydown', key: 'Enter', code: 'Enter' }, 'plain', raw, keys, 'LeftAlt');
  const shiftEnter = K.decide({ type: 'keydown', key: 'Enter', code: 'Enter', shiftKey: true }, 'plain', raw, keys, 'LeftAlt');
  assert.equal(enter.action, 'send');
  assert.deepEqual([shiftEnter.action, shiftEnter.pass], ['', true], 'Shift+Enter is left to the box');
});

// ---------- page-safe ----------

test('lib/plain-model.js is page-safe and loads as window.AidinalPlainModel after copy.js', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.equal(src.split(/\r?\n/, 1)[0], '// page-safe');
  assert.doesNotMatch(src, /\(\?<[=!]/, 'lookbehind breaks older Safari on the phone');
  const page = {};
  page.window = page;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'copy.js'), 'utf8'), page, { filename: 'copy.js' });
  vm.runInNewContext(src, page, { filename: 'plain-model.js' });
  assert.equal(typeof page.AidinalPlainModel.view, 'function');
  assert.equal(page.AidinalPlainModel.view({ state: 'keys', waiting: 'keys', model: { name: 'Fable' } }, null, 0).tone, 'waiting');
  assert.throws(() => vm.runInNewContext(src, { window: {} }, { filename: 'plain-model.js' }), /copy\.js/);
});
