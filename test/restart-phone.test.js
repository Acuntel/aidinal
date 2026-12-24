'use strict';
// Restart all terminals on a paired device (PXR): the row parts/78-restart.js gives Settings > Preferences, as
// lib/remote-settings.js sends it and web/phone-settings.js draws it. Its button, its confirm under it with the count
// in the measurement face, and the run's note while it goes. Pure html; nothing is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../web/phone-settings.js');

const ROW = Object.freeze({ key: 'terminals.restartAll', label: 'Restart all terminals', kind: 'button', value: 'Restart all', remote: 'yes',
  say: 'Your orbs and the main orb start Claude Code again and resume their chats, so a Claude Code update or a new model takes effect. Teammates\' orbs are never touched.',
  confirm: 'Restart all 4 terminals? Each one resumes where it was. 1 is working and restarts when its turn ends.' });
const answerWith = row => ({ v: 1, group: 'preferences', groups: [], sections: [{ id: 'terminals', title: 'Terminals', rows: [row] }] });

test('the row: its label, what it does, and Restart all as a button a tap presses', () => {
  const html = S.html(answerWith(ROW), { rm: {} });
  assert.match(html, /<h4 class="rs-sec-h" id="rs-s-terminals">Terminals<\/h4>/);
  assert.match(html, /<span class="rs-label" id="rs-l-terminals-restartAll">Restart all terminals<\/span>/);
  assert.match(html, /data-act="rm-set-press" data-key="terminals\.restartAll">Restart all<\/button>/);
  assert.match(html, /Teammates&#39;? orbs are never touched\.|Teammates' orbs are never touched\./);
});

test('its confirm opens under it with the count in Consolas, and Restart all goes only from there', () => {
  const ui = { rm: { settings: { group: 'preferences', view: answerWith(ROW), confirm: { key: ROW.key, value: true, say: ROW.confirm } } } };
  const html = S.html(null, ui);
  assert.match(html, /<div class="rs-confirm" role="group"[^>]*><p id="rs-c-terminals-restartAll">Restart all <span class="num">4<\/span> terminals\? Each one resumes where it was\. <span class="num">1<\/span> is working/);
  assert.match(html, /data-act="rm-set-no">Cancel<\/button><button type="button" class="btn rs-danger" data-act="rm-set-yes" data-key="terminals\.restartAll">Restart all<\/button>/);
});

test('during the run: Restarting, off, and how far it is, its counts in Consolas', () => {
  const busy = { ...ROW, value: 'Restarting', disabled: true, note: 'Restarted 2 of 4. Drying report restarts when this turn ends.' };
  delete busy.confirm;
  const html = S.html(answerWith(busy), { rm: {} });
  assert.match(html, /data-key="terminals\.restartAll" disabled>Restarting<\/button>/);
  assert.match(html, /<span class="rs-note">Restarted <span class="num">2<\/span> of <span class="num">4<\/span>\. Drying report restarts when this turn ends\.<\/span>/);
});
