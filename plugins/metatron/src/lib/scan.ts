// コードベース解析(事実の収集)と、現行 ARCHITECTURE との乖離候補の算出。
//
// 出典: metatron 設計書 `harness-docs/design/2026-08-16-metatron-design.md`
// §9-1(scan が返す事実の表)/ §9-3(diff-architecture が返す乖離候補の表)。
// セクション名の正本はファイル契約
// `harness-docs/design/2026-08-16-file-contract-freeze.md` §4-1。
//
// この層は読み取り経路(契約 §4-3 の第 2 層)であり、フェイルオープンする。
// **例外を投げない。** 読めないディレクトリ・壊れた JSON はスキップして続行する。
// 走査はすべて打ち切り上限を持ち、上限に当たった事実は `truncation` に載せる。
//
// scan は「決定的に取れる事実」だけを返す。推測も文章生成もしない。
// diffArchitecture も同様に、決定的に検出できる乖離だけを候補に出す。
// 「散文の内容が実装と食い違う」といった意味的な乖離は候補に出さない(設計書 §9-3)。

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { findDocRoot, gitSpawnEnv } from "./config.js"
import { pathInside, readRealFile, realFileInside } from "./inside-root.js"

// ---------------------------------------------------------------------------
// 定数
// ---------------------------------------------------------------------------

/**
 * 契約 §4-1 の 8 セクション。見出し名と順序を固定する。
 *
 * `architecture.ts` の `ARCHITECTURE_HEADINGS` の独立複製である。片方だけを
 * 変えると「stage-architecture は通るが diff-architecture が見落とす」非対称と、
 * `section_missing` の偽陽性が同時に起きる(設計書 §9-2・§9-4)。
 */
export const ARCHITECTURE_SECTIONS = [
  "システム概要",
  "技術スタック",
  "ディレクトリ構成",
  "ドメインマップ",
  "コマンド定義",
  "テスト方針",
  "禁止事項",
  "変更時の追随"
] as const

/**
 * 廃止したセクションと、残っていたときの `legacy_section` の detail。
 * 見出しと移し先は `architecture.ts` の `LEGACY_HEADINGS` と対応させる。
 */
export const LEGACY_SECTIONS: Readonly<Record<string, string>> = {
  レイヤー構造:
    '## レイヤー構造 は 0.6.4 で廃止した旧見出しです。レイヤーと許される依存方向は ## ディレクトリ構成 へ、禁止する依存方向は ## 禁止事項 へ移し、旧見出しは stage-architecture の { "heading": "レイヤー構造", "remove": true } で削除します。',
  ディレクトリ構成と責務:
    '## ディレクトリ構成と責務 は 0.6.4 で廃止した旧見出しです。本文を ## ディレクトリ構成 へ移し、旧見出しは stage-architecture の { "heading": "ディレクトリ構成と責務", "remove": true } で削除します。',
  保護パス:
    '## 保護パス は 0.6.4 で廃止した旧見出しです。触らないパスは ## 禁止事項 へ、変更に慎重を要するパスは ## 変更時の追随 へ移し、旧見出しは stage-architecture の { "heading": "保護パス", "remove": true } で削除します。',
  "ADR 一覧":
    '## ADR 一覧 が残っています。metatron は ADR 機能を廃止したため、このセクションを管理しません。本文を残すなら別のファイルへ写してから、stage-architecture の { "heading": "ADR 一覧", "remove": true } で削除できます。'
}

/**
 * 走査から除外するディレクトリ名。
 * `node_modules` / `.git` と、主要なビルド出力・キャッシュ(設計書 §9-1)。
 * 名前での一致であり、階層を問わない。
 */
export const EXCLUDED_DIRECTORY_NAMES: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "target",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
  ".tox",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".astro",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".vercel",
  ".netlify",
  ".gradle",
  ".idea",
  ".pnpm-store"
])

/** lockfile → パッケージマネージャ。判定の優先順位はこの並び。 */
const LOCKFILES: ReadonlyArray<{ file: string; name: string }> = [
  { file: "pnpm-lock.yaml", name: "pnpm" },
  { file: "yarn.lock", name: "yarn" },
  { file: "package-lock.json", name: "npm" },
  { file: "npm-shrinkwrap.json", name: "npm" },
  { file: "bun.lockb", name: "bun" },
  { file: "bun.lock", name: "bun" },
  { file: "deno.lock", name: "deno" },
  { file: "uv.lock", name: "uv" },
  { file: "poetry.lock", name: "poetry" },
  { file: "Pipfile.lock", name: "pipenv" },
  { file: "Cargo.lock", name: "cargo" },
  { file: "go.sum", name: "go" },
  { file: "composer.lock", name: "composer" },
  { file: "Gemfile.lock", name: "bundler" }
]

/** JS 系パッケージマネージャ(`<pm> run <script>` の形を持つもの)。 */
const JS_PACKAGE_MANAGERS: ReadonlySet<string> = new Set([
  "pnpm",
  "npm",
  "yarn",
  "bun"
])

/** テストファイルを収めるとみなすディレクトリ名。 */
const TEST_DIRECTORY_NAMES: ReadonlySet<string> = new Set([
  "__tests__",
  "__test__",
  "tests",
  "test",
  "spec",
  "e2e"
])

/** 設定ファイル名(接頭辞) → テストフレームワーク。 */
const TEST_CONFIG_PREFIXES: ReadonlyArray<{
  prefix: string
  framework: string
}> = [
  { prefix: "vitest.config.", framework: "vitest" },
  { prefix: "vitest.workspace.", framework: "vitest" },
  { prefix: "jest.config.", framework: "jest" },
  { prefix: "playwright.config.", framework: "playwright" },
  { prefix: "cypress.config.", framework: "cypress" },
  { prefix: "karma.conf.", framework: "karma" },
  { prefix: ".mocharc.", framework: "mocha" }
]

/** 完全一致でテストフレームワークを示す設定ファイル。 */
const TEST_CONFIG_FILES: ReadonlyArray<{ file: string; framework: string }> = [
  { file: "cypress.json", framework: "cypress" },
  { file: "pytest.ini", framework: "pytest" },
  { file: "conftest.py", framework: "pytest" },
  { file: "tox.ini", framework: "tox" },
  { file: "phpunit.xml", framework: "phpunit" }
]

/** devDependencies / dependencies に現れたらテストフレームワークとみなす名前。 */
const TEST_DEPENDENCY_NAMES: ReadonlySet<string> = new Set([
  "vitest",
  "jest",
  "mocha",
  "ava",
  "tap",
  "uvu",
  "karma",
  "jasmine",
  "cypress",
  "playwright",
  "@playwright/test",
  "@jest/globals",
  "testing-library",
  "@testing-library/react",
  "node-tap"
])

// ---------------------------------------------------------------------------
// 型
// ---------------------------------------------------------------------------

export interface ScanLimits {
  /** ツリーとして返す深さ(既定 3。設計書 §9-1)。 */
  maxDepth: number
  /** 走査するディレクトリエントリの総数。 */
  maxEntries: number
  /** `files` として返すファイルパスの数。 */
  maxFiles: number
  /** `tree` として返すエントリの数。 */
  maxTreeEntries: number
  /** テストファイルとして記録するファイルの数(既定 200)。 */
  maxTestFiles: number
  /** ドメイン候補ごとに保持するサンプルパスの数。 */
  maxDomainSamples: number
  /** 見出しを読む既存ドキュメントの数。 */
  maxDocuments: number
  /** 1 文書あたりに読む見出しの数。 */
  maxHeadingsPerDocument: number
}

export const DEFAULT_SCAN_LIMITS: ScanLimits = {
  maxDepth: 3,
  maxEntries: 20000,
  maxFiles: 2000,
  maxTreeEntries: 2000,
  maxTestFiles: 200,
  maxDomainSamples: 12,
  maxDocuments: 50,
  maxHeadingsPerDocument: 200
}

export interface ScanOptions {
  /** 走査の基準ディレクトリ。省略時は `findDocRoot(startDir)` の結果。 */
  root?: string
  /** 読んでよい範囲。実体がこの中の通常のファイルだけを読む。省略時は root。 */
  boundary?: string
  /** 打ち切り上限の上書き。指定した項目だけ差し替わる。 */
  limits?: Partial<ScanLimits>
}

export interface PackageManagerFact {
  /** 判定結果。lockfile が 1 つも無ければ `null`。 */
  name: string | null
  /** 検出した lockfile(root からの相対パス)。 */
  lockfiles: string[]
  /** `package.json` の `packageManager` フィールド。無ければ `null`。 */
  packageManagerField: string | null
}

export interface LanguageFact {
  /** 言語・ランタイム名。 */
  name: string
  /** 判定の出所(root からの相対パス)。 */
  source: string
  /** 出所から決定的に取れた値。 */
  details: Record<string, string>
}

export interface DependencyEntry {
  name: string
  /** `package.json` に書かれたバージョン指定の文字列。 */
  version: string
}

export interface DependencyFacts {
  /** 読み取れた `package.json` の相対パス。読めなければ `null`。 */
  source: string | null
  dependencies: DependencyEntry[]
  devDependencies: DependencyEntry[]
}

export type CommandKind = "e2e" | "typecheck" | "test" | "lint" | "build"

export interface ScriptEntry {
  name: string
  command: string
}

export interface CommandCandidate {
  kind: CommandKind
  /** `scripts` のキー。 */
  script: string
  /** `scripts` の値。 */
  command: string
  /** パッケージマネージャを前置した実行形。判定できなければ `null`。 */
  invocation: string | null
}

export interface TreeEntry {
  /** root からの相対パス(区切りは常に `/`)。 */
  path: string
  /** root 直下を 1 とする深さ。 */
  depth: number
  type: "directory" | "file"
}

export interface TestConfigFact {
  framework: string
  /** root からの相対パス。 */
  path: string
}

export interface TestFilePattern {
  /** 命名パターン(例: `*.test.ts`)。 */
  pattern: string
  count: number
  /** 実例(最大 3 件)。 */
  examples: string[]
}

export interface TestFrameworkFacts {
  /** 設定ファイルから検出したフレームワーク。 */
  configs: TestConfigFact[]
  /** `package.json` の依存から検出したフレームワーク名。 */
  fromDependencies: string[]
  /** テストファイルの命名パターンと件数。 */
  filePatterns: TestFilePattern[]
  /** テストファイルを含むディレクトリ(root からの相対パス)。 */
  directories: string[]
}

export interface DomainCandidate {
  /** root からの相対パス(区切りは常に `/`)。 */
  path: string
  /** ディレクトリ名。 */
  name: string
  /** 配下のファイル数(再帰。除外ディレクトリを除く)。 */
  fileCount: number
  /** glob の突き合わせに使うサンプルパス。 */
  samplePaths: string[]
}

export interface DocumentHeading {
  /** `#` の個数。 */
  level: number
  /** 見出しの文字列(`#` と直後の空白を除いたもの)。 */
  text: string
}

export interface DocumentFact {
  /** root からの相対パス。 */
  path: string
  headings: DocumentHeading[]
  /** 見出しの上限に達して打ち切ったか。 */
  truncated: boolean
}

export interface ScanTruncation {
  /** ディレクトリ走査がエントリ数の上限に達した。 */
  walk: boolean
  /** `files` が上限に達した。 */
  files: boolean
  /** `tree` が上限に達した。 */
  tree: boolean
  /** テストファイルの検出が上限に達した。 */
  testFiles: boolean
  /** 見出しを読む文書数が上限に達した。 */
  documents: boolean
  /** 上限に当たった箇所の説明。空配列なら打ち切り無し。 */
  notes: string[]
}

export interface ScanResult {
  /** 走査の基準ディレクトリ(絶対パス)。 */
  root: string
  packageManager: PackageManagerFact
  languages: LanguageFact[]
  dependencies: DependencyFacts
  /** `package.json` の `scripts` 全件。 */
  scripts: ScriptEntry[]
  /** test / lint / build / typecheck / e2e に該当しそうなキー。 */
  commands: CommandCandidate[]
  /** 深さ `maxDepth` までのツリー。 */
  tree: TreeEntry[]
  /** 走査したファイル(root からの相対パス)。`maxFiles` で打ち切る。 */
  files: string[]
  /** 走査がたどらなかったシンボリックリンク(root からの相対パス)。リンク先は見ない。 */
  symlinks: string[]
  /** git の ignore に当たるパスを走査から外したか。git が使えないときは `false`。 */
  gitIgnoreApplied: boolean
  /** 除外ディレクトリを除いたファイルの総数。 */
  fileCount: number
  testFrameworks: TestFrameworkFacts
  domainCandidates: DomainCandidate[]
  documents: DocumentFact[]
  truncation: ScanTruncation
  /** 読めなかったディレクトリ・壊れた JSON 等の理由。空配列が正常。 */
  warnings: string[]
}

export type DiffFindingKind =
  | "section_missing"
  | "legacy_section"
  | "domain_gap"
  | "domain_dead_glob"

export interface DiffFinding {
  kind: DiffFindingKind
  /** 対象セクションの見出し名。 */
  section: string
  /** 対象(パッケージ名 / スクリプト名 / glob / ディレクトリ / 見出し名)。 */
  subject: string
  /** 1 行の説明。 */
  detail: string
}

export interface ArchitectureSection {
  /** 見出し名(`## ` を除いたもの)。 */
  heading: string
  /** セクション本文。見出し行は含めても含めなくてよい。 */
  body: string
}

/**
 * セクション本文の受け取り方。
 * 見出し名 → 本文の写像でも、`{ heading, body }` の配列でもよい。
 * **ファイルの読み取りとセクション分解は呼び出し元(CLI)の責務**であり、
 * この関数は architecture.ts に依存しない。
 */
export type ArchitectureSections =
  | Record<string, string>
  | ArchitectureSection[]

export interface DiffArchitectureInput {
  /** `scan()` の結果。 */
  scan: ScanResult
  /** 現行 ARCHITECTURE のセクション本文。 */
  sections: ArchitectureSections
  /**
   * ARCHITECTURE が存在したか。既定は `sections` が 1 つ以上あるかで判定する。
   * `false` のときは 8 セクションすべてを `section_missing` として返す。
   */
  architectureExists?: boolean
  /**
   * `metatron:domains` の抽出結果。
   * 抽出は architecture.ts の責務なので、呼び出し元が渡す。
   * `undefined` は「抽出していない」、`null` は「抽出できなかった」を表し、
   * どちらもドメイン関連の検出を行わない。
   */
  domains?: Record<string, string[]> | null
}

export interface DiffArchitectureResult {
  findings: DiffFinding[]
  /** 技術スタックとコマンドの定義が置かれうるファイル(root からの相対パス)。 */
  sources: string[]
  /** 決定的に検出できないため実施しなかった項目の理由。 */
  skipped: string[]
  warnings: string[]
}

// ---------------------------------------------------------------------------
// 小道具
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

/** 実体が boundary の中の通常のファイルなら、その実体を読む。外を指す symlink の先は読まない。 */
function readTextFile(file: string, boundary: string): string | null {
  const real = realFileInside(file, boundary)
  if (real === null) return null
  try {
    return readRealFile(real)?.toString("utf8") ?? null
  } catch {
    return null
  }
}

/**
 * 範囲の中の通常のファイルとして存在するか。範囲の外を指すリンクは、先の有無によらず false にする
 * (外のファイルの有無を出力に出さない)。
 */
function fileExists(file: string, boundary: string): boolean {
  if (!pathInside(file, boundary)) return false
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/** JSON を読む。読めない・壊れている場合は `null` を返し、例外を投げない。 */
function readJsonFile(file: string, root: string): unknown {
  const text = readTextFile(file, root)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * JSONC(コメント付き JSON)を読む。`tsconfig.json` がコメントを含みうるため。
 * 素の `JSON.parse` に失敗したときだけ、コメントを除去して 1 度だけ再試行する。
 */
function readJsoncFile(file: string, root: string): unknown {
  const text = readTextFile(file, root)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    // 文字列リテラルの中を壊さないよう、簡易な字句走査で除去する。
    let stripped = ""
    let inString = false
    let escaped = false
    let i = 0
    while (i < text.length) {
      const c = text[i] ?? ""
      if (inString) {
        stripped += c
        if (escaped) escaped = false
        else if (c === "\\") escaped = true
        else if (c === '"') inString = false
        i += 1
        continue
      }
      if (c === '"') {
        inString = true
        stripped += c
        i += 1
        continue
      }
      if (c === "/" && text[i + 1] === "/") {
        while (i < text.length && text[i] !== "\n") i += 1
        continue
      }
      if (c === "/" && text[i + 1] === "*") {
        i += 2
        while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
          i += 1
        }
        i += 2
        continue
      }
      stripped += c
      i += 1
    }
    // 末尾カンマも許容する(tsconfig で頻出)。
    stripped = stripped.replace(/,(\s*[}\]])/g, "$1")
    try {
      return JSON.parse(stripped)
    } catch {
      return null
    }
  }
}

/**
 * glob を正規表現へ変換する。
 * 意味は codiel `src/hooks/lib.ts` の `globToRegExp` と同じ
 * (`**` は任意深さ、`*` は 1 階層内、`?` は 1 文字)。
 * プラグイン間はソースを共有できないため独立に持つ(設計書 §3-3)。
 */
export function globToRegExp(glob: string): RegExp {
  let re = ""
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*"
        i++
        if (glob[i + 1] === "/") i++
      } else re += "[^/]*"
    } else if (c === "?") re += "[^/]"
    else re += (c ?? "").replace(/[.+^${}()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`^${re}$`)
}

/**
 * Markdown の見出しを抽出する。
 * 契約 §4-2 の正規化(末尾 `\r` の除去、0〜3 スペースのインデント許容)と
 * フェンス状態機械に従い、フェンス内の `#` を見出しと誤認しない。
 * ここは契約が規定する ARCHITECTURE の分解ではなく、既存文書の見出し一覧の
 * 収集であるため architecture.ts に依存しないが、判定規則は同じものを使う。
 */
export function extractHeadings(
  text: string,
  maxHeadings: number
): { headings: DocumentHeading[]; truncated: boolean } {
  const headings: DocumentHeading[] = []
  let truncated = false
  let fenceChar: string | null = null
  let fenceLength = 0

  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine
    const indent = /^ {0,3}/.exec(line)?.[0].length ?? 0
    if (/^ {4,}/.test(line)) {
      // インデント 4 以上は行頭とみなさない(契約 §4-2)。
      continue
    }
    const rest = line.slice(indent)

    if (fenceChar !== null) {
      const close = new RegExp(`^(\\${fenceChar}{${fenceLength},})[ \\t]*$`)
      if (close.test(rest)) {
        fenceChar = null
        fenceLength = 0
      }
      continue
    }

    const open = /^(`{3,}|~{3,})/.exec(rest)
    if (open) {
      const marker = open[1] ?? ""
      fenceChar = marker[0] ?? null
      fenceLength = marker.length
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(rest)
    if (heading) {
      if (headings.length >= maxHeadings) {
        truncated = true
        break
      }
      headings.push({
        level: (heading[1] ?? "").length,
        text: (heading[2] ?? "").trim()
      })
    }
  }

  return { headings, truncated }
}

/** フェンスで囲まれたブロックを取り除く。inline code の抽出前に使う。 */
function stripFencedBlocks(text: string): string {
  const kept: string[] = []
  let fenceChar: string | null = null
  let fenceLength = 0
  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine
    const rest = /^ {4,}/.test(line) ? line : line.replace(/^ {0,3}/, "")
    if (fenceChar !== null) {
      const close = new RegExp(`^(\\${fenceChar}{${fenceLength},})[ \\t]*$`)
      if (close.test(rest)) {
        fenceChar = null
        fenceLength = 0
      }
      continue
    }
    const open = /^(`{3,}|~{3,})/.exec(rest)
    if (open) {
      const marker = open[1] ?? ""
      fenceChar = marker[0] ?? null
      fenceLength = marker.length
      continue
    }
    kept.push(line)
  }
  return kept.join("\n")
}

/** フェンス外の inline code スパンを取り出す。 */
function extractInlineCode(text: string): string[] {
  const out: string[] = []
  const body = stripFencedBlocks(text)
  const re = /`([^`\n]+)`/g
  let m = re.exec(body)
  while (m !== null) {
    const token = (m[1] ?? "").trim()
    if (token !== "") out.push(token)
    m = re.exec(body)
  }
  return out
}

// ---------------------------------------------------------------------------
// scan: ディレクトリ走査
// ---------------------------------------------------------------------------

interface WalkState {
  limits: ScanLimits
  tree: TreeEntry[]
  files: string[]
  symlinks: string[]
  fileCount: number
  testFiles: string[]
  /** 深さ 1・2 のディレクトリ → 配下のファイル数。 */
  dirFileCounts: Map<string, number>
  /** 深さ 1・2 のディレクトリ → サンプルパス。 */
  dirSamples: Map<string, string[]>
  /** 深さ 1・2 のディレクトリ(出現順を保つため別に持つ)。 */
  dirs: Set<string>
  visited: number
  truncation: ScanTruncation
  unreadable: string[]
  ignored: ReadonlySet<string>
}

/**
 * git フックの中などで継承すると、root と別のリポジトリやインデックスを
 * 参照させうる環境変数。GIT_CEILING_DIRECTORIES はリポジトリの探索範囲を
 * 狭めるだけで別のリポジトリを指さず、config.ts のルート解決も従うので外さない。
 */
export const GIT_REPOSITORY_ENV_KEYS: readonly string[] = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE"
]

/**
 * root から見て git の ignore に当たるパス。ディレクトリは末尾に `/` を付けて持つ。
 * git 未インストール・git 管理外・失敗のときは `null` を返し、呼び出し元は除外しない。
 * add 前の未追跡ファイルは ignore に当たらない限り走査に残す。
 * `--directory` は、中身がすべて ignore 済みのディレクトリも `dir/` の 1 件にまとめる。
 */
function gitIgnoredPaths(root: string): ReadonlySet<string> | null {
  const env = gitSpawnEnv()
  if (env === null) return null
  for (const key of GIT_REPOSITORY_ENV_KEYS) delete env[key]
  try {
    const res = spawnSync(
      "git",
      [
        "ls-files",
        "-z",
        "--others",
        "--ignored",
        "--exclude-standard",
        "--directory"
      ],
      {
        cwd: root,
        env,
        encoding: "utf8",
        timeout: 10000,
        // 既定の 1MB では ignore 済みのファイルが多いと ENOBUFS で失敗する。
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true
      }
    )
    if (res.status !== 0 || typeof res.stdout !== "string") return null
    return new Set(res.stdout.split("\0").filter((p) => p !== ""))
  } catch {
    return null
  }
}

function isIgnored(
  ignored: ReadonlySet<string>,
  rel: string,
  isDirectory: boolean
): boolean {
  return ignored.has(isDirectory ? `${rel}/` : rel)
}

/** ルート直下のファイルの絶対パス。git の ignore に当たるなら `null`。 */
function rootFile(
  root: string,
  ignored: ReadonlySet<string>,
  rel: string
): string | null {
  return ignored.has(rel) ? null : path.join(root, rel)
}

function readRootText(
  root: string,
  ignored: ReadonlySet<string>,
  rel: string,
  boundary: string
): string | null {
  const file = rootFile(root, ignored, rel)
  return file === null ? null : readTextFile(file, boundary)
}

function recordFile(state: WalkState, rel: string): void {
  state.fileCount += 1
  if (state.files.length < state.limits.maxFiles) state.files.push(rel)
  else state.truncation.files = true

  // ドメイン候補は「トップレベルおよび src/ 直下」なので、
  // 深さ 1・2 の接頭辞にだけ集計すれば足りる(設計書 §9-1)。
  const segments = rel.split("/")
  for (let depth = 1; depth <= 2 && depth < segments.length; depth++) {
    const prefix = segments.slice(0, depth).join("/")
    state.dirFileCounts.set(prefix, (state.dirFileCounts.get(prefix) ?? 0) + 1)
    const samples = state.dirSamples.get(prefix)
    if (samples === undefined) state.dirSamples.set(prefix, [rel])
    else if (samples.length < state.limits.maxDomainSamples) samples.push(rel)
  }

  if (isTestFilePath(rel)) {
    if (state.testFiles.length < state.limits.maxTestFiles) {
      state.testFiles.push(rel)
    } else {
      state.truncation.testFiles = true
    }
  }
}

function pushTree(
  state: WalkState,
  rel: string,
  depth: number,
  type: "directory" | "file"
): void {
  if (depth > state.limits.maxDepth) return
  if (state.tree.length >= state.limits.maxTreeEntries) {
    state.truncation.tree = true
    return
  }
  state.tree.push({ path: rel, depth, type })
}

function walkDirectory(
  state: WalkState,
  dir: string,
  rel: string,
  depth: number
): void {
  if (state.truncation.walk) return

  let dirents: fs.Dirent[]
  try {
    dirents = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    state.unreadable.push(rel === "" ? "." : rel)
    return
  }
  dirents.sort((a, b) => compareStrings(a.name, b.name))

  for (const dirent of dirents) {
    if (state.visited >= state.limits.maxEntries) {
      state.truncation.walk = true
      return
    }
    state.visited += 1
    const childRel = rel === "" ? dirent.name : `${rel}/${dirent.name}`
    // シンボリックリンクは isDirectory / isFile のいずれでもないため、
    // ここで自然に読み飛ばされる。循環を踏まないための意図的な扱い。
    if (isIgnored(state.ignored, childRel, dirent.isDirectory())) continue
    if (dirent.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(dirent.name)) continue
      if (depth + 1 <= 2) state.dirs.add(childRel)
      pushTree(state, childRel, depth + 1, "directory")
      walkDirectory(state, path.join(dir, dirent.name), childRel, depth + 1)
    } else if (dirent.isFile()) {
      recordFile(state, childRel)
      pushTree(state, childRel, depth + 1, "file")
    } else if (dirent.isSymbolicLink()) {
      // リンクの先は見ず、位置だけを記録する(死んだ glob を断定しない材料)。
      state.symlinks.push(childRel)
    }
  }
}

/** テストファイルとみなすか(命名パターンまたはテストディレクトリ配下)。 */
function isTestFilePath(rel: string): boolean {
  return testFilePattern(rel) !== null
}

/**
 * テストファイルの命名パターンを返す。テストファイルでなければ `null`。
 * 判定は決定的な命名規則のみで行い、ファイルの中身は読まない。
 */
export function testFilePattern(rel: string): string | null {
  const segments = rel.split("/")
  const base = segments[segments.length - 1] ?? ""

  const dotted = /^.+\.(test|spec)\.([A-Za-z0-9]+)$/.exec(base)
  if (dotted) return `*.${dotted[1]}.${dotted[2]}`

  const pyPrefix = /^test_.+\.py$/.exec(base)
  if (pyPrefix) return "test_*.py"

  const underscore = /^.+_test\.([A-Za-z0-9]+)$/.exec(base)
  if (underscore) return `*_test.${underscore[1]}`

  const suffixTest = /^.+Test\.(java|kt|kts|cs|scala)$/.exec(base)
  if (suffixTest) return `*Test.${suffixTest[1]}`

  for (let i = 0; i < segments.length - 1; i++) {
    const dir = segments[i] ?? ""
    if (TEST_DIRECTORY_NAMES.has(dir)) {
      const ext = /\.([A-Za-z0-9]+)$/.exec(base)?.[1]
      return ext === undefined ? `${dir}/*` : `${dir}/*.${ext}`
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// scan: 事実の抽出
// ---------------------------------------------------------------------------

function scanPackageManager(
  root: string,
  ignored: ReadonlySet<string>,
  packageJson: Record<string, unknown> | null,
  warnings: string[],
  boundary: string
): PackageManagerFact {
  const lockfiles: string[] = []
  let name: string | null = null
  for (const entry of LOCKFILES) {
    const file = rootFile(root, ignored, entry.file)
    if (file === null || !fileExists(file, boundary)) continue
    lockfiles.push(entry.file)
    if (name === null) name = entry.name
  }
  if (lockfiles.length > 1) {
    warnings.push(
      `lockfile が複数あります(${lockfiles.join(", ")})。優先順位の先頭 ${String(name)} を採用しました。`
    )
  }
  const field = packageJson?.packageManager
  return {
    name,
    lockfiles,
    packageManagerField: typeof field === "string" ? field : null
  }
}

/** `key = "value"` 形式の 1 行を拾う簡易 TOML 読み(パーサは導入しない)。 */
function tomlValue(text: string, key: string): string | undefined {
  const re = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']*)["']\\s*$`, "m")
  return re.exec(text)?.[1]
}

function scanLanguages(
  root: string,
  ignored: ReadonlySet<string>,
  packageJson: Record<string, unknown> | null,
  boundary: string
): LanguageFact[] {
  const out: LanguageFact[] = []

  if (packageJson !== null) {
    const details: Record<string, string> = {}
    const engines = packageJson.engines
    if (isPlainObject(engines)) {
      for (const [k, v] of Object.entries(engines)) {
        if (typeof v === "string") details[`engines.${k}`] = v
      }
    }
    if (typeof packageJson.type === "string") details.type = packageJson.type
    out.push({ name: "Node.js", source: "package.json", details })
  }

  const tsconfigPath = rootFile(root, ignored, "tsconfig.json")
  if (
    tsconfigPath !== null &&
    fileExists(tsconfigPath, boundary) &&
    realFileInside(tsconfigPath, boundary) !== null
  ) {
    const details: Record<string, string> = {}
    const parsed = readJsoncFile(tsconfigPath, boundary)
    if (isPlainObject(parsed)) {
      const options = parsed.compilerOptions
      if (isPlainObject(options)) {
        for (const key of ["target", "module", "moduleResolution", "strict"]) {
          const value = options[key]
          if (typeof value === "string" || typeof value === "boolean") {
            details[key] = String(value)
          }
        }
      }
    }
    out.push({ name: "TypeScript", source: "tsconfig.json", details })
  }

  const pyproject = readRootText(root, ignored, "pyproject.toml", boundary)
  if (pyproject !== null) {
    const details: Record<string, string> = {}
    const requires = tomlValue(pyproject, "requires-python")
    if (requires !== undefined) details["requires-python"] = requires
    const name = tomlValue(pyproject, "name")
    if (name !== undefined) details.name = name
    out.push({ name: "Python", source: "pyproject.toml", details })
  }

  const goMod = readRootText(root, ignored, "go.mod", boundary)
  if (goMod !== null) {
    const details: Record<string, string> = {}
    const moduleName = /^module\s+(\S+)\s*$/m.exec(goMod)?.[1]
    if (moduleName !== undefined) details.module = moduleName
    const goVersion = /^go\s+(\S+)\s*$/m.exec(goMod)?.[1]
    if (goVersion !== undefined) details.go = goVersion
    out.push({ name: "Go", source: "go.mod", details })
  }

  const cargo = readRootText(root, ignored, "Cargo.toml", boundary)
  if (cargo !== null) {
    const details: Record<string, string> = {}
    const edition = tomlValue(cargo, "edition")
    if (edition !== undefined) details.edition = edition
    const rustVersion = tomlValue(cargo, "rust-version")
    if (rustVersion !== undefined) details["rust-version"] = rustVersion
    const name = tomlValue(cargo, "name")
    if (name !== undefined) details.name = name
    out.push({ name: "Rust", source: "Cargo.toml", details })
  }

  return out
}

function toDependencyEntries(raw: unknown): DependencyEntry[] {
  if (!isPlainObject(raw)) return []
  const out: DependencyEntry[] = []
  for (const [name, version] of Object.entries(raw)) {
    out.push({ name, version: typeof version === "string" ? version : "" })
  }
  out.sort((a, b) => compareStrings(a.name, b.name))
  return out
}

/**
 * `scripts` のキーがどの種別に該当しそうかを判定する。
 * 1 キーに 1 種別を割り当て、優先順位は e2e → typecheck → test → lint → build。
 * (`test:e2e` は e2e として扱う。)
 */
export function classifyScript(name: string): CommandKind | null {
  const key = name.toLowerCase().replace(/[-_:./\s]/g, "")
  if (
    key.includes("e2e") ||
    key.includes("playwright") ||
    key.includes("cypress")
  ) {
    return "e2e"
  }
  if (key.includes("typecheck") || key.includes("tsc")) return "typecheck"
  if (
    key.includes("test") ||
    key.includes("spec") ||
    key.includes("vitest") ||
    key.includes("jest")
  ) {
    return "test"
  }
  if (key.includes("lint") || key.includes("biome") || key.includes("eslint")) {
    return "lint"
  }
  if (
    key.includes("build") ||
    key.includes("compile") ||
    key.includes("bundle")
  ) {
    return "build"
  }
  return null
}

function scanScripts(
  packageJson: Record<string, unknown> | null,
  packageManager: string | null
): { scripts: ScriptEntry[]; commands: CommandCandidate[] } {
  const raw = packageJson?.scripts
  if (!isPlainObject(raw)) return { scripts: [], commands: [] }

  const scripts: ScriptEntry[] = []
  for (const [name, command] of Object.entries(raw)) {
    if (typeof command !== "string") continue
    scripts.push({ name, command })
  }
  scripts.sort((a, b) => compareStrings(a.name, b.name))

  const usable =
    packageManager !== null && JS_PACKAGE_MANAGERS.has(packageManager)
      ? packageManager
      : null

  const commands: CommandCandidate[] = []
  for (const script of scripts) {
    const kind = classifyScript(script.name)
    if (kind === null) continue
    commands.push({
      kind,
      script: script.name,
      command: script.command,
      invocation: usable === null ? null : `${usable} run ${script.name}`
    })
  }
  return { scripts, commands }
}

function scanTestFrameworks(
  root: string,
  state: WalkState,
  dependencies: DependencyFacts,
  boundary: string
): TestFrameworkFacts {
  const configs: TestConfigFact[] = []
  const seenConfigs = new Set<string>()
  // 設定ファイルはルート直下と深さ 2 までのツリー上の実在ファイルから拾う。
  for (const entry of state.tree) {
    if (entry.type !== "file") continue
    if (entry.depth > 2) continue
    const base = entry.path.split("/").pop() ?? ""
    let framework: string | null = null
    for (const candidate of TEST_CONFIG_FILES) {
      if (base === candidate.file) framework = candidate.framework
    }
    if (framework === null) {
      for (const candidate of TEST_CONFIG_PREFIXES) {
        if (base.startsWith(candidate.prefix)) framework = candidate.framework
      }
    }
    if (framework === null) continue
    const key = `${framework}\u0000${entry.path}`
    if (seenConfigs.has(key)) continue
    seenConfigs.add(key)
    configs.push({ framework, path: entry.path })
  }

  // pyproject.toml の [tool.pytest] は設定ファイルと同じ強さの決定的な signal。
  const pyproject = readRootText(
    root,
    state.ignored,
    "pyproject.toml",
    boundary
  )
  if (pyproject !== null && /^\s*\[tool\.pytest/m.test(pyproject)) {
    configs.push({ framework: "pytest", path: "pyproject.toml" })
  }
  configs.sort(
    (a, b) =>
      compareStrings(a.framework, b.framework) || compareStrings(a.path, b.path)
  )

  const fromDependencies: string[] = []
  for (const dep of [
    ...dependencies.dependencies,
    ...dependencies.devDependencies
  ]) {
    if (TEST_DEPENDENCY_NAMES.has(dep.name)) fromDependencies.push(dep.name)
  }
  fromDependencies.sort(compareStrings)

  const patternMap = new Map<string, { count: number; examples: string[] }>()
  const directories = new Set<string>()
  for (const file of state.testFiles) {
    const pattern = testFilePattern(file)
    if (pattern === null) continue
    const current = patternMap.get(pattern)
    if (current === undefined) {
      patternMap.set(pattern, { count: 1, examples: [file] })
    } else {
      current.count += 1
      if (current.examples.length < 3) current.examples.push(file)
    }
    const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "."
    directories.add(dir)
  }
  const filePatterns: TestFilePattern[] = [...patternMap.entries()]
    .map(([pattern, v]) => ({
      pattern,
      count: v.count,
      examples: v.examples
    }))
    .sort((a, b) => b.count - a.count || compareStrings(a.pattern, b.pattern))

  return {
    configs,
    fromDependencies: [...new Set(fromDependencies)],
    filePatterns,
    directories: [...directories].sort(compareStrings)
  }
}

function scanDomainCandidates(state: WalkState): DomainCandidate[] {
  const out: DomainCandidate[] = []
  for (const dir of state.dirs) {
    const depth = dir.split("/").length
    // トップレベル、および src/ 直下だけを候補にする(設計書 §9-1)。
    if (depth === 2 && !dir.startsWith("src/")) continue
    out.push({
      path: dir,
      name: dir.split("/").pop() ?? dir,
      fileCount: state.dirFileCounts.get(dir) ?? 0,
      samplePaths: state.dirSamples.get(dir) ?? []
    })
  }
  out.sort((a, b) => compareStrings(a.path, b.path))
  return out
}

function collectMarkdownFiles(
  dir: string,
  rel: string,
  depth: number,
  maxDepth: number,
  out: string[],
  limit: number,
  ignored: ReadonlySet<string>
): void {
  if (depth > maxDepth || out.length >= limit) return
  let dirents: fs.Dirent[]
  try {
    dirents = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  dirents.sort((a, b) => compareStrings(a.name, b.name))
  for (const dirent of dirents) {
    if (out.length >= limit) return
    const childRel = rel === "" ? dirent.name : `${rel}/${dirent.name}`
    if (isIgnored(ignored, childRel, dirent.isDirectory())) continue
    if (dirent.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(dirent.name)) continue
      collectMarkdownFiles(
        path.join(dir, dirent.name),
        childRel,
        depth + 1,
        maxDepth,
        out,
        limit,
        ignored
      )
    } else if (dirent.isFile() && /\.md$/i.test(dirent.name)) {
      out.push(childRel)
    }
  }
}

function scanDocuments(
  root: string,
  boundary: string,
  limits: ScanLimits,
  truncation: ScanTruncation,
  ignored: ReadonlySet<string>,
  warnings: string[]
): DocumentFact[] {
  const targets: string[] = []

  // ルート直下の README / CLAUDE(大文字小文字を問わない)。
  let rootEntries: fs.Dirent[] = []
  try {
    rootEntries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    rootEntries = []
  }
  rootEntries.sort((a, b) => compareStrings(a.name, b.name))
  for (const dirent of rootEntries) {
    if (!dirent.isFile() || ignored.has(dirent.name)) continue
    const lower = dirent.name.toLowerCase()
    if (lower === "readme.md" || lower === "claude.md")
      targets.push(dirent.name)
  }

  // docs/ 配下の md(深さ 3 まで)。
  const docsDir = path.join(root, "docs")
  const docsFiles: string[] = []
  // docs 自体が範囲の外を指すリンクなら一覧も取らない。外のファイル名が警告に出る。
  const docsIgnored = isIgnored(ignored, "docs", true)
  const docsInside = docsIgnored || pathInside(docsDir, boundary)
  if (!docsInside) {
    warnings.push(
      "docs の実体が metatron.config.json のあるフォルダの外にあるため、その中の文書を読みませんでした。"
    )
  }
  if (docsInside && !docsIgnored) {
    collectMarkdownFiles(
      docsDir,
      "docs",
      1,
      3,
      docsFiles,
      limits.maxDocuments,
      ignored
    )
  }
  for (const file of docsFiles) targets.push(file)

  const documents: DocumentFact[] = []
  const outsideDocuments: string[] = []
  for (const rel of targets) {
    if (documents.length >= limits.maxDocuments) {
      truncation.documents = true
      break
    }
    const file = path.join(root, rel)
    const text = readTextFile(file, boundary)
    if (text === null) {
      if (realFileInside(file, boundary) === null) outsideDocuments.push(rel)
      continue
    }
    const { headings, truncated } = extractHeadings(
      text,
      limits.maxHeadingsPerDocument
    )
    documents.push({ path: rel, headings, truncated })
  }
  if (outsideDocuments.length > 0) {
    warnings.push(
      `${outsideDocuments.join(", ")} の実体が metatron.config.json のあるフォルダの外にあるか、通常のファイルでないため、見出しを読みませんでした。`
    )
  }
  return documents
}

// ---------------------------------------------------------------------------
// scan 本体
// ---------------------------------------------------------------------------

function scanInner(
  startDir: string | undefined,
  options: ScanOptions
): ScanResult {
  const limits: ScanLimits = { ...DEFAULT_SCAN_LIMITS, ...options.limits }
  const root =
    options.root !== undefined
      ? path.resolve(options.root)
      : findDocRoot(startDir)
  const boundary =
    options.boundary !== undefined ? path.resolve(options.boundary) : root

  const warnings: string[] = []
  const truncation: ScanTruncation = {
    walk: false,
    files: false,
    tree: false,
    testFiles: false,
    documents: false,
    notes: []
  }

  const ignored = gitIgnoredPaths(root)
  const state: WalkState = {
    limits,
    tree: [],
    files: [],
    symlinks: [],
    fileCount: 0,
    testFiles: [],
    dirFileCounts: new Map(),
    dirSamples: new Map(),
    dirs: new Set(),
    visited: 0,
    truncation,
    unreadable: [],
    ignored: ignored ?? new Set()
  }
  walkDirectory(state, root, "", 0)

  if (state.unreadable.length > 0) {
    const shown = state.unreadable.slice(0, 5).join(", ")
    warnings.push(
      `読めなかったディレクトリを ${String(state.unreadable.length)} 件スキップしました(${shown})。`
    )
  }

  const packageJsonPath = rootFile(root, state.ignored, "package.json")
  const packageJsonRaw =
    packageJsonPath === null ? null : readJsonFile(packageJsonPath, boundary)
  const packageJsonExists =
    packageJsonPath !== null && fileExists(packageJsonPath, boundary)
  const packageJson = isPlainObject(packageJsonRaw) ? packageJsonRaw : null
  // 名前で読む設定ファイルのうち、あるのに実体が範囲の外か通常のファイルでないため読まなかったもの。
  const skippedConfigs = [
    "package.json",
    "tsconfig.json",
    "pyproject.toml",
    "go.mod",
    "Cargo.toml"
  ].filter((rel) => {
    const file = rootFile(root, state.ignored, rel)
    // 外を指すリンクは、先の有無によらず同じく警告する(外のファイルの有無を出さない)。
    return (
      file !== null &&
      (!pathInside(file, boundary) ||
        (fs.existsSync(file) && realFileInside(file, boundary) === null))
    )
  })
  if (skippedConfigs.length > 0) {
    warnings.push(
      `${skippedConfigs.join(", ")} の実体が metatron.config.json のあるフォルダの外にあるか、通常のファイルでないため、読みませんでした。`
    )
  }
  if (
    packageJsonExists &&
    packageJson === null &&
    !skippedConfigs.includes("package.json")
  ) {
    warnings.push(
      "package.json を JSON として読めなかったため、依存とコマンドを収集できませんでした。"
    )
  }

  const packageManager = scanPackageManager(
    root,
    state.ignored,
    packageJson,
    warnings,
    boundary
  )
  const languages = scanLanguages(root, state.ignored, packageJson, boundary)
  const dependencies: DependencyFacts = {
    source: packageJson === null ? null : "package.json",
    dependencies: toDependencyEntries(packageJson?.dependencies),
    devDependencies: toDependencyEntries(packageJson?.devDependencies)
  }
  const { scripts, commands } = scanScripts(packageJson, packageManager.name)
  const testFrameworks = scanTestFrameworks(root, state, dependencies, boundary)
  const domainCandidates = scanDomainCandidates(state)
  const documents = scanDocuments(
    root,
    boundary,
    limits,
    truncation,
    state.ignored,
    warnings
  )

  if (truncation.walk) {
    truncation.notes.push(
      `ディレクトリ走査を ${String(limits.maxEntries)} エントリで打ち切りました。`
    )
  }
  if (truncation.files) {
    truncation.notes.push(
      `ファイル一覧を ${String(limits.maxFiles)} 件で打ち切りました。`
    )
  }
  if (truncation.tree) {
    truncation.notes.push(
      `ツリーを ${String(limits.maxTreeEntries)} エントリで打ち切りました。`
    )
  }
  if (truncation.testFiles) {
    truncation.notes.push(
      `テストファイルの検出を ${String(limits.maxTestFiles)} 件で打ち切りました。`
    )
  }
  if (truncation.documents) {
    truncation.notes.push(
      `見出しを読む文書を ${String(limits.maxDocuments)} 件で打ち切りました。`
    )
  }

  return {
    root,
    packageManager,
    languages,
    dependencies,
    scripts,
    commands,
    tree: state.tree,
    files: state.files,
    symlinks: state.symlinks,
    gitIgnoreApplied: ignored !== null,
    fileCount: state.fileCount,
    testFrameworks,
    domainCandidates,
    documents,
    truncation,
    warnings
  }
}

/**
 * コードベースから決定的に取れる事実を収集する(設計書 §9-1)。
 *
 * 推測も文章生成もしない。**例外を投げない。**
 * 読めないディレクトリ・壊れた JSON はスキップして続行し、理由を `warnings` に積む。
 * 走査の打ち切り上限に当たった場合は `truncation` に載せる。
 */
export function scan(startDir?: string, options: ScanOptions = {}): ScanResult {
  try {
    return scanInner(startDir, options)
  } catch (error) {
    let root: string
    try {
      root = options.root ?? path.resolve(startDir ?? process.cwd())
    } catch {
      root = options.root ?? startDir ?? "."
    }
    const reason = error instanceof Error ? error.message : String(error)
    return {
      root,
      packageManager: {
        name: null,
        lockfiles: [],
        packageManagerField: null
      },
      languages: [],
      dependencies: { source: null, dependencies: [], devDependencies: [] },
      scripts: [],
      commands: [],
      tree: [],
      files: [],
      symlinks: [],
      gitIgnoreApplied: false,
      fileCount: 0,
      testFrameworks: {
        configs: [],
        fromDependencies: [],
        filePatterns: [],
        directories: []
      },
      domainCandidates: [],
      documents: [],
      truncation: {
        walk: false,
        files: false,
        tree: false,
        testFiles: false,
        documents: false,
        notes: []
      },
      warnings: [`コードベースの走査に失敗しました: ${reason}`]
    }
  }
}

// ---------------------------------------------------------------------------
// diffArchitecture
// ---------------------------------------------------------------------------

const FINDING_ORDER: Record<DiffFindingKind, number> = {
  section_missing: 0,
  legacy_section: 1,
  domain_gap: 7,
  domain_dead_glob: 8
}

function normalizeSections(
  sections: ArchitectureSections
): Map<string, string> {
  const map = new Map<string, string>()
  if (Array.isArray(sections)) {
    for (const section of sections) {
      if (section === null || typeof section !== "object") continue
      const heading = String(section.heading ?? "").trim()
      if (heading === "") continue
      // 同名の見出しが複数あるときは最初のものを採る(契約 §4-2)。
      if (map.has(heading)) continue
      map.set(heading, String(section.body ?? ""))
    }
    return map
  }
  if (isPlainObject(sections)) {
    for (const [heading, body] of Object.entries(sections)) {
      const key = heading.trim()
      if (key === "") continue
      if (map.has(key)) continue
      map.set(key, typeof body === "string" ? body : "")
    }
  }
  return map
}

/**
 * 技術スタックとコマンドの定義が置かれうるファイルの名前。
 * `## 技術スタック` と `## コマンド定義` は要約であり、マニフェストの写しではないため
 * 機械的に突き合わせない。突き合わせる AI が読む先として、ありかだけを返す。
 */
const SOURCE_FILE_RES: readonly RegExp[] = [
  // マニフェスト
  /^package\.json$/,
  /^deno\.jsonc?$/,
  /^pyproject\.toml$/,
  /^requirements[^/]*\.txt$/,
  /^Pipfile$/,
  /^go\.mod$/,
  /^Cargo\.toml$/,
  /^Gemfile$/,
  /^composer\.json$/,
  /^pom\.xml$/,
  /^build\.gradle(\.kts)?$/,
  /^mix\.exs$/,
  /\.(cs|fs|vb)proj$/,
  /^setup\.(py|cfg)$/,
  /^environment\.ya?ml$/,
  /^pubspec\.yaml$/,
  /^Package\.swift$/,
  /^build\.sbt$/,
  /^settings\.gradle(\.kts)?$/,
  // ワークスペース・ランタイムのバージョン定義
  /^pnpm-workspace\.yaml$/,
  /^(turbo|nx)\.json$/,
  /^bunfig\.toml$/,
  /^\.(nvmrc|node-version|python-version|ruby-version|tool-versions)$/,
  /^\.?mise\.toml$/,
  /^flake\.nix$/,
  /^CMakeLists\.txt$/,
  /^Earthfile$/,
  /^Procfile$/,
  /^rust-toolchain(\.toml)?$/,
  // タスクランナー
  /^(GNU)?[Mm]akefile$/,
  /^\.?[Jj]ustfile$/,
  /^Taskfile(\.dist)?\.ya?ml$/,
  /^Rakefile$/,
  /^tox\.ini$/,
  // コンテナ
  /^([Dd]ockerfile|Containerfile)(\..+)?$/,
  /\.(Dockerfile|Containerfile)$/,
  /^\.?devcontainer\.json$/,
  /^(docker-)?compose[^/]*\.ya?ml$/
]

function collectSources(result: ScanResult, skipped: string[]): string[] {
  if (result.truncation.files || result.truncation.walk) {
    skipped.push(
      "技術スタック / コマンドの定義のありか: ファイル走査が打ち切り上限に達したため、sources は一部だけです。"
    )
  }
  return result.files
    .filter((file) => {
      const base = file.slice(file.lastIndexOf("/") + 1)
      return SOURCE_FILE_RES.some((re) => re.test(base))
    })
    .sort(compareStrings)
}

/**
 * root からの相対パスが、各階層の名前の大文字小文字まで一致して実在するか。
 * 大文字小文字を区別しないファイルシステムでも、区別するものと同じ結果を返す。
 * シンボリックリンクを含むパスはたどらず `false` を返す。
 */
function existsFromRoot(root: string, relative: string): boolean {
  return pathStateFromRoot(root, relative) === "exists"
}

/**
 * root からの相対パスの状態。各階層の名前は大文字小文字まで完全一致で比べる。
 * 途中にシンボリックリンクがあれば、その先をたどらず `"link"` を返す。
 */
function pathStateFromRoot(
  root: string,
  relative: string
): "exists" | "missing" | "link" {
  let current = root
  for (const segment of relative.split("/")) {
    let names: string[]
    try {
      names = fs.readdirSync(current)
    } catch {
      return "missing"
    }
    if (!names.includes(segment)) return "missing"
    current = path.join(current, segment)
    try {
      if (fs.lstatSync(current).isSymbolicLink()) return "link"
    } catch {
      return "missing"
    }
  }
  return "exists"
}

/** glob の先頭から、ワイルドカードを含まない区間だけをつないだもの。 */
function globLiteralPrefix(glob: string): string {
  const literal: string[] = []
  for (const segment of glob.split("/")) {
    if (/[*?[\]{}]/.test(segment)) break
    literal.push(segment)
  }
  return literal.join("/")
}

/** glob の 1 区間が、走査の除外ディレクトリの名前に一致しうるか。 */
function segmentMayMatchExcluded(segment: string): boolean {
  if (segment === "**") return true
  // 波かっこ・角かっこの区間は、展開の解釈をせず一致しうるものとして扱う。
  if (/[[\]{}]/.test(segment)) return true
  if (!/[*?]/.test(segment)) return EXCLUDED_DIRECTORY_NAMES.has(segment)
  const re = new RegExp(
    `^${segment
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")}$`
  )
  return [...EXCLUDED_DIRECTORY_NAMES].some((name) => re.test(name))
}

function diffDirectories(
  result: ScanResult,
  section: string,
  body: string | undefined,
  skipped: string[]
): void {
  if (body === undefined) return

  // 書式は全ディレクトリの網羅を求めない。書かれていないディレクトリは乖離にせず、
  // 置き場を迷うものが無いかを確かめる材料として 1 行だけ返す。
  const unlisted = result.tree
    .filter(
      (entry) =>
        entry.type === "directory" &&
        entry.depth === 1 &&
        !body.includes(entry.path)
    )
    .map((entry) => entry.path)
  if (unlisted.length > 0) {
    skipped.push(
      `ディレクトリ構成の未記載: ## ${section} に名前の無いトップレベルのディレクトリ(${unlisted.join(", ")})は、全件を書かない規定のため乖離として扱いませんでした。`
    )
  }

  // 書かれたパスがどこを基準にした相対パスか(ルートか、パッケージか、リンクの先か)は
  // 決められないため、消失は断定しない。ルートから実在を確かめられないパスを並べ、
  // AI が確かめる材料として返す。
  const seen = new Set<string>()
  const unconfirmed: string[] = []
  for (const raw of extractInlineCode(body)) {
    const token = raw.replace(/\/+$/, "")
    if (token === "" || seen.has(token)) continue
    seen.add(token)
    // ワイルドカードを含むものはディレクトリではなく glob なので見ない。
    if (/[*?[\]{}]/.test(token)) continue
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(token)) continue
    // `/` を含まない 1 語はパスかどうかを区別できないため見ない。
    if (!token.includes("/")) continue
    // `.` と `..` の区間を含むパスは、プロジェクトの外を確かめないよう見ない。
    if (token.split("/").some((seg) => seg === "." || seg === "..")) continue
    if (existsFromRoot(result.root, token)) continue
    unconfirmed.push(token)
  }
  if (unconfirmed.length > 0) {
    skipped.push(
      `ディレクトリの実在の未確認: ## ${section} に書かれた次のパスは、ルートからは実在を確かめられませんでした。パッケージ内の相対パスやリンクの先でありうるため、消えたとは断定していません。どこを指すかを確かめてください: ${unconfirmed.join(", ")}`
    )
  }
}

function diffDomains(
  result: ScanResult,
  domains: Record<string, string[]> | null | undefined,
  findings: DiffFinding[],
  skipped: string[]
): void {
  const section = "ドメインマップ"
  if (domains === undefined || domains === null) {
    skipped.push(
      "ドメインマップの穴・死んだ glob: metatron:domains の抽出結果が渡されていないため検出しませんでした。"
    )
    return
  }

  const globs: Array<{ domain: string; glob: string; re: RegExp }> = []
  for (const [domain, patterns] of Object.entries(domains)) {
    if (!Array.isArray(patterns)) continue
    for (const glob of patterns) {
      if (typeof glob !== "string" || glob === "") continue
      globs.push({ domain, glob, re: globToRegExp(glob) })
    }
  }

  // 穴: 実在するソースディレクトリのうち、配下のどのファイルもどの glob に
  // 一致しないもの。サンプルが 1 件も無い(空ディレクトリ)ものは判定しない。
  for (const candidate of result.domainCandidates) {
    if (candidate.samplePaths.length === 0) continue
    const covered = candidate.samplePaths.some((file) =>
      globs.some((g) => g.re.test(file))
    )
    if (covered) continue
    findings.push({
      kind: "domain_gap",
      section,
      subject: candidate.path,
      detail: `${candidate.path}(ファイル ${String(candidate.fileCount)} 件)が metatron:domains のどの glob にも一致しません。`
    })
  }

  // 死んだ glob: どのファイルにも一致しないもの。
  // ファイル一覧が打ち切られていると「一致しない」が事実にならないため検出しない。
  if (result.truncation.files || result.truncation.walk) {
    skipped.push(
      "ドメインマップの死んだ glob: ファイル走査が打ち切り上限に達したため検出しませんでした。"
    )
    return
  }
  const unconfirmedGlobs: string[] = []
  for (const g of globs) {
    if (result.files.some((file) => g.re.test(file))) continue
    // 先頭のリテラル部分(`src/old/**` の `src/old`)がルートから実在しなければ断定できる。
    // 実在する場合でも、走査は除外ディレクトリとシンボリックリンクの中に入らないため、
    // そこに一致しうる glob は一致するファイルが無いことを断定できない。
    const prefix = globLiteralPrefix(g.glob)
    const state =
      prefix === "" ? "exists" : pathStateFromRoot(result.root, prefix)
    if (state !== "missing") {
      const mayHide =
        state === "link" ||
        g.glob.split("/").some(segmentMayMatchExcluded) ||
        result.symlinks.some(
          (link) =>
            prefix === "" || link === prefix || link.startsWith(`${prefix}/`)
        )
      if (mayHide) {
        unconfirmedGlobs.push(g.glob)
        continue
      }
    }
    findings.push({
      kind: "domain_dead_glob",
      section,
      subject: g.glob,
      detail: result.gitIgnoreApplied
        ? `ドメイン ${g.domain} の glob ${g.glob} が、gitignore を除く走査対象のどのファイルにも一致しません。`
        : `ドメイン ${g.domain} の glob ${g.glob} がどのファイルにも一致しません。`
    })
  }
  if (unconfirmedGlobs.length > 0) {
    skipped.push(
      `ドメインマップの死んだ glob の未確認: 走査が入らない除外ディレクトリやシンボリックリンクの中に一致しうる glob(${unconfirmedGlobs.join(", ")})は、一致するファイルの有無を確かめられないため判定しませんでした。`
    )
  }
}

function diffArchitectureInner(
  input: DiffArchitectureInput
): DiffArchitectureResult {
  const findings: DiffFinding[] = []
  const skipped: string[] = []
  const warnings: string[] = []

  const sections = normalizeSections(input.sections)
  const exists = input.architectureExists ?? sections.size > 0

  for (const heading of ARCHITECTURE_SECTIONS) {
    if (exists && sections.has(heading)) continue
    findings.push({
      kind: "section_missing",
      section: heading,
      subject: heading,
      detail: exists
        ? `## ${heading} が ARCHITECTURE にありません。`
        : `ARCHITECTURE が無いため ## ${heading} もありません。`
    })
  }

  for (const [heading, detail] of Object.entries(LEGACY_SECTIONS)) {
    if (!exists || !sections.has(heading)) continue
    findings.push({
      kind: "legacy_section",
      section: heading,
      subject: heading,
      detail
    })
  }

  const sources = collectSources(input.scan, skipped)
  skipped.push(
    "技術スタック / コマンド定義の突き合わせ: 要約として書く節のため機械的には検出しません。書かれた技術とコマンドが sources に残っているかを読んで確かめてください。"
  )

  // 新しい見出しを正とし、移行前の文書だけ旧見出しの本文で突き合わせる。
  const directorySection = sections.has("ディレクトリ構成")
    ? "ディレクトリ構成"
    : "ディレクトリ構成と責務"
  diffDirectories(
    input.scan,
    directorySection,
    sections.get(directorySection),
    skipped
  )
  diffDomains(input.scan, input.domains, findings, skipped)

  findings.sort(
    (a, b) =>
      FINDING_ORDER[a.kind] - FINDING_ORDER[b.kind] ||
      compareStrings(a.subject, b.subject)
  )

  return { findings, sources, skipped, warnings }
}

/**
 * `scan()` の結果と現行 ARCHITECTURE を突き合わせ、乖離候補を返す(設計書 §9-3)。
 *
 * **ファイルの読み取りとセクション分解は呼び出し元(CLI)の責務**であり、
 * この関数はセクション本文の文字列と、抽出済みの `metatron:domains` を受け取る。
 * architecture.ts に依存しない。
 *
 * 決定的に検出できるものだけを候補に出す。散文の内容が実装と食い違うといった
 * 意味的な乖離は候補に出さない。**例外を投げない。**
 */
export function diffArchitecture(
  input: DiffArchitectureInput
): DiffArchitectureResult {
  try {
    return diffArchitectureInner(input)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return {
      findings: [],
      sources: [],
      skipped: [],
      warnings: [`乖離候補の算出に失敗しました: ${reason}`]
    }
  }
}
