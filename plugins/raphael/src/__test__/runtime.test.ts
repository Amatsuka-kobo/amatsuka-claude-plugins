// hooks/hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ の hook が node と同じ結果を返すことを確かめる。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の1〜3を参照。

import { afterAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { writeAntibodyCreate } from "../lib/antibody-store.js"
import { readInfections } from "../lib/infection-store.js"

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
)
const roots: string[] = []
afterAll(() => {
  for (const d of roots) fs.rmSync(d, { recursive: true, force: true })
})
function makeProject(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "raphael-runtime-"))
  roots.push(d)
  return d
}

type Hook = { type: string; command: string; onFailure?: string }
const hooksJson = JSON.parse(
  fs.readFileSync(path.join(pluginRoot, "hooks", "hooks.json"), "utf8")
) as { hooks: Record<string, { matcher?: string; hooks: Hook[] }[]> }

/** イベントから hooks.json の1行を取り、Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換える */
function line(event: string): string {
  return hooksJson.hooks[event][0].hooks[0].command.replaceAll(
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
  project: string,
  input: Record<string, unknown>
) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CLAUDE_PROJECT_DIR: project
  }
  if (runtime === undefined) delete env.AMATSUKA_JS_RUNTIME
  else env.AMATSUKA_JS_RUNTIME = runtime
  const [file, args] = shell.argv(command)
  return spawnSync(file, [...args], {
    cwd: project,
    env,
    input: JSON.stringify({ cwd: project, session_id: "s1", ...input }),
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

const failure = (command: string) => ({
  hook_event_name: "PostToolUseFailure",
  tool_name: "Bash",
  tool_use_id: `id-${command}`,
  tool_input: { command },
  tool_response: { exit_code: 2 }
})

describe("hooks.json の1行で、選んだ実行環境の hook が動く", () => {
  test.each(cases)("$label: inoculate は一致した抗体の本文を注入する", ({
    shell,
    runtime
  }) => {
    const project = makeProject()
    writeAntibodyCreate(project, {
      id: "ab-2026-0724-001",
      created: "2026-07-24",
      source: "manual",
      trigger: { event: "PreToolUse", tool: "Bash", pattern: "pnpm test" },
      status: "active",
      expires: "2099-08-23",
      body: "Run the focused test first."
    })
    const r = run(shell, line("PreToolUse"), runtime, project, {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "pnpm test -- --run" }
    })
    expect(r.status, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toBe(
      "[raphael:ab-2026-0724-001]\nRun the focused test first."
    )
  }, 40_000)

  test.each(
    cases
  )("$label: detect-infection は失敗した Bash を infection に記録する", ({
    shell,
    runtime
  }) => {
    const project = makeProject()
    const r = run(
      shell,
      line("PostToolUseFailure"),
      runtime,
      project,
      failure("pnpm run build")
    )
    expect(r.status, r.stderr).toBe(0)
    expect(readInfections(project, "s1")).toHaveLength(1)
  }, 40_000)

  test.each(
    cases
  )("$label: check-distill-needed は3種類の失敗が溜まると block する", ({
    shell,
    runtime
  }) => {
    const project = makeProject()
    for (const command of ["pnpm run a", "pnpm run b", "pnpm run c"]) {
      const r = run(
        shell,
        line("PostToolUseFailure"),
        runtime,
        project,
        failure(command)
      )
      expect(r.status, r.stderr).toBe(0)
    }
    const r = run(shell, line("Stop"), runtime, project, {
      hook_event_name: "Stop"
    })
    expect(r.status, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout).decision).toBe("block")
  }, 60_000)

  test.each(
    cases.filter((c) => c.shell.name === "sh")
  )("$label: シンボリックリンク経由の plugin root でも check-distill-needed が block する", ({
    shell,
    runtime
  }) => {
    const project = makeProject()
    const link = path.join(project, "plugin-link")
    fs.symlinkSync(pluginRoot, link)
    const viaLink = (event: string) => line(event).replaceAll(pluginRoot, link)
    for (const command of ["pnpm run a", "pnpm run b", "pnpm run c"]) {
      const r = run(
        shell,
        viaLink("PostToolUseFailure"),
        runtime,
        project,
        failure(command)
      )
      expect(r.status, r.stderr).toBe(0)
    }
    const r = run(shell, viaLink("Stop"), runtime, project, {
      hook_event_name: "Stop"
    })
    expect(r.status, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout).decision).toBe("block")
  }, 60_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const project = makeProject()
    const r = run(
      shell,
      line("PostToolUseFailure"),
      undefined,
      project,
      failure("pnpm run build")
    )
    expect(r.status, r.stderr).toBe(0)
    expect(readInfections(project, "s1")).toHaveLength(1)
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = run(shell, line("PreToolUse"), "python", makeProject(), {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "git status" }
    })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)

  test("inoculate だけ、起動に失敗しても止めない(onFailure: continue)。ほかの hook は指定しない", () => {
    expect(hooksJson.hooks.PreToolUse[0].hooks[0].onFailure).toBe("continue")
    for (const [event, groups] of Object.entries(hooksJson.hooks)) {
      if (event === "PreToolUse") continue
      for (const g of groups) {
        for (const h of g.hooks) expect(h.onFailure).toBeUndefined()
      }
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
