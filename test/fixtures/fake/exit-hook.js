'use strict';
// Test hook: reads stdin, writes the second argument to stderr, then exits with the code given as the first argument.
const code = Number(process.argv[2] || 0);
const say = process.argv[3] || '';
process.stdin.resume();
process.stdin.on('end', () => {
  if (say) process.stderr.write(say);
  process.exitCode = code;
});
