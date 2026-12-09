// The satellite drops' buttons, drawn from data: lib/satellite-model.js layout() gives where each drop sits and view()
// its sentence, and render(state) gives one see-through button over each drop, so a drop can be pointed at, clicked
// and found by a screen reader. The water of the drops is drawn on a canvas in the orb's own frame loop; these buttons
// only lie on top of it. Nothing here reads the page or the clock, so tests run it under Node; everything shown is
// escaped. State goes in data-state, never in a class name (state class names are the finish's colours). In a page this
// is window.AidinalSatellitesPage.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalSatellitesPage = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const SLOP = 3;                    // px of button past a drop's edge, as lib/satellite-model.js hit() counts them
  const STATES = Object.freeze(['running', 'done', 'failed', 'stopped']);
  const UNNAMED = 'A helper of this orb.';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  const px = n => `${Math.round(n * 10) / 10}px`;

  function buttonOf(d, views, cx, cy) {
    const x = num(d.x), y = num(d.y), r = num(d.r);
    if (!(typeof d.id === 'string' && d.id) || [x, y, r].some(Number.isNaN) || r <= 0) return '';
    const view = isObj(views) && isObj(views[d.id]) ? views[d.id] : null;
    const label = view && typeof view.label === 'string' && view.label ? view.label : UNNAMED;
    const state = STATES.includes(d.state) ? d.state : 'done';
    const side = 2 * (r + SLOP);
    const style = `left:${px(cx + x - r - SLOP)};top:${px(cy + y - r - SLOP)};width:${px(side)};height:${px(side)}`;
    return `<button type="button" class="sat" data-sat="${esc(d.id)}" data-state="${state}" style="${style}" aria-label="${esc(label)}" title="${esc(label)}"></button>`;
  }

  /**
   * One button over each drop.
   * @param {{drops?: object[], views?: Object<string, {label: string}>, center?: {x: number, y: number}}} state drops
   *   from layout(), each satellite's view() by id, and the middle of the glass in the page
   * @returns {string}
   */
  function render(state) {
    const s = isObj(state) ? state : {};
    const center = isObj(s.center) ? s.center : {};
    const cx = Number.isFinite(center.x) ? center.x : 0, cy = Number.isFinite(center.y) ? center.y : 0;
    const list = Array.isArray(s.drops) ? s.drops.filter(isObj) : [];
    return list.map(d => buttonOf(d, s.views, cx, cy)).join('');
  }

  return Object.freeze({ render, esc, SLOP });
}));
