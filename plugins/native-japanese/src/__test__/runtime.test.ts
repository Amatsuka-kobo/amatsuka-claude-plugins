// hooks.json と grok-hooks.json の1行を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ の inject.mjs と check.mjs が node と同じ結果を返すことを確かめる。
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
const work = fs.mkdtempSync(path.join(os.tmpdir(), "native-japanese-runtime-"))
afterAll(() => fs.rmSync(work, { recursive: true, force: true }))

type Hook = { type: string; command: string; onFailure?: string }
type HooksFile = {
  hooks: Record<string, { matcher?: string; hooks: Hook[] }[]>
}
const readHooks = (name: string) =>
  JSON.parse(
    fs.readFileSync(path.join(pluginRoot, "hooks", name), "utf8")
  ) as HooksFile
const hooksJson = readHooks("hooks.json")
const grokHooksJson = readHooks("grok-hooks.json")

/** イベントの最初のグループの index 番目の1行を取り、Claude Code と同じく ${CLAUDE_PLUGIN_ROOT} を置き換える */
function line(
  file: HooksFile,
  event: string,
  matcher?: string,
  index = 0
): string {
  const group = file.hooks[event].find((g) => g.matcher === matcher)
  if (!group) throw new Error(`${event} ${matcher} が hooks に無い`)
  const { command } = group.hooks[index]
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
  return command.replaceAll("${CLAUDE_PLUGIN_ROOT}", pluginRoot)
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
  // 形態素解析の取得を起動しない
  delete env.CLAUDE_PLUGIN_DATA
  delete env.AMATSUKA_NATIVE_JAPANESE_CHECK
  const [file, args] = shell.argv(command)
  const r = spawnSync(file, [...args], {
    cwd: work,
    env,
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: 30_000
  })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr }
}

const sessionStart = { hook_event_name: "SessionStart", session_id: "s1" }
const md = path.join(work, "a.md")
const text = "# 見出し\n\n新しい版で直す。\n"
fs.writeFileSync(md, text)
// 同じ違反は同じセッションで1回しか差し戻さないので、呼び出しごとに別のセッションにする
let n = 0
const write = () => ({
  hook_event_name: "PostToolUse",
  session_id: `runtime-${process.pid}-${n++}`,
  cwd: work,
  tool_name: "Write",
  tool_input: { file_path: md, content: text }
})

const cases = shells.flatMap((shell) =>
  runtimes.map((runtime) => ({
    shell,
    runtime,
    label: `${shell.name} ${runtime}`
  }))
)

describe("hooks の1行で、選んだ実行環境の inject.mjs と check.mjs が動く", () => {
  test.each(cases)("$label: inject.mjs は SessionStart で規律を注入する", ({
    shell,
    runtime
  }) => {
    const r = run(shell, line(hooksJson, "SessionStart"), runtime, sessionStart)
    expect(r.code, r.stderr).toBe(0)
    const out = JSON.parse(r.stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string }
    }
    expect(out.hookSpecificOutput.hookEventName).toBe("SessionStart")
    expect(out.hookSpecificOutput.additionalContext).toContain("日本語")
  }, 40_000)

  test.each(
    cases
  )("$label: 2 つ目の hook は規律の残りのセクションを注入する", ({
    shell,
    runtime
  }) => {
    for (const event of ["SessionStart", "SubagentStart"]) {
      const command = line(hooksJson, event, undefined, 1)
      const r = run(shell, command, runtime, {
        ...sessionStart,
        hook_event_name: event
      })
      expect(r.code, r.stderr).toBe(0)
      const { additionalContext } = JSON.parse(r.stdout).hookSpecificOutput
      expect(additionalContext).toContain("## 避ける言葉")
      expect(additionalContext).not.toContain("## 適用範囲")
    }
    // Grok Build 向けの 1 行も同じ引数を渡す
    expect(line(grokHooksJson, "PreToolUse", undefined, 1)).toBe(
      line(hooksJson, "SessionStart", undefined, 1)
    )
  }, 40_000)

  test.each(cases)("$label: check.mjs は直訳語を含む書き込みを差し戻す", ({
    shell,
    runtime
  }) => {
    const matcher = hooksJson.hooks.PostToolUse[0].matcher
    const r = run(
      shell,
      line(hooksJson, "PostToolUse", matcher),
      runtime,
      write()
    )
    expect(r.code, r.stderr).toBe(0)
    const out = JSON.parse(r.stdout) as { decision: string; reason: string }
    expect(out.decision).toBe("block")
    expect(out.reason).toMatch(/「版」\(直訳語\)→/)
  }, 40_000)

  test.each(shells)("$name: 未設定なら node で動く", (shell) => {
    const r = run(
      shell,
      line(hooksJson, "SessionStart"),
      undefined,
      sessionStart
    )
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout).toContain("additionalContext")
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = run(
      shell,
      line(hooksJson, "SessionStart"),
      "python",
      sessionStart
    )
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno")
  }, 40_000)

  test("grok-hooks.json の PreToolUse は、起動に失敗しても続ける(onFailure: continue)", () => {
    for (const group of grokHooksJson.hooks.PreToolUse) {
      for (const hook of group.hooks) expect(hook.onFailure).toBe("continue")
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
