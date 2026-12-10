# Programs that hand text to a shell of their own: ssh and wsl (their words joined with single spaces, run by the
# shell on the other side), watch, su -c, script -c, flock -c, parallel and sudo -s. That text is read as nested
# shell text in full mode, so every rule reads it as it reads a command typed at the top. Where one of them reads
# its commands on stdin instead, the stdin reader takes it (see Get-StdinText).

# ssh's options that take a value; any other option is a switch. A group of switches (-tt, -vp 22) takes a value
# when its last letter is one of these.
$script:SshValueLetters = 'BbcDEeFIiJLlmOoPpQRSWw'
$script:WatchValues = @('-n', '--interval', '-q', '--equexit')
$script:ScriptValues = @('-E', '--echo', '-o', '--output-limit', '-T', '--log-timing', '-I', '--log-in', '-O', '--log-out', '-B', '--log-io', '-m', '--logging-format')
$script:SuValues = @('-s', '--shell', '-g', '--group', '-G', '--supp-group', '-w', '--whitelist-environment')
$script:FlockValues = @('-w', '--wait', '--timeout', '-E', '--conflict-exit-code')
$script:SudoValues = @('-u', '--user', '-g', '--group', '-C', '--close-from', '-h', '--host', '-p', '--prompt', '-r', '--role', '-t', '--type',
  '-U', '--other-user', '-D', '--chdir', '-R', '--chroot', '-T', '--command-timeout')
$script:ParallelValues = @('-j', '--jobs', '-S', '--sshlogin', '-a', '--arg-file', '-d', '--delimiter', '-E', '-I', '-n', '--max-args', '-N', '-P',
  '--colsep', '--joblog', '--results', '--tmpdir', '--workdir', '--wd', '--timeout', '--delay', '--memfree', '--load', '--sshloginfile', '--slf')
# GNU parallel's replacement strings ({}, {.}, {1}, {/} and the like): text the guard cannot know.
$script:ParallelSlotRx = New-Regex '\{[^{}\s]*\}'

# Text a program hands to a shell, as nested text read in full mode. $moved says it runs in a folder the guard
# does not follow (another computer, a login shell's home).
function New-ShellText([string]$text, [bool]$moved) { return @{ text = $text; shell = 'bash'; mode = 'full'; moved = $moved } }

# The result for a program that runs what it reads on stdin with a shell.
function New-StdinShell([bool]$moved) { return @{ words = $null; nested = @(); moved = $moved; stdin = @{ shell = 'bash'; mode = 'full' } } }

# Where a program's own options end: the index of its first word that is not an option (or past --). $values names
# the options that take the next word.
function Skip-Options($words, [int]$from, $values) {
  $j = $from
  while ($j -lt $words.Count) {
    $w = [string]$words[$j]
    if ($w -eq '--') { return ($j + 1) }
    if (-not $w.StartsWith('-') -or $w -eq '-') { return $j }
    if ($values -ccontains $w) { $j += 2; continue }
    $j++
  }
  return $j
}

# ssh [options] host [command...]: the words after the host, joined with single spaces, run in the remote shell; with
# no command it runs what it reads on stdin.
function Read-Ssh($words, [int]$i) {
  $j = $i + 1; $local = [System.Collections.ArrayList]::new()
  while ($j -lt $words.Count) {
    $w = [string]$words[$j]
    if ($w -eq '--') { $j++; break }
    if (-not $w.StartsWith('-') -or $w -eq '-') { break }
    $last = $w.Substring($w.Length - 1)
    $takes = $w -cmatch '^-[a-zA-Z]+$' -and $script:SshValueLetters.Contains($last)
    # -o 'ProxyCommand=...' (or -oProxyCommand=...): a command ssh runs through a shell of its own.
    $opt = if ($w -ceq '-o' -and $j + 1 -lt $words.Count) { [string]$words[$j + 1] } elseif ($w -cmatch '^-o(?<v>.+)$') { $Matches['v'] } else { '' }
    $m = $script:SshCommandOptionRx.Match($opt)
    if ($m.Success) { [void]$local.Add((New-ShellText $m.Groups['v'].Value ($m.Groups['n'].Value -ieq 'RemoteCommand'))) }
    $j += $(if ($takes) { 2 } else { 1 })
  }
  $j++
  if ($j -ge $words.Count) { $r = New-StdinShell $true; $r.nested = @($local); return $r }
  return @{ words = $null; nested = @(@($local) + @(New-ShellText ((Get-WordsFrom $words $j) -join ' ') $true)); moved = $false }
}

# ssh's options whose value is a command: ProxyCommand, LocalCommand and KnownHostsCommand run here, RemoteCommand there.
$script:SshCommandOptionRx = New-Regex '^\s*(?<n>ProxyCommand|LocalCommand|KnownHostsCommand|RemoteCommand)\s*(?:=|\s)\s*(?<v>[\s\S]+)$'

# trap 'text' SIGNAL...: bash runs the text when the signal comes (EXIT: when the shell ends), in whatever folder the
# shell is in by then. With -p, -l or no text it runs nothing.
function Read-Trap($words, [int]$i) {
  $j = $i + 1
  if ($j -lt $words.Count -and [string]$words[$j] -eq '--') { $j++ }
  if ($j -ge $words.Count -or ([string]$words[$j]).StartsWith('-')) { return $null }
  return @{ words = $null; nested = @(New-ShellText ([string]$words[$j]) $true) }
}

# wsl runs its words through the Linux user's shell, joined with spaces, unless -e or --exec runs them as they are.
function Read-WslShell($words, [int]$i) {
  $j = $i + 1; $moved = $false
  while ($j -lt $words.Count) {
    $w = ([string]$words[$j]).ToLowerInvariant()
    if ($w -in '-e', '--exec') { return @{ words = @((Get-WordsBefore $words $i) + (Get-WordsFrom $words ($j + 1))); nested = @(); moved = $moved } }
    if ($w -eq '--') { $j++; break }
    if ($w -in '--cd', '-cd') { $moved = $true; $j += 2; continue }
    if ($w -in '-d', '--distribution', '-u', '--user', '--shell-type', '--distribution-id') { $j += 2; continue }
    if (-not $w.StartsWith('-')) { break }
    $j++
  }
  if ($j -ge $words.Count) { return @{ words = $null; nested = @(); moved = $moved } }
  return @{ words = $null; nested = @(New-ShellText ((Get-WordsFrom $words $j) -join ' ') $moved); moved = $false }
}

# watch [options] command...: the words joined with spaces run by sh -c, or as they are with -x (--exec).
function Read-Watch($words, [int]$i) {
  $exec = $false
  foreach ($w in (Get-WordsFrom $words ($i + 1))) { if ([string]$w -cin '-x', '--exec') { $exec = $true } }
  $j = Skip-Options $words ($i + 1) $script:WatchValues
  if ($j -ge $words.Count) { return @{ words = $null; nested = @() } }
  if ($exec) { return @{ words = @((Get-WordsBefore $words $i) + (Get-WordsFrom $words $j)) } }
  return @{ words = $null; nested = @(New-ShellText ((Get-WordsFrom $words $j) -join ' ') $false) }
}

# The text given to -c or --command (also -qc text, --command=text) among a program's words, or $null.
function Find-CommandOption($words, [int]$from, $values) {
  for ($j = $from; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -cmatch '^--command=(?<t>[\s\S]*)$') { return $Matches['t'] }
    if (($w -ceq '--command' -or $w -cmatch '^-[a-zA-Z]*c$') -and $j + 1 -lt $words.Count) { return [string]$words[$j + 1] }
    if ($values -ccontains $w) { $j++ }
  }
  return $null
}

# script -c text and su -c text run the text with a shell; without -c each starts a shell that reads stdin. su -
# (or -l, --login) starts in the user's home folder.
function Read-CommandShell($words, [int]$i, $values, [bool]$login) {
  $text = Find-CommandOption $words ($i + 1) $values
  $moved = $false
  if ($login) { foreach ($w in (Get-WordsFrom $words ($i + 1))) { if ([string]$w -cin '-', '-l', '--login') { $moved = $true } } }
  if ($null -eq $text) { return (New-StdinShell $moved) }
  return @{ words = $null; nested = @(New-ShellText $text $moved) }
}

# flock [options] file -c text, or flock [options] file command...: the command it holds the lock for.
function Read-Flock($words, [int]$i) {
  $j = Skip-Options $words ($i + 1) $script:FlockValues
  $j++
  if ($j -ge $words.Count) { return @{ words = $null; nested = @() } }
  $w = [string]$words[$j]
  if ($w -cin '-c', '--command') {
    if ($j + 1 -ge $words.Count) { return @{ words = $null; nested = @() } }
    return @{ words = $null; nested = @(New-ShellText ([string]$words[$j + 1]) $false) }
  }
  return @{ words = @((Get-WordsBefore $words $i) + (Get-WordsFrom $words $j)) }
}

# sudo [options] command...: the command runs as it is; with -s or -i its words run through a shell (a login shell
# with -i), and with no command that shell reads stdin.
function Read-Sudo($words, [int]$i) {
  $j = Skip-Options $words ($i + 1) $script:SudoValues
  $shell = $false; $login = $false
  foreach ($w in (Get-WordsBefore $words $j)) {
    $s = [string]$w
    if ($s -cmatch '^-[a-zA-Z]*[si][a-zA-Z]*$' -or $s -cin '--shell', '--login') { $shell = $true; if ($s -cmatch 'i' -or $s -eq '--login') { $login = $true } }
    if ($s -cin '-D', '--chdir' -or $s -cmatch '^--chdir=') { $login = $true }
  }
  if ($j -ge $words.Count) { if ($shell) { return (New-StdinShell $login) }; return @{ words = $null; nested = @() } }
  if ($shell) { return @{ words = $null; nested = @(New-ShellText ((Get-WordsFrom $words $j) -join ' ') $login) } }
  return @{ words = @((Get-WordsBefore $words $i) + (Get-WordsFrom $words $j)); moved = $login }
}

# parallel [options] command ::: arguments: the command, its replacement strings as text the guard cannot know,
# runs through a shell once for each argument. With no command each argument is a command; with no ::: they come
# from stdin. -S (--sshlogin) runs them on other computers, --workdir in another folder.
function Read-Parallel($words, [int]$i) {
  $cmd = [System.Collections.ArrayList]::new(); $argv = [System.Collections.ArrayList]::new(); $moved = $false; $inArgs = $false
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -match '^:::[:+]*$') { $inArgs = $true; continue }
    if ($inArgs) { [void]$argv.Add($w); continue }
    if ($cmd.Count -eq 0 -and $w.StartsWith('-')) {
      if ($w -cin '-S', '--sshlogin', '--workdir', '--wd', '--sshloginfile', '--slf') { $moved = $true }
      if ($script:ParallelValues -ccontains $w) { $j++ }
      continue
    }
    [void]$cmd.Add($w)
  }
  if ($cmd.Count -gt 0) { return @{ words = $null; nested = @(New-ShellText ($script:ParallelSlotRx.Replace(($cmd -join ' '), $script:ANY)) $moved) } }
  if (-not $inArgs) { return (New-StdinShell $moved) }
  return @{ words = $null; nested = @(foreach ($a in $argv) { New-ShellText $a $moved }) }
}

# The programs this part reads, by name.
function Read-Runner($words, [int]$i, [string]$name) {
  switch ($name) {
    'ssh' { return (Read-Ssh $words $i) }
    'wsl' { return (Read-WslShell $words $i) }
    'watch' { return (Read-Watch $words $i) }
    'script' { return (Read-CommandShell $words $i $script:ScriptValues $false) }
    'su' { return (Read-CommandShell $words $i $script:SuValues $true) }
    'flock' { return (Read-Flock $words $i) }
    { $_ -in 'sudo', 'doas' } { return (Read-Sudo $words $i) }
    'parallel' { return (Read-Parallel $words $i) }
    'tmux' { return (Read-Tmux $words $i) }
    'screen' { return (Read-Screen $words $i) }
    { $_ -in 'at', 'batch' } { return (Read-AtJob $words $i) }
  }
  return $null
}
