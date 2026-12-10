# The capability scan: code an interpreter runs (python -c, node -e, perl -e, ruby -e, php -r, deno eval, and code
# read from stdin) is judged by what it can do, once per language. Four kinds of marker count: starting a program,
# code the scan cannot follow, a network connection, and a file write. A program start or code the scan cannot
# follow asks, unless no string literal holds a ship, send or spend word and the code builds or decodes no strings.
# A connection asks as a send. A write asks protected when a literal names a protected item, or when the code
# decodes strings. Everything else passes. The words of a literal are what the code could hand a program.

$script:CodeMarks = @{
  python = @{
    start = '\bsubprocess\b|\bos\s*\.\s*(?:system|popen|exec\w*|spawn\w*|posix_spawn\w*|fork\w*)\b|\bfrom\s+os\s+import\s+[^;\n]*\b(?:system|popen|exec\w*|spawn\w*|posix_spawn\w*)\b|\bpty\b|\bctypes\b|\bmultiprocessing\b|\bPopen\b'
    follow = '\beval\s*\(|\bexec\s*\(|\bcompile\s*\(|\bimportlib\b|\bgetattr\s*\(\s*[^,()]+,\s*[^''"\s]|\bsetattr\s*\(\s*[^,()]+,\s*[^''"\s]|\bglobals\s*\(|\bvars\s*\(|\blocals\s*\(|__\w+__|\bpickle\b|\bmarshal\b|\bshelve\b'
    connect = '\bsocket\b|\bhttp\.client\b|\bhttp\.server\b|\burllib\d?\b|\brequests\b|\bhttpx\b|\baiohttp\b|\bsmtplib\b|\bftplib\b|\btelnetlib\b|\bwebsockets?\b|\bxmlrpc\b'
    write = '\bopen\s*\([^,)]*,\s*(?:mode\s*=\s*)?[''"][rbt]*[wax+]|\bopen\s*\([^)]*\bmode\s*=\s*[''"][rbt]*[wax+]|\bwrite_(?:text|bytes)\b|\bshutil\b|\bos\s*\.\s*(?:remove|rename|replace|unlink|rmdir|removedirs|makedirs|mkdir|symlink|link|truncate|chmod|utime)\b|\.(?:unlink|rmdir|rename|replace|touch|mkdir|symlink_to|hardlink_to|write)\s*\('
  }
  node = @{
    start = '\bchild_process\b|\bexec(?:Sync|File|FileSync)?\s*\(|\bspawn(?:Sync)?\b|\bfork\s*\(|\bprocess\s*\.\s*(?:binding|dlopen|_linkedBinding)\b|\bworker_threads\b|\bDeno\s*\.\s*(?:run|Command)\b|\bBun\s*\.\s*(?:spawn\w*|\$)'
    follow = '\bFunction\s*\(|\bnew\s+Function\b|\bvm\b|\brequire\s*\(\s*(?!(?<q1>[''"`])[^''"`]*\k<q1>\s*\))|\bimport\s*\(\s*(?!(?<q2>[''"`])[^''"`]*\k<q2>\s*\))|\bglobal(?:This)?\s*\[\s*(?!(?<q3>[''"`])[^''"`]*\k<q3>\s*\])|\beval\s*\(|\bprocess\s*\.\s*mainModule\b|\bmodule\s*\.\s*constructor\b'
    connect = '(?:require\s*\(|from\s+|import\s*\(?)\s*[''"`](?:node:)?(?:http2?|https|net|tls|dgram|dns|undici|axios|node-fetch|got|ws)[''"`]|\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|\bundici\b|\bDeno\s*\.\s*(?:connect\w*|listen\w*)\b'
    write = '\b(?:writeFile|appendFile|copyFile|cpSync|cp|rename|rm|rmSync|rmdir|unlink|symlink|link|mkdir|truncate|chmod|utimes|createWriteStream|open)(?:Sync)?\s*\(|\bfs\s*\.\s*promises\b|\bDeno\s*\.\s*(?:write\w*|remove|rename|mkdir|create|copyFile)\b|\bBun\s*\.\s*write\b'
  }
  perl = @{
    start = '\bsystem\b|\bexec\b|\bqx\b|`|\bopen\s*\(?[^;]*(?:\|\s*[''"]|[''"]\s*\||[''"]-\||\|-[''"])|\bfork\b|IPC::'
    follow = '\beval\s*(?:["''$]|q[qw]?\s*\W|\{)|\brequire\s+\$|\bdo\s+\$|\bdo\s*\(|&\$\w+|&\{|->\$\w+\s*\('
    connect = '\bLWP\b|HTTP::Tiny|IO::Socket|Net::\w+|\bsocket\s*\(|Mojo::UserAgent|\bSocket\b'
    write = '\bopen\s*\(?[^;]*[''"]\s*\+?(?:>|>>)|\bunlink\b|\brename\b|\bmkdir\b|\brmdir\b|\bsymlink\b|\blink\b|File::Copy|File::Path|\btruncate\b|\bchmod\b|\butime\b'
  }
  ruby = @{
    start = '\bsystem\b|\bexec\b|\bspawn\b|`|%x|\bIO\s*\.\s*popen\b|\bOpen3\b|\bKernel\b|\bPTY\b|\bfork\b|\bProcess\s*\.\s*spawn\b'
    follow = '\beval\b|\binstance_eval\b|\bclass_eval\b|\bmodule_eval\b|\binstance_exec\b|\b(?:public_)?send\s*\(?\s*[^:''"\s]|\b__send__\b|\bconst_get\b|\bmethod\s*\(|\bdefine_method\b|\bBinding\b|\bbinding\b'
    connect = 'Net::\w+|net/https?|open-uri|\bURI\s*\.\s*open\b|\bSocket\b|\bTCPSocket\b|\bUDPSocket\b|\bFaraday\b|\bHTTParty\b'
    write = '\bFile\s*\.\s*(?:write|open|new|delete|unlink|rename|symlink|link|truncate|chmod)\b|\bFileUtils\b|\bIO\s*\.\s*(?:write|binwrite)\b|\bDir\s*\.\s*(?:mkdir|rmdir|delete|unlink)\b'
  }
  awk = @{
    start = '\bsystem\s*\(|\|\s*getline\b|\|&|\bprint[f]?\b[^;}]*\|\s*["\w]'
    follow = '(?!)'
    connect = '/inet[46]?/'
    write = '\bprint[f]?\b[^;}|]*>'
  }
  php = @{
    start = '\b(?:exec|shell_exec|system|passthru|proc_open|popen|pcntl_exec)\s*\(|`'
    follow = '\beval\s*\(|\bassert\s*\(\s*[''"$]|\bcreate_function\b|\bcall_user_func(?:_array)?\s*\(\s*[^''"\s]|\$\w+\s*\(|\b(?:include|require)(?:_once)?\s*\(?\s*\$'
    connect = '\bcurl_\w+|\bfsockopen\b|\bpfsockopen\b|\bmail\s*\(|\bstream_socket_client\b|\bsocket_create\b|(?:file_get_contents|fopen|file|readfile|copy)\s*\(\s*[''"](?:https?|ftp)s?://'
    write = '\bfile_put_contents\b|\bfopen\s*\([^)]*[''"][waxc]|\bunlink\b|\brename\b|\bcopy\s*\(|\bmkdir\b|\brmdir\b|\bsymlink\b|\blink\s*\(|\btouch\s*\(|\bchmod\s*\('
  }
}
foreach ($script:lang0 in @($script:CodeMarks.Keys)) {
  $m0 = $script:CodeMarks[$script:lang0]
  foreach ($k0 in @($m0.Keys)) { $m0[$k0] = New-Regex $m0[$k0] }
}
# Code that builds or decodes a string: joins, formats, reversals and decoders.
$script:CodeDecodeRx = New-Regex ('\[\s*::\s*-1\s*\]|\breversed?\s*\(|\.reverse\s*\(|\bchr\s*\(|fromCharCode|fromCodePoint|fromhex|\bunhexlify\b|b(?:64|32|16|85)decode|base64_?decode|\bhex2bin\b|\bstr_rot13\b|\bgz(?:inflate|uncompress|decode)\b|' +
  '\bbase64\b|\batob\s*\(|Buffer\s*\.\s*from\s*\([^)]*,\s*[''"](?:base64|hex|base64url)|\bunescape\s*\(|decodeURI(?:Component)?\s*\(|\bcodecs\b|rot.?13|\bpack\s*\(|\bord\s*\(|\btr\s*[/{(]|\by\s*/|\bcrypt|\bzlib\b|\bgzip\b|\bbytes\s*\(\s*\[|\bbytearray\b|\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}|\\[0-7]{3}')
$script:CodeBuildRx2 = New-Regex ('[''"`\])]\s*(?:\+|\.(?!\w))|(?:\+|(?<!\w)\.)\s*[''"`\[]|\+=|<<\s*[''"\[]|\.join\s*\(|\bjoin\s*\(|\.concat\s*\(|\.format\s*\(|\bformat\s*\(|[''"]\s*%\s*[\w(''"]' +
  '|\b[fF][rRbB]?[''"][^''"]*\{|\$\{|#\{|\bsprintf\b|\bstr\s*\.\s*join|,\s*\*\s*[\w\[(]|\*\*\s*\w|\.(?:split|replace|translate|map)\s*\(|\binterpolat|\.\.\.\s*\[')
# A string literal in any of the languages: '...', "...", `...` (escapes kept).
$script:CodeLiteralRx = New-Regex '''((?:[^''\\]|\\[\s\S])*)''|"((?:[^"\\]|\\[\s\S])*)"|`((?:[^`\\]|\\[\s\S])*)`'
$script:CodeWordRx = New-Regex '[A-Za-z0-9_-]+'
# Program names that are not risky by themselves, and words a pattern only uses around one (gcloud ... create, .exe):
# a literal naming one does not count as a ship word.
$script:PlainPrograms = @('git', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'node', 'nodejs', 'python', 'py', 'perl', 'ruby', 'php', 'gh', 'mail', 'create', 'exe', 'cmd', 'ps1')
# Ship verbs of the rule table that only say where a deploy runs (npm run, gcloud app, yarn workspaces foreach).
$script:PlaceVerbs = @('run', 'run-script', 'rum', 'urn', 'up', 'app', 'functions', 'pages', 'webapp', 'workspaces', 'foreach', 'pr')
# A program a rule pattern names: \bvercel, \b(?:npm|pnpm), \bfly(?:ctl)?.
$script:PatternProgramRx = New-Regex '\\b(?:\(\?:)?([a-z][a-z0-9-]*(?:\([^)]*\)\??)?(?:\|[a-z][a-z0-9-]*)*)'

# The language an interpreter speaks, from its name.
function Get-CodeLang([string]$name) {
  if ($name -match '^(?:python|py)') { return 'python' }
  if ($name -in 'node', 'nodejs', 'deno', 'bun') { return 'node' }
  if ($name -in 'perl', 'ruby', 'php') { return $name }
  if ($name -match '^[gmn]?awk$') { return 'awk' }
  return ''
}

# The verdict for one piece of code in one language ('' scans with every language's markers), or $null to pass.
# Code that reads its own command-line arguments: what follows the code on the command line is then text it may run.
$script:CodeArgvRx = New-Regex '\bprocess\s*\.\s*argv\b|\bsys\s*\.\s*argv\b|\bARGV\b|\$argv\b|\bBun\s*\.\s*argv\b|\bDeno\s*\.\s*args\b'

# $hasArgs says arguments follow the code on the command line (node -e "..." "git push"): code that starts a program
# and reads them could run them.
function Test-CodeScan([string]$code, [string]$lang, $rules, $ctx, [bool]$hasArgs = $false) {
  $marks = if ($script:CodeMarks.ContainsKey($lang)) { @($script:CodeMarks[$lang]) } else { @($script:CodeMarks.Values) }
  $has = @{ start = $false; follow = $false; connect = $false; write = $false }
  foreach ($m in $marks) { foreach ($k in @('start', 'follow', 'connect', 'write')) { if (-not $has[$k] -and $m[$k].IsMatch($code)) { $has[$k] = $true } } }
  if ($has.connect) { return (New-Verdict 'ask' 'send' $rules.Code.connectSay) }
  if (-not ($has.start -or $has.follow -or $has.write)) { return $null }
  $lits = Get-CodeLiterals $code
  $decodes = $script:CodeDecodeRx.IsMatch($code)
  if ($has.start -or $has.follow) {
    if ($decodes -or $script:CodeBuildRx2.IsMatch($code) -or (Test-ShipLiterals $lits $rules) -or ($hasArgs -and $script:CodeArgvRx.IsMatch($code))) {
      return (New-UnsureVerdict $rules $ctx $rules.Code.unreadSay)
    }
  }
  if ($has.write -and ($decodes -or (Test-ProtectedLiterals $lits $rules $ctx))) { return (New-Verdict 'ask' 'protected' $rules.Protected.say) }
  return $null
}

# The string literals of the code, with the escapes of a quote or a backslash taken off.
function Get-CodeLiterals([string]$code) {
  $out = New-Object System.Collections.ArrayList
  foreach ($m in $script:CodeLiteralRx.Matches($code)) {
    $g = if ($m.Groups[1].Success) { $m.Groups[1] } elseif ($m.Groups[2].Success) { $m.Groups[2] } else { $m.Groups[3] }
    [void]$out.Add(($g.Value -replace '\\([\\''"`])', '$1'))
  }
  return , @($out)
}

# Whether a literal holds a ship, send or spend word: a word of code.shipWords, or text a send or spend pattern of
# the rule table matches.
function Test-ShipLiterals($lits, $rules) {
  foreach ($s in $lits) {
    foreach ($w in $script:CodeWordRx.Matches($s)) { if ((Get-ShipWords $rules).ContainsKey($w.Value.ToLowerInvariant())) { return $true } }
    if ($rules.CommandsAny -and $rules.CommandsAny.IsMatch($s)) { return $true }
  }
  return $false
}

# Whether a literal names a protected item: a path that is one, or a name or last parts that could be one where the
# code runs (see Test-UnplacedProtected).
function Test-ProtectedLiterals($lits, $rules, $ctx) {
  $w = @{ reach = 'yes' }
  foreach ($s in $lits) {
    $p = $s.Trim()
    if (-not $p -or $p.Length -gt 400 -or $p.IndexOfAny([char[]]"`r`n") -ge 0) { continue }
    if (Test-UnplacedProtected $w $p $rules $ctx) { return $true }
    if ($ctx.Cwd -and $p -match '^(?:[A-Za-z]:|[\\/]|~)') { $full = Resolve-PathFrom $ctx.Cwd $p; if ($full -and (Get-ProtectedSay $full $rules $ctx)) { return $true } }
  }
  return $false
}

# The rule table's ship, send and spend words, read once: push and --prod, the ship verbs that name an action
# (deploy, publish, promote, land), the connector verbs (send, post, buy, pay), the packages, and every program a ship,
# send or spend pattern names (vercel, netlify, wrangler, stripe, terraform), but for plain programs such as git or npm.
function Get-ShipWords($rules) {
  if ($rules['ShipWords']) { return $rules['ShipWords'] }
  $words = @{ 'push' = $true; '--prod' = $true; 'production' = $true }
  foreach ($v in $rules.Ship.verbs) { if ($script:PlaceVerbs -notcontains $v) { $words[$v.ToLowerInvariant()] = $true } }
  foreach ($k in $rules.Ship.packages.Keys) { $words[$k.ToLowerInvariant()] = $true; $words[([string]$rules.Ship.packages[$k]).ToLowerInvariant()] = $true }
  foreach ($k in $rules.Connectors.verbs.Keys) { $words[$k.ToLowerInvariant()] = $true }
  foreach ($k in $rules.Connectors.spendServers) { $words[$k.ToLowerInvariant()] = $true }
  $texts = @(foreach ($s in $rules.Ship.commands) { $s.regex.ToString() }) + @(foreach ($g in $rules.Commands) { foreach ($rx in $g.regex) { $rx.ToString() } })
  foreach ($t in $texts) { foreach ($m in $script:PatternProgramRx.Matches($t)) { Add-PatternPrograms $words $m.Groups[1].Value } }
  $rules['ShipWords'] = $words
  return $words
}

# The program names in one pattern group: fly(?:ctl)? gives fly and flyctl, npm|pnpm gives both.
function Add-PatternPrograms($words, [string]$group) {
  foreach ($alt in $group.Split('|')) {
    $m = [regex]::Match($alt, '^([a-z0-9-]+)(?:\((?:\?:)?([a-z0-9-]+)\)\??)?$')
    if (-not $m.Success) { continue }
    $names = @($m.Groups[1].Value)
    if ($m.Groups[2].Success) { $names += $m.Groups[1].Value + $m.Groups[2].Value }
    foreach ($n in $names) { if ($n.Length -ge 2 -and $script:PlainPrograms -notcontains $n) { $words[$n] = $true } }
  }
}
