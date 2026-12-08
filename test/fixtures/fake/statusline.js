'use strict';
// Test status line: prints one line built from the payload and saves the payload to FAKE_HOOK_LOG.
const fs = require('fs');
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  let p = {};
  try { p = JSON.parse(raw); } catch { }
  if (process.env.FAKE_HOOK_LOG) fs.appendFileSync(process.env.FAKE_HOOK_LOG, JSON.stringify({ event: 'statusline', input: p }) + '\n');
  const model = (p.model && p.model.display_name) || 'unknown model';
  const tokens = p.context_window ? p.context_window.total_input_tokens + p.context_window.total_output_tokens : 0;
  process.stdout.write(`${model} | ${tokens} tokens\n`);
});
