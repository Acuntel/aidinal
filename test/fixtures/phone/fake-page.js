'use strict';
// A browser for web/phone.js's browser part under Node: just enough of window and document for boot() to run, with
// fetch, EventSource, timers and animation frames that the test answers and moves by hand. A part's HTML is kept as
// text; writing it makes the message box and the drops' canvases again, as a browser makes new elements, so a box
// held from before is no longer the one on the page. Nothing here opens a window, a socket or a file.
const phonePage = require('../../../web/phone.js');

const STREAM_CLOSED = 2;

// A part of the page whose only children are the ones its HTML names: its message boxes (the main orb's, a sheet's, an
// open reply's), the drops' canvases and a sheet's frame, which keeps where it is scrolled to until it is made again.
// The main orb's and a sheet's boxes are textareas that grow (TB decision 1); a reply's is still an input. A box's
// closest('[data-orb]') is its form when the form names its orb, as a browser's would be.
// (TD contract C8 draws the words class first: <textarea class="msg-words" id="say-text" ...>.)
const BOXES = Object.freeze({ '#say-text': /<textarea\b[^>]*\sid="say-text"[^>]*>/, '#tell-text': /<textarea\b[^>]*\sid="tell-text"[^>]*>/, 'form.reply input': /<input id="r-[^"]*"[^>]*>/ });
const formOrb = (html, at) => { const forms = [...html.slice(0, at).matchAll(/<form\b[^>]*>/g)]; const last = forms.length ? forms[forms.length - 1][0] : ''; return (/\sdata-orb="([^"]*)"/.exec(last) || [])[1]; };
function element() {
  const handlers = {};
  let html = '', boxes = {}, canvases = [], frame = null;
  const boxOf = (tag, orb) => ({ value: (/\svalue="([^"]*)"/.exec(tag) || ['', ''])[1], disabled: /\sdisabled(?=[\s>])/.test(tag), blur() {}, focus() {}, matches: sel => /input/.test(sel),
    closest: sel => (sel === '[data-orb]' && orb !== undefined ? { getAttribute: k => (k === 'data-orb' ? orb : null) } : null) });
  return {
    dataset: {},
    get innerHTML() { return html; },
    set innerHTML(next) {
      html = String(next);
      boxes = Object.fromEntries(Object.entries(BOXES).map(([sel, re]) => { const tag = re.exec(html); return [sel, tag ? boxOf(tag[0], formOrb(html, tag.index)) : null]; }));
      canvases = [...html.matchAll(/<canvas data-drop="(\d+)"/g)].map(m => ({ dataset: { drop: m[1] }, getContext: () => ({}) }));
      frame = /<div class="sheet[ "]/.test(html) ? { scrollTop: 0 } : null;   // a sheet's frame scrolls itself, from the top when made again
    },
    querySelector: sel => (sel === '.sheet' ? frame : boxes[sel] || null),
    querySelectorAll: sel => (sel === 'canvas[data-drop]' ? canvases : []),
    contains: node => Boolean(node) && Object.values(boxes).includes(node),
    addEventListener(type, fn) { handlers[type] = [...(handlers[type] || []), fn]; },
    fire(type, event) { (handlers[type] || []).forEach(fn => fn(event)); },
  };
}

// Timers on a clock that moves only when the test says.
function clock() {
  let now = 0, next = 1, timers = new Map();
  const add = (fn, ms, every) => { const id = next++; timers = new Map([...timers, [id, { fn, at: now + (Number(ms) || 0), every }]]); return id; };
  const clear = id => { timers = new Map([...timers].filter(([k]) => k !== id)); };
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, x] = due;
      now = x.at;
      if (x.every) timers = new Map([...timers, [id, { ...x, at: x.at + x.every }]]);
      else clear(id);
      x.fn();
    }
    now = end;
  }
  return { setTimeout: (fn, ms) => add(fn, ms, 0), setInterval: (fn, ms) => add(fn, ms, Math.max(1, Number(ms) || 1)), clear, advance };
}

function eventSourceClass(streams) {
  return class FakeEventSource {
    constructor(url) { this.url = url; this.readyState = 0; this.closed = false; this.handlers = {}; streams.push(this); }
    addEventListener(type, fn) { this.handlers[type] = [...(this.handlers[type] || []), fn]; }
    close() { this.readyState = STREAM_CLOSED; this.closed = true; }
    fire(type, event = {}) { (this.handlers[type] || []).forEach(fn => fn(event)); }
  };
}

// fetch: each call waits until the test answers it (answer) or the page gives up on it (its signal aborts).
function fetcher(fetches) {
  return (url, init = {}) => new Promise((resolve, reject) => {
    const call = { url: String(url), init, settled: false };
    call.answer = (status, json) => { call.settled = true; resolve({ status, json: () => (json === undefined ? Promise.reject(new Error('no body')) : Promise.resolve(json)) }); };
    if (init.signal) init.signal.addEventListener('abort', () => { call.settled = true; reject(Object.assign(new Error('The fetch was stopped.'), { name: 'AbortError' })); });
    fetches.push(call);
  });
}

/**
 * Boots the phone page in a made-up browser.
 * @param {{water?: object, doc?: object, win?: object}} [opts] water: a stand-in for window.AidinalWater, to count what
 *   the page draws; doc and win: more members for the document and the window (createElement, Terminal)
 * @returns {object} the page's own running parts (p), its parts, and the hands the test moves it with
 */
function bootPage(opts = {}) {
  const fetches = [], streams = [], frames = new Map(), handlers = {}, docHandlers = {};
  const parts = Object.fromEntries(phonePage.PARTS.map(k => [k, element()]));
  const app = { ...element(), dataset: {}, querySelector: sel => { const m = /^\[data-part="(\w+)"\]$/.exec(sel); return m ? parts[m[1]] : null; } };
  const doc = { hidden: false, activeElement: null, body: { classList: { toggle() {} } }, getElementById: id => (id === 'app' ? app : null),
    addEventListener(type, fn) { docHandlers[type] = [...(docHandlers[type] || []), fn]; }, ...(opts.doc || {}) };
  const seen = hidden => { doc.hidden = hidden; (docHandlers.visibilitychange || []).forEach(fn => fn({ type: 'visibilitychange' })); };
  const time = clock();
  let frameId = 0;
  const win = {
    document: doc, devicePixelRatio: 1, navigator: {}, AbortController, AidinalWater: opts.water,
    localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false }),
    fetch: fetcher(fetches), EventSource: eventSourceClass(streams),
    setTimeout: time.setTimeout, clearTimeout: time.clear, setInterval: time.setInterval, clearInterval: time.clear,
    requestAnimationFrame: fn => { frameId += 1; frames.set(frameId, fn); return frameId; },
    cancelAnimationFrame: id => { frames.delete(id); },
    addEventListener(type, fn) { handlers[type] = [...(handlers[type] || []), fn]; },
    removeEventListener(type, fn) { handlers[type] = (handlers[type] || []).filter(f => f !== fn); },
    ...(opts.win || {}),
  };
  const p = phonePage.boot(win);
  const flush = async () => { for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r)); };
  return {
    p, parts, fetches, streams, flush, doc,
    advance: ms => time.advance(ms),
    fire: (type, more = {}) => (handlers[type] || []).forEach(fn => fn({ type, ...more })),
    // An event on the document, as its listeners hear it (a press, a key).
    docFire: (type, more = {}) => (docHandlers[type] || []).forEach(fn => fn({ type, ...more })),
    // The page goes to the background, or is seen again.
    hide: () => seen(true),
    show: () => seen(false),
    // Every frame the page asked for, at the time given, as the browser's next animation frame.
    frame: at => { const due = [...frames.values()]; frames.clear(); due.forEach(fn => fn(at)); },
    // The person types in the message box and taps Send.
    say: text => {
      const box = parts.composer.querySelector('#say-text');
      box.value = text;
      app.fire('submit', { target: { dataset: { act: 'say' }, querySelector: () => parts.composer.querySelector('#say-text') }, preventDefault() {} });
    },
    pending: what => fetches.filter(c => !c.settled && c.url.startsWith(what)),
    // A tap on a control with these data attributes, as the page's click handler sees it.
    tap: dataset => app.fire('click', { target: { closest: () => ({ tagName: 'BUTTON', disabled: false, dataset }) } }),
    // A tap on any target the test makes (one whose closest() answers as it likes).
    click: target => app.fire('click', { target }),
    // The person types in a box, as the page's input handler sees it.
    input: target => app.fire('input', { target }),
    // The person types in a sheet's message box and taps Send.
    tell: (orb, text) => app.fire('submit', { target: { dataset: { act: 'tell', orb }, querySelector: () => ({ value: text, blur() {} }) }, preventDefault() {} }),
  };
}

module.exports = { bootPage, STREAM_CLOSED };
