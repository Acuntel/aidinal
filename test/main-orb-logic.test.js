'use strict';
// The main orb's logic without Electron: its chat and the queue that waits for its turn (lib/hub-chat.js), the
// streamed claude -p and what a failed turn means, the brief, model picking (lib/model-pick.js), models.json's good-at,
// cost and limit keys, and the words hub.md gives the main orb.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const chat = require('../lib/hub-chat');
const pick = require('../lib/model-pick');
const usage = require('../lib/usage');
const { isFullSentence } = require('../lib/copy');

const ROOT = path.join(__dirname, '..');
const MODELS = require('../models.json').models;
const SESSION = '0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p16-logic-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const clock = (start = 1000) => { let t = start; return () => (t += 10); };

// ---------- the chat and its queue ----------

test('a message is plain text of 1 to 4,000 characters after trimming, and bad text never throws', () => {
  assert.deepEqual(chat.checkText('  Hello there.  '), { ok: true, text: 'Hello there.' });
  assert.deepEqual(chat.checkText('   '), { ok: false, error: 'Type a message first.' });
  for (const bad of [undefined, null, 42, {}, ['a']]) assert.deepEqual(chat.checkText(bad), { ok: false, error: 'Type a message first.' });
  assert.equal(chat.checkText('x'.repeat(4000)).ok, true);
  assert.deepEqual(chat.checkText('x'.repeat(4001)), { ok: false, error: 'A message holds at most 4,000 characters.' });
  for (const s of Object.values(chat.SAY)) assert.ok(isFullSentence(s), s);
});

test('the chat keeps messages oldest first as the main orb took them, and a message sent while busy waits and goes in order', t => {
  const file = path.join(tempDir(t), 'hub.json');
  const c = chat.createChat({ file, now: clock() });
  const a = c.add('person', 'What is left on the estimates tab?');
  const b = c.add('main', 'Three steps: quantities, notes, then the summary.', { links: ['https://example.com/a'] });
  const q1 = c.enqueue('phone', 'And the calendar?');
  const q2 = c.enqueue('person', 'Then start the tests.');
  assert.deepEqual([a.id, b.id, q1.id, q2.id], [1, 2, 3, 4]);
  assert.deepEqual(c.list().map(m => [m.id, m.who, m.queued]), [[1, 'person', false], [2, 'main', false], [3, 'phone', true], [4, 'person', true]]);
  assert.deepEqual(Object.keys(c.list()[0]).sort(), ['at', 'id', 'queued', 'text', 'who'], 'the phone gets only the contract fields');
  assert.deepEqual(c.list(50, { links: true })[1].links, ['https://example.com/a']);
  assert.equal(c.next().id, 3, 'the oldest waiting message goes first');
  const taken = c.take(3);
  assert.deepEqual([taken.id, taken.who, taken.queued], [3, 'phone', false], 'it keeps its id');
  assert.ok(taken.at > q1.at, 'its time is when it went to the main orb');
  assert.equal(c.take(3), null);
  c.add('main', 'The calendar is done.');
  assert.deepEqual(c.list().map(m => [m.id, m.queued]), [[1, false], [2, false], [3, false], [5, false], [4, true]], 'the ones waiting come last');
  assert.equal(c.queued(), 1);
  // The file holds the formats.md shape: you, hub and phone in the chat, desk and phone in the queue.
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(disk.v, 2);
  assert.deepEqual(disk.chat.map(m => m.who), ['you', 'hub', 'phone', 'hub']);
  assert.deepEqual(disk.queue.map(q => [q.id, q.from]), [[4, 'desk']]);
});

test('the queue and the conversation survive a restart, and only the last 60 messages are kept', t => {
  const file = path.join(tempDir(t), 'hub.json');
  const c = chat.createChat({ file, now: clock() });
  for (let i = 0; i < 70; i++) c.add(i % 2 ? 'main' : 'person', `Message ${i}.`);
  c.enqueue('person', 'Wait for me.');
  c.set({ session: SESSION, account: 'pat-main', pos: { cx: 900, cy: 500 }, space: 'restomo', show: 'mine', chat: 'ignored' });
  const again = chat.createChat({ file, now: clock(99999) });
  const doc = again.doc();
  assert.equal(doc.chat.length, 60);
  assert.equal(doc.chat[0].text, 'Message 10.');
  assert.deepEqual([doc.session, doc.account, doc.pos, doc.space, doc.show], [SESSION, 'pat-main', { cx: 900, cy: 500 }, 'restomo', 'mine']);
  assert.deepEqual(again.next().text, 'Wait for me.');
  assert.equal(again.add('main', 'Back.').id, 72, 'ids only grow');
  assert.equal(again.list().length, 50, 'the default limit is 50');
  assert.equal(again.list(500).length, 61, 'at most 200, here all 60 kept and the one waiting');
  assert.equal(again.list(3).length, 3);
  for (const odd of [0, -2, 2.5, 'x', null]) assert.equal(again.list(odd).length, 50, `${odd} gives the default`);
});

test('the main orb\'s own words follow the copy rules as shown; the person\'s words are shown as written', t => {
  const c = chat.createChat({ file: path.join(tempDir(t), 'hub.json'), now: clock() });
  c.add('person', 'Ship it now!');
  c.add('main', 'Done — the tests are green!', { links: ['https://example.com/r'] });
  assert.deepEqual(c.list().map(m => m.text), ['Ship it now!', 'Done, the tests are green.']);
  assert.equal(c.has('https://example.com/r'), true, 'a link the chat shows may be opened');
  assert.equal(c.has('https://example.com/other'), false);
});

test('the old hub.json is carried over: its conversation and messages come, its Needs lines do not', t => {
  const old = { session: SESSION, feed: [{ id: 7, kind: 'you', text: 'Hi.', at: 5 }, { id: 8, kind: 'needs', key: 'x', text: 'Fable is done.', at: 6 },
    { id: 9, kind: 'hub', text: 'Hello.', links: ['https://example.com', 3], at: 7 }, { kind: 'hub', text: '  ' }] };
  const doc = chat.migrateOld(old);
  assert.deepEqual(doc.chat.map(m => [m.id, m.who, m.text]), [[1, 'you', 'Hi.'], [2, 'hub', 'Hello.']]);
  assert.deepEqual(doc.chat[1].links, ['https://example.com']);
  assert.equal(doc.session, SESSION);
  assert.deepEqual(doc.queue, []);
  assert.deepEqual(chat.migrateOld(null), chat.empty());
  assert.equal(chat.migrateOld({ session: 'not an id', feed: 'x' }).session, '');
  const file = path.join(tempDir(t), 'hub.json');
  fs.writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(chat.createChat({ file }).list().map(m => m.who), ['person', 'main']);
});

test('a chat file that cannot be read starts empty and says so; a save that fails is said, and the chat goes on', t => {
  const dir = tempDir(t);
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{ not json');
  assert.match(chat.createChat({ file: bad }).problem, /^The main orb's chat file could not be read/);
  assert.equal(chat.createChat({ file: path.join(dir, 'none.json') }).problem, '');
  assert.match(chat.createChat({ file: dir }).problem, /^The main orb could not read its chat \(EISDIR\)/);
  const said = [];
  const c = chat.createChat({ file: path.join(dir, 'nofolder', 'x', 'hub.json'), onProblem: s => said.push(s) });
  fs.writeFileSync(path.join(dir, 'nofolder'), 'a file where the folder would be');
  c.add('person', 'Still here.');
  assert.equal(c.list()[0].text, 'Still here.');
  assert.equal(said.length, 1);
  assert.match(said[0], /^The main orb could not save its chat/);
  assert.throws(() => chat.createChat({ file: 'hub.json' }), /full path/);
  assert.throws(() => chat.createChat(), /full path/);
});

test('a saved file keeps only what it understands', () => {
  const doc = chat.normalize({ v: 2, session: 'x', account: 'Bad Id', pos: { cx: 'a' }, space: 'Not Ok', show: 'all',
    chat: [{ id: 1, who: 'you', text: 'a' }, { id: 0, who: 'you', text: 'b' }, { id: 2, who: 'robot', text: 'c' }, 'x'],
    queue: [{ id: 1, from: 'desk', text: 'dupe' }, { id: 3, from: 'phone', text: 'ok', at: 4 }, { id: 4, from: 'desk', text: ' ' }, { id: 5, from: 'mail', text: 'x' }] });
  assert.deepEqual(doc, { v: 2, session: '', account: '', pos: null, space: '', show: '', chat: [{ id: 1, who: 'you', text: 'a', links: [], at: 0 }], queue: [{ id: 3, from: 'phone', text: 'ok', at: 4 }] });
  assert.deepEqual(chat.normalize('x'), chat.empty());
});

test('the queue holds at most 100 messages', t => {
  const c = chat.createChat({ file: path.join(tempDir(t), 'hub.json') });
  for (let i = 0; i < chat.QUEUE_MAX; i++) assert.ok(c.enqueue('person', `Job ${i}.`));
  assert.equal(c.enqueue('person', 'One more.'), null);
});

// ---------- claude -p, streamed ----------

test('the main orb streams its answer: --output-format stream-json with --verbose, once', () => {
  const given = ['-p', '--model', 'claude-fable-5-2', '--output-format', 'json', '--settings', 's.json'];
  assert.deepEqual(chat.streamArgs(given), ['-p', '--model', 'claude-fable-5-2', '--output-format', 'stream-json', '--settings', 's.json', '--verbose']);
  assert.deepEqual(given[4], 'json', 'the list given is not changed');
  assert.deepEqual(chat.streamArgs(['-p', '--verbose']), ['-p', '--verbose', '--output-format', 'stream-json']);
  assert.deepEqual(chat.streamArgs(null), ['--output-format', 'stream-json', '--verbose']);
});

test('the stream gives each result, the conversation id and the usage windows at no extra cost', () => {
  const reset = 1767000000;
  const lines = [
    { type: 'system', subtype: 'init', session_id: SESSION },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Hello.' }] }, session_id: SESSION },
    { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { seven_day: { utilization: 0.44, resetsAt: reset }, seven_day_opus: { utilization: 0.2, resetsAt: reset } } } },
    { type: 'result', is_error: false, result: 'First answer.', session_id: SESSION },
    { type: 'result', is_error: false, result: 'The build finished.', session_id: SESSION },
  ];
  const r = chat.readStream(lines.map(l => JSON.stringify(l)).join('\n') + '\nnot json\n');
  assert.deepEqual(r.results, [{ text: 'First answer.', isError: false }, { text: 'The build finished.', isError: false }]);
  assert.equal(r.session, SESSION);
  assert.equal(r.rejected, false);
  assert.deepEqual(r.windows.map(w => [w.key, w.used]), [['seven_day', 0.44], ['seven_day_opus', 0.2]]);
  assert.equal(r.windows[0].resetsAt, reset * 1000);
  const refused = chat.readStream(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', utilization: 1, resetsAt: reset } }));
  assert.equal(refused.rejected, true);
  assert.equal(usage.ranOut(refused.windows, 'fable', MODELS, 0), true);
  assert.deepEqual(chat.readStream(''), { results: [], session: '', windows: [], rejected: false, last: null });
});

test('the reader takes the stream in pieces as it comes, and a line split between pieces is read once whole', () => {
  const reader = chat.streamReader();
  const result = JSON.stringify({ type: 'result', is_error: false, result: 'Halfway.', session_id: SESSION });
  assert.deepEqual(reader.push(result.slice(0, 20)), []);
  const got = reader.push(result.slice(20) + '\n{"type":"system"');
  assert.deepEqual(got.map(j => j.type), ['result']);
  assert.deepEqual(reader.seen.results, [{ text: 'Halfway.', isError: false }]);
  assert.deepEqual(reader.end().map(j => j.type), [], 'a line that never ends whole is not read');
  assert.equal(reader.seen.session, SESSION);
  const ended = chat.streamReader();
  ended.push('{"type":"result","result":"Last.","is_error":false}');
  assert.deepEqual(ended.end().map(j => j.result), ['Last.'], 'the last line counts without a line break');
});

// A child process stand-in: stdout and stderr streams, stdin that records what it was given.
function fakeChild() {
  const { EventEmitter } = require('events');
  const { PassThrough } = require('stream');
  const c = new EventEmitter();
  Object.assign(c, { stdout: new PassThrough(), stderr: new PassThrough(), input: '', killed: false });
  c.stdin = { end: text => { c.input += String(text); } };
  c.kill = () => { c.killed = true; };
  return c;
}

test('a turn runs the program it is given, reads each line as it comes, and settles once it ends', async () => {
  const child = fakeChild();
  const started = [];
  const heard = [];
  const spec = { file: 'claude.exe', args: ['-x'], cwd: os.tmpdir(), env: { A: '1' } };
  const run = chat.runTurn({ start: (...a) => { started.push(a); return child; }, spec, input: 'Hello.', onLine: j => heard.push(j.type) });
  assert.equal(run.child, child);
  assert.equal(child.input, 'Hello.');
  assert.deepEqual(started[0].slice(0, 2), ['claude.exe', ['-x']]);
  assert.equal(started[0][2].windowsHide, true);
  child.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'Hi.', session_id: SESSION }) + '\n');
  child.stderr.write('a warning\n');
  await new Promise(r => setImmediate(r));
  assert.deepEqual(heard, ['result'], 'a line is heard before the program ends');
  child.emit('close', 0);
  const done = await run.done;
  assert.deepEqual([done.code, done.error, done.seen.session, done.stderr], [0, '', SESSION, 'a warning\n']);
});

test('a program that cannot start, fails or runs too long settles with why, and is stopped', async () => {
  const refused = chat.runTurn({ start: () => { throw Object.assign(new Error('nope'), { code: 'EPERM' }); }, spec: {}, input: '' });
  assert.deepEqual([refused.child, (await refused.done).error], [null, 'EPERM']);
  const broken = fakeChild();
  const failing = chat.runTurn({ start: () => broken, spec: {}, input: 'x' });
  broken.emit('error', Object.assign(new Error('gone'), { code: 'ENOENT' }));
  broken.emit('close', 1);
  assert.deepEqual([(await failing.done).error, (await failing.done).code], ['ENOENT', null]);
  const slow = fakeChild();
  const late = chat.runTurn({ start: () => slow, spec: {}, input: 'x', timeoutMs: 5 });
  // The turn's own timer never keeps a process alive by itself (the app's own loop does), so the test holds it.
  const hold = setInterval(() => {}, 5);
  try { assert.deepEqual([(await late.done).error, slow.killed], ['timeout', true]); } finally { clearInterval(hold); }
  const closed = fakeChild();
  closed.stdin = { end() { throw new Error('closed'); } };
  const quiet = chat.runTurn({ start: () => closed, spec: {}, input: 'x', onLine: () => { throw new Error('a listener broke'); } });
  closed.stdout.write('{"type":"result","result":"Fine.","is_error":false}\n');
  closed.emit('close', 0);
  assert.deepEqual((await quiet.done).seen.results, [{ text: 'Fine.', isError: false }]);
});

test('a usage limit keeps the conversation; only a conversation Claude Code lost starts fresh', () => {
  const limit = { type: 'result', is_error: true, result: 'API Error: 429 This account has reached its usage limit. It resets at 6pm.' };
  assert.deepEqual(chat.classifyFailure(limit, ''), { kind: 'limit', keepSession: true });
  assert.deepEqual(chat.classifyFailure(null, 'Claude AI usage limit reached|1767000000'), { kind: 'limit', keepSession: true });
  assert.deepEqual(chat.classifyFailure(null, 'No conversation found with session ID: ' + SESSION), { kind: 'resume', keepSession: false });
  assert.deepEqual(chat.classifyFailure({ is_error: true, result: 'Invalid API key. Please run /login' }, ''), { kind: 'auth', keepSession: true });
  assert.deepEqual(chat.classifyFailure(null, 'spawn EPERM'), { kind: 'other', keepSession: true });
  assert.deepEqual(chat.classifyFailure({ is_error: false, result: 'Fine.' }, 'usage limit'), { kind: 'none', keepSession: true });
  assert.deepEqual(chat.classifyFailure({ is_error: false, result: '  ' }, ''), { kind: 'other', keepSession: true });
});

test('links in an answer become buttons: web pages, and files that are there; a line of only links leaves the text', () => {
  const page = path.join(ROOT, 'hub.html');
  const r = chat.splitLinks(`The mock is ready.\n${page}\nSee https://example.com/x.\nC:/nowhere/missing.png`, f => fs.existsSync(f));
  assert.deepEqual(r.links, [page, 'https://example.com/x']);
  assert.equal(r.text, 'The mock is ready.\nSee https://example.com/x.\nC:/nowhere/missing.png');
  assert.deepEqual(chat.splitLinks('https://example.com', null), { text: 'https://example.com', links: ['https://example.com'] });
  const many = Array.from({ length: 6 }, (_, i) => `https://example.com/${i}`).join(' and ');
  assert.equal(chat.splitLinks(many).links.length, 4);
});

// ---------- the brief ----------

test('the brief holds each section to its own most and the whole to 3,000 characters, saying how many were left out', () => {
  const orbs = Array.from({ length: 40 }, (_, i) => `- Orb ${i}: Estimates, room quantities number ${i}, working on step ${i} of the plan with a long sentence.`);
  const text = chat.briefText([
    { title: 'Owner', lines: ['Pat has 40 orbs open on this computer: 10 working, 5 need Pat.'] },
    { title: 'Orbs on this computer', lines: orbs, max: 1500 },
    { title: 'Teammates\' orbs', lines: Array.from({ length: 30 }, (_, i) => `- Bo's orb ${i}: Room scan, working.`), max: 600 },
    { title: 'Models you can start', lines: ['- fable: Plans the work.'] },
    { title: 'Empty', lines: [] }, null,
  ]);
  assert.ok(text.length <= 3000, `the brief is ${text.length} characters`);
  assert.ok(text.startsWith('<orbs>\n## Owner\nPat has 40 orbs'));
  assert.ok(text.endsWith('</orbs>\n\n'));
  const teammates = text.slice(text.indexOf("## Teammates' orbs"), text.indexOf('## Models'));
  assert.ok(teammates.length <= 600, `teammates take ${teammates.length}`);
  assert.match(teammates, /- and \d+ more\.\n$/);
  assert.match(text, /- and \d+ more\.\n## Teammates/);
  assert.match(text, /## Models you can start\n- fable: Plans the work\.\n/);
  assert.doesNotMatch(text, /## Empty/);
  const small = chat.briefText([{ title: 'A', lines: ['x'.repeat(50), 'y'.repeat(50)] }], 60);
  assert.ok(small.length <= 60, small);
  assert.equal(chat.briefText(null), '<orbs>\n</orbs>\n\n');
  assert.ok(chat.briefText([{ title: 'A', lines: ['b'] }], -1).includes('## A'));
});

test('the brief says each orb in one line, the owner\'s counts without zeros, and teammates as information', () => {
  const line = chat.orbLine({ name: 'Estimates: room quantities', model: 'Sonnet', state: 'waiting', task: 'Add the room quantities to the estimate.', last: 'Three rooms done.', mock: '' }, 'Pat');
  assert.equal(line, '- Estimates: room quantities (Sonnet): waiting on Pat. Asked: "Add the room quantities to the estimate.". Last result: Three rooms done.');
  const long = chat.orbLine({ name: 'x'.repeat(300), model: 'Opus', state: 'odd' }, 'Pat');
  assert.ok(long.length <= 240 && long.endsWith('...'), long);
  assert.match(chat.orbLine({ name: 'A', model: 'Fable', state: 'off' }, 'Pat'), /not started\.$/);
  assert.equal(chat.countsLine('Pat', []), 'Pat has no orbs open on this computer.');
  assert.equal(chat.countsLine('Pat', [{ state: 'working' }]), 'Pat has 1 orb open on this computer: 1 working.');
  assert.equal(chat.countsLine('Pat', [{ state: 'working' }, { state: 'done' }, { state: 'idle' }, { state: 'idle' }, { state: 'strange' }, { state: 'waiting' }]),
    'Pat has 6 orbs open on this computer: 1 working, 1 waiting on Pat, 1 finished, 3 idle.');
  const peers = [{ person: 'bo', name: 'Bo', online: true, main: { doing: 'Room scans' }, orbs: [{ name: 'Wall fitting', state: 'working', step: { n: 2, of: 6 } }, { name: 'Plain', state: 'done', step: 'Step 1' }] },
    { person: 'lee', name: 'Lee', online: false, orbs: [{ name: 'Hidden' }] }, 'x'];
  assert.deepEqual(chat.peerLines(peers), ["- Bo's main orb is on: Room scans", "- Bo's \"Wall fitting\": working, step 2 of 6.", "- Bo's \"Plain\": done, Step 1.", '- Lee is offline.']);
  assert.deepEqual(chat.peerLines(null), []);
});

test('a Needs line on the page: its name, sentence, detail, options and labelled buttons, and never its data', () => {
  const colorOf = orb => (orb === 'desk1-sonnet-1' ? '#2563EB' : '');
  const q = chat.lineView({ id: 'a', kind: 'question', orb: 'desk1-sonnet-1', orbName: 'Price book', text: 'Price book has a question for you.', detail: 'Which column — the second?', buttons: ['answer'], data: { toolId: 'x' } }, { colorOf, me: 'pat' });
  assert.deepEqual(q, { id: 'a', kind: 'question', name: 'Price book', text: 'Price book has a question for you.', detail: 'Which column, the second?',
    say: 'Which column, the second?', more: '', options: [], buttons: [{ id: 'answer', label: 'Answer', words: true }], color: '#2563EB', from: '', unshown: false, at: 0 });
  const done = chat.lineView({ kind: 'finished', orbName: 'Calendar', text: 'Calendar is done.', detail: 'The mock is ready.', buttons: ['open-mock'] });
  assert.deepEqual([done.say, done.more], ['Finished. The mock is ready.', '']);
  assert.deepEqual([chat.lineView({ kind: 'finished', orbName: 'Calendar', text: 'Calendar is done.' }).say], ['Calendar is done.']);
  const held = 'Fix it — now!';
  const overlap = chat.lineView({ id: 'b', kind: 'overlap', orbName: 'Login', from: 'Bo', fromColor: '#e3a6ff', text: 'Bo is on it.', detail: `The held prompt: "${held}"`,
    buttons: ['see-orb', 'go-ahead'], data: { prompt: held, own: false } }, { colorOf, me: 'pat' });
  assert.equal(overlap.detail, `The held prompt: "${held}"`, 'a held prompt is shown exactly as it would be typed');
  assert.deepEqual([overlap.say, overlap.more], ['Bo is on it.', `The held prompt: "${held}"`], 'its sentence, then the detail in full');
  assert.deepEqual(overlap.buttons.map(b => b.label), ['See his orb', 'Go ahead anyway']);
  assert.equal(overlap.color, '#e3a6ff');
  assert.equal('data' in overlap, false);
  const own = chat.lineView({ id: 'c', kind: 'overlap', orbName: 'Login', text: 'Held.', buttons: ['see-orb', 'open-orb'], data: { own: true, unshown: 'long' } });
  assert.deepEqual([own.buttons[0].label, own.unshown], ['See that orb', true]);
  const sug = chat.lineView({ id: 'd', kind: 'suggestion', from: 'Bo', text: 'Bo suggests a change.', detail: 'Put overhead above tax.', buttons: ['yes', 'no', 'reword'] });
  assert.deepEqual([sug.name, sug.say, sug.buttons.map(b => b.words)], ['From Bo', 'Put overhead above tax.', [false, false, true]]);
  assert.equal(chat.lineView({ kind: 'failed', orbName: 'Tests', text: 'It stopped.', buttons: ['open-orb'] }).buttons[0].label, 'See what failed');
  assert.equal(chat.lineView({ kind: 'notice', text: 'Saved.' }).name, 'Aidinal');
  assert.equal(chat.lineView(null).name, 'Aidinal');
});

// ---------- model picking ----------

const CLAUDE = { id: 'opus', name: 'Opus', full: 'Claude Opus 5.5', kind: 'claude', model: 'claude-opus-5-5', goodAt: 'Hard reasoning.', cost: 'Uses the Claude plan.' };
const LOCAL = { id: 'coder', name: 'Qwen Coder', full: 'Qwen 3 Coder Next', kind: 'local', model: 'qwen3-coder-next:latest', size: 51, goodAt: 'Small exact jobs.', cost: 'Free on this computer.' };
const SMALL = { id: 'gemma4', name: 'Gemma Small', kind: 'local', model: 'gemma4:e4b-it-qat', size: 6, goodAt: 'Tiny tasks.', cost: 'Free on this computer.' };
const SIGNED = [{ id: 'pat-main', provider: 'claude', signedIn: true, ready: true }];
const UP = { up: true, disk: { 'gemma4:e4b-it-qat': 6 } };
const FACTS = { models: [CLAUDE, LOCAL, SMALL], accounts: SIGNED, ollama: UP, tools: { claude: 'claude.exe' } };

test('Claude models need Claude Code and a signed-in, ready account; local ones need Ollama and their tag on disk', () => {
  assert.deepEqual(pick.connected(FACTS), ['opus', 'gemma4']);
  assert.deepEqual(pick.connected({ ...FACTS, accounts: [{ id: 'a', provider: 'claude', signedIn: false, ready: true }] }), ['gemma4']);
  assert.deepEqual(pick.connected({ ...FACTS, accounts: [{ id: 'a', provider: 'claude', signedIn: true, ready: false }] }), ['gemma4']);
  assert.deepEqual(pick.connected({ ...FACTS, accounts: [{ id: 'a', provider: 'codex', signedIn: true, ready: true }] }), ['gemma4']);
  assert.deepEqual(pick.connected({ ...FACTS, accounts: [{ id: 'a', signedIn: true }] }), ['opus', 'gemma4'], 'an account names Claude unless it says otherwise');
  assert.deepEqual(pick.connected({ ...FACTS, tools: {} }), ['gemma4']);
  assert.deepEqual(pick.connected({ ...FACTS, ollama: { up: false, disk: { 'gemma4:e4b-it-qat': 6 } } }), ['opus']);
  assert.deepEqual(pick.connected({ ...FACTS, ollama: undefined }), ['opus']);
  assert.deepEqual(pick.connected({}), []);
  assert.deepEqual(pick.connected({ models: [CLAUDE, 'x', { id: 'odd', kind: 'other' }], accounts: SIGNED, tools: { claude: 'c' } }), ['opus']);
});

test('each model not connected says why in one sentence', () => {
  const said = m => pick.status(m, FACTS);
  assert.deepEqual(said(CLAUDE), { connected: true, why: '' });
  assert.deepEqual(said(SMALL), { connected: true, why: '' });
  assert.equal(said(LOCAL).why, 'Qwen Coder is not on this computer yet. It is a 51 GB download.');
  assert.equal(pick.status(LOCAL, { ...FACTS, ollama: { up: false } }).why, 'Ollama is not running, so the local models are off.');
  assert.equal(pick.status(CLAUDE, { ...FACTS, tools: {} }).why, 'Claude Code is not installed on this computer.');
  assert.equal(pick.status(CLAUDE, { ...FACTS, accounts: [] }).why, 'No Claude account is signed in on this computer.');
  assert.equal(pick.status(CLAUDE, { ...FACTS, accounts: [{ id: 'a', signedIn: true, ready: false }] }).why, 'The signed-in Claude account needs one first start in Terminal.');
  assert.equal(pick.status({ id: 'x', name: 'X', kind: 'cloud' }, FACTS).why, 'Aidinal does not know how to run X.');
  for (const m of [LOCAL, CLAUDE]) for (const f of [FACTS, { ...FACTS, tools: {}, ollama: { up: false } }]) {
    const w = pick.status(m, f).why;
    assert.ok(!w || isFullSentence(w), w);
  }
});

test('the pick list holds only connected models, each with what it is good at in 120 characters or fewer', () => {
  const long = { ...CLAUDE, id: 'sonnet', name: 'Sonnet', goodAt: 'Routine work '.repeat(20).trim() };
  const list = pick.pickList([CLAUDE, LOCAL, SMALL, long, { id: 'bare', name: 'Bare', kind: 'claude', note: 'Plain note.' }], ['opus', 'gemma4', 'sonnet', 'bare']);
  assert.deepEqual(list.map(m => m.id), ['opus', 'gemma4', 'sonnet', 'bare']);
  assert.deepEqual(list[0], { id: 'opus', name: 'Opus', kind: 'claude', goodAt: 'Hard reasoning.', cost: 'Uses the Claude plan.' });
  assert.ok(list.every(m => m.goodAt.length <= 120), 'goodAt is at most 120 characters');
  assert.ok(list[2].goodAt.endsWith('.'));
  assert.equal(list[3].goodAt, 'Plain note.', 'a model without goodAt uses its note');
  assert.deepEqual(pick.pickList(null, null), []);
  assert.deepEqual(pick.pickList([CLAUDE], 'opus'), []);
});

test('a proposed model is a model line with its cost, in GB for a local one, and holds the job for Yes', () => {
  const local = pick.proposalLine(LOCAL, { job: 'Rename the helper in lib/x.js and run the tests.', onDisk: false });
  assert.equal(local.kind, 'model');
  assert.deepEqual(local.buttons, ['yes', 'no']);
  assert.equal(local.orbName, 'Qwen Coder');
  assert.equal(local.text, 'Start a Qwen Coder orb for this job? It is free on this computer after a 51 GB download.');
  assert.ok(local.text.length <= 140 && isFullSentence(local.text));
  assert.equal(local.detail, 'Rename the helper in lib/x.js and run the tests.\n\nFree on this computer. The 51 GB download starts only after you say Yes.');
  assert.deepEqual(local.data, { model: 'coder', job: 'Rename the helper in lib/x.js and run the tests.', download: true, size: 51 });
  const there = pick.proposalLine(SMALL, { job: 'Tidy the notes.', onDisk: true });
  assert.equal(there.text, 'Start a Gemma Small orb for this job? It is free on this computer and already downloaded.');
  assert.equal(there.data.download, false);
  const claude = pick.proposalLine(CLAUDE, { job: 'Plan the move.' });
  assert.equal(claude.text, 'Start an Opus orb for this job? Uses the Claude plan.');
  assert.equal(claude.detail, 'Plan the move.\n\nUses the Claude plan.');
  const long = pick.proposalLine({ ...CLAUDE, cost: 'Uses the Claude plan. '.repeat(10).trim() }, { job: 'j'.repeat(900) });
  assert.ok(long.text.length <= 140 && isFullSentence(long.text), long.text);
  assert.ok(long.detail.length <= 600);
  assert.equal(long.data.job.length, 900, 'the whole job is kept for Yes');
  assert.equal(pick.proposalLine(null), null);
});

// ---------- models.json and hub.md ----------

test('every model in models.json has what it is good at, its cost and the usage windows that limit it', () => {
  assert.equal(MODELS.length, 10);
  for (const m of MODELS) {
    assert.ok(typeof m.goodAt === 'string' && m.goodAt.length > 10 && m.goodAt.length <= 120 && isFullSentence(m.goodAt), `${m.id} goodAt`);
    assert.ok(typeof m.cost === 'string' && isFullSentence(m.cost), `${m.id} cost`);
    assert.ok(Array.isArray(m.limitKeys) && m.limitKeys.every(k => /^[a-z0-9_]+$/.test(k)), `${m.id} limitKeys`);
    assert.doesNotMatch(m.goodAt + m.cost, /[\u2014\u2013!]/);
  }
  const keys = Object.fromEntries(MODELS.map(m => [m.id, m.limitKeys]));
  assert.deepEqual(keys.opus, ['seven_day_opus']);
  assert.deepEqual(keys.sonnet, ['seven_day_sonnet']);
  assert.ok(MODELS.filter(m => m.kind === 'local').every(m => m.limitKeys.length === 0 && /free/i.test(m.cost)));
  // The windows tie to models now: Opus's own limit is said, a model with none says so.
  const lines = usage.linesFor([{ key: 'seven_day_opus', used: 1, resetsAt: 0 }], MODELS, {});
  assert.equal(lines.models.find(x => x.model === 'opus').say, 'Its own limit is the Weekly Opus limit, at 100 percent.');
  assert.equal(lines.models.find(x => x.model === 'fable').say, 'No separate limit is reported for it.');
  assert.equal(usage.ranOut([{ key: 'seven_day_opus', used: 1, resetsAt: 0 }], 'opus', MODELS, 0), true);
  assert.equal(usage.ranOut([{ key: 'seven_day_opus', used: 1, resetsAt: 0 }], 'sonnet', MODELS, 0), false);
});

test('hub.md names no Codex orb, says what Needs you is, and treats a teammate\'s words as information until Yes', () => {
  const md = fs.readFileSync(path.join(ROOT, 'hub.md'), 'utf8');
  assert.doesNotMatch(md, /codex/i);
  assert.match(md, /## Needs you/);
  assert.match(md, /{{HUBCTL}} need /);
  assert.match(md, /{{HUBCTL}} propose /);
  assert.match(md, /{{HUBCTL}} note /);
  assert.match(md, /teammate/i);
  assert.match(md, /information/);
  assert.match(md, /Yes/);
  // Every boot that starts without the main orb's own code fills hub.md with the base values only, so it holds none
  // other: the models come in each message's brief, which also knows which are connected now.
  assert.deepEqual([...new Set(md.match(/{{[A-Z_]+}}/g))].sort(), ['{{COPY_RULE}}', '{{HUBCTL}}', '{{OWNER}}']);
});

test('the brief gives the connected models with what each is good at and its cost, then those to propose, then the rest', () => {
  const list = MODELS.map(m => ({ ...m, connected: ['opus', 'gemma4'].includes(m.id), download: m.kind === 'local' && m.id !== 'gemma4',
    why: m.kind === 'local' ? `${m.name} is not on this computer yet.` : 'No Claude account is signed in on this computer.' }));
  const lines = pick.briefLines(list);
  assert.equal(lines.length, 10);
  assert.equal(lines[0], "- opus (Opus), can start now: Hard reasoning and long coding jobs, and taking over when Fable runs low. Uses the Claude plan's weekly limit and the weekly Opus limit.");
  assert.match(lines[1], /^- gemma4 \(Gemma Small\), can start now: /);
  assert.match(lines[2], /^- qwen27 \(Qwen 27B\), a 29 GB download first, so propose it: Drafts, summaries and general questions/);
  assert.equal(lines[8], '- fable (Fable) cannot start now. No Claude account is signed in on this computer.');
  assert.ok(lines.every(l => l.length <= 260), 'each line is short');
  assert.deepEqual(pick.briefLines([{ id: 'x', connected: false, download: true }, 'y', null]), ['- x (x), a download first, so propose it: ']);
  assert.deepEqual(pick.briefLines(null), []);
});
