# The words of each kind of ask, and the refusal the model reads.

# ---------- words ----------

# The person's name (AIDINAL_OWNER_NAME), else their id (AIDINAL_OWNER), else "the owner" (formats.md, Orb environment).
function Get-Owner($ctx, [bool]$startOfSentence) {
  foreach ($k in 'AIDINAL_OWNER_NAME', 'AIDINAL_OWNER') {
    $o = if ($ctx) { Get-EnvValue $ctx $k } else { [string][Environment]::GetEnvironmentVariable($k) }
    if ($o -and $o.Trim()) { return $o.Trim() }
  }
  if ($startOfSentence) { return 'The owner' }
  return 'the owner'
}

# For each kind of ask: why it asks, the quiet line under the box, the Approve button, and what the model does after a Deny.
$script:LEAVES = 'Nothing leaves this computer until you approve.'
$script:AskWords = @{
  'send' = @{ reason = 'This looks like sending a message to a person.'; note = $script:LEAVES; approve = 'Approve and send'
    next = 'Show {owner} the draft and what it would cost, and wait.' }
  'spend' = @{ reason = 'This looks like spending money.'; note = $script:LEAVES; approve = 'Approve and spend'
    next = 'Show {owner} what it would buy and what it would cost, and wait.' }
  'ship' = @{ reason = 'This would make a change live.'; note = $script:LEAVES; approve = 'Approve and ship'
    next = 'Tell {owner} what would go live, and wait.' }
  'ship-unchecked' = @{ reason = 'This would make a change live, and no check has passed for this exact commit in the last 2 hours.'
    note = $script:LEAVES; approve = 'Approve and ship'; next = 'Run the checks for this commit first, or tell {owner} why it should go live now, and wait.' }
  'drive' = @{ reason = 'This lets the orb click and type {where}.'; note = 'Nothing on your screen is touched until you approve.'
    approve = 'Approve for this turn'; next = 'Tell {owner} what you wanted to do on the screen, and wait.' }
  'protected' = @{ reason = "This changes a file that keeps Aidinal's guard and hooks working."; note = 'Nothing is changed until you approve.'
    approve = 'Approve the change'; next = 'Tell {owner} what you wanted to change in this file and why, and wait.' }
}

# Why the guard asks when it cannot tell everything a command would run.
$script:UnsureReason = 'The guard cannot tell everything this command would run, so it could send, spend or make a change live.'

# The words for one ask. "shown" is the reason in the window, which for driving also says how long an Approve lasts.
# An ask may carry its own reason (see New-UnsureVerdict).
function Get-Words($d) {
  $w = $script:AskWords[$d.why]
  if ($d.why -ne 'drive') { $r = if ($d['reason']) { [string]$d['reason'] } else { $w.reason }; return @{ reason = $r; shown = $r; note = $w.note; approve = $w.approve; next = $w.next } }
  $reason = $w.reason.Replace('{where}', $(if ($d['kind'] -eq 'screen') { 'on your screen' } else { 'in your browser' }))
  # The lease has no kind yet, so one Approve covers screen and browser tools alike; the words say so.
  $span = if ($d.lease) { 'One Approve lets it click and type on your screen and in your browser for the rest of this turn.' } else { 'Each step asks again.' }
  $approve = if ($d.lease) { $w.approve } else { 'Approve this step' }
  return @{ reason = $reason; shown = "$reason $span"; note = $w.note; approve = $approve; next = $w.next }
}

function Get-RefusalText($d, $ctx, [string]$answer) {
  $w = Get-Words $d
  $first = if ($answer -eq 'timeout') { "$(Get-Owner $ctx $true) did not answer in time, so this was not approved." } else { "$(Get-Owner $ctx $true) did not approve this." }
  return "$first $($w.reason) Do not try another way to do the same thing. $($w.next.Replace('{owner}', (Get-Owner $ctx $false)))"
}

function Get-HeadlessText($d, $ctx) {
  return "$(Get-Owner $ctx $true) has not approved this, and the Approve window cannot open in this run, so it was blocked. $((Get-Words $d).reason) Do not try another way to do the same thing."
}

function Get-DriveBusyText($ctx) {
  return "Another Approve window is open, so the guard blocks every step that drives the screen or the browser until it closes, and no click can land on it. Wait until $(Get-Owner $ctx $false) has answered it, then try again."
}

function Get-DriveLateText($ctx) {
  return "$(Get-Owner $ctx $true) approved this step, but another Approve window opened while this one was up, so the step did not run, because its click could land on that window. Wait until $(Get-Owner $ctx $false) has answered it, then ask again."
}

function Get-UnreadableText($ctx) {
  return "The guard could not read this tool call, so it blocked it. Tell $(Get-Owner $ctx $false) the guard needs a look."
}
