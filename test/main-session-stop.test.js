'use strict';
// The main orb's session (lib/main-session.js) on the fake terminal and a hand-moved clock: Stop is exactly one Esc for a
// turn, ends the main orb's Approve lease, and works however long the turn has been quiet; typed words never answer a
// picker or a key dialog; a refused restart keeps every message and says why; a lost conversation never types again
// what was stopped or what the old claude -p main orb left, and types its last message ahead of the newer ones; a message
// sent mid-turn from another space is never told to a workspace; the phone hears sentences it can act on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fakePty = require('./fixtures/main-term/pty.js');
const fakeClock = require('./fixtures/main-term/clock.js');
const F = require('./fixtures/main-term/files.js');
const hubChat = require('../lib/hub-chat.js');
const { createMainSession, SAY } = require('../lib/main-session.js');

const paste = words => `\x1b[200~${words}\x1b[201~`;
const iso = at => new Date(at).toISOString();

function rig({ hubJson = null, space = 'personal', spec } = {}) {
  const clock = fakeClock.create();
  const root = F.tempDir('session-stop');
  const dir = path.join(root, 'main-orb');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(root, 'hub.json');
  if (hubJson) fs.writeFileSync(file, JSON.stringify(hubJson));
  const pty = fakePty.create();
  const heard = { problems: [], sent: [] };
  const box = { space };
  const opts = {
    dir, chat: hubChat.createChat({ file, now: clock.now }), clock, pty: () => pty, model: { id: 'fable', name: 'Fable' }, space: () => box.space,
    spec: spec || (o => ({ file: 'claude.exe', args: o.resume ? ['--resume', o.resume] : [], cwd: root, env: {} })),
    onProblem: l => heard.problems.push(l), send: (n, p) => heard.sent.push([n, p]),
  };
  const session = createMainSession(opts);
  const tr = F.transcript(dir);
  const T = () => clock.now();
  const lines = (...evs) => F.lines(dir, ...evs);
  const beat = () => clock.tick(300);
  const ready = () => { session.start(); F.session(dir, T()); beat(); lines({ t: T(), e: 'session', source: 'startup', tp: tr.tp }); beat(); };
  return { session, clock, dir, file, chat: opts.chat, pty, heard, tr, T, lines, beat, ready, box };
}

test('Stop twice in one beat sends one Esc, and the Esc ends the turn from the transcript so a third Stop sends none', () => {
  const r = rig();
  r.ready();
  r.lines({ t: r.T(), e: 'prompt', task: 'Write the long plan.' });
  r.beat();
  fs.writeFileSync(path.join(r.dir, 'drive-lease.json'), '{"v":1}');
  assert.deepEqual(r.session.stop(), { ok: true, said: SAY.stopping });
  assert.equal(fs.existsSync(path.join(r.dir, 'drive-lease.json')), false, 'its Approve lease ends with the Stop');
  assert.deepEqual(r.session.stop(), { ok: true, said: SAY.already });
  assert.deepEqual(r.pty.last().written, ['\x1b'], 'exactly one Esc');
  r.beat();
  assert.deepEqual(r.session.stop(), { ok: true, said: SAY.already }, 'still that turn: no second Esc a beat later');
  r.tr.add({ type: 'user', isSidechain: false, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, timestamp: iso(r.T()) });
  r.beat();
  assert.equal(r.session.facts().running, false);
  assert.deepEqual(r.session.stop(), { ok: false, why: SAY.notBusy });
  assert.deepEqual(r.pty.last().written, ['\x1b']);
  r.lines({ t: r.T(), e: 'prompt', task: 'Now the short plan.' });
  r.beat();
  assert.deepEqual(r.session.stop(), { ok: true, said: SAY.stopping }, 'the next turn can be stopped');
  assert.deepEqual(r.pty.last().written, ['\x1b', '\x1b']);
});

test('Stop still sends its Esc when the turn has thought for longer than 90 s, and never while it waits for a key', () => {
  const r = rig();
  r.ready();
  r.lines({ t: r.T(), e: 'prompt', task: 'Think hard.' });
  r.beat();
  r.clock.tick(91000);
  assert.equal(r.session.facts().busy, false);
  assert.deepEqual(r.session.stop(), { ok: true, said: SAY.stopping });
  const k = rig();
  k.ready();
  k.lines({ t: k.T(), e: 'prompt', task: 'Go.' }, { t: k.T() + 1, e: 'notify', kind: 'permission_prompt' });
  k.beat();
  assert.deepEqual(k.session.stop(), { ok: false, why: SAY.waitKey });
  assert.deepEqual(k.pty.last().written, []);
});

test('an Enter already due is held while a picker is open, and the next message keeps its paste behind a key dialog', () => {
  const r = rig();
  r.ready();
  r.lines({ t: r.T(), e: 'prompt', task: 'Work.' }, { t: r.T() + 1, e: 'pre', id: 'b1', tool: 'Bash' });
  r.beat();
  assert.equal(r.session.say('Also check the inbox.', 'person').queued, false);
  r.lines({ t: r.T(), e: 'pre', id: 'q1', tool: 'AskUserQuestion', ask: 'Which week?', options: ['This', 'Next'] });
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), paste('Also check the inbox.'), 'the Enter does not pick the highlighted choice');
  r.lines({ t: r.T(), e: 'post', id: 'q1', tool: 'AskUserQuestion', ok: true });
  r.clock.tick(600);
  assert.equal(r.pty.last().text(), `${paste('Also check the inbox.')}\r`, 'it goes once the picker is answered');
  const k = rig();
  k.ready();
  k.lines({ t: k.T(), e: 'prompt', task: 'Work.' }, { t: k.T() + 1, e: 'pre', id: 'b1', tool: 'Bash' });
  k.beat();
  k.session.say('One.', 'person');
  k.session.say('Two.', 'phone');
  k.lines({ t: k.T(), e: 'notify', kind: 'permission_prompt' });
  k.clock.tick(1800);
  assert.equal(k.pty.last().text(), paste('One.'), 'neither the Enter nor the next paste reaches the dialog');
  k.lines({ t: k.T(), e: 'post', id: 'b1', tool: 'Bash', ok: true });
  k.clock.tick(1800);
  assert.equal(k.pty.last().text(), `${paste('One.')}\r${paste('Two.')}\r`);
});

test('a restart that is refused keeps the words it left in hub.json, says why, and the Terminal tab can show it', () => {
  let gate = true;
  const r = rig({ spec: () => (gate ? { file: 'claude.exe', args: [], cwd: 'C:\\', env: {} } : { error: 'Covort is not allowed to start Claude Code now.' }) });
  r.ready();
  r.session.say('One.', 'person');
  gate = false;
  const out = r.session.restart();
  assert.equal(out.ok, false);
  assert.equal(r.session.termState().refused, 'Covort is not allowed to start Claude Code now.');
  assert.ok(r.heard.problems.includes('Covort is not allowed to start Claude Code now.'));
  assert.ok(r.heard.sent.some(([n]) => n === 'hub.term.exit'), 'the page hears that nothing runs');
  r.session.quit();
  assert.deepEqual(hubChat.createChat({ file: r.file }).list().map(m => [m.text, m.queued]), [['One.', true]], 'the message waits in hub.json for the next start');
});

test('a message sent while the start is refused says why, and from the phone a key wait names the computer', () => {
  const r = rig({ spec: () => ({ error: 'The start gate is closed.' }) });
  const said = r.session.say('Plan it.', 'person');
  assert.deepEqual([said.ok, said.queued, said.refused], [true, true, 'The start gate is closed.']);
  const k = rig();
  k.ready();
  k.lines({ t: k.T(), e: 'prompt', task: 'Go.' }, { t: k.T() + 1, e: 'notify', kind: 'permission_prompt' });
  k.beat();
  assert.deepEqual(k.session.say('Hi.', 'phone'), { ok: false, error: SAY.waitKeyPhone });
  assert.deepEqual(k.session.say('Hi.', 'person'), { ok: false, error: SAY.waitKey });
  for (const s of Object.values(SAY)) assert.ok(!/wait(s|ing)? for its turn/i.test(s), s);
});

test('a lost conversation never types a message that was stopped, nor what the old claude -p main orb left', () => {
  const r = rig({ hubJson: { v: 2, term: true, session: F.SESSION, chat: [{ id: 1, who: 'you', text: 'Hello.', at: 1 }, { id: 2, who: 'hub', text: 'Hi.', at: 2 }], queue: [] } });
  r.ready();
  r.session.say('Delete the old release branches.', 'person');
  r.clock.tick(600);
  r.lines({ t: r.T(), e: 'prompt', task: 'Delete the old release branches.' });
  r.beat();
  r.session.stop();
  r.session.quit();
  const again = rig({ hubJson: JSON.parse(fs.readFileSync(r.file, 'utf8')) });
  again.session.start();
  again.pty.last().data(`No conversation found with session ID: ${F.SESSION}\r\n`);
  again.pty.last().exit(1);
  F.session(again.dir, again.T());
  again.clock.tick(1500);
  assert.equal(again.pty.last().text(), '', 'the stopped message is not typed again');
  const old = rig({ hubJson: { v: 2, session: F.SESSION, chat: [], queue: [{ id: 1, from: 'desk', text: 'Send the invoice to the client.', at: 1 }] } });
  old.session.start();
  old.pty.last().data(`No conversation found with session ID: ${F.SESSION}\r\n`);
  old.pty.last().exit(1);
  F.session(old.dir, old.T());
  old.clock.tick(1500);
  assert.equal(old.pty.last().text(), '', 'the old waiting message stays history');
});

test('a lost conversation at app start types its last unanswered message ahead of the newer ones still queued', () => {
  const T = Date.now();
  const r = rig({ hubJson: { v: 2, term: true, session: F.SESSION, chat: [{ id: 1, who: 'you', text: 'Earlier job.', at: T - 9000 }, { id: 2, who: 'hub', text: 'Done.', at: T - 8000 },
    { id: 3, who: 'you', text: 'Unanswered job.', at: T - 3000 }], queue: [{ id: 4, from: 'desk', text: 'Queued later.', at: T - 1000 }] } });
  r.session.start();
  r.pty.last().data(`No conversation found with session ID: ${F.SESSION}\r\n`);
  r.pty.last().exit(1);
  F.session(r.dir, r.T());
  r.clock.tick(300 + 600 + 600);
  assert.equal(r.pty.last().text(), `${paste('Unanswered job.')}\r${paste('Queued later.')}\r`);
});

test('a message sent from another space while a workspace turn runs is never told to that workspace', () => {
  const r = rig({ space: 'restomo' });
  r.ready();
  r.session.say('Draft the team release notes.', 'person');
  r.clock.tick(600);
  r.lines({ t: r.T(), e: 'prompt', task: 'Draft the team release notes.' }, { t: r.T() + 1, e: 'pre', id: 'b1', tool: 'Bash' });
  r.beat();
  assert.deepEqual(r.session.current(), { text: 'Draft the team release notes.', space: 'restomo' });
  r.box.space = 'personal';
  r.session.say('Book my doctor appointment for Tuesday.', 'phone');
  r.clock.tick(600);
  r.tr.add({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'Book my doctor appointment for Tuesday.', commandMode: 'prompt', timestamp: iso(r.T()) } });
  r.beat();
  assert.deepEqual(r.session.current(), { text: 'Book my doctor appointment for Tuesday.', space: 'personal' });
  r.tr.add({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'Typed straight into the terminal.', commandMode: 'prompt', timestamp: iso(r.T()) } });
  r.beat();
  assert.deepEqual(r.session.current(), { text: 'Typed straight into the terminal.', space: 'personal' }, 'a prompt Covort did not type is personal');
});
