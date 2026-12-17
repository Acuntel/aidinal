// The main orb's Needs you tab (MT, MO4), moved out of hub.html: one line per thing that waits for the person, each with
// its buttons, a question or a suggestion answered in a box opened in place, and computer use's Approve shown whole,
// its button asleep for WAKE_MS after its line first shows and each time the window comes to the front, so a click
// meant for something else never lands on it (as the guard's window and the phone do). Also the count on the Needs you
// tab (orange above 0, muted at 0, one pulse when a line arrives) and the Live bar's words while the main orb drives
// the screen. lineHtml, listHtml, countOf and liveView are pure, so tests run them under Node; createNeeds keeps the
// list in the page and sends each press through hub.act, but an artifact line's Open, which goes through the link door
// (link.open: checked, then shell.openExternal) with the line's own link. In a page this is window.AidinalHubNeeds.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalHubNeeds = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const WAKE_MS = 700;
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const LINK_ICON = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M4 1H1v8h8V6M6 1h3v3M9 1L4.5 5.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
  const WORDS = Object.freeze({
    calm: 'Nothing needs you right now.',
    driving: 'The main orb is driving the screen.',
    approve: 'The main orb needs your Approve before it goes on.',
    failed: 'That did not work.',
    reword: 'Say it the way you want it',
    answer: 'Your answer',
    rewordLabel: 'The suggestion in your own words',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);

  /**
   * Whether a line's Approve sleeps now: for WAKE_MS after the line was first seen and after the window came to the front.
   * @param {{id: string, kind: string}} line
   * @param {number} now ms
   * @param {Map<string, number>} seen when each Approve line was first seen
   * @param {number} woke when the window last came to the front
   * @returns {boolean}
   */
  function approveAsleep(line, now, seen, woke) {
    return line.kind === 'approval' && now - Math.max(seen.get(line.id) || 0, woke) < WAKE_MS;
  }

  /**
   * When each Approve line was first seen, as a new map: a line seen before keeps its time, a new one is seen now.
   * @param {object[]} lines
   * @param {number} now
   * @param {Map<string, number>} seen
   * @returns {Map<string, number>}
   */
  function noteApproves(lines, now, seen) {
    return new Map(list(lines).filter(l => isObj(l) && l.kind === 'approval').map(l => [l.id, seen.get(l.id) || now]));
  }

  /**
   * One line: its name, the words it says, its detail in full where it has more, a picker's choices, and its buttons.
   * Its full sentence is its title and the start of what a screen reader says.
   * @param {object} l a line as hub.state gives it (lib/hub-chat.js lineView)
   * @param {{asleep?: boolean, go?: Set<string>}} o asleep: its Approve sleeps; go: the buttons drawn as the one to press
   * @returns {string}
   */
  function lineHtml(l, o) {
    const go = o && o.go instanceof Set ? o.go : new Set();
    const more = l.more ? `<p class="detail${l.whole ? ' whole' : ''}"${l.whole ? ' tabindex="0" aria-label="The whole message"' : ''}>${esc(l.more)}</p>` : '';
    const options = list(l.options);
    const opts = options.length ? `<ul class="opts" aria-label="Its choices, which you pick in the orb">${options.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
    const btns = list(l.buttons).filter(isObj).map(b => `<button type="button" class="btn${go.has(b.id) ? ' go' : ''}" data-b="${esc(b.id)}" data-words="${b.words ? 1 : ''}"`
      + `${o && o.asleep && b.id === 'approve' ? ' disabled' : ''}>${esc(b.label)}${b.id === 'open-mock' || b.id === 'open-link' ? LINK_ICON : ''}</button>`).join('');
    const dot = l.color ? ` style="background:${esc(l.color)}"` : '';
    const nameStyle = l.from && l.color ? ` style="color:${esc(l.color)}"` : '';
    return `<li class="line k-${esc(l.kind)}" data-id="${esc(l.id)}" title="${esc(l.text)}"><i class="dot"${dot}></i><div class="words"><b class="name"${nameStyle}>${esc(l.name)}</b>`
      + `<span class="text">${esc(l.say)}</span>${more}${opts}</div><div class="btns">${btns}</div></li>`;
  }

  /**
   * The whole list, or the calm line when nothing needs the person.
   * @param {object[]} lines
   * @param {{go?: Set<string>, now?: number, seen?: Map<string, number>, woke?: number}} o
   * @returns {string}
   */
  function listHtml(lines, o) {
    const shown = list(lines).filter(l => isObj(l) && str(l.id));
    if (!shown.length) return `<li class="calm">${esc(WORDS.calm)}</li>`;
    const seen = o && o.seen instanceof Map ? o.seen : new Map(), now = (o && o.now) || 0, woke = (o && o.woke) || 0;
    return shown.map(l => lineHtml(l, { go: o && o.go, asleep: approveAsleep(l, now, seen, woke) })).join('');
  }

  /**
   * The count on the Needs you tab: its words, whether it is muted at 0, and whether it pulses once because a line arrived
   * (never on the first count, and never under reduced motion).
   * @param {number} n
   * @param {number|null} before the count drawn last, or null at first
   * @param {boolean} still reduced motion
   * @returns {{text: string, zero: boolean, pulse: boolean}}
   */
  function countOf(n, before, still) {
    const c = typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    return { text: String(c), zero: c === 0, pulse: !still && typeof before === 'number' && c > before };
  }

  /**
   * The Live bar while the main orb drives the screen: shown, whether its Approve is in Needs you, and what it says.
   * @param {object|null} state hub.state's answer
   * @returns {{shown: boolean, needs: boolean, say: string}}
   */
  function liveView(state) {
    const s = isObj(state) ? state : {};
    if (s.driving !== true) return { shown: false, needs: false, say: '' };
    const needs = list(s.needs).some(l => isObj(l) && l.kind === 'approval');
    return { shown: true, needs, say: needs ? WORDS.approve : WORDS.driving };
  }

  /**
   * The Needs you list kept in the page: render(state) draws it again only when it changed (an open answer box keeps its
   * words and its focus), each press goes to hub.act, and an Approve wakes after its moment.
   * @param {{doc: Document, list: HTMLElement, count: HTMLElement, call: Function, tell: Function, go: Set<string>,
   *   refresh: Function, still: Function, hint: Function, onReply?: Function}} d hint() is the talk hint for an answer box
   * @returns {{render: Function, wake: Function, edges: Function, replyFocused: Function, input: Function}}
   */
  function createNeeds(d) {
    const el = d.list, doc = d.doc;
    let H = null, drawn = '', open = null, seen = new Map(), woke = 0, timer = 0, counted = null;
    const input = () => el.querySelector('.reply input');
    const changed = () => { if (typeof d.onReply === 'function') d.onReply(); };
    function edges() {
      const below = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
      el.classList.toggle('fade-top', el.scrollTop > 1); el.classList.toggle('fade-bottom', below);
    }
    function paintCount(n) {
      const c = countOf(n, counted, Boolean(d.still()));
      counted = Number(c.text); d.count.textContent = c.text; d.count.classList.toggle('zero', c.zero);
      if (!c.pulse) return;
      d.count.classList.remove('pulse'); void d.count.offsetWidth; d.count.classList.add('pulse');
    }
    function render(state) {
      H = state;
      const now = Date.now(), lines = list(H.needs);
      seen = noteApproves(lines, now, seen);
      if (lines.some(l => approveAsleep(l, now, seen, woke))) { clearTimeout(timer); timer = setTimeout(() => render(H), WAKE_MS + 20); }
      paintCount(H.needsCount);
      const html = listHtml(lines, { go: d.go, now, seen, woke });
      if (html === drawn) return;
      const keep = open ? { ...open, value: (input() || {}).value || '', focused: doc.activeElement === input() } : null;
      drawn = html; el.innerHTML = html;
      if (keep && lines.some(l => l.id === keep.id)) openReply(keep.id, keep.button, keep.value, keep.focused); else open = null;
      edges(); changed();
    }
    function close(li, form, opener) {
      open = null; form.remove(); li.classList.remove('open');
      if (opener) opener.hidden = false;
      edges(); changed();
    }
    function openReply(id, button, value = '', focus = true) {
      el.querySelectorAll('.reply').forEach(r => r.remove()); el.querySelectorAll('.line.open').forEach(l => l.classList.remove('open'));
      const li = [...el.querySelectorAll('.line')].find(x => x.dataset.id === id);
      if (!li) return;
      const line = list(H && H.needs).find(l => l.id === id) || {}, reword = button === 'reword';
      const form = doc.createElement('form'); form.className = 'reply';
      form.innerHTML = `<input maxlength="4000" aria-label="${esc(reword ? WORDS.rewordLabel : WORDS.answer)}" placeholder="${esc(reword ? WORDS.reword : d.hint())}">`
        + '<button type="submit" class="btn go">Send</button>';
      li.append(form); li.classList.add('open'); open = { id, button };
      const opener = li.querySelector(`button[data-b="${button}"]`); if (opener) opener.hidden = true;   // the box is the answer now
      const box = form.querySelector('input'); box.value = value || (reword ? str(line.detail) : '');
      form.addEventListener('submit', e => { e.preventDefault(); press(id, button, box.value); });
      box.addEventListener('keydown', e => { if (e.key === 'Escape') close(li, form, opener); });
      box.addEventListener('blur', changed);
      if (focus) box.focus();
      edges(); changed();
    }
    // An artifact line's page opens on this computer through the link door, which checks the link again.
    async function openLink(id) {
      const line = list(H && H.needs).find(l => isObj(l) && l.id === id);
      if (!line || !str(line.link)) return;
      const r = await d.call('link.open', { uri: line.link });
      if (r && r.error) d.tell(r.error, true);
    }
    async function press(id, button, words) {
      const r = await d.call('hub.act', { id, button, ...(words !== undefined ? { words } : {}) });
      if (r && r.ok) { if (open && open.id === id) open = null; d.tell(''); } else d.tell((r && (r.why || r.error)) || WORDS.failed, true);
      d.refresh();
    }
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-b]'), li = e.target.closest('.line');
      if (!b || !li) return;
      if (b.dataset.b === 'open-link') openLink(li.dataset.id);
      else if (b.dataset.words) openReply(li.dataset.id, b.dataset.b); else press(li.dataset.id, b.dataset.b);
    });
    el.addEventListener('scroll', edges, { passive: true });
    // Coming to the front puts Approve to sleep again for its moment.
    const wake = () => { woke = Date.now(); if (H) { drawn = ''; render(H); } };
    return { render, wake, edges, input, replyFocused: () => Boolean(input()) && doc.activeElement === input(), replyOpen: () => Boolean(open) };
  }

  return Object.freeze({ approveAsleep, noteApproves, lineHtml, listHtml, countOf, liveView, createNeeds, WAKE_MS, WORDS, LINK_ICON });
}));
