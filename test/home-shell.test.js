'use strict';
// main.js keeps the Covort home reachable: it opens at the start (beside the orbs brought back, never on a quiet start),
// a click on the tray icon brings it back whether orbs are running or not, and picking a model hides it instead of
// closing it, so the same window comes back. main.js runs under plain Node with Electron replaced (test/fixtures/seams);
// nothing is shown, started or sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { withApp, TIMEOUT } = require('./fixtures/seams/boot');

const homes = app => app.electron.BrowserWindow.getAllWindows().filter(w => app.ctx.kindOf(w) === 'picker');
const OLD = { open: [{ id: 'sonnet', session: '', cx: 700, cy: 500, working: false }] };

test('the home opens at the start beside the orbs brought back', TIMEOUT, async t => {
  await withApp(t, { smoke: false, orbsJson: OLD }, async app => {
    app.tick(500);
    assert.equal(app.ctx.orbs.size, 1, 'the orb came back');
    assert.equal(homes(app).length, 1, 'the home did not open at the start');
    assert.match(homes(app)[0].url, /\/\?pick$/);
  });
});

test('a click on the tray icon brings the home back, with orbs running too, and right-click keeps the menu', TIMEOUT, async t => {
  await withApp(t, { smoke: false, orbsJson: OLD }, async app => {
    app.tick(500);
    const [first] = homes(app);
    first.close();
    assert.equal(homes(app).length, 0);
    app.electron.trays[0].emit('click');
    assert.equal(homes(app).length, 1, 'the tray click did not bring the home back');
    assert.ok(!app.electron.log.includes('Tray.popUpContextMenu'), 'a left click popped the menu up instead');
    const again = homes(app)[0];
    again.hide();
    app.electron.trays[0].emit('click');
    assert.equal(homes(app)[0], again, 'a hidden home was made again instead of shown');
    assert.ok(again.isVisible(), 'the hidden home was not shown');
    app.electron.trays[0].emit('right-click');
    assert.ok(app.electron.log.includes('Tray.popUpContextMenu'));
  });
});

test('the tray menu names the main orb and the home', TIMEOUT, async t => {
  await withApp(t, { smoke: false }, async app => {
    app.tick(500);
    app.electron.trays[0].emit('right-click');
    const labels = app.electron.templates.pop().map(i => i.label || '-');
    assert.deepEqual(labels.slice(-4), ['Show the main orb', 'Open the Covort home', '-', 'Quit Covort']);
  });
});

test('picking a model puts its orb on the desktop and hides the home, which comes back as the same window', TIMEOUT, async t => {
  await withApp(t, { smoke: false }, async app => {
    app.tick(500);
    const [home] = homes(app);
    home.emit('ready-to-show');
    assert.ok(home.isVisible());
    app.electron.ipc.send('pick', home, 'sonnet');
    assert.equal([...app.ctx.orbs.values()].filter(r => r.id === 'sonnet').length, 1, 'the picked orb did not open');
    assert.equal(home.isDestroyed(), false, 'picking closed the home for good');
    assert.equal(home.isVisible(), false, 'the home stayed in front of the new orb');
    assert.equal(app.ctx.showPicker(), home, 'the home came back as another window');
    assert.ok(home.isVisible());
    app.electron.ipc.send('pick', home, 'no-such-model');
    assert.equal(app.ctx.orbs.size, 1, 'an unknown model opened an orb');
    assert.ok(home.isVisible(), 'an unknown model hid the home');
  });
});
