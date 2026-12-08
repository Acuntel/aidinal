'use strict';
// Named doors from a real page: an orb's page calls app.ping and hears pong, is refused the hub's own door, an unknown
// door and a message over 64 KB, each with a sentence, and hears an event the shell sends to every orb. The orb comes
// back quietly, so no Claude Code is started.
const MODEL = 'sonnet';
const EVENT = 'smoke-check';
const TOO_BIG = 70000;                     // characters: more than the 64 KB a door takes

const call = (h, win, name, payload) => h.js(win, `window.aidinal.call(${JSON.stringify(name)}${payload === undefined ? '' : ', ' + payload})`);
const refusal = answer => (answer && typeof answer === 'object' && typeof answer.error === 'string' ? answer.error : '');

async function refusals(h, win) {
  const hubOnly = refusal(await call(h, win, 'hub.state'));
  h.assert(hubOnly === 'The hub.state door is not open to this window.', `The hub's own door answered an orb with ${JSON.stringify(hubOnly)}.`);
  const unknown = refusal(await call(h, win, 'smoke.no-such-door'));
  h.assert(unknown === 'Aidinal has no door called smoke.no-such-door.', `An unknown door answered ${JSON.stringify(unknown)}.`);
  const big = refusal(await call(h, win, 'app.ping', `'x'.repeat(${TOO_BIG})`));
  h.assert(/takes at most 64 KB/.test(big), `A message over 64 KB answered ${JSON.stringify(big)}.`);
  h.note(`Refused, each with a sentence: ${hubOnly} ${unknown} ${big}`);
}

async function hears(h, rec) {
  await h.js(rec.win, `window.smokeHeard = []; window.smokeStop = window.aidinal.on(${JSON.stringify(EVENT)}, p => window.smokeHeard.push(p)); 1`);
  const reached = h.ctx.send('orb', EVENT, { n: 1 });
  h.assert(reached >= 1, `The event reached ${reached} orb windows.`);
  const heard = await h.until(() => h.js(rec.win, 'window.smokeHeard.length ? window.smokeHeard : null'), { what: 'the orb page to hear the event' });
  h.assert(JSON.stringify(heard) === JSON.stringify([{ n: 1 }]), `The orb page heard ${JSON.stringify(heard)}.`);
  await h.js(rec.win, 'window.smokeStop(); 1');
  h.ctx.send(rec, EVENT, { n: 2 });
  await h.wait(300);
  const after = await h.js(rec.win, 'window.smokeHeard.length');
  h.assert(after === 1, 'The orb page still heard the event after it stopped listening.');
}

module.exports = {
  timeout: 60000,
  async run(h) {
    const { ctx } = h;
    const rec = ctx.openOrb(MODEL, { quiet: true });
    h.assert(ctx.kindOf(rec.win) === 'orb', 'The orb window was not made by the window factory.');
    await h.until(() => h.js(rec.win, "typeof window.aidinal === 'object' && typeof window.aidinal.call === 'function'").catch(() => false), { what: 'the orb page to load' });
    const pong = await call(h, rec.win, 'app.ping');
    h.assert(pong === 'pong', `app.ping answered ${JSON.stringify(pong)}, not pong.`);
    h.note('app.ping answered pong.');
    await refusals(h, rec.win);
    await hears(h, rec);
    h.assert(!rec.term, 'A quiet orb started Claude Code.');
    rec.win.close();
    await h.until(() => !ctx.orbs.has(rec.key), { what: 'the orb to close' });
  },
};
