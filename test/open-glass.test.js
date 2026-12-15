'use strict';
// An open sub orb's look (lib/open-glass.js, Sam 2026-12-11): no water band, the face fills the glass with a thin edge
// and a soft outer glow in the orb's own colour, the glow breathing while it works and moving with a voice, and the
// state as a chip in the head row. Pure functions, so all of it runs under Node.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../lib/open-glass.js');
const FRAME = require('../lib/orb-frame.js');

test('colorOf: the orb\'s own colour in lowercase, else the fallback, else the plain glass', () => {
  assert.equal(G.colorOf('#7CC61D', '#123456'), '#7cc61d');
  assert.equal(G.colorOf('', '#D97757'), '#d97757', 'no colour of its own: its model\'s');
  assert.equal(G.colorOf('blue', '#d97757'), '#d97757');
  assert.equal(G.colorOf(undefined, 'red'), G.NO_COLOR);
  assert.equal(G.colorOf({}, null), G.NO_COLOR);
});

test('varsOf: the glass colour and its red, green and blue for the page\'s styles, and the glow\'s', () => {
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ');
  assert.deepEqual(G.varsOf('#1364b0'), { '--glass': '#1364b0', '--glass-rgb': '19, 100, 176', '--glow-rgb': rgb(G.lightOf('#1364b0')) });
  assert.deepEqual(G.varsOf('not a colour'), { '--glass': G.NO_COLOR, '--glass-rgb': '159, 180, 172', '--glow-rgb': '159, 180, 172' });
  assert.ok(Object.isFrozen(G.varsOf('#ffffff')));
});

// A reviewer measured the first orb's blue glow at a third of a lime one on the dark desk: the glow is drawn from a
// lighter colour of the same hue, so every orb lights the desk about as much, while its edge keeps the true colour.
test('lightOf: the glow\'s colour is the glass colour made light enough to show on the dark desk, in the same hue', () => {
  const I = require('../lib/orb-identity.js');
  const DESK = '#1b2a3a';
  const hueOf = hex => { const [, a, b] = I.oklab(hex); return Math.atan2(b, a) * 180 / Math.PI; };
  for (const c of I.PALETTE) {
    const glow = G.lightOf(c);
    assert.match(glow, /^#[0-9a-f]{6}$/);
    assert.ok(I.oklab(glow)[0] >= G.GLOW_L - 0.01, `${c} glows at lightness ${I.oklab(glow)[0].toFixed(2)}`);
    const turn = Math.abs(((hueOf(glow) - hueOf(c)) + 540) % 360 - 180);
    assert.ok(turn <= 6, `${c} keeps its hue (${turn.toFixed(1)} degrees off)`);
    assert.ok(I.distance(glow, DESK) >= 0.44, `${c}'s glow stands ${I.distance(glow, DESK).toFixed(2)} from the desk`);
  }
  const glows = I.PALETTE.map(G.lightOf);
  const spread = Math.max(...glows.map(g => I.distance(g, DESK))) / Math.min(...glows.map(g => I.distance(g, DESK)));
  assert.ok(spread < 1.25, `the strongest glow stands at most 1.25 times as far from the desk as the faintest (${spread.toFixed(2)})`);
  assert.equal(G.lightOf('#c2efd0'), '#c2efd0', 'a colour light enough already is kept');
  assert.equal(G.lightOf('nope'), G.NO_COLOR);
});

test('chipOf: a mint Working, an orange Needs you or Done, Failed for a helper, and none when idle', () => {
  assert.deepEqual(G.chipOf('working'), { word: 'Working', tone: 'working' });
  assert.deepEqual(G.chipOf('waiting'), { word: 'Needs you', tone: 'needs' });
  assert.deepEqual(G.chipOf('done'), { word: 'Done', tone: 'needs' });
  assert.deepEqual(G.chipOf('failed'), { word: 'Failed', tone: 'failed' });
  for (const s of ['idle', '', 'off', undefined, 7, 'constructor', '__proto__']) assert.equal(G.chipOf(s), null, String(s));
});

test('chipOf: a white Listening chip while someone holds the open orb to talk, before a sound arrives', () => {
  assert.deepEqual(G.chipOf('listening'), { word: 'Listening', tone: 'listening' });
  assert.deepEqual(G.chipFor('working', true), G.chipOf('listening'), 'listening shows over any state');
  assert.deepEqual(G.chipFor('working', false), G.chipOf('working'));
  assert.equal(G.chipFor('idle', false), null);
});

test('chipFor on the open Plain face: no Working and no Done, which its drop and summary say; Needs you and Listening stay', () => {
  assert.equal(G.chipFor('working', false, true), null);
  assert.equal(G.chipFor('done', false, true), null);
  assert.deepEqual(G.chipFor('waiting', false, true), G.chipOf('waiting'), 'a question or keys still ask for the person');
  assert.deepEqual(G.chipFor('failed', false, true), G.chipOf('failed'));
  assert.deepEqual(G.chipFor('working', true, true), G.chipOf('listening'));
  assert.deepEqual(G.chipFor('working', false, false), G.chipOf('working'), 'the terminal view keeps its chip');
});

test('the orb page sets its chip from chipFor with whether Plain shows, in code that runs (not after a comment)', () => {
  const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'orb.html'), 'utf8');
  const line = page.split(/\r?\n/).find(l => l.includes('OPEN.chipFor('));
  assert.ok(line, 'orb.html asks chipFor for its chip');
  const code = line.split('//')[0];
  assert.match(code, /OPEN\.chipFor\(state, listening, quiet\)/);
  assert.match(code, /c\.hidden = !chip; c\.textContent = chip \? chip\.word : ''/);
  assert.match(page, /quiet = isOpen && shownView === 'plain'/);
});

test('satChipOf: a helper running works, a finished one is done, a failed one failed, a stopped one has no chip', () => {
  assert.deepEqual(G.satChipOf('running'), G.chipOf('working'));
  assert.deepEqual(G.satChipOf('done'), G.chipOf('done'));
  assert.deepEqual(G.satChipOf('failed'), G.chipOf('failed'));
  for (const s of ['stopped', '', null, 'working']) assert.equal(G.satChipOf(s), null, String(s));
});

test('flatPane: the face is the whole glass with the glass\'s corners and no band, narrow below the width given', () => {
  const frame = FRAME.openFrame({ width: 588, height: 618, room: FRAME.ROOM });
  const pane = G.flatPane(frame, FRAME.NARROW);
  assert.deepEqual(pane.glass, frame.glass, 'the glass is the frame\'s');
  assert.equal(pane.band, 0);
  assert.deepEqual(pane.face, { w: frame.glass.w, h: frame.glass.h, round: frame.glass.round });
  assert.equal(pane.narrow, false);
  assert.deepEqual([pane.center, pane.k], [frame.center, frame.k]);
  assert.ok(Object.isFrozen(pane) && Object.isFrozen(pane.face));
  assert.ok(frame.band > 0 && frame.face.w < frame.glass.w, 'the frame given is left as it was');
  const tight = G.flatPane(FRAME.openFrame({ width: 410, height: 360, room: FRAME.ROOM }), FRAME.NARROW);
  assert.equal(tight.narrow, true, 'a 340 px glass is narrow');
  assert.equal(G.flatPane(FRAME.openFrame({ width: 520, height: 400, room: FRAME.ROOM }), FRAME.NARROW).narrow, false, 'a 450 px glass is not, now its face is the whole glass');
  assert.equal(G.flatPane(null, 440), null);
});

test('glowOf: steady at rest; working breathes slowly; reduced motion holds still', () => {
  const rest = G.glowOf({ look: '', seconds: 1.3, paused: false });
  assert.deepEqual(rest, { opacity: G.GLOW.rest, grow: 0 });
  assert.deepEqual(G.glowOf({ look: 'needs', seconds: 1.3 }), rest, 'needs you is a chip, so the glow holds');
  const at = s => G.glowOf({ look: 'working', seconds: s, paused: false }).opacity;
  assert.equal(at(0), G.GLOW.rest, 'the top of a breath');
  assert.ok(Math.abs(at(G.BREATH.seconds / 2) - G.GLOW.rest * G.BREATH.low) < 1e-3, 'the bottom of a breath');
  assert.ok(at(1) < at(0) && at(1) > at(G.BREATH.seconds / 2), 'on its way down');
  assert.equal(G.glowOf({ look: 'working', seconds: G.BREATH.seconds / 2, paused: true }).opacity, G.GLOW.rest, 'reduced motion does not breathe');
  assert.deepEqual(G.glowOf(null), rest);
});

test('glowOf: a voice brightens and spreads the glow by its loudness; under reduced motion it swells slowly', () => {
  const quiet = G.glowOf({ look: 'listening', seconds: 0, voice: 0 });
  const normal = G.glowOf({ look: 'listening', seconds: 0, voice: 0.4 });
  const loud = G.glowOf({ look: 'listening', seconds: 0, voice: 0.9 });
  assert.deepEqual(quiet, { opacity: G.GLOW.rest, grow: 0 });
  assert.ok(normal.opacity > quiet.opacity && loud.opacity > normal.opacity && loud.opacity <= 1);
  assert.ok(normal.grow > 0 && loud.grow > normal.grow && loud.grow <= G.VOICE.grow);
  assert.equal(G.glowOf({ voice: 5 }).grow, G.VOICE.grow, 'never past its most');
  assert.equal(G.glowOf({ voice: -2 }).grow, 0);
  const swell = G.glowOf({ look: 'listening', seconds: 0, paused: true, swell: 1 + G.VOICE.swellTop / 2 });
  assert.deepEqual(swell, { opacity: G.GLOW.rest, grow: G.VOICE.grow / 2 }, 'half the swell is half the growth, no brighter');
  assert.equal(G.glowOf({ swell: 9 }).grow, G.VOICE.grow);
  assert.equal(G.glowOf({ swell: 'big' }).grow, 0);
});

test('heard: the voice on the glow follows each frame\'s push from the meter, quickly, and falls back at silence or the end', () => {
  const push = power => ({ level: 0.5, push: { angle: 1, power }, scale: 1 });
  let h = G.heard(null, push(G.VOICE.power));
  assert.ok(h.k > 0.3 && h.k < 1, 'a step goes most of the way to a loud push');
  for (let i = 0; i < 20; i++) h = G.heard(h, push(G.VOICE.power * 4));
  assert.ok(h.k > 0.99 && h.k <= 1, 'never past 1');
  const after = G.heard(h, { level: 0, push: null, scale: 1 });
  assert.ok(after.k < h.k && after.k > 0, 'silence lets it fall, not drop');
  assert.deepEqual(G.heard(h, { done: true, push: null, scale: 1 }), { k: 0, swell: 1 }, 'the end puts it out');
  assert.deepEqual(G.heard(undefined, { push: null, scale: 1.02 }), { k: 0, swell: 1.02 }, 'reduced motion: the swell, no jitter');
  assert.deepEqual(G.heard({ k: 'x', swell: -1 }, { push: { power: NaN }, scale: 'big' }), { k: 0, swell: 1 }, 'nothing it cannot read');
  const was = { k: 0.2, swell: 1 };
  G.heard(was, push(G.VOICE.power));
  assert.deepEqual(was, { k: 0.2, swell: 1 }, 'the last answer is left alone');
});

test('styleOf: the near glow\'s opacity, and the wider glow\'s strength as its share of the most a voice grows it', () => {
  assert.deepEqual(G.styleOf({ opacity: 0.8, grow: 0 }), { opacity: '0.800', far: '0.000' });
  assert.deepEqual(G.styleOf({ opacity: 1, grow: G.VOICE.grow / 2 }), { opacity: '1.000', far: '0.500' });
  assert.deepEqual(G.styleOf(null), { opacity: G.GLOW.rest.toFixed(3), far: '0.000' });
  assert.deepEqual(G.styleOf({ opacity: 2, grow: 99 }), { opacity: '1.000', far: '1.000' }, 'never past full');
  assert.deepEqual(G.styleOf({ opacity: -1, grow: -4 }), { opacity: '0.000', far: '0.000' });
});

test('headOf: the head row names the orb by its model and number, and shows its title only when the title says more', () => {
  const model = { name: 'Fable', full: 'Claude Fable 5' };
  assert.deepEqual(G.headOf({ model, number: 2, title: 'Fable 2' }), { name: 'Fable 2', title: '' });
  assert.deepEqual(G.headOf({ model, number: 2, title: 'Fable' }), { name: 'Fable 2', title: '' });
  assert.deepEqual(G.headOf({ model, number: 2, title: 'Estimates: room quantities' }), { name: 'Fable 2', title: 'Estimates: room quantities' });
  assert.deepEqual(G.headOf({ model, number: 0, title: 'Fable' }), { name: 'Fable', title: '' }, 'an orb with no number is called by its model');
  assert.deepEqual(G.headOf({ model: null, number: 'x', title: 7 }), { name: '', title: '' });
});

test('REACH is the room the glow takes past the glass at rest, and the most a voice adds', () => {
  assert.equal(G.REACH, G.GLOW.blur + G.GLOW.spread);
  assert.ok(G.REACH >= 18 && G.REACH <= 26, 'Sam: a soft glow of about 18 to 26 px');
  assert.ok(G.EDGE === 1.5);
});
