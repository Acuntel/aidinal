// Restart all terminals on the main orb's window (PXR, Sam 2026-12-24): a button beside Hide in its head, and under
// it, inside the glass, a sheet that asks first with the count ("Restart all 5 terminals? Each one resumes where it
// was.", and how many are working and wait for their turn), then shows the run as it goes ("Restarted 3 of 5.") with
// each terminal on its own line in its own colour: restarting, restarted, waiting for its turn or for free memory, or
// could not resume (then it is in Needs you). The run itself is parts/78-restart.js's, through the doors restart.plan,
// restart.run and restart.state and the event restart; the sheet closes and opens again without stopping it, and while
// it goes the button's arrow turns (still under reduced motion). html is pure (confirmHtml, progressHtml); mount wires
// one page. In a page this is window.AidinalHubRestart.
(function expose(root, build) {
  'use strict';
  const api = build();
  if (typeof module === 'object' && module !== null && typeof module.exports === 'object') module.exports = api;
  if (root && typeof window === 'object') root.AidinalHubRestart = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const STYLE_ID = 'rsa-style';
  const DOORS = Object.freeze({ plan: 'restart.plan', run: 'restart.run', state: 'restart.state' });
  const CLOSE_AFTER_MS = 8000;           // a run that finished with every terminal back puts its sheet away after this
  const HEX = /^#[0-9a-f]{6}$/i;
  const WORDS = Object.freeze({
    button: 'Restart all terminals. Each one resumes where it was.', dialog: 'Restart all terminals', go: 'Restart all', cancel: 'Cancel', close: 'Close',
    working: 'Working, so it restarts when its turn ends.', notNow: 'Covort cannot be reached right now, so nothing restarted.',
    goesOn: 'The run goes on if you close this.',
  });
  const ICON = '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><path d="M10.1 6.4a4.1 4.1 0 1 1-1.25-3.3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>'
    + '<path d="M9.35 1.05l-.35 2.3 2.3.3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const STYLE = [
    '.head.rsa-on { grid-template-columns:22px auto minmax(0, 1fr) auto; }',
    '.rsa-end { display:flex; align-items:center; gap:6px; }',
    '.rsa { width:22px; height:22px; border-radius:7px; display:grid; place-items:center; background:#121b18; border:1px solid #2a3a33; color:#8fa59a;',
    '  transition:border-color .2s cubic-bezier(.16, 1, .3, 1), color .2s cubic-bezier(.16, 1, .3, 1); }',
    '.rsa:hover, .rsa[aria-expanded="true"] { border-color:#b9f4cf; color:#eef2ed; }',
    '.rsa.busy { border-color:#4f7a62; color:#c2efd0; } .rsa.busy svg { animation:rsa-turn 1.8s linear infinite; }',
    '@keyframes rsa-turn { to { transform:rotate(360deg); } }',
    '.rsa-pop { position:absolute; z-index:3; top:34px; right:0; width:min(330px, 100%); max-height:calc(100% - 34px); display:flex; flex-direction:column; overflow:hidden;',
    '  padding:16px 16px 14px;',
    '  border-radius:18px; cursor:default; transform-origin:top right; animation:rsa-in .24s cubic-bezier(.16, 1, .3, 1);',
    '  background:linear-gradient(180deg, #15201d, #0b110f); isolation:isolate;',
    '  box-shadow:inset 0 0 0 1px #2c3d35, 0 18px 34px -14px rgba(0, 0, 0, .78), 0 4px 12px -4px rgba(0, 0, 0, .5); }',
    '@keyframes rsa-in { from { opacity:0; transform:translateY(-4px) scale(.98); } }',
    '.rsa-h { margin:0; font:normal 17px/1.25 Georgia,serif; letter-spacing:-.01em; color:#eef2ed; text-wrap:balance; }',
    '.rsa-say { margin:6px 0 0; color:#b4c9bc; font-size:12.5px; line-height:1.4; } .rsa-say.bad { color:#ffa9a0; }',
    '.rsa-pop .num { font-family:Consolas,monospace; font-variant-numeric:tabular-nums; letter-spacing:0; }',
    '.rsa-list { list-style:none; margin:12px 0 0; padding:4px 0 0; display:flex; flex-direction:column; gap:1px; border-top:1px solid #1f2c27;',
    '  flex:0 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; }',
    '.rsa-h, .rsa-say, .rsa-acts { flex:none; }',
    '.rsa-i { display:grid; grid-template-columns:8px minmax(0, 1fr); column-gap:10px; align-items:start; padding:6px 6px 6px 4px; border-radius:9px; }',
    '.rsa-dot { width:8px; height:8px; margin-top:5px; border-radius:50%; background:var(--dot, #6f8f80); box-shadow:0 0 0 1px rgba(238, 242, 237, .16); }',
    '.rsa-n { min-width:0; font-size:12.5px; font-weight:600; line-height:1.35; color:#eef2ed; overflow-wrap:anywhere; }',
    '.rsa-s { grid-column:2; font-size:12px; line-height:1.35; color:#8fa59a; }',
    '.s-done .rsa-s { color:#c2efd0; } .s-failed .rsa-s { color:#ffa9a0; } .s-turn .rsa-s, .is-turn .rsa-s { color:#c9d6cf; }',
    '.s-queued .rsa-dot, .s-memory .rsa-dot, .s-turn .rsa-dot { opacity:.55; }',
    '.s-failed .rsa-dot { box-shadow:0 0 0 2px rgba(255, 169, 160, .55); }',
    '.s-restarting .rsa-dot { animation:rsa-breathe 1.4s cubic-bezier(.45, 0, .55, 1) infinite; }',
    '@keyframes rsa-breathe { 50% { opacity:.35; transform:scale(.8); } }',
    '.rsa-acts { display:flex; justify-content:flex-end; align-items:center; gap:6px; margin-top:14px; }',
    '.rsa-acts .btn { padding:5px 14px 6px; border-radius:13px; font-size:12.5px; }',
    '.rsa-note { flex:1; min-width:0; color:#7d9188; font-size:11.5px; line-height:1.3; }',
    'body.still .rsa.busy svg, body.still .s-restarting .rsa-dot, body.still .rsa-pop { animation:none; }',
    '@media (prefers-reduced-motion: reduce) { .rsa.busy svg, .s-restarting .rsa-dot, .rsa-pop { animation:none; } }',
  ].join('\n');

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = s => str(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Counts in Consolas, the measurement face; every other word in the page's own.
  const nums = s => esc(s).replace(/\d+/g, '<span class="num">$&</span>');
  const dotOf = i => (HEX.test(str(i.color)) ? ` style="--dot:${i.color.toLowerCase()}"` : '');
  // The first sentence, a question or a count, is the sheet's heading; the rest is said under it.
  const split = say => { const m = /^(.*?[.?])(?:\s+(.*))?$/.exec(str(say)); return m ? [m[1], str(m[2])] : [str(say), '']; };
  const STEPS = new Set(['queued', 'turn', 'memory', 'restarting', 'done', 'failed']);

  const button = (act, label, go) => `<button type="button" class="btn${go ? ' go' : ''}" data-rsa="${act}">${label}</button>`;

  /**
   * The sheet before a run: the confirm as its heading and what it says under it, each terminal that restarts (a
   * working one marked), and Cancel with Restart all. With nothing running it says so, with Close.
   * @param {{total: number, say: string, items: Array<{name: string, color?: string, working?: boolean}>}|null} plan restart.plan's answer
   * @param {string} [error] why the last press did nothing
   * @returns {string}
   */
  function confirmHtml(plan, error = '') {
    const p = isObj(plan) ? plan : { total: 0, say: '', items: [] };
    const bad = error ? `<p class="rsa-say bad" role="alert">${esc(error)}</p>` : '';
    if (!(Number(p.total) > 0)) return `<h2 class="rsa-h" id="rsa-h">${nums(p.say || error || WORDS.notNow)}</h2><div class="rsa-acts">${button('close', WORDS.close, false)}</div>`;
    const [head, rest] = split(p.say);
    const items = list(p.items).filter(isObj).map(i => `<li class="rsa-i${i.working ? ' is-turn' : ''}"><i class="rsa-dot"${dotOf(i)} aria-hidden="true"></i>`
      + `<span class="rsa-n">${esc(i.name)}</span>${i.working ? `<span class="rsa-s">${WORDS.working}</span>` : ''}</li>`).join('');
    return `<h2 class="rsa-h" id="rsa-h">${nums(head)}</h2>${rest ? `<p class="rsa-say">${nums(rest)}</p>` : ''}${bad}<ul class="rsa-list">${items}</ul>`
      + `<div class="rsa-acts">${button('cancel', WORDS.cancel, false)}${button('go', WORDS.go, true)}</div>`;
  }

  /**
   * The sheet during and after a run: "Restarted 3 of 5." as its heading, who is in Needs you under it, and each
   * terminal with its own line. Close never stops the run.
   * @param {{running: boolean, finished: boolean, say: string, items: Array<{name: string, color?: string, step: string, say: string}>}|null} view
   * @param {string} [error]
   * @returns {string}
   */
  function progressHtml(view, error = '') {
    const v = isObj(view) ? view : { say: '', items: [] };
    const [head] = split(v.say), needs = (/[^.?]*in Needs you\./.exec(str(v.say)) || [''])[0].trim();
    const items = list(v.items).filter(isObj).map(i => `<li class="rsa-i s-${STEPS.has(i.step) ? i.step : 'queued'}"><i class="rsa-dot"${dotOf(i)} aria-hidden="true"></i>`
      + `<span class="rsa-n">${esc(i.name)}</span><span class="rsa-s">${esc(i.say)}</span></li>`).join('');
    const note = v.running ? `<span class="rsa-note">${WORDS.goesOn}</span>` : '';
    return `<h2 class="rsa-h" id="rsa-h" aria-live="polite">${nums(head)}</h2>${needs ? `<p class="rsa-say">${esc(needs)}</p>` : ''}`
      + `${error ? `<p class="rsa-say bad" role="alert">${esc(error)}</p>` : ''}<ul class="rsa-list">${items}</ul><div class="rsa-acts">${note}${button('close', WORDS.close, false)}</div>`;
  }

  function style(doc) {
    if (!doc.head || (typeof doc.getElementById === 'function' && doc.getElementById(STYLE_ID))) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLE;
    doc.head.append(el);
  }

  const canMount = o => isObj(o) && isObj(o.doc) && typeof o.doc.createElement === 'function' && typeof o.call === 'function'
    && isObj(o.head) && isObj(o.hide) && typeof o.hide.before === 'function' && isObj(o.inner) && typeof o.inner.append === 'function';

  // The button beside Hide, in a small row of its own at the head's end.
  function makeButton(o) {
    const doc = o.doc, end = doc.createElement('div'), btn = doc.createElement('button');
    end.className = 'rsa-end';
    btn.type = 'button'; btn.className = 'rsa'; btn.id = 'rsa'; btn.innerHTML = ICON;
    ['aria-label', 'title'].forEach(a => btn.setAttribute(a, WORDS.button));
    btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'rsa-pop');
    o.hide.before(end);
    end.append(btn, o.hide);
    if (o.head.classList) o.head.classList.add('rsa-on');
    return btn;
  }

  function makeSheet(o) {
    const pop = o.doc.createElement('section');
    pop.className = 'rsa-pop'; pop.id = 'rsa-pop'; pop.hidden = true;
    pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-labelledby', 'rsa-h');
    o.inner.append(pop);
    return pop;
  }

  /**
   * Wires the button and its sheet into the main orb's page.
   * @param {{doc: Document, call: (name: string, payload?: object) => Promise<*>, on?: (name: string, fn: Function) => *,
   *   head: Element, hide: Element, inner: Element, later?: Function, cancel?: Function}} o call is the page's door call;
   *   on hears the shell's events; the button goes beside hide, the sheet inside inner
   * @returns {{open: Function, close: Function, go: Function, set: Function, state: () => object, button: Element, sheet: Element}|null}
   */
  function mount(o) {
    if (!canMount(o)) return null;
    style(o.doc);
    const later = typeof o.later === 'function' ? o.later : (fn, ms) => setTimeout(fn, ms), cancel = typeof o.cancel === 'function' ? o.cancel : clearTimeout;
    const btn = makeButton(o), pop = makeSheet(o);
    let st = { open: false, mode: 'confirm', plan: null, view: null, error: '' }, timer = 0;
    const going = () => Boolean(st.view && st.view.running);

    function draw(focus) {
      pop.innerHTML = st.mode === 'progress' ? progressHtml(st.view, st.error) : confirmHtml(st.plan, st.error);
      pop.hidden = !st.open;
      btn.setAttribute('aria-expanded', String(st.open));
      if (btn.classList) btn.classList.toggle('busy', going());
      btn.setAttribute('aria-label', going() ? `${WORDS.dialog}. ${str(st.view.say)}` : WORDS.button);
      const first = focus && typeof pop.querySelector === 'function' ? pop.querySelector('[data-rsa="go"], [data-rsa="close"]') : null;
      if (first && typeof first.focus === 'function') first.focus({ preventScroll: true });   // the heading stays in sight
    }
    const ask = async (name, payload) => { try { return await o.call(name, payload); } catch { return null; } };
    function close() { cancel(timer); st = { ...st, open: false, error: '' }; draw(false); if (typeof btn.focus === 'function') btn.focus(); }
    async function open() {
      cancel(timer);
      if (going()) { st = { ...st, open: true, mode: 'progress', error: '' }; draw(true); return; }
      const plan = await ask(DOORS.plan);
      const fine = isObj(plan) && !str(plan.error);
      st = { ...st, open: true, mode: 'confirm', plan: fine ? plan : null, error: fine ? '' : str(isObj(plan) ? plan.error : '') || WORDS.notNow };
      draw(true);
    }
    async function go() {
      const r = await ask(DOORS.run);
      if (isObj(r) && r.ok === true) { st = { ...st, mode: 'progress', view: isObj(r.view) ? r.view : st.view, error: '' }; draw(true); return; }
      st = { ...st, error: str(isObj(r) ? r.error : '') || WORDS.notNow };
      draw(true);
    }
    // The shell's restart event: the run as it is now. One that finished with every terminal back puts its sheet away.
    function set(view) {
      if (!isObj(view)) return;
      st = { ...st, view, ...(st.open && view.running ? { mode: 'progress' } : {}) };
      draw(false);
      cancel(timer);
      if (view.finished && !(view.failed > 0) && st.open) timer = later(() => { if (st.open && !going()) close(); }, CLOSE_AFTER_MS);
    }
    const ACTS = { go, cancel: close, close };
    btn.addEventListener('click', () => (st.open ? close() : open()));
    pop.addEventListener('click', e => {
      const t = e && e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-rsa]') : null;
      const act = t && t.dataset ? str(t.dataset.rsa) : '';
      if (Object.prototype.hasOwnProperty.call(ACTS, act)) ACTS[act]();
    });
    // A press anywhere else on the glass, or Esc, puts the sheet away; the run goes on.
    if (typeof o.doc.addEventListener === 'function') {
      o.doc.addEventListener('pointerdown', e => { const t = e && e.target; if (st.open && t && !(pop.contains && pop.contains(t)) && !(btn.contains && btn.contains(t))) close(); }, true);
    }
    // On the window, where the page's own keys are heard first: their stop never keeps Esc from this sheet.
    const win = o.doc.defaultView;
    if (win && typeof win.addEventListener === 'function') win.addEventListener('keydown', e => { if (st.open && e && e.key === 'Escape') close(); }, true);
    if (typeof o.on === 'function') { try { o.on('restart', set); } catch { /* no shell events here */ } }
    ask(DOORS.state).then(v => { if (isObj(v) && v.id) set(v); });
    draw(false);
    return { open, close, go, set, state: () => ({ ...st }), button: btn, sheet: pop };
  }

  return Object.freeze({ confirmHtml, progressHtml, mount, WORDS, DOORS, STYLE, CLOSE_AFTER_MS });
}));
