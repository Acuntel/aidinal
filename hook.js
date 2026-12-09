// Claude Code runs this from its hooks inside an Aidinal orb, with a step word (pre, post, fail, prompt, stop, session,
// prewrite and the rest). lib/hook-run.js does the work: one event line per step, the orb's own files, the prewrite gate
// and today's team board. Outside Aidinal (no AIDINAL_ORB_DIR) a step writes nothing.
'use strict';
const { performance } = require('perf_hooks');
const { main } = require('./lib/hook-run.js');

// When this process began, before it loaded anything or read its input: a check's pass is dated no later than this.
main(process.argv[2], process.env, process.stdin, process.stdout, process.stderr, process.argv.slice(3), performance.timeOrigin)
  .then(code => { process.exitCode = code; })
  .catch(e => {
    process.stderr.write(`The Aidinal hook stopped with an error: ${e && e.message ? e.message : e}\n`);
    process.exitCode = process.argv[2] === 'prewrite' ? 2 : 0;
  });
