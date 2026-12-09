# Paths: how the guard reads a path the way Windows will, and which paths are protected.

# ---------- paths ----------

function Resolve-PathFrom([string]$base, [string]$p) {
  try {
    $q = (ConvertFrom-RuleText $p).Trim().Trim('"', "'")
    if (-not $q) { return $null }
    if ($q.StartsWith('\\?\')) { $q = $q.Substring(4) }
    if ($q -eq '~' -or $q.StartsWith('~/') -or $q.StartsWith('~\')) { $q = $env:USERPROFILE + $q.Substring(1) }
    if ($q -match '^/([a-zA-Z])(/|$)') { $q = $Matches[1] + ':/' + $q.Substring(3) }
    if (-not [IO.Path]::IsPathRooted($q)) { $q = [IO.Path]::Combine($base, $q) }
    return [IO.Path]::GetFullPath($q).TrimEnd('\', '/')
  } catch { return $null }
}

function Get-RelativePath([string]$base, [string]$full) {
  $b = Resolve-PathFrom $base $base
  if (-not $b) { return $null }
  if ($full.Equals($b, [StringComparison]::OrdinalIgnoreCase)) { return '' }
  if (-not $full.StartsWith($b + '\', [StringComparison]::OrdinalIgnoreCase)) { return $null }
  return $full.Substring($b.Length + 1).Replace('\', '/')
}

function Test-SamePath([string]$a, [string]$b) {
  if (-not $a -or -not $b) { return $false }
  $x = Resolve-PathFrom $a $a; $y = Resolve-PathFrom $b $b
  return ($x -and $y -and $x.Equals($y, [StringComparison]::OrdinalIgnoreCase))
}

# What the orb wants to do when it writes a protected file, or $null: one of Aidinal's own files (beside the
# guard), a file the guard relies on to allow a call (in AIDINAL_DATA or the orb's folder), or, anywhere, a
# Claude Code settings file, whose env and hooks can turn the gates off.
function Get-ProtectedSay([string]$full, $rules, $ctx) {
  $sets = @(@{ base = $script:Root; globs = $rules.Protected.root })
  foreach ($k in @(@('AIDINAL_DATA', 'data'), @('AIDINAL_ORB_DIR', 'orb'))) {
    $dir = Get-EnvValue $ctx $k[0]
    if ($dir) { $sets += , @{ base = (Resolve-PathFrom $ctx.Cwd $dir); globs = $rules.Protected[$k[1]] } }
  }
  foreach ($s in $sets) {
    if (-not $s.base) { continue }
    $rel = Get-RelativePath $s.base $full
    if (-not $rel) { continue }
    foreach ($g in $s.globs) { if ($rel -like $g) { return $rules.Protected.say } }
  }
  $slashed = $full.Replace('\', '/')
  foreach ($end in $rules.Protected.anywhere) { if ($slashed.EndsWith('/' + $end, [StringComparison]::OrdinalIgnoreCase)) { return $rules.Protected.anywhereSay } }
  return $null
}

function Test-WriteCall($toolInput, $rules, $ctx) {
  $p = Get-Str $toolInput 'file_path'
  if (-not $p) { $p = Get-Str $toolInput 'notebook_path' }
  if ([string]::IsNullOrWhiteSpace($p)) { return (New-Verdict 'block' 'unreadable' '') }
  $full = Resolve-PathFrom $ctx.Cwd $p
  if (-not $full) { return (New-Verdict 'block' 'unreadable' '') }
  $say = Get-ProtectedSay $full $rules $ctx
  if ($say) { return (New-Verdict 'ask' 'protected' $say) }
  return (New-Verdict 'allow' '' '')
}
