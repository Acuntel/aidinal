'use strict';
// Test hook: waits the given milliseconds, then writes a line to FAKE_HOOK_LOG and exits 0.
// A hook that was stopped by its timeout never writes that line.
const fs = require('fs');
const ms = Number(process.argv[2] || 3000);
process.stdin.resume();
process.stdin.on('end', () => {
  setTimeout(() => {
    if (process.env.FAKE_HOOK_LOG) fs.appendFileSync(process.env.FAKE_HOOK_LOG, JSON.stringify({ event: 'slow-hook-finished' }) + '\n');
  }, ms);
});
