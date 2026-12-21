import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { setupFixture } from "../../__test__/helpers/fixture.js"
import { run } from "../../collect.js"
import {
  buildItems,
  type Collected,
  hookRaws,
  ITEM_MAX,
  type Item,
  PAGE_MAX,
  paginate,
  pickSession,
  renderIndex,
  renderPage,
  rowKey,
  TOTAL_MAX
} from "../collect.js"
import type { HookRow } from "../summarize.js"

const hook = (
  over: Partial<HookRow> & { texts: string[] }
): HookRow & { texts: string[] } => ({
  scope: "main",
  event: "UserPromptSubmit",
  record: "hook_additional_context",
  command: null,
  source: { kind: "plugin", name: "p", attribution: "exact", candidates: [] },
  excerpt: null,
  recorded: 1,
  chars: 0,
  bytes: 0,
  oversized: 0,
  distinctContents: 1,
  sameEveryTime: false,
  ...over
})

const raw = (text: string, label = "x") => ({
  frequency: "毎セッション" as const,
  label,
  text
})

describe("hookRaws", () => {
  it("検査の結果・毎回変わる文・出どころの分からない文を外す", () => {
    const rows = [
      hook({ texts: ["残る本文"] }),
      hook({ record: "hook_blocking_error", texts: ["検査の結果"] }),
      hook({
        command: "node dynamic.mjs",
        recorded: 3,
        distinctContents: 3,
        texts: ["a", "b", "c"]
      }),
      hook({
        source: {
          kind: "unknown",
          name: null,
          attribution: "unknown",
          candidates: []
        },
        texts: ["不明"]
      })
    ]
    expect(hookRaws(rows).map((r) => r.text)).toEqual(["残る本文"])
  })

  it("元のセッションでは1回でも、直近の記録で毎回変わった行は外し、外した数を数える", () => {
    const row = hook({ event: "Stop", texts: ["その時々の結果"] })
    const excluded = { blocking: 0, unknown: 0, dynamic: 0 }
    expect(hookRaws([row], new Set([rowKey(row)]), excluded)).toHaveLength(0)
    expect(excluded.dynamic).toBe(1)
  })

  it("2回だけで本文が違う行と、本文の種類が回数より少ない行は残す", () => {
    const rows = [
      hook({
        command: "node twice.mjs",
        recorded: 2,
        distinctContents: 2,
        texts: ["一", "二"]
      }),
      hook({
        command: "node repeat.mjs",
        recorded: 5,
        distinctContents: 2,
        texts: ["三", "四"]
      })
    ]
    expect(hookRaws(rows)).toHaveLength(4)
  })

  it("頻度をイベントと scope で決める", () => {
    const f = (o: Partial<HookRow>) =>
      hookRaws([hook({ ...o, texts: ["t"] })])[0].frequency
    expect(f({ event: "Stop" })).toBe("毎ターン")
    expect(f({ event: "SessionStart" })).toBe("毎セッション")
    expect(f({ event: "PostToolUse" })).toBe("ツールの実行ごと")
    expect(f({ event: "SessionStart", scope: "subagent" })).toBe(
      "サブエージェント"
    )
  })
})

describe("出どころが ambiguous の行", () => {
  it("本文ごとに分かれた行を合算し、毎回変わるなら外す", () => {
    const amb = (text: string) =>
      hook({
        event: "Stop",
        command: "node x.mjs",
        source: {
          kind: "unknown",
          name: null,
          attribution: "ambiguous",
          candidates: ["a", "b"]
        },
        recorded: 1,
        distinctContents: 1,
        texts: [text]
      })
    const excluded = { blocking: 0, unknown: 0, dynamic: 0 }
    expect(
      hookRaws(
        [amb("一回目"), amb("二回目"), amb("三回目")],
        new Set(),
        excluded
      )
    ).toHaveLength(0)
    expect(excluded.dynamic).toBe(3)
    // 2回だけなら判定できないので残す
    expect(hookRaws([amb("一回目"), amb("二回目")])).toHaveLength(2)
  })
})

describe("pickSession", () => {
  let dir: string
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "raziel-pick-"))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const file = (name: string, mtime: string) => {
    const p = path.join(dir, `${name}.jsonl`)
    writeFileSync(p, "{}\n")
    utimesSync(p, new Date(mtime), new Date(mtime))
    return { dir, sessionFile: p, subagentFiles: [] }
  }

  it("ID を指定すればそのセッション、省けば最後に書き込まれたセッションを選ぶ", () => {
    const old = file("old", "2026-12-01T00:00:00Z")
    const recent = file("recent", "2026-12-03T00:00:00Z")
    expect(pickSession([recent, old], "old")).toBe(old)
    expect(pickSession([old, recent])).toBe(recent)
    expect(pickSession([old, recent], "none")).toBeUndefined()
  })
})

describe("buildItems", () => {
  const long = (c: string, n: number) => c.repeat(n)

  it("行末と末尾の空白だけが違う本文を1件にまとめ、出どころを並べる", () => {
    const { items } = buildItems([
      raw(`${long("あ", 30)}\n`, "A"),
      raw(`${long("あ", 30)}  `, "B")
    ])
    expect(items).toHaveLength(1)
    expect(items[0].labels).toEqual(["A", "B"])
  })

  it("20字未満の本文を外す", () => {
    expect(buildItems([raw("OK")]).items).toHaveLength(0)
    expect(buildItems([raw(long("い", 20))]).items).toHaveLength(1)
  })

  it("頻度の高い順、同じ頻度の中は長い順に ID を振る", () => {
    const { items } = buildItems([
      raw(long("短", 20), "短い"),
      raw(long("長", 40), "長い"),
      { frequency: "毎ターン", label: "毎ターン", text: long("毎", 20) }
    ])
    expect(items.map((i) => [i.id, i.labels[0]])).toEqual([
      ["I1", "毎ターン"],
      ["I2", "長い"],
      ["I3", "短い"]
    ])
  })

  it("件と全体の上限で切り、切ったことを残す", () => {
    const { items, omitted } = buildItems(
      Array.from({ length: 12 }, (_, i) =>
        raw(long(String.fromCharCode(0x4e00 + i), ITEM_MAX + 100), `L${i}`)
      )
    )
    expect(items[0]).toMatchObject({ truncated: true, chars: ITEM_MAX + 100 })
    expect([...items[0].text].length).toBe(ITEM_MAX)
    const total = items.reduce((s, it) => s + [...it.text].length, 0)
    expect(total).toBeLessThanOrEqual(TOTAL_MAX)
    expect(items.length + omitted).toBe(12)
    expect(omitted).toBeGreaterThan(0)
  })
})

describe("ページ", () => {
  const item = (id: string, text: string): Item => ({
    id,
    frequency: "毎セッション",
    labels: ["x"],
    text,
    chars: [...text].length,
    truncated: false
  })

  it("1ページを上限以下にし、件の途中で切らない", () => {
    const items = Array.from({ length: 5 }, (_, i) =>
      item(`I${i + 1}`, "a".repeat(8_000))
    )
    const pages = paginate(items)
    expect(pages.length).toBeGreaterThan(1)
    expect(pages.flat()).toHaveLength(5)
    for (const p of pages) {
      const c: Collected = {
        sessionId: "s",
        subagentFiles: 0,
        items,
        pages,
        omitted: 0,
        at: 1,
        excluded: { blocking: 0, unknown: 0, dynamic: 0, short: 0 }
      }
      expect([...renderPage(c, pages.indexOf(p) + 1)].length).toBeLessThan(
        PAGE_MAX + 200
      )
    }
  })

  it("本文に ~~~~ があれば囲みの記号を長くする", () => {
    const c: Collected = {
      sessionId: "s",
      subagentFiles: 0,
      items: [item("I1", "前\n~~~~~\n後ろの本文がここに続く")],
      pages: [[item("I1", "前\n~~~~~\n後ろの本文がここに続く")]],
      omitted: 0,
      at: 1,
      excluded: { blocking: 0, unknown: 0, dynamic: 0, short: 0 }
    }
    expect(renderPage(c, 1)).toContain("~~~~~~text\n")
  })

  it("入力が無いときは、目次に判定の入力が無いと書く", () => {
    const md = renderIndex({
      sessionId: "s",
      subagentFiles: 0,
      items: [],
      pages: [],
      omitted: 0,
      at: 1,
      excluded: { blocking: 0, unknown: 0, dynamic: 0, short: 0 }
    })
    expect(md).toContain("判定の入力が無い")
    expect(md).not.toContain("--page")
  })
})

describe("run(fixtures)", () => {
  let config: string
  let root: string
  let cleanup = (): void => {}
  beforeAll(() => {
    const fx = setupFixture()
    ;({ config, root, cleanup } = fx)
  })
  afterAll(() => cleanup())

  // fixtures の記録は 2026-12-01 のもの。直近7日の判定がずれないよう、時点を固定する。
  const AT = String(Date.parse("2026-12-04T12:00:00.000Z"))
  const exec = (args: string[]) =>
    run(["--project", root, "--at", AT, ...args], {
      CLAUDE_CONFIG_DIR: config
    })

  it("元のセッションの本文を、出どころごとの取り方と外す規則で集める", async () => {
    const index = await exec(["--session", "sess-a"])
    expect(index).toContain(
      "元のセッション: sess-a(サブエージェントの記録 2件)"
    )
    expect(index).toContain("件数: 8件")
    const pages = await exec(["--session", "sess-a", "--page", "1"])
    for (const text of [
      "DEMO-START context text",
      "plain text injection",
      "デモ注入モード有効 (通常)。短く書く。",
      "デモ注入モード有効 (丁寧)。短く書く。",
      "SHARED-LONG-FRAGMENT が両方にある",
      "OTHER-ONLY marker text",
      "表は使わず、箇条書きで答える。",
      "srv-a のツールは最初に呼ぶ。"
    ])
      expect(pages).toContain(text)
    for (const text of [
      "違反がある", // hook_blocking_error
      "誰も知らない注入文", // 出どころが分からない
      "srv-b の指示", // 取り除かれた MCP サーバー
      "後で取り除かれる指示書", // 取り除かれた指示書
      "SECRET-SENTINEL" // 発言とツールの結果
    ])
      expect(pages).not.toContain(text)
    expect(index).toContain("output style / FixtureStyle")
    expect(index).toContain("MCP サーバーの指示 / srv-a")
  })

  it("目次に、ページを読むときに渡す時点と、外したものの件数を書く", async () => {
    const index = await exec(["--session", "sess-a"])
    expect(index).toContain(`(--at ${AT})`)
    expect(index).toContain("検査の結果を返す hook 1行")
    expect(index).toContain("出どころを割り出せない hook")
  })

  it("時点より後に書かれたレコードは読まない", async () => {
    const before = String(Date.parse("2026-11-30T00:00:00.000Z"))
    const index = await run(
      ["--project", root, "--session", "sess-a", "--at", before],
      { CLAUDE_CONFIG_DIR: config }
    )
    expect(index).toContain("判定の入力が無い")
  })

  it("誤った指定には誤りの文を返す", async () => {
    expect(await exec(["--page", "0"])).toContain("--page は 1 以上の整数")
    expect(await exec(["--at", "x"])).toContain("--at はエポックミリ秒")
    expect(await exec(["--session", "nope"])).toContain(
      "最初のプロンプトでは実行できない"
    )
    expect(await exec(["--session", "sess-a", "--page", "9"])).toContain(
      "ページ 9 は無い"
    )
  })
})
