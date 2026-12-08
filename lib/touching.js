'use strict';
// What an orb touches: a project plus repo-relative paths, so the same file on Sam's and Brady's
// computers reads the same. The project is the repo name from its origin remote (or its folder).
// Pure apart from the file reads it is given through deps; the real file system is the default.
const fs = require('fs');
const path = require('path');

const FILES_CAP = 30;
const AREAS_CAP = 10;
const AREA_PARTS = 2;
const MAX_DEPTH = 64;

const realFs = {
  exists: p => fs.existsSync(p),
  isDir: p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } },
  readFile: p => fs.readFileSync(p, 'utf8'),
};

function readText(deps, file) {
  try { return String(deps.readFile(file)); } catch { return ''; }
}

// The config file shared by every worktree of the repo whose .git entry sits in root.
function configFile(root, deps) {
  const dotGit = path.join(root, '.git');
  if (deps.isDir(dotGit)) return path.join(dotGit, 'config');
  const m = /^gitdir:\s*(.+)$/m.exec(readText(deps, dotGit));
  if (!m) return '';
  const gitDir = path.resolve(root, m[1].trim());
  const common = readText(deps, path.join(gitDir, 'commondir')).trim();
  return path.join(common ? path.resolve(gitDir, common) : gitDir, 'config');
}

function remoteName(configText) {
  const sections = configText.split(/^\s*\[/m);
  const urlOf = s => { const m = /^\s*url\s*=\s*(\S+)/m.exec(s); return m ? m[1] : ''; };
  const origin = sections.find(s => /^remote\s+"origin"\]/.test(s));
  const any = sections.find(s => /^remote\s+"/.test(s) && urlOf(s));
  const url = urlOf(origin || '') || urlOf(any || '');
  const last = url.replace(/[\\/]+$/, '').split(/[\\/:]/).pop() || '';
  return last.replace(/\.git$/i, '').toLowerCase();
}

function findRoot(start, deps) {
  let dir = start;
  for (let i = 0; i < MAX_DEPTH; i++) {
    if (deps.exists(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return '';
    dir = up;
  }
  return '';
}

// file: an absolute path. Returns {root, project, rel} or null when the file is in no repo.
function repoOf(file, deps = realFs) {
  if (typeof file !== 'string' || !file || !deps) return null;
  const abs = path.resolve(file);
  const root = findRoot(path.dirname(abs), deps);
  if (!root) return null;
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (!rel || rel.startsWith('..')) return null;
  const cfg = configFile(root, deps);
  const project = (cfg && remoteName(readText(deps, cfg))) || path.basename(root).toLowerCase();
  return { root, project, rel };
}

// The first two folders of a repo-relative path, or the file itself at the top of the repo.
function areaOf(rel) {
  const parts = String(rel || '').split('/').filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  return parts.slice(0, Math.min(AREA_PARTS, parts.length - 1)).join('/');
}

// Unique by lower case, each kept at its last position, newest last, at most cap.
function uniqueLast(items, cap) {
  const seen = new Set();
  const out = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const key = String(items[i]).toLowerCase();
    if (!items[i] || seen.has(key)) continue;
    seen.add(key);
    out.unshift(items[i]);
  }
  return out.slice(-cap);
}

// Areas follow the kept files: newest last, the newest spelling wins.
function shape(project, files, cap = FILES_CAP) {
  const kept = uniqueLast(files.filter(f => typeof f === 'string'), cap);
  return { project: project || '', areas: uniqueLast(kept.map(areaOf).filter(Boolean), AREAS_CAP), files: kept };
}

// Absolute files to {project, areas, files}: the project most files belong to wins.
function toTouch(files, deps = realFs) {
  const hits = (Array.isArray(files) ? files : []).map(f => repoOf(f, deps)).filter(Boolean);
  if (!hits.length) return shape('', []);
  const tally = hits.reduce((m, h) => ({ ...m, [h.project]: (m[h.project] || 0) + 1 }), {});
  const project = Object.keys(tally).reduce((best, p) => (tally[p] > tally[best] ? p : best));
  return shape(project, hits.filter(h => h.project === project).map(h => h.rel));
}

// b is newer than a: its files go last; a change of project starts over from b.
function mergeTouch(a, b, cap = FILES_CAP) {
  const left = a && typeof a === 'object' ? a : {};
  const right = b && typeof b === 'object' ? b : {};
  const list = x => (Array.isArray(x.files) ? x.files : []);
  if (left.project && right.project && left.project !== right.project) return shape(right.project, list(right), cap);
  return shape(right.project || left.project, [...list(left), ...list(right)], cap);
}

module.exports = { repoOf, toTouch, mergeTouch, areaOf, uniqueLast, FILES_CAP };
