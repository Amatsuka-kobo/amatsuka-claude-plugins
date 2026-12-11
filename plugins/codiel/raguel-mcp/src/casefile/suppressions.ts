/**
 * 誤検知の裁定の抑止(Issue #351)。record_outcome の false-positive で裁定した評価の
 * ask 以上の所見の指紋を、プロジェクトのケースファイルの置き場の suppressions.jsonl に残し、
 * 以後の評価で指紋が一致した所見を info に下げる。
 * 古いケースファイルは保存期間で消えるので、裁定の時点で指紋を書き写す。
 * 誤った裁定で抑止された秘密情報は、Codiel の review フェーズの security の観点で拾う前提である。
 */

import fs from "node:fs"
import path from "node:path"
import { findingFingerprints } from "../core/fingerprint.js"
import { log } from "../core/log.js"
import type { AskFindingRecord, Finding } from "../core/types.js"

const SUPPRESSIONS_FILE = "suppressions.jsonl"

/** 抑止しない所見。改竄の検知は成果物の懸念でなく記録の信頼の問題である */
const NEVER_SUPPRESSED = new Set(["casefile/tampered"])

const SECRETS_ID = "common/secrets"

export interface SuppressionRecord {
  fingerprint: string
  ruleId: string
  evaluationId: string
  at: string
}

/**
 * 裁定した評価の記録のうち、抑止に使えるものを選ぶ。
 * - Jev の所見(origin: judge)は、問いの全体を黙らせるので使わない
 * - 同一性が none(ルール ID とパスだけ)の所見は、ルールの全体を黙らせるので使わない
 * - common/secrets は、伏せ字の抜粋だと別の値と指紋が重なるので、鍵のある所見だけを使う
 */
export function suppressibleRecords(
  records: readonly AskFindingRecord[]
): AskFindingRecord[] {
  return records.filter(
    (r) =>
      r.origin === "rule" &&
      !NEVER_SUPPRESSED.has(r.ruleId) &&
      (r.identity === "key" ||
        (r.identity === "excerpt" && r.ruleId !== SECRETS_ID))
  )
}

export function appendSuppressions(
  projectDir: string,
  records: readonly AskFindingRecord[],
  evaluationId: string
): number {
  if (records.length === 0) return 0
  const at = new Date().toISOString()
  fs.mkdirSync(projectDir, { recursive: true })
  const lines = records.map((r) =>
    JSON.stringify({
      fingerprint: r.fingerprint,
      ruleId: r.ruleId,
      evaluationId,
      at
    } satisfies SuppressionRecord)
  )
  fs.appendFileSync(
    path.join(projectDir, SUPPRESSIONS_FILE),
    `${lines.join("\n")}\n`,
    "utf-8"
  )
  return records.length
}

/** 抑止の指紋の集合。読めない行は warn を出して飛ばす */
export function readSuppressions(projectDir: string): Set<string> {
  const file = path.join(projectDir, SUPPRESSIONS_FILE)
  if (!fs.existsSync(file)) return new Set()
  const out = new Set<string>()
  for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as Partial<SuppressionRecord>
      if (typeof r.fingerprint === "string") out.add(r.fingerprint)
    } catch {
      log.warn("suppressions.jsonl の読めない行を飛ばした", { file })
    }
  }
  return out
}

export const SUPPRESSED_PREFIX = "誤検知の裁定で抑止した: "

/**
 * ask 以上の所見のうち、指紋がすべて抑止の集合にあるものを info に下げる。
 * 集約した所見は、抜粋の区切りごとの指紋がすべて抑止されているときだけ下げる
 */
export function applySuppressions(
  findings: readonly Finding[],
  suppressed: ReadonlySet<string>
): { findings: Finding[]; count: number } {
  if (suppressed.size === 0) return { findings: [...findings], count: 0 }
  let count = 0
  const out = findings.map((f) => {
    if (f.severity === "info" || NEVER_SUPPRESSED.has(f.ruleId)) return f
    if (!findingFingerprints(f).every((fp) => suppressed.has(fp))) return f
    count++
    return {
      ...f,
      severity: "info" as const,
      message: `${SUPPRESSED_PREFIX}${f.message}`
    }
  })
  return { findings: out, count }
}
