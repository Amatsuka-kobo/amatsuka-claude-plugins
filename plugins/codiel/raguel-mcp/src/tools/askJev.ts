import { randomUUID } from "node:crypto"
import * as path from "node:path"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { CaseStore, NO_EVALUATION_RECORD } from "../casefile/store.js"
import {
  buildAskQuestion,
  buildDomainQuestion,
  buildFixedQuestion,
  buildStopFixQuestion,
  askJev as callJev,
  type Question,
  type Quote,
  REOPEN_PHASES,
  type StopFixPlan,
  SUB_PLAN_PHASES
} from "../context/confirm.js"
import { log } from "../core/log.js"
import type { PipelineDeps } from "../core/pipeline.js"
import type {
  ConfirmationKind,
  ConfirmationRecord,
  HumanReason,
  VerdictRecord
} from "../core/types.js"
import { maskSecrets } from "../rules/common/secrets.js"
import { inputError, runIdSchema, toResponse } from "./shared.js"

/** ASK のうち、Jev に任せず人が裁定するルール(1.3 の設計書 4.2) */
export const HUMAN_ONLY_RULE_IDS: readonly string[] = [
  "common/resubmission-loop",
  "code/test-deletion",
  "code/unsafe-exec",
  "common/injection-marker"
]

/**
 * Jev へ送る評価対象の抜粋の上限(UTF-8 のバイト数)。checkBudget と同じバイト基準で、
 * 1 つの値の上限(64000 バイト)から、所見・引用・指示文の分の余裕を引いた値。超えたら人に回す
 */
const ARTIFACT_EXCERPT_BYTES = 40_000
/** 呼び直してよい人に回した理由。Jev の呼び出しの失敗である */
const RETRYABLE: readonly HumanReason[] = ["no-key", "jev-error"]

const planText = (what: string) => z.string().min(1).max(2_000).describe(what)

const planSchema = z.strictObject({
  location: planText("直す箇所(ファイルと行、成果物の節など)"),
  method: planText("直し方"),
  phase: z
    .enum(REOPEN_PHASES as [string, ...string[]])
    .describe(
      "再開するときに戻るフェーズ。止めたフェーズより後にはできない。サブの run では design か implement で、案は 1 件"
    ),
  consequence: planText("この案を取ったときの帰結")
})

const quoteSchema = z.strictObject({
  source: z
    .string()
    .min(1)
    .describe("引用の出典(ファイルのパスと行、Issue の番号など)"),
  text: z.string().min(1).max(20_000).describe("引用。要約せずに原文のまま渡す")
})

export const askJevInput = z.strictObject({
  runId: runIdSchema,
  kind: z
    .enum(["raguel-ask", "outside-files", "domain-name", "triage", "stop-fix"])
    .describe(
      "確認の種類。raguel-ask は Raguel の ASK、outside-files は pr の前の run の外のファイル、domain-name は持続層の領域名、triage は起票の判断、stop-fix は STOP の直し方の案から Jev の推奨を選ばせる"
    ),
  evaluationId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "kind が raguel-ask のときは ASK の評価の ID、stop-fix のときは STOP の評価の ID。どちらも必須"
    ),
  facts: z
    .array(quoteSchema)
    .max(20)
    .optional()
    .describe(
      "事実の出典付きの引用。raguel-ask では、ユーザーの原文と持続層の意図的な制約を任意で渡す。ほかの kind では必須で、run の intent の範囲とプロジェクトの規約と、確認の対象(ファイルの一覧・所見・領域名の根拠)を渡す"
    ),
  candidates: z
    .array(z.string().min(1).max(64))
    .min(2)
    .max(10)
    .optional()
    .describe(
      "kind が domain-name のときだけ、必須。領域名の候補。選択肢の並びはコードが決める"
    ),
  plans: z
    .array(planSchema)
    .min(1)
    .max(2)
    .optional()
    .describe(
      "kind が stop-fix のときだけ、必須。STOP の直し方の案を 1〜2 件。人に示す選択肢は固定の 2 つと合わせて 4 つまでになる"
    )
})

export type AskJevArgs = z.infer<typeof askJevInput>

export type AskJevResult =
  | {
      decision: "jev"
      confirmationId: string
      kind: ConfirmationKind
      choice: string
      confidence: number
      threshold: number
      /** kind が stop-fix のときだけ。fix-<k> は記録したこの案の k 番目を指す */
      plans?: StopFixPlan[]
      repeated?: true
    }
  | {
      decision: "human"
      confirmationId: string
      kind: ConfirmationKind
      reason: HumanReason
      detail: string
      plans?: StopFixPlan[]
      repeated?: true
    }

function resultOf(r: ConfirmationRecord, repeated: boolean): AskJevResult {
  const rep = {
    ...(r.plans ? { plans: r.plans } : {}),
    ...(repeated ? { repeated: true as const } : {})
  }
  if (r.chosen !== null && r.answer !== null) {
    return {
      decision: "jev",
      confirmationId: r.confirmationId,
      kind: r.kind,
      choice: r.chosen,
      confidence: r.answer.confidence,
      threshold: r.threshold,
      ...rep
    }
  }
  return {
    decision: "human",
    confirmationId: r.confirmationId,
    kind: r.kind,
    reason: r.humanReason ?? "jev-error",
    detail: r.detail ?? "",
    ...rep
  }
}

function maskedFacts(facts: AskJevArgs["facts"]): Quote[] {
  return (facts ?? []).map((q) => ({
    source: maskSecrets(q.source),
    text: maskSecrets(q.text)
  }))
}

function maskedCandidates(candidates: string[]): string[] {
  return candidates.map(maskSecrets)
}

function askState(
  v: VerdictRecord,
  synthesis: { objective: string; decisionPoint: string },
  artifact: string | null,
  facts: Quote[]
): { state: Record<string, unknown>; truncated: boolean } {
  const bytes = Buffer.from(artifact ?? "", "utf8")
  const truncated = bytes.length > ARTIFACT_EXCERPT_BYTES
  // 途中で切れた多バイトの文字は、置換文字になるので末尾から取り除く
  const excerpt = truncated
    ? bytes
        .subarray(0, ARTIFACT_EXCERPT_BYTES)
        .toString("utf8")
        .replace(/\uFFFD+$/, "")
    : (artifact ?? "")
  const state = {
    objective: maskSecrets(synthesis.objective),
    phase: v.phase,
    decisionPoint: maskSecrets(synthesis.decisionPoint),
    findings: v.findings
      .filter((f) => f.severity !== "info")
      .map((f) => ({
        ruleId: f.ruleId,
        severity: f.severity,
        message: maskSecrets(f.message)
      })),
    ...(artifact === null ? {} : { artifact: maskSecrets(excerpt) }),
    ...(facts.length > 0 ? { facts } : {})
  }
  return { state, truncated }
}

/** 入力の誤り。ツールのエラーとして返し、記録しない */
class InputError extends Error {}

/**
 * 確認を Jev に裁定させる(1.3 の設計書 4.3)。
 * Jev を使えないとき・答えの自信度が足りないときは、理由を付けて人に回す。どの結果も confirmations.jsonl に残す
 */
export async function handleAskJev(
  args: AskJevArgs,
  deps: PipelineDeps,
  signal?: AbortSignal
): Promise<AskJevResult> {
  const rt = deps.runtime()
  if (!rt.ok)
    throw new InputError(
      `設定(${rt.path})を読み込めないので裁定できない: ${rt.error}`
    )
  const { config } = rt.runtime.loaded
  const store = new CaseStore(config, deps.projectRoot)
  const threshold = config.autoAsk.minConfidence

  let question: Question | null
  const base: Pick<
    ConfirmationRecord,
    "runId" | "kind" | "evaluationId" | "phase" | "plans"
  > = { runId: args.runId, kind: args.kind }
  let humanBeforeJev: { reason: HumanReason; detail: string } | null = null

  if (args.kind === "raguel-ask" || args.kind === "stop-fix") {
    const want = args.kind === "raguel-ask" ? "ASK" : "STOP"
    if (args.evaluationId === undefined)
      throw new InputError(`kind が ${args.kind} のときは evaluationId が必須`)
    if (args.candidates !== undefined)
      throw new InputError("candidates は kind が domain-name のときだけ渡す")
    if (args.kind === "stop-fix" && args.plans === undefined)
      throw new InputError("kind が stop-fix のときは plans が必須")
    if (args.kind === "raguel-ask" && args.plans !== undefined)
      throw new InputError("plans は kind が stop-fix のときだけ渡す")
    const entry = store.lookupEvaluation(args.evaluationId)
    if (!entry)
      throw new InputError(`${NO_EVALUATION_RECORD}: ${args.evaluationId}`)
    if (entry.runId !== args.runId)
      throw new InputError(
        `評価 ${args.evaluationId} は run ${entry.runId} のもので、${args.runId} のものではない`
      )
    const check = store.verifyAttempt(entry.casePath)
    if (!check.ok)
      throw new InputError(
        `ケースファイルが改竄されているので裁定できない: ${check.mismatches.join("; ")}`
      )
    const v = store.readVerdict(entry.casePath) as VerdictRecord
    if (v.verdict !== want)
      throw new InputError(
        `verdict が ${v.verdict} の評価は kind ${args.kind} で問えない(${want} に限る)`
      )
    // 改竄の STOP は覆せないので、選択肢を出さずに止める
    if (v.findings.some((f) => f.ruleId === "casefile/tampered"))
      throw new InputError(
        "casefile/tampered の STOP には選択肢を出さない。理由を報告して止める"
      )
    if (args.plans) checkPlans(args.plans, entry.runId, v.phase)
    if (store.lookupOutcome(args.evaluationId))
      throw new InputError(
        `既に裁定が記録されている評価は裁定できない: ${args.evaluationId}`
      )

    base.evaluationId = args.evaluationId
    base.phase = v.phase

    // 裁定は、同じ run とフェーズの最新の attempt の評価に限る(古い attempt の ASK は直した後の成果物と関係が無い)
    const latest = store.latestAttemptDir(entry.runId, entry.phase)
    if (
      latest === undefined ||
      path.resolve(latest) !== path.resolve(entry.casePath)
    )
      throw new InputError(
        `評価 ${args.evaluationId} は ${entry.phase} の最新の attempt ではない`
      )

    // 同じ評価の呼び直しは、前の呼び出しが Jev の失敗だったときに限る。そうでなければ前の結果を返す
    const plans = args.plans?.map(maskedPlan)
    if (plans) base.plans = plans
    const earlier = canonical(store, args.evaluationId, args.kind)
    if (earlier) {
      // 案を変えて呼び直しても推奨を引き直させない。fix-<k> は前に記録した案を指す
      if (plans && JSON.stringify(earlier.plans) !== JSON.stringify(plans))
        throw new InputError(
          `この STOP の推奨は前の案で問い済みなので、案を変えて問い直せない。前の案: ${JSON.stringify(earlier.plans)}`
        )
      return resultOf(earlier, true)
    }

    const humanRules = v.findings.filter(
      (f) => f.severity !== "info" && HUMAN_ONLY_RULE_IDS.includes(f.ruleId)
    )
    if (v.judgeStatus === "degraded") {
      humanBeforeJev = {
        reason: "degraded",
        detail: "評価の judgeStatus が degraded なので、人が裁定する"
      }
    } else if (humanRules.length > 0) {
      humanBeforeJev = {
        reason: "human-rule",
        detail: `人が裁定するルールの ASK がある: ${[...new Set(humanRules.map((f) => f.ruleId))].join(", ")}`
      }
    }
    // STOP はルールの層で決まり、評価の Jev の判定(注入の検査を含む)は走らない。
    // そのため stop-fix は評価対象の本文を送らず、所見と案だけで問う
    if (!humanBeforeJev && args.kind === "raguel-ask") {
      // Jev の判定(注入の検査を含む)が働いていない ASK は、Jev に回さず人に回す
      const status = readJudgeStatus(store, entry.casePath)
      if (status !== "ok")
        humanBeforeJev = {
          reason: "degraded",
          detail: `評価の Jev の判定が働いていない(状態: ${status})ので、人が裁定する`
        }
    }
    if (humanBeforeJev) {
      question = null
    } else {
      const synthesis = readSynthesis(store, entry.casePath)
      const artifact = plans
        ? null
        : (store.readEvidence(entry.casePath, "submission.txt") ?? "")
      const built = askState(v, synthesis, artifact, maskedFacts(args.facts))
      if (built.truncated) {
        humanBeforeJev = {
          reason: "truncated",
          detail: `評価対象が ${ARTIFACT_EXCERPT_BYTES} バイトを超えて切り出しになるので、人が裁定する`
        }
        question = null
      } else {
        question = plans
          ? buildStopFixQuestion(built.state, plans)
          : buildAskQuestion(built.state)
      }
    }
  } else {
    if (args.evaluationId !== undefined)
      throw new InputError(
        "evaluationId は kind が raguel-ask か stop-fix のときだけ渡す"
      )
    if (args.plans !== undefined)
      throw new InputError("plans は kind が stop-fix のときだけ渡す")
    if (!args.facts || args.facts.length === 0)
      throw new InputError(
        `kind が ${args.kind} のときは facts が必須(事実の出典付きの引用)`
      )
    const facts = maskedFacts(args.facts)
    if (args.kind === "domain-name") {
      if (!args.candidates)
        throw new InputError("kind が domain-name のときは candidates が必須")
      // 数字だけの名前は、JavaScript のオブジェクトで並びが変わるので受けない
      if (args.candidates.some((c) => /^\d+$/.test(c)))
        throw new InputError("数字だけの領域名は候補にできない")
      question = buildDomainQuestion(maskedCandidates(args.candidates), facts)
      if (Object.keys(question.criteria).length < 2)
        throw new InputError("candidates は重複を除いて 2 件以上要る")
    } else {
      if (args.candidates !== undefined)
        throw new InputError("candidates は kind が domain-name のときだけ渡す")
      question = buildFixedQuestion(args.kind, facts)
    }
  }

  const at = new Date().toISOString()
  const record: ConfirmationRecord = {
    schemaVersion: 1,
    confirmationId: randomUUID(),
    ...base,
    question: question && {
      instructions: question.instructions,
      criteria: question.criteria,
      state: question.state
    },
    answer: null,
    chosen: null,
    threshold,
    humanReason: null,
    at
  }
  if (humanBeforeJev) {
    record.humanReason = humanBeforeJev.reason
    record.detail = humanBeforeJev.detail
  } else if (question) {
    const ruling = await callJev(question, {
      minConfidence: threshold,
      timeoutMs: config.contextJudge.timeoutMs,
      ...(config.contextJudge.model === undefined
        ? {}
        : { model: config.contextJudge.model }),
      ...(deps.jevApiKey === undefined ? {} : { apiKey: deps.jevApiKey }),
      ...(deps.jevCall === undefined ? {} : { jevCall: deps.jevCall }),
      ...(signal === undefined ? {} : { signal })
    })
    if (ruling.answer) {
      // SDK の答えの type は記録に混ぜない
      const { choice, confidence, probabilities } = ruling.answer
      record.answer = { choice, confidence, probabilities }
    }
    if (ruling.status === "chosen") {
      record.chosen = ruling.answer.choice
    } else {
      record.humanReason = ruling.reason
      record.detail = ruling.detail
    }
  }
  store.appendConfirmation(record)
  log.info("確認を裁定した", {
    kind: args.kind,
    evaluationId: args.evaluationId ?? null,
    chosen: record.chosen,
    humanReason: record.humanReason
  })
  // 同じ evaluationId の並行の呼び出しは、どちらも追記する。正は失敗を除く最初の行なので、
  // 追記の後に引き直し、自分の行でなければ正の行から返す
  if (args.evaluationId !== undefined) {
    const first = canonical(store, args.evaluationId, args.kind)
    if (first && first.confirmationId !== record.confirmationId)
      return resultOf(first, true)
  }
  return resultOf(record, false)
}

/** 評価の確認の記録のうち、同じ kind で Jev の呼び出しの失敗を除く最初の行 */
export function canonical(
  store: CaseStore,
  evaluationId: string,
  kind: ConfirmationKind
): ConfirmationRecord | undefined {
  return store
    .readConfirmations(evaluationId)
    .find(
      (r) =>
        r.kind === kind && !RETRYABLE.includes(r.humanReason as HumanReason)
    )
}

function maskedPlan(p: StopFixPlan): StopFixPlan {
  return {
    location: maskSecrets(p.location),
    method: maskSecrets(p.method),
    phase: p.phase,
    consequence: maskSecrets(p.consequence)
  }
}

/** 案の検査。止めたフェーズより後へは戻れず、サブは作り直せるフェーズの 1 件に限る */
function checkPlans(
  plans: readonly StopFixPlan[],
  runId: string,
  stoppedPhase: string
): void {
  const stopped = REOPEN_PHASES.indexOf(stoppedPhase)
  // サブの run ID は <slug>.s<k>[.r<m>]
  const sub = /\.s\d+(\.r\d+)?$/.test(runId)
  // サブでは「サブを作り直す」も並べるので、人に示す選択肢を 4 つまでにするため案は 1 件に限る
  if (sub && plans.length > 1)
    throw new InputError("サブの STOP の案は 1 件に限る")
  for (const p of plans) {
    if (REOPEN_PHASES.indexOf(p.phase) > stopped)
      throw new InputError(
        `案の戻り先 ${p.phase} は、止めたフェーズ ${stoppedPhase} より後にはできない`
      )
    if (sub && !SUB_PLAN_PHASES.includes(p.phase))
      throw new InputError(
        `サブの案の戻り先は、作り直せる ${SUB_PLAN_PHASES.join("・")} に限る: ${p.phase}`
      )
  }
}

/** 評価の 07-context.json の status。鍵が無いなどで無ければ unavailable */
function readJudgeStatus(store: CaseStore, dir: string): string {
  try {
    const text = store.readEvidence(dir, "07-context.json")
    if (text === undefined) return "unavailable"
    const { status } = JSON.parse(text) as { status?: unknown }
    return typeof status === "string" ? status : "unavailable"
  } catch {
    return "unavailable"
  }
}

/** 00-synthesis.json の objective と decisionPoint。読めなければ空文字列 */
function readSynthesis(
  store: CaseStore,
  dir: string
): { objective: string; decisionPoint: string } {
  const text = store.readEvidence(dir, "00-synthesis.json")
  try {
    const s = JSON.parse(text ?? "{}") as Record<string, unknown>
    return {
      objective: typeof s.objective === "string" ? s.objective : "",
      decisionPoint: typeof s.decisionPoint === "string" ? s.decisionPoint : ""
    }
  } catch {
    return { objective: "", decisionPoint: "" }
  }
}

export function registerAskJev(server: McpServer, deps: PipelineDeps): void {
  server.registerTool(
    "ask_jev",
    {
      description:
        "確認を Jev に裁定させる。問いと選択肢の並びはコードが組み立てる。" +
        "decision が jev なら choice が Jev の選んだ選択肢で、human なら reason の理由で人に回す(鍵が無い・Jev の失敗・自信度の不足・人が裁定するルールの ASK・degraded の評価)。" +
        "結果はケースファイルの置き場の confirmations.jsonl に残る。" +
        "既知の限界: 問いの本文に混ざった指示への対策は、指示文の固定の一文(GUARD)だけで、隔離は無い。" +
        "自信度は Jev の自己申告であり、facts の出典は検証しない。",
      inputSchema: askJevInput
    },
    async (args, extra) => {
      try {
        return toResponse(await handleAskJev(args, deps, extra.signal))
      } catch (err) {
        if (err instanceof InputError) return inputError(err.message)
        const message = err instanceof Error ? err.message : String(err)
        log.error("ask_jev の内部エラー", { message })
        return inputError(`確認の記録を書けなかった: ${message}`)
      }
    }
  )
}
