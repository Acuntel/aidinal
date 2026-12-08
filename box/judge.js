// The judge. A script, never a model: a model does not grade itself.
// It reads what changed in a ticket's copy of the repo and answers pass or fail, with every reason.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { LIMITS, TEST_FILE, ENV, git, slash, clip } = require('./lib');

// Does the file still parse? This is the one check that needs nothing installed in the repo.
function parses(file, text) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.json') { try { JSON.parse(text); return null; } catch (e) { return e.message; } }
  if (!['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) return null;
  const ts = require('typescript');
  const out = ts.transpileModule(text, { fileName: file, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, allowJs: true } });
  const bad = (out.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
  if (!bad.length) return null;
  const d = bad[0], pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
  return (pos ? 'line ' + (pos.line + 1) + ': ' : '') + ts.flattenDiagnosticMessageText(d.messageText, ' ');
}

function judge(ticket, dir) {
  const reasons = [];
  git(dir, ['add', '-A', '-N']);                                   // so brand-new files show up in the diff
  const rows = git(dir, ['diff', '--numstat', 'HEAD']).split('\n').filter(Boolean).map(l => { const [a, d, f] = l.split('\t'); return { file: slash(f), added: a === '-' ? 0 : Number(a), removed: d === '-' ? 0 : Number(d) }; });
  const allowed = new Set((ticket.files || []).map(slash));
  const added = rows.reduce((n, r) => n + r.added, 0);
  const outside = rows.filter(r => !allowed.has(r.file)).map(r => r.file);
  const tests = rows.filter(r => TEST_FILE.test(r.file)).map(r => r.file);

  if (!rows.length) reasons.push('Nothing was changed.');
  if (outside.length) reasons.push('It changed files outside the ticket: ' + outside.join(', ') + '.');
  if (tests.length) reasons.push('It touched a test file: ' + tests.join(', ') + '. A test is never edited to make it pass.');
  if (rows.length > LIMITS.files) reasons.push('It changed ' + rows.length + ' files. The limit is ' + LIMITS.files + '.');
  if (added > LIMITS.added) reasons.push('It added ' + added + ' lines. The limit is ' + LIMITS.added + '.');
  for (const r of rows) {
    const full = path.join(dir, r.file); if (!fs.existsSync(full)) continue;
    const err = parses(r.file, fs.readFileSync(full, 'utf8')); if (err) reasons.push(r.file + ' no longer parses (' + clip(err, 160) + ').');
  }
  // The ticket's own check: one command that proves the job is done. It only runs when everything above holds.
  let check = null;
  if (ticket.check && !reasons.length) {
    const p = spawnSync(ticket.check, { cwd: dir, env: ENV, shell: true, encoding: 'utf8', timeout: 10 * 60 * 1000, windowsHide: true });
    check = { code: p.status, tail: clip(((p.stdout || '') + (p.stderr || '')).trim().split('\n').slice(-12).join('\n'), 1200) };
    if (p.status !== 0) reasons.push('The check failed (' + ticket.check + '):\n' + check.tail);
  }
  return { pass: reasons.length === 0, reasons, added, files: rows.map(r => r.file), outside, check };
}

module.exports = { judge, parses };
