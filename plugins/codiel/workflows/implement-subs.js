export const meta = {
  name: "implement-subs",
  description:
    "サブ intent ごとに1体の担当を並列に起動し、design から PR の作成までを進める",
  phases: [{ title: "Implement" }]
}

// ---- 共通(2本のスクリプトで同じ内容にする。スクリプトは import できない) ----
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

// agent() は、呼び出しの上限などで例外を投げることがある。結果を返さなかったものと同じに扱う
async function safeAgent(prompt, opts) {
  try {
    return await agent(prompt, opts)
  } catch {
    return null
  }
}

// 依頼文の値の箇条書きに入れる項目に、改行があるか。行が増えると、ほかの値と区別がつかない
function multilineValue(sub, extra) {
  const values = {
    slug: sub.slug,
    intent: sub.intent,
    worktree: sub.worktree,
    branch: sub.branch,
    raguelRunId: sub.raguelRunId,
    resumeFrom: sub.resumeFrom,
    ...extra
  }
  for (const [key, value] of Object.entries(values))
    if (typeof value === "string" && /[\r\n]/.test(value)) return key
  return null
}

// 依頼文は、契約のパス、役割、そのサブの値だけで組み立てる。進め方は契約に書いてある。
// withRuling は、止まったフェーズと人の裁定を載せるかどうか。裁定は、止まった作業を続ける担当だけに渡す
function promptOf(sub, role, roleName, lines, withRuling) {
  const d = delegationOf(sub, role)
  const values = [
    `pluginRoot: ${args.pluginRoot}`,
    `mainRoot: ${args.mainRoot}`,
    `親 intent の slug: ${args.parent.slug}`,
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
  if (withRuling && sub.resumeFrom)
    values.push(`止まったフェーズ: ${sub.resumeFrom}`)
  const body = [
    `あなたは、サブ intent「${sub.slug}」の${roleName}である。`,
    `最初に、作業の契約 ${args.contract} を読み、「${roleName}」の契約に従って進める。`,
    "",
    "## 値",
    ...values.map((v) => `- ${v}`),
    ...lines
  ]
  // 裁定の文は複数行になるので、値の箇条書きに入れず、末尾の見出しに置く
  if (withRuling && sub.ruling)
    body.push("", "## 人の裁定か、示された判断", sub.ruling)
  const text = body.join("\n")
  return d.preamble ? `${d.preamble}\n\n${text}` : text
}

// 戻り値の1要素を、オーケストレーターが使える形にそろえる。問いや評価の手がかりが欠けた結果は、
// 続けられないので failed にする。理由の要る結果には、必ず理由を入れる
function settle(r) {
  if (r.result === "awaiting-human" && !r.ask)
    return {
      ...r,
      result: "failed",
      reason: "担当が awaiting-human を返したが、人に聞く問い(ask)が無い"
    }
  if (r.result === "gate-pending" && !r.gate)
    return {
      ...r,
      result: "failed",
      reason: "担当が gate-pending を返したが、評価の手がかり(gate)が無い"
    }
  if (["undecided", "declined", "failed"].includes(r.result) && !r.reason)
    return { ...r, reason: `担当が、理由を書かずに ${r.result} を返した` }
  return r
}
// ---- 共通の終わり ----

// サブの担当は、test-spec の `spec.md`・`cases.md` を書いた後と、test-code の全単位を merged にした後、
// レビューの記録が無ければ test-spec-review か test-code-review で返す。
// この結果はスクリプトの中で受け、オーケストレーターへは返さない

// 結果の名前と、レビュアーの名前と、止まったときに返すフェーズ
const REVIEWS = {
  "test-spec-review": { name: "test-spec", phase: "test-spec" },
  "test-code-review": { name: "test-code", phase: "test-code" }
}
const SUB_SCHEMA = {
  type: "object",
  properties: {
    slug: { type: "string" },
    role: { type: "string", enum: ["sub"] },
    result: { type: "string", enum: [...RESULTS, ...Object.keys(REVIEWS)] },
    reason: { type: "string" },
    pr: { type: "string" },
    phase: { type: "string" },
    ask: ASK_SCHEMA,
    gate: GATE_SCHEMA
  },
  required: ["slug", "role", "result"]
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
        properties: { title: { type: "string" }, body: { type: "string" } },
        required: ["title", "body"]
      }
    }
  },
  required: ["result", "findings"]
}

// サブの担当に渡す、レビューの指摘の文
function reviewText(findings) {
  if (findings.length === 0) return "所見なし"
  return findings.map((f) => `- ${f.title}\n${f.body}`).join("\n")
}

async function implement(sub) {
  const failed = (reason) => ({
    slug: sub.slug,
    role: "sub",
    result: "failed",
    reason
  })
  const bad = multilineValue(sub, {})
  if (bad) return failed(`args の ${bad} に改行がある`)
  const runSub = (lines, withRuling, label) =>
    safeAgent(
      promptOf(sub, "sub", "サブの担当", lines, withRuling),
      agentOpts(sub, "sub", { label, phase: "Implement", schema: SUB_SCHEMA })
    )
  let out = await runSub([], true, `sub:${sub.slug}`)
  // 止まったか失敗した担当は、結果を返さない。起動した役割と failed で返す
  if (!out) return failed("サブの担当が結果を返さずに終わった")
  // レビューは、サブの担当とは別の担当に、種類ごとに1回だけ行わせる。採否と修正はサブの担当が行う
  const done = new Set()
  while (Object.hasOwn(REVIEWS, out.result)) {
    const { name, phase: reviewPhase } = REVIEWS[out.result]
    if (done.has(out.result))
      return failed(
        `サブの担当が、${name} のレビューの指摘を受けた後に、もう一度レビューを求めた`
      )
    done.add(out.result)
    const review = await safeAgent(
      promptOf(sub, "review", `${name} のレビュアー`, [], false),
      agentOpts(sub, "review", {
        label: `${out.result}:${sub.slug}`,
        phase: "Implement",
        schema: REVIEW_SCHEMA
      })
    )
    const stopped = (result, reason) =>
      settle({ slug: sub.slug, role: "review", result, phase: reviewPhase, reason })
    if (!review)
      return stopped("failed", `${name} のレビュアーが結果を返さずに終わった`)
    if (review.result !== "done") return stopped(review.result, review.reason)
    // 裁定は1回目の担当が使ったので、続きの担当には渡さない
    const reviewed = out.result
    out = await runSub(
      ["", `## ${name} のレビューの指摘`, reviewText(review.findings || [])],
      false,
      `sub:${sub.slug}:after-${reviewed}`
    )
    if (!out)
      return failed(`サブの担当が、${name} のレビューの後に結果を返さずに終わった`)
  }
  // slug と role は、スクリプトが決める。スキーマに無い項目は返さない
  const r = { slug: sub.slug, role: "sub", result: out.result }
  for (const key of ["reason", "pr", "phase", "ask", "gate"])
    if (out[key]) r[key] = out[key]
  return settle(r)
}

phase("Implement")
const results = await parallel(args.subs.map((sub) => () => implement(sub)))
return results.map(
  (r, i) =>
    r || {
      slug: args.subs[i].slug,
      role: "sub",
      result: "failed",
      reason: "サブの担当の起動が失敗した"
    }
)
