'use strict';
// lib/account-switch.js and tools/resume-probe.js: the next account for the same model (yours before pooled, never a
// run-out, signed-out or not-ready one, an offer unless switching by itself is on), and carrying the chat over: --resume
// once through the shared projects folder, else a fresh start from the orb's plain-words summary.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const switcher = require('../lib/account-switch');
const usage = require('../lib/usage');
const statusLib = require('../lib/status');
const probe = require('../tools/resume-probe');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p13-${label}-`));
  temps.push(dir);
  return dir;
}

const NOW = 4102000000000;
const LATER = 4102531200000;
const SESSION = '00000000-0000-4000-8000-000000000031';
const GENERIC = 'This chat moved to another account. Ask me what we were working on, and carry on from there.';
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const MODELS = Object.freeze([
  { id: 'fable', name: 'Fable', kind: 'claude' },
  { id: 'opus', name: 'Opus', kind: 'claude', limitKeys: ['seven_day_opus'] },
]);
const MENU = Object.freeze([
  { id: 'pat-main', label: 'Main', group: 'yours', on: true },
  { id: 'lee-1', label: 'Lee Max', group: 'pooled', on: true },
  { id: 'pat-2', label: 'Pat Max', group: 'yours', on: true },
  { id: 'pat-3', label: 'Pat Pro', group: 'yours', on: false },
  { id: 'pat-4', label: 'Pat Team', group: 'yours', on: true },
]);
const USAGE = usage.merge(usage.empty(), 'pat-2', [{ key: 'seven_day_opus', used: 1, resetsAt: LATER }], NOW);
const READY = Object.freeze({ 'pat-main': true, 'lee-1': true, 'pat-2': true, 'pat-3': true, 'pat-4': false });
const ask = over => switcher.next({ model: 'fable', current: 'pat-main', menu: MENU, usage: USAGE, ready: READY, auto: false, models: MODELS, now: NOW, ...over });

test('next keeps the model and offers your own ready account before a pooled one', () => {
  const r = ask();
  assert.equal(r.action, 'offer');
  assert.equal(r.model, 'fable');
  assert.equal(r.account.id, 'pat-2');
});

test('next skips a run-out, signed-out or not-ready account and the current one, and takes a pooled one when no own one is left', () => {
  const r = ask({ model: 'opus' });
  assert.equal(r.account.id, 'lee-1', 'pat-2 ran out of Opus, pat-3 is signed out and pat-4 needs a first start');
  assert.equal(r.model, 'opus');
  const marked = usage.markOut(USAGE, 'lee-1', 'opus', LATER);
  assert.equal(ask({ model: 'opus', usage: marked }).action, 'wait');
  assert.equal(ask({ current: 'pat-2', model: 'fable' }).account.id, 'pat-main');
});

test('next with no account left means wait, with a sentence that names the model', () => {
  const r = ask({ model: 'opus', ready: { ...READY, 'lee-1': false } });
  assert.deepEqual(r, { action: 'wait', model: 'opus', account: null, say: 'No other account has Opus left, so this orb waits for its own to reset.' });
});

test('next never offers an account just marked out for a dashed model id or one that starts with a digit', () => {
  const menu = [{ id: 'pat-main', label: 'Main', group: 'yours', on: true }, { id: 'pat-1', label: 'Pat Max', group: 'yours', on: true }];
  for (const model of ['sonnet-1m', '4o']) {
    const marked = usage.markOut(usage.empty(), 'pat-1', model, LATER);
    assert.equal(switcher.next({ model, current: 'pat-main', menu, usage: marked, ready: () => true, now: NOW }).action, 'wait', model);
  }
});

test('next switches by itself only when the setting is on, and a ready function works like a table', () => {
  assert.equal(ask({ auto: true }).action, 'switch');
  assert.equal(ask({ auto: true, ready: id => id === 'lee-1' }).account.id, 'lee-1');
});

test('plan resumes once when the chat is in the shared projects folder, else starts fresh from the summary', () => {
  const status = { name: 'Price list update', done: ['Read the price list', 'Changed three prices'], doing: 'Checking the totals', step: { n: 2, of: 4 } };
  const resume = switcher.plan({ canResume: true, status });
  assert.equal(resume.resume, true);
  assert.equal(resume.words, switcher.summaryFor(status), 'the summary is ready in case the resume finds no conversation');
  const fresh = switcher.plan({ canResume: false, status });
  assert.equal(fresh.resume, false);
  assert.match(fresh.words, /^This chat moved to another account\. /);
  assert.ok(fresh.words.includes('Price list update') && fresh.words.includes('Changed three prices') && fresh.words.includes('Checking the totals'));
});

test('plan types nothing when there is no chat to resume and the status holds nothing, and keeps the summary for a chat that exists', () => {
  const empty = { v: 2, name: '', done: [], doing: '', step: null };
  assert.deepEqual(switcher.plan({ canResume: false, status: empty }), { resume: false, words: '' }, 'no prompt the person never wrote');
  assert.deepEqual(switcher.plan({ canResume: false, status: null }), { resume: false, words: '' });
  assert.deepEqual(switcher.plan({ canResume: false, status: { ...empty, done: ['Ran `npm test`'] } }), { resume: false, words: '' }, 'a status with only code in it holds nothing to carry');
  assert.deepEqual(switcher.plan({ canResume: true, status: empty }), { resume: true, words: GENERIC }, 'a chat that exists keeps words ready in case its resume finds no conversation');
});

test('plan types nothing for a new orb whose status holds only the name it got from its model, and the summary once it shows work', () => {
  // The status as the status part keeps it after a new orb's SessionStart line, with no prompt yet.
  const started = statusLib.reduce(statusLib.empty({ id: 'patpc0a1b_orb1_0a01', model: { id: 'sonnet', name: 'Sonnet' } }),
    { t: NOW, e: 'session', session: SESSION, source: 'startup' });
  assert.equal(started.name, 'Sonnet', 'the status part names every orb, a new one after its model');
  assert.deepEqual(switcher.plan({ canResume: false, status: started }), { resume: false, words: '' }, 'no prompt the person never wrote');
  for (const work of [{ done: ['Changed three prices'] }, { doing: 'Checking the totals' }, { step: { n: 2, of: 4 } }]) {
    const p = switcher.plan({ canResume: false, status: { ...started, ...work } });
    assert.equal(p.words, switcher.summaryFor({ ...started, ...work }), JSON.stringify(work));
    assert.match(p.words, /^This chat moved to another account\. Here is where it stood\. The task: Sonnet\./);
  }
});

test('summaryFor leaves out any part with a control character, so nothing typed acts as a key press', () => {
  const status = {
    name: 'Price list\u0003 update', doing: 'Checking\u001b[31m the totals', step: null,
    done: ['Changed three prices', 'Pasted \u001b[201~ the rest', 'Stopped\u0003 here', 'Marked \u202e it', 'Line one\nline two'],
  };
  const words = switcher.summaryFor(status);
  assert.ok(!CONTROLS.test(words), JSON.stringify(words));
  assert.ok(words.includes('Changed three prices') && words.includes('Line one line two'), words);
  for (const gone of ['Price list', 'Checking', 'Pasted', 'Stopped', 'Marked']) assert.ok(!words.includes(gone), `${gone} is left out`);
});

test('a resume that finds no conversation is known by Claude Code\'s own words', () => {
  assert.equal(switcher.resumeFailed('\r\nNo conversation found with session ID: 00000000-0000\r\n'), true);
  assert.equal(switcher.resumeFailed('Resuming the conversation.'), false);
});

test('summaryFor holds plain words and no code', () => {
  const status = {
    name: 'Fix `npm test` in shop', doing: 'Running x = price * 2;', step: null,
    done: ['Edited prices.md', 'Ran {"a":1}', 'Wrote <div>hello</div>', 'Ran $(rm -rf x)', 'Checked the totals'],
    local: { task: 'const a = 1; fix it' },
  };
  const words = switcher.summaryFor(status);
  assert.ok(!/[`{}<>;$=|\\]/.test(words), words);
  assert.ok(words.includes('Edited prices.md') && words.includes('Checked the totals'));
  assert.ok(!words.includes('const a'), 'the person\'s own prompt may hold code, so it is left out');
  assert.ok(words.length <= 1000);
  assert.equal(switcher.summaryFor(null), 'This chat moved to another account. Ask me what we were working on, and carry on from there.');
});

// ---------- tools/resume-probe.js, the hand-run check of resuming across slots ----------

function probeHome() {
  const home = tempDir('probe-home');
  const claude = path.join(home, '.claude');
  const work = path.join(home, 'work');
  const key = work.replace(/[^A-Za-z0-9]/g, '-');
  fs.mkdirSync(path.join(claude, 'projects', key), { recursive: true });
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(claude, 'projects', key, `${SESSION}.jsonl`), '{}\n');
  fs.writeFileSync(path.join(claude, 'settings.json'), '{}');
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark' }));
  fs.mkdirSync(path.join(home, '.claude-accounts', 'account-1'), { recursive: true });
  return { home, work };
}
const sink = () => { let text = ''; return { write: s => { text += s; return true; }, text: () => text }; };

test('resume-probe mirrors the slot, finds the newest chat through the shared projects folder, and starts nothing without --run', async () => {
  const h = probeHome();
  const out = sink(), err = sink();
  const spawned = [];
  const code = await probe.main(['--home', h.home, '--cwd', h.work], { stdout: out, stderr: err, spawn: (...a) => { spawned.push(a); } });
  assert.equal(code, 0, err.text());
  assert.match(out.text(), new RegExp(SESSION));
  assert.match(out.text(), /account-1 sees this chat through the shared projects folder\./);
  assert.match(out.text(), /Nothing was started\. Run it again with --run/);
  assert.deepEqual(spawned, []);
  assert.ok(fs.lstatSync(path.join(h.home, '.claude-accounts', 'account-1', 'projects')).isSymbolicLink());
});

test('resume-probe with --run starts Claude Code on the slot with --resume, in this terminal', async () => {
  const h = probeHome();
  const out = sink(), err = sink();
  const spawned = [];
  const claude = path.join(h.home, 'bin', 'claude.exe');
  const fakeChild = { on: (name, fn) => { if (name === 'exit') setImmediate(() => fn(0)); } };
  const code = await probe.main(['--home', h.home, '--cwd', h.work, '--claude', claude, '--run'], { stdout: out, stderr: err, spawn: (...a) => { spawned.push(a); return fakeChild; } });
  assert.equal(code, 0, err.text());
  assert.equal(spawned.length, 1);
  const [file, args, opts] = spawned[0];
  assert.equal(file, claude);
  assert.deepEqual(args, ['--resume', SESSION]);
  assert.equal(opts.env.CLAUDE_CONFIG_DIR, path.join(h.home, '.claude-accounts', 'account-1'));
  assert.equal(opts.cwd, h.work);
  assert.equal(opts.stdio, 'inherit');
});

test('resume-probe says what is missing in one sentence', async () => {
  const h = probeHome();
  fs.rmSync(path.join(h.home, '.claude-accounts'), { recursive: true });
  const err = sink();
  assert.equal(await probe.main(['--home', h.home, '--cwd', h.work], { stdout: sink(), stderr: err, spawn: () => {} }), 1);
  assert.match(err.text(), /^There is no account-<n> folder in .*\.claude-accounts, so there is no slot to check\.\n$/);
  assert.equal(await probe.main(['--nope'], { stdout: sink(), stderr: sink(), spawn: () => {} }), 1);
});

test('resume-probe takes the slots folder from --slots, as the setting can move it', async () => {
  const h = probeHome();
  const moved = path.join(h.home, 'elsewhere');
  fs.renameSync(path.join(h.home, '.claude-accounts'), moved);
  const out = sink(), err = sink();
  assert.equal(await probe.main(['--home', h.home, '--cwd', h.work, '--slots', moved], { stdout: out, stderr: err, spawn: () => {} }), 0, err.text());
  assert.match(out.text(), /account-1 sees this chat through the shared projects folder\./);
  assert.ok(fs.lstatSync(path.join(moved, 'account-1', 'projects')).isSymbolicLink());
});
