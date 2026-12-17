'use strict';
// web/phone-context.js with both layers of context (CTX decision 6), through the real chain a paired device gets:
// lib/context-files.js gather, then lib/remote-settings.js contextList, then the phone's html. This computer, your own
// file and what you know about Restomo show under Only you; Sam's know-how carries "Added by Sam" and his dot; a file
// kept on this computer says so; a file left out is tagged so. Read only: no button to add, paste, remove or open a
// folder, no field to type in, and no full path.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../lib/context-files');
const R = require('../lib/remote-settings');
const phone = require('../web/phone-context');

const KEY = `s${'k'}-${'Qr7x'.repeat(8)}`;

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function listed(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-phone-layers-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), data = path.join(home, 'AppData', 'Roaming', 'aidinal');
  write(path.join(data, 'context', 'personal', 'habits.md'), '# Habits\nSmall pieces.');
  write(path.join(data, 'generated', 'digest-restomo.md'), '#### Restomo\n- Know-how.');
  const main = path.join(data, 'workspaces', 'restomo', 'main');
  write(path.join(main, 'workspace.json'), JSON.stringify({ v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }] }));
  write(path.join(main, 'people', 'sam', 'workspace-context', 'restomo-know-how.md'), '# Restomo know-how\nLand with the land script.');
  write(path.join(main, 'people', 'sam', 'workspace-context', 'keys.md'), `# Keys\npassword: ${KEY}`);
  write(path.join(data, 'context', 'pending', 'shop', 'pricing.md'), '# Pricing\nTiers.');
  const facts = { home, claudeDir: '', workdir: '', ceiling: root, dataDir: data, orbs: [], spaces: [{ id: 'restomo' }, { id: 'shop' }], generated: {},
    me: { id: 'sam', name: 'Sam', color: '#8ccbff' }, adds: { personal: true, spaces: true } };
  return R.contextList(F.gather(facts), { home });
}

test('a paired device shows both layers read only: the new rows, Added by with the dot, the note and Left out, and nothing to change them', t => {
  const answer = listed(t);
  assert.ok(answer.groups.every(g => g.adds === undefined), 'the remote answer carries no buttons');
  assert.ok(answer.groups.flatMap(g => g.items).every(i => i.own === undefined), 'nor what may be removed');
  const html = phone.html(answer, { rm: {} });
  for (const words of ['This computer', 'Habits', 'What you know about Restomo', 'Restomo know-how', 'Pricing', 'Only on this computer until Shop&#39;s private repo is connected.']) {
    assert.ok(html.includes(words), words);
  }
  assert.match(html, /<span class="rc-label"><i class="rc-who" style="--who:#8ccbff" aria-hidden="true"><\/i>Restomo know-how<span class="rc-tag">Added by Sam<\/span><\/span>/);
  assert.match(html, /Keys<span class="rc-tag is-out">Left out<\/span>/);
  assert.match(html, /<span class="rc-note">Covort leaves this file out because it looks like it holds a key, a password or an email address\.<\/span>/);
  assert.doesNotMatch(html, /data-ctx=|ctx-adds|Add a file|Paste text|Open your folder|Remove|<input|<textarea/);
  assert.doesNotMatch(html, /[A-Za-z]:\\/, 'no full path');
  assert.ok(!html.includes(KEY));
  assert.match(phone.STYLE, /\.rc-tag\.is-out\{/);
});
