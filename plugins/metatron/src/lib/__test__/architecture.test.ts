// 契約 `harness-docs/design/2026-08-16-file-contract-freeze.md` §1・§4 の検証。
// ケース ID は metatron 設計書 §13-1 の architecture.ts の表(A1〜A19)に対応する。
// 末尾の「追加」ケースは契約 §4-2 の正規化(インデント・CRLF・末尾空白)に対応する。

import { describe, expect, test } from "bun:test"
import {
  ARCHITECTURE_HEADINGS,
  extractDomains,
  findSection,
  parseArchitecture,
  parseArchitectureForRead,
  UNCLOSED_FENCE_WARNING
} from "../architecture.js"

// 行の配列から文書を組み立てる。末尾の "" が最終改行になる。
function doc(...lines: string[]): string {
  return lines.join("\n")
}

const ALL_SECTIONS = doc(
  "# ARCHITECTURE",
  "",
  "## システム概要",
  "",
  "サンプルプロジェクトの概要を 1 段落で書く。",
  "",
  "```mermaid",
  "graph TD",
  "  A[## これは見出しではない] --> B",
  "```",
  "",
  "## 技術スタック",
  "",
  "| 項目 | 値 |",
  "| --- | --- |",
  "| 言語 | TypeScript |",
  "",
  "## ディレクトリ構成",
  "",
  "- `src/` 実装",
  "- UI 層 → ドメイン層 → データ層",
  "",
  "## ドメインマップ",
  "",
  "```json metatron:domains",
  "{",
  '  "frontend": ["src/app/**", "src/components/**"],',
  '  "backend": ["src/server/**"]',
  "}",
  "```",
  "",
  "## コマンド定義",
  "",
  "| 用途 | コマンド |",
  "| --- | --- |",
  "| test | pnpm test |",
  "",
  "## テスト方針",
  "",
  "- ユニットテストは vitest で書く。",
  "",
  "## 禁止事項",
  "",
  "- ドメイン層は UI 層を参照しない。",
  "- `dist/` を手で編集しない。",
  "",
  "## 変更時の追随",
  "",
  "- `src/` を変更したらビルドする。",
  ""
)

// ADR 機能の廃止前に作られた文書。末尾に許可リストへ無い `## ADR 一覧` が残る。
const WITH_LEGACY_ADR = doc(
  ALL_SECTIONS.replace(/\n$/, ""),
  "",
  "## ADR 一覧",
  "",
  "### ADR-001: 最初の判断",
  "",
  "- 状態: 採用",
  "- 決定日: 2026-08-16",
  ""
)

const MINIMAL_DOMAINS_ONLY = doc(
  "# ARCHITECTURE",
  "",
  "## ドメインマップ",
  "",
  "```json metatron:domains",
  "{",
  '  "generic": ["**"]',
  "}",
  "```",
  ""
)

const UNCLOSED = doc(
  "# ARCHITECTURE",
  "",
  "## システム概要",
  "",
  "```mermaid",
  "graph TD",
  "  A --> B",
  "",
  "## 技術スタック",
  "",
  "閉じ忘れたフェンスの後ろにある本文。",
  ""
)

function headings(text: string): string[] {
  return parseArchitecture(text).sections.map((s) => s.heading)
}

test("A1: 8 セクションの分解 — 見出し単位に正しく分割される", () => {
  const parsed = parseArchitecture(ALL_SECTIONS)

  expect(parsed.error).toBeNull()
  expect(parsed.warnings).toEqual([])
  expect(parsed.sections.map((s) => s.heading)).toEqual([
    ...ARCHITECTURE_HEADINGS
  ])
  // 分解は可逆であること(前置き + 全セクションの原文 = 元テキスト)。
  expect(parsed.preamble + parsed.sections.map((s) => s.raw).join("")).toBe(
    ALL_SECTIONS
  )
  expect(parsed.preamble).toBe("# ARCHITECTURE\n\n")
  expect(findSection(parsed, "ディレクトリ構成")?.body).toBe(
    "\n- `src/` 実装\n- UI 層 → ドメイン層 → データ層\n\n"
  )
})

test("A3: metatron:domains の抽出 — 正しい JSON を返す", () => {
  const result = extractDomains(ALL_SECTIONS)

  expect(result.ok).toBe(true)
  expect(result.domains).toEqual({
    frontend: ["src/app/**", "src/components/**"],
    backend: ["src/server/**"]
  })
  expect(result.warnings).toEqual([])
})

test("A4: 旧 codiel:domains マーカーは抽出されない", () => {
  const legacy = doc(
    "# ARCHITECTURE",
    "",
    "## ドメインマップ",
    "",
    "```json codiel:domains",
    "{",
    '  "frontend": ["src/app/**"]',
    "}",
    "```",
    ""
  )

  const result = extractDomains(legacy)

  expect(result.ok).toBe(false)
  expect(result.reason).toBe("block_not_found")
  expect(result.domains).toBeNull()
})

describe("A5: ドメインマップの検証 4 項目", () => {
  const cases: Array<[string, string, string]> = [
    ["不正 JSON", "{ invalid", "invalid_json"],
    ["配列トップレベル", '["src/**"]', "not_an_object"],
    ["空オブジェクト", "{}", "no_domains"],
    ["空配列の値", '{ "frontend": [] }', "invalid_globs"],
    ["文字列でない要素", '{ "frontend": [1] }', "invalid_globs"],
    ["null トップレベル", "null", "not_an_object"]
  ]

  for (const [label, content, reason] of cases) {
    test(`${label} → 検証失敗`, () => {
      const result = extractDomains(
        doc("```json metatron:domains", content, "```", "")
      )
      expect(result.ok).toBe(false)
      expect(result.reason).toBe<unknown>(reason)
    })
  }

  test("正当なブロックは読める", () => {
    const text = doc(
      "```json metatron:domains",
      '{ "generic": ["**"] }',
      "```",
      ""
    )
    expect(extractDomains(text).domains).toEqual({ generic: ["**"] })
  })
})

test("A11: タイトルと最初の ## の間に本文 → 警告を返し、前置きを保つ", () => {
  const withPreamble = doc(
    "# ARCHITECTURE",
    "",
    "見出しの外に置かれた概要の段落。",
    "",
    "## 技術スタック",
    "",
    "- TypeScript",
    ""
  )

  const parsed = parseArchitecture(withPreamble)
  expect(parsed.warnings).toHaveLength(1)
  expect(parsed.warnings[0]).toContain("本文")
  expect(parsed.preamble).toContain("見出しの外に置かれた概要の段落。")
})

describe("A12: 禁止事項と ### の小見出し", () => {
  test("他と同じ規則で分割される", () => {
    const parsed = parseArchitecture(ALL_SECTIONS)
    expect(findSection(parsed, "禁止事項")?.body).toContain(
      "ドメイン層は UI 層を参照しない。"
    )
    // `###` は節内の小見出しであり、セクション見出しにしない。
    const legacy = parseArchitecture(WITH_LEGACY_ADR)
    expect(findSection(legacy, "ADR 一覧")?.body).toContain(
      "### ADR-001: 最初の判断"
    )
    expect(headings(WITH_LEGACY_ADR)).not.toContain("ADR-001: 最初の判断")
  })
})

test("A13: Mermaid ブロック内の ## を見出しにしない", () => {
  const withFakeHeading = doc(
    "# ARCHITECTURE",
    "",
    "## システム概要",
    "",
    "```mermaid",
    "graph TD",
    "## 技術スタック",
    "  A --> B",
    "```",
    "",
    "## 規約",
    "",
    "- biome",
    ""
  )

  expect(headings(withFakeHeading)).toEqual(["システム概要", "規約"])
  expect(parseArchitecture(withFakeHeading).error).toBeNull()
})

test("A15: ~~~ フェンス内の ## も見出しとして扱わない", () => {
  const tilde = doc(
    "# ARCHITECTURE",
    "",
    "## システム概要",
    "",
    "~~~text",
    "## 技術スタック",
    "~~~",
    "",
    "## 規約",
    "",
    "- biome",
    ""
  )

  expect(headings(tilde)).toEqual(["システム概要", "規約"])
  expect(parseArchitecture(tilde).error).toBeNull()

  // ``` では ~~~ フェンスを閉じられない(開始と同じ文字であること)。
  const mixed = doc(
    "# ARCHITECTURE",
    "",
    "## システム概要",
    "",
    "~~~",
    "本文",
    "```",
    ""
  )
  expect(parseArchitecture(mixed).error).toBe("unclosed_fence")
})

describe("A16: フェンス開始が 4 個以上のバッククォート", () => {
  test("3 個の行では閉じず、4 個の行で閉じる", () => {
    const nested = doc(
      "# ARCHITECTURE",
      "",
      "## システム概要",
      "",
      "````markdown",
      "```json metatron:domains",
      "## 偽の見出し",
      "```",
      "````",
      "",
      "## 規約",
      "",
      "- biome",
      ""
    )

    const parsed = parseArchitecture(nested)
    expect(parsed.error).toBeNull()
    expect(parsed.sections.map((s) => s.heading)).toEqual([
      "システム概要",
      "規約"
    ])
    // 入れ子の内側は 4 個フェンスの本文であり、ドメインマップとして読まない。
    expect(findSection(parsed, "システム概要")?.body).toContain("## 偽の見出し")
  })

  test("4 個で開いて 3 個しか無ければ未閉フェンス", () => {
    const broken = doc(
      "# ARCHITECTURE",
      "",
      "## システム概要",
      "",
      "````",
      "本文",
      "```",
      "",
      "## 規約",
      ""
    )
    expect(parseArchitecture(broken).error).toBe("unclosed_fence")
  })

  test("開始より多い個数でも閉じる", () => {
    const closed = doc(
      "# ARCHITECTURE",
      "",
      "## システム概要",
      "",
      "```",
      "本文",
      "`````",
      "",
      "## 規約",
      ""
    )
    const parsed = parseArchitecture(closed)
    expect(parsed.error).toBeNull()
    expect(parsed.sections.map((s) => s.heading)).toEqual([
      "システム概要",
      "規約"
    ])
  })
})

test("A18: 未閉フェンス → 読み取り経路は警告つきで結果を返す", () => {
  const parsed = parseArchitectureForRead(UNCLOSED)

  expect(parsed.error).toBe("unclosed_fence")
  expect(parsed.warnings).toContain(UNCLOSED_FENCE_WARNING)
  // 未閉フェンス以降は 1 セクション扱いになる。
  expect(parsed.sections.map((s) => s.heading)).toEqual(["システム概要"])
  expect(findSection(parsed, "システム概要")?.body).toContain("## 技術スタック")
  // 例外を投げない。ドメインマップの抽出も落ちない。
  expect(() => extractDomains(UNCLOSED)).not.toThrow()
  expect(extractDomains(UNCLOSED).ok).toBe(false)
})

test("A19: 同名の ## 見出しが 2 つ → 最初を採り、警告を返す", () => {
  const duplicated = doc(
    "# ARCHITECTURE",
    "",
    "## 技術スタック",
    "",
    "- 最初",
    "",
    "## 規約",
    "",
    "- biome",
    "",
    "## 技術スタック",
    "",
    "- 二番目",
    ""
  )

  const parsed = parseArchitecture(duplicated)
  expect(parsed.sections).toHaveLength(3)
  expect(findSection(parsed, "技術スタック")?.body).toContain("- 最初")
  expect(parsed.warnings.some((w) => w.includes("技術スタック"))).toBe(true)
})

describe("追加: 契約 §4-2 の行の正規化", () => {
  test("CRLF の文書でも判定が割れず、改行コードが保たれる", () => {
    const crlf = ALL_SECTIONS.replace(/\n/g, "\r\n")
    const parsed = parseArchitecture(crlf)

    expect(parsed.error).toBeNull()
    expect(parsed.eol).toBe("\r\n")
    expect(parsed.sections.map((s) => s.heading)).toEqual([
      ...ARCHITECTURE_HEADINGS
    ])
  })

  test("リスト項目に 2 スペース下げて置かれたフェンスも認識する", () => {
    const indented = doc(
      "# ARCHITECTURE",
      "",
      "## システム概要",
      "",
      "- 使い方:",
      "",
      "  ```sh",
      "  ## これはシェルのコメント",
      "  ```",
      "",
      "## 規約",
      "",
      "- biome",
      ""
    )

    expect(headings(indented)).toEqual(["システム概要", "規約"])
    expect(parseArchitecture(indented).error).toBeNull()
  })

  test("終了フェンスの後ろの末尾空白で閉じ損ねない", () => {
    const trailing = doc(
      "# ARCHITECTURE",
      "",
      "## システム概要",
      "",
      "```",
      "本文",
      "```   ",
      "",
      "## 規約",
      "",
      "- biome",
      ""
    )

    const parsed = parseArchitecture(trailing)
    expect(parsed.error).toBeNull()
    expect(parsed.sections.map((s) => s.heading)).toEqual([
      "システム概要",
      "規約"
    ])
  })

  test("4 スペース以上のインデントはフェンスとみなさない", () => {
    const overIndented = doc(
      "# ARCHITECTURE",
      "",
      "## システム概要",
      "",
      "    ```",
      "    本文",
      "    ```",
      "",
      "## 規約",
      "",
      "- biome",
      ""
    )

    const parsed = parseArchitecture(overIndented)
    expect(parsed.error).toBeNull()
    expect(parsed.sections.map((s) => s.heading)).toEqual([
      "システム概要",
      "規約"
    ])
  })

  test("`### ` と `#` はセクション見出しにしない", () => {
    const levels = doc(
      "# ARCHITECTURE",
      "",
      "## 規約",
      "",
      "### 小見出し",
      "",
      "#### さらに小さい見出し",
      "",
      "##見出しではない(スペースが無い)",
      ""
    )
    expect(headings(levels)).toEqual(["規約"])
  })
})

describe("追加: metatron:domains の位置と多重定義", () => {
  test("info string の余分な空白は許容する", () => {
    const spaced = doc(
      "# ARCHITECTURE",
      "",
      "## ドメインマップ",
      "",
      "```json  metatron:domains  ",
      '{ "generic": ["**"] }',
      "```",
      ""
    )
    expect(extractDomains(spaced).domains).toEqual({ generic: ["**"] })
  })

  test("ブロックが 2 個あるときは最初を採り警告する", () => {
    const twice = doc(
      "# ARCHITECTURE",
      "",
      "## ドメインマップ",
      "",
      "```json metatron:domains",
      '{ "first": ["a/**"] }',
      "```",
      "",
      "```json metatron:domains",
      '{ "second": ["b/**"] }',
      "```",
      ""
    )
    const result = extractDomains(twice)
    expect(result.domains).toEqual({ first: ["a/**"] })
    expect(result.warnings.some((w) => w.includes("2 個"))).toBe(true)
  })

  test("ブロックが無い文書は block_not_found", () => {
    expect(
      extractDomains(MINIMAL_DOMAINS_ONLY.replace("metatron", "x")).reason
    ).toBe("block_not_found")
  })

  // 契約 §1「開始マーカーが他のフェンスに取り込まれ、ブロックとして認識されない
  // ときは警告を返す」。結果はどちらも null だが原因が違う。黙って落とすと、
  // 書き手は自分の置いたブロックが読まれていないことに気づけない。
  test("無関係な未閉フェンスにマーカーが呑まれたら警告を 1 件返す", () => {
    const swallowed = doc(
      "# ARCHITECTURE",
      "",
      "```ts",
      "const x = 1",
      "",
      "## ドメインマップ",
      "",
      "```json metatron:domains",
      '{ "frontend": ["src/app/**"] }',
      ""
    )
    const result = extractDomains(swallowed)
    expect(result.ok).toBe(false)
    expect(result.domains).toBe(null)
    expect(result.reason).toBe("block_not_found")
    expect(result.warnings.length).toBe(1)
  })

  test("マーカーが無い最小文書は警告 0 件(正当な状態と区別する)", () => {
    const result = extractDomains(MINIMAL_DOMAINS_ONLY.replace("metatron", "x"))
    expect(result.domains).toBe(null)
    expect(result.warnings).toStrictEqual([])
  })
})

test("A25: ARCHITECTURE_HEADINGS は 8 要素で、禁止事項・変更時の追随が末尾に並び、旧見出し・規約・ADR 一覧を含まない", () => {
  expect(ARCHITECTURE_HEADINGS).toHaveLength(8)
  for (const retired of [
    "規約",
    "ADR 一覧",
    "レイヤー構造",
    "ディレクトリ構成と責務",
    "保護パス"
  ]) {
    expect([...ARCHITECTURE_HEADINGS]).not.toContain(retired)
  }
  expect(ARCHITECTURE_HEADINGS.slice(6)).toStrictEqual([
    "禁止事項",
    "変更時の追随"
  ])
})

// ---------------------------------------------------------------------------
// 節の削除(設計書 §6-2)
// ---------------------------------------------------------------------------
