// hooks.json の command に書く1行を作る。sh は前半で bin/<plugin>-run を exec し、
// PowerShell は前半をブロックコメントとして飛ばして後半で実行環境を選ぶ。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の3を参照。

const SAFE_ARG = /^[A-Za-z0-9._:=-]+$/

export function hookCommand(
  plugin: string,
  script: string,
  args: readonly string[] = []
): string {
  for (const v of [plugin, script, ...args]) {
    if (!SAFE_ARG.test(v)) {
      throw new Error(`hook の1行に使えない文字を含む: ${v}`)
    }
  }
  // PowerShell は - で始まり . か : を含む引数と単独の -- を分けるか捨て、sh と届く引数が変わる
  for (const v of args) {
    if (v === "--" || (v.startsWith("-") && /[.:]/.test(v))) {
      throw new Error(
        `hook の1行に PowerShell が分ける形の引数は使えない: ${v}`
      )
    }
  }
  const tail = args.length > 0 ? ` ${args.join(" ")}` : ""
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
  const root = "${CLAUDE_PLUGIN_ROOT}"
  return [
    `echo \`# <#\` >/dev/null; exec sh "${root}/bin/${plugin}-run" ${script}${tail} #> | Out-Null`,
    "$global:LASTEXITCODE = 1",
    "$r = $env:AMATSUKA_JS_RUNTIME",
    "if (!$r) { $r = 'node' }",
    "$w = ($PSVersionTable.PSEdition -eq 'Desktop') -or $IsWindows",
    "$n = '/dev/null'",
    "if ($w) { $n = 'NUL' }",
    "if (-not ($r -cmatch '^(node|bun|deno)\\z')) { [Console]::Error.WriteLine(\"AMATSUKA_JS_RUNTIME must be node, bun or deno (got: $r). Set one of them, or unset it to use node.\"); exit 1 }",
    "$p = @()",
    "if ($r -ceq 'bun') { $p = \"--config=$n\", '--no-env-file' }",
    "if ($r -ceq 'deno') { $p = 'run', '-A', '--no-config' }",
    "$e = Get-Command $r -CommandType Application -All -ErrorAction Ignore | Where-Object { !$w -or $_.Extension -eq '.exe' } | Select-Object -First 1",
    'if (!$e) { [Console]::Error.WriteLine("$r not found in PATH as an .exe (AMATSUKA_JS_RUNTIME=$r). Add $r to the PATH of the process that starts the agent, or unset AMATSUKA_JS_RUNTIME to use node."); exit 1 }',
    `& $e.Source @p "${root}/scripts/${script}"${tail}`,
    "exit $global:LASTEXITCODE"
  ].join("; ")
}

/** hooks.json の command から、プラグイン名・スクリプト名・引数を取り出す。形が違えば null */
export function parseHookCommand(
  command: string
): { plugin: string; script: string; args: string[] } | null {
  const m = command.match(
    /^echo `# <#` >\/dev\/null; exec sh "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/([A-Za-z0-9._-]+)-run" (\S+)((?: [^ #]+)*) #> /
  )
  if (!m) return null
  const rest = m[3].trim()
  return { plugin: m[1], script: m[2], args: rest ? rest.split(" ") : [] }
}
