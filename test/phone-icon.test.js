'use strict';
// The phone's home-screen icon: iOS takes the apple-touch-icon once, when the app is added, at 180 by 180, and
// fills any transparent pixel with black, so the picture must be exactly that size and carry its own background.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PNG_SIGNATURE = '89504e470d0a1a0a';

function pngHeader(file) {
  const buf = fs.readFileSync(path.join(ROOT, file));
  assert.equal(buf.subarray(0, 8).toString('hex'), PNG_SIGNATURE, `${file} is a PNG`);
  assert.equal(buf.subarray(12, 16).toString('latin1'), 'IHDR', `${file} starts with its header`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('the phone icon is a 180 by 180 PNG, the size iOS asks for', () => {
  assert.deepEqual(pngHeader('web/phone-icon-180.png'), { width: 180, height: 180 });
});

test('the page and the manifest point at that icon', () => {
  const html = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  assert.match(html, /<link rel="apple-touch-icon" href="\/phone-icon-180\.png">/);
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/phone.webmanifest'), 'utf8'));
  assert.ok(manifest.icons.some(i => i.src === '/phone-icon-180.png' && i.sizes === '180x180'));
});

test('the icon is the Covort c with its orb, not the old A', () => {
  const svg = fs.readFileSync(path.join(ROOT, 'icon.svg'), 'utf8');
  assert.match(svg, /<path\b[^>]*\bstroke-linecap="round"/, 'the c is one round-ended stroke');
  assert.match(svg, /<circle\b/, 'the orb at its top end');
  assert.doesNotMatch(svg, /M12 76l26-55/, 'the old A ribbon is gone');
});
