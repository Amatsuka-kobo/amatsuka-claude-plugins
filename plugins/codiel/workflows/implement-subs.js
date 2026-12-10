export const meta = {
  name: "implement-subs",
  description:
    "サブ intent ごとに1体の担当を並列に起動し、design から PR の作成までを進める",
  phases: [{ title: "Implement" }]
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

const SUB_SCHEMA = {
  type: "object",
  properties: {
    slug: { type: "string" },
    role: { type: "string", enum: ["sub"] },
    result: { type: "string", enum: RESULTS },
    reason: { type: "string" },
    pr: { type: "string" },
    phase: { type: "string" },
    ask: ASK_SCHEMA,
    gate: GATE_SCHEMA
  },
  required: ["slug", "role", "result"]
}

phase("Implement")
return await parallel(
  args.subs.map((sub) => async () => {
    const out = await agent(promptOf(sub, "sub", "サブの担当", []), {
      ...agentOpts(sub, "sub", {
        label: `sub:${sub.slug}`,
        phase: "Implement",
        schema: SUB_SCHEMA
      })
    })
    // 止まったか失敗した担当は null を返す。起動した役割と failed で返す
    if (!out)
      return {
        slug: sub.slug,
        role: "sub",
        result: "failed",
        reason: "サブの担当が結果を返さずに終わった"
      }
    return { ...out, slug: sub.slug, role: "sub" }
  })
).then((results) =>
  results.map(
    (r, i) =>
      r || {
        slug: args.subs[i].slug,
        role: "sub",
        result: "failed",
        reason: "サブの担当の起動が失敗した"
      }
  )
)
