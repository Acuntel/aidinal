'use strict';
// Settings > Workspace with the team rows of parts/44-workspace-team.js, rendered hidden (see tools/render/harness.js):
//   ws-create-900.png     not connected: Code repos typed, Private repo for Covort with Create, and New workspace
//   ws-connected-900.png  connected (and -mid.png and -end.png, scrolled): Invite with two code repo toggles, the line to send with
//                         Copy after an invite, the people with Remove, and Also on GitHub
//   ws-connected-520.png  the same at 520 px, where the list of groups becomes tabs
//   ws-remove-armed-900.png  a Remove pressed once: "Press again to remove sam-x"
//   ws-error-nogh-900.png     no GitHub CLI on this computer: Create turned off with its sentence
//   ws-error-scope-900.png    Create pressed with a sign-in that cannot make private repos: the refusal under it
//   ws-error-exists-900.png   Create pressed for a repo that already holds another workspace: the refusal under it
// The rows come from the real part on a made-up computer: a stand-in gh answers from a table (test/fixtures/github),
// ctx.mail keeps workspace.json in memory, and the seed is a stand-in, so nothing runs, nothing is written outside a
// temp folder that is removed after, and no window opens. The workspace part's own rows (Private repo, Connect, Sync,
// the gate, Show and Sync on this computer) are stand-ins in the shape parts/40-sync.js gives them. Every view is
// checked for overflow, cut-off words, its own words, and errors in the page.
const fs = require('fs');
const os = require('os');
const path = require('path');
const configLib = require('../../../lib/config');
const { createBus } = require('../../../lib/parts');
const settingsModel = require('../../../lib/settings-model');
const workspace = require('../../../lib/workspace');
const teamPart = require('../../../parts/44-workspace-team');
const { fakeGh, GH_FILE, SCOPES } = require('../../../test/fixtures/github/fake-gh');

const ROOT = path.join(__dirname, '..', '..', '..');
const HEIGHT = 820;
const SETTLE_MS = 450;
const SCROLL_MS = 200;
const NOW = Date.UTC(2026, 11, 18, 15, 41);
const ORG = 'example-org';
const COVORT = `${ORG}/restomo-covort`;
const K = 'workspace.restomo';
const PAT = Object.freeze({ id: 'pat', name: 'Pat', color: '#8ccbff' });
const options = (...pairs) => pairs.map(([value, label]) => ({ value, label }));

// ---------- the data, from the real part ----------

// The workspace part's rows, in the shape parts/40-sync.js gives them, added as its section and given by ctx.mail.rows
// as it gives them, so the team part places Code repos and Create before Connect as in the app; and the Main orb's
// Space row of the same group. Gives the rows.
function standIns(model, connected) {
  model.addSection({ id: 'main', title: 'Main orb', order: 70, say: 'The main orb holds Needs you, Plain and its terminal. New orbs join the space it shows.', rows: [
    { key: 'main.space', label: 'Space', kind: 'choice', value: 'restomo', options: options(['personal', 'Personal'], ['restomo', 'Restomo']) },
  ] });
  const rows = [
    { key: `${K}.remote`, label: 'Private repo', kind: 'text', value: connected ? `github.com/${COVORT}` : '', placeholder: 'github.com/owner/repo' },
    { key: `${K}.connect`, label: 'Connect', kind: 'button', value: connected ? 'Connect again' : 'Connect', disabled: !connected,
      say: 'Connect signs in to the private repo once, with you here. Windows may ask you to sign in to GitHub.', ...(connected ? {} : { note: 'Type the private repo first, then press Connect.' }) },
    { key: `${K}.state`, label: 'Sync', kind: 'shown', value: connected ? 'Synced at 9:41.' : 'Type the private repo, then press Connect.' },
    { key: `${K}.gate`, label: 'Ship gate', kind: 'choice', value: connected ? 'checks' : '', disabled: !connected,
      options: options(['checks', 'After its checks pass'], ['ask', 'Always ask'], ['owner', 'Each person\'s own rule']), ...(connected ? {} : { note: 'Connect first. The gate is kept in the private repo, for everyone in it.' }) },
    { key: `${K}.show`, label: 'Show', kind: 'choice', value: 'everyone', options: options(['everyone', 'Everyone\'s orbs'], ['mine', 'Only mine']) },
    { key: `${K}.syncOn`, label: 'Sync on this computer', kind: 'toggle', value: true },
  ];
  model.addSection({ id: 'workspace', title: 'Workspace', group: 'workspace', order: 60,
    say: 'The private repo keeps a workspace in step: who is working on what, suggestions, the shared rules, notes and the ship gate.', rows });
  return rows;
}

function connectedWs() {
  return workspace.validate({
    v: 1, id: 'restomo', name: 'Restomo', members: [{ ...PAT, github: 'pat-dev' }, { id: 'lee', name: 'Lee', color: '#e3a6ff', github: 'lee-dev' }],
    shipping: { gate: 'checks' }, projects: [
      { id: 'restomo', remotes: [`github.com/${ORG}/restomo`], checks: ['npm test'], selfChecking: [] },
      { id: 'restomo-ios', remotes: [`github.com/${ORG}/restomo-ios`], checks: [], selfChecking: [] },
    ],
    sync: { branch: 'mailbox' }, inject: { maxChars: 1500 }, invites: [{ github: 'lee-dev', by: 'pat', at: 1, granted: [COVORT, `${ORG}/restomo`] }], updatedBy: 'pat', updatedAt: 1,
  }).workspace;
}

const user = (headers = SCOPES) => ({ status: 200, headers, body: { login: 'pat-dev', name: 'Pat' } });
const repoBody = { full_name: COVORT, private: true, permissions: { admin: true, push: true }, owner: { type: 'Organization', login: ORG } };

// What the stand-in gh answers in each scene: an admin of the org's Covort repo inviting sam-x, unless said.
function tableFor(scene) {
  const base = {
    'GET user': user(scene === 'scope' ? { 'X-Oauth-Scopes': 'gist, read:org' } : SCOPES), [`GET repos/${COVORT}`]: { status: 200, body: repoBody },
    [`GET repos/${COVORT}/collaborators/sam-x`]: { status: 404, body: {} }, [`GET repos/${COVORT}/invitations?per_page=100`]: { status: 200, body: [] },
    [`PUT repos/${COVORT}/collaborators/sam-x`]: { status: 201, body: { id: 7 } }, [`GET repos/${ORG}/restomo/collaborators/sam-x`]: { status: 404, body: {} },
    [`GET repos/${ORG}/restomo`]: { status: 200, body: { ...repoBody, full_name: `${ORG}/restomo` } },
    [`GET repos/${ORG}/restomo/invitations?per_page=100`]: { status: 200, body: [] }, [`PUT repos/${ORG}/restomo/collaborators/sam-x`]: { status: 201, body: { id: 8 } },
    [`GET repos/${COVORT}/collaborators?affiliation=all&per_page=100`]: { status: 200, body: ['pat-dev', 'lee-dev', 'sam-x', 'jo-reads', 'kai-reads'].map(login => ({ login, permissions: { pull: true } })) },
  };
  if (scene !== 'exists') return base;
  const other = { ...connectedWs(), id: 'acme', name: 'Acme' };
  return { ...base, [`GET repos/${COVORT}/contents/workspace.json?ref=main`]: { status: 200, body: JSON.stringify(other) } };
}

// The part on a made-up computer, driven as a person would through the settings model: what each scene shows, and the
// sentence a refused press gave.
async function sceneData(scene, dataDir) {
  const connected = ['connected', 'armed'].includes(scene);
  const box = { ws: connected ? connectedWs() : null };
  const entry = { id: 'restomo', remote: connected ? `github.com/${COVORT}` : '', branch: 'mailbox', show: 'everyone', sync: true, ...(connected ? {} : { repos: [`${ORG}/restomo`, `${ORG}/restomo-ios`] }) };
  const ctx = {
    ROOT, SMOKE: false, dataDir, problems: [], notices: [], bus: createBus(),
    config: { ...configLib.validate({}).config, person: { ...PAT }, computer: 'patpc0a1b', workspaces: [entry] },
    notice(line) { this.notices.push(line); },
    setConfig(next) { const c = configLib.validate(next); if (c.problems.length) throw new Error(c.problems[0]); ctx.config = c.config; return c.config; },
    mail: {
      mainCopy: id => (box.ws && id === 'restomo' ? { dir: dataDir, workspace: box.ws, me: 'pat' } : null),
      connect: async () => {}, change: async (id, edit) => { box.ws = workspace.validate(edit(structuredClone(box.ws))).workspace; },
      rows: id => (id === 'restomo' ? own : []),
    },
  };
  const own = standIns(settingsModel.of(ctx), connected);
  const handle = teamPart.start(ctx, {
    findGh: () => (scene === 'nogh' ? '' : GH_FILE), run: fakeGh(tableFor(scene)), env: () => ({}), now: () => NOW, sleep: async () => {}, copy: () => {},
    source: async () => ({ branch: 'main', commit: 'bc231e94f0a7d2c6185e3b9a40d7f6c2e15a8b03' }), seed: async o => ({ ok: true, added: Object.keys(o.files) }),
  });
  const model = ctx.settings;
  let refused = '';
  if (connected) {
    await handle.look('restomo');
    await model.set(`${K}.give.restomo_ios`, false);
    await model.set(`${K}.inviteWho`, 'sam-x');
    await model.set(`${K}.invite`, true);
    if (scene === 'armed') await model.set(`${K}.remove.usam_x`, true);
  }
  if (scene === 'scope' || scene === 'exists') {
    try { await model.set(`${K}.create`, true); } catch (e) { refused = e.message; }
  }
  return { sections: model.sections(), refused, notices: [...ctx.notices], problems: [...ctx.problems] };
}

// ---------- the page ----------

function shellScript(data, start) {
  const json = JSON.stringify({ data, start }).replace(/</g, '\\u003c');
  return `(() => { const { data, start } = ${json};
    const answers = { 'settings.start': start, 'settings.sections': data.sections, 'settings.commands': { groups: [] } };
    const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
    window.aidinal = {
      call: (name, payload) => Promise.resolve(name === 'settings.set'
        ? { error: data.refused && payload && payload.key === ${JSON.stringify(`${K}.create`)} ? data.refused : 'The render screen saves no settings.' }
        : has(answers, name) ? answers[name] : { error: 'The render screen does not answer ' + name + '.' }),
      on: () => () => {},
    };
  })();`;
}

const drawn = `(() => { const p = document.getElementById('g-workspace'); return Boolean(p && !p.hidden && p.querySelector('.row')); })()`;

async function measure(page) {
  return page.js(`(() => {
    const doc = document.documentElement, pane = document.getElementById('settings');
    const typed = [...pane.querySelectorAll('.field')].map(f => f.value).join(' ');
    return { height: Math.ceil(doc.scrollHeight), overflow: doc.scrollWidth > innerWidth, text: pane.innerText + ' ' + typed,
      clipped: [...pane.querySelectorAll('.label, .shown, .opt, .btn, .say, .note, .refused')].filter(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent) };
  })()`);
}

const pressCreate = `(() => { const b = document.querySelector('.btn[data-key="${K}.create"]'); b.click(); return true; })()`;

// A row brought to the top of the window, for the part of a tall page between its top and its end.
const toRow = key => `(() => { const r = document.querySelector('.row[data-row="${key}"]'); if (!r) return false; window.scrollTo(0, r.getBoundingClientRect().top + scrollY - 24); return true; })()`;

async function shoot(kit, data, { file, width, words, press = false, mid = '' }) {
  const page = await kit.open({ path: '/settings', width, height: HEIGHT, inject: [shellScript(data, { view: 'settings', section: 'workspace' })] });
  await page.until(drawn);
  if (press) {
    await page.js(pressCreate);
    await page.until(`document.querySelectorAll('#settings .refused').length >= 1`);
    await page.js(`document.querySelector('#settings .refused').scrollIntoView({ block: 'center' }); true`);
  }
  await page.wait(SETTLE_MS);
  const seen = await measure(page);
  const shot = await page.shot(file);
  let middle = null;
  if (mid) {
    if (!(await page.js(toRow(mid)))) kit.fail(`${file}: there is no row ${mid} to bring into view.`);
    await page.wait(SCROLL_MS);
    middle = await page.shot(file.replace(/\.png$/, '-mid.png'));
  }
  let end = null;
  if (!press && seen.height > HEIGHT) {
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    await page.wait(SCROLL_MS);
    end = await page.shot(file.replace(/\.png$/, '-end.png'));
  }
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  const what = `${file} at ${width} px`;
  if (seen.overflow) kit.fail(`${what} is wider than its window.`);
  if (seen.clipped.length) kit.fail(`${what} cuts off ${seen.clipped.join(', ')}.`);
  if (errors.length) kit.fail(`${what} logged errors: ${errors.join(' ')}`);
  for (const w of words) if (!String(seen.text).includes(w)) kit.fail(`${what} does not say ${JSON.stringify(w)}.`);
  return { file, width, height: seen.height, files: [shot, middle, end].filter(Boolean).map(s => path.basename(s.file)) };
}

const SCENES = Object.freeze([
  { scene: 'create', file: 'ws-create-900.png', width: 900, words: ['Code repos', `${ORG}/restomo, ${ORG}/restomo-ios`, 'Private repo for Covort', `Makes ${COVORT} as a private repo`, 'New workspace', 'Add'] },
  { scene: 'connected', file: 'ws-connected-900.png', width: 900, mid: `${K}.inviteWho`, words: ['Invite', `Also give them ${ORG}/restomo`, `Also give them ${ORG}/restomo-ios`, 'Send the invitations',
    'Send this to sam-x', 'Join me in Covort', 'Copy the line', 'In Restomo.', 'Invited, not joined yet.', 'Remove', 'Also on GitHub', `jo-reads, kai-reads can read ${COVORT} through ${ORG}.`] },
  { scene: 'connected', file: 'ws-connected-520.png', width: 520, mid: `${K}.joinPrompt`, words: ['Send this to sam-x', 'Also on GitHub'] },
  { scene: 'armed', file: 'ws-remove-armed-900.png', width: 900, mid: `${K}.remove.usam_x`, words: ['Press again to remove sam-x'] },
  { scene: 'nogh', file: 'ws-error-nogh-900.png', width: 900, words: ['Covort uses the GitHub CLI for this, and it is not on this computer.'] },
  { scene: 'scope', file: 'ws-error-scope-900.png', width: 900, press: true, words: ['Your GitHub CLI sign-in cannot make or share private repos.'] },
  { scene: 'exists', file: 'ws-error-exists-900.png', width: 900, press: true, words: [`${COVORT} already holds the Acme workspace.`] },
]);

module.exports = async function workspaceTeamScreen(kit) {
  const results = [];
  for (const spec of SCENES) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-render-team-'));
    let data;
    try { data = await sceneData(spec.scene, dataDir); } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
    if (data.problems.length) kit.fail(`${spec.file}: the settings rows named problems: ${data.problems.join(' ')}`);
    if (spec.press && !data.refused) kit.fail(`${spec.file}: Create was not refused.`);
    results.push({ ...(await shoot(kit, data, spec)), notices: data.notices });
  }
  kit.write('workspace-team.json', { views: results });
  return { views: results.map(r => ({ file: r.file, height: r.height, files: r.files })) };
};
