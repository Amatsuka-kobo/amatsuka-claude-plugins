/**
 * 誤検知の裁定の抑止(Issue #351)。record_outcome の false-positive で裁定した評価の
 * ask 以上の所見の指紋を、プロジェクトのケースファイルの置き場の suppressions.jsonl に残し、
 * 以後の評価で指紋が一致した所見を info に下げる。
 * 古いケースファイルは保存期間で消えるので、裁定の時点で指紋を書き写す。
 * 誤った裁定で抑止された秘密情報は、Codiel の review フェーズの security の観点で拾う前提である。
 */

import fs from "node:fs"
import path from "node:path"
import { findingFingerprints, legacyFingerprints } from "../core/fingerprint.js"
import { log } from "../core/log.js"
import {
  type AskFindingRecord,
  type Finding,
  MAX_EXCERPT_LENGTH
} from "../core/types.js"

const SUPPRESSIONS_FILE = "suppressions.jsonl"

/** 抑止しない所見。改竄の検知は成果物の懸念でなく記録の信頼の問題である */
const NEVER_SUPPRESSED = new Set(["casefile/tampered"])

const SECRETS_ID = "common/secrets"

export interface SuppressionRecord {
  fingerprint: string
  /** 書き写した裁定。record_outcome の false-positive だけが書く */
  ruling: "false-positive"
  ruleId: string
  evaluationId: string
  at: string
}

/**
 * 裁定した評価の記録のうち、抑止に使えるものを選ぶ。
 * - Jev の所見(origin: judge)は、問いの全体を黙らせるので使わない
 * - 同一性が none の所見は使わない。ルール ID とパスだけの指紋はルールの全体を、
 *   パスの無い抜粋の指紋は別のファイルの同じ文面を黙らせるためである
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
      ruling: "false-positive",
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

/**
 * 抑止の指紋の集合。ruling が false-positive の行だけを使う。overruled が真を返す行
 * (outcomes.jsonl に残る、その評価の最新の裁定が false-positive でない行)と、読めない行は使わない。
 * 裁定の行が保存期間で outcomes.jsonl から消えても、抑止は残す
 */
export function readSuppressions(
  projectDir: string,
  overruled: (evaluationId: string) => boolean
): Set<string> {
  const file = path.join(projectDir, SUPPRESSIONS_FILE)
  if (!fs.existsSync(file)) return new Set()
  const out = new Set<string>()
  for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as Partial<SuppressionRecord> | null
      if (
        typeof r?.fingerprint === "string" &&
        r.ruling === "false-positive" &&
        typeof r.evaluationId === "string" &&
        !overruled(r.evaluationId)
      )
        out.add(r.fingerprint)
    } catch {
      log.warn("suppressions.jsonl の読めない行を飛ばした", { file })
    }
  }
  return out
}

export const SUPPRESSED_PREFIX = "誤検知の裁定で抑止した: "

/**
 * ask 以上の所見のうち、指紋がすべて抑止の集合にあるものを info に下げる。
 * 集約した所見は、抜粋の区切りごとの指紋がすべて抑止されていて、件数が指紋の数を超えない
 * ときだけ下げる
 */
export function applySuppressions(
  findings: readonly Finding[],
  suppressed: ReadonlySet<string>
): { findings: Finding[]; count: number } {
  if (suppressed.size === 0) return { findings: [...findings], count: 0 }
  let count = 0
  const out = findings.map((f) => {
    if (f.severity === "info" || NEVER_SUPPRESSED.has(f.ruleId)) return f
    const fps = findingFingerprints(f)
    // 集約した所見は抜粋を先頭の数か所に切るので、件数が指紋の数より多いと、
    // 指紋の無い残りの箇所(後から足した違反)まで下げてしまう
    if ((f.evidence?.lines?.length ?? 1) > fps.length) return f
    // 指紋の作り方を行の全文に変える前の記録(抜粋から作った指紋)も、1 件だけの所見なら照合する
    // 抜粋が切り詰められていない 1 件の所見だけに当てる(長い行は先頭が同じ別の行と重なる)
    const excerpt = f.evidence?.excerpt ?? ""
    const legacy =
      fps.length === 1 &&
      (f.evidence?.lines?.length ?? 1) <= 1 &&
      excerpt.length < MAX_EXCERPT_LENGTH
        ? legacyFingerprints(f)
        : []
    const matched =
      fps.every((fp) => suppressed.has(fp)) ||
      (legacy.length === 1 && suppressed.has(legacy[0]))
    if (!matched) return f
    count++
    return {
      ...f,
      severity: "info" as const,
      message: `${SUPPRESSED_PREFIX}${f.message}`
    }
  })
  return { findings: out, count }
}
