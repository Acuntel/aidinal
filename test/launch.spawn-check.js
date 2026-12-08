'use strict';
// Used by launch.test.js: runs one program through the real node-pty and prints what it wrote, then exits.
// It runs in its own process because node-pty keeps a console worker open after the program ends on Windows.
const pty = require('node-pty');

const EXIT_WAIT_MS = 45000;

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
  const spec = JSON.parse(input);
  let text = '';
  const done = (code, error) => {
    process.stdout.write(JSON.stringify({ code, error: error || '', text }));
    process.exit(0);
  };
  try {
    const term = pty.spawn(spec.file, spec.args, { name: 'xterm-256color', cols: 80, rows: 10, cwd: spec.cwd, env: spec.env });
    const timer = setTimeout(() => done(-1, 'The program did not finish in time.'), EXIT_WAIT_MS);
    term.onData(d => { text += d; });
    term.onExit(e => { clearTimeout(timer); done(e.exitCode); });
  } catch (e) {
    done(-1, e.message);
  }
});
