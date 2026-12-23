// hooks/hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ のガードが node と同じ判定を返すことを確かめる。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の1〜3を参照。

import { afterAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)
const project = fs.mkdtempSync(path.join(os.tmpdir(), "codiel-runtime-"))
afterAll(() => fs.rmSync(project, { recursive: true, force: true }))

type Hook = { type: string; command: string; onFailure?: string }
const hooksJson = JSON.parse(
  fs.readFileSync(path.join(pluginRoot, "hooks", "hooks.json"), "utf8")
) as { hooks: Record<string, { matcher?: string; hooks: Hook[] }[]> }

/** イベントと matcher から hooks.json の1行を取り、Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換える */
function line(event: string, matcher?: string): string {
  const group = hooksJson.hooks[event].find((g) => g.matcher === matcher)
  if (!group) throw new Error(`${event} ${matcher} が hooks.json に無い`)
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
  return group.hooks[0].command.replaceAll("${CLAUDE_PLUGIN_ROOT}", pluginRoot)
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
  const env: NodeJS.ProcessEnv = { ...process.env }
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
  const decision =
    r.stdout.trim() === ""
      ? null
      : (
          JSON.parse(r.stdout) as {
            hookSpecificOutput?: { permissionDecision?: string }
          }
        ).hookSpecificOutput?.permissionDecision
  return { code: r.status, decision, stdout: r.stdout, stderr: r.stderr }
}

const cases = shells.flatMap((shell) =>
  runtimes.map((runtime) => ({
    shell,
    runtime,
    label: `${shell.name} ${runtime}`
  }))
)

describe("hooks.json の1行で、選んだ実行環境のガードが動く", () => {
  test.each(cases)("$label: guard-bash は git push --force を止める", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line("PreToolUse", "Bash"), runtime, {
      cwd: project,
      tool_name: "Bash",
      tool_input: { command: "git push --force origin feature" }
    })
    expect(r.decision, r.stderr).toBe("deny")
    expect(r.code).toBe(0)
  }, 40_000)

  test.each(cases)("$label: guard-write は state.json への書き込みを止める", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line("PreToolUse", "Edit|Write"), runtime, {
      cwd: project,
      tool_name: "Write",
      tool_input: {
        file_path: path.join(project, ".codiel/runs/demo/state.json"),
        content: "{}"
      }
    })
    expect(r.decision, r.stderr).toBe("deny")
    expect(r.code).toBe(0)
  }, 40_000)

  test.each(
    cases
  )("$label: allow-run-write は run が無ければ何も出さずに終わる", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line("PermissionRequest", "Edit|Write"), runtime, {
      cwd: project,
      tool_name: "Write",
      tool_input: { file_path: path.join(project, "a.md"), content: "" }
    })
    expect(r.stdout, r.stderr).toBe("")
    expect(r.code).toBe(0)
  }, 40_000)

  test.each(cases)("$label: stop-guard は run が無ければ何も出さずに終わる", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line("Stop"), runtime, {
      cwd: project,
      hook_event_name: "Stop"
    })
    expect(r.stdout, r.stderr).toBe("")
    expect(r.code).toBe(0)
  }, 40_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const r = run(shell, line("PreToolUse", "Bash"), undefined, {
      cwd: project,
      tool_name: "Bash",
      tool_input: { command: "git push --force origin feature" }
    })
    expect(r.decision, r.stderr).toBe("deny")
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = run(shell, line("PreToolUse", "Bash"), "python", {
      cwd: project,
      tool_name: "Bash",
      tool_input: { command: "git status" }
    })
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)

  test("guard-bash と guard-write は、起動に失敗したら止める(onFailure: block)", () => {
    for (const matcher of ["Bash", "Edit|Write"]) {
      const group = hooksJson.hooks.PreToolUse.find(
        (g) => g.matcher === matcher
      )
      expect(group?.hooks[0].onFailure).toBe("block")
    }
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
