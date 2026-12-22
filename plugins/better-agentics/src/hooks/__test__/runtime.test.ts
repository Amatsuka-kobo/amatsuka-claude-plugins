// hooks/hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ の hook が node と同じ出力を返すことを確かめる。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の1〜3を参照。

import { afterAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ENABLED, environment, PLUGIN_ROOT } from "./helpers/hook"

const project = fs.mkdtempSync(path.join(os.tmpdir(), "better-agentics-rt-"))
afterAll(() => fs.rmSync(project, { recursive: true, force: true }))

const hooksJson = JSON.parse(
  fs.readFileSync(path.join(PLUGIN_ROOT, "hooks", "hooks.json"), "utf8")
) as { hooks: Record<string, { hooks: { command: string }[] }[]> }

/** イベントから hooks.json の1行を取り、Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換える */
function line(event: string): string {
  return hooksJson.hooks[event][0].hooks[0].command.replaceAll(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
    "${CLAUDE_PLUGIN_ROOT}",
    PLUGIN_ROOT
  )
}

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

function run(
  shell: (typeof shells)[number],
  command: string,
  runtime: string | undefined,
  input: unknown
) {
  const env = environment(ENABLED)
  if (runtime === undefined) delete env.AMATSUKA_JS_RUNTIME
  else env.AMATSUKA_JS_RUNTIME = runtime
  const [file, args] = shell.argv(command)
  const r = spawnSync(file, [...args], {
    cwd: project,
    env,
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: 30_000
  })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr }
}

const cases = shells.flatMap((shell) =>
  runtimes.map((runtime) => ({
    shell,
    runtime,
    label: `${shell.name} ${runtime}`
  }))
)

describe("hooks.json の1行で、選んだ実行環境の hook が動く", () => {
  test.each(cases)("$label: SessionStart は使用指示を注入する", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line("SessionStart"), runtime, { cwd: project })
    expect(r.code, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toContain(
      "better-agentics:orchestration"
    )
  }, 40_000)

  test.each(
    cases
  )("$label: SubagentStart は定義の無いエージェントには何も出さない", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line("SubagentStart"), runtime, {
      cwd: project,
      agent_type: "general-purpose"
    })
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout).toBe("")
  }, 40_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const r = run(shell, line("SessionStart"), undefined, { cwd: project })
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout).toContain("better-agentics:orchestration")
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = run(shell, line("SessionStart"), "python", { cwd: project })
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)

  // bun test に test.runIf は無いので skipIf で書く
  test.skipIf(process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES !== "1")(
    "CI では node・bun・deno と sh・pwsh が揃っている",
    () => {
      expect(runtimes).toEqual(["node", "bun", "deno"])
      expect(shells.map((s) => s.name)).toEqual(["sh", "pwsh"])
    }
  )
})
