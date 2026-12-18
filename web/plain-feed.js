// The Plain feed drawn from data: the items lib/plain-feed.js wire() gives (your own orb, in the orb and on your phone),
// or fromStatus() of an orb's public status (a teammate's orb: never the words its owner typed). render(state) gives the
// HTML: what you asked as one line, each step a short line with a dot (mint finished, orange failed, hollow running), a
// plan as a row of real blocks with "4 of 7", background work in place, a question in orange with its choices, and each
// turn's summary with the time and tokens it took. merge() takes a newer part of the feed (the event 'feed'). Nothing
// here reads the page or the clock, so tests run it under Node; everything shown is escaped. In a page, createView()
// keeps the feed in an element: it follows the newest line unless the person scrolled up (then the round Jump to the
// newest line button brings it back, with a dot once new lines come: jumpHtml, showJump), and while the orb works a small drop of its own water (lib/water.js) jiggles at the foot beside the step it is
// on (createLoader; under reduced motion it only swells), or beside only "Waiting for free memory." while a step waits
// for memory (draw's memoryWait, CTX decision 12). The main orb's page draws it whole (render's whole): each
// answer in full with its links as buttons (data-link, which the page opens), who sent each message, and Earlier at the
// top, the older messages from before its terminal (MT). In a page this is window.AidinalPlainFeed.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPlainFeed = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const MAX_ITEMS = 300;
  const BLOCKS_MOST = 12;                 // a longer plan or workflow is drawn on 12 blocks
  const DONE_SHOWN = 8;                   // a teammate's newest finished lines
  const WORK_SHOWN = 4;                   // a teammate's newest finished helpers
  const AT_END_PX = 20;                   // about one screen line: this close to the bottom still follows the newest line
  const RUNNING = 'running';
  const KIND_WORD = Object.freeze({ workflow: 'Workflow', agent: 'Agent' });
  const END_WORD = Object.freeze({ done: 'done', failed: 'failed', stopped: 'stopped' });
  const WORDS = Object.freeze({
    restart: 'Restart Claude Code', restartSay: 'Start Claude Code in this orb again.', jump: 'Jump to the newest line',
    choose: 'Choose an answer in the terminal.', answer: 'Answer in the box below.', plan: 'Plan', log: 'What it did',
    earlier: 'Earlier', phone: 'From your phone', open: 'Open', memoryWait: 'Waiting for free memory.',
  });
  const LINKS_MOST = 8;                   // links drawn under one answer
  // A claude.ai artifact link (lib/artifact-links.js), named on its button by where it opens, never by its id.
  const ARTIFACT_PAGE = /^https:\/\/(?:claude\.ai|claude\.site)\/(?:artifact|artifacts|public\/artifacts)\/[A-Za-z0-9-]{22,36}\/?$/i;
  const EARLIER_MOST = 40;                // older messages drawn under Earlier
  const LINK_ICON = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M4 1H1v8h8V6M6 1h3v3M9 1L4.5 5.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
  const ANSWER_FROM = Object.freeze(['main', 'hub']);
  const LOADER = Object.freeze({ diameter: 15, extent: 1.42, samples: 40, kick: 0.055, kickEveryMs: 1500, kickMoreMs: 1100, dprTop: 2 });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const isItem = i => isObj(i) && typeof i.id === 'string' && i.id !== '' && typeof i.k === 'string';
  const dotOf = d => (['ok', 'bad', 'run', 'stop'].includes(d) ? d : 'ok');
  const stateDot = st => (st === RUNNING ? 'run' : st === 'done' ? 'ok' : 'bad');

  // ---------- one item ----------

  function blocksHtml(n, of) {
    const total = num(of);
    if (!total) return '';
    const done = Math.min(num(n), total), shown = Math.min(total, BLOCKS_MOST), lit = Math.round((done / total) * shown);
    const cells = Array.from({ length: shown }, (_, i) => `<i${i < lit ? ' class="on"' : ''}></i>`).join('');
    return `<span class="fd-bar"><span class="fd-blocks" aria-hidden="true">${cells}</span><span class="fd-num">${done} of ${total}</span></span>`;
  }

  function askHtml(i, mine) {
    const options = list(i.options).filter(o => typeof o === 'string' && o);
    const opts = options.length ? `<ol class="fd-opts">${options.map(o => `<li>${esc(o)}</li>`).join('')}</ol>` : '';
    const hint = i.open === true && mine ? `<p class="fd-hint">${esc(options.length ? WORDS.choose : WORDS.answer)}</p>` : '';
    return `<div class="fd-ask${i.open === true ? ' open' : ''}"><p class="fd-q">${esc(i.text)}</p>${opts}${hint}</div>`;
  }

  // Running: its kind, its label and its blocks. Ended: how it ended in the same place ("Agent done: Review the diff").
  function bgHtml(i) {
    const ended = i.state !== RUNNING, label = str(i.label);
    const kind = `${KIND_WORD[i.kind] || KIND_WORD.agent}${ended ? ` ${END_WORD[i.state] || END_WORD.done}` : ''}${ended && label ? ':' : ''}`;
    return `<div class="fd-bg ${stateDot(i.state)}"><span class="fd-kind">${esc(kind)}</span>${label ? `<span class="fd-label">${esc(label)}</span>` : ''}${blocksHtml(i.n, i.of)}</div>`;
  }

  /**
   * A link's short name on its button: a page, a picture or a file by its own name, a site by its address.
   * @param {string} link
   * @returns {string}
   */
  function linkLabel(link) {
    if (ARTIFACT_PAGE.test(str(link))) return `${str(link).split('/')[2].toLowerCase()} page`;   // a page an orb made on claude.ai
    const s = str(link), name = s.replace(/[?#].*$/, '').split(/[\\/]/).filter(Boolean).pop() || s;
    return /^https?:/.test(s) && name.includes('.') && !/\.(html?|png|pdf)$/i.test(name) ? s.replace(/^https?:\/\//, '').slice(0, 40) : name;
  }

  function linksHtml(links) {
    const shown = list(links).filter(l => typeof l === 'string' && l).slice(0, LINKS_MOST);
    if (!shown.length) return '';
    const one = l => `<button type="button" class="fd-link" data-link="${esc(l)}" title="${esc(l)}">${esc(WORDS.open)} ${esc(linkLabel(l))}${LINK_ICON}</button>`;
    return `<div class="fd-links">${shown.map(one).join('')}</div>`;
  }

  // A turn's end: its summary, or drawn whole (the main orb's answer in full, with its links), and the time it took.
  function endHtml(i, s) {
    const text = str(i.text), meta = str(i.meta), whole = isObj(s) && s.whole === true, links = linksHtml(i.links);
    if (!text && !meta && !links) return '';
    return `<div class="fd-end ${dotOf(i.dot)}">${text ? `<p class="fd-sum${whole ? ' fd-whole' : ''}">${esc(text)}</p>` : ''}${links}`
      + `${meta ? `<p class="fd-meta">${esc(meta)}</p>` : ''}</div>`;
  }

  // Drawn whole, a message from your phone says so.
  const whoHtml = (i, s) => (s.whole && i.who === 'phone' ? `<span class="fd-who">${esc(WORDS.phone)}</span>` : '');

  const ITEM = Object.freeze({
    you: (i, s) => (s.mine && str(i.text) ? `<p class="fd-you" title="${esc(i.text)}">${whoHtml(i, s)}${esc(i.text)}</p>` : ''),
    step: i => (str(i.text) ? `<p class="fd-st ${dotOf(i.dot)}">${esc(i.text)}</p>` : ''),
    plan: i => (num(i.of) ? `<div class="fd-plan"><span class="fd-label">${esc(str(i.title) || WORDS.plan)}</span>${blocksHtml(i.n, i.of)}</div>` : ''),
    bg: i => bgHtml(i),
    ask: (i, s) => (str(i.text) ? askHtml(i, s.mine) : ''),
    end: (i, s) => endHtml(i, s),
  });

  // Earlier: the main orb's older messages ({who, text, links}), yours and its answers, above the feed.
  function earlierHtml(earlier) {
    const msgs = list(earlier).filter(m => isObj(m) && str(m.text)).slice(-EARLIER_MOST);
    if (!msgs.length) return '';
    const own = { mine: true, whole: true };
    const one = m => (ANSWER_FROM.includes(m.who) ? endHtml({ dot: 'ok', text: m.text, links: m.links }, own) : ITEM.you({ text: m.text, who: m.who }, own));
    return `<section class="fd-earlier" aria-label="${esc(WORDS.earlier)}"><p class="fd-head">${esc(WORDS.earlier)}</p>${msgs.map(one).join('')}</section>`;
  }

  /**
   * The feed's HTML.
   * @param {{items?: object[], mine?: boolean, ended?: boolean, skip?: string, empty?: string, whole?: boolean,
   *   earlier?: Array<{who: string, text: string, links?: string[]}>}} state items: wire items; mine: your own orb,
   *   whose lines may show what you typed and how to answer; ended: Claude Code is not running after it ran, so Restart
   *   shows; skip: the running step the drop at the foot stands for; empty: what an empty feed says; whole: the main
   *   orb's page (answers in full with their links, a message from your phone says so); earlier: drawn at the top
   * @returns {string}
   */
  function render(state) {
    const s = isObj(state) ? state : {};
    const opts = { mine: s.mine === true, whole: s.whole === true };
    const lines = list(s.items).filter(isItem).filter(i => i.id !== s.skip).map(i => (Object.hasOwn(ITEM, i.k) ? ITEM[i.k](i, opts) : '')).filter(Boolean);
    const again = s.ended === true ? `<p class="fd-again"><button type="button" class="fd-restart" data-act="restart" title="${esc(WORDS.restartSay)}">${esc(WORDS.restart)}</button></p>` : '';
    const before = earlierHtml(s.earlier);
    if (!lines.length && !again && !before) return str(s.empty) ? `<p class="fd-empty">${esc(s.empty)}</p>` : '';
    return before + lines.join('') + again;
  }

  // ---------- the feed's data ----------

  /**
   * The feed with a newer part of it: the part's items replace everything from the id it starts at, its running work
   * lines replace theirs in place, and lines held here that are newer than the part stay at its end.
   * @param {object[]} items what is held
   * @param {{from?: string, items?: object[], live?: object[]}|object[]} part an event 'feed', or a whole feed
   * @returns {object[]}
   */
  function merge(items, part) {
    const have = list(items).filter(isItem);
    const p = Array.isArray(part) ? { items: part, from: part.length ? part[0].id : '' } : isObj(part) ? part : {};
    const incoming = list(p.items).filter(isItem);
    if (!incoming.length) return Array.isArray(part) || isObj(part) ? [] : have;
    const ids = new Set(incoming.map(i => i.id)), at = str(p.from) ? have.findIndex(i => i.id === p.from) : -1;
    const lastT = incoming[incoming.length - 1].t;
    const before = at >= 0 ? have.slice(0, at) : have.filter(i => i.t < incoming[0].t && !ids.has(i.id));
    const after = have.filter(i => !ids.has(i.id) && i.t > lastT && !before.includes(i));
    const live = new Map(list(p.live).filter(isItem).map(i => [i.id, i]));
    return [...before, ...incoming, ...after].map(i => live.get(i.id) || i).slice(-MAX_ITEMS);
  }

  /**
   * The step the feed is on now: its newest step running in the foreground and its words, or null. A command left
   * running in the background (bg) stays in its own place and never speaks for the drop.
   * @param {object[]} items
   * @returns {{id: string, words: string}|null}
   */
  function nowOf(items) {
    const all = list(items);
    for (let i = all.length - 1; i >= 0; i -= 1) {
      const x = all[i];
      if (!isItem(x)) continue;
      if (x.k === 'end') return null;
      if (x.k === 'step' && x.dot === 'run' && x.bg !== true) return { id: x.id, words: str(x.text) };
    }
    return null;
  }

  /**
   * Whether the newest turn is still open: its you line came after the last end line (every turn starts on one, with no
   * words when Covort typed it). With no turn known it counts as open.
   * @param {object[]} items
   * @returns {boolean}
   */
  function turnOpen(items) {
    const all = list(items);
    for (let i = all.length - 1; i >= 0; i -= 1) {
      if (!isItem(all[i])) continue;
      if (all[i].k === 'end') return false;
      if (all[i].k === 'you') return true;
    }
    return true;
  }

  // Words of a public status that read as plain words: no path, no file, no code mark.
  const plainOnly = t => { const s = str(t).replace(/\s+/g, ' ').trim(); return !s || /[\\/`{}<>|$]|\.[A-Za-z0-9]{1,5}\b|^\W/.test(s) ? '' : s; };
  // A helper's own words, or a workflow's name (lib/hook-run.js workflowSay), without the words every one starts with.
  const helperLabel = say => plainOnly(str(say).replace(/^(?:asking a helper|running a workflow):\s*/i, '')).replace(/^running a workflow$/i, '');

  function workItems(sats) {
    const work = list(sats).filter(x => isObj(x) && (x.kind === 'agent' || x.kind === 'workflow'));
    const running = work.filter(x => x.state === RUNNING).map((x, i) => ({ id: `w${i}`, t: 0, k: 'bg', kind: x.kind, label: helperLabel(x.say), state: RUNNING, n: 0, of: 0 }));
    const ended = work.filter(x => x.state !== RUNNING).slice(0, WORK_SHOWN).reverse().map((x, i) => {
      const label = helperLabel(x.say);
      return { id: `x${i}`, t: 0, k: 'step', dot: x.state === 'done' ? 'ok' : 'bad', text: `${KIND_WORD[x.kind]} ${END_WORD[x.state] || 'done'}${label ? `: ${label}` : ''}` };
    });
    return [...ended, ...running];
  }

  /**
   * A feed from an orb's public status (lib/status.js publicView, as the mailbox or the phone carries a teammate's):
   * what it finished, its plan, its helpers, what it does now, a question or a failure. Never the words its owner typed.
   * @param {object} status
   * @returns {object[]}
   */
  function fromStatus(status) {
    const s = isObj(status) ? status : {};
    const done = list(s.done).map(plainOnly).filter(Boolean).slice(-DONE_SHOWN).map((text, i) => ({ id: `d${i}`, t: 0, k: 'step', dot: 'ok', text }));
    const step = isObj(s.step) && num(s.step.of) ? [{ id: 'p', t: 0, k: 'plan', title: '', n: Math.min(num(s.step.n), num(s.step.of)), of: num(s.step.of) }] : [];
    const doing = s.state === 'working' && plainOnly(s.doing) ? [{ id: 'now', t: 0, k: 'step', dot: 'run', text: plainOnly(s.doing) }] : [];
    const asked = str(s.question) && (s.waiting === 'question' || s.state === 'question')
      ? [{ id: 'q', t: 0, k: 'ask', text: s.question, options: list(s.options).filter(o => typeof o === 'string'), open: true }] : [];
    const failed = str(s.mainFailed) || (s.state === 'failed' ? str(s.failed) : '');
    // The turn's summary (lib/status.js publicView keeps it plain); one that still holds a path or code mark stays out.
    const summary = str(s.summary).replace(/\s+/g, ' ').trim(), said = summary && !/[\\/`{}<>]/.test(summary) ? summary : '';
    return [...done, ...step, ...workItems(s.satellites), ...doing, ...asked, ...(said ? [{ id: 'sum', t: 0, k: 'end', dot: 'ok', text: said, meta: '' }] : []),
      ...(failed ? [{ id: 'f', t: 0, k: 'end', dot: 'bad', text: failed, meta: '' }] : [])];
  }

  /**
   * Whether a scrolled box shows its end, so new lines should keep it there.
   * @param {{scrollTop: number, clientHeight: number, scrollHeight: number}} box
   * @returns {boolean}
   */
  const atEnd = box => !isObj(box) || num(box.scrollHeight) - num(box.clientHeight) - Number(box.scrollTop || 0) <= AT_END_PX;

  // ---------- in a page ----------

  /**
   * The drop at the feed's foot: a small drop of the orb's own water that jiggles while the orb works, knocked gently now
   * and then, in its own frame loop; under reduced motion it is drawn still and swells (a CSS animation). Its clock and
   * frames are given, so tests run it under Node.
   * @param {{canvas: object, water: object, color: Function, still: Function, jiggle: Function, raf: Function, caf: Function,
   *   random?: Function, dpr?: Function}} deps
   * @returns {{set: (on: boolean) => void, running: () => boolean}}
   */
  function createLoader(deps) {
    const d = isObj(deps) ? deps : {};
    if (!d.canvas || !isObj(d.water) || typeof d.raf !== 'function') throw new Error('The drop needs a canvas, the water and a frame clock.');
    const water = d.water, g = d.canvas.getContext('2d'), angles = water.makeAngles(LOADER.samples), rnd = typeof d.random === 'function' ? d.random : Math.random;
    let body = water.waterBody(), mode = 'off', frame = 0, stamp = 0, phase = 0, kickAt = 0;
    const paint = paused => water.drawWater(g, body, { diameter: LOADER.diameter, extent: LOADER.extent, dpr: Math.min(typeof d.dpr === 'function' ? d.dpr() : 1, LOADER.dprTop),
      phase, index: 0, color: d.color(), paused, angles });
    function tick(t) {
      if (mode !== 'move') { frame = 0; return; }
      const dt = stamp ? Math.max(0, Math.min(2, (t - stamp) / 16.667)) : 1;
      stamp = t; phase += dt / 60;
      if (t >= kickAt) { body = water.disturb(body, rnd() * water.TAU, LOADER.kick * d.jiggle() / 0.4, {}); kickAt = t + LOADER.kickEveryMs + rnd() * LOADER.kickMoreMs; }
      body = water.stepBody(body, { x: 0, y: 0 }, dt, { jiggle: d.jiggle() });
      paint(false);
      frame = d.raf(tick);
    }
    // off, still (reduced motion: drawn once, the swell is CSS) or move (its own frames)
    function set(want) {
      const calm = Boolean(d.still());
      if (d.canvas.classList) d.canvas.classList.toggle('calm', calm);
      const next = want !== true ? 'off' : calm ? 'still' : 'move';
      if (next === mode) return;
      mode = next;
      if (frame && typeof d.caf === 'function') d.caf(frame);
      frame = 0; stamp = 0;
      if (mode === 'still') paint(true);
      if (mode === 'move') frame = d.raf(tick);
    }
    return { set, running: () => Boolean(frame), mode: () => mode };
  }

  const STYLE_ID = 'fd-style';
  const STYLE = [
    '.fd{display:flex;flex-direction:column;max-width:74ch}',
    '.fd p{margin:0}',
    '.fd-faded{-webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 18px);mask-image:linear-gradient(to bottom,transparent 0,#000 18px)}',
    '.fd-empty{margin:6px 0 0;color:#8fa59a}',
    '.fd-you{position:relative;margin:14px 0 4px;color:#eef2ed;font-weight:600;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}',
    '.fd-you:first-child{margin-top:0}',
    '.fd-st,.fd-bg{position:relative;padding-left:14px;margin:1px 0 2px;color:#b8c8bf;font-size:calc(12px * var(--k, 1));line-height:1.36}',
    '.fd-st::before,.fd-bg::before{content:"";position:absolute;left:2px;top:calc(.68em - 3px);width:6px;height:6px;border-radius:50%;box-sizing:border-box}',
    '.fd-st.ok::before,.fd-bg.ok::before{background:#c2efd0}',
    '.fd-st.bad::before,.fd-bg.bad::before{background:#ff8a1f}',
    '.fd-st.run::before,.fd-bg.run::before{border:1.5px solid #c2efd0}',
    '.fd-st.stop::before{background:#6f8f80}',
    '.fd-st.bad{color:#ffc79a}',
    '.fd-plan,.fd-bg{display:flex;flex-wrap:wrap;align-items:center;column-gap:5px;row-gap:1px;min-width:0}',
    '.fd-plan{margin:5px 0 4px;color:#d5e0d9;font-size:calc(12px * var(--k, 1))}',
    '.fd-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.fd-kind{flex:none;color:#9fb4ac}',
    '.fd-bg .fd-label{color:#d5e0d9}',
    // In a narrow feed (the smallest glass, a phone) a plan's or a workflow's name keeps its line whole and its blocks
    // and count go under it, to the right; a name cut with an ellipsis is one too long for the line by itself.
    '.fd-bar{flex:none;display:flex;align-items:center;gap:5px;margin-left:auto}',
    '.fd-blocks{flex:none;display:flex;gap:2px;padding-left:8px}',
    '.fd-blocks i{width:8px;height:6px;border-radius:1.5px;background:#26332e;box-shadow:inset 0 0 0 1px #4a5f55}',
    '.fd-blocks i.on{background:#c2efd0;box-shadow:none}',
    '.fd-num,.fd-meta{flex:none;font-family:Consolas,monospace;font-size:calc(10.5px * var(--k, 1));color:#9fb4ac;font-variant-numeric:tabular-nums}',
    '.fd-ask{margin:6px 0 4px;color:#d5e0d9}',
    '.fd-ask.open .fd-q{color:#ff8a1f}',
    '.fd-opts{margin:3px 0 2px;padding-left:1.5em;color:#d5e0d9}',
    '.fd-hint{margin-top:2px !important;color:#8fa59a;font-size:calc(11.5px * var(--k, 1))}',
    '.fd-end{margin:6px 0 2px}',
    '.fd-sum{color:#d5e0d9}',
    '.fd-end.bad .fd-sum{color:#ff8a1f}',
    '.fd-meta{margin-top:2px !important;color:#8fa59a}',
    '.fd-again{margin:8px 0 4px !important}',
    '.fd-restart{padding:3px 12px 4px;border-radius:11px;border:1px solid #3b5346;background:#1e3028;color:#eef2ed;font:inherit;cursor:pointer}',
    '.fd-restart:hover{border-color:#fff}',
    '.fd-restart:focus-visible,.fd-latest:focus-visible{outline:2px solid #c2efd0;outline-offset:2px}',
    '.fd-now{display:flex;align-items:center;gap:6px;margin:3px 0 1px;min-height:22px;color:#b8c8bf;font-size:calc(12px * var(--k, 1))}',
    '.fd-now[hidden]{display:none}',
    '.fd-drop{flex:none;width:22px;height:22px;margin-left:-3px}',
    '.fd-drop.calm{animation:fd-swell 2.4s ease-in-out infinite alternate}',
    '@keyframes fd-swell{from{transform:scale(.9)}to{transform:scale(1.04)}}',
    '.fd-doing{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    // Jump to the newest line (TB decision 3): a round button at the bottom right of a feed or a terminal, there only
    // while the view is scrolled up. In a feed its bar sticks to the foot of the view and takes no room; over a
    // terminal it sits in the view's corner. Hidden, it is unseen and out of the tab order; it comes and goes by its
    // opacity and a small rise, and a mint dot says new output came while it was scrolled up.
    '.jump-bar{position:sticky;bottom:0;height:0;z-index:3;pointer-events:none}',
    '.jump-bar.is-over{position:absolute;right:0;bottom:0;width:0}',
    '.jump{position:absolute;right:6px;bottom:10px;display:grid;place-items:center;width:30px;height:30px;padding:0;border-radius:50%;border:1px solid #3b5346;',
    'background:rgba(14,21,19,.94);color:#d5e0d9;cursor:pointer;pointer-events:auto;touch-action:manipulation;',
    'box-shadow:0 7px 16px -7px rgba(0,0,0,.8),inset 0 1px 0 rgba(255,255,255,.06);opacity:0;visibility:hidden;transform:translateY(6px) scale(.9);',
    'transition:opacity .2s cubic-bezier(.16,1,.3,1),transform .28s cubic-bezier(.16,1,.3,1),visibility 0s linear .28s,border-color .15s ease,background-color .15s ease}',
    '.jump::before{content:"";position:absolute;inset:-7px;border-radius:50%}',
    '.jump.is-on{opacity:1;visibility:visible;transform:none;transition-delay:0s}',
    '.jump:hover{border-color:#6f8f80;background:#142019;color:#eef2ed}.jump:active{transform:translateY(1px)}',
    '.jump:focus-visible{outline:2px solid #c2efd0;outline-offset:2px}',
    '.jump svg{width:15px;height:15px}',
    '.jump-dot{position:absolute;top:-1px;right:-1px;width:9px;height:9px;border-radius:50%;background:#c2efd0;box-shadow:0 0 0 2px #0a0f0e;',
    'transform:scale(0);transition:transform .22s cubic-bezier(.16,1,.3,1)}',
    '.jump.has-dot .jump-dot{transform:scale(1)}',
    '@media (prefers-reduced-motion:reduce){.jump,.jump-dot{transition:none}}',
    // The main orb's page: answers in full, their links as buttons, a message from your phone marked, and Earlier.
    '.fd-whole{white-space:pre-wrap;color:#e3ebe6;line-height:1.45}',
    '.fd-who{margin-right:7px;color:#9fb4ac;font-weight:400;font-size:calc(11px * var(--k, 1))}',
    '.fd-links{display:flex;flex-wrap:wrap;gap:5px;margin:7px 0 2px}',
    '.fd-link{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:3px 10px 4px;border-radius:11px;border:1px solid #3b5346;background:rgba(255,255,255,.03);',
    'color:#d5e0d9;font:inherit;font-size:calc(11.5px * var(--k, 1));cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.fd-link svg{flex:none;width:9px;height:9px}',
    '.fd-link:hover{border-color:#b9f4cf;color:#eef2ed;background:rgba(255,255,255,.06)}',
    '.fd-link:focus-visible{outline:2px solid #c2efd0;outline-offset:2px}',
    '.fd-earlier{margin:0 0 12px;padding-bottom:12px;border-bottom:1px solid #22302a}',
    // A message on its way from the phone (web/phone-sheet.js): dimmed until the computer takes it; one that failed keeps
    // its words, and Try again under them is a full-size tap target.
    '.fd-pending.is-sending{opacity:.6}',
    '.fd-pending.is-failed{margin:14px 0 4px}.fd-pending.is-failed:first-child{margin-top:0}.fd-pending.is-failed .fd-you{margin:0}',
    '.fd-retry{display:flex;align-items:center;gap:7px;min-height:44px;margin:-6px 0 -10px;padding:0;border:0;background:none;color:#ffc79a;font:inherit;font-size:calc(12px * var(--k, 1));text-align:left;cursor:pointer}',
    '.fd-retry::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:#ff8a1f}',
    '.fd-retry:hover{color:#ffe0c4}.fd-retry:focus-visible{outline:2px solid #c2efd0;outline-offset:2px;border-radius:4px}',
    '.fd-head{margin:0 0 4px !important;color:#8fa59a;font-size:calc(11px * var(--k, 1))}',
  ].join('');

  /**
   * Adds the feed's styles to a document once.
   * @param {Document} doc
   */
  function style(doc) {
    if (!doc || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function' || !doc.head || doc.getElementById(STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
  }

  // A down arrow, drawn in the page's own stroke.
  const DOWN = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 4.5v10.7M5.2 10.6l4.8 4.8 4.8-4.8" fill="none" stroke="currentColor" '
    + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CLASS = /^[a-z][a-z0-9-]{0,30}$/;

  /**
   * The Jump to the newest line button (TB decision 3), hidden until showJump shows it: in a feed in a bar that sticks to
   * the foot of the view, or over a terminal ('over') in the view's corner. Its taps carry data-act="jump".
   * @param {string} [cls] one more class for the button
   * @param {''|'over'} [where]
   * @returns {string}
   */
  function jumpHtml(cls = '', where = '') {
    const more = CLASS.test(str(cls)) ? ` ${cls}` : '';
    return `<div class="jump-bar${where === 'over' ? ' is-over' : ''}"><button type="button" class="jump${more}" data-act="jump" aria-label="${esc(WORDS.jump)}" `
      + `title="${esc(WORDS.jump)}" tabindex="-1">${DOWN}<i class="jump-dot" aria-hidden="true"></i></button></div>`;
  }

  /**
   * Shows the button while its view is scrolled up (on), with its dot when new output came meanwhile; hidden it has no
   * dot and is out of the tab order.
   * @param {HTMLElement|null} button
   * @param {{on?: boolean, dot?: boolean}} o
   */
  function showJump(button, o) {
    if (!isObj(button) || !isObj(button.classList)) return;
    const on = isObj(o) && o.on === true;
    button.classList.toggle('is-on', on);
    button.classList.toggle('has-dot', on && o.dot === true);
    button.tabIndex = on ? 0 : -1;
  }

  /**
   * The feed kept in an element of the orb's page: take() a part or set() the whole, then draw() it. It follows the
   * newest line unless the person scrolled up, and then shows Jump to the newest line, with a dot once new lines come;
   * while the orb works the drop at its foot jiggles.
   * @param {{el: HTMLElement, doc: Document, water: object, still: Function, color: Function, jiggle: Function}} o
   * @returns {{take: Function, set: Function, draw: Function, items: Function}}
   */
  function createView(o) {
    const { el, doc } = o;
    style(doc);
    el.innerHTML = `<div class="fd" role="log" aria-label="${esc(WORDS.log)}"></div><div class="fd-now" hidden><canvas class="fd-drop" aria-hidden="true"></canvas>`
      + `<span class="fd-doing"></span></div>${jumpHtml('fd-latest')}`;
    const box = el.querySelector('.fd'), nowEl = el.querySelector('.fd-now'), doing = el.querySelector('.fd-doing'), pill = el.querySelector('.fd-latest');
    const win = doc.defaultView;
    const loader = createLoader({ canvas: el.querySelector('.fd-drop'), water: o.water, color: o.color, still: o.still, jiggle: o.jiggle,
      raf: cb => win.requestAnimationFrame(cb), caf: id => win.cancelAnimationFrame(id), dpr: () => win.devicePixelRatio || 1 });
    let items = [], shown = null, follow = true, dot = false;
    // Scrolled at all, its top edge fades, so a line cut there reads as more above.
    const edge = () => { if (el.classList) el.classList.toggle('fd-faded', el.scrollTop > 2); };
    const jumpShows = () => { if (follow) dot = false; showJump(pill, { on: !follow, dot }); };
    el.addEventListener('scroll', () => { follow = atEnd(el); jumpShows(); edge(); });
    // A press keeps the focus where it was (the box being typed in).
    pill.addEventListener('mousedown', e => { if (e && typeof e.preventDefault === 'function') e.preventDefault(); });
    pill.addEventListener('click', () => { follow = true; dot = false; el.scrollTo({ top: el.scrollHeight, behavior: o.still() ? 'auto' : 'smooth' }); });
    // The drop shows while the orb works on an open turn: a background command alone keeps the orb working, not the drop.
    function draw(state) {
      const s = isObj(state) ? state : {};
      const waits = s.memoryWait === true, working = waits || (s.working === true && turnOpen(items)), now = working ? nowOf(items) : null;
      const html = render({ items, mine: s.mine !== false, ended: s.ended === true, skip: now ? now.id : '', empty: s.empty, whole: s.whole === true, earlier: s.earlier });
      const keep = follow;
      if (html !== shown) { box.innerHTML = html; shown = html; if (!keep) dot = true; }
      nowEl.hidden = !working; doing.textContent = waits ? WORDS.memoryWait : now ? now.words : '';
      loader.set(working && s.visible === true);
      if (keep) el.scrollTop = el.scrollHeight;
      follow = keep || atEnd(el);
      jumpShows();
      edge();
    }
    return { take: part => { items = merge(items, part); }, set: all => { items = merge([], list(all)); }, draw, items: () => items };
  }

  return Object.freeze({ render, merge, nowOf, turnOpen, fromStatus, atEnd, createLoader, createView, style, esc, linkLabel, jumpHtml, showJump, STYLE, WORDS,
    BLOCKS_MOST });
}));
