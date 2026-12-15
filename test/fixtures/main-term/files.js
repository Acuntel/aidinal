'use strict';
// The main orb's folder for test/main-term.test.js and test/main-watch.test.js: a temp folder removed after the tests,
// and writers for what its hooks, its status line and Claude Code put there (session.json, events.jsonl, meter.json,
// the session transcript). Nothing here starts a program or touches a real user folder.
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

/** A new temp folder, removed when the tests end. */
function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-mo2-${label}-`));
  temps.push(dir);
  return dir;
}

/** The main orb's folder inside a new temp folder; made is false to leave it for the code to make. */
function orbDir(label, made = true) {
  const dir = path.join(tempDir(label), 'main-orb');
  if (made) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Made-up session ids, in the range the repo's secret scan knows as made up.
const SESSION = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';

/** session.json as the SessionStart hook writes it. */
function session(dir, at, { id = SESSION, source = 'startup' } = {}) {
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ v: 1, session: id, source, at }) + '\n');
}

/** Hook lines appended to events.jsonl, as hook.js appends them. */
function lines(dir, ...events) {
  for (const ev of events) fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify(ev) + '\n');
}
const readLines = dir => fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));

/** meter.json as lib/statusline.js writes it. */
function meter(dir, at, { tokens = 1200, limits = null } = {}) {
  fs.writeFileSync(path.join(dir, 'meter.json'), JSON.stringify({ v: 1, at, model: 'Fable', modelId: 'claude-fable-5-2', tokens: { in: tokens - 200, out: 200 }, costUsd: 0.25, limits }) + '\n');
}

const iso = at => new Date(at).toISOString();

/** A session transcript beside the folder, and writers for the records Claude Code puts in it. */
function transcript(dir, name = SESSION) {
  const tp = path.join(path.dirname(dir), 'projects', `${name}.jsonl`);
  fs.mkdirSync(path.dirname(tp), { recursive: true });
  const add = record => fs.appendFileSync(tp, JSON.stringify(record) + '\n');
  return {
    tp,
    add,
    prompt: (text, at, extra = {}) => add({ type: 'user', isSidechain: false, message: { role: 'user', content: text }, timestamp: iso(at), ...extra }),
    reply: (text, at, extra = {}) => add({ type: 'assistant', isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text }] }, timestamp: iso(at), ...extra }),
    toolResult: at => add({ type: 'user', isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }, timestamp: iso(at) }),
    note: ({ taskId, toolUseId = '', status = 'completed', at }) => add({
      type: 'attachment',
      attachment: {
        type: 'queued_command', commandMode: 'task-notification', timestamp: iso(at),
        prompt: `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<status>${status}</status>\n<summary>Task ${taskId} ${status}</summary>\n</task-notification>`,
      },
    }),
  };
}

module.exports = { tempDir, orbDir, session, lines, readLines, meter, transcript, SESSION, OTHER };
