// 契約 `harness-docs/design/2026-08-16-file-contract-freeze.md` §12(CLI の入出力規約)の検証。
// ケース ID は metatron 設計書 §13-1 の `scan.ts` / CLI 統合の表(S5・S6)に対応する。
//
// - S5: 全読み取り系サブコマンドが、どんな異常環境でも exit 0 かつ妥当な JSON を出力する。
// - S6: 書き込み系の拒否時に、非 0 終了・stdout は妥当な JSON・対象ファイルがバイト単位で不変。
//
// 加えて stage → commit の正常系を CLI 経由で通しで検証する。

import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { findSection, parseArchitecture } from "../../lib/architecture.js"
import { lockPathFor } from "../../lib/file-lock.js"
import {
  computeRecordHash,
  hashContent,
  stagingDirFor
} from "../../lib/staging.js"
import { runTs } from "../../testing/run-ts.js"
import { MAX_DIFF_LINES } from "../diff.js"
import { READ_SUBCOMMANDS, WRITE_SUBCOMMANDS } from "../main.js"
import { USAGE_LINES } from "../paths.js"

// bun test では飛ばす。故障を NODE_OPTIONS の --import で子プロセスに入れるが、bun は NODE_OPTIONS の --import を読まない
const testWithNodeImport = test.skipIf(process.versions.bun !== undefined)

const CLI = fileURLToPath(new URL("../../metatron-cli.ts", import.meta.url))
const FAULT_SWAP = fileURLToPath(
  new URL("../../testing/fault-swap-link.mjs", import.meta.url)
)

const tmpDirs: string[] = []

afterAll(() => {
  for (const dir of tmpDirs) {
    for (const target of [stagingDirFor(dir), dir]) {
      try {
        fs.rmSync(target, { recursive: true, force: true })
      } catch {
        // 後始末の失敗はテスト結果に影響させない
      }
    }
  }
})

function mkTmp(): string {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), "metatron-cli-"))
  const dir = fs.realpathSync(raw)
  tmpDirs.push(dir)
  return dir
}

function writeFile(root: string, relative: string, body: string): string {
  const abs = path.join(root, relative)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, body)
  return abs
}

interface CliRun {
  status: number
  stdout: string
  json: Record<string, unknown> | null
}

// execFileSync は非 0 終了で例外を投げる。CLI の契約は「非 0 でも stdout に JSON」なので、
// 例外に載ってくる stdout / status を取り出して同じ形で返す。
function runCli(args: string[], cwd: string): CliRun {
  let status = 0
  let stdout = ""
  try {
    stdout = runTs(CLI, args, {
      cwd,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
      encoding: "utf8"
    })
  } catch (error) {
    const failure = error as { status?: number; stdout?: string }
    status = typeof failure.status === "number" ? failure.status : -1
    stdout = String(failure.stdout ?? "")
  }
  let json: Record<string, unknown> | null = null
  try {
    json = JSON.parse(stdout) as Record<string, unknown>
  } catch {
    json = null
  }
  return { status, stdout, json }
}

function snapshot(files: string[]): Map<string, Buffer | null> {
  const out = new Map<string, Buffer | null>()
  for (const file of files) {
    try {
      out.set(file, fs.readFileSync(file))
    } catch {
      out.set(file, null)
    }
  }
  return out
}

function expectUnchanged(before: Map<string, Buffer | null>): void {
  for (const [file, buf] of before) {
    let now: Buffer | null
    try {
      now = fs.readFileSync(file)
    } catch {
      now = null
    }
    if (buf === null) {
      expect(now, `${file} が新規作成されている`).toBeNull()
      continue
    }
    expect(now, `${file} が消えている`).not.toBeNull()
    expect(
      (now as Buffer).equals(buf),
      `${file} がバイト単位で変化している`
    ).toBe(true)
  }
}

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const ARCHITECTURE = [
  "# ARCHITECTURE",
  "",
  "## システム概要",
  "",
  "概要です。",
  "",
  "```mermaid",
  "graph TD",
  "  A[App] --> B[API]",
  "```",
  "",
  "## 技術スタック",
  "",
  "- TypeScript",
  "",
  "## ドメインマップ",
  "",
  "```json metatron:domains",
  "{",
  '  "frontend": ["src/app/**"]',
  "}",
  "```",
  "",
  "## 規約",
  "",
  "規約です。",
  ""
].join("\n")

// 契約 §4-2 規則 5: ファイル終端に達してもフェンスが閉じていない。
const ARCHITECTURE_UNCLOSED = [
  "# ARCHITECTURE",
  "",
  "## システム概要",
  "",
  "```mermaid",
  "graph TD",
  "  A --> B",
  "",
  "## 規約",
  "",
  "規約です。",
  ""
].join("\n")

/** 設定と ARCHITECTURE を持つ一時プロジェクト。docRoot はこのディレクトリに固定される。 */
function project(): string {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  writeFile(root, "ARCHITECTURE.md", ARCHITECTURE)
  return root
}

function docs(root: string): { architecture: string } {
  return {
    architecture: path.join(root, "ARCHITECTURE.md")
  }
}

// ---------------------------------------------------------------------------
// S5: 読み取り系は、どんな異常環境でも exit 0 かつ妥当な JSON
// ---------------------------------------------------------------------------

const READ_INVOCATIONS: string[][] = [
  ["get", "config"],
  ["get", "architecture"],
  ["get", "architecture", "--section", "システム概要"],
  ["get", "domains"],
  ["scan"],
  ["diff-architecture"]
]

test("SC1: 全サブコマンドが usage に掲載されている", () => {
  const usage = USAGE_LINES.join("\n")
  for (const subcommand of [...READ_SUBCOMMANDS, ...WRITE_SUBCOMMANDS]) {
    expect(usage, `${subcommand} が usage に無い`).toContain(subcommand)
  }
})

test("SC2: 全書き込み系サブコマンドが cli-usage.md に掲載されている", () => {
  const reference = fs.readFileSync(
    path.resolve(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "references",
      "cli-usage.md"
    ),
    "utf8"
  )
  for (const subcommand of WRITE_SUBCOMMANDS) {
    expect(reference, `${subcommand} が cli-usage.md に無い`).toContain(
      subcommand
    )
  }
})

function expectAllReadsSucceed(root: string, label: string): void {
  for (const args of READ_INVOCATIONS) {
    const run = runCli(args, root)
    const where = `${label}: ${args.join(" ")}`
    expect(run.status, `${where} が非 0 終了した`).toBe(0)
    expect(run.json, `${where} の stdout が JSON ではない`).not.toBeNull()
    const json = run.json as Record<string, unknown>
    expect(typeof json.command, `${where} に command が無い`).toBe("string")
    expect(typeof json.ok, `${where} に ok が無い`).toBe("boolean")
  }
}

test("S5: 空ディレクトリでも読み取り系は exit 0 で JSON を返す", () => {
  expectAllReadsSucceed(mkTmp(), "空ディレクトリ")
})

test("S5: ARCHITECTURE が無い環境でも読み取り系は exit 0", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  writeFile(
    root,
    "package.json",
    JSON.stringify({ name: "sample", scripts: { test: "vitest" } })
  )
  fs.mkdirSync(path.join(root, "src", "app"), { recursive: true })
  expectAllReadsSucceed(root, "文書なし")
})

test("S5: 壊れた設定ファイルでも読み取り系は exit 0(既定値へ落ちる)", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{ これは JSON ではない")
  writeFile(root, "ARCHITECTURE.md", ARCHITECTURE)
  expectAllReadsSucceed(root, "壊れた設定")

  const run = runCli(["get", "config"], root)
  const json = run.json as Record<string, unknown>
  expect(json.ok).toBe(true)
  expect((json.warnings as string[]).length).toBeGreaterThan(0)
  const architecture = json.architecture as Record<string, unknown>
  expect(architecture.relative).toBe("ARCHITECTURE.md")
})

test("S5: 未閉フェンスの ARCHITECTURE でも読み取り系は exit 0(警告つきで継続)", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  writeFile(root, "ARCHITECTURE.md", ARCHITECTURE_UNCLOSED)
  expectAllReadsSucceed(root, "未閉フェンス")

  const run = runCli(["get", "architecture"], root)
  const json = run.json as Record<string, unknown>
  expect(json.ok).toBe(true)
  expect((json.warnings as string[]).join("\n")).toContain("フェンス")
})

// ---------------------------------------------------------------------------
// S6: 書き込み系の拒否 — 非 0 終了・妥当な JSON・ファイルはバイト単位で不変
// ---------------------------------------------------------------------------

interface Rejection {
  name: string
  args: string[]
  /** 期待する `error` の値。 */
  error: string
  /** 入力 JSON を書き出す場合の中身。`--input` は自動で付ける。 */
  input?: unknown
  /** 既定の環境ではなく未閉フェンスの ARCHITECTURE を使う。 */
  unclosed?: boolean
  /** 期待する終了コード。既定は「非 0 であること」だけを見る。 */
  status?: number
}

const REJECTIONS: Rejection[] = [
  {
    name: "stage-architecture に ADR 一覧 の本文を渡す",
    args: ["stage-architecture"],
    input: { sections: [{ heading: "ADR 一覧", body: "### ADR-001: x" }] },
    error: "unknown_heading"
  },
  {
    name: "stage-architecture に廃止済みの overview キーを渡す",
    args: ["stage-architecture"],
    input: { sections: [{ heading: "overview", body: "概要" }] },
    error: "retired_overview_key"
  },
  {
    name: "stage-architecture に未知の見出しを渡す",
    args: ["stage-architecture"],
    input: { sections: [{ heading: "自作セクション", body: "本文" }] },
    error: "unknown_heading"
  },
  {
    name: "stage-architecture に壊れたドメインマップを渡す",
    args: ["stage-architecture"],
    input: {
      sections: [
        {
          heading: "ドメインマップ",
          body: '```json metatron:domains\n{ "frontend": }\n```'
        }
      ]
    },
    error: "invalid_domains"
  },
  {
    name: "未閉フェンスの ARCHITECTURE への stage-architecture",
    args: ["stage-architecture"],
    input: { sections: [{ heading: "技術スタック", body: "- 新しい依存" }] },
    error: "unclosed_fence",
    unclosed: true
  },
  {
    name: "stage-architecture に存在しない節の remove を渡す",
    args: ["stage-architecture"],
    input: { sections: [{ heading: "テスト方針", remove: true }] },
    error: "section_not_found"
  },
  {
    name: "stage-architecture に body と remove を同時に渡す",
    args: ["stage-architecture"],
    input: {
      sections: [{ heading: "システム概要", body: "本文", remove: true }]
    },
    error: "invalid_input"
  },
  {
    name: "commit-architecture に未知の stagingId",
    args: [
      "commit-architecture",
      "--staging-id",
      "00000000-0000-4000-8000-000000000000"
    ],
    error: "unknown_id"
  },
  {
    name: "commit-architecture に stagingId 無し",
    args: ["commit-architecture"],
    error: "missing_staging_id",
    status: 2
  }
]

test("S6: 書き込み系の拒否は非 0 終了・妥当な JSON・ファイル不変", () => {
  for (const [index, rejection] of REJECTIONS.entries()) {
    const root = mkTmp()
    writeFile(root, "metatron.config.json", "{}")
    writeFile(
      root,
      "ARCHITECTURE.md",
      rejection.unclosed === true ? ARCHITECTURE_UNCLOSED : ARCHITECTURE
    )
    const { architecture } = docs(root)
    const before = snapshot([architecture])

    const args = [...rejection.args]
    if (rejection.input !== undefined) {
      const inputPath = writeFile(
        root,
        `input-${index}.json`,
        JSON.stringify(rejection.input)
      )
      args.push("--input", inputPath)
    }

    const run = runCli(args, root)
    expect(run.status, `${rejection.name}: exit 0 で通ってしまった`).not.toBe(0)
    if (rejection.status !== undefined) {
      expect(run.status, rejection.name).toBe(rejection.status)
    }
    expect(
      run.json,
      `${rejection.name}: stdout が JSON ではない`
    ).not.toBeNull()
    const json = run.json as Record<string, unknown>
    expect(json.ok, rejection.name).toBe(false)
    expect(json.error, rejection.name).toBe(rejection.error)
    expect(typeof json.message, rejection.name).toBe("string")
    if (args[0].startsWith("stage-")) {
      expect(json.stagingId ?? null, rejection.name).toBeNull()
    }
    expectUnchanged(before)
  }
})

// ---------------------------------------------------------------------------
// stage → commit の正常系(CLI 経由の通し)
// ---------------------------------------------------------------------------

test("stage-architecture → commit-architecture で対象セクションだけが差し替わる", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  const architecture = writeFile(root, "ARCHITECTURE.md", ARCHITECTURE)
  const inputPath = writeFile(
    root,
    "stage.json",
    JSON.stringify({
      sections: [{ heading: "技術スタック", body: "- TypeScript\n- Node.js" }],
      reason: "依存の追加を反映"
    })
  )

  const beforeBuf = fs.readFileSync(architecture)
  const staged = runCli(["stage-architecture", "--input", inputPath], root)
  expect(staged.status).toBe(0)
  const stagedJson = staged.json as Record<string, unknown>
  expect(stagedJson.ok).toBe(true)
  expect(stagedJson.valid).toBe(true)
  expect(typeof stagedJson.stagingId).toBe("string")
  expect(stagedJson.next).toBe(
    `metatron-run metatron.mjs commit-architecture --staging-id ${stagedJson.stagingId as string}`
  )
  const diff = stagedJson.diff as Record<string, unknown>
  expect(diff.unified as string).toContain("+- Node.js")

  // stage は書き込まない。
  expect(fs.readFileSync(architecture).equals(beforeBuf)).toBe(true)

  const committed = runCli(
    ["commit-architecture", "--staging-id", stagedJson.stagingId as string],
    root
  )
  expect(committed.status).toBe(0)
  const committedJson = committed.json as Record<string, unknown>
  expect(committedJson.ok).toBe(true)
  expect(committedJson.written).toBe(true)
  expect(committedJson.path).toBe(architecture)

  const after = fs.readFileSync(architecture, "utf8")
  const beforeDoc = parseArchitecture(beforeBuf.toString("utf8"))
  const afterDoc = parseArchitecture(after)

  expect(findSection(afterDoc, "技術スタック")?.body).toContain("- Node.js")
  // 対象セクション以外はバイト単位で不変。
  expect(afterDoc.preamble).toBe(beforeDoc.preamble)
  for (const heading of ["システム概要", "ドメインマップ", "規約"]) {
    expect(
      findSection(afterDoc, heading)?.raw,
      `${heading} が変化している`
    ).toBe(findSection(beforeDoc, heading)?.raw)
  }

  // 単回使用: 同じ stagingId での再 commit は失敗する。
  const again = runCli(
    ["commit-architecture", "--staging-id", stagedJson.stagingId as string],
    root
  )
  expect(again.status).not.toBe(0)
  expect((again.json as Record<string, unknown>).error).toBe("already_used")
})

// ---------------------------------------------------------------------------
// 巨大な文書での diff の省略
//
// 上限を超えると `diff.unified` は案内文だけになる。呼び出し元が「提示できる差分が
// 返っていない」ことを機械的に判別できなければ、省略されたまま承認を求めてしまう。
// ---------------------------------------------------------------------------

function stackLines(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `- dep-${String(index).padStart(4, "0")}`
  )
}

function architectureWithStack(stack: readonly string[]): string {
  return [
    "# ARCHITECTURE",
    "",
    "## システム概要",
    "",
    "概要です。",
    "",
    "## 技術スタック",
    "",
    ...stack,
    "",
    "## 規約",
    "",
    "規約です。",
    ""
  ].join("\n")
}

// CLI の行数え(末尾の改行 1 個は行として数えない)に合わせる。
function lineCount(text: string): number {
  return text.replace(/\n$/, "").split("\n").length
}

function stageDiff(root: string, input: unknown): Record<string, unknown> {
  const inputPath = writeFile(root, "stage.json", JSON.stringify(input))
  const staged = runCli(["stage-architecture", "--input", inputPath], root)
  expect(staged.status, staged.stdout).toBe(0)
  const json = staged.json as Record<string, unknown>
  expect(json.ok).toBe(true)
  return json.diff as Record<string, unknown>
}

test("MAX_DIFF_LINES を超える文書では diff の省略が機械的に判別できる", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  const stack = stackLines(MAX_DIFF_LINES + 100)
  const before = architectureWithStack(stack)
  expect(lineCount(before)).toBeGreaterThan(MAX_DIFF_LINES)
  writeFile(root, "ARCHITECTURE.md", before)

  const diff = stageDiff(root, {
    sections: [{ heading: "技術スタック", body: "- TypeScript\n- Node.js" }],
    reason: "依存の整理"
  })

  expect(diff.truncated, "省略されたことが出力から判別できない").toBe(true)
  expect(typeof diff.truncatedReason, "省略の理由が返っていない").toBe("string")
  expect(diff.beforeLines).toBe(lineCount(before))
  expect(diff.afterLines).toBeGreaterThan(0)
  expect(diff.maxLines).toBe(MAX_DIFF_LINES)
})

test("diff が省略されても sections には完全な before / after が残る", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  const stack = stackLines(MAX_DIFF_LINES + 100)
  writeFile(root, "ARCHITECTURE.md", architectureWithStack(stack))

  const diff = stageDiff(root, {
    sections: [{ heading: "技術スタック", body: "- TypeScript\n- Node.js" }]
  })

  expect(diff.truncated).toBe(true)
  const sections = diff.sections as {
    heading: string
    before: string | null
    after: string | null
  }[]
  const section = sections.find((entry) => entry.heading === "技術スタック")
  expect(section, "対象セクションが sections に無い").toBeDefined()
  const body = section?.before ?? ""
  // 代替提示の材料になるのは全文だけ。先頭と末尾の両方が欠けていないことを見る。
  expect(body).toContain(stack[0])
  expect(body).toContain(stack[stack.length - 1])
  expect(lineCount(body)).toBeGreaterThanOrEqual(stack.length)
  expect(section?.after ?? "").toContain("- Node.js")
})

test("MAX_DIFF_LINES 以下なら省略されず unified がそのまま返る", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  const stack = stackLines(MAX_DIFF_LINES - 200)
  const before = architectureWithStack(stack)
  expect(lineCount(before)).toBeLessThanOrEqual(MAX_DIFF_LINES)
  writeFile(root, "ARCHITECTURE.md", before)

  const diff = stageDiff(root, {
    sections: [
      { heading: "技術スタック", body: [...stack, "- dep-added"].join("\n") }
    ]
  })

  expect(diff.truncated, "省略していないのに truncated が立っている").toBe(
    false
  )
  expect(diff.truncatedReason).toBeNull()
  expect(diff.beforeLines).toBe(lineCount(before))
  expect(diff.unified as string).toContain("+- dep-added")
})

test("S9: 廃止した種別の staging は commit-architecture が受け付けず、対象ファイルは不変", () => {
  const root = project()
  const archPath = path.join(root, "ARCHITECTURE.md")
  const before = fs.readFileSync(archPath, "utf8")

  // 改修前の stage-adr が残した staging を模す。recordHash も打ち直し、改竄ではなく
  // 廃止した種別として unknown_id で拒否されることを確かめる。
  const archInput = writeFile(
    root,
    "a.json",
    JSON.stringify({
      sections: [{ heading: "システム概要", body: "新しい概要。" }]
    })
  )
  const staged = runCli(["stage-architecture", "--input", archInput], root)
  const stagingId = (staged.json as Record<string, unknown>).stagingId as string
  const recordPath = path.join(stagingDirFor(root), `${stagingId}.json`)
  const record = JSON.parse(fs.readFileSync(recordPath, "utf8"))
  const legacy = { ...record, kind: "adr" }
  legacy.recordHash = computeRecordHash(legacy)
  fs.writeFileSync(recordPath, JSON.stringify(legacy))

  const run = runCli(["commit-architecture", "--staging-id", stagingId], root)
  expect(run.status).toBe(1)
  expect(run.json).toMatchObject({ ok: false, error: "unknown_id" })
  expect(fs.readFileSync(archPath, "utf8")).toBe(before)
})

test("S12: ロックが取られている間、commit-architecture は lock_timeout で失敗し、書き換えない", () => {
  const root = project()
  const archPath = path.join(root, "ARCHITECTURE.md")
  const before = fs.readFileSync(archPath, "utf8")
  const input = writeFile(
    root,
    "a.json",
    JSON.stringify({
      sections: [{ heading: "システム概要", body: "新しい概要。" }]
    })
  )
  const staged = runCli(["stage-architecture", "--input", input], root)
  const stagingId = (staged.json as Record<string, unknown>).stagingId as string
  fs.writeFileSync(lockPathFor(archPath), "held\n")

  const run = runCli(["commit-architecture", "--staging-id", stagingId], root)
  expect(run.status).toBe(1)
  expect(run.json).toMatchObject({ ok: false, error: "lock_timeout" })
  expect(fs.readFileSync(archPath, "utf8")).toBe(before)

  // ロックが外れれば、同じ staging で書き込める。
  fs.rmSync(lockPathFor(archPath))
  const ok = runCli(["commit-architecture", "--staging-id", stagingId], root)
  expect(ok.status).toBe(0)
})

test("S13: 廃止したサブコマンドは unknown_subcommand で終了コード 2、get の対象は unknown_target で終了コード 0", () => {
  const root = project()
  const before = snapshot([path.join(root, "ARCHITECTURE.md")])
  for (const subcommand of [
    "stage-adr",
    "stage-gotcha",
    "commit-gotchas",
    "init-gotchas",
    "append-gotcha",
    "tag-gotcha",
    "scan-adr-candidates",
    "shrink-adr-candidate",
    "scan-gotcha-candidates",
    "remove-gotcha-candidate"
  ]) {
    const run = runCli([subcommand], root)
    expect(run.status, subcommand).toBe(2)
    expect(run.json, subcommand).toMatchObject({
      ok: false,
      error: "unknown_subcommand"
    })
  }
  for (const target of ["adr", "gotchas", "gotchas-template"]) {
    const run = runCli(["get", target], root)
    expect(run.status, target).toBe(0)
    expect(run.json, target).toMatchObject({
      ok: false,
      error: "unknown_target"
    })
  }
  expectUnchanged(before)
})

test("S14: get config は gotchas と features を返さず、案内は残るサブコマンドだけ", () => {
  const root = project()
  const run = runCli(["get", "config"], root)
  const json = run.json as Record<string, unknown>
  expect(json.gotchas).toBeUndefined()
  expect(json.features).toBeUndefined()
  expect(Object.keys(json.cli as Record<string, unknown>).sort()).toEqual([
    "command",
    "commitArchitecture",
    "initConfig",
    "moveArchitecture",
    "path",
    "stageArchitecture"
  ])
  const cli = json.cli as Record<string, string>
  expect(cli.command).toBe("metatron-run metatron.mjs")
  expect(cli.stageArchitecture).toBe(
    "metatron-run metatron.mjs stage-architecture --input <path>"
  )
  expect(cli.commitArchitecture).toBe(
    "metatron-run metatron.mjs commit-architecture --staging-id <id>"
  )
  expect(Object.keys(json.inputSchemas as Record<string, unknown>)).toEqual([
    "stage-architecture"
  ])
})

test("S15: 残った ## ADR 一覧 は diff-architecture が legacy_section を出し、stage-architecture の remove で消せる", () => {
  const root = project()
  const archPath = path.join(root, "ARCHITECTURE.md")
  const original = fs.readFileSync(archPath, "utf8")
  fs.writeFileSync(
    archPath,
    `${original.replace(/\n+$/, "")}\n\n## ADR 一覧\n\n### ADR-001: 古い判断\n`
  )

  const diff = runCli(["diff-architecture"], root)
  const findings = (diff.json as Record<string, unknown>).findings as {
    kind: string
    section: string
  }[]
  expect(findings).toContainEqual(
    expect.objectContaining({ kind: "legacy_section", section: "ADR 一覧" })
  )

  const input = writeFile(
    root,
    "remove.json",
    JSON.stringify({ sections: [{ heading: "ADR 一覧", remove: true }] })
  )
  const staged = runCli(["stage-architecture", "--input", input], root)
  expect(staged.status, staged.stdout).toBe(0)
  const stagingId = (staged.json as Record<string, unknown>).stagingId as string
  const committed = runCli(
    ["commit-architecture", "--staging-id", stagingId],
    root
  )
  expect(committed.status, committed.stdout).toBe(0)
  const after = fs.readFileSync(archPath, "utf8")
  expect(after).not.toContain("## ADR 一覧")
  expect(after.replace(/\n+$/, "")).toBe(original.replace(/\n+$/, ""))
})

test("S16: get architecture と stage-architecture は行数を返し、200 行を超えたときだけ警告する", () => {
  for (const eol of ["\n", "\r\n"]) {
    for (const total of [200, 201]) {
      const root = project()
      // タイトル・空行・見出し・空行で 4 行。残りを本文の行で埋める。
      const body = Array.from(
        { length: total - 4 },
        (_, i) => `- 行 ${String(i)}`
      )
      const text = [
        "# ARCHITECTURE",
        "",
        "## テスト方針",
        "",
        ...body,
        ""
      ].join(eol)
      writeFile(root, "ARCHITECTURE.md", text)
      const over = total > 200

      const got = runCli(["get", "architecture"], root).json as Record<
        string,
        unknown
      >
      expect(got.lineCount, eol).toBe(total)
      expect(got.lineLimit).toBe(200)
      const getWarnings = got.warnings as string[]
      expect(getWarnings.some((w) => w.includes("目安の 200 行"))).toBe(over)

      const input = writeFile(
        root,
        "same.json",
        JSON.stringify({
          sections: [{ heading: "テスト方針", body: body.join("\n") }]
        })
      )
      const staged = runCli(["stage-architecture", "--input", input], root)
        .json as Record<string, unknown>
      expect(staged.lineCount, eol).toBe(total)
      expect(
        (staged.diff as Record<string, unknown>).afterLines,
        "diff と同じ数え方"
      ).toBe(total)
      const stageWarnings = staged.warnings as string[]
      expect(stageWarnings.some((w) => w.includes("目安の 200 行"))).toBe(over)
    }
  }
})

test("S10: get config は rules を返さず、stage-rules / commit-rules / get rules は未知のコマンドになる", () => {
  const root = project()
  const config = runCli(["get", "config"], root)
  expect(config.status).toBe(0)
  expect((config.json as Record<string, unknown>).rules).toBeUndefined()

  for (const args of [
    ["stage-rules", "--input", "x.json"],
    ["commit-rules", "--staging-id", "x"]
  ]) {
    expect(runCli(args, root).status, args[0]).not.toBe(0)
  }
  const get = runCli(["get", "rules"], root)
  expect((get.json as Record<string, unknown>).error).toBe("unknown_target")
})

test("S11: 禁止事項・テスト方針が無い ARCHITECTURE で diff-architecture が section_missing を出し、規約は出さない", () => {
  const root = project()
  writeFile(
    root,
    "ARCHITECTURE.md",
    "# ARCHITECTURE\n\n## システム概要\n\n概要。\n\n## コマンド定義\n\n| 種別 | コマンド |\n| --- | --- |\n| test | `pnpm test` |\n"
  )

  const r = runCli(["diff-architecture"], root)
  expect(r.status).toBe(0)
  const findings = (r.json as Record<string, unknown>).findings as {
    kind: string
    section?: string
  }[]
  const missing = findings
    .filter((f) => f.kind === "section_missing")
    .map((f) => f.section)
  expect(missing).toContain("禁止事項")
  expect(missing).toContain("変更時の追随")
  expect(missing).toContain("テスト方針")
  expect(missing).not.toContain("規約")
  expect(missing).not.toContain("保護パス")
})

test("IC1: init-config は metatron.config.json が無ければ最小の設定を作り、あれば書き換えない", () => {
  const root = mkTmp()
  fs.mkdirSync(path.join(root, ".git"))
  const created = runCli(["init-config"], root)
  expect(created.status).toBe(0)
  expect(created.json).toMatchObject({ configCreated: true, written: true })
  expect(
    JSON.parse(fs.readFileSync(path.join(root, "metatron.config.json"), "utf8"))
  ).toStrictEqual({ version: 1 })

  writeFile(root, "metatron.config.json", "{}")
  const again = runCli(["init-config"], root)
  expect(again.status).toBe(0)
  expect(again.json).toMatchObject({ configCreated: false, written: false })
  expect(fs.readFileSync(path.join(root, "metatron.config.json"), "utf8")).toBe(
    "{}"
  )
})

test("MV1: move-architecture は docs/ARCHITECTURE.md を正本へ移す", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  writeFile(root, "docs/ARCHITECTURE.md", ARCHITECTURE)
  const config = runCli(["get", "config"], root).json as Record<string, unknown>
  expect(config.migrationCandidates).toStrictEqual(["docs/ARCHITECTURE.md"])

  const moved = runCli(
    ["move-architecture", "--from", "docs/ARCHITECTURE.md"],
    root
  )
  expect(moved.status).toBe(0)
  expect(moved.json).toMatchObject({
    from: "docs/ARCHITECTURE.md",
    to: "ARCHITECTURE.md",
    configUpdated: false
  })
  expect(fs.readFileSync(path.join(root, "ARCHITECTURE.md"), "utf8")).toBe(
    ARCHITECTURE
  )
  expect(fs.existsSync(path.join(root, "docs/ARCHITECTURE.md"))).toBe(false)
})

test("MV2: 挙げたフォルダの文書を移したら paths.architecture から外す", () => {
  for (const [architecture, expected] of [
    ["harness-docs/ARCHITECTURE.md", { version: 1 }],
    [
      ["harness-docs/ARCHITECTURE.md", "pkg/ARCHITECTURE.md"],
      { version: 1, paths: { architecture: ["pkg/ARCHITECTURE.md"] } }
    ]
  ] as const) {
    const root = mkTmp()
    writeFile(
      root,
      "metatron.config.json",
      JSON.stringify({ version: 1, paths: { architecture } })
    )
    writeFile(root, "harness-docs/ARCHITECTURE.md", ARCHITECTURE)
    const moved = runCli(
      ["move-architecture", "--from", "harness-docs/ARCHITECTURE.md"],
      root
    )
    expect(moved.status, JSON.stringify(architecture)).toBe(0)
    expect(moved.json).toMatchObject({ configUpdated: true })
    expect(
      JSON.parse(
        fs.readFileSync(path.join(root, "metatron.config.json"), "utf8")
      )
    ).toStrictEqual(expected)
  }
})

test("MV3: move-architecture は候補でないファイルと、正本が既にあるときを拒否する", () => {
  const root = project()
  writeFile(root, "notes/A.md", "# メモ\n")
  const notCandidate = runCli(
    ["move-architecture", "--from", "notes/A.md"],
    root
  )
  expect(notCandidate.status).not.toBe(0)
  expect(notCandidate.json).toMatchObject({ error: "not_a_candidate" })
  expect(fs.existsSync(path.join(root, "notes/A.md"))).toBe(true)

  writeFile(root, "docs/ARCHITECTURE.md", "# 旧\n")
  const exists = runCli(
    ["move-architecture", "--from", "docs/ARCHITECTURE.md"],
    root
  )
  // ルートに正本があるので docs は候補だが、上書きしない。
  expect(exists.status).not.toBe(0)
  expect(exists.json).toMatchObject({ error: "architecture_exists" })
  expect(fs.readFileSync(path.join(root, "docs/ARCHITECTURE.md"), "utf8")).toBe(
    "# 旧\n"
  )

  const noFlag = runCli(["move-architecture"], root)
  expect(noFlag.status).toBe(2)
  expect(noFlag.json).toMatchObject({ error: "invalid_option" })
})

test("MV4: 候補が symlink でも中身を正本へ写し、移した後は移動の警告を返さない", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  writeFile(root, "shared/arch.md", ARCHITECTURE)
  fs.mkdirSync(path.join(root, "docs"), { recursive: true })
  fs.symlinkSync("../shared/arch.md", path.join(root, "docs/ARCHITECTURE.md"))
  const moved = runCli(
    ["move-architecture", "--from", "docs/ARCHITECTURE.md"],
    root
  )
  expect(moved.status).toBe(0)
  expect(moved.json).toMatchObject({ warnings: [] })
  const target = path.join(root, "ARCHITECTURE.md")
  expect(fs.lstatSync(target).isSymbolicLink()).toBe(false)
  expect(fs.readFileSync(target, "utf8")).toBe(ARCHITECTURE)
  expect(fs.existsSync(path.join(root, "docs/ARCHITECTURE.md"))).toBe(false)
})

test("MV5: 未知の version の設定は書き換えない", () => {
  const root = mkTmp()
  const config =
    '{"version":2,"paths":{"architecture":"docs/ARCHITECTURE.md"},"n":1.0}'
  writeFile(root, "metatron.config.json", config)
  writeFile(root, "docs/ARCHITECTURE.md", ARCHITECTURE)
  const moved = runCli(
    ["move-architecture", "--from", "docs/ARCHITECTURE.md"],
    root
  )
  expect(moved.status).toBe(0)
  expect(moved.json).toMatchObject({ configUpdated: false })
  expect(fs.readFileSync(path.join(root, "metatron.config.json"), "utf8")).toBe(
    config
  )
})

test("MV6: リポジトリの外を指す symlink の候補は写さずに拒否する", () => {
  const outside = mkTmp()
  writeFile(outside, "secret.md", "秘密\n")
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  fs.mkdirSync(path.join(root, "docs"), { recursive: true })
  fs.symlinkSync(
    path.join(outside, "secret.md"),
    path.join(root, "docs/ARCHITECTURE.md")
  )
  const moved = runCli(
    ["move-architecture", "--from", "docs/ARCHITECTURE.md"],
    root
  )
  expect(moved.status).not.toBe(0)
  expect(moved.json).toMatchObject({ error: "source_outside_root" })
  expect(fs.existsSync(path.join(root, "ARCHITECTURE.md"))).toBe(false)
})

test("MV7: 0.6 の独自の名前の正本も、ルートが無ければ移して設定から外し、字下げを保つ", () => {
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    '{\n    "version": 1,\n    "paths": {\n        "architecture": "design/arch.md",\n        "rulesDir": "x"\n    }\n}\n'
  )
  writeFile(root, "design/arch.md", ARCHITECTURE)
  const config = runCli(["get", "config"], root).json as Record<string, unknown>
  expect(config.migrationCandidates).toStrictEqual(["design/arch.md"])
  const moved = runCli(["move-architecture", "--from", "design/arch.md"], root)
  expect(moved.status).toBe(0)
  expect(moved.json).toMatchObject({ configUpdated: true, stillListed: false })
  expect(fs.readFileSync(path.join(root, "metatron.config.json"), "utf8")).toBe(
    '{\n    "version": 1,\n    "paths": {\n        "rulesDir": "x"\n    }\n}\n'
  )
})

test("MV8: 候補でも拡張子が .md でない移動元は not_markdown で拒否し、何も変えない", () => {
  const root = mkTmp()
  const configText =
    '{ "version": 1, "paths": { "architecture": "src/index.ts" } }\n'
  writeFile(root, "metatron.config.json", configText)
  writeFile(root, "src/index.ts", "export {}\n")
  const config = runCli(["get", "config"], root).json as Record<string, unknown>
  expect(config.migrationCandidates).toStrictEqual(["src/index.ts"])
  const moved = runCli(["move-architecture", "--from", "src/index.ts"], root)
  expect(moved.status).not.toBe(0)
  expect(moved.json).toMatchObject({ error: "not_markdown", written: false })
  expect(fs.readFileSync(path.join(root, "src/index.ts"), "utf8")).toBe(
    "export {}\n"
  )
  expect(fs.existsSync(path.join(root, "ARCHITECTURE.md"))).toBe(false)
  expect(fs.readFileSync(path.join(root, "metatron.config.json"), "utf8")).toBe(
    configText
  )
})

test("IC2: 設定ファイルの場所に切れた symlink があれば、作れないものとして失敗する", () => {
  const root = mkTmp()
  fs.mkdirSync(path.join(root, ".git"))
  fs.symlinkSync(
    path.join(root, "nowhere.json"),
    path.join(root, "metatron.config.json")
  )
  const r = runCli(["init-config"], root)
  expect(r.status).not.toBe(0)
  expect(r.json).toMatchObject({ error: "write_failed" })
})

// ---------------------------------------------------------------------------
// --architecture: フォルダの文書を対象にする
// ---------------------------------------------------------------------------

const FOLDER_DOC = "pkg/ARCHITECTURE.md"

/** ルートの文書と、paths.architecture に挙げたフォルダの文書を持つ一時プロジェクト。 */
function folderProject(): string {
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    JSON.stringify({ version: 1, paths: { architecture: [FOLDER_DOC] } })
  )
  writeFile(root, "ARCHITECTURE.md", ARCHITECTURE)
  writeFile(
    root,
    FOLDER_DOC,
    "# ARCHITECTURE\n\n## システム概要\n\npkg の概要です。\n"
  )
  return root
}

test("AT1: get architecture と get domains は --architecture の文書を読み、省くとルートを読む", () => {
  const root = folderProject()
  const folder = runCli(
    [
      "get",
      "architecture",
      "--section",
      "システム概要",
      "--architecture",
      FOLDER_DOC
    ],
    root
  )
  expect(folder.status).toBe(0)
  expect(folder.json?.path).toBe(path.join(root, FOLDER_DOC))
  expect(
    String((folder.json?.section as { body?: string } | undefined)?.body).trim()
  ).toBe("pkg の概要です。")

  const rootDoc = runCli(["get", "architecture"], root)
  expect(rootDoc.json?.path).toBe(path.join(root, "ARCHITECTURE.md"))

  const domains = runCli(["get", "domains", "--architecture", FOLDER_DOC], root)
  expect(domains.status).toBe(0)
  expect(domains.json?.path).toBe(path.join(root, FOLDER_DOC))
})

test("AT2: 挙げていない文書は、読み取りでは exit 0、stage では exit 2 で拒否する", () => {
  const root = folderProject()
  writeFile(root, "other/ARCHITECTURE.md", "# ARCHITECTURE\n")
  for (const args of [
    ["get", "architecture"],
    ["get", "domains"],
    ["diff-architecture"]
  ]) {
    for (const value of [
      "other/ARCHITECTURE.md",
      path.join(root, FOLDER_DOC)
    ]) {
      const result = runCli([...args, "--architecture", value], root)
      expect(result.status, args.join(" ")).toBe(0)
      expect(result.json?.ok).toBe(false)
      expect(result.json?.error).toBe("unknown_architecture")
    }
  }

  const input = writeFile(
    root,
    "input.json",
    JSON.stringify({ sections: [{ heading: "システム概要", body: "x" }] })
  )
  const before = snapshot([path.join(root, "other/ARCHITECTURE.md")])
  const staged = runCli(
    [
      "stage-architecture",
      "--input",
      input,
      "--architecture",
      "other/ARCHITECTURE.md"
    ],
    root
  )
  expect(staged.status).toBe(2)
  expect(staged.json?.error).toBe("unknown_architecture")
  expectUnchanged(before)
})

test("AT3: stage と commit はフォルダの文書だけを書き換え、commit の --architecture は staging と照らす", () => {
  const root = folderProject()
  const input = writeFile(
    root,
    "input.json",
    JSON.stringify({
      sections: [{ heading: "システム概要", body: "新しい概要です。" }]
    })
  )
  const rootBefore = snapshot([path.join(root, "ARCHITECTURE.md")])
  const staged = runCli(
    ["stage-architecture", "--input", input, "--architecture", FOLDER_DOC],
    root
  )
  expect(staged.status).toBe(0)
  expect(staged.json?.path).toBe(path.join(root, FOLDER_DOC))
  expect(
    String((staged.json?.diff as { unified?: string } | undefined)?.unified)
  ).toContain(`--- ${FOLDER_DOC} (現行)`)
  const stagingId = String(staged.json?.stagingId)

  const mismatch = runCli(
    [
      "commit-architecture",
      "--staging-id",
      stagingId,
      "--architecture",
      "ARCHITECTURE.md"
    ],
    root
  )
  expect(mismatch.status).toBe(2)
  expect(mismatch.json?.error).toBe("architecture_mismatch")

  const committed = runCli(
    [
      "commit-architecture",
      "--staging-id",
      stagingId,
      "--architecture",
      FOLDER_DOC
    ],
    root
  )
  expect(committed.status).toBe(0)
  expect(fs.readFileSync(path.join(root, FOLDER_DOC), "utf8")).toContain(
    "新しい概要です。"
  )
  expectUnchanged(rootBefore)
})

test("AT4: diff-architecture はフォルダの文書をそのフォルダを基準に走査する", () => {
  const root = folderProject()
  writeFile(root, "pkg/src/index.ts", "export const a = 1\n")
  const result = runCli(
    ["diff-architecture", "--architecture", FOLDER_DOC],
    root
  )
  expect(result.status).toBe(0)
  expect(result.json?.root).toBe(path.join(root, "pkg"))
  expect(
    (result.json?.architecture as { path?: string } | undefined)?.path
  ).toBe(path.join(root, FOLDER_DOC))

  const scanned = runCli(["scan", "--architecture", FOLDER_DOC], root)
  expect(scanned.status).toBe(0)
  expect(scanned.json?.root).toBe(path.join(root, "pkg"))
  const unknown = runCli(
    ["scan", "--architecture", "other/ARCHITECTURE.md"],
    root
  )
  expect(unknown.status).toBe(0)
  expect(unknown.json?.error).toBe("unknown_architecture")
})

test("AT5: commit は staging を読む前に --architecture を検査し、未作成のフォルダの文書は --architecture 付きの stage を案内する", () => {
  const root = folderProject()
  const unknown = runCli(
    [
      "commit-architecture",
      "--staging-id",
      "missing",
      "--architecture",
      "other/ARCHITECTURE.md"
    ],
    root
  )
  expect(unknown.status).toBe(2)
  expect(unknown.json?.error).toBe("unknown_architecture")

  fs.rmSync(path.join(root, FOLDER_DOC))
  const missing = runCli(
    ["get", "architecture", "--architecture", FOLDER_DOC],
    root
  )
  expect(missing.json?.error).toBe("not_created")
  expect(String(missing.json?.message)).toContain(
    `stage-architecture --architecture ${FOLDER_DOC}`
  )
})

// ---------------------------------------------------------------------------
// diff.sections[].subsections(小見出しごとの差分)
// ---------------------------------------------------------------------------

interface SubsectionOut {
  heading: string | null
  before: string | null
  after: string | null
  changed: boolean
  unified: string
  truncated: boolean
}

function stageSubsections(
  beforeBody: string,
  afterBody: string
): SubsectionOut[] {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  writeFile(
    root,
    "ARCHITECTURE.md",
    `# ARCHITECTURE\n\n## システム概要\n\n${beforeBody}\n## 規約\n\n規約です。\n`
  )
  const diff = stageDiff(root, {
    sections: [{ heading: "システム概要", body: afterBody }]
  })
  const sections = diff.sections as {
    heading: string
    subsections: SubsectionOut[]
  }[]
  return sections.find((s) => s.heading === "システム概要")?.subsections ?? []
}

test("小見出しの構成が同じなら、変えた小見出しだけが changed と unified を持つ", () => {
  const subs = stageSubsections(
    "### A\na1\n\n### B\nb1\n",
    "### A\na1\n\n### B\nb2\n"
  )
  expect(subs.map((s) => [s.heading, s.changed])).toEqual([
    ["A", false],
    ["B", true]
  ])
  expect(subs[0].unified).toBe("")
  expect(subs[1].unified).toContain("+b2")
  expect(subs[1].unified).toContain("システム概要 / B (現行)")
  expect(subs[1].truncated).toBe(false)
})

test("小見出しの無いセクションを小見出しで分けると、セクション全体の単位を 1 つ返す", () => {
  const subs = stageSubsections(
    "- a\n- b\n",
    "概要。\n\n### A\n\n- a\n\n### B\n\n- b\n"
  )
  expect(subs).toHaveLength(1)
  expect(subs[0]).toMatchObject({ heading: null, changed: true })
  expect(subs[0].before?.trim()).toBe("- a\n- b")
  expect(subs[0].unified).toContain("システム概要 (現行)")
  expect(subs[0].unified).toContain("+### A")
})

test("小見出しの追加・削除・改名・並べ替えは、セクション全体の単位を 1 つ返す", () => {
  const cases: [string, string][] = [
    ["### A\na\n", "### A\na\n\n### B\nb\n"],
    ["### A\na\n\n### B\nb\n", "### A\na\n"],
    ["### A\na\n", "### A2\na\n"],
    ["### A\na\n\n### B\nb\n", "### B\nb\n\n### A\na\n"],
    ["### A\na\n", "前置き\n\n### A\na\n"]
  ]
  for (const [before, after] of cases) {
    const subs = stageSubsections(before, after)
    expect(subs, `${before} → ${after}`).toHaveLength(1)
    expect(subs[0]).toMatchObject({ heading: null, changed: true })
    expect(subs[0].unified).not.toBe("")
  }
})

test("冒頭の散文を持つ同じ構成のセクションは、(冒頭) と小見出しを組にする", () => {
  const subs = stageSubsections("前置き\n### A\na\n", "前置き2\n### A\na\n")
  expect(subs.map((s) => [s.heading, s.changed])).toEqual([
    [null, true],
    ["A", false]
  ])
  expect(subs[0].unified).toContain("システム概要 / (冒頭) (現行)")
})

test("行数の上限を超える小見出しは truncated になり、before / after に全文が残る", () => {
  const big = (tag: string) =>
    Array.from({ length: 1600 }, (_, i) => `- ${tag}${i}`).join("\n")
  const subs = stageSubsections(`### A\n${big("x")}\n`, `### A\n${big("y")}\n`)
  expect(subs).toHaveLength(1)
  expect(subs[0].changed).toBe(true)
  expect(subs[0].truncated).toBe(true)
  expect(subs[0].after).toContain("- y1599")
  expect(subs[0].before).toContain("- x1599")
})

test("最後でない小見出しの空行だけの差も changed にする", () => {
  const subs = stageSubsections(
    "### A\na\n\n### B\nb\n",
    "### A\na\n\n\n\n### B\nb\n"
  )
  expect(subs.map((s) => [s.heading, s.changed])).toEqual([
    ["A", true],
    ["B", false]
  ])
})

test("小見出しの行の空白だけの差も changed にする", () => {
  const subs = stageSubsections(
    "### A\na\n\n### B\nb\n",
    "### A   \na\n\n### B\nb\n"
  )
  expect(subs.map((s) => [s.heading, s.changed])).toEqual([
    ["A", true],
    ["B", false]
  ])
})

test("どの要素にも出ない空白の差は、セクション全体の単位を 1 つ返す", () => {
  const subs = stageSubsections("\n\n\n### A\na\n", "\n### A\na\n")
  expect(subs).toHaveLength(1)
  expect(subs[0]).toMatchObject({ heading: null, changed: true })
})

test("空の本文のセクションを追加すると、見出しだけの単位を 1 つ返す", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", "{}")
  writeFile(
    root,
    "ARCHITECTURE.md",
    "# ARCHITECTURE\n\n## システム概要\n\n概要。\n"
  )
  const diff = stageDiff(root, {
    sections: [{ heading: "テスト方針", body: "\n" }]
  })
  const section = (
    diff.sections as { heading: string; subsections: SubsectionOut[] }[]
  ).find((s) => s.heading === "テスト方針")
  expect(section?.subsections).toHaveLength(1)
  expect(section?.subsections[0]).toMatchObject({
    heading: null,
    before: null,
    changed: true
  })
})

// #290: docRoot の外を指す symlink の文書は、本文を出さずに理由を返す。
function outsideLinkRoot(): { root: string; secret: string } {
  const outside = mkTmp()
  const secret = writeFile(outside, "secret.md", "## 秘密\n\nSECRET-290\n")
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  fs.symlinkSync(secret, path.join(root, "ARCHITECTURE.md"))
  return { root, secret }
}

test.each(
  [
    ["get", "architecture"],
    ["get", "domains"],
    ["get", "config"],
    ["check"],
    ["diff-architecture"]
  ].map((args) => [args.join(" "), args] as const)
)("OR1: %s は外を指す文書の本文を出さない", (_name, args) => {
  const { root } = outsideLinkRoot()
  const run = runCli([...args], root)
  expect(run.json).not.toBeNull()
  expect(run.stdout).not.toContain("SECRET-290")
  expect(run.stdout).not.toContain("秘密")
})

test("OR2: get architecture は外を指す文書に outside_root を返す", () => {
  const { root } = outsideLinkRoot()
  const run = runCli(["get", "architecture"], root)
  expect(run.status).toBe(0)
  expect(run.json).toMatchObject({ ok: false, error: "outside_root" })
})

test("OR3: stage-architecture は外を指す文書を拒否し、リンク先を変えない", () => {
  const { root, secret } = outsideLinkRoot()
  const inputPath = writeFile(
    mkTmp(),
    "input.json",
    JSON.stringify({
      sections: [{ heading: "システム概要", body: "概要" }]
    })
  )
  const run = runCli(["stage-architecture", "--input", inputPath], root)
  expect(run.status).not.toBe(0)
  expect(run.json).toMatchObject({ error: "outside_root" })
  expect(run.stdout).not.toContain("SECRET-290")
  expect(fs.readFileSync(secret, "utf8")).toBe("## 秘密\n\nSECRET-290\n")
})

test("OR4: リポジトリの中を指す symlink の文書は今までどおり読む", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  writeFile(root, "shared/arch.md", ARCHITECTURE)
  fs.symlinkSync("shared/arch.md", path.join(root, "ARCHITECTURE.md"))
  const run = runCli(["get", "architecture"], root)
  expect(run.json).toMatchObject({ ok: true, text: ARCHITECTURE })
})

testWithNodeImport(
  "OR5: 確かめた後にリンクを外へ差し替えられても、外の本文を出さない",
  () => {
    const outside = mkTmp()
    const secret = writeFile(outside, "secret.md", "## 秘密\n\nSECRET-290\n")
    const root = mkTmp()
    writeFile(root, "metatron.config.json", '{"version":1}')
    writeFile(root, "shared/arch.md", ARCHITECTURE)
    const link = path.join(root, "ARCHITECTURE.md")
    fs.symlinkSync("shared/arch.md", link)
    const stdout = runTs(CLI, ["get", "architecture"], {
      cwd: root,
      env: {
        ...process.env,
        NODE_OPTIONS: `--import ${pathToFileURL(FAULT_SWAP).href}`,
        SWAP_LINK: link,
        SWAP_TARGET: secret
      },
      stdio: ["pipe", "pipe", "pipe"],
      encoding: "utf8"
    })
    expect(fs.readlinkSync(link)).toBe(secret)
    expect(stdout).not.toContain("SECRET-290")
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, text: ARCHITECTURE })
  }
)

testWithNodeImport.each([
  ["外のファイル", "secret"],
  ["/dev/zero", "/dev/zero"]
])(
  "OR5b: commit の照合の後に文書を %s へのリンクへ差し替えても、読まずに file_changed で止まる",
  (_, kind) => {
    const outside = mkTmp()
    const secret = writeFile(outside, "secret.md", "## 秘密\n\nSECRET-527\n")
    const root = mkTmp()
    writeFile(root, "metatron.config.json", '{"version":1}')
    const doc = writeFile(root, "ARCHITECTURE.md", ARCHITECTURE)
    const inputPath = writeFile(
      root,
      "stage.json",
      JSON.stringify({ sections: [{ heading: "技術スタック", body: "- Go" }] })
    )
    const staged = runCli(["stage-architecture", "--input", inputPath], root)
    const stagingId = String(staged.json?.stagingId)

    let stdout = ""
    try {
      stdout = runTs(CLI, ["commit-architecture", "--staging-id", stagingId], {
        cwd: root,
        env: {
          ...process.env,
          NODE_OPTIONS: `--import ${pathToFileURL(FAULT_SWAP).href}`,
          SWAP_LINK: doc,
          SWAP_TARGET: kind === "secret" ? secret : kind
        },
        stdio: ["pipe", "pipe", "pipe"],
        encoding: "utf8",
        // 差し替えの後に読み続けて止まったときに、テストを失敗として終える。
        timeout: 20_000
      })
    } catch (error) {
      stdout = (error as { stdout?: string }).stdout ?? ""
    }
    expect(fs.readlinkSync(doc)).toBe(kind === "secret" ? secret : kind)
    expect(JSON.parse(stdout)).toMatchObject({
      ok: false,
      error: "file_changed",
      written: false
    })
    expect(stdout).not.toContain(hashContent("## 秘密\n\nSECRET-527\n"))
    expect(fs.readFileSync(secret, "utf8")).toBe("## 秘密\n\nSECRET-527\n")
  }
)

testWithNodeImport(
  "OR5c: 中を指すリンクの文書を、照合の後に外へのリンクへ差し替えても、外のファイルを書き換えない",
  () => {
    const outside = mkTmp()
    const secret = writeFile(outside, "secret.md", "SECRET-527\n")
    const root = mkTmp()
    writeFile(root, "metatron.config.json", '{"version":1}')
    const shared = writeFile(root, "shared/arch.md", ARCHITECTURE)
    const link = path.join(root, "ARCHITECTURE.md")
    fs.symlinkSync("shared/arch.md", link)
    const inputPath = writeFile(
      root,
      "stage.json",
      JSON.stringify({ sections: [{ heading: "技術スタック", body: "- Go" }] })
    )
    const staged = runCli(["stage-architecture", "--input", inputPath], root)
    const stagingId = String(staged.json?.stagingId)

    const stdout = runTs(
      CLI,
      ["commit-architecture", "--staging-id", stagingId],
      {
        cwd: root,
        env: {
          ...process.env,
          NODE_OPTIONS: `--import ${pathToFileURL(FAULT_SWAP).href}`,
          SWAP_LINK: link,
          SWAP_TARGET: secret
        },
        stdio: ["pipe", "pipe", "pipe"],
        encoding: "utf8",
        timeout: 20_000
      }
    )
    expect(fs.readlinkSync(link)).toBe(secret)
    expect(fs.readFileSync(secret, "utf8")).toBe("SECRET-527\n")
    // 照合で読んだ実体(リンクの元の先)へ書く。
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, written: true })
    expect(fs.readFileSync(shared, "utf8")).toContain("- Go")
  }
)

test("OR6: get config は外を指す文書に outside: true と警告を返す", () => {
  const { root } = outsideLinkRoot()
  const run = runCli(["get", "config"], root)
  expect(run.json).toMatchObject({
    ok: true,
    architecture: { exists: false, outside: true }
  })
  expect(JSON.stringify(run.json?.warnings)).toContain("ARCHITECTURE.md")
})

test("OR7: フォルダ自体が外を指すリンクなら、scan と diff-architecture は外を走査しない", () => {
  const outside = mkTmp()
  writeFile(
    outside,
    "package.json",
    JSON.stringify({ scripts: { "secret-290": "x" } })
  )
  writeFile(outside, "README.md", "# SECRET-HEADING-290\n")
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"architecture":["pkg/ARCHITECTURE.md"]}}'
  )
  fs.symlinkSync(outside, path.join(root, "pkg"))
  for (const command of ["scan", "diff-architecture"]) {
    const run = runCli([command, "--architecture", "pkg/ARCHITECTURE.md"], root)
    expect(run.json).toMatchObject({ ok: false, error: "outside_root" })
    expect(run.stdout).not.toContain("secret-290")
    expect(run.stdout).not.toContain("SECRET-HEADING-290")
  }
})

test("OR8: フォルダの走査でも、リポジトリの中を指すリンクは読む", () => {
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"architecture":["pkg/ARCHITECTURE.md"]}}'
  )
  writeFile(
    root,
    "shared/package.json",
    JSON.stringify({ scripts: { "inrepo-290": "x" } })
  )
  fs.mkdirSync(path.join(root, "pkg"))
  fs.symlinkSync("../shared/package.json", path.join(root, "pkg/package.json"))
  const run = runCli(["scan", "--architecture", "pkg/ARCHITECTURE.md"], root)
  expect(run.json).toMatchObject({ ok: true })
  expect(run.stdout).toContain("inrepo-290")
})

test("OR9: ARCHITECTURE.md がフォルダでも、本文を読まずに outside_root を返す", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  fs.mkdirSync(path.join(root, "ARCHITECTURE.md"))
  const run = runCli(["get", "architecture"], root)
  expect(run.json).toMatchObject({ ok: false, error: "outside_root" })
  expect(String(run.json?.message)).toContain("フォルダ")
})

test("OR10: 外のまだ無いパスを指すリンクは、未作成として stage せず、外に書かない", () => {
  const outside = mkTmp()
  const target = path.join(outside, "new/arch.md")
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  fs.symlinkSync(target, path.join(root, "ARCHITECTURE.md"))
  expect(runCli(["get", "architecture"], root).json).toMatchObject({
    error: "outside_root"
  })
  const inputPath = writeFile(
    mkTmp(),
    "input.json",
    JSON.stringify({ sections: [{ heading: "システム概要", body: "概要" }] })
  )
  const run = runCli(["stage-architecture", "--input", inputPath], root)
  expect(run.json).toMatchObject({ error: "outside_root" })
  expect(fs.existsSync(target)).toBe(false)
})

test("OR11: フォルダ自体が外を指すと、get・stage・check は outside_root で止め、外に書かない", () => {
  const outside = mkTmp()
  writeFile(outside, "x.ts", 'import s from "../secret-290/s"\n')
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"architecture":["pkg/ARCHITECTURE.md"]}}'
  )
  fs.symlinkSync(outside, path.join(root, "pkg"))
  const flag = ["--architecture", "pkg/ARCHITECTURE.md"]
  expect(runCli(["get", "architecture", ...flag], root).json).toMatchObject({
    error: "outside_root"
  })
  const check = runCli(["check", ...flag], root)
  expect(check.json).toMatchObject({ error: "outside_root" })
  expect(check.stdout).not.toContain("secret-290")
  const inputPath = writeFile(
    mkTmp(),
    "input.json",
    JSON.stringify({ sections: [{ heading: "システム概要", body: "概要" }] })
  )
  const stage = runCli(
    ["stage-architecture", "--input", inputPath, ...flag],
    root
  )
  expect(stage.json).toMatchObject({ error: "outside_root" })
  expect(fs.existsSync(path.join(outside, "ARCHITECTURE.md"))).toBe(false)
})

function stageInput(): string {
  return writeFile(
    mkTmp(),
    "input.json",
    JSON.stringify({ sections: [{ heading: "システム概要", body: "概要" }] })
  )
}

test.each([
  [
    "外の既存フォルダを指すリンクの下の、まだ無いサブフォルダ",
    "pkg/sub/ARCHITECTURE.md",
    "exists"
  ],
  ["外のまだ無いフォルダを指す切れたリンク", "pkg/ARCHITECTURE.md", "missing"]
])("OR12: %s の文書は、get・stage が outside_root で止め、外に書かない", (_name, rel, kind) => {
  const outside = mkTmp()
  const linkTarget = kind === "exists" ? outside : path.join(outside, "newdir")
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    JSON.stringify({ version: 1, paths: { architecture: [rel] } })
  )
  fs.symlinkSync(linkTarget, path.join(root, "pkg"))
  const flag = ["--architecture", rel]
  expect(runCli(["get", "architecture", ...flag], root).json).toMatchObject({
    error: "outside_root"
  })
  const stage = runCli(
    ["stage-architecture", "--input", stageInput(), ...flag],
    root
  )
  expect(stage.json).toMatchObject({ error: "outside_root" })
  expect(fs.readdirSync(outside)).toEqual([])
})

test("OR13: リポジトリの中のまだ無いパスを指すリンクは、未作成として stage できる", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  fs.mkdirSync(path.join(root, "docs"))
  fs.symlinkSync("docs/arch.md", path.join(root, "ARCHITECTURE.md"))
  expect(runCli(["get", "architecture"], root).json).toMatchObject({
    error: "not_created"
  })
  const stage = runCli(["stage-architecture", "--input", stageInput()], root)
  expect(stage.json).toMatchObject({ ok: true })
})

test.skipIf(process.getuid?.() === 0)(
  "OR14: 権限で読めない文書は outside_root にせず、読めなかった理由を警告する",
  () => {
    const root = mkTmp()
    writeFile(root, "metatron.config.json", '{"version":1}')
    const file = writeFile(root, "ARCHITECTURE.md", ARCHITECTURE)
    fs.chmodSync(file, 0o000)
    try {
      const run = runCli(["get", "architecture"], root)
      expect(run.json).toMatchObject({ error: "not_created" })
      expect(JSON.stringify(run.json?.warnings)).toContain("EACCES")
    } finally {
      fs.chmodSync(file, 0o644)
    }
  }
)

test.skipIf(process.getuid?.() === 0)(
  "OR14b: 権限で読めない文書は stage せず、staging を発行しない",
  () => {
    const root = mkTmp()
    writeFile(root, "metatron.config.json", '{"version":1}')
    const file = writeFile(root, "ARCHITECTURE.md", ARCHITECTURE)
    fs.chmodSync(file, 0o000)
    try {
      const run = runCli(["stage-architecture", "--input", stageInput()], root)
      expect(run.status).not.toBe(0)
      expect(run.json).toMatchObject({
        ok: false,
        error: "write_failed",
        stagingId: null
      })
      expect(JSON.stringify(run.json?.warnings)).toContain("EACCES")
    } finally {
      fs.chmodSync(file, 0o644)
    }
    expect(fs.readFileSync(file, "utf8")).toBe(ARCHITECTURE)
  }
)

test("OR15: get config の folderArchitectures は、外を指す文書に outside と警告を返す", () => {
  const outside = mkTmp()
  writeFile(outside, "arch.md", "SECRET-290\n")
  const root2 = mkTmp()
  writeFile(
    root2,
    "metatron.config.json",
    '{"version":1,"paths":{"architecture":["pkg/ARCHITECTURE.md"]}}'
  )
  fs.mkdirSync(path.join(root2, "pkg"))
  fs.symlinkSync(
    path.join(outside, "arch.md"),
    path.join(root2, "pkg/ARCHITECTURE.md")
  )
  const run = runCli(["get", "config"], root2)
  expect(run.json).toMatchObject({
    folderArchitectures: [
      { relative: "pkg/ARCHITECTURE.md", exists: false, outside: true }
    ]
  })
  expect(JSON.stringify(run.json?.warnings)).toContain("pkg/ARCHITECTURE.md")
})

test("OR16: まだ無い階層が多くても、外を指すリンクの下には stage しない", () => {
  const outside = mkTmp()
  const root = mkTmp()
  const rel = `docs/${Array.from({ length: 45 }, (_, i) => `d${String(i)}`).join("/")}/ARCHITECTURE.md`
  writeFile(
    root,
    "metatron.config.json",
    JSON.stringify({ version: 1, paths: { architecture: [rel] } })
  )
  fs.symlinkSync(outside, path.join(root, "docs"))
  const stage = runCli(
    ["stage-architecture", "--input", stageInput(), "--architecture", rel],
    root
  )
  expect(stage.json).toMatchObject({ error: "outside_root" })
})

test("OR17: stage の後にフォルダを外へのリンクに差し替えても、commit は外に書かない", () => {
  const outside = mkTmp()
  const root = mkTmp()
  const rel = "docs/x/ARCHITECTURE.md"
  writeFile(
    root,
    "metatron.config.json",
    JSON.stringify({ version: 1, paths: { architecture: [rel] } })
  )
  const stage = runCli(
    ["stage-architecture", "--input", stageInput(), "--architecture", rel],
    root
  )
  expect(stage.json).toMatchObject({ ok: true })
  fs.symlinkSync(outside, path.join(root, "docs"))
  const commit = runCli(
    ["commit-architecture", "--staging-id", String(stage.json?.stagingId)],
    root
  )
  expect(commit.status).toBe(1)
  expect(commit.json).toMatchObject({ error: "outside_root" })
  expect(fs.readdirSync(outside)).toEqual([])
})

test("OR18: 外を指す metatron.config.json は読まず、move-architecture も書き換えない", () => {
  const outside = mkTmp()
  const body =
    '{"version":1,"paths":{"architecture":["docs/ARCHITECTURE.md","SECRET-TOKEN-290/ARCHITECTURE.md"]}}'
  const cfg = writeFile(outside, "cfg.json", body)
  const root = mkTmp()
  fs.symlinkSync(cfg, path.join(root, "metatron.config.json"))
  writeFile(root, "docs/ARCHITECTURE.md", ARCHITECTURE)
  const config = runCli(["get", "config"], root)
  expect(config.stdout).not.toContain("SECRET-TOKEN-290")
  runCli(["move-architecture", "--from", "docs/ARCHITECTURE.md"], root)
  expect(fs.readFileSync(cfg, "utf8")).toBe(body)
})

test("OR19: フォルダが外を指し、その文書が中を指すリンクでも、check は外を走査しない", () => {
  const outside = mkTmp()
  writeFile(outside, "src/x.ts", 'import s from "../secret/OUTSIDE-290"\n')
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"architecture":["pkg/ARCHITECTURE.md"]}}'
  )
  writeFile(root, "real.md", ARCHITECTURE)
  fs.symlinkSync(
    path.join(root, "real.md"),
    path.join(outside, "ARCHITECTURE.md")
  )
  fs.symlinkSync(outside, path.join(root, "pkg"))
  const run = runCli(["check", "--architecture", "pkg/ARCHITECTURE.md"], root)
  expect(run.status).toBe(2)
  expect(run.json).toMatchObject({ error: "outside_root" })
  expect(String(run.json?.message)).toContain("走査しません")
  expect(run.stdout).not.toContain("OUTSIDE-290")
})

test("OR20: リンクの値の .. は途中のリンクを解いてから辿り、中の既存ファイルを上書きしない", () => {
  const outside = mkTmp()
  fs.mkdirSync(path.join(outside, "deep/dir"), { recursive: true })
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  const notes = writeFile(root, "notes.md", "NOTES\n")
  fs.symlinkSync(path.join(outside, "deep/dir"), path.join(root, "evil"))
  for (const link of ["evil/../notes.md", "missing/../notes.md"]) {
    fs.rmSync(path.join(root, "ARCHITECTURE.md"), { force: true })
    fs.symlinkSync(link, path.join(root, "ARCHITECTURE.md"))
    expect(runCli(["get", "architecture"], root).json).toMatchObject({
      error: "outside_root"
    })
    const stage = runCli(["stage-architecture", "--input", stageInput()], root)
    expect(stage.json).toMatchObject({ error: "outside_root" })
    expect(fs.readFileSync(notes, "utf8")).toBe("NOTES\n")
  }
})

test("OR21: stage の後に文書をフォルダへのリンクにしても、commit はフォルダの親に書かない", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  const stage = runCli(["stage-architecture", "--input", stageInput()], root)
  expect(stage.json).toMatchObject({ ok: true })
  fs.symlinkSync(".", path.join(root, "ARCHITECTURE.md"))
  const commit = runCli(
    ["commit-architecture", "--staging-id", String(stage.json?.stagingId)],
    root
  )
  expect(commit.json).toMatchObject({ ok: false })
  const parent = path.dirname(root)
  expect(
    fs
      .readdirSync(parent)
      .some((n) => n.startsWith(`${path.basename(root)}.tmp-`))
  ).toBe(false)
})

test("OR22: 正本の場所が外のまだ無いパスを指すリンクなら、move-architecture は outside_root で止める", () => {
  const outside = mkTmp()
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  writeFile(root, "docs/ARCHITECTURE.md", ARCHITECTURE)
  fs.symlinkSync(
    path.join(outside, "none.md"),
    path.join(root, "ARCHITECTURE.md")
  )
  const run = runCli(
    ["move-architecture", "--from", "docs/ARCHITECTURE.md"],
    root
  )
  expect(run.json).toMatchObject({ error: "outside_root" })
  expect(fs.readdirSync(outside)).toEqual([])
  expect(fs.existsSync(path.join(root, "docs/ARCHITECTURE.md"))).toBe(true)
})
