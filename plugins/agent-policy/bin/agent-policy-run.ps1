# PowerShell launcher. Keep it ASCII only and Windows PowerShell 5.1 compatible.
# usage: <plugin>-run <path under ../scripts> [args...]
$global:LASTEXITCODE = 1
if ($args.Count -lt 1) {
  [Console]::Error.WriteLine('usage: <plugin>-run <script under scripts/> [args...]')
  exit 1
}
$s = Join-Path (Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts') $args[0]
$rest = @()
for ($i = 1; $i -lt $args.Count; $i++) {
  $a = $args[$i]
  # a,b (comma syntax) arrives as an array; sh passes the single string "a,b".
  if ($a -is [array]) { $a = ($a -join ',') }
  $rest += $a
}
$rt = $env:AMATSUKA_JS_RUNTIME
if (-not $rt) { $rt = 'node' }
# Windows PowerShell 5.1 is the Desktop edition; PowerShell 7 sets $IsWindows.
$win = ($PSVersionTable.PSEdition -eq 'Desktop') -or $IsWindows
$nul = '/dev/null'
if ($win) { $nul = 'NUL' }
# Compare ordinally. -ceq follows culture rules and ignores characters such as a soft hyphen.
if (-not ($rt -cmatch '^(node|bun|deno)\z')) {
  [Console]::Error.WriteLine("AMATSUKA_JS_RUNTIME must be node, bun or deno (got: $rt). Set one of them, or unset it to use node.")
  exit 1
}
$pre = @()
if ($rt -ceq 'bun') { $pre = @("--config=$nul", '--no-env-file') }
if ($rt -ceq 'deno') { $pre = @('run', '-A', '--no-config') }
# Windows: accept only .exe. A .cmd or .bat shim would let cmd.exe reinterpret the arguments.
$exe = Get-Command $rt -CommandType Application -All -ErrorAction Ignore | Where-Object { -not $win -or $_.Extension -eq '.exe' } | Select-Object -First 1
if (-not $exe) {
  [Console]::Error.WriteLine("$rt not found in PATH as an .exe (AMATSUKA_JS_RUNTIME=$rt). Add $rt to the PATH of the process that starts the agent, or unset AMATSUKA_JS_RUNTIME to use node.")
  exit 1
}
# Forward pipeline input to the child as UTF-8; otherwise the child inherits the process stdin.
# Windows PowerShell 5.1 reads the global $OutputEncoding (ASCII by default) when piping to a program,
# so set the global value only while the child runs and restore it for the caller's session.
if ($MyInvocation.ExpectingInput) {
  $saved = $global:OutputEncoding
  $global:OutputEncoding = New-Object System.Text.UTF8Encoding $false
  try { $input | & $exe.Source @pre $s @rest } finally { $global:OutputEncoding = $saved }
} else {
  & $exe.Source @pre $s @rest
}
exit $global:LASTEXITCODE
