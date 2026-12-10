export const meta = {
  name: "review-fix-subs",
  description:
    "サブ intent ごとに、観点のレビュアーと修正の担当をラウンドごとに起動し、critical と high の所見が無くなるまで回す",
  phases: [{ title: "Review" }, { title: "Fix" }]
}

const RESULTS = [
  "pr-created",
  "awaiting-human",
  "gate-pending",
  "undecided",
  "declined",
  "failed"
]
const ASK_SCHEMA = {
  type: "object",
  properties: {
    kind: {
      type: "string",
      enum: [
        "raguel-ask",
        "raguel-stop",
        "raguel-degraded",
        "screen-name",
        "confirm"
      ]
    },
    question: { type: "string" },
    materials: { type: "string" },
    evaluationId: { type: "string" }
  },
  required: ["kind", "question", "materials"]
}
const GATE_SCHEMA = {
  type: "object",
  properties: {
    phase: { type: "string" },
    objective: { type: "string" },
    baseRef: { type: "string" },
    paths: { type: "array", items: { type: "string" } },
    testResults: { type: "string" },
    evaluationId: { type: "string" }
  },
  required: ["phase"]
}

// 委譲の指定は、役割ごとに丸ごと置き換える。サブの指定があれば、全体の指定の項目を混ぜない
function delegationOf(sub, role) {
  return (
    (sub.delegation && sub.delegation[role]) ||
    (args.delegation && args.delegation[role]) ||
    {}
  )
}

// agent() には、値のある項目だけを渡す。isolation は渡さない(worktree はオーケストレーターが作る)
function agentOpts(sub, role, extra) {
  const d = delegationOf(sub, role)
  const opts = { ...extra }
  for (const key of ["agentType", "model", "effort"])
    if (d[key]) opts[key] = d[key]
  return opts
}

// 依頼文は、契約のパス、役割、そのサブの値だけで組み立てる。進め方は契約に書いてある
function promptOf(sub, role, roleName, lines) {
  const d = delegationOf(sub, role)
  const values = [
    `pluginRoot: ${args.pluginRoot}`,
    `mainRoot: ${args.mainRoot}`,
    `親 intent の slug: ${args.parent.slug}`,
    `try: ${args.parent.try}`,
    `親ブランチ: ${args.parent.branch}`,
    `integration: ${args.parent.integration}`,
    `サブ intent の slug: ${sub.slug}`,
    `k: ${sub.k}`,
    `scale: ${sub.scale}`,
    `サブ intent の文書: ${sub.intent}`,
    `worktree: ${sub.worktree}`,
    `ブランチ: ${sub.branch}`,
    `raguelRunId: ${sub.raguelRunId}`
  ]
  if (sub.resumeFrom) values.push(`止まったフェーズ: ${sub.resumeFrom}`)
  if (sub.ruling) values.push(`人の裁定か、示された判断: ${sub.ruling}`)
  const body = [
    `あなたは、サブ intent「${sub.slug}」の${roleName}である。`,
    `最初に、作業の契約 ${args.contract} を読み、「${roleName}」の契約に従って進める。`,
    "",
    "## 値",
    ...values.map((v) => `- ${v}`),
    ...lines
  ].join("\n")
  return d.preamble ? `${d.preamble}\n\n${body}` : body
}

const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    result: { type: "string", enum: ["done", "undecided", "declined"] },
    reason: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: {
            type: "string",
            enum: ["critical", "high", "medium", "low"]
          },
          title: { type: "string" },
          body: { type: "string" }
        },
        required: ["severity", "title", "body"]
      }
    }
  },
  required: ["result", "findings"]
}
const FIX_SCHEMA = {
  type: "object",
  properties: {
    result: {
      type: "string",
      enum: [
        "closed",
        "fixed",
        "awaiting-human",
        "gate-pending",
        "undecided",
        "declined"
      ]
    },
    reason: { type: "string" },
    nextPerspectives: { type: "array", items: { type: "string" } },
    ask: ASK_SCHEMA,
    gate: GATE_SCHEMA
  },
  required: ["result"]
}

// 全レビュアーの所見を、観点ごとに並べた文にする
function findingsText(perspectives, reviews) {
  return reviews
    .map((r, i) => {
      const items = ((r && r.findings) || []).map(
        (f) => `- [${f.severity}] ${f.title}\n${f.body}`
      )
      const state = r ? r.result : "結果なし"
      const reason = r && r.reason ? `(${r.reason})` : ""
      return [
        `### 観点: ${perspectives[i]}(${state}${reason})`,
        items.length > 0 ? items.join("\n") : "所見なし"
      ].join("\n")
    })
    .join("\n\n")
}

async function reviewFix(sub) {
  let round = sub.round || 1
  let perspectives = sub.perspectives || []
  for (;;) {
    const current = perspectives
    const reviews = await parallel(
      current.map(
        (perspective, i) => () =>
          agent(
            promptOf(sub, "review", "観点のレビュアー", [
              `- ラウンド: ${round}`,
              `- 観点ファイル: ${perspective}`
            ]),
            agentOpts(sub, "review", {
              label: `review:${sub.slug}:${round}:${i + 1}`,
              phase: "Review",
              schema: REVIEW_SCHEMA
            })
          )
      )
    )
    const findings = findingsText(current, reviews)
    // 観点が1つでも欠けたら、修正へ進まない。欠けた観点の critical・high を見落とすためである。
    // 次のサイクルでは、同じラウンドの全観点をやり直す
    const missing = reviews.findIndex((r) => !r || r.result !== "done")
    if (current.length === 0 || missing !== -1) {
      const bad = reviews[missing]
      return {
        slug: sub.slug,
        role: "review",
        result: bad ? bad.result : "failed",
        reason:
          current.length === 0
            ? "観点ファイルが渡されていない"
            : (bad && bad.reason) ||
              `観点のレビュアー(${current[missing]})が結果を返さずに終わった`,
        round,
        findings
      }
    }
    const all = reviews.flatMap((r) => r.findings)
    const count = (severity) =>
      all.filter((f) => f.severity === severity).length
    const lines = [
      `- ラウンド: ${round}`,
      `- critical の件数: ${count("critical")}`,
      `- high の件数: ${count("high")}`
    ]
    // 4 以上の偶数のラウンドは、同じ直し方が続いている。行き詰まりの打開として起動する
    if (round >= 4 && round % 2 === 0)
      lines.push("- このラウンドは、行き詰まりの打開として進める。")
    lines.push("", "## 全レビュアーの所見", findings)
    const fix = await agent(
      promptOf(sub, "fix", "修正の担当", lines),
      agentOpts(sub, "fix", {
        label: `fix:${sub.slug}:${round}`,
        phase: "Fix",
        schema: FIX_SCHEMA
      })
    )
    if (!fix)
      return {
        slug: sub.slug,
        role: "fix",
        result: "failed",
        reason: "修正の担当が結果を返さずに終わった",
        round
      }
    if (fix.result === "closed")
      return {
        slug: sub.slug,
        role: "fix",
        result: "pr-created",
        round: round + 1
      }
    if (fix.result !== "fixed") {
      const out = { slug: sub.slug, role: "fix", result: fix.result, round }
      for (const key of ["reason", "ask", "gate"])
        if (fix[key]) out[key] = fix[key]
      return out
    }
    // 次のラウンドの観点は、修正の担当が決める。返さなければ、止めて人に確かめる
    if (!fix.nextPerspectives || fix.nextPerspectives.length === 0)
      return {
        slug: sub.slug,
        role: "fix",
        result: "failed",
        reason: "修正の担当が、次のラウンドの観点ファイルを返さなかった",
        round: round + 1
      }
    perspectives = fix.nextPerspectives
    round += 1
  }
}

const results = await parallel(args.subs.map((sub) => () => reviewFix(sub)))
return results.map(
  (r, i) =>
    r || {
      slug: args.subs[i].slug,
      role: "review",
      result: "failed",
      reason: "レビューと修正の起動が失敗した",
      round: args.subs[i].round || 1
    }
)
