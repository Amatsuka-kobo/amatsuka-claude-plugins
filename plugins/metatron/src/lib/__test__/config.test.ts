// 契約 `harness-docs/design/2026-08-16-file-contract-freeze.md` §2・§3 の検証。
// ケース ID は metatron 設計書 §13-1 の config.ts の表(C1〜C12)に対応する。
// 末尾の追加ケースは契約 §14 の「検証する構成」に対応する。

import { afterAll, expect, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  ARCHITECTURE_PATH,
  DOCUMENT_NAMES,
  findDocRoot,
  gitSpawnEnv,
  loadConfig
} from "../config.js"

const tmpDirs: string[] = []

afterAll(() => {
  for (const dir of tmpDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // 後始末の失敗はテスト結果に影響させない
    }
  }
})

// /tmp が symlink である環境(macOS 等)で段 2 の実体パスと食い違わないよう realpath で解決する。
function mkTmp(): string {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), "metatron-config-"))
  const dir = fs.realpathSync(raw)
  tmpDirs.push(dir)
  return dir
}

function mkSub(root: string, ...segments: string[]): string {
  const dir = path.join(root, ...segments)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function writeConfig(dir: string, value: unknown): void {
  const body =
    typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`
  fs.writeFileSync(path.join(dir, "metatron.config.json"), body)
}

function gitInit(dir: string): void {
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" })
}

function insideGitRepo(dir: string): boolean {
  return (
    spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: dir,
      encoding: "utf8"
    }).status === 0
  )
}

test("C1: 設定ファイル無し → 全項目が既定値", () => {
  const dir = mkTmp()
  const cfg = loadConfig(dir)

  expect(cfg.configExists).toBe(false)
  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.architecturePath).toBe(path.join(cfg.docRoot, "ARCHITECTURE.md"))
  // 「設定ファイルが無い」は正常な状態であり、警告にしない
  expect(cfg.warnings).toStrictEqual([])
})

test("C2: paths.architecture はフォルダごとの文書の一覧になり、正本はルートのまま", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: "documents/ARCHITECTURE.md" }
  })
  const cfg = loadConfig(dir)

  expect(cfg.docRoot).toBe(dir)
  expect(cfg.configExists).toBe(true)
  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.folderArchitecturePaths).toStrictEqual([
    path.join(dir, "documents", "ARCHITECTURE.md")
  ])
  expect(cfg.warnings).toStrictEqual([])
})

test("C2b: paths.architecture の配列は要素ごとに検査し、無効な要素とルートと重複を除く", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: {
      architecture: [
        "packages/a/ARCHITECTURE.md",
        "/etc/X.md",
        "ARCHITECTURE.md",
        "packages/a/ARCHITECTURE.md",
        "packages/b/ARCHITECTURE.md"
      ]
    }
  })
  const cfg = loadConfig(dir)

  expect(cfg.folderArchitecturePaths).toStrictEqual([
    path.join(dir, "packages/a/ARCHITECTURE.md"),
    path.join(dir, "packages/b/ARCHITECTURE.md")
  ])
  expect(cfg.warnings).toHaveLength(1)
  expect(cfg.warnings[0]).toContain("paths.architecture[1]")
})

test("C3: 壊れた JSON → 既定値 + 警告、例外を投げない", () => {
  const dir = mkTmp()
  writeConfig(dir, '{ "version": 1, "paths": ')
  const cfg = loadConfig(dir)

  expect(cfg.docRoot).toBe(dir)
  expect(cfg.configExists).toBe(true)
  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.warnings.length).toBeGreaterThanOrEqual(1)
})

test("C4: 未知の version → 全項目既定値 + 警告", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 99,
    paths: { architecture: "documents/ARCHITECTURE.md" }
  })
  const cfg = loadConfig(dir)

  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.warnings.filter((w) => w.includes("version"))).toHaveLength(1)
})

test("C5: 絶対パス指定 → 拒否され既定値、理由を返す", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: "/etc/ARCHITECTURE.md" }
  })
  const cfg = loadConfig(dir)

  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.architecturePath).toBe(path.join(dir, "ARCHITECTURE.md"))
  // 拒否された項目は警告 1 行になる
  expect(cfg.warnings).toHaveLength(1)
  expect(cfg.warnings[0]).toContain("絶対パス")
})

test("C5b: ドライブレターと UNC の絶対パスも拒否され既定値、理由を返す", () => {
  for (const architecture of [
    "C:/ARCHITECTURE.md",
    "C:\\ARCHITECTURE.md",
    "//server/share/ARCHITECTURE.md",
    "\\\\server\\share\\ARCHITECTURE.md"
  ]) {
    const dir = mkTmp()
    writeConfig(dir, { version: 1, paths: { architecture } })
    const cfg = loadConfig(dir)
    expect(cfg.architectureRelative, architecture).toBe(ARCHITECTURE_PATH)
    expect(cfg.warnings, architecture).toHaveLength(1)
    expect(cfg.warnings[0], architecture).toContain("絶対パス")
  }
})

test("C6: ../ でルート外を指す → 拒否され既定値、理由を返す", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: "../outside/ARCHITECTURE.md" }
  })
  const cfg = loadConfig(dir)

  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.architecturePath).toBe(path.join(dir, "ARCHITECTURE.md"))
  expect(cfg.warnings.some((w) => w.includes("ルート外"))).toBe(true)
})

test("C7: サブディレクトリから実行 → 最も近い祖先の設定ファイルを見つける", () => {
  const root = mkTmp()
  const mid = mkSub(root, "a")
  const leaf = mkSub(root, "a", "b")
  writeConfig(root, {
    version: 1,
    paths: { architecture: "r/ARCHITECTURE.md" }
  })
  writeConfig(mid, { version: 1, paths: { architecture: "m/ARCHITECTURE.md" } })

  expect(findDocRoot(leaf)).toBe(mid)
  const cfg = loadConfig(leaf)
  expect(cfg.docRoot).toBe(mid)
  expect(cfg.architecturePath).toBe(path.join(mid, "ARCHITECTURE.md"))
  expect(cfg.folderArchitecturePaths).toStrictEqual([
    path.join(mid, "m/ARCHITECTURE.md")
  ])
})

test("C8: 設定無し + git リポジトリ → リポジトリルートが基準になる", () => {
  const root = mkTmp()
  gitInit(root)
  const sub = mkSub(root, "src", "deep")

  expect(findDocRoot(sub)).toBe(root)
  const cfg = loadConfig(sub)
  expect(cfg.docRoot).toBe(root)
  expect(cfg.architecturePath).toBe(path.join(root, "ARCHITECTURE.md"))
  expect(cfg.warnings).toStrictEqual([])
})

test("C9: 設定無し + git 管理外 → 開始ディレクトリが基準になる", () => {
  const dir = mkTmp()
  // 前提: 一時ディレクトリが git リポジトリの中に入っていないこと
  expect(insideGitRepo(dir)).toBe(false)

  expect(findDocRoot(dir)).toBe(dir)
  const cfg = loadConfig(dir)
  expect(cfg.docRoot).toBe(dir)
  expect(cfg.warnings).toStrictEqual([])
})

test("C10: repo/metatron.config.json と repo/sub/.codiel/ の併存 → findDocRoot は repo を返す", () => {
  const root = mkTmp()
  gitInit(root)
  const sub = mkSub(root, "sub")
  mkSub(root, "sub", ".codiel")
  writeConfig(root, { version: 1 })

  // .codiel の位置に引きずられない(codiel の findProjectRoot とは別概念)
  expect(findDocRoot(sub)).toBe(root)
  expect(loadConfig(sub).docRoot).toBe(root)
})

test("C11: $schema キーを含む設定 → 未知キーとして無視され、エラーにならない", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    $schema: "https://example.com/metatron.schema.json",
    version: 1,
    unknownTopLevel: { nested: true },
    paths: { architecture: "docs/a/ARCHITECTURE.md", unknownPathKey: "x" }
  })
  const cfg = loadConfig(dir)

  expect(cfg.folderArchitecturePaths).toStrictEqual([
    path.join(dir, "docs/a/ARCHITECTURE.md")
  ])
  expect(cfg.warnings).toStrictEqual([])
})

test("C14: 廃止した paths.gotchas は未知キーとして警告なしで無視される", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: "docs/a/ARCHITECTURE.md", gotchas: "docs/G.md" }
  })
  const cfg = loadConfig(dir)

  expect(cfg.folderArchitecturePaths).toStrictEqual([
    path.join(dir, "docs/a/ARCHITECTURE.md")
  ])
  expect(cfg.warnings).toHaveLength(0)
  expect("gotchasRelative" in cfg).toBe(false)
})

test("C12: 旧キー injection は無視し、警告も出さない", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    injection: { enabled: "x", maxChars: -1 }
  })
  const cfg = loadConfig(dir)

  expect(cfg).not.toHaveProperty("injection")
  expect(cfg.warnings).toStrictEqual([])
})

// --- 契約 §14「検証する構成」由来の追加ケース ---

test("C13: 旧キー paths.rulesDir は無視し、警告も出さない", () => {
  const dir = mkTmp()
  writeConfig(dir, { version: 1, paths: { rulesDir: ".claude/rules/mine" } })
  const cfg = loadConfig(dir)

  expect(cfg).not.toHaveProperty("rulesDirPath")
  expect(cfg.warnings).toStrictEqual([])
})

test("C15: docs/ARCHITECTURE.md を paths.architecture に挙げていなければ、移動を促す警告を 1 件積む", () => {
  // 未設定・無効な値・挙げていない一覧のどれでも警告する。正本はルートのまま。
  for (const [label, paths] of [
    ["未設定", undefined],
    ["無効な値", { architecture: "../out.md" }],
    ["挙げていない一覧", { architecture: ["packages/a/ARCHITECTURE.md"] }]
  ] as const) {
    const dir = mkTmp()
    writeConfig(
      dir,
      paths === undefined ? { version: 1 } : { version: 1, paths }
    )
    fs.writeFileSync(path.join(dir, "ARCHITECTURE.md"), "# ARCHITECTURE\n")
    mkSub(dir, "docs")
    fs.writeFileSync(path.join(dir, "docs/ARCHITECTURE.md"), "# 旧\n")

    const cfg = loadConfig(dir)
    expect(cfg.architectureRelative, label).toBe(ARCHITECTURE_PATH)
    const migration = cfg.warnings.filter((w) => w.includes("/metatron:update"))
    expect(migration, label).toHaveLength(1)
    expect(migration[0], label).toContain("docs/ARCHITECTURE.md")
  }

  // 挙げていれば警告しない。
  const listed = mkTmp()
  writeConfig(listed, {
    version: 1,
    paths: { architecture: ["docs/ARCHITECTURE.md"] }
  })
  fs.writeFileSync(path.join(listed, "ARCHITECTURE.md"), "# ARCHITECTURE\n")
  mkSub(listed, "docs")
  fs.writeFileSync(path.join(listed, "docs/ARCHITECTURE.md"), "# docs\n")
  expect(loadConfig(listed).warnings).toStrictEqual([])
})

test("C16: ルートに ARCHITECTURE.md が無く、挙げた文書があれば移動を促す警告を 1 件積む", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: "harness-docs/ARCHITECTURE.md" }
  })
  mkSub(dir, "harness-docs")
  fs.writeFileSync(
    path.join(dir, "harness-docs/ARCHITECTURE.md"),
    "# ARCHITECTURE\n"
  )

  const cfg = loadConfig(dir)
  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.warnings).toHaveLength(1)
  expect(cfg.warnings[0]).toContain("harness-docs/ARCHITECTURE.md")

  // ルートに置けば警告は消える。
  fs.writeFileSync(path.join(dir, "ARCHITECTURE.md"), "# ARCHITECTURE\n")
  expect(loadConfig(dir).warnings).toStrictEqual([])
})

test("C17: docs/ARCHITECTURE.md がルートを指す互換のリンクや同名のディレクトリなら警告しない", () => {
  const link = mkTmp()
  fs.writeFileSync(path.join(link, "ARCHITECTURE.md"), "# ARCHITECTURE\n")
  mkSub(link, "docs")
  fs.symlinkSync("../ARCHITECTURE.md", path.join(link, "docs/ARCHITECTURE.md"))
  expect(loadConfig(link).warnings).toStrictEqual([])

  const directory = mkTmp()
  mkSub(directory, "docs", "ARCHITECTURE.md")
  expect(loadConfig(directory).warnings).toStrictEqual([])

  // 挙げたフォルダの文書を指すリンクも、同じ実体なので移す候補にしない。
  const toFolder = mkTmp()
  writeConfig(toFolder, {
    version: 1,
    paths: { architecture: ["pkg/ARCHITECTURE.md"] }
  })
  fs.writeFileSync(path.join(toFolder, "ARCHITECTURE.md"), "# ARCHITECTURE\n")
  mkSub(toFolder, "pkg")
  fs.writeFileSync(path.join(toFolder, "pkg/ARCHITECTURE.md"), "# pkg\n")
  mkSub(toFolder, "docs")
  fs.symlinkSync(
    "../pkg/ARCHITECTURE.md",
    path.join(toFolder, "docs/ARCHITECTURE.md")
  )
  expect(loadConfig(toFolder).warnings).toStrictEqual([])
})

test("C18: paths.architecture はファイル名が ARCHITECTURE.md の要素だけを受け付ける", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: ["CLAUDE.md", "pkg/ARCHITECTURE.md"] }
  })
  const cfg = loadConfig(dir)
  expect(cfg.folderArchitecturePaths).toStrictEqual([
    path.join(dir, "pkg/ARCHITECTURE.md")
  ])
  expect(cfg.warnings).toHaveLength(1)
  expect(cfg.warnings[0]).toContain("ファイル名")
})

test("C19: 移動の警告の文言は条件ごとに分け、移す候補を migrationCandidates で返す", () => {
  // 挙げたフォルダの文書だけがあるときは「挙げれば残せる」を出さない。
  const folders = mkTmp()
  writeConfig(folders, {
    version: 1,
    paths: { architecture: ["a/ARCHITECTURE.md", "b/ARCHITECTURE.md"] }
  })
  for (const name of ["a", "b"]) {
    mkSub(folders, name)
    fs.writeFileSync(path.join(folders, name, "ARCHITECTURE.md"), "# x\n")
  }
  const cfg = loadConfig(folders)
  expect(cfg.warnings).toHaveLength(1)
  expect(cfg.warnings[0]).toContain("正本にするもの")
  expect(cfg.warnings[0]).not.toContain("paths.architecture に挙げます")
  expect(cfg.migrationCandidates).toStrictEqual([
    "a/ARCHITECTURE.md",
    "b/ARCHITECTURE.md"
  ])

  // docs/ARCHITECTURE.md の候補には「挙げれば残せる」を添える。
  const docs = mkTmp()
  mkSub(docs, "docs")
  fs.writeFileSync(path.join(docs, "docs/ARCHITECTURE.md"), "# 旧\n")
  const legacy = loadConfig(docs)
  expect(legacy.warnings[0]).toContain("paths.architecture に挙げます")
  expect(legacy.migrationCandidates).toStrictEqual(["docs/ARCHITECTURE.md"])
})

test("C20: injection.excludeAgentTypes は空でない文字列の配列だけを受け付け、旧キーは警告なしで無視する", () => {
  const ok = mkTmp()
  writeConfig(ok, {
    version: 1,
    injection: {
      excludeAgentTypes: [" Explore ", "Explore", "chat-history:chat-recorder"],
      enabled: false,
      maxChars: 9000
    }
  })
  const cfg = loadConfig(ok)
  expect(cfg.excludeAgentTypes).toStrictEqual([
    "Explore",
    "chat-history:chat-recorder"
  ])
  expect(cfg.warnings).toStrictEqual([])

  for (const bad of ["Explore", ["Explore", ""], [1]]) {
    const dir = mkTmp()
    writeConfig(dir, { version: 1, injection: { excludeAgentTypes: bad } })
    const result = loadConfig(dir)
    expect(result.excludeAgentTypes, JSON.stringify(bad)).toStrictEqual([])
    expect(result.warnings, JSON.stringify(bad)).toHaveLength(1)
  }

  const none = mkTmp()
  expect(loadConfig(none).excludeAgentTypes).toStrictEqual([])
})

test("C21: document で管理する文書を選べ、未設定なら ARCHITECTURE.md になる", () => {
  for (const document of [undefined, ...DOCUMENT_NAMES]) {
    const dir = mkTmp()
    writeConfig(dir, { version: 1, document })
    const expected = document ?? "ARCHITECTURE.md"
    const cfg = loadConfig(dir)
    expect(cfg.document).toBe(expected)
    expect(cfg.architectureRelative).toBe(expected)
    expect(cfg.architecturePath).toBe(path.join(dir, expected))
    expect(cfg.warnings).toStrictEqual([])
  }
})

test("C22: document が 3 つの名前のどれでもなければ、理由を積んで ARCHITECTURE.md を使う", () => {
  for (const document of ["claude.md", "README.md", 1, null]) {
    const dir = mkTmp()
    writeConfig(dir, { version: 1, document })
    const cfg = loadConfig(dir)
    expect(cfg.document, String(document)).toBe("ARCHITECTURE.md")
    expect(cfg.warnings, String(document)).toHaveLength(1)
    expect(cfg.warnings[0]).toContain(JSON.stringify(document))
  }
})

test("C23: ARCHITECTURE.md でない文書を選ぶと、paths.architecture を無視し、移す候補も無い", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    document: "CLAUDE.md",
    paths: { architecture: ["api/ARCHITECTURE.md", "/abs"] }
  })
  mkSub(dir, "docs")
  fs.writeFileSync(path.join(dir, "docs/ARCHITECTURE.md"), "# x\n")
  const cfg = loadConfig(dir)
  expect(cfg.folderArchitecturePaths).toStrictEqual([])
  expect(cfg.migrationCandidates).toStrictEqual([])
  expect(cfg.warnings).toStrictEqual([
    "document が CLAUDE.md のため、paths.architecture を無視します。"
  ])
})

test("C24: ARCHITECTURE.md でない文書を選んでも、空の paths.architecture は警告しない", () => {
  for (const architecture of [[], ""]) {
    const dir = mkTmp()
    writeConfig(dir, {
      version: 1,
      document: "AGENTS.md",
      paths: { architecture }
    })
    const cfg = loadConfig(dir)
    expect(cfg.document).toBe("AGENTS.md")
    expect(cfg.warnings).toStrictEqual([])
  }
})

test("C25: paths.architecture の CLAUDE.md・AGENTS.md・CLAUDE.local.md は、大文字と小文字によらず移す候補にしない", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: ["CLAUDE.md", "sub/agents.md", "CLAUDE.local.md"] }
  })
  mkSub(dir, "sub")
  fs.writeFileSync(path.join(dir, "CLAUDE.md"), "# x\n")
  fs.writeFileSync(path.join(dir, "sub/agents.md"), "# x\n")
  fs.writeFileSync(path.join(dir, "CLAUDE.local.md"), "# x\n")
  expect(loadConfig(dir).migrationCandidates).toStrictEqual([])
})

test("C26: 未知の version では document も既定値になる", () => {
  const dir = mkTmp()
  writeConfig(dir, { version: 99, document: "CLAUDE.md" })
  expect(loadConfig(dir).document).toBe("ARCHITECTURE.md")
})

test("R4-a: 開始ディレクトリ自身に設定ファイルがある(inclusive 探索)", () => {
  const root = mkTmp()
  gitInit(root)
  const sub = mkSub(root, "sub")
  writeConfig(sub, { version: 1 })

  // 真の親から探索を始めると root(git ルート)になってしまう
  expect(findDocRoot(sub)).toBe(sub)
})

test("R4-b: シンボリックリンク経由の開始ディレクトリ → 実体パスで解決される", () => {
  const base = mkTmp()
  const real = mkSub(base, "real")
  writeConfig(real, {
    version: 1,
    paths: { architecture: "docs/a/ARCHITECTURE.md" }
  })
  const link = path.join(base, "link")
  fs.symlinkSync(real, link, "dir")

  expect(findDocRoot(link)).toBe(real)
  const cfg = loadConfig(link)
  expect(cfg.docRoot).toBe(real)
  expect(cfg.architecturePath).toBe(path.join(real, "ARCHITECTURE.md"))
  expect(cfg.folderArchitecturePaths).toStrictEqual([
    path.join(real, "docs", "a", "ARCHITECTURE.md")
  ])
})

test("R4-c: git バイナリが無い環境 → 例外を投げず段 3 へ落ちる", () => {
  const root = mkTmp()
  gitInit(root)
  const sub = mkSub(root, "sub")
  const originalPath = process.env.PATH

  try {
    process.env.PATH = path.join(root, "no-such-bin-dir")
    expect(() => findDocRoot(sub)).not.toThrow()
    expect(findDocRoot(sub)).toBe(sub)
    const cfg = loadConfig(sub)
    expect(cfg.docRoot).toBe(sub)
    expect(cfg.warnings).toStrictEqual([])
  } finally {
    process.env.PATH = originalPath
  }
})

test("R4-d: ネストした git リポジトリ → 内側のリポジトリルートを採る", () => {
  const outer = mkTmp()
  gitInit(outer)
  const inner = mkSub(outer, "inner")
  gitInit(inner)
  const sub = mkSub(outer, "inner", "sub")

  expect(findDocRoot(sub)).toBe(inner)
})

test("R4-h: git 管理外のワークスペースの直下の設定ファイルは、その中のリポジトリから拾わない", () => {
  const ws = mkTmp()
  writeConfig(ws, { version: 1 })
  const repo = mkSub(ws, "repo")
  gitInit(repo)
  const sub = mkSub(repo, "sub")
  expect(findDocRoot(sub)).toBe(repo)
})

test("R4-g: 親の設定ファイルは git の境界を越えて拾わない(親の中に置いた worktree)", () => {
  const outer = mkTmp()
  gitInit(outer)
  writeConfig(outer, { version: 1 })
  const inner = mkSub(outer, "worktrees", "x")
  gitInit(inner)
  const sub = mkSub(outer, "worktrees", "x", "sub")

  expect(findDocRoot(sub)).toBe(inner)
  writeConfig(inner, { version: 1 })
  expect(findDocRoot(sub)).toBe(inner)
})

test("R4-e: Windows 形式の区切りを含む paths → POSIX と同じ位置に解決される", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: "documents\\ARCHITECTURE.md" }
  })
  const cfg = loadConfig(dir)

  expect(cfg.folderArchitecturePaths).toStrictEqual([
    path.join(dir, "documents", "ARCHITECTURE.md")
  ])
  expect(cfg.warnings).toStrictEqual([])
})

test("R4-f: Windows 形式の区切りでのルート脱出も拒否される", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: "..\\outside\\ARCHITECTURE.md" }
  })
  const cfg = loadConfig(dir)

  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.warnings.some((w) => w.includes("ルート外"))).toBe(true)
})

test("トップレベルが配列の JSON も壊れた JSON として扱う", () => {
  const dir = mkTmp()
  writeConfig(dir, '["ARCHITECTURE.md"]')
  const cfg = loadConfig(dir)

  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.warnings.length).toBeGreaterThanOrEqual(1)
})

test("トップレベルが null の JSON も壊れた JSON として扱う", () => {
  const dir = mkTmp()
  writeConfig(dir, "null")
  const cfg = loadConfig(dir)

  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.warnings.length).toBeGreaterThanOrEqual(1)
})

test("個別キーの型不整合はその項目だけ既定値に落ちる", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: 42 }
  })
  const cfg = loadConfig(dir)

  expect(cfg.architectureRelative).toBe(ARCHITECTURE_PATH)
  expect(cfg.warnings).toHaveLength(1)
})

test("解決結果をキャッシュしない", () => {
  const dir = mkTmp()
  writeConfig(dir, {
    version: 1,
    paths: { architecture: "docs/a/ARCHITECTURE.md" }
  })
  expect(loadConfig(dir).folderArchitecturePaths).toStrictEqual([
    path.join(dir, "docs/a/ARCHITECTURE.md")
  ])

  writeConfig(dir, {
    version: 1,
    paths: { architecture: "docs/b/ARCHITECTURE.md" }
  })
  expect(loadConfig(dir).folderArchitecturePaths).toStrictEqual([
    path.join(dir, "docs/b/ARCHITECTURE.md")
  ])
})

test("存在しない開始ディレクトリでも例外を投げない", () => {
  const dir = path.join(mkTmp(), "no", "such", "dir")
  expect(() => loadConfig(dir)).not.toThrow()
  expect(loadConfig(dir).architectureRelative).toBe(ARCHITECTURE_PATH)
})

// git を実行できない環境を作る。PATH を存在しないディレクトリだけにする。
// Bun は PATH が空だと既定の PATH で git を探すので、空にはしない
function withoutGit<T>(fn: () => T): T {
  const saved = process.env.PATH
  process.env.PATH = path.join(os.tmpdir(), "metatron-no-such-bin")
  try {
    return fn()
  } finally {
    process.env.PATH = saved
  }
}

// 呼ばれたら印を残して失敗する偽の git を PATH の先頭に置き、git が呼ばれたかを返す。
function gitCalledDuring(fn: () => void): boolean {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "fake-git-"))
  const marker = path.join(bin, "called")
  fs.writeFileSync(
    path.join(bin, "git"),
    `#!/bin/sh\necho called > "${marker}"\nexit 128\n`,
    { mode: 0o755 }
  )
  const saved = process.env.PATH
  process.env.PATH = bin
  try {
    fn()
    return fs.existsSync(marker)
  } finally {
    process.env.PATH = saved
    fs.rmSync(bin, { recursive: true, force: true })
  }
}

test("R1-g0: git を起動できない PATH を作れ、PATH が空なら git を起動しない", () => {
  const res = withoutGit(() => spawnSync("git", ["--version"]))
  expect(res.error).toBeDefined()
  // PATH が空のとき、ランタイムが既定の PATH で git を探しても、git を起動しない(Bun は起動し得る)
  const repo = mkTmp()
  gitInit(repo)
  const start = mkSub(repo, "src")
  const saved = process.env.PATH
  process.env.PATH = ""
  try {
    expect(findDocRoot(start)).toBe(start)
  } finally {
    process.env.PATH = saved
  }
})

test("R1-g1b: 開始ディレクトリに設定があれば git を呼ばない。無ければ呼ぶ", () => {
  const dir = mkTmp()
  const sub = mkSub(dir, "pkg")
  writeConfig(sub, { version: 1 })
  expect(gitCalledDuring(() => findDocRoot(sub))).toBe(false)
  const other = mkSub(dir, "other")
  expect(gitCalledDuring(() => findDocRoot(other))).toBe(true)
})

test("R1-g2b: 境界は git の toplevel ではなく .git から決まる(git を実行できないとき)", () => {
  const outer = mkTmp()
  writeConfig(outer, { version: 1 })
  const repo = mkSub(outer, "repo")
  gitInit(repo)
  const start = mkSub(repo, "src")
  // git が使えれば段 2 の toplevel を返す
  expect(findDocRoot(start)).toBe(repo)
  // git を実行できなければ .git で打ち切り、段 3 の開始ディレクトリを返す
  expect(withoutGit(() => findDocRoot(start))).toBe(start)
})

test("R1-g1: 開始ディレクトリに設定があれば、git を実行できなくてもそこを返す", () => {
  const dir = mkTmp()
  gitInit(dir)
  const sub = mkSub(dir, "pkg")
  writeConfig(sub, { version: 1 })
  expect(withoutGit(() => findDocRoot(sub))).toBe(sub)
})

test("R1-g2: git を実行できないときは .git を持つディレクトリで探索を打ち切る", () => {
  const outer = mkTmp()
  writeConfig(outer, { version: 1 })
  const wt = mkSub(outer, "worktrees", "wt")
  // worktree の .git はファイルである
  fs.writeFileSync(path.join(wt, ".git"), "gitdir: /nonexistent\n")
  const start = mkSub(wt, "src")
  expect(withoutGit(() => findDocRoot(start))).toBe(start)
})

test("R1-g3: git も .git も無ければファイルシステムのルートまで辿る", () => {
  const outer = mkTmp()
  writeConfig(outer, { version: 1 })
  const start = mkSub(outer, "a", "b")
  expect(withoutGit(() => findDocRoot(start))).toBe(outer)
})

test("gitSpawnEnv: PATH は絶対パスの要素だけに絞り、残らなければ null を返す", () => {
  const d = path.delimiter
  const abs = path.resolve("/usr/bin")
  expect(gitSpawnEnv({ PATH: "" })).toBeNull()
  expect(gitSpawnEnv({})).toBeNull()
  expect(gitSpawnEnv({ PATH: `bin${d}.` })).toBeNull()
  expect(gitSpawnEnv({ Path: `bin${d}${abs}${d}`, X: "1" })).toEqual({
    Path: abs,
    X: "1"
  })
})
