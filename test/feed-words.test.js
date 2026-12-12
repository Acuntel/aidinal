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
  assert.deepEqual(W.stepOf({ tool: 'Bash', say: 'Run the tests' }), { kind: 'shell', key: 'shell:Ran the tests', base: 'Ran the tests', name: '', doing: 'Run the tests' });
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

test('metaOf says the time and tokens a turn took, in measurement words', () => {
  assert.equal(W.metaOf(42000, 18400), '42 s · 18.4k tokens');
  assert.equal(W.metaOf(4 * 60000 + 10000, 0), '4 min');
  assert.equal(W.metaOf(0, 950), '950 tokens');
  assert.equal(W.metaOf(0, 2500000), '2.5M tokens');
  assert.equal(W.metaOf(-1, -5), '');
  assert.equal(W.metaOf(undefined, undefined), '');
});
