// The ticket runner. One ticket: its own copy of the repo on a branch named box/<ticket id>, a local model does the
// job (two tries at most, thirty minutes at most), a script judges it, and the result goes on the scorecard.
// Nothing here pushes, merges or lands anything. A passing ticket waits in the queue for Brady's Yes.
//
//   node box/run.js box/tickets/<id>.json [--model <ollama tag>]      one ticket
//   node box/run.js --all [--model <tag>]                             every open ticket, one after another
'use strict';
const fs = require('fs');
const path = require('path');
const { BOX, REPOS, WT, SCORECARD, QUEUE, DECISIONS, LIMITS, TEST_FILE, git, tryGit, readJson, writeJson, append, readLines, clip, slash, defaultModel } = require('./lib');
const { judge } = require('./judge');
const { student } = require('./student');

// A ticket is refused before any model runs if it breaks the limits.
function problems(t) {
  const bad = [];
  if (!t.id || !/^[a-z0-9][a-z0-9._-]{1,60}$/i.test(t.id)) bad.push('It needs a short id made of letters, digits, dots and dashes.');
  if (!t.repo || !fs.existsSync(path.join(REPOS, String(t.repo), '.git'))) bad.push('Its repo is not one of the repos on this computer.');
  if (!t.job || String(t.job).trim().length < 12) bad.push('It needs one job, written out.');
  if (!Array.isArray(t.files) || !t.files.length || t.files.length > LIMITS.files) bad.push('It must name 1 to ' + LIMITS.files + ' files it may touch.');
  else if (t.files.some(f => TEST_FILE.test(slash(f)))) bad.push('It names a test file. A ticket never edits a test.');
  else if (t.files.some(f => /(^|\/)\.\.(\/|$)|^[a-z]:|^\//i.test(slash(f)))) bad.push('Its files must be paths inside the repo.');
  return bad;
}
// A No is never asked again, unless the ticket says the evidence has doubled.
function refusedBefore(t) { return !t.evidenceDoubled && readLines(DECISIONS).some(d => d.answer === 'No' && d.id === t.id); }

async function runTicket(t, { model, queue = true, keepBranch = true, log = console.log } = {}) {
  model = model || t.model || defaultModel();
  const started = Date.now(), rec = { at: new Date().toISOString(), id: t.id, kind: t.kind || 'ticket', repo: t.repo, model, pass: false, outcome: '', tries: 0, seconds: 0, added: 0, files: [], outside: 0, reasons: [] };
  const done = () => { rec.seconds = Math.round((Date.now() - started) / 1000); append(SCORECARD, rec); return rec; };
  const bad = problems(t); if (bad.length) { rec.outcome = 'refused'; rec.reasons = bad; return done(); }
  if (refusedBefore(t)) { rec.outcome = 'refused'; rec.reasons = ['Brady already said No to this one.']; return done(); }
  if (!model) { rec.outcome = 'error'; rec.reasons = ['No local model is listed.']; return done(); }

  const repo = path.join(REPOS, t.repo), dir = path.join(WT, t.id), branch = 'box/' + t.id, base = t.base || 'origin/main';
  fs.mkdirSync(WT, { recursive: true });
  tryGit(repo, ['worktree', 'remove', '--force', dir]); tryGit(repo, ['worktree', 'prune']);
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  try { git(repo, ['worktree', 'add', '-q', '-B', branch, dir, base], { stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { rec.outcome = 'error'; rec.reasons = ['The repo copy could not be made: ' + clip(String(e.stderr || e.message), 200)]; return done(); }

  const deadline = started + LIMITS.minutes * 60 * 1000; let verdict = null, note = null, work = null;
  for (let i = 1; i <= LIMITS.tries && Date.now() < deadline; i++) {
    rec.tries = i; log('try ' + i + ' on ' + model);
    work = await student({ ticket: t, dir, model, deadline, note, log: s => log('  ' + s) });
    if (work.outcome === 'cannot') break;                              // an honest "cannot do this" is not retried
    if (work.outcome === 'error') break;
    verdict = judge(t, dir);
    if (verdict.pass) break;
    note = verdict.reasons.join('\n'); log('  judge: ' + clip(note, 200));
  }
  rec.outcome = work.outcome; rec.summary = work.summary; rec.tokens = work.tokens;
  if (verdict) { rec.added = verdict.added; rec.files = verdict.files; rec.outside = verdict.outside.length; rec.reasons = verdict.reasons; rec.pass = verdict.pass && work.outcome !== 'cannot'; }
  if (work.outcome === 'cannot') { rec.pass = false; rec.reasons = ['The model said it cannot do this: ' + work.summary]; }
  if (work.outcome === 'timeout' && !rec.pass) rec.reasons = [...rec.reasons, 'It ran out of time.'];
  if (work.outcome === 'error') rec.reasons = [work.summary];

  let diff = '';
  if (rec.pass) {
    git(dir, ['add', '-A']);
    diff = git(dir, ['diff', '--cached', 'HEAD']);
    git(dir, ['-c', 'user.name=Aidinal box', '-c', 'user.email=box@aidinal.local', 'commit', '-q', '--no-verify', '-m', 'box(' + t.id + '): ' + clip(t.job.split('\n')[0], 60) + '\n\nDone by ' + model + ' on a ticket. Judged by script. Not landed: it waits on a Yes.']);
  }
  tryGit(repo, ['worktree', 'remove', '--force', dir]);
  if (!rec.pass || !keepBranch) tryGit(repo, ['branch', '-D', branch]);
  if (rec.pass && queue) {
    const q = readJson(QUEUE, []).filter(x => x.id !== t.id);
    q.push({ id: t.id, repo: t.repo, branch, job: t.job, files: rec.files, added: rec.added, model, summary: rec.summary, at: rec.at, source: t.source || '' });
    writeJson(QUEUE, q);
  }
  rec.diff = undefined; const out = done(); out.diffText = diff; return out;
}

module.exports = { runTicket, problems };

if (require.main === module) (async () => {
  const args = process.argv.slice(2), mi = args.indexOf('--model'), model = mi >= 0 ? args[mi + 1] : undefined;
  const dirT = path.join(BOX, 'tickets'), doneT = path.join(dirT, 'done'); fs.mkdirSync(doneT, { recursive: true });
  const list = args.includes('--all') ? fs.readdirSync(dirT).filter(f => f.endsWith('.json')).map(f => path.join(dirT, f)) : args.filter((a, i) => !a.startsWith('--') && !(mi >= 0 && i === mi + 1)).slice(0, 1);
  if (!list.length) { console.log('No ticket to run.'); return; }
  for (const f of list) {
    const t = readJson(f, null); if (!t) { console.log(f + ': not a ticket file.'); continue; }
    console.log('Ticket ' + t.id + ': ' + clip(t.job.split('\n')[0], 80));
    const r = await runTicket(t, { model });
    console.log((r.pass ? 'PASS' : 'FAIL') + ' after ' + r.tries + (r.tries === 1 ? ' try, ' : ' tries, ') + r.seconds + ' s, ' + r.added + ' lines added' + (r.reasons.length ? '\n  ' + r.reasons.join('\n  ') : ''));
    if (path.dirname(path.resolve(f)) === dirT) fs.renameSync(f, path.join(doneT, path.basename(f)));       // an open ticket is run once
  }
})();
