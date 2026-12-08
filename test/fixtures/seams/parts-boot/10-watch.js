'use strict';
// A part for the boot test in test/seams.test.js. It notes what was on disk and in ctx when it started, then adds a
// rules value, a door, menu items and a layout, and listens on the bus.
const fs = require('fs');
const path = require('path');

module.exports = ctx => {
  const generated = path.join(ctx.dataDir, 'generated');
  const saw = { generatedAtStart: fs.existsSync(generated) ? fs.readdirSync(generated) : [], settingsAtStart: ctx.generated.settings, hubAtStart: !!ctx.hub, events: [], clicked: [] };
  ctx.partSaw = saw;
  ctx.rulesVars.add('PART_WORD', 'pelican');
  ctx.doors.handle('part.echo', ['orb'], (payload, caller) => ({ echo: payload, kind: caller.kind, orb: caller.rec ? caller.rec.id : '' }));
  ctx.menus.orb.push({ label: 'Say hello from the part', click: rec => saw.clicked.push(rec ? rec.id : 'none') });
  ctx.layouts.panel = (rec, area) => ({ x: area.x + area.width - 320, y: area.y, width: 320, height: 240 });
  ['orb-open', 'orb-closed', 'orb-ready', 'term-exit', 'status', 'quit'].forEach(name => ctx.bus.on(name, rec => saw.events.push(name + (rec && rec.key ? ' ' + rec.key : ''))));
};
