// hooks/hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ の Stop hook が node と同じ結果を返すことを確かめる。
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
const root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-history-runtime-"))
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

const hooksJson = JSON.parse(
  fs.readFileSync(path.join(pluginRoot, "hooks", "hooks.json"), "utf8")
) as { hooks: { Stop: { hooks: { command: string }[] }[] } }

/** Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換えた1行 */
const stopLine =
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
  hooksJson.hooks.Stop[0].hooks[0].command.replaceAll(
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

let seq = 0
/** docs/chat の有無を選んだプロジェクトで、未記録の発言が1つある Stop を流す */
function run(
  shell: (typeof shells)[number],
  runtime: string | undefined,
  withChatDir: boolean
) {
  const dir = path.join(root, `p${seq++}`)
  const project = path.join(dir, "project")
  fs.mkdirSync(project, { recursive: true })
  if (withChatDir)
    fs.mkdirSync(path.join(project, "docs", "chat"), { recursive: true })
  const transcript = path.join(project, "transcript.jsonl")
  fs.writeFileSync(
    transcript,
    `${JSON.stringify({ type: "user", message: { role: "user", content: "質問です" } })}\n`
  )
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CLAUDE_PROJECT_DIR: project,
    TASK_UTILITY_CHAT_STATE_DIR: path.join(dir, "state")
  }
  if (runtime === undefined) delete env.AMATSUKA_JS_RUNTIME
  else env.AMATSUKA_JS_RUNTIME = runtime
  const [file, args] = shell.argv(stopLine)
  const r = spawnSync(file, [...args], {
    cwd: project,
    env,
    input: JSON.stringify({
      transcript_path: transcript,
      cwd: project,
      session_id: "session-runtime"
    }),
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

describe("hooks.json の1行で、選んだ実行環境の Stop hook が動く", () => {
  test.each(cases)("$label: 未記録の発言があれば additionalContext を出す", ({
    shell,
    runtime
  }) => {
    const r = run(shell, runtime, true)
    expect(r.code, r.stderr).toBe(0)
    const out = JSON.parse(r.stdout)
    expect(out.hookSpecificOutput.hookEventName).toBe("Stop")
    expect(out.hookSpecificOutput.additionalContext).toContain(
      "chat-history:chat-recorder"
    )
  }, 40_000)

  test.each(cases)("$label: docs/chat が無ければ何も出さずに終わる", ({
    shell,
    runtime
  }) => {
    const r = run(shell, runtime, false)
    expect(r.stdout, r.stderr).toBe("")
    expect(r.code).toBe(0)
  }, 40_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const r = run(shell, undefined, true)
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout).toContain("chat-history:chat-recorder")
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = run(shell, "python", true)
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
