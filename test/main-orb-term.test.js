'use strict';
// The main orb as one interactive Claude Code in a terminal (hub.js with lib/main-session.js), under plain Node on the
// stand-ins of test/fixtures/main-orb: ctx.pty is the fake terminal and the clock is the test's own, so nothing starts,
// shows or spends. A message goes in at once (queued only before Claude Code is ready), the brief is written before it
// is typed, Stop is one Esc and computer use's stop, a computer tool drives, the doors and events of its Terminal and
// Plain tabs, the answer goes into the chat log with its links, and a quit or Windows ending keeps every message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { isFullSentence } = require('../lib/copy');
const { ROOT, SESSION, startMain, settled, chatEvents, hubDoor, disk, paste, opened } = require('./fixtures/main-orb/stand-ins');

const BRIEF_BLOCK = /^<orbs>\n[^<>]*<\/orbs>\n\n$/;

// A main orb whose Claude Code has started and is ready, with its session line written.
function readyMain(t, over = {}) {
  const m = startMain(t, over);
  m.cc.ready();
  m.cc.lines({ t: Date.now(), e: 'session', source: 'startup', tp: m.cc.tr.tp, session: SESSION });
  m.cc.beat();
  return m;
}

// One turn of Claude Code: its prompt line, the transcript's answer, and its Stop, read by two beats.
function turn(m, prompt, answer) {
  const at = Date.now();
  m.cc.lines({ t: at, e: 'prompt', task: prompt });
  m.cc.tr.prompt(prompt, at + 1);
  m.cc.tr.reply(answer, at + 2);
  m.cc.lines({ t: at + 3, e: 'stop' });
  m.cc.beat();
  m.cc.beat();
}

test('ctx.hub keeps its contract and adds start, feed and termTap; state adds waiting, running and ready', t => {
  const { hub } = startMain(t, { shown: false });
  for (const name of ['state', 'say', 'chat', 'tell', 'addBrief', 'addCommand', 'window', 'show', 'account', 'doing', 'start', 'feed', 'termTap']) assert.equal(typeof hub[name], 'function', name);
  const s = hub.state();
  assert.deepEqual([s.busy, s.space, s.view, s.queued, s.waiting, s.running, s.ready], [false, 'personal', 'mine', 0, '', false, false]);
  assert.deepEqual(s.usage.windows, []);
  assert.deepEqual(hub.feed(), { v: 1, items: [], earlier: [] });
});

test('show starts its Claude Code in a terminal: no -p, on the main orb\'s folder and account, with the port and token as given', t => {
  const keep = { port: process.env.AIDINAL_PORT, token: process.env.AIDINAL_TOKEN };
  process.env.AIDINAL_PORT = '4317';
  process.env.AIDINAL_TOKEN = 'a'.repeat(36);
  t.after(() => { for (const [k, v] of [['AIDINAL_PORT', keep.port], ['AIDINAL_TOKEN', keep.token]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const { pty, dir, hub } = startMain(t);
  assert.equal(pty.spawned.length, 1);
  const { args, opts } = pty.last();
  for (const flag of ['-p', '--print', '--output-format', '--verbose']) assert.equal(args.includes(flag), false, flag);
  assert.equal(args[args.indexOf('--model') + 1], 'claude-fable-5-2');
  assert.equal(args[args.indexOf('--append-system-prompt-file') + 1], path.join(dir, 'hub.md'));
  assert.deepEqual([opts.env.AIDINAL_HUB, opts.env.AIDINAL_ORB_DIR, opts.env.AIDINAL_ORB_NAME, opts.env.AIDINAL_PORT, opts.env.AIDINAL_TOKEN],
    ['1', path.join(dir, 'main-orb'), 'Main orb', '4317', 'a'.repeat(36)]);
  assert.equal(opts.env.CLAUDE_CONFIG_DIR, undefined, 'Main runs with no slot');
  assert.equal(hub.show(), hub.window(), 'showing it again starts nothing more');
  assert.equal(pty.spawned.length, 1);
});

test('say before Claude Code is ready answers queued true, and the message is typed once this start\'s session.json appears', async t => {
  const { hub, rec, cc } = startMain(t);
  for (const bad of ['', '   ', undefined, null, 7, {}, 'x'.repeat(4001), '!rm -rf build', 'Go\u001b[A']) {
    const r = hub.say(bad, { from: 'phone' });
    assert.equal(r.ok, false);
    assert.ok(isFullSentence(r.error), r.error);
  }
  const r = hub.say('  What is left?  ', { from: 'person' });
  assert.deepEqual([r.ok, typeof r.id, r.queued], [true, 'number', true]);
  assert.deepEqual(hub.chat().map(m => [m.who, m.text, m.queued]), [['person', 'What is left?', true]]);
  assert.equal(cc.text(), '');
  cc.ready();
  cc.enter();
  assert.equal(cc.text(), `${paste('What is left?')}\r`);
  assert.deepEqual(hub.chat().map(m => m.queued), [false]);
  assert.ok(chatEvents(rec).filter(e => e.id === r.id).length >= 2, 'the bus said it was added and that it went in');
  for (const e of chatEvents(rec)) assert.deepEqual(Object.keys(e), ['id']);
});

test('say while it works goes in at once: queued false, the terminal gets the paste then Enter, and two messages both go', t => {
  const m = readyMain(t);
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'First job.' }, { t: Date.now() + 1, e: 'pre', id: 'b1', tool: 'Bash', say: 'Run the tests' });
  m.cc.beat();
  assert.equal(m.hub.state().busy, true);
  const two = m.hub.say('Second job.', { from: 'phone' });
  const three = m.hub.say('Third job.', { from: 'person' });
  assert.deepEqual([two.queued, three.queued], [false, false]);
  m.cc.enter();
  m.cc.enter();
  assert.equal(m.cc.text(), `${paste('Second job.')}\r${paste('Third job.')}\r`);
  assert.deepEqual(m.hub.chat().map(x => [x.who, x.text, x.queued]), [['phone', 'Second job.', false], ['person', 'Third job.', false]]);
  assert.equal(m.hub.state().queued, 0);
});

test('the brief is written to brief.txt as one <orbs> block before each message is typed', t => {
  const m = readyMain(t);
  m.S.orbs.set('sonnet#1', require('./fixtures/main-orb/stand-ins').orbRec('sonnet', 1, { state: 'working 1' }));
  const file = path.join(m.cc.dir, 'brief.txt');
  m.hub.say('Hello.', { from: 'person' });
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, BRIEF_BLOCK);
  assert.match(text, /Sonnet 1 \(Sonnet\): working\./);
  assert.ok(text.length <= 3000);
  m.S.bus.emit('orb-closed');
  assert.match(fs.readFileSync(file, 'utf8'), BRIEF_BLOCK, 'the bus events it hears write it again');
});

test('nothing is typed while it waits for a key, a picker or a sign-in, and the page and the phone get a sentence', async t => {
  const m = readyMain(t);
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'Go' }, { t: Date.now() + 1, e: 'notify', kind: 'permission_prompt' });
  m.cc.beat();
  assert.deepEqual(m.hub.say('Hello.', { from: 'phone' }), { ok: false, error: 'The main orb is waiting for a key on the computer, so press it there first.' });
  const r = m.hub.say('Hello.', { from: 'person' });
  assert.deepEqual(r, { ok: false, error: 'The main orb is waiting for a key in Terminal, so answer it there first.' });
  assert.equal((await hubDoor(m.S, 'hub.state')).waiting, 'keys');
  assert.equal(m.hub.state().waiting, 'keys');
  assert.equal(m.cc.text(), '');
});

test('the bus hears main-orb when it starts or stops working or waiting for a key, so the home says so at once', t => {
  const m = readyMain(t);
  const heard = () => m.rec.emitted.filter(e => e[0] === 'main-orb').length;
  const before = heard();
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'Go' }, { t: Date.now() + 1, e: 'notify', kind: 'permission_prompt' });
  m.cc.beat();
  assert.equal(heard(), before + 1, 'working and waiting for a key, said once');
  m.cc.beat();
  assert.equal(heard(), before + 1, 'nothing new, nothing said');
  m.cc.lines({ t: Date.now(), e: 'stop' });
  m.cc.beat();
  assert.equal(heard(), before + 2);
});

test('Stop sends one Esc and calls computer.stop for the main orb; with nothing running it says so', async t => {
  const stops = [];
  const m = readyMain(t, { ctx: { computer: { stop: key => stops.push(key), pending: () => 0, port: () => 0 } } });
  assert.deepEqual(await hubDoor(m.S, 'hub.stop'), { ok: false, why: 'The main orb is not working on anything, so there was nothing to stop.' });
  assert.deepEqual(stops, ['hub'], 'computer use is told to stop every time');
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'Send the report.' });
  m.cc.beat();
  assert.deepEqual(await hubDoor(m.S, 'hub.stop'), { ok: true, said: 'Stopping the main orb.' });
  assert.deepEqual(await hubDoor(m.S, 'hub.stop'), { ok: true, said: 'The main orb is already stopping.' });
  assert.deepEqual(m.cc.term().written, ['\x1b'], 'one Esc for the turn');
  assert.deepEqual(stops, ['hub', 'hub', 'hub']);
});

test('Stop halts a sub-agent that drives the screen after the main turn ended, with no Esc', async t => {
  const stops = [];
  const m = readyMain(t, { ctx: { computer: { stop: key => stops.push(key), pending: () => 0, port: () => 0 } } });
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'Open Outlook.' }, { t: Date.now() + 1, e: 'pre', id: 'a1', tool: 'Agent' }, { t: Date.now() + 2, e: 'stop' },
    { t: Date.now() + 3, e: 'pre', id: 'c1', tool: 'mcp__computer__click', agent: 'ag1' });
  m.cc.beat();
  const s = await hubDoor(m.S, 'hub.state');
  assert.deepEqual([s.driving, s.busy], [true, false]);
  assert.deepEqual(await hubDoor(m.S, 'hub.stop'), { ok: true, said: 'Stopped what the main orb was doing on the screen.' });
  assert.deepEqual(stops, ['hub']);
  assert.deepEqual(m.cc.term().written, [], 'no Esc: its own turn was over');
});

test('a computer tool drives: the state says so, and a hidden main orb comes back without the keyboard', async t => {
  const m = readyMain(t);
  m.hub.window().hide();
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'Open Outlook.' }, { t: Date.now() + 1, e: 'pre', id: 'c1', tool: 'mcp__computer__click', say: 'Clicking' });
  m.cc.beat();
  const s = await hubDoor(m.S, 'hub.state');
  assert.deepEqual([s.driving, s.busy, s.glow], [true, true, 'working']);
  assert.equal(m.hub.window().shownInactive, true);
  m.cc.lines({ t: Date.now(), e: 'stop' });
  m.cc.beat();
  assert.equal((await hubDoor(m.S, 'hub.state')).driving, false);
});

test('each answer goes into the chat log with its links, which only the main orb\'s page opens', async t => {
  const m = readyMain(t);
  const page = path.join(ROOT, 'hub.html');
  m.hub.say('Show me.', { from: 'person' });
  m.cc.enter();
  turn(m, 'Show me.', `The mock is ready.\n${page}\nhttps://example.com/report`);
  assert.deepEqual(m.hub.chat().map(x => [x.who, x.text]), [['person', 'Show me.'], ['main', 'The mock is ready.']]);
  opened.length = 0;
  assert.deepEqual(await hubDoor(m.S, 'hub.link', { link: page }), { ok: true });
  assert.deepEqual(await hubDoor(m.S, 'hub.link', { link: 'https://example.com/report' }), { ok: true });
  assert.deepEqual(opened, [['file', page], ['web', 'https://example.com/report']]);
  assert.match((await hubDoor(m.S, 'hub.link', { link: path.join(ROOT, 'main.js') })).error, /^The main orb opens only/);
  const feed = await hubDoor(m.S, 'hub.feed');
  const end = feed.items.filter(i => i.k === 'end').pop();
  assert.deepEqual([end.text, end.links], ['The mock is ready.', [page, 'https://example.com/report']]);
  assert.deepEqual(m.hub.feed(), feed, 'ctx.hub.feed() is the door\'s answer');
  await settled();
  assert.ok(m.rec.sent.some(([target, name, p]) => target === 'hub' && name === 'hub.feed' && p.at > 0), 'the page heard the feed change');
});

test('the Terminal tab\'s doors: start or resize, keys of at most 16 KB, a resize, the replay, and the tab kept', async t => {
  const m = startMain(t);
  m.cc.term().exit(0);
  assert.match((await hubDoor(m.S, 'hub.term.write', { data: 'x' })).error, /not running/);
  assert.deepEqual(await hubDoor(m.S, 'hub.term.start', { cols: 120, rows: 40 }), { ok: true, started: true, resumed: false });
  assert.equal(m.pty.spawned.length, 2, 'the Terminal tab starts it again after it ended');
  assert.deepEqual(m.cc.term().size, { cols: 120, rows: 40 });
  assert.deepEqual(await hubDoor(m.S, 'hub.term.start', { cols: 90, rows: 30 }), { ok: true, started: false });
  assert.deepEqual(m.cc.term().size, { cols: 90, rows: 30 });
  assert.deepEqual(await hubDoor(m.S, 'hub.term.resize', { cols: 100, rows: 32 }), { ok: true, cols: 100, rows: 32 });
  for (const bad of [null, {}, { cols: 'wide', rows: 3 }]) assert.ok(isFullSentence((await hubDoor(m.S, 'hub.term.resize', bad)).error), JSON.stringify(bad));
  assert.deepEqual(await hubDoor(m.S, 'hub.term.write', { data: 'hi' }), { ok: true });
  for (const bad of [null, { data: 7 }, { data: '' }, { data: 'x'.repeat(16 * 1024 + 1) }]) assert.ok(isFullSentence((await hubDoor(m.S, 'hub.term.write', bad)).error), JSON.stringify(bad));
  m.cc.term().data('Claude Code\r\n> ');
  const replay = await hubDoor(m.S, 'hub.term.replay');
  assert.deepEqual([replay.data, replay.running, replay.ended], ['Claude Code\r\n> ', true, 0]);
  assert.ok(m.rec.sent.some(([target, name, p]) => target === 'hub' && name === 'hub.term' && p.d === 'Claude Code\r\n> '));
  assert.ok(m.rec.sent.some(([target, name, p]) => target === 'hub' && name === 'hub.term.started' && p.startedAt > 0));
  assert.deepEqual(await hubDoor(m.S, 'hub.tab', { tab: 'terminal' }), { ok: true, tab: 'terminal' });
  assert.equal((await hubDoor(m.S, 'hub.state')).tab, 'terminal');
  assert.equal(disk(m.dir).tab, 'terminal', 'the last tab used is kept in hub.json');
  assert.match((await hubDoor(m.S, 'hub.tab', { tab: 'chat' })).error, /Needs you, Plain or Terminal/);
  m.cc.term().exit(0);
  assert.ok(m.rec.sent.some(([target, name]) => target === 'hub' && name === 'hub.term.exit'));
  for (const name of ['hub.term.start', 'hub.term.write', 'hub.term.resize', 'hub.term.replay', 'hub.feed', 'hub.tab']) {
    assert.match((await m.S.doors.run(name, {}, { kind: 'orb' })).error, /is not open to this window/, name);
  }
});

test('the page state is v2: today\'s fields without the chat, with the tab, what it waits for, the terminal and the feed\'s time', async t => {
  const m = startMain(t, { shown: false, ctx: { config: { ...require('./fixtures/main-orb/stand-ins').CONFIG, look: { jiggle: 0.4, openDepth: 0.3, view: 'terminal', reduceMotion: 'system' } } } });
  const s = await hubDoor(m.S, 'hub.state');
  assert.equal(s.v, 2);
  assert.equal('chat' in s, false);
  for (const k of ['person', 'space', 'view', 'spaces', 'busy', 'driving', 'paused', 'queued', 'needs', 'needsCount', 'glow', 'look', 'talkKey', 'account', 'orbs', 'tab', 'waiting', 'term', 'feedAt']) assert.ok(k in s, k);
  assert.equal(s.tab, 'terminal', 'with no tab kept, the look\'s view');
  assert.deepEqual(Object.keys(s.term).sort(), ['ended', 'pending', 'ready', 'refused', 'running', 'startedAt', 'stuck']);
  assert.ok(JSON.stringify(s).length < 64 * 1024);
});

test('a quit or Windows ending kills the terminal, and words not yet typed stay in hub.json for the next start', t => {
  const dir = require('./fixtures/main-orb/stand-ins').tempDir(t);
  const one = startMain(t, { dir });
  one.hub.say('First job.', { from: 'person' });
  one.hub.window().emit('session-end');
  assert.equal(one.cc.term().killed, true);
  assert.equal(one.hub.say('During the quit.', { from: 'phone' }).queued, true);
  assert.deepEqual(disk(dir).queue.map(q => q.text), ['First job.', 'During the quit.']);
  const two = startMain(t, { dir });
  two.cc.ready();
  two.cc.enter();
  two.cc.enter();
  assert.equal(two.cc.text(), `${paste('First job.')}\r${paste('During the quit.')}\r`);
  assert.deepEqual(disk(dir).queue, []);
});

test('the start gate and missing rules refuse a start with one sentence, and the message waits for the next one', async t => {
  let open = false;
  const gate = { ok: () => true, refusal: () => (open ? '' : 'The guard file guard.ps1 is missing from the app folder, so orbs cannot start.'), results: () => [], recheck: () => open };
  const m = startMain(t, { ctx: { gate } });
  assert.equal(m.pty.spawned.length, 0);
  assert.ok(m.S.problems.includes('The guard file guard.ps1 is missing from the app folder, so orbs cannot start.'));
  assert.equal(m.hub.say('Hello.', { from: 'person' }).queued, true);
  assert.equal((await hubDoor(m.S, 'hub.state')).term.refused, 'The guard file guard.ps1 is missing from the app folder, so orbs cannot start.', 'the Terminal tab can say why');
  open = true;
  assert.equal(m.hub.start().ok, true);
  assert.equal(m.hub.state().running, true);
  assert.equal((await hubDoor(m.S, 'hub.state')).term.refused, '');
  m.cc.ready();
  m.cc.enter();
  assert.equal(m.cc.text(), `${paste('Hello.')}\r`);
  const bare = startMain(t, { ctx: { generated: { settings: '', rules: '', hubRules: '' } } });
  assert.equal(bare.pty.spawned.length, 0);
  assert.ok(bare.S.problems.some(p => /^The generated hook settings or rules are missing/.test(p)));
});

test('without ctx.pty it says so once and starts nothing; ctx.hub.termTap is null', t => {
  const m = startMain(t, { pty: null });
  assert.equal(m.hub.termTap(), null);
  assert.equal(m.hub.say('Hello.', { from: 'person' }).queued, true);
  assert.equal(m.S.problems.filter(p => /terminal is not available here/.test(p)).length, 1);
});

test('ctx.hub.termTap is read-only: the replay, then data, started and exit', t => {
  const m = startMain(t, { shown: false });
  const tap = m.hub.termTap();
  assert.deepEqual(Object.keys(tap).sort(), ['on', 'replay']);
  const heard = [];
  for (const name of ['data', 'started', 'exit']) tap.on(name, v => heard.push([name, v]));
  m.hub.start();
  m.cc.term().data('hello');
  m.cc.term().exit(2);
  assert.deepEqual(heard.map(h => h[0]), ['started', 'data', 'exit']);
  assert.deepEqual(heard[2][1], { code: 2 });
  assert.equal(tap.replay().data, 'hello');
});

test('ctx.hub.termTap carries the terminal\'s size, so a phone draws it at its own width, and says a new one', async t => {
  const m = startMain(t, { shown: false });
  const tap = m.hub.termTap();
  const sizes = [];
  tap.on('resize', g => sizes.push(g));
  m.hub.start();
  await hubDoor(m.S, 'hub.term.resize', { cols: 96, rows: 28 });
  assert.deepEqual(tap.replay().grid, { cols: 96, rows: 28 });
  assert.deepEqual(sizes.at(-1), { cols: 96, rows: 28 });
  assert.throws(() => tap.on('write', () => {}), /hears data, started, exit or resize/);
});

test('in the self-check the page\'s start only keeps its size, and Claude Code starts through ctx.hub.start() alone', async t => {
  const prev = process.env.AIDINAL_SMOKE_CLAUDE_CONFIG;
  process.env.AIDINAL_SMOKE_CLAUDE_CONFIG = require('./fixtures/main-orb/stand-ins').tempDir(t);
  t.after(() => { if (prev === undefined) delete process.env.AIDINAL_SMOKE_CLAUDE_CONFIG; else process.env.AIDINAL_SMOKE_CLAUDE_CONFIG = prev; });
  const m = startMain(t, { ctx: { SMOKE: true } });
  assert.deepEqual(await hubDoor(m.S, 'hub.term.start', { cols: 90, rows: 30 }), { ok: true, started: false });
  assert.equal(m.pty.spawned.length, 0, 'the page never starts Claude Code in the self-check');
  m.hub.start();
  assert.deepEqual(m.pty.last().size, { cols: 90, rows: 30 }, 'it starts at the size the page gave');
  assert.equal((await hubDoor(m.S, 'hub.term.start', { cols: 100, rows: 30 })).ok, true);
  assert.deepEqual(m.pty.last().size, { cols: 100, rows: 30 }, 'once started, the page\'s start resizes it');
});

test('hub.state names where the terminal\'s link addon is served, as an orb\'s views.state does', async t => {
  const m = startMain(t);
  assert.equal((await hubDoor(m.S, 'hub.state')).links, '/vendor/@xterm/addon-web-links');
});

test('what the main orb is on goes only where its message was written: that workspace\'s mailbox and orbs, and personal orbs', async t => {
  const m = readyMain(t);
  const source = m.S.context.sources[0];
  const orbIn = workspace => source({ key: 'sonnet#1', orb: { workspace } });
  const lease = 'Draft my reply to the landlord about the lease.';
  m.hub.say(lease, { from: 'person' });
  m.cc.enter();
  await hubDoor(m.S, 'hub.space', { space: 'restomo' });
  m.cc.lines({ t: Date.now(), e: 'prompt', task: lease });
  m.cc.beat();
  assert.deepEqual([m.hub.doing(), m.hub.doing('restomo')], ['', ''], 'the mailbox never hears a personal message');
  assert.equal(orbIn('restomo'), null, 'nor do the workspace\'s orbs');
  assert.deepEqual(orbIn('personal'), { main: lease }, 'a personal orb is told, on this computer only');
  m.cc.lines({ t: Date.now(), e: 'stop' });
  m.cc.beat();
  assert.deepEqual([m.hub.doing(), orbIn('personal')], ['', null], 'nothing is said between turns');
  const team = 'Plan the estimates tab for the team.';
  m.hub.say(team, { from: 'phone' });
  m.cc.enter();
  m.cc.lines({ t: Date.now(), e: 'prompt', task: team });
  m.cc.beat();
  assert.deepEqual([m.hub.doing(), m.hub.doing('restomo'), m.hub.doing('acme')], [team, team, '']);
  assert.deepEqual([orbIn('restomo'), orbIn('personal'), orbIn('acme')], [{ main: team }, { main: team }, null]);
});

test('an old hub.json queue from the claude -p main orb becomes history, is never typed, and one notice says so', t => {
  const dir = require('./fixtures/main-orb/stand-ins').tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, session: SESSION, chat: [], queue: [{ id: 1, from: 'desk', text: 'Waited under -p.', at: 5 }] }));
  const m = startMain(t, { dir });
  m.cc.ready();
  m.cc.enter();
  assert.equal(m.cc.text(), '');
  assert.deepEqual(m.rec.notices.filter(n => /now runs in a terminal/.test(n)).length, 1);
  assert.deepEqual(m.hub.feed().earlier, [{ who: 'you', text: 'Waited under -p.', links: [] }]);
  assert.deepEqual(m.cc.term().args.slice(-2), ['--resume', SESSION], 'the old conversation goes on in the terminal');
});

test('no file builds claude -p, and hub.js polls nothing', () => {
  const sources = ['main.js', 'server.js', 'hub.js', 'hubctl.js', ...fs.readdirSync(path.join(ROOT, 'parts')).map(f => `parts/${f}`), ...fs.readdirSync(path.join(ROOT, 'lib')).map(f => `lib/${f}`)]
    .filter(f => f.endsWith('.js'));
  const withPrint = sources.filter(f => /['"]-p['"]|['"]--print['"]/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepEqual(withPrint, []);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'hub.js'), 'utf8'), /Get-CimInstance|execFile|setInterval|child_process/);
  assert.ok(fs.readFileSync(path.join(ROOT, 'hub.js'), 'utf8').split('\n').length <= 721, 'hub.js holds 720 lines or fewer');
});
