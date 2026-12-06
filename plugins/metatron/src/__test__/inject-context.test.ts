// SessionStart の案内 hook の検証。
// 本文は注入せず、CLAUDE.md に固定で書けない案内だけを出すことを確かめる。
// 実行は tsx 経由の子プロセス(stdin に hook の JSON を流し stdout を読む)。

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, expect, test } from "vitest"
import { runTs } from "../testing/run-ts.js"

const HOOK = fileURLToPath(new URL("../inject-context.ts", import.meta.url))
const PLUGIN_ROOT = path.resolve(
  fileURLToPath(new URL("../..", import.meta.url))
)
const CLI = path.join(PLUGIN_ROOT, "scripts", "metatron.mjs")
/** 設定の読み取りを必ず例外にする故障注入モジュール。 */
const FAULT_CONFIG = fileURLToPath(
  new URL("../testing/fault-config.mjs", import.meta.url)
)

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

function mkTmp(): string {
  // /tmp が symlink である環境で docRoot の実体パスと食い違わないよう realpath で解決する。
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-inject-"))
  )
  tmpDirs.push(dir)
  return dir
}

function write(root: string, rel: string, body: string): void {
  const full = path.join(root, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, body, "utf8")
}

const ARCH = "# ARCHITECTURE\n\n## システム概要\n\n本文の目印 ARCH-BODY。\n"
const GOTCHAS =
  "# GOTCHAS\n\n## 失敗パターン一覧\n\n### [2026-11-01] GOTCHA-001: 本文の目印 GOTCHA-BODY\n"

function project(files: Record<string, string>): string {
  const root = mkTmp()
  // docRoot をこの一時ディレクトリに固定する。
  write(root, "metatron.config.json", '{ "version": 1 }')
  for (const [rel, body] of Object.entries(files)) write(root, rel, body)
  return root
}

function inject(
  cwd: string,
  extraEnv: NodeJS.ProcessEnv = {},
  event = "SessionStart"
): string | null {
  const env = { ...process.env }
  delete env.CLAUDE_PLUGIN_ROOT
  const out = runTs(HOOK, [], {
    cwd,
    env: { ...env, ...extraEnv },
    input: JSON.stringify({ cwd, hook_event_name: event })
  })
  if (out.trim() === "") return null
  const parsed = JSON.parse(out) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string }
  }
  expect(parsed.hookSpecificOutput.hookEventName).toBe("SessionStart")
  return parsed.hookSpecificOutput.additionalContext
}

function mustInject(...args: Parameters<typeof inject>): string {
  const content = inject(...args)
  if (content === null) throw new Error("何も出力されなかった")
  return content
}

const LINKED_CLAUDE_MD = "@ARCHITECTURE.md\n"

test("I1: 文書の本文は注入せず、CLI の絶対パスと更新・委譲の案内を出す", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "CLAUDE.md": LINKED_CLAUDE_MD
  })
  const content = mustInject(root)

  expect(content).not.toContain("ARCH-BODY")
  expect(content).toContain(`M = ${CLI}`)
  expect(content).toContain("ARCHITECTURE.md は metatron の管理下")
  expect(content).toContain(
    "ARCHITECTURE の更新は、Skill ツールで metatron:updating-architecture を起動して行う。"
  )
  expect(content).toContain(
    "サブエージェントも CLAUDE.md 経由で同じ文書を読む。"
  )
  expect(content).not.toContain("rules")
  expect(content).not.toContain("SubagentStart")
  expect(content).not.toContain("CLAUDE.md に @")
})

test("I16: ARCHITECTURE の有無に関わらず、置き場を決めるスキルの案内を 1 行出す", () => {
  const withArch = mustInject(
    project({ "ARCHITECTURE.md": ARCH, "CLAUDE.md": LINKED_CLAUDE_MD })
  )
  const withoutArch = mustInject(project({}))
  for (const content of [withArch, withoutArch]) {
    const hits = content
      .split("\n")
      .filter((line) => line.includes("metatron:placing-instructions"))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toContain("書く前に")
  }
})

test("I2: ARCHITECTURE が無ければ init へ誘導し、CLI の案内も出す", () => {
  const root = project({})
  const content = mustInject(root)

  expect(content).toContain("`/metatron:init` で作成する")
  expect(content).toContain(`M = ${CLI}`)
  expect(content).not.toContain("updating-architecture")
})

test("I4: CLAUDE.md に @メンションが無ければ、足りないものを挙げて追記を促す", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    ".claude/CLAUDE.md": "# P\n"
  })
  const content = mustInject(root)

  expect(content).toContain(
    "CLAUDE.md に @ARCHITECTURE.md が無く、文書が読み込まれない。"
  )
  expect(systemMessageOf(root)).toContain("@ARCHITECTURE.md が無く")
})

test("I5: 旧 rules のディレクトリが残っていれば移行を促す", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "CLAUDE.md": LINKED_CLAUDE_MD,
    ".claude/rules/metatron/conventions.md": "# 規約\n"
  })
  const content = mustInject(root)

  expect(content).toContain(
    "廃止した rules(.claude/rules/metatron/)が残っている。"
  )
})

test("I6: 壊れた設定の理由を添える", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  write(root, "metatron.config.json", '{ "version": 1, "paths": ')
  const content = mustInject(root)

  expect(content).toContain("※注意: 設定を読めなかったため既定値を使用します。")
})

test("I7: 設定の解決が例外で失敗したら何も出さない(フェイルオープン)", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  expect(
    inject(root, {
      NODE_OPTIONS: `--import ${pathToFileURL(FAULT_CONFIG).href}`
    })
  ).toBe(null)
})

test("I8: SubagentStart の入力でも本文は注入しない", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "CLAUDE.md": LINKED_CLAUDE_MD
  })
  const content = mustInject(root, {}, "SubagentStart")
  expect(content).not.toContain("ARCH-BODY")
})

test("I12: 旧 rules の置き場に 3 ファイルが無ければ、ディレクトリがあっても促さない", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "CLAUDE.md": LINKED_CLAUDE_MD,
    ".claude/rules/mine.md": "# 自分の規律\n"
  })
  write(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"rulesDir":".claude/rules"}}'
  )
  expect(mustInject(root)).not.toContain("廃止した rules")
  expect(systemMessageOf(root)).toBe(undefined)
})

test("I13: metatron.config.json が無ければ作るよう促す", () => {
  const root = mkTmp()
  fs.mkdirSync(path.join(root, ".git"))
  write(root, "ARCHITECTURE.md", ARCH)
  write(root, "CLAUDE.md", "@ARCHITECTURE.md\n")
  expect(mustInject(root)).toContain("metatron.config.json が無く")
  // 文書の読み込みには影響しないので、画面には出さない
  expect(systemMessageOf(root)).toBe(undefined)
})

test("I9: 旧 config の paths.rulesDir に残る rules も移行を促し、画面にも出す", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "CLAUDE.md": LINKED_CLAUDE_MD,
    "ai/rules/conventions.md": "# 規約\n"
  })
  write(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"rulesDir":"ai/rules"}}'
  )
  expect(mustInject(root)).toContain("廃止した rules(ai/rules/)が残っている。")
  expect(systemMessageOf(root)).toContain("ai/rules/")
})

test('I15: 旧版が拒否した paths.rulesDir("." など)なら、既定の置き場の旧 rules を移行の対象にする', () => {
  for (const rulesDir of [".", "./", "", "/etc/rules", "../outside"]) {
    const root = project({
      "ARCHITECTURE.md": ARCH,
      "CLAUDE.md": LINKED_CLAUDE_MD,
      ".claude/rules/metatron/conventions.md": "# 規約\n"
    })
    write(
      root,
      "metatron.config.json",
      JSON.stringify({ version: 1, paths: { rulesDir } })
    )
    expect(mustInject(root), rulesDir).toContain(
      "廃止した rules(.claude/rules/metatron/)が残っている。"
    )
  }
})

test("I10: 移行が要らなければ画面への表示は出さない", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "CLAUDE.md": LINKED_CLAUDE_MD
  })
  expect(systemMessageOf(root)).toBe(undefined)
})

test("I11: paths.architecture に空白を含むパスを挙げても、案内の対象は正本のルートの ARCHITECTURE.md だけ", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "my docs/ARCHITECTURE.md": ARCH,
    "CLAUDE.md": "# P\n"
  })
  write(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"architecture":"my docs/ARCHITECTURE.md"}}'
  )
  const content = mustInject(root)
  expect(content).toContain("CLAUDE.md に @ARCHITECTURE.md が無く")
  expect(content).not.toContain("空白か制御文字")
  expect(content).not.toContain("my docs/ARCHITECTURE.md")
})

test("I15: 正本が無く移す候補があるときは、init でなく update での移動を案内する", () => {
  const root = project({ "docs/ARCHITECTURE.md": ARCH })
  const content = mustInject(root)
  expect(content).toContain(
    "新しく作らず、docs/ARCHITECTURE.md を `/metatron:update` で移す"
  )
  expect(content).not.toContain("`/metatron:init` で作成する")
})

test("I14: ADR・GOTCHAS の記録を促す案内を出さない(GOTCHAS の文書が残っていても)", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "docs/GOTCHAS.md": GOTCHAS,
    "CLAUDE.md": "@ARCHITECTURE.md\n@docs/GOTCHAS.md\n"
  })
  // CLI の絶対パスはリポジトリの置き場の名前を含みうるので、除いてから調べる。
  const content = mustInject(root).replaceAll(CLI, "")

  expect(content).not.toContain("GOTCHA-BODY")
  for (const word of ["gotcha", "ADR", "recording-gotchas", "append-gotcha"]) {
    expect(content.toLowerCase(), word).not.toContain(word.toLowerCase())
  }
  expect(systemMessageOf(root)).toBe(undefined)
})

function systemMessageOf(cwd: string): string | undefined {
  const env = { ...process.env }
  delete env.CLAUDE_PLUGIN_ROOT
  const out = runTs(HOOK, [], {
    cwd,
    env,
    input: JSON.stringify({ cwd, hook_event_name: "SessionStart" })
  })
  return (JSON.parse(out) as { systemMessage?: string }).systemMessage
}
