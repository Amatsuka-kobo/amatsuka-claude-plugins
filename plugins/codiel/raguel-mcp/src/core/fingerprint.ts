/**
 * 所見の指紋: 位置(行番号)に依らず、同じ指摘を同じ値で表す。
 * 再提出の判定(common/resubmission-loop)と誤検知の裁定の抑止が使う。
 * 値は sha256 の hex なので、記録しても秘密情報を残さない。
 */

import { createHash } from "node:crypto"
import type { Finding } from "./types.js"

/** 抜粋の各行の先頭に付く `12: ` の行番号を外し、空白を詰める */
function normalizeExcerpt(excerpt: string): string {
  return excerpt
    .split("\n")
    .map((line) => line.replace(/^\d+:\s?/, "").trim())
    .filter((line) => line !== "")
    .join("\n")
}

/**
 * ルール ID・パス・同一性の鍵から指紋を作る。鍵は evidence.key を優先し、
 * 無ければ行番号を外した抜粋、それも無ければ message を使う
 */
export function findingFingerprint(f: Finding): string {
  const identity =
    f.evidence?.key ??
    (f.evidence?.excerpt !== undefined
      ? normalizeExcerpt(f.evidence.excerpt)
      : f.message)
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
