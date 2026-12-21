import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { aggregate, parseRange } from "../lib/aggregate.js"
import { setupFixture } from "./helpers/fixture.js"

// テストは TZ=Asia/Tokyo で動く(ルートの bunfig.toml の preload)。
const NOW = new Date(2026, 11, 4, 12, 0, 0)

// biome-ignore lint/suspicious/noExplicitAny: CLI が返す JSON を形を問わずに読むため
type Out = Record<string, any>

describe("parseRange", () => {
  it("既定は --until の日を含む直近 30 日で、境界はローカルの日付", () => {
    const r = parseRange({}, NOW)
    expect(new Date(r.since).toISOString()).toBe("2026-11-04T15:00:00.000Z")
    expect(new Date(r.until).toISOString()).toBe("2026-12-04T14:59:59.999Z")
  })

  it("--since と --until は両端の日を含む", () => {
    const r = parseRange({ since: "2026-12-01", until: "2026-12-02" }, NOW)
    expect(new Date(r.since).toISOString()).toBe("2026-11-30T15:00:00.000Z")
    expect(new Date(r.until).toISOString()).toBe("2026-12-02T14:59:59.999Z")
  })

  it.each([
    [{ days: "3", since: "2026-12-01" }],
    [{ days: "0" }],
    [{ since: "2026-12-05", until: "2026-12-04" }],
    [{ since: "2026-02-30" }],
    [{ since: "2026-13-01" }],
    [{ since: "2026-00-10" }],
    [{ days: "1e9" }],
    [{ until: "12/04" }]
  ])("誤った指定を拒む: %o", (v) => {
    expect(() => parseRange(v, NOW)).toThrow()
  })
})

describe("aggregate", () => {
  let out: Out
  let root: string
  let cleanup = (): void => {}

  afterAll(() => cleanup())

  beforeAll(async () => {
    const fx = setupFixture()
    root = fx.root
    cleanup = fx.cleanup
    const res = await aggregate(
      ["--project", root],
      { CLAUDE_CONFIG_DIR: fx.config },
      NOW
    )
    expect(res.code).toBe(0)
    out = res.output as Out
  })

  const hook = (pred: (h: Out) => boolean): Out => {
    const found = out.hooks.filter(pred)
    expect(found).toHaveLength(1)
    return found[0]
  }

  it("ルートと worktree の記録を集め、cwd が外の兄弟のディレクトリは除く", () => {
    expect(out.project.recordDirs).toHaveLength(2)
    expect(out.tokens.some((t: Out) => t.sessionId === "sess-c")).toBe(false)
  })

  it("期間内のレコードを持たないセッションとサブエージェントの記録は数えない", () => {
    expect(out.sessions).toEqual({ count: 2, subagentFiles: 2 })
    expect(out.tokens.some((t: Out) => t.sessionId === "sess-old")).toBe(false)
  })

  it("読み飛ばしを理由ごとに数える", () => {
    expect(out.skipped).toEqual({
      unparseableLines: 1,
      malformedRecords: { hook_success: 1 },
      unknownTypes: { mystery: 1, "attachment:brand_new_thing": 1 }
    })
  })

  it("保持期間と最古の記録を返す。最後の書き込みが期間より前の記録も最古の記録に入れる", () => {
    expect(out.retention).toEqual({
      cleanupPeriodDays: 14,
      oldestRecord: "2026-09-01T00:00:00.000Z",
      rangeStartsBeforeOldest: false
    })
  })

  it("SessionStart の注入は hook_success から数え、本文が含まれる hook_additional_context と二重にしない", () => {
    const start = out.hooks.filter((h: Out) => h.event === "SessionStart")
    expect(start.map((h: Out) => h.record).sort()).toEqual([
      "hook_additional_context",
      "hook_success",
      "hook_success",
      "hook_success"
    ])
    // hook_success に本文の無い hook_additional_context だけが残る
    expect(
      hook(
        (h) =>
          h.event === "SessionStart" && h.record === "hook_additional_context"
      ).excerpt
    ).toBe("ONLY-IN-ADDITIONAL 本文")
    // JSON のスカラーとして読める stdout も、プレーンな注入文として数える
    expect(hook((h) => h.command?.includes("scalar.mjs")).chars).toBe(3)
    const json = hook((h) => h.command?.includes("start.mjs"))
    expect(json).toMatchObject({
      source: { kind: "plugin", name: "demo", attribution: "exact" },
      recorded: 1,
      chars: [..."DEMO-START context text"].length
    })
    // statusMessage が command 欄に入った記録も定義と照合できる
    expect(hook((h) => h.command === "Loading demo...").source.name).toBe(
      "demo"
    )
  })

  it("UserPromptSubmit は本文の固定の区間で出どころを推定し、本文の違いを数える", () => {
    const h = hook(
      (h) => h.event === "UserPromptSubmit" && h.source.name === "demo"
    )
    expect(h).toMatchObject({
      record: "hook_additional_context",
      command: null,
      excerpt: null,
      source: { attribution: "inferred" },
      recorded: 3,
      distinctContents: 2,
      sameEveryTime: false
    })
  })

  it("hookKinds のプラグイン名を使う", () => {
    expect(hook((h) => h.source.name === "official-x").source.attribution).toBe(
      "inferred"
    )
  })

  it("割り出せない注入文だけ先頭 40 字を excerpt に載せる", () => {
    const h = hook(
      (h) =>
        h.event === "UserPromptSubmit" && h.source.attribution === "unknown"
    )
    expect([...h.excerpt].length).toBe(40)
    expect(h.excerpt.startsWith("誰も知らない注入文")).toBe(true)
    expect(out.hooks.filter((h: Out) => h.excerpt !== null)).toHaveLength(3)
  })

  it("長い区間が複数のプラグインに当たったら、短い区間で別のプラグインに決めず ambiguous にする", () => {
    const h = hook(
      (h) =>
        h.event === "UserPromptSubmit" && h.source.attribution === "ambiguous"
    )
    expect(h.source.candidates).toEqual(["demo", "other"])
    expect(h.excerpt.startsWith("SHARED-LONG-FRAGMENT")).toBe(true)
  })

  it("hook_blocking_error を数える", () => {
    expect(hook((h) => h.record === "hook_blocking_error")).toMatchObject({
      event: "PostToolUse",
      source: { name: "demo", attribution: "exact" },
      chars: 5,
      bytes: 15
    })
  })

  it("複数のプラグインが定義するコマンドは本文で候補を絞る", () => {
    const h = hook((h) => h.command?.includes("shared.mjs"))
    expect(h.source).toMatchObject({ name: "other", attribution: "inferred" })
  })

  it("2.1.319 のラベルは unknown にし、内容の同一性を返さない", () => {
    const labeled = out.hooks.filter((h: Out) =>
      /^command hook/.test(h.command ?? "")
    )
    expect(labeled).toHaveLength(2)
    for (const h of labeled)
      expect(h).toMatchObject({
        source: { attribution: "unknown" },
        distinctContents: null,
        sameEveryTime: null
      })
  })

  it("古いバージョンだけが定義する hook は inferred にする。サブエージェントの記録は scope を分ける", () => {
    const h = hook((h) => h.event === "SubagentStart")
    expect(h).toMatchObject({
      scope: "subagent",
      record: "hook_success",
      source: { name: "demo", attribution: "inferred" },
      recorded: 1
    })
  })

  it("期間外の記録と、注入の無い hook_success は数えない", () => {
    expect(
      out.hooks.some((h: Out) => h.command?.includes("old-range.mjs"))
    ).toBe(false)
    expect(
      out.hooks.some((h: Out) => h.command === "echo settings-start")
    ).toBe(false)
  })

  it("スキルの一覧・起動・起動されなかったもの・利用者が置いたスキルを返す", () => {
    expect(out.skills).toEqual({
      listedMax: 5,
      listed: [
        "bundled-x",
        "demo:skill-a",
        "demo:skill-b",
        "demo:skill-c",
        "idle:tool",
        "my-skill"
      ],
      invoked: [
        { scope: "main", name: "demo:skill-a", count: 2 },
        { scope: "main", name: "demo:hidden", count: 1 },
        { scope: "main", name: "proj-skill", count: 1 }
      ],
      neverInvoked: [
        "bundled-x",
        "demo:skill-c",
        "demo:skill-b",
        "idle:tool",
        "my-skill"
      ].sort(),
      origins: { "my-skill": "user", "proj-skill": "project" }
    })
  })

  it("一覧に載らないスキルのスラッシュ起動は、有効なプラグインか利用者のスキルなら数え、組み込みコマンドは数えない", () => {
    const names = out.skills.invoked.map((s: Out) => s.name)
    expect(names).toEqual(expect.arrayContaining(["demo:hidden", "proj-skill"]))
    expect(names).not.toContain("model")
  })

  it("有効なプラグインを、有効にしている settings ファイルと一緒に返す", () => {
    const byKey = Object.fromEntries(out.plugins.map((p: Out) => [p.key, p]))
    expect(Object.keys(byKey).sort()).toEqual([
      "demo@mkt",
      "idle@mkt",
      "official-x@claude-plugins-official",
      "other@mkt"
    ])
    expect(byKey["idle@mkt"]).toMatchObject({ name: "idle", scope: "project" })
    expect(byKey["demo@mkt"]).toMatchObject({ name: "demo", scope: "user" })
  })

  it("MCP のツールの使用を、プラグインとサーバーごとに数える", () => {
    expect(out.mcpTools).toEqual(
      expect.arrayContaining([
        { scope: "main", plugin: "other", server: "srv", count: 1 },
        { scope: "main", plugin: null, server: "claude_ai_X", count: 1 }
      ])
    )
  })

  it("エージェントの一覧に差分を当て、起動を tool_use と Workflow に分けて数える", () => {
    expect(out.agents.listed).toEqual(["Explore", "general-explorer"])
    expect(out.agents.invoked).toEqual(
      expect.arrayContaining([
        { scope: "main", via: "tool_use", type: "general-explorer", count: 1 },
        { scope: "main", via: "workflow", type: "workflow-subagent", count: 1 }
      ])
    )
  })

  it("指示書は worktree のパスをルートからの相対パスにまとめる", () => {
    const claude = out.instructions.find((i: Out) => i.path === "CLAUDE.md")
    expect(claude).toMatchObject({
      scope: "main",
      kind: "Project",
      sessions: 2,
      chars: 4,
      bytes: 4
    })
    const rule = out.instructions.find((i: Out) => i.path.endsWith("scoped.md"))
    expect(rule).toMatchObject({
      scope: "subagent",
      path: ".claude/rules/scoped.md",
      isRule: true,
      chars: [..."scoped rule body"].length
    })
    const user = out.instructions.find((i: Out) => i.kind === "User")
    expect(user).toMatchObject({ chars: 2, bytes: 6 })
  })

  it("トークンは message.id で重複を除き、synthetic を除き、主要・サブエージェント・advisor に分ける", () => {
    const a = out.tokens.find((t: Out) => t.sessionId === "sess-a")
    expect(a.main).toEqual({
      input: 11,
      output: 7,
      cacheCreation: 100,
      cacheRead: 50
    })
    expect(a.subagent).toEqual({
      input: 3,
      output: 5,
      cacheCreation: 0,
      cacheRead: 0
    })
    expect(a.advisor).toEqual({
      input: 7,
      output: 3,
      cacheCreation: 0,
      cacheRead: 0
    })
  })

  it("発言・ツールの結果・委譲の依頼文・スキルの説明を出力に含めない", () => {
    const json = JSON.stringify(out)
    expect(json).not.toContain("SECRET-SENTINEL")
    expect(json).not.toContain("command-message")
  })
})

describe("CLI", () => {
  const tsx = createRequire(import.meta.url).resolve("tsx/cli")
  const entry = fileURLToPath(new URL("../aggregate.ts", import.meta.url))

  it("引数の誤りは JSON を返し、終了コード 1 で終わる", () => {
    let stdout = ""
    let status = 0
    try {
      execFileSync(process.execPath, [tsx, entry, "--days", "x"], {
        encoding: "utf8"
      })
    } catch (e) {
      const err = e as { stdout: string; status: number }
      stdout = err.stdout
      status = err.status
    }
    expect(status).toBe(1)
    expect(JSON.parse(stdout)).toMatchObject({
      ok: false,
      error: "invalid-args"
    })
  })

  it("報告の入口は、引数の誤りでも終了コード 0 で誤りの文を返す", () => {
    // コマンドの !`…` は 0 以外の終了コードで呼び出し全体を中断する
    const report = fileURLToPath(new URL("../report.ts", import.meta.url))
    const stdout = execFileSync(
      process.execPath,
      [tsx, report, "--days", "x"],
      { encoding: "utf8" }
    )
    expect(stdout).toBe(
      "集計できなかった: --days は 1 以上の整数で指定する: x\n"
    )
  })

  it("集計の入口と報告の入口は、それぞれ自分の出力だけを返す", () => {
    const fx = setupFixture()
    try {
      const env = { ...process.env, CLAUDE_CONFIG_DIR: fx.config }
      const report = fileURLToPath(new URL("../report.ts", import.meta.url))
      const out = execFileSync(
        process.execPath,
        [tsx, report, "--project", fx.root],
        { encoding: "utf8", env }
      )
      expect(out.startsWith("# raziel 利用実績の報告")).toBe(true)
    } finally {
      fx.cleanup()
    }
  })
})
