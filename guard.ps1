# Covort guard: a PreToolUse hook. It reads the tool call on stdin and lets it run (exit 0) unless it
# sends a message to a person, spends money, ships a change, drives the screen or browser, or changes one
# of Covort's own files. Those wait for the person's Approve in a dark window; Deny exits 2 and tells
# the model why. Whenever the guard cannot read or decide, it blocks (exit 2). The rules live beside it
# in guard-rules.json.
#   guard.ps1                    the hook (stdin: the tool call)
#   guard.ps1 -Check cases.jsonl test only: prints {"verdict","why"} per case, opens nothing, never approves
#   guard.ps1 -RenderTo out.png  test only: draws the Approve window off screen (-Sample call.json picks the call)
#   guard.ps1 -Words lines.jsonl test only: one {"shell","command"} per line in, its commands' words as JSON out
# AIDINAL_GUARD_HEADLESS=1 blocks without loading WPF. AIDINAL_GUARD_FORCE_ERROR=build makes the window
# step throw (tests only). The log is <AIDINAL_DATA>/guard-log.txt, moved to guard-log.txt.old past 1 MB,
# and it never holds the command itself, only a sha256 prefix of it. Dot-sourcing the file (tests only)
# loads its functions and runs nothing.
param([string]$Check = '', [string]$RenderTo = '', [string]$Sample = '', [string]$Words = '')

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$script:Root = $PSScriptRoot
$script:CHECK_MAX_AGE_MS = 2 * 60 * 60 * 1000     # a passing check counts for 2 hours
# A driving lease never outlives 15 minutes, because a turn the person interrupts runs no Stop to end it.
$script:LEASE_MAX_AGE_MS = 15 * 60 * 1000
$script:CLOCK_SKEW_MS = 60 * 1000
$script:ANSWER_LIMIT_S = 840                       # the hook times out at 900 s; deny cleanly before that
# An open-window marker older than this was left by a guard that was stopped: no window outlives its answer limit.
$script:MARKER_MAX_AGE_MS = ($script:ANSWER_LIMIT_S + 60) * 1000
# Approve wakes up this long after its window is drawn or activated, so a stray or doubled click cannot land on it.
$script:APPROVE_DELAY_MS = 600
$script:WINDOW_STEP_PX = 44                        # each open window moves the next one this far, more than a button's height
$script:WINDOW_MAX_STEPS = 6
$script:EMPTY_RUN_MIN = 3                          # this many empty lines in a row fold into one visible note
$script:BOX_MAX_CHARS = 100000
$script:GIT_TIMEOUT_MS = 5000
$script:NEST_MAX = 4                              # how deep commands inside commands are read (bash -c "pwsh -c ...")
$script:CONVERT_MAX = 8                           # how many programs one simple command may hand on to (env wsl npx ...)
$script:REGEX_TIMEOUT = [TimeSpan]::FromSeconds(2)
$script:LOG_MAX_BYTES = 1048576
[regex]::CacheSize = 256                          # PowerShell's -match keeps only 15 patterns by default
$script:Stage = 'start'
$script:LogCtx = $null
$script:LogWhy = 'unreadable'
$script:LogTool = 'unknown'
$script:LogSubject = ''
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)

# The guard's parts, loaded in this order (later parts use what earlier ones define). A part that is missing or
# broken blocks the call: nothing can be decided without it.
$script:Parts = @('util', 'rules', 'paths', 'words', 'psread', 'pswalk', 'programs', 'ruletext', 'gitstate', 'inner', 'runners', 'valuerun','writes', 'sed', 'anywrite', 'loops', 'runwritten', 'capscan', 'commands', 'ships', 'drive', 'connectors', 'say', 'log', 'asks', 'window', 'check')
try {
  foreach ($script:Part in $script:Parts) { . (Join-Path $PSScriptRoot ('guard/' + $script:Part + '.ps1')) }
} catch {
  [Console]::Error.WriteLine('The guard could not load its parts, so it blocked this call. Tell the owner the guard needs a look. The error was: ' + ([string]$_.Exception.Message).Trim().TrimEnd('.') + '.')
  exit 2
}

# ---------- the hook ----------

function Stop-Call($ctx, $d, [string]$text) {
  Write-GuardLog $ctx 'BLOCKED' $d.why $script:LogTool $script:LogSubject
  Write-Stream $text $true
  return 2
}

# While the window is open its marker blocks every driving step of every orb and stops every lease from counting,
# and leases are ended first. If a lease cannot be ended, the window does not open. An approved driving step is
# refused when another Approve window opened while this one was up: run now, its click could land on that window.
# What the window shows is also an ask the phone can answer (guard/asks.ps1), gone when the window closes.
function Invoke-Ask($d, [string]$subject, $ctx) {
  $script:Stage = 'window'
  $offset = Get-WindowOffset $ctx
  $marker = Open-WindowMarker $ctx
  $ask = $null
  try {
    Clear-DriveLeases $ctx
    if ((Get-EnvValue $ctx 'AIDINAL_GUARD_FORCE_ERROR') -eq 'build') { throw 'The window step was told to fail for a test.' }
    $view = New-DialogView $d $subject $ctx $false
    $ask = Open-Ask $ctx $d $view $subject.Length
    $answer = Show-Dialog $view $offset $ask
  } finally { Close-Ask $ask; Close-WindowMarker $marker }
  $script:Stage = 'decide'
  if ($answer -eq 'approve' -and $d.why -eq 'drive' -and (Get-OtherMarkers $ctx).Count -gt 0) {
    return (Stop-Call $ctx $d (Get-DriveLateText $ctx))
  }
  if ($answer -eq 'approve') {
    if ($d.why -eq 'drive' -and $d.lease) { Write-DriveLease $ctx }
    Write-GuardLog $ctx 'APPROVED' $d.why $script:LogTool $subject
    return 0
  }
  Write-GuardLog $ctx 'DENIED' $d.why $script:LogTool $subject
  Write-Stream (Get-RefusalText $d $ctx $answer) $true
  return 2
}

function Invoke-Hook {
  $script:Mode = 'hook'
  $raw = Read-Stdin
  $call = ConvertFrom-JsonSafe $raw
  $ctx = New-Context (Get-ProcessEnv) $(if ($call) { [string](Get-Str $call 'cwd') } else { '' })
  $script:LogCtx = $ctx; $script:LogSubject = $raw
  $tool = if ($call) { Get-Str $call 'tool_name' } else { $null }
  if ($tool) { $script:LogTool = $tool }
  $rules = Read-Rules
  $d = if ($tool) { Get-Decision $call $rules $ctx } else { New-Verdict 'block' 'unreadable' '' }
  if ($d.verdict -eq 'allow') { return 0 }
  $script:LogWhy = $d.why
  if ($tool) { $script:LogSubject = Get-Subject $call $rules }
  if ($d.verdict -ne 'ask') { return (Stop-Call $ctx $d $(if ($d['busy']) { Get-DriveBusyText $ctx } else { Get-UnreadableText $ctx })) }
  if ((Get-EnvValue $ctx 'AIDINAL_GUARD_HEADLESS') -eq '1') { return (Stop-Call $ctx $d (Get-HeadlessText $d $ctx)) }
  return (Invoke-Ask $d $script:LogSubject $ctx)
}

function Write-Failure($err) {
  $msg = ([string]$err.Exception.Message).Trim().TrimEnd('.')
  $first = switch ($script:Stage) {
    'rules' { 'The guard could not load its rules, so it blocked this call.' }
    'window' { 'The Approve window could not open, so this was blocked.' }
    default { 'The guard hit an error, so it blocked this call.' }
  }
  if ($script:Mode -eq 'hook') {
    try { Write-GuardLog $script:LogCtx 'BLOCKED' $script:LogWhy $script:LogTool $script:LogSubject } catch { $msg = "$msg, and the log line failed too" }
  }
  Write-Stream "$first Tell $(Get-Owner $script:LogCtx $false) the guard needs a look. The error was: $msg." $true
}

# Runs the hook or a test mode and returns the exit code. Anything that goes wrong blocks with 2.
function Invoke-Main {
  $script:Mode = 'hook'
  try {
    if ($Check) { $code = Invoke-CheckFile $Check }
    elseif ($Words) { $code = Invoke-WordsFile $Words }
    elseif ($RenderTo) { $code = Invoke-Render $RenderTo $Sample }
    else { $code = Invoke-Hook }
    if ($code -isnot [int]) { throw 'The guard reached no clear answer.' }
    return $code
  } catch {
    Write-Failure $_
    return 2
  }
}

# Dot-sourcing (tests only) loads the functions above and runs nothing.
if ($MyInvocation.InvocationName -ne '.') { exit (Invoke-Main) }