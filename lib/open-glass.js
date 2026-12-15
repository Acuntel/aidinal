// page-safe
// An open sub orb's look (Sam, 2026-12-11): "it's way too much border. It should have a glow the color that the terminal
// is." An open orb has no water band: its face fills the glass, with the glass's rounded corners, a thin edge line and
// a soft outer glow, both in the orb's own colour (lib/orb-identity.js), so every open orb's outline differs. The glow
// breathes slowly while the orb works and moves with a voice's loudness while someone talks into it (a slow swell under
// reduced motion), as the water did. The state is a small chip in the head row: mint Working, orange Needs you or Done,
// none when idle, and on the open Plain face only the ones that ask for the person (its feed says working and done). The
// minimized round orb keeps its water and its state line. The helper viewer's open view looks the
// same. Pure; in a page this is window.AidinalOpenGlass, in Node it is required like any other module.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.AidinalOpenGlass = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const EDGE = 1.5;                                                          // px, the edge line in the orb's colour
  const GLOW = Object.freeze({ blur: 22, spread: 2, rest: 0.8 });           // the outer glow in px, and its strength at rest
  const BREATH = Object.freeze({ seconds: 4.2, low: 0.55 });                // one slow breath while working, and how low it goes
  // A voice: the push lib/voice-level.js gives a frame, as a share of a loud push at the default Jiggle, brightens the
  // glow by up to bright and spreads it by up to grow px (the page's wider glow layer, styleOf); it follows each frame's
  // push by follow, so it jitters with the voice without flicker. Under reduced motion the meter's slow swell (up to
  // swellTop) spreads it instead.
  const VOICE = Object.freeze({ power: 0.02, bright: 0.2, grow: 10, follow: 0.5, swellTop: 0.035 });
  const REACH = GLOW.blur + GLOW.spread;                                    // px the glow takes past the glass at rest
  const NO_COLOR = '#9fb4ac';
  const HEX = /^#[0-9a-f]{6}$/i;
  const TAU = Math.PI * 2;
  const CHIPS = Object.freeze({
    working: Object.freeze({ word: 'Working', tone: 'working' }), waiting: Object.freeze({ word: 'Needs you', tone: 'needs' }),
    done: Object.freeze({ word: 'Done', tone: 'needs' }), failed: Object.freeze({ word: 'Failed', tone: 'failed' }),
    listening: Object.freeze({ word: 'Listening', tone: 'listening' }),
  });
  // The glow is drawn at least this light in OKLab, in the glass's own hue, so a dark glass colour lights the dark desk
  // about as much as a light one (its edge line keeps the true colour).
  const GLOW_L = 0.72;
  const CHROMA_STEPS = 20;   // a colour too vivid to be that light loses chroma in this many steps until it can be
  const SAT_CHIPS = Object.freeze({ running: 'working', done: 'done', failed: 'failed' });

  const isObj = v => v !== null && typeof v === 'object';
  const finite = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const text = v => (typeof v === 'string' ? v.trim() : '');
  const own = (map, key) => (typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null);

  /**
   * The colour an open orb is drawn in: its own glass colour, else the fallback (its model's), lowercase #rrggbb.
   * @param {*} color the orb's own colour
   * @param {*} [fallback]
   * @returns {string}
   */
  function colorOf(color, fallback) {
    if (typeof color === 'string' && HEX.test(color)) return color.toLowerCase();
    return typeof fallback === 'string' && HEX.test(fallback) ? fallback.toLowerCase() : NO_COLOR;
  }

  const toLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const toGamma = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

  // A #rrggbb colour in OKLab, [L, a, b].
  function oklabOf(hex) {
    const [r, g, b] = rgbOf(hex).map(v => toLinear(v / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }

  // An OKLab colour as #rrggbb, or '' when the screen cannot show it.
  function hexOfLab(L, a, b) {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (rgb.some(v => v < -1e-6 || v > 1 + 1e-6)) return '';
    return '#' + rgb.map(v => Math.round(toGamma(clamp(v, 0, 1)) * 255).toString(16).padStart(2, '0')).join('');
  }

  /**
   * The colour an open orb's glow is drawn in: its glass colour made at least GLOW_L light in OKLab, in the same hue,
   * with only as much chroma given up as the screen needs; a colour light enough already is kept.
   * @param {*} color the orb's own colour
   * @returns {string} lowercase #rrggbb
   */
  function lightOf(color) {
    const c = colorOf(color, NO_COLOR), [L, a, b] = oklabOf(c);
    if (L >= GLOW_L) return c;
    for (let k = CHROMA_STEPS; k >= 0; k -= 1) {
      const hex = hexOfLab(GLOW_L, a * k / CHROMA_STEPS, b * k / CHROMA_STEPS);
      if (hex) return hex;
    }
    return c;
  }

  /**
   * The page's style variables for a glass colour: --glass, --glass-rgb for colours with a share of light, and
   * --glow-rgb for the glow (lightOf).
   * @param {*} color
   * @returns {{'--glass': string, '--glass-rgb': string, '--glow-rgb': string}} frozen
   */
  function varsOf(color) {
    const c = colorOf(color, NO_COLOR);
    return Object.freeze({ '--glass': c, '--glass-rgb': rgbOf(c).join(', '), '--glow-rgb': rgbOf(lightOf(c)).join(', ') });
  }

  /**
   * The chip the head row shows for the orb page's state: idle, working, done or waiting (lib/orb-look.js shownOf), or
   * failed for a helper.
   * @param {*} state
   * @returns {{word: string, tone: string}|null} null for none
   */
  const chipOf = state => own(CHIPS, state);

  // The states the open Plain face never names (Sam, 2026-12-12: "It shouldn't even say it's working"): its drop says
  // it works and its summary says it is done.
  const QUIET = Object.freeze(['working', 'done']);

  /**
   * The chip the head row shows: a white Listening while someone holds the orb to talk, else the state's (chipOf); on
   * the open Plain face (plain) none for working or done.
   * @param {*} state the page's state
   * @param {boolean} listening
   * @param {boolean} [plain] the open orb shows its Plain feed
   * @returns {{word: string, tone: string}|null}
   */
  const chipFor = (state, listening, plain) => {
    if (listening === true) return chipOf('listening');
    return plain === true && QUIET.includes(state) ? null : chipOf(state);
  };

  /**
   * The chip for a helper's state (lib/satellite-model.js): running, done or failed; a stopped helper has none.
   * @param {*} state
   * @returns {{word: string, tone: string}|null}
   */
  const satChipOf = state => chipOf(own(SAT_CHIPS, state));

  /**
   * The open orb's pane with no water band: the glass from lib/orb-frame.js openFrame, the face the whole glass with its
   * corners, narrow when the glass is narrower than narrowAt. The frame given is left as it is.
   * @param {object|null} frame from openFrame
   * @param {number} narrowAt px
   * @returns {object|null} frozen, as openFrame's answer
   */
  function flatPane(frame, narrowAt) {
    if (!isObj(frame) || !isObj(frame.glass)) return null;
    const g = frame.glass;
    return Object.freeze({ ...frame, band: 0, face: Object.freeze({ w: g.w, h: g.h, round: g.round }), narrow: g.w < finite(narrowAt, 0) });
  }

  /**
   * The open glow at a moment: its strength (0 to 1) and how many px it grows past its rest on every side.
   * @param {{look?: string, seconds?: number, paused?: boolean, voice?: number, swell?: number}} input look as
   *   lib/orb-look.js lookOf gives it; voice the share from heard(); swell the meter's scale under reduced motion
   * @returns {{opacity: number, grow: number}}
   */
  function glowOf(input) {
    const o = isObj(input) ? input : {}, seconds = finite(o.seconds, 0), k = clamp(finite(o.voice, 0), 0, 1);
    const breath = o.look === 'working' && o.paused !== true ? BREATH.low + (1 - BREATH.low) * (1 + Math.cos(TAU * seconds / BREATH.seconds)) / 2 : 1;
    const swell = clamp((finite(o.swell, 1) - 1) / VOICE.swellTop, 0, 1);
    const round = (n, d) => Math.round(n * d) / d;
    return { opacity: round(clamp(GLOW.rest * breath + VOICE.bright * k, 0, 1), 1e4), grow: round(Math.min(VOICE.grow, VOICE.grow * (k + swell)), 100) };
  }

  /**
   * The voice on the glow after one step of lib/voice-meter.js: k follows the step's push as a share of a loud one, and
   * swell is the step's scale (reduced motion). The end of the talk puts it out. The last answer is left alone.
   * @param {{k: number, swell: number}|null} was
   * @param {{push?: {power: number}|null, scale?: number, done?: boolean}} step
   * @returns {{k: number, swell: number}}
   */
  function heard(was, step) {
    const s = isObj(step) ? step : {};
    if (s.done === true) return { k: 0, swell: 1 };
    const prev = clamp(finite(isObj(was) ? was.k : 0, 0), 0, 1), power = isObj(s.push) ? finite(s.push.power, 0) : 0;
    const target = clamp(power / VOICE.power, 0, 1), swell = finite(s.scale, 1);
    return { k: Math.round((prev + (target - prev) * VOICE.follow) * 1e4) / 1e4, swell: swell >= 1 ? swell : 1 };
  }

  /**
   * The glow's styles: the near glow's opacity, and how strong the wider glow round it is (--far, 0 to 1), which carries
   * its growth, so it spreads by changing only the strength of two still layers, never by scaling one past the face.
   * @param {{opacity: number, grow: number}|null} glow
   * @returns {{opacity: string, far: string}}
   */
  function styleOf(glow) {
    const g = isObj(glow) ? glow : {};
    return { opacity: clamp(finite(g.opacity, GLOW.rest), 0, 1).toFixed(3), far: clamp(finite(g.grow, 0) / VOICE.grow, 0, 1).toFixed(3) };
  }

  /**
   * What the open orb's head row says: its name, the model's with its number ("Fable 2"), and its title only when the
   * title says more than that.
   * @param {{model?: {name?: string}, number?: number, title?: string}} input
   * @returns {{name: string, title: string}}
   */
  function headOf(input) {
    const o = isObj(input) ? input : {}, model = text(isObj(o.model) ? o.model.name : '');
    const n = Number.isInteger(o.number) && o.number > 0 ? o.number : 0, name = model && n ? `${model} ${n}` : model, title = text(o.title);
    return { name, title: title === name || title === model ? '' : title };
  }

  return Object.freeze({ EDGE, GLOW, GLOW_L, BREATH, VOICE, REACH, NO_COLOR, colorOf, lightOf, varsOf, chipOf, chipFor, satChipOf, flatPane, glowOf, heard,
    styleOf, headOf });
});
