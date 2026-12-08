'use strict';
// A stand-in for the shell context (ctx) that main.js gives parts, for testing a part under plain Node. The tables work
// as they do in the app: the bus, doors, pages, HTTP routes, rules values, menus, layouts, the board (kept in memory),
// context sources, notices and the state seams. Every other member, the shell's own functions (send, openWindow,
// typeWhenReady, startTerm and the rest) and any a later package adds such as ctx.needs or ctx.usage, answers with a
// recorder: it can be called, read or awaited at any depth, and every call is kept in ctx.calls as {path, args}. So a
// new part never needs this file edited. Nothing here touches the disk.
const path = require('path');
const { createDoors } = require('../lib/doors');
const { createBus, createPages, createHttp, createList } = require('../lib/parts');
const rulesFile = require('../lib/rules-file');
const configLib = require('../lib/config');

const ROOT = path.join(__dirname, '..');
// What a recorder gives for these, so await, JSON, template strings and spreading treat it as a plain value.
const PLAIN = { then: undefined, toJSON: () => null };
const own = (o, key) => Object.prototype.hasOwnProperty.call(o, key);

function makeRecorder(calls) {
  const cache = new Map();
  const recorder = name => {
    if (cache.has(name)) return cache.get(name);
    const set = {};
    const proxy = new Proxy(function recorded() {}, {
      apply(target, self, args) {
        calls.push({ path: name, args });
        return recorder(`${name}()`);
      },
      get(target, key) {
        if (key === Symbol.toPrimitive) return () => '';
        if (key === Symbol.iterator) return function* nothing() {};
        if (typeof key === 'symbol') return undefined;
        if (own(set, key)) return set[key];
        if (own(PLAIN, key)) return PLAIN[key];
        return recorder(`${name}.${key}`);
      },
      set(target, key, value) { set[key] = value; return true; },
    });
    cache.set(name, proxy);
    return proxy;
  };
  return recorder;
}

function memoryBoard() {
  let board = { orbs: {}, inbox: {}, notes: [] };
  const copy = () => JSON.parse(JSON.stringify(board));
  return {
    file: '',
    read: copy,
    write(change) {
      const next = copy();
      change(next);
      board = { orbs: next.orbs || {}, inbox: next.inbox || {}, notes: Array.isArray(next.notes) ? next.notes : [] };
    },
  };
}

function knownMembers(seams) {
  const notices = [];
  const problems = [];
  const context = createList('context source');
  const addTo = list => fn => { seams[list] = [...seams[list], fn]; };
  return {
    ROOT, SMOKE: false, cfg: require('../models.json'), config: configLib.validate({}).config, dataDir: '', workdir: '', tools: {},
    orbs: new Map(), url: p => `http://127.0.0.1:0${p}`, prefs: {}, icon: () => null,
    bus: createBus(line => problems.push(line)),
    doors: createDoors({ kindOf: sender => (sender && typeof sender.kind === 'string' ? sender.kind : null) }),
    pages: createPages(), http: createHttp(), menus: { tray: [], orb: [] }, layouts: Object.create(null),
    shownState: addTo('shownState'), extendState: addTo('extendState'), orbEnv: addTo('orbEnv'), rulesFileFor: addTo('rulesFileFor'),
    rulesVars: rulesFile.createVars(), board: memoryBoard(), context: { addSource: context.add, sources: context.all },
    notices, problems, notice: line => { if (line && !notices.includes(line)) notices.push(line); },
  };
}

/**
 * A shell context for tests. Unknown members are recorders; members given in overrides replace the fakes. A door is
 * called the way a page calls it with ctx.doors.run(name, payload, {kind: 'orb'}).
 * @param {object} [overrides]
 * @returns {object} ctx, with ctx.calls (every recorded call), ctx.called(path) (the args of each call to path) and
 *   ctx.seams (the functions given to shownState, extendState, orbEnv and rulesFileFor)
 */
function fakeCtx(overrides = {}) {
  const calls = [];
  const seams = { shownState: [], extendState: [], orbEnv: [], rulesFileFor: [] };
  const recorder = makeRecorder(calls);
  const base = { ...knownMembers(seams), ...overrides, calls, seams, called: p => calls.filter(c => c.path === p).map(c => c.args) };
  return new Proxy(base, {
    get(target, key) {
      if (typeof key === 'symbol' || own(target, key)) return target[key];
      if (own(PLAIN, key)) return PLAIN[key];
      return recorder(key);
    },
  });
}

module.exports = { fakeCtx };
