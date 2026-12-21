import { expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const TSX_CLI = createRequire(import.meta.url).resolve("tsx/cli")
const SCRIPT = fileURLToPath(new URL("../inject.ts", import.meta.url))
const BUNDLE = fileURLToPath(
  new URL("../../scripts/inject.mjs", import.meta.url)
)
const DOMAINS = ["frontend", "backend", "infra", "data", "security"]

// 実物の案内文とスキルで結線を確かめるため、スクリプトを子プロセスで起動する。
// 既定では src/inject.ts を tsx で動かす。
function inject(event: string, command = [TSX_CLI, SCRIPT]): string {
  return execFileSync(process.execPath, command, {
    encoding: "utf8",
    input: JSON.stringify({ hook_event_name: event })
  })
}

const context: string = JSON.parse(inject("SubagentStart")).hookSpecificOutput
  .additionalContext

// 埋め込む絶対パスの長さは置き場で変わるので、上限は目印を置き換える前の案内文で確かめる。
test("references/guide.md は2,000文字以内である", () => {
  const guide = fs.readFileSync(
    new URL("../../references/guide.md", import.meta.url),
    "utf8"
  )
  expect([...guide].length).toBeLessThanOrEqual(2000)
})

test("注入した案内文は目印を残さない", () => {
  expect(context).not.toContain("{{")
})

test.each(
  DOMAINS
)("案内文は %s のスキル名と、実在する SKILL.md の絶対パスを持つ", (domain) => {
  const skill = fileURLToPath(
    new URL(`../../skills/${domain}/SKILL.md`, import.meta.url)
  )
  expect(context).toContain(`webcraft:${domain}`)
  expect(context).toContain(skill)
  expect(fs.existsSync(skill)).toBe(true)
})

test.each(
  DOMAINS
)("%s の SKILL.md は確認の出る frontmatter のキーを持たず、印の意味を持つ", (domain) => {
  const skill = fs.readFileSync(
    new URL(`../../skills/${domain}/SKILL.md`, import.meta.url),
    "utf8"
  )
  const frontmatter = skill.split("---")[1]
  expect(frontmatter).toContain(`name: ${domain}`)
  expect(frontmatter).not.toMatch(/^(allowed-tools|disallowed-tools|hooks):/m)
  expect(skill).toContain("(既存より優先)")
})

test("対象外のイベントでは何も出力しない", () => {
  expect(inject("Stop")).toBe("")
})

// ビルドし忘れた配布物と、ビルドの設定の変更でずれた相対パスを検出する。
test("ビルドした scripts/inject.mjs は src/inject.ts と同じ出力を返す", () => {
  expect(inject("SubagentStart", [BUNDLE])).toBe(inject("SubagentStart"))
  expect(inject("Stop", [BUNDLE])).toBe("")
})

test("PreToolUse では、セッションごとに最初の1回だけ案内文を注入する", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "webcraft-pre-"))
  const pre = (sessionId: string, env: Record<string, string> = {}) =>
    execFileSync(process.execPath, [TSX_CLI, SCRIPT], {
      encoding: "utf8",
      input: JSON.stringify({
        hook_event_name: "PreToolUse",
        session_id: sessionId
      }),
      env: { ...process.env, CLAUDE_PLUGIN_DATA: data, ...env }
    })
  try {
    expect(JSON.parse(pre("s1")).hookSpecificOutput.additionalContext).toBe(
      context
    )
    // 同じセッションの2回目は注入しない。別のセッションには注入する
    expect(pre("s1")).toBe("")
    expect(pre("s2")).not.toBe("")
    // session_id をファイル名にできないときと、置き場が無いときは注入しない
    expect(pre("../escape")).toBe("")
    expect(pre("s3", { CLAUDE_PLUGIN_DATA: "" })).toBe("")
    expect(fs.readdirSync(path.join(data, "injected")).sort()).toEqual([
      "s1",
      "s2"
    ])
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }
})
