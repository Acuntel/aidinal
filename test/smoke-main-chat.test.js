'use strict';
// The self-check's checks of the main orb's chat (smoke/steps/60-phone.js strictChat and 90-hub.js bothGoIn), against
// stand-in main orbs that keep the contract or break it. A stand-in writes its prompt and stop lines to
// <data>/main-orb/events.jsonl and echoes what is pasted into its terminal, as the fake Claude Code does; the phone
// listener runs on port 0 with a phone paired through its route. Nothing starts or is typed anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const phoneStep = require('../smoke/steps/60-phone');
const hubStep = require('../smoke/steps/90-hub');
const { phoneCtx, startServer, pairPhone } = require('./fixtures/phone/stand-ins');
const { until } = require('./fixtures/main-orb/stand-ins');

/**
 * A main orb whose Claude Code holds a message sent while it works and takes it as its next prompt. queueing: one that
 * still says a message waits; late: one whose terminal shows the words only once the turn has ended.
 */
function terminalHub(dataDir, bus, { turnMs = 400, queueing = false, late = false } = {}) {
  const dir = path.join(dataDir, 'main-orb');
  fs.mkdirSync(dir, { recursive: true });
  let started = false, busy = false, next = 1, messages = [], held = [], screen = '', win = null;
  const line = ev => { try { fs.appendFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ t: Date.now(), ...ev })}\n`); } catch { /* the test is over */ } };
  const add = m => { messages = [...messages, m]; try { bus.emit('hub.chat', { id: m.id }); } catch { /* a bus without the event */ } return m; };
  const run = m => {
    busy = true;
    line({ e: 'prompt', task: m.text });
    setTimeout(() => {
      line({ e: 'stop' });
      add({ id: next++, who: 'main', text: `Done: ${m.text}`, at: Date.now(), queued: false });
      if (late) screen += held.map(x => x.text).join(' ');
      busy = false;
      const after = held.shift();
      if (after) run(after);
    }, turnMs);
  };
  return {
    show: () => { win = {}; return win; }, window: () => win, start: () => { started = true; return { ok: true }; },
    state: () => ({ busy, ready: started, queued: 0, space: 'restomo', view: 'everyone' }),
    termTap: () => ({ replay: () => ({ data: screen }), on: () => () => {} }),
    chat: (limit = 50) => messages.slice(-Math.min(200, limit)).map(m => ({ ...m })),
    say(text, meta) {
      const m = add({ id: next++, who: meta && meta.from === 'phone' ? 'phone' : 'person', text, at: Date.now(), queued: false });
      const working = busy;
      if (!late || !working) screen += text;
      if (working) held = [...held, m]; else run(m);
      return { ok: true, id: m.id, queued: queueing && working };
    },
  };
}

function helper(ctx) {
  const notes = [];
  return { notes, h: { ctx, real: false, note: n => notes.push(n), assert: (ok, message) => { if (!ok) throw new Error(message); }, until: (cond, o = {}) => until(cond, o.what || 'the step') } };
}

test('the strict chat check passes when the phone\'s message goes in at once and becomes the next prompt', { timeout: 60000 }, async t => {
  const ctx = phoneCtx(t);
  ctx.hub = terminalHub(ctx.dataDir, ctx.bus);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const { notes, h } = helper(ctx);
  await phoneStep.strictChat(h, phoneStep.asker(port), cookie, ctx.hub);
  assert.match(notes.at(-1), /answered 200 with queued false, was in its terminal before the turn's Stop/);
  assert.ok(ctx.hub.window(), 'the step showed the main orb');
  const chat = ctx.hub.chat(200);
  assert.deepEqual(chat.map(m => m.who), ['person', 'phone', 'main', 'main'], 'the phone\'s message went in during the turn, then was answered');
});

test('the strict chat check fails when the message still waits, or reaches the terminal only after the turn', { timeout: 60000 }, async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  // Each stand-in has its own data folder for its lines; the phone listener reads ctx.hub when it answers.
  const run = async (opts, name) => {
    const own = { ...ctx, dataDir: path.join(ctx.dataDir, name) };
    ctx.hub = terminalHub(own.dataDir, ctx.bus, opts);
    return phoneStep.strictChat(helper(own).h, phoneStep.asker(port), cookie, ctx.hub);
  };
  await assert.rejects(run({ queueing: true }, 'queueing'), /A message posted while the main orb worked answered 200/);
  await assert.rejects(run({ late: true }, 'late'), /only after its turn had ended/);
});

test('the main orb step\'s two messages both go in at once and are both answered, and a message that waits fails it', { timeout: 60000 }, async t => {
  const ctx = phoneCtx(t);
  ctx.hub = terminalHub(ctx.dataDir, ctx.bus, { turnMs: 200 });
  const { notes, h } = helper(ctx);
  await hubStep.bothGoIn(h);
  assert.match(notes.at(-1), /Two messages went into the main orb's Claude Code at once/);
  ctx.hub = terminalHub(ctx.dataDir, ctx.bus, { queueing: true, turnMs: 200 });
  await assert.rejects(hubStep.bothGoIn(h), /A message sent while the main orb worked did not go in at once/);
});
