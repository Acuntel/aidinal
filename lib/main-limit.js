'use strict';
// The main orb's usage limit, lifted out of hub.js with the same words. When the main orb's Claude Code stops a turn
// with err limit (its StopFailure hook line), limited() says what follows: the account it ran on is marked out for its
// model; the accounts part's choice (lib/accounts.js next) either moves it at once, or offers the next account in Needs
// you (Switch account or Wait), or leaves it waiting for its own account to reset. The one Needs you line is deduped
// account|main|limit. Switch account on that line moves the main orb (accountButton); its Claude Code then starts again
// on the new account in the same conversation and is given SAY.continue once ready. Once a turn stops the line goes
// (limitOver). Nothing is held: messages still go in. Pure: plain data in, plain data out, nothing is changed.

const LABEL_MAX = 30;
const LINE_DEDUPE = 'account|main|limit';
const DEFAULT_OWN = Object.freeze({ id: 'fable', name: 'Fable' });
const DEFAULT_FROM = Object.freeze({ id: '', label: 'Main' });
const SAY = Object.freeze({
  continue: 'Continue where you left off.',
  again: 'Your last message goes again now.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');

/**
 * An account's label clipped to 30 characters, with an ellipsis of three periods when cut.
 * @param {*} s
 * @returns {string}
 */
function clipLabel(s) {
  const t = str(s);
  return t.length > LABEL_MAX ? `${t.slice(0, LABEL_MAX - 3).trimEnd()}...` : t;
}

const accountOf = a => (isObj(a) ? { id: str(a.id), label: str(a.label) || str(a.id) } : null);
const fromOf = a => (isObj(a) ? { id: str(a.id), label: str(a.label) || DEFAULT_FROM.label } : { ...DEFAULT_FROM });
const ownOf = m => (isObj(m) && str(m.id) ? { id: m.id, name: str(m.name) || m.id } : { ...DEFAULT_OWN });

/**
 * The main orb's Needs you line for a usage limit: Switch account and Wait when another account still has its model,
 * else Wait alone.
 * @param {{from?: {id: string, label: string}, to?: {id: string, label: string}|null, own?: {id: string, name: string}}} [o]
 * @returns {object} a line for ctx.needs.add
 */
function limitLine(o = {}) {
  const from = fromOf(o.from), own = ownOf(o.own), to = accountOf(o.to);
  const text = to ? `The ${clipLabel(from.label)} account ran out of ${own.name} for the main orb, and ${clipLabel(to.label)} still has it.`
    : `No other account has ${own.name} left for the main orb, so it waits for its own to reset.`;
  return {
    kind: 'account', orb: '', orbName: 'Main orb', text, buttons: to ? ['switch-account', 'wait'] : ['wait'], dedupe: LINE_DEDUPE,
    data: { main: true, from: from.id, account: to ? to.id : '', model: own.id, limit: true },
  };
}

/**
 * What a usage limit on the main orb does. choice is what the accounts part's next() gave: {action: 'switch'|'offer'|
 * 'wait', account}. A switch is taken only to an account the accounts part lists; one it does not list is offered.
 * @param {{from?: {id: string, label: string}, own?: {id: string, name: string}, choice?: object, accounts?: object[]}} [o]
 *   from is the account the turn ran on, own the main orb's model
 * @returns {{markOut: {account: string, model: string}|null, switchTo: {id: string, label: string}|null, line: object|null, answer: string}}
 */
function limited(o = {}) {
  const from = fromOf(o.from), own = ownOf(o.own), choice = isObj(o.choice) ? o.choice : {};
  const listed = Array.isArray(o.accounts) ? o.accounts.filter(isObj).map(a => str(a.id)) : [];
  const to = accountOf(choice.account);
  const markOut = from.id ? { account: from.id, model: own.id } : null;
  if (choice.action === 'switch' && to && listed.includes(to.id)) {
    return { markOut, switchTo: to, line: null, answer: `The ${clipLabel(from.label)} account ran out of ${own.name}, so I moved to ${clipLabel(to.label)} with the same model.` };
  }
  const offered = choice.action === 'wait' ? null : to;
  const answer = offered ? `The ${clipLabel(from.label)} account ran out of ${own.name}. Press Switch account in Needs you to go on with ${clipLabel(offered.label)}, or Wait.`
    : `No other account has ${own.name} left, so I wait for the ${clipLabel(from.label)} account to reset. Your message goes again with your next one.`;
  return { markOut, switchTo: null, line: limitLine({ from, to: offered, own }), answer };
}

/**
 * Whether a Needs you line is the main orb's own usage-limit line.
 * @param {*} line
 * @returns {boolean}
 */
function isMainLimit(line) {
  return isObj(line) && line.kind === 'account' && isObj(line.data) && line.data.main === true && line.data.limit === true;
}

/**
 * The account Switch account on the main orb's own account line moves it to, or '' for any other button or line.
 * @param {*} line the line the button was pressed on
 * @param {string} button
 * @returns {string} the account's id
 */
function accountButton(line, button) {
  if (button !== 'switch-account' || !isObj(line) || line.kind !== 'account' || !isObj(line.data) || line.data.main !== true) return '';
  return str(line.data.account);
}

/**
 * What the main orb says once it moved: with again, that its last message goes again now.
 * @param {string} label the account it moved to
 * @param {boolean} again
 * @returns {string}
 */
function movedWords(label, again) {
  const moved = `I moved to ${clipLabel(label)}.`;
  return again ? `${moved} ${SAY.again}` : moved;
}

/**
 * The ids of the main orb's usage-limit lines in a Needs you list: once a turn stops, they go.
 * @param {*} lines ctx.needs.list()
 * @returns {string[]}
 */
function limitOver(lines) {
  return (Array.isArray(lines) ? lines : []).filter(isMainLimit).map(l => str(l.id)).filter(Boolean);
}

module.exports = { limited, limitLine, isMainLimit, accountButton, movedWords, limitOver, clipLabel, SAY, LINE_DEDUPE };
