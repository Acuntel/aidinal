'use strict';
// parts/62-artifacts.js: the part that brings pages orbs make on claude.ai to Needs you. It starts lib/artifact-links.js
// startWatch on the shell (every orb's terminal, the main orb's, and the answers on the board), keeps the links it told
// of in the app's own data folder only, and stops at quit. A made-up shell in a temp folder; real timers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const part = require('../parts/62-artifacts.js');
const needs = require('../lib/needs.js');
const { createBus } = require('../lib/parts.js');
const { SCAN_MS, SEEN_FILE } = require('../lib/artifact-links.js');

const SHORT = 'https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM';
const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const pause = ms => new Promise(r => setTimeout(r, ms));

function shell(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-pta-part-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = needs.createStore({ file: path.join(dataDir, 'needs.json') });
  return { dataDir, store, ctx: { dataDir, problems: [], bus: createBus(), needs: store, hub: null, board: null } };
}

test('the part tells Needs you of a page an orb drew, keeps the link in the data folder, and stops at quit', async t => {
  const s = shell(t);
  assert.equal(typeof part.start, 'function');
  part.start(s.ctx);
  t.after(() => s.ctx.bus.emit('quit'));   // a failed check still stops the part's timers, so the run ends
  const orb = { key: 'fable#1', orbId: 'o1', name: 'Calendar: sync button' };
  s.ctx.bus.emit('term-data', orb, `  Your page: ${SHORT}\r\n`);
  await pause(SCAN_MS * 2 + 100);
  assert.deepEqual(s.store.list().map(l => [l.kind, l.text]), [['artifact', 'Calendar shared a claude.ai page.']]);
  assert.deepEqual(fs.readdirSync(s.dataDir).sort(), [SEEN_FILE, 'needs.json'].sort(), 'its one file sits in the data folder');
  s.ctx.bus.emit('quit');
  s.ctx.bus.emit('term-data', orb, `  Another: ${PUBLIC}\r\n`);
  await pause(SCAN_MS * 2 + 100);
  assert.equal(s.store.list().length, 1, 'nothing after quit');
});

test('a shell without its data folder is refused with a sentence, as parts report it', () => {
  assert.throws(() => part.start({ bus: createBus() }), /needs the shell's bus and data folder/);
});
