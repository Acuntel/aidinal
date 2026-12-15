'use strict';
// The main orb's page (hub.html) when it drives the screen, read as text: the page's Approve wakes a moment after a
// line first shows or the window comes to the front, and the driving bar with Stop shows from the state. Moved from
// test/main-orb-screen.test.js unchanged, so the page and the shell are tested apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ---------- the page ----------
const PAGE = fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8');
function pageFunction(name) {
  const start = PAGE.indexOf(`\nfunction ${name}(`);
  assert.ok(start >= 0, `hub.html has function ${name}`);
  let depth = 0;
  for (let i = PAGE.indexOf('{', start); i < PAGE.length; i++) {
    if (PAGE[i] === '{') depth += 1;
    else if (PAGE[i] === '}' && (depth -= 1) === 0) return PAGE.slice(start + 1, i + 1);
  }
  throw new Error(`function ${name} in hub.html never closes`);
}

test('the page\'s Approve sleeps 700 ms after its line first shows and after the window comes to the front, and only Approve', () => {
  const wake = /^const WAKE_MS = (\d+);$/m.exec(PAGE);
  assert.ok(wake, 'hub.html names its wake');
  assert.equal(Number(wake[1]), 700, 'as the phone and the guard\'s window');
  const sandbox = {};
  vm.runInNewContext(`${wake[0]}\n${pageFunction('approveAsleep')}\nthis.approveAsleep = approveAsleep;`, sandbox);
  const line = { id: 'l1', kind: 'approval' };
  const seen = new Map([['l1', 10000]]);
  assert.equal(sandbox.approveAsleep(line, 10300, seen, 0), true, 'just shown');
  assert.equal(sandbox.approveAsleep(line, 10800, seen, 0), false, 'awake after 700 ms');
  assert.equal(sandbox.approveAsleep(line, 20100, seen, 20000), true, 'the window just came to the front');
  assert.equal(sandbox.approveAsleep({ id: 'q', kind: 'question' }, 10300, new Map([['q', 10000]]), 0), false, 'only an Approve line');
  assert.match(PAGE, /asleep && b\.id === 'approve' \? ' disabled' : ''/, 'only its Approve button sleeps');
  assert.match(PAGE, /window\.addEventListener\('focus'/, 'coming to the front puts it to sleep again');
});

test('the page shows the driving bar from the state, and its Stop calls hub.stop', () => {
  assert.match(PAGE, /<div class="live" id="live" role="status" hidden>[^]*?<button class="stop" id="stop" type="button"/);
  assert.match(PAGE, /function renderLive\(\) \{ \$\('#live'\)\.hidden = !H\.driving; \}/);
  assert.match(PAGE, /call\('hub\.stop'\)/);
});
