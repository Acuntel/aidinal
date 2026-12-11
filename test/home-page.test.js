'use strict';
// The Covort home's page (app.html) and the main orb's own page (hub.html), read as text. The home leads with the main
// orb, named Main orb, with its Needs you count and one button through home.main; the orbs now running are sub orbs that
// come forward through home.orb; the model grid is Start a new orb; a Settings entry with a gear and the word, and the
// four entries, open Settings through home.settings; the page reads home.state again on home.changed. The main orb's
// page says Main orb and has a Home button that calls home.show. What the page draws is checked by the render screen
// tools/render/screens/home.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
const HUB = fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8');
const script = html => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');

test('the home is the window called Covort, and it draws itself from lib/home.js before the shell answers', () => {
  assert.match(APP, /<title>Covort<\/title>/);
  for (const src of ['/x/home.js', '/x/water.js', '/x/water-loop.js']) assert.ok(APP.includes(`<script src="${src}"></script>`), src);
  assert.match(script(APP), /window\.AidinalHome/);
  assert.match(script(APP), /homeState\(\{\}\)/);
});

test('the main orb comes first: its own drop, its name, its Needs you count and one button through home.main', () => {
  const at = id => APP.indexOf(`id="${id}"`);
  for (const id of ['mainOrb', 'mainName', 'mainSay', 'needsCount', 'mainStatus', 'mainGo', 'subs', 'entries', 'nodes']) assert.ok(at(id) > 0, id);
  assert.ok(at('mainOrb') < at('subs') && at('subs') < at('nodes'), 'the main orb is not first');
  assert.match(APP, /<h1 class="main-name" id="mainName">Main orb<\/h1>/);
  assert.match(script(APP), /call\('home\.main'\)/);
  assert.match(script(APP), /call\('home\.state'\)/);
});

test('sub orbs come forward through home.orb, and the model grid is Start a new orb', () => {
  assert.match(script(APP), /call\('home\.orb', \{ key/);
  assert.match(APP, /<h2[^>]*id="newHead"[^>]*>Start a new orb<\/h2>/);
  assert.match(APP, /<h2[^>]*id="subsHead"[^>]*>Running now/);
});

test('Settings is reachable from the home: a gear and the word, and the four entries, through home.settings', () => {
  assert.match(APP, /<button[^>]*id="settings"[^>]*>\s*<svg[\s\S]*?<\/svg>\s*Settings\s*<\/button>/);
  assert.match(script(APP), /call\('home\.settings', \{\}\)/);
  assert.match(script(APP), /call\('home\.settings', \{ section/);
  assert.match(script(APP), /dataset\.section/);
});

test('the home reads its state again when the shell says it changed, and the Escape key still puts a question away', () => {
  assert.match(script(APP), /on\('home\.changed'/);
  assert.match(script(APP), /e\.key === 'Escape'/);
});

test('the main orb\'s own window says Main orb and has a Home button that brings the home back', () => {
  assert.match(HUB, /<title>Main orb<\/title>/);
  assert.match(HUB, /<h1 class="title">Main orb<\/h1>/);
  assert.match(HUB, /<button class="home" id="home" type="button"[^>]*aria-label="Open the Covort home[^"]*"/);
  assert.match(script(HUB), /\$\('#home'\)\.addEventListener\('click', \(\) => call\('home\.show'\)\)/);
  assert.doesNotMatch(HUB, />Updates</);
});

// The CSS rule for a selector, as written in the page's style block, alone or first in a list of selectors.
const rule = (html, selector) => { const m = html.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\s*,[^{}]*)?\\s*\\{([^}]*)\\}')); return m ? m[1] : ''; };

test('a cut list of sub orbs fades at the cut edge, and a short window gets the short main card so the list has room', () => {
  for (const sel of ['.sub-list.fade-bottom', '.sub-list.fade-top']) assert.match(rule(APP, sel), /mask-image:linear-gradient/, sel);
  assert.match(APP, /@media \(max-width: 900px\), \(max-height: 700px\)/, 'a narrow or a short window gets the short main card');
  assert.match(script(APP), /function edges\(/);
  assert.match(script(APP), /classList\.toggle\('fade-bottom'/);
  assert.match(script(APP), /\$\('#subs'\)\.addEventListener\('scroll', edges/, 'the fade follows the list as it scrolls');
});

test('a refresh keeps the entries and the sub rows in the page, so focus and a press in progress survive it', () => {
  const s = script(APP), body = name => { const at = s.indexOf(`function ${name}(`); return at < 0 ? '' : s.slice(at, s.indexOf('\n}', at)); };
  assert.ok(body('paintEntries'), 'paintEntries is there');
  assert.doesNotMatch(body('paintEntries'), /replaceChildren/, 'the entries are not rebuilt on each refresh');
  assert.ok(body('paintSubs'), 'paintSubs is there');
  assert.doesNotMatch(body('paintSubs'), /replaceChildren/, 'the sub rows are not rebuilt when one orb changes');
  assert.match(s, /function keepFocus\(/, 'focus goes back to the same entry or row if a move ever drops it');
});

test('the main orb is marked by a steel rim that is no state colour, drawn the same way on the home and on its own window', () => {
  const home = rule(APP, '.main-orb::before'), own = rule(HUB, '.blob::before');
  assert.ok(home && own, 'both pages draw the rim');
  for (const css of [home, own]) {
    assert.match(css, /var\(--main-rim\)/);
    assert.doesNotMatch(css, /#ff8a1f|#c2efd0|255,\s*138,\s*31|194,\s*239,\s*208/i, 'the rim is not orange or mint');
  }
  const token = html => (html.match(/--main-rim:\s*([^;]+);/) || [])[1];
  assert.ok(token(APP), 'the home sets --main-rim');
  assert.equal(token(APP), token(HUB), 'one rim colour on both pages');
  assert.doesNotMatch(script(APP), /IDLE_RING/, 'the quiet main orb is not drawn with an orange ring');
  assert.match(script(APP), /drops\.main\.glow = m\.glow;/, 'the main orb glows for its state only');
});

test('neither page uses an em dash or an exclamation mark in what a person reads', () => {
  for (const [name, html] of [['app.html', APP], ['hub.html', HUB]]) {
    const words = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(words, /—/, name);
    assert.doesNotMatch(words, /[A-Za-z]!/, name);
  }
});
