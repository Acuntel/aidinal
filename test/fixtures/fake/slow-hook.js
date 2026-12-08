'use strict';
// Test hook: waits the given milliseconds, then writes a line to FAKE_HOOK_LOG and exits with the code given as the
// second argument (0 when none). A hook that was stopped by its timeout never writes that line.
const fs = require('fs');
const ms = Number(process.argv[2] || 3000);
const code = Number(process.argv[3] || 0);
process.stdin.resume();
process.stdin.on('end', () => {
  setTimeout(() => {
    if (process.env.FAKE_HOOK_LOG) fs.appendFileSync(process.env.FAKE_HOOK_LOG, JSON.stringify({ event: 'slow-hook-finished' }) + '\n');
    process.exitCode = code;
  }, ms);
});
