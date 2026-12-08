// Brady's answers. Finished tickets wait in the queue; he says Yes, No or Mock on each one.
// A No is logged and never asked again. A Yes here does NOT land anything: landing is the repo's own `npm run land`.
//
//   node box/decide.js list                       what is waiting, newest last
//   node box/decide.js show <id>                  the change itself
//   node box/decide.js <id> yes|no|mock [why]
//   node box/decide.js board                      scorecard totals: passes and fails by model and kind
'use strict';
const path = require('path');
const { REPOS, QUEUE, DECISIONS, SCORECARD, git, tryGit, readJson, writeJson, append, readLines, clip } = require('./lib');

const [a, b, ...rest] = process.argv.slice(2), q = readJson(QUEUE, []);
const find = id => q.find(x => x.id === id);

if (!a || a === 'list') {
  if (!q.length) console.log('Nothing is waiting for you.');
  for (const x of q) console.log(x.id + (x.mock ? '  [mock asked]' : '') + '\n  ' + clip(x.job.split('\n')[0], 110) + '\n  ' + x.repo + ' · ' + x.files.join(', ') + ' · ' + x.added + ' lines added · by ' + x.model + (x.source ? ' · from ' + x.source : ''));
} else if (a === 'show') {
  const x = find(b); if (!x) console.log('No waiting ticket called ' + b + '.');
  else console.log(git(path.join(REPOS, x.repo), ['show', '--stat', '--patch', '--format=%s%n', x.branch]));
} else if (a === 'board') {
  const rows = readLines(SCORECARD), by = {};
  for (const r of rows) { const k = r.model + ' · ' + r.kind; by[k] = by[k] || { pass: 0, fail: 0, cannot: 0, secs: 0 }; by[k][r.pass ? 'pass' : r.outcome === 'cannot' ? 'cannot' : 'fail']++; by[k].secs += r.seconds || 0; }
  if (!rows.length) console.log('The scorecard is empty.');
  for (const [k, v] of Object.entries(by)) { const n = v.pass + v.fail + v.cannot; console.log(k.padEnd(44) + v.pass + ' passed, ' + v.fail + ' failed, ' + v.cannot + ' said cannot · ' + Math.round(100 * v.pass / n) + '% · about ' + Math.round(v.secs / n) + ' s each'); }
} else {
  const x = find(a), ans = { yes: 'Yes', no: 'No', mock: 'Mock' }[String(b || '').toLowerCase()];
  if (!x) console.log('No waiting ticket called ' + a + '.');
  else if (!ans) console.log('Answer yes, no or mock.');
  else {
    append(DECISIONS, { at: new Date().toISOString(), id: x.id, repo: x.repo, answer: ans, why: rest.join(' '), job: clip(x.job, 200) });
    if (ans === 'Mock') { x.mock = true; writeJson(QUEUE, q); console.log('Marked: you want a mock of ' + x.id + ' before deciding.'); }
    else {
      writeJson(QUEUE, q.filter(y => y !== x));
      if (ans === 'No') { tryGit(path.join(REPOS, x.repo), ['branch', '-D', x.branch]); console.log('No is logged. ' + x.id + ' is thrown away and will not be asked again.'); }
      else console.log('Yes is logged. The work is on the local branch ' + x.branch + ' in ' + x.repo + '. It is not landed: land it with the repo\'s own `npm run land`, like any lane.');
    }
  }
}
