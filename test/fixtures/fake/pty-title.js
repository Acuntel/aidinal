'use strict';
// Used by test/fake-claude.test.js: runs one program in a real terminal (node-pty, a ConPTY console on Windows, never
// shown) and prints as JSON everything the terminal sent. Each step waits until the terminal's words (escape sequences
// left out) hold its after text, then types its line. It runs in its own process because node-pty keeps a console
// worker open after the program ends on Windows.
// stdin: {"file", "args", "cwd", "env", "steps": [{"after", "type"}]}   stdout: {"code", "error", "text"}
const pty = require('node-pty');

const EXIT_WAIT_MS = 45000;
const GRID = Object.freeze({ cols: 100, rows: 30 });
const ESCAPES = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]/g;

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
  const spec = JSON.parse(input);
  const steps = Array.isArray(spec.steps) ? spec.steps : [];
  let text = '', next = 0, from = 0;
  const done = (code, error) => {
    process.stdout.write(JSON.stringify({ code, error: error || '', text }));
    process.exit(0);
  };
  try {
    const term = pty.spawn(spec.file, spec.args, { name: 'xterm-256color', ...GRID, cwd: spec.cwd, env: spec.env });
    const timer = setTimeout(() => done(-1, 'The program did not finish in time.'), EXIT_WAIT_MS);
    term.onData(d => {
      text += d;
      // A step's after text counts only once it shows after the previous step's line went in.
      while (next < steps.length) {
        const words = text.slice(from).replace(ESCAPES, '');
        if (!words.includes(steps[next].after)) break;
        from = text.length;
        term.write(steps[next].type);
        next += 1;
      }
    });
    term.onExit(e => { clearTimeout(timer); done(e.exitCode); });
  } catch (e) {
    done(-1, e.message);
  }
});
