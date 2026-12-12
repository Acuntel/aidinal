'use strict';
// Computer use's screenshot, taken in Covort's main process through Electron's desktopCapturer: one display at the
// size the model sees it (lib/computer-screen.js), or a region of it cut at its real pixels, as a JPEG. It runs only
// when an orb asks for a screenshot; tests give a stand-in and never look at the real screen.

const QUALITY = 80;

/**
 * The screenshot function for one start of Covort.
 * @param {{desktopCapturer: {getSources: Function}, quality?: number}} deps Electron's desktopCapturer
 * @returns {(shot: {display: object, mapping: object}) => Promise<string>} a JPEG as base64
 */
function createCapture({ desktopCapturer, quality = QUALITY } = {}) {
  if (!desktopCapturer || typeof desktopCapturer.getSources !== 'function') throw new Error('Screenshots need Electron\'s desktopCapturer.');
  return async function capture({ display, mapping }) {
    const size = mapping.region ? { width: display.phys.width, height: display.phys.height } : { width: mapping.image.width, height: mapping.image.height };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size, fetchWindowIcons: false });
    const list = Array.isArray(sources) ? sources : [];
    const source = list.find(s => String(s.display_id) === String(display.id)) || (list.length === 1 && !String(list[0].display_id) ? list[0] : null);
    if (!source || !source.thumbnail) throw new Error(`Covort could not see display ${display.n} just now. Take the screenshot again.`);
    let img = source.thumbnail;
    if (img.isEmpty()) throw new Error('Windows gave Covort an empty picture of the screen. Take the screenshot again.');
    if (mapping.region) {
      const got = img.getSize();
      const sx = got.width / display.phys.width, sy = got.height / display.phys.height;
      img = img.crop({
        x: Math.round((mapping.phys.x - display.phys.x) * sx), y: Math.round((mapping.phys.y - display.phys.y) * sy),
        width: Math.max(1, Math.round(mapping.phys.width * sx)), height: Math.max(1, Math.round(mapping.phys.height * sy)),
      });
    }
    const now = img.getSize();
    if (now.width !== mapping.image.width || now.height !== mapping.image.height) img = img.resize({ width: mapping.image.width, height: mapping.image.height, quality: 'good' });
    return img.toJPEG(quality).toString('base64');
  };
}

module.exports = { createCapture, QUALITY };
