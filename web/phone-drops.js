// Your orbs on the phone as Brady's water drops (web/phone.js draws them in its orbs part): the row's HTML, each orb's
// name under its drop with how many of its agents and shells run, its whole sentence for a screen reader, and a
// teammate's name in their own colour on their drop's glass; then drawing each drop in its own glass colour with its
// state's ring and light, the working ones on every frame the screen shows while the page is seen and online and
// motion is welcome. With the remote, each own orb's model sits under its name (the page hands orbsHtml the model chip
// module's drawing, PX decision 3). orbsHtml and dropColor are pure. createDrops runs in a page. In a page this is
// window.AidinalPhoneDrops; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const deps = { copy: need('AidinalCopy', '../lib/copy.js'), plainModel: need('AidinalPlainModel', '../lib/plain-model.js') };
  if (!deps.copy) throw new Error('The phone\'s orbs need /x/copy.js, so load it first.');
  const api = build(deps);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneDrops = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(deps) {
  'use strict';
  const { copy, plainModel } = deps;

  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const COLOR = /^#[0-9a-f]{6}$/i;
  const MUTED = '#8fa59a';
  const DROP_COLOR = '#64748B';                 // a drop with no colour known, and the offline drop
  const DIAMETER = 64;            // drawn at 64 for a drop 56 px across on screen, a little sharper than the screen
  const EXTENT = 2;               // the canvas reaches a whole drop's width past the skin, so the glow fades out inside it
  const HALO = Object.freeze({ gap: 5, blur: 18 });   // the state's ring and light, close to the drop as on the board
  const FRAME_MS = 16.667, FRAME_MOST_MS = 100;       // the water moves by the time that passed, a tenth of a second at most
  const WORDS = Object.freeze({ noOrbs: 'No orbs are open in this space.', theirs: 'orb', teammate: 'A teammate' });
  const STATE_WORDS = Object.freeze({ working: 'Working.', question: 'It has a question for you.', keys: 'It waits for a key.',
    failed: 'It stopped.', done: 'Done.', idle: 'Ready.' });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const plain = v => copy.plain(str(v));
  const colorOf = (c, fallback = MUTED) => (COLOR.test(str(c)) ? c : fallback);
  const shortName = name => { const p = plain(name); const head = p.split(':')[0].trim(); return head || p; };

  // ---------- the row ----------

  // The count under an orb, short enough for a quarter of a phone's width: how many of its agents and shells run, or,
  // when none runs, how many are done. The whole sentence ('1 agent and 1 shell running, 1 done') is in its label.
  function countOf(sats) {
    const n = (g, k) => (isObj(sats) && isObj(sats[g]) && Number.isFinite(sats[g][k]) && sats[g][k] > 0 ? Math.floor(sats[g][k]) : 0);
    const running = n('agents', 'running') + n('shells', 'running'), done = n('agents', 'done') + n('shells', 'done');
    if (running) return `${running} running`;
    return done ? `${done} done` : '';
  }

  function orbLabel(o) {
    const whose = o.own ? '' : ` ${plain(o.ownerName)}'s ${WORDS.theirs}.`;
    const counts = plainModel ? plainModel.countsLine(o.sats) : countOf(o.sats);
    const said = `${plain(o.name)}.${whose} ${Object.hasOwn(STATE_WORDS, o.state) ? STATE_WORDS[o.state] : STATE_WORDS.idle}`;
    return counts ? `${said} ${counts[0].toUpperCase()}${counts.slice(1)}.` : said;
  }

  // A teammate's orb carries its owner's name in their own colour on its drop's glass, inside its state ring (Sam,
  // 2026-12-11); yours carry none. The drop's label already says whose it is, so the name is not read twice.
  const ownerHtml = o => (o.own ? '' : `<span class="owner" style="--who:${colorOf(o.color)}" aria-hidden="true">${esc(plain(o.ownerName) || WORDS.teammate)}</span>`);

  // modelOf: the HTML of an own orb's model under its name, or none
  function orbHtml(o, i, modelOf) {
    const count = countOf(o.sats), model = o.own === true && modelOf ? str(modelOf(o, i)) : '';
    return `<li class="orb is-${esc(o.state)}${o.own ? '' : ' theirs'}">`
      + `<button type="button" class="drop" data-act="orb" data-orb="${i}" aria-label="${esc(orbLabel(o))}"><canvas data-drop="${i}" aria-hidden="true"></canvas></button>`
      + `<span class="name">${esc(shortName(o.name))}</span>${model}${ownerHtml(o)}`
      + (count ? `<span class="count" aria-hidden="true">${esc(count)}</span>` : '') + '</li>';
  }

  /**
   * The orbs part: a drop for each orb, or one sentence when none is open. Pure.
   * @param {object} s the state from /api/phone/state
   * @param {{lead?: string, tail?: string, empty?: string, model?: (orb: object, i: number) => string}} [more] HTML from the
   *   page's plug-in: a first and a last tile inside the row, and what follows the sentence when no orb is open; model:
   *   an own orb's model under its name
   * @returns {string}
   */
  function orbsHtml(s, more = {}) {
    const x = isObj(more) ? more : {};
    const orbs = list(isObj(s) ? s.orbs : null).filter(isObj);
    if (!orbs.length) return `<p class="empty">${WORDS.noOrbs}</p>${str(x.empty)}`;
    const modelOf = typeof x.model === 'function' ? x.model : null;
    return `<ul class="orbs">${str(x.lead)}${orbs.map((o, i) => orbHtml(o, i, modelOf)).join('')}${str(x.tail)}</ul>`;
  }

  /**
   * The colour of an orb's drop: its own glass (the colour its computer gave it), else its model's.
   * @param {object|null} orb an orb from /api/phone/state
   * @returns {string} #rrggbb
   */
  function dropColor(orb) {
    if (!isObj(orb)) return DROP_COLOR;
    return colorOf(orb.glass, '') || colorOf(isObj(orb.model) ? orb.model.color : '', DROP_COLOR);
  }

  // ---------- in a page: drawing ----------

  /**
   * The drops of the orbs row and the offline drop, drawn with lib/water.js (window.AidinalWater, read at each draw).
   * @param {{win: Window, doc: Document, reduced: boolean, parts: () => {orbs?: object, net?: object},
   *   orbs: () => object[], live: () => boolean}} o parts: the page's orbs and net parts as they are now; orbs: the
   *   state's orbs now; live: whether the page is online
   * @returns {{drawAll: (onlyWorking?: boolean) => void, loop: () => void}} loop starts or stops the frames that move
   *   the working drops, as the page is now
   */
  function createDrops(o) {
    const x = isObj(o) ? o : {};
    const { win, doc } = x;
    const reduced = x.reduced === true;
    const parts = typeof x.parts === 'function' ? x.parts : () => ({});
    const orbsNow = () => list(typeof x.orbs === 'function' ? x.orbs() : null);
    const live = typeof x.live === 'function' ? x.live : () => false;
    const d = { bodies: new Map(), phase: 0, frame: 0, stamp: 0 };

    function drawOne(canvas, orb, i) {
      const W = win.AidinalWater;
      if (!W || !canvas || typeof canvas.getContext !== 'function') return;
      const g = canvas.getContext('2d');
      if (!g) return;
      const key = orb ? `${orb.owner}:${orb.id}` : 'cold';
      if (!d.bodies.has(key)) d.bodies.set(key, W.waterBody());
      const color = orb ? dropColor(orb) : DROP_COLOR;
      const at = { diameter: DIAMETER, extent: EXTENT, dpr: Math.min(win.devicePixelRatio || 1, 2), phase: d.phase, index: i, color, paused: reduced || !orb, angles: W.ANGLES };
      const points = W.drawWater(g, d.bodies.get(key), at);
      if (orb) W.drawGlow(g, d.bodies.get(key), orb.state, { ...at, ...HALO, points });
    }

    function drawAll(onlyWorking = false) {
      const orbs = orbsNow(), el = parts() || {};
      if (el.orbs) {
        el.orbs.querySelectorAll('canvas[data-drop]').forEach(c => {
          const i = Number(c.dataset.drop), orb = orbs[i];
          if (orb && (!onlyWorking || orb.state === 'working')) drawOne(c, orb, i);
        });
      }
      if (!onlyWorking && el.net) el.net.querySelectorAll('canvas[data-cold]').forEach(c => drawOne(c, null, 0));
    }

    // Frames run only while an orb works, the page is seen and motion is welcome. The working drops are drawn on every
    // frame the screen shows, as smooth as the board's 60 frames a second, and the water moves by the time that passed.
    function loop() {
      const working = orbsNow().some(orb => isObj(orb) && orb.state === 'working') && live();
      const run = working && !doc.hidden && !reduced;
      if (!run) { if (d.frame) win.cancelAnimationFrame(d.frame); d.frame = 0; d.stamp = 0; return; }
      if (d.frame) return;
      const step = now => {
        d.frame = 0;
        d.phase += (d.stamp ? Math.min(now - d.stamp, FRAME_MOST_MS) / FRAME_MS : 1) / 60;
        d.stamp = now;
        drawAll(true);
        loop();
      };
      d.frame = win.requestAnimationFrame(step);
    }

    return Object.freeze({ drawAll, loop });
  }

  return Object.freeze({ orbsHtml, dropColor, createDrops, WORDS, STATE_WORDS, DROP_COLOR });
}));
