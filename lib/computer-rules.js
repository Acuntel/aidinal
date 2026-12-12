'use strict';
// Computer use's tripwire in front of sends and spends (spec "Computer use"; Sam, 2026-12-11: "Never ask", except that
// clicking Send or Pay still asks). An orb drives the screen without asking, but a click on a control named Send, Pay,
// Place order and the like, Enter or Space on such a control when it has the keyboard, Enter or a typed line break in a
// mail or chat app, in a field named for a send, or on a browser's checkout page, ctrl+enter, alt+s in a mail app, a
// button with no name in a mail or chat app, a press on a control Covort could not read in one of those or a browser,
// and Enter in a terminal or the Run box (which would run a command past the guard) wait for the person's Approve. The words are
// read from the screen (the control's name, the window, the app), so this is a tripwire, not a lock: an app that names
// its Send button with a picture, or a send this list does not know, goes through, exactly as the guard's own word
// lists can miss a command. Ported from LocalFlow for Mac (AgentScreenRules.swift, AgentApps.swift, ShownText) and
// extended for Windows apps. Also here: Covort's own windows are never driven, and the Needs you line an Approve shows.
// Pure functions of data.
const { HIDDEN } = require('./needs');

const TEXT_MAX = 140;
const DETAIL_MAX = 600;
const LABEL_MAX = 60;
const APP_MAX = 30;
const NAME_MAX = 40;
const FIELD_MAX = 300;
const HIDDEN_ALL = new RegExp(HIDDEN.source, 'gu');
const REPLACEMENT = '�';

// Control names that spend money, then ones that send to a person, matched as whole words or phrases. A spend is
// checked first, so "Send money" is a spend.
const SPEND_WORDS = Object.freeze(['send money', 'pay', 'pay now', 'buy', 'buy now', 'purchase', 'place order', 'place your order', 'submit order',
  'order now', 'checkout', 'check out', 'complete purchase', 'complete order', 'confirm purchase', 'confirm payment', 'confirm order', 'transfer',
  'donate', 'subscribe', 'upgrade', 'book now', 'rent', 'top up', 'add funds', 'tip']);
const SEND_WORDS = Object.freeze(['send', 'send now', 'reply', 'reply all', 'forward', 'post', 'publish', 'submit', 'tweet', 'share now', 'invite']);
// Phrases holding a risky word that are everyday clicks.
const EVERYDAY = Object.freeze(['sign in', 'sign out', 'log in', 'log out']);

// Mail and chat programs, where Enter or a typed line break sends. Lowercase, without .exe.
const MESSENGERS = new Set(['outlook', 'olk', 'hxoutlook', 'hxmail', 'thunderbird', 'mailbird', 'mailclient', 'ms-teams', 'teams', 'slack', 'discord',
  'whatsapp', 'whatsapp.root', 'telegram', 'signal', 'zoom', 'skype', 'messenger', 'phoneexperiencehost', 'yourphone', 'beeper', 'element', 'wechat',
  'line', 'viber', 'superhuman', 'spark']);
const BROWSERS = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'arc', 'iexplore', 'chromium', 'thorium', 'librewolf', 'waterfox', 'floorp', 'zen']);
// Words in a browser's or a store app's window title that mean web mail or chat.
const WEB_MESSENGERS = Object.freeze(['gmail', 'outlook', 'mail', 'inbox', 'whatsapp', 'slack', 'teams', 'discord', 'messenger', 'telegram', 'signal',
  'linkedin', 'messages', 'instagram', 'facebook', 'twitter', 'x', 'hangouts', 'chat', 'superhuman', 'proton mail', 'phone link']);
// Programs and windows that run what is typed into them: a command typed there and sent with Enter goes past the guard.
const RUNNERS = new Set(['cmd', 'powershell', 'pwsh', 'windowsterminal', 'wt', 'conhost', 'openconsole', 'mintty', 'bash', 'wsl', 'wslhost',
  'alacritty', 'wezterm-gui', 'hyper', 'tabby', 'putty', 'kitty', 'conemu64', 'conemu']);
const RUNNER_CLASSES = new Set(['consolewindowclass', 'cascadia_hosting_window_class', 'mintty', 'putty', 'virtualconsoleclass']);
const APP_NAMES = Object.freeze({
  outlook: 'Outlook', olk: 'Outlook', hxoutlook: 'Mail', hxmail: 'Mail', 'ms-teams': 'Teams', teams: 'Teams', msedge: 'Microsoft Edge', chrome: 'Chrome',
  firefox: 'Firefox', whatsapp: 'WhatsApp', 'whatsapp.root': 'WhatsApp', phoneexperiencehost: 'Phone Link', yourphone: 'Phone Link', powershell: 'PowerShell',
  pwsh: 'PowerShell', cmd: 'Command Prompt', windowsterminal: 'Windows Terminal', explorer: 'File Explorer', code: 'Visual Studio Code', winword: 'Word',
  excel: 'Excel', powerpnt: 'PowerPoint', mintty: 'Git Bash',
});
// Words in a browser's window title that mean a checkout or payment page, where Enter in a form can place the order.
const SPEND_PAGES = Object.freeze(['checkout', 'check out', 'payment', 'pay', 'place order', 'place your order', 'purchase', 'billing',
  'order summary', 'review your order']);
// Controls whose value is what the person typed (lib/computer-input.ps1 names them as UI Automation does).
const EDITABLE = new Set(['edit', 'document', 'combobox', 'slider', 'scrollbar', 'spinner']);
// Controls a click presses: a Send drawn only as an icon is one of these with no name.
const PRESSABLE = new Set(['button', 'splitbutton', 'menuitem', 'hyperlink', 'image']);
// The consequence each kind of ask names.
const WHICH = Object.freeze({ send: 'may send something to a person', spend: 'may spend money', run: 'runs a command', flagged: 'the orb says cannot be undone',
  unread: 'may send something or spend money, and Covort could not read what is there' });

const str = v => (typeof v === 'string' ? v : '');
const lower = v => str(v).toLowerCase();
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordIn = (text, word) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(word)}($|[^\\p{L}\\p{N}])`, 'u').test(text);

/**
 * Text from an app, a web page or the model, made safe to show: characters that hide or reorder text show as U+FFFD,
 * whitespace runs are one space, and it is cut at max characters.
 * @param {*} text
 * @param {number} max
 * @returns {string}
 */
function shown(text, max) {
  const one = str(text).replace(/[\t\n\r]+/g, ' ').replace(HIDDEN_ALL, REPLACEMENT).replace(/\s+/g, ' ').trim();
  const chars = [...one];
  return chars.length <= max ? one : `${chars.slice(0, Math.max(0, max - 3)).join('').trimEnd()}...`;
}

/**
 * The first word or phrase in a control's name that spends or sends, ignoring case, look-alike forms (NFKC), characters
 * no one can see, and everyday phrases such as Sign in.
 * @param {string} title
 * @returns {{why: 'send'|'spend', word: string} | null}
 */
function riskyWord(title) {
  const visible = str(title).normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase().replace(/\s+/g, ' ');
  const cleaned = EVERYDAY.reduce((t, phrase) => t.split(phrase).join(' '), visible);
  const spend = SPEND_WORDS.find(w => wordIn(cleaned, w));
  if (spend) return { why: 'spend', word: spend };
  const send = SEND_WORDS.find(w => wordIn(cleaned, w));
  return send ? { why: 'send', word: send } : null;
}

const processOf = place => lower(isObj(place) ? place.process : '').replace(/\.exe$/, '');
const titleWords = place => lower(isObj(place) ? place.title : '').normalize('NFKC');

/** Whether the place is a mail or chat app, a store app or browser showing one, by program or window title. */
function isMessenger(place) {
  const proc = processOf(place);
  if (MESSENGERS.has(proc)) return true;
  if (!BROWSERS.has(proc) && proc !== 'applicationframehost') return false;
  const title = titleWords(place);
  return WEB_MESSENGERS.some(w => wordIn(title, w));
}

const isBrowser = place => BROWSERS.has(processOf(place));

/** Whether the place is a browser showing a checkout or payment page, by its window title. */
function isSpendPage(place) {
  if (!isBrowser(place)) return false;
  const title = titleWords(place).replace(/\p{Cf}/gu, '');
  return SPEND_PAGES.some(w => wordIn(title, w));
}

const elementOf = place => (isObj(place) && isObj(place.element) ? place.element : {});
// The input helper could not read the control (UI Automation was slow or refused), so its name is not known.
const isUnread = place => elementOf(place).unread === true;
const typeOf = place => lower(elementOf(place).type);

/** Whether the place runs what is typed into it: a terminal, a console, the Run box or an editor's terminal. */
function isRunner(place) {
  if (!isObj(place)) return false;
  if (RUNNERS.has(processOf(place)) || RUNNER_CLASSES.has(lower(place.cls))) return true;
  if (lower(place.cls) === '#32770' && processOf(place) === 'explorer' && lower(place.title) === 'run') return true;
  const el = isObj(place.element) ? place.element : {};
  return /^terminal\b/i.test(str(el.name) || str(el.label));
}

/**
 * Covort's own windows, and an Approve window the guard has open, are never driven: own.pid is Covort's process,
 * own.handles its windows' handles, own.pids the guard processes with an Approve window open.
 * @param {object} place where an action lands, from the input helper
 * @param {{pid?: number, handles?: number[], pids?: number[]}} own
 * @returns {boolean}
 */
function isOwn(place, own) {
  if (!isObj(place) || !isObj(own)) return false;
  if (Number.isSafeInteger(own.pid) && place.pid === own.pid) return true;
  if (Array.isArray(own.handles) && own.handles.includes(place.hwnd)) return true;
  return Array.isArray(own.pids) && own.pids.includes(place.pid);
}

/**
 * The app as people know it: Outlook for olk, Microsoft Edge for msedge, a store app by its window title.
 * @param {object} place
 * @returns {string}
 */
function appName(place) {
  const proc = processOf(place);
  if (Object.hasOwn(APP_NAMES, proc)) return APP_NAMES[proc];
  if (proc === 'applicationframehost' || !proc) return shown(isObj(place) ? place.title : '', APP_MAX) || 'an app';
  return shown(proc.charAt(0).toUpperCase() + proc.slice(1), APP_MAX);
}

const labelOf = place => str(elementOf(place).label) || str(elementOf(place).name);
const ask = (why, action, extra = {}) => ({ why, action, ...extra });

// Controls a key presses when they have the keyboard: the pressable ones, and one whose kind could not be told.
const KEY_PRESSABLE = new Set([...PRESSABLE, 'custom', '']);

// The control with the keyboard, when its name sends or spends: {why, label, field, pressable} where field says it is
// a box the person types into (where only Enter sends) and pressable that Enter or Space presses it; or null.
function focusedRisk(place) {
  const label = labelOf(place);
  const risky = riskyWord(label);
  return risky ? { why: risky.why, label, field: EDITABLE.has(typeOf(place)), pressable: KEY_PRESSABLE.has(typeOf(place)) } : null;
}

// Where a press Covort could not read may send or spend: a mail or chat app, or any browser page.
const unreadRisk = place => isUnread(place) && (isMessenger(place) || isBrowser(place));

function clickAsk(command, place) {
  const label = labelOf(place);
  const risky = riskyWord(label);
  if (risky) return ask(risky.why, `press "${shown(label, LABEL_MAX)}"`, { button: label });
  if (unreadRisk(place)) return ask('unread', `click at ${command.x}, ${command.y}`);
  if (!label && PRESSABLE.has(typeOf(place)) && isMessenger(place)) return ask('send', 'press a button with no name');
  return command.irreversible ? ask('flagged', `click at ${command.x}, ${command.y}`) : null;
}

// Keys as people write them: Enter, Ctrl+Enter, Alt+S.
const keysShown = keys => lower(keys).split('+').map(k => (k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1))).join('+');

// Enter and Space press the control that has the keyboard; Enter in a box named for a send sends what is in it.
function focusedKeyAsk(key, mods, place, shownKeys) {
  const f = focusedRisk(place);
  if (!f || (key !== 'return' && key !== 'space')) return null;
  const label = shown(f.label, LABEL_MAX);
  if (f.pressable) return ask(f.why, `press ${shownKeys} on "${label}"`, { keys: shownKeys, button: f.label });
  return key === 'return' && !mods.includes('shift') && typeOf(place) === 'edit' ? ask(f.why, `press ${shownKeys} in the field "${label}"`, { keys: shownKeys }) : null;
}

function keyAsk(command, place) {
  const { key, mods } = command.combo;
  const shownKeys = shown(keysShown(command.keys), LABEL_MAX);
  const keysAsk = why => ask(why, `press ${shownKeys}`, { keys: shownKeys });
  const enter = key === 'return';
  const focused = focusedKeyAsk(key, mods, place, shownKeys);
  if (focused) return focused;
  if (enter && isRunner(place) && !mods.includes('shift')) return keysAsk('run');
  if (enter && mods.includes('ctrl')) return keysAsk('send');
  if (enter && !mods.length && isMessenger(place)) return keysAsk('send');
  if (enter && !mods.length && isSpendPage(place)) return keysAsk('spend');
  if ((enter || key === 'space') && unreadRisk(place)) return keysAsk('unread');
  if (key === 's' && mods.length === 1 && mods[0] === 'alt' && isMessenger(place)) return keysAsk('send');
  return command.irreversible ? keysAsk('flagged') : null;
}

function typeAsk(command, place) {
  const lineBreak = /[\r\n]/.test(command.text);
  const typedAsk = (why, action = 'type and press Enter') => ask(why, action, { typed: command.text });
  const f = focusedRisk(place);
  if (f && f.pressable) return ask(f.why, `type into "${shown(f.label, LABEL_MAX)}"`, { typed: command.text, button: f.label });
  if (lineBreak && isRunner(place)) return typedAsk('run');
  if (lineBreak && isMessenger(place)) return typedAsk('send');
  if (lineBreak && f && typeOf(place) === 'edit') return typedAsk(f.why);
  if (lineBreak && isSpendPage(place)) return typedAsk('spend');
  if (lineBreak && unreadRisk(place)) return typedAsk('unread');
  return command.irreversible ? typedAsk('flagged', 'type text') : null;
}

/**
 * Whether an action waits for Approve, and what it would do in words. Only click, key and type can ask.
 * @param {object} command from lib/computer-tools.js parseCall
 * @param {object} place where it lands: {process, cls, title, element: {name, label}} from the input helper
 * @returns {{why: 'send'|'spend'|'run'|'flagged', action: string, button?: string, keys?: string, typed?: string} | null}
 */
function askFor(command, place) {
  if (!isObj(command)) return null;
  const p = isObj(place) ? place : {};
  const judge = { click: clickAsk, key: keyAsk, type: typeAsk }[command.tool];
  const a = judge ? judge(command, p) : null;
  return a ? { ...a, place: { process: str(p.process), cls: str(p.cls), title: str(p.title) } } : null;
}

// The line's sentence, under the orb's name wherever the line shows, cut to fit: the app goes first, then the action
// is shortened.
function sentence(a, app) {
  const tail = `, which ${WHICH[a.why] || WHICH.flagged}.`;
  const whole = `It wants to ${a.action}${app ? ` in ${app}` : ''}${tail}`;
  if (whole.length <= TEXT_MAX) return whole;
  const noApp = `It wants to ${a.action}${tail}`;
  if (noApp.length <= TEXT_MAX) return noApp;
  return `It wants to ${shown(a.action, Math.max(10, TEXT_MAX - tail.length - 14))}${tail}`;
}

function detailOf(a, place, context, typed) {
  const c = isObj(context) ? context : {};
  const message = str(c.body) || (a.typed ? '' : str(typed));
  const fields = [
    ['To', c.to], ['Subject', c.subject], ['Message', message],
    ['Button', a.button], ['Keys', a.keys], ['Text', a.typed], ['Window', isObj(place) ? place.title : ''],
  ].filter(([, v]) => str(v).trim()).map(([k, v]) => `${k}: ${shown(v, FIELD_MAX)}`);
  const end = 'Nothing happens until you press Approve.';
  const out = [];
  for (const f of fields) if ([...out, f, end].join('\n').length <= DETAIL_MAX) out.push(f);
  return [...out, end].join('\n');
}

/**
 * The Needs you line an Approve shows: who wants to do what, where and why it asks, with the exact words and
 * recipient when they could be read, and Approve and Deny.
 * @param {{ask: object, place?: object, orbName?: string, orbId?: string, id: string, context?: object, typed?: string}} spec
 *   context is {to, subject, body} read from the screen; typed is what the orb typed into this window
 * @returns {object} a line for ctx.needs.add
 */
function approvalLine({ ask: a, place, orbName, orbId, id, context, typed }) {
  const where = isObj(place) ? place : a.place;
  const app = where ? appName(where) : '';
  return {
    kind: 'approval', orb: str(orbId), orbName: shown(orbName, NAME_MAX) || 'An orb', text: sentence(a, app === 'an app' ? '' : app),
    detail: detailOf(a, where, context, typed), buttons: ['approve', 'deny'], data: { computer: { ask: str(id) } }, dedupe: `approval|computer|${str(id)}`,
  };
}

// ---------- the same Approve, for every place that can answer it (ctx.asks, lib/asks.js) ----------

// lib/asks.js's own kinds: a send or a spend as itself; a command in a terminal, a control that could not be read and
// what the orb marked as final are driving the screen, which the phone may approve too.
const SHARED_WHY = Object.freeze({ send: 'send', spend: 'spend', run: 'drive', unread: 'drive', flagged: 'drive' });
const SHARED_WORDS = Object.freeze({
  send: { reason: 'This may send something to a person.', approve: 'Approve and send' },
  spend: { reason: 'This may spend money.', approve: 'Approve and spend' },
  run: { reason: 'This runs a command in a terminal.', approve: 'Approve this step' },
  unread: { reason: `This ${WHICH.unread}.`, approve: 'Approve this step' },
  flagged: { reason: 'The orb says this cannot be undone.', approve: 'Approve this step' },
});
// lib/asks.js FIELDS and BOX_MAX: the most each part of an ask may hold.
const SHARED_MAX = Object.freeze({ header: 160, title: 200, tool: 120, orb: 80, box: 20000 });
const TOOL_PREFIX = 'mcp__computer__';
const ORB_ID = /^[A-Za-z0-9_-]{1,80}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const DOT = ` ${String.fromCharCode(0xb7)} `;

// One line of words, within max UTF-16 units as lib/asks.js counts them.
const oneLine = (v, max) => { const s = shown(v, max); return s.length <= max ? s : s.slice(0, max); };

// The exact words, whole: the first line says what it would do, then each field as it was read or typed.
function sharedBox(a, where, app, context, typed) {
  const c = isObj(context) ? context : {};
  const message = str(c.body) || (a.typed ? '' : str(typed));
  const head = `It wants to ${a.action}${app ? ` in ${app}` : ''}.`;
  const fields = [['To', c.to], ['Subject', c.subject], ['Message', message], ['Button', a.button], ['Keys', a.keys], ['Text', a.typed],
    ['Window', isObj(where) ? where.title : '']].filter(([, v]) => str(v).trim()).map(([k, v]) => `${k}: ${str(v)}`);
  const whole = [head, ...fields].join('\n');
  return whole.length <= SHARED_MAX.box ? { box: whole, cut: false } : { box: whole.slice(0, SHARED_MAX.box), cut: true };
}

/**
 * The ask lib/asks.js raises for an Approve, so the phone shows it beside the computer's line: the orb in its own colour,
 * what it would press, why it waits, and the exact words, recipient and window.
 * @param {{ask: object, place?: object, orbName?: string, orbId?: string, model?: string, color?: string, tool?: string,
 *   context?: object, typed?: string}} spec as approvalLine takes it, with the orb's model name, its own colour and the
 *   tool that asks
 * @returns {object} the fields of lib/asks.js raise
 */
function sharedAsk({ ask: a, place, orbName, orbId, model, color, tool, context, typed }) {
  const where = isObj(place) ? place : a.place;
  const app = where ? appName(where) : '';
  const shownApp = app === 'an app' ? '' : app;
  const name = shown(orbName, NAME_MAX) || 'An orb';
  const words = SHARED_WORDS[a.why] || SHARED_WORDS.flagged;
  const why = SHARED_WHY[a.why] || 'drive';
  const { box, cut } = sharedBox(a, where, shownApp, context, typed);
  const lines = box.split('\n').length;
  return {
    why, tool: oneLine(`${TOOL_PREFIX}${str(tool)}`, SHARED_MAX.tool), orb: ORB_ID.test(str(orbId)) ? orbId : '',
    header: oneLine(shown(model, NAME_MAX) ? `${name}${DOT}${shown(model, NAME_MAX)}` : name, SHARED_MAX.header),
    ...(COLOR.test(str(color)) ? { color: color.toLowerCase() } : {}),
    title: oneLine(`${name} wants to ${a.action}${shownApp ? ` in ${shownApp}` : ''}`, SHARED_MAX.title),
    reason: words.reason, approve: words.approve, box, lines: lines === 1 ? '1 line' : `${lines} lines`, cut, phone: true,
  };
}

/**
 * What the orb's tool call says when its action did not run.
 * @param {{action: string}} a
 * @param {'deny'|'timeout'|'stopped'|'unavailable'} how
 * @returns {string}
 */
function refusal(a, how) {
  const action = isObj(a) ? a.action : 'that';
  if (how === 'stopped') return 'The person pressed Stop. Nothing was done.';
  if (how === 'timeout') return `Nobody answered the Approve for ${action} in time. Nothing was done. Ask the person in words before trying again.`;
  if (how === 'unavailable') return `Covort could not show the Approve for ${action}, so nothing was done.`;
  return `The person did not approve: ${action}. Nothing was done. Ask them in words before trying again.`;
}

module.exports = { askFor, riskyWord, isMessenger, isRunner, isSpendPage, isUnread, isOwn, appName, approvalLine, sharedAsk, refusal, shown };
