// Claude Code runs this from its hooks inside an Aidinal orb, with a step word (pre, precheck, post, fail, prompt, stop,
// session, prewrite and the rest). lib/hook-run.js does the work: one event line per step, the orb's own files, the
// check snapshot, and the prompt and prewrite gates. Outside Aidinal (no AIDINAL_ORB_DIR) a step writes nothing. Every
// file of the app this loads is lib/hook-*.js or listed in test/hook-run.test.js, so the guard can protect each one.
'use strict';
const { main } = require('./lib/hook-run.js');

main(process.argv[2], process.env, process.stdin, process.stdout, process.stderr, process.argv.slice(3))
  .then(code => { process.exitCode = code; })
  .catch(e => {
    process.stderr.write(`The Aidinal hook stopped with an error: ${e && e.message ? e.message : e}\n`);
    process.exitCode = process.argv[2] === 'prewrite' ? 2 : 0;
  });
