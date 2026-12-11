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

test('neither page uses an em dash or an exclamation mark in what a person reads', () => {
  for (const [name, html] of [['app.html', APP], ['hub.html', HUB]]) {
    const words = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(words, /—/, name);
    assert.doesNotMatch(words, /[A-Za-z]!/, name);
  }
});
