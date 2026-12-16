'use strict';
// The Plain feed's words (lib/feed-words.js): a step in a few past-tense words, never a command, a path or code; a
// helper's label; a turn's summary from Claude Code's last message, rule-based; and the small measurement line.
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../lib/feed-words.js');

// Made up at run time, so no file holds a key or a user folder: a key-shaped word and paths under a made-up name.
const KEY = ['s' + 'k', 'ant', 'abcdefghijklmnopqrstuvwxyz0123'].join('-');
const HOME = ['', 'ho' + 'me', 'pat'].join('/'), DRIVE_HOME = ['C:', 'Us' + 'ers', 'pat'];

test('fewWords keeps at most six words and marks a cut', () => {
  assert.equal(W.fewWords('Ran the tests'), 'Ran the tests');
  assert.equal(W.fewWords('Ran the full test suite for the backend'), 'Ran the full test suite for…');
  assert.equal(W.fewWords('  one   two  ', 6), 'one two');
  assert.equal(W.fewWords(''), '');
  assert.equal(W.fewWords(null), '');
});

test('pastTense turns the first verb of a description into the past, and leaves other words alone', () => {
  const cases = [
    ['Run the tests', 'Ran the tests'], ['Running the tests', 'Ran the tests'], ['Check the build', 'Checked the build'],
    ['Install the packages', 'Installed the packages'], ['Update the README', 'Updated the README'], ['Updating the lock file', 'Updated the lock file'],
    ['Make a branch', 'Made a branch'], ['Making a branch', 'Made a branch'], ['Write the notes', 'Wrote the notes'], ['Stop the server', 'Stopped the server'],
    ['Stopping the server', 'Stopped the server'], ['Copy the icons', 'Copied the icons'], ['Copying the icons', 'Copied the icons'], ['Add a test', 'Added a test'],
    ['Adding a test', 'Added a test'], ['Get the status', 'Got the status'], ['Getting the status', 'Got the status'], ['Use the cache', 'Used the cache'],
    ['Using the cache', 'Used the cache'], ['Commit the fix', 'Committed the fix'], ['Try again', 'Tried again'], ['List the rooms', 'Listed the rooms'],
    ['Find the old estimate', 'Found the old estimate'], ['Build the app', 'Built the app'], ['Tests for the parser', 'Tests for the parser'],
    ['git status', 'Git status'], ['Verify the render', 'Verified the render'], ['Render the plain screen', 'Rendered the plain screen'],
  ];
  for (const [given, want] of cases) assert.equal(W.pastTense(given), want, given);
  assert.equal(W.pastTense(''), '');
});

test('pastTense finds the irregular past of an -ing word whose own stem ends in a double letter', () => {
  const cases = [
    ['Telling Fable 2', 'Told Fable 2'], ['Selling it', 'Sold it'], ['Sell the old van', 'Sold the old van'],
    ['Filling the form', 'Filled the form'], ['Calling the helper', 'Called the helper'], ['Spelling it out', 'Spelled it out'],
    ['Setting the flag', 'Set the flag'], ['Running the tests', 'Ran the tests'], ['Feeding the queue', 'Fed the queue'],
  ];
  for (const [given, want] of cases) assert.equal(W.pastTense(given), want, given);
  assert.equal(W.presentTense('Sold it'), 'Selling it');
  assert.equal(W.failText(W.stepOf({ tool: 'Bash', say: 'Sold the old van' }), 'fail', 1, []), 'Could not sell the old van');
});

test('fileWords names a file by its words, never its folder or a key-like name', () => {
  assert.equal(W.fileWords('C:/work/shop/src/estimate-table.js'), 'estimate table');
  assert.equal(W.fileWords(HOME + '/app/plainFeed.ts'), 'plain feed');
  assert.equal(W.fileWords('D:\\work\\README.md'), 'readme');
  assert.equal(W.fileWords('C:/work/a1b2c3d4e5f6.js'), '', 'a name with digits is not words');
  assert.equal(W.fileWords('C:/work/the-very-long-name-of-one-file.js'), '', 'more than four words is not a name');
  assert.equal(W.fileWords(''), '');
  assert.equal(W.fileWords(42), '');
});

test('stepOf sorts a main-agent tool call into a kind, and leaves out what other lines show', () => {
  assert.deepEqual(W.stepOf({ tool: 'Read', say: 'Reading lib/x.js' }), { kind: 'read', key: 'read', base: '', name: '', doing: '' });
  assert.equal(W.stepOf({ tool: 'Edit', files: ['C:/w/estimate-table.js'] }).name, 'estimate table');
  assert.equal(W.stepOf({ tool: 'Write', files: ['C:/w/notes.md'] }).kind, 'write');
  assert.equal(W.stepOf({ tool: 'Grep' }).kind, 'search');
  assert.equal(W.stepOf({ tool: 'Glob' }).kind, 'search');
  assert.equal(W.stepOf({ tool: 'WebFetch' }).kind, 'web');
  assert.equal(W.stepOf({ tool: 'WebSearch' }).kind, 'websearch');
  assert.deepEqual(W.stepOf({ tool: 'Bash', say: 'Run the tests' }), { kind: 'shell', key: 'shell:Ran the tests', base: 'Ran the tests', name: '', doing: 'Running the tests', plain: 'Run the tests' });
  assert.equal(W.stepOf({ tool: 'Bash', say: 'npm test' }).base, 'Ran a command', 'a command is never shown');
  assert.equal(W.stepOf({ tool: 'PowerShell', say: 'Running a PowerShell command' }).base, 'Ran a PowerShell command');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Read ' + [...DRIVE_HOME, 'secret', 'file.txt'].join('/') }).base.includes('/'), false, 'no path');
  assert.equal(W.stepOf({ tool: 'mcp__claude-in-chrome__navigate' }).key, 'mcp:claude in chrome');
  for (const tool of ['TodoWrite', 'TaskCreate', 'TaskUpdate', 'AskUserQuestion', 'Agent', 'Task', 'Workflow', 'ToolSearch', 'Nope', '']) {
    assert.equal(W.stepOf({ tool }), null, tool);
  }
});

test('stepText says a run of the same kind once, counted, in the past; doingText says it in the present', () => {
  const read = { kind: 'read', key: 'read', base: '', name: '' };
  assert.equal(W.stepText(read, 1, []), 'Read a file');
  assert.equal(W.stepText(read, 6, []), 'Read 6 files');
  assert.equal(W.doingText(read, 1, []), 'Reading a file');
  assert.equal(W.doingText(read, 3, []), 'Reading files');
  const edit = { kind: 'edit', key: 'edit', base: '', name: 'estimate table' };
  assert.equal(W.stepText(edit, 1, ['estimate table']), 'Edited the estimate table');
  assert.equal(W.stepText(edit, 3, ['estimate table', 'estimate table', 'estimate table']), 'Edited the estimate table');
  assert.equal(W.stepText(edit, 2, ['estimate table', 'summary row']), 'Edited 2 files');
  assert.equal(W.stepText(edit, 1, ['']), 'Edited a file');
  assert.equal(W.doingText(edit, 1, ['estimate table']), 'Editing the estimate table');
  assert.equal(W.stepText({ kind: 'write', name: '' }, 2, ['a', 'b']), 'Wrote 2 files');
  assert.equal(W.stepText({ kind: 'search' }, 1, []), 'Searched the files');
  assert.equal(W.stepText({ kind: 'search' }, 4, []), 'Searched the files 4 times');
  assert.equal(W.stepText({ kind: 'web' }, 2, []), 'Read 2 web pages');
  assert.equal(W.stepText({ kind: 'websearch' }, 1, []), 'Searched the web');
  assert.equal(W.stepText({ kind: 'shell', base: 'Ran the tests' }, 2, []), 'Ran the tests 2 times');
  assert.equal(W.doingText({ kind: 'shell', base: 'Ran the tests', doing: 'Run the tests' }, 1, []), 'Run the tests');
  assert.equal(W.stepText({ kind: 'mcp', base: 'claude in chrome' }, 1, []), 'Used claude in chrome');
  assert.equal(W.stepText({ kind: 'skill' }, 1, []), 'Used a skill');
  for (const k of ['read', 'edit', 'write', 'search', 'web', 'websearch', 'shell', 'mcp', 'skill']) {
    assert.ok(W.stepText({ kind: k, base: 'Ran the tests', name: '' }, 9, []).split(' ').length <= 7, k);
  }
});

test('labelOf keeps a helper\'s own words and drops the generic ones', () => {
  assert.equal(W.labelOf('Asking a helper: Review the diff'), 'Review the diff');
  assert.equal(W.labelOf('Running a workflow'), '');
  assert.equal(W.labelOf('Running a workflow: Restomo update'), 'Restomo update', 'a workflow is labelled by its name');
  assert.equal(W.labelOf('Asking a helper'), '');
  assert.equal(W.labelOf('Review every room estimate and the tax table and the totals'), 'Review every room estimate and the…');
  assert.equal(W.labelOf('npm run build'), '', 'a command is no label');
  assert.equal(W.labelOf(undefined), '');
});

test('summarize keeps one or two plain sentences of the last message, without code, markdown, paths or lists', () => {
  const reply = [
    'I moved **overhead and profit** above tax in the summary and wired the room quantities into the estimate lines. The tests pass.',
    '',
    '```js',
    'const x = 1;',
    '```',
    '',
    '**Did**',
    '- Edited `lib/estimate.js`',
    '- Ran the tests',
  ].join('\n');
  assert.equal(W.summarize(reply), 'I moved overhead and profit above tax in the summary and wired the room quantities into the estimate lines. The tests pass.');
  assert.equal(W.summarize('Fixed the bug in ' + [...DRIVE_HOME, 'work', 'app', 'server.js'].join('\\') + ' and pushed it.'), 'Fixed the bug in server and pushed it.', 'a path is its file\'s words');
  assert.equal(W.summarize('Edited `src/estimate-table.js` for the tax.'), 'Edited estimate table for the tax.');
  assert.equal(W.summarize('See [the docs](https://example.com/docs) for more. Done.'), 'See the docs for more. Done.');
  assert.equal(W.summarize('# Heading\n\n1. First\n2. Second\n\n| a | b |\n|---|---|'), '');
  assert.equal(W.summarize('Ran `npm test` and it passed. All green now.'), 'All green now.', 'a sentence that held code goes whole');
  assert.equal(W.summarize('Wow! It works — finally.'), 'Wow. It works, finally.');
  const long = 'This is a very long first sentence that goes on and on with many words about the estimate table and the room quantities and the tax and the summary row and more.';
  const cut = W.summarize(long);
  assert.ok(cut.split(' ').length <= 25 && cut.endsWith('…'), cut);
  assert.equal(W.summarize('Short one. Second short one. Third one is left out.'), 'Short one. Second short one.');
  assert.equal(W.summarize('The key is ' + KEY + '. Then I stopped.'), 'Then I stopped.', 'a sentence with a key goes');
  assert.equal(W.summarize(''), '');
  assert.equal(W.summarize(null), '');
});

test('summarize keeps money, percentages, versions and web addresses whole', () => {
  assert.equal(W.summarize('The estimate total is now $12,450.75 and tax is 10.25 percent.'), 'The estimate total is now $12,450.75 and tax is 10.25 percent.');
  assert.equal(W.summarize('Coverage went from 78.5% to 91.3%.'), 'Coverage went from 78.5% to 91.3%.');
  assert.equal(W.summarize('I upgraded Node to 22.12 and Electron to 33.2.1.'), 'I upgraded Node to 22.12 and Electron to 33.2.1.');
  assert.equal(W.summarize('I tagged v1.4.2 for the release.'), 'I tagged v1.4.2 for the release.');
  assert.equal(W.summarize('Live at withkarl.com'), 'Live at withkarl.com.');
  assert.equal(W.summarize('The README.md and server.js are updated.'), 'The readme and server are updated.', 'a file is still its words');
  assert.equal(W.plainWords('Wait 2.5 seconds for the server'), 'Wait 2.5 seconds for the server');
});

test('summarize reads the report shape: each line its own sentence, headings and lead-ins left out', () => {
  const report = ['Live at app.restomo.com', '', 'Shipped', '- Questions-per-reply toggle in the interview header', '',
    'Verified: 212 tests passed, 7 renders looked at', '', 'Worth knowing', '- Brady needs to approve the copy'].join('\n');
  assert.equal(W.summarize(report), 'Live at app.restomo.com. Verified: 212 tests passed, 7 renders looked at.');
  const blocked = 'Blocked: the AWS profile restomo has expired credentials\n\nI need you to run aws sso login --profile restomo.';
  assert.equal(W.summarize(blocked), 'Blocked: the AWS profile restomo has expired credentials.', 'the line with a command goes alone');
  assert.equal(W.summarize('Here is what I changed:\n\n1. One\n2. Two\n\nEverything passes.'), 'Everything passes.');
  assert.equal(W.summarize('I can scroll the history e.g. the last 300 items.'), 'I can scroll the history, for example the last 300 items.');
  assert.equal(W.summarize('I moved the tax\nrow above the summary.'), 'I moved the tax row above the summary.', 'a wrapped sentence stays one');
  assert.equal(W.summarize('Summary\n\nThe build is live.'), 'The build is live.');
});

test('summarize takes out whole code blocks, however long, and keeps the prose after them', () => {
  const yaml = 'Here is the new config.\n\n```yaml\nname: restomo\nregion: us east\nowner: pat\n```\n\nIt deploys on push.';
  assert.equal(W.summarize(yaml), 'Here is the new config. It deploys on push.');
  const env = 'Add this to your env file.\n\n```\nBUCKET=restomo-prod-photos\nREGION=us-east-2\n```\n\nThen restart.';
  assert.equal(W.summarize(env), 'Add this to your env file. Then restart.');
  const js = 'I updated the handler.\n\n```js\nfunction totals(rows) {\n  return rows.reduce(...)\n}\n```\n\nThe estimate now sums in cents.';
  assert.equal(W.summarize(js), 'I updated the handler. The estimate now sums in cents.');
  assert.equal(W.summarize('Output below.\n\n~~~\n212 passing\n0 failing\n~~~\n\nAll green.'), 'Output below. All green.');
  assert.equal(W.summarize('Look at this.\n\n```\ncode that\nnever closes'), 'Look at this.');
  assert.equal(W.summarize('Done with the estimate table.\n\n---\n\nEverything is green.'), 'Done with the estimate table. Everything is green.');
  assert.equal(W.summarize('**Summary**\n\nThe build is live.\n\n***\n\n**Next**: wire the phone.'), 'The build is live. Next: wire the phone.');
});

test('summarize stays fast on long unbroken runs and never shows them', () => {
  const runs = ['word-'.repeat(4000), '-'.repeat(20000), 'a.'.repeat(10000), 'snake_case_'.repeat(2000), '['.repeat(50000), '`'.repeat(20000)];
  for (const run of runs) {
    const started = process.hrtime.bigint();
    const said = W.summarize(`Done. ${run} The end.`);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(ms < 1500, `${run.slice(0, 12)} took ${ms} ms`);
    assert.ok(!said.includes(run.slice(0, 40)), said.slice(0, 80));
    assert.ok(said.startsWith('Done.'), said.slice(0, 80));
  }
  const long = 'This is one plain sentence about the estimate. '.repeat(3000);
  const t0 = process.hrtime.bigint();
  assert.equal(W.summarize(long), 'This is one plain sentence about the estimate. This is one plain sentence about the estimate.');
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 1500);
});

test('web addresses become their host, and patterns or query strings never show', () => {
  assert.equal(W.summarize('Deployed to www.restomo.com/app?key=supersecretvalue1234 and it works.'), 'Deployed to www.restomo.com and it works.');
  assert.equal(W.summarize('See https://app.restomo.com/jobs/12 for the new page.'), 'See app.restomo.com for the new page.');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Fetch https://api.example.com/v1/rooms?key=abc123secretvalue' }).base, 'Fetched api.example.com');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Check status at www.example.com/admin?session=zzzzzzzzzzzz' }).base, 'Checked status at www.example.com');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Search for TODO|FIXME in src' }).base, 'Ran a command', 'a pattern is never shown');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'List *.log files in the logs folder' }).base, 'Ran a command', 'a glob is never shown');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Open the page at rooms?page=2' }).base, 'Ran a command', 'a query string is never shown');
});

test('a shell step reads in the past when done and in the present while it runs', () => {
  const grep = W.stepOf({ tool: 'Bash', say: 'Grep for TODO in src' });
  assert.deepEqual([grep.base, grep.doing], ['Grepped for TODO in src', 'Grepping for TODO in src']);
  const run = W.stepOf({ tool: 'Bash', say: 'Run the test suite' });
  assert.deepEqual([run.base, run.doing, run.plain], ['Ran the test suite', 'Running the test suite', 'Run the test suite']);
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Type-check the project' }).base, 'Type-checked the project');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Discard all local changes and match remote main' }).base, 'Discarded all local changes and match…');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Make a branch' }).doing, 'Making a branch');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Stop the server' }).doing, 'Stopping the server');
  assert.equal(W.stepOf({ tool: 'Bash', say: 'Running the tests' }).doing, 'Running the tests');
});

test('failText says a step that failed, was not allowed or was stopped, never as if it worked', () => {
  const deploy = W.stepOf({ tool: 'Bash', say: 'Deploy to prod' });
  assert.equal(W.failText(deploy, 'fail', 1, []), 'Could not deploy to prod');
  assert.equal(W.failText(deploy, 'denied', 1, []), 'Not allowed to deploy to prod');
  assert.equal(W.failText(deploy, 'intr', 1, []), 'Stopped deploying to prod');
  const read = W.stepOf({ tool: 'Read' });
  assert.equal(W.failText(read, 'fail', 1, []), 'Could not read a file');
  assert.equal(W.failText(read, 'intr', 3, []), 'Stopped reading files');
  const edit = W.stepOf({ tool: 'Edit', files: ['C:/w/estimate-table.js'] });
  assert.equal(W.failText(edit, 'denied', 1, ['estimate table']), 'Not allowed to edit the estimate table');
  assert.equal(W.failText(W.stepOf({ tool: 'Bash', say: 'npm test' }), 'fail', 1, []), 'Could not run a command');
  assert.equal(W.failText(W.stepOf({ tool: 'Bash', say: 'Discard the AWS changes' }), 'fail', 1, []), 'Could not discard the AWS changes');
  assert.equal(W.failText(W.stepOf({ tool: 'Bash', say: 'AWS login check' }), 'intr', 1, []), 'Stopped: AWS login check');
  assert.equal(W.failText(W.stepOf({ tool: 'mcp__claude-in-chrome__navigate' }), 'fail', 1, []), 'Could not use claude in chrome');
  assert.equal(W.failText(null, 'fail', 1, []), '');
});

test('a step said in the past (the main orb\'s hubctl.js calls) reads in the present while it runs and after Could not', () => {
  const cases = [
    ['Told Fable 2', 'Telling Fable 2', 'Could not tell Fable 2'], ['Stopped Fable 2', 'Stopping Fable 2', 'Could not stop Fable 2'],
    ['Closed Fable 2', 'Closing Fable 2', 'Could not close Fable 2'], ['Proposed Opus', 'Proposing Opus', 'Could not propose Opus'],
    ['Wrote a note', 'Writing a note', 'Could not write a note'], ['Copied the logs', 'Copying the logs', 'Could not copy the logs'],
    ['Added Fable 2 to Needs you', 'Adding Fable 2 to Needs you', 'Could not add Fable 2 to Needs you'],
    ['Type-checked the project', 'Type-checking the project', 'Could not type-check the project'],
  ];
  for (const [said, doing, failed] of cases) {
    const step = W.stepOf({ tool: 'Bash', say: said });
    assert.deepEqual([step.base, step.doing, W.failText(step, 'fail', 1, [])], [said, doing, failed], said);
  }
  const kept = [['Need the logs', 'Need the logs'], ['Detailed log of the tests', 'Detailed log of the tests'], ['Speed check', 'Speed check'],
    ['Seed the database', 'Seeding the database'], ['Read the notes', 'Reading the notes']];
  for (const [said, doing] of kept) assert.equal(W.presentTense(said), doing, `${said} is not a past to undo`);
});

test('metaOf says the time and tokens a turn took, in measurement words', () => {
  assert.equal(W.metaOf(42000, 18400), '42 s · 18.4k tokens');
  assert.equal(W.metaOf(4 * 60000 + 10000, 0), '4 min');
  assert.equal(W.metaOf(0, 950), '950 tokens');
  assert.equal(W.metaOf(0, 2500000), '2.5M tokens');
  assert.equal(W.metaOf(-1, -5), '');
  assert.equal(W.metaOf(undefined, undefined), '');
});
