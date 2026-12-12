'use strict';
// Computer use's actions as the input helper's small steps: a click, a drag, a scroll, typing and a key press, with
// the pauses of LocalFlow for Mac (ComputerActions.swift) so an app keeps up, the way a fast person would. Stop halts an
// action between any two steps (the signal), and whatever it holds down at that moment, a key or a mouse button, is
// let go, as it is when a step fails. Points are physical screen pixels (lib/computer-screen.js).
const keys = require('./computer-keys');

const PAUSE = Object.freeze({ afterMove: 50, betweenEvents: 10, betweenClicks: 60, betweenChunks: 15, dragSteps: 20 });
const MOD_VK = Object.freeze({ ctrl: keys.VK.ctrl, alt: keys.VK.alt, shift: keys.VK.shift, win: keys.VK.win });

/**
 * The error an action ends with when Stop was pressed.
 * @returns {Error & {stopped: true}}
 */
function stopped() {
  return Object.assign(new Error('The person pressed Stop, so it stopped there.'), { stopped: true });
}

/**
 * Waits ms, or less: Stop ends the wait at once with stopped().
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(stopped()); return; }
    const onAbort = () => { clearTimeout(timer); reject(stopped()); };
    const timer = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, Math.max(0, ms));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The actions, over a helper's request(op, args).
 * @param {{request: (op: string, args: object) => Promise<object>, sleep?: (ms: number, signal: AbortSignal) => Promise<void>}} deps
 * @returns {{click: Function, move: Function, drag: Function, scroll: Function, type: Function, press: Function}}
 */
function createActions({ request, sleep: wait = sleep }) {
  // One action: steps that check Stop first, and everything held let go at the end, however it ends.
  async function run(signal, body) {
    let held = [];
    const step = async (op, args) => { if (signal.aborted) throw stopped(); return request(op, args); };
    const pause = ms => wait(ms, signal);
    const same = (a, b) => a.op === b.op && a.id === b.id;
    const down = async (op, id, args) => { await step(op, { ...args, down: true }); held = [...held, { op, id, args }]; };
    const up = async (op, id, args) => { await step(op, { ...args, down: false }); held = held.filter(h => !same(h, { op, id })); };
    const tools = {
      step, pause,
      keyDown: (vk, ext) => down('key', vk, { vk, ext }), keyUp: (vk, ext) => up('key', vk, { vk, ext }),
      buttonDown: button => down('button', button, { button }), buttonUp: button => up('button', button, { button }),
    };
    try {
      await body(tools);
    } finally {
      for (const h of [...held].reverse()) {
        try { await request(h.op, { ...h.args, down: false }); } catch { /* the helper is gone; Windows lets go when it ends */ }
      }
    }
  }

  const holdMods = async (t, mods) => { for (const m of keys.MODIFIERS.filter(x => mods.includes(x))) { await t.keyDown(MOD_VK[m], m === 'win'); await t.pause(PAUSE.betweenEvents); } };
  const releaseMods = async (t, mods) => { for (const m of [...keys.MODIFIERS].reverse().filter(x => mods.includes(x))) await t.keyUp(MOD_VK[m], m === 'win'); };
  const moveTo = async (t, p) => { await t.step('move', { x: p.x, y: p.y }); await t.pause(PAUSE.afterMove); };
  const tap = async (t, vk, ext) => { await t.keyDown(vk, ext); await t.pause(PAUSE.betweenEvents); await t.keyUp(vk, ext); };

  return {
    click: (point, { button = 'left', clicks = 1, mods = [] } = {}, signal) => run(signal, async t => {
      await moveTo(t, point);
      await holdMods(t, mods);
      const count = Math.min(Math.max(clicks, 1), 3);
      for (let n = 1; n <= count; n++) {
        await t.buttonDown(button);
        await t.pause(PAUSE.betweenEvents);
        await t.buttonUp(button);
        if (n < count) await t.pause(PAUSE.betweenClicks);
      }
      await releaseMods(t, mods);
    }),
    move: (point, signal) => run(signal, t => moveTo(t, point)),
    drag: (from, to, signal) => run(signal, async t => {
      await moveTo(t, from);
      await t.buttonDown('left');
      await t.pause(PAUSE.afterMove);
      for (let s = 1; s <= PAUSE.dragSteps; s++) {
        const f = s / PAUSE.dragSteps;
        await t.step('move', { x: Math.round(from.x + (to.x - from.x) * f), y: Math.round(from.y + (to.y - from.y) * f) });
        await t.pause(PAUSE.betweenEvents);
      }
      await t.pause(PAUSE.afterMove);
      await t.buttonUp('left');
    }),
    scroll: (point, direction, amount, signal) => run(signal, async t => {
      await moveTo(t, point);
      for (let n = 0; n < amount; n++) { await t.step('wheel', { dir: direction, notches: 1 }); await t.pause(PAUSE.betweenChunks); }
    }),
    type: (text, signal) => run(signal, async t => {
      for (const s of keys.typingSteps(text)) {
        if (s.text) await t.step('text', { units: Array.from({ length: s.text.length }, (_, k) => s.text.charCodeAt(k)) });
        else await tap(t, s.key === 'tab' ? keys.VK.tab : keys.VK.return, false);
        await t.pause(PAUSE.betweenChunks);
      }
    }),
    press: (combo, signal) => run(signal, async t => {
      const mods = combo.mods.filter(m => MOD_VK[m] !== combo.vk);
      await holdMods(t, mods);
      await tap(t, combo.vk, combo.ext);
      await releaseMods(t, mods);
    }),
  };
}

module.exports = { createActions, sleep, stopped, PAUSE };
