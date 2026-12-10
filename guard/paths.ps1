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

# /proc/self/cwd (the folder the command runs in), /proc/self/root (/), and another process's folder.
$script:ProcFolderRx = New-Regex '^/proc/(?:self|thread-self|(?<pid>\d+))/(?<k>cwd|root)(?=/|$)'

# A Git Bash path (one leading /) with its . and .. parts taken out as bash takes them out, so /dev/../c/x is /c/x.
# /proc/self/cwd/x is ./x, /proc/self/root/c/x is /c/x, and /proc/<pid>/cwd/x lies where the guard cannot tell (ANY).
function Get-CollapsedPath([string]$p) {
  if ($p.StartsWith('/proc/')) {
    $m = $script:ProcFolderRx.Match($p)
    if ($m.Success) {
      $rest = $p.Substring($m.Length)
      if ($m.Groups['k'].Value -eq 'root') { return (Get-CollapsedPath ('/' + $rest.TrimStart('/'))) }
      if ($m.Groups['pid'].Success) { return ($script:ANY + $rest) }
      return ('.' + $rest)
    }
  }
  if (-not $p.StartsWith('/') -or $p.StartsWith('//') -or ($p.IndexOf('/.') -lt 0)) { return $p }
  $out = New-Object System.Collections.ArrayList
  foreach ($s in $p.Split('/')) { if ($s -eq '' -or $s -eq '.') { continue }; if ($s -eq '..') { if ($out.Count) { $out.RemoveAt($out.Count - 1) } } else { [void]$out.Add($s) } }
  $r = '/' + ($out -join '/')
  if ($p.EndsWith('/') -and $r -ne '/') { $r += '/' }
  return $r
}

# Each path is read once per run (-Check judges many calls): the answer depends only on the two words.
$script:ResolvedPaths = New-Object 'System.Collections.Generic.Dictionary[string,object]'
$script:RESOLVED_MAX = 20000

# The full path a word names, read from a folder, or $null when it names none.
function Resolve-PathFrom([string]$base, [string]$p) {
  # A folder that is not a full path is read from the process's own folder, which is not part of the key.
  if ($base -notmatch '^(?:[A-Za-z]:[\\/]|[\\/]{2})') { return (Read-PathFrom $base $p) }
  $key = $base + [char]0 + $p
  $hit = $null
  if ($script:ResolvedPaths.TryGetValue($key, [ref]$hit)) { return $hit }
  $full = Read-PathFrom $base $p
  if ($script:ResolvedPaths.Count -ge $script:RESOLVED_MAX) { $script:ResolvedPaths.Clear() }
  $script:ResolvedPaths[$key] = $full
  return $full
}

function Read-PathFrom([string]$base, [string]$p) {
  try {
    $q = (ConvertFrom-RuleText $p).Trim().Trim('"', "'")
    if (-not $q) { return $null }
    $q = $script:DriveDeviceRx.Replace($q, '')
    if ($script:DeviceRx.IsMatch($q)) { return (Resolve-DevicePath $q) }
    if ($q -eq '~' -or $q.StartsWith('~/') -or $q.StartsWith('~\')) { $q = $env:USERPROFILE + $q.Substring(1) }
    $q = Get-CollapsedPath $q
    # Git Bash spells a drive /c/ (and /cygdrive/c/, /proc/cygdrive/c/).
    if ($q -match '^(?:/proc)?/cygdrive/([a-zA-Z])(?=/|$)') { $q = $Matches[1] + ':/' + $q.Substring($Matches[0].Length).TrimStart('/') }
    elseif ($q -match '^/([a-zA-Z])(?=/|$)') { $q = $Matches[1] + ':/' + $q.Substring(2).TrimStart('/') }
    # A PowerShell provider path to the file system (FileSystem::C:\x, Microsoft.PowerShell.Core\FileSystem::C:\x).
    if ($q -match '^(?:Microsoft\.PowerShell\.Core\\)?FileSystem::(?<r>[\s\S]+)$') { $q = $Matches['r'] }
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
  $m = [regex]::Match($p, '^\\\\([^\\]+)\\([A-Za-z])\$(?=\\|$)')
  if ($m.Success) {
    $server = $m.Groups[1].Value; $me = Get-EnvValue $ctx 'COMPUTERNAME'
    if (@('localhost', '127.0.0.1', '::1', '[::1]', '.') -contains $server -or ($me -and $server -eq $me)) { $p = $m.Groups[2].Value + ':' + $p.Substring($m.Length) }
  }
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
    @('QueryDosDeviceW', [uint32], @([string], [Text.StringBuilder], [uint32])),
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

# A file's identity (its volume and file number), the same through every spelling of its path, or ''. With
# $withLinks, '<identity> <number of names>' (a hard link gives a file a second name).
function Get-FileId([string]$p, [bool]$withLinks = $false) {
  $id = Use-PathHandle $p {
    param($h)
    $info = New-Object byte[] 52
    if (-not $script:PathApi::GetFileInformationByHandle($h, $info)) { return '' }
    $vol = [BitConverter]::ToUInt32($info, 28); $hi = [BitConverter]::ToUInt32($info, 44); $lo = [BitConverter]::ToUInt32($info, 48)
    if ($hi -eq 0 -and $lo -eq 0) { return '' }
    $text = '{0:x}:{1:x}:{2:x}' -f $vol, $hi, $lo
    if ($withLinks) { $text += ' ' + [BitConverter]::ToUInt32($info, 40) }
    return $text
  }
  return [string]$id
}

# What a drive letter is on this computer: volume (a disk), other (subst or a mapped share, which point into
# another folder) or none (no such drive, so something could map it before the write runs). Kept per letter.
$script:DriveKinds = @{}
function Get-DriveKind([string]$letter) {
  $l = $letter.ToUpperInvariant()
  if ($script:DriveKinds.ContainsKey($l)) { return $script:DriveKinds[$l] }
  Initialize-PathApi
  $sb = New-Object Text.StringBuilder 1024
  $n = $script:PathApi::QueryDosDeviceW($l + ':', $sb, [uint32]$sb.Capacity)
  $target = $sb.ToString()
  $kind = if ($n -eq 0) { 'none' } elseif ($target -match '^\\Device\\(?:HarddiskVolume|CdRom|Floppy|Harddisk)') { 'volume' } else { 'other' }
  $script:DriveKinds[$l] = $kind
  return $kind
}

# The identities of the protected files that exist, by every glob of every protected list. Kept for one decision.
function Get-ProtectedIds($rules, $ctx) {
  if ($ctx.Real.ContainsKey('|ids')) { return $ctx.Real['|ids'] }
  $ids = @{}
  foreach ($s in (Get-ProtectedSets $rules $ctx $false)) {
    foreach ($g in $s.globs) {
      $level = @($s.base)
      foreach ($part in $g.Split('/')) {
        $next = New-Object System.Collections.ArrayList
        foreach ($d in $level) {
          if (-not [IO.Directory]::Exists($d)) { continue }
          try { foreach ($e in [IO.Directory]::EnumerateFileSystemEntries($d)) { if ([IO.Path]::GetFileName($e) -like $part) { [void]$next.Add($e) } } } catch { $null = $_ }
        }
        $level = @($next)
      }
      foreach ($f in $level) { if ([IO.File]::Exists($f)) { $id = Get-FileId $f; if ($id) { $ids[$id] = $true } } }
    }
  }
  $ctx.Real['|ids'] = $ids
  return $ids
}

# Whether an existing file is another name (a hard link) for a protected file.
function Test-LinkedProtected([string]$full, $rules, $ctx) {
  if (-not [IO.File]::Exists($full)) { return $false }
  $both = Get-FileId $full $true
  if (-not $both) { return $false }
  $id, $links = $both.Split(' ')
  if ([int]$links -le 1) { return $false }
  return (Get-ProtectedIds $rules $ctx).ContainsKey($id)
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
  if ($ctx.Real.ContainsKey($key)) { return , $ctx.Real[$key] }
  # One run of the guard (-Check judges many calls) reads the same folders for calls with the same places: they are
  # read once per run.
  $run = ($withReal, $ctx.Cwd, (Get-EnvValue $ctx 'AIDINAL_DATA'), (Get-EnvValue $ctx 'AIDINAL_ORB_DIR'), (Get-EnvValue $ctx 'USERPROFILE'),
    (Get-EnvValue $ctx 'HOME'), (Get-EnvValue $ctx 'CLAUDE_CONFIG_DIR')) -join [char]0
  if (-not $script:SetsCache.ContainsKey($run)) {
    if ($script:SetsCache.Count -ge $script:SETS_CACHE_MAX) { $script:SetsCache.Clear() }
    $script:SetsCache[$run] = Read-ProtectedSets $rules $ctx $withReal
  }
  $ctx.Real[$key] = $script:SetsCache[$run]
  return , $ctx.Real[$key]
}
$script:SetsCache = @{}
$script:SETS_CACHE_MAX = 500

function Read-ProtectedSets($rules, $ctx, [bool]$withReal) {
  $sets = New-Object System.Collections.ArrayList
  $bases = @(, @($script:Root, $rules.Protected.root))
  foreach ($k in @(@('AIDINAL_DATA', 'data'), @('AIDINAL_ORB_DIR', 'orb'))) {
    $dir = Get-EnvValue $ctx $k[0]
    if ($dir) { $bases += , @((Resolve-PathFrom $ctx.Cwd $dir), $rules.Protected[$k[1]]) }
  }
  if ($rules.Protected.config.Count -gt 0) { foreach ($d in (Get-RunConfigFolders $ctx)) { $bases += , @($d, $rules.Protected.config, $rules.Protected.anywhereSay) } }
  foreach ($b in $bases) {
    if (-not $b[0]) { continue }
    $say = if ($b.Count -gt 2) { $b[2] } else { '' }
    # Each set keeps its folder as Resolve-PathFrom spells it too, so a path is compared without resolving it again.
    [void]$sets.Add(@{ base = $b[0]; full = (Resolve-PathFrom $b[0] $b[0]); globs = $b[1]; say = $say })
    if ($withReal -and (Test-NeedsReal $b[0])) { $r = Get-RealPath $b[0] $ctx; if ($r -and $r -ne $b[0]) { [void]$sets.Add(@{ base = $r; full = (Resolve-PathFrom $r $r); globs = $b[1]; say = $say }) } }
  }
  return , @($sets)
}

# The Claude Code config folders (formats.md, "Claude Code config folders"): <home>/.claude, the folder
# CLAUDE_CONFIG_DIR names, and every folder directly under the account slots root (accounts.slotsDir in
# <AIDINAL_DATA>/config.json, or <home>/.claude-accounts). A folder holding a .credentials.json counts too; see
# Test-CredentialsFolder.
function Get-ConfigFolders($ctx) {
  $home0 = Get-EnvValue $ctx 'USERPROFILE'; if (-not $home0) { $home0 = Get-EnvValue $ctx 'HOME' }
  $out = New-Object System.Collections.ArrayList
  $found = @()
  if ($home0) { $found += Resolve-PathFrom $ctx.Cwd ($home0.TrimEnd('\', '/') + '\.claude') }
  $cfg = Get-EnvValue $ctx 'CLAUDE_CONFIG_DIR'
  if ($cfg) { $found += Resolve-PathFrom $ctx.Cwd $cfg }
  foreach ($d in $found) { if ($d) { [void]$out.Add($d) } }
  $slots = Get-SlotsRoot $ctx $home0
  if ($slots -and [IO.Directory]::Exists($slots)) {
    try { foreach ($d in [IO.Directory]::EnumerateDirectories($slots)) { [void]$out.Add($d); if ($out.Count -ge $script:WILD_MAX) { break } } } catch { $null = $_ }
  }
  return , $out.ToArray()
}

# The config folders, read once per run for the same home, config folder and data folder (-Check judges many calls).
function Get-RunConfigFolders($ctx) {
  $key = ($ctx.Cwd, (Get-EnvValue $ctx 'USERPROFILE'), (Get-EnvValue $ctx 'HOME'), (Get-EnvValue $ctx 'CLAUDE_CONFIG_DIR'), (Get-EnvValue $ctx 'AIDINAL_DATA')) -join [char]0
  if (-not $script:ConfigFoldersCache.ContainsKey($key)) {
    if ($script:ConfigFoldersCache.Count -ge $script:SETS_CACHE_MAX) { $script:ConfigFoldersCache.Clear() }
    $script:ConfigFoldersCache[$key] = Get-ConfigFolders $ctx
  }
  return , $script:ConfigFoldersCache[$key]
}
$script:ConfigFoldersCache = @{}

# The account slots root: accounts.slotsDir in <AIDINAL_DATA>/config.json, or <home>/.claude-accounts when that is
# empty or cannot be read.
function Get-SlotsRoot($ctx, [string]$home0) {
  $data = Get-EnvValue $ctx 'AIDINAL_DATA'
  if ($data) { $data = Resolve-PathFrom $ctx.Cwd $data }
  if ($data) {
    $json = Read-JsonFile ($data + '\config.json')
    $dir = Get-Str (Get-Prop $json 'accounts') 'slotsDir'
    if ($dir) { return (Resolve-PathFrom $ctx.Cwd $dir) }
  }
  if ($home0) { return (Resolve-PathFrom $ctx.Cwd ($home0.TrimEnd('\', '/') + '\.claude-accounts')) }
  return $null
}

# Whether a path names a protected.config file in a folder that holds a .credentials.json (a moved account slot).
function Test-CredentialsFolder([string]$full, $rules) {
  if ($rules.Protected.config.Count -eq 0) { return $false }
  $leaf = [IO.Path]::GetFileName($full)
  $hit = $false
  foreach ($g in $rules.Protected.config) { if ($leaf -like $g) { $hit = $true; break } }
  if (-not $hit) { return $false }
  $dir = [IO.Path]::GetDirectoryName($full)
  return ($dir -and [IO.File]::Exists((Join-Path $dir '.credentials.json')))
}

# The say for one spelling of a path, or $null.
function Find-ProtectedSay([string]$full, $sets, $rules) {
  foreach ($s in $sets) {
    # The part of the path under the set's folder, as Get-RelativePath gives it (an empty part never matches).
    $b = $s.full
    if (-not $b -or -not $full.StartsWith($b + '\', [StringComparison]::OrdinalIgnoreCase)) { continue }
    $rel = $full.Substring($b.Length + 1).Replace('\', '/')
    if (-not $rel) { continue }
    foreach ($g in $s.globs) { if ($rel -like $g) { if ($s['say']) { return $s.say }; return $rules.Protected.say } }
  }
  $slashed = $full.Replace('\', '/')
  foreach ($end in $rules.Protected.anywhere) { if ($slashed.EndsWith('/' + $end, [StringComparison]::OrdinalIgnoreCase)) { return $rules.Protected.anywhereSay } }
  return $null
}

# Whether the last parts of a path could name a protected item under some folder: for a share or device path
# that no file says where it is.
function Test-TailProtected([string]$full, $rules) {
  $parts = $full.Replace('\', '/').Split([char[]]'/', [StringSplitOptions]::RemoveEmptyEntries)
  $globs = Get-TailGlobs $full $rules
  if ($globs.Count -eq 0) { return $false }
  for ($k = 1; $k -le $parts.Count; $k++) {
    $tail = ($parts[($parts.Count - $k)..($parts.Count - 1)]) -join '/'
    foreach ($g in $globs) { if ($tail -like $g) { return $true } }
  }
  return $false
}

# The protected patterns a path's tails may match: each pattern's text before its first wildcard must be in the path
# and its text after its last wildcard must end it (a * matches across folders, so every tail is tried after this).
function Get-TailGlobs([string]$full, $rules) {
  if (-not $rules['TailGlobs']) {
    $list = New-Object System.Collections.ArrayList
    foreach ($g in @($rules.Protected.root) + @($rules.Protected.data) + @($rules.Protected.orb) + @($rules.Protected.anywhere)) {
      $a = $g.IndexOfAny([char[]]'*?['); $z = $g.LastIndexOfAny([char[]]'*?]')
      [void]$list.Add(@{ glob = $g; pre = $(if ($a -lt 0) { $g } else { $g.Substring(0, $a) }); suf = $(if ($z -lt 0) { $g } else { $g.Substring($z + 1) }) })
    }
    $rules['TailGlobs'] = $list.ToArray()
  }
  $p = $full.Replace('\', '/')
  $out = New-Object System.Collections.ArrayList
  foreach ($t in $rules['TailGlobs']) {
    if ($p.EndsWith($t.suf, [StringComparison]::OrdinalIgnoreCase) -and $p.IndexOf($t.pre, [StringComparison]::OrdinalIgnoreCase) -ge 0) { [void]$out.Add($t.glob) }
  }
  return , $out
}

# What the orb wants to do when it writes a protected file, or $null: one of Aidinal's own files (beside the
# guard), a file the guard relies on to allow a call (in AIDINAL_DATA or the orb's folder), or, anywhere, a
# Claude Code settings file, whose env and hooks can turn the gates off. Every spelling of the path counts, and a
# share or device path that cannot be mapped to a folder here counts when its last parts could name one.
function Get-ProtectedSay([string]$full, $rules, $ctx) {
  # The answer for one path is read once per run (as links and folders are, see LinkSeen), for the protected folders
  # that hold it or that it holds: a decision with other folders elsewhere (another orb's) gets the same answer.
  $key = $full + [char]0 + (Get-RelatedSetsKey $full $rules $ctx)
  $hit = $null
  if ($script:SayCache.TryGetValue($key, [ref]$hit)) { return $hit }
  $say = Read-ProtectedSay $full $rules $ctx
  if ($script:SayCache.Count -ge $script:RESOLVED_MAX) { $script:SayCache.Clear() }
  $script:SayCache[$key] = $say
  return $say
}
$script:SayCache = New-Object 'System.Collections.Generic.Dictionary[string,object]'

# The protected folders a path is in or holds, as one key.
function Get-RelatedSetsKey([string]$full, $rules, $ctx) {
  $sb = New-Object System.Text.StringBuilder
  foreach ($s in (Get-ProtectedSets $rules $ctx $false)) {
    $b = [string]$s.full
    if ($b -and ($full.StartsWith($b, [StringComparison]::OrdinalIgnoreCase) -or $b.StartsWith($full, [StringComparison]::OrdinalIgnoreCase))) { [void]$sb.Append($b).Append('|') }
  }
  return $sb.ToString()
}

function Read-ProtectedSay([string]$full, $rules, $ctx) {
  $say = Find-ProtectedSay $full (Get-ProtectedSets $rules $ctx $false) $rules
  if ($say) { return $say }
  if (Test-CredentialsFolder $full $rules) { return $rules.Protected.anywhereSay }
  $plain = Get-PlainSpelling $full $ctx
  if ($plain -ne $full) { $say = Find-ProtectedSay $plain (Get-ProtectedSets $rules $ctx $false) $rules; if ($say) { return $say } }
  if (Test-LinkedProtected $plain $rules $ctx) { return $rules.Protected.say }
  # A drive letter that is no disk here: subst or a mapped share points into another folder; no drive at all could be
  # mapped before the write runs, so its last parts count.
  $drive = if ($plain -match '^([A-Za-z]):') { Get-DriveKind $Matches[1] } else { 'volume' }
  if ($drive -eq 'none') { if (Test-TailProtected $plain $rules) { return $rules.Protected.say }; return $null }
  if ($drive -ne 'other' -and -not (Test-NeedsReal $plain)) { return $null }
  $sets = Get-ProtectedSets $rules $ctx $true
  $real = Get-RealPath $plain $ctx
  if ($real) { $say = Find-ProtectedSay $real $sets $rules; if ($say) { return $say }; if (Test-CredentialsFolder $real $rules) { return $rules.Protected.anywhereSay } }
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
