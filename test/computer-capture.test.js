'use strict';
// lib/computer-capture.js and lib/computer-own.js: a screenshot through Electron's desktopCapturer, scaled for the
// model or cut to a region at its real pixels, and what counts as Covort's own on screen (its process, its windows,
// and the guard's open Approve windows). Stand-ins for Electron only; nothing here looks at the real screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const captureLib = require('../lib/computer-capture');
const ownLib = require('../lib/computer-own');
const screen = require('../lib/computer-screen');

// A stand-in for an Electron nativeImage that remembers what was done to it.
function image(width, height, log = []) {
  return {
    log, isEmpty: () => width === 0, getSize: () => ({ width, height }),
    crop: r => { log.push(['crop', r]); return image(r.width, r.height, log); },
    resize: o => { log.push(['resize', o]); return image(o.width, o.height, log); },
    toJPEG: q => { log.push(['jpeg', q, width, height]); return Buffer.from(`jpeg ${width}x${height}`); },
  };
}

const DISPLAYS = screen.displays([
  { id: 11, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1.5 },
  { id: 22, bounds: { x: 2560, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
], { primaryId: 11, physical: d => (d.id === 11 ? { x: 0, y: 0, width: 3840, height: 2160 } : { x: 3840, y: 0, width: 1920, height: 1080 }) });

function capturer(sizeFor, log) {
  const asked = [];
  return {
    asked,
    getSources: async opts => { asked.push(opts); return [{ display_id: '22', thumbnail: image(...sizeFor(22, opts), log) }, { display_id: '11', thumbnail: image(...sizeFor(11, opts), log) }]; },
  };
}

test('a whole display is asked for at the screenshot size, found by its id, and sent as a JPEG', async () => {
  const log = [];
  const dc = capturer((id, o) => [o.thumbnailSize.width, o.thumbnailSize.height], log);
  const cap = captureLib.createCapture({ desktopCapturer: dc });
  const m = screen.mapping(DISPLAYS[0]);
  const data = await cap({ display: DISPLAYS[0], mapping: m });
  assert.equal(Buffer.from(data, 'base64').toString(), 'jpeg 1280x720');
  assert.deepEqual(dc.asked[0], { types: ['screen'], thumbnailSize: { width: 1280, height: 720 }, fetchWindowIcons: false });
  assert.deepEqual(log, [['jpeg', 80, 1280, 720]]);
});

test('a picture Windows gives at another size is scaled to the screenshot size', async () => {
  const log = [];
  const dc = capturer(() => [1279, 719], log);
  const data = await captureLib.createCapture({ desktopCapturer: dc })({ display: DISPLAYS[0], mapping: screen.mapping(DISPLAYS[0]) });
  assert.equal(Buffer.from(data, 'base64').toString(), 'jpeg 1280x720');
  assert.deepEqual(log[0], ['resize', { width: 1280, height: 720, quality: 'good' }]);
});

test('a region is cut from the display at its real pixels', async () => {
  const log = [];
  const dc = capturer((id, o) => [o.thumbnailSize.width, o.thumbnailSize.height], log);
  const r = screen.regionMapping(DISPLAYS[0], { x: 640, y: 360, width: 320, height: 180 });
  const data = await captureLib.createCapture({ desktopCapturer: dc })({ display: DISPLAYS[0], mapping: r.mapping });
  assert.deepEqual(dc.asked[0].thumbnailSize, { width: 3840, height: 2160 });
  assert.deepEqual(log[0], ['crop', { x: 1920, y: 1080, width: 960, height: 540 }]);
  assert.equal(Buffer.from(data, 'base64').toString(), 'jpeg 960x540');
});

test('a display Windows does not show, or an empty picture, is said in a sentence', async () => {
  const none = { getSources: async () => [] };
  await assert.rejects(captureLib.createCapture({ desktopCapturer: none })({ display: DISPLAYS[1], mapping: screen.mapping(DISPLAYS[1]) }), /could not see display 2/);
  const empty = capturer(() => [0, 0], []);
  await assert.rejects(captureLib.createCapture({ desktopCapturer: empty })({ display: DISPLAYS[0], mapping: screen.mapping(DISPLAYS[0]) }), /empty picture/);
  const one = { getSources: async o => [{ display_id: '', thumbnail: image(o.thumbnailSize.width, o.thumbnailSize.height) }] };
  const data = await captureLib.createCapture({ desktopCapturer: one })({ display: screen.displays([{ id: 5, bounds: { x: 0, y: 0, width: 800, height: 600 } }])[0], mapping: screen.mapping(screen.displays([{ id: 5, bounds: { x: 0, y: 0, width: 800, height: 600 } }])[0]) });
  assert.equal(Buffer.from(data, 'base64').toString(), 'jpeg 800x600', 'with one screen and no id, that screen is the one');
  assert.throws(() => captureLib.createCapture({}), /desktopCapturer/);
});

// ---------- what is Covort's own ----------

test('the guard\'s Approve windows are its live markers: a recent file named for a running process', t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-own-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  assert.deepEqual(ownLib.guardPids(data), [], 'no folder, no windows');
  const dir = path.join(data, 'guard-open');
  fs.mkdirSync(dir);
  for (const name of ['4100', '4200', '4300', 'notes.txt']) fs.writeFileSync(path.join(dir, name), 'x');
  const old = new Date(Date.now() - 20 * 60 * 1000);
  fs.utimesSync(path.join(dir, '4300'), old, old);
  const alive = pid => pid !== 4200;
  assert.deepEqual(ownLib.guardPids(data, { alive }), [4100]);
});

test('own gives Covort\'s process, its windows\' handles and the guard windows', () => {
  const win = h => ({ getNativeWindowHandle: () => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(h)); return b; } });
  const own = ownLib.ownOf({ pid: 999, windows: [win(7), win(8), {}], guardPids: [4100] });
  assert.deepEqual(own, { pid: 999, handles: [7, 8], pids: [4100] });
});

test('a process is alive while signal 0 reaches it, and a process id that is not one never is', () => {
  assert.equal(ownLib.isAlive(process.pid), true);
  assert.equal(ownLib.isAlive(0), false);
  assert.equal(ownLib.isAlive(-5), false);
});
