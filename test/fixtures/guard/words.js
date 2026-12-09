'use strict';
// Word tables for test/guard.test.js: the tokenizer table, and the names the old guard and the brief list.

// Every spelling of one command, in bash, PowerShell and cmd, gives the same words.
const PUSH = ['git', 'push', 'origin', 'main'];
const DEPLOY = ['npm', 'run', 'deploy'];
const SPACED = ['npm', '--prefix', '../my site', 'run', 'deploy'];
const WORD_TABLE = [
  [PUSH, 'bash', 'git "push" origin main'],
  [PUSH, 'bash', "git 'push' origin main"],
  [PUSH, 'bash', 'git pu\\\nsh origin main'],
  [PUSH, 'bash', 'git push \\\n  origin main'],
  [PUSH, 'bash', 'git \\p\\u\\s\\h origin main'],
  [PUSH, 'bash', '"git" push origin \'main\' 2>&1 # a note'],
  [PUSH, 'bash', 'git push origin main > out.txt 2> err.txt'],
  [PUSH, 'bash', "git $'push' origin main"],
  // ANSI-C escapes (hex, octal, unicode), a locale string and brace lists, as bash expands them.
  [PUSH, 'bash', "git $'\\x70ush' origin main"],
  [PUSH, 'bash', "git $'\\160ush' origin main"],
  [PUSH, 'bash', "git $'\\u0070ush' origin main"],
  [PUSH, 'bash', 'git $"push" origin main'],
  [PUSH, 'bash', 'git {push,} origin main'],
  [PUSH, 'bash', '{git,} push origin main'],
  [PUSH, 'powershell', "git 'push' origin main"],
  [PUSH, 'powershell', '& git "push" origin main 2>&1'],
  [PUSH, 'powershell', 'git `p`u`s`h origin main'],
  [PUSH, 'powershell', 'git push `\r\n  origin main'],
  [PUSH, 'powershell', 'git ‘push’ origin “main”'],
  [PUSH, 'powershell', 'git push <# a note #> origin main # the end'],
  [PUSH, 'powershell', 'git "pu`sh" origin main'],
  // --% (stop parsing) hands the rest to the program as it stands.
  [PUSH, 'powershell', 'git --% push origin main'],
  [PUSH, 'cmd', 'git ^push "origin" main'],
  [PUSH, 'cmd', 'git p^u^s^h origin main 2>&1'],
  [PUSH, 'cmd', '"git" push origin main > out.txt'],
  [DEPLOY, 'bash', "npm run 'deploy'"],
  [DEPLOY, 'bash', 'npm "run" deploy >> log.txt'],
  [DEPLOY, 'bash', "$'\\x6e\\x70\\x6d' run deploy"],
  [DEPLOY, 'bash', 'npm run {deploy,}'],
  [DEPLOY, 'powershell', 'npm run "deploy" *> $null'],
  [DEPLOY, 'powershell', 'npm run `deploy'],
  [DEPLOY, 'powershell', 'npm --% run deploy'],
  [DEPLOY, 'cmd', 'npm run ^deploy'],
  [DEPLOY, 'cmd', 'npm "run" "deploy"'],
  [SPACED, 'bash', 'npm --prefix "../my site" run deploy'],
  [SPACED, 'bash', 'npm --prefix ../my\\ site run deploy'],
  [SPACED, 'powershell', "npm --prefix '../my site' run deploy"],
  [SPACED, 'powershell', 'npm --prefix ../my` site run deploy'],
  [SPACED, 'cmd', 'npm --prefix "../my site" run deploy'],
];

// The send and spend patterns of guard.ps1:17-30 at commit a976964, copied verbatim.
const OLD_PATTERNS = [
  'Send-MailMessage', '\\bsendmail\\b', '\\bmsmtp\\b', '\\bmutt\\b', '\\bmailx?\\s+-s\\b', 'smtp(lib|\\.|://|client)', 'mailto:',
  'signal-cli\\b.*\\bsend\\b', 'Signal\\.exe', '\\btwilio\\b', 'api\\.twilio\\.com', 'sendgrid', 'mailgun', 'postmarkapp',
  'resend\\.com', '\\bses(v2)?\\s+send', '\\bsns\\s+publish', 'pinpoint.*send', 'sms-voice',
  'chat\\.postMessage', 'hooks\\.slack\\.com', 'discord(app)?\\.com/api/webhooks', 'api\\.telegram\\.org',
  'graph\\.microsoft\\.com.*sendMail', 'gmail.*(messages|drafts)/send', 'PhoneExperienceHost', 'YourPhone',
  'osascript.*(Messages|Mail)', 'imessage', 'whatsapp',
  '\\bstripe\\b', 'api\\.stripe\\.com', 'paypal', 'braintree', 'squareup', 'checkout\\.', '\\bpurchase', 'buy-now',
  'register-domain', 'domains\\s+register', 'savings-?plans', 'reserved-instances',
  '\\baws\\s+\\S+\\s+(run-instances|create-db-instance|create-cluster|create-nat-gateway|allocate-address|create-load-balancer)',
  'terraform\\s+apply', '\\bpulumi\\s+up\\b', 'gcloud\\s+.*\\bcreate\\b', '\\baz\\s+.*\\bcreate\\b',
];

const CONNECTOR_WORDS = ['send', 'buy', 'purchase', 'pay', 'transfer', 'buy_domain', 'create_or_transfer_domain', 'create_project',
  'reply_to_board_thread', 'start_board_thread', 'schedule_board_message', 'edit_board_message', 'reply_comment',
  'reply_shared_comment', 'publish'];

module.exports = { PUSH, DEPLOY, SPACED, WORD_TABLE, OLD_PATTERNS, CONNECTOR_WORDS };
