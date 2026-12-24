// SessionStart・SubagentStart の注入 hook の検証。
// 案内文と ARCHITECTURE の本文を注入し、上限を超えるときは縮退させることを確かめる。
// 実行は tsx 経由の子プロセス(stdin に hook の JSON を流し stdout を読む)。

import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { NODE_EXEC_PATH, runTs } from "../testing/run-ts.js"

// 故障を NODE_OPTIONS の --import で子プロセスに入れる。子プロセスは PATH の node で起動するので、node が無ければ飛ばす
const testWithNodeImport = test.skipIf(NODE_EXEC_PATH === null)

const HOOK = fileURLToPath(new URL("../inject-context.ts", import.meta.url))
const PLUGIN_ROOT = path.resolve(
  fileURLToPath(new URL("../..", import.meta.url))
)
const CLI = path.join(PLUGIN_ROOT, "scripts", "metatron.mjs")
/** 設定の読み取りを必ず例外にする故障注入モジュール。 */
const FAULT_CONFIG = fileURLToPath(
  new URL("../testing/fault-config.mjs", import.meta.url)
)
/** 確かめた直後にリンクを差し替える故障注入モジュール。 */
const FAULT_SWAP = fileURLToPath(
  new URL("../testing/fault-swap-link.mjs", import.meta.url)
)
/** Claude Code が additionalContext に課す上限。 */
const PLATFORM_MAX_CHARS = 10_000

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

interface HookOutput {
  systemMessage?: string
  hookSpecificOutput: { hookEventName: string; additionalContext: string }
}

function run(
  cwd: string,
  extraEnv: NodeJS.ProcessEnv = {},
  input: Record<string, unknown> = { hook_event_name: "SessionStart" }
): HookOutput | null {
  const env = { ...process.env }
  delete env.CLAUDE_PLUGIN_ROOT
  const out = runTs(HOOK, [], {
    cwd,
    env: { ...env, ...extraEnv },
    input: JSON.stringify({ cwd, ...input })
  })
  if (out.trim() === "") return null
  return JSON.parse(out) as HookOutput
}

function inject(cwd: string, extraEnv: NodeJS.ProcessEnv = {}): string | null {
  const out = run(cwd, extraEnv)
  if (out === null) return null
  expect(out.hookSpecificOutput.hookEventName).toBe("SessionStart")
  return out.hookSpecificOutput.additionalContext
}

function mustInject(...args: Parameters<typeof inject>): string {
  const content = inject(...args)
  if (content === null) throw new Error("何も出力されなかった")
  return content
}

function injectSubagent(
  cwd: string,
  agentType = "general-purpose"
): string | null {
  const out = run(
    cwd,
    {},
    {
      hook_event_name: "SubagentStart",
      agent_id: "agent-1",
      agent_type: agentType
    }
  )
  if (out === null) return null
  expect(out.hookSpecificOutput.hookEventName).toBe("SubagentStart")
  return out.hookSpecificOutput.additionalContext
}

function systemMessageOf(cwd: string): string | undefined {
  return run(cwd)?.systemMessage
}

// 見出しと本文を n 個持つ ARCHITECTURE を作る。各セクションの最初の散文は要約に使われる。
function largeArchitecture(sections: number, bodyChars: number): string {
  const parts = ["# ARCHITECTURE", ""]
  for (let i = 0; i < sections; i++) {
    parts.push(
      `## セクション${i}`,
      "",
      `要約の目印 SUMMARY-${i}。`,
      "",
      "あ".repeat(bodyChars),
      ""
    )
  }
  return parts.join("\n")
}

test("I1: 案内文の後に本文を注入し、CLI の絶対パスと更新・委譲の案内を出す", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  const content = mustInject(root)

  expect(content).toContain("ARCH-BODY")
  expect(content).toContain("## 技術的前提(ARCHITECTURE.md)")
  // 案内文は本文より前に置く。
  expect(content.indexOf(`node "${CLI}" get architecture`)).toBeLessThan(
    content.indexOf("ARCH-BODY")
  )
  expect(content).toContain("ARCHITECTURE.md は metatron の管理下")
  expect(content).toContain(
    "ARCHITECTURE の更新は、Skill ツールで metatron:updating-architecture を起動して行う。"
  )
  expect(content).not.toContain("フォルダの文書の更新も")
  expect(content).toContain(
    "サブエージェントには SubagentStart hook が同じ本文を注入する。"
  )
  expect(content).not.toContain("rules")
  expect(content.replaceAll(CLI, "")).not.toMatch(
    /拒否|直接編集|stage-|commit-|--input/
  )
})

test("I16: ARCHITECTURE の有無に関わらず、置き場を決めるスキルの案内を 1 行出す", () => {
  const withArch = mustInject(project({ "ARCHITECTURE.md": ARCH }))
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
  const content = mustInject(project({}))

  expect(content).toContain("`/metatron:init` で作成する")
  expect(content).toContain(`node "${CLI}" get architecture`)
  expect(content).not.toContain("updating-architecture")
  expect(content).not.toContain("技術的前提")
})

test("I10: 移行が要らなければ画面への表示は出さない", () => {
  const root = project({ "ARCHITECTURE.md": ARCH, "CLAUDE.md": "# P\n" })
  expect(systemMessageOf(root)).toBe(undefined)
})

test("I5: 旧 rules のディレクトリが残っていれば移行を促す", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    ".claude/rules/metatron/conventions.md": "# 規約\n"
  })
  expect(mustInject(root)).toContain(
    "廃止した rules(.claude/rules/metatron/)が残っている。"
  )
})

test("I6: 壊れた設定の理由を添える", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  write(root, "metatron.config.json", '{ "version": 1, "paths": ')
  expect(mustInject(root)).toContain(
    "※注意: 設定を読めなかったため既定値を使用します。"
  )
})

testWithNodeImport(
  "I7: 設定の解決が例外で失敗したら何も出さない(フェイルオープン)",
  () => {
    const root = project({ "ARCHITECTURE.md": ARCH })
    expect(
      inject(root, {
        NODE_OPTIONS: `--import ${pathToFileURL(FAULT_CONFIG).href}`
      })
    ).toBe(null)
  }
)

test("I8: SubagentStart では本文だけを注入し、CLI と更新の案内は載せない", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  const content = injectSubagent(root)
  if (content === null) throw new Error("何も出力されなかった")
  expect(content).toContain("ARCH-BODY")
  expect(content).toContain("前提として読み、更新が必要なら依頼元に報告する。")
  expect(content).not.toMatch(/直接編集|metatron-run/)
  expect(content).not.toContain(`node "${CLI}" get architecture`)
  expect(content).not.toContain("updating-architecture")
  expect(content).not.toContain("placing-instructions")
})

test("I17: SubagentStart で ARCHITECTURE が無ければ何も出さない", () => {
  expect(injectSubagent(project({}))).toBe(null)
})

test("I18: injection.excludeAgentTypes に挙げた agent_type のサブエージェントには注入しない", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      injection: {
        excludeAgentTypes: ["chat-history:chat-recorder", "Explore"]
      }
    })
  )
  expect(injectSubagent(root, "chat-history:chat-recorder")).toBe(null)
  expect(injectSubagent(root, "Explore")).toBe(null)
  expect(injectSubagent(root, "general-purpose")).toContain("ARCH-BODY")
  // メインセッションには影響しない。
  expect(mustInject(root)).toContain("ARCH-BODY")
})

test("I19: 上限を超えるときは、全文 → 見出しと要約 → 見出しだけ → パスの案内だけ の順に縮退する", () => {
  const cases: Array<[string, string, string[], string[]]> = [
    // [名前, 本文, 含む, 含まない]
    ["全文", largeArchitecture(3, 100), ["あああ", "SUMMARY-0"], []],
    [
      "見出しと要約",
      largeArchitecture(10, 2_000),
      ["- セクション0: 要約の目印 SUMMARY-0。"],
      ["あああ"]
    ],
    [
      "見出しだけ",
      largeArchitecture(400, 10),
      ["- セクション399", "以下はセクションの一覧)"],
      ["SUMMARY-0"]
    ],
    [
      "パスの案内だけ",
      largeArchitecture(3_000, 1),
      ["を Read する。"],
      ["- セクション0"]
    ]
  ]
  for (const [name, body, includes, excludes] of cases) {
    const root = project({ "ARCHITECTURE.md": body })
    for (const content of [mustInject(root), injectSubagent(root) ?? ""]) {
      expect(content.length, name).toBeLessThanOrEqual(PLATFORM_MAX_CHARS)
      for (const s of includes) expect(content, name).toContain(s)
      for (const s of excludes) expect(content, name).not.toContain(s)
    }
    // どの段階でも CLI の案内は削らない。
    expect(mustInject(root), name).toContain(`node "${CLI}" get architecture`)
  }
})

test("I20: 要約はフェンス・表・小見出しを飛ばし、最初の散文の 1 文を採る", () => {
  const section = [
    "## 技術スタック",
    "",
    "```json",
    '{ "フェンスの中": true }',
    "```",
    "",
    "| 区分 | 採用 |",
    "| --- | --- |",
    "| 言語 | TS |",
    "",
    "### 小見出し",
    "",
    "- 最初の散文。二文目は採らない。",
    "",
    "あ".repeat(9_500)
  ].join("\n")
  const root = project({ "ARCHITECTURE.md": `# ARCHITECTURE\n\n${section}\n` })
  expect(mustInject(root)).toContain("- 技術スタック: 最初の散文。")
  expect(mustInject(root)).not.toContain("二文目")
})

test("I12: 旧 rules の置き場に 3 ファイルが無ければ、ディレクトリがあっても促さない", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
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
  expect(mustInject(root)).toContain("metatron.config.json が無く")
  // 文書の読み込みには影響しないので、画面には出さない
  expect(systemMessageOf(root)).toBe(undefined)
})

test("I9: 旧 config の paths.rulesDir に残る rules も移行を促し、画面にも出す", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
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

test("I11: paths.architecture に挙げたフォルダの文書は、SessionStart と SubagentStart では注入しない", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "pkg/ARCHITECTURE.md":
      "# ARCHITECTURE\n\n## システム概要\n\n目印 FOLDER-BODY。\n"
  })
  write(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"architecture":"pkg/ARCHITECTURE.md"}}'
  )
  expect(mustInject(root)).not.toContain("FOLDER-BODY")
  expect(injectSubagent(root)).not.toContain("FOLDER-BODY")
})

test("I21: 正本が無く移す候補があるときは、init でなく update での移動を案内する", () => {
  const content = mustInject(project({ "docs/ARCHITECTURE.md": ARCH }))
  expect(content).toContain(
    "新しく作らず、docs/ARCHITECTURE.md を `/metatron:update` で移す"
  )
  expect(content).not.toContain("`/metatron:init` で作成する")
  expect(content).not.toContain("ARCH-BODY")
})

test("I14: ADR・GOTCHAS の記録を促す案内を出さない(GOTCHAS の文書が残っていても)", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "docs/GOTCHAS.md": GOTCHAS
  })
  // CLI の絶対パスはリポジトリの置き場の名前を含みうるので、除いてから調べる。
  const content = mustInject(root).replaceAll(CLI, "")

  expect(content).not.toContain("GOTCHA-BODY")
  for (const word of ["gotcha", "ADR", "recording-gotchas", "append-gotcha"]) {
    expect(content.toLowerCase(), word).not.toContain(word.toLowerCase())
  }
  expect(systemMessageOf(root)).toBe(undefined)
})

// hooks.json と同じく、イベント名を引数で渡して起動する。
function runWithEvent(
  cwd: string,
  event: string,
  input: string,
  extraEnv: NodeJS.ProcessEnv = {}
): HookOutput | null {
  const env = { ...process.env }
  delete env.CLAUDE_PLUGIN_ROOT
  const out = runTs(HOOK, [event], { cwd, env: { ...env, ...extraEnv }, input })
  return out.trim() === "" ? null : (JSON.parse(out) as HookOutput)
}

test("I20b: 縮めた注入は、英語の要約をピリオドで切り、最初の ## より前の本文があることを示す", () => {
  const notice = "最初の ## 見出しより前にも本文がある。"
  const long = "Short line.\n".repeat(900)
  const root = project({
    "ARCHITECTURE.md": `# Guide\n\nRead this first.\n\n## Overview\n\nThis is an API. It serves clients.\n\n## Runtime\n\nUses v1.2 only.\n\n## Details\n\n${long}`
  })
  const content = mustInject(root)
  expect(content.length).toBeLessThanOrEqual(PLATFORM_MAX_CHARS)
  expect(content).toContain(notice)
  expect(content).toContain("- Overview: This is an API.\n")
  expect(content).toContain("- Runtime: Uses v1.2 only.\n")

  // 見出しの一覧だけになるときも示す。
  const headingsOnly = project({
    "ARCHITECTURE.md": `Read this first.\n\n${largeArchitecture(400, 10)}`
  })
  expect(mustInject(headingsOnly)).toContain(notice)
  // 前置きがタイトルか frontmatter だけのときと、## の無い文書では示さない。
  const large = largeArchitecture(10, 2_000)
  for (const body of [
    large,
    `---\ntitle: Guide\n---\n\n${large}`,
    `# Guide\n\n${long}`
  ]) {
    const root = project({ "ARCHITECTURE.md": body })
    expect(mustInject(root)).not.toContain(notice)
  }
})

test("I20c: 要約は略語の後で切らず、折り返した段落をつないで 1 文を採る", () => {
  const cases = [
    [
      "Uses a relational store, e.g. PostgreSQL 17, for all state. More.",
      "Uses a relational store, e.g. PostgreSQL 17, for all state."
    ],
    [
      "Acme ingests events from systems, normalizes them into a common\nschema. More.",
      "Acme ingests events from systems, normalizes them into a common schema."
    ],
    [
      "依存は最小にする(e.g. lodash を入れない)。Node.js 22 で動かす。",
      "依存は最小にする(e.g. lodash を入れない)。"
    ],
    ["日本語の段落を\n折り返す。次の文。", "日本語の段落を折り返す。"],
    ["- 句点の無い項目\n- 次の項目", "句点の無い項目"]
  ]
  for (const [body, summary] of cases) {
    const root = project({
      "ARCHITECTURE.md": `# G\n\n## A\n\n${body}\n\n## B\n\n${"x\n".repeat(6_000)}`
    })
    expect(mustInject(root)).toContain(`- A: ${summary}\n`)
  }
})

test("I22: 最初の ## より前の本文も注入し、# だけで書いた文書でも本文が届く", () => {
  const root = project({
    "ARCHITECTURE.md":
      "# ARCHITECTURE\n\n前置きの目印 PREAMBLE-BODY。\n\n# 独自の見出し\n\n本文の目印 HASH-BODY。\n"
  })
  const content = mustInject(root)
  expect(content).toContain("PREAMBLE-BODY")
  expect(content).toContain("HASH-BODY")
  // タイトル行は見出しと重なるので載せない。
  expect(content).not.toContain("\n# ARCHITECTURE\n")
  expect(injectSubagent(root)).toContain("HASH-BODY")
})

test("I23: 同じサブエージェントには 2 回目以降注入しない(再開・チームメイトのメッセージ)", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  const data = mkTmp()
  const input = (agentId: string): string =>
    JSON.stringify({
      cwd: root,
      hook_event_name: "SubagentStart",
      session_id: "s1",
      agent_id: agentId,
      agent_type: "general-purpose"
    })
  const env = { CLAUDE_PLUGIN_DATA: data }
  expect(
    runWithEvent(root, "SubagentStart", input("a1"), env)?.hookSpecificOutput
      .additionalContext
  ).toContain("ARCH-BODY")
  expect(runWithEvent(root, "SubagentStart", input("a1"), env)).toBe(null)
  // 別のサブエージェントには注入する。
  expect(runWithEvent(root, "SubagentStart", input("a2"), env)).not.toBe(null)
  // データ領域が無ければ毎回注入する。
  expect(runWithEvent(root, "SubagentStart", input("a1"))).not.toBe(null)
})

test("I24: 引数のイベント名を使い、stdin を読めなくてもサブエージェントに SessionStart の案内を出さない", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  for (const input of ["", '{"cwd":']) {
    const out = runWithEvent(root, "SubagentStart", input)
    expect(out?.hookSpecificOutput.hookEventName, input).toBe("SubagentStart")
    expect(out?.hookSpecificOutput.additionalContext, input).not.toContain(
      "metatron-run metatron.mjs get"
    )
  }
})

test("I25b: フォルダの文書があるときだけ、その更新も同じスキルで行うと案内する", () => {
  const root = project({
    "ARCHITECTURE.md": ARCH,
    "pkg/ARCHITECTURE.md": ARCH,
    "metatron.config.json":
      '{"version":1,"paths":{"architecture":["pkg/ARCHITECTURE.md"]}}'
  })
  expect(mustInject(root)).toContain(
    "フォルダの文書の更新も、同じスキルで行う。"
  )
})

test("I25: 正本を読めないときは理由を出し、init へ誘導しない", () => {
  if (process.getuid?.() === 0) return // root は権限に関係なく読めてしまう
  const root = project({ "ARCHITECTURE.md": ARCH })
  fs.chmodSync(path.join(root, "ARCHITECTURE.md"), 0o000)
  try {
    const content = mustInject(root)
    expect(content).toContain("を読めない")
    expect(content).not.toContain("`/metatron:init` で作成する")
    expect(content).toContain("※注意:")
  } finally {
    fs.chmodSync(path.join(root, "ARCHITECTURE.md"), 0o644)
  }
})

test("I26: 設定の値が長くても、出力は上限以内に収まる", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  write(
    root,
    "metatron.config.json",
    JSON.stringify({ version: "v".repeat(11_000) })
  )
  const content = mustInject(root)
  expect(content.length).toBeLessThanOrEqual(PLATFORM_MAX_CHARS)
  expect(content).toContain("ARCH-BODY")
})

test("I28: 正本がリポジトリの外を指すシンボリックリンクなら注入せず、警告を出して init へ誘導しない", () => {
  const root = project({})
  const secret = path.join(mkTmp(), "id_rsa")
  fs.writeFileSync(secret, ARCH, "utf8")
  fs.symlinkSync(secret, path.join(root, "ARCHITECTURE.md"))
  const content = mustInject(root)
  expect(content).not.toContain("ARCH-BODY")
  expect(content).toContain("※注意:")
  expect(content).not.toContain("`/metatron:init` で作成する")
  expect(injectSubagent(root)).toBeNull()

  // リポジトリの中を指すシンボリックリンクは今までどおり注入する。
  const inside = project({ "docs/arch.md": ARCH })
  fs.symlinkSync(
    path.join(inside, "docs/arch.md"),
    path.join(inside, "ARCHITECTURE.md")
  )
  expect(mustInject(inside)).toContain("ARCH-BODY")
})

testWithNodeImport.each([
  ["実体パスが外のファイル", "shared/arch.md", "file"],
  ["実体パスが/dev/zero", "shared/arch.md", "/dev/zero"],
  ["親のディレクトリが外のディレクトリ", "shared", "dir"]
])(
  "I29: 確かめた後に%sへのリンクに差し替わっても、外を読まずに止まらない",
  (_, swapped, kind) => {
    const outside = mkTmp()
    fs.writeFileSync(path.join(outside, "arch.md"), "SECRET-BODY", "utf8")
    const secret =
      kind === "file"
        ? path.join(outside, "arch.md")
        : kind === "dir"
          ? outside
          : kind
    const root = project({ "shared/arch.md": ARCH })
    const real = path.join(root, swapped)
    fs.symlinkSync("shared/arch.md", path.join(root, "ARCHITECTURE.md"))
    const env = { ...process.env }
    delete env.CLAUDE_PLUGIN_ROOT
    const out = runTs(HOOK, [], {
      cwd: root,
      env: {
        ...env,
        NODE_OPTIONS: `--import ${pathToFileURL(FAULT_SWAP).href}`,
        SWAP_LINK: real,
        SWAP_TARGET: secret
      },
      input: JSON.stringify({ cwd: root, hook_event_name: "SessionStart" }),
      timeout: 20_000
    })
    // 差し替えが起きたことを確かめてから、本文を見る。
    expect(fs.readlinkSync(real)).toBe(secret)
    expect(out).not.toContain("SECRET-BODY")
    expect(out).toContain("※注意:")
    expect(out).not.toContain("`/metatron:init` で作成する")
  }
)

test("I30: 正本が外のまだ無いパスを指す切れたリンクなら、未作成と扱わず読まない", () => {
  const root = project({})
  const missing = path.join(mkTmp(), "later.md")
  fs.symlinkSync(missing, path.join(root, "ARCHITECTURE.md"))
  const content = mustInject(root)
  expect(content).toContain("※注意:")
  expect(content).not.toContain("`/metatron:init` で作成する")
})

function preToolUse(
  cwd: string,
  data: string | undefined,
  input: Record<string, unknown>
): HookOutput | null {
  return run(cwd, data === undefined ? {} : { CLAUDE_PLUGIN_DATA: data }, {
    hook_event_name: "PreToolUse",
    tool_name: "run_terminal_command",
    ...input
  })
}

test("PreToolUse では、セッションごとに最初の1回だけ案内と本文を注入する", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  const data = mkTmp()
  const first = preToolUse(root, data, { session_id: "s1" })
  expect(first?.hookSpecificOutput.hookEventName).toBe("PreToolUse")
  expect(first?.hookSpecificOutput.additionalContext).toContain("ARCH-BODY")
  // メインのセッションには、SessionStart と同じ案内(CLI のパス)を載せる
  expect(first?.hookSpecificOutput.additionalContext).toContain(CLI)
  expect(preToolUse(root, data, { session_id: "s1" })).toBeNull()
  expect(preToolUse(root, data, { session_id: "s2" })).not.toBeNull()
})

test("PreToolUse で subagent_type が付いた呼び出しには、サブエージェント向けの本文を1回だけ注入する", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  const data = mkTmp()
  const input = { session_id: "sub1", subagent_type: "general-purpose" }
  const first = preToolUse(root, data, input)
  expect(first?.hookSpecificOutput.additionalContext).toContain("ARCH-BODY")
  expect(first?.hookSpecificOutput.additionalContext).not.toContain(CLI)
  expect(preToolUse(root, data, input)).toBeNull()
})

test("PreToolUse でも、injection.excludeAgentTypes に挙げた subagent_type には注入しない", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  write(
    root,
    "metatron.config.json",
    '{ "version": 1, "injection": { "excludeAgentTypes": ["explorer"] } }'
  )
  expect(
    preToolUse(root, mkTmp(), { session_id: "s1", subagent_type: "explorer" })
  ).toBeNull()
})

test("PreToolUse で記録を置けないときは注入しない", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  expect(preToolUse(root, undefined, { session_id: "s1" })).toBeNull()
  expect(preToolUse(root, mkTmp(), {})).toBeNull()
})

test("PostCompact で記録を消し、次の PreToolUse で注入し直す", () => {
  const root = project({ "ARCHITECTURE.md": ARCH })
  const data = mkTmp()
  expect(preToolUse(root, data, { session_id: "s1" })).not.toBeNull()
  expect(preToolUse(root, data, { session_id: "s1" })).toBeNull()
  expect(
    run(
      root,
      { CLAUDE_PLUGIN_DATA: data },
      {
        hook_event_name: "PostCompact",
        session_id: "s1"
      }
    )
  ).toBeNull()
  expect(preToolUse(root, data, { session_id: "s1" })).not.toBeNull()
})

// ---------------------------------------------------------------------------
// document が CLAUDE.md か AGENTS.md: 本文を注入せず、編集のたびにスキルへ誘導しない
// ---------------------------------------------------------------------------

const DIRECT_EDIT = "自由に直接編集してよい"

for (const name of ["CLAUDE.md", "AGENTS.md"]) {
  const config = JSON.stringify({ version: 1, document: name })

  test(`I31: ${name} を選ぶと、本文を載せず、直接編集してよいことと CLI を案内する`, () => {
    const content = mustInject(
      project({ "metatron.config.json": config, [name]: ARCH })
    )
    expect(content).toContain(`metatron が管理する文書は ${name} である`)
    for (const text of [
      DIRECT_EDIT,
      "metatron:updating-architecture",
      "metatron:placing-instructions",
      "get architecture"
    ])
      expect(content, text).toContain(text)
    expect(content).not.toContain("ARCH-BODY")
    expect(content).not.toContain("## 技術的前提")
    expect(content).not.toContain("SubagentStart")
  })

  test(`I32: ${name} を選ぶと、ARCHITECTURE.md が残っていてもサブエージェントに何も出さない`, () => {
    const root = project({
      "metatron.config.json": config,
      [name]: ARCH,
      "ARCHITECTURE.md": ARCH
    })
    expect(injectSubagent(root)).toBeNull()
    expect(
      preToolUse(root, mkTmp(), {
        session_id: "s1",
        subagent_type: "general-purpose"
      })
    ).toBeNull()
  })

  test(`I33: 選んだ ${name} が無ければ、init を案内する`, () => {
    const content = mustInject(project({ "metatron.config.json": config }))
    expect(content).toContain(`このプロジェクトにはまだ ${name} が無い`)
    expect(content).toContain("`/metatron:init` で作成する")
    expect(content).not.toContain(DIRECT_EDIT)
  })

  test(`I36: 選んだ ${name} が無く ARCHITECTURE.md が残っていれば、update を案内する`, () => {
    const content = mustInject(
      project({ "metatron.config.json": config, "ARCHITECTURE.md": ARCH })
    )
    expect(content).toContain("ARCHITECTURE.md を `/metatron:update` で")
    expect(content).not.toContain("/metatron:init")
  })

  test(`I37: ${name} を選び、残った ARCHITECTURE.md が外を指すリンクなら、移動を案内しない`, () => {
    const root = project({ "metatron.config.json": config })
    const outside = path.join(mkTmp(), "secret.md")
    fs.writeFileSync(outside, "secret\n")
    fs.symlinkSync(outside, path.join(root, "ARCHITECTURE.md"))
    expect(mustInject(root)).not.toContain("/metatron:update")
  })

  test(`I34: ${name} を選んで旧 rules が残っていれば、その文書への移行を案内する`, () => {
    const content = mustInject(
      project({
        "metatron.config.json": config,
        [name]: ARCH,
        ".claude/rules/metatron/conventions.md": "# 規約\n"
      })
    )
    expect(content).toContain(`/metatron:update で ${name} へ移行する`)
    expect(content).not.toContain("ARCHITECTURE")
  })
}

test("I35: document の値が不正なら、理由を添えて ARCHITECTURE.md の本文を注入する", () => {
  const content = mustInject(
    project({
      "metatron.config.json": '{ "version": 1, "document": "README.md" }',
      "ARCHITECTURE.md": ARCH
    })
  )
  expect(content).toContain('※注意: document の値("README.md")')
  expect(content).toContain("ARCH-BODY")
})
