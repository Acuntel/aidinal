// An orb's helpers on the remote (briefs/RM.md, RM8): the helpers sheet lists the orb's agents, shells and workflows as
// the computer keeps them (lib/remote-helper-routes.js), each with its kind, what it does, running or done, its minutes
// and its step, and while it runs a Stop with its own words under it before it is pressed: the viewer window's own Stop
// (lib/sat-control.js). A Stop that cannot go now says why and offers what can be stopped instead: its workflow, its
// agent, or the whole orb, which the computer asks about first and which offers Resume after. A helper's newest output
// opens read only, in its colours as plain text with no link in it live, and is asked for again every 2 s while it
// runs. html(view, ui) is pure and escapes every word; act(page, el) answers the sheet's presses (data-act rm-helpers,
// rm-hp-*) through the page (web/phone.js pageOf); follow(page) asks for the list every 5 s while the sheet shows;
// entryHtml(orb) is the way in from an orb's sheet. Its state is ui.rm.hp, one orb's at a time, set only by page.setUi;
// style(doc) adds its styles. In a page this is window.AidinalPhoneHelpers; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const api = build();
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneHelpers = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const ORB = /^[A-Za-z0-9_-]{1,80}$/, SAT = /^[A-Za-z0-9_][A-Za-z0-9_:.-]{0,127}$/;   // ids as the routes check them
  const HEX = /^#[0-9a-f]{6}$/i, NO_COLOR = '#9fb4ac';
  const LOG_MS = 2000;           // a running helper's output is asked for again this often while it shows
  const LIST_MS = 5000;          // the list, while the helpers sheet shows
  const END_SLACK = 24;          // px from the foot that still counts as following the newest line
  const KINDS = Object.freeze(['agent', 'shell', 'workflow', 'monitor']), STATES = Object.freeze(['running', 'done', 'failed', 'stopped']);
  const OFFERS = Object.freeze(['workflow', 'agent', 'orb']);
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const WORDS = Object.freeze({
    helpers: 'Helpers', running: 'running', done: 'done', underMinute: 'Under 1 min', output: 'Output', transcript: 'Transcript', stop: 'Stop',
    back: 'All helpers', keep: 'Keep it running', yes: 'Stop the whole orb', resume: 'Resume', stopped: 'Stopped.', started: 'Started again with the same chat.',
    asking: 'Asking your computer.', unreachable: 'Covort cannot be reached right now.', error: 'Something went wrong in Covort. Try again.',
    none: 'This orb has no helpers right now. The agents and shells it starts show here.',
    liveNote: 'Read only. The newest part shows here, and it keeps up while the helper runs.', doneNote: 'Read only. The newest part shows here.',
    cutNote: 'Older lines are on the computer, in the helper\'s own window.', empty: 'Nothing to show yet.',
    kinds: Object.freeze({ agent: 'Agent', shell: 'Shell', workflow: 'Workflow', monitor: 'Monitor' }),
    states: Object.freeze({ running: 'Running', done: 'Done', failed: 'Failed', stopped: 'Stopped' }),
    offers: Object.freeze({ workflow: 'Stop its workflow', agent: 'Stop its agent', orb: 'Stop the whole orb' }),
    minutes: n => `${n} min`, more: n => `<span class="num">${n}</span> more show on the computer.`, outputOf: kind => `Output of this ${kind}`,
  });
  const ICON = Object.freeze({
    stop: '<svg class="hp-icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor"/></svg>',
    back: '<svg class="hp-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const colorOf = c => (HEX.test(str(c)) ? c.toLowerCase() : NO_COLOR);
  const rmOf = ui => (isObj(ui) && isObj(ui.rm) ? ui.rm : {});
  const keyOf = ui => { const sh = isObj(ui) && isObj(ui.sheet) ? ui.sheet : {}; return sh.kind === 'helpers' && ORB.test(str(sh.id)) ? sh.id : ''; };
  const hpOf = (ui, key) => { const h = rmOf(ui).hp; return isObj(h) && h.key === key ? h : { key }; };
  const setHp = (page, key, patch) => page.setUi({ rm: { ...rmOf(page.ui), hp: { ...hpOf(page.ui, key), ...patch, key } } });
  const orbOf = (ui, key) => list(isObj(ui) && isObj(ui.state) ? ui.state.orbs : null).find(o => isObj(o) && o.id === key && o.own === true) || null;
  const itemsOf = view => list(isObj(view) ? view.items : null).filter(i => isObj(i) && SAT.test(str(i.id)));

  // ---------- a terminal's words as plain text, in their colours ----------

  const SGR = /\u001b\[([0-9;:]*)m/g;
  const OTHER = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b[\]PX^_][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[ -/]*[0-~]?|[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
  const lineOver = line => { const at = line.lastIndexOf('\r'); return at >= 0 && at < line.length - 1 ? line.slice(at + 1) : line.replace(/\r/g, ''); };

  // One SGR's codes on the style: reset, bold, dim, normal, the 16 colours and the default; 256 and true colours are
  // stepped over, so what follows them is still read.
  function applySgr(style, codes) {
    const c = codes === '' ? [0] : codes.split(/[;:]/).map(Number);
    let s = style;
    for (let i = 0; i < c.length; i += 1) {
      const n = c[i];
      if (n === 38 || n === 48) { i += c[i + 1] === 5 ? 2 : c[i + 1] === 2 ? 4 : 0; continue; }
      if (n === 0) s = { fg: -1, bold: false, dim: false };
      else if (n === 1 || n === 2) s = { ...s, [n === 1 ? 'bold' : 'dim']: true };
      else if (n === 22) s = { ...s, bold: false, dim: false };
      else if (n === 39) s = { ...s, fg: -1 };
      else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97)) s = { ...s, fg: n >= 90 ? n - 82 : n - 30 };
    }
    return s;
  }

  function span(raw, s) {
    const text = esc(raw.replace(OTHER, ''));
    if (!text) return '';
    const cls = [s.fg >= 0 ? `hp-c${s.fg}` : '', s.bold ? 'hp-b' : '', s.dim ? 'hp-d' : ''].filter(Boolean).join(' ');
    return cls ? `<span class="${cls}">${text}</span>` : text;
  }

  /** A helper's output as HTML for a <pre>: every character escaped, colours as classes, every other control dropped, and a
   * line a carriage return wrote over as it ended. Nothing in it becomes a link. @param {*} text @returns {string} */
  function termHtml(text) {
    const lines = str(text).split('\n').map(lineOver).join('\n');
    let out = '', style = { fg: -1, bold: false, dim: false }, last = 0;
    for (const m of lines.matchAll(SGR)) {
      out += span(lines.slice(last, m.index), style);
      style = applySgr(style, m[1]);
      last = m.index + m[0].length;
    }
    return out + span(lines.slice(last), style);
  }

  // ---------- the list ----------

  const kindWord = i => WORDS.kinds[KINDS.includes(i.kindWord) ? i.kindWord : KINDS.includes(i.kind) ? i.kind : 'agent'];
  const stateOf = i => (STATES.includes(i.state) ? i.state : 'done');
  const minutesOf = i => (count(i.minutes) ? WORDS.minutes(count(i.minutes)) : WORDS.underMinute);
  const dropHtml = (i, color) => `<i class="hp-drop is-${stateOf(i)}" style="--c:${color}" aria-hidden="true"></i>`;

  function topHtml(i, color) {
    const state = stateOf(i);
    return `<div class="hp-top">${dropHtml(i, color)}<span class="hp-kind">${esc(kindWord(i))}</span><span class="hp-state is-${state}">${WORDS.states[state]}</span>`
      + `<span class="hp-min num">${esc(minutesOf(i))}</span></div>`;
  }

  const btn = (cls, act, attrs, inner) => `<button type="button" class="hp-btn${cls}" data-act="${act}"${attrs}>${inner}</button>`;
  const at = sat => ` data-sat="${esc(sat)}"`;
  const offerHtml = (sat, o) => btn('', 'rm-hp-offer', `${at(sat)} data-kind="${o.kind}"${o.kind === 'orb' ? '' : ` data-id="${esc(o.id)}"`}`, WORDS.offers[o.kind]);

  // What the last press on a helper said: done, why not with what else can be stopped, or the whole orb's question.
  function answerHtml(sat, a) {
    const keep = btn('', 'rm-hp-keep', at(sat), WORDS.keep);
    if (str(a.ask)) return `<div class="hp-confirm" role="alertdialog" aria-label="${WORDS.yes}"><p>${esc(a.ask)}</p><div class="hp-acts">${keep}${btn(' hp-danger', 'rm-hp-yes', at(sat), WORDS.yes)}</div></div>`;
    if (str(a.said)) return `<p class="hp-said" role="status">${esc(a.said)}</p>`;
    const offers = list(a.offer).filter(o => isObj(o) && OFFERS.includes(o.kind) && (o.kind === 'orb' || SAT.test(str(o.id))));
    return `<div class="hp-answer" role="status"><p class="hp-why">${esc(a.why)}</p><div class="hp-acts">${keep}${offers.map(o => offerHtml(sat, o)).join('')}</div></div>`;
  }

  // A helper's buttons: its output, and Stop while it runs with its own words, or what its last Stop said.
  function controlsHtml(i, hp, withOutput) {
    const a = isObj(hp.answers) && isObj(hp.answers[i.id]) ? hp.answers[i.id] : null;
    const running = stateOf(i) === 'running', busy = hp.busy === i.id ? ' disabled' : '';
    const out = withOutput && i.terminal !== 'none' && i.terminal ? btn('', 'rm-hp-open', at(i.id), i.terminal === 'transcript' ? WORDS.transcript : WORDS.output) : '';
    const stop = running ? btn(' hp-stop', 'rm-hp-stop', `${at(i.id)}${busy}`, `${ICON.stop}${WORDS.stop}`) : '';
    const say = running && !a && isObj(i.stop) && str(i.stop.say) ? `<p class="hp-say">${esc(i.stop.say)}</p>` : '';
    return (out || stop ? `<div class="hp-acts">${out}${stop}</div>` : '') + say + (a ? answerHtml(i.id, a) : '');
  }

  function itemHtml(i, ids, hp, color) {
    const child = str(i.parent) && ids.has(i.parent) ? ' is-child' : '';
    return `<li class="hp-item${child} is-${stateOf(i)}" data-sat="${esc(i.id)}">${topHtml(i, color)}`
      + (str(i.doing) || str(i.label) ? `<p class="hp-doing">${esc(str(i.doing) || i.label)}</p>` : '')
      + (str(i.step) ? `<p class="hp-step num">${esc(i.step)}</p>` : '') + controlsHtml(i, hp, true) + '</li>';
  }

  function headHtml(orb, items, color) {
    const running = items.filter(i => stateOf(i) === 'running').length, done = items.length - running;
    const name = orb ? `<p class="hp-orb"><i class="hp-glass" style="--c:${color}" aria-hidden="true"></i><span class="hp-orb-name">${esc(orb.name)}</span></p>` : '';
    const counts = items.length ? `<p class="hp-count"><span class="num">${running}</span> ${WORDS.running} <span aria-hidden="true">·</span> <span class="num">${done}</span> ${WORDS.done}</p>` : '';
    return name + counts;
  }

  // After the whole orb stopped: what the computer said, and Resume until it is pressed.
  function wholeHtml(hp) {
    const w = isObj(hp.whole) ? hp.whole : null;
    if (!w) return '';
    const said = str(w.said) ? `<p>${esc(w.said)}</p>` : `<p class="hp-why">${esc(w.why)}</p>`;
    return `<div class="hp-whole" role="status">${said}${w.resume === true ? btn(' hp-go', 'rm-hp-resume', hp.busy === 'resume' ? ' disabled' : '', WORDS.resume) : ''}</div>`;
  }

  // One helper's newest output, read only, with the way back to the list.
  function logHtml(i, hp, color) {
    const log = isObj(hp.log) && hp.log.id === hp.open ? hp.log : null;
    const back = `<button type="button" class="hp-back" data-act="rm-hp-back">${ICON.back}${WORDS.back}</button>`;
    const head = i ? `${topHtml(i, color)}${str(i.doing) ? `<p class="hp-doing">${esc(i.doing)}</p>` : ''}` : '';
    const body = log ? (str(log.text) ? `<pre class="hp-term" tabindex="0" aria-label="${esc(WORDS.outputOf(i ? kindWord(i).toLowerCase() : 'helper'))}">${termHtml(log.text)}</pre>`
      : `<p class="hp-empty">${esc(str(log.say) || WORDS.empty)}</p>`) : `<p class="hp-empty" role="status">${esc(str(hp.logError) || WORDS.asking)}</p>`;
    const note = log && str(log.text) ? `<p class="hp-note">${log.live ? WORDS.liveNote : WORDS.doneNote}${log.cut ? ` ${WORDS.cutNote}` : ''}</p>` : '';
    return `<div class="hp-log">${back}${wholeHtml(hp)}${head}${body}${note}${i ? controlsHtml(i, hp, false) : ''}</div>`;
  }

  /** The helpers sheet's body: the orb, its helpers in the computer's order with their Stop, or one helper's output.
   * @param {{items: object[], more?: number}|null} view the list route's answer @param {object} ui what the page holds (state,
   * sheet {kind: 'helpers', id}, rm.hp) @returns {string} */
  function html(view, ui) {
    const key = keyOf(ui), hp = hpOf(ui, key), orb = orbOf(ui, key), color = colorOf(orb ? orb.glass : '');
    const items = itemsOf(view);
    if (str(hp.open)) return logHtml(items.find(i => i.id === hp.open) || null, hp, color);
    const ids = new Set(items.map(i => i.id)), more = count(isObj(view) ? view.more : 0);
    const rows = items.length ? `<ul class="hp-list">${items.map(i => itemHtml(i, ids, hp, color)).join('')}</ul>` : `<p class="hp-empty">${WORDS.none}</p>`;
    return `<div class="hp">${headHtml(orb, items, color)}${wholeHtml(hp)}${rows}${more ? `<p class="hp-more">${WORDS.more(more)}</p>` : ''}</div>`;
  }

  // ---------- the way in, from an orb's sheet ----------

  const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

  /** The button in an orb's sheet that opens its helpers, with how many run or are done; '' for an orb with none.
   * @param {{id: string, sats?: object}|null} orb the state's orb @returns {string} */
  function entryHtml(orb) {
    if (!isObj(orb) || !ORB.test(str(orb.id))) return '';
    const g = k => (isObj(orb.sats) && isObj(orb.sats[k]) ? orb.sats[k] : {});
    const run = { agents: count(g('agents').running), shells: count(g('shells').running) }, done = count(g('agents').done) + count(g('shells').done), running = run.agents + run.shells;
    if (!running && !done) return '';
    const parts = [run.agents ? plural(run.agents, 'agent') : '', run.shells ? plural(run.shells, 'shell') : ''].filter(Boolean).join(' and ');
    const said = running ? `${parts} running${done ? `, ${done} done` : ''}` : `${done} done`;
    const shown = running ? `<span class="num">${running}</span> ${WORDS.running}` : `<span class="num">${done}</span> ${WORDS.done}`;
    return `<button type="button" class="hp-entry" data-act="rm-helpers" data-orb="${esc(orb.id)}" aria-label="${esc(`${WORDS.helpers}: ${said}.`)}">`
      + `<i class="hp-entry-drop${running ? ' is-running' : ''}" aria-hidden="true"></i><span class="hp-entry-name">${WORDS.helpers}</span>`
      + `<span class="hp-entry-count">${shown}</span><i class="hp-chev" aria-hidden="true"></i></button>`;
  }

  // ---------- in a page: the sheet's presses ----------

  const base = key => `/api/phone/orb/${encodeURIComponent(key)}`, satUrl = (key, sat, tail) => `${base(key)}/helpers/${encodeURIComponent(sat)}/${tail}`;
  const whyOf = got => (isObj(got.json) && (str(got.json.why) || str(got.json.error))) || (got.status ? WORDS.error : WORDS.unreachable);
  const timers = new WeakMap(), timersOf = page => { if (!timers.has(page)) timers.set(page, { log: 0, list: '' }); return timers.get(page); };
  const seen = page => !(isObj(page.doc) && page.doc.hidden === true);

  // A post counted by the page (web/phone.js sending), so a new shell waits for its answer before it reloads the page.
  async function posted(page, url, body) {
    let got = null;
    const go = async () => { got = await page.post(url, body); };
    await (typeof page.sending === 'function' ? page.sending(go) : go());
    return isObj(got) ? got : { status: 0, json: null };
  }

  // A part of the sheet written again keeps where the person had scrolled it, and the output follows its newest line.
  function keepingPlace(page, update) {
    const find = sel => (isObj(page.doc) && typeof page.doc.querySelector === 'function' ? page.doc.querySelector(sel) : null);
    const was = find('.sheet'), term = find('.hp-term');
    const top = was ? was.scrollTop : 0, termTop = term ? term.scrollTop : 0;
    const atEnd = !term || term.scrollHeight - term.scrollTop - term.clientHeight < END_SLACK;
    update();
    const now = find('.sheet'), after = find('.hp-term');
    if (now) now.scrollTop = top;
    if (after) after.scrollTop = atEnd ? after.scrollHeight : termTop;
  }

  async function refreshList(page, key) {
    const got = await page.get(`${base(key)}/helpers`);
    if (keyOf(page.ui) !== key || got.status !== 200 || !isObj(got.json)) return;
    keepingPlace(page, () => page.setUi({ rm: { ...rmOf(page.ui), helpers: got.json } }));
  }

  function answerOf(got) {
    const j = isObj(got.json) ? got.json : {};
    if (got.status === 200 && j.ok === true) return { said: str(j.said) || WORDS.stopped };
    if (got.status === 409 && str(j.ask)) return { ask: j.ask };
    return { why: whyOf(got), offer: got.status === 409 ? list(j.offer) : [] };
  }

  const answered = (page, key, sat, a) => setHp(page, key, { busy: '', answers: { ...(hpOf(page.ui, key).answers || {}), [sat]: a } });

  // One press at a time: the answer, or null when another was on its way or the sheet moved on before it came.
  async function pressed(page, key, busy, url, body) {
    if (hpOf(page.ui, key).busy) return null;
    setHp(page, key, { busy });
    const got = await posted(page, url, body);
    return keyOf(page.ui) === key ? got : null;
  }

  async function stop(page, key, sat, target, body) {
    const got = await pressed(page, key, sat, satUrl(key, target, 'stop'), body);
    if (!got) return;
    answered(page, key, sat, answerOf(got));
    await refreshList(page, key);
  }

  async function stopWhole(page, key, sat) {
    const got = await pressed(page, key, sat, satUrl(key, sat, 'stop'), { whole: true, confirm: true });
    if (!got) return;
    const j = isObj(got.json) ? got.json : {};
    if (got.status !== 200 || j.ok !== true) { answered(page, key, sat, { why: whyOf(got), offer: [] }); return; }
    setHp(page, key, { busy: '', answers: {}, whole: { said: str(j.said) || WORDS.stopped, resume: list(j.offer).some(o => isObj(o) && o.kind === 'resume') } });
    await refreshList(page, key);
  }

  async function resume(page, key) {
    const got = await pressed(page, key, 'resume', `${base(key)}/start`, {});
    if (!got) return;
    const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
    setHp(page, key, { busy: '', whole: ok ? { said: str(got.json.said) || WORDS.started } : { why: whyOf(got), resume: true } });
    if (ok) await refreshList(page, key);
  }

  // A helper's output, asked for now and, while it runs and shows, again every 2 s.
  async function look(page, key, sat) {
    const t = timersOf(page);
    t.log = 0;
    if (keyOf(page.ui) !== key || hpOf(page.ui, key).open !== sat) return;
    if (!seen(page)) { t.log = page.win.setTimeout(() => look(page, key, sat), LOG_MS); return; }
    const got = await page.get(satUrl(key, sat, 'transcript'));
    if (keyOf(page.ui) !== key || hpOf(page.ui, key).open !== sat) return;
    const ok = got.status === 200 && isObj(got.json);
    keepingPlace(page, () => setHp(page, key, ok ? { log: { ...got.json, id: sat }, logError: '' } : { logError: whyOf(got) }));
    if (ok && got.json.live === true) t.log = page.win.setTimeout(() => look(page, key, sat), LOG_MS);
  }

  const stopLooking = page => { const t = timersOf(page); if (t.log) page.win.clearTimeout(t.log); t.log = 0; };

  function open(page, key, sat) {
    stopLooking(page);
    setHp(page, key, { open: sat, log: null, logError: '' });
    return look(page, key, sat);
  }

  // An offer stops its workflow or agent by that one's own route, or asks the computer about the whole orb; either answer
  // shows under the helper whose Stop offered it.
  const offer = (page, key, d) => (d.kind === 'orb' ? stop(page, key, d.sat, d.sat, { whole: true })
    : OFFERS.includes(d.kind) && SAT.test(str(d.id)) ? stop(page, key, d.sat, d.id, {}) : undefined);
  const keep = (page, key, d) => setHp(page, key, { answers: Object.fromEntries(Object.entries(hpOf(page.ui, key).answers || {}).filter(([k]) => k !== d.sat)) });
  const ofSat = fn => (page, key, d) => (SAT.test(str(d.sat)) ? fn(page, key, d) : undefined);
  const HANDLERS = Object.freeze({
    'rm-hp-stop': ofSat((page, key, d) => stop(page, key, d.sat, d.sat, {})), 'rm-hp-offer': ofSat(offer), 'rm-hp-yes': ofSat((page, key, d) => stopWhole(page, key, d.sat)),
    'rm-hp-keep': ofSat(keep), 'rm-hp-resume': (page, key) => resume(page, key), 'rm-hp-open': ofSat((page, key, d) => open(page, key, d.sat)),
    'rm-hp-back': (page, key) => { stopLooking(page); setHp(page, key, { open: '', log: null, logError: '' }); },
  });

  const owns = el => isObj(el) && isObj(el.dataset) && (el.dataset.act === 'rm-helpers' || Object.prototype.hasOwnProperty.call(HANDLERS, str(el.dataset.act)));

  /** Answers one of the sheet's presses, resolving once it is done; a press off the helpers sheet does nothing.
   * @param {object} page web/phone.js pageOf @param {HTMLElement} el by its data-act @returns {Promise<boolean>} whether it was the helpers' */
  async function run(page, el) {
    if (!owns(el) || el.disabled === true || !isObj(page)) return owns(el);
    const d = el.dataset, key = keyOf(page.ui);
    if (d.act !== 'rm-helpers') { if (key) await HANDLERS[d.act](page, key, d); return true; }
    if (ORB.test(str(d.orb))) page.openSheet({ kind: 'helpers', id: d.orb, title: WORDS.helpers }, `[data-act="rm-helpers"][data-orb="${d.orb}"]`);
    return true;
  }

  /** Takes a press when it is the helpers' (rm-helpers, rm-hp-*); the work goes on after. @param {object} page
   * @param {HTMLElement} el @returns {boolean} */
  function act(page, el) {
    if (!owns(el)) return false;
    run(page, el).catch(() => undefined);
    return true;
  }

  /** Asks for the open helpers sheet's list every 5 s while it shows and the page is seen; once a page, until it closes.
   * @param {object} page */
  function follow(page) {
    const t = isObj(page) && isObj(page.win) ? timersOf(page) : null, key = t ? keyOf(page.ui) : '';
    if (!key || t.list === key) return;
    t.list = key;   // another orb's asking, still waiting for its turn, ends at it
    const tick = async () => {
      if (t.list !== key || keyOf(page.ui) !== key) { if (t.list === key) t.list = ''; return; }
      if (seen(page)) await refreshList(page, key);
      page.win.setTimeout(tick, LIST_MS);
    };
    page.win.setTimeout(tick, LIST_MS);
  }

  // ---------- its styles: the phone's dark glass, Georgia names, the system face for words, Consolas for numbers ----------

  const STYLE_ID = 'hp-style', EASE = 'cubic-bezier(.16,1,.3,1)', FONT = '"Segoe UI",system-ui,sans-serif';
  const COLORS = ['#7f948a', '#ffa9a0', '#a8e6b8', '#f1d38a', '#8ccbff', '#e3a6ff', '#9fe3dc', '#d5e0d9', '#93a89e', '#ffc2bb', '#c2efd0', '#f8e3a8', '#b3dcff', '#efc7ff', '#c0f1eb', '#f3f7f4'];
  const STYLE = [
    '.hp-orb{display:flex;align-items:center;gap:10px;margin:-2px 0 0;min-width:0}',
    '.hp-glass{flex:none;width:12px;height:12px;border-radius:50%;background:radial-gradient(circle at 34% 30%,#ffffffb3 0 12%,transparent 44%),var(--c);box-shadow:0 0 0 1px #00000080,0 2px 7px -1px var(--c)}',
    '.hp-orb-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:normal 17px/1.3 Georgia,serif;letter-spacing:-.01em;font-variant-numeric:lining-nums}',
    '.hp-count{margin:3px 0 10px 22px;color:var(--muted,#8fa59a);font-size:13px}.hp-count .num,.hp-more .num{color:var(--soft,#b4c9bc);font-size:12.5px}',
    '.hp-list{list-style:none;margin:0;padding:0}.hp-item{position:relative;padding:15px 0 16px 28px;border-bottom:1px solid var(--line,#24322c)}.hp-item:last-child{border-bottom:0}',
    '.hp-item.is-child{margin-left:20px}.hp-item.is-child::before{content:"";position:absolute;left:-12px;top:-1px;height:27px;width:9px;border:solid #2f4239;border-width:0 0 1px 1px;border-bottom-left-radius:8px}',
    '.hp-drop{position:absolute;left:3px;top:18px;width:14px;height:14px;border-radius:50%;box-shadow:inset 0 -2px 3px #00000059,0 3px 6px -2px #000c;',
    '  background:radial-gradient(circle at 34% 28%,#ffffffc2 0 11%,transparent 42%),radial-gradient(circle at 50% 120%,#00000066,transparent 60%),var(--c)}.hp-log .hp-drop{position:relative;left:auto;top:auto;flex:none}',
    `.hp-drop.is-running{box-shadow:inset 0 -2px 3px #00000059,0 0 0 2.5px var(--bg,#0a0f0e),0 0 0 4px #c2efd0b3,0 0 14px 3px #c2efd040;animation:hp-swell 2.4s ease-in-out infinite alternate}`,
    '.hp-drop.is-failed{box-shadow:inset 0 -2px 3px #00000059,0 0 0 2.5px var(--bg,#0a0f0e),0 0 0 4px #ff8a1fb3}.hp-drop.is-done,.hp-drop.is-stopped{opacity:.55;filter:saturate(.6)}',
    '@keyframes hp-swell{from{transform:scale(.92)}to{transform:scale(1.05)}}',
    `.hp-top{display:flex;align-items:center;gap:9px;min-height:24px}.hp-kind{font:normal 16.5px/1.25 Georgia,serif;letter-spacing:-.01em;color:var(--text,#eef2ed)}.hp-state{padding:3px 8px 4px;border-radius:9px;border:1px solid transparent;font:600 11.5px/1 ${FONT};letter-spacing:.01em}`,
    '.hp-state.is-running{color:var(--mint,#c2efd0);background:#c2efd012;border-color:#c2efd02e}.hp-state.is-done,.hp-state.is-stopped{color:var(--muted,#8fa59a);background:#ffffff08}',
    '.hp-state.is-failed{color:var(--orange,#ff8a1f);background:#ff8a1f14;border-color:#ff8a1f33}',
    '.hp-min{margin-left:auto;font:12.5px/1 Consolas,monospace;color:var(--soft,#b4c9bc);font-variant-numeric:tabular-nums;white-space:nowrap}',
    '.hp-doing{margin:6px 0 0;font-size:15px;line-height:1.45;overflow-wrap:anywhere}.hp-item.is-done .hp-doing,.hp-item.is-stopped .hp-doing{color:var(--soft,#b4c9bc)}',
    '.hp-step{margin:4px 0 0;font:12px/1.4 Consolas,monospace;color:var(--muted,#8fa59a)}.hp-acts{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 0}',
    `.hp-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:44px;padding:0 17px;border:1px solid var(--edge,#3b5346);border-radius:22px;background:rgba(255,255,255,.035);`,
    `  color:var(--text,#eef2ed);font:500 14px/1 ${FONT};transition:border-color .2s ${EASE},background-color .2s ${EASE}}`,
    '.hp-btn:active{border-color:#6f8f80;background:rgba(255,255,255,.075)}.hp-btn:disabled{opacity:.45;cursor:default}.hp-icon{flex:none;width:15px;height:15px}',
    '.hp-stop{border-color:#6b3a34;background:#ffa9a00f;color:#ffd9d4}.hp-stop .hp-icon{color:var(--bad,#ffa9a0)}.hp-stop:active{background:#ffa9a01f}',
    '.hp-danger{border-color:#8a5140;background:#2a1713;color:#ffc4b6;font-weight:600}.hp-danger:active{background:#361d17}.hp-go{background:var(--mint,#c2efd0);border-color:var(--mint,#c2efd0);color:var(--ink,#13221a);font-weight:600}',
    '.hp-say,.hp-note,.hp-more{margin:9px 2px 0;color:var(--muted,#8fa59a);font-size:13px;line-height:1.45}.hp-more{margin-top:14px}.hp-said{margin:11px 2px 0;color:#9fc7ae;font-size:13.5px;line-height:1.45}',
    `.hp-answer,.hp-confirm,.hp-whole{margin:12px 0 0;padding:14px;border:1px solid var(--edge,#3b5346);border-radius:16px;background:linear-gradient(180deg,#121d19,#0e1714);box-shadow:0 14px 28px -20px #000;animation:hp-in .24s ${EASE}}`,
    '.hp-answer .hp-acts,.hp-confirm .hp-acts{justify-content:flex-end;margin-top:12px}.hp-why{margin:0;color:var(--orange,#ff8a1f);font-size:14.5px;line-height:1.45}.hp-confirm p{margin:0;font-size:15px;line-height:1.45}',
    // under a helper the box takes the row's whole width, so its choices sit side by side on a phone
    '.hp-item>.hp-answer,.hp-item>.hp-confirm{margin-left:-28px}.is-helpers{scrollbar-color:auto}.is-helpers::-webkit-scrollbar{width:5px}.is-helpers::-webkit-scrollbar-button{display:none;height:0}.is-helpers::-webkit-scrollbar-thumb{border-radius:3px;background:#2f4239}',
    '.hp-whole{display:flex;flex-direction:column;align-items:flex-start;gap:12px;margin:0 0 6px;border-color:#3e5a4b}.hp-whole p{margin:0;font-size:15px;line-height:1.45}',
    '@keyframes hp-in{from{opacity:0;transform:translateY(-4px)}}.hp-empty{margin:18px 2px;color:var(--muted,#8fa59a);font-size:14.5px;line-height:1.45}',
    '.hp-log{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}.hp-log .hp-whole{margin-bottom:12px}.hp-log>.hp-acts{margin-top:14px}',
    `.hp-back{align-self:flex-start;display:inline-flex;align-items:center;gap:5px;min-height:44px;margin:-8px 0 6px -8px;padding:0 12px 0 6px;border:0;border-radius:12px;background:none;color:var(--mint,#c2efd0);font:600 14.5px/1 ${FONT}}`,
    '.hp-back:active{background:var(--panel,#0d1413)}.hp-back .hp-icon{width:17px;height:17px}',
    '.hp-term{flex:1 1 0;min-height:220px;margin:12px 0 0;padding:11px 12px;overflow:auto;border:1px solid var(--line,#24322c);border-radius:12px;background:#060a09;box-shadow:inset 0 1px 0 #ffffff08;',
    '  color:#cfdad3;font:12px/1.5 Consolas,ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;overscroll-behavior:contain;scrollbar-color:auto}.hp-term:focus-visible{outline-offset:-2px}',
    '.hp-term::-webkit-scrollbar{width:5px;height:5px}.hp-term::-webkit-scrollbar-button{display:none;width:0;height:0}.hp-term::-webkit-scrollbar-thumb{border-radius:3px;background:#2f4239}.hp-b{font-weight:700}.hp-d{opacity:.62}',
    COLORS.map((c, i) => `.hp-c${i}{color:${c}}`).join(''),
    `.hp-entry{display:inline-flex;align-items:center;gap:9px;height:44px;padding:0 14px 0 13px;border:1px solid var(--edge,#3b5346);border-radius:22px;background:rgba(255,255,255,.035);color:var(--text,#eef2ed);font:500 14px/1 ${FONT}}`,
    '.hp-entry:active{border-color:#6f8f80;background:rgba(255,255,255,.075)}.hp-entry-name{font:normal 15.5px/1 Georgia,serif;letter-spacing:-.01em}.hp-entry-count{color:var(--soft,#b4c9bc);font-size:13px}',
    '.hp-entry-count .num{font-size:12.5px}.hp-entry-drop{width:9px;height:9px;border-radius:50%;background:#6f8f80}.hp-entry-drop.is-running{background:var(--mint,#c2efd0);box-shadow:0 0 8px 1px #c2efd080}',
    '.hp-chev{width:6px;height:6px;margin-left:1px;border:solid #9fb4ac;border-width:1.5px 1.5px 0 0;transform:rotate(45deg)}',
    '@media (prefers-reduced-motion: reduce){.hp-drop.is-running,.hp-answer,.hp-confirm,.hp-whole{animation:none}.hp-btn{transition:none}}',
  ].join('\n');

  /** Adds the helpers' styles to a document once. @param {Document} doc */
  function style(doc) {
    if (!isObj(doc) || typeof doc.createElement !== 'function' || !doc.head || (typeof doc.getElementById === 'function' && doc.getElementById(STYLE_ID))) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
  }

  return Object.freeze({ html, act, run, follow, entryHtml, termHtml, style, WORDS });
}));
