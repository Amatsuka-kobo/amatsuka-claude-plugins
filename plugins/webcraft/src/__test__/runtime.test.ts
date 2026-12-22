// hooks.json と grok-hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/inject.mjs が node と同じ出力を返すことを確かめる。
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), "webcraft-runtime-"))
afterAll(() => fs.rmSync(data, { recursive: true, force: true }))

type Hook = { type: string; command: string; onFailure?: string }
type HooksFile = { hooks: Record<string, { hooks: Hook[] }[]> }
const readHooks = (name: string) =>
  JSON.parse(
    fs.readFileSync(path.join(pluginRoot, "hooks", name), "utf8")
  ) as HooksFile
const hooksJson = readHooks("hooks.json")
const grokHooks = readHooks("grok-hooks.json")

/** Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換える */
function line(file: HooksFile, event: string): string {
  return file.hooks[event][0].hooks[0].command.replaceAll(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
    "${CLAUDE_PLUGIN_ROOT}",
    pluginRoot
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
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PLUGIN_DATA: data }
  if (runtime === undefined) delete env.AMATSUKA_JS_RUNTIME
  else env.AMATSUKA_JS_RUNTIME = runtime
  const [file, args] = shell.argv(command)
  const r = spawnSync(file, [...args], {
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

describe("hook の1行で、選んだ実行環境の inject.mjs が動く", () => {
  // 実行環境と shell によらず、案内文が同じになる
  const outputs = new Map<string, string>()

  test.each(cases)("$label: SessionStart で案内文を注入する", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line(hooksJson, "SessionStart"), runtime, {
      hook_event_name: "SessionStart"
    })
    expect(r.code, r.stderr).toBe(0)
    const context = JSON.parse(r.stdout).hookSpecificOutput.additionalContext
    expect(context).toContain("webcraft:frontend")
    outputs.set(`${shell.name} ${runtime}`, r.stdout)
  }, 40_000)

  test.each(cases)("$label: SubagentStart でも同じ案内文を注入する", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line(hooksJson, "SubagentStart"), runtime, {
      hook_event_name: "SubagentStart"
    })
    expect(r.code, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout).hookSpecificOutput.hookEventName).toBe(
      "SubagentStart"
    )
  }, 40_000)

  test.each(cases)("$label: PreToolUse は最初の1回だけ注入する", ({
    shell,
    runtime
  }) => {
    const input = {
      hook_event_name: "PreToolUse",
      session_id: `s-${shell.name}-${runtime}`
    }
    const command = line(grokHooks, "PreToolUse")
    const first = run(shell, command, runtime, input)
    expect(first.code, first.stderr).toBe(0)
    expect(first.stdout).toContain("webcraft:frontend")
    const second = run(shell, command, runtime, input)
    expect(second.code, second.stderr).toBe(0)
    expect(second.stdout).toBe("")
  }, 40_000)

  test("SessionStart の出力は、実行環境と shell によらず一致する", () => {
    expect(new Set(outputs.values()).size).toBeLessThanOrEqual(1)
  })

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const r = run(shell, line(hooksJson, "SessionStart"), undefined, {
      hook_event_name: "SessionStart"
    })
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout).toContain("webcraft:frontend")
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = run(shell, line(hooksJson, "SessionStart"), "python", {
      hook_event_name: "SessionStart"
    })
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)

  // 案内の注入でありガードではない。全ツールに当たるので、起動に失敗しても止めない
  test("grok-hooks.json の PreToolUse は、起動に失敗しても止めない(onFailure: continue)", () => {
    expect(grokHooks.hooks.PreToolUse[0].hooks[0].onFailure).toBe("continue")
  })

  // bun test に test.runIf は無いので skipIf で書く
  test.skipIf(process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES !== "1")(
    "CI では node・bun・deno と sh・pwsh が揃っている",
    () => {
      expect(runtimes).toEqual(["node", "bun", "deno"])
      expect(shells.map((s) => s.name)).toEqual(["sh", "pwsh"])
    }
  )
})
