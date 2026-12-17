# PowerShell launcher. Keep it ASCII only and Windows PowerShell 5.1 compatible.
# usage: <plugin>-run <path under ../scripts> [args...]
$global:LASTEXITCODE = 1
$s = Join-Path (Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts') $args[0]
$rest = @()
foreach ($a in ($args | Select-Object -Skip 1)) {
  # a,b (comma syntax) arrives as an array; sh passes the single string "a,b".
  if ($a -is [array]) { $a = ($a -join ',') }
  $rest += $a
}
$rt = $env:AMATSUKA_JS_RUNTIME
if (-not $rt) { $rt = 'node' }
$nul = '/dev/null'
if ($env:OS) { $nul = 'NUL' }
if ($rt -ceq 'node') { $pre = @() }
elseif ($rt -ceq 'bun') { $pre = @("--config=$nul", '--no-env-file') }
elseif ($rt -ceq 'deno') { $pre = @('run', '-A', '--no-config') }
else {
  [Console]::Error.WriteLine("AMATSUKA_JS_RUNTIME must be node, bun or deno (got: $rt). Set one of them, or unset it to use node.")
  exit 1
}
# Windows: accept only .exe. A .cmd or .bat shim would let cmd.exe reinterpret the arguments.
$exe = Get-Command $rt -CommandType Application -All -ErrorAction Ignore | Where-Object { !$env:OS -or $_.Extension -eq '.exe' } | Select-Object -First 1
if (-not $exe) {
  [Console]::Error.WriteLine("$rt not found in PATH as an .exe (AMATSUKA_JS_RUNTIME=$rt). Add $rt to the PATH of the process that starts the agent, or unset AMATSUKA_JS_RUNTIME to use node.")
  exit 1
}
# Forward pipeline input to the child; otherwise the child inherits the process stdin.
if ($MyInvocation.ExpectingInput) { $input | & $exe.Source @pre $s @rest } else { & $exe.Source @pre $s @rest }
exit $global:LASTEXITCODE
