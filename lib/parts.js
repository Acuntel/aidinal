'use strict';
// Parts: the files in parts/ that add to Aidinal through ctx instead of editing main.js. Each one exports a function
// (ctx) or {start(ctx)}, and they start in file-name order. A part that throws, when it loads or when it starts, is
// listed with a sentence and the rest still start. Here too are the tables parts fill: the bus they listen on, pages,
// HTTP routes and vendor files for the server, and the lists behind ctx.context.

const fs = require('fs');
const path = require('path');

const PART_FILE = /^[^.].*\.js$/;
// Lowercase words joined by - or by single dots ('hub.chat'), at most 41 characters.
const EVENT = /^(?=.{1,41}$)[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;
const PAGE = /^[a-z][a-z0-9-]{0,40}$/;
const METHODS = Object.freeze(['GET', 'POST', 'PUT', 'DELETE']);
const ROUTE = /^\/(?:[A-Za-z0-9._~-]+\/)*(?:[A-Za-z0-9._~-]+|\*)?$/;
const VENDOR = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
const tell = (log, line) => { try { log(line); } catch { /* a broken log never stops a start */ } };

function startOne(file, name, ctx, log) {
  let mod;
  try { mod = require(file); } catch (e) { return `The part ${name} could not load (${why(e)}).`; }
  const start = typeof mod === 'function' ? mod : mod && typeof mod.start === 'function' ? mod.start.bind(mod) : null;
  if (!start) return `The part ${name} does not export a start function.`;
  let started;
  try { started = start(ctx); } catch (e) { return `The part ${name} could not start (${why(e)}).`; }
  if (started && typeof started.then === 'function') started.then(null, e => tell(log, `The part ${name} failed after it started (${why(e)}).`));
  return '';
}

/**
 * Starts every parts/*.js in dir, in file-name order, with ctx. A missing folder starts nothing.
 * @param {string} dir the parts folder
 * @param {object} ctx the shell context
 * @param {(line: string) => void} [log] hears one sentence for each part that failed
 * @returns {{started: string[], failed: Array<{name: string, error: string}>}}
 */
function loadParts(dir, ctx, log = () => {}) {
  let files = [];
  try {
    files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => PART_FILE.test(f)).sort() : [];
  } catch (e) {
    const error = `Aidinal could not read its parts folder (${why(e)}).`;
    tell(log, error);
    return { started: [], failed: [{ name: String(dir), error }] };
  }
  return files.reduce((done, name) => {
    const error = startOne(path.join(dir, name), name, ctx, log);
    if (!error) return { ...done, started: [...done.started, name] };
    tell(log, error);
    return { ...done, failed: [...done.failed, { name, error }] };
  }, { started: [], failed: [] });
}

/**
 * The bus parts listen on: on(event, fn) gives a function that stops listening, and emit(event, ...args) calls every
 * listener. A listener that throws or rejects is reported through onError and the others still run.
 * @param {(line: string) => void} [onError]
 * @returns {{on: Function, off: Function, emit: Function}}
 */
function createBus(onError = () => {}) {
  let listeners = {};
  const off = (event, fn) => {
    if (!has(listeners, event)) return;
    listeners = { ...listeners, [event]: listeners[event].filter(f => f !== fn) };
  };
  const failed = (event, e) => tell(onError, `A part's listener for ${event} failed (${why(e)}).`);
  return {
    on(event, fn) {
      if (typeof event !== 'string' || !EVENT.test(event)) throw new Error(`The bus event ${String(event).slice(0, 40)} must be a short lowercase name.`);
      if (typeof fn !== 'function') throw new Error(`A listener for ${event} must be a function.`);
      listeners = { ...listeners, [event]: [...(has(listeners, event) ? listeners[event] : []), fn] };
      return () => off(event, fn);
    },
    off,
    emit(event, ...args) {
      const fns = has(listeners, event) ? listeners[event] : [];
      fns.forEach(fn => {
        try {
          const r = fn(...args);
          if (r && typeof r.then === 'function') r.then(null, e => failed(event, e));
        } catch (e) { failed(event, e); }
      });
      return fns.length;
    },
  };
}

const fullFile = (file, ext) => typeof file === 'string' && path.isAbsolute(file) && (!ext || file.toLowerCase().endsWith(ext));

/**
 * The pages parts add, for the server to serve at /p/<name>: add(name, file) with a full path to an .html file.
 * @returns {{add: Function, file: (name: string) => string, names: () => string[]}}
 */
function createPages() {
  let table = {};
  return {
    add(name, file) {
      if (typeof name !== 'string' || !PAGE.test(name)) throw new Error(`The page name ${String(name).slice(0, 40)} must be a short lowercase name.`);
      if (!fullFile(file, '.html')) throw new Error(`The page ${name} must be a full path to an .html file.`);
      if (has(table, name)) throw new Error(`There is already a page called ${name}.`);
      table = { ...table, [name]: file };
    },
    file: name => (typeof name === 'string' && has(table, name) ? table[name] : ''),
    names: () => Object.keys(table).sort(),
  };
}

function checkRoute(method, route, handler) {
  const m = String(method || '').toUpperCase();
  if (!METHODS.includes(m)) throw new Error(`The route method ${String(method).slice(0, 10)} must be one of ${METHODS.join(', ')}.`);
  if (typeof route !== 'string' || !ROUTE.test(route) || route.split('/').includes('..')) throw new Error(`The route ${String(route).slice(0, 80)} must be a plain path that starts with a slash.`);
  if (typeof handler !== 'function') throw new Error(`The route ${m} ${route} needs a function to answer with.`);
  return m;
}

/**
 * The HTTP routes and vendor files parts add for the server. A route ending in /* answers every path under it; an
 * exact route wins over one under it, and a longer one over a shorter.
 * @returns {{add: Function, vendor: Function, route: Function, vendorFile: Function, routes: Function, vendors: Function}}
 */
function createHttp() {
  let routes = [];
  let vendors = {};
  const under = (r, p) => r.path.endsWith('/*') && p.startsWith(r.path.slice(0, -1));
  return {
    add(method, route, handler) {
      const m = checkRoute(method, route, handler);
      if (routes.some(r => r.method === m && r.path === route)) throw new Error(`The route ${m} ${route} is already taken.`);
      routes = [...routes, Object.freeze({ method: m, path: route, handler })];
    },
    vendor(name, file) {
      if (typeof name !== 'string' || !VENDOR.test(name)) throw new Error(`The vendor name ${String(name).slice(0, 60)} must be a package name.`);
      if (!fullFile(file)) throw new Error(`The vendor file for ${name} must be a full path.`);
      vendors = { ...vendors, [name]: file };
    },
    route(method, pathname) {
      const m = String(method || '').toUpperCase(), p = String(pathname || '');
      const exact = routes.find(r => r.method === m && r.path === p);
      if (exact) return exact.handler;
      const wide = routes.filter(r => r.method === m && under(r, p)).sort((a, b) => b.path.length - a.path.length)[0];
      return wide ? wide.handler : null;
    },
    vendorFile: name => (typeof name === 'string' && has(vendors, name) ? vendors[name] : ''),
    routes: () => routes.map(r => ({ ...r })),
    vendors: () => Object.keys(vendors).sort(),
  };
}

/**
 * A list parts add functions to, such as the sources of an orb's context: add(fn), all() gives a copy.
 * @param {string} what what the functions are, for the sentence when one is not a function
 * @returns {{add: Function, all: () => Function[]}}
 */
function createList(what) {
  let items = [];
  return {
    add(fn) {
      if (typeof fn !== 'function') throw new Error(`A ${what} must be a function.`);
      items = [...items, fn];
    },
    all: () => [...items],
  };
}

module.exports = { loadParts, createBus, createPages, createHttp, createList };
