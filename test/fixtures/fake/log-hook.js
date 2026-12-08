'use strict';
// Test hook: appends what it was given on stdin to the file named by FAKE_HOOK_LOG, one JSON line per call.
// At Stop it also copies the task notes it has not logged yet from the transcript, so one file shows hooks and
// notes in the order they happened. The first argument is a tag (exec or shell) that proves which form ran.
const fs = require('fs');

const LOG = process.env.FAKE_HOOK_LOG;
const tag = process.argv[2] || '';

function notesIn(transcript) {
  let text = '';
  try { text = fs.readFileSync(transcript, 'utf8'); } catch { return []; }
  const notes = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let record = null;
    try { record = JSON.parse(line); } catch { continue; }
    const a = record.attachment;
    if (record.type === 'attachment' && a && a.commandMode === 'task-notification') notes.push(a.prompt);
  }
  return notes;
}

function loggedNotes() {
  try { return fs.readFileSync(LOG, 'utf8').split('\n').filter(l => l.includes('"event":"note"')).length; } catch { return 0; }
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  if (!LOG) return;
  let input = null;
  try { input = JSON.parse(raw); } catch { input = { unreadable: raw.slice(0, 200) }; }
  const lines = [JSON.stringify({ tag, event: input.hook_event_name || '', input })];
  if (input.hook_event_name === 'Stop') {
    for (const note of notesIn(input.transcript_path).slice(loggedNotes())) lines.push(JSON.stringify({ tag, event: 'note', note }));
  }
  fs.appendFileSync(LOG, lines.join('\n') + '\n');
});
