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

function hashIdentity(f: Finding, identity: string): string {
  return createHash("sha256")
    .update(`${f.ruleId}\0${f.evidence?.path ?? ""}\0${identity}`, "utf-8")
    .digest("hex")
}

/** 集約した所見(rules/registry.ts)が抜粋の間に挟む区切り */
const AGGREGATE_SEPARATOR = "\n…\n"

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
  return hashIdentity(f, identity)
}

/**
 * 所見 1 件の指紋の列。ルール層が付けた evidence.fingerprints があればそれを使う。
 * 無ければ(ルール層の外で作った所見や古い記録)、抜粋の区切りごとに指紋を作る
 */
export function findingFingerprints(f: Finding): string[] {
  if (f.evidence?.fingerprints && f.evidence.fingerprints.length > 0) {
    return f.evidence.fingerprints
  }
  return legacyFingerprints(f)
}

/** 抜粋から作る指紋の列(evidence.fingerprints より前の作り方。古い抑止の記録の照合に使う) */
export function legacyFingerprints(f: Finding): string[] {
  const excerpt = f.evidence?.excerpt
  if (f.evidence?.key !== undefined || excerpt === undefined) {
    return [findingFingerprint(f)]
  }
  return excerpt
    .split(AGGREGATE_SEPARATOR)
    .map((part) => hashIdentity(f, normalizeExcerpt(part)))
}

/**
 * 指紋の同一性の元。抜粋は、ファイルのパスがあって正規化した結果が空でないときだけ excerpt とする。
 * パスの無い抜粋の指紋は文面だけで決まり、別のファイルの同じ文面と重なるので none に倒す
 */
function identityOf(f: Finding): NonNullable<AskFindingRecord["identity"]> {
  if (f.evidence?.key !== undefined) return "key"
  const excerpt = f.evidence?.excerpt
  if (excerpt === undefined || !f.evidence?.path) return "none"
  return normalizeExcerpt(excerpt) === "" ? "none" : "excerpt"
}

/** diff の行の先頭の記号と前後の空白を外す */
function normalizeLine(line: string): string {
  return line.replace(/^[+ ]/, "").trim()
}

/**
 * 集約の前の所見に、行の全文から作った指紋を付ける。行番号を持ち、鍵を持たない所見は、
 * 抜粋(300 文字で切る)ではなく行の全文を同一性に使う。同じ指紋が重なるときは、出現の順に
 * 番号を付けて区別する(1 つ目は番号を付けない。短い行の所見では、前の作り方の指紋と同じ値になる)。
 * contentLines には伏せ字を当てた行を渡す
 */
export function attachFingerprints(
  findings: readonly Finding[],
  contentLines: readonly string[]
): Finding[] {
  const seen = new Map<string, number>()
  return findings.map((f) => {
    const line = f.evidence?.line
    const text =
      f.evidence?.key === undefined && line !== undefined
        ? contentLines[line - 1]
        : undefined
    const base =
      text !== undefined && normalizeLine(text) !== ""
        ? hashIdentity(f, normalizeLine(text))
        : findingFingerprint(f)
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    const fingerprint =
      n === 0
        ? base
        : createHash("sha256").update(`${base}#${n}`, "utf-8").digest("hex")
    return { ...f, evidence: { ...f.evidence, fingerprints: [fingerprint] } }
  })
}

const isAsk = (excludeRuleIds: readonly string[]) => (f: Finding) =>
  f.severity !== "info" && !excludeRuleIds.includes(f.ruleId)

/** ask 以上の所見の指紋の集合。除く ruleId を指定できる */
export function askFingerprints(
  findings: readonly Finding[],
  excludeRuleIds: readonly string[] = []
): string[] {
  return [
    ...new Set(
      findings.filter(isAsk(excludeRuleIds)).flatMap(findingFingerprints)
    )
  ]
}

/**
 * 1 回の評価の ask 以上の所見の記録を作る。before は Jev の前のルール層の所見、
 * after は Jev の調整の後の所見である。
 * rule は before に出て after でも ask 以上で残った所見で、Jev が info に下げた所見は残さない。
 * judge は after のうち、judge/* の所見と、before に ask 以上で出ていない ruleId の所見
 * (Jev が足した所見)である
 */
export function askFindingRecords(
  before: readonly Finding[],
  after: readonly Finding[],
  excludeRuleIds: readonly string[] = []
): AskFindingRecord[] {
  const out = new Map<string, AskFindingRecord>()
  const ask = isAsk(excludeRuleIds)
  const ruleIds = new Set(before.filter(ask).map((f) => f.ruleId))
  const kept = new Set(askFingerprints(after, excludeRuleIds))
  for (const f of before.filter(ask)) {
    for (const fingerprint of findingFingerprints(f)) {
      if (!kept.has(fingerprint)) continue
      out.set(`rule\0${fingerprint}`, {
        ruleId: f.ruleId,
        fingerprint,
        origin: "rule",
        identity: identityOf(f)
      })
    }
  }
  for (const f of after.filter(ask)) {
    if (!f.ruleId.startsWith("judge/") && ruleIds.has(f.ruleId)) continue
    for (const fingerprint of findingFingerprints(f)) {
      out.set(`judge\0${fingerprint}`, {
        ruleId: f.ruleId,
        fingerprint,
        origin: "judge",
        identity: identityOf(f)
      })
    }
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
      (r.origin === "rule" || r.origin === "judge") &&
      (r.identity === undefined ||
        r.identity === "key" ||
        r.identity === "excerpt" ||
        r.identity === "none")
  )
}
