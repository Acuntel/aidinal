# The walk over PowerShell's own parse of a text (see psread.ps1): every command, .NET call and script block, in
# the order they run, as the parts, nested texts and writes Read-ShellText gives for bash and cmd. Script blocks
# and function bodies are nested texts of their own; a call to a function defined in the text, a folder change fed
# by the pipeline and a .NET location change leave later commands in a folder the guard did not follow (lost).

$script:PsFolderNames = @('set-location', 'sl', 'cd', 'chdir', 'push-location', 'pushd')
$script:PsItemGetters = @('get-item', 'gi', 'get-childitem', 'gci', 'dir', 'ls', 'new-object')

# The text read through PowerShell's parser. PowerShell 5.1 has no && and ||, so a text that holds them is read in
# pieces between them, joined by them.
function Read-PsText([string]$text, $ctx) {
  $st = @{ parts = New-Object System.Collections.ArrayList; nested = New-Object System.Collections.ArrayList; writes = New-Object System.Collections.ArrayList
    inputs = @{}; quoted = @{}; psubs = @{}; calls = @{}; lost = @{}; unsure = $false; send = $false; ctx = $ctx; text = $text; at = @{}; pending = $null; seg = 0 }
  $tokens = $null; $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors)
  $cuts = @(if ($errors.Count -gt 0) { foreach ($t in $tokens) { if ($t.Kind -eq 'AndAnd' -or $t.Kind -eq 'OrOr') { $t } } })
  if ($cuts.Count -eq 0) {
    if ($errors.Count -gt 0) { $st.unsure = $true }
    Add-PsScript $st $ast ''
  } else {
    $from = 0; $op = ''
    foreach ($c in @($cuts) + @($null)) {
      $end = if ($c) { $c.Extent.StartOffset } else { $text.Length }
      $a = [System.Management.Automation.Language.Parser]::ParseInput($text.Substring($from, $end - $from), [ref]$tokens, [ref]$errors)
      if ($errors.Count -gt 0) { $st.unsure = $true }
      Add-PsScript $st $a $op
      if ($c) { $op = $c.Text; $from = $c.Extent.EndOffset }
    }
  }
  return @{ parts = $st.parts; nested = $st.nested; writes = $st.writes; inputs = $st.inputs; quoted = $st.quoted; psubs = $st.psubs; calls = $st.calls
    lost = $st.lost; unsure = $st.unsure; send = $st.send }
}

# The nodes the walk acts on (inline: it runs for every node of the text).
$script:PsPick = {
  param($n)
  $n -is $script:TCommand -or $n -is $script:TCmdExpr -or $n -is $script:TMember -or $n -is $script:TBlockExpr -or $n -is $script:TFunction -or
    $n -is $script:TAssign -or $n -is $script:TTypeExpr -or $n -is $script:TTypeCon
}

# One parsed text: its nodes outside script blocks and function bodies (those are nested texts), in the order they
# finish, which is the order they run. $op joins its first command to the last one before it.
function Add-PsScript($st, $ast, [string]$op) {
  $scope = New-PsScope $ast $st.ctx
  $all = $ast.FindAll($script:PsPick, $true)
  $blocks = @(foreach ($n in $all) { if ($n -is $script:TBlockExpr -or $n -is $script:TFunction) { $n.Extent } })
  $picked = New-Object System.Collections.ArrayList
  foreach ($n in $all) {
    $e = $n.Extent; $inside = $false
    foreach ($b in $blocks) { if ($e.StartOffset -gt $b.StartOffset -and $e.EndOffset -le $b.EndOffset) { $inside = $true; break } }
    if (-not $inside) { [void]$picked.Add($n) }
  }
  $sorted = $picked | Sort-Object -Property @{ Expression = { $_.Extent.EndOffset } }, @{ Expression = { $_.Extent.StartOffset }; Descending = $true }
  $st.pending = $op; $st.seg++
  foreach ($n in $sorted) { Add-PsNode $st $n $scope }
  Resolve-PsNestedAt $st
}

function Add-PsNode($st, $n, $scope) {
  if ($n -is $script:TCommand) { Add-PsCommand $st $n $scope; return }
  if ($n -is $script:TMember) { Add-PsMember $st $n $scope; return }
  if ($n -is $script:TCmdExpr) { Add-PsExpression $st $n $scope; return }
  if ($n -is $script:TBlockExpr) { Add-PsBlock $st $n; return }
  if ($n -is $script:TFunction) { [void]$st.nested.Add(@{ text = (Get-PsBlockText $n.Body); shell = 'powershell'; mode = 'full'; at = -1 }); return }
  if ($n -is $script:TAssign) { if ((Test-PsCwdAssign $n)) { Set-PsLost $st }; return }
  $name = if ($n -is $script:TTypeExpr) { $n.TypeName.FullName } else { $n.TypeName.FullName }
  if ((Get-PsTypeClass (Get-PsTypeKeys $name $scope)) -eq 'unread') { $st.unsure = $true }
}

# [Environment]::CurrentDirectory = x moves the folder .NET calls resolve relative paths from.
function Test-PsCwdAssign($n) {
  $l = $n.Left
  return ($l -is $script:TMemberExpr -and $l.Static -and $l.Member -is $script:TStr -and $l.Member.Value -eq 'CurrentDirectory')
}

function Set-PsLost($st) { $st.lost[$st.parts.Count - 1] = $true; if ($st.parts.Count -eq 0) { $st.lost[-1] = $true } }

# Adds one simple command's words as the next part, after the operator that joins it to the one before.
function Add-PsPart($st, $words, $node, [bool]$piped) {
  if ($st.parts.Count -gt 0) { [void]$st.parts.Add($(if ($st.pending) { $st.pending } elseif ($piped) { '|' } else { ';' })) }
  $st.pending = ''
  [void]$st.parts.Add(@($words))
  $k = $st.parts.Count - 1
  if ($node) { $st.at[(Get-PsNodeKey $st $node)] = $k }
  return $k
}

# A node's key among the pieces of one text (each piece between && and || is parsed on its own).
function Get-PsNodeKey($st, $n) { return ([string]$st.seg + ':' + $n.Extent.StartOffset + ':' + $n.Extent.EndOffset) }

# Where a node sits in its pipeline (0 for the first, or when it is in none).
function Get-PsPipeIndex($n) {
  $p = $n.Parent
  if ($p -is $script:TPipeline) { return $p.PipelineElements.IndexOf($n) }
  return 0
}

# A text in braces, without them.
function Get-PsBlockText($sb) {
  $t = $sb.Extent.Text
  if ($t.StartsWith('{') -and $t.EndsWith('}')) { return $t.Substring(1, $t.Length - 2) }
  return $t
}

# A script block is nested text. It runs in this folder unless the command given it runs it elsewhere (a job, a
# remote Invoke-Command).
function Add-PsBlock($st, $n) {
  $owner = $n.Parent
  $moved = $false
  if ($owner -is $script:TCommand) {
    $name = ([string]$owner.GetCommandName()).ToLowerInvariant()
    if ($script:PsAwayRunners -contains $name) {
      $moved = $name -notin 'invoke-command', 'icm'
      foreach ($el in $owner.CommandElements) { if ($el -is $script:TParam -and $script:PsRemoteParams -contains $el.ParameterName.ToLowerInvariant()) { $moved = $true } }
    }
  }
  [void]$st.nested.Add(@{ text = (Get-PsBlockText $n.ScriptBlock); shell = 'powershell'; mode = 'full'; node = $owner; moved = $moved })
}

# Each nested text's command index: the command that holds its block, once that command is a part.
function Resolve-PsNestedAt($st) {
  foreach ($x in $st.nested) {
    if (-not $x.ContainsKey('node')) { continue }
    $o = $x.node; $x.Remove('node')
    $key = if ($o) { Get-PsNodeKey $st $o } else { '' }
    $x['at'] = if ($key -and $st.at.ContainsKey($key)) { $st.at[$key] } else { -1 }
    # A block run here that changes the folder leaves later commands where the guard did not follow.
    if (-not $x['moved'] -and $script:FolderWordRx.IsMatch($x.text)) { $st.lost[$x.at] = $true }
  }
}

# ---------- commands ----------

# One CommandAst as words: its program (ANY when it is not a constant), then each argument's values. A folder change
# fed by the pipeline goes to a folder the guard cannot know; a call to a function of the text runs its body, which
# may change the folder.
function Add-PsCommand($st, $cmd, $scope) {
  $els = $cmd.CommandElements; $e0 = $els[0]
  if ($e0 -is $script:TBlockExpr) { return }
  $words = New-Object System.Collections.ArrayList
  $called = $cmd.InvocationOperator -ne 'Unknown'
  $prog = if ($e0 -is $script:TStr) { [string]$e0.Value } else { $v = (Get-PsValues $e0 $scope $st.ctx); if ($v.Count -eq 1) { [string]$v[0] } else { $script:ANY } }
  [void]$words.Add($prog)
  $tilde = $null -ne $st.ctx -and (Test-Assigned $st.ctx 'HOME')
  for ($i = 1; $i -lt $els.Count; $i++) {
    $el = $els[$i]
    # Plain words and switches first (inline: a command may have thousands).
    if ($el -is $script:TParam -and $null -eq $el.Argument) { [void]$words.Add('-' + $el.ParameterName); continue }
    if ($el -is $script:TStr -and $el.Value -ne '--%' -and -not ($tilde -and ([string]$el.Value).StartsWith('~'))) { [void]$words.Add([string]$el.Value); continue }
    if ($el -is $script:TStr -and $el.Value -eq '--%' -and $el.StringConstantType -eq 'BareWord') {
      if ($i + 1 -lt $els.Count) { foreach ($a in (Split-ArgvText (Resolve-CmdVars ([string]$els[$i + 1].Value) $st.ctx))) { [void]$words.Add($a) } }
      break
    }
    Add-PsArgWords $words $el $scope $st.ctx
  }
  $name = $prog.ToLowerInvariant()
  $pipe = Get-PsPipeIndex $cmd
  if ($pipe -gt 0 -and $script:PsFolderNames -contains $name -and $words.Count -eq 1) { [void]$words.Add($script:ANY) }
  Test-PsCommandKind $st $name $words
  $k = Add-PsPart $st $words $cmd ($pipe -gt 0)
  if ($called) { $st.calls[$k] = $true }
  if ($scope.functions.ContainsKey($name)) { $st.lost[$k] = $true }
  Add-PsRedirects $st $cmd $k $scope
}

# An argument's words: a parameter as -Name (with its value, -Name:value, or -Name: and each item of an array), a
# splat as the items it passes, any other as its values.
function Add-PsArgWords($words, $el, $scope, $ctx) {
  if ($el -is $script:TParam) {
    $name = '-' + $el.ParameterName
    if ($null -eq $el.Argument) { [void]$words.Add($name); return }
    $vals = (Get-PsArgValues $el.Argument $scope $ctx)
    if ($vals.Count -eq 1) { [void]$words.Add($name + ':' + $vals[0]); return }
    [void]$words.Add($name + ':'); foreach ($v in $vals) { [void]$words.Add($v) }
    return
  }
  $vals = if ($el -is $script:TVar -and $el.Splatted) { (Get-PsSplatWords $el $scope) } else { (Get-PsArgValues $el $scope $ctx) }
  foreach ($v in $vals) { [void]$words.Add($v) }
}

# An argument's values (see Get-PsValues), with (Join-Path a b) joined and a ~ path ANY once the command moves
# PowerShell's home ((Get-PSProvider FileSystem).Home =).
function Get-PsArgValues($e, $scope, $ctx) {
  $vals = (Get-PsValues $e $scope $ctx)
  if ($vals.Count -eq 1 -and $vals[0] -eq $script:ANY -and $e -is $script:TParen) {
    $c = Get-PsOnlyCommand $e.Pipeline
    if ($c -and ([string]$c.GetCommandName()) -eq 'Join-Path') {
      $parts = @(foreach ($x in @($c.CommandElements | Select-Object -Skip 1)) { if ($x -isnot $script:TParam) { (Get-PsValues $x $scope $ctx) -join ' ' } })
      if ($parts.Count -ge 2) { $vals = @(($parts | ForEach-Object { ([string]$_).TrimEnd('\', '/') }) -join '\') }
    }
  }
  if ($null -ne $ctx -and (Test-Assigned $ctx 'HOME')) { $vals = @(foreach ($v in $vals) { if (([string]$v).StartsWith('~')) { $script:ANY } else { $v } }) }
  return , $vals
}

# The one command a pipeline holds, or $null.
function Get-PsOnlyCommand($p) {
  if ($p -isnot $script:TPipeline -or $p.PipelineElements.Count -ne 1) { return $null }
  $c = $p.PipelineElements[0]
  if ($c -is $script:TCommand) { return $c }
  return $null
}

# Commands that load code the guard cannot read (Add-Type, a COM object, a WMI process start) leave it unsure; a
# .NET network type made with New-Object is a send.
function Test-PsCommandKind($st, [string]$name, $words) {
  if ($name -eq 'add-type') { $st.unsure = $true; return }
  $rest = @($words | Select-Object -Skip 1)
  if ($name -in 'invoke-cimmethod', 'invoke-wmimethod', 'iwmi') { if ((@($rest) -join ' ') -match 'win32_process') { $st.unsure = $true }; return }
  if ($name -ne 'new-object') { return }
  foreach ($w in $rest) {
    $s = [string]$w
    if ($s -match '^-c(?:o(?:m(?:o(?:b(?:j(?:e(?:c(?:t)?)?)?)?)?)?)?)?(?::|$)') { $st.unsure = $true }
    if (-not $s.StartsWith('-') -and (Get-PsTypeClass @(ConvertTo-PsTypeKey $s)) -eq 'net') { $st.send = $true }
    if ($s -match '^-t\w*:(?<t>.+)$' -and (Get-PsTypeClass @(ConvertTo-PsTypeKey $Matches['t'])) -eq 'net') { $st.send = $true }
  }
}

# A command's file redirections (> x, 2>> y, *> z) are writes; > $null is none.
function Add-PsRedirects($st, $node, [int]$k, $scope) {
  foreach ($r in $node.Redirections) {
    if ($r -isnot $script:TFileRedir) { continue }
    $loc = $r.Location
    if ($loc -is $script:TVar -and $loc.VariablePath.UserPath -eq 'null') { continue }
    $path = ((Get-PsValues $loc $scope $st.ctx) -join ' ')
    [void]$st.writes.Add(@{ path = $path; at = $k })
  }
}

# An expression standing alone in a pipeline: a string is what it writes to the next command ('guard' |
# Set-Location); its redirections are writes. What it calls is found on its own.
function Add-PsExpression($st, $n, $scope) {
  $e = $n.Expression
  $inPipe = $n.Parent -is $script:TPipeline
  $feeds = $inPipe -and $n.Parent.PipelineElements.Count -gt 1
  $isText = $feeds -and ($e -is $script:TStr -or $e -is $script:TExpStr)
  if (-not $feeds -and $n.Redirections.Count -eq 0) { return }
  $words = if ($isText) { (Get-PsValues $e $scope $st.ctx) } else { @($script:PsOutputWord, $script:ANY) }
  $k = Add-PsPart $st $words $n ((Get-PsPipeIndex $n) -gt 0)
  if ($isText) { $st.quoted[$k] = $true }
  Add-PsRedirects $st $n $k $scope
}

# ---------- .NET calls ----------

# One method call: a static call judged by its type (see Get-PsTypeClass), an instance call by its name (a script
# run, a command built word by word, a location change, a file object's write).
function Add-PsMember($st, $m, $scope) {
  if ($m.Member -isnot $script:TStr) { $st.unsure = $true; return }
  $name = ([string]$m.Member.Value).ToLowerInvariant()
  if (-not $m.Static) { Add-PsInstanceCall $st $m $name $scope; return }
  if ($m.Expression -isnot $script:TTypeExpr) { $st.unsure = $true; return }
  $cls = Get-PsTypeClass (Get-PsTypeKeys $m.Expression.TypeName.FullName $scope)
  $vals = @(foreach ($a in $m.Arguments) { , (Get-PsArgValues $a $scope $st.ctx) })
  switch ($cls) {
    'process' { if ($name -in 'start', 'new') { Add-PsStart $st $m $vals } }
    'psi' { if ($name -eq 'new') { Add-PsStart $st $m $vals } }
    { $_ -in 'file', 'dir' } { Add-PsFileCall $st $m $name $vals }
    'net' { $st.send = $true }
    'unread' { $st.unsure = $true }
    'env' { if ($script:PsEnvReads -notcontains $name) { $st.unsure = $true } }
    'scriptblock' { if ($name -eq 'create') { Add-PsScriptRun $st $m $vals } else { $st.unsure = $true } }
    'thread' { if ($name -ne 'sleep') { $st.unsure = $true } }
    'item' { }
    'quiet' { }
    default { $st.unsure = $true }
  }
}

# A program start's words: the file, then its argument text split as Windows splits it (or each item of an array).
function Add-PsStart($st, $m, $vals) {
  $words = New-Object System.Collections.ArrayList
  $file = if ($vals.Count -gt 0 -and @($vals[0]).Count -eq 1) { [string]@($vals[0])[0] } else { $script:ANY }
  [void]$words.Add($file)
  if ($vals.Count -gt 1) {
    $argv = @($vals[1])
    if ($argv.Count -eq 1) { foreach ($a in (Split-ArgvText ([string]$argv[0]))) { [void]$words.Add($a) } } else { foreach ($a in $argv) { [void]$words.Add([string]$a) } }
  }
  $k = Add-PsPart $st $words $m $false
  $st.calls[$k] = $true
}

# [IO.File] and [IO.Directory]: reads are quiet, writes are the cmdlet that writes the same paths, and any other
# method asks.
function Add-PsFileCall($st, $m, [string]$name, $vals) {
  if ($script:PsFileReads -contains $name) { return }
  if ($name -eq 'setcurrentdirectory') { Set-PsLost $st; return }
  $first = if ($vals.Count -gt 0) { @($vals[0]) -join ' ' } else { $script:ANY }
  $second = if ($vals.Count -gt 1) { @($vals[1]) -join ' ' } else { $script:ANY }
  switch ($name) {
    { $_ -in 'copy', 'move' } { [void](Add-PsPart $st @($script:PsFileWrites[$name], $first, $second) $m $false); return }
    'replace' { [void](Add-PsPart $st @('move-item', $first, $second) $m $false); if ($vals.Count -gt 2) { [void](Add-PsPart $st @('set-content', (@($vals[2]) -join ' ')) $null $false) }; return }
    'createsymboliclink' { [void](Add-PsPart $st @('new-item', '-ItemType', 'SymbolicLink', '-Path', $first, '-Target', $second) $m $false); return }
  }
  if (-not $script:PsFileWrites.ContainsKey($name)) { $st.unsure = $true; return }
  [void](Add-PsPart $st @($script:PsFileWrites[$name], $first) $m $false)
}

# [scriptblock]::Create('text'), InvokeScript('text') and the like run their text: nested text when it is a
# constant, otherwise the guard cannot tell what runs.
function Add-PsScriptRun($st, $m, $vals) {
  $text = if ($vals.Count -gt 0 -and @($vals[0]).Count -eq 1) { [string]@($vals[0])[0] } else { $script:ANY }
  if ($text.Contains($script:ANY)) { $st.unsure = $true; return }
  [void]$st.nested.Add(@{ text = $text; shell = 'powershell'; mode = 'full'; at = -1 })
  if ($script:FolderWordRx.IsMatch($text)) { Set-PsLost $st }
}

function Add-PsInstanceCall($st, $m, [string]$name, $scope) {
  $vals = @(foreach ($a in $m.Arguments) { , (Get-PsArgValues $a $scope $st.ctx) })
  if ($script:PsScriptApis -contains $name) { Add-PsScriptRun $st $m $vals; return }
  if ($script:PsCommandApis -contains $name) { $st.unsure = $true; return }
  if ($script:PsLocationApis -contains $name) { Set-PsLost $st; return }
  # A process object's Start() runs whatever its start info says.
  if ($name -eq 'start' -and $st.text.IndexOf('Process', [StringComparison]::OrdinalIgnoreCase) -ge 0) { $st.unsure = $true; return }
  if (-not $script:PsItemWrites.ContainsKey($name)) { return }
  $path = Get-PsItemPath $m.Expression $scope $st.ctx
  if ($null -eq $path) { return }
  $words = @($script:PsItemWrites[$name], $path)
  if ($name -in 'moveto', 'copyto', 'replace' -and $vals.Count -gt 0) { $words = @($words) + @(@($vals[0]) -join ' ') }
  [void](Add-PsPart $st $words $m $false)
}

# The path a file object stands for, when the text makes it from a constant: (Get-Item x), [IO.FileInfo]::new('x'),
# [IO.FileInfo]'x', (New-Object IO.FileInfo x). $null otherwise.
function Get-PsItemPath($e, $scope, $ctx) {
  if ($e -is $script:TConvert) { return ((Get-PsValues $e.Child $scope $ctx) -join ' ') }
  if ($e -is $script:TMember -and $e.Static -and $e.Arguments.Count -gt 0) { return ((Get-PsValues $e.Arguments[0] $scope $ctx) -join ' ') }
  if ($e -isnot $script:TParen) { return $null }
  $c = Get-PsOnlyCommand $e.Pipeline
  if (-not $c -or $script:PsItemGetters -notcontains ([string]$c.GetCommandName()).ToLowerInvariant()) { return $null }
  $pos = @(foreach ($x in @($c.CommandElements | Select-Object -Skip 1)) { if ($x -isnot $script:TParam) { $x } })
  if ($pos.Count -eq 0) { return $null }
  return ((Get-PsValues $pos[$pos.Count - 1] $scope $ctx) -join ' ')
}
