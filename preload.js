// The only doors between a page and the desktop shell. New ones are named doors (lib/doors.js): call(name, payload)
// answers what the door gives, or {error: sentence}; on(name, cb) hears the shell's events and gives a function that
// stops listening.
const { contextBridge, ipcRenderer } = require('electron');
// The event name rule from lib/doors.js, written out here because a sandboxed preload cannot require app files.
const NAME = /^[a-z][a-zA-Z0-9-]{0,30}(?:\.[a-z][a-zA-Z0-9-]{0,30}){0,3}$/;
function on(name, cb) {
  if (typeof name !== 'string' || !NAME.test(name) || typeof cb !== 'function') throw new Error('on needs an event name and a function.');
  const hear = (e, n, payload) => { if (n === name) cb(payload); };
  ipcRenderer.on('evt', hear);
  return () => { ipcRenderer.removeListener('evt', hear); };
}
contextBridge.exposeInMainWorld('aidinal', {
  call: (name, payload) => ipcRenderer.invoke('door', name, payload),
  on,
  pick: id => ipcRenderer.send('pick', id),                 // picker: put this model on the desktop
  move: (dx, dy) => ipcRenderer.send('move', dx, dy),       // orb: drag the orb's window
  settle: () => ipcRenderer.send('settle'),                 // orb: remember where it was dropped
  mode: m => ipcRenderer.invoke('mode', m),                 // orb: 'open' or 'small'; answers the window's side in pixels
  close: () => ipcRenderer.send('close'),                   // orb: close this orb and its terminal
  through: on => ipcRenderer.send('through', on),           // orb: let clicks outside the circle fall through
  menu: () => ipcRenderer.send('menu'),                     // orb: right-click menu
  termStart: (cols, rows) => ipcRenderer.send('term-start', cols, rows),
  termWrite: data => ipcRenderer.send('term-write', data),
  termResize: (cols, rows) => ipcRenderer.send('term-resize', cols, rows),
  onTermData: cb => ipcRenderer.on('term-data', (e, d) => cb(d)),
  onTermExit: cb => ipcRenderer.on('term-exit', () => cb()),
  pin: on => ipcRenderer.invoke('pin', on),                 // orb: the star. true or false sets it; nothing asks; answers whether it stays on top
  onPin: cb => ipcRenderer.on('orb-pin', (e, on) => cb(on)),
  minimize: () => ipcRenderer.send('minimize'),             // orb: tuck it into the taskbar; Claude keeps running
  title: t => ipcRenderer.send('title', t),                 // orb: its name, for the taskbar and the tray list
  route: (id, text) => ipcRenderer.invoke('route', id, text), // orb: spoken words meant for another model
  onOpen: cb => ipcRenderer.on('orb-open', () => cb()),      // orb: open up, words are arriving
  picker: () => ipcRenderer.send('picker'),                 // orb: the plus button, to open another model
  onState: cb => ipcRenderer.on('orb-state', (e, s) => cb(s)), // orb: working, done or waiting, from Claude Code's hooks
  clip: () => ipcRenderer.invoke('clip'),                   // what is on the clipboard: text, and whether there is a picture
  copy: text => ipcRenderer.send('copy', text),
  seen: () => ipcRenderer.send('seen'),                     // orb: Brady has looked at it, so it no longer needs him
  mock: () => ipcRenderer.invoke('mock'),                   // orb: open the last mock this orb made; answers its path, or ''
  // the Updates orb
  onHub: cb => ipcRenderer.on('hub-data', (e, d) => cb(d)), // every orb's state, the messages and the meters
  hubAsk: text => ipcRenderer.send('hub-ask', text),
  hubGo: key => ipcRenderer.send('hub-go', key),            // bring that orb forward
  hubMock: key => ipcRenderer.send('hub-mock', key),        // open that orb's last mock
  hubLink: link => ipcRenderer.send('hub-link', link),      // open a file or page the Updates orb named
  hubThrough: on => ipcRenderer.send('hub-through', on),
  hubHide: () => ipcRenderer.send('hub-hide')
});
