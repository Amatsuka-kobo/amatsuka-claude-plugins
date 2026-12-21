// 契約 `harness-docs/design/2026-08-16-file-contract-freeze.md` §1・§4 の検証。
// ケース ID は metatron 設計書 §13-1 の architecture.ts の表(A1〜A19)に対応する。
// 末尾の「追加」ケースは契約 §4-2 の正規化(インデント・CRLF・末尾空白)に対応する。

import { describe, expect, test } from "bun:test"
import {
  ARCHITECTURE_HEADINGS,
  applySectionChanges,
  extractDomains,
  findSection,
  LEGACY_HEADINGS,
  parseArchitecture,
  parseArchitectureForRead,
  parseArchitectureForWrite,
  parseDomainsContent,
  prepareArchitectureUpdate,
  type SectionChange,
  splitSubsections,
  UNCLOSED_FENCE_WARNING,
  validateHeadingKey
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

// ALL_SECTIONS の末尾へ、許可リストに無い古いセクションを足したフィクスチャ。
const WITH_UNLISTED = doc(
  ALL_SECTIONS.replace(/\n$/, ""),
  "",
  "## 旧メモ",
  "",
  "- 以前の書式で書いた本文。",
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

// 対象セクション以外の全バイト(前置き + 他セクションの原文)。
function untouchedBytes(text: string, heading: string): string {
  const parsed = parseArchitecture(text)
  return (
    parsed.preamble +
    parsed.sections
      .filter((s) => s.heading !== heading)
      .map((s) => s.raw)
      .join("")
  )
}

/** 指定した見出しのセクション全文(見出し行を含む原文)。節の削除の検証に使う。 */
function sectionRaw(text: string, heading: string): string | undefined {
  return findSection(parseArchitecture(text), heading)?.raw
}

function headings(text: string): string[] {
  return parseArchitecture(text).sections.map((s) => s.heading)
}

function expectOk(
  result: ReturnType<typeof prepareArchitectureUpdate>
): Extract<typeof result, { ok: true }> {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`)
  return result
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

describe("A2: セクション置換 — 対象セクション以外がバイト単位で不変", () => {
  test("既存セクションの差し替え", () => {
    const result = expectOk(
      prepareArchitectureUpdate(ALL_SECTIONS, [
        { heading: "技術スタック", body: "- 言語: Rust\n- ランタイム: なし" }
      ])
    )

    expect(untouchedBytes(result.text, "技術スタック")).toBe(
      untouchedBytes(ALL_SECTIONS, "技術スタック")
    )
    expect(headings(result.text)).toEqual([...ARCHITECTURE_HEADINGS])
    expect(
      findSection(parseArchitecture(result.text), "技術スタック")?.body
    ).toBe("\n- 言語: Rust\n- ランタイム: なし\n\n")
    expect(result.text).not.toContain("| 言語 | TypeScript |")
    // 見出し行そのものも書き換えない。
    expect(result.text).toContain("\n## 技術スタック\n")
  })

  test("先頭セクションと末尾セクションでも成り立つ", () => {
    for (const heading of ["システム概要", "コマンド定義"]) {
      const result = expectOk(
        prepareArchitectureUpdate(ALL_SECTIONS, [
          { heading, body: `差し替え後の ${heading}` }
        ])
      )
      expect(untouchedBytes(result.text, heading)).toBe(
        untouchedBytes(ALL_SECTIONS, heading)
      )
    }
  })

  test("複数セクションの同時差し替えでも他は不変", () => {
    const result = expectOk(
      prepareArchitectureUpdate(ALL_SECTIONS, [
        { heading: "ディレクトリ構成", body: "- 変更後" },
        { heading: "技術スタック", body: "- 変更後" }
      ])
    )
    const skip = new Set(["ディレクトリ構成", "技術スタック"])
    const before = parseArchitecture(ALL_SECTIONS)
    const after = parseArchitecture(result.text)
    expect(after.preamble).toBe(before.preamble)
    for (const section of before.sections) {
      if (skip.has(section.heading)) continue
      expect(findSection(after, section.heading)?.raw).toBe(section.raw)
    }
  })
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
      const parsed = parseDomainsContent(content)
      expect(parsed.ok).toBe(false)
      if (parsed.ok) return
      expect(parsed.reason).toBe<unknown>(reason)

      // stage も拒否する(壊れたブロックは stage すらできない)。
      const body = doc("```json metatron:domains", content, "```", "")
      const result = prepareArchitectureUpdate(ALL_SECTIONS, [
        { heading: "ドメインマップ", body }
      ])
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error).toBe("invalid_domains")
    })
  }

  test("正当なブロックは stage できる", () => {
    const body = doc(
      "```json metatron:domains",
      "{",
      '  "generic": ["**"]',
      "}",
      "```",
      ""
    )
    const result = expectOk(
      prepareArchitectureUpdate(ALL_SECTIONS, [
        { heading: "ドメインマップ", body }
      ])
    )
    expect(extractDomains(result.text).domains).toEqual({ generic: ["**"] })
    expect(untouchedBytes(result.text, "ドメインマップ")).toBe(
      untouchedBytes(ALL_SECTIONS, "ドメインマップ")
    )
  })
})

test("A6: 未知の見出しを stage → エラー", () => {
  const result = prepareArchitectureUpdate(ALL_SECTIONS, [
    { heading: "パフォーマンス方針", body: "本文" }
  ])

  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("unknown_heading")
  expect(result.message).toContain("パフォーマンス方針")

  expect(validateHeadingKey("システム概要").ok).toBe(true)
})

test("A7: ファイル未作成での stage → 全文追加(新規作成)を返す", () => {
  const result = expectOk(
    prepareArchitectureUpdate(null, [
      { heading: "ドメインマップ", body: "本文" },
      { heading: "システム概要", body: "概要の散文。" }
    ])
  )

  expect(result.created).toBe(true)
  expect(result.applied).toEqual([
    { heading: "ドメインマップ", mode: "added" },
    { heading: "システム概要", mode: "added" }
  ])
  expect(result.text.startsWith("# ARCHITECTURE\n\n")).toBe(true)
  // 契約 §4-1 の順序で並ぶ。
  expect(headings(result.text)).toEqual(["システム概要", "ドメインマップ"])
  expect(parseArchitecture(result.text).error).toBeNull()

  // 空白のみのファイルも新規作成として扱う。
  expect(
    expectOk(
      prepareArchitectureUpdate("\n \n", [
        { heading: "コマンド定義", body: "- biome" }
      ])
    ).created
  ).toBe(true)
})

test("A8: ドメインマップのみの最小ファイル → 正当。他セクションを追加できる", () => {
  const parsed = parseArchitecture(MINIMAL_DOMAINS_ONLY)
  expect(parsed.error).toBeNull()
  expect(parsed.warnings).toEqual([])
  expect(parsed.sections).toHaveLength(1)

  const result = expectOk(
    prepareArchitectureUpdate(MINIMAL_DOMAINS_ONLY, [
      { heading: "システム概要", body: "後から足した概要。" },
      { heading: "コマンド定義", body: "- biome に従う。" }
    ])
  )

  expect(headings(result.text)).toEqual([
    "システム概要",
    "ドメインマップ",
    "コマンド定義"
  ])
  // 既存セクションの中身はバイト単位で不変。
  // (末尾へ節を足したため、区切りの空行 1 行だけが直前の節の末尾に増える。)
  const trimTrailingBlank = (s: string | undefined): string =>
    (s ?? "").replace(/(\r?\n)+$/, "\n")
  expect(
    trimTrailingBlank(
      findSection(parseArchitecture(result.text), "ドメインマップ")?.raw
    )
  ).toBe(trimTrailingBlank(findSection(parsed, "ドメインマップ")?.raw))
  expect(extractDomains(result.text).domains).toEqual({ generic: ["**"] })
})

test("A9: システム概要の更新 — Mermaid を含んでも分割が壊れない", () => {
  const body = doc(
    "新しい概要の散文。",
    "",
    "```mermaid",
    "graph LR",
    "  CLI[## CLI] --> Hook",
    "  Hook --> Doc[### 文書]",
    "```"
  )

  const result = expectOk(
    prepareArchitectureUpdate(ALL_SECTIONS, [{ heading: "システム概要", body }])
  )

  expect(headings(result.text)).toEqual([...ARCHITECTURE_HEADINGS])
  expect(untouchedBytes(result.text, "システム概要")).toBe(
    untouchedBytes(ALL_SECTIONS, "システム概要")
  )
  expect(result.text).toContain("  CLI[## CLI] --> Hook")
  expect(parseArchitecture(result.text).error).toBeNull()
})

test("A10: overview 疑似キーを指定 → エラー(廃止済み)", () => {
  for (const key of ["overview", "Overview", " overview "]) {
    const result = prepareArchitectureUpdate(ALL_SECTIONS, [
      { heading: key, body: "本文" }
    ])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toBe("retired_overview_key")
    expect(result.message).toContain("システム概要")
  }
})

test("A11: タイトルと最初の ## の間に本文 → stage は成功し警告を返す", () => {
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

  const result = expectOk(
    prepareArchitectureUpdate(withPreamble, [
      { heading: "技術スタック", body: "- Rust" }
    ])
  )
  expect(result.warnings.some((w) => w.includes("本文"))).toBe(true)
  // 拒否しない。前置きはバイト単位で保たれる。
  expect(parseArchitecture(result.text).preamble).toBe(parsed.preamble)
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

  test("禁止事項は stage-architecture で置換できる", () => {
    const result = expectOk(
      prepareArchitectureUpdate(ALL_SECTIONS, [
        { heading: "禁止事項", body: "- なし" }
      ])
    )
    expect(untouchedBytes(result.text, "禁止事項")).toBe(
      untouchedBytes(ALL_SECTIONS, "禁止事項")
    )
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

test("A17: 未閉フェンス → 書き込み経路は unclosed_fence で拒否", () => {
  const parsed = parseArchitectureForWrite(UNCLOSED)
  expect(parsed.ok).toBe(false)
  if (parsed.ok) return
  expect(parsed.error).toBe("unclosed_fence")

  const staged = prepareArchitectureUpdate(UNCLOSED, [
    { heading: "技術スタック", body: "- biome" }
  ])
  expect(staged.ok).toBe(false)
  if (staged.ok) return
  expect(staged.error).toBe("unclosed_fence")

  // 低位 API も同様に拒否する。
  const applied = applySectionChanges(UNCLOSED, [
    { heading: "技術スタック", body: "- biome" }
  ])
  expect(applied.ok).toBe(false)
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

test("A19: 同名の ## 見出しが 2 つ → 最初を採り、stage は警告を返す", () => {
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

  const result = expectOk(
    prepareArchitectureUpdate(duplicated, [
      { heading: "技術スタック", body: "- 差し替え" }
    ])
  )
  expect(result.warnings.some((w) => w.includes("技術スタック"))).toBe(true)
  // 差し替わるのは最初の 1 つだけ。2 つ目はバイト単位で不変。
  const after = parseArchitecture(result.text)
  expect(after.sections[0].body).toContain("- 差し替え")
  expect(after.sections[2].raw).toBe(parsed.sections[2].raw)
  expect(after.sections[1].raw).toBe(parsed.sections[1].raw)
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

    const result = expectOk(
      prepareArchitectureUpdate(crlf, [
        { heading: "ディレクトリ構成", body: "- 変更後" }
      ])
    )
    expect(result.text).toContain("\r\n- 変更後\r\n")
    expect(result.text).not.toMatch(/[^\r]\n/)
    expect(untouchedBytes(result.text, "ディレクトリ構成")).toBe(
      untouchedBytes(crlf, "ディレクトリ構成")
    )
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
  for (const retired of ["規約", "ADR 一覧", ...Object.keys(LEGACY_HEADINGS)]) {
    expect([...ARCHITECTURE_HEADINGS]).not.toContain(retired)
  }
  expect(ARCHITECTURE_HEADINGS.slice(6)).toStrictEqual([
    "禁止事項",
    "変更時の追随"
  ])
})

test("A24: 禁止事項・変更時の追随へ body を書ける。無いセクションは順序の位置に差し込む", () => {
  for (const heading of ["禁止事項", "変更時の追随"]) {
    const result = expectOk(
      prepareArchitectureUpdate(ALL_SECTIONS, [{ heading, body: "- 変更後" }])
    )
    expect(
      findSection(parseArchitecture(result.text), heading)?.body
    ).toContain("\n- 変更後\n")
  }
  const withoutRules = expectOk(
    prepareArchitectureUpdate(ALL_SECTIONS, [
      { heading: "禁止事項", remove: true },
      { heading: "テスト方針", remove: true }
    ])
  ).text
  const added = expectOk(
    prepareArchitectureUpdate(withoutRules, [
      { heading: "禁止事項", body: "- 追加" }
    ])
  )
  const order = headings(added.text)
  expect(order.indexOf("禁止事項")).toBe(order.indexOf("コマンド定義") + 1)
})

// ---------------------------------------------------------------------------
// 節の削除(設計書 §6-2)
// ---------------------------------------------------------------------------

test("A20: remove: true で既存セクションが消え、他のセクションはバイト単位で不変", () => {
  const result = prepareArchitectureUpdate(WITH_UNLISTED, [
    { heading: "禁止事項", remove: true }
  ])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.applied).toStrictEqual([
    { heading: "禁止事項", mode: "removed" }
  ])
  expect(headings(result.text)).not.toContain("禁止事項")
  // 残ったセクションはそれぞれバイト単位で不変。
  for (const heading of headings(result.text)) {
    expect(sectionRaw(result.text, heading), heading).toBe(
      sectionRaw(WITH_UNLISTED, heading)
    )
  }
})

test("A21: 存在しないセクションの remove は section_not_found で拒否する", () => {
  const result = prepareArchitectureUpdate(ALL_SECTIONS, [
    { heading: "旧メモ", remove: true }
  ])
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("section_not_found")
})

test("A22: body と remove の同時指定は invalid_input で拒否する", () => {
  const result = prepareArchitectureUpdate(WITH_UNLISTED, [
    { heading: "禁止事項", body: "本文", remove: true }
  ])
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("invalid_input")
})

test("A23: 許可リストに無い見出しでも remove できる", () => {
  expect([...ARCHITECTURE_HEADINGS]).not.toContain("旧メモ")
  const result = prepareArchitectureUpdate(WITH_UNLISTED, [
    { heading: "旧メモ", body: "本文" }
  ])
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.error).toBe("unknown_heading")
  expect(
    prepareArchitectureUpdate(WITH_UNLISTED, [
      { heading: "旧メモ", remove: true }
    ]).ok
  ).toBe(true)
})

test("A26: ADR 一覧 の削除(remove: true)は通り、他のセクションのバイト列は変わらない", () => {
  const result = expectOk(
    prepareArchitectureUpdate(WITH_LEGACY_ADR, [
      { heading: "ADR 一覧", remove: true }
    ])
  )

  expect(result.applied).toStrictEqual([
    { heading: "ADR 一覧", mode: "removed" }
  ])
  expect(headings(result.text)).toEqual([...ARCHITECTURE_HEADINGS])
  const remaining = headings(result.text)
  for (const heading of remaining) {
    // 最後のセクションを消すと、新しく最後になったセクションの末尾の空行だけが消える(A35)。
    // それ以外のセクションはバイト単位で比べる。
    const isLast = heading === remaining[remaining.length - 1]
    const trim = (raw: string | undefined) =>
      isLast ? raw?.replace(/\n+$/, "") : raw
    expect(trim(sectionRaw(result.text, heading)), heading).toBe(
      trim(sectionRaw(WITH_LEGACY_ADR, heading))
    )
  }
})

test("A34: ADR 一覧 の差し替え(body)は unknown_heading で拒否する", () => {
  for (const current of [WITH_LEGACY_ADR, ALL_SECTIONS]) {
    const result = prepareArchitectureUpdate(current, [
      { heading: "ADR 一覧", body: "### ADR-999: 差し替え" }
    ])
    expect(result.ok).toBe(false)
    if (result.ok) continue
    expect(result.error).toBe("unknown_heading")
  }
})

// 0.6.4 より前の構成の文書。旧見出し 3 つを持ち、保護パスが最後のセクションにある。
const LEGACY_LAYOUT = doc(
  "# ARCHITECTURE",
  "",
  "## システム概要",
  "",
  "概要。",
  "",
  "## レイヤー構造",
  "",
  "- UI 層 → ドメイン層",
  "",
  "## ディレクトリ構成と責務",
  "",
  "- `src/` 実装",
  "",
  "## ドメインマップ",
  "",
  "```json metatron:domains",
  '{ "generic": ["**"] }',
  "```",
  "",
  "## テスト方針",
  "",
  "- vitest",
  "",
  "## 保護パス",
  "",
  "- `dist/` を手で編集しない。",
  ""
)

test("A40: 旧見出しの body 付き stage は unknown_heading で拒否し、移し先と削除の方法を添える", () => {
  for (const [heading, destination] of Object.entries(LEGACY_HEADINGS)) {
    const result = prepareArchitectureUpdate(LEGACY_LAYOUT, [
      { heading, body: "- 変更後" }
    ])
    expect(result.ok).toBe(false)
    if (result.ok) continue
    expect(result.error).toBe("unknown_heading")
    expect(result.message).toContain(destination)
    expect(result.message).toContain(`"remove": true`)
  }
  // 旧見出しでない未知の見出しには移し先を添えない。
  const other = prepareArchitectureUpdate(LEGACY_LAYOUT, [
    { heading: "旧メモ", body: "- a" }
  ])
  expect(!other.ok && other.message.includes("旧見出し")).toBe(false)
})

test("A41: 新しい見出しの追加と旧見出しの削除を 1 回で stage すると、新構成の順に並び、空行が崩れない", () => {
  const result = expectOk(
    prepareArchitectureUpdate(LEGACY_LAYOUT, [
      { heading: "ディレクトリ構成", body: "- `src/` 実装" },
      { heading: "禁止事項", body: "- `dist/` を手で編集しない。" },
      { heading: "変更時の追随", body: "- `src/` を変更したらビルドする。" },
      { heading: "レイヤー構造", remove: true },
      { heading: "ディレクトリ構成と責務", remove: true },
      { heading: "保護パス", remove: true }
    ])
  )
  expect(headings(result.text)).toStrictEqual([
    "システム概要",
    "ディレクトリ構成",
    "ドメインマップ",
    "テスト方針",
    "禁止事項",
    "変更時の追随"
  ])
  expectSeparatedByOneBlank(result.text)
  expect(result.text.endsWith("ビルドする。\n")).toBe(true)
})

// 見出しの前にはちょうど 1 行の空行があり、空行は 2 行以上続かず、末尾の改行は 1 つ。
function expectSeparatedByOneBlank(text: string): void {
  const lf = text.replace(/\r\n/g, "\n")
  expect(lf).not.toMatch(/\n\n\n/)
  expect(lf).not.toMatch(/[^\n]\n## /)
  expect(lf.startsWith("\n")).toBe(false)
  expect(lf.endsWith("\n\n")).toBe(false)
}

test("A42: 末尾へ複数のセクションを足しても、区切りの空行は 1 行になる", () => {
  const lastRemoved =
    "# ARCHITECTURE\n\n## システム概要\n\nS\n\n## コマンド定義\n\nC\n\n## 保護パス\n\nP\n"
  const cases: { text: string; changes: SectionChange[] }[] = [
    {
      text: lastRemoved,
      changes: [
        { heading: "禁止事項", body: "NF" },
        { heading: "変更時の追随", body: "CF" },
        { heading: "保護パス", remove: true }
      ]
    },
    {
      text: lastRemoved.replace(/\n/g, "\r\n"),
      changes: [
        { heading: "禁止事項", body: "NF" },
        { heading: "変更時の追随", body: "CF" },
        { heading: "保護パス", remove: true }
      ]
    },
    {
      text: lastRemoved,
      changes: [
        { heading: "禁止事項", body: "" },
        { heading: "変更時の追随", body: "" },
        { heading: "保護パス", remove: true }
      ]
    },
    {
      text: "# ARCHITECTURE\n\n## システム概要\n\nT\n\n",
      changes: [
        { heading: "変更時の追随", body: "CF" },
        { heading: "禁止事項", body: "NF" }
      ]
    },
    {
      text: "## 保護パス\n\nP\n",
      changes: [
        { heading: "禁止事項", body: "NF" },
        { heading: "保護パス", remove: true }
      ]
    }
  ]
  for (const { text, changes } of cases) {
    const result = expectOk(prepareArchitectureUpdate(text, changes))
    expectSeparatedByOneBlank(result.text)
    const order = headings(result.text)
    if (order.includes("変更時の追随")) {
      expect(order.indexOf("変更時の追随")).toBe(order.indexOf("禁止事項") + 1)
    }
  }
})

test("A27: 複数のセクションをまとめて 1 回の remove で消せる", () => {
  const result = prepareArchitectureUpdate(WITH_UNLISTED, [
    { heading: "テスト方針", remove: true },
    { heading: "禁止事項", remove: true },
    { heading: "旧メモ", remove: true }
  ])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.applied.map((a) => a.mode)).toStrictEqual([
    "removed",
    "removed",
    "removed"
  ])
  expect(headings(result.text)).toStrictEqual(
    headings(WITH_UNLISTED).filter(
      (h) => !["テスト方針", "禁止事項", "旧メモ"].includes(h)
    )
  )
  const remaining = headings(result.text)
  for (const heading of remaining) {
    // 最後のセクションを消すと、新しく最後になったセクションの末尾の空行だけが消える(A35)。
    // それ以外のセクションはバイト単位で比べる。
    const isLast = heading === remaining[remaining.length - 1]
    const trim = (raw: string | undefined) =>
      isLast ? raw?.replace(/\n+$/, "") : raw
    expect(trim(sectionRaw(result.text, heading)), heading).toBe(
      trim(sectionRaw(WITH_UNLISTED, heading))
    )
  }
})

test("A28: 末尾のセクションを remove しても末尾の改行が壊れない", () => {
  const result = prepareArchitectureUpdate(WITH_UNLISTED, [
    { heading: "旧メモ", remove: true }
  ])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.text.endsWith("\n")).toBe(true)
  expect(result.text.endsWith("\n\n\n")).toBe(false)
})

test("A29: フェンス内に ## を持つ節の隣を remove しても巻き込まない", () => {
  const result = prepareArchitectureUpdate(WITH_UNLISTED, [
    { heading: "技術スタック", remove: true }
  ])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(headings(result.text)).toContain("システム概要")
  expect(result.text).toContain("A[## これは見出しではない] --> B")
  expect(sectionRaw(result.text, "システム概要")).toBe(
    sectionRaw(WITH_UNLISTED, "システム概要")
  )
})

test("A30: remove に true 以外の値を渡すと invalid_input で拒否する", () => {
  for (const bad of [false, "true", 1]) {
    const result = prepareArchitectureUpdate(WITH_UNLISTED, [
      { heading: "禁止事項", remove: bad } as unknown as {
        heading: string
        remove?: boolean
      }
    ])
    expect(result.ok, String(bad)).toBe(false)
    if (result.ok) continue
    expect(result.error, String(bad)).toBe("invalid_input")
  }
})

describe("A31: 組み上げた後の全文を読み直し、壊れた文書を stage しない", () => {
  test("body に `## ADR 一覧` を入れると invalid_body で拒否する", () => {
    for (const current of [ALL_SECTIONS, MINIMAL_DOMAINS_ONLY, null]) {
      const result = prepareArchitectureUpdate(current, [
        {
          heading: "システム概要",
          body: "概要。\n\n## ADR 一覧\n\n### ADR-001: 偽の判断\n\n- 状態: 採用"
        }
      ])
      expect(result.ok, String(current?.length)).toBe(false)
      if (result.ok) continue
      expect(result.error).toBe("invalid_body")
    }
  })

  test("body に閉じていないフェンスを入れると unclosed_fence で拒否する", () => {
    for (const current of [ALL_SECTIONS, null]) {
      const result = prepareArchitectureUpdate(current, [
        { heading: "技術スタック", body: "```ts\nconst a = 1" }
      ])
      expect(result.ok, String(current?.length)).toBe(false)
      if (result.ok) continue
      expect(result.error).toBe("unclosed_fence")
    }
  })

  test("ドメインマップ以外の body に不正なドメインマップを入れると invalid_domains で拒否する", () => {
    // ドメインマップのセクションより前に置くと、文書の最初のブロックになる。
    const result = prepareArchitectureUpdate(ALL_SECTIONS, [
      {
        heading: "技術スタック",
        body: "```json metatron:domains\n{ 壊れた JSON\n```"
      }
    ])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toBe("invalid_domains")
  })

  test("回帰: ADR 一覧の無い既存文書の更新と、ADR 一覧が残る文書の他セクションの更新は通る", () => {
    const minimal = expectOk(
      prepareArchitectureUpdate(MINIMAL_DOMAINS_ONLY, [
        { heading: "システム概要", body: "概要。" },
        { heading: "コマンド定義", body: "- test" }
      ])
    )
    expect(headings(minimal.text)).toEqual([
      "システム概要",
      "ドメインマップ",
      "コマンド定義"
    ])

    // ADR 一覧が末尾に残る文書でも、他のセクションの更新で ADR 一覧は変わらない。
    const legacy = expectOk(
      prepareArchitectureUpdate(WITH_LEGACY_ADR, [
        { heading: "技術スタック", body: "| 言語 | Go |" }
      ])
    )
    expect(sectionRaw(legacy.text, "ADR 一覧")).toBe(
      sectionRaw(WITH_LEGACY_ADR, "ADR 一覧")
    )
  })
})

test("A32: 回帰: 変更前からドメインマップが壊れた文書でも、他のセクションの更新と、ドメインマップの差し替えは通る", () => {
  const broken = ALL_SECTIONS.replace(
    '  "backend": ["src/server/**"]',
    '  "backend": []'
  )
  expect(extractDomains(broken).ok).toBe(false)

  const other = expectOk(
    prepareArchitectureUpdate(broken, [
      { heading: "技術スタック", body: "| 言語 | Go |" }
    ])
  )
  expect(other.text).toContain('"backend": []')

  const fixed = expectOk(
    prepareArchitectureUpdate(broken, [
      {
        heading: "ドメインマップ",
        body: '```json metatron:domains\n{ "generic": ["**"] }\n```'
      }
    ])
  )
  expect(extractDomains(fixed.text).ok).toBe(true)
})

describe("A33: 単独の CR と CRLF は検証の前に LF へ揃え、検証と保存で同じ行の構造を使う", () => {
  test("再現: CR で区切った閉じフェンスは、検証でも開いたフェンスとして拒否する", () => {
    const result = prepareArchitectureUpdate(ALL_SECTIONS, [
      { heading: "システム概要", body: "overview\r```" },
      { heading: "技術スタック", body: "stack\r```" }
    ])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toBe("unclosed_fence")
  })

  test("LF・CR・CRLF で同じ判定になる", () => {
    for (const eol of ["\n", "\r", "\r\n"]) {
      const bad = prepareArchitectureUpdate(ALL_SECTIONS, [
        { heading: "システム概要", body: `overview${eol}\`\`\`` }
      ])
      expect(bad.ok, JSON.stringify(eol)).toBe(false)

      const good = expectOk(
        prepareArchitectureUpdate(ALL_SECTIONS, [
          { heading: "システム概要", body: `一行目${eol}二行目` }
        ])
      )
      expect(good.text, JSON.stringify(eol)).toContain("一行目\n二行目")
      expect(headings(good.text)).toEqual(headings(ALL_SECTIONS))
    }
  })
})

test("A32: body に ## の見出しがあれば invalid_body で拒否し、フェンスの中の ## は通す", () => {
  const bad = prepareArchitectureUpdate(ALL_SECTIONS, [
    { heading: "禁止事項", body: "## 触らないパス\n\n- a" }
  ])
  expect(bad.ok).toBe(false)
  if (!bad.ok) expect(bad.error).toBe("invalid_body")
  expect(
    prepareArchitectureUpdate(ALL_SECTIONS, [
      { heading: "禁止事項", body: "### 触らないパス\n\n```\n## 例\n```" }
    ]).ok
  ).toBe(true)
})

test("A35: 最後のセクションを消すと、文書の末尾の改行は 1 つになる", () => {
  for (const eol of ["\n", "\r\n"]) {
    const doc = [
      "# ARCHITECTURE",
      "",
      "## システム概要",
      "",
      "概要。",
      "",
      "## ADR 一覧",
      "",
      "### ADR-001: 古い判断",
      ""
    ].join(eol)
    const result = prepareArchitectureUpdate(doc, [
      { heading: "ADR 一覧", remove: true }
    ])
    expect(result.ok, JSON.stringify(eol)).toBe(true)
    if (!result.ok) continue
    expect(result.text).toBe(
      ["# ARCHITECTURE", "", "## システム概要", "", "概要。", ""].join(eol)
    )
  }
})

test("A36: 最後でないセクションを消しても、文書の末尾は変えない", () => {
  const doc =
    "# ARCHITECTURE\n\n## システム概要\n\n概要。\n\n## 独自\n\n本文。\n\n## テスト方針\n\n- vitest\n\n"
  const removed = prepareArchitectureUpdate(doc, [
    { heading: "独自", remove: true }
  ])
  expect(removed.ok).toBe(true)
  if (removed.ok) {
    expect(removed.text).toBe(
      "# ARCHITECTURE\n\n## システム概要\n\n概要。\n\n## テスト方針\n\n- vitest\n\n"
    )
  }
})

test("A37: 最後のセクションを差し替えると、文書の末尾の余分な空行が 1 つの改行にそろう", () => {
  const doc =
    "# ARCHITECTURE\n\n## システム概要\n\n概要。\n\n## テスト方針\n\n- vitest\n\n"
  const result = prepareArchitectureUpdate(doc, [
    { heading: "テスト方針", body: "- vitest" }
  ])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.text).toBe(
    "# ARCHITECTURE\n\n## システム概要\n\n概要。\n\n## テスト方針\n\n- vitest\n"
  )
  // 最後でないセクションの差し替えは、末尾を変えない
  const other = prepareArchitectureUpdate(doc, [
    { heading: "システム概要", body: "新しい概要。" }
  ])
  expect(other.ok).toBe(true)
  if (other.ok) expect(other.text.endsWith("- vitest\n\n")).toBe(true)
})

test("A38: 最後のセクションの差し替えの CRLF、削除と差し替えの組み合わせ、空の本文", () => {
  const crlf =
    "# ARCHITECTURE\r\n\r\n## システム概要\r\n\r\n概要。\r\n\r\n## テスト方針\r\n\r\n- vitest\r\n\r\n"
  const r1 = prepareArchitectureUpdate(crlf, [
    { heading: "テスト方針", body: "- vitest" }
  ])
  expect(r1.ok && r1.text.endsWith("- vitest\r\n")).toBe(true)
  expect(r1.ok && r1.text.endsWith("\r\n\r\n")).toBe(false)

  const lf =
    "# ARCHITECTURE\n\n## システム概要\n\n概要。\n\n## 保護パス\n\n- なし\n\n## テスト方針\n\n- vitest\n\n"
  const r2 = prepareArchitectureUpdate(lf, [
    { heading: "システム概要", body: "新しい概要。" },
    { heading: "テスト方針", remove: true }
  ])
  expect(r2.ok).toBe(true)
  if (r2.ok) {
    expect(r2.text).toBe(
      "# ARCHITECTURE\n\n## システム概要\n\n新しい概要。\n\n## 保護パス\n\n- なし\n"
    )
  }

  const r3 = prepareArchitectureUpdate(lf, [
    { heading: "テスト方針", body: "" }
  ])
  expect(r3.ok).toBe(true)
  if (r3.ok) expect(r3.text.endsWith("## テスト方針\n")).toBe(true)
})

test("A39: 末尾の空白だけの行も除き、混在する文書では末尾の改行コードを保つ", () => {
  const spaces =
    "# ARCHITECTURE\n\n## システム概要\n\n概要。\n\n## テスト方針\n\n- a\n  \n"
  const r1 = prepareArchitectureUpdate(spaces, [
    { heading: "テスト方針", body: "- b" }
  ])
  expect(r1.ok && r1.text.endsWith("- b\n")).toBe(true)

  // CRLF を含むが末尾は LF の文書
  const mixed =
    "# ARCHITECTURE\r\n\r\n## システム概要\r\n\r\n概要。\r\n\r\n## テスト方針\n\n- a\n\n"
  const r2 = prepareArchitectureUpdate(mixed, [
    { heading: "テスト方針", body: "- b" }
  ])
  expect(r2.ok).toBe(true)
  if (r2.ok) {
    expect(r2.text.endsWith("\n")).toBe(true)
    expect(r2.text.endsWith("\r\n")).toBe(false)
    expect(r2.text.endsWith("\n\n")).toBe(false)
  }
})

describe("splitSubsections", () => {
  test("小見出しが無い本文は heading: null の 1 要素になる", () => {
    expect(splitSubsections("a\nb\n")).toEqual([
      { heading: null, line: null, body: "a\nb\n" }
    ])
  })

  test("本文が空(空白行だけ)なら空配列", () => {
    expect(splitSubsections("")).toEqual([])
    expect(splitSubsections("\n\n")).toEqual([])
  })

  test("冒頭の散文は heading: null の要素になり、小見出しの本文は見出し行を含まない", () => {
    expect(splitSubsections("前置き\n\n### A\na1\n### B\nb1\n")).toEqual([
      { heading: null, line: null, body: "前置き\n\n" },
      { heading: "A", line: "### A", body: "a1\n" },
      { heading: "B", line: "### B", body: "b1\n" }
    ])
  })

  test("冒頭が空白行だけなら heading: null の要素を作らない", () => {
    expect(splitSubsections("\n### A\na1\n").map((s) => s.heading)).toEqual([
      "A"
    ])
  })

  test("#### 以下は区切らず直前の ### の本文に含める", () => {
    expect(splitSubsections("### A\n#### A1\nx\n### B\n")).toEqual([
      { heading: "A", line: "### A", body: "#### A1\nx\n" },
      { heading: "B", line: "### B", body: "" }
    ])
  })

  test("フェンス内の ### は区切らない", () => {
    const body = "### A\n```md\n### not\n```\nz\n"
    expect(splitSubsections(body)).toEqual([
      { heading: "A", line: "### A", body: "```md\n### not\n```\nz\n" }
    ])
  })

  test("同名の小見出しは別の要素として並ぶ", () => {
    expect(
      splitSubsections("### A\n1\n### A\n2\n").map((s) => [s.heading, s.body])
    ).toEqual([
      ["A", "1\n"],
      ["A", "2\n"]
    ])
  })
})
