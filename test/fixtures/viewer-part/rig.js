'use strict';
// The fake app around parts/36-viewer.js for test/viewer-part.test.js, test/viewer-page.test.js and, read only, for
// test/sat-control.test.js (the Stop rules the viewer and the remote share): an orb with its own
// files in a temp folder, windows that only record, a made-up teammate in the mailbox, and the part started on a fake
// ctx. Every name, path and number here is made up.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { fakeCtx } = require('../../../test-support/fake-ctx');
const { createDoors } = require('../../../lib/doors');
const configLib = require('../../../lib/config.js');
const part = require('../../../parts/36-viewer.js');

const ORB_ID = 'patpc0a1b_mb2k1x9z_4c1a';
const PEER_ORB = 'leepc9f2e_mb2k1y0a_7d3e';
const AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const NOW = 1800000000000;
const MIN = 60000;
const SECRET_CMD = 'npm run build -- --token-file C:/made/up/key.txt';

// ---------- a fake app around the part ----------

function fakeWin(opts = {}) {
  const on = new Map();
  const add = (name, fn) => on.set(name, [...(on.get(name) || []), fn]);
  const w = {
    opts, closed: false, shown: 0, inactive: 0, focused: 0, ignore: [],
    bounds: { x: opts.x || 0, y: opts.y || 0, width: opts.width || 230, height: opts.height || 204 },
    on(name, fn) { add(name, fn); return w; },
    once(name, fn) { add(name, fn); return w; },
    emit(name, ...args) { for (const fn of on.get(name) || []) fn(...args); },
    isDestroyed: () => w.closed,
    close() { if (!w.closed) { w.closed = true; w.emit('closed'); } },
    getBounds: () => ({ ...w.bounds }),
    setBounds(b) { w.bounds = { ...w.bounds, ...b }; },
    setIgnoreMouseEvents(on, o) { w.ignore.push([on, o]); },
    show() { w.shown += 1; }, showInactive() { w.inactive += 1; }, focus() { w.focused += 1; },
    isMinimized: () => false, restore() {},
    webContents: { isDestroyed: () => false },
  };
  return w;
}

function teammate(orbOver = {}, over = {}) {
  return {
    person: 'lee', name: 'Lee', color: '#e3a6ff', computer: 'leepc9f2e', online: true, working: true, beat: NOW, main: { doing: '' }, pooled: [],
    orbs: [{
      v: 2, id: PEER_ORB, name: 'Romo: owner report', owner: 'lee', computer: 'leepc9f2e', model: { id: 'opus', name: 'Opus' }, workspace: 'restomo',
      state: 'working', waiting: null, mainFailed: '', step: { n: 3, of: 5 }, doing: 'Writing the Monday summary', done: ['Pulled last week\'s jobs and payments.'],
      question: '', options: [], failed: '', touching: { project: 'restomo', areas: ['apps/web'], files: ['apps/web/report.ts'] }, tokens: 1200, minutes: 14,
      driving: false, sats: { agents: { running: 1, done: 0 }, shells: { running: 0, done: 2 } }, at: NOW, satellites: [], more: { agents: 0, shells: 0 }, ...orbOver,
    }],
    ...over,
  };
}

function rig(t, over = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-viewer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'orbs', ORB_ID);
  fs.mkdirSync(path.join(dir, 'shells'), { recursive: true });
  const windows = [], typed = [], opened = [], made = [], stops = [], restarts = [], mails = [];
  const rec = { key: 'fable#1', id: 'fable', orbId: ORB_ID, dir, win: fakeWin({ x: 600, y: 300, width: 230, height: 204 }), name: '', mode: 'small',
    term: { pid: 0, writes: [], write(d) { this.writes.push(d); } } };
  const peers = { list: over.peers || [teammate()] };
  const config = { ...configLib.DEFAULTS, person: { id: 'pat', name: 'Pat' }, space: 'restomo',
    workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }], ...over.config };
  const ctx = fakeCtx({
    cfg: require('../../../models.json'), dataDir: root, config, orbs: new Map([[rec.key, rec]]),
    doors: createDoors({ kindOf: s => s.kind, callerOf: s => ({ win: s.win, rec: s.rec }) }),
    openWindow: spec => { const w = fakeWin(spec.opts); w.spec = spec; windows.push(w); return w; },
    typeWhenReady: (r, words, opts) => { typed.push({ key: r.key, words, opts }); return 'queued'; },
    stopTerm: r => { stops.push(r.key); r.term = null; return true; },
    restartTerm: r => { restarts.push(r.key); return true; },
    openOrb: (id, opt) => { opened.push({ id, opt }); const orb = { key: `${id}#2` }; made.push(orb); return orb; },
    mail: { peers: space => (space === 'restomo' ? peers.list : []), send: async m => { mails.push(m); return over.sendAnswer || { ok: true, id: 'pat-0001' }; } },
    ...over.ctx,
  });
  const deps = { workArea: () => AREA, env: { CLAUDE_CODE_TMPDIR: path.join(root, 'tmp') }, setInterval: () => 0, clearInterval: () => {}, now: () => NOW, ...over.deps };
  const handle = part.start(ctx, over.realKill ? deps : { ...deps, killTree: over.killTree || (async () => ({ ok: true })) });
  t.after(() => handle.stop());
  return {
    ctx, rec, dir, root, windows, typed, opened, made, stops, restarts, mails, peers, handle,
    orbCall: (name, payload) => ctx.doors.run(name, payload, { kind: 'orb', rec, win: rec.win }),
    viewerCall: (name, payload, win) => ctx.doors.run(name, payload, { kind: 'viewer', win }),
  };
}

function sat(over = {}) {
  return { id: 'toolu_bg1', kind: 'shell', parent: '', monitor: false, state: 'running', bg: true, say: 'Run the build in the background', type: '', model: '',
    step: '', done: [], touching: { files: ['apps/web/build.ts'] }, startedAt: NOW - 3 * MIN, endedAt: 0, taskId: 'bsmoke1', atp: '', inferred: false, ...over };
}

// The orb's status.json as the status part saves it; over changes its top fields (waiting, question, options).
function writeStatus(r, satellites, local = {}, over = {}) {
  const status = {
    v: 2, id: ORB_ID, name: 'Estimates: room quantities', owner: 'pat', computer: 'patpc0a1b', model: { id: 'fable', name: 'Fable' }, workspace: 'personal',
    state: 'working', waiting: null, mainFailed: '', step: null, doing: 'Wiring quantities', done: [], question: '', options: [], failed: '',
    touching: { project: '', areas: [], files: [] }, tokens: 0, minutes: 6, driving: false, sats: { agents: { running: 0, done: 0 }, shells: { running: 1, done: 0 } },
    ...over, satellites, at: NOW, local: { session: 'sess-1', tp: path.join(r.root, 'projects', 'key', 'sess-1.jsonl'), ...local },
  };
  fs.writeFileSync(path.join(r.dir, 'status.json'), JSON.stringify(status));
}

function shellRecord(r, id, fields) {
  fs.writeFileSync(path.join(r.dir, 'shells', `${id}.json`), JSON.stringify({ v: 1, cmd: SECRET_CMD, desc: 'Run the build in the background', shell: 'Bash', bg: true, out: '', agent: '', startedAt: NOW - 3 * MIN, ...fields }));
}

// Opens the viewer of one satellite and gives its window.
async function viewerFor(r, id) {
  const before = r.windows.length;
  assert.deepEqual(await r.orbCall('sat.open', { id }), { ok: true });
  assert.equal(r.windows.length, before + 1);
  return r.windows.at(-1);
}

const record = (role, content) => JSON.stringify({ type: role, message: { role, content } }) + '\n';

module.exports = { ORB_ID, PEER_ORB, AREA, NOW, MIN, SECRET_CMD, fakeWin, teammate, rig, sat, writeStatus, shellRecord, viewerFor, record };
