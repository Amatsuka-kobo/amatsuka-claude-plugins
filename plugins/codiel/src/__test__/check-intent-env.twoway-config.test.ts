import { expect, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { readDocument } from "../../../metatron/src/cli/input.js"
import { loadConfig } from "../../../metatron/src/lib/config.js"
import { readDomainsResult, resolveDocPaths } from "../hooks/lib.js"
import {
  expectTwoWayMatch,
  gitRepo,
  mkdir,
  tmpdir,
  withoutGitBinary,
  write
} from "./helpers/check-intent-env-fixtures.js"

// ---------------------------------------------------------------------------
// ケース 16f: 2 者比較(契約 §14)
//
// 契約は metatron と codiel が同じ規則の写しを独立に持つことを認めており、一致の担保は
// このテストだけである。metatron の loadConfig と codiel の resolveDocPaths は関数として
// 直接呼べるが、check-intent-env はトップレベルで副作用を持つスクリプトなので、
// 子プロセスとして起動して出力 JSON を突き合わせる。check-intent-env は lib.ts を使うので、
// 実装としては metatron と codiel の 2 つを比べることになる。
// ---------------------------------------------------------------------------

function insideGitRepo(dir: string): boolean {
  return (
    spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: dir,
      encoding: "utf8"
    }).status === 0
  )
}

/**
 * 同一構成に対して metatron と codiel を走らせ、docRoot と解決した ARCHITECTURE の
 * パス、既定値へ落とした理由(warnings)、ドメインマップの可読性・値・件数がすべて一致する
 * ことを検証する(契約 §14)。codiel は lib.ts の関数と check-intent-env の出力の両方を比べる。
 *
 * check-intent-env は「存在するファイル」だけを `projectDocs` に返すため、比較の前に metatron が
 * 解決したパスへ実体を置く。2 者が同じ規則で解決していれば check-intent-env も同じ絶対パスを
 * 返し、規則がずれていれば `null`(または別のパス)になって不一致として現れる。
 *
 * warnings は**文言の完全一致までは求めない**。2 実装が同じ規則の写しを独立に持つ設計で
 * 文言まで揃えると同期コストが上がりすぎるため、「警告が出るか出ないか」と
 * 「理由の件数」だけを突き合わせる(契約 §3 規則 3)。
 *
 * ドメインマップの可読性も比較対象に含める。契約 §1 は「独自のフェンス判定を書かない」と
 * 定めており、同じ ARCHITECTURE を 2 実装のうち 1 つだけが読めない状態を検出する唯一の
 * 機械的担保がここである(codiel が正規表現でブロックを切り出していたため、CRLF 改行の
 * 文書を codiel だけが読めない不整合が生じていた)。
 */

test("ケース 16f: 設定ファイル無し + git リポジトリ", () => {
  const dir = gitRepo()
  const sub = mkdir(dir, "a/b")
  expectTwoWayMatch(dir, "git リポジトリのルート")
  expectTwoWayMatch(sub, "git リポジトリのサブディレクトリ")
  expect(loadConfig(sub).docRoot).toBe(dir)
})

test("ケース 16f: 設定ファイル無し + git 管理外", () => {
  const dir = tmpdir()
  const sub = mkdir(dir, "a/b")
  if (insideGitRepo(sub)) return
  expectTwoWayMatch(dir, "git 管理外のルート")
  expectTwoWayMatch(sub, "git 管理外のサブディレクトリ")
  expect(loadConfig(sub).docRoot).toBe(sub)
})

test("ケース 16f: サブディレクトリから実行し祖先に metatron.config.json", () => {
  const dir = gitRepo()
  write(
    dir,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: "arch/ARCHITECTURE.md" }
    })
  )
  const sub = mkdir(dir, "a/b")
  expectTwoWayMatch(sub, "祖先に設定ファイル")
  expect(loadConfig(sub).docRoot).toBe(dir)

  // 最も近い祖先が採られること(中間にもう 1 つ置く)。
  const mid = path.join(dir, "a")
  write(dir, "a/metatron.config.json", JSON.stringify({ version: 1 }))
  expectTwoWayMatch(sub, "最も近い祖先の設定ファイル")
  expect(loadConfig(sub).docRoot).toBe(mid)
})

test("ケース 16f: 開始ディレクトリ自身に metatron.config.json(inclusive)", () => {
  const dir = gitRepo()
  const sub = mkdir(dir, "sub")
  write(dir, "sub/metatron.config.json", JSON.stringify({ version: 1 }))
  expectTwoWayMatch(sub, "開始ディレクトリ自身に設定ファイル")
  expect(loadConfig(sub).docRoot).toBe(sub)
})

test("ケース 16f: repo/metatron.config.json と repo/sub/.codiel の併存", () => {
  const dir = gitRepo()
  write(dir, "metatron.config.json", JSON.stringify({ version: 1 }))
  const sub = mkdir(dir, "sub")
  mkdir(dir, "sub/.codiel")
  expectTwoWayMatch(sub, ".codiel と設定ファイルの併存")
  // 文書のルートは config を持つ祖先で決まり、`.codiel` の位置には引きずられない。
  expect(loadConfig(sub).docRoot).toBe(dir)
})

test("ケース 16f: paths が絶対パス / ルート脱出", () => {
  const abs = gitRepo()
  write(
    abs,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: "/etc/ARCHITECTURE.md" }
    })
  )
  expectTwoWayMatch(abs, "絶対パス")

  const esc = gitRepo()
  write(
    esc,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: "../outside/ARCHITECTURE.md" }
    })
  )
  expectTwoWayMatch(esc, "ルート脱出")

  for (const architecture of [
    "C:/ARCHITECTURE.md",
    "C:\\ARCHITECTURE.md",
    "//server/share/ARCHITECTURE.md",
    "\\\\server\\share\\ARCHITECTURE.md"
  ]) {
    const win = gitRepo()
    write(
      win,
      "metatron.config.json",
      JSON.stringify({ version: 1, paths: { architecture } })
    )
    expectTwoWayMatch(win, `Windows の絶対パス ${architecture}`)
  }
})

test("ケース 16f: シンボリックリンク経由の開始ディレクトリ", () => {
  const base = tmpdir()
  const real = mkdir(base, "real")
  write(base, "real/metatron.config.json", JSON.stringify({ version: 1 }))
  const link = path.join(base, "link")
  try {
    fs.symlinkSync(real, link, "dir")
  } catch {
    return // symlink を作れない環境ではスキップする
  }
  expectTwoWayMatch(link, "シンボリックリンク経由")
  expect(loadConfig(link).docRoot).toBe(real)
})

test("ケース 16f: git バイナリが無い環境", () => {
  const dir = tmpdir()
  const sub = mkdir(dir, "a/b")
  expectTwoWayMatch(sub, "git バイナリ無し", { withoutGit: true })
  expect(withoutGitBinary(() => loadConfig(sub).docRoot)).toBe(sub)
})

test("ケース 16f: ネストした git リポジトリ", () => {
  const outer = gitRepo()
  const inner = mkdir(outer, "inner")
  execFileSync("git", ["init", "-q"], { cwd: inner })
  const sub = mkdir(inner, "sub")
  expectTwoWayMatch(sub, "ネストした git リポジトリ")
  expect(loadConfig(sub).docRoot).toBe(inner)
})

test("ケース 16f: 正本は設定によらずルートの ARCHITECTURE.md で、paths.architecture は文字列か配列を受け付ける", () => {
  for (const [label, architecture] of [
    ["文字列", "packages/a/ARCHITECTURE.md"],
    ["配列", ["packages/a/ARCHITECTURE.md", "packages/b/ARCHITECTURE.md"]],
    ["無効な要素を含む配列", ["/etc/X.md", "../out.md", "", 1, "ok/A.md"]],
    ["ルートを挙げた", "ARCHITECTURE.md"]
  ] as const) {
    const dir = gitRepo()
    write(
      dir,
      "metatron.config.json",
      JSON.stringify({ version: 1, paths: { architecture } })
    )
    write(dir, "ARCHITECTURE.md", "# ARCHITECTURE\n")
    expectTwoWayMatch(dir, label)
    expect(loadConfig(dir).architectureRelative, label).toBe("ARCHITECTURE.md")
  }
})

test("ケース 16f: 移動を促す警告の条件で 2 実装が揃う", () => {
  const docs = (paths: unknown, label: string): void => {
    const dir = gitRepo()
    write(dir, "ARCHITECTURE.md", "# ARCHITECTURE\n")
    write(dir, "docs/ARCHITECTURE.md", "# 旧\n")
    if (paths !== undefined)
      write(dir, "metatron.config.json", JSON.stringify({ version: 1, paths }))
    expectTwoWayMatch(dir, label)
  }
  docs(undefined, "docs があり未設定")
  docs({ architecture: "/etc/A.md" }, "docs があり無効な値")
  docs({ architecture: ["packages/a/ARCHITECTURE.md"] }, "docs を挙げていない")
  docs({ architecture: ["docs/ARCHITECTURE.md"] }, "docs を挙げている")

  // 壊れた設定でも docs を挙げていないので警告する。
  const broken = gitRepo()
  write(broken, "ARCHITECTURE.md", "# ARCHITECTURE\n")
  write(broken, "docs/ARCHITECTURE.md", "# 旧\n")
  write(broken, "metatron.config.json", "{ bad")
  expectTwoWayMatch(broken, "docs があり壊れた設定")
  expect(loadConfig(broken).warnings).toHaveLength(2)

  // ルートが無く、挙げた文書がある(独自のパスを正本にしていた既存の構成)。
  const custom = gitRepo()
  write(custom, "harness-docs/ARCHITECTURE.md", "# ARCHITECTURE\n")
  write(
    custom,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: "harness-docs/ARCHITECTURE.md" }
    })
  )
  // expectTwoWayMatch は比較の途中でルートに文書を作り条件を崩すので、関数どうしで比べる。
  const metatronCustom = loadConfig(custom)
  expect(metatronCustom.warnings).toHaveLength(1)
  expect(resolveDocPaths(custom).warnings).toHaveLength(1)
  expect(resolveDocPaths(custom).architecture).toBe(
    metatronCustom.architecturePath
  )

  // docs/ARCHITECTURE.md がルートを指すリンクや同名のディレクトリなら警告しない。
  const link = gitRepo()
  write(link, "ARCHITECTURE.md", "# ARCHITECTURE\n")
  mkdir(link, "docs")
  fs.symlinkSync("../ARCHITECTURE.md", path.join(link, "docs/ARCHITECTURE.md"))
  expectTwoWayMatch(link, "互換のリンク")
  expect(loadConfig(link).warnings).toStrictEqual([])

  const directory = gitRepo()
  mkdir(directory, "docs/ARCHITECTURE.md")
  expectTwoWayMatch(directory, "同名のディレクトリ")
  expect(loadConfig(directory).warnings).toStrictEqual([])
})

test("ケース 16f: document で選んだ文書を 2 実装とも正本にする", () => {
  const cases: [string, Record<string, unknown>, string, number][] = [
    ["未設定", {}, "ARCHITECTURE.md", 0],
    ["ARCHITECTURE.md", { document: "ARCHITECTURE.md" }, "ARCHITECTURE.md", 0],
    ["CLAUDE.md", { document: "CLAUDE.md" }, "CLAUDE.md", 0],
    ["AGENTS.md", { document: "AGENTS.md" }, "AGENTS.md", 0],
    ["小文字", { document: "claude.md" }, "ARCHITECTURE.md", 1],
    ["ほかの名前", { document: "README.md" }, "ARCHITECTURE.md", 1],
    ["数値", { document: 1 }, "ARCHITECTURE.md", 1],
    ["null", { document: null }, "ARCHITECTURE.md", 1],
    [
      "paths.architecture を無視する",
      {
        document: "CLAUDE.md",
        paths: { architecture: ["api/ARCHITECTURE.md", "/abs"] }
      },
      "CLAUDE.md",
      1
    ],
    [
      "空の配列は警告しない",
      { document: "AGENTS.md", paths: { architecture: [] } },
      "AGENTS.md",
      0
    ],
    [
      "空文字列は警告しない",
      { document: "AGENTS.md", paths: { architecture: "" } },
      "AGENTS.md",
      0
    ],
    [
      "未知の version",
      { version: 99, document: "CLAUDE.md" },
      "ARCHITECTURE.md",
      1
    ]
  ]
  for (const [label, config, expected, warnings] of cases) {
    const dir = gitRepo()
    write(
      dir,
      "metatron.config.json",
      JSON.stringify({ version: 1, ...config })
    )
    // docs/ の古い文書は、ARCHITECTURE.md を選んだときだけ移動の警告になる。
    if (expected !== "ARCHITECTURE.md")
      write(dir, "docs/ARCHITECTURE.md", "# 旧\n")
    expectTwoWayMatch(dir, label)
    const resolved = resolveDocPaths(dir)
    expect(resolved.architecture, label).toBe(path.join(dir, expected))
    expect(resolved.warnings, label).toHaveLength(warnings)
    // expectTwoWayMatch が、選んだ文書へドメインマップを置いている。
    expect(readDomainsResult(dir).domains, label).toEqual({
      frontend: ["src/app/**"],
      backend: ["src/server/**"]
    })
  }
})

test("ケース 16f: paths.architecture の CLAUDE.md と AGENTS.md は、2 実装とも移す候補にしない", () => {
  const dir = gitRepo()
  write(dir, "CLAUDE.md", "# x\n")
  write(dir, "sub/agents.md", "# x\n")
  write(
    dir,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: ["CLAUDE.md", "sub/agents.md"] }
    })
  )
  // expectTwoWayMatch はルートに文書を作って条件を崩すので、関数どうしで比べる。
  expect(loadConfig(dir).warnings).toHaveLength(2)
  expect(resolveDocPaths(dir).warnings).toHaveLength(2)
})

test("ケース 16g: injection.excludeAgentTypes の検査で 2 実装の警告が揃う", () => {
  for (const [label, excludeAgentTypes] of [
    ["正しい一覧", ["Explore"]],
    ["文字列", "Explore"],
    ["空文字列を含む", ["Explore", ""]]
  ] as const) {
    const dir = gitRepo()
    write(dir, "ARCHITECTURE.md", "# ARCHITECTURE\n")
    write(
      dir,
      "metatron.config.json",
      JSON.stringify({ version: 1, injection: { excludeAgentTypes } })
    )
    expectTwoWayMatch(dir, label)
  }
})

test("ケース 16f: 外を指す metatron.config.json は、2 実装とも読まずに既定値と警告にする", () => {
  const outside = tmpdir()
  write(
    outside,
    "cfg.json",
    '{"version":1,"paths":{"architecture":["docs/ARCHITECTURE.md"]}}'
  )
  const dir = gitRepo()
  fs.symlinkSync(
    path.join(outside, "cfg.json"),
    path.join(dir, "metatron.config.json")
  )
  expectTwoWayMatch(dir, "外を指す設定ファイル")
  const config = loadConfig(dir)
  expect(config.folderArchitecturePaths).toEqual([])
  expect(config.warnings.join("\n")).toContain("外にある")
  expect(resolveDocPaths(dir).warnings.join("\n")).toContain("外にある")
})

test("ケース 16f: 中を指す metatron.config.json は、2 実装とも今までどおり読む", () => {
  const dir = gitRepo()
  write(
    dir,
    "shared/cfg.json",
    '{"version":1,"paths":{"architecture":["docs/ARCHITECTURE.md"]}}'
  )
  fs.symlinkSync("shared/cfg.json", path.join(dir, "metatron.config.json"))
  expectTwoWayMatch(dir, "中を指す設定ファイル")
  expect(loadConfig(dir).warnings).toEqual([])
})

/** 同じ ARCHITECTURE.md を、metatron は外として扱い codiel は outside_root にするかを比べる。 */
function expectSameOutside(dir: string, label: string): boolean {
  const architecture = path.join(dir, "ARCHITECTURE.md")
  const metatronOutside = readDocument(architecture, dir).outside
  const codielOutside = readDomainsResult(dir).unreadable === "outside_root"
  expect(codielOutside, `${label}: 外として扱うか`).toBe(metatronOutside)
  return metatronOutside
}

const DOMAINS_ARCHITECTURE = [
  "# A",
  "",
  "```json metatron:domains",
  '{"impl":["src/**"]}',
  "```",
  ""
].join("\n")

test("ケース 16f: リンクの ARCHITECTURE.md を、2 実装とも同じく外か中か判定する", () => {
  const outside = tmpdir()
  const outsideArch = write(outside, "arch.md", DOMAINS_ARCHITECTURE)
  const cases: [string, (dir: string) => void, boolean][] = [
    [
      "外の既存ファイル",
      (dir) => fs.symlinkSync(outsideArch, path.join(dir, "ARCHITECTURE.md")),
      true
    ],
    [
      "外のまだ無いパス",
      (dir) =>
        fs.symlinkSync(
          path.join(outside, "none.md"),
          path.join(dir, "ARCHITECTURE.md")
        ),
      true
    ],
    [
      "循環",
      (dir) =>
        fs.symlinkSync("ARCHITECTURE.md", path.join(dir, "ARCHITECTURE.md")),
      true
    ],
    [
      "無い要素の後の ..",
      (dir) =>
        fs.symlinkSync("missing/../x.md", path.join(dir, "ARCHITECTURE.md")),
      true
    ],
    [
      "フォルダ",
      (dir) => fs.mkdirSync(path.join(dir, "ARCHITECTURE.md")),
      true
    ],
    [
      "中のまだ無いパス",
      (dir) =>
        fs.symlinkSync("docs/none.md", path.join(dir, "ARCHITECTURE.md")),
      false
    ],
    [
      "中の既存ファイル",
      (dir) => {
        write(dir, "shared/arch.md", DOMAINS_ARCHITECTURE)
        fs.symlinkSync("shared/arch.md", path.join(dir, "ARCHITECTURE.md"))
      },
      false
    ]
  ]
  for (const [label, arrange, outsideExpected] of cases) {
    const dir = gitRepo()
    arrange(dir)
    expect(expectSameOutside(dir, label), label).toBe(outsideExpected)
  }
})

test("ケース 16f: 外を指す ARCHITECTURE.md のドメインマップは、2 実装とも読まない", () => {
  const outside = tmpdir()
  const arch = write(
    outside,
    "arch.md",
    [
      "# A",
      "",
      "```json metatron:domains",
      '{"impl":["src/**"]}',
      "```",
      ""
    ].join("\n")
  )
  const dir = gitRepo()
  fs.symlinkSync(arch, path.join(dir, "ARCHITECTURE.md"))
  expectTwoWayMatch(dir, "外を指す ARCHITECTURE.md")
  expect(readDomainsResult(dir)).toMatchObject({
    domains: null,
    unreadable: "outside_root"
  })
})

test("ケース 16f: 中を指す ARCHITECTURE.md のドメインマップは、2 実装とも今までどおり読む", () => {
  const dir = gitRepo()
  write(
    dir,
    "shared/arch.md",
    [
      "# A",
      "",
      "```json metatron:domains",
      '{"impl":["src/**"]}',
      "```",
      ""
    ].join("\n")
  )
  fs.symlinkSync("shared/arch.md", path.join(dir, "ARCHITECTURE.md"))
  expect(readDomainsResult(dir).domains).toEqual({ impl: ["src/**"] })
  expectTwoWayMatch(dir, "中を指す ARCHITECTURE.md")
})

test("ケース 16f: 要素の多い切れたリンクの ARCHITECTURE.md も、すぐに判定する", () => {
  const dir = gitRepo()
  fs.symlinkSync(
    Array(2000).fill("a").join("/"),
    path.join(dir, "ARCHITECTURE.md")
  )
  const started = performance.now()
  expect(expectSameOutside(dir, "要素の多い切れたリンク")).toBe(false)
  expect(performance.now() - started).toBeLessThan(2000)
})

test("ケース 16f: 切れたリンクとフォルダの metatron.config.json で、2 実装の警告が揃う", () => {
  const outside = tmpdir()
  const dangling = gitRepo()
  fs.symlinkSync(
    path.join(outside, "none.json"),
    path.join(dangling, "metatron.config.json")
  )
  expectTwoWayMatch(dangling, "切れたリンクの設定ファイル")
  const folder = gitRepo()
  fs.mkdirSync(path.join(folder, "metatron.config.json"))
  expectTwoWayMatch(folder, "フォルダの設定ファイル")
})

test("ケース 16f: たどったリンクが 40 を超える鎖は、2 実装とも外として扱う", () => {
  const dir = gitRepo()
  for (let k = 0; k < 14; k++) {
    const next = `l${String(k + 1)}`
    fs.symlinkSync(
      `${next}/../${next}/../${next}`,
      path.join(dir, `l${String(k)}`)
    )
  }
  fs.mkdirSync(path.join(dir, "l14"))
  fs.symlinkSync("l0/x.md", path.join(dir, "ARCHITECTURE.md"))
  expect(expectSameOutside(dir, "リンクの総数の上限")).toBe(true)
})
