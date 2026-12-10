# The walk over PowerShell's own parse of a text (see psread.ps1): every command, .NET call and script block, in
# the order they run, as the parts, nested texts and writes Read-ShellText gives for bash and cmd. Script blocks
# and function bodies are nested texts of their own; a call to a function defined in the text, a folder change fed
# by the pipeline and a .NET location change leave later commands in a folder the guard did not follow (lost).

$script:PsFolderNames = @('set-location', 'sl', 'cd', 'chdir', 'push-location', 'pushd')
# Spans for the sort key of a node (see Add-PsScript): offsets within a text, and nodes picked from one text.
$script:PS_OFFSET_SPAN = 1048576
$script:PS_NODE_SPAN = 131072
$script:PsItemGetters = @('get-item', 'gi', 'get-childitem', 'gci', 'dir', 'ls', 'new-object')
$script:PsChildGetters = @('get-childitem', 'gci', 'dir', 'ls')
# Get-Item's and Get-ChildItem's parameters that take no value (any start of one), and ForEach-Object's.
$script:PsGetterSwitches = @('force', 'recurse', 'name', 'directory', 'file', 'hidden', 'readonly', 'system', 'followsymlink', 'verbose', 'debug', 'usetransaction')
$script:PsForEachSwitches = @('asjob', 'whatif', 'confirm', 'verbose', 'debug', 'usetransaction')
# A command named with its module's name (Microsoft.PowerShell.Management\Remove-Item).
$script:PsModuleNameRx = New-Regex '^[a-z][\w.]*\\(?<c>[a-z][\w-]*)$'

# A command's name as the walk reads it: lower case, without a module's name before it.
function Get-PsCommandName([string]$prog) {
  $n = $prog.ToLowerInvariant()
  if ($n.IndexOf('\') -lt 0) { return $n }
  $m = $script:PsModuleNameRx.Match($n)
  if ($m.Success) { return $m.Groups['c'].Value }
  return $n
}

# The text read through PowerShell's parser. PowerShell 5.1 has no && and ||, so a text that holds them is read in
# pieces between them, joined by them.
function Read-PsText([string]$text, $ctx) {
  $st = @{ parts = [System.Collections.ArrayList]::new(); nested = [System.Collections.ArrayList]::new(); writes = [System.Collections.ArrayList]::new()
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
    $n -is $script:TAssign -or $n -is $script:TTypeExpr -or $n -is $script:TTypeCon -or ($n -is $script:TMemberExpr -and $n.Static)
}

# One parsed text: its nodes outside script blocks and function bodies (those are nested texts), in the order they
# finish, which is the order they run. $op joins its first command to the last one before it.
function Add-PsScript($st, $ast, [string]$op) {
  $scope = New-PsScope $ast $st.ctx
  $all = $ast.FindAll($script:PsPick, $true)
  $blocks = @(foreach ($n in $all) { if ($n -is $script:TBlockExpr -or $n -is $script:TFunction) { $n.Extent } })
  $picked = [System.Collections.ArrayList]::new(); $keys = [System.Collections.Generic.List[long]]::new()
  foreach ($n in $all) {
    $e = $n.Extent; $inside = $false
    foreach ($b in $blocks) { if ($e.StartOffset -gt $b.StartOffset -and $e.EndOffset -le $b.EndOffset) { $inside = $true; break } }
    if ($inside) { continue }
    # By where the node ends, then the inner one first, then the order the parse found them (a sort with no pipeline).
    $keys.Add((([long]$e.EndOffset * $script:PS_OFFSET_SPAN - $e.StartOffset) * $script:PS_NODE_SPAN) + $picked.Count)
    [void]$picked.Add($n)
  }
  $sorted = $picked.ToArray()
  [Array]::Sort($keys.ToArray(), $sorted)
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
  if ($n -is $script:TAssign) { if ((Test-PsCwdAssign $n)) { Set-PsLost $st }; Add-PsEnvAssign $st $n $scope; return }
  if ($n -is $script:TMemberExpr) { Add-PsStaticMember $st $n $scope; return }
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
    $name = Get-PsCommandName ([string]$owner.GetCommandName())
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
  $prog = if ($e0 -is $script:TStr) { [string]$e0.Value } else { $v = (Get-PsValues $e0 $scope $st.ctx); if ($v.Count -eq 1) { [string]$v[0] } else { $script:ANY } }
  $words = Get-PsCommandWords $st $els $prog $scope
  $name = Get-PsCommandName $prog
  $pipe = Get-PsPipeIndex $cmd
  if ($pipe -gt 0 -and $script:PsFolderNames -contains $name -and $words.Count -eq 1) { [void]$words.Add($script:ANY) }
  # A write cmdlet fed by the pipeline (Get-Item x | Remove-Item) writes the paths it is given, which the guard cannot know.
  if ($pipe -gt 0 -and $script:PsPipedWriters -contains $name -and -not (Test-PsHasPath $words)) { [void]$words.Add($script:ANY) }
  Test-PsCommandKind $st $name $words
  $k = Add-PsPart $st $words $cmd ($pipe -gt 0)
  if ($cmd.InvocationOperator -ne 'Unknown') { $st.calls[$k] = $true }
  # A function of the text, or a script run here (. ./x.ps1, & ./x.ps1), may change the folder.
  if ($scope.functions.ContainsKey($name) -or (Test-PsScriptRun $cmd $prog)) { $st.lost[$k] = $true }
  Add-PsRedirects $st $cmd $k $scope
  # ForEach-Object -MemberName Delete calls a write method on each item it is given; a name it cannot read asks.
  $member = Get-PsMemberName $els $name $scope $st.ctx
  if ($null -eq $member) { return }
  if ($member.name -eq '?') { $st.unsure = $true; return }
  Add-PsItemWriteAt $st $member.name (Get-PsPipedItemPath $cmd $scope $st.ctx) $member.args 0
}

# The path the items piped into a command stand for: Get-Item x | % Delete is x, and any item of a pipeline that
# starts with Get-Item or Get-ChildItem is a file object somewhere (ANY). $null when the items may be anything (a
# string's Replace stays quiet).
function Get-PsPipedItemPath($cmd, $scope, $ctx) {
  $p = $cmd.Parent
  if ($p -isnot $script:TPipeline -or $p.PipelineElements.Count -lt 2) { return $null }
  $first = $p.PipelineElements[0]
  if ($first -isnot $script:TCommand) { return $null }
  $name = Get-PsCommandName ([string]$first.GetCommandName())
  if ($script:PsItemGetters -notcontains $name) { return $null }
  # Get-Item gives the one item it names; Get-ChildItem may give items anywhere below its folder (-Recurse).
  if ($name -in 'get-item', 'gi' -and $p.PipelineElements.IndexOf($cmd) -eq 1) { $path = Get-PsGetterPath $first $scope $ctx; if ($null -ne $path) { return $path } }
  return $script:ANY
}

# A command's words: its program, then each argument's values. Start-Process's -ArgumentList value is one word, as
# Start-Process joins its items with spaces ('-c', $s stays the value it is, never a parameter of its own).
function Get-PsCommandWords($st, $els, [string]$prog, $scope) {
  $words = [System.Collections.ArrayList]::new()
  [void]$words.Add($prog)
  $isStart = $script:StartNames -contains (Get-ProgramName $prog)
  $tilde = $null -ne $st.ctx -and (Test-Assigned $st.ctx 'HOME')
  for ($i = 1; $i -lt $els.Count; $i++) {
    $el = $els[$i]
    if ($isStart -and $el -is $script:TParam -and (Test-PsArgListParam $el.ParameterName)) {
      $val = if ($null -ne $el.Argument) { $el.Argument } elseif ($i + 1 -lt $els.Count -and $els[$i + 1] -isnot $script:TParam) { $i++; $els[$i] } else { $null }
      if ($null -ne $val) { [void]$words.Add('-ArgumentList:' + ((Get-PsArgValues $val $scope $st.ctx) -join ' ')); continue }
    }
    # Plain words and switches first (inline: a command may have thousands).
    if ($el -is $script:TParam -and $null -eq $el.Argument) { [void]$words.Add('-' + $el.ParameterName); continue }
    if ($el -is $script:TStr -and $el.Value -ne '--%' -and -not ($tilde -and ([string]$el.Value).StartsWith('~'))) { [void]$words.Add([string]$el.Value); continue }
    if ($el -is $script:TStr -and $el.Value -eq '--%' -and $el.StringConstantType -eq 'BareWord') {
      if ($i + 1 -lt $els.Count) { foreach ($a in (Split-ArgvText (Resolve-CmdVars ([string]$els[$i + 1].Value) $st.ctx))) { [void]$words.Add($a) } }
      break
    }
    Add-PsArgWords $words $el $scope $st.ctx
  }
  return , $words
}

function Test-PsArgListParam([string]$n) {
  $p = $n.ToLowerInvariant()
  return ($p -eq 'args' -or ($p.Length -gt 0 -and 'argumentlist'.StartsWith($p)))
}

# Write cmdlets that take their paths from the pipeline when none is given.
$script:PsPipedWriters = @('remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir', 'move-item', 'mi', 'mv', 'move', 'copy-item', 'cpi', 'cp', 'copy',
  'rename-item', 'rni', 'ren', 'set-content', 'sc', 'add-content', 'ac', 'clear-content', 'clc', 'new-item', 'ni', 'set-item', 'si')
$script:PsPathParamRx = New-Regex '^-(?:p(?:a(?:t(?:h)?)?)?|l(?:i(?:t(?:e(?:r(?:a(?:l(?:p(?:a(?:t(?:h)?)?)?)?)?)?)?)?)?)?|lp|pspath)(?::|$)'
$script:PsSwitchWords = @('-recurse', '-force', '-passthru', '-confirm', '-whatif', '-verbose', '-nonewline', '-container')

# Whether a cmdlet's words name a path: a -Path or -LiteralPath, or a word that is no parameter and no parameter's value.
function Test-PsHasPath($words) {
  for ($k = 1; $k -lt $words.Count; $k++) {
    $s = [string]$words[$k]
    if ($script:PsPathParamRx.IsMatch($s)) { return $true }
    if ($s.StartsWith('-')) { if ($s.IndexOf(':') -lt 0 -and $script:PsSwitchWords -notcontains $s.ToLowerInvariant()) { $k++ }; continue }
    return $true
  }
  return $false
}

# Whether a command runs a PowerShell script in this session (. x, & ./x.ps1, ./tool): what it does to the folder
# cannot be read. A program file (.exe, .cmd, .bat, .com) runs as a process of its own.
function Test-PsScriptRun($cmd, [string]$prog) {
  if ($cmd.InvocationOperator -eq 'Dot') { return $true }
  if ($prog -match '\.ps1$') { return $true }
  return ($prog.IndexOfAny([char[]]'\/') -ge 0 -and $prog -notmatch '\.(?:exe|cmd|bat|com)$')
}

# The method ForEach-Object calls on each item (-MemberName Delete, % Delete, % $name, % Del*) and the arguments it
# passes (-ArgumentList, or the words after the name): @{ name; args }, name being a write method or '?' (see
# Get-PsMethodWord), or $null when it calls none of those.
function Get-PsMemberName($els, [string]$name, $scope, $ctx) {
  if ($name -notin 'foreach-object', '%', 'foreach') { return $null }
  $word = ''; $found = $false; $argv = [System.Collections.ArrayList]::new()
  for ($i = 1; $i -lt $els.Count; $i++) {
    $el = $els[$i]
    if ($el -isnot $script:TParam) {
      # The first word that is no parameter is -Process (a script block) or -MemberName (a name); the rest are arguments.
      if ($found) { [void]$argv.Add((Get-PsArgValues $el $scope $ctx)) } else { $word = Get-PsMethodWord $el $scope $ctx; $found = $true }
      continue
    }
    $p = $el.ParameterName.ToLowerInvariant()
    $v = $el.Argument
    if ($null -eq $v -and $script:PsForEachSwitches -notcontains $p -and $i + 1 -lt $els.Count -and $els[$i + 1] -isnot $script:TParam) { $i++; $v = $els[$i] }
    if ($p.Length -gt 0 -and 'membername'.StartsWith($p)) { $word = Get-PsMethodWord $v $scope $ctx; $found = $true }
    elseif ($null -ne $v -and (Test-PsArgListParam $p)) { foreach ($x in (Get-PsArgValues $v $scope $ctx)) { [void]$argv.Add(@($x)) } }
  }
  if (-not $word) { return $null }
  return @{ name = $word; args = @($argv) }
}

# Method names whose call runs what the guard cannot read: invoking, reflection, script and command building.
$script:PsUnreadMethodNames = @($script:PsInvokeNames) + @($script:PsReflectNames) + @($script:PsScriptApis) + @($script:PsCommandApis)

# A method named by a word (ForEach-Object -MemberName, the ForEach method): a file object's write method, '?' for a
# name the guard cannot read or one that invokes or reflects, or '' for any other (a property, a harmless method, a
# script block, a type). A name with *, ? or [ is the method it matches (PowerShell resolves it so): one write method,
# or '?' when it matches several, or one that invokes or reflects. Whether a Replace or an Open writes depends on the
# object (see Add-PsItemWriteAt).
function Get-PsMethodWord($e, $scope, $ctx) {
  if ($null -eq $e -or $e -is $script:TTypeExpr -or (Test-PsBlockValue $e $scope)) { return '' }
  $vals = Get-PsValues $e $scope $ctx
  if ($vals.Count -ne 1 -or ([string]$vals[0]).Contains($script:ANY)) { return '?' }
  $n = ([string]$vals[0]).ToLowerInvariant()
  if ($n.IndexOfAny([char[]]'*?[') -ge 0) { return (Get-PsWildMethod $n) }
  if ($script:PsItemWrites.ContainsKey($n)) { return $n }
  if ($script:PsUnreadMethodNames -contains $n) { return '?' }
  return ''
}

# The method a wildcard name calls, as Get-PsMethodWord reads it.
function Get-PsWildMethod([string]$n) {
  try { $wp = New-Object Management.Automation.WildcardPattern($n, [Management.Automation.WildcardOptions]::IgnoreCase) } catch { return '?' }
  foreach ($x in $script:PsUnreadMethodNames) { if ($wp.IsMatch($x)) { return '?' } }
  $hit = ''
  foreach ($x in $script:PsItemWrites.Keys) { if ($wp.IsMatch($x)) { if ($hit) { return '?' }; $hit = $x } }
  return $hit
}

# Whether an expression is a script block the walk reads where it stands: { ... }, a variable assigned one once, or
# [scriptblock]::Create(...) (judged on its own, see Add-PsScriptRun).
function Test-PsBlockValue($e, $scope) {
  if ($e -is $script:TParen) { $x = Get-PsInnerExpression $e; if ($null -ne $x) { $e = $x } }
  if ($e -is $script:TBlockExpr) { return $true }
  if ($e -is $script:TVar) { return $scope.blocks.ContainsKey((Get-PsVarKey $e.VariablePath.UserPath)) }
  if ($e -isnot $script:TMember -or -not $e.Static -or $e.Expression -isnot $script:TTypeExpr) { return $false }
  return ((Get-PsTypeClass (Get-PsTypeKeys $e.Expression.TypeName.FullName $scope)) -eq 'scriptblock')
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
    if ($c -and (Get-PsCommandName ([string]$c.GetCommandName())) -eq 'join-path') {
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
  if ($name -in 'invoke-cimmethod', 'invoke-wmimethod', 'iwmi') { if (($words -join ' ') -match 'win32_process') { $st.unsure = $true }; return }
  if ($name -ne 'new-object') { return }
  # New-Object of a type is judged as [Type]::new is: a network type is a send, a harmless or file-info type passes,
  # and any other (a stream writer, a COM object) is code the guard cannot read.
  $type = Get-PsNewObjectType $words
  $cls = if ($type -and -not $type.Contains($script:ANY)) { Get-PsTypeClass @(ConvertTo-PsTypeKey ($type -replace '(?:\[\])+$', '')) } else { 'other' }
  if ($cls -eq 'net') { $st.send = $true; return }
  if ($cls -notin 'quiet', 'item') { $st.unsure = $true }
}

# The type New-Object makes: -TypeName's value (any start of the name, -TypeName:x) or the first word that is no
# parameter and no parameter's value; '' when there is none (New-Object -ComObject x).
function Get-PsNewObjectType($words) {
  for ($k = 1; $k -lt $words.Count; $k++) {
    $s = [string]$words[$k]
    $m = $script:PsParamRx.Match($s)
    if (-not $m.Success) { return $s }
    $n = $m.Groups['n'].Value.ToLowerInvariant(); $glued = $m.Groups['c'].Success -and $m.Groups['v'].Value -ne ''
    if ('typename'.StartsWith($n)) { if ($glued) { return $m.Groups['v'].Value }; if ($k + 1 -lt $words.Count) { return [string]$words[$k + 1] }; return '' }
    if ('comobject'.StartsWith($n)) { return '' }
    if (-not $glued -and ($n -eq 'args' -or 'argumentlist'.StartsWith($n) -or 'property'.StartsWith($n))) { $k++ }
  }
  return ''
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
  # A call on a type itself ([IO.File].GetMethod(...), [x].InvokeMember(...)) is reflection the guard cannot read.
  if (-not $m.Static -and $m.Expression -is $script:TTypeExpr) { $st.unsure = $true; return }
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
    'env' {
      if ($name -eq 'setenvironmentvariable') { Add-PsEnvValue $st $vals; return }
      if ($script:PsEnvReads -notcontains $name) { $st.unsure = $true }
    }
    'scriptblock' { if ($name -eq 'create') { Add-PsScriptRun $st $m $vals } else { $st.unsure = $true } }
    'thread' { if ($name -ne 'sleep') { $st.unsure = $true } }
    'item' { }
    'quiet' { }
    default { $st.unsure = $true }
  }
}

# A program start's words: the file, then its argument text split as Windows splits it (or each item of an array).
function Add-PsStart($st, $m, $vals) {
  $words = [System.Collections.ArrayList]::new()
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
  # Reflection (GetMethod, InvokeMember) on any object, and a method taken as an object and invoked ($f.Delete.Invoke(),
  # $m.Invoke(...)), run what the guard cannot read; a script block's own Invoke runs text read where it stands.
  if ($script:PsReflectNames -contains $name) { $st.unsure = $true; return }
  if ($script:PsInvokeNames -contains $name) { if (-not (Test-PsBlockValue $m.Expression $scope)) { $st.unsure = $true }; return }
  $vals = @(foreach ($a in $m.Arguments) { , (Get-PsArgValues $a $scope $st.ctx) })
  if ($name -eq 'foreach') { Add-PsForEachCall $st $m $vals $scope; return }
  if ($script:PsScriptApis -contains $name) { Add-PsScriptRun $st $m $vals; return }
  if ($script:PsCommandApis -contains $name) { $st.unsure = $true; return }
  if ($script:PsLocationApis -contains $name) { Set-PsLost $st; return }
  # A process object's Start() runs whatever its start info says.
  if ($name -eq 'start' -and $st.text.IndexOf('Process', [StringComparison]::OrdinalIgnoreCase) -ge 0) { $st.unsure = $true; return }
  if ($script:PsItemWrites.ContainsKey($name)) { Add-PsItemWrite $st $m $name $vals $scope 0 }
}

# A write method of a file object, as the cmdlet that writes the same path (see Add-PsItemWriteAt).
function Add-PsItemWrite($st, $m, [string]$name, $vals, $scope, [int]$dest) {
  Add-PsItemWriteAt $st $name (Get-PsItemPath $m.Expression $scope $st.ctx) $vals $dest
}

# A write method called on an object that stands for $path, with its destination (MoveTo, CopyTo, Replace: the
# argument at $dest on) after it. On an object the guard cannot place ($path $null: $f.Delete() of a $f made elsewhere)
# the path is any, except for the two names a string or another object may have too: Replace writes only the paths
# its arguments name (a string's Replace('a', 'b') names none), and Open writes when its mode truncates, creates or
# appends, or opens for writing, or when the guard cannot read the mode.
function Add-PsItemWriteAt($st, [string]$name, $path, $vals, [int]$dest) {
  $rest = @(for ($k = $dest; $k -lt $vals.Count; $k++) { @($vals[$k]) -join ' ' })
  if ($null -eq $path) {
    if ($name -eq 'replace') { foreach ($t in $rest) { if ($script:PsPathLikeRx.IsMatch($t)) { [void](Add-PsPart $st @('set-content', $t) $null $false) } }; return }
    if ($name -eq 'open' -and -not (Test-PsOpenWrites $rest)) { return }
    $path = $script:ANY
  }
  $words = @($script:PsItemWrites[$name], $path)
  if ($name -in 'moveto', 'copyto', 'replace' -and $rest.Count -gt 0) { $words = @($words) + @($rest[0]) }
  [void](Add-PsPart $st $words $null $false)
  # Replace's second argument is the backup it writes.
  if ($name -eq 'replace' -and $rest.Count -gt 1 -and $rest[1]) { [void](Add-PsPart $st @('set-content', $rest[1]) $null $false) }
}

# A word that may be a file's path: letters or digits, and a dot or a slash, with nothing a plain path would not hold.
$script:PsPathLikeRx = New-Regex '^(?=.*[A-Za-z0-9])(?=.*[./\\])(?:[A-Za-z]:)?[\w .~/\\-]+$'
# FileMode values that create, truncate or append (by name, or as numbers 1, 2, 4, 5 and 6), and FileAccess values
# that write (by name, or as numbers 2 and 3).
$script:PsOpenWriteRx = New-Regex '^(?:\[?(?:System\.)?IO\.File(?:Mode|Access)\]::)?(?:create|createnew|truncate|append|openorcreate|\w*write\w*)$'
$script:PsOpenModeNumbers = @('1', '2', '4', '5', '6')
$script:PsOpenAccessNumbers = @('2', '3')

# Whether an Open call's arguments (mode, access) write, or cannot be read.
function Test-PsOpenWrites($rest) {
  for ($k = 0; $k -lt $rest.Count; $k++) {
    $s = ([string]$rest[$k]).Trim().Trim("'", '"')
    if ($s.Contains($script:ANY) -or $script:PsOpenWriteRx.IsMatch($s)) { return $true }
    $nums = if ($k -eq 0) { $script:PsOpenModeNumbers } else { $script:PsOpenAccessNumbers }
    if ($nums -contains $s) { return $true }
  }
  return $false
}

# The ForEach method calls a method by name on each item (.ForEach('Delete'), .ForEach('MoveTo', 'x')): a write
# method is that write; a name the guard cannot read, or one that invokes or reflects, asks.
function Add-PsForEachCall($st, $m, $vals, $scope) {
  if ($m.Arguments.Count -eq 0) { return }
  $w = Get-PsMethodWord $m.Arguments[0] $scope $st.ctx
  if ($w -eq '?') { $st.unsure = $true; return }
  if ($w) { Add-PsItemWrite $st $m $w $vals $scope 1 }
}

# The path a file object stands for, when the text makes it from a constant: (Get-Item x), @(Get-Item x),
# [IO.FileInfo]::new('x'), [IO.FileInfo]'x', ([IO.FileInfo]'x'), (New-Object IO.FileInfo x), or a variable assigned one
# of them once. $null otherwise.
function Get-PsItemPath($e, $scope, $ctx) {
  if ($e -is $script:TVar) { $k = Get-PsVarKey $e.VariablePath.UserPath; if ($scope.items.ContainsKey($k)) { return $scope.items[$k] }; return $null }
  if ($e -is $script:TConvert) { return ((Get-PsValues $e.Child $scope $ctx) -join ' ') }
  if ($e -is $script:TMember -and $e.Static -and $e.Arguments.Count -gt 0) { return ((Get-PsValues $e.Arguments[0] $scope $ctx) -join ' ') }
  if ($e -isnot $script:TParen -and $e -isnot $script:TArrExpr) { return $null }
  $inner = Get-PsInnerExpression $e
  if ($null -ne $inner) { return (Get-PsItemPath $inner $scope $ctx) }
  $pipe = $null
  if ($e -is $script:TParen) { $pipe = $e.Pipeline } elseif ($e.SubExpression.Statements.Count -eq 1) { $pipe = $e.SubExpression.Statements[0] }
  return (Get-PsGetterPath (Get-PsOnlyCommand $pipe) $scope $ctx)
}

# The path a file object made by a command stands for: Get-Item's -Path, -LiteralPath or first word that is no
# parameter; the same for Get-ChildItem, whose objects are what that folder holds (the folder stands for them;
# -Filter, -Include and the like only pick among them, and no path is this folder); New-Object IO.FileInfo's last
# word. $null when the command is none of these, or names no one path.
function Get-PsGetterPath($c, $scope, $ctx) {
  if (-not $c) { return $null }
  $name = Get-PsCommandName ([string]$c.GetCommandName())
  if ($script:PsItemGetters -notcontains $name) { return $null }
  $els = $c.CommandElements
  $path = $null
  if ($name -eq 'new-object') { for ($i = 1; $i -lt $els.Count; $i++) { if ($els[$i] -isnot $script:TParam) { $path = $els[$i] } } }
  else { $path = Get-PsPathArg $els }
  if ($null -eq $path) { if ($script:PsChildGetters -contains $name) { return '.' }; return $null }
  $vals = Get-PsValues $path $scope $ctx
  if ($vals.Count -ne 1) { return $null }
  return [string]$vals[0]
}

# Get-Item's or Get-ChildItem's path: -Path's or -LiteralPath's value, or the first word that is no parameter and no
# parameter's value; $null when there is none.
function Get-PsPathArg($els) {
  $path = $null
  for ($i = 1; $i -lt $els.Count; $i++) {
    $el = $els[$i]
    if ($el -isnot $script:TParam) { if ($null -eq $path) { $path = $el }; continue }
    $n = $el.ParameterName.ToLowerInvariant(); $v = $el.Argument
    if ($null -eq $v -and -not (Test-PsGetterSwitch $n) -and $i + 1 -lt $els.Count -and $els[$i + 1] -isnot $script:TParam) { $i++; $v = $els[$i] }
    if ($null -ne $v -and ($n -in 'lp', 'pspath' -or 'path'.StartsWith($n) -or 'literalpath'.StartsWith($n))) { $path = $v }
  }
  return $path
}

function Test-PsGetterSwitch([string]$n) {
  foreach ($s in $script:PsGetterSwitches) { if ($s.StartsWith($n)) { return $true } }
  return $false
}

# A static member named without a call ([Diagnostics.Process]::Start, [IO.File]::WriteAllText): a method taken as an
# object can be invoked with arguments the guard cannot see. Enum values, properties and fields, and members of the
# harmless types, pass; a network type's method is a send; any other method asks.
function Add-PsStaticMember($st, $n, $scope) {
  if ($n.Expression -isnot $script:TTypeExpr) { $st.unsure = $true; return }
  if ($n.Member -isnot $script:TStr) { $st.unsure = $true; return }
  $cls = Get-PsTypeClass (Get-PsTypeKeys $n.Expression.TypeName.FullName $scope)
  if ($cls -in 'quiet', 'env', 'item') { return }
  $type = $null
  try { $type = $n.Expression.TypeName.GetReflectionType() } catch { $type = $null }
  if ($null -ne $type -and $type.IsEnum) { return }
  $member = [string]$n.Member.Value
  $isMethod = $null -eq $type -or @($type.GetMember($member, [Reflection.MemberTypes]::Method, [Reflection.BindingFlags]'Public, Static, IgnoreCase')).Count -gt 0
  if (-not $isMethod) { return }
  if ($cls -eq 'net') { $st.send = $true; return }
  if ($cls -in 'file', 'dir' -and $script:PsFileReads -contains $member.ToLowerInvariant()) { return }
  $st.unsure = $true
}

# $env:GIT_SSH_COMMAND = '...' (and the other names a program runs as shell text, see EnvCommandNames), and
# $env:NODE_OPTIONS = '...' (see EnvCodeNames): what the value runs is read (see Get-EnvValueNested).
function Add-PsEnvAssign($st, $n, $scope) {
  $l = $n.Left
  if ($l -isnot $script:TVar) { return }
  $path = [string]$l.VariablePath.UserPath
  if (-not $path.StartsWith('env:', [StringComparison]::OrdinalIgnoreCase)) { return }
  $name = $path.Substring(4).ToUpperInvariant()
  if (-not $script:EnvCommandNames.ContainsKey($name) -and -not $script:EnvCodeNames.ContainsKey($name)) { return }
  $el = $n.Right
  if ($el -is $script:TPipeline -and $el.PipelineElements.Count -eq 1) { $el = $el.PipelineElements[0] }
  $vals = if ($el -is $script:TCmdExpr) { Get-PsValues $el.Expression $scope $st.ctx } else { @($script:ANY) }
  foreach ($x in (Get-EnvValueNested $name (@($vals) -join ' '))) { [void]$st.nested.Add($x + @{ at = -1 }) }
}

# [Environment]::SetEnvironmentVariable('NAME', 'value'): read as $env:NAME = 'value' is (see Add-PsEnvAssign).
function Add-PsEnvValue($st, $vals) {
  if ($vals.Count -lt 2 -or @($vals[0]).Count -ne 1) { return }
  foreach ($x in (Get-EnvValueNested ([string]@($vals[0])[0]) (@($vals[1]) -join ' '))) { [void]$st.nested.Add($x + @{ at = -1 }) }
}
