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
// Every line, as the Needs you page lists them (PX decision 2: the home shows the most relevant one).
const html = (lines, live = true) => needsPage.pageHtml({ needs: lines, asks: [], orbs: [] }, {}, live);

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

test('a picture or a PDF mock is a button that opens its own page; a page mock still opens in the viewer', () => {
  const mock = (id, kind) => ({ ...base, id, kind: 'finished', text: 'Ready.', buttons: [], mock: true, mockKind: kind });
  const out = html([mock('f1', 'picture'), mock('f2', 'pdf'), mock('f3', 'page'), { ...mock('f4', ''), mockKind: undefined }]);
  assert.match(out, /<button type="button" class="btn" data-act="mock-file" data-id="f1" data-button="">Open picture<svg/);
  assert.match(out, /<button type="button" class="btn" data-act="mock-file" data-id="f2" data-button="">Open PDF<svg/);
  assert.match(out, /data-act="mock" data-id="f3" data-button="">Open mock<\/button>/);
  assert.match(out, /data-act="mock" data-id="f4" data-button="">Open mock<\/button>/, 'an older state without a kind is a page');
  assert.doesNotMatch(out, /href="\/api\/phone\/mock/, 'never a link that needs the app\'s cookie in a new tab');
  assert.match(html([mock('f1', 'picture')], false), /<button disabled type="button" class="btn" data-act="mock-file" data-id="f1"/, 'it waits while the computer is away');
});

// ---------- opening a picture or a PDF: the keyed address, which needs no cookie, in a new tab ----------
const ORIGIN = 'https://pc.example.ts.net:8443';
const KEY = 'AbCdEfGhIjKlMnOpQrStUv';
function opener({ redirectTo, tab = true, fails = false } = {}) {
  const calls = { fetch: [], open: [], replaced: [], closed: 0, aborted: 0 };
  const theTab = tab ? { opener: {}, location: { replace: u => calls.replaced.push(u) }, close: () => { calls.closed += 1; } } : null;
  let ui = { errors: {}, busy: {} };
  const win = {
    location: { origin: ORIGIN },
    AbortController: class { constructor() { this.signal = {}; } abort() { calls.aborted += 1; } },
    open: (...args) => { calls.open.push(args); return args[0] === 'about:blank' ? theTab : null; },
    fetch: (url, init) => { calls.fetch.push([url, init]); return fails ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, redirected: true, url: redirectTo }); },
  };
  const page = { win, get ui() { return ui; }, setUi: patch => { ui = { ...ui, ...patch }; } };
  return { page, calls, theTab, ui: () => ui };
}

test('Open picture asks for the keyed address with the app\'s own cookie, then opens that address in the tab it opened at the tap', async () => {
  const keyed = `/api/phone/mock/f1/${KEY}/sync-states.png`;
  const o = opener({ redirectTo: `${ORIGIN}${keyed}` });
  await needsPage.openFile(o.page, 'f1');
  assert.deepEqual(o.calls.open[0], ['about:blank', '_blank'], 'the tab opens at the tap, so no blocker stops it');
  assert.equal(o.calls.fetch[0][0], '/api/phone/mock/f1');
  assert.equal(o.calls.fetch[0][1].credentials, 'same-origin');
  assert.deepEqual(o.calls.replaced, [`${ORIGIN}${keyed}`], 'the opened address is the keyed one, which needs no cookie');
  assert.equal(o.theTab.opener, null, 'the new tab cannot reach this page');
  assert.equal(o.calls.aborted, 1, 'the file itself is not downloaded here');
});

test('without a tab of its own (a blocker said no), the keyed address opens in a new tab with no opener', async () => {
  const keyed = `/api/phone/mock/f2/${KEY}/plan.pdf`;
  const o = opener({ redirectTo: `${ORIGIN}${keyed}`, tab: false });
  await needsPage.openFile(o.page, 'f2');
  assert.deepEqual(o.calls.open[1], [`${ORIGIN}${keyed}`, '_blank', 'noopener,noreferrer']);
});

test('a start that is not the keyed address, from elsewhere, or a failed ask opens nothing and says so', async () => {
  for (const redirectTo of [`${ORIGIN}/api/phone/mock/f1`, `https://evil.example.com/api/phone/mock/f1/${KEY}/x.png`, `${ORIGIN}/api/phone/mock/f9/${KEY}/x.png`,
    `${ORIGIN}/api/phone/mock/f1/short/x.png`]) {
    const o = opener({ redirectTo });
    await needsPage.openFile(o.page, 'f1');
    assert.deepEqual(o.calls.replaced, [], redirectTo);
    assert.equal(o.calls.closed, 1, 'the blank tab closes');
    assert.equal(o.ui().errors.f1, needsPage.WORDS.fileClosed, redirectTo);
  }
  const off = opener({ fails: true });
  await needsPage.openFile(off.page, 'f1');
  assert.equal(off.ui().errors.f1, needsPage.WORDS.unreachable);
  assert.equal(off.calls.closed, 1);
});
