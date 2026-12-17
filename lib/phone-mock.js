'use strict';
// A finished line's mock on the phone (moved out of lib/phone-server.js unchanged, so the listener stays under its
// line cap): the page an orb made in the work folder, and the files beside it, by their own names only, no dot names,
// no way up and no other drive. A mock may also be a picture (.png, .jpg, .jpeg, .webp, .svg) or a PDF the orb wrote,
// which the phone opens as its own page (mockKindOf says which). A paired phone that opens the mock gets a key good for
// that line only and for 10 minutes from its last use; the mock's sandbox sends no cookie, so its own files are let in
// by that key. A picture's or a PDF's key opens that one file only, never anything beside it. Every file is served with CSP sandbox allow-scripts, so its scripts run in an opaque origin; a PDF, which
// a browser will not draw in a sandbox and which holds no page script, gets a CSP that lets nothing load or run.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MOCK_MAX = 5 * 1024 * 1024;
const MOCK_DEPTH = 4;
const GRANT_MS = 10 * 60 * 1000;            // how long an opened mock's key lets its files load, from its last use
const GRANTS_MAX = 20;
const GRANT_BYTES = 16;                     // 22 base64url characters
const PAGE = /\.html?$/i;
const PICTURE = /\.(?:png|jpe?g|webp|svg)$/i;
const PDF = /\.pdf$/i;
const MOCKABLE = file => PAGE.test(file) || PICTURE.test(file) || PDF.test(file);
const MOCK_CSP = 'sandbox allow-scripts';
const PDF_CSP = "default-src 'none'; object-src 'self'; frame-ancestors 'none'";
const JS = 'text/javascript; charset=utf-8';

// The files a mock may load beside its page.
const ASSETS = Object.freeze({
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': JS, '.mjs': JS,
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.pdf': 'application/pdf',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const assetType = file => (Object.hasOwn(ASSETS, path.extname(file).toLowerCase()) ? ASSETS[path.extname(file).toLowerCase()] : '');
const realOf = p => { try { return fs.realpathSync.native(p); } catch { return ''; } };
const within = (dir, file) => { const rel = path.relative(dir, file); return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };
const okName = n => n.length > 0 && n.length <= 160 && !n.startsWith('.') && !/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(n) && !/[. ]$/.test(n);

function mockUnder(file, workdir) {
  if (!path.isAbsolute(file) || !MOCKABLE(file) || !path.isAbsolute(workdir)) return '';
  const real = realOf(file), home = realOf(workdir);
  return real && home && MOCKABLE(real) && within(home, real) ? real : '';
}

/**
 * The real path of a finished line's mock (a page, a picture or a PDF) when it lies under the work folder, else ''.
 * @param {object} line a Needs you line
 * @param {string} workdir
 * @returns {string}
 */
function mockOf(line, workdir) {
  return isObj(line) && line.kind === 'finished' && isObj(line.data) ? mockUnder(str(line.data.mock), workdir) : '';
}

/**
 * What a mock is by its name: 'page' (opens in the phone's sandboxed viewer), 'picture' or 'pdf' (each opens as its own
 * page), or '' for a file that is not a mock.
 * @param {*} file
 * @returns {'page'|'picture'|'pdf'|''}
 */
function mockKindOf(file) {
  const f = str(file);
  if (PAGE.test(f)) return 'page';
  if (PICTURE.test(f)) return 'picture';
  return PDF.test(f) ? 'pdf' : '';
}

// A file beside the page or in a folder under it, by its own name only: no dot names, no way up, no other drive.
function besidePage(page, rel) {
  const parts = String(rel).split('/');
  if (parts.length > MOCK_DEPTH) return '';
  let names;
  try { names = parts.map(p => decodeURIComponent(p)); } catch { return ''; }
  if (!names.every(okName) || !assetType(names[names.length - 1])) return '';
  const dir = path.dirname(page);
  const real = realOf(path.join(dir, ...names));
  // A short name (8.3, such as CLAUDE~1) can name a dot folder or a dot file, so the names the file really has are
  // judged too, not only the names asked for.
  const ok = real && within(dir, real) && assetType(real) && path.relative(dir, real).split(path.sep).every(okName);
  return ok ? real : '';
}

/**
 * The mock routes of one phone listener, with the keys its opened mocks hold.
 * @param {{now: () => number, pageFor: (lineId: string) => string, send: Function, security: object,
 *   say: {noMock: string, notHere: string, bigMock: string}}} deps pageFor gives a line's mock page (mockOf) or ''
 * @returns {{start: (res: object, id: string) => void, file: (res: object, route: object) => void, granted: (route: object) => boolean}}
 */
function createMocks(deps) {
  const { now, pageFor, send, security, say } = deps;
  let grants = new Map();
  const live = () => { const t = now(); return [...grants].filter(([, g]) => g.until > t); };

  function newGrant(id) {
    const key = crypto.randomBytes(GRANT_BYTES).toString('base64url');
    grants = new Map([...live(), [key, { id, until: now() + GRANT_MS }]].slice(-GRANTS_MAX));
    return key;
  }

  // A key works for its own line only, and each use keeps it 10 more minutes.
  function granted(route) {
    const g = grants.get(route.key);
    if (!g || g.id !== route.id || g.until <= now()) return false;
    grants = new Map([...live().filter(([k]) => k !== route.key), [route.key, { ...g, until: now() + GRANT_MS }]]);
    return true;
  }

  // The page goes by its own name under its key, so the files it names beside itself are found the same way.
  function start(res, id) {
    const page = pageFor(id);
    if (!page) return send(res, 404, { error: say.noMock });
    const key = newGrant(id);
    res.writeHead(302, { location: `/api/phone/mock/${id}/${key}/${encodeURIComponent(path.basename(page))}`, 'cache-control': 'no-store', ...security });
    return res.end();
  }

  function file(res, route) {
    const page = pageFor(route.id);
    if (!page) return send(res, 404, { error: say.noMock });
    const found = besidePage(page, route.rel);
    // A picture or a PDF loads nothing beside itself, so its key opens no other file in its folder.
    if (found && mockKindOf(page) !== 'page' && found !== page) return send(res, 404, { error: say.notHere });
    let stat = null;
    try { stat = found ? fs.statSync(found) : null; } catch { stat = null; }
    if (!stat || !stat.isFile()) return send(res, 404, { error: say.notHere });
    if (stat.size > MOCK_MAX) return send(res, 413, { error: say.bigMock });
    const body = fs.readFileSync(found);
    const csp = PDF.test(found) ? PDF_CSP : MOCK_CSP;
    res.writeHead(200, { 'content-type': assetType(found), 'content-length': body.length, 'content-security-policy': csp, 'cache-control': 'no-store', ...security });
    return res.end(body);
  }

  return { start, file, granted };
}

module.exports = { mockOf, mockKindOf, besidePage, createMocks, ASSETS, MOCK_MAX };
