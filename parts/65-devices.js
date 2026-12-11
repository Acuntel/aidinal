'use strict';
// Devices in settings: this computer, and each teammate's computer from the workspace mailbox, in the Devices group
// beside the phone page and its paired phones (parts/60-phone.js). The rows come from lib/device-rows.js and are read
// again each time the settings page asks, so a teammate going offline shows the next time the page reads its sections
// (it does whenever its window gets focus). Teammates come from ctx.mail.peers (parts/40-sync.js) for every workspace
// in config.json, one line for each computer. Nothing here writes a file or starts a program.
const os = require('os');
const settingsModel = require('../lib/settings-model');
const deviceRows = require('../lib/device-rows');

const GROUP = 'devices';
const ORDER = Object.freeze({ computer: 72, teammates: 84 });
const SAY = Object.freeze({
  teammates: 'From the workspace mailbox. A computer is online while it has written there in the last few minutes.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');

function hostnameOf(read) {
  try { return str(read()); } catch { return ''; }
}

const spacesOf = config => (isObj(config) && Array.isArray(config.workspaces) ? config.workspaces : [])
  .map(w => (isObj(w) ? str(w.id) : '')).filter(Boolean);

function peersIn(mail, space) {
  try {
    const got = mail.peers(space);
    return Array.isArray(got) ? got.filter(isObj) : [];
  } catch { return []; }
}

// Every teammate's computer in every workspace, once each: where one shows in two workspaces, the later beat wins.
function peersNow(ctx) {
  const mail = ctx.mail;
  if (!isObj(mail) || typeof mail.peers !== 'function') return [];
  const all = spacesOf(ctx.config).flatMap(space => peersIn(mail, space));
  const latest = all.reduce((m, p) => {
    const id = `${str(p.person)}@${str(p.computer)}`;
    const had = m.get(id);
    return !had || (Number(p.beat) || 0) > (Number(had.beat) || 0) ? new Map([...m, [id, p]]) : m;
  }, new Map());
  return [...latest.values()];
}

function computerFacts(ctx, d) {
  const config = isObj(ctx.config) ? ctx.config : {};
  return { hostname: hostnameOf(d.hostname), computer: str(config.computer), person: isObj(config.person) ? config.person : {}, engine: isObj(ctx.engine) ? ctx.engine : null };
}

/**
 * Starts the devices part: the This computer and Teammates' computers sections in the Devices group.
 * @param {object} ctx the shell context
 * @param {{now?: () => number, hostname?: () => string}} [deps] stand-ins for tests: the clock and this computer's name
 * @returns {void}
 */
function start(ctx, deps = {}) {
  const d = { now: Date.now, hostname: () => os.hostname(), ...(isObj(deps) ? deps : {}) };
  const model = settingsModel.of(ctx);
  model.addSection({ id: 'computer', title: 'This computer', group: GROUP, order: ORDER.computer, rows: () => deviceRows.computerRows(computerFacts(ctx, d)) });
  model.addSection({ id: 'teammates', title: "Teammates' computers", group: GROUP, order: ORDER.teammates, say: SAY.teammates,
    rows: () => deviceRows.teammateRows(peersNow(ctx), d.now()) });
}

module.exports = { start };
