'use strict';
// The remote in the running app (briefs/RM.md), hidden. The phone part listens on 127.0.0.1 at port 0, a device pairs as
// an iPhone and uses the remote's routes as its page does. A new orb started through R7 is in ctx.orbs, small and not
// focused, its first words typed only after its session started. R2 on Jiggle reaches the computer's Settings window as
// settings.changed from iPhone, with its line under the row, and the orbs as the look. The phone page is drawn hidden:
// Settings and New orb at 390 by 844, and the two panes at 1024 by 768. R10 switches the orb's model and the fake says
// Set model to. R13 on a working orb writes one Esc into its terminal, and none on an idle one. R5 masks a made-up key in
// a project's CLAUDE.md, and Your Covort preferences hold no live code after Make a code. A whole stop through R18 ends
// the orb's Claude Code and R20 starts it again. R14 closes the orb after its confirm. With the real Claude Code, or
// with --no-prompt, nothing is typed: the orb starts with no message, no model is switched, Stop finds it idle, and
// Start again says it is running already. Tailscale is never run and the device is removed at the end.
const fs = require('fs');
const path = require('path');
const windows = require('../../lib/windows');
const S = require('./20-status.js');
const { asker, pair } = require('./60-phone');

const MODEL = 'sonnet', TO = 'opus', TO_MODEL = 'claude-opus-5-5';
const FIRST = 'Read the notes for the remote check. [bash]';
const LONG_TURN = `The remote check needs a turn it can stop. ${'[bash] '.repeat(12).trim()}`;
const JIGGLE = 0.65;
const READY_MS = 60000, TURN_MS = 120000, PAGE_MS = 45000;
const ESC = '\x1b';
const PHONE = Object.freeze({ width: 390, height: 844 }), WIDE = Object.freeze({ width: 1024, height: 768 });
const SETTLED = "document.getAnimations().filter(a => a.playState === 'running' && a.effect && a.effect.getTiming().iterations !== Infinity).length === 0";
const PAINTED = 'new Promise(r => { requestAnimationFrame(() => requestAnimationFrame(() => r(true))); setTimeout(() => r(false), 1000); })';
// A key-shaped line for the masking check, made at run time so this file holds none.
const MADE_UP_KEY = ['s', 'k-ant-', 'api03-', 'R9'.repeat(24)].join('');

// The routes as the device calls them, with its cookie.
const remoteOf = (ask, cookie) => ({ get: at => ask({ at, cookie }), post: (at, body) => ask({ method: 'POST', at, body, cookie }) });

/** A made-up sign-in in the check's own Claude Code folder, so the Claude models count as connected; gives its undo. */
async function signedIn(h) {
  const home = process.env.AIDINAL_SMOKE_CLAUDE_CONFIG;
  h.assert(home && path.isAbsolute(home), 'The self-check has no Claude Code folder of its own.');
  const file = path.join(home, '.credentials.json'), had = fs.existsSync(file);
  if (!had) fs.writeFileSync(file, '{}');
  h.ctx.accounts.refresh();
  await h.until(() => h.ctx.models.connected().includes(MODEL), { what: 'Sonnet to count as connected' });
  return () => { if (!had) fs.rmSync(file, { force: true }); h.ctx.accounts.refresh(); };
}

/** R7: a new orb through the main orb's own open; small, quiet, and its first words typed once its session started. */
async function startOrb(h, r) {
  const { ctx } = h, words = S.noPrompt(h) ? '' : FIRST;
  const got = await r.post('/api/phone/orbs', { model: MODEL, ...(words ? { text: words } : {}) });
  h.assert(got.status === 200 && got.json.ok === true && got.json.orb.id, `New orb answered ${got.status}: ${got.text.slice(0, 300)}`);
  const rec = [...ctx.orbs.values()].find(x => x.orbId === got.json.orb.id);
  h.assert(rec && rec.term, `The new orb ${got.json.orb.id} is not in ctx.orbs with its Claude Code started.`);
  h.assert(!rec.win.isFocused() && !rec.win.isVisible() && !/[?&]open\b/.test(rec.win.webContents.getURL()), 'The new orb opened in front, not small and quiet.');
  let out = '';
  const stop = ctx.bus.on('term-data', (x, d) => { if (x === rec) out += d; });
  if (!words) { h.note(`R7 started ${rec.boardName} small and quiet with no message: ${got.json.say}`); return { rec, screen: () => out, stop }; }
  await h.until(() => rec.ready, { timeout: READY_MS, what: 'the new orb\'s session to start' });
  const typed = await h.until(() => S.linesOf(rec).find(l => l.e === 'prompt'), { timeout: TURN_MS, what: 'its first words to reach Claude Code' });
  const session = fs.statSync(path.join(rec.dir, 'session.json')).mtimeMs;
  h.assert(typed.t + 1000 >= session, `Its first words went in at ${typed.t}, before its session at ${Math.round(session)}.`);
  await h.until(() => S.wordOf(rec) === 'done', { timeout: TURN_MS, what: 'its first turn to end' });
  h.note(`R7 started ${rec.boardName} small and quiet ("${got.json.say}"); its first words went in after its session started, and its turn ended.`);
  return { rec, screen: () => out, stop };
}

/** The computer's Settings window, hidden, keeping every settings.changed it hears. */
async function settingsWindow(h) {
  const { ctx } = h;
  const before = new Set(h.windows());
  ctx.menus.tray.find(i => i && i.label === 'Settings').click(null);
  const win = await h.until(() => h.windows().find(w => !before.has(w) && !w.isDestroyed() && ctx.kindOf(w) === 'settings'), { what: 'the settings window' });
  await h.until(() => h.js(win, "document.querySelectorAll('#settings .row').length >= 10").catch(() => false), { timeout: PAGE_MS, what: 'the settings rows' });
  await h.js(win, "window.smokeChanged = []; window.aidinal.on('settings.changed', p => window.smokeChanged.push(p)); true");
  return win;
}

/** R2 on Jiggle: saved, the Settings window hears it from iPhone and says so under the row, and the orb hears the look. */
async function settingsChange(h, r, rec) {
  const win = await settingsWindow(h);
  try {
    await h.until(() => h.js(rec.win, "typeof window.aidinal === 'object'").catch(() => false), { timeout: PAGE_MS, what: 'the orb page to load' });
    await h.js(rec.win, "window.smokeLook = []; window.aidinal.on('look', p => window.smokeLook.push(p)); true");
    const got = await r.post('/api/phone/settings', { key: 'look.jiggle', value: JIGGLE });
    h.assert(got.status === 200 && got.json.ok === true && got.json.row.value === JIGGLE, `R2 answered ${got.status}: ${got.text.slice(0, 300)}`);
    const heard = await h.until(() => h.js(win, "window.smokeChanged.find(p => p && p.key === 'look.jiggle') || null"), { what: 'settings.changed in the Settings window' });
    h.assert(heard.from === 'iPhone', `The Settings window heard ${JSON.stringify(heard)}.`);
    await h.until(() => h.js(win, "document.body.textContent.includes('Changed from iPhone.')"), { what: 'Changed from iPhone. under the row' });
    const look = await h.until(() => h.js(rec.win, 'window.smokeLook.length ? window.smokeLook[window.smokeLook.length - 1] : null'), { what: 'the orb to hear the look' });
    h.assert(look.jiggle === JIGGLE && h.ctx.config.look.jiggle === JIGGLE, `The orb heard ${JSON.stringify(look)}.`);
    h.note(`R2 saved Jiggle ${JIGGLE}; the Settings window heard settings.changed from iPhone and showed "Changed from iPhone." under the row, and the orb heard the look.`);
  } finally { win.close(); }
}

/** The phone page in a hidden window of its own session, with the paired cookie, at a size. */
async function phonePage(h, port, cookie) {
  const win = windows.makeWindow({ kind: 'phone-check', smoke: true, opts: { ...PHONE, show: false, title: 'Remote check',
    webPreferences: { partition: 'remote-check', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } } });
  const origin = `http://127.0.0.1:${port}`;
  await win.webContents.session.cookies.set({ url: origin, name: 'aidinal_phone', value: cookie.slice(cookie.indexOf('=') + 1), path: '/', httpOnly: true });
  await win.loadURL(`${origin}/phone`);
  await h.until(() => h.js(win, "!!document.querySelector('[data-act=\"rm-settings\"]') && !!document.querySelector('[data-act=\"rm-new\"]')").catch(() => false),
    { timeout: PAGE_MS, what: 'the phone page to show the Settings button and the New tile' });
  return win;
}

async function shot(h, win, name) {
  await h.until(() => h.js(win, SETTLED), { timeout: 3000, what: 'the page\'s transitions to end' }).catch(() => h.note(`A transition still ran when ${name}.png was taken.`));
  try { win.webContents.invalidate(); } catch { /* a page that is gone paints nothing */ }
  await h.js(win, PAINTED);
  await h.wait(250);
  return path.basename(await h.shot(win, name));
}

/** Settings and New orb on a phone, and the two panes with the orb's sheet docked. */
async function pictures(h, r, port, cookie, rec) {
  const at = ((await r.get('/api/phone/state')).json || { orbs: [] }).orbs.findIndex(x => x.own && x.id === rec.orbId);
  h.assert(at >= 0, `The phone's state has no orb ${rec.orbId}.`);
  const win = await phonePage(h, port, cookie);
  try {
    await h.js(win, "document.querySelector('[data-act=\"rm-settings\"]').click(); true");
    await h.until(() => h.js(win, "document.querySelectorAll('.rs-row').length > 0"), { timeout: PAGE_MS, what: 'Settings on the phone page to show its rows' });
    const settings = await shot(h, win, 'remote-settings');
    await h.js(win, "document.querySelector('[data-act=\"close\"]').click(); document.querySelector('[data-act=\"rm-new\"]').click(); true");
    await h.until(() => h.js(win, "document.querySelectorAll('.rmn-item').length > 0"), { timeout: PAGE_MS, what: 'New orb to list the models' });
    const fresh = await shot(h, win, 'remote-new');
    await h.js(win, "document.querySelector('[data-act=\"close\"]').click(); true");
    win.setContentSize(WIDE.width, WIDE.height);
    await h.until(() => h.js(win, "document.getElementById('app').dataset.layout === 'wide'"), { timeout: PAGE_MS, what: 'the page to take two panes' });
    const tapped = await h.js(win, `(() => { const b = document.querySelector('[data-part="orbs"] [data-act="orb"][data-orb="${at}"]'); if (b) b.click(); return !!b; })()`);
    h.assert(tapped, `The two panes list no orb at ${at}.`);
    await h.until(() => h.js(win, "!!document.querySelector('.sheet [data-rm=\"tools\"]')"), { timeout: PAGE_MS, what: 'the orb\'s sheet docked with its controls' });
    h.note(`The phone page drew Settings (${settings}) and New orb (${fresh}) at 390 by 844, and two panes with ${rec.boardName} docked (${await shot(h, win, 'remote-wide')}).`);
  } finally { win.destroy(); }
}

/** R10: the chip's own switch; the fake says Set model to. */
async function modelSwitch(h, r, o) {
  const got = await r.post(`/api/phone/orb/${o.rec.orbId}/model`, { model: TO });
  h.assert(got.status === 200 && got.json.ok === true && got.json.did === 'typed', `R10 answered ${got.status}: ${got.text.slice(0, 300)}`);
  await h.until(() => o.screen().includes(`Set model to ${TO_MODEL}`), { timeout: TURN_MS, what: 'the fake to say Set model to' });
  await h.until(() => o.rec.id === TO, { timeout: TURN_MS, what: 'the orb to follow the model' });
  h.note(`R10 typed /model into the running fake, which said Set model to ${TO_MODEL}, and the orb became ${o.rec.boardName}.`);
}

// Every Esc written into the orb's terminal, counted while the terminal is the same one.
function countEsc(rec) {
  const term = rec.term, write = term.write.bind(term), seen = { esc: 0 };
  term.write = data => { if (String(data).includes(ESC)) seen.esc += 1; return write(data); };
  return { seen, stop: () => { term.write = write; } };
}

/** R13: none on an idle orb, then one Esc on a working one, which the fake takes as an interrupt. An interrupted turn
 * has no Stop hook, so the orb reads as working until its quiet minute and a half is up; nothing here waits for that. */
async function stops(h, r, o) {
  const rec = o.rec, at = `/api/phone/orb/${rec.orbId}/stop`, esc = countEsc(rec);
  try {
    const idle = await r.post(at, {});
    h.assert(idle.status === 409 && idle.json.ok === false && esc.seen.esc === 0, `R13 on an idle orb answered ${idle.status} ${idle.text} with ${esc.seen.esc} Esc.`);
    if (S.noPrompt(h)) { h.note(`R13 on the idle orb said "${idle.json.why}" and wrote no Esc.`); return; }
    S.prompt(h, rec, LONG_TURN);
    await h.until(() => S.wordOf(rec) === 'working', { timeout: TURN_MS, what: 'the orb to work' });
    const got = await r.post(at, {});
    h.assert(got.status === 200 && got.json.ok === true && esc.seen.esc === 1, `R13 on a working orb answered ${got.status} ${got.text} with ${esc.seen.esc} Esc.`);
    await h.until(() => o.screen().includes('Interrupted by user.'), { timeout: TURN_MS, what: 'the fake to take the Esc as an interrupt' });
    h.note(`R13 on the idle orb said "${idle.json.why}" and wrote no Esc; on the working orb it wrote one Esc ("${got.json.said}"), and the fake was interrupted.`);
  } finally { esc.stop(); }
}

/** R4 and R5: a made-up key in a project's CLAUDE.md is masked, and no live code is in Your Covort preferences. */
async function context(h, r) {
  const file = path.join(h.ctx.workdir, 'CLAUDE.md');
  fs.writeFileSync(file, `# Remote check\n\nUse the key ${MADE_UP_KEY} for the build.\n`);
  try { await masked(h, r); } finally { fs.rmSync(file, { force: true }); }
}

async function masked(h, r) {
  const { ctx } = h;
  const made = ctx.phone.newCode();
  const list = await r.get('/api/phone/context');
  h.assert(list.status === 200 && !/"file":/.test(list.text) && !list.text.includes(JSON.stringify(ctx.workdir).slice(1, -1)), `R4 answered ${list.status} with a full path or a file field.`);
  const items = list.json.groups.flatMap(g => g.items);
  const project = items.find(i => i.label.startsWith('CLAUDE.md in')), prefs = items.find(i => i.kind === 'prefs');
  h.assert(project && prefs, `R4 lists ${items.map(i => i.label).join(', ')}.`);
  const read = async item => (await r.get(`/api/phone/context/${item.id}?part=0`)).json;
  const p = await read(project), q = await read(prefs);
  h.assert(p && typeof p.text === 'string' && p.text.includes('Remote check') && !p.text.includes(MADE_UP_KEY), `R5 read the project's CLAUDE.md as ${JSON.stringify(p).slice(0, 300)}.`);
  const code = String(made.code), spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  h.assert(q && typeof q.text === 'string' && q.text.length > 0 && !q.text.includes(code) && !q.text.includes(spaced), 'Your Covort preferences on the device hold the live pairing code.');
  h.note(`R5 read the project's CLAUDE.md with its made-up key masked (${p.hidden} hidden), and Your Covort preferences with no live code after Make a code.`);
}

/** R18's whole stop ends the orb's Claude Code; R20 starts it again. Without a prompt, R20 says it runs already. */
async function startAgain(h, r, rec) {
  const again = `/api/phone/orb/${rec.orbId}/start`;
  if (S.noPrompt(h)) {
    const busy = await r.post(again, {});
    h.assert(busy.status === 409, `R20 on a running orb answered ${busy.status} ${busy.text}.`);
    h.note(`R20 on a running orb said "${busy.json.error}".`);
    return;
  }
  const whole = `/api/phone/orb/${rec.orbId}/helpers/whole/stop`;
  const ask = await r.post(whole, { whole: true });
  h.assert(ask.status === 409 && ask.json.ask, `A whole stop without its confirm answered ${ask.status} ${ask.text}.`);
  const done = await r.post(whole, { whole: true, confirm: true });
  h.assert(done.status === 200 && done.json.ok === true && done.json.offer.some(o => o.kind === 'resume'), `The whole stop answered ${done.status} ${done.text}.`);
  await h.until(() => !rec.term, { timeout: READY_MS, what: 'the orb\'s Claude Code to end' });
  const got = await r.post(again, {});
  h.assert(got.status === 200 && got.json.ok === true && rec.term, `R20 answered ${got.status} ${got.text}.`);
  await h.until(() => rec.ready, { timeout: READY_MS, what: 'Claude Code to start again with its session' });
  h.note(`R18 stopped the whole orb ("${done.json.said}") and offered Resume; R20 started it again: "${got.json.said}"`);
}

/** R14: asked first, then the orb's window closes and it leaves ctx.orbs. */
async function closeOrb(h, r, rec) {
  const at = `/api/phone/orb/${rec.orbId}/close`;
  const ask = await r.post(at, {});
  h.assert(ask.status === 409 && /^Close .+\? Its Claude Code ends/.test(ask.json.confirm), `R14 without its confirm answered ${ask.status} ${ask.text}.`);
  h.assert(h.ctx.orbs.has(rec.key), 'R14 closed the orb before its confirm.');
  const got = await r.post(at, { confirm: true });
  h.assert(got.status === 200 && got.json.ok === true, `R14 answered ${got.status} ${got.text}.`);
  await h.until(() => !h.ctx.orbs.has(rec.key), { what: 'the orb to close' });
  h.note(`R14 asked "${ask.json.confirm}" and closed the orb after its confirm.`);
}

async function remote(h, port) {
  const ask = asker(port);
  const { cookie, device } = await pair(h, ask);
  const r = remoteOf(ask, cookie);
  const o = await startOrb(h, r);
  try {
    await settingsChange(h, r, o.rec);
    await pictures(h, r, port, cookie, o.rec);
    if (!S.noPrompt(h)) await modelSwitch(h, r, o);
    await stops(h, r, o);
    await context(h, r);
    await startAgain(h, r, o.rec);
    await closeOrb(h, r, o.rec);
  } finally {
    o.stop();
    if (h.ctx.orbs.has(o.rec.key)) await S.closeOrb(h, o.rec);
    h.ctx.phone.revoke(device);
  }
}

module.exports = {
  timeout: 420000,
  async run(h) {
    const { ctx } = h;
    h.assert(ctx.phone && typeof ctx.phone.listen === 'function' && ctx.hub && typeof ctx.hub.open === 'function' && ctx.settingsApi, 'The phone part, the main orb or the settings part is not running.');
    const undo = await signedIn(h);
    try {
      const { port } = await ctx.phone.listen({ port: 0 });
      try { await remote(h, port); } finally { await ctx.phone.close(); }
    } finally { undo(); }
  },
};
