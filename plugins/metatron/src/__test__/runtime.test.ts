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
// 設定ファイルを置いて文書のルートをここに固定し、祖先や git の状態に結果を依存させない
const project = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "metatron-runtime-"))
)
fs.writeFileSync(path.join(project, "metatron.config.json"), '{"version":1}')
fs.writeFileSync(
  path.join(project, "ARCHITECTURE.md"),
  "# ARCHITECTURE\n\n## システム概要\n\nRUNTIME-BODY\n"
)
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
  // データ領域があると、同じセッションへの2回目の注入を飛ばすので外す
  delete env.CLAUDE_PLUGIN_DATA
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

const sessionStart = { cwd: project, hook_event_name: "SessionStart" }
const editArchitecture = {
  cwd: project,
  tool_name: "Edit",
  tool_input: { file_path: path.join(project, "ARCHITECTURE.md") }
}

describe("hooks.json の1行で、選んだ実行環境の hook が node と同じ結果を返す", () => {
  // 比べる基準は、sh から node で起動した結果
  const sh = shells.find((s) => s.name === "sh")
  const expectedInject =
    sh && run(sh, line("SessionStart"), "node", sessionStart)
  const expectedGuard =
    sh &&
    run(
      sh,
      line("PreToolUse", "Edit|Write|NotebookEdit"),
      "node",
      editArchitecture
    )

  test("node の結果が、注入と拒否になっている", () => {
    expect(expectedInject?.stdout, expectedInject?.stderr).toContain(
      "RUNTIME-BODY"
    )
    expect(
      JSON.parse(expectedGuard?.stdout ?? "null")?.hookSpecificOutput
        ?.permissionDecision,
      expectedGuard?.stderr
    ).toBe("deny")
  })

  test.each(cases)("$label: SessionStart は ARCHITECTURE の本文を注入する", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line("SessionStart"), runtime, sessionStart)
    expect(r.stdout, r.stderr).toBe<unknown>(expectedInject?.stdout)
    expect(r.code).toBe(0)
  }, 40_000)

  test.each(cases)("$label: guard-docs は ARCHITECTURE の直接編集を拒否する", ({
    shell,
    runtime
  }) => {
    const r = run(
      shell,
      line("PreToolUse", "Edit|Write|NotebookEdit"),
      runtime,
      editArchitecture
    )
    expect(r.stdout, r.stderr).toBe<unknown>(expectedGuard?.stdout)
    expect(r.code).toBe(0)
  }, 40_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const r = run(shell, line("SessionStart"), undefined, sessionStart)
    expect(r.stdout, r.stderr).toBe<unknown>(expectedInject?.stdout)
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = run(shell, line("SessionStart"), "python", sessionStart)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)

  test("guard-docs と inject-folder-context は、起動に失敗してもツールを止めない(onFailure: continue)", () => {
    for (const matcher of [
      "Edit|Write|NotebookEdit",
      "Read|Write|Edit|NotebookEdit|Bash"
    ]) {
      const group = hooksJson.hooks.PreToolUse.find(
        (g) => g.matcher === matcher
      )
      expect(group?.hooks[0].onFailure, matcher).toBe("continue")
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
