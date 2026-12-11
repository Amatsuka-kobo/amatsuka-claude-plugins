/**
 * 所見の指紋: 位置(行番号)や件数に依らず、同じ指摘を同じ値で表す。
 * 再提出の判定(common/resubmission-loop)と誤検知の裁定の抑止が使う。
 * 値は sha256 の hex なので、記録しても抜粋の文字列を残さない。
 */

import { createHash } from "node:crypto"
import type { AskFindingRecord, Finding } from "./types.js"

const LINE_NUMBER_PREFIX = /^\d+: /

/**
 * 抜粋を比べる形にそろえる。すべての行が `12: ` の行番号で始まる抜粋(common/secrets など)
 * だけは行番号を外す。空白を詰め、空行を除く
 */
function normalizeExcerpt(excerpt: string): string {
  const lines = excerpt.split("\n").filter((line) => line.trim() !== "")
  const numbered =
    lines.length > 0 && lines.every((line) => LINE_NUMBER_PREFIX.test(line))
  return lines
    .map((line) => (numbered ? line.replace(LINE_NUMBER_PREFIX, "") : line))
    .map((line) => line.trim())
    .join("\n")
}

/**
 * ルール ID・パス・同一性の鍵から指紋を作る。鍵は evidence.key を優先し、無ければ
 * 行番号を外した抜粋を使う。どちらも無い所見はルール ID とパスだけで作る。
 * message は件数や Jev の確率を含み、同じ指摘でも変わるので使わない
 */
export function findingFingerprint(f: Finding): string {
  const identity =
    f.evidence?.key ??
    (f.evidence?.excerpt !== undefined
      ? normalizeExcerpt(f.evidence.excerpt)
      : "")
  return createHash("sha256")
    .update(`${f.ruleId}\0${f.evidence?.path ?? ""}\0${identity}`, "utf-8")
    .digest("hex")
}

/** ask 以上の所見の指紋の集合。除く ruleId を指定できる */
export function askFingerprints(
  findings: readonly Finding[],
  excludeRuleIds: readonly string[] = []
): string[] {
  return [
    ...new Set(
      findings
        .filter(
          (f) => f.severity !== "info" && !excludeRuleIds.includes(f.ruleId)
        )
        .map(findingFingerprint)
    )
  ]
}

/**
 * 1 回の評価の ask 以上の所見の記録を作る。before は Jev の前のルール層の所見、
 * after は Jev の調整の後の所見である。after のうち、judge/* の所見と、before に
 * ask 以上で出ていない ruleId の所見(Jev が足した所見)を judge として残す
 */
export function askFindingRecords(
  before: readonly Finding[],
  after: readonly Finding[],
  excludeRuleIds: readonly string[] = []
): AskFindingRecord[] {
  const out = new Map<string, AskFindingRecord>()
  const ask = (f: Finding) =>
    f.severity !== "info" && !excludeRuleIds.includes(f.ruleId)
  const ruleIds = new Set(before.filter(ask).map((f) => f.ruleId))
  for (const f of before.filter(ask)) {
    const fingerprint = findingFingerprint(f)
    out.set(`rule\0${fingerprint}`, {
      ruleId: f.ruleId,
      fingerprint,
      origin: "rule"
    })
  }
  for (const f of after.filter(ask)) {
    if (!f.ruleId.startsWith("judge/") && ruleIds.has(f.ruleId)) continue
    const fingerprint = findingFingerprint(f)
    out.set(`judge\0${fingerprint}`, {
      ruleId: f.ruleId,
      fingerprint,
      origin: "judge"
    })
  }
  return [...out.values()]
}

/** 01-rules.json から読んだ値が AskFindingRecord の列なら返す。形が違う要素は外す */
export function parseAskFindingRecords(
  raw: unknown
): AskFindingRecord[] | null {
  if (!Array.isArray(raw)) return null
  return raw.filter(
    (r): r is AskFindingRecord =>
      typeof r === "object" &&
      r !== null &&
      typeof r.ruleId === "string" &&
      typeof r.fingerprint === "string" &&
      (r.origin === "rule" || r.origin === "judge")
  )
}
