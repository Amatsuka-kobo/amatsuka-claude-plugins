// 契約 `harness-docs/design/2026-08-16-file-contract-freeze.md` §12(CLI の入出力規約)の検証。
// ケース ID は metatron 設計書 §13-1 の `scan.ts` / CLI 統合の表(S5・S6)に対応する。
//
// - S5: 全読み取り系サブコマンドが、どんな異常環境でも exit 0 かつ妥当な JSON を出力する。

import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { NODE_EXEC_PATH, runTs } from "../../testing/run-ts.js"
import { READ_SUBCOMMANDS, WRITE_SUBCOMMANDS } from "../main.js"
import { USAGE_LINES } from "../paths.js"

// 故障を NODE_OPTIONS の --import で子プロセスに入れる。子プロセスは PATH の node で起動するので、node が無ければ飛ばす
const testWithNodeImport = test.skipIf(NODE_EXEC_PATH === null)

const CLI = fileURLToPath(new URL("../../metatron-cli.ts", import.meta.url))
const FAULT_SWAP = fileURLToPath(
  new URL("../../testing/fault-swap-link.mjs", import.meta.url)
)

const tmpDirs: string[] = []

afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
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
  const inputPath = writeFile(
    root,
    "input.json",
    JSON.stringify({ sections: [{ heading: "システム概要", body: "x" }] })
  )
  for (const args of [
    ["stage-architecture", "--input", inputPath],
    ["commit-architecture", "--staging-id", "x"]
  ]) {
    const run = runCli(args, root)
    expect(run.status, args[0]).toBe(2)
    expect(run.json?.error, args[0]).toBe("unknown_subcommand")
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
    "initConfig",
    "moveArchitecture",
    "path"
  ])
  const cli = json.cli as Record<string, string>
  expect(cli.command).toBe("metatron-run metatron.mjs")
  expect(json).not.toHaveProperty("inputSchemas")
})

test("S15: 英語の見出しと書式外の内容がある文書を、警告も候補も無く原文のまま返す", () => {
  const root = project()
  const source = [
    "---",
    "owner: docs",
    "---",
    "# Guide",
    "",
    "Read this first.",
    "",
    "@docs/setup.md",
    "",
    "## System Overview",
    "",
    "A small API.",
    "",
    "## Contributing",
    "",
    "Open an issue.",
    "",
    "## Contributing",
    "",
    "Second one.",
    ""
  ].join("\n")
  writeFile(root, "ARCHITECTURE.md", source)

  const diff = runCli(["diff-architecture"], root).json as Record<
    string,
    unknown
  >
  expect(diff.findings).toEqual([])
  expect(diff.warnings).toEqual([])
  const got = runCli(["get", "architecture"], root).json as Record<
    string,
    unknown
  >
  expect(got.warnings).toEqual([])
  expect(got.text).toBe(source)
})

test("S16: get architecture は行数を返し、200 行を超えたときだけ警告する", () => {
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
// document: 管理する文書の選択
// ---------------------------------------------------------------------------

test("DC1: paths.architecture に CLAUDE.md と書いても、move-architecture は移さない", () => {
  const root = mkTmp()
  const source = "# 指示\n\n- 決まり\n"
  writeFile(
    root,
    "metatron.config.json",
    '{ "version": 1, "paths": { "architecture": "CLAUDE.md" } }\n'
  )
  writeFile(root, "CLAUDE.md", source)
  const moved = runCli(["move-architecture", "--from", "CLAUDE.md"], root)
  expect(moved.status).not.toBe(0)
  expect(moved.json).toMatchObject({ error: "not_a_candidate" })
  expect(fs.readFileSync(path.join(root, "CLAUDE.md"), "utf8")).toBe(source)
})

test("DC2: 選んだ文書を読み、行数の目安は ARCHITECTURE.md のときだけ警告する", () => {
  const root = mkTmp()
  const text = `# 指示\n${"- 決まり\n".repeat(200)}`
  writeFile(root, "CLAUDE.md", text)
  writeFile(root, "ARCHITECTURE.md", text)
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"document":"CLAUDE.md"}'
  )
  const config = runCli(["get", "config"], root).json as Record<string, unknown>
  expect(config).toMatchObject({
    document: "CLAUDE.md",
    architecture: { relative: "CLAUDE.md", exists: true }
  })
  expect(runCli(["get", "architecture"], root).json).toMatchObject({
    ok: true,
    path: path.join(root, "CLAUDE.md"),
    lineCount: 201,
    warnings: []
  })

  writeFile(root, "metatron.config.json", '{"version":1}')
  const architecture = runCli(["get", "architecture"], root).json as {
    warnings: string[]
  }
  expect(architecture.warnings).toHaveLength(1)
})

test("DC3: CLAUDE.md が同じリポジトリの AGENTS.md へのリンクでも読む", () => {
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"document":"CLAUDE.md"}'
  )
  writeFile(root, "AGENTS.md", "# 指示\n\n## 目印\n\n本文\n")
  fs.symlinkSync("AGENTS.md", path.join(root, "CLAUDE.md"))
  expect(runCli(["get", "architecture"], root).json).toMatchObject({
    ok: true,
    headings: ["目印"]
  })
})

test("DC4: CLAUDE.md か AGENTS.md のリンク先の文書は、移すとリンクが切れるので移さない", () => {
  for (const name of ["CLAUDE.md", "AGENTS.md"]) {
    const root = mkTmp()
    fs.mkdirSync(path.join(root, ".git"))
    writeFile(root, "docs/ARCHITECTURE.md", "# x\n")
    fs.symlinkSync("docs/ARCHITECTURE.md", path.join(root, name))
    const r = runCli(
      ["move-architecture", "--from", "docs/ARCHITECTURE.md"],
      root
    )
    expect(r.status, name).toBe(1)
    expect(r.json, name).toMatchObject({
      error: "source_linked",
      written: false
    })
    expect(fs.readFileSync(path.join(root, name), "utf8"), name).toBe("# x\n")
  }
})

test("DC5: 選んだ文書が無く ARCHITECTURE.md が残っていれば、update を案内する", () => {
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"document":"CLAUDE.md"}'
  )
  const message = (): string =>
    (runCli(["get", "architecture"], root).json as { message: string }).message
  expect(message()).toContain("/metatron:init")
  writeFile(root, "ARCHITECTURE.md", "# x\n")
  expect(message()).toContain("/metatron:update")
  expect(message()).not.toContain("/metatron:init")
})

test("DC7: 残った ARCHITECTURE.md がリポジトリの外を指すリンクなら、update での移動を案内しない", () => {
  const root = mkTmp()
  const outside = path.join(mkTmp(), "secret.md")
  fs.writeFileSync(outside, "secret\n")
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"document":"CLAUDE.md"}'
  )
  fs.symlinkSync(outside, path.join(root, "ARCHITECTURE.md"))
  const { message } = runCli(["get", "architecture"], root).json as {
    message: string
  }
  expect(message).not.toContain("/metatron:update")
})

test("DC6: CLAUDE.md を選んだときの --architecture の拒否は、paths.architecture を案内しない", () => {
  const root = mkTmp()
  writeFile(root, "CLAUDE.md", "# x\n")
  const message = (): string =>
    (
      runCli(["check", "--architecture", "a/ARCHITECTURE.md"], root).json as {
        message: string
      }
    ).message
  writeFile(root, "metatron.config.json", '{"version":1}')
  expect(message()).toContain("paths.architecture に挙げる")
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"document":"CLAUDE.md"}'
  )
  expect(message()).not.toContain("paths.architecture に挙げる")
})

const configPathOf = (root: string): string =>
  path.join(root, "metatron.config.json")

test("IC3: init-config --document は、設定が無ければ document を書いて作る", () => {
  const root = mkTmp()
  fs.mkdirSync(path.join(root, ".git"))
  const r = runCli(["init-config", "--document", "CLAUDE.md"], root)
  expect(r.status).toBe(0)
  expect(r.json).toMatchObject({
    configCreated: true,
    written: true,
    document: "CLAUDE.md"
  })
  expect(JSON.parse(fs.readFileSync(configPathOf(root), "utf8"))).toStrictEqual(
    { version: 1, document: "CLAUDE.md" }
  )
})

test("IC4: init-config --document は、ほかのキーと字下げを保って document だけを加える", () => {
  const root = mkTmp()
  const body =
    '{\n\t"$schema": "x",\n\t"version": 1,\n\t"injection": {\n\t\t"excludeAgentTypes": [\n\t\t\t"Explore"\n\t\t]\n\t},\n\t"paths": {\n\t\t"architecture": "a/ARCHITECTURE.md"\n\t}'
  writeFile(root, "metatron.config.json", `${body}\n}\n`)
  const r = runCli(["init-config", "--document", "AGENTS.md"], root)
  expect(r.status).toBe(0)
  expect(r.json).toMatchObject({
    configCreated: false,
    written: true,
    document: "AGENTS.md",
    warnings: [
      "document が AGENTS.md のため、paths.architecture を無視します。"
    ]
  })
  expect(fs.readFileSync(configPathOf(root), "utf8")).toBe(
    `${body},\n\t"document": "AGENTS.md"\n}\n`
  )
})

test("IC9: init-config --document は、CRLF の設定を CRLF のまま書く", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{\r\n  "version": 1\r\n}\r\n')
  expect(runCli(["init-config", "--document", "CLAUDE.md"], root).status).toBe(
    0
  )
  expect(fs.readFileSync(configPathOf(root), "utf8")).toBe(
    '{\r\n  "version": 1,\r\n  "document": "CLAUDE.md"\r\n}\r\n'
  )
})

test("IC5: init-config --document は、既に同じ値なら書き換えない", () => {
  const root = mkTmp()
  const body = '{"document":"CLAUDE.md",   "version":1}'
  writeFile(root, "metatron.config.json", body)
  const r = runCli(["init-config", "--document", "CLAUDE.md"], root)
  expect(r.status).toBe(0)
  expect(r.json).toMatchObject({ written: false, document: "CLAUDE.md" })
  expect(fs.readFileSync(configPathOf(root), "utf8")).toBe(body)
})

test("IC6: init-config --document は、3 つの名前のほかを invalid_option で拒否する", () => {
  for (const name of ["README.md", "claude.md"]) {
    const root = mkTmp()
    fs.mkdirSync(path.join(root, ".git"))
    const r = runCli(["init-config", "--document", name], root)
    expect(r.status, name).toBe(2)
    expect(r.json, name).toMatchObject({ error: "invalid_option" })
    expect(fs.existsSync(configPathOf(root)), name).toBe(false)
  }
})

test("IC7: init-config --document は、読めない設定を invalid_config で拒否し、書き換えない", () => {
  for (const body of ["{ bad", '{"version":99}', "[]"]) {
    const root = mkTmp()
    writeFile(root, "metatron.config.json", body)
    const r = runCli(["init-config", "--document", "CLAUDE.md"], root)
    expect(r.status, body).toBe(1)
    expect(r.json, body).toMatchObject({
      error: "invalid_config",
      written: false
    })
    expect(fs.readFileSync(configPathOf(root), "utf8"), body).toBe(body)
  }

  const outside = path.join(mkTmp(), "cfg.json")
  fs.writeFileSync(outside, '{"version":1}')
  const root = mkTmp()
  fs.mkdirSync(path.join(root, ".git"))
  fs.symlinkSync(outside, configPathOf(root))
  const r = runCli(["init-config", "--document", "CLAUDE.md"], root)
  expect(r.status).toBe(1)
  expect(r.json).toMatchObject({ error: "invalid_config" })
  expect(fs.readFileSync(outside, "utf8")).toBe('{"version":1}')
})

test("IC8: --document を省けば、既存の設定を書き換えずに今の document を返す", () => {
  const root = mkTmp()
  const body = '{"version":1,"document":"AGENTS.md"}'
  writeFile(root, "metatron.config.json", body)
  const r = runCli(["init-config"], root)
  expect(r.status).toBe(0)
  expect(r.json).toMatchObject({ written: false, document: "AGENTS.md" })
  expect(fs.readFileSync(configPathOf(root), "utf8")).toBe(body)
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

test("AT2: 挙げていない文書は exit 0 のまま unknown_architecture で拒否する", () => {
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

test("AT5: 未作成のフォルダの文書は not_created を返す", () => {
  const root = folderProject()
  fs.rmSync(path.join(root, FOLDER_DOC))
  const missing = runCli(
    ["get", "architecture", "--architecture", FOLDER_DOC],
    root
  )
  expect(missing.json?.error).toBe("not_created")
  expect(missing.json?.message).toBe(
    `${path.join(root, FOLDER_DOC)} は未作成です。`
  )
})

test("AT6: 未作成の正本は init を案内し、移す候補があるときは update での移動を案内する", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  const target = path.join(root, "ARCHITECTURE.md")
  expect(runCli(["get", "architecture"], root).json?.message).toBe(
    `${target} は未作成です。/metatron:init で作成します。`
  )
  writeFile(root, "docs/ARCHITECTURE.md", ARCHITECTURE)
  expect(runCli(["get", "architecture"], root).json?.message).toBe(
    `${target} は未作成です。docs/ARCHITECTURE.md を /metatron:update で移します。`
  )
})

test.skipIf(process.getuid?.() === 0)(
  "AT8: 権限で読めない正本は、init を案内しない",
  () => {
    const root = mkTmp()
    writeFile(root, "metatron.config.json", '{"version":1}')
    const target = writeFile(root, "ARCHITECTURE.md", ARCHITECTURE)
    fs.chmodSync(target, 0o000)
    try {
      expect(runCli(["get", "architecture"], root).json?.message).toBe(
        `${target} を読めません。権限などを確かめてください。`
      )
    } finally {
      fs.chmodSync(target, 0o644)
    }
  }
)

test("AT7: 移せない拡張子の候補は、未作成の案内に載せない", () => {
  const root = mkTmp()
  writeFile(
    root,
    "metatron.config.json",
    '{"version":1,"paths":{"architecture":["docs/ARCH.md","x.txt"]}}'
  )
  writeFile(root, "x.txt", "x\n")
  const target = path.join(root, "ARCHITECTURE.md")
  expect(runCli(["get", "architecture"], root).json?.message).toBe(
    `${target} は未作成です。/metatron:init で作成します。`
  )
  writeFile(root, "docs/ARCH.md", ARCHITECTURE)
  expect(runCli(["get", "architecture"], root).json?.message).toBe(
    `${target} は未作成です。docs/ARCH.md を /metatron:update で移します。`
  )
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

test("OR10: 外のまだ無いパスを指すリンクは、未作成にせず outside_root を返す", () => {
  const outside = mkTmp()
  const target = path.join(outside, "new/arch.md")
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  fs.symlinkSync(target, path.join(root, "ARCHITECTURE.md"))
  expect(runCli(["get", "architecture"], root).json).toMatchObject({
    error: "outside_root"
  })
})

test("OR11: フォルダ自体が外を指すと、get・check は outside_root で止める", () => {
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
})

test.each([
  [
    "外の既存フォルダを指すリンクの下の、まだ無いサブフォルダ",
    "pkg/sub/ARCHITECTURE.md",
    "exists"
  ],
  ["外のまだ無いフォルダを指す切れたリンク", "pkg/ARCHITECTURE.md", "missing"]
])("OR12: %s の文書は、get が outside_root で止める", (_name, rel, kind) => {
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
})

test("OR13: リポジトリの中のまだ無いパスを指すリンクは、未作成として扱う", () => {
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  fs.mkdirSync(path.join(root, "docs"))
  fs.symlinkSync("docs/arch.md", path.join(root, "ARCHITECTURE.md"))
  expect(runCli(["get", "architecture"], root).json).toMatchObject({
    error: "not_created"
  })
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

test("OR16: まだ無い階層が多くても、外を指すリンクの下は outside_root で止める", () => {
  const outside = mkTmp()
  const root = mkTmp()
  const rel = `docs/${Array.from({ length: 45 }, (_, i) => `d${String(i)}`).join("/")}/ARCHITECTURE.md`
  writeFile(
    root,
    "metatron.config.json",
    JSON.stringify({ version: 1, paths: { architecture: [rel] } })
  )
  fs.symlinkSync(outside, path.join(root, "docs"))
  const run = runCli(["get", "architecture", "--architecture", rel], root)
  expect(run.json).toMatchObject({ error: "outside_root" })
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

test("OR20: リンクの値の .. は途中のリンクを解いてから辿り、中の既存ファイルと取り違えない", () => {
  const outside = mkTmp()
  fs.mkdirSync(path.join(outside, "deep/dir"), { recursive: true })
  const root = mkTmp()
  writeFile(root, "metatron.config.json", '{"version":1}')
  writeFile(root, "notes.md", "NOTES\n")
  fs.symlinkSync(path.join(outside, "deep/dir"), path.join(root, "evil"))
  for (const link of ["evil/../notes.md", "missing/../notes.md"]) {
    fs.rmSync(path.join(root, "ARCHITECTURE.md"), { force: true })
    fs.symlinkSync(link, path.join(root, "ARCHITECTURE.md"))
    expect(runCli(["get", "architecture"], root).json).toMatchObject({
      error: "outside_root"
    })
  }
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
