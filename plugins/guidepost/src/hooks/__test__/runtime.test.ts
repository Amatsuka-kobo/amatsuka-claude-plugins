// hooks/hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ が node と同じ結果を返すことを確かめる。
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
const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
})

type Hook = { type: string; command: string; onFailure?: string }
const hooksJson = JSON.parse(
  fs.readFileSync(path.join(pluginRoot, "hooks", "hooks.json"), "utf8")
) as { hooks: Record<string, { matcher?: string; hooks: Hook[] }[]> }

/** イベントから hooks.json の1行を取り、Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換える */
function line(event: string): string {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
  return hooksJson.hooks[event][0].hooks[0].command.replaceAll(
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

/** 未処理の質問を1件置いたプロジェクトを作る */
function makeProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guidepost-runtime-"))
  dirs.push(dir)
  const q = path.join(dir, ".guidepost", "queue", "questions")
  fs.mkdirSync(q, { recursive: true })
  fs.writeFileSync(
    path.join(q, "20260727T120000000.md"),
    [
      "---",
      "tourId: 20260727-120000-abcdef0",
      "stopId: stop-02",
      "createdAt: 2026-07-27T12:00:00.000Z",
      "---",
      "この変更が必要な理由は？",
      ""
    ].join("\n")
  )
  return dir
}

function run(
  shell: (typeof shells)[number],
  command: string,
  runtime: string | undefined,
  dir: string,
  input: unknown
) {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (runtime === undefined) delete env.AMATSUKA_JS_RUNTIME
  else env.AMATSUKA_JS_RUNTIME = runtime
  const [file, args] = shell.argv(command)
  const r = spawnSync(file, [...args], {
    cwd: dir,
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
  test.each(cases)("$label: inject-stop は質問を差し戻す", ({
    shell,
    runtime
  }) => {
    const dir = makeProject()
    const r = run(shell, line("Stop"), runtime, dir, { cwd: dir })
    expect(r.code, r.stderr).toBe(0)
    const parsed = JSON.parse(r.stdout) as { decision: string; reason: string }
    expect(parsed.decision).toBe("block")
    expect(parsed.reason).toContain("この変更が必要な理由は？")
  }, 40_000)

  test.each(cases)("$label: inject-pre-tool-use は質問を注入する", ({
    shell,
    runtime
  }) => {
    const dir = makeProject()
    const r = run(shell, line("PreToolUse"), runtime, dir, {
      cwd: dir,
      tool_name: "Bash",
      tool_input: { command: "ls" }
    })
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout).toContain("この変更が必要な理由は？")
  }, 40_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const dir = makeProject()
    const r = run(shell, line("Stop"), undefined, dir, { cwd: dir })
    expect(r.code, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout).decision).toBe("block")
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const dir = makeProject()
    const r = run(shell, line("Stop"), "python", dir, { cwd: dir })
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)

  test("PreToolUse は matcher が * なので、起動に失敗しても止めない(onFailure: continue)", () => {
    expect(hooksJson.hooks.PreToolUse[0].hooks[0].onFailure).toBe("continue")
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
