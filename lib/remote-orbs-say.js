'use strict';
// The sentences lib/remote-orbs.js answers a paired device with (briefs/RM.md D1, D3, D4, D6, D12): plain full
// sentences, as every word the phone shows. A function makes one with the orb's, the model's or the person's name.

const SUGGEST_MAX = require('./suggest').WORDS_MAX;

/** Every sentence, by what it answers. */
const SAY = Object.freeze({
  noModel: 'There is no model by that name on this computer.', words: 'The first message is one line of words.', empty: 'Type a message first.',
  long: 'A message holds at most 2,000 characters.', command: 'Words that start with ! or / run as a command, so type them on the computer.',
  hidden: 'This message holds a control or hidden character, so it was not sent.', accountId: 'Say which account, by its id.',
  account: 'That account cannot start an orb on this computer now, so pick another or let the computer pick.',
  space: 'There is no space by that name on this computer.', view: 'The view is Everyone or Only mine.',
  from: 'Say which teammate\'s orb it starts from, in a workspace.', full: 'Twelve orbs are open on the computer, so close one first.',
  notConnected: (name, names) => `${name} is not connected on this computer, so it cannot start. ${names ? `Connected now: ${names}.` : 'No model is connected now.'}`,
  noMain: 'The main orb is not running.', noPart: what => `The ${what} part is not running on the computer.`, orbId: 'That is not an orb on this computer.',
  noOrb: 'That orb is not open any more.', confirm: 'Confirm is true, or left out.', failed: 'That did not work on the computer. Try again in a moment.',
  started: n => `Started ${n} on your computer.`, notLocal: 'Only a local model can be downloaded.', haveIt: n => `${n} is on this computer already.`,
  pulling: n => `${n} is downloading on your computer. Start it once it says On this computer.`,
  mainAccount: 'The main orb moves to another account from its usage line in Needs you.', mainClose: 'The main orb never closes.',
  mainStart: 'Start the main orb again on the computer.', same: 'This orb is on that account already.',
  set: w => `It starts on ${w} the next time Claude Code starts here.`, resumed: w => `Starting again on ${w}, with the same chat.`,
  fresh: w => `Starting again on ${w}, in a new chat that starts from where the last one stood.`,
  refused: 'Claude Code could not start again on that account, so press Enter in its terminal to try again.',
  menuWait: n => `${n} is waiting for a choice on the computer, so Stop would answer it. Answer it there.`,
  unsentStop: n => `Words wait unsent in ${n}'s prompt on the computer, so Stop could send them. Clear them there.`,
  screen: 'Anything it was doing on the screen has stopped.', idle: 'Nothing is running in this orb right now, so there is nothing to stop.', stopped: 'Stopped.',
  closeAsk: n => `Close ${n}? Its Claude Code ends, and anything still running in it stops.`, running: 'Claude Code is running in this orb already.',
  startedAgain: 'Started again with the same chat.', notStarted: 'Claude Code could not start again in this orb.',
  peerId: 'Say which teammate\'s orb, and the workspace it is in.', peerGone: 'That orb is not on the map now.',
  nothingToStart: 'That orb has nothing public to start from yet.', noModelHere: 'This computer has no model to start an orb with.',
  writeFirst: 'Write what should change first.', tooLong: `That is longer than ${SUGGEST_MAX} characters, so say it in fewer words.`,
  noMail: 'This computer is not connected to the workspace yet.', notSent: 'The suggestion could not be sent. Try again in a moment.',
  suggested: (peer, me) => `${peer} sees it as From ${me} and says yes or no. Nothing changes in the orb until then.`,
});

module.exports = { SAY };
