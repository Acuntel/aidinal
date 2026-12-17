'use strict';
// A settings change from a paired device that went on past its answer (R2's 202, "Saving on the computer.", briefs/RM.md
// D2) and then did not take. Its sentence is told once on the computer, kept for that device and that setting for a
// minute, and given back in that device's next look at the group that shows the setting (R1's failed), so the device
// says why under the row instead of dropping its Saving line and showing the old value. The listener's settings event
// tells the device to look again. A newer change of the same setting from the same device forgets it. Nothing here
// reads or writes a file; the list is replaced, never edited in place.

const KEEP_MS = 60 * 1000;   // how long a device is told about a change that did not take
const MOST = 64;             // at most this many are kept, the newest

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = s => str(s).replace(/[.\s]+$/, '');

/**
 * The late results of one listener's settings writes.
 * @param {{now: () => number, reportOnce: (line: string) => void, changed: () => void}} o the clock, the way to tell the
 *   computer once, and the way to tell the devices to look again
 * @returns {{begin: (device: string, key: string) => void, settle: (device: string, key: string, r: object) => void,
 *   failed: (device: string, keys: string[]) => Object<string, string>}} begin when a write starts; settle with its late
 *   result ({status, body}); failed gives the sentences still kept for a device among the keys it is shown
 */
function create(o) {
  if (!isObj(o) || typeof o.now !== 'function' || typeof o.reportOnce !== 'function' || typeof o.changed !== 'function') {
    throw new Error('The late settings writes need a clock, a way to report and a way to tell the devices.');
  }
  let kept = [];   // [{device, key, say, at}], newest last
  const fresh = () => kept.filter(k => o.now() - k.at < KEEP_MS);
  const other = (device, key) => k => !(k.device === device && k.key === key);
  return Object.freeze({
    begin(device, key) { kept = fresh().filter(other(str(device), str(key))); },
    settle(device, key, r) {
      if (!isObj(r) || !(r.status >= 400)) return;
      const say = str(isObj(r.body) ? r.body.error : '') || 'The computer did not take that change.';
      o.reportOnce(`A change to ${str(key)} from a paired device did not take (${why(say)}).`);
      kept = [...fresh().filter(other(str(device), str(key))), { device: str(device), key: str(key), say, at: o.now() }].slice(-MOST);
      o.changed();
    },
    failed(device, keys) {
      const shown = new Set(Array.isArray(keys) ? keys : []);
      return Object.fromEntries(fresh().filter(k => k.device === str(device) && shown.has(k.key)).map(k => [k.key, k.say]));
    },
  });
}

module.exports = { create, KEEP_MS };
