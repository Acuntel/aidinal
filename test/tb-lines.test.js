'use strict';
// TB decision 2 on the computer's side: a message from a phone may hold new lines, and they go through whole. The say
// route (lib/phone-server.js) takes a line break for the main orb and for one of your own orbs; an orb gets the words as
// ONE bracketed paste with Enter after it (lib/phone-remote.js), so a new line never acts as Enter early; the main
// orb's session (lib/main-session.js) types them as one paste too. Every other control character, ESC included, is
// refused as before, so an embedded ESC[201~ (or its one-byte CSI form) can never end the paste early and type the rest
// as keys. Retry ids and slash commands keep working: a message whose first line starts with / is a slash command.
// Every request goes through the real listener on port 0, with a phone paired through its route; nothing is typed into
// a real terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const remote = require('../lib/phone-remote');
const suggest = require('../lib/suggest');
const fakePty = require('./fixtures/main-term/pty.js');
const fakeClock = require('./fixtures/main-term/clock.js');
const F = require('./fixtures/main-term/files.js');
const hubChat = require('../lib/hub-chat.js');
const { createMainSession, SAY: MAIN_SAY } = require('../lib/main-session.js');
const path = require('node:path');
const fs = require('node:fs');
const { phoneCtx, addOrb, standInHub, ask, startServer, pairPhone, sats } = require('./fixtures/phone/stand-ins');

const HIDDEN = 'This message holds a control or hidden character, so it was not sent.';
const SHELL = 'Words that start with ! run as a shell command, so type them in the Terminal.';
const ESC = String.fromCharCode(27);
const CSI = String.fromCharCode(0x9b);   // the one-byte form of ESC [
const ORB = 'pc1_orb_estimates';
const paste = words => `${remote.PASTE_START}${words}${remote.PASTE_END}`;

// A ctx with one of your own orbs that records what is typed into it, and the main orb's stand-in.
function linesCtx(t) {
  const calls = [];
  const ctx = phoneCtx(t, { typeWhenReady: (rec, words, opts) => { calls.push({ orb: rec.orbId, words, enter: opts && opts.enter === true }); return 'typed'; } });
  ctx.hub = standInHub(ctx.bus);
  addOrb(ctx, { orbId: ORB, status: { name: 'Estimates: room quantities', workspace: 'restomo', state: 'working', sats: sats(0, 0, 0, 0) } });
  return { ctx, calls };
}

async function paired(t, ctx) {
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  return { post: body => ask(port, { method: 'POST', path: '/api/phone/say', body, cookie }) };
}

test('a message with new lines goes to your orb whole, inside one paste, with one Enter after it', async t => {
  const { ctx, calls } = linesCtx(t);
  const { post } = await paired(t, ctx);
  const text = 'Use the second price column.\nThen send me the total.\n\nKeep the tax notes.';
  const r = await post({ text: `  ${text}\n`, to: ORB });
  assert.deepEqual([r.status, r.json], [200, { ok: true, queued: false }]);
  assert.deepEqual(calls, [{ orb: ORB, words: paste(text), enter: true }], 'the new lines sit inside the paste; Enter is asked for once, after it');
  assert.equal(calls[0].words.split(remote.PASTE_END).length, 2, 'the paste ends exactly once');
  assert.equal(ctx.hub.calls.length, 0, 'the main orb was not told');
});

test('a message with new lines goes to the main orb whole', async t => {
  const { ctx } = linesCtx(t);
  const { post } = await paired(t, ctx);
  const r = await post({ text: 'Is Brady on the room scan?\nAnd how far is the estimate?' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(ctx.hub.calls, [['Is Brady on the room scan?\nAnd how far is the estimate?', { from: 'phone' }]]);
});

test('ESC, a one-byte CSI, a CR, a tab and every other control or hidden character stay refused, new lines or not', async t => {
  const { ctx, calls } = linesCtx(t);
  const { post } = await paired(t, ctx);
  const refused = [
    `two${ESC}[201~ lines`, `Fine.\n${ESC}[201~\n/logout`, `Fine.\n${CSI}201~rm -rf build`, `Stop ${ESC}[A now`, `${ESC}[200~inside`,
    'Fine.\rRun the deploy', 'Fine.\r\nRun the deploy', 'Tab\there', `Bell${String.fromCharCode(7)}`, 'Look\u200bhere', 'One\u2028two', 'Back\u202eward',
    `Nul${String.fromCharCode(0)}`, `Del${String.fromCharCode(0x7f)}`, 'Next\u0085line', 'Half\ud800surrogate', 'Mark\ufeffhere',
  ];
  for (const to of [ORB, '']) {
    for (const text of refused) {
      const r = await post({ text, ...(to ? { to } : {}) });
      assert.deepEqual([r.status, r.json.error], [400, HIDDEN], `${to || 'main'}: ${JSON.stringify(text)}`);
    }
  }
  assert.deepEqual(calls, [], 'nothing was typed into the orb');
  assert.deepEqual(ctx.hub.calls, [], 'the main orb was never asked');
});

test('a first line that starts with / is still a slash command, and one that starts with ! still stays in the Terminal', async t => {
  const { ctx, calls } = linesCtx(t);
  const { post } = await paired(t, ctx);
  assert.equal(suggest.commandOf('/compact\nkeep the tax notes'), 'slash');
  assert.equal(suggest.commandOf('Look at this.\n/compact'), '', 'a slash on a later line is words');
  assert.equal(suggest.commandOf('Look at this.\n!ls'), '', 'so is a ! on a later line');
  const slash = await post({ text: '/compact\nkeep the tax notes', to: ORB });
  assert.deepEqual([slash.status, slash.json], [200, { ok: true, queued: false }]);
  assert.deepEqual(calls.at(-1).words, paste('/compact\nkeep the tax notes'));
  for (const text of ['!git status\nand more', '\n  !ls']) {
    const r = await post({ text, to: ORB });
    assert.deepEqual([r.status, r.json.error], [400, SHELL], JSON.stringify(text));
  }
  const later = await post({ text: 'Look at this.\n!ls is not run here', to: ORB });
  assert.equal(later.status, 200, 'a ! on a later line is only words inside the paste');
  assert.equal(calls.length, 2);
});

test('a multi-line message sent again with its id is typed once; other words with that id are refused', async t => {
  const { ctx, calls } = linesCtx(t);
  const { post } = await paired(t, ctx);
  const id = '00000000-0000-4000-8000-0000000000a1';
  const body = { text: 'First line.\nSecond line.', to: ORB, id };
  const first = await post(body);
  const again = await post(body);
  assert.deepEqual([again.status, again.json], [first.status, first.json]);
  assert.equal(calls.length, 1, 'typed once');
  const other = await post({ ...body, text: 'First line.\nAnother line.' });
  assert.equal(other.status, 409);
  assert.equal(calls.length, 1);
});

test('the main orb\'s session types a multi-line message as one paste with Enter after, and still refuses ESC', () => {
  const clock = fakeClock.create();
  const root = F.tempDir('tb-lines');
  const dir = path.join(root, 'main-orb');
  fs.mkdirSync(dir, { recursive: true });
  const pty = fakePty.create();
  const chat = hubChat.createChat({ file: path.join(root, 'hub.json'), now: clock.now });
  const session = createMainSession({ dir, chat, clock, pty: () => pty, model: { id: 'fable', name: 'Fable' },
    spec: () => ({ file: 'claude.exe', args: [], cwd: root, env: {} }), exists: () => false });
  session.start({ cols: 100, rows: 30 });
  F.session(dir, clock.now(), {});
  clock.tick(300);
  const said = session.say('Plan the week.\nStart with the estimates.', 'phone');
  assert.deepEqual([said.ok, said.queued], [true, false]);
  assert.equal(pty.last().text(), paste('Plan the week.\nStart with the estimates.'), 'no Enter while the paste is typed');
  clock.tick(600);
  assert.equal(pty.last().text(), `${paste('Plan the week.\nStart with the estimates.')}\r`);
  assert.deepEqual(session.say(`Plan.\n${ESC}[201~\n/logout`, 'phone'), { ok: false, error: MAIN_SAY.hidden });
  assert.deepEqual(session.say(`Plan.\n${CSI}201~`, 'phone'), { ok: false, error: MAIN_SAY.hidden });
  assert.equal(pty.last().text(), `${paste('Plan the week.\nStart with the estimates.')}\r`, 'nothing more reached Claude Code');
  session.quit();
});
