# PowerShell text read by PowerShell's own parser ([Parser]::ParseInput, in PowerShell 5.1). Every command the text
# holds is found wherever it sits (an assignment, a cast, parentheses, $( ), @( ), a pipeline, a script block), and
# each becomes the same simple-command words the rule table matches for bash and cmd. A program that is not a
# constant is a word the guard cannot know (ANY). .NET calls are read too: a program start becomes its words, a
# file write becomes Set-Content's, a network type is a send, and any type the guard does not know asks. Any error
# the parser reports leaves the guard unsure. Returns what Read-ShellText returns (see words.ps1), plus sends.

$script:LangNs = 'System.Management.Automation.Language.'
$script:TCommand = [type]($script:LangNs + 'CommandAst')
$script:TCmdExpr = [type]($script:LangNs + 'CommandExpressionAst')
$script:TMember = [type]($script:LangNs + 'InvokeMemberExpressionAst')
$script:TBlockExpr = [type]($script:LangNs + 'ScriptBlockExpressionAst')
$script:TFunction = [type]($script:LangNs + 'FunctionDefinitionAst')
$script:TAssign = [type]($script:LangNs + 'AssignmentStatementAst')
$script:TPipeline = [type]($script:LangNs + 'PipelineAst')
$script:TStr = [type]($script:LangNs + 'StringConstantExpressionAst')
$script:TExpStr = [type]($script:LangNs + 'ExpandableStringExpressionAst')
$script:TConst = [type]($script:LangNs + 'ConstantExpressionAst')
$script:TVar = [type]($script:LangNs + 'VariableExpressionAst')
$script:TArrLit = [type]($script:LangNs + 'ArrayLiteralAst')
$script:TArrExpr = [type]($script:LangNs + 'ArrayExpressionAst')
$script:TParen = [type]($script:LangNs + 'ParenExpressionAst')
$script:TBinary = [type]($script:LangNs + 'BinaryExpressionAst')
$script:TConvert = [type]($script:LangNs + 'ConvertExpressionAst')
$script:THash = [type]($script:LangNs + 'HashtableAst')
$script:TParam = [type]($script:LangNs + 'CommandParameterAst')
$script:TTypeExpr = [type]($script:LangNs + 'TypeExpressionAst')
$script:TTypeCon = [type]($script:LangNs + 'TypeConstraintAst')
$script:TMemberExpr = [type]($script:LangNs + 'MemberExpressionAst')
$script:TFileRedir = [type]($script:LangNs + 'FileRedirectionAst')
$script:TForEach = [type]($script:LangNs + 'ForEachStatementAst')

# Commands that run a script block given to them in another folder or on another computer (a job starts in the
# user's Documents folder); Invoke-Command does with one of the remote parameters.
$script:PsAwayRunners = @('start-job', 'sajb', 'start-threadjob', 'register-objectevent', 'register-engineevent', 'register-wmievent',
  'register-scheduledjob', 'invoke-command', 'icm')
$script:PsRemoteParams = @('computername', 'cn', 'session', 'vmname', 'vmid', 'containerid', 'hostname', 'uri', 'connectionuri', 'asjob')
# Type accelerators that name the types below.
$script:PsAccelerators = @{ 'math' = 'math'; 'string' = 'string'; 'char' = 'char'; 'convert' = 'convert'; 'datetime' = 'datetime'; 'guid' = 'guid'
  'version' = 'version'; 'uri' = 'uri'; 'timespan' = 'timespan'; 'regex' = 'text.regularexpressions.regex'; 'scriptblock' = 'management.automation.scriptblock'
  'wmiclass' = 'management.managementclass'; 'int' = 'int32'; 'long' = 'int64'; 'double' = 'double'; 'bool' = 'boolean'; 'byte' = 'byte'
  'decimal' = 'decimal'; 'single' = 'single'; 'float' = 'single'; 'array' = 'array'; 'powershell' = 'management.automation.powershell' }
# Types whose static calls are harmless (System. left out). IO.File, IO.Directory and Environment are read below.
$script:PsQuietTypes = @{}
foreach ($script:t0 in @('math', 'string', 'char', 'convert', 'datetime', 'datetimeoffset', 'timespan', 'guid', 'text.encoding', 'text.regularexpressions.regex',
    'io.path', 'bitconverter', 'version', 'uri', 'diagnostics.stopwatch', 'linq.enumerable', 'console', 'text.stringbuilder', 'array', 'int16', 'int32',
    'int64', 'uint16', 'uint32', 'uint64', 'double', 'single', 'decimal', 'boolean', 'byte', 'object', 'psobject', 'pscustomobject',
    'management.automation.psobject', 'management.automation.pscustomobject')) { $script:PsQuietTypes[$script:t0] = $true }
$script:PsFileReads = @('readalltext', 'readalllines', 'readallbytes', 'readlines', 'exists', 'getattributes', 'getcreationtime', 'getcreationtimeutc',
  'getlastwritetime', 'getlastwritetimeutc', 'getlastaccesstime', 'getlastaccesstimeutc', 'openread', 'opentext', 'getfiles', 'getdirectories',
  'getfilesystementries', 'enumeratefiles', 'enumeratedirectories', 'enumeratefilesystementries', 'getcurrentdirectory', 'getparent',
  'getdirectoryroot', 'getlogicaldrives', 'getaccesscontrol')
# File and folder writes, and which of their arguments are paths: copy and move write a destination (two paths).
$script:PsFileWrites = @{ 'writealltext' = 'set-content'; 'writealllines' = 'set-content'; 'writeallbytes' = 'set-content'; 'appendalltext' = 'set-content'
  'appendalllines' = 'set-content'; 'appendtext' = 'set-content'; 'create' = 'set-content'; 'createtext' = 'set-content'; 'open' = 'set-content'
  'openwrite' = 'set-content'; 'setattributes' = 'set-content'; 'encrypt' = 'set-content'; 'decrypt' = 'set-content'; 'createdirectory' = 'set-content'
  'createsymboliclink' = 'set-content'; 'setaccesscontrol' = 'set-content'; 'setcreationtime' = 'set-content'; 'setlastwritetime' = 'set-content'
  'delete' = 'remove-item'; 'copy' = 'copy-item'; 'move' = 'move-item'; 'replace' = 'set-content' }
$script:PsEnvReads = @('getenvironmentvariable', 'getenvironmentvariables', 'getfolderpath', 'expandenvironmentvariables', 'getcommandlineargs',
  'getlogicaldrives', 'setenvironmentvariable', 'exit')
# Methods of an object that write the file or folder it stands for (FileInfo, DirectoryInfo). Open writes in most of
# its modes (Create, Truncate, Append, OpenOrCreate).
$script:PsItemWrites = @{ 'delete' = 'remove-item'; 'moveto' = 'move-item'; 'copyto' = 'copy-item'; 'replace' = 'set-content'; 'create' = 'set-content'
  'createtext' = 'set-content'; 'appendtext' = 'set-content'; 'openwrite' = 'set-content'; 'createsubdirectory' = 'set-content'; 'encrypt' = 'set-content'
  'decrypt' = 'set-content'; 'open' = 'set-content' }
# Reflection: a method or member found by name at run time (GetMethod('Start'), InvokeMember), on any object.
$script:PsReflectNames = @('getmethod', 'getmethods', 'getmember', 'getmembers', 'invokemember', 'getconstructor', 'getconstructors', 'createdelegate',
  'getruntimemethod', 'getruntimemethods', 'getdeclaredmethod', 'getdeclaredmethods', 'makegenericmethod', 'getproperty', 'getproperties', 'getfield',
  'getfields', 'getinterface', 'getnestedtype')
# Calls that run a method taken as an object ($f.Delete.Invoke(), [x]::Start.Invoke(...)) or a delegate.
$script:PsInvokeNames = @('invoke', 'invokereturnasis', 'dynamicinvoke', 'begininvoke', 'invokewithcontext')
$script:PsScriptApis = @('invokescript', 'newscriptblock', 'expandstring', 'addscript')
$script:PsCommandApis = @('addcommand', 'addargument', 'addparameter', 'addparameters', 'addstatement')
$script:PsLocationApis = @('setlocation', 'pushcurrentlocation', 'poplocation', 'setcurrentdirectory')
# A word that stands for an expression's output in the rule text, and the marker for a folder change not followed.
$script:PsOutputWord = 'write-output'

# ---------- values ----------

# The text values an expression gives, each a word: a constant, a resolved variable, an array's items, 'a'+'b'
# joined; anything else is ANY. A variable assigned once in this text to a constant gives that constant.
function Get-PsValues($e, $scope, $ctx) {
  if ($null -eq $e) { return , @('') }
  if ($e -is $script:TStr) { return , @([string]$e.Value) }
  if ($e -is $script:TExpStr) { return , @(ConvertFrom-PsWord $e.Extent.Text $ctx) }
  if ($e -is $script:TConst) { return , @([string]$e.Value) }
  if ($e -is $script:TVar) { return , (Get-PsVarValues $e $scope $ctx) }
  if ($e -is $script:TArrLit) { $out = [System.Collections.ArrayList]::new(); foreach ($x in $e.Elements) { $out.AddRange((Get-PsValues $x $scope $ctx)) }; return , @($out) }
  if ($e -is $script:TConvert) { return , (Get-PsValues $e.Child $scope $ctx) }
  if ($e -is $script:TParen -or $e -is $script:TArrExpr) {
    $inner = Get-PsInnerExpression $e
    if ($null -ne $inner) { return , (Get-PsValues $inner $scope $ctx) }
    if ($e -is $script:TArrExpr -and $e.SubExpression.Statements.Count -eq 0) { return , @() }
    return , @($script:ANY)
  }
  if ($e -is $script:TBinary -and $e.Operator -eq 'Plus') {
    $l = (Get-PsValues $e.Left $scope $ctx); $r = (Get-PsValues $e.Right $scope $ctx)
    if ($l.Count -eq 1 -and $r.Count -eq 1) { return , @([string]$l[0] + [string]$r[0]) }
  }
  return , @($script:ANY)
}

# The one expression inside ( ) or @( ) when it holds nothing else, or $null.
function Get-PsInnerExpression($e) {
  $statements = @(if ($e -is $script:TParen) { $e.Pipeline } else { $e.SubExpression.Statements })
  if ($statements.Count -ne 1 -or $statements[0] -isnot $script:TPipeline -or $statements[0].PipelineElements.Count -ne 1) { return $null }
  $el = $statements[0].PipelineElements[0]
  if ($el -is $script:TCmdExpr -and $el.Redirections.Count -eq 0) { return $el.Expression }
  return $null
}

function Get-PsVarValues($v, $scope, $ctx) {
  $path = $v.VariablePath.UserPath
  $name = Get-PsVarKey $path
  if ($scope.consts.ContainsKey($name)) { return , @($scope.consts[$name]) }
  if ($name -eq 'null') { return , @('') }
  if ($null -eq $ctx) { return , @('$' + $path) }
  if ($name -in 'true', 'false', 'home', 'pwd' -or $name.StartsWith('env:')) { return , @(Resolve-PsExpansion ('${' + $name + '}') $ctx) }
  return , @($script:ANY)
}

# A variable's name as one key for every way to write it: lower case, without a scope ($script:x is $x here).
function Get-PsVarKey([string]$path) {
  $k = $path.ToLowerInvariant()
  if ($k -match '^(?:global|script|local|private|variable):(?<n>.+)$') { return $Matches['n'] }
  return $k
}

# Ways to set a variable other than an assignment (Set-Variable, -OutVariable, the variable: drive, [ref]): with any
# of them in the text, no variable keeps a value the guard read.
$script:PsVarSetRx = New-Regex '\b(?:Set-Variable|New-Variable|sv|nv|Clear-Variable|clv|Remove-Variable|rv|Get-Variable|gv)\b|[-\u2013\u2014\u2015](?:OutVariable|ov|PipelineVariable|pv|ErrorVariable|ev|WarningVariable|wv|InformationVariable|iv)\b|variable:|\[ref\]|PSVariable'

# @name passes the items of an array (or a hashtable's -Key value pairs) assigned once in this text to constants;
# any other splat is ANY.
function Get-PsSplatWords($v, $scope) {
  $name = Get-PsVarKey $v.VariablePath.UserPath
  if ($scope.hashes.ContainsKey($name)) { return , @($scope.hashes[$name]) }
  if ($scope.consts.ContainsKey($name)) { return , @($scope.consts[$name]) }
  return , @($script:ANY)
}

# What this text assigns once to constants ($a = 'x', $a = @('x','y'), $h = @{ Path = 'x' }), to file objects
# ($f = Get-Item x) and to script blocks ($sb = { ... }), its functions and its using namespace lines. A name assigned
# more than once is not constant.
function New-PsScope($ast, $ctx) {
  $scope = @{ consts = @{}; hashes = @{}; items = @{}; blocks = @{}; functions = @{}; usings = [System.Collections.ArrayList]::new() }
  foreach ($u in $ast.UsingStatements) { if ($u.Name) { [void]$scope.usings.Add((ConvertTo-PsTypeKey $u.Name.Value)) } }
  $seen = @{}
  $fixed = -not $script:PsVarSetRx.IsMatch($ast.Extent.Text)
  foreach ($n in $ast.FindAll({ param($x) $x -is $script:TAssign -or $x -is $script:TFunction -or $x -is $script:TForEach }, $true)) {
    if ($n -is $script:TFunction) { $scope.functions[$n.Name.ToLowerInvariant()] = $true; continue }
    if ($n -is $script:TForEach) { $seen[(Get-PsVarKey $n.Variable.VariablePath.UserPath)] = 99; continue }
    if ($n.Left -isnot $script:TVar -or -not $fixed) { continue }
    $name = Get-PsVarKey $n.Left.VariablePath.UserPath
    $seen[$name] = 1 + [int]$seen[$name]
    $el = $n.Right
    if ($el -is $script:TPipeline -and $el.PipelineElements.Count -eq 1) { $el = $el.PipelineElements[0] }
    # $f = Get-Item x: a file object that stands for x (see Get-PsItemPath).
    if ($n.Operator -eq 'Equals' -and $el -is $script:TCommand) { $p = Get-PsGetterPath $el $scope $ctx; if ($null -ne $p) { $scope.items[$name] = $p; continue } }
    if ($n.Operator -ne 'Equals' -or $el -isnot $script:TCmdExpr -or $el.Redirections.Count -gt 0) { $seen[$name] = 99; continue }
    $expr = $el.Expression
    if ($expr -is $script:THash) { $scope.hashes[$name] = Get-PsHashWords $expr $scope $ctx; continue }
    # A script block's text is read where it stands, so calling it ($sb.Invoke()) runs nothing the guard has not read.
    if ($expr -is $script:TBlockExpr) { $scope.blocks[$name] = $true; continue }
    $vals = Get-PsValues $expr $scope $ctx
    if (($vals -join '').Contains($script:ANY)) { $seen[$name] = 99; continue }
    $scope.consts[$name] = $vals
  }
  foreach ($k in $seen.Keys) { if ($seen[$k] -gt 1) { $scope.consts.Remove($k); $scope.hashes.Remove($k); $scope.blocks.Remove($k) } }
  # A file object assigned more than once, or set another way, stands for no one path.
  foreach ($k in @($scope.items.Keys)) { if (-not $fixed -or [int]$seen[$k] -gt 1) { $scope.items.Remove($k) } }
  return $scope
}

# A hashtable of constants as the -Key value words a splat passes.
function Get-PsHashWords($h, $scope, $ctx) {
  $out = [System.Collections.ArrayList]::new()
  foreach ($pair in $h.KeyValuePairs) {
    $k = (Get-PsValues $pair.Item1 $scope $ctx)
    $el = $pair.Item2
    if ($el -is $script:TPipeline -and $el.PipelineElements.Count -eq 1) { $el = $el.PipelineElements[0] }
    $inner = if ($el -is $script:TCmdExpr) { $el.Expression } else { $null }
    $v = @($script:ANY)
    if ($inner) { $v = Get-PsValues $inner $scope $ctx }
    [void]$out.Add('-' + ($k -join '')); $out.AddRange($v)
  }
  return , @($out)
}

# A .NET type's name as the tables below hold it: lower case, without System., an accelerator resolved.
function ConvertTo-PsTypeKey([string]$name) {
  $k = $name.ToLowerInvariant()
  if ($k.StartsWith('[') -and $k.EndsWith(']')) { $k = $k.Substring(1, $k.Length - 2) }
  if ($k.StartsWith('system.')) { $k = $k.Substring(7) }
  if ($script:PsAccelerators.ContainsKey($k)) { return $script:PsAccelerators[$k] }
  return $k
}

# The keys a type name may stand for here: as written, and under each using namespace of the text.
function Get-PsTypeKeys([string]$name, $scope) {
  $k = ConvertTo-PsTypeKey $name
  $keys = [System.Collections.ArrayList]::new()
  [void]$keys.Add($k)
  foreach ($ns in $scope.usings) { [void]$keys.Add($ns + '.' + $k) }
  return , @($keys)
}

# What a .NET type is to the guard: process (starts a program), psi (a program's start info), file and dir (their
# static writes), item (FileInfo, DirectoryInfo), net (a send), unread (code the guard cannot read), env,
# scriptblock, thread, quiet, or other (an unknown type, which asks).
function Get-PsTypeClass($keys) {
  foreach ($k in $keys) {
    switch -regex ($k) {
      '^diagnostics\.process$' { return 'process' }
      '^diagnostics\.processstartinfo$' { return 'psi' }
      '^io\.file$' { return 'file' }
      '^io\.directory$' { return 'dir' }
      '^io\.(?:file|directory)info$' { return 'item' }
      '^net(?:\.|$)' { return 'net' }
      '^(?:reflection\.|activator$|runtime\.interopservices\.|management\.managementclass$|management\.managementobject$|appdomain$)' { return 'unread' }
      '^environment$' { return 'env' }
      '^management\.automation\.scriptblock$' { return 'scriptblock' }
      '^threading\.thread$' { return 'thread' }
      '^collections\.' { return 'quiet' }
    }
    if ($script:PsQuietTypes.ContainsKey($k)) { return 'quiet' }
  }
  return 'other'
}
