# Paths: how the guard reads a path the way Windows will, and which paths are protected. A protected file is
# found by every spelling of its path: \\?\ and \\.\ before a drive, \\?\UNC\, an administrative share of this
# computer (\\localhost\c$), a volume or device path (\\?\Volume{...}\, \\?\GLOBALROOT\...), junctions and links
# in its folders, 8.3 short names, stream names (::$DATA) and the trailing dots and spaces Windows drops. The
# rules match lib/hook-run.js (resolveFrom, unusual, realOf), so the hook and the guard agree.

$script:DriveDeviceRx = New-Regex '^[\\/]{2}[?.][\\/](?=[a-z]:)'
$script:DeviceRx = New-Regex '^[\\/]{2}[?.][\\/]'
$script:UncDeviceRx = New-Regex '^\\\\[?.]\\UNC\\'
$script:REAL_DEPTH_MAX = 64
# Whether each folder seen in this run is a junction or link (folders do not change while one call is judged).
$script:LinkSeen = @{}
# A stream name after a file or folder name (name:stream, name::$DATA); the colon of a drive stays.
$script:StreamRx = New-Regex '(?<!^[a-z]):[^\\/]*'
$script:PathApi = $null

function Resolve-PathFrom([string]$base, [string]$p) {
  try {
    $q = (ConvertFrom-RuleText $p).Trim().Trim('"', "'")
    if (-not $q) { return $null }
    $q = $script:DriveDeviceRx.Replace($q, '')
    if ($script:DeviceRx.IsMatch($q)) { return (Resolve-DevicePath $q) }
    if ($q -eq '~' -or $q.StartsWith('~/') -or $q.StartsWith('~\')) { $q = $env:USERPROFILE + $q.Substring(1) }
    if ($q -match '^/([a-zA-Z])(/|$)') { $q = $Matches[1] + ':/' + $q.Substring(3) }
    $q = $script:StreamRx.Replace($q, '')
    if (-not [IO.Path]::IsPathRooted($q)) { $q = [IO.Path]::Combine($base, $q) }
    return [IO.Path]::GetFullPath($q).TrimEnd('\', '/')
  } catch { return $null }
}

# A volume, device or \\?\UNC\ path: back slashes, and . and .. resolved by hand, as Windows does not resolve
# them after \\?\.
function Resolve-DevicePath([string]$q) {
  $parts = @($q.Replace('/', '\').Substring(4).Split('\') | Where-Object { $_ -ne '' -and $_ -ne '.' })
  $out = New-Object System.Collections.ArrayList
  foreach ($s in $parts) { if ($s -eq '..') { if ($out.Count -gt 1) { $out.RemoveAt($out.Count - 1) } } else { [void]$out.Add($s) } }
  return ($q.Substring(0, 4).Replace('/', '\') + ($out -join '\'))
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

# ---------- every spelling of a path ----------

# The path as Windows reads it on this computer: \\?\UNC\ as a share, an administrative share of this computer as
# its drive, and in every part a stream name (name:stream, name::$DATA) and trailing dots and spaces dropped.
function Get-PlainSpelling([string]$full, $ctx) {
  $p = $script:UncDeviceRx.Replace($full, '\\')
  $names = @('localhost', '127.0.0.1', '::1', '[::1]', '.', (Get-EnvValue $ctx 'COMPUTERNAME')) | Where-Object { $_ }
  $m = [regex]::Match($p, '^\\\\([^\\]+)\\([A-Za-z])\$(?=\\|$)')
  if ($m.Success -and ($names -contains $m.Groups[1].Value)) { $p = $m.Groups[2].Value + ':' + $p.Substring($m.Length) }
  $prefix = ''
  if ($p -match '^(\\\\[?.]\\[^\\]+|\\\\[^\\]+\\[^\\]+|[A-Za-z]:)') { $prefix = $Matches[1]; $p = $p.Substring($prefix.Length) }
  $parts = foreach ($s in $p.Split('\')) { $t = $s; $c = $t.IndexOf(':'); if ($c -ge 0) { $t = $t.Substring(0, $c) }; if ($t -ne '.' -and $t -ne '..') { $t = $t.TrimEnd('.', ' ') }; $t }
  return ($prefix + ($parts -join '\')).TrimEnd('\')
}

# Whether Windows may name this path by another spelling the guard can only learn from the file system: a share,
# volume or device path, a short name (a part with ~), or a folder on the way that is a junction or a link.
function Test-NeedsReal([string]$p) {
  if ($p.StartsWith('\\') -or $p.Contains('~')) { return $true }
  $dir = $p
  for ($i = 0; $i -lt $script:REAL_DEPTH_MAX -and $dir; $i++) {
    if (-not $script:LinkSeen.ContainsKey($dir)) {
      $link = $false
      try { $link = ([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint) -ne 0 } catch { $null = $_ }
      $script:LinkSeen[$dir] = $link
    }
    if ($script:LinkSeen[$dir]) { return $true }
    $up = [IO.Path]::GetDirectoryName($dir)
    if (-not $up -or $up -eq $dir) { break }
    $dir = $up
  }
  return $false
}

# Declares the Windows calls that give a file's final path (links, junctions, short names and devices resolved) and
# its identity. Declared without a compiler (Add-Type would start csc.exe, close to a second), and only when a path
# needs it, so ordinary calls stay quick.
function Initialize-PathApi {
  if ($script:PathApi) { return }
  $asm = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'AidinalGuardPath'), 'Run')
  $type = $asm.DefineDynamicModule('AidinalGuardPath').DefineType('AidinalGuardPath', 'Public, Class')
  $calls = @(
    @('CreateFileW', [IntPtr], @([string], [uint32], [uint32], [IntPtr], [uint32], [uint32], [IntPtr])),
    @('GetFinalPathNameByHandleW', [uint32], @([IntPtr], [Text.StringBuilder], [uint32], [uint32])),
    @('GetFileInformationByHandle', [bool], @([IntPtr], [byte[]])),
    @('CloseHandle', [bool], @([IntPtr]))
  )
  foreach ($c in $calls) {
    $m = $type.DefinePInvokeMethod($c[0], 'kernel32.dll', 'Public, Static, PinvokeImpl', 'Standard', $c[1], [Type[]]$c[2], 'Winapi', 'Unicode')
    $m.SetImplementationFlags('PreserveSig')
  }
  $script:PathApi = $type.CreateType()
}

# Runs $use on an open handle to the file or folder at $p (no access asked, links followed), or returns $null.
function Use-PathHandle([string]$p, [scriptblock]$use) {
  Initialize-PathApi
  $h = $script:PathApi::CreateFileW($p, 0, 7, [IntPtr]::Zero, 3, 0x02000000, [IntPtr]::Zero)
  if ($h -eq [IntPtr]::Zero -or $h -eq [IntPtr](-1)) { return $null }
  try { return (& $use $h) } finally { [void]$script:PathApi::CloseHandle($h) }
}

# The final path Windows gives a file or folder, or $null when it cannot be opened.
function Get-FinalPath([string]$p) {
  return (Use-PathHandle $p {
      param($h)
      $sb = New-Object Text.StringBuilder 32768
      $n = $script:PathApi::GetFinalPathNameByHandleW($h, $sb, [uint32]$sb.Capacity, 0)
      if ($n -eq 0 -or $n -ge $sb.Capacity) { return $null }
      return $sb.ToString()
    })
}

# A file's identity (its volume and file number), the same through every spelling of its path, or ''.
function Get-FileId([string]$p) {
  $id = Use-PathHandle $p {
    param($h)
    $info = New-Object byte[] 52
    if (-not $script:PathApi::GetFileInformationByHandle($h, $info)) { return '' }
    $vol = [BitConverter]::ToUInt32($info, 28); $hi = [BitConverter]::ToUInt32($info, 44); $lo = [BitConverter]::ToUInt32($info, 48)
    if ($hi -eq 0 -and $lo -eq 0) { return '' }
    return ('{0:x}:{1:x}:{2:x}' -f $vol, $hi, $lo)
  }
  return [string]$id
}

# The path with every link, junction, short name and device prefix resolved through the nearest part that
# exists, or $null when no part of it can be read.
function Get-RealPath([string]$p, $ctx) {
  if ($ctx.Real.ContainsKey($p)) { return $ctx.Real[$p] }
  $dir = $p; $rest = New-Object System.Collections.ArrayList; $real = $null
  for ($i = 0; $i -lt $script:REAL_DEPTH_MAX -and $dir; $i++) {
    $final = Get-FinalPath $dir
    if ($final) {
      $final = $script:UncDeviceRx.Replace($final, '\\')
      $final = $script:DriveDeviceRx.Replace($final, '')
      $real = (@($final.TrimEnd('\')) + @($rest)) -join '\'
      break
    }
    $cut = $dir.TrimEnd('\').LastIndexOf('\')
    if ($cut -le 2) { break }
    $rest.Insert(0, $dir.Substring($cut + 1).TrimEnd('.', ' '))
    $dir = $dir.Substring(0, $cut)
  }
  $ctx.Real[$p] = $real
  return $real
}

# The folders the protected lists are read from, and every folder above them, by identity (volume and file number).
function Get-KnownFolders($rules, $ctx) {
  if ($ctx.Real.ContainsKey('|known')) { return $ctx.Real['|known'] }
  $known = @{}
  foreach ($s in (Get-ProtectedSets $rules $ctx $false)) {
    $dir = $s.base
    for ($i = 0; $i -lt $script:REAL_DEPTH_MAX -and $dir; $i++) {
      $id = Get-FileId $dir
      if ($id -and -not $known.ContainsKey($id)) { $known[$id] = $dir }
      $up = [IO.Path]::GetDirectoryName($dir)
      if (-not $up -or $up -eq $dir) { break }
      $dir = $up
    }
  }
  $ctx.Real['|known'] = $known
  return $known
}

# A share, volume or device path spelled again from the nearest folder above it that is a known folder. Returns
# @{ local; seen }: local is '' when none is, and seen says whether any folder on the way could be read at all.
function Get-LocalSpelling([string]$p, $rules, $ctx) {
  $known = Get-KnownFolders $rules $ctx
  $dir = $p; $rest = New-Object System.Collections.ArrayList; $seen = $false
  for ($i = 0; $i -lt $script:REAL_DEPTH_MAX -and $dir; $i++) {
    $id = Get-FileId $dir
    if ($id -and $known.ContainsKey($id)) { return @{ local = ((@($known[$id]) + @($rest)) -join '\'); seen = $true } }
    $seen = $seen -or [bool]$id
    $cut = $dir.TrimEnd('\').LastIndexOf('\')
    if ($cut -le 2) { break }
    $rest.Insert(0, $dir.Substring($cut + 1).TrimEnd('.', ' '))
    $dir = $dir.Substring(0, $cut)
  }
  return @{ local = ''; seen = $seen }
}

# ---------- protected paths ----------

# The folders the protected lists are read from, each with its globs, by the spellings the guard can see.
function Get-ProtectedSets($rules, $ctx, [bool]$withReal) {
  $key = '|sets' + $withReal
  if (-not $ctx.Real.ContainsKey($key)) { $ctx.Real[$key] = Read-ProtectedSets $rules $ctx $withReal }
  return , $ctx.Real[$key]
}

function Read-ProtectedSets($rules, $ctx, [bool]$withReal) {
  $sets = New-Object System.Collections.ArrayList
  $bases = @(, @($script:Root, $rules.Protected.root))
  foreach ($k in @(@('AIDINAL_DATA', 'data'), @('AIDINAL_ORB_DIR', 'orb'))) {
    $dir = Get-EnvValue $ctx $k[0]
    if ($dir) { $bases += , @((Resolve-PathFrom $ctx.Cwd $dir), $rules.Protected[$k[1]]) }
  }
  foreach ($b in $bases) {
    if (-not $b[0]) { continue }
    [void]$sets.Add(@{ base = $b[0]; globs = $b[1] })
    if ($withReal -and (Test-NeedsReal $b[0])) { $r = Get-RealPath $b[0] $ctx; if ($r -and $r -ne $b[0]) { [void]$sets.Add(@{ base = $r; globs = $b[1] }) } }
  }
  return , @($sets)
}

# The say for one spelling of a path, or $null.
function Find-ProtectedSay([string]$full, $sets, $rules) {
  foreach ($s in $sets) {
    $rel = Get-RelativePath $s.base $full
    if (-not $rel) { continue }
    foreach ($g in $s.globs) { if ($rel -like $g) { return $rules.Protected.say } }
  }
  $slashed = $full.Replace('\', '/')
  foreach ($end in $rules.Protected.anywhere) { if ($slashed.EndsWith('/' + $end, [StringComparison]::OrdinalIgnoreCase)) { return $rules.Protected.anywhereSay } }
  return $null
}

# Whether the last parts of a path could name a protected item under some folder: for a share or device path
# that no file says where it is.
function Test-TailProtected([string]$full, $rules) {
  $parts = @($full.Replace('\', '/').Split('/') | Where-Object { $_ })
  $globs = @($rules.Protected.root) + @($rules.Protected.data) + @($rules.Protected.orb) + @($rules.Protected.anywhere)
  for ($k = 1; $k -le $parts.Count; $k++) {
    $tail = ($parts[($parts.Count - $k)..($parts.Count - 1)]) -join '/'
    foreach ($g in $globs) { if ($tail -like $g) { return $true } }
  }
  return $false
}

# What the orb wants to do when it writes a protected file, or $null: one of Aidinal's own files (beside the
# guard), a file the guard relies on to allow a call (in AIDINAL_DATA or the orb's folder), or, anywhere, a
# Claude Code settings file, whose env and hooks can turn the gates off. Every spelling of the path counts, and a
# share or device path that cannot be mapped to a folder here counts when its last parts could name one.
function Get-ProtectedSay([string]$full, $rules, $ctx) {
  $say = Find-ProtectedSay $full (Get-ProtectedSets $rules $ctx $false) $rules
  if ($say) { return $say }
  $plain = Get-PlainSpelling $full $ctx
  if ($plain -ne $full) { $say = Find-ProtectedSay $plain (Get-ProtectedSets $rules $ctx $false) $rules; if ($say) { return $say } }
  if (-not (Test-NeedsReal $plain)) { return $null }
  $sets = Get-ProtectedSets $rules $ctx $true
  $real = Get-RealPath $plain $ctx
  if ($real) { $say = Find-ProtectedSay $real $sets $rules; if ($say) { return $say } }
  if (-not $plain.StartsWith('\\')) { return $null }
  $loc = Get-LocalSpelling $plain $rules $ctx
  if ($loc.local) { return (Find-ProtectedSay $loc.local $sets $rules) }
  if (-not $real -and -not $loc.seen -and (Test-TailProtected $plain $rules)) { return $rules.Protected.say }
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
