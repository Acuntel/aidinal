// The loopback server's route table. Besides the routes and pages the server adds itself it answers:
// /p/<name> with a page a part added (ctx.pages), /web/<name>.js from the app's web folder, /x/<name>.js with a module in
// lib/ whose first line is // page-safe, /vendor/<name> only for files the server or a part allowed, and the routes
// parts add (ctx.http). A route ending in /* answers every path under it; an exact route wins, then the longest.
// Nothing outside these answers: no other file of the app folder can be read through it.
'use strict';
const fs = require('fs');
const path = require('path');

const METHODS = Object.freeze(['GET', 'POST', 'PUT', 'DELETE']);
const ROUTE = /^\/(?:[A-Za-z0-9._~-]+\/)*(?:[A-Za-z0-9._~-]+|\*)?$/;
const NAME = /^[a-z][a-z0-9-]{0,63}$/;                                         // /web, /x and /p names
const VENDOR = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;          // a package name, as lib/parts.js takes
const AUTH = Object.freeze(['page', 'voice']);
const PAGE_SAFE = '// page-safe';
const HEAD_BYTES = 64;
const TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
});

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fullFile = f => typeof f === 'string' && path.isAbsolute(f);

/** The Content-Type a file is served with, from its extension. */
function typeOf(file) {
  return TYPES[path.extname(String(file)).toLowerCase()] || 'application/octet-stream';
}

/** Whether a file's first line is exactly // page-safe. A missing file is not. */
function isPageSafe(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, head, 0, HEAD_BYTES, 0);
    return head.subarray(0, n).toString('utf8').replace(/^﻿/, '').split(/\r?\n/, 1)[0] === PAGE_SAFE;
  } catch {
    return false;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const fileAnswer = file => ({ kind: 'file', file, type: typeOf(file) });

// The part of a path after a prefix, when the path starts with it.
const after = (pathname, prefix) => (pathname.startsWith(prefix) ? pathname.slice(prefix.length) : null);

function checkRoute(method, route) {
  const m = String(method || '').toUpperCase();
  if (!METHODS.includes(m)) throw new Error(`The route method ${String(method).slice(0, 10)} must be one of ${METHODS.join(', ')}.`);
  if (typeof route !== 'string' || !ROUTE.test(route) || route.split('/').includes('..')) throw new Error(`The route ${String(route).slice(0, 80)} must be a plain path that starts with a slash.`);
  return m;
}

// A map of pages, each path and page checked: path -> a full .html path, or a function that gives the page's text.
function checkedPages(map) {
  const entries = Object.entries(map && typeof map === 'object' ? map : {});
  entries.forEach(([route, page]) => {
    checkRoute('GET', route);
    if (!(typeof page === 'function' || (fullFile(page) && page.toLowerCase().endsWith('.html')))) throw new Error(`The page at ${route} must be a full path to an .html file or a function.`);
  });
  return Object.fromEntries(entries);
}

function findHandler(handlers, method, pathname) {
  const exact = handlers.find(h => h.method === method && h.path === pathname);
  if (exact) return exact;
  return handlers.filter(h => h.method === method && h.path.endsWith('/*') && pathname.startsWith(h.path.slice(0, -1)))
    .sort((a, b) => b.path.length - a.path.length)[0] || null;
}

// /p, /web, /x and /vendor: the generic GET routes. root is the app folder.
function genericFile(root, own, parts, pathname) {
  const page = after(pathname, '/p/');
  if (page !== null) {
    const file = NAME.test(page) && parts.pages && typeof parts.pages.file === 'function' ? parts.pages.file(page) : '';
    return file ? { kind: 'page', file } : null;
  }
  const web = after(pathname, '/web/');
  if (web !== null) {
    const name = web.endsWith('.js') ? web.slice(0, -3) : '';
    const file = NAME.test(name) ? path.join(root, 'web', name + '.js') : '';
    return file && isFile(file) ? fileAnswer(file) : null;
  }
  const x = after(pathname, '/x/');
  if (x !== null) {
    const name = x.endsWith('.js') ? x.slice(0, -3) : '';
    const file = NAME.test(name) ? path.join(root, 'lib', name + '.js') : '';
    return file && isPageSafe(file) ? fileAnswer(file) : null;
  }
  const vendor = after(pathname, '/vendor/');
  if (vendor !== null && VENDOR.test(vendor)) {
    const file = has(own, vendor) ? own[vendor] : parts.http && typeof parts.http.vendorFile === 'function' ? parts.http.vendorFile(vendor) : '';
    return file && isFile(file) ? fileAnswer(file) : null;
  }
  return null;
}

/**
 * A route table for one server.
 * @param {{root: string, pages?: {file: Function}, http?: {route: Function, vendorFile: Function}}} spec root is the app
 *   folder; pages and http are the tables parts fill (ctx.pages and ctx.http), read at each request
 * @returns {{add: Function, file: Function, pages: Function, vendor: Function, match: Function}}
 */
function createRoutes({ root, pages: partPages = null, http: partHttp = null } = {}) {
  if (!fullFile(root)) throw new Error('The route table needs the full path of the app folder.');
  const parts = { pages: partPages, http: partHttp };
  let handlers = [], files = {}, pageTable = {}, vendors = {};
  return {
    /** A route of the server's own: auth is page (it needs the page token) or voice (the voice token). */
    add(method, route, handler, { auth = 'page' } = {}) {
      const m = checkRoute(method, route);
      if (typeof handler !== 'function') throw new Error(`The route ${m} ${route} needs a function to answer with.`);
      if (!AUTH.includes(auth)) throw new Error(`The route ${m} ${route} must need the page token or the voice token.`);
      if (handlers.some(h => h.method === m && h.path === route)) throw new Error(`The route ${m} ${route} is already taken.`);
      handlers = [...handlers, Object.freeze({ method: m, path: route, handler, auth })];
    },
    /** A file served as it is at an exact path, such as /icon.svg. */
    file(route, file) {
      checkRoute('GET', route);
      if (!fullFile(file)) throw new Error(`The file for ${route} must be a full path.`);
      files = { ...files, [route]: file };
    },
    /** Pages with the page token put in: path -> a full .html path, or a function that gives the page's text. */
    pages(map) { pageTable = { ...pageTable, ...checkedPages(map) }; },
    /** A vendor file the server itself allows at /vendor/<name>. */
    vendor(name, file) {
      if (typeof name !== 'string' || !VENDOR.test(name)) throw new Error(`The vendor name ${String(name).slice(0, 60)} must be a package name.`);
      if (!fullFile(file)) throw new Error(`The vendor file for ${name} must be a full path.`);
      vendors = { ...vendors, [name]: file };
    },
    /**
     * What answers a request: {kind: 'route', handler, auth, part}, {kind: 'page', file} or {kind: 'page', render},
     * {kind: 'file', file, type}, or null.
     */
    match(method, pathname) {
      const m = String(method || '').toUpperCase(), p = String(pathname || '');
      if (!p.startsWith('/') || p.split('/').includes('..')) return null;
      const own = findHandler(handlers, m, p);
      if (own) return { kind: 'route', handler: own.handler, auth: own.auth, part: false };
      if (m === 'GET' && has(pageTable, p)) return typeof pageTable[p] === 'function' ? { kind: 'page', render: pageTable[p] } : { kind: 'page', file: pageTable[p] };
      if (m === 'GET' && has(files, p)) return fileAnswer(files[p]);
      const generic = m === 'GET' ? genericFile(root, vendors, parts, p) : null;
      if (generic) return generic;
      const part = parts.http && typeof parts.http.route === 'function' ? parts.http.route(m, p) : null;
      return typeof part === 'function' ? { kind: 'route', handler: part, auth: 'page', part: true } : null;
    },
  };
}

module.exports = { createRoutes, isPageSafe, typeOf, PAGE_SAFE };
