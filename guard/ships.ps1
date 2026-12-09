# Ships: pushes and deploys, and the checks gate that lets a checked ship pass.

# ---------- ship ----------

# git push [options] [<remote> [<refspec>...]]: whether it pushes every branch, whether it deletes, and its refspecs.
function Read-PushArgs([string[]]$toks) {
  $pos = New-Object System.Collections.ArrayList; $all = $false; $skip = $false; $repo = $false; $delete = $false
  foreach ($t in $toks) {
    if ($skip) { $skip = $false; continue }
    if ($t -in '--all', '--mirror', '--branches') { $all = $true; continue }
    if ($t -in '-d', '--delete') { $delete = $true; continue }
    if ($t -like '--repo*') { $repo = $true; $skip = ($t -eq '--repo'); continue }
    if ($t -in '-o', '--push-option', '--receive-pack', '--exec') { $skip = $true; continue }
    if ($t.StartsWith('-')) { continue }
    [void]$pos.Add($t)
  }
  return @{ all = $all; delete = $delete; specs = @($pos | Select-Object -Skip $(if ($repo) { 0 } else { 1 })) }
}

# Which protected branches a push reaches, the local refs it would send there, and whether it deletes one.
# A branch name the guard cannot read, such as $BRANCH, counts as main.
function Get-PushTargets($spec, [string]$dir, $rules, $ctx) {
  $branches = $rules.Ship.branches; $deletes = $spec.delete
  $hit = New-Object System.Collections.ArrayList; $refs = New-Object System.Collections.ArrayList
  if ($spec.all) { [void]$hit.Add($branches[0]); $refs.AddRange(@($branches)) }
  $specs = @($spec.specs)
  if ($specs.Count -eq 0 -and -not $spec.all) { $specs = @('HEAD') }
  foreach ($s in $specs) {
    $r = $s.TrimStart('+'); $src = $r; $dst = $r; $i = $r.LastIndexOf(':')
    if ($i -ge 0) { $src = $r.Substring(0, $i); $dst = $r.Substring($i + 1) }
    $dst = $dst -replace '^refs/heads/', ''
    if ($dst -eq 'HEAD' -or $dst -eq '@') { $git = Get-GitInfo $dir $ctx; $dst = $(if ($git) { $git.branch } else { $null }) }
    if ($dst -notmatch '^[\w./-]+$') { $dst = $null }
    if ($null -ne $dst -and $branches -notcontains $dst) { continue }
    [void]$hit.Add($(if ($dst) { $dst } else { $branches[0] }))
    if (-not $src) { $deletes = $true } elseif ($src -ne 'HEAD' -and $src -ne '@') { [void]$refs.Add($src) }
  }
  return @{ branches = @($hit); refs = @($refs); deletes = $deletes }
}

# The push's words. A PowerShell block comment (<# ... #>) can hide a refspec from a reader that stops at #,
# so then every word counts, as it did before redirections and comments were read.
function Get-PushWords([string]$rest) {
  $words = if ($rest.Contains('<#')) { @([regex]::Matches($rest, '(?:"[^"]*"|''[^'']*''|[^\s"''])+') | ForEach-Object { $_.Value }) } else { Split-ShellWords $rest }
  return , @(foreach ($t in $words) { $w = $t -replace '["''\\`]', ''; if ($w) { $w } })
}

function Get-PushShip($m, [string]$cmd, $rules, $ctx) {
  $pre = $m.Groups['pre'].Value
  $dir = Resolve-CommandDir $cmd $m.Index $ctx
  $c = [regex]::Match($pre, '-C\s+("[^"]*"|''[^'']*''|\S+)')
  if ($c.Success -and $dir) { $dir = Resolve-PathFrom $dir $c.Groups[1].Value }
  if ($pre -match '--(git-dir|work-tree)' -or $cmd -match '\bGIT_(DIR|WORK_TREE)\b') { $dir = $null }
  $target = Get-PushTargets (Read-PushArgs (Get-PushWords $m.Groups['rest'].Value)) $dir $rules $ctx
  if ($target.branches.Count -eq 0) { return $null }
  return @{ say = $rules.Ship.pushSay.Replace('{branch}', $target.branches[0]); index = $m.Index; dir = $dir; refs = $target.refs; checkable = (-not $target.deletes); kind = 'push' }
}

# Whether a ship command names another folder or config: an argument that is a path, an option such as --cwd,
# --prefix or --config, or a bare word that is not a subcommand (vercel deploy site). A check of this folder does
# not cover that.
function Test-OtherPlace([string]$cmd, [int]$index, $rules) {
  $words = Split-ShellWords $script:StatementRx.Match($cmd, $index).Value
  $skip = $false
  foreach ($w in @($words | Select-Object -Skip 1)) {
    $t = ConvertFrom-RuleText ($w -replace '["'']', '')
    if ($rules.Ship.placeOptions -contains ($t -split '=', 2)[0]) { return $true }
    if ($t -match '[\\/]' -or $t -eq '..' -or $t.StartsWith('~')) { return $true }
    if ($skip) { $skip = $false; continue }
    if ($t.StartsWith('-')) { $skip = (-not $t.Contains('=')) -and ($rules.Ship.valueOptions -contains $t); continue }
    if (Test-ShipWord $t $rules) { continue }
    return $true
  }
  return $false
}

# A word of a ship command that names no place: . (this folder), a subcommand such as deploy or up, or a deploy
# script's name.
function Test-ShipWord([string]$t, $rules) {
  if ($t -eq '.' -or $t -eq '') { return $true }
  return ($rules.Ship.verbs -contains $t.ToLowerInvariant() -or $t -match '^deploy(?::prod(?:uction)?)?$')
}

function Find-Ships([string]$cmd, $rules, $ctx) {
  $found = New-Object System.Collections.ArrayList
  foreach ($s in $rules.Ship.commands) {
    foreach ($m in $s.regex.Matches($cmd)) {
      $checkable = $s.checkable -and -not (Test-OtherPlace $cmd $m.Index $rules)
      [void]$found.Add(@{ say = $s.say; index = $m.Index; dir = (Resolve-CommandDir $cmd $m.Index $ctx); refs = @(); checkable = $checkable; kind = 'folder' })
    }
  }
  foreach ($m in $script:PushRx.Matches($cmd)) { $p = Get-PushShip $m $cmd $rules $ctx; if ($p) { [void]$found.Add($p) } }
  return , @($found | Sort-Object { $_.index })
}

function Get-SelfChecking($ctx) {
  $raw = (Get-EnvValue $ctx 'AIDINAL_SHIP_SELF_CHECKING').Trim()
  if (-not $raw) { return , @() }
  if (-not $raw.StartsWith('[')) { return , @($raw -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
  try { $parsed = ConvertFrom-Json -InputObject $raw } catch { return , @() }
  return , @(foreach ($x in $parsed) { if ($x -is [string] -and $x.Trim()) { $x } })
}

function Test-SelfChecking([string]$cmd, [int]$index, $entries) {
  $rest = ($cmd.Substring($index) -replace '\s+', ' ').Trim()
  foreach ($e in $entries) {
    $n = ($e -replace '\s+', ' ').Trim()
    if (-not $n -or -not $rest.StartsWith($n, [StringComparison]::OrdinalIgnoreCase)) { continue }
    if ($rest.Length -eq $n.Length -or [string]$rest[$n.Length] -match '[\s;&|)]') { return $true }
  }
  return $false
}

function Test-IsOne($v) { return ((Test-IsNumber $v) -and $v -eq 1) }

function Test-Recent($at, $ctx, [long]$maxAge) {
  if (-not (Test-IsNumber $at)) { return $false }
  $age = $ctx.Now - [double]$at
  return ($age -ge (0 - $script:CLOCK_SKEW_MS) -and $age -le $maxAge)
}

function Read-OrbJson($ctx, [string]$name) {
  $orb = Get-EnvValue $ctx 'AIDINAL_ORB_DIR'
  if (-not $orb) { return $null }
  return (Read-JsonFile (Join-Path $orb $name))
}

# checks.json passes only when ok, under 2 hours old, and for the HEAD of the repo the command runs in (for a
# push, every ref it pushes is that HEAD; for a ship of the working folder, its tree is the folder's tree now),
# and only when nothing earlier in the same command can move HEAD before the ship runs, change the folder
# where the guard cannot follow, or hand the ship to another shell.
function Test-FreshCheck($ship, [string]$cmd, $ctx) {
  if (-not $ship.checkable) { return $false }
  $before = $cmd.Substring(0, $ship.index)
  if ($script:MovesHeadRx.IsMatch($before) -or $script:NestedShellRx.IsMatch($before) -or (Test-UnplacedCd $cmd $ship.index)) { return $false }
  $checks = Read-OrbJson $ctx 'checks.json'
  if ($null -eq $checks -or -not (Test-IsOne (Get-Prop $checks 'v'))) { return $false }
  $ok = Get-Prop $checks 'ok'
  if ($ok -isnot [bool] -or -not $ok) { return $false }
  if (-not (Test-Recent (Get-Prop $checks 'at') $ctx $script:CHECK_MAX_AGE_MS)) { return $false }
  $git = Get-GitInfo $ship.dir $ctx
  if ($null -eq $git -or -not (Test-SamePath $git.top (Get-Str $checks 'repo'))) { return $false }
  $head = Get-Str $checks 'head'
  if (-not $head -or -not $git.head.Equals($head, [StringComparison]::OrdinalIgnoreCase)) { return $false }
  foreach ($sha in (Get-GitRefShas $ship.dir $ship.refs)) {
    if (-not $sha -or -not $git.head.Equals($sha, [StringComparison]::OrdinalIgnoreCase)) { return $false }
  }
  if ($ship.kind -eq 'push') { return $true }
  # A ship that publishes the working folder passes only when the folder is what was checked.
  $tree = Get-Str $checks 'tree'
  return ([bool]$tree -and $tree -ceq (Get-GitTree $git.top $ctx))
}

# Under the checks gate a ship passes when it is listed as self-checking, or when a fresh passing check covers
# exactly what it ships. A ship that runs on another computer ($remote, a server's shell) is never covered.
function Test-ShipGate($ships, [string]$cmd, $ctx, [bool]$remote = $false) {
  $gate = (Get-EnvValue $ctx 'AIDINAL_SHIP_GATE').Trim().ToLowerInvariant()
  if ($gate -ne 'checks') { return (New-Verdict 'ask' 'ship' $ships[0].say) }
  $self = Get-SelfChecking $ctx
  foreach ($s in $ships) {
    if (Test-SelfChecking $cmd $s.index $self) { continue }
    if ($remote -or -not (Test-FreshCheck $s $cmd $ctx)) { return (New-Verdict 'ask' 'ship-unchecked' $s.say) }
  }
  return (New-Verdict 'allow' '' '')
}

# ---------- the working folder's fingerprint (formats.md, checks.json tree) ----------

# Each part is computed by git itself, run through cmd /d /c in the repo root, so lib/hook-run.js gets the same text.
$script:TreeParts = @(
  'git diff HEAD --binary | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin-paths | git hash-object --stdin'
)
$script:TREE_TIMEOUT_MS = 10000
$script:ShaRx = New-Regex '^[0-9a-f]{40,64}$'

# One part's output, trimmed, or '' when it fails, runs past its limit or is not a hash.
function Invoke-TreePart([string]$top, [string]$part, $ctx) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $comspec = Get-EnvValue $ctx 'ComSpec'
  $psi.FileName = $(if ($comspec) { $comspec } else { 'cmd.exe' }); $psi.Arguments = '/d /c "' + $part + '"'
  $psi.WorkingDirectory = $top; $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  $psi.EnvironmentVariables['GIT_OPTIONAL_LOCKS'] = '0'
  try { $p = [System.Diagnostics.Process]::Start($psi) } catch { return '' }
  $out = $p.StandardOutput.ReadToEndAsync(); $null = $p.StandardError.ReadToEndAsync()
  if (-not $p.WaitForExit($script:TREE_TIMEOUT_MS)) { try { $p.Kill() } catch { $null = $_ }; return '' }
  if ($p.ExitCode -ne 0) { return '' }
  $text = ([string]$out.Result).Trim()
  if (-not $script:ShaRx.IsMatch($text)) { return '' }
  return $text
}

# The working folder's fingerprint A:B:C, or '' when any part fails. Kept per repo for one decision.
function Get-GitTree([string]$top, $ctx) {
  if (-not $top) { return '' }
  $key = 'tree:' + $top
  if ($ctx.Git.ContainsKey($key)) { return $ctx.Git[$key] }
  $parts = New-Object System.Collections.ArrayList
  foreach ($part in $script:TreeParts) {
    $h = Invoke-TreePart $top $part $ctx
    if (-not $h) { $parts = $null; break }
    [void]$parts.Add($h)
  }
  $tree = if ($parts) { $parts -join ':' } else { '' }
  $ctx.Git[$key] = $tree
  return $tree
}
