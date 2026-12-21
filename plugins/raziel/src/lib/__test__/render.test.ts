import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { setupFixture } from "../../__test__/helpers/fixture.js"
import { aggregate } from "../aggregate.js"
import {
  MAX_ROWS,
  type Report,
  renderReport,
  repeatsSameText
} from "../render.js"
import { type HookRow, mcpServerOf } from "../summarize.js"

const NOW = new Date(2026, 11, 4, 12, 0, 0)

// 見出しから次の同じ深さ以上の見出しまでを取り出す。
const section = (md: string, heading: string): string => {
  const start = md.indexOf(`${heading}\n`)
  expect(start).toBeGreaterThanOrEqual(0)
  const level = heading.match(/^#+/)?.[0].length ?? 2
  const rest = md.slice(start + heading.length + 1)
  const next = rest.search(new RegExp(`^#{1,${level}} `, "m"))
  return next < 0 ? rest : rest.slice(0, next)
}

describe("renderReport", () => {
  let md: string
  let report: Report
  let cleanup = (): void => {}
  afterAll(() => cleanup())

  beforeAll(async () => {
    const fx = setupFixture()
    cleanup = fx.cleanup
    const res = await aggregate(
      ["--project", fx.root],
      { CLAUDE_CONFIG_DIR: fx.config },
      NOW
    )
    report = res.output as Report
    md = renderReport(report)
  })

  it("見出しを頻度ごとの順に並べる", () => {
    const headings = md.match(/^##? .+$/gm)
    expect(headings).toEqual([
      "# raziel 利用実績の報告",
      "## 集計の範囲",
      "## 毎セッション読み込まれるもの",
      "## 毎ターン注入されるもの",
      "## ツールの実行ごとに注入されるもの",
      "## サブエージェントで注入されるもの",
      "## 使われた実績",
      "## 無効にする候補"
    ])
  })

  it("集計の範囲に、期間・セッションの数・読み飛ばしの理由を書く", () => {
    const s = section(md, "## 集計の範囲")
    expect(s).toContain("- 期間: 2026-11-05 〜 2026-12-04(Asia/Tokyo、30日)")
    expect(s).toContain("- セッション: 2件(サブエージェントの記録 2件)")
    expect(s).toContain("JSON として読めない行 1件")
    expect(s).toContain("形の合わない hook_success 1件")
    expect(s).toContain("知らない種類 mystery 1件")
  })

  it("hook の行は集計の値をそのまま書き、出どころの確かさを書き分ける", () => {
    const turn = section(md, "## 毎ターン注入されるもの")
    expect(turn).toContain("| demo(推定) | UserPromptSubmit | 3 |")
    expect(turn).toContain("| 候補: demo, other | UserPromptSubmit | 1 |")
    expect(turn).toContain("| 不明 `誰も知らない注入文")
    expect(turn).toContain("| 不明 `command hook 1` | Stop | 1 |")
    expect(section(md, "## ツールの実行ごとに注入されるもの")).toContain(
      "| demo | PostToolUse | 1 | 5 | 5 | 1 |"
    )
    expect(md.match(/出どころが「不明」の行は/g)).toHaveLength(1)
  })

  it("サブエージェントの記録の hook は、サブエージェントのセクションにだけ書く", () => {
    expect(section(md, "## サブエージェントで注入されるもの")).toContain(
      "| demo(推定) | SubagentStart |"
    )
    expect(section(md, "## 毎ターン注入されるもの")).not.toContain(
      "SubagentStart"
    )
  })

  it("使われていないプラグインだけを候補にし、有効にしている設定を示す", () => {
    const s = section(md, "### プラグイン")
    expect(s).toContain("| `idle@mkt` | 1 | 0 | プロジェクト(共有) |")
    expect(s).toContain(
      "| `official-x@claude-plugins-official` | 0 | 8 | ユーザー |"
    )
    // スキルを使った demo と、MCP のツールを使った other は候補にしない
    expect(s).not.toContain("demo@mkt")
    expect(s).not.toContain("other@mkt")
  })

  it("利用者が置いたスキルのうち、一覧に載って起動されなかったものだけを候補にする", () => {
    const s = section(md, "### ユーザーとプロジェクトのスキル")
    expect(s).toContain("| `my-skill` | ユーザー |")
    expect(s).not.toContain("bundled-x")
    expect(s).not.toContain("proj-skill")
  })

  it("一覧に載ったスキルを出どころごとに数え、導入済みでない接頭辞を見分ける", () => {
    const s = section(md, "### スキル")
    expect(s).toContain("| demo | 3 | 2 |")
    expect(s).toContain("| idle | 1 | 1 |")
    expect(s).toContain("| ユーザーのスキル | 1 | 1 |")
    expect(s).toContain("| 同梱か同期のスキル | 1 | 1 |")
  })

  it("不要と断定せず、設定を変えていないと書く", () => {
    const s = section(md, "## 無効にする候補")
    expect(s).toContain("不要と判断したものではない")
    expect(s).toContain("設定は変えていない")
    expect(md).not.toMatch(/不要です|不要である/)
  })

  it("期間が14日未満なら、候補が挙がりやすいと書き添える", async () => {
    const short = renderReport({
      ...report,
      range: {
        ...report.range,
        since: "2026-11-30T15:00:00.000Z",
        until: "2026-12-04T14:59:59.999Z"
      }
    })
    expect(section(short, "## 無効にする候補")).toContain("期間が4日と短い")
    expect(section(md, "## 無効にする候補")).not.toContain("と短い")
  })

  it("セッションが0件なら、集計の範囲と警告だけを出す", () => {
    const empty = renderReport({
      ...report,
      sessions: { count: 0, subagentFiles: 0 },
      warnings: ["このプロジェクトの記録が見つからない"]
    })
    expect(empty.match(/^## .+$/gm)).toEqual(["## 集計の範囲"])
    expect(empty).toContain("- 警告: このプロジェクトの記録が見つからない")
  })

  it("表のセルの縦棒と改行で表を崩さない", () => {
    const md2 = renderReport({
      ...report,
      hooks: [
        {
          ...report.hooks[0],
          scope: "main",
          event: "Stop",
          command: "a | b\nc",
          source: {
            kind: "unknown",
            name: null,
            attribution: "unknown",
            candidates: []
          }
        }
      ]
    })
    expect(md2).toContain("不明 `a \\| b c`")
  })
})

describe("報告の長さと、記録に由来する文字列の扱い", () => {
  let report: Report
  let cleanup = (): void => {}
  afterAll(() => cleanup())
  beforeAll(async () => {
    const fx = setupFixture()
    cleanup = fx.cleanup
    report = (
      await aggregate(
        ["--project", fx.root],
        { CLAUDE_CONFIG_DIR: fx.config },
        NOW
      )
    ).output as Report
  })

  const unknownHook = (over: Partial<HookRow>): HookRow => ({
    ...report.hooks[0],
    scope: "main",
    event: "Stop",
    command: "x",
    excerpt: null,
    source: {
      kind: "unknown",
      name: null,
      attribution: "unknown",
      candidates: []
    },
    ...over
  })

  it(`表は上位 ${MAX_ROWS}行だけを出し、残りの件数を書く`, () => {
    const md = renderReport({
      ...report,
      instructions: Array.from({ length: MAX_ROWS + 5 }, (_, i) => ({
        ...report.instructions[0],
        scope: "main",
        path: `rules/r${i}.md`
      }))
    })
    expect(md).toContain(`rules/r${MAX_ROWS - 1}.md`)
    expect(md).not.toContain(`rules/r${MAX_ROWS}.md`)
    expect(md).toContain("ほか 5件は省いた。")
  })

  it("出どころが不明の hook の command は先頭 80字で切る", () => {
    const md = renderReport({
      ...report,
      hooks: [unknownHook({ command: `echo ${"s".repeat(200)}` })]
    })
    expect(md).toContain(`不明 \`echo ${"s".repeat(75)}…\``)
    expect(md).not.toContain("s".repeat(76))
  })

  it("ツールのイベント以外は「その他のイベント」に分ける", () => {
    const md = renderReport({
      ...report,
      hooks: [
        unknownHook({ event: "Notification" }),
        unknownHook({ event: "PreToolUse" })
      ]
    })
    const tool = section(md, "## ツールの実行ごとに注入されるもの")
    expect(tool).toContain("PreToolUse")
    expect(tool).not.toContain("Notification")
    expect(section(md, "## その他のイベントで注入されるもの")).toContain(
      "Notification"
    )
  })
})

describe("mcpServerOf", () => {
  it.each([
    ["mcp__plugin_context7_context7__query-docs", [], "context7", "context7"],
    ["mcp__plugin_my_tool_srv__x", ["my_tool"], "my_tool", "srv"],
    ["mcp__plugin_my_tool_srv__x", ["my", "my_tool"], "my_tool", "srv"],
    ["mcp__claude_ai_Figma__get", [], null, "claude_ai_Figma"]
  ])("%s → %s / %s", (tool, names, plugin, server) => {
    expect(mcpServerOf(tool, names)).toEqual({ plugin, server })
  })

  it("MCP のツールでなければ null", () => {
    expect(mcpServerOf("Bash")).toBeNull()
  })
})

describe("repeatsSameText", () => {
  const row = (recorded: number, distinctContents: number | null) =>
    ({ recorded, distinctContents }) as HookRow

  it.each([
    [row(1311, 2), true],
    [row(2, 1), true],
    [row(4, 2), true],
    [row(3, 2), false],
    [row(314, 314), false],
    [row(1, 1), false],
    [row(20, null), false]
  ])("%o → %s", (h, expected) => {
    expect(repeatsSameText(h)).toBe(expected)
  })
})
