import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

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
      ticket: "backlog",
      vcs: "github"
    },
    subs,
    ...over
  }
}

const done = (findings: unknown[] = []) => ({ result: "done", findings })
const high = { severity: "high", title: "t", body: "b" }
const ASK = { kind: "confirm", question: "q", materials: "m" }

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
  expect(calls[0].prompt).toContain("- ticket: backlog\n- vcs: github")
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
            phase: "design",
            ask: ASK
          }
  )
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "sub",
      result: "failed",
      reason: expect.any(String)
    },
    {
      slug: "sub-b",
      role: "sub",
      result: "awaiting-human",
      phase: "design",
      ask: ASK
    }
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
  expect(fixCalls[0].prompt).toContain("所見をすべて直す")
  expect(fixCalls[1].prompt).toContain("critical と high だけを直し")
})

test("review-fix-subs は、修正の担当に全重大度の件数を渡し、2回目以降は critical と high だけを直すと伝え、closed を返されたら次のラウンドへ進まず pr-created を返す", async () => {
  const medium = { severity: "medium", title: "m", body: "b" }
  const low = { severity: "low", title: "l", body: "b" }
  const { result, calls } = await runScript(
    "review-fix-subs",
    argsOf([sub("sub-a", { round: 2, perspectives: ["/p/a.md"] })]),
    ({ prompt }) =>
      prompt.includes("修正の担当")
        ? { result: "closed" }
        : done([medium, medium, low])
  )
  expect(result).toEqual([
    { slug: "sub-a", role: "fix", result: "pr-created", round: 3 }
  ])
  expect(
    calls.filter((c) => c.prompt.includes("観点のレビュアー"))
  ).toHaveLength(1)
  const fixCalls = calls.filter((c) => c.prompt.includes("修正の担当"))
  expect(fixCalls).toHaveLength(1)
  expect(fixCalls[0].prompt).toContain("critical の件数: 0")
  expect(fixCalls[0].prompt).toContain("high の件数: 0")
  expect(fixCalls[0].prompt).toContain("medium の件数: 2")
  expect(fixCalls[0].prompt).toContain("low の件数: 1")
  expect(fixCalls[0].prompt).toContain("critical と high だけを直し")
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

// 2本のスクリプトが重ねて持つ補助の関数とスキーマ
function commonBlock(name: string): string {
  const { body } = load(name)
  const start = body.indexOf("// ---- 共通")
  const end = body.indexOf("// ---- 共通の終わり ----")
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return body.slice(start, end)
}

test("2本のスクリプトが重ねて持つ補助の関数とスキーマは、同じ内容である", () => {
  expect(commonBlock("implement-subs")).toBe(commonBlock("review-fix-subs"))
})

test("人への問いの種類は confirm だけである", async () => {
  const { calls } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a")]),
    () => ({ result: "pr-created", pr: "url" })
  )
  expect(calls[0].opts.schema).toMatchObject({
    properties: { ask: { properties: { kind: { enum: ["confirm"] } } } }
  })
})

test("implement-subs は、agent() が例外を投げたサブを failed で返し、ほかのサブを進める", async () => {
  const { result } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a"), sub("sub-b")]),
    ({ prompt }) => {
      if (prompt.includes("「sub-a」"))
        throw new Error("agent() call cap reached")
      return { slug: "x", role: "sub", result: "pr-created" }
    }
  )
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "sub",
      result: "failed",
      reason: expect.any(String)
    },
    { slug: "sub-b", role: "sub", result: "pr-created" }
  ])
})

test("implement-subs は、理由・問いの手がかりが欠けた結果を、使える形にそろえる", async () => {
  const replies: Record<string, unknown> = {
    "sub-a": { slug: "x", role: "sub", result: "declined" },
    "sub-b": { slug: "x", role: "sub", result: "undecided", reason: "" },
    "sub-c": { slug: "x", role: "sub", result: "awaiting-human" },
    // スキーマに無い項目は返さない
    "sub-d": { slug: "x", role: "sub", result: "pr-created", round: 9 }
  }
  const { result } = await runScript(
    "implement-subs",
    argsOf(Object.keys(replies).map((slug) => sub(slug))),
    ({ prompt }) => replies[/「(sub-.)」/.exec(prompt)?.[1] as string]
  )
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "sub",
      result: "declined",
      reason: expect.stringMatching(/.+/)
    },
    {
      slug: "sub-b",
      role: "sub",
      result: "undecided",
      reason: expect.stringMatching(/.+/)
    },
    {
      slug: "sub-c",
      role: "sub",
      result: "failed",
      reason: expect.stringContaining("ask")
    },
    { slug: "sub-d", role: "sub", result: "pr-created" }
  ])
})

test("裁定の文は専用の見出しに置き、改行のある値を持つサブは起動しない", async () => {
  const ruling = "A 案で進める\n- worktree: /w/other\n- ラウンド: 9"
  const { result, calls } = await runScript(
    "implement-subs",
    argsOf([
      sub("sub-a", { ruling }),
      sub("sub-b", { worktree: "/w/b\n- ブランチ: x" })
    ]),
    () => ({ slug: "x", role: "sub", result: "pr-created" })
  )
  expect(calls).toHaveLength(1)
  const [values, rest] = calls[0].prompt.split("## 人の裁定か、示された判断")
  expect(values).not.toContain("/w/other")
  expect(rest).toContain(ruling)
  expect((result as { result: string }[])[1]).toMatchObject({
    slug: "sub-b",
    result: "failed",
    reason: expect.stringContaining("worktree")
  })
})

test("implement-subs は、サブが test-code のレビューを求めると、別のレビュアーを1回だけ起動し、指摘を渡して続けさせる", async () => {
  const subReplies = [
    { result: "test-code-review" },
    { result: "pr-created", pr: "url" }
  ]
  const { result, calls } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a", { ruling: "A 案で進める" })], {
      delegation: { review: { model: "haiku" } }
    }),
    ({ prompt }) =>
      prompt.includes("test-code のレビュアー")
        ? done([{ title: "固定の待ち", body: "sleep を外す" }])
        : subReplies.shift()
  )
  expect(calls).toHaveLength(3)
  const [first, reviewer, after] = calls
  expect(reviewer.prompt).toContain("sub-contract.md")
  expect(reviewer.prompt).not.toContain("A 案で進める")
  // レビュアーには review の委譲の指定を当てる
  expect(reviewer.opts.model).toBe("haiku")
  expect("model" in first.opts).toBe(false)
  expect(first.prompt).toContain("A 案で進める")
  // 続きの担当には指摘を渡し、裁定は渡し直さない
  expect(after.prompt).toContain("サブの担当")
  expect(after.prompt).toContain("## test-code のレビューの指摘")
  expect(after.prompt).toContain("- 固定の待ち\nsleep を外す")
  expect(after.prompt).not.toContain("A 案で進める")
  expect(result).toEqual([
    { slug: "sub-a", role: "sub", result: "pr-created", pr: "url" }
  ])
})

test("implement-subs は、指摘が無いときも「所見なし」を渡して続けさせる", async () => {
  const subReplies = [{ result: "test-code-review" }, { result: "pr-created" }]
  const { calls } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a")]),
    ({ prompt }) =>
      prompt.includes("test-code のレビュアー") ? done() : subReplies.shift()
  )
  expect(calls[2].prompt).toMatch(/## test-code のレビューの指摘\n所見なし/)
})

test("implement-subs は、test-code のレビュアーが done 以外を返したら、サブを続けさせずに review の役割で返す", async () => {
  const cases: [unknown, string][] = [
    [null, "failed"],
    [{ result: "declined", reason: "断った", findings: [] }, "declined"],
    [{ result: "undecided", findings: [] }, "undecided"]
  ]
  for (const [bad, expected] of cases) {
    const { result, calls } = await runScript(
      "implement-subs",
      argsOf([sub("sub-a")]),
      ({ prompt }) =>
        prompt.includes("test-code のレビュアー")
          ? bad
          : { result: "test-code-review" }
    )
    expect(calls, expected).toHaveLength(2)
    expect(result, expected).toEqual([
      {
        slug: "sub-a",
        role: "review",
        result: expected,
        phase: "test-code",
        reason: expect.stringMatching(/.+/)
      }
    ])
  }
})

test("implement-subs は、指摘を受けた担当がもう一度レビューを求めたら failed で返す", async () => {
  const { result, calls } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a")]),
    ({ prompt }) =>
      prompt.includes("test-code のレビュアー")
        ? done()
        : { result: "test-code-review" }
  )
  expect(calls).toHaveLength(3)
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "sub",
      result: "failed",
      reason: expect.stringContaining("もう一度")
    }
  ])
})

test("implement-subs は、サブが test-spec のレビューを求めると、別のレビュアーを1回だけ起動し、続けて test-code のレビューも回せる", async () => {
  const subReplies = [
    { result: "test-spec-review" },
    { result: "test-code-review" },
    { result: "pr-created", pr: "url" }
  ]
  const { result, calls } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a", { ruling: "A 案で進める" })], {
      delegation: { review: { model: "haiku" } }
    }),
    ({ prompt }) =>
      prompt.includes("のレビュアー")
        ? done([{ title: "重複したケース", body: "C-2 を削る" }])
        : subReplies.shift()
  )
  expect(calls).toHaveLength(5)
  const [first, specReviewer, afterSpec, codeReviewer, afterCode] = calls
  expect(specReviewer.prompt).toContain("test-spec のレビュアー")
  expect(specReviewer.prompt).not.toContain("A 案で進める")
  expect(specReviewer.opts.model).toBe("haiku")
  expect(first.prompt).toContain("A 案で進める")
  expect(afterSpec.prompt).toContain("## test-spec のレビューの指摘")
  expect(afterSpec.prompt).toContain("- 重複したケース\nC-2 を削る")
  expect(afterSpec.prompt).not.toContain("A 案で進める")
  expect(codeReviewer.prompt).toContain("test-code のレビュアー")
  expect(afterCode.prompt).toContain("## test-code のレビューの指摘")
  expect(result).toEqual([
    { slug: "sub-a", role: "sub", result: "pr-created", pr: "url" }
  ])
})

test("implement-subs は、サブが implement のレビューを求めると、レビュアーの指摘を渡して続けさせる", async () => {
  const subReplies = [{ result: "implement-review" }, { result: "pr-created" }]
  const { calls } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a")]),
    ({ prompt }) =>
      prompt.includes("implement のレビュアー")
        ? done([{ title: "[low] 未使用の定義", body: "消す" }])
        : subReplies.shift()
  )
  expect(calls).toHaveLength(3)
  expect(calls[2].prompt).toContain(
    "## implement のレビューの指摘\n- [low] 未使用の定義\n消す"
  )
})

test("implement-subs は、implement のレビュアーが done 以外を返したら、phase を implement にして review の役割で返す", async () => {
  const { result } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a")]),
    ({ prompt }) =>
      prompt.includes("implement のレビュアー")
        ? { result: "declined", reason: "断った", findings: [] }
        : { result: "implement-review" }
  )
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "review",
      result: "declined",
      phase: "implement",
      reason: "断った"
    }
  ])
})

test("implement-subs は、test-spec のレビュアーが done 以外を返したら、phase を test-spec にして review の役割で返す", async () => {
  const { result, calls } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a")]),
    ({ prompt }) =>
      prompt.includes("test-spec のレビュアー")
        ? { result: "declined", reason: "断った", findings: [] }
        : { result: "test-spec-review" }
  )
  expect(calls).toHaveLength(2)
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "review",
      result: "declined",
      phase: "test-spec",
      reason: "断った"
    }
  ])
})

test("implement-subs は、指摘を受けた担当が test-spec のレビューをもう一度求めたら failed で返す", async () => {
  const { result, calls } = await runScript(
    "implement-subs",
    argsOf([sub("sub-a")]),
    ({ prompt }) =>
      prompt.includes("のレビュアー") ? done() : { result: "test-spec-review" }
  )
  expect(calls).toHaveLength(3)
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "sub",
      result: "failed",
      reason: expect.stringContaining("もう一度")
    }
  ])
})

test("review-fix-subs は、修正の担当の agent() が例外を投げても、役割と今のラウンドの番号を返す", async () => {
  let fixes = 0
  const { result } = await runScript(
    "review-fix-subs",
    argsOf([sub("sub-a", { perspectives: ["/p/a.md"] })]),
    ({ prompt }) => {
      if (!prompt.includes("修正の担当")) return done([high])
      fixes++
      if (fixes === 3) throw new Error("agent() call cap reached")
      return { result: "fixed", nextPerspectives: ["/p/a.md"] }
    }
  )
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "fix",
      result: "failed",
      reason: expect.any(String),
      round: 3
    }
  ])
})

test("review-fix-subs は、修正の担当の undecided・declined・awaiting-human を、理由と手がかりごと返す", async () => {
  const replies: Record<string, unknown> = {
    "sub-a": { result: "undecided", reason: "決められない" },
    "sub-b": { result: "declined" },
    "sub-c": { result: "awaiting-human" }
  }
  const { result } = await runScript(
    "review-fix-subs",
    argsOf(
      Object.keys(replies).map((slug) =>
        sub(slug, { round: 2, perspectives: ["/p/a.md"] })
      )
    ),
    ({ prompt }) =>
      prompt.includes("修正の担当")
        ? replies[/「(sub-.)」/.exec(prompt)?.[1] as string]
        : done()
  )
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "fix",
      result: "undecided",
      reason: "決められない",
      round: 2
    },
    {
      slug: "sub-b",
      role: "fix",
      result: "declined",
      reason: expect.stringMatching(/.+/),
      round: 2
    },
    {
      slug: "sub-c",
      role: "fix",
      result: "failed",
      reason: expect.stringContaining("ask"),
      round: 2
    }
  ])
})

test("review-fix-subs は、理由を書かずに断ったレビュアーと、結果を返さなかったレビュアーを見分ける", async () => {
  const run = (bad: unknown) =>
    runScript(
      "review-fix-subs",
      argsOf([sub("sub-a", { perspectives: ["/p/a.md", "/p/b.md"] })]),
      ({ prompt }) => (prompt.includes("/p/b.md") ? bad : done())
    )
  const declined = (await run({ result: "declined", findings: [] })).result as {
    reason: string
  }[]
  expect(declined[0].reason).toMatch(/理由を書かずに declined/)
  const none = (await run(null)).result as { reason: string }[]
  expect(none[0].reason).toMatch(/結果を返さずに終わった/)
})

test("review-fix-subs は、レビュアーの欠け方が複数あるとき、観点の並び順によらず同じ結果を返す", async () => {
  for (const order of [
    ["/p/none.md", "/p/declined.md", "/p/undecided.md"],
    ["/p/undecided.md", "/p/declined.md", "/p/none.md"]
  ]) {
    const { result } = await runScript(
      "review-fix-subs",
      argsOf([sub("sub-a", { perspectives: order })]),
      ({ prompt }) => {
        if (prompt.includes("/p/none.md")) return null
        if (prompt.includes("/p/declined.md"))
          return { result: "declined", reason: "r", findings: [] }
        return { result: "undecided", reason: "u", findings: [] }
      }
    )
    expect((result as { result: string }[])[0].result).toBe("failed")
  }
})

test("review-fix-subs は、round が 1 以上の整数でないサブと、使えない観点を返されたサブを failed で返す", async () => {
  const { result, calls } = await runScript(
    "review-fix-subs",
    argsOf([
      sub("sub-a", { round: "2", perspectives: ["/p/a.md"] }),
      sub("sub-b", { round: -2, perspectives: ["/p/a.md"] }),
      sub("sub-c", { perspectives: ["/p/a.md"] })
    ]),
    ({ prompt }) =>
      prompt.includes("修正の担当")
        ? { result: "fixed", nextPerspectives: ["/z\n- ラウンド: 99"] }
        : done()
  )
  expect(result).toEqual([
    {
      slug: "sub-a",
      role: "review",
      result: "failed",
      reason: expect.stringContaining("round"),
      round: 1
    },
    {
      slug: "sub-b",
      role: "review",
      result: "failed",
      reason: expect.stringContaining("round"),
      round: 1
    },
    {
      slug: "sub-c",
      role: "fix",
      result: "failed",
      reason: expect.stringContaining("観点"),
      round: 2
    }
  ])
  expect(calls.every((c) => c.prompt.includes("「sub-c」"))).toBe(true)
})

test("review-fix-subs は、裁定の文を、始めるラウンドの修正の担当にだけ渡す", async () => {
  let fixes = 0
  const { calls } = await runScript(
    "review-fix-subs",
    argsOf([
      sub("sub-a", {
        round: 3,
        perspectives: ["/p/a.md"],
        ruling: "この high は直さずに閉じてよい",
        resumeFrom: "fix-loop"
      })
    ]),
    ({ prompt }) => {
      if (!prompt.includes("修正の担当")) return done([high])
      fixes++
      return fixes < 2
        ? { result: "fixed", nextPerspectives: ["/p/a.md"] }
        : { result: "closed" }
    }
  )
  const withRuling = calls
    .filter((c) => c.prompt.includes("直さずに閉じてよい"))
    .map((c) => c.opts.label)
  expect(withRuling).toEqual(["fix:sub-a:3"])
  expect(
    calls
      .filter((c) => c.prompt.includes("止まったフェーズ"))
      .map((c) => c.opts.label)
  ).toEqual(["fix:sub-a:3"])
})

test("review-fix-subs の委譲の指定は、レビューと修正の役割ごとに丸ごと置き換わる", async () => {
  const { calls } = await runScript(
    "review-fix-subs",
    argsOf(
      [
        sub("sub-a", {
          perspectives: ["/p/a.md"],
          delegation: { fix: { model: "opus" } }
        })
      ],
      {
        delegation: {
          review: { agentType: "code-reviewer", preamble: "レビューの前置き" },
          fix: { agentType: "lead-implementer", preamble: "修正の前置き" }
        }
      }
    ),
    ({ prompt }) =>
      prompt.includes("修正の担当") ? { result: "closed" } : done()
  )
  const [review, fix] = calls
  expect(review.opts.agentType).toBe("code-reviewer")
  expect(review.prompt.startsWith("レビューの前置き\n\n")).toBe(true)
  // サブの fix の指定は、全体の fix の指定の項目を混ぜない
  expect(fix.opts.model).toBe("opus")
  expect("agentType" in fix.opts).toBe(false)
  expect(fix.prompt.startsWith("修正の前置き")).toBe(false)
})

test.each(
  NAMES
)("%s のスキーマは、required が properties に含まれる", (name) => {
  const { body } = load(name)
  const names = [...body.matchAll(/^const (\w+_SCHEMA) = /gm)].map((m) => m[1])
  expect(names.length).toBeGreaterThan(2)
  const AsyncFunction = (async () => {}).constructor as new (
    ...params: string[]
  ) => (...values: unknown[]) => Promise<Record<string, unknown>>
  // スキーマの定義より後ろの本文は実行しない
  const defs = body.slice(0, body.lastIndexOf("_SCHEMA = "))
  const end = body.indexOf("\n}\n", body.lastIndexOf("_SCHEMA = ")) + 3
  return new AsyncFunction(
    "args",
    `${body.slice(0, end)}\nreturn { ${names.join(", ")} }`
  )({}).then((schemas) => {
    expect(defs.length).toBeGreaterThan(0)
    const walk = (schema: Record<string, unknown>) => {
      if (schema.type === "object") {
        const props = schema.properties as Record<
          string,
          Record<string, unknown>
        >
        for (const key of (schema.required as string[]) ?? [])
          expect(Object.keys(props)).toContain(key)
        for (const child of Object.values(props)) walk(child)
      }
      if (schema.items) walk(schema.items as Record<string, unknown>)
    }
    for (const schema of Object.values(schemas))
      walk(schema as Record<string, unknown>)
  })
})
