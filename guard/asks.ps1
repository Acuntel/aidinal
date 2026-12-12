# The ask the phone can answer. While the Approve window is open, the guard writes what the window shows, word for
# word, to <AIDINAL_DATA>/guard-asks/<id>.json (lib/asks.js reads it), and the window looks every 400 ms for
# <id>.answer.json, which Covort writes when the person taps Approve or Deny on the phone. Both files go when the
# window closes, however it was answered, so a decision on either side clears the ask on both. Only sends, spends,
# going live and the screen may be approved from the phone; a change to Covort's own files takes Deny only. Without
# AIDINAL_DATA, or when the file cannot be written, the window works as before and the phone never sees the ask.

$script:ASK_POLL_MS = 400
$script:ASK_BOX_MAX = 20000
$script:PHONE_WHYS = @('send', 'spend', 'ship', 'ship-unchecked', 'drive')

function Get-AsksDir($ctx) {
  $data = Get-EnvValue $ctx 'AIDINAL_DATA'
  if (-not $data.Trim()) { return $null }
  $base = Resolve-PathFrom $ctx.Cwd $data
  if (-not $base) { return $null }
  return (Join-Path $base 'guard-asks')
}

# The ask as lib/asks.js reads it. A box longer than the phone shows is cut and marked, and then only the computer
# can approve it.
function New-AskRecord($d, $view, [string]$id, [int]$subjectLength, $ctx) {
  $box = [string]$view.box
  $cut = ($subjectLength -gt $script:BOX_MAX_CHARS) -or ($box.Length -gt $script:ASK_BOX_MAX)
  if ($box.Length -gt $script:ASK_BOX_MAX) { $box = $box.Substring(0, $script:ASK_BOX_MAX) }
  $orb = (Get-EnvValue $ctx 'AIDINAL_ORB_ID').Trim()
  return [ordered]@{
    v = 1; id = $id; pid = $PID; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); why = [string]$d.why; tool = [string]$script:LogTool
    orb = $(if ($orb -match '^[A-Za-z0-9_-]{1,80}$') { $orb } else { '' }); header = [string]$view.header; color = [string]$view.color
    title = [string]$view.title; reason = [string]$view.reason; approve = [string]$view.approve; box = $box; lines = [string]$view.lines
    cut = [bool]$cut; phone = ($script:PHONE_WHYS -contains [string]$d.why)
  }
}

# Writes the ask through a temp file and a rename. Returns @{ id; file; answer; phone }, or $null when there is no data
# folder or the file could not be written: the window never depends on it.
function Open-Ask($ctx, $d, $view, [int]$subjectLength) {
  $dir = Get-AsksDir $ctx
  if (-not $dir) { return $null }
  $tmp = $null
  try {
    $id = ([guid]::NewGuid().ToString('N')).Substring(0, 16)
    $record = New-AskRecord $d $view $id $subjectLength $ctx
    [void][IO.Directory]::CreateDirectory($dir)
    $file = Join-Path $dir ($id + '.json'); $tmp = "$file.$PID.tmp"
    [IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $record -Compress -Depth 3), $script:Utf8)
    [IO.File]::Move($tmp, $file)
    return @{ id = $id; file = $file; answer = (Join-Path $dir ($id + '.answer.json')); phone = [bool]$record.phone }
  } catch {
    try { if ($tmp -and (Test-Path -LiteralPath $tmp)) { [IO.File]::Delete($tmp) } } catch { $null = $_ }
    return $null
  }
}

# The phone's answer for this ask: 'approve' (only for an ask the phone may approve), 'deny', or '' while there is none.
function Read-AskAnswer($ask) {
  if (-not $ask) { return '' }
  $a = Read-JsonFile $ask.answer
  if ($null -eq $a -or (Get-Prop $a 'v') -ne 1 -or (Get-Str $a 'id') -ne $ask.id) { return '' }
  $answer = Get-Str $a 'answer'
  if ($answer -eq 'deny') { return 'deny' }
  if ($answer -eq 'approve' -and $ask.phone) { return 'approve' }
  return ''
}

# The window's timer step: an answer from the phone closes the window with it.
function Update-FromPhone {
  $answer = Read-AskAnswer $script:GuardAsk
  if (-not $answer) { return }
  if ($script:AskTimer) { $script:AskTimer.Stop() }
  $script:GuardAnswer = $answer
  $script:GuardWin.Close()
}

function Close-Ask($ask) {
  if (-not $ask) { return }
  foreach ($f in @($ask.file, $ask.answer)) { try { [IO.File]::Delete($f) } catch { $null = $_ } }
}
