'use strict';
// Needs you on the phone for artifacts (web/phone-needs.js, PT decision 6): an artifact line opens its claude.ai link
// in a new tab with no opener (Safari hands a claude.ai link to the Claude app when it is installed), still opens while
// the computer is away, and clears with Done; a picture or a PDF mock opens as its own page in a new tab, not in the
// sandboxed viewer; a page mock still opens in the viewer. Pure HTML checks.
const test = require('node:test');
const assert = require('node:assert/strict');
const needsPage = require('../web/phone-needs.js');

const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const SITE = 'https://claude.site/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const base = { kind: 'artifact', title: 'Calendar', tone: '', color: '#5ad1c8', text: 'Calendar made a page for you to review.', detail: '', options: [], buttons: ['dismiss'], opens: [], mock: false, note: '' };
const html = (lines, live = true) => needsPage.needsHtml({ needs: lines, asks: [], orbs: [] }, {}, live);

test('an artifact line opens its link in a new tab with no opener, says where it opens, and clears with Done', () => {
  const out = html([{ ...base, id: 'a1', link: PUBLIC }]);
  assert.ok(out.includes(`<a class="btn primary" href="${PUBLIC}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open`), out);
  assert.match(out, /<p class="line-detail">It opens on claude\.ai\.<\/p>/);
  assert.match(out, /data-act="send" data-id="a1" data-button="dismiss">Done<\/button>/);
  assert.doesNotMatch(out, />Dismiss</, 'Done, not Dismiss, on an artifact line');
  assert.match(html([{ ...base, id: 'a2', link: SITE }]), /It opens on claude\.site\./);
});

test('while the computer is away the link still opens, and Done waits', () => {
  const out = html([{ ...base, id: 'a1', link: PUBLIC }], false);
  assert.ok(out.includes(`href="${PUBLIC}"`));
  assert.match(out, /<button disabled type="button" class="btn" data-act="send" data-id="a1" data-button="dismiss">Done<\/button>/);
});

test('a link that is not https, or holds markup, is never drawn as a link', () => {
  for (const link of ['javascript:alert(1)', 'http://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM', `${PUBLIC}" onclick="x`, 'https://claude.ai/<b>']) {
    const out = html([{ ...base, id: 'a1', link }]);
    assert.doesNotMatch(out, /<a /, link);
    assert.ok(!out.includes('onclick') && !out.includes('claude.ai/<b>') && !out.includes('javascript:'), link);
  }
  assert.doesNotMatch(html([{ ...base, id: 'a1' }]), /<a /, 'no link, no Open');
});

test('a picture or a PDF mock opens as its own page in a new tab; a page mock still opens in the viewer', () => {
  const mock = (id, kind) => ({ ...base, id, kind: 'finished', text: 'Ready.', buttons: [], mock: true, mockKind: kind });
  const out = html([mock('f1', 'picture'), mock('f2', 'pdf'), mock('f3', 'page'), { ...mock('f4', ''), mockKind: undefined }]);
  assert.ok(out.includes('<a class="btn" href="/api/phone/mock/f1" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open picture'), out);
  assert.ok(out.includes('<a class="btn" href="/api/phone/mock/f2" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open PDF'), out);
  assert.match(out, /data-act="mock" data-id="f3" data-button="">Open mock<\/button>/);
  assert.match(out, /data-act="mock" data-id="f4" data-button="">Open mock<\/button>/, 'an older state without a kind is a page');
  const away = html([mock('f1', 'picture')], false);
  assert.doesNotMatch(away, /<a /, 'a file on the computer cannot open while it is away');
  assert.match(away, /<button disabled type="button" class="btn" data-act="mock" data-id="f1" data-button="">Open picture/);
  assert.ok(html([mock('a b"c', 'pdf')]).includes('href="/api/phone/mock/a%20b%22c"'), 'the id is made safe for an address');
});
