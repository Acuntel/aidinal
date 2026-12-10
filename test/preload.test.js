'use strict';
// preload.js is the only way a page reaches the desktop shell. Every channel it sends or invokes on, main.js handles
// (checked in main.js itself, started under plain Node), every channel it listens on, main.js sends, and main.js
// handles no channel the preload never uses. Nothing is left of the old Updates orb's channels (hub-data, hub-ask ...):
// the main orb's page uses call and on, the doors, like every other page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { withApp, TIMEOUT } = require('./fixtures/seams/boot');
const doors = require('../lib/doors');

const ROOT = path.join(__dirname, '..');
const MAIN_SOURCE = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const OLD_HUB = ['onHub', 'hubAsk', 'hubGo', 'hubMock', 'hubLink', 'hubThrough', 'hubHide'];

// preload.js run as Electron runs it, sandboxed, with a stand-in ipcRenderer that keeps each channel it is asked for.
// Every function the preload gives a page is called once.
function preloadChannels() {
  const used = [];
  let api = null;
  const ipcRenderer = {
    send: channel => { used.push(['send', channel]); },
    invoke: channel => { used.push(['invoke', channel]); return Promise.resolve(null); },
    on: channel => { used.push(['on', channel]); },
    removeListener: () => {},
  };
  const electron = { contextBridge: { exposeInMainWorld: (key, value) => { if (key === 'aidinal') api = value; } }, ipcRenderer };
  const source = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  new Function('require', source)(name => {
    if (name === 'electron') return electron;
    throw new Error(`A sandboxed preload cannot load ${name}.`);
  });
  for (const [name, fn] of Object.entries(api)) {
    if (name === 'on') fn('look', () => {});
    else if (name === 'call') fn('app.ping', {});
    else fn(() => {}, 1);
  }
  const of = how => [...new Set(used.filter(u => u[0] === how).map(u => u[1]))].sort();
  return { api, send: of('send'), invoke: of('invoke'), on: of('on') };
}

// The channels main.js sends to its pages: through sendTo or webContents.send, and the doors' events (ctx.send).
function mainSends() {
  const named = [...MAIN_SOURCE.matchAll(/(?:sendTo\(\s*[\w.]+\s*,|webContents\.send\()\s*'([a-z][a-z-]*)'/g)].map(m => m[1]);
  assert.match(MAIN_SOURCE, /send: createSender\(/, 'main.js sends the doors\' events');
  return new Set([...named, doors.EVENT_CHANNEL]);
}

test('nothing is left of the old Updates orb\'s channels in preload.js', () => {
  const { api, send, invoke, on } = preloadChannels();
  for (const name of OLD_HUB) assert.equal(name in api, false, `${name} is still in preload.js`);
  assert.deepEqual([...send, ...invoke, ...on].filter(c => c.startsWith('hub')), []);
  assert.equal(typeof api.call, 'function', 'the main orb\'s page reaches the shell through call');
  assert.equal(typeof api.on, 'function', 'and hears it through on');
});

test('every channel preload.js sends or invokes on, main.js handles, and main.js handles none the preload does not use', TIMEOUT, async t => {
  const { send, invoke } = preloadChannels();
  assert.ok(send.length > 10 && invoke.includes(doors.DOOR_CHANNEL), `the preload uses ${JSON.stringify({ send, invoke })}`);
  await withApp(t, {}, async ({ electron }) => {
    const listened = electron.ipcMain.eventNames().filter(n => typeof n === 'string');
    assert.deepEqual(send.filter(c => !listened.includes(c)), [], 'sent on a channel main.js does not listen on');
    assert.deepEqual(invoke.filter(c => !electron.ipc.handled(c)), [], 'invoked on a channel main.js does not handle');
    assert.deepEqual(listened.filter(c => !send.includes(c)).sort(), [], 'main.js listens on a channel no page sends on');
    const handled = [...MAIN_SOURCE.matchAll(/ipcMain\.handle\(\s*'([a-z][a-z-]*)'/g)].map(m => m[1]);
    assert.ok(handled.length > 3);
    for (const c of handled) assert.ok(electron.ipc.handled(c), `${c} is handled once main.js has started`);
    assert.deepEqual(handled.filter(c => !invoke.includes(c)), [], 'main.js handles a channel no page invokes');
  });
});

test('every channel preload.js listens on, main.js sends', () => {
  const { on } = preloadChannels();
  const sends = mainSends();
  assert.ok(on.includes(doors.EVENT_CHANNEL) && on.includes('term-data'), `the preload listens on ${JSON.stringify(on)}`);
  assert.deepEqual(on.filter(c => !sends.has(c)), [], `main.js sends only ${JSON.stringify([...sends])}`);
});
