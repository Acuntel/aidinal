'use strict';
// A render helper for round TD's TDP lane (not a screen): the real phone page (phone.html) with the one message box's
// script (/web/phone-compose.js) added right after /web/grow.js, for as long as the page itself does not load it yet
// (TD-INT adds the tag to phone.html and then deletes this helper). A page a screen routes takes none of kit.open's
// injections (tools/render/harness.js), so each injected script goes inline at the head's start, before the page's
// policy, as kit.open would put it. The static server already serves /web/phone-compose.js from web/. It reads no
// phone-term module. Nothing here starts, shows or sends anything.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PATH = '/phone-td';
const GROW_TAG = '<script src="/web/grow.js"></script>';
const COMPOSE_TAG = '<script src="/web/phone-compose.js"></script>';

/**
 * The phone page with the shared box's script tag and the given scripts inline at the head's start.
 * @param {string[]} [inject] page scripts (code, not paths) to run before the page's own
 * @returns {string} the page's HTML
 */
function pageWithCompose(inject = []) {
  const page = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  if (!page.includes(GROW_TAG)) throw new Error('phone.html no longer loads /web/grow.js, so the helper cannot place /web/phone-compose.js after it.');
  const tagged = page.includes(COMPOSE_TAG) ? page : page.replace(GROW_TAG, `${GROW_TAG}\n${COMPOSE_TAG}`);
  const scripts = (Array.isArray(inject) ? inject : []).map(code => `<script>${code}</script>`).join('');
  return tagged.replace(/<head>/i, m => m + scripts);
}

/**
 * Routes GET /phone-td to that page and opens it in a hidden window.
 * @param {object} kit the harness's kit
 * @param {{width?: number, height?: number, background?: string, inject?: string[]}} o as kit.open, with inject as above
 * @returns {Promise<object>} the page
 */
function openWithCompose(kit, o = {}) {
  const inject = Array.isArray(o.inject) ? o.inject : [];
  kit.route(`GET ${PATH}`, () => ({ type: 'text/html', body: pageWithCompose(inject) }));
  return kit.open({ path: PATH, width: o.width, height: o.height, background: o.background });
}

module.exports = { pageWithCompose, openWithCompose, PATH };
