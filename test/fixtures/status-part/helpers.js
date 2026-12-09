'use strict';
// Helpers for test/status-part.test.js: the status part started on a fake ctx (test-support/fake-ctx.js) with temp
// folders, fake orbs whose windows only record what was asked of them, and the lines and transcript records that hooks
// and Claude Code would write. Nothing here opens a window, starts a program or touches the real user folders.
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { fakeCtx } = require('../../../test-support/fake-ctx.js');
const configLib = require('../../../lib/config.js');
const part = require('../../../parts/20-status.js');

const temps = [];
const stops = [];
test.after(() => {
  for (const stop of stops) stop();
  for (const d of temps) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p11-status-${label}-`));
  temps.push(dir);
  return dir;
}

const PERSON = Object.freeze({ id: 'pat', name: 'Pat', color: '' });
const configFor = (space = 'shop') => ({ ...configLib.validate({}).config, person: { ...PERSON }, computer: 'patpc0a1b', space });

// A window that records show, focus, restore and every message sent to its page.
function fakeWin() {
  const calls = [];
  return {
    calls,
    sent: channel => calls.filter(c => c[0] === 'send' && c[1] === channel),
    isDestroyed: () => false,
    isMinimized: () => false,
    show: () => { calls.push(['show']); },
    focus: () => { calls.push(['focus']); },
    restore: () => { calls.push(['restore']); },
    webContents: { send: (...args) => { calls.push(['send', ...args]); }, isDestroyed: () => false },
  };
}

/**
 * The status part started on a fake ctx. typeWhenReady records what is typed into which orb.
 * @param {object} [overrides] ctx members to replace
 * @param {(ctx: object) => void} [before] runs before the part starts, as main.js's own start does
 * @returns {{ctx: object, data: string, typed: object[], beat: Function}}
 */
function setup(overrides = {}, before = () => {}) {
  const data = tempDir('data');
  const typed = [];
  const ctx = fakeCtx({
    dataDir: data, config: configFor(),
    typeWhenReady: (rec, words, opts = {}) => { typed.push({ key: rec.key, words, enter: opts.enter === true }); return 'typed'; },
    ...overrides,
  });
  before(ctx);
  part.start(ctx);
  stops.push(() => ctx.bus.emit('quit'));
  // The beat main.js runs every 300 ms: the last state function a part gave.
  const beat = rec => ctx.seams.shownState[ctx.seams.shownState.length - 1](rec, () => Promise.resolve(''));
  return { ctx, data, typed, beat };
}

let seq = 0;
/** A fake orb, opened the way main.js opens one: its folder, its window, then orb-open on the bus. */
function openOrb(t, { id = 'sonnet', boardName = 'Sonnet', mode = 'small' } = {}) {
  seq += 1;
  const orbId = `patpc0a1b_orb${seq}`;
  const dir = path.join(t.data, 'orbs', orbId);
  fs.mkdirSync(dir, { recursive: true });
  const rec = { key: `${id}#${seq}`, id, orbId, dir, boardName, mode, win: fakeWin(), term: { write() {} }, ready: true, name: '' };
  t.ctx.orbs.set(rec.key, rec);
  t.ctx.bus.emit('orb-open', rec);
  return rec;
}

const eventsFile = rec => path.join(rec.dir, 'events.jsonl');
/** Appends hook lines to an orb's events.jsonl, as hook.js does. */
function hookLines(rec, ...lines) {
  for (const line of lines) fs.appendFileSync(eventsFile(rec), JSON.stringify(line) + '\n');
}
const readLines = rec => fs.readFileSync(eventsFile(rec), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const statusOf = rec => readJson(path.join(rec.dir, 'status.json'));

/** A session transcript in a temp folder, and writers for the records Claude Code puts in it. */
function transcript(t, name = 'session') {
  const dir = path.join(t.data, 'claude', 'projects', 'work');
  fs.mkdirSync(dir, { recursive: true });
  const tp = path.join(dir, `${name}-${seq}.jsonl`);
  const add = record => fs.appendFileSync(tp, JSON.stringify(record) + '\n');
  return {
    tp,
    reply: (text, at) => add({ type: 'assistant', isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text }] }, timestamp: new Date(at).toISOString() }),
    note: ({ taskId, toolUseId = '', status = 'completed', at }) => add({
      type: 'attachment',
      attachment: {
        type: 'queued_command', commandMode: 'task-notification', timestamp: new Date(at).toISOString(),
        prompt: `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<status>${status}</status>\n<summary>Task ${taskId} ${status}</summary>\n</task-notification>`,
      },
    }),
  };
}

/** A made-up repo: a folder with .git/config naming an origin, so touching.js gives project shop. */
function madeUpRepo(t) {
  const root = path.join(t.data, 'shop-repo');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git', 'config'), '[remote "origin"]\n\turl = https://example.com/pat/shop.git\n');
  fs.writeFileSync(path.join(root, 'src', 'prices.md'), 'Prices.\n');
  return root;
}

/** The lines of the Needs you list, of one kind and for one orb when given. */
const needsOf = (t, kind, rec) => t.ctx.needs.list().filter(l => (!kind || l.kind === kind) && (!rec || l.orb === rec.orbId));

module.exports = {
  PERSON, configFor, setup, openOrb, hookLines, readLines, readJson, statusOf, transcript, madeUpRepo, needsOf, tempDir, eventsFile,
};
