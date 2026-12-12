import { randomUUID } from "node:crypto"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { CaseStore, NO_EVALUATION_RECORD } from "../casefile/store.js"
import {
  buildAskQuestion,
  buildDomainQuestion,
  buildFixedQuestion,
  askJev as callJev,
  type Question,
  type Quote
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

/** Jev へ送る評価対象の抜粋の上限(文字数)。超えた分は切る */
const ARTIFACT_EXCERPT_CHARS = 30_000
/** 呼び直してよい人に回した理由。Jev の呼び出しの失敗である */
const RETRYABLE: readonly HumanReason[] = ["no-key", "jev-error"]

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
    .enum(["raguel-ask", "outside-files", "domain-name", "triage"])
    .describe(
      "確認の種類。raguel-ask は Raguel の ASK、outside-files は pr の前の run の外のファイル、domain-name は持続層の領域名、triage は起票の判断"
    ),
  evaluationId: z
    .string()
    .min(1)
    .optional()
    .describe("kind が raguel-ask のときだけ、必須。ASK の評価の ID"),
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
      repeated?: true
    }
  | {
      decision: "human"
      confirmationId: string
      kind: ConfirmationKind
      reason: HumanReason
      detail: string
      repeated?: true
    }

function resultOf(r: ConfirmationRecord, repeated: boolean): AskJevResult {
  const rep = repeated ? { repeated: true as const } : {}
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
  artifact: string,
  facts: Quote[]
): Record<string, unknown> {
  const truncated = artifact.length > ARTIFACT_EXCERPT_CHARS
  return {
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
    artifact: maskSecrets(
      truncated ? artifact.slice(0, ARTIFACT_EXCERPT_CHARS) : artifact
    ),
    ...(truncated ? { artifactTruncated: true } : {}),
    ...(facts.length > 0 ? { facts } : {})
  }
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
    "runId" | "kind" | "evaluationId" | "phase"
  > = { runId: args.runId, kind: args.kind }
  let humanBeforeJev: { reason: HumanReason; detail: string } | null = null

  if (args.kind === "raguel-ask") {
    if (args.evaluationId === undefined)
      throw new InputError("kind が raguel-ask のときは evaluationId が必須")
    if (args.candidates !== undefined)
      throw new InputError("candidates は kind が domain-name のときだけ渡す")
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
    if (v.verdict !== "ASK")
      throw new InputError(
        `verdict が ${v.verdict} の評価は裁定できない(ASK に限る)`
      )
    if (store.lookupOutcome(args.evaluationId))
      throw new InputError(
        `既に裁定が記録されている評価は裁定できない: ${args.evaluationId}`
      )

    base.evaluationId = args.evaluationId
    base.phase = v.phase

    // 同じ評価の呼び直しは、前の呼び出しが Jev の失敗だったときに限る。そうでなければ前の結果を返す
    const earlier = store
      .readConfirmations(args.evaluationId)
      .find((r) => !RETRYABLE.includes(r.humanReason as HumanReason))
    if (earlier) return resultOf(earlier, true)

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
    if (humanBeforeJev) {
      question = null
    } else {
      const synthesis = readSynthesis(store, entry.casePath)
      const artifact =
        store.readEvidence(entry.casePath, "submission.txt") ?? ""
      question = buildAskQuestion(
        askState(v, synthesis, artifact, maskedFacts(args.facts))
      )
    }
  } else {
    if (args.evaluationId !== undefined)
      throw new InputError("evaluationId は kind が raguel-ask のときだけ渡す")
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
    if (ruling.status === "chosen") {
      record.answer = ruling.answer
      record.chosen = ruling.answer.choice
    } else {
      record.humanReason = ruling.reason
      record.detail = ruling.detail
      if (ruling.answer) record.answer = ruling.answer
    }
  }
  store.appendConfirmation(record)
  log.info("確認を裁定した", {
    kind: args.kind,
    evaluationId: args.evaluationId ?? null,
    chosen: record.chosen,
    humanReason: record.humanReason
  })
  return resultOf(record, false)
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
        "結果はケースファイルの置き場の confirmations.jsonl に残る。",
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
