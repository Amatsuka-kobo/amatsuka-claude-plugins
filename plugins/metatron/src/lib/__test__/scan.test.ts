// scan.ts の検証。
// ケース ID は metatron 設計書 §13-1 の「scan.ts / CLI 統合」の表に対応する。
// S5 / S6 は CLI 統合テストのため、このファイルでは扱わない。
// 後半は §9-3 の乖離候補(diffArchitecture)の検証。

import { afterAll, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  ARCHITECTURE_SECTIONS,
  type DiffFinding,
  type DiffFindingKind,
  diffArchitecture,
  GIT_REPOSITORY_ENV_KEYS,
  type ScanResult,
  scan
} from "../scan.js"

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

// /tmp が symlink である環境(macOS 等)で findDocRoot の realpath 解決と食い違わせない。
function mkTmp(): string {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), "metatron-scan-"))
  const dir = fs.realpathSync(raw)
  tmpDirs.push(dir)
  return dir
}

function write(root: string, rel: string, body: string): void {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, body)
}

function writeJson(root: string, rel: string, value: unknown): void {
  write(root, rel, `${JSON.stringify(value, null, 2)}\n`)
}

function treePaths(result: ScanResult): string[] {
  return result.tree.map((entry) => entry.path)
}

function subjectsOf(findings: DiffFinding[], kind: DiffFindingKind): string[] {
  return findings.filter((f) => f.kind === kind).map((f) => f.subject)
}

// ---------------------------------------------------------------------------
// S1: パッケージマネージャの判定
// ---------------------------------------------------------------------------

test("S1: pnpm-lock.yaml → pnpm", () => {
  const dir = mkTmp()
  write(dir, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n")
  writeJson(dir, "package.json", { name: "x" })

  const result = scan(dir, { root: dir })

  expect(result.packageManager.name).toBe("pnpm")
  expect(result.packageManager.lockfiles).toEqual(["pnpm-lock.yaml"])
  expect(result.warnings).toEqual([])
})

test("S1: package-lock.json → npm", () => {
  const dir = mkTmp()
  write(dir, "package-lock.json", "{}\n")

  const result = scan(dir, { root: dir })

  expect(result.packageManager.name).toBe("npm")
  expect(result.packageManager.lockfiles).toEqual(["package-lock.json"])
})

test("S1: yarn.lock → yarn", () => {
  const dir = mkTmp()
  write(dir, "yarn.lock", "# yarn lockfile v1\n")

  const result = scan(dir, { root: dir })

  expect(result.packageManager.name).toBe("yarn")
})

test("S1: lockfile が無ければ null(エラーにしない)", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", { name: "x" })

  const result = scan(dir, { root: dir })

  expect(result.packageManager.name).toBeNull()
  expect(result.packageManager.lockfiles).toEqual([])
})

test("S1: lockfile が複数あれば優先順位の先頭を採り、警告を残す", () => {
  const dir = mkTmp()
  write(dir, "pnpm-lock.yaml", "")
  write(dir, "package-lock.json", "{}")

  const result = scan(dir, { root: dir })

  expect(result.packageManager.name).toBe("pnpm")
  expect(result.packageManager.lockfiles).toEqual([
    "pnpm-lock.yaml",
    "package-lock.json"
  ])
  expect(result.warnings.length).toBe(1)
})

test("S1: packageManager フィールドも事実として返す", () => {
  const dir = mkTmp()
  write(dir, "pnpm-lock.yaml", "")
  writeJson(dir, "package.json", { packageManager: "pnpm@11.8.0" })

  const result = scan(dir, { root: dir })

  expect(result.packageManager.packageManagerField).toBe("pnpm@11.8.0")
})

// ---------------------------------------------------------------------------
// S2: コマンド候補の抽出
// ---------------------------------------------------------------------------

test("S2: scripts から test / lint / build / typecheck / e2e が拾える", () => {
  const dir = mkTmp()
  write(dir, "pnpm-lock.yaml", "")
  writeJson(dir, "package.json", {
    scripts: {
      test: "vitest",
      lint: "biome check .",
      build: "tsx build.ts",
      typecheck: "tsc --noEmit",
      "test:e2e": "playwright test",
      dev: "vite"
    }
  })

  const result = scan(dir, { root: dir })
  const byScript = new Map(result.commands.map((c) => [c.script, c]))

  expect(byScript.get("test")?.kind).toBe("test")
  expect(byScript.get("lint")?.kind).toBe("lint")
  expect(byScript.get("build")?.kind).toBe("build")
  expect(byScript.get("typecheck")?.kind).toBe("typecheck")
  // `test:e2e` は test より e2e を優先する。
  expect(byScript.get("test:e2e")?.kind).toBe("e2e")
  // 該当しないキーは候補にしない。
  expect(byScript.has("dev")).toBe(false)
  // scripts 全件は別に返す(事実として落とさない)。
  expect(result.scripts.map((s) => s.name)).toContain("dev")
})

test("S2: 実行形はパッケージマネージャを前置する", () => {
  const dir = mkTmp()
  write(dir, "pnpm-lock.yaml", "")
  writeJson(dir, "package.json", { scripts: { test: "vitest" } })

  const result = scan(dir, { root: dir })

  expect(result.commands[0]?.invocation).toBe("pnpm run test")
})

test("S2: パッケージマネージャが判らなければ実行形は null", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", { scripts: { test: "vitest" } })

  const result = scan(dir, { root: dir })

  expect(result.commands[0]?.invocation).toBeNull()
})

test("S2: 壊れた package.json は例外にせず警告にする", () => {
  const dir = mkTmp()
  write(dir, "package.json", "{ this is not json")

  const result = scan(dir, { root: dir })

  expect(result.commands).toEqual([])
  expect(result.dependencies.source).toBeNull()
  expect(result.warnings.some((w) => w.includes("package.json"))).toBe(true)
})

// ---------------------------------------------------------------------------
// S3: ツリーの除外
// ---------------------------------------------------------------------------

test("S3: node_modules / .git / ビルド出力がツリーから除外される", () => {
  const dir = mkTmp()
  write(dir, "node_modules/left-pad/index.js", "")
  write(dir, ".git/config", "")
  write(dir, "dist/bundle.js", "")
  write(dir, "coverage/lcov.info", "")
  write(dir, "src/index.ts", "")
  write(dir, "README.md", "# x\n")

  const result = scan(dir, { root: dir })
  const paths = treePaths(result)

  expect(paths).toContain("src")
  expect(paths).toContain("src/index.ts")
  expect(paths).toContain("README.md")
  for (const excluded of ["node_modules", ".git", "dist", "coverage"]) {
    expect(
      paths.some((p) => p === excluded || p.startsWith(`${excluded}/`))
    ).toBe(false)
  }
  expect(result.files.some((f) => f.startsWith("node_modules/"))).toBe(false)
  expect(result.fileCount).toBe(2)
})

// 継承した GIT_DIR 等が別のリポジトリを指さないよう外して git を呼ぶ。
function git(dir: string, args: string[]): void {
  const env = { ...process.env }
  for (const key of GIT_REPOSITORY_ENV_KEYS) delete env[key]
  execFileSync("git", args, { cwd: dir, env })
}

test("S3: git の ignore に当たるファイルとディレクトリを走査しない", () => {
  const dir = mkTmp()
  git(dir, ["init", "-q"])
  write(dir, ".gitignore", "private/\n*.local.md\n")
  write(dir, "private/secret.txt", "")
  write(dir, "src/index.ts", "")
  write(dir, "src/notes.local.md", "")
  write(dir, "docs/a.md", "# a\n")
  write(dir, "docs/b.local.md", "# b\n")
  write(dir, "new/untracked.ts", "")

  const result = scan(dir, { root: dir })
  const paths = treePaths(result)

  expect(paths).not.toContain("private")
  expect(paths).not.toContain("src/notes.local.md")
  expect(result.files).not.toContain("private/secret.txt")
  // ignore に当たらない未追跡ファイルは走査に残す。
  expect(result.files).toContain("new/untracked.ts")
  expect(result.domainCandidates.map((c) => c.path)).not.toContain("private")
  expect(result.documents.map((d) => d.path)).toEqual(["docs/a.md"])
})

test("S3: ignore 済みの lockfile と設定ファイルを判定に使わない", () => {
  const dir = mkTmp()
  git(dir, ["init", "-q"])
  write(
    dir,
    ".gitignore",
    "package.json\npnpm-lock.yaml\ntsconfig.json\npyproject.toml\ngo.mod\nCargo.toml\n"
  )
  writeJson(dir, "package.json", {
    scripts: { test: "vitest" },
    devDependencies: { vitest: "^4.0.0" }
  })
  write(dir, "pnpm-lock.yaml", "")
  writeJson(dir, "tsconfig.json", { compilerOptions: { strict: true } })
  write(
    dir,
    "pyproject.toml",
    '[project]\nname = "x"\n[tool.pytest.ini_options]\n'
  )
  write(dir, "go.mod", "module x\n\ngo 1.22\n")
  write(dir, "Cargo.toml", '[package]\nname = "x"\n')
  write(dir, "yarn.lock", "")

  const result = scan(dir, { root: dir })

  expect(result.packageManager.lockfiles).toEqual(["yarn.lock"])
  expect(result.packageManager.name).toBe("yarn")
  expect(result.languages).toEqual([])
  expect(result.dependencies.source).toBeNull()
  expect(result.scripts).toEqual([])
  expect(result.testFrameworks.configs).toEqual([])
  expect(result.warnings).toEqual([])
})

test("S3: 追跡済みのルート直下の設定ファイルは ignore のパターンに当たっても判定に使う", () => {
  const dir = mkTmp()
  git(dir, ["init", "-q"])
  writeJson(dir, "package.json", { scripts: { test: "vitest" } })
  git(dir, ["add", "package.json"])
  write(dir, ".gitignore", "package.json\n")

  const result = scan(dir, { root: dir })

  expect(result.dependencies.source).toBe("package.json")
  expect(result.scripts.map((s) => s.name)).toEqual(["test"])
})

test("S3: git 管理外では .gitignore にある設定ファイルも判定に使う", () => {
  const dir = mkTmp()
  write(dir, ".gitignore", "package.json\npnpm-lock.yaml\n")
  writeJson(dir, "package.json", { scripts: { test: "vitest" } })
  write(dir, "pnpm-lock.yaml", "")

  const result = scan(dir, { root: dir })

  expect(result.gitIgnoreApplied).toBe(false)
  expect(result.packageManager.lockfiles).toEqual(["pnpm-lock.yaml"])
  expect(result.scripts.map((s) => s.name)).toEqual(["test"])
})

test("S3: 追跡済みのファイルは ignore のパターンに当たっても走査に残す", () => {
  const dir = mkTmp()
  git(dir, ["init", "-q"])
  write(dir, "src/kept.local.md", "")
  git(dir, ["add", "src/kept.local.md"])
  write(dir, ".gitignore", "*.local.md\n")

  const result = scan(dir, { root: dir })

  expect(result.files).toContain("src/kept.local.md")
})

test("S3: root が git リポジトリのサブディレクトリでも ignore 済みのパスを外す", () => {
  const repo = mkTmp()
  git(repo, ["init", "-q"])
  write(repo, ".gitignore", "pkg/private/\n")
  write(repo, "pkg/private/secret.txt", "")
  write(repo, "pkg/src/index.ts", "")
  const dir = path.join(repo, "pkg")

  const result = scan(dir, { root: dir })

  expect(result.files).toEqual(["src/index.ts"])
})

test("S3: git 管理外では .gitignore があっても全体を走査する", () => {
  const dir = mkTmp()
  write(dir, ".gitignore", "private/\n")
  write(dir, "private/secret.txt", "")

  const result = scan(dir, { root: dir })

  expect(result.gitIgnoreApplied).toBe(false)
  expect(result.files).toContain("private/secret.txt")

  const diff = diffArchitecture({
    scan: result,
    sections: { ドメインマップ: "" },
    domains: { impl: ["private/**"], gone: ["gone/*.ts"] }
  })
  const dead = diff.findings.filter((f) => f.kind === "domain_dead_glob")
  expect(dead.map((f) => f.detail)).toEqual([
    "ドメイン gone の glob gone/*.ts がどのファイルにも一致しません。"
  ])
})

test("S3: 継承した GIT_DIR が別のリポジトリを指していても root のリポジトリの ignore を使う", () => {
  const other = mkTmp()
  git(other, ["init", "-q"])
  // GIT_DIR だけを継ぐと git は cwd を作業ツリーの最上位とみなし、上の階層の
  // .gitignore を読まない。差が出るよう、ignore をリポジトリの最上位にだけ置く。
  const repo = mkTmp()
  git(repo, ["init", "-q"])
  write(repo, ".gitignore", "pkg/private/\n")
  write(repo, "pkg/private/secret.txt", "")
  write(repo, "pkg/src/index.ts", "")
  const dir = path.join(repo, "pkg")

  const saved = process.env.GIT_DIR
  process.env.GIT_DIR = path.join(other, ".git")
  try {
    const result = scan(dir, { root: dir })
    expect(result.gitIgnoreApplied).toBe(true)
    expect(result.files).not.toContain("private/secret.txt")
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = saved
  }
})

test("ドメインマップ: ignore 済みのパスは穴に出ず、それにしか一致しない glob は死んだ glob になる", () => {
  const dir = mkTmp()
  git(dir, ["init", "-q"])
  write(dir, ".gitignore", "private/\ngenerated/*.ts\n")
  write(dir, "private/secret.ts", "")
  write(dir, "generated/a.ts", "")
  write(dir, "src/index.ts", "")
  const result = scan(dir, { root: dir })

  const diff = diffArchitecture({
    scan: result,
    sections: { ドメインマップ: "" },
    domains: { impl: ["src/**"], gen: ["generated/*.ts"] }
  })

  expect(subjectsOf(diff.findings, "domain_gap")).toEqual([])
  const dead = diff.findings.filter((f) => f.kind === "domain_dead_glob")
  expect(dead.map((f) => f.subject)).toEqual(["generated/*.ts"])
  expect(dead[0]?.detail).toBe(
    "ドメイン gen の glob generated/*.ts が、gitignore を除く走査対象のどのファイルにも一致しません。"
  )
})

test("S3: ツリーの深さは 3 まで(既定)", () => {
  const dir = mkTmp()
  write(dir, "a/b/c/d/deep.ts", "")

  const result = scan(dir, { root: dir })
  const paths = treePaths(result)

  expect(paths).toContain("a/b/c")
  expect(paths).not.toContain("a/b/c/d")
  // ツリーに載らなくてもファイル一覧と件数には反映される。
  expect(result.files).toContain("a/b/c/d/deep.ts")
  expect(result.fileCount).toBe(1)
})

// ---------------------------------------------------------------------------
// S4: 空ディレクトリ / 異常環境
// ---------------------------------------------------------------------------

test("S4: 空ディレクトリで例外なく空の結果を返す", () => {
  const dir = mkTmp()

  const result = scan(dir, { root: dir })

  expect(result.root).toBe(dir)
  expect(result.tree).toEqual([])
  expect(result.files).toEqual([])
  expect(result.fileCount).toBe(0)
  expect(result.languages).toEqual([])
  expect(result.dependencies.dependencies).toEqual([])
  expect(result.dependencies.devDependencies).toEqual([])
  expect(result.scripts).toEqual([])
  expect(result.commands).toEqual([])
  expect(result.domainCandidates).toEqual([])
  expect(result.documents).toEqual([])
  expect(result.packageManager.name).toBeNull()
  expect(result.truncation.notes).toEqual([])
  expect(result.warnings).toEqual([])
})

test("S4: 存在しないディレクトリでも例外を投げない", () => {
  const dir = path.join(mkTmp(), "missing")

  const result = scan(dir, { root: dir })

  expect(result.tree).toEqual([])
  expect(result.warnings.length).toBeGreaterThan(0)
})

test("S4: 基準ディレクトリを省略しても findDocRoot で解決する", () => {
  const dir = mkTmp()
  write(dir, "src/index.ts", "")

  const result = scan(dir)

  expect(result.root).toBe(dir)
  expect(result.files).toEqual(["src/index.ts"])
})

// ---------------------------------------------------------------------------
// 打ち切り上限
// ---------------------------------------------------------------------------

test("打ち切り上限に当たったことが結果に含まれる", () => {
  const dir = mkTmp()
  for (let i = 0; i < 6; i++) write(dir, `src/f${String(i)}.ts`, "")

  const result = scan(dir, { root: dir, limits: { maxFiles: 2 } })

  expect(result.files.length).toBe(2)
  expect(result.truncation.files).toBe(true)
  expect(result.truncation.notes.length).toBe(1)
  // 打ち切っても総数は事実として返す。
  expect(result.fileCount).toBe(6)
})

test("テストファイル検出の打ち切りが結果に含まれる", () => {
  const dir = mkTmp()
  for (let i = 0; i < 5; i++) write(dir, `src/a${String(i)}.test.ts`, "")

  const result = scan(dir, { root: dir, limits: { maxTestFiles: 2 } })

  expect(result.truncation.testFiles).toBe(true)
  expect(
    result.truncation.notes.some((n) => n.includes("テストファイル"))
  ).toBe(true)
})

// ---------------------------------------------------------------------------
// 言語・依存・テストフレームワーク・ドメイン候補・既存ドキュメント
// ---------------------------------------------------------------------------

test("言語とランタイムを package.json / tsconfig.json / go.mod から返す", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", {
    type: "module",
    engines: { node: ">=26" }
  })
  write(
    dir,
    "tsconfig.json",
    '{\n  // comment\n  "compilerOptions": { "strict": true, "target": "esnext" }\n}\n'
  )
  write(dir, "go.mod", "module example.com/x\n\ngo 1.22\n")

  const result = scan(dir, { root: dir })
  const byName = new Map(result.languages.map((l) => [l.name, l]))

  expect(byName.get("Node.js")?.details).toEqual({
    type: "module",
    "engines.node": ">=26"
  })
  // コメント付き tsconfig.json も読める。
  expect(byName.get("TypeScript")?.details.strict).toBe("true")
  expect(byName.get("TypeScript")?.details.target).toBe("esnext")
  expect(byName.get("Go")?.details).toEqual({
    module: "example.com/x",
    go: "1.22"
  })
})

test("dependencies と devDependencies を分けて返す", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", {
    dependencies: { zod: "^3.0.0" },
    devDependencies: { vitest: "^4.0.0", esbuild: "^0.25.0" }
  })

  const result = scan(dir, { root: dir })

  expect(result.dependencies.dependencies).toEqual([
    { name: "zod", version: "^3.0.0" }
  ])
  expect(result.dependencies.devDependencies.map((d) => d.name)).toEqual([
    "esbuild",
    "vitest"
  ])
})

test("テストフレームワークを設定ファイル・依存・命名パターンから返す", () => {
  const dir = mkTmp()
  write(dir, "vitest.config.ts", "export default {}\n")
  writeJson(dir, "package.json", { devDependencies: { vitest: "^4.0.0" } })
  write(dir, "src/__test__/a.test.ts", "")
  write(dir, "src/__test__/b.test.ts", "")
  write(dir, "src/c.spec.ts", "")

  const result = scan(dir, { root: dir })

  expect(result.testFrameworks.configs).toEqual([
    { framework: "vitest", path: "vitest.config.ts" }
  ])
  expect(result.testFrameworks.fromDependencies).toEqual(["vitest"])
  expect(result.testFrameworks.filePatterns[0]).toEqual({
    pattern: "*.test.ts",
    count: 2,
    examples: ["src/__test__/a.test.ts", "src/__test__/b.test.ts"]
  })
  expect(result.testFrameworks.filePatterns.map((p) => p.pattern)).toContain(
    "*.spec.ts"
  )
  expect(result.testFrameworks.directories).toContain("src/__test__")
})

test("ドメイン候補はトップレベルと src/ 直下、各配下のファイル数つき", () => {
  const dir = mkTmp()
  write(dir, "src/app/page.ts", "")
  write(dir, "src/app/layout.ts", "")
  write(dir, "src/server/api.ts", "")
  write(dir, "prisma/schema.prisma", "")
  write(dir, "docs/deep/nested/note.md", "# n\n")
  write(dir, "README.md", "# r\n")

  const result = scan(dir, { root: dir })
  const byPath = new Map(result.domainCandidates.map((c) => [c.path, c]))

  // 候補はトップレベルと src/ 直下だけ。docs/deep は候補にしない。
  expect([...byPath.keys()]).toEqual([
    "docs",
    "prisma",
    "src",
    "src/app",
    "src/server"
  ])
  expect(byPath.get("src")?.fileCount).toBe(3)
  expect(byPath.get("src/app")?.fileCount).toBe(2)
  expect(byPath.get("prisma")?.name).toBe("prisma")
  // 深い階層のファイルもトップレベルの件数には数える。
  expect(byPath.get("docs")?.fileCount).toBe(1)
  expect(byPath.get("src/app")?.samplePaths).toEqual([
    "src/app/layout.ts",
    "src/app/page.ts"
  ])
})

test("既存ドキュメントの見出しを返す(フェンス内の ## を見出しにしない)", () => {
  const dir = mkTmp()
  write(
    dir,
    "README.md",
    "# タイトル\n\n## 使い方\n\n```md\n## これは見出しではない\n```\n\n## 開発\n"
  )
  write(dir, "CLAUDE.md", "# 指示\n\n## 規約\n")
  write(dir, "docs/design.md", "# 設計\n")

  const result = scan(dir, { root: dir })
  const byPath = new Map(result.documents.map((d) => [d.path, d]))

  expect(byPath.get("README.md")?.headings).toEqual([
    { level: 1, text: "タイトル" },
    { level: 2, text: "使い方" },
    { level: 2, text: "開発" }
  ])
  expect(byPath.get("CLAUDE.md")?.headings.length).toBe(2)
  expect(byPath.get("docs/design.md")?.headings).toEqual([
    { level: 1, text: "設計" }
  ])
})

// ---------------------------------------------------------------------------
// diffArchitecture(設計書 §9-3)
// ---------------------------------------------------------------------------

function scanFixture(): { dir: string; result: ScanResult } {
  const dir = mkTmp()
  write(dir, "pnpm-lock.yaml", "")
  writeJson(dir, "package.json", {
    scripts: { test: "vitest", lint: "biome check .", build: "tsx build.ts" },
    dependencies: { zod: "^3.0.0" },
    devDependencies: { vitest: "^4.0.0", esbuild: "^0.25.0" }
  })
  write(dir, "src/app/page.ts", "")
  write(dir, "src/server/api.ts", "")
  write(dir, "prisma/schema.prisma", "")
  return { dir, result: scan(dir, { root: dir }) }
}

test("技術スタック・コマンド: 節の中身によらず findings にせず、理由を skipped に返す", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: {
      技術スタック: "| 言語 | TypeScript |\n`left-pad`\n",
      コマンド定義: "`pnpm run typecheck`\n`pnpm --filter x build`\n"
    }
  })

  const sectionsOfFindings = diff.findings.map((f) => f.section)
  expect(sectionsOfFindings).not.toContain("技術スタック")
  expect(sectionsOfFindings).not.toContain("コマンド定義")
  expect(
    diff.skipped.some((s) =>
      s.startsWith("技術スタック / コマンド定義の突き合わせ")
    )
  ).toBe(true)
})

test("sources: マニフェスト・タスクランナー・コンテナ定義を階層を問わず返す", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", {})
  write(dir, "services/api/pyproject.toml", "")
  write(dir, "services/api/requirements-dev.txt", "")
  write(dir, "go/go.mod", "")
  write(dir, "Makefile", "")
  write(dir, "justfile", "")
  write(dir, "Dockerfile", "")
  write(dir, "docker/app.Dockerfile", "")
  write(dir, "compose.dev.yaml", "")
  write(dir, ".devcontainer/devcontainer.json", "{}")
  write(dir, "src/index.ts", "")
  write(dir, "docs/makefile-notes.md", "")
  write(dir, "Containerfile", "")
  write(dir, ".nvmrc", "")
  write(dir, "pnpm-workspace.yaml", "")

  const diff = diffArchitecture({
    scan: scan(dir, { root: dir }),
    sections: {}
  })

  expect(diff.sources).toEqual(
    [
      ".devcontainer/devcontainer.json",
      ".nvmrc",
      "Containerfile",
      "pnpm-workspace.yaml",
      "Dockerfile",
      "Makefile",
      "compose.dev.yaml",
      "docker/app.Dockerfile",
      "go/go.mod",
      "justfile",
      "package.json",
      "services/api/pyproject.toml",
      "services/api/requirements-dev.txt"
    ].sort()
  )
})

test("ドメインマップの穴: どの glob にも一致しないソースディレクトリ", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: { ドメインマップ: "" },
    domains: { frontend: ["src/app/**"] }
  })

  const gaps = subjectsOf(diff.findings, "domain_gap")
  expect(gaps).toContain("src/server")
  expect(gaps).toContain("prisma")
  expect(gaps).not.toContain("src/app")
  // src 直下のいずれかが一致していれば src 自体は穴ではない。
  expect(gaps).not.toContain("src")
})

test("ドメインマップの死んだ glob: どのファイルにも一致しない", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: { ドメインマップ: "" },
    domains: {
      frontend: ["src/app/**"],
      backend: ["src/server/**"],
      data: ["prisma/**", "db/**"]
    }
  })

  expect(subjectsOf(diff.findings, "domain_dead_glob")).toEqual(["db/**"])
})

test("ドメインマップ: domains が渡されなければ検出せず理由を返す", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: { ドメインマップ: "" }
  })

  expect(subjectsOf(diff.findings, "domain_gap")).toEqual([])
  expect(subjectsOf(diff.findings, "domain_dead_glob")).toEqual([])
  expect(diff.skipped.some((s) => s.includes("metatron:domains"))).toBe(true)
})

test("ドメインマップ: ファイル走査が打ち切られたら死んだ glob を検出しない", () => {
  const dir = mkTmp()
  write(dir, "src/app/page.ts", "")
  write(dir, "src/app/layout.ts", "")
  const result = scan(dir, { root: dir, limits: { maxFiles: 1 } })

  const diff = diffArchitecture({
    scan: result,
    sections: { ドメインマップ: "" },
    domains: { data: ["db/**"] }
  })

  expect(subjectsOf(diff.findings, "domain_dead_glob")).toEqual([])
  expect(diff.skipped.some((s) => s.includes("死んだ glob"))).toBe(true)
})

test("セクションの欠落: 8 セクションのうち存在しないものを返す", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: { ドメインマップ: "", 技術スタック: "`zod` `vitest` `esbuild`" }
  })

  const missing = subjectsOf(diff.findings, "section_missing")
  expect(missing).not.toContain("ドメインマップ")
  expect(missing).not.toContain("技術スタック")
  expect(missing.length).toBe(ARCHITECTURE_SECTIONS.length - 2)
  expect(missing).not.toContain("ADR 一覧")
  expect(missing).toContain("システム概要")
})

test("legacy_section: ARCHITECTURE に ## ADR 一覧 が残っていれば 1 件出す", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: {
      ドメインマップ: "",
      "ADR 一覧": "### ADR-001: 最初の判断\n\n- 状態: 採用"
    }
  })

  const legacy = diff.findings.filter((f) => f.kind === "legacy_section")
  expect(legacy).toHaveLength(1)
  expect(legacy[0]?.section).toBe("ADR 一覧")
  expect(legacy[0]?.subject).toBe("ADR 一覧")
  // 未記載のセクションとしては数えない。
  expect(subjectsOf(diff.findings, "section_missing")).not.toContain("ADR 一覧")
})

test("legacy_section: 0.6.4 より前の旧見出しは見出しごとに移し先付きで出す", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: {
      レイヤー構造: "- UI 層 → ドメイン層",
      ディレクトリ構成と責務: "- `src/` 実装",
      ドメインマップ: "",
      保護パス: "- `dist/`"
    }
  })

  const legacy = diff.findings.filter((f) => f.kind === "legacy_section")
  expect(legacy.map((f) => f.subject).sort()).toEqual(
    ["ディレクトリ構成と責務", "レイヤー構造", "保護パス"].sort()
  )
  const detail = (subject: string) =>
    legacy.find((f) => f.subject === subject)?.detail ?? ""
  expect(detail("レイヤー構造")).toContain("## ディレクトリ構成")
  expect(detail("レイヤー構造")).toContain("## 禁止事項")
  expect(detail("ディレクトリ構成と責務")).toContain("## ディレクトリ構成 へ")
  expect(detail("保護パス")).toContain("## 禁止事項")
  expect(detail("保護パス")).toContain("## 変更時の追随")
  // 移し先の新しい見出しは欠落として出る(update が旧構成の移行にまとめる)。
  expect(subjectsOf(diff.findings, "section_missing")).toEqual(
    expect.arrayContaining(["ディレクトリ構成", "禁止事項", "変更時の追随"])
  )
})

test("ディレクトリ構成: 新旧の見出しが両方あれば新しい方を突き合わせる", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: {
      ディレクトリ構成: "- `src/new-only`: 新",
      ディレクトリ構成と責務: "- `src/old-only`: 旧"
    }
  })

  const line = unconfirmedLine(diff.skipped)
  expect(line).toContain("## ディレクトリ構成 に")
  expect(line).toContain("src/new-only")
  expect(line).not.toContain("src/old-only")
})

test("legacy_section: ## ADR 一覧 が無ければ出さない", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: { ドメインマップ: "", 技術スタック: "`zod`" }
  })

  expect(subjectsOf(diff.findings, "legacy_section")).toEqual([])
})

test("セクションの欠落: ARCHITECTURE が無ければ 8 セクションすべて", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: [],
    architectureExists: false
  })

  expect(subjectsOf(diff.findings, "section_missing").length).toBe(
    ARCHITECTURE_SECTIONS.length
  )
})

function unconfirmedLine(skipped: string[]): string | undefined {
  return skipped.find((s) => s.startsWith("ディレクトリの実在の未確認"))
}

test("ディレクトリ構成: findings には出さず、未記載のトップレベルと実在を確かめられないパスを skipped に返す", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    sections: {
      ディレクトリ構成:
        "- src: 実装\n- `src/legacy`: 旧実装\n- `gone/`: 消えた\n- `src/app/`: 画面\n"
    }
  })

  expect(diff.findings.filter((f) => f.section === "ディレクトリ構成")).toEqual(
    []
  )
  const unlisted = diff.skipped.find((s) =>
    s.startsWith("ディレクトリ構成の未記載")
  )
  expect(unlisted).toContain("prisma")
  expect(unlisted).not.toContain("src,")
  const line = unconfirmedLine(diff.skipped)
  expect(line).toContain("src/legacy")
  // `/` を含まない 1 語と、実在するパスは並べない。
  expect(line).not.toContain("gone")
  expect(line).not.toContain("src/app")
})

test("ディレクトリ構成: 除外ディレクトリの中・深い階層も、ルートから実在すれば並べない", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", {})
  write(dir, "packages/web/dist/index.js", "")
  write(dir, "node_modules/.bin/tool", "")
  write(dir, "a/b/c/d/e/f/g/h/i/j/file.txt", "")

  const diff = diffArchitecture({
    scan: scan(dir, { root: dir }),
    sections: {
      ディレクトリ構成と責務:
        "- `packages/web/dist/`\n- `node_modules/.bin/`\n- `a/b/c/d/e/f/g/h/i/j`\n- `packages/gone/`\n"
    }
  })

  const line = unconfirmedLine(diff.skipped)
  expect(line).toContain("packages/gone")
  expect(line).not.toContain("packages/web/dist")
  expect(line).not.toContain("node_modules")
  expect(line).not.toContain("a/b/c")
})

test("ディレクトリ構成: `..` は見ず、大文字小文字の違いとリンクを含むパスは未確認に並べる", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", {})
  write(dir, "packages/web/src/index.ts", "")
  fs.symlinkSync(os.tmpdir(), path.join(dir, "outlink"))

  const diff = diffArchitecture({
    scan: scan(dir, { root: dir }),
    sections: {
      ディレクトリ構成と責務:
        "- `../outside/x/`\n- `Packages/Web/src/`\n- `web/src/`\n- `outlink/x/`\n"
    }
  })

  const line = unconfirmedLine(diff.skipped)
  expect(line).not.toContain("outside")
  expect(line).toContain("Packages/Web/src")
  expect(line).toContain("web/src")
  expect(line).toContain("outlink/x")
})

test("ドメインマップ: 除外ディレクトリを含む glob は死んだ glob と断定せず skipped に返す", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", {})
  write(dir, "src/a.ts", "")
  write(dir, "plugins/x/dist/a.mjs", "")

  const diff = diffArchitecture({
    scan: scan(dir, { root: dir }),
    sections: {},
    domains: {
      impl: ["src/**"],
      bundle: ["plugins/*/dist/**"],
      gone: ["legacy/**"]
    }
  })

  expect(subjectsOf(diff.findings, "domain_dead_glob")).toEqual(["legacy/**"])
  const line = diff.skipped.find((s) =>
    s.startsWith("ドメインマップの死んだ glob の未確認")
  )
  expect(line).toContain("plugins/*/dist/**")
})

test("ドメインマップ: 除外名に一致しうるワイルドカードとリンクの中を指す glob は断定しない", () => {
  const dir = mkTmp()
  writeJson(dir, "package.json", {})
  write(dir, "src/a.ts", "")
  write(dir, "pkg/dist/a.js", "")
  write(dir, "real/skills/s.md", "")
  fs.mkdirSync(path.join(dir, ".claude"))
  fs.symlinkSync(
    path.join(dir, "real/skills"),
    path.join(dir, ".claude/skills")
  )

  const diff = diffArchitecture({
    scan: scan(dir, { root: dir }),
    sections: {},
    domains: {
      impl: ["src/**"],
      bundle: ["pkg/dist*/**"],
      prompt: [".claude/skills/**", ".claude/*/x/**"],
      brace: ["{src,dist}/x.js"],
      gone: ["src/old/**", "src/*.vue"]
    }
  })

  // リテラル部分が実在しない `src/old/**` と、除外名もリンクも関わらない `src/*.vue` は断定する。
  expect(subjectsOf(diff.findings, "domain_dead_glob")).toEqual([
    "src/*.vue",
    "src/old/**"
  ])
  const line = diff.skipped.find((s) =>
    s.startsWith("ドメインマップの死んだ glob の未確認")
  )
  expect(line).toContain("pkg/dist*/**")
  expect(line).toContain(".claude/skills/**")
  expect(line).toContain(".claude/*/x/**")
  expect(line).toContain("{src,dist}/x.js")
})

test("決定的に検出できない項目は理由つきで skipped に入る", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({ scan: result, sections: {} })

  expect(diff.skipped.some((s) => s.includes("技術スタック"))).toBe(true)
  expect(diff.skipped.some((s) => s.includes("保護パス"))).toBe(false)
  expect(diff.skipped.some((s) => s.includes("ADR"))).toBe(false)
})

test("diffArchitecture は壊れた入力でも例外を投げない", () => {
  const { result } = scanFixture()

  const diff = diffArchitecture({
    scan: result,
    // biome-ignore lint/suspicious/noExplicitAny: 契約外の入力を渡す検証
    sections: [null, { heading: "", body: 1 }] as any,
    // biome-ignore lint/suspicious/noExplicitAny: 契約外の入力を渡す検証
    domains: { frontend: "src/**" } as any
  })

  expect(diff.warnings).toEqual([])
  expect(subjectsOf(diff.findings, "section_missing").length).toBe(
    ARCHITECTURE_SECTIONS.length
  )
})

test("#290: root の外を指す設定ファイルの symlink は読まず、中を指すものは読む", () => {
  const outside = mkTmp()
  writeJson(outside, "package.json", { scripts: { "secret-290": "x" } })
  write(outside, "pyproject.toml", '[project]\nname = "secret-290"\n')
  const dir = mkTmp()
  fs.symlinkSync(
    path.join(outside, "package.json"),
    path.join(dir, "package.json")
  )
  fs.symlinkSync(
    path.join(outside, "pyproject.toml"),
    path.join(dir, "pyproject.toml")
  )
  writeJson(dir, "shared/tsconfig.json", {
    compilerOptions: { target: "es2099" }
  })
  fs.symlinkSync("shared/tsconfig.json", path.join(dir, "tsconfig.json"))

  const result = scan(dir, { root: dir })
  expect(JSON.stringify(result)).not.toContain("secret-290")
  expect(JSON.stringify(result.languages)).toContain("es2099")
})

test("#290: 外のディレクトリを指す docs の文書と package.json は読まず、外にあると警告する", () => {
  const outside = mkTmp()
  write(outside, "docs/x.md", "# SECRET-DOCS-290\n")
  writeJson(outside, "package.json", { scripts: { s: "x" } })
  const dir = mkTmp()
  fs.symlinkSync(path.join(outside, "docs"), path.join(dir, "docs"))
  fs.symlinkSync(
    path.join(outside, "package.json"),
    path.join(dir, "package.json")
  )

  const result = scan(dir, { root: dir })
  expect(JSON.stringify(result.documents)).not.toContain("SECRET-DOCS-290")
  expect(result.warnings.join("\n")).toContain("package.json の実体")
  expect(result.warnings.join("\n")).toContain("docs の実体")
  expect(result.warnings.join("\n")).not.toContain("docs/x.md")
})

test("#290: 外を指す tsconfig.json も、読まなかったことを警告する", () => {
  const outside = mkTmp()
  writeJson(outside, "tsconfig.json", { compilerOptions: { target: "x" } })
  const dir = mkTmp()
  writeJson(dir, "package.json", {})
  fs.symlinkSync(
    path.join(outside, "tsconfig.json"),
    path.join(dir, "tsconfig.json")
  )
  const result = scan(dir, { root: dir })
  expect(result.warnings.join("\n")).toContain("tsconfig.json")
})

test("#290: 外を指す lockfile と設定ファイルは、外の先の有無によらず同じ結果になる", () => {
  const outside = mkTmp()
  write(outside, "pnpm-lock.yaml", "")
  write(outside, "tsconfig.json", "{}")
  const results = ["pnpm-lock.yaml", "none.yaml"].map((lockTarget) => {
    const dir = mkTmp()
    writeJson(dir, "package.json", {})
    fs.symlinkSync(
      path.join(outside, lockTarget),
      path.join(dir, "pnpm-lock.yaml")
    )
    fs.symlinkSync(
      path.join(
        outside,
        lockTarget === "none.yaml" ? "none.json" : "tsconfig.json"
      ),
      path.join(dir, "tsconfig.json")
    )
    const result = scan(dir, { root: dir })
    return {
      packageManager: result.packageManager,
      languages: result.languages,
      warnings: result.warnings
    }
  })
  expect(results[0]).toEqual(results[1])
  expect(results[0]?.packageManager.lockfiles).toEqual([])
})
