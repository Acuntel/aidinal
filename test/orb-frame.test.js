'use strict';
// lib/orb-frame.js: an open orb's square or rectangle, laid out from its own window (SQ, 2026-12-11). The glass is the
// window less the room round it and the title's row; the face is the glass inset by the water band, its corner the
// glass's less the band; the four corner grips; where a press is on the glass; the satellites' geometry; the terminal's
// refit at most every 100 ms and once at the end; a corner drag sent at most once a frame; and the pad the window shows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const F = require('../lib/orb-frame.js');
const W = require('../lib/water.js');
const SAT = require('../lib/satellite-model.js');

const ROOM = Object.freeze({ trim: 22, pad: 48, label: 30 });

test('openFrame: the glass is the window less 70 each way and the 30 px title row, square by default', () => {
  const f = F.openFrame({ width: 588, height: 618, room: ROOM, pad: 0 });
  assert.deepEqual(f.glass, { w: 518, h: 518, round: 28 });
  assert.equal(f.band, 23);
  assert.deepEqual(f.face, { w: 472, h: 472, round: 5 }, 'the face is inset by the band, its corner the glass\'s less the band');
  assert.deepEqual(f.center, { x: 294, y: 294 }, 'the glass sits 15 px above the window\'s middle, over the title row');
  assert.equal(f.k, 1);
  assert.equal(f.narrow, false);
  assert.ok(Object.isFrozen(f) && Object.isFrozen(f.glass));
  // Room for the drops: the window grows by twice the pad and the glass stays.
  assert.deepEqual(F.openFrame({ width: 628, height: 658, room: ROOM, pad: 20 }).glass, f.glass);
  assert.deepEqual(F.openFrame({ width: 588, height: 618 }).glass, f.glass, 'today\'s room when none is given');
});

test('openFrame: a rectangle, the smallest glass, and windows too small or unreadable', () => {
  const wide = F.openFrame({ width: 830, height: 530, room: ROOM, pad: 0 });
  assert.deepEqual(wide.glass, { w: 760, h: 430, round: W.roundOf(760, 430) });
  assert.equal(wide.band, W.bandOf(760, 430));
  assert.deepEqual(wide.face, { w: 760 - 2 * wide.band, h: 430 - 2 * wide.band, round: Math.max(4, wide.glass.round - wide.band) });
  assert.ok(Math.abs(wide.k - 430 / 518) < 1e-9, 'the words scale with the short side');
  const least = F.openFrame({ width: 410, height: 360, room: ROOM, pad: 0 });
  assert.deepEqual([least.glass.w, least.glass.h, least.band], [340, 260, 12]);
  assert.equal(least.narrow, true, 'a narrow face takes the views switch on a row of its own');
  assert.equal(least.k, 0.8);
  assert.equal(F.openFrame({ width: 1400, height: 1400, room: ROOM, pad: 0 }).k, 1.2);
  const crushed = F.openFrame({ width: 30, height: 20, room: ROOM, pad: 0 });
  assert.ok(crushed.glass.w >= 1 && crushed.glass.h >= 1 && crushed.face.w >= 1 && crushed.face.h >= 1);
  const junk = F.openFrame({ width: 'wide', height: NaN, room: { trim: -5, pad: 'x' }, pad: -3 });
  assert.ok(junk.glass.w >= 1 && Number.isFinite(junk.center.x));
  assert.deepEqual(F.openFrame(null).glass, { w: 1, h: 1, round: W.roundOf(1, 1) });
});

test('gripAt: a 20 px grip at each corner of the glass, 6 px outside it and 14 in', () => {
  const g = { w: 518, h: 518, round: 28 };
  assert.equal(F.gripAt(259, 259, g), 'se');
  assert.equal(F.gripAt(-259, -259, g), 'nw');
  assert.equal(F.gripAt(264, -264, g), 'ne');
  assert.equal(F.gripAt(-250, 250, g), 'sw');
  assert.equal(F.gripAt(266, 259, g), '', 'more than 6 px outside');
  assert.equal(F.gripAt(244, 259, g), '', 'more than 14 px in');
  assert.equal(F.gripAt(0, 0, g), '');
  assert.equal(F.gripAt(259, 0, g), '', 'an edge is not a corner');
  assert.equal(F.gripAt(NaN, 0, g), '');
  assert.equal(F.gripAt(259, 259, null), '');
  assert.deepEqual(F.CORNERS, ['nw', 'ne', 'sw', 'se']);
});

test('gripsHtml: a button on each corner, named for it, that says what a drag and Shift do', () => {
  const html = F.gripsHtml();
  assert.deepEqual([...html.matchAll(/<button type="button" class="grip" data-corner="(\w+)" tabindex="-1"/g)].map(m => m[1]), ['nw', 'ne', 'sw', 'se']);
  for (const words of ['top left', 'top right', 'bottom left', 'bottom right']) assert.ok(html.includes(`aria-label="Resize this orb from its ${words} corner"`), words);
  assert.equal(html.match(/title="Drag to resize this orb\. Hold Shift to keep it square\."/g).length, 4);
});

test('onGlass: anywhere on the rounded rectangle and 10 px round it, never past its rounded corners', () => {
  const g = { w: 518, h: 518, round: 28 };
  assert.equal(F.onGlass(0, 0, g), true);
  assert.equal(F.onGlass(268, 0, g), true, '9 px off the edge is still on it');
  assert.equal(F.onGlass(270, 0, g), false);
  assert.equal(F.onGlass(259, 259, g), false, 'the square\'s own corner is outside its rounded corner');
  assert.equal(F.onGlass(259, 259, g, 12), true, 'with more slop it is on it');
  assert.equal(F.onGlass(0, 0, null), false);
});

test('satGeometry: what lib/satellite-model.js needs round an open orb, the window without its pad', () => {
  const f = F.openFrame({ width: 628, height: 658, room: ROOM, pad: 20 }), area = { width: 1920, height: 1040 };
  const g = F.satGeometry(f, ROOM, area);
  assert.deepEqual(g, { glass: 518, box: { w: 518, h: 518, round: 28 }, base: { width: 588, height: 618 }, center: { x: 294, y: 294 }, area });
  const laid = SAT.layout([{ id: 'a', state: 'running' }], g);
  assert.equal(laid.drops.length, 1);
  assert.ok(laid.pad > 0);
});

test('createThrottle: runs at once, then at most once every 100 ms while called, and once more after the last call', () => {
  let now = 0, timer = null;
  const timers = { now: () => now, set: (fn, ms) => { timer = { fn, at: now + ms }; return timer; }, clear: t => { if (t === timer) timer = null; } };
  let runs = 0;
  const t = F.createThrottle(() => { runs += 1; }, 100, timers);
  t.run(); assert.equal(runs, 1, 'the first call runs at once');
  now = 30; t.run(); now = 60; t.run();
  assert.equal(runs, 1, 'calls inside the 100 ms wait');
  assert.equal(timer.at, 100, 'one run is kept for the end of the wait');
  now = 100; timer.fn();
  assert.equal(runs, 2, 'and it runs once');
  now = 250; t.run(); assert.equal(runs, 3, 'a call after the wait runs at once');
  now = 260; t.run(); t.cancel(); assert.equal(timer, null, 'cancel drops the kept run');
  assert.throws(() => F.createThrottle(null, 100), /needs a function/);
  assert.equal(F.REFIT_MS, 100);
});

test('createCornerDrag: start goes at once, moves at most once a frame with the latest place, and end goes at once', async () => {
  const sent = [], frames = [];
  const drag = F.createCornerDrag({ send: p => { sent.push(p); return Promise.resolve({ ok: true }); }, frame: cb => { frames.push(cb); return frames.length; } });
  assert.equal(drag.move(5, 5, false), false, 'a move before any start sends nothing');
  assert.equal(drag.start('north', 100, 100), false, 'a corner that is not one of the four starts nothing');
  assert.equal(drag.start('se', 100, 100), true);
  assert.deepEqual(sent, [{ phase: 'start', corner: 'se' }]);
  assert.equal(drag.active(), 'se');
  drag.move(110, 105, false); drag.move(120, 130, true);
  assert.equal(frames.length, 1, 'one frame asked for');
  assert.equal(sent.length, 1, 'nothing sent before the frame');
  frames[0]();
  assert.deepEqual(sent[1], { phase: 'move', corner: 'se', dx: 20, dy: 30, keepSquare: true }, 'the latest place, once');
  drag.move(121, 131, false);
  drag.end(125, 131, false);
  assert.deepEqual(sent[2], { phase: 'end', corner: 'se', dx: 25, dy: 31, keepSquare: false });
  frames[1]();
  assert.equal(sent.length, 3, 'a frame after the end sends nothing');
  assert.equal(drag.active(), '');
  assert.equal(drag.end(1, 1, false), false, 'an end with no drag sends nothing');
  assert.throws(() => F.createCornerDrag({ send: null, frame: () => 0 }), /needs a way to send/);
});

test('createCornerDrag: an end with no place ends where the last move was, sent or not', () => {
  const sent = [], frames = [];
  const drag = F.createCornerDrag({ send: p => sent.push(p), frame: cb => frames.push(cb) });
  drag.start('nw', 500, 500);
  drag.move(470, 480, false);
  frames.shift()();
  assert.deepEqual(sent.pop(), { phase: 'move', corner: 'nw', dx: -30, dy: -20, keepSquare: false });
  drag.end();
  assert.deepEqual(sent.pop(), { phase: 'end', corner: 'nw', dx: -30, dy: -20, keepSquare: false }, 'not back at the press');
  drag.start('se', 0, 0);
  drag.move(12, 9, true);
  drag.end();
  assert.deepEqual(sent.pop(), { phase: 'end', corner: 'se', dx: 12, dy: 9, keepSquare: true }, 'a move not yet sent ends there too');
  drag.start('ne', 0, 0);
  drag.end(NaN, 3);
  assert.deepEqual(sent.pop(), { phase: 'end', corner: 'ne', dx: 0, dy: 0, keepSquare: false }, 'with no move it ends where it was pressed');
});

test('createGripHold: one pointer holds a grip; a missed release ends the drag at its last move and later hovers send nothing', () => {
  const sent = [], frames = [];
  const flush = () => { while (frames.length) frames.shift()(); };
  const drag = F.createCornerDrag({ send: p => sent.push(p), frame: cb => frames.push(cb) }), hold = F.createGripHold(drag);
  const ev = (pointerId, screenX, screenY, buttons = 1, shiftKey = false) => ({ pointerId, screenX, screenY, buttons, shiftKey });
  assert.equal(hold.held(), false);
  assert.equal(hold.press(1, 'middle', 0, 0), false, 'only one of the four corners');
  assert.equal(hold.press(1, 'se', 100, 100), true);
  assert.equal(hold.press(2, 'nw', 0, 0), false, 'a second pointer cannot take it');
  assert.equal(hold.held(), true);
  assert.equal(hold.move(ev(2, 300, 300)), false, 'another pointer\'s move is not this drag\'s');
  assert.equal(hold.move(ev(1, 140, 120)), true);
  flush();
  // The window loses focus mid-drag (Alt+Tab): the drag ends where it last was.
  assert.equal(hold.lose(), true);
  assert.equal(hold.held(), false);
  assert.deepEqual(sent.slice(1), [{ phase: 'move', corner: 'se', dx: 40, dy: 20, keepSquare: false }, { phase: 'end', corner: 'se', dx: 40, dy: 20, keepSquare: false }]);
  const after = sent.length;
  assert.equal(hold.move(ev(1, 400, 400, 0)), false, 'a hover after it is not a resize');
  assert.equal(hold.release(ev(1, 400, 400)), false, 'nor is the next click');
  flush();
  assert.equal(sent.length, after, 'nothing more goes to orb.resize');
  // A move with no button held means the release was missed: it ends at the last move, not at the hover.
  hold.press(1, 'nw', 50, 50); hold.move(ev(1, 30, 40)); flush();
  assert.equal(hold.move(ev(1, 600, 600, 0)), true);
  assert.equal(hold.held(), false);
  assert.deepEqual(sent.pop(), { phase: 'end', corner: 'nw', dx: -20, dy: -10, keepSquare: false });
  // A cancelled pointer (a touch the browser took) ends at its last move; another pointer's cancel is not this drag's.
  hold.press(5, 'sw', 0, 0); hold.move(ev(5, -10, 30));
  assert.equal(hold.lose(9), false);
  assert.equal(hold.lose(5), true);
  assert.deepEqual(sent.pop(), { phase: 'end', corner: 'sw', dx: -10, dy: 30, keepSquare: false });
  // An ordinary release ends where it was let go, with Shift.
  hold.press(1, 'ne', 0, 0);
  assert.equal(hold.release(ev(1, 25, -5, 0, true)), true);
  assert.deepEqual(sent.pop(), { phase: 'end', corner: 'ne', dx: 25, dy: -5, keepSquare: true });
  assert.equal(hold.lose(), false, 'nothing held, nothing to end');
  assert.throws(() => F.createGripHold(null), /corner drag/);
});

test('orb.html ends a held grip when the release is missed, and its grips keep a touch for themselves', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8');
  assert.match(page, /\.grip \{[^}]*touch-action:none/, 'a finger on a grip resizes rather than pans');
  assert.match(page, /FRAME\.createGripHold\(drag\)/);
  assert.match(page, /addEventListener\('blur', [^\n]*hold\.lose\(\)/, 'a window that loses focus ends the drag');
  assert.match(page, /addEventListener\('lostpointercapture', [^\n]*hold\.lose\(e\.pointerId\)/, 'so does a grip that loses its pointer');
  assert.match(page, /addEventListener\('pointercancel', [^\n]*hold\.lose\(e\.pointerId\)/, 'a cancelled pointer ends at its last move');
  assert.doesNotMatch(page, /drag\.end\(e\.screenX/, 'a cancel never ends at the cancel event\'s own place');
});

test('tagGap: an open square\'s title sits clear of its state line at full swell, as far as the window below allows', () => {
  const v = W.boxView({ w: 518, h: 518, room: 35 }), tag = 37;
  assert.equal(F.tagGap({ reach: v.reach, below: 65, tag }), 27, 'the 540 orb: as low as the 65 px below the glass allows');
  assert.ok(F.tagGap({ reach: v.reach, below: 65, tag }) > 6 + 1.5 + 9, 'well clear of the line at rest, 7.5 px out');
  assert.equal(F.tagGap({ reach: 10, below: 65, tag }), 14, 'a small swell: 4 px past the line\'s reach');
  assert.equal(F.tagGap({ reach: v.reach, below: 105, tag }), Math.ceil(v.reach + 4), 'with the drops\' pad below, clear of the line\'s whole reach');
  assert.equal(F.tagGap({ reach: 2, below: 65, tag }), 9, 'never closer than the small orb\'s 9 px');
  assert.equal(F.tagGap({ reach: 30, below: 40, tag }), 9, 'and never pushed under 9 by a short window');
  for (const bad of [null, {}, { reach: 'x', below: 65, tag }, { reach: 20, below: NaN, tag }]) assert.equal(F.tagGap(bad), 9, JSON.stringify(bad));
});

test('orb.html: the head row keeps the title whole, the title sits clear of the line, and the account menu leaves no sliver', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8'), rule = sel => (new RegExp(`^\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`, 'm').exec(page) || [])[1] || '';
  // The head: name and title take the room they need first, Plain and Terminal sit in the middle of what is left, and
  // when the title still does not fit they take a row of their own, as on a narrow face.
  assert.match(rule('.cap'), /grid-template-columns:minmax\(0, auto\) auto 1fr auto/, 'the name, the state chip, Plain and Terminal, the buttons');
  assert.match(page, /body\.narrow \.state-chip, body\.crowded \.state-chip \{ grid-area:2 \/ 1; justify-self:start; \}/, 'crowded, the chip goes under the name');
  assert.match(rule('.views'), /justify-self:center; min-width:max-content/, 'Plain and Terminal never give up their room to the title');
  assert.match(rule('.views button'), /white-space:nowrap/, 'nor wrap inside a word');
  assert.match(page, /body\.narrow, body\.crowded \{ --top:80px; \}/);
  assert.match(page, /function fitHead\(\)[^\n]*classList\.toggle\('crowded', t\.scrollWidth > t\.clientWidth/);
  assert.match(page, /classList\.toggle\('narrow', pane\.narrow\); fitHead\(\);/, 'laid out again, the head is fitted again');
  assert.match(page, /\$\('#otitle'\)\.title = tag\.title;[^\n]*fitHead\(\)/, 'and when the title changes');
  // The title under an open square is placed past its glow's reach (lib/open-glass.js); under a small orb it keeps 9 px.
  assert.match(rule('.tag'), /top:calc\(50% - 15px \+ var\(--gh\) \/ 2 \+ var\(--tag-gap, 9px\)\)/);
  assert.match(page, /const g = pane\.glass, below = \(room\.open\.trim \+ room\.open\.pad\) \/ 2 \+ padShown \+ room\.open\.label;/);
  assert.match(page, /'--tag-gap': FRAME\.tagGap\(\{ reach: OPEN\.REACH, below, tag: \$\('\.tag span'\)\.offsetHeight \}\) \+ 'px'/);
  assert.match(page, /'--tag-gap': '9px'/);
  // The account menu (web/orb-account.js): what it would cut through is out of sight while it is open.
  assert.match(page, /body\.menu-over \.views, body\.menu-over \.plainwrap, body\.menu-over \.screen, body\.menu-open \.box \{ visibility:hidden; \}/);
  const account = fs.readFileSync(path.join(__dirname, '..', 'web', 'orb-account.js'), 'utf8');
  assert.match(account, /classList\.toggle\('menu-open', on\)/);
  assert.match(page, /<script src="\/web\/orb-account\.js"><\/script>/);
  // The foot shared with the account shows what it used without the step, which Plain shows.
  assert.match(page, /const meterOf = v => \(document\.body\.classList\.contains\('has-account'\) \? v\.used : v\.meter\);/);
  assert.doesNotMatch(page, /\$\('#meter'\)\.textContent = [^;\n]*\.meter;/, 'every meter line goes through meterOf');
});

test('the corner mark is one design on a sub orb, the main orb and a helper\'s view: round with the glass, faint on it, whole on its grip', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
  const pages = { 'orb.html': read('orb.html'), 'hub.html': read('hub.html'), 'viewer.html': read('viewer.html') };
  for (const [name, page] of Object.entries(pages)) {
    // Faint while the pointer is on the glass, at no more weight than a grip's own hover, so the grip's whole mark wins.
    assert.match(page, /:where\([^)]*:hover\) \.grip::after \{ opacity:\.28; \}/, `${name}: a faint hint while the pointer is on it`);
    assert.doesNotMatch(page, /(?:^|[\s}])\.blob:hover \.grip::after/m, `${name}: the hint never out-ranks the grip's own hover`);
  }
  // The L follows the glass's rounded corner 10 px outside it: as wide as the corner and 16 px, its curve the corner's and 10 px.
  assert.match(pages['orb.html'], /\.grip::after \{[^}]*width:calc\(var\(--round\) \+ 16px\); height:calc\(var\(--round\) \+ 16px\)/);
  assert.match(pages['orb.html'], /border-top-left-radius:calc\(var\(--round\) \+ 10px\)/);
  assert.match(pages['hub.html'], /--arm-round: calc\(var\(--round\) \+ 10px\); --arm: calc\(var\(--round\) \+ 16px\);/, 'the main orb\'s mark sits inside its rim, not on it');
  assert.match(pages['hub.html'], /\.grip\[data-corner="nw"\]::after \{ left:2px; top:2px;/, 'its grip is 12 px out, so the mark starts 10 px out');
  assert.match(pages['viewer.html'], /\.grip::after \{[^}]*width:calc\(var\(--round\) \+ 16px\); height:calc\(var\(--round\) \+ 16px\)/);
  assert.match(pages['viewer.html'], /\.grip\.nw::after \{ left:0; top:0; border-width:2px 0 0 2px; border-top-left-radius:calc\(var\(--round\) \+ 10px\); \}/);
  assert.match(pages['viewer.html'], /px\('--round', view\.box\.round\)/, 'the helper\'s view gives its marks the glass\'s corner');
});

test('padAfterResize: the window shows the new pad once it grew by twice the change both ways', () => {
  assert.equal(F.padAfterResize({ asked: 20, shown: 0, from: { w: 588, h: 618 }, to: { w: 628, h: 658 } }), 20);
  assert.equal(F.padAfterResize({ asked: 20, shown: 0, from: { w: 588, h: 618 }, to: { w: 600, h: 618 } }), 0, 'a corner drag is not a pad');
  assert.equal(F.padAfterResize({ asked: 0, shown: 20, from: { w: 628, h: 658 }, to: { w: 588, h: 618 } }), 0, 'room taken away too');
  assert.equal(F.padAfterResize({ asked: 20, shown: 20, from: { w: 1, h: 1 }, to: { w: 41, h: 41 } }), 20);
  assert.equal(F.padAfterResize(null), 0);
});

test('lib/orb-frame.js is page-safe and loads as window.AidinalOrbFrame after water.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'orb-frame.js'), 'utf8');
  assert.equal(src.split(/\r?\n/, 1)[0], '// page-safe');
  const page = {};
  page.window = page;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'water.js'), 'utf8'), page, { filename: 'water.js' });
  vm.runInNewContext(src, page, { filename: 'orb-frame.js' });
  assert.deepEqual({ ...page.AidinalOrbFrame.openFrame({ width: 588, height: 618 }).glass }, { w: 518, h: 518, round: 28 });
});
