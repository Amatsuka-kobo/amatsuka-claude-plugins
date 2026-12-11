/**
 * common/resubmission-loop — 同じ run・同じフェーズでの似た成果物の再提出の検知(sealed, 既定 ask)。
 * 設計書 §6.4.2 の「再提出の判定」。stop には上げない。
 *
 * 比べる相手は、verdict が ASK か STOP、judgeStatus が ok、裁定の記録が無い過去の attempt である。
 * 相手の ask 以上の所見の指紋(core/fingerprint.ts)が 1 つでも今回のルール層で出ていなければ、
 * 修正ありとみなして比べない。本文がまったく同じ再提出は、所見に関わらず比べる。
 * 今回のルール層の所見は Rule.check からは見えないので、所見を持つ呼び出し側は
 * resubmissionFindings と findAddressedButSimilar に渡す。
 */

import { computeDigest, digestSimilarity } from "../../casefile/digest.js"
import { askFingerprints } from "../../core/fingerprint.js"
import type {
  Artifact,
  Finding,
  PriorAttempt,
  Rule,
  RuleContext
} from "../../core/types.js"
import { MAX_SIMILARITY_THRESHOLD, ruleParam } from "../params.js"
import { getSeverity } from "../util.js"

const RULE_ID = "common/resubmission-loop"

/** 似ていると判定した過去の attempt。W1-T03 の ResubmissionTarget と同じ形 */
export interface SimilarAttempt {
  attempt: number
  similarity: number
}

function isComparable(prior: PriorAttempt): boolean {
  return (
    (prior.verdict === "ASK" || prior.verdict === "STOP") &&
    prior.judgeStatus === "ok" &&
    !prior.hasRuling &&
    prior.digest !== null
  )
}

/** 今回のルール層の ask 以上の所見。このルール自身は数えない */
interface CurrentFindings {
  ruleIds: Set<string>
  fingerprints: Set<string>
  /** 今回の評価で Jev に問えるか(鍵があるか)。Jev の所見だけの前回の扱いを決める */
  jevAvailable: boolean
}

function currentOf(
  findings: readonly Finding[],
  jevAvailable: boolean
): CurrentFindings {
  return {
    jevAvailable,
    ruleIds: new Set(
      findings
        .filter((f) => f.severity !== "info" && f.ruleId !== RULE_ID)
        .map((f) => f.ruleId)
    ),
    fingerprints: new Set(askFingerprints(findings, [RULE_ID]))
  }
}

/** 修正ありなら addressed、無しなら unaddressed、前回の指摘が無く比べないなら skip */
type Addressed = "addressed" | "unaddressed" | "skip"

/**
 * 記録を持つ前回は、Jev の前のルール層の所見(origin: rule)の指紋が 1 つでも今回出ていなければ
 * 修正ありとみなす。今回側の比較も Jev の前のルール層で行うので、両側の基準がそろう。
 * ルール層の所見が無く Jev の所見(origin: judge)だけを持つ前回は、ルール層では直したかを
 * 確かめられない。今回 Jev に問えるなら修正ありとみなして対処の有無を Jev に問い
 * (findAddressedButSimilar)、問えないなら修正なしとみなして比べる。
 * どちらも無い前回(このルールだけが出ていた attempt)は比べない。その前回が似ていた相手は別に比べる。
 * 記録の無い古い前回は ruleId で比べ、ask 以上の ruleId がどれも今回出ていなければ修正ありとみなす
 */
function addressedOf(prior: PriorAttempt, current: CurrentFindings): Addressed {
  if (prior.askFindings !== null) {
    const rule = prior.askFindings
      .filter((r) => r.origin === "rule")
      .map((r) => r.fingerprint)
    if (rule.length === 0) {
      if (prior.askFindings.length === 0) return "skip"
      // Jev に問えないときは、対処を確かめる手段が無いので修正なしとみなして比べる
      return current.jevAvailable ? "addressed" : "unaddressed"
    }
    return rule.some((fp) => !current.fingerprints.has(fp))
      ? "addressed"
      : "unaddressed"
  }
  const ids = prior.askRuleIds.filter(
    (id) => id !== RULE_ID && !id.startsWith("judge/")
  )
  return ids.length > 0 && ids.every((id) => !current.ruleIds.has(id))
    ? "addressed"
    : "unaddressed"
}

function similarityThreshold(ctx: RuleContext): number {
  return Math.min(
    ruleParam<number>(ctx.config, RULE_ID, "similarityThreshold"),
    MAX_SIMILARITY_THRESHOLD
  )
}

/** 比べられる相手ごとに、閾値以上に似ていれば返す。addressed で修正ありかどうかを選ぶ */
function similarPriors(
  content: string,
  priors: readonly PriorAttempt[],
  current: CurrentFindings | null,
  threshold: number,
  addressed: boolean
): SimilarAttempt[] {
  const digest = computeDigest(content)
  const out: SimilarAttempt[] = []
  for (const prior of priors) {
    if (!isComparable(prior) || prior.digest === null) continue
    // 本文がまったく同じ再提出は、所見に関わらず修正なしとみなす
    const identical =
      prior.digest.schemaVersion === digest.schemaVersion &&
      prior.digest.sha256 === digest.sha256
    const status: Addressed =
      identical || current === null
        ? "unaddressed"
        : addressedOf(prior, current)
    if (status === "skip") continue
    if ((status === "addressed") !== addressed) continue
    const similarity = digestSimilarity(digest, prior.digest)
    if (similarity !== null && similarity >= threshold) {
      out.push({ attempt: prior.attempt, similarity })
    }
  }
  return out
}

/**
 * 修正ありとみなして比較から外した相手のうち、類似度が閾値以上のもの。
 * Jev が有効なとき、前回の指摘への対処を問う対象(Jev の入力 resubmissionTargets)になる
 */
export function findAddressedButSimilar(
  content: string,
  priors: readonly PriorAttempt[],
  currentFindings: readonly Finding[],
  threshold: number
): SimilarAttempt[] {
  return similarPriors(
    content,
    priors,
    currentOf(currentFindings, true),
    Math.min(threshold, MAX_SIMILARITY_THRESHOLD),
    true
  )
}

/**
 * このルールの所見を返す。currentFindings は今回のルール層のほかの所見で、
 * null なら修正ありの判定をせず、比べられる相手をすべて比べる
 */
export function resubmissionFindings(
  artifact: Artifact,
  ctx: RuleContext,
  currentFindings: readonly Finding[] | null,
  jevAvailable = false
): Finding[] {
  const matched = similarPriors(
    artifact.content,
    ctx.priorAttempts,
    currentFindings === null ? null : currentOf(currentFindings, jevAvailable),
    similarityThreshold(ctx),
    false
  )
  if (matched.length === 0) return []

  const list = matched
    .map((m) => `試行 ${m.attempt}(類似度 ${m.similarity.toFixed(2)})`)
    .join("、")
  return [
    {
      ruleId: RULE_ID,
      severity: getSeverity(ctx.config.rules[RULE_ID], "ask"),
      message: `過去の提出と似た成果物が再提出されました: ${list}`
    }
  ]
}

export const resubmissionLoopRule: Rule = {
  id: RULE_ID,
  appliesTo: "all",
  sealed: true,
  defaultSeverity: "ask",
  check(artifact, ctx): Finding[] {
    return resubmissionFindings(artifact, ctx, null)
  }
}
