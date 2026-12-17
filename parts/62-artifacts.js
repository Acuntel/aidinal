'use strict';
// Pages orbs make on claude.ai reach Needs you (PT decision 6b): lib/artifact-links.js startWatch hears each open orb's
// terminal (term-data, scanned at most every 250 ms and only its newest part, so a repaint storm costs nothing), the
// main orb's (ctx.hub.termTap()) and each orb's answers on the board at its next status, and adds one line per new
// link, "<orb> made a page for you to review." with Open and Done. The links it told of are kept in the app's own data
// folder (<userData>/artifacts.json), so a repaint, a resize or a resumed session never tells one twice. It stops at quit.
const { startWatch } = require('../lib/artifact-links');

/**
 * Starts the watch and stops it at quit.
 * @param {object} ctx the shell context: bus, dataDir, needs, hub, board, problems
 */
function start(ctx) {
  const watch = startWatch(ctx);
  ctx.bus.on('quit', () => watch.stop());
}

module.exports = { start };
