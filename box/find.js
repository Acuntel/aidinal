// The finders: plain scripts, no AI. They find real problems for tickets to fix and write them to box/findings.json.
//
//   node box/find.js <repo>          files over 300 lines, biggest first
//
// More finders (failing tests, security findings, drift) plug in here once the local stack runs on this computer.
'use strict';
const fs = require('fs');
const path = require('path');
const { BOX, REPOS, TEST_FILE, git, writeJson, readJson } = require('./lib');

const CODE = /\.(ts|tsx|js|jsx|mjs)$/i;
const SKIP = /(^|\/)(node_modules|\.next|dist|build|out|coverage|public|docs|db\/migrations|generated)\/|\.generated\.|\.d\.ts$|\.min\.js$/i;

function longFiles(repo, limit = 300) {
  const dir = path.join(REPOS, repo), out = [];
  for (const f of git(dir, ['ls-tree', '-r', '--name-only', 'origin/main']).split('\n').filter(Boolean)) {
    if (!CODE.test(f) || SKIP.test(f) || TEST_FILE.test(f)) continue;
    let text; try { text = git(dir, ['show', 'origin/main:' + f]); } catch { continue; }
    const lines = text.split('\n').length; if (lines > limit) out.push({ kind: 'long-file', repo, file: f, lines, over: lines - limit });
  }
  return out.sort((a, b) => b.lines - a.lines);
}

module.exports = { longFiles };

if (require.main === module) {
  const repo = process.argv[2]; if (!repo) { console.log('Use: node box/find.js <repo>'); process.exit(0); }
  const found = longFiles(repo), file = path.join(BOX, 'findings.json'), all = readJson(file, {});
  all[repo] = { at: new Date().toISOString(), commit: git(path.join(REPOS, repo), ['rev-parse', '--short', 'origin/main']).trim(), longFiles: found }; writeJson(file, all);
  console.log(found.length + ' code files over 300 lines in ' + repo + ' at origin/main. The ten biggest:');
  for (const f of found.slice(0, 10)) console.log('  ' + String(f.lines).padStart(5) + '  ' + f.file);
}
