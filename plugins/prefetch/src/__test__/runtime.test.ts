// hooks/hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ の hook が node と同じ結果を返すことを確かめる。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の1〜3を参照。

import { afterAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
)
const withManifest = fs.mkdtempSync(path.join(os.tmpdir(), "prefetch-rt-"))
const empty = fs.mkdtempSync(path.join(os.tmpdir(), "prefetch-rt-"))
afterAll(() => {
  fs.rmSync(withManifest, { recursive: true, force: true })
  fs.rmSync(empty, { recursive: true, force: true })
})
fs.mkdirSync(path.join(withManifest, ".prefetch"))
fs.writeFileSync(
  path.join(withManifest, ".prefetch", "manifest.md"),
  "| fr-1 | 予測 | 条件 | running | .prefetch/fr-1/result.md |\n"
)

const hooksJson = JSON.parse(
  fs.readFileSync(path.join(pluginRoot, "hooks", "hooks.json"), "utf8")
) as { hooks: { UserPromptSubmit: { hooks: { command: string }[] }[] } }
// Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換える
const line = hooksJson.hooks.UserPromptSubmit[0].hooks[0].command.replaceAll(
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
  "${CLAUDE_PLUGIN_ROOT}",
  pluginRoot
)

/** 実際に起動でき、終了コード0を返すかで、その実行ファイルが使えるかを決める(壊れたシムを除く) */
function hasCommand(name: string, args: string[]): boolean {
  const r = spawnSync(name, args, { stdio: "ignore" })
  return r.error === undefined && r.status === 0
}

const runtimes = ["node", "bun", "deno"].filter((r) =>
  hasCommand(r, ["--version"])
)
const shells = [
  { name: "sh", argv: (c: string) => ["sh", ["-c", c]] as const },
  {
    name: "pwsh",
    argv: (c: string) => ["pwsh", ["-NoProfile", "-Command", c]] as const
  }
].filter((s) =>
  hasCommand(
    s.name,
    s.name === "sh" ? ["-c", "exit 0"] : ["-NoProfile", "-Command", "exit 0"]
  )
)

// bun test に test.runIf は無いので skipIf で書く。CI では環境変数で全組み合わせを必須にする
test.skipIf(process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES !== "1")(
  "CI では node・bun・deno と、sh・pwsh が揃っている",
  () => {
    expect(runtimes).toEqual(["node", "bun", "deno"])
    expect(shells.map((s) => s.name)).toEqual(["sh", "pwsh"])
  }
)

function run(
  shell: (typeof shells)[number],
  runtime: string | undefined,
  cwd: string
) {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.CLAUDE_PROJECT_DIR
  if (runtime === undefined) delete env.AMATSUKA_JS_RUNTIME
  else env.AMATSUKA_JS_RUNTIME = runtime
  const [file, args] = shell.argv(line)
  return spawnSync(file, [...args], {
    cwd,
    env,
    input: JSON.stringify({ cwd }),
    encoding: "utf8",
    timeout: 30_000
  })
}

const cases = shells.flatMap((shell) =>
  runtimes.map((runtime) => ({
    shell,
    runtime,
    label: `${shell.name} ${runtime}`
  }))
)

describe("hooks.json の1行で、選んだ実行環境の hook が動く", () => {
  test.each(
    cases
  )("$label: 未回収の manifest があれば additionalContext を出す", ({
    shell,
    runtime
  }) => {
    const r = run(shell, runtime, withManifest)
    expect(r.status, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toContain(
      "未回収の prefetch 成果"
    )
  }, 40_000)

  test.each(cases)("$label: manifest が無ければ何も出さない", ({
    shell,
    runtime
  }) => {
    const r = run(shell, runtime, empty)
    expect(r.stdout, r.stderr).toBe("")
    expect(r.status).toBe(0)
  }, 40_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const r = run(shell, undefined, withManifest)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain("additionalContext")
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = run(shell, "python", withManifest)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)
})
