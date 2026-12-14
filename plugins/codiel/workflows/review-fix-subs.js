export const meta = {
  name: "review-fix-subs",
  description:
    "サブ intent ごとに、観点のレビュアーと修正の担当をラウンドごとに起動し、採った所見がすべて直り、新しい critical と high が出なくなるまで回す",
  phases: [{ title: "Review" }, { title: "Fix" }]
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

// 観点のファイルの一覧が、依頼文に載せられる形か
function badPerspectives(list) {
  if (!Array.isArray(list) || list.length === 0) return "観点ファイルが無い"
  if (list.some((p) => typeof p !== "string" || p === "" || /[\r\n]/.test(p)))
    return "観点ファイルのパスが、空か、文字列でないか、改行を含む"
  return null
}

async function reviewFix(sub) {
  const first = sub.round === undefined ? 1 : sub.round
  let round = first
  const stop = (role, result, reason, extra) => {
    const r = { slug: sub.slug, role, result, round, ...extra }
    if (reason) r.reason = reason
    return settle(r)
  }
  if (!Number.isInteger(first) || first < 1) {
    round = 1
    return stop("review", "failed", `args の round が 1 以上の整数でない: ${first}`)
  }
  const bad = multilineValue(sub, {})
  if (bad) return stop("review", "failed", `args の ${bad} に改行がある`)
  let perspectives = sub.perspectives
  for (;;) {
    const current = perspectives
    const problem = badPerspectives(current)
    if (problem) return stop("review", "failed", problem, { findings: "" })
    const reviews = await parallel(
      current.map(
        (perspective, i) => () =>
          safeAgent(
            promptOf(
              sub,
              "review",
              "観点のレビュアー",
              [`- ラウンド: ${round}`, `- 観点ファイル: ${perspective}`],
              false
            ),
            agentOpts(sub, "review", {
              label: `review:${sub.slug}:${round}:${i + 1}`,
              phase: "Review",
              schema: REVIEW_SCHEMA
            })
          )
      )
    )
    const findings = findingsText(current, reviews)
    // 観点が1つでも欠けたら、修正へ進まない。欠けた観点の所見を見落とすためである。
    // 次のサイクルでは、同じラウンドの全観点をやり直す。欠け方が複数あるときは、
    // 結果を返さなかったもの、断ったもの、決めずに返したものの順に選ぶ
    const pick = (test) => reviews.findIndex(test)
    const missing = [
      pick((r) => !r),
      pick((r) => r && r.result === "declined"),
      pick((r) => r && r.result !== "done")
    ].find((i) => i !== -1)
    if (missing !== undefined) {
      const r = reviews[missing]
      const name = current[missing]
      if (!r)
        return stop(
          "review",
          "failed",
          `観点のレビュアー(${name})が結果を返さずに終わった`,
          { findings }
        )
      return stop(
        "review",
        r.result,
        r.reason ||
          `観点のレビュアー(${name})が、理由を書かずに ${r.result} を返した`,
        { findings }
      )
    }
    const all = reviews.flatMap((r) => r.findings || [])
    const count = (severity) =>
      all.filter((f) => f.severity === severity).length
    const lines = [
      `- ラウンド: ${round}`,
      `- critical の件数: ${count("critical")}`,
      `- high の件数: ${count("high")}`,
      `- medium の件数: ${count("medium")}`,
      `- low の件数: ${count("low")}`
    ]
    // 4 以上の偶数のラウンドは、同じ直し方が続いている。行き詰まりの打開として起動する
    if (round >= 4 && round % 2 === 0)
      lines.push("- このラウンドは、行き詰まりの打開として進める。")
    lines.push("", "## 全レビュアーの所見", findings)
    const fix = await safeAgent(
      // 止まったフェーズと人の裁定は、この Workflow が始めるラウンドの修正にだけ当たる
      promptOf(sub, "fix", "修正の担当", lines, round === first),
      agentOpts(sub, "fix", {
        label: `fix:${sub.slug}:${round}`,
        phase: "Fix",
        schema: FIX_SCHEMA
      })
    )
    if (!fix)
      return stop("fix", "failed", "修正の担当が結果を返さずに終わった")
    if (fix.result === "closed")
      return { slug: sub.slug, role: "fix", result: "pr-created", round: round + 1 }
    if (fix.result !== "fixed") {
      const extra = {}
      for (const key of ["ask", "gate"]) if (fix[key]) extra[key] = fix[key]
      return stop("fix", fix.result, fix.reason, extra)
    }
    // 次のラウンドの観点は、修正の担当が決める。使えない観点を返したら、次のラウンドの番号で止める
    round += 1
    const next = badPerspectives(fix.nextPerspectives)
    if (next)
      return stop(
        "fix",
        "failed",
        `修正の担当が返した次のラウンドの観点を使えない(${next})`
      )
    perspectives = fix.nextPerspectives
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
      round: Number.isInteger(args.subs[i].round) ? args.subs[i].round : 1
    }
)
