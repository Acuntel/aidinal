'use strict';
// Settings and Context on the remote (web/phone-settings.js, web/phone-context.js, RM5), rendered hidden (see
// tools/render/harness.js) in the Settings sheet as the phone page frames a sheet, at 390 by 844 (an iPhone):
//   remote-settings-account.png      Account: who you are (read only), switching by itself, the slots folder, three
//                                    sign-ins with their usage per model, and pooling one
//   remote-settings-preferences.png  Preferences: Jiggle at 0.65 with its number in Consolas, the work folder read only,
//                                    the orbs' switches, the keys, and the Live panel on (one way: it may not go off)
//   remote-settings-keys.png         the same with Commands open under its row: every key, read only
//   remote-settings-devices.png      Devices: Make a code shown as computer only, and this device's Remove pressed: its
//                                    confirm open under its row
//   remote-settings-workspace.png    Workspace: the space, the ship gate as a segmented choice that may only go to Always
//                                    ask, the private repo read only and Connect as computer only
//   remote-settings-scrolled.png     Preferences scrolled: the title, Close and the groups stay at the top on a solid
//                                    ground, and no row shows over them
//   remote-context-list.png          Context: what every orb is told, in its groups, no full path anywhere
//   remote-context-reader.png        a file opened: its first part with a key hidden and said in words, its links and
//                                    markup as plain text, Previous and Next
// and at 1024 by 768 (an iPad) and 1440 by 900 (another computer's browser), remote-settings-1024.png and
// remote-settings-1440.png: Settings with its groups as a list down the left. The page is a stand-in for the remote's
// plug-in host (RM7): the phone page's own styles, a sheet with Settings and Close, and the module's html, act, change,
// input and submit wired as the plug-in wires them. The routes answer made-up R1, R3, R4 and R5 in the shape RM.md gives;
// nothing listens on the phone port, nothing is paired and Tailscale never runs. Every key, id and path is made up, and
// the key-shaped words are built at run time.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE = Object.freeze({ width: 390, height: 844 });
const WIDE = Object.freeze([{ width: 1024, height: 768 }, { width: 1440, height: 900 }]);
const SETTLE_MS = 450;
const FIELD_MIN_PX = 16;      // a smaller box makes an iPhone zoom the page in when it is tapped
const ROW_MIN_PX = 48;        // D9: every row at least this tall
const MASK = '\u2022'.repeat(8);
const PATH_RE = /(^|[\s"'(=,;])(?:[A-Za-z]:[\\/]|\\\\|\/\/)/;
const ID = Object.freeze({ mine: 'a1b2c3d4e5f6', rules: 'b2c3d4e5f6a1', notes: 'c3d4e5f6a1b2', project: 'd4e5f6a1b2c3', covort: 'e5f6a1b2c3d4', prefs: 'f6a1b2c3d4e5' });

const options = (...pairs) => pairs.map(([value, label]) => ({ value, label }));
const row = (key, label, kind, value, extra = {}) => ({ key, label, kind, value, remote: 'yes', ...extra });
const read = (why, extra = {}) => ({ remote: 'read', why, ...extra });
const GROUPS = Object.freeze([['account', 'Account'], ['preferences', 'Preferences'], ['devices', 'Devices'], ['workspace', 'Workspace'], ['context', 'Context']]);
const answer = (group, sections) => ({ v: 1, group, groups: GROUPS.map(([id, title]) => ({ id, title })), sections, at: Date.now() });

function account() {
  return answer('account', [
    { id: 'person', title: 'You', rows: [row('person', 'Who you are', 'choice', 'sam', { ...read('Who you are decides whose accounts are yours, so it changes at the computer.'),
      dot: '#8ccbff', options: options(['sam', 'Sam'], ['brady', 'Brady']) })] },
    { id: 'accounts', title: 'Accounts', say: 'Each account is a sign-in on this computer. Orbs keep your own settings, rules, skills, agents and memory on every one.', rows: [
      row('accounts.switchAutomatically', 'Switch account by itself', 'toggle', true, { only: [false],
        say: 'When an account runs out, an orb moves to the next account that still has its model. Off, it asks first.' }),
      row('accounts.slotsDir', 'Sign-in slots folder', 'text', '~\\.claude-accounts', read('A folder is picked at the computer, so a share on another computer never gets your files.')),
      row('accounts.slot.a_sam_main', 'Main', 'shown', 'Signed in and ready.', read('', { say: 'Yours. Weekly limit: 42 percent used. Used so far: Opus, 1,204,300 tokens; Sonnet, 88,120 tokens.' })),
      row('accounts.slot.a_sam_2', 'Sam Max 2', 'shown', 'Signed in and ready.', read('', { say: 'Yours, pooled. Weekly limit: 8 percent used. Used so far: Fable, 310,450 tokens.' })),
      row('accounts.slot.a_brady_1', 'Brady Max', 'shown', 'Signed in and ready.', read('', { say: 'Pooled, from Brady. Used so far: Sonnet, 22,400 tokens.' })),
      row('accounts.pool.a_sam_2', 'Pool Sam Max 2', 'toggle', true, { say: 'Your teammates in this workspace can use it once they sign in to it on their computer.' }),
    ] },
  ]);
}

// A command line with a key in it, as the settings route shows it: the key already hidden (lib/redact.js on the computer).
const transcribe = () => `whisper-cli --model base --api-key ${MASK} --file`;

function preferences() {
  return answer('preferences', [
    { id: 'look', title: 'Look', rows: [row('look.jiggle', 'Jiggle', 'slider', 0.65, { min: 0, max: 1.2, step: 0.05, say: 'How much an orb\'s water moves while it works.' })] },
    { id: 'orbs', title: 'Orbs', say: 'How a new orb starts.', rows: [
      row('workdir', 'Work folder', 'text', '~\\Claude', read('Change it on the computer: a folder is picked there.')),
      row('orb.userSettings', 'Use my own Claude Code settings in orbs', 'toggle', true, { say: 'Your own settings.json, hooks and plugins, as in your own terminal.' }),
      row('orb.hookNotices', 'Notices from my own hooks in orbs', 'toggle', false),
      row('orb.todoTools', 'Keep a step list', 'toggle', true, { say: 'An orb keeps its plan as steps, shown as blocks in Plain.' }),
    ] },
    { id: 'keys', title: 'Keys', rows: [
      row('engine.talkKey', 'Talk key', 'shown', 'Hold Left Alt', read('', { say: 'LocalFlow\'s own key, set on the computer.' })),
      row('voice.transcribe.cmd', 'Mouse-hold command', 'shown', transcribe(), read('')),
      row('shortcuts.runAhk', 'Key helper', 'toggle', true, { say: 'Runs the small helper that gives the orbs their keys.' }),
      row('commands', 'Commands', 'button', 'Show every key', { ...read(''), press: 'commands', say: 'Every key and gesture, in one list.' }),
    ] },
    { id: 'live', title: 'Computer use', rows: [
      row('live.enabled', 'Shrink an orb to a corner while it drives the screen', 'toggle', true, { only: [true], say: 'The corner panel with Stop shows while an orb drives the screen.' }),
      row('live.corner', 'Corner', 'choice', 'br', { options: options(['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']) }),
    ] },
  ]);
}

function devices(computerId) {
  return answer('devices', [
    { id: 'computer', title: 'This computer', rows: [
      row('devices.computer.name', 'Name', 'shown', 'STUDIO-PC', read('')),
      row('devices.computer.id', 'Computer id', 'shown', computerId, read('', { say: 'How your teammates\' computers know this one.' })),
      row('devices.computer.dictation', 'Dictation', 'shown', 'LocalFlow', read('')),
    ] },
    { id: 'phone', title: 'Phone', say: 'Your paired devices reach Covort through your tailnet only, never the open internet.', rows: [
      row('phone.connect', 'Connect your phone', 'shown', 'Connected', read('', { say: 'Tailscale runs on this computer. Your phone is in your tailnet. HTTPS certificates are on.' })),
      row('phone.pair', 'Pair another device', 'button', 'Make a code', { remote: 'computer', why: 'Pairing happens at the computer, so one lost device can never add another.' }),
      row('phone.enabled', 'Phone page', 'toggle', true, { only: [false], confirm: 'Turn off phone access? Every paired device loses Covort until it is turned on again at the computer.',
        say: 'Off, no paired device can reach Covort.' }),
      row('phone.remove.d1', 'iPhone', 'button', 'Remove', { self: true, say: 'Seen just now.', confirm: 'Remove this device? It signs out at once and pairs again only with a new code from the computer.' }),
      row('phone.remove.d2', 'iPad', 'button', 'Remove', { say: 'Last seen 2 hours ago.', confirm: 'Remove iPad? It signs out at once.' }),
    ] },
    { id: 'peers', title: 'Teammates\' computers', rows: [row('devices.peer.n0', 'Brady\'s computer', 'shown', 'Online, working', read('', { dot: '#e3a6ff' }))] },
  ]);
}

function workspace() {
  return answer('workspace', [
    { id: 'main', title: 'Main orb', say: 'New orbs join the space the main orb shows.', rows: [
      row('main.space', 'Space', 'choice', 'restomo', { options: options(['personal', 'Personal'], ['restomo', 'Restomo']) }),
      row('main.account', 'Account', 'shown', 'Main', read('', { say: 'A usage limit offers the next account in Needs you.' })),
      row('main.model', 'Model', 'shown', 'Fable', read('', { say: 'Switch it from the model menu beside Main orb. It keeps its chat.' })),
    ] },
    { id: 'workspace', title: 'Restomo', say: 'The private repo keeps a workspace in step: who is working on what, suggestions, the shared rules, notes and the ship gate.', rows: [
      row('workspace.restomo.gate', 'Ship gate', 'choice', 'checks', { only: ['ask'],
        options: options(['checks', 'After its checks pass'], ['ask', 'Always ask'], ['owner', 'Each person\'s own rule']) }),
      row('workspace.restomo.remote', 'Private repo', 'text', 'github.com/example/restomo-space',
        read('A new address disconnects the workspace until Connect, which happens at the computer.')),
      row('workspace.restomo.connect', 'Connect', 'button', 'Connect again', { remote: 'computer', why: 'Change it on the computer: it opens a GitHub sign-in there.' }),
      row('workspace.restomo.state', 'Sync', 'shown', 'Synced at 9:41.', read('')),
      row('workspace.restomo.show', 'Show', 'choice', 'everyone', { options: options(['everyone', 'Everyone\'s orbs'], ['mine', 'Only mine']) }),
      row('workspace.restomo.syncOn', 'Sync on this computer', 'toggle', true),
    ] },
  ]);
}

const COMMANDS = Object.freeze({ v: 1, groups: [
  { title: 'Orbs', items: [{ keys: ['Hold Left Alt'], say: 'Talk to the orb under the mouse.' }, { keys: ['Right Alt'], say: 'Ask the main orb.' }, { keys: ['Esc'], say: 'Stop what an orb is doing.' }] },
  { title: 'Windows', items: [{ keys: ['Ctrl', 'Shift', 'O'], say: 'Bring every orb forward.' }, { keys: ['Ctrl', '='], say: 'Make an orb bigger.' }] },
] });

const CONTEXT = Object.freeze({ v: 1, groups: [
  { id: 'personal', title: 'Only you', say: 'Read by every orb you start, on every account.', empty: 'Nothing here yet.', items: [
    { id: ID.mine, kind: 'instructions', label: 'Your instructions', note: 'Read first, by every orb.', where: '~\\.claude\\CLAUDE.md', changed: '2 days ago', size: '1.2 KB' },
    { id: ID.rules, kind: 'rule', label: 'Rule: common/coding-style.md', where: '~\\.claude\\rules\\common\\coding-style.md', changed: 'today', size: '24 KB' },
    { id: ID.prefs, kind: 'prefs', label: 'Your Covort preferences', note: 'Written from your settings for every orb.', where: 'Covort', changed: 'just now', size: '640 B' },
    { id: 'missing', kind: 'missing', label: 'Your memory', note: 'There is no memory file for the work folder yet.' },
  ] },
  { id: 'projects', title: 'Where your orbs work', say: 'Read by an orb working in that folder.', empty: 'No project folders yet.', items: [
    { id: ID.project, kind: 'project', label: 'estimates: CLAUDE.md', where: '~\\Claude\\estimates\\CLAUDE.md', changed: 'yesterday', size: '2.1 KB',
      orbs: [{ name: 'Estimates: room quantities', color: '#7fd1c7' }, { name: 'Fable 2', color: '#e7b77a' }] },
  ] },
  { id: 'workspace-restomo', title: 'Everyone in Restomo', say: 'Shared with your teammates through the private repo.', empty: 'Nothing is shared yet.', items: [
    { id: ID.notes, kind: 'notes', label: 'Brady\'s notes', who: 'Brady', person: { color: '#e3a6ff' }, where: 'D:\\share\\people\\brady\\MEMORY.md', changed: 'an hour ago', size: '3 KB' },
  ] },
  { id: 'covort', title: 'From Covort', say: 'Covort adds these to every orb.', empty: 'Nothing yet.', items: [
    { id: ID.covort, kind: 'generated', label: 'Rules for every orb', where: 'Covort', changed: 'today', size: '4 KB' },
  ] },
] });

// Your instructions, as R5 answers its first part: a key already hidden on the computer, a link, a Markdown link and a
// script line that must stay plain text.
function instructions() {
  const text = ['# How I like to work', '', '## Ship by default', 'Make it live, then report in short: what changed, what was checked, and what is worth knowing.', '',
    '## Test account', `The practice sign-in uses ${MASK} while it is in the sandbox.`, '', '## Links', 'Docs: [the land script](javascript:alert(1))',
    '<a href="javascript:alert(2)">Open the board</a>', '<script>alert(3)</script>', 'Status page: https://example.com/status'].join('\n');
  return { id: ID.mine, part: 0, parts: 2, lines: 31, hidden: 1, text };
}

// The page: the phone page's own CSP and styles, the two modules, and the stand-in host.
function hostPage() {
  const phone = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const csp = (phone.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/) || [''])[0];
  const css = (phone.match(/<style>[\s\S]*?<\/style>/) || [''])[0];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${csp}<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
    + `<meta name="color-scheme" content="dark"><title>Covort</title>${css}</head><body class="has-sheet"><main id="host"></main>`
    + '<script src="/web/phone-context.js"></script><script src="/web/phone-settings-look.js"></script><script src="/web/phone-settings.js"></script>'
    + '<script src="/web/phone-nav-look.js"></script><script src="/render/remote-host.js"></script></body></html>';
}

// The plug-in host, as page script: a page object with ui, setUi, get, post, load and sending; the sheet drawn again on
// every change with its place kept; taps, slides and forms handed to the module. window.__rm drives it from the screen.
function hostScript() {
  const S = window.AidinalPhoneSettings, host = document.getElementById('host');
  const call = async (url, init) => { const r = await fetch(url, { cache: 'no-store', ...init }); let json = null; try { json = await r.json(); } catch { json = null; } return { status: r.status, json }; };
  const page = {
    ui: { rm: {} }, drawn: 0,
    setUi(patch) { page.ui = { ...page.ui, ...patch }; draw(); },
    get: url => call(url),
    post: (url, body) => call(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    load() {}, sending: run => run(),
  };
  function draw() {
    const was = host.querySelector('.sheet'), top = was ? was.scrollTop : 0;
    host.innerHTML = '<div class="sheet is-remote is-settings" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><h2 id="sheet-h">Settings</h2>'
      + `<button type="button" class="btn" data-act="close">Close</button></div>${S.html(null, page.ui)}</div>`;
    host.querySelector('.sheet').scrollTop = top;
    page.drawn += 1;
  }
  S.style(document); window.AidinalPhoneNavLook.style(document);
  host.addEventListener('click', e => { const t = e.target.closest('[data-act^="rm-"]'); if (t) S.act(page, t); });
  host.addEventListener('change', e => S.change(page, e.target));
  host.addEventListener('input', e => S.input(page, e.target));
  host.addEventListener('submit', e => { e.preventDefault(); S.submit(page, e.target); });
  window.__rm = { page, open: group => S.load(page, group) };
  draw();
}

function routes(kit, computerId) {
  const byGroup = { account, preferences, devices: () => devices(computerId), workspace, context: () => answer('context', []) };
  kit.route('GET /remote-settings', () => ({ type: 'text/html', body: hostPage() }));
  kit.route('GET /render/remote-host.js', () => ({ type: 'text/javascript', body: `(${hostScript.toString()})();` }));
  kit.route('GET /api/phone/settings', url => {
    const g = url.searchParams.get('group');
    return Object.prototype.hasOwnProperty.call(byGroup, g) ? byGroup[g]() : { status: 400, body: { error: 'There is no such group.' } };
  });
  kit.route('POST /api/phone/settings', () => ({ status: 403, body: { error: 'The render screen saves no settings.' } }));
  kit.route('GET /api/phone/commands', () => COMMANDS);
  kit.route('GET /api/phone/context', () => CONTEXT);
  kit.route(`GET /api/phone/context/${ID.mine}`, () => instructions());
}

// Runs in the page: overflow, words cut off, fonts, fields, rows under 48 px, the groups' place, and everything it says.
const MEASURE = `(() => {
  const sheet = document.querySelector('.sheet'), at = s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
  const font = s => { const e = document.querySelector(s); return e ? getComputedStyle(e).fontFamily : ''; };
  const cut = [...document.querySelectorAll('.rs-label, .rs-say, .rs-value, .rs-why, .rs-opt, .rs-item, .rs-sec-h, .rs-pane-say, .rc-label, .rc-note, .rc-where, .rc-title, .rc-h span, .btn, .rs-confirm p, .rc-text')]
    .filter(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.slice(0, 60));
  // the terminal's own typing line (data-zoom-held) is let off only while the viewport tag holds maximum-scale=1 (PZ C6)
  const held = ((document.querySelector('meta[name=viewport]') || {}).content || '').includes('maximum-scale=1');
  const small = [...document.querySelectorAll('input:not([type=range]), select, textarea')].filter(e => parseFloat(getComputedStyle(e).fontSize) < ${FIELD_MIN_PX} && !(held && e.hasAttribute('data-zoom-held'))).map(e => e.className);
  const short = [...document.querySelectorAll('.rs-row')].filter(e => e.getBoundingClientRect().height < ${ROW_MIN_PX} - 0.5).map(e => e.dataset.row);
  const seg = at('.rs-seg'), pane = at('.rs-pane');
  return { overflow: sheet ? sheet.scrollWidth > sheet.clientWidth + 1 : true, text: document.body.innerText, cut, small, short,
    fonts: { heading: font('.rs-sec-h, .rc-h, .rc-title'), body: getComputedStyle(document.body).fontFamily, number: font('.rs-out, .rc-count') },
    groups: seg && pane ? { left: seg.right <= pane.left + 1, rowHeight: Math.round(seg.height) } : null };
})()`;

async function shoot(kit, page, file) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(MEASURE);
  const shot = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  return { file, shot, seen, errors };
}

function judge(kit, r, words, layout) {
  const { seen } = r;
  if (seen.overflow) kit.fail(`${r.file}: the sheet is wider than the window.`);
  if (seen.cut.length) kit.fail(`${r.file}: words are cut off: ${seen.cut.join(' | ')}.`);
  if (seen.small.length) kit.fail(`${r.file}: these boxes are under ${FIELD_MIN_PX} px, so an iPhone zooms in: ${seen.small.join(', ')}.`);
  if (seen.short.length) kit.fail(`${r.file}: these rows are under ${ROW_MIN_PX} px: ${seen.short.join(', ')}.`);
  if (!/Georgia/.test(seen.fonts.heading) || !/Segoe UI/.test(seen.fonts.body)) kit.fail(`${r.file}: the fonts are ${JSON.stringify(seen.fonts)}.`);
  if (PATH_RE.test(seen.text)) kit.fail(`${r.file}: a full path shows: ${(seen.text.match(/.{0,20}(?:[A-Za-z]:[\\/]|\\\\).{0,20}/) || [''])[0]}.`);
  if (/[\u2014!]/.test(seen.text)) kit.fail(`${r.file}: the page shows an em dash or an exclamation mark.`);
  words.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${r.file}: the page does not say ${JSON.stringify(w)}.`); });
  if (layout === 'wide' && !(seen.groups && seen.groups.left)) kit.fail(`${r.file}: the groups are not a list down the left: ${JSON.stringify(seen.groups)}.`);
  if (layout === 'narrow' && !(seen.groups && !seen.groups.left && seen.groups.rowHeight < 60)) kit.fail(`${r.file}: the groups are not a row of tabs: ${JSON.stringify(seen.groups)}.`);
  if (r.errors.length) kit.fail(`${r.file}: the page logged errors: ${r.errors.join(' ')}`);
}

const drawnGroup = g => `(() => { const s = window.__rm.page.ui.rm.settings || {}; return Boolean(s.view && s.view.group === '${g}' && document.querySelector('.rs-sec')); })()`;
const tap = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`;
const scrollTo = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.scrollIntoView({ block: 'center' }); return true; })()`;

async function group(kit, page, g, file, words, before) {
  await page.js(`window.__rm.open('${g}'); document.querySelector('.sheet').scrollTop = 0; true`);
  await page.until(drawnGroup(g));
  if (before) await before();
  const r = await shoot(kit, page, file);
  judge(kit, r, words, 'narrow');
  return r;
}

async function phoneShots(kit) {
  const page = await kit.open({ path: '/remote-settings', width: PHONE.width, height: PHONE.height, background: '#0a0f0e' });
  await page.until('Boolean(window.__rm)');
  const shots = [
    await group(kit, page, 'account', 'remote-settings-account.png', ['Settings', 'Account', 'Who you are', 'Sam', 'Switch account by itself', 'Sign-in slots folder', 'Brady Max', '1,204,300']),
    await group(kit, page, 'preferences', 'remote-settings-preferences.png', ['Jiggle', '0.65', 'Work folder', 'Change it on the computer: a folder is picked there.', 'Keep a step list']),
  ];
  const jiggle = await page.js("getComputedStyle(document.querySelector('.rs-out')).fontFamily");
  if (!/Consolas/.test(jiggle)) kit.fail(`remote-settings-preferences.png: the slider's number is in ${jiggle}, not Consolas.`);
  shots.push(await group(kit, page, 'preferences', 'remote-settings-keys.png', ['Commands', 'Hide the keys', 'Hold Left Alt', 'Loosen it at the computer.'], async () => {
    await page.js(tap('[data-act="rm-set-keys"]'));
    await page.until("Boolean(document.querySelector('.rc-cap'))");
    await page.js(scrollTo('[data-row="commands"]'));
  }));
  shots.push(await group(kit, page, 'devices', 'remote-settings-devices.png', ['Make a code', 'Pairing happens at the computer, so one lost device can never add another.', 'This device',
    'Remove this device? It signs out at once and pairs again only with a new code from the computer.', 'Cancel'], async () => {
    await page.js(tap('[data-act="rm-set-press"][data-key="phone.remove.d1"]'));
    await page.until("Boolean(document.querySelector('.rs-confirm'))");
    await page.js(scrollTo('.rs-confirm'));
  }));
  const pair = await page.js("(() => { const b = document.querySelector('[data-row=\"phone.pair\"] button'); return b ? b.disabled : null; })()");
  if (pair !== true) kit.fail('remote-settings-devices.png: Make a code is not drawn disabled, as computer only.');
  shots.push(await group(kit, page, 'workspace', 'remote-settings-workspace.png', ['Ship gate', 'After its checks pass', 'Always ask', 'Loosen it at the computer.', 'Connect again',
    'Change it on the computer: it opens a GitHub sign-in there.'], () => page.js(scrollTo('[data-row="workspace.restomo.gate"]'))));
  shots.push(await scrolledShot(kit, page));
  shots.push(...await contextShots(kit, page));
  page.close();
  return shots;
}

// Runs in the page: scrolled, the title and Close stay at the very top on a solid ground, the groups right under them,
// and no row shows over either, at either edge.
const STAYS = `(() => {
  const at = s => document.querySelector(s).getBoundingClientRect(), bar = at('.sheet-bar'), tabs = at('.rs-groups'), close = at('[data-act="close"]');
  const inside = (x, y, sel) => { const e = document.elementFromPoint(x, y); return Boolean(e && e.closest(sel)); };
  const sheet = document.querySelector('.sheet'), mid = sheet.clientWidth / 2, edge = sheet.getBoundingClientRect().left + sheet.clientWidth - 3;   // the sheet's own scroll bar is not a row
  if (document.querySelector('.sheet').scrollTop < 200) return { ok: false, why: 'the sheet did not scroll' };
  if (Math.round(bar.top) !== 0 || close.top < 0) return { ok: false, why: 'the title bar is at ' + bar.top + ' and Close at ' + close.top };
  if (Math.abs(tabs.top - bar.bottom) > 1.5) return { ok: false, why: 'the groups are at ' + tabs.top + ', not under the title bar at ' + bar.bottom };
  for (const y of [1, 6, bar.bottom - 2]) if (!inside(mid, y, '.sheet-bar')) return { ok: false, why: 'something shows over the title bar at ' + y };
  for (const x of [2, mid, edge]) if (!inside(x, tabs.bottom - 3, '.rs-groups')) return { ok: false, why: 'a row shows in the groups at ' + x };
  return { ok: true };
})()`;

async function scrolledShot(kit, page) {
  await page.js("window.__rm.open('preferences'); true");
  await page.until(drawnGroup('preferences'));
  await page.js("document.querySelector('.sheet').scrollTop = 420; true");
  const r = await shoot(kit, page, 'remote-settings-scrolled.png');
  judge(kit, r, ['Settings', 'Close', 'Preferences'], 'narrow');
  const stay = await page.js(STAYS);
  if (!stay.ok) kit.fail(`remote-settings-scrolled.png: ${stay.why}.`);
  return r;
}

async function contextShots(kit, page) {
  await page.js(tap('[data-act="rm-set-group"][data-group="context"]'));
  await page.until("Boolean(document.querySelector('.rc-group'))");
  await page.js("document.querySelector('.sheet').scrollTop = 0; true");
  const listed = await shoot(kit, page, 'remote-context-list.png');
  judge(kit, listed, ['Context', 'Only you', 'Your instructions', 'Where your orbs work', 'Estimates: room quantities', 'Everyone in Restomo', 'Brady', 'brady\\MEMORY.md'], 'narrow');
  await page.js(tap(`[data-act="rm-ctx-read"][data-id="${ID.mine}"]`));
  await page.until("Boolean(document.querySelector('.rc-text'))");
  const reader = await shoot(kit, page, 'remote-context-reader.png');
  judge(kit, reader, ['Your instructions', 'Open it in your editor on the computer to change it.', 'Hidden, as it looks like a key', '<script>alert(3)</script>',
    '[the land script](javascript:alert(1))', 'Part 1 of 2', 'Next'], 'narrow');
  const live = await page.js("document.querySelectorAll('.rc-text a, .rc-text script, .rc-text [href]').length");
  if (live !== 0) kit.fail(`remote-context-reader.png: ${live} live links or scripts are drawn in the file.`);
  return [listed, reader];
}

async function wideShots(kit) {
  const shots = [];
  for (const size of WIDE) {
    const page = await kit.open({ path: '/remote-settings', width: size.width, height: size.height, background: '#0a0f0e' });
    await page.until('Boolean(window.__rm)');
    await page.js("window.__rm.open('preferences'); true");
    await page.until(drawnGroup('preferences'));
    const r = await shoot(kit, page, `remote-settings-${size.width}.png`);
    judge(kit, r, ['Settings', 'Preferences', 'Look, orbs and keys', 'Jiggle', 'Corner'], 'wide');
    shots.push(r);
    page.close();
  }
  return shots;
}

module.exports = async function remoteSettingsScreen(kit) {
  routes(kit, `pc${crypto.randomBytes(3).toString('hex')}`);
  const shots = [...await phoneShots(kit), ...await wideShots(kit)];
  const summary = shots.map(r => ({ file: path.basename(r.file), width: r.shot.width, height: r.shot.height, fonts: r.seen.fonts, groups: r.seen.groups }));
  kit.write('remote-settings.json', { shots: summary });
  return { shots: summary };
};
