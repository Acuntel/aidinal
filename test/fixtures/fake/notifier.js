'use strict';
// Stand-in for a person's own notifier hook (such as claude-notify.mjs). It only writes the event name to the file
// named by FAKE_NOTIFY_LOG, so a test can prove whether it ran. It never shows anything.
const fs = require('fs');
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  let event = 'unknown';
  try { event = JSON.parse(raw).hook_event_name || event; } catch { }
  if (process.env.FAKE_NOTIFY_LOG) fs.appendFileSync(process.env.FAKE_NOTIFY_LOG, event + '\n');
});
