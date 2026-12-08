// Shared pieces of the box: where things live, git, and the records.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const paths = require('../lib/paths');
const configLib = require('../lib/config');
const atomic = require('../lib/atomic');

const BOX = __dirname;
const ROOT = path.dirname(BOX);
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));

// The work folder orbs use on this computer, read from Aidinal's config without changing anything. A script that
// needs it and finds none stops with the reason; the scripts that do not need it never ask.
function workFolder() {
  const config = configLib.validate(atomic.readJson(path.join(paths.dataDirFor(), configLib.FILE), {})).config;
  const found = paths.workdir(config, { create: false });
  if (!found.dir) throw new Error(found.problem);
  return found.dir;
}
const SCORECARD = path.join(BOX, 'scorecard.jsonl');         // one line per ticket run: kind, model, pass or fail
const QUEUE = path.join(BOX, 'queue.json');                  // finished work waiting on Brady's Yes, No or Mock
const DECISIONS = path.join(BOX, 'decisions.jsonl');         // every Yes, No and Mock, so a No is never asked again

// Brady's limits. They never bend.
const LIMITS = { files: 3, added: 120, minutes: 30, tries: 2 };
const TEST_FILE = /(\.test\.|\.spec\.|__tests__|(^|\/)(e2e|tests?)\/)/i;

const gitPath = () => paths.registryPath() || process.env.Path || '';
const ENV = { ...paths.cleanPathEnv(process.env, path.dirname(process.execPath) + ';' + gitPath()), GIT_TERMINAL_PROMPT: '0' };   // a ticket's check can run node and git
function git(cwd, args, opts = {}) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', ...args], { cwd, env: ENV, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts });
}
const tryGit = (cwd, args) => { try { return git(cwd, args, { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));
const append = (f, v) => fs.appendFileSync(f, JSON.stringify(v) + '\n');
const readLines = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const clip = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const slash = p => String(p).replace(/\\/g, '/');

// The first local model on this computer in models.json order, unless one is named.
function defaultModel() { const m = cfg.models.find(x => x.kind === 'local'); return m ? m.model : null; }

module.exports = {
  BOX, ROOT, cfg, SCORECARD, QUEUE, DECISIONS, LIMITS, TEST_FILE, ENV, git, tryGit, readJson, writeJson, append, readLines, clip, slash, defaultModel,
  get REPOS() { return path.join(workFolder(), 'repos'); },
  get WT() { return path.join(workFolder(), 'box-wt'); },   // where a ticket's own copy of the repo is checked out
};
