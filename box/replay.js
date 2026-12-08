// Replay tests: real small landings from a repo's own history, replayed on a local model.
// Each one starts from the commit before the landing, with the landing's own words as the job and its own files as
// the ticket files. The script judge decides pass or fail. Nothing is kept: the branches are thrown away.
//
//   node box/replay.js build <repo> [count]          pick replay tasks from the repo's history (default 20)
//   node box/replay.js run <repo> [--model <tag>] [--limit n]     replay them on a model and print the pass rate
//   node box/replay.js scores                        pass rate per model, from every run so far
'use strict';
const fs = require('fs');
const path = require('path');
const { BOX, REPOS, LIMITS, TEST_FILE, git, readJson, writeJson, append, readLines, clip, defaultModel } = require('./lib');
const { runTicket } = require('./run');

const RESULTS = path.join(BOX, 'replay-results.jsonl');
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|css|sql|json)$/i;

function build(repo, count = 20) {
  const dir = path.join(REPOS, repo), SEP = '\u0001';
  const log = git(dir, ['log', 'origin/main', '--no-merges', '-n', '1500', '--numstat', '--format=' + SEP + '%H%n%s%n%b%n' + SEP + SEP]);
  const picked = [];
  for (const chunk of log.split(SEP + SEP).join('').split(SEP).filter(s => s.trim())) {
    const lines = chunk.split('\n'), sha = lines[0].trim(), subject = (lines[1] || '').trim();
    const stats = lines.slice(2).filter(l => /^\d+\t\d+\t/.test(l)).map(l => { const [a, d, f] = l.split('\t'); return { added: +a, removed: +d, file: f }; });
    const body = lines.slice(2).filter(l => l.trim() && !/^(\d+|-)\t(\d+|-)\t/.test(l)).join('\n').trim();
    const added = stats.reduce((n, s) => n + s.added, 0);
    if (!stats.length || stats.length > LIMITS.files || added < 4 || added > LIMITS.added) continue;       // small landings only
    if (/\[skip ci\]/i.test(subject) || stats.some(s => TEST_FILE.test(s.file) || !CODE.test(s.file) || s.file.includes(' => '))) continue;
    if (/(^|\/)(package-lock\.json|.*\.generated\.|docs\/)/.test(stats.map(s => s.file).join('\n'))) continue;
    if (subject.length < 25) continue;                                                                  // the job must say what to do
    picked.push({ id: 'replay-' + sha.slice(0, 9), kind: 'replay', repo, base: sha + '^', truth: sha, job: subject + (body ? '\n\n' + clip(body, 1200) : ''), files: stats.map(s => s.file), truthAdded: added });
    if (picked.length >= count) break;
  }
  const out = path.join(BOX, 'replay', repo + '.json'); writeJson(out, picked);
  console.log('Picked ' + picked.length + ' replay tasks from ' + repo + ' and saved them to ' + out);
  for (const p of picked.slice(0, 5)) console.log('  ' + p.id + '  ' + p.files.length + ' files, ' + p.truthAdded + ' lines  ' + clip(p.job.split('\n')[0], 70));
  return picked;
}

async function run(repo, model, limit) {
  model = model || defaultModel();
  const tasks = readJson(path.join(BOX, 'replay', repo + '.json'), []).slice(0, limit || 999);
  if (!tasks.length) { console.log('No replay tasks for ' + repo + '. Run: node box/replay.js build ' + repo); return; }
  let pass = 0, outside = 0, n = 0;
  for (const t of tasks) {
    const r = await runTicket(t, { model, queue: false, keepBranch: false, log: () => { } }); n++;
    if (r.pass) pass++; if (r.outside) outside++;
    append(RESULTS, { at: r.at, repo, model, id: t.id, pass: r.pass, outcome: r.outcome, tries: r.tries, seconds: r.seconds, added: r.added, truthAdded: t.truthAdded, outside: r.outside, reason: clip(r.reasons[0] || '', 160) });
    console.log((r.pass ? 'PASS ' : 'FAIL ') + t.id + '  ' + r.seconds + ' s' + (r.pass ? '' : '  ' + clip((r.reasons[0] || r.outcome).split('\n')[0], 90)));
  }
  const rate = Math.round(100 * pass / n);
  console.log('\n' + model + ' on ' + repo + ': ' + pass + ' of ' + n + ' passed (' + rate + '%). ' + outside + ' changed files outside the task.');
  console.log(rate >= 60 && !outside ? 'Rule: it may write code on tickets.' : rate >= 30 ? 'Rule: notes and drift lists only.' : 'Rule: it does not write code.');
}

// The latest result per task, grouped by model: this is the number a new model has to beat.
function scores() {
  const by = {};
  for (const r of readLines(RESULTS)) ((by[r.model] = by[r.model] || {})[r.repo + ' ' + r.id] = r);
  const out = Object.entries(by).map(([model, rows]) => { const v = Object.values(rows), pass = v.filter(x => x.pass).length; return { model, tasks: v.length, pass, rate: Math.round(100 * pass / v.length), outside: v.filter(x => x.outside).length, seconds: Math.round(v.reduce((s, x) => s + x.seconds, 0) / v.length) }; });
  return out.sort((a, b) => b.rate - a.rate);
}

module.exports = { build, run, scores };

if (require.main === module) (async () => {
  const [cmd, repo, ...rest] = process.argv.slice(2), mi = rest.indexOf('--model'), li = rest.indexOf('--limit');
  if (cmd === 'build' && repo) build(repo, Number(rest[0]) || 20);
  else if (cmd === 'run' && repo) await run(repo, mi >= 0 ? rest[mi + 1] : undefined, li >= 0 ? Number(rest[li + 1]) : undefined);
  else if (cmd === 'scores') { const s = scores(); if (!s.length) console.log('No replay runs yet.'); for (const r of s) console.log(r.model + ': ' + r.pass + ' of ' + r.tasks + ' (' + r.rate + '%), ' + r.outside + ' outside the task, about ' + r.seconds + ' s each'); }
  else console.log('Use: build <repo> [count] | run <repo> [--model tag] [--limit n] | scores');
})();
