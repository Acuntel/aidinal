# Ships: pushes and deploys, and the checks gate that lets a checked ship pass.

# ---------- ship ----------

# git push [options] [<remote> [<refspec>...]]: whether it pushes every branch, whether it deletes, and its refspecs.
function Read-PushArgs([string[]]$toks) {
  $pos = [System.Collections.ArrayList]::new(); $all = $false; $skip = ''; $repo = ''; $delete = $false
  foreach ($t in $toks) {
    if ($skip) { if ($skip -eq 'repo') { $repo = $t }; $skip = ''; continue }
    # git send-pack --stdin reads the refs it pushes from stdin, which may name any branch.
    if ($t -in '--all', '--mirror', '--branches', '--stdin') { $all = $true; continue }
    if ($t -in '-d', '--delete') { $delete = $true; continue }
    # --repo=<repository> stands for the repository argument when none is given (git push --repo=URL).
    if ($t -eq '--repo') { $skip = 'repo'; continue }
    if ($t -like '--repo=*') { $repo = $t.Substring(7); continue }
    if ($t -in '-o', '--push-option', '--receive-pack', '--exec') { $skip = 'value'; continue }
    if ($t.StartsWith('-')) { continue }
    [void]$pos.Add($t)
  }
  $remote = if ($pos.Count -gt 0) { [string]$pos[0] } else { $repo }
  $specs = [System.Collections.ArrayList]::new()
  for ($k = 1; $k -lt $pos.Count; $k++) { [void]$specs.Add($pos[$k]) }
  return @{ all = $all; delete = $delete; remote = $remote; specs = @($specs) }
}

# git config as one push reads it (the command's own -c values included): @{ key = @(values) }, or $null.
function Get-PushConfig([string]$dir, $cvals, $ctx) {
  $key = 'cfg|' + $dir + '|' + ($cvals -join "`n")
  if ($ctx.Git.ContainsKey($key)) { return $ctx.Git[$key] }
  $gitArgs = @('-C', $dir) + @(foreach ($c in $cvals) { '-c'; $c }) + @('config', '--list')
  $out = Invoke-Git $gitArgs
  $cfg = $null
  if ($null -ne $out) {
    $cfg = @{}
    foreach ($line in ($out -split '\r?\n')) {
      $i = $line.IndexOf('='); if ($i -le 0) { continue }
      $k = $line.Substring(0, $i).ToLowerInvariant()
      if (-not $cfg.ContainsKey($k)) { $cfg[$k] = [System.Collections.ArrayList]::new() }
      [void]$cfg[$k].Add($line.Substring($i + 1))
    }
  }
  $ctx.Git[$key] = $cfg
  return $cfg
}

function Get-ConfigLast($cfg, [string]$key) {
  $k = $key.ToLowerInvariant()
  if (-not $cfg.ContainsKey($k)) { return '' }
  return [string]$cfg[$k][$cfg[$k].Count - 1]
}

# What a push with no refspec sends, as git decides it from config: the refspecs it pushes, or every branch (all).
# remote.<r>.mirror and push.default=matching push every branch; remote.<r>.push names refspecs; upstream pushes
# to the branch the current one tracks; current and simple push the current branch to its own name. Returns
# @{ all; specs }; all when the guard cannot read the config.
function Get-ConfigPush($spec, [string]$dir, $cvals, $ctx) {
  $git = Get-GitInfo $dir $ctx
  $cfg = if ($git) { Get-PushConfig $dir $cvals $ctx } else { $null }
  if ($null -eq $cfg -or $git.branch -eq 'HEAD') { return @{ all = $true; specs = @() } }
  $cur = $git.branch
  $remote = $spec.remote
  if (-not $remote) {
    foreach ($k in "branch.$cur.pushremote", 'remote.pushdefault', "branch.$cur.remote") { $remote = Get-ConfigLast $cfg $k; if ($remote) { break } }
    if (-not $remote) { $remote = 'origin' }
  }
  if ((Get-ConfigLast $cfg "remote.$remote.mirror") -match '^(?:true|yes|on|1)$') { return @{ all = $true; specs = @() } }
  # Any remote.<r>.push entry, like push.default=matching, may send a protected branch (R8).
  foreach ($k in $cfg.Keys) { if ($k -like 'remote.*.push') { return @{ all = $true; specs = @() } } }
  switch ((Get-ConfigLast $cfg 'push.default').ToLowerInvariant()) {
    'nothing' { return @{ all = $false; specs = @() } }
    'matching' { return @{ all = $true; specs = @() } }
    { $_ -in 'upstream', 'tracking' } {
      $merge = Get-ConfigLast $cfg "branch.$cur.merge"
      if (-not $merge) { return @{ all = $false; specs = @() } }
      return @{ all = $false; specs = @('HEAD:' + $merge) }
    }
  }
  return @{ all = $false; specs = @('HEAD:' + $cur) }
}

# Where git sends a branch named on the command line with no destination (git push origin fix), as git's own
# refspec_append_mapped decides it: through a remote.<r>.push entry that maps the branch, else under
# push.default=upstream to the one branch it tracks, else to its own name. HEAD goes to the current branch's
# name. '' when the guard cannot read the config, which counts as main.
function Get-MappedDst([string]$src, [string]$remote, $branches, [string]$dir, $cvals, $ctx) {
  $name = $src -replace '^(?:refs/)?heads/', ''
  if ($src -eq 'HEAD' -or $src -eq '@' -or $branches -contains $name) { return $name }
  if ($name -notmatch '^[\w./-]+$') { return '' }
  $cfg = Get-PushConfig $dir $cvals $ctx
  if ($null -eq $cfg) { return '' }
  $pk = ('remote.' + $remote + '.push').ToLowerInvariant()
  if ($remote -and $cfg.ContainsKey($pk)) {
    foreach ($entry in $cfg[$pk]) {
      $r = ([string]$entry).TrimStart('+'); $i = $r.IndexOf(':')
      if ($i -lt 0) { continue }
      $ps = $r.Substring(0, $i) -replace '^(?:refs/)?heads/', ''; $pd = $r.Substring($i + 1) -replace '^(?:refs/)?heads/', ''
      $star = $ps.IndexOf('*')
      if ($star -lt 0) { if ($ps -eq $name -and $pd) { return $pd }; continue }
      $head = $ps.Substring(0, $star); $tail = $ps.Substring($star + 1)
      if ($name.Length -ge $head.Length + $tail.Length -and $name.StartsWith($head) -and $name.EndsWith($tail) -and $pd) {
        return $pd.Replace('*', $name.Substring($head.Length, $name.Length - $head.Length - $tail.Length))
      }
    }
  }
  $mode = (Get-ConfigLast $cfg 'push.default').ToLowerInvariant()
  $mk = ('branch.' + $name + '.merge').ToLowerInvariant()
  if ($mode -in 'upstream', 'tracking' -and $cfg.ContainsKey($mk) -and $cfg[$mk].Count -eq 1) { return ([string]$cfg[$mk][0] -replace '^(?:refs/)?heads/', '') }
  return $name
}

# Which protected branches a push reaches, the local refs it would send there, and whether it deletes one.
# A branch name the guard cannot read, such as $BRANCH, counts as main.
function Get-PushTargets($spec, [string]$dir, $rules, $ctx, $cvals = @()) {
  $branches = $rules.Ship.branches; $deletes = $spec.delete
  $hit = [System.Collections.ArrayList]::new(); $refs = [System.Collections.ArrayList]::new()
  $all = $spec.all
  $specs = @($spec.specs); $typed = $true
  if ($specs.Count -eq 0 -and -not $all) { $c = Get-ConfigPush $spec $dir $cvals $ctx; $all = $c.all; $specs = @($c.specs); $typed = $false }
  if ($all) { [void]$hit.Add($branches[0]); $refs.AddRange(@($branches)) }
  foreach ($s in $specs) {
    $r = $s.TrimStart('+'); $src = $r; $dst = $r; $i = $r.LastIndexOf(':')
    if ($i -ge 0) { $src = $r.Substring(0, $i); $dst = $r.Substring($i + 1) }
    elseif ($typed -and $r -ne 'tag') { $dst = Get-MappedDst $r $spec.remote $branches $dir $cvals $ctx }
    $dst = $dst -replace '^(?:refs/)?heads/', ''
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

# Variables and options that point git at another repository, index or object store than the folder's own.
$script:GitRepoVars = @('GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_NAMESPACE', 'GIT_ALTERNATE_OBJECT_DIRECTORIES')
$script:GitRepoVarRx = New-Regex ('\b(?:' + ($script:GitRepoVars -join '|') + ')\b')

# Whether the call's own environment points git at another repository (then no folder's check covers a ship), or
# the command sets a name the guard could not read (*), which may be one of these.
function Test-GitRepoEnv($ctx) {
  foreach ($n in $script:GitRepoVars) { if ([string]$ctx.Env[$n]) { return $true } }
  return ($ctx['Assigned'] -and $ctx.Assigned.ContainsKey('*'))
}

# R8: what makes a push's destination unknown. Config given on the command line (-c, --config-env), git's config or
# home variables set in the command (or in the call's environment), git config, git remote or git branch
# --set-upstream-to earlier in the command, or a remote that is a URL or a path, or no remote the repo names.
$script:PushConfigNameRx = New-Regex '^(?:GIT_CONFIG(?:_COUNT|_KEY_\d+|_VALUE_\d+|_PARAMETERS|_GLOBAL|_SYSTEM|_NOSYSTEM)?|GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR|HOME|XDG_CONFIG_HOME)$'
$script:GitCmdConfigRx = New-Regex '(?-i)(?:^|\s)(?:-c|--config-env)(?:[\s=]|$)'
# git config run inside text a command runs (eval, bash -c), read with its quotes taken off.
$script:GitConfigCmdRx = New-Regex ('\bgit' + $script:ExeRx + $script:GitOpts + '\s+(?:config|remote)(?![\w-])|\bgit' + $script:ExeRx + $script:GitOpts + '\s+branch\b[^\n;&|]*\s(?:--set-upstream-to|--set-upstream|-u)(?![\w-])')
# $gits are the git commands of the rule text as their words show them (see Get-GitCall in guard/ruletext.ps1).
function Test-PushUnknown([string]$pre, [int]$index, $spec, [string]$dir, $ctx, [bool]$rule, $gits) {
  if ($script:GitCmdConfigRx.IsMatch($pre)) { return $true }
  # git config before the push, as the command's words show it: a word of a commit message is never a git command.
  if ($rule -and (Test-ConfigBefore $gits $index)) { return $true }
  if ($ctx['Assigned']) { foreach ($k in $ctx.Assigned.Keys) { if ($script:PushConfigNameRx.IsMatch(([string]$k -replace '^env:', ''))) { return $true } } }
  foreach ($k in 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM') { if ([string]$ctx.Env[$k]) { return $true } }
  $r = [string]$spec.remote
  if ($r -match '[\\/:]' -or $r -eq '.' -or $r -eq '..') { return $true }
  # With no folder the guard can read, no configured remote can be shown.
  if (-not $dir) { return $true }
  if (-not $r) { return $false }
  $cfg = Get-PushConfig $dir @() $ctx
  return ($null -ne $cfg -and -not $cfg.ContainsKey(('remote.' + $r + '.url').ToLowerInvariant()))
}

# git's commands that are no alias, so need no look at the config: the ones daily work uses.
$script:CommonGit = @{}
foreach ($n in @('status', 'diff', 'log', 'show', 'add', 'commit', 'push', 'pull', 'fetch', 'checkout', 'switch', 'branch', 'merge', 'rebase',
    'reset', 'restore', 'stash', 'tag', 'remote', 'config', 'clone', 'init', 'rm', 'mv', 'grep', 'blame', 'ls-files', 'rev-parse', 'describe',
    'cherry-pick', 'revert', 'worktree', 'submodule', 'clean', 'apply', 'am', 'format-patch', 'bisect', 'notes', 'reflog', 'gc', 'fsck',
    'archive', 'shortlog', 'show-ref', 'for-each-ref', 'symbolic-ref', 'update-ref', 'cat-file', 'hash-object', 'ls-tree', 'ls-remote',
    'merge-base', 'rev-list', 'var', 'help', 'version', 'sparse-checkout', 'maintenance', 'range-diff', 'count-objects', 'whatchanged',
    'check-ignore', 'diff-tree', 'diff-index', 'name-rev', 'cherry', 'mergetool', 'difftool')) { $script:CommonGit[$n] = $true }
# Whether the command runs git with a command daily work does not use (an alias, an external git-foo), as the words
# of each command whose program is git show it: a word that only names git (grep git src, a commit message) is none.
function Test-OddGitCommand($gits) {
  foreach ($g in $gits) { if ($null -ne $g -and $g.sub -and -not $script:CommonGit.ContainsKey([string]$g.sub)) { return $true } }
  return $false
}

# Whether git's config may change before $index: git config, git remote or git branch -u run before it, or a command
# after which the config may have changed (git config inside eval, a write to .git/config).
function Test-ConfigBefore($gits, [int]$index) {
  foreach ($g in $gits) { if ($null -ne $g -and $g.cfg -and $g.ix -lt $index) { return $true } }
  return $false
}

# R8: a git alias that runs push or a program (! alias), and a git command that is neither built in nor an alias the
# repo's config names, may push anywhere: each counts as a push the guard cannot show.
function Find-AliasPushes($gits, [string]$cmd, $rules, $ctx) {
  $out = [System.Collections.ArrayList]::new()
  foreach ($g in $gits) {
    if ($null -eq $g) { continue }
    $sub = [string]$g.sub
    if (-not $sub -or $script:CommonGit.ContainsKey($sub) -or (Get-GitBuiltins $ctx).ContainsKey($sub)) { continue }
    $dir = Resolve-CommandDir $cmd $g.ix $ctx
    $cfg = if ($dir) { Get-PushConfig $dir @() $ctx } else { $null }
    if (Test-AliasChainSafe $sub $cfg $ctx) { continue }
    [void]$out.Add((New-UnknownPush $g.ix $dir $rules))
  }
  return , @($out)
}

# How many aliases git may expand one into another before the guard stops following (alias.a = b, alias.b = push).
$script:ALIAS_CHAIN_MAX = 8

# Whether a git alias ends, through any chain of aliases (alias.a = b, alias.b = status), in a built-in command
# that is not push. A ! alias, a push, a name that is neither, or a chain past ALIAS_CHAIN_MAX is not safe.
function Test-AliasChainSafe([string]$sub, $cfg, $ctx) {
  if ($null -eq $cfg) { return $false }
  $name = $sub
  for ($k = 0; $k -lt $script:ALIAS_CHAIN_MAX; $k++) {
    $alias = Get-ConfigLast $cfg ('alias.' + $name)
    if (-not $alias -or $alias.TrimStart().StartsWith('!') -or $alias -match '(?:^|\s)push(?:\s|$)') { return $false }
    $first = (($alias.Trim() -split '\s+', 2)[0]).ToLowerInvariant()
    if ($first -eq 'push') { return $false }
    if ($script:CommonGit.ContainsKey($first) -or (Get-GitBuiltins $ctx).ContainsKey($first)) { return $true }
    $name = $first
  }
  return $false
}

# git's built-in commands, read once (git --list-cmds=builtins); none when git cannot say.
function Get-GitBuiltins($ctx) {
  if ($ctx.Git.ContainsKey('|builtins')) { return $ctx.Git['|builtins'] }
  $set = @{}
  $o = Invoke-Git @('--list-cmds=builtins')
  if ($o) { foreach ($l in ($o -split '\r?\n')) { if ($l.Trim()) { $set[$l.Trim().ToLowerInvariant()] = $true } } }
  $ctx.Git['|builtins'] = $set
  return $set
}

# A push whose destination the guard cannot show: it counts as a push to the first protected branch, never checked.
function New-UnknownPush([int]$index, [string]$dir, $rules) {
  return @{ say = $rules.Ship.pushSay.Replace('{branch}', $rules.Ship.branches[0]); index = $index; dir = $dir; refs = @(); checkable = $false; kind = 'push' }
}

# Whether a push the rule text shows at $index is git's own: the program word of a simple command the reader parsed,
# whose subcommand is push (see Add-RuleCommand). A push named in an argument (echo git push ...) is not.
function Test-GitPushAt($gits, [int]$index) {
  foreach ($g in $gits) {
    if ($null -ne $g -and $g.sub -in 'push', 'send-pack' -and $null -ne $g['at'] -and $index -ge $g.at -and $index -lt $g.end) { return $true }
  }
  return $false
}

# A redirection operator alone, and one with its target joined to it (>notes.txt).
$script:ProseRedirRx = New-Regex '^\d*(?:>>?|<|>&|&>|>\|)(?<target>.*)$'
# The words of a push found only in raw or loose text, where a word may run past the quote that ended the text it sits
# in: each piece of a word read to the end of the text is its own word, a redirection drops out with its target (echo
# "git push failed" >> notes.txt), and the punctuation of prose after a name goes (feature, then ...). A protected
# branch keeps its name (main. is main).
function Get-ProsePushWords($words) {
  $out = [System.Collections.ArrayList]::new(); $target = $false
  foreach ($w in $words) {
    foreach ($piece in ([string]$w).Split([char[]]" `t", [StringSplitOptions]::RemoveEmptyEntries)) {
      if ($target) { $target = $false; continue }
      $r = $script:ProseRedirRx.Match($piece)
      if ($r.Success) { $target = -not $r.Groups['target'].Value; continue }
      $t = $piece.TrimEnd([char[]]',.!?;')
      if ($t) { [void]$out.Add($t) }
    }
  }
  return , @($out)
}

# $strict says the push is git's own in a simple command the reader parsed fully (see Test-GitPushAt): only then do
# R8's checks for a destination the guard cannot show apply. A push found only in the raw text or in loose text is
# judged by where it goes, so prose that names git push stays quiet and git push origin main still asks.
function Get-PushShip($m, [string]$cmd, $rules, $ctx, [bool]$strict, $gits) {
  $pre = $m.Groups['pre'].Value
  $dir = Resolve-CommandDir $cmd $m.Index $ctx
  # Every -C applies, each from the folder the one before reached.
  foreach ($c in [regex]::Matches($pre, '(?:^|\s)-C\s+("[^"]*"|''[^'']*''|\S+)')) { if ($dir) { $dir = Resolve-PathFrom $dir $c.Groups[1].Value } }
  if ($pre -match '--(?:git-dir|work-tree|namespace)\b' -or $script:GitRepoVarRx.IsMatch($cmd) -or (Test-GitRepoEnv $ctx)) { $dir = $null }
  $words = Get-PushWords $m.Groups['rest'].Value
  if (-not $strict) { $words = Get-ProsePushWords $words }
  $spec = Read-PushArgs $words
  # Config or a remote the guard cannot read makes the destination unknown: the push asks, and no check covers it.
  if ($strict -and (Test-PushUnknown $pre $m.Index $spec $dir $ctx $true $gits)) { return (New-UnknownPush $m.Index $dir $rules) }
  # A branch moved or made to track another earlier in the command (see guard/gitstate.ps1).
  $pctx = $ctx
  if ($strict -and $gits) {
    $moved = Test-MovedPush (Get-PushMove $gits $m.Index) $spec $dir $rules $ctx
    if ($moved.unknown) { return (New-UnknownPush $m.Index $dir $rules) }
    if ($moved.head) { $pctx = New-HeadContext $ctx $dir $moved.head }
  }
  $cvals = @(foreach ($c in [regex]::Matches($pre, '(?:^|\s)-c\s+("[^"]*"|''[^'']*''|\S+)')) { $c.Groups[1].Value.Trim('"', "'") })
  $target = Get-PushTargets $spec $dir $rules $pctx $cvals
  if ($target.branches.Count -eq 0) { return $null }
  return @{ say = $rules.Ship.pushSay.Replace('{branch}', $target.branches[0]); index = $m.Index; dir = $dir; refs = $target.refs; checkable = (-not $target.deletes); kind = 'push' }
}

# Whether a ship command names another folder or config: an argument that is a path, an option such as --cwd,
# --prefix or --config, or a bare word that is not a subcommand (vercel deploy site). A check of this folder does
# not cover that.
function Test-OtherPlace([string]$cmd, [int]$index, $rules) {
  $words = Split-ShellWords $script:StatementRx.Match($cmd, $index).Value
  $skip = $false; $lead = [System.Collections.ArrayList]::new(); $names = $false
  foreach ($w in @($words | Select-Object -Skip 1)) {
    $t = ConvertFrom-RuleText ($w -replace '["'']', '')
    if ($rules.Ship.placeOptions -contains ($t -split '=', 2)[0]) { return $true }
    if ($t -match '[\\/]' -or $t -eq '..' -or $t.StartsWith('~')) { return $true }
    if ($skip) { $skip = $false; continue }
    if ($t.StartsWith('-')) { $skip = (-not $t.Contains('=')) -and ($rules.Ship.valueOptions -contains $t); continue }
    if (-not $names) {
      # cdk deploy MyStack, eb deploy prod-env, gcloud run deploy web: after these, bare words name what ships.
      [void]$lead.Add($t.ToLowerInvariant())
      $names = $rules.Ship.nameCommands -contains ((@(Get-ProgramName ([string]$words[0])) + @($lead)) -join ' ')
    } elseif ($names) { continue }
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

# $rule says $cmd is the rule text (see Get-RuleText), and $gits its git commands as their words show them: only
# there are git's subcommands and a git config before a push read, so a word that names git in an argument or a
# commit message never reads as a git command.
function Find-Ships([string]$cmd, $rules, $ctx, [bool]$rule = $true, $gits = $null) {
  if (-not $rules.Ship.anyRx.IsMatch($cmd) -and -not ($rule -and (Test-OddGitCommand $gits))) { return , @() }
  $found = [System.Collections.ArrayList]::new()
  foreach ($s in $rules.Ship.commands) {
    foreach ($m in $s.regex.Matches($cmd)) {
      $checkable = $s.checkable -and -not (Test-OtherPlace $cmd $m.Index $rules) -and -not (Test-GitRepoEnv $ctx)
      [void]$found.Add(@{ say = $s.say; index = $m.Index; dir = (Resolve-CommandDir $cmd $m.Index $ctx); refs = @(); checkable = $checkable; kind = 'folder' })
    }
  }
  foreach ($m in $script:PushRx.Matches($cmd)) {
    $strict = $rule -and -not $ctx['Loose'] -and (Test-GitPushAt $gits $m.Index)
    $p = Get-PushShip $m $cmd $rules $ctx $strict $gits
    if ($p) { [void]$found.Add($p) }
  }
  if ($rule) { foreach ($p in (Find-AliasPushes $gits $cmd $rules $ctx)) { [void]$found.Add($p) } }
  if ($found.Count -le 1) { return , $found.ToArray() }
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
function Test-FreshCheck($ship, [string]$cmd, $ctx, $writes = $null) {
  if (-not $ship.checkable) { return $false }
  # The ship's own runner (npx --yes, pnpm dlx, bunx, npm exec, env NAME=value) is part of the ship, not a command
  # before it, when its options change neither the package, its folder nor the code node loads (see ShipRunnerTailRx).
  # Anything else left in the ship's own simple command (npx --package=evil, NODE_OPTIONS=..., env -C) is a command
  # before the ship.
  $before = $script:ShipRunnerTailRx.Replace((Get-ShipBeforeText $cmd $ship.index), '')
  if ($ship.kind -ne 'push' -and $script:ShipLeftRx.IsMatch($before)) { return $false }
  if ($script:MovesHeadRx.IsMatch($before) -or $script:NestedShellRx.IsMatch($before) -or (Test-UnplacedCd $cmd $ship.index)) { return $false }
  if ($ship.kind -ne 'push' -and ($script:DirtiesTreeRx.IsMatch($before) -or -not (Test-OnlyChecksBefore $before $ctx))) { return $false }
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
  # A ship that publishes the working folder passes only when the folder is what was checked, and nothing before it
  # in the same command writes into the repo (or somewhere the guard cannot place).
  if (Test-WritesBefore $ship $writes $git.top $ctx) { return $false }
  $tree = Get-Str $checks 'tree'
  return ([bool]$tree -and $tree -ceq (Get-GitTree $git.top $ctx))
}

# The runner words that end the text before a ship, from the start of the ship's own simple command: npx, pnpx or
# bunx, pnpm dlx or yarn dlx, npm exec or npm x, or env, with only --yes, -y, --no, --quiet, -q, --silent, -- and bunx --bun, and
# assignments only of NODE_ENV, CI, FORCE_COLOR, NO_COLOR, TZ, LANG, LC_ALL and DEBUG. Every other option or
# assignment (--package, -p, --node-options, --prefix, --workspace, -w, --ws, --dir, --cwd, -C, env -i, -S, -u,
# --chdir, PATH, NODE_OPTIONS, GIT_*, npm_config_*) is left, so it counts as a command before the ship.
$script:ShipSafeAssign = '(?-i:NODE_ENV|CI|FORCE_COLOR|NO_COLOR|TZ|LANG|LC_ALL|DEBUG)=[^\s;&|()]*'
$script:ShipRunnerTailRx = New-Regex ('(?<=(?:^|[;&|(\n])\s*)(?:(?:' + $script:ShipSafeAssign + ')\s+|(?:(?:npx|pnpx|bunx)(?:\.cmd|\.exe)?|(?:pnpm|yarn)(?:\.cmd|\.exe)?\s+dlx' +
  '|npm(?:\.cmd|\.exe)?\s+(?:exec|x)|env(?:\.exe)?)(?:\s+(?:--yes|-y|--no|--quiet|-q|--silent|--bun|--|' + $script:ShipSafeAssign + ')(?=\s))*\s+)+$')
# Words left in the ship's own simple command once its runner is taken off (shell keywords aside).
$script:ShipLeftRx = New-Regex '(?:^|[;&|(\n])\s*(?:(?:then|do|else|elif|time|!|\{)\s+)*[^\s;&|()]+[^;&|(\n]*$'

# The text before a ship. A ship found only inside a quoted word (logger "deployed with vercel --prod", gh pr list
# --search "vercel --prod", a commit message) runs nowhere: that word's own command is no command before the ship, so
# the text stops where that command starts.
$script:StatementBreaks = ";&|(`n"
# One .NET pass over the text before the ship, not a PowerShell loop per character (a command with 3,000 options is
# about 49,000 characters): double-quoted words with their escapes, single-quoted words, escapes, and the statement
# breaks outside them (captured as b). It stops early only at a quote that does not close before the ship.
$script:ShipBeforeScanRx = New-Regex '^(?:"(?:[^"\\]|\\[\s\S])*"|''[^'']*''|\\[\s\S]?|(?<b>[;&|(\n])|[^"''\\;&|(\n]+)*'
function Get-ShipBeforeText([string]$cmd, [int]$index) {
  $pre = $cmd.Substring(0, $index)
  # A scan that runs out of time keeps the whole text before the ship, so the ship counts as unchecked: the safe side.
  try { $m = $script:ShipBeforeScanRx.Match($pre) } catch { return $pre }
  if ($m.Length -lt $pre.Length) {
    $breaks = $m.Groups['b'].Captures
    $start = $(if ($breaks.Count) { $breaks[$breaks.Count - 1].Index + 1 } else { 0 })
    return $cmd.Substring(0, $start)
  }
  # A ship inside a heredoc's body is text for the command the heredoc feeds: the text stops where that command starts.
  $h = Get-HeredocStart $cmd $index
  if ($h -ge 0) { $fed = Get-ShipBeforeText $cmd $h; return $fed.Substring(0, $fed.LastIndexOfAny($script:StatementBreaks.ToCharArray()) + 1) }
  return $pre
}

$script:HeredocOpenRx = New-Regex '<<-?\s*(?<q>[''"]?)(?<w>[A-Za-z_][\w.-]*)\k<q>'
# Where the << of a heredoc whose body holds $index stands, or -1: a heredoc opened before $index whose ending line has
# not come yet.
function Get-HeredocStart([string]$cmd, [int]$index) {
  if ($cmd.IndexOf('<<') -lt 0) { return -1 }
  foreach ($m in $script:HeredocOpenRx.Matches($cmd.Substring(0, $index))) {
    $body = $cmd.IndexOf("`n", $m.Index)
    if ($body -lt 0 -or $body -ge $index) { continue }
    $end = [regex]::Match($cmd.Substring($body + 1), '(?m)^\t*' + [regex]::Escape($m.Groups['w'].Value) + '\r?$')
    if (-not $end.Success -or $body + 1 + $end.Index -gt $index) { return $m.Index }
  }
  return -1
}

# git commands that change the working folder without moving HEAD.
$script:DirtiesTreeRx = New-Regex ('\bgit' + $script:ExeRx + $script:GitOpts + '\s+(?:stash|restore|apply|clean|checkout|reset|am|mv|rm|merge-file|read-tree|checkout-index)(?![\w-])')

# Whether a write of the same command, before the ship, lands in the repo or where the guard cannot tell.
function Test-WritesBefore($ship, $writes, [string]$top, $ctx) {
  if ($null -eq $writes) { return $false }
  foreach ($w in $writes) {
    if ($w.ix -ge $ship.index -or $w['any']) { continue }
    $p = (ConvertFrom-RuleText ([string]$w.path)).Trim()
    if (-not $p) { continue }
    if ($p.Contains($script:ANY) -or $w.lost) { return $true }
    $p = Get-CollapsedPath $p
    if ($p.Contains($script:ANY)) { return $true }
    if ($script:NullDeviceRx.IsMatch($p)) { continue }
    $rooted = $p -match '^(?:[\\/]|[A-Za-z]:|~)'
    $base = if ($rooted) { $ctx.Cwd } else { Get-WriteBase $w.cds $ctx }
    $full = if ($base) { Resolve-PathFrom $base ($p.Replace($script:NUM, 'x')) } else { $null }
    if (-not $full -or -not $top) { return $true }
    $t = (Resolve-PathFrom $top $top)
    if ($full.Equals($t, [StringComparison]::OrdinalIgnoreCase) -or $full.StartsWith($t + '\', [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

# Under the checks gate a ship passes when it is listed as self-checking, or when a fresh passing check covers
# exactly what it ships. A ship that runs on another computer ($remote, a server's shell) is never covered.
function Test-ShipGate($ships, [string]$cmd, $ctx, [bool]$remote = $false, $writes = $null) {
  $gate = (Get-EnvValue $ctx 'AIDINAL_SHIP_GATE').Trim().ToLowerInvariant()
  if ($gate -ne 'checks') { return (New-Verdict 'ask' 'ship' $ships[0].say) }
  $self = Get-SelfChecking $ctx
  foreach ($s in $ships) {
    if (Test-SelfChecking $cmd $s.index $self) { continue }
    if ($remote -or -not (Test-FreshCheck $s $cmd $ctx $writes)) { return (New-Verdict 'ask' 'ship-unchecked' $s.say) }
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
  $parts = [System.Collections.ArrayList]::new()
  foreach ($part in $script:TreeParts) {
    $h = Invoke-TreePart $top $part $ctx
    if (-not $h) { $parts = $null; break }
    [void]$parts.Add($h)
  }
  $tree = if ($parts) { $parts -join ':' } else { '' }
  $ctx.Git[$key] = $tree
  return $tree
}
