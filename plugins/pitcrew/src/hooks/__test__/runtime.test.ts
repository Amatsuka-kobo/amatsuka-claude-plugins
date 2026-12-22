// hooks/hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ の hook が node と同じ結果を返すことを確かめる。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の1〜3を参照。

import { afterAll, describe, expect, test } from "bun:test"
import { type ChildProcess, spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)
const tmpDirs: string[] = []
const children: ChildProcess[] = []
afterAll(() => {
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM")
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true })
})

function mkProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pitcrew-runtime-"))
  tmpDirs.push(dir)
  return dir
}

type Hook = { type: string; command: string; onFailure?: string }
const hooksJson = JSON.parse(
  fs.readFileSync(path.join(pluginRoot, "hooks", "hooks.json"), "utf8")
) as { hooks: Record<string, { matcher?: string; hooks: Hook[] }[]> }

function hook(event: string, matcher?: string): Hook {
  const group = hooksJson.hooks[event].find((g) => g.matcher === matcher)
  if (!group) throw new Error(`${event} ${matcher} が hooks.json に無い`)
  return group.hooks[0]
}

/** Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換えた1行 */
function line(event: string, matcher?: string): string {
  return hook(event, matcher).command.replaceAll(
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
type Shell = (typeof shells)[number]

function runEnv(runtime: string | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (runtime === undefined) delete env.AMATSUKA_JS_RUNTIME
  else env.AMATSUKA_JS_RUNTIME = runtime
  return env
}

function run(
  shell: Shell,
  command: string,
  runtime: string | undefined,
  cwd: string,
  input: unknown
) {
  const [file, args] = shell.argv(command)
  return spawnSync(file, [...args], {
    cwd,
    env: { ...runEnv(runtime), CLAUDE_PROJECT_DIR: cwd },
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: 30_000
  })
}

function writeComment(dir: string, name: string, content: string): void {
  const commentsDir = path.join(dir, ".pitcrew", "comments")
  fs.mkdirSync(commentsDir, { recursive: true })
  fs.writeFileSync(path.join(commentsDir, name), content)
}

const cases = shells.flatMap((shell) =>
  runtimes.map((runtime) => ({
    shell,
    runtime,
    label: `${shell.name} ${runtime}`
  }))
)

describe("hooks.json の1行で、選んだ実行環境の hook が動く", () => {
  test.each(cases)("$label: inject-stop は未回収コメントを差し戻す", ({
    shell,
    runtime
  }) => {
    const dir = mkProject()
    writeComment(dir, "c-001.md", "---\nurgency: normal\n---\n通常のやつ。\n")
    const r = run(shell, line("Stop"), runtime, dir, {
      cwd: dir,
      hook_event_name: "Stop"
    })
    expect(r.status, r.stderr).toBe(0)
    const out = JSON.parse(r.stdout) as { decision: string; reason: string }
    expect(out.decision).toBe("block")
    expect(out.reason).toContain("通常のやつ")
  }, 40_000)

  test.each(
    cases
  )("$label: inject-pre-tool-use は一致する urgent コメントを注入する", ({
    shell,
    runtime
  }) => {
    const dir = mkProject()
    writeComment(
      dir,
      "c-001.md",
      "---\nurgency: urgent\npaths: [docs/design.md]\n---\n緊急のやつ。\n"
    )
    const r = run(shell, line("PreToolUse", "Write|Edit"), runtime, dir, {
      cwd: dir,
      hook_event_name: "PreToolUse",
      tool_name: "Write",
      tool_input: { file_path: path.join(dir, "docs/design.md"), content: "x" }
    })
    expect(r.status, r.stderr).toBe(0)
    const out = JSON.parse(r.stdout) as {
      hookSpecificOutput: { additionalContext: string }
    }
    expect(out.hookSpecificOutput.additionalContext).toContain("緊急のやつ")
  }, 40_000)

  test.each(
    cases
  )("$label: capture-post-tool-use は docs/ の成果物を review/ に捕捉する", ({
    shell,
    runtime
  }) => {
    const dir = mkProject()
    const abs = path.join(dir, "docs", "design.md")
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, "# 設計\n本文\n")
    const r = run(shell, line("PostToolUse", "Write|Edit"), runtime, dir, {
      cwd: dir,
      hook_event_name: "PostToolUse",
      tool_name: "Write",
      tool_input: { file_path: abs, content: "# 設計\n本文\n" }
    })
    expect(r.status, r.stderr).toBe(0)
    const files = fs.readdirSync(path.join(dir, ".pitcrew", "review"))
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^001-artifact-/)
  }, 40_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const dir = mkProject()
    writeComment(dir, "c-001.md", "---\nurgency: normal\n---\n通常のやつ。\n")
    const r = run(shell, line("Stop"), undefined, dir, { cwd: dir })
    expect(JSON.parse(r.stdout).decision, r.stderr).toBe("block")
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const dir = mkProject()
    const r = run(shell, line("Stop"), "python", dir, { cwd: dir })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)

  test("onFailure は inject-pre-tool-use だけに continue を明示する", () => {
    expect(hook("PreToolUse", "Write|Edit").onFailure).toBe("continue")
    for (const [event, groups] of Object.entries(hooksJson.hooks)) {
      if (event === "PreToolUse") continue
      for (const g of groups)
        for (const h of g.hooks) expect(h.onFailure).toBeUndefined()
    }
  })
})

describe("serve.mjs を bin/pitcrew-run で起動する", () => {
  const launcher = path.join(pluginRoot, "bin", "pitcrew-run")
  const hasSh = shells.some((s) => s.name === "sh")

  test.skipIf(!hasSh).each(runtimes)(
    "%s: --port 0 で起動し、serve.json の URL からトップページが返る",
    async (runtime) => {
      const dir = mkProject()
      const child = spawn(
        "sh",
        [launcher, "serve.mjs", "--port", "0", "--dir", dir],
        { env: runEnv(runtime), stdio: "ignore" }
      )
      children.push(child)
      const file = path.join(dir, ".pitcrew", "serve.json")
      let info: { url: string } | null = null
      for (let i = 0; i < 150 && info === null; i++) {
        await new Promise((r) => setTimeout(r, 100))
        try {
          info = JSON.parse(fs.readFileSync(file, "utf8"))
        } catch {
          // 起動待ち
        }
      }
      expect(info, "serve.json が書かれない").not.toBeNull()
      const res = await fetch((info as { url: string }).url)
      expect(res.status).toBe(200)
      expect(await res.text()).toContain("pitcrew")
      child.kill("SIGTERM")
      await new Promise((r) => child.once("exit", r))
    },
    40_000
  )
})

// bun test に test.runIf は無いので skipIf で書く
test.skipIf(process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES !== "1")(
  "CI では node・bun・deno と sh・pwsh が揃っている",
  () => {
    expect(runtimes).toEqual(["node", "bun", "deno"])
    expect(shells.map((s) => s.name)).toEqual(["sh", "pwsh"])
  }
)
