'use strict';
// hub.html, the main orb's page: its chat as the page draws it (talkHtml), read from the page itself and run here with
// the page's own escaping, so the test follows the page. While the main orb works, 'Working on your message.' sits under
// the message it is answering, never under one that still waits for its turn; a message that waits for an account says
// so at the end. Its spacing, read from its own style: text in a bordered or filled box sits at least 8 px inside it,
// the rows of Needs you stay compact, Everyone and Only mine sit 4 px or more inside their round pill, and the head,
// Needs you, the chat and the box stand apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8');
const WORKING = '<p class="msg working">Working on your message.</p>';
const PAUSED = '<p class="msg you">Your message waits for an account. See Needs you.</p>';

// A function of the page's script, whole, by its name: from its first line to the brace that closes it.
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

function pageTalk() {
  const esc = /^const esc = [^\n]*$/m.exec(PAGE);
  assert.ok(esc, 'hub.html escapes what it draws');
  const source = [esc[0], 'const LINK_ICON = "";', ...['linkLabel', 'msgHtml', 'talkHtml'].map(pageFunction), 'this.talkHtml = talkHtml;'].join('\n');
  const sandbox = {};
  vm.runInNewContext(source, sandbox);
  return sandbox.talkHtml;
}

const msg = (id, who, text, queued = false) => ({ id, who, text, at: id, queued, links: [] });
// The order the page draws: each message by its words, and the working and paused lines by name.
const order = html => [...html.matchAll(/<p class="msg[^"]*">(.*?)<\/p>/g)].map(m => (m[0] === WORKING ? 'WORKING' : m[0] === PAUSED ? 'PAUSED' : m[1].replace(/<[^>]+>/g, '')));

test('while the main orb works, its line sits under the message it is answering, above the ones that wait their turn', () => {
  const talkHtml = pageTalk();
  const chat = [msg(1, 'person', 'Is Brady on the room scan?'), msg(2, 'main', 'Yes. He is on step 2 of 6.'), msg(3, 'phone', 'Then start the summary.', true), msg(4, 'person', 'And the tests.', true)];
  assert.deepEqual(order(talkHtml(chat, true, false)), ['You: Is Brady on the room scan?', 'Yes. He is on step 2 of 6.', 'WORKING',
    'From your phone: Then start the summary.waits for its turn', 'You: And the tests.waits for its turn']);
  assert.deepEqual(order(talkHtml(chat.slice(0, 1), true, false)), ['You: Is Brady on the room scan?', 'WORKING'], 'with none waiting, it is the last line');
  assert.deepEqual(order(talkHtml([chat[2]], true, false)), ['WORKING', 'From your phone: Then start the summary.waits for its turn'], 'never under a message that waits');
});

test('a message that waits for an account says so at the end, and an idle main orb draws only the messages', () => {
  const talkHtml = pageTalk();
  const chat = [msg(1, 'person', 'Check the estimates.'), msg(2, 'main', 'The usage limit was reached.'), msg(3, 'person', 'Try again.', true)];
  assert.deepEqual(order(talkHtml(chat, false, true)), ['You: Check the estimates.', 'The usage limit was reached.', 'You: Try again.waits for its turn', 'PAUSED']);
  assert.deepEqual(order(talkHtml(chat, false, false)), ['You: Check the estimates.', 'The usage limit was reached.', 'You: Try again.waits for its turn']);
  assert.equal(talkHtml(chat, true, true).includes(PAUSED), false, 'working says it all while a turn runs');
});

test('the chat is escaped as the page escapes it', () => {
  const html = pageTalk()([msg(1, 'person', 'Use <b>bold</b> & "quotes".'), msg(2, 'main', '<script>x</script>')], true, false);
  assert.ok(html.includes('You: Use &lt;b&gt;bold&lt;/b&gt; &amp; &quot;quotes&quot;.'), html);
  assert.equal(/<script>|<b>/.test(html), false, html);
});

// ---------- spacing, from the page's own style ----------
const STYLE = (/<style>([^]*?)<\/style>/.exec(PAGE) || [])[1] || '';
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The declarations of the rule with exactly this selector, as { property: value }.
function rule(selector) {
  const found = new RegExp(`(?:^|[\\s;}])${escapeRe(selector)}\\s*\\{([^}]*)\\}`).exec(STYLE);
  assert.ok(found, `hub.html styles ${selector}`);
  return Object.fromEntries(found[1].split(';').map(d => d.split(':')).filter(p => p.length > 1).map(([k, ...v]) => [k.trim(), v.join(':').trim()]));
}

// A padding or margin in px as [top, right, bottom, left], from the last of the rules given that sets it (the cascade
// for an element with all of those classes).
function sides(property, ...selectors) {
  const value = selectors.map(s => rule(s)[property]).filter(Boolean).pop() || '0';
  const n = value.split(/\s+/).map(v => (v === '0' ? 0 : Number((/^(\d+(?:\.\d+)?)px$/.exec(v) || [])[1])));
  assert.ok(n.length <= 4 && n.every(Number.isFinite), `${selectors.join(' then ')} ${property}: ${value}`);
  const [top, right = top, bottom = top, left = right] = n;
  return [top, right, bottom, left];
}
const px = (property, selector) => Number((/^(\d+(?:\.\d+)?)px$/.exec(rule(selector)[property] || '0px') || [])[1]);

test('text in a bordered or filled box sits at least 8 px inside it, and the rows of Needs you stay compact', () => {
  const open = sides('padding', '.line', '.line.open');
  assert.ok(open.every(n => n >= 8), `the open Needs you line, a filled card, holds its text ${open.join(' ')} px from its edge`);
  const reply = sides('padding', '.reply input'), box = sides('padding', '.box');
  assert.ok(reply.every(n => n >= 8), `the answer box holds its words ${reply.join(' ')} px from its border`);
  assert.ok(box.every(n => n >= 8), `the chat box holds its words ${box.join(' ')} px from its border`);
  const views = sides('padding', '.views');
  assert.ok(views.every(n => n >= 3), `Everyone and Only mine sit ${views.join(' ')} px inside their track, as the board draws them`);
  const row = sides('padding', '.line');
  assert.ok(row[0] <= 6 && row[2] <= 6, `a closed line stays a compact row: ${row.join(' ')} px`);
});

// The Workspace board draws the pressed Everyone segment as tall as a Needs you button, with round ends, in a track that
// is round too. Its height here is its line box (font size times line height) and its padding.
test('Everyone and Only mine hold their words 4 px or more inside their pill, and the pill and its track keep round ends', () => {
  const seg = sides('padding', '.views button'), track = sides('padding', '.views')[0];
  assert.ok(seg[0] >= 4 && seg[2] >= 4, `Everyone and Only mine hold their words ${seg[0]} and ${seg[2]} px from the top and bottom of their pill`);
  assert.ok(seg[1] >= 12 && seg[3] >= 12, `Everyone and Only mine hold their words ${seg[1]} and ${seg[3]} px from the ends of their pill`);
  const own = rule('.views button'), height = px('font-size', '.views button') * Number(own['line-height']) + seg[0] + seg[2];
  assert.ok(height > 0, `the pill's height comes from its own style: ${JSON.stringify(own)}`);
  const radius = px('border-radius', '.views button'), outer = px('border-radius', '.views'), trackHeight = height + 2 * track + 2;
  assert.ok(radius >= height / 2, `the pill is ${height} px tall with a ${radius} px radius, so its ends are not round`);
  assert.ok(outer >= trackHeight / 2, `the track is ${trackHeight} px tall with a ${outer} px radius, so its ends are not round`);
});

// ---------- the open square: laid out from the window's size, its corners, and what takes a click ----------
const WATER = require('../lib/water.js');
const LOOK = WATER.readLook({});

// The page's constant, by its name, as written: const NAME = ...;
function pageConst(name) {
  const found = new RegExp(`^const ${name} = [^\\n]*;$`, 'm').exec(PAGE);
  assert.ok(found, `hub.html has const ${name}`);
  return found[0];
}
// The page's own layout and hit tests, run here with lib/water.js as the page loads it.
function pageGeometry() {
  const source = [...['MARGIN', 'LEAST', 'FACE_LEAST', 'SLOP', 'GRIP', 'GRIPS'].map(pageConst), ...['glassOf', 'layoutOf', 'gripAt', 'takes'].map(pageFunction),
    'this.out = { glassOf, layoutOf, gripAt, takes };'].join('\n');
  const sandbox = { WATER };
  vm.runInNewContext(source, sandbox);
  return sandbox.out;
}

test('the glass is the window less 34 px on each side, square by default, and the page lays its water and face out from it', () => {
  const { glassOf, layoutOf } = pageGeometry();
  assert.deepEqual({ ...glassOf(580, 580) }, { w: 512, h: 512 }, 'the 580 window holds today\'s 512 glass, now a square');
  assert.deepEqual({ ...glassOf(828, 588) }, { w: 760, h: 520 }, 'a rectangle after a corner drag');
  assert.deepEqual({ ...glassOf(90, 120) }, { w: 200, h: 200 }, 'never smaller than 200 px a side');
  for (const [w, h] of [[580, 580], [828, 588], [488, 448], [1600, 900], [1600, 1000]]) {
    const l = layoutOf(w, h, LOOK), g = glassOf(w, h), want = WATER.boxView({ look: LOOK, w: g.w, h: g.h, room: 34 }), margin = Math.min(want.margin, 34);
    assert.deepEqual(JSON.parse(JSON.stringify(l.view)), JSON.parse(JSON.stringify({ ...want, margin })), `${w} by ${h}: the water is lib/water.js's box, its swell held inside the window`);
    assert.ok(l.view.reach <= 34 - 1, `${w} by ${h}: the state line stays inside the window (${l.view.reach})`);
    assert.equal(l.band, WATER.bandOf(g.w, g.h));
    assert.equal(l.faceRound, Math.max(4, want.box.round - l.band), 'the face\'s corner is the glass\'s less the band, at least 4 px');
    assert.deepEqual({ ...l.canvas }, { w: g.w + 2 * margin, h: g.h + 2 * margin }, 'the canvas is the glass and its margin on each side, never past the window');
    assert.ok(l.canvas.w <= w && l.canvas.h <= h, `${w} by ${h}: the canvas is no larger than the window`);
  }
  const square = layoutOf(580, 580, LOOK);
  assert.deepEqual([square.view.box.w, square.view.box.h, square.view.box.round, square.band, square.faceRound], [512, 512, 28, 23, 5]);
});

test('a corner grip is a 20 px hit area on each corner of the glass, and nowhere else', () => {
  const { gripAt } = pageGeometry();
  const box = { w: 760, h: 520, round: 28 }, x = box.w / 2, y = box.h / 2;
  assert.equal(gripAt(x + 2, y + 2, box), 'se');
  assert.equal(gripAt(-x - 2, -y - 2, box), 'nw');
  assert.equal(gripAt(x + 2, -y - 2, box), 'ne');
  assert.equal(gripAt(-x - 2, y + 2, box), 'sw');
  assert.equal(gripAt(x + 12, y + 12, box), 'se', 'its outer edge');
  assert.equal(gripAt(x - 8, y - 8, box), 'se', 'its inner edge');
  for (const [px, py] of [[x + 13, y], [x - 9, y - 9], [0, 0], [x, 0], [0, y + 2]]) assert.equal(gripAt(px, py, box), '', `${px}, ${py}`);
});

test('the glass and 10 px round it take a click, and so do the grips; past that, clicks fall through to what is behind', () => {
  const { takes } = pageGeometry();
  const box = { w: 512, h: 512, round: 28 }, x = box.w / 2, y = box.h / 2;
  assert.equal(takes(0, 0, box), true, 'the middle');
  assert.equal(takes(x + 10, 0, box), true, 'within 10 px of a side');
  assert.equal(takes(x + 11, 0, box), false, 'past 10 px of a side');
  assert.equal(takes(0, -y - 11, box), false);
  assert.equal(takes(x, y, box), true, 'the corner of the box, outside the rounded glass, is its grip');
  assert.equal(takes(x + 13, y + 13, box), false, 'past the grip');
});

test('an open main orb is a rounded rectangle: its rim ring, face, Home and Hide follow the corner, and four grips show the resize cursors', () => {
  assert.doesNotMatch(PAGE, /\bcircle\b/i, 'no circle in the page, its words or its drawing');
  assert.doesNotMatch(PAGE, /inCircle|orbView/, 'the hit test and the water are the box\'s');
  assert.match(rule('.blob::before')['border-radius'], /var\(--round\)/, 'the main rim ring is a rounded rectangle round the glass');
  assert.equal(rule('.face')['border-radius'], 'var(--face-round)');
  assert.equal(rule('.face').inset, 'var(--band)', 'the face is the glass inset by the band');
  for (const sel of ['.home', '.hide']) assert.equal(rule(sel)['border-radius'], '7px', `${sel} is a rounded square`);
  for (const sel of ['.blob', '.face', '.home', '.hide']) assert.notEqual(rule(sel)['border-radius'], '50%', sel);
  const grips = [...PAGE.matchAll(/<span class="grip" data-corner="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(grips, ['nw', 'ne', 'sw', 'se']);
  for (const [corner, cursor] of [['nw', 'nwse-resize'], ['se', 'nwse-resize'], ['ne', 'nesw-resize'], ['sw', 'nesw-resize']]) {
    assert.equal(rule(`.grip[data-corner="${corner}"]`).cursor, cursor, corner);
  }
  assert.equal(rule('.grip').width, '20px');
  assert.equal(rule('.grip').height, '20px');
  assert.match(rule('.grip::after').opacity, /^0$/, 'the corner mark shows only on hover');
  assert.ok(/\.grip:hover::after/.test(STYLE), 'the corner mark shows on hover');
});

test('the page drags a grip through the resize doors, at most once a frame, and a double-click makes it square', () => {
  const s = (/<script>\r?\n([^]*?)<\/script>/.exec(PAGE) || [])[1] || '';
  for (const name of ['hub.resize.start', 'hub.resize.drag', 'hub.resize.end', 'hub.resize.square']) assert.ok(s.includes(`'${name}'`), name);
  assert.match(pageFunction('sendSize'), /call\('hub\.resize\.drag', \{ dx: [^,]+, dy: [^,]+, square: /, 'each drag is the whole way since the press, and Shift');
  assert.match(s, /requestAnimationFrame\(sendSize\)/, 'a drag message waits for the next frame');
  assert.match(s, /addEventListener\('dblclick'[^\n]*hub\.resize\.square/, 'a double-click on a grip makes it square');
  assert.match(s, /window\.addEventListener\('resize', sizeWater\)/, 'the page lays itself out again from its new size');
});

test('a grip dragged away and back to where it was pressed sends that place, so the size saved is the one shown', () => {
  const source = ['let sizing = null, sizePending = false; const sent = []; const call = (name, payload) => sent.push([name, payload]);', pageFunction('sendSize'),
    'this.out = { sendSize, sent, hold: s => { sizing = s; }, now: () => sizing };'].join('\n');
  const sandbox = {};
  vm.runInNewContext(source, sandbox);
  const { sendSize, sent, hold, now } = sandbox.out;
  hold({ dx: 0, dy: 0, square: false, sent: [0, 0, false] });
  sendSize();
  assert.equal(sent.length, 0, 'nothing moved yet, nothing sent');
  hold({ ...now(), dx: 40, dy: -25 });
  sendSize();
  assert.deepEqual(JSON.parse(JSON.stringify(sent.pop())), ['hub.resize.drag', { dx: 40, dy: -25, square: false }]);
  hold({ ...now(), dx: 0, dy: 0 });
  sendSize();
  assert.deepEqual(JSON.parse(JSON.stringify(sent.pop())), ['hub.resize.drag', { dx: 0, dy: 0, square: false }], 'back at the press is a place too');
  sendSize();
  assert.equal(sent.length, 0, 'the same place is sent once');
});

test('the head, Needs you, the chat and the box stand apart, with less space under a heading than above it', () => {
  const head = px('padding-bottom', '.head'), rule0 = sides('margin', '.rule'), boxTop = px('margin-top', '.box');
  assert.ok(head >= 12, `the head is ${head} px above Needs you`);
  assert.ok(rule0[0] >= 12 && rule0[2] >= 12, `the rule between Needs you and the chat has ${rule0[0]} and ${rule0[2]} px round it`);
  assert.ok(boxTop >= 12, `the chat box is ${boxTop} px below the chat`);
  const underHeading = sides('margin', '.asks h2')[2];
  assert.ok(underHeading < head && underHeading <= 8, `Needs you's heading has ${underHeading} px under it and ${head} px above it`);
});
