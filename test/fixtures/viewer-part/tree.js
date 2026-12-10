'use strict';
// A stand-in for an orb's Claude Code with a process of its own that would outlive it: it starts a child in its own
// process group, writes both process ids to the file it is given, and waits to be ended. Used only by
// test/viewer-part.test.js, which ends both itself when a test does not.
const { spawn } = require('child_process');
const fs = require('fs');

const out = process.argv[2];
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore', windowsHide: true });
child.unref();
fs.writeFileSync(out, JSON.stringify({ root: process.pid, child: child.pid }));
setInterval(() => {}, 1000);
