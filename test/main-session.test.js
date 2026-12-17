'use strict';
// The main orb's session (lib/main-session.js) on the fake terminal (test/fixtures/main-term/pty.js) and a clock moved by
// hand, in a temp folder: a message goes in at once as one bracketed paste with Enter 600 ms later, or waits in hub.json
// until this start's session.json appears; nothing is typed while it waits for a key, a picker or a sign-in; Stop is
// one Esc only while it works; prompts typed in its terminal and each answer join the chat log; who sent each message
// and each whole answer reach its Plain feed through events.jsonl; and a quit or an exit never loses a message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fakePty = require('./fixtures/main-term/pty.js');
const fakeClock = require('./fixtures/main-term/clock.js');
const F = require('./fixtures/main-term/files.js');
const hubChat = require('../lib/hub-chat.js');
const { createMainSession, oldQueueWords, SAY } = require('../lib/main-session.js');

const paste = words => `\x1b[200~${words}\x1b[201~`;
const BRIEF = '<orbs>\n## Owner\nPat has no orbs open on this computer.\n</orbs>\n\n';

function rig({ hubJson = null, pty = fakePty.create(), space = 'personal' } = {}) {
  const clock = fakeClock.create();
  const root = F.tempDir('session');
  const dir = path.join(root, 'main-orb');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(root, 'hub.json');
  if (hubJson) fs.writeFileSync(file, JSON.stringify(hubJson));
  const chat = hubChat.createChat({ file, now: clock.now });
  const heard = { problems: [], sent: [], changed: [], told: 0, feed: 0, limits: [], stops: 0, driving: 0, said: [] };
  const opts = {
    dir, chat, clock, pty: () => pty, model: { id: 'fable', name: 'Fable' }, space: () => space,
    spec: o => ({ file: 'claude.exe', args: o.resume ? ['--resume', o.resume] : [], cwd: root, env: { AIDINAL_HUB: '1' } }),
    onProblem: l => heard.problems.push(l), send: (n, p) => heard.sent.push([n, p]), changed: id => heard.changed.push(id), told: () => { heard.told += 1; },
    feedChanged: () => { heard.feed += 1; }, onLimit: f => heard.limits.push(f), onStop: () => { heard.stops += 1; }, onDriving: () => { heard.driving += 1; },
    exists: () => false,
  };
  const s = { opts };
  s.session = createMainSession({ ...opts, beforeSay: () => { heard.said.push(pty.spawned.length ? pty.last().text() : ''); s.session.writeBrief(BRIEF); } });
  const tr = F.transcript(dir);
  const ready = (o = {}) => { F.session(dir, clock.now(), o); clock.tick(300); };
  const lines = (...evs) => F.lines(dir, ...evs);
  const beat = () => clock.tick(300);
  return Object.assign(s, { clock, root, dir, file, chat, pty, heard, tr, ready, lines, beat, T: () => clock.now() });
}

test('a message before Claude Code is ready waits in hub.json, starts it, and is typed once this start\'s session.json appears', () => {
  const r = rig();
  const said = r.session.say('  Plan the week.  ', 'phone');
  assert.deepEqual([said.ok, said.queued, typeof said.id], [true, true, 'number']);
  assert.deepEqual(r.chat.list().map(m => [m.who, m.text, m.queued]), [['phone', 'Plan the week.', true]]);
  assert.equal(r.pty.spawned.length, 1, 'the message started Claude Code');
  assert.equal(r.pty.last().text(), '', 'nothing is typed before its session');
  r.ready();
  assert.equal(r.pty.last().text(), paste('Plan the week.'));
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), `${paste('Plan the week.')}\r`);
  assert.deepEqual(r.chat.list().map(m => [m.who, m.queued]), [['phone', false]], 'it left the queue once its Enter went');
  assert.deepEqual(r.heard.changed, [said.id, said.id]);
  assert.equal(fs.readFileSync(path.join(r.dir, 'brief.txt'), 'utf8'), BRIEF);
});

test('a message while Claude Code works goes in at once: queued false, a bracketed paste, then Enter 600 ms later, after the brief', () => {
  const r = rig();
  r.session.start({ cols: 100, rows: 30 });
  r.ready();
  r.lines({ t: r.T(), e: 'session', source: 'startup', tp: r.tr.tp }, { t: r.T() + 1, e: 'prompt', task: 'First job.' }, { t: r.T() + 2, e: 'pre', id: 'b1', tool: 'Bash', say: 'Run the tests' });
  r.beat();
  assert.equal(r.session.facts().busy, true);
  const one = r.session.say('Second job.', 'phone');
  const two = r.session.say('Third job.', 'person');
  assert.deepEqual([one.queued, two.queued], [false, false]);
  assert.deepEqual(r.heard.said, ['', paste('Second job.')], 'the brief is written before the words are typed');
  assert.equal(r.pty.last().text(), paste('Second job.'), 'the next words wait for the Enter of the first');
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), `${paste('Second job.')}\r${paste('Third job.')}`);
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), `${paste('Second job.')}\r${paste('Third job.')}\r`);
  assert.deepEqual(r.chat.list().map(m => [m.who, m.text, m.queued]), [['phone', 'Second job.', false], ['person', 'Third job.', false]]);
  assert.deepEqual(r.pty.last().size, { cols: 100, rows: 30 });
});

test('nothing is typed while it waits for a key, a picker or a sign-in, and words that would act as keys or commands are refused', () => {
  const r = rig();
  r.session.start();
  r.ready();
  const T = r.T();
  r.lines({ t: T, e: 'session', source: 'startup' }, { t: T + 1, e: 'prompt', task: 'Go' }, { t: T + 2, e: 'notify', kind: 'permission_prompt' });
  r.beat();
  assert.deepEqual(r.session.say('Hello.', 'phone'), { ok: false, error: SAY.waitKeyPhone }, 'the phone is told to press it on the computer');
  r.lines({ t: T + 3, e: 'pre', id: 'q1', tool: 'AskUserQuestion', ask: 'Which week?', options: ['This', 'Next'] });
  r.beat();
  assert.equal(r.session.facts().waiting, 'picker');
  assert.equal(r.session.say('Hello.', 'person').error, SAY.waitKey);
  r.lines({ t: T + 4, e: 'post', id: 'q1', tool: 'AskUserQuestion', ok: true }, { t: T + 5, e: 'stopfail', err: 'auth' });
  r.beat();
  assert.equal(r.session.say('Hello.', 'person').error, SAY.waitKey);
  assert.equal(r.session.say('/model', 'phone').error, SAY.waitKeyPhone, 'a slash command waits for the key too: the Terminal answers it');
  assert.equal(r.pty.last().text(), '', 'nothing reached Claude Code');
  assert.equal(r.chat.list().length, 0);
  r.lines({ t: T + 6, e: 'session', source: 'clear' });
  r.beat();
  for (const [words, error] of [['!rm -rf x', SAY.command], ['  !ls', SAY.command], ['Go\u001b[A', SAY.hidden], ['   ', hubChat.SAY.empty], [7, hubChat.SAY.empty]]) {
    assert.deepEqual(r.session.say(words, 'person'), { ok: false, error }, String(words));
  }
  assert.equal(r.session.say('Go on, a/b is fine.', 'person').queued, false);
  for (const s of Object.values(SAY)) assert.ok(!/wait(s|ing)? for its turn/i.test(s), s);
  assert.equal(SAY.command, 'Words that start with an exclamation mark run as a shell command in Claude Code, so type them in its Terminal.');
});

test('a slash command from Plain or the phone is typed into Claude Code as one paste with Enter, as if typed in its terminal (PT decision 5)', () => {
  const r = rig();
  r.session.start({ cols: 100, rows: 30 });
  r.ready();
  r.lines({ t: r.T(), e: 'session', source: 'startup', tp: r.tr.tp });
  r.beat();
  const one = r.session.say('  /compact keep the tax notes  ', 'phone');
  assert.deepEqual([one.ok, one.queued], [true, false]);
  assert.equal(r.pty.last().text(), paste('/compact keep the tax notes'));
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), `${paste('/compact keep the tax notes')}\r`, 'Enter runs it');
  assert.equal(r.session.say('/model', 'person').ok, true);
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), `${paste('/compact keep the tax notes')}\r${paste('/model')}\r`);
  assert.deepEqual(r.chat.list().map(m => [m.who, m.text]), [['phone', '/compact keep the tax notes'], ['person', '/model']], 'what was typed joins the chat as said');
});

test('Stop is exactly one Esc and only while it works; when idle it says so', () => {
  const r = rig();
  r.session.start();
  r.ready();
  assert.deepEqual(r.session.stop(), { ok: false, why: SAY.notBusy });
  r.lines({ t: r.T(), e: 'prompt', task: 'Go' });
  r.beat();
  assert.deepEqual(r.session.stop(), { ok: true, said: SAY.stopping });
  assert.deepEqual(r.pty.last().written, ['\x1b']);
});

test('two Stops read in one beat, the second for a turn with no prompt of its own (a task note), each keep their own answer', () => {
  const r = rig();
  r.session.start();
  r.ready();
  const T = r.T();
  r.lines({ t: T, e: 'session', source: 'startup', tp: r.tr.tp }, { t: T + 10, e: 'prompt', task: 'Then start the tests.' });
  r.tr.prompt('Then start the tests.', T + 11);
  r.tr.reply('The tests are started.', T + 20);
  r.lines({ t: T + 30, e: 'stop' });
  r.tr.reply('The build in the background is done.', T + 40);
  r.lines({ t: T + 50, e: 'stop' });
  r.beat();
  r.beat();
  assert.deepEqual(r.session.feed().items.filter(i => i.k === 'end').map(i => i.text), ['The tests are started.', 'The build in the background is done.']);
  assert.deepEqual(F.readLines(r.dir).filter(l => l.e === 'answer').map(l => l.of), [T + 30, T + 50], 'each answer line names its own Stop');
});

test('a task note\'s turn read beats after the turn before still gets its own answer in the feed', () => {
  const r = rig();
  r.session.start();
  r.ready();
  const T = r.T();
  r.lines({ t: T, e: 'session', source: 'startup', tp: r.tr.tp }, { t: T + 10, e: 'prompt', task: 'Then start the tests.' }, { t: T + 12, e: 'pre', id: 'b1', tool: 'Bash', say: 'Run the tests' });
  r.tr.prompt('Then start the tests.', T + 11);
  r.beat();
  r.lines({ t: T + 20, e: 'post', id: 'b1', tool: 'Bash', ok: true });
  r.tr.reply('The tests are started.', T + 25);
  r.lines({ t: T + 30, e: 'stop' });
  r.beat();
  r.beat();
  r.tr.add({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<task-notification>done</task-notification>', commandMode: 'task-notification', timestamp: new Date(T + 900).toISOString() } });
  r.tr.reply('The build in the background is done.', T + 950);
  r.lines({ t: T + 1000, e: 'stop' });
  r.beat();
  r.beat();
  r.beat();
  assert.deepEqual(r.session.feed().items.filter(i => i.k === 'end').map(i => i.text), ['The tests are started.', 'The build in the background is done.']);
});

test('prompts typed in its terminal and each answer join the chat with links; who sent each and the whole answer reach the feed', () => {
  const r = rig();
  r.session.start();
  r.ready();
  const T = r.T();
  r.lines({ t: T, e: 'session', source: 'startup', tp: r.tr.tp });
  r.session.say('From the phone, the whole plan please.', 'phone');
  r.clock.tick(600);
  r.lines({ t: T + 700, e: 'prompt', task: 'From the phone, the whole plan please.' });
  r.tr.prompt('From the phone, the whole plan please.', T + 701);
  r.tr.reply('The plan is ready.\nhttps://example.com/plan', T + 800);
  r.lines({ t: T + 900, e: 'stop' });
  r.beat();
  r.beat();
  const T2 = r.T();
  r.lines({ t: T2, e: 'prompt', task: 'Typed in the terminal.' });
  r.tr.prompt('Typed in the terminal.', T2 + 1);
  r.tr.reply('Answered.', T2 + 2);
  r.lines({ t: T2 + 3, e: 'stop' });
  r.beat();
  r.beat();
  assert.deepEqual(r.chat.list(50, { links: true }).map(m => [m.who, m.text, m.links]), [['phone', 'From the phone, the whole plan please.', []], ['main', 'The plan is ready.', ['https://example.com/plan']],
    ['person', 'Typed in the terminal.', []], ['main', 'Answered.', []]], 'the pasted message once, the typed one from the transcript');
  const v = r.session.feed();
  assert.deepEqual(v.items.filter(i => i.k === 'you').map(i => [i.who, i.text]), [['phone', 'From the phone, the whole plan please.'], ['you', 'Typed in the terminal.']]);
  assert.deepEqual(v.items.filter(i => i.k === 'end').map(i => [i.text, i.links]), [['The plan is ready.', ['https://example.com/plan']], ['Answered.', []]]);
  assert.deepEqual(v.earlier, []);
  const kinds = F.readLines(r.dir).map(l => l.e);
  assert.ok(kinds.includes('who') && kinds.filter(k => k === 'answer').length === 2, kinds.join(' '));
  assert.ok(r.heard.feed > 0 && r.session.feedAt() > 0);
  assert.equal(r.heard.stops, 2);
});

test('the feed rebuilds the same after a restart, and older chat shows as Earlier', () => {
  const r = rig();
  r.chat.add('person', 'An old question from claude -p days.', { at: 5 });
  r.chat.add('main', 'An old answer.', { at: 6, links: ['https://example.com/old'] });
  r.session.start();
  r.ready();
  const T = r.T();
  r.lines({ t: T, e: 'session', source: 'startup', tp: r.tr.tp });
  r.session.say('Plan it.', 'phone');
  r.clock.tick(600);
  r.lines({ t: T + 700, e: 'prompt', task: 'Plan it.' });
  r.tr.reply('Planned.', T + 800);
  r.lines({ t: T + 900, e: 'stop' });
  r.beat();
  r.beat();
  const before = r.session.feed();
  r.session.quit();
  const again = createMainSession({ ...r.opts, chat: hubChat.createChat({ file: r.file }) });
  const after = again.feed();
  assert.deepEqual(after.items.filter(i => i.k !== 'step').map(i => [i.k, i.who, i.text]), before.items.filter(i => i.k !== 'step').map(i => [i.k, i.who, i.text]));
  assert.deepEqual(after.earlier, [{ who: 'you', text: 'An old question from claude -p days.', links: [] }, { who: 'main', text: 'An old answer.', links: ['https://example.com/old'] }]);
});

test('a quit puts the words still waiting for their Enter back in hub.json, and the next start types them once ready', () => {
  const r = rig();
  r.session.start();
  r.ready();
  const said = r.session.say('Keep this.', 'person');
  assert.equal(said.queued, false);
  r.session.quit();
  assert.equal(r.pty.last().killed, true);
  assert.deepEqual(hubChat.createChat({ file: r.file }).list().map(m => [m.text, m.queued]), [['Keep this.', true]], 'it waits again in hub.json');
  assert.equal(r.session.start().ok, false, 'nothing starts while Covort closes');
  assert.equal(r.session.say('During the quit.', 'phone').queued, true);
  const pty = fakePty.create();
  const again = createMainSession({ ...r.opts, chat: hubChat.createChat({ file: r.file }), pty: () => pty });
  assert.equal(again.carried, '');
  again.start();
  F.session(r.dir, r.clock.now());
  r.clock.tick(300);
  r.clock.tick(600);
  r.clock.tick(600);
  assert.equal(pty.last().text(), `${paste('Keep this.')}\r${paste('During the quit.')}\r`);
});

test('an exit puts back a word waiting for its Enter, and the next start in this process types it once', () => {
  const r = rig();
  r.session.start();
  r.ready();
  r.session.say('Still here.', 'person');
  r.pty.last().exit(1);
  assert.deepEqual(r.chat.list().map(m => [m.text, m.queued]), [['Still here.', true]]);
  assert.ok(r.heard.sent.some(([n]) => n === 'hub.term.exit'));
  assert.equal(r.session.termState().running, false);
  r.session.start();
  r.ready();
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), `${paste('Still here.')}\r`);
  assert.deepEqual(r.chat.list().map(m => [m.text, m.queued]), [['Still here.', false]]);
});

test('a conversation Claude Code no longer has starts fresh once, and the last message with no answer is typed again', () => {
  const r = rig({ hubJson: { v: 2, term: true, session: F.SESSION, chat: [{ id: 1, who: 'you', text: 'Hello.', at: 1 }, { id: 2, who: 'hub', text: 'Hi.', at: 2 }, { id: 3, who: 'phone', text: 'Cut by a quit.', at: 3 }], queue: [] } });
  r.session.start();
  assert.deepEqual(r.pty.last().args, ['--resume', F.SESSION]);
  r.pty.last().data(`No conversation found with session ID: ${F.SESSION}\r\n`);
  r.pty.last().exit(1);
  assert.equal(r.pty.spawned.length, 2, 'a fresh start followed at once');
  assert.deepEqual(r.pty.last().args, []);
  assert.equal(r.chat.meta().session, '');
  r.ready({ id: F.OTHER });
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), `${paste('Cut by a quit.')}\r`);
  assert.equal(r.chat.meta().session, F.OTHER, 'the new session is kept in hub.json');
});

test('a file the old claude -p main orb left: its waiting messages become history, never typed, and one notice says so', () => {
  const r = rig({ hubJson: { v: 2, chat: [], queue: [{ id: 1, from: 'desk', text: 'Old one.', at: 1 }, { id: 2, from: 'phone', text: 'Old two.', at: 2 }] } });
  assert.equal(r.session.carried, oldQueueWords(2));
  assert.equal(oldQueueWords(1), 'The main orb now runs in a terminal, so the message that was waiting for it was not typed. It shows under Earlier in its Plain tab.');
  r.session.start();
  r.ready();
  r.clock.tick(1200);
  assert.equal(r.pty.last().text(), '');
  assert.deepEqual(r.session.feed().earlier.map(m => [m.who, m.text]), [['you', 'Old one.'], ['phone', 'Old two.']]);
  assert.equal(r.chat.meta().term, true);
});

test('driving, a usage limit and a stop are told; the space a message was sent in is what it works on', () => {
  const r = rig({ space: 'restomo' });
  r.session.start();
  r.ready();
  const T = r.T();
  r.session.say('Plan the estimates tab.', 'person');
  r.clock.tick(600);
  r.lines({ t: T + 700, e: 'prompt', task: 'Plan the estimates tab.' }, { t: T + 710, e: 'pre', id: 'c1', tool: 'mcp__computer__click', say: 'Clicking' });
  r.beat();
  assert.equal(r.heard.driving, 1);
  assert.deepEqual(r.session.current(), { text: 'Plan the estimates tab.', space: 'restomo' });
  r.lines({ t: T + 800, e: 'stopfail', err: 'limit' });
  r.beat();
  assert.equal(r.heard.limits.length, 1);
  assert.equal(r.session.current(), null);
  r.lines({ t: T + 900, e: 'prompt', task: 'Typed here.' });
  r.beat();
  assert.deepEqual(r.session.current(), { text: 'Typed here.', space: 'restomo' }, 'a prompt typed in the terminal takes the space shown');
});

test('the tap is read-only and gives the replay, data, started and exit; null without a terminal', () => {
  const none = rig({ pty: null });
  assert.equal(none.session.tap(), null);
  assert.equal(none.session.start().ok, false);
  assert.equal(none.heard.problems.length, 1, 'it says so, once');
  none.session.start();
  assert.equal(none.heard.problems.length, 1);
  const r = rig();
  const tap = r.session.tap();
  assert.equal('write' in tap, false);
  const heard = [];
  const offs = ['data', 'started', 'exit'].map(n => tap.on(n, v => heard.push([n, v])));
  r.session.start();
  r.pty.last().data('hello');
  r.pty.last().exit(0);
  assert.deepEqual(heard.map(h => h[0]), ['started', 'data', 'exit']);
  assert.deepEqual(heard[2][1], { code: 0 });
  assert.equal(tap.replay().data, 'hello');
  offs.forEach(off => off());
  offs[0]();
  assert.throws(() => tap.on('write', () => {}), /data, started, exit or resize/);
  const many = Array.from({ length: 16 }, () => tap.on('data', () => {}));
  assert.throws(() => tap.on('data', () => {}), /already has 16 listeners/);
  many.forEach(off => off());
  assert.equal(typeof tap.on('data', () => {}), 'function');
});

test('the brief is written whole, only when it changed', () => {
  const r = rig();
  assert.equal(r.session.writeBrief(BRIEF), true);
  assert.equal(r.session.writeBrief(BRIEF), false);
  assert.equal(r.session.writeBrief(7), false);
  assert.deepEqual(fs.readdirSync(r.dir).filter(f => f.endsWith('.tmp')), [], 'no temp file is left');
  assert.throws(() => createMainSession({ dir: 'relative', chat: r.chat, spec: () => ({}) }), /folder/);
});
