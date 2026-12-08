# Tells an Aidinal orb what its Claude Code is doing: working, done, or waiting on Brady.
# Claude Code runs this from its own hooks. It does nothing outside Aidinal.
param([string]$State = 'idle')
if ($env:AIDINAL_ORB_STATE) {
  try { [IO.File]::WriteAllText($env:AIDINAL_ORB_STATE, "$State $([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())") } catch { }
}
exit 0
