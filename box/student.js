// The student: a local model doing one ticket inside its own copy of the repo.
// It can read any file there and search, but it can only write the files the ticket names. It has no shell,
// no network and no sign-in. "Cannot do this" is an honest result.
'use strict';
const fs = require('fs');
const path = require('path');
const { cfg, git, slash, clip, LIMITS } = require('./lib');

const TOOLS = [
  ['read_file', 'Read a file in the repository. Returns numbered lines.', { path: { type: 'string' }, from_line: { type: 'integer', description: 'First line to return. Default 1.' } }, ['path']],
  ['search', 'Search the repository for text (a fixed string). Returns matching lines with file and line number.', { text: { type: 'string' } }, ['text']],
  ['edit_file', 'Replace one exact piece of text in a ticket file. old_text must appear exactly once in the file.', { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, ['path', 'old_text', 'new_text']],
  ['write_file', 'Replace the whole content of a ticket file. Use edit_file for small changes.', { path: { type: 'string' }, content: { type: 'string' } }, ['path', 'content']],
  ['finish', 'Say the job is done.', { summary: { type: 'string', description: 'One sentence: what you changed.' } }, ['summary']],
  ['cannot_do', 'Say honestly that you cannot do this job, and why.', { reason: { type: 'string' } }, ['reason']]
].map(([name, description, properties, required]) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } }));

const RULES = `You are a careful programmer doing one small job in a code repository.
Rules that never bend:
- You may only change these files: {FILES}. Every other file is read-only.
- Add at most ${LIMITS.added} lines in total. Make the smallest change that does the job.
- Never create or edit a test file.
- Keep the code's existing style, names and formatting. Do not reformat lines you are not changing.
- If you cannot do the job properly within these rules, call cannot_do and say why. That is an honest and acceptable result.
Work in steps: read what you need, make the edits with edit_file, then call finish. Do not explain your plan at length.`;

function inside(dir, p) { const full = path.resolve(dir, String(p || '')); return full === dir || full.startsWith(dir + path.sep) ? full : null; }
const numbered = (text, from = 1, max = 400) => { const lines = text.split(/\r?\n/), a = Math.max(1, from) - 1; return lines.slice(a, a + max).map((l, i) => (a + i + 1) + '\t' + l).join('\n') + (lines.length > a + max ? '\n… ' + (lines.length - a - max) + ' more lines; call again with from_line ' + (a + max + 1) : ''); };

function runTool(dir, allowed, name, a) {
  a = a || {};
  if (name === 'read_file') { const f = inside(dir, a.path); if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return 'No such file: ' + a.path; return numbered(fs.readFileSync(f, 'utf8'), a.from_line); }
  if (name === 'search') { if (!a.text) return 'Give the text to search for.'; try { const out = git(dir, ['grep', '-n', '-I', '-F', '--', String(a.text)], { stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean); return out.slice(0, 40).map(l => clip(l, 220)).join('\n') + (out.length > 40 ? '\n… ' + (out.length - 40) + ' more matches' : ''); } catch { return 'No matches.'; } }
  if (name === 'edit_file' || name === 'write_file') {
    const rel = slash(a.path || ''); if (!allowed.has(rel)) return 'Refused: ' + rel + ' is not one of the ticket files (' + [...allowed].join(', ') + ').';
    const f = inside(dir, rel); if (!f) return 'Refused: bad path.';
    if (name === 'write_file') { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(a.content ?? '')); return 'Wrote ' + rel + '.'; }
    if (!fs.existsSync(f)) return 'No such file: ' + rel + '. Use write_file to create it.';
    const text = fs.readFileSync(f, 'utf8'), old = String(a.old_text ?? ''); if (!old) return 'old_text is empty.';
    const eol = text.includes('\r\n') ? '\r\n' : '\n', fix = s => String(s).replace(/\r?\n/g, eol);    // the model writes \n; the file may use \r\n
    const count = text.split(fix(old)).length - 1;
    if (count !== 1) return count ? 'old_text appears ' + count + ' times in ' + rel + '. Include more of the surrounding lines so it appears once.' : 'old_text was not found in ' + rel + '. Read the file again and copy the text exactly.';
    fs.writeFileSync(f, text.replace(fix(old), () => fix(a.new_text ?? ''))); return 'Edited ' + rel + '.';
  }
  return 'Unknown tool: ' + name;
}

async function chat(model, messages, deadline) {
  const res = await fetch(cfg.ollama + '/api/chat', { method: 'POST', signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())),
    body: JSON.stringify({ model, messages, tools: TOOLS, stream: false, think: false, keep_alive: '30m', options: { num_ctx: 32768, temperature: 0.2 } }) });
  if (!res.ok) throw new Error('The model server answered ' + res.status + ': ' + clip(await res.text(), 200));
  return res.json();
}

// Runs the student on a ticket. `note` is the judge's words from a failed first try, if there was one.
async function student({ ticket, dir, model, deadline, note, log = () => { } }) {
  const allowed = new Set(ticket.files.map(slash));
  const files = ticket.files.map(f => { const full = path.join(dir, f); return fs.existsSync(full) ? '--- ' + f + ' ---\n' + numbered(fs.readFileSync(full, 'utf8'), 1, 600) : '--- ' + f + ' --- (does not exist yet)'; }).join('\n\n');
  const messages = [
    { role: 'system', content: RULES.replace('{FILES}', ticket.files.join(', ')) },
    { role: 'user', content: 'The job:\n' + ticket.job + (ticket.check ? '\n\nIt is done when this passes: ' + ticket.check : '') + '\n\nThe ticket files as they are now (line numbers are not part of the files):\n\n' + files }
  ];
  if (note) messages.push({ role: 'user', content: 'Your first attempt was checked by a script and failed:\n' + note + '\n\nThe files still hold your first attempt. Fix it, or call cannot_do.' });
  const out = { outcome: 'timeout', summary: '', steps: 0, tokens: 0, model };
  try {
    for (let step = 0; step < 30 && Date.now() < deadline; step++) {
      const r = await chat(model, messages, deadline); out.steps++; out.tokens += (r.eval_count || 0);
      const msg = r.message || {}; messages.push(msg);
      const calls = msg.tool_calls || [];
      if (!calls.length) { messages.push({ role: 'user', content: 'Use the tools. Call edit_file to change a ticket file, then finish. Or call cannot_do.' }); continue; }
      for (const c of calls) {
        const name = c.function && c.function.name, args = c.function && c.function.arguments;
        log(name + ' ' + clip(JSON.stringify(args && (args.path || args.text || args.summary || args.reason) || ''), 90));
        if (name === 'finish') { out.outcome = 'finished'; out.summary = clip(args && args.summary, 300); return out; }
        if (name === 'cannot_do') { out.outcome = 'cannot'; out.summary = clip(args && args.reason, 300); return out; }
        messages.push({ role: 'tool', tool_name: name, content: clip(runTool(dir, allowed, name, args), 24000) });
      }
    }
  } catch (e) { out.outcome = /abort|timeout/i.test(e.name + e.message) ? 'timeout' : 'error'; out.summary = clip(e.message, 300); }
  return out;
}

module.exports = { student, runTool };
