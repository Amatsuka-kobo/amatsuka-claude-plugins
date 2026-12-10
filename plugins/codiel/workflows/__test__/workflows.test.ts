import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"

const DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const NAMES = ["implement-subs", "review-fix-subs"]

interface Call {
  prompt: string
  opts: Record<string, unknown>
}
type Reply = (call: Call) => unknown

// スクリプトを、meta と本文に分ける。meta は、先頭の `export const meta = {...}` である
function load(name: string): { meta: Record<string, unknown>; body: string } {
  const src = fs.readFileSync(path.join(DIR, `${name}.js`), "utf8")
  const head = "export const meta = "
  expect(src.startsWith(head)).toBe(true)
  let depth = 0
  let end = -1
  for (let i = head.length; i < src.length; i++) {
    if (src[i] === "{") depth++
    else if (src[i] === "}" && --depth === 0) {
      end = i + 1
      break
    }
  }
  const literal = src.slice(head.length, end)
  return {
    meta: new Function(`return (${literal})`)(),
    body: src.slice(end)
  }
}

// 本文を、Workflow ツールと同じく非同期関数として組み立てて実行する
async function runScript(
  name: string,
  args: unknown,
  reply: Reply
): Promise<{ result: unknown; calls: Call[] }> {
  const calls: Call[] = []
  const agent = async (prompt: string, opts: Record<string, unknown> = {}) => {
    const call = { prompt, opts }
    calls.push(call)
    return reply(call)
  }
  // 失敗した処理は null になる(Workflow ツールの parallel と同じ)
  const parallel = (thunks: (() => Promise<unknown>)[]) =>
    Promise.all(thunks.map((t) => t().catch(() => null)))
  const AsyncFunction = (async () => {}).constructor as new (
    ...params: string[]
  ) => (...values: unknown[]) => Promise<unknown>
  const fn = new AsyncFunction(
    "agent",
    "parallel",
    "phase",
    "log",
    "args",
    load(name).body
  )
  const result = await fn(
    agent,
    parallel,
    () => {},
    () => {},
    args
  )
  return { result, calls }
}

function sub(slug: string, over: Record<string, unknown> = {}) {
  return {
    slug,
    k: 1,
    scale: "standard",
    intent: `/main/docs/intents/${slug}.md`,
    worktree: `/main/.codiel/worktrees/demo/${slug}`,
    branch: `codiel/demo--${slug}-try-1`,
    raguelRunId: `demo-try-1-s1`,
    ...over
  }
}

function argsOf(subs: unknown[], over: Record<string, unknown> = {}) {
  return {
    pluginRoot: "/plugin",
    mainRoot: "/main",
    contract: "/plugin/skills/orchestrating-runs/references/sub-contract.md",
    parent: {
      slug: "demo",
      try: 1,
      branch: "codiel/demo",
      integration: "github"
    },
    subs,
    ...over
  }
}

const done = (findings: unknown[] = []) => ({ result: "done", findings })
const high = { severity: "high", title: "t", body: "b" }

test.each(
  NAMES
)("%s は、構文として読め、meta.name がファイル名と同じである", (name) => {
  const { meta, body } = load(name)
  expect(meta.name).toBe(name)
  expect(typeof meta.description).toBe("string")
  const AsyncFunction = (async () => {}).constructor as new (
    ...params: string[]
  ) => unknown
  expect(
    () => new AsyncFunction("agent", "parallel", "phase", "log", "args", body)
  ).not.toThrow()
})

test.each(
  NAMES
)("%s は、Workflow のスクリプトで使えない機能を使わない", (name) => {
  const { body } = load(name)
  for (const banned of [
    /Date\.now/,
    /Math\.random/,
    /new Date\(\)/,
    /\brequire\(/,
    /\bimport\b/,
    /isolation/
  ])
    expect(body.replace(/\/\/.*$/gm, ""), String(banned)).not.toMatch(banned)
})

test("implement-subs は、サブごとに1体を起動し、契約のパスと値で依頼文を組み立てる", async () => {
  const { result, calls } = await runScript(
    "implement-subs",
    argsOf([
      sub("sub-a", { resumeFrom: "implement", ruling: "A 案で進める" }),
      sub("sub-b")
    ]),
    () => ({ slug: "x", role: "sub", result: "pr-created", pr: "url" })
  )
  expect(calls).toHaveLength(2)
  expect(calls[0].prompt).toContain("sub-contract.md")
  expect(calls[0].prompt).toContain("サブの担当")
  expect(calls[0].prompt).toContain("/main/.codiel/worktrees/demo/sub-a")
  expect(calls[0].prompt).toContain("止まったフェーズ: implement")
  expect(calls[0].prompt).toContain("A 案で進める")
  expect(calls[1].prompt).not.toContain("止まったフェーズ")
  expect(calls[0].opts.schema).toBeDefined()
  // 戻り値の slug と role は、スクリプトが決める
  expect(result).toEqual([
    { slug: "sub-a", role: "sub", result: "pr-created", pr: "url" },
    { slug: "sub-b", role: "sub", result: "pr-created", pr: "url" }
  ])
})

test("委譲の指定は役割ごとに丸ごと置き換え、値の無い項目を agent() に渡さない", async () => {
  const { calls } = await runScript(
    "implement-subs",
    argsOf(
      [
        sub("sub-a"),
        sub("sub-b", { delegation: { sub: { model: "opus" } } }),
        sub("sub-c", { delegation: { review: { model: "haiku" } } })
      ],
      {
        delegation: {
          sub: { agentType: "lead-implementer", effort: "", preamble: "前置き" }
        }
      }
    ),
    () => ({ slug: "x", role: "sub", result: "pr-created" })
  )
  // 全体の指定。値の無い effort は渡さず、preamble は依頼文の頭に付く
  expect(calls[0].opts.agentType).toBe("lead-implementer")
  expect("effort" in calls[0].opts).toBe(false)
  expect("model" in calls[0].opts).toBe(false)
  expect("preamble" in calls[0].opts).toBe(false)
  expect("isolation" in calls[0].opts).toBe(false)
  expect(calls[0].prompt.startsWith("前置き\n\n")).toBe(true)
  // サブの指定は、全体の指定の項目を混ぜない
  expect(calls[1].opts.model).toBe("opus")
  expect("agentType" in calls[1].opts).toBe(false)
  expect(calls[1].prompt.startsWith("前置き")).toBe(false)
  // ほかの役割の指定は、この役割に当てない
  expect(calls[2].opts.agentType).toBe("lead-implementer")
  expect("model" in calls[2].opts).toBe(false)
})

test("implement-subs は、結果を返さなかった担当を failed で返す", async () => {
  const { result } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a"), sub("sub-b")]),
    ({ prompt }) =>
      prompt.includes("「sub-a」")
        ? null
        : {
            slug: "sub-b",
            role: "sub",
            result: "awaiting-human",
            phase: "design"
          }
  )
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "sub",
      result: "failed",
      reason: expect.any(String)
    },
    { slug: "sub-b", role: "sub", result: "awaiting-human", phase: "design" }
  ])
})

test("review-fix-subs は、修正の担当が fixed → closed と返すと、2ラウンドで pr-created と round 3 を返す", async () => {
  const fixes = [
    { result: "fixed", nextPerspectives: ["/p/next.md"] },
    { result: "closed" }
  ]
  const { result, calls } = await runScript(
    "review-fix-subs",
    argsOf([sub("sub-a", { round: 1, perspectives: ["/p/a.md", "/p/b.md"] })]),
    ({ prompt }) =>
      prompt.includes("修正の担当") ? fixes.shift() : done([high])
  )
  expect(result).toEqual([
    { slug: "sub-a", role: "fix", result: "pr-created", round: 3 }
  ])
  const reviews = calls.filter((c) => c.prompt.includes("観点のレビュアー"))
  // ラウンド 1 は渡された 2 観点、ラウンド 2 は修正の担当が返した 1 観点
  expect(reviews.map((c) => /観点ファイル: (\S+)/.exec(c.prompt)?.[1])).toEqual(
    ["/p/a.md", "/p/b.md", "/p/next.md"]
  )
  const fixCalls = calls.filter((c) => c.prompt.includes("修正の担当"))
  expect(fixCalls).toHaveLength(2)
  expect(fixCalls[0].prompt).toContain("ラウンド: 1")
  expect(fixCalls[0].prompt).toContain("high の件数: 2")
  expect(fixCalls[0].prompt).toContain("critical の件数: 0")
  expect(fixCalls[0].prompt).toContain("[high] t")
})

test("review-fix-subs は、レビュアーが1体でも done 以外を返したサブで、修正の担当を起動しない", async () => {
  for (const bad of [
    { result: "declined", reason: "断った", findings: [] },
    { result: "undecided", reason: "決められない", findings: [] },
    null
  ]) {
    const { result, calls } = await runScript(
      "review-fix-subs",
      argsOf([
        sub("sub-a", { round: 2, perspectives: ["/p/a.md", "/p/b.md"] })
      ]),
      ({ prompt }) => (prompt.includes("/p/b.md") ? bad : done([high]))
    )
    expect(calls.some((c) => c.prompt.includes("修正の担当"))).toBe(false)
    expect(result).toEqual([
      {
        slug: "sub-a",
        role: "review",
        result: bad ? bad.result : "failed",
        reason: expect.any(String),
        // 同じラウンドをやり直す
        round: 2,
        // 返った所見は、戻り値に入れる
        findings: expect.stringContaining("[high] t")
      }
    ])
  }
})

test("review-fix-subs は、4以上の偶数のラウンドだけを、行き詰まりの打開として起動する", async () => {
  let n = 0
  const { calls } = await runScript(
    "review-fix-subs",
    argsOf([sub("sub-a", { round: 3, perspectives: ["/p/a.md"] })]),
    ({ prompt }) => {
      if (!prompt.includes("修正の担当")) return done([high])
      n++
      return n < 4
        ? { result: "fixed", nextPerspectives: ["/p/a.md"] }
        : { result: "closed" }
    }
  )
  const byRound = Object.fromEntries(
    calls
      .filter((c) => c.prompt.includes("修正の担当"))
      .map((c) => [
        /ラウンド: (\d+)/.exec(c.prompt)?.[1],
        c.prompt.includes("行き詰まりの打開")
      ])
  )
  expect(byRound).toEqual({ "3": false, "4": true, "5": false, "6": true })
})

test("review-fix-subs は、修正の担当のほかの結果を、そのラウンドの番号と合わせて返す", async () => {
  const ask = { kind: "confirm", question: "q", materials: "m" }
  const { result } = await runScript(
    "review-fix-subs",
    argsOf([
      sub("sub-a", { round: 2, perspectives: ["/p/a.md"] }),
      sub("sub-b", { perspectives: ["/p/a.md"] }),
      sub("sub-c", { perspectives: ["/p/a.md"] }),
      sub("sub-d", { perspectives: [] })
    ]),
    ({ prompt }) => {
      if (!prompt.includes("修正の担当")) return done()
      if (prompt.includes("「sub-a」")) return { result: "awaiting-human", ask }
      if (prompt.includes("「sub-b」")) return null
      return { result: "fixed" }
    }
  )
  expect(result).toEqual([
    { slug: "sub-a", role: "fix", result: "awaiting-human", round: 2, ask },
    {
      slug: "sub-b",
      role: "fix",
      result: "failed",
      reason: expect.any(String),
      round: 1
    },
    // 次のラウンドの観点を返さない fixed は、続けられない
    {
      slug: "sub-c",
      role: "fix",
      result: "failed",
      reason: expect.any(String),
      round: 2
    },
    // 観点が無いサブは、レビューを始められない
    {
      slug: "sub-d",
      role: "review",
      result: "failed",
      reason: expect.any(String),
      round: 1,
      findings: ""
    }
  ])
})

test("review-fix-subs は、あるサブが止まっても、ほかのサブを進める", async () => {
  const { result } = await runScript(
    "review-fix-subs",
    argsOf([
      sub("sub-a", { perspectives: ["/p/a.md"] }),
      sub("sub-b", { perspectives: ["/p/a.md"] })
    ]),
    ({ prompt }) => {
      if (prompt.includes("「sub-a」") && !prompt.includes("修正の担当"))
        return null
      return prompt.includes("修正の担当") ? { result: "closed" } : done()
    }
  )
  expect((result as { result: string }[]).map((r) => r.result)).toEqual([
    "failed",
    "pr-created"
  ])
})
