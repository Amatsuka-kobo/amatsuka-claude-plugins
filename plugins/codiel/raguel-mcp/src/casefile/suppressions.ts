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
import { sha256Hex } from "./hashchain.js"

const SUPPRESSIONS_FILE = "suppressions.jsonl"

/** 抑止しない所見。改竄の検知は成果物の懸念でなく記録の信頼の問題である */
const NEVER_SUPPRESSED = new Set(["casefile/tampered"])

const SECRETS_ID = "common/secrets"

/** 抑止の記録の 1 行。kind が suppress なら抑止、retire なら取り消し */
export type SuppressionEntry =
  | {
      kind: "suppress"
      fingerprint: string
      /** 書き写した裁定。record_outcome の false-positive だけが書く */
      ruling: "false-positive"
      ruleId: string
      evaluationId: string
      at: string
    }
  | {
      kind: "retire"
      /** 取り消す対象。evaluationId か fingerprint のどちらか */
      evaluationId?: string
      fingerprint?: string
      reason: string
      at: string
    }

/** 鎖の 1 行。prev は前の行の hash(最初の行は "none")、hash はこの行の中身と prev のハッシュ */
type ChainedEntry = SuppressionEntry & { prev: string; hash: string }

const CHAIN_SEED = "none"

function entryHash(entry: SuppressionEntry, prev: string): string {
  // キーの順を固定して畳み込む(JSON.stringify の順はオブジェクトの作り方に依存するため)
  const fields = Object.keys(entry)
    .sort()
    .map((k) => `${k}=${JSON.stringify((entry as Record<string, unknown>)[k])}`)
  return sha256Hex(["raguel-suppress-v1", prev, ...fields].join("|"))
}

/** 抑止の記録を読み、鎖を確かめた結果 */
export interface SuppressionLog {
  entries: SuppressionEntry[]
  /** 鎖が途中で切れている(行の書き換え・削除・差し込み)。切れていたら抑止を使わない */
  tampered: boolean
  /** 署名の無い行(鎖の形になる前の記録や手で足した行)の数。使わない */
  unsigned: number
  /** 次に足す行の prev */
  head: string
}

export function readSuppressionLog(projectDir: string): SuppressionLog {
  const file = path.join(projectDir, SUPPRESSIONS_FILE)
  const log0: SuppressionLog = {
    entries: [],
    tampered: false,
    unsigned: 0,
    head: CHAIN_SEED
  }
  if (!fs.existsSync(file)) return log0
  let head = CHAIN_SEED
  for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
    if (!line.trim()) continue
    let raw: Partial<ChainedEntry> | null
    try {
      raw = JSON.parse(line) as Partial<ChainedEntry> | null
    } catch {
      log0.tampered = true
      continue
    }
    if (typeof raw?.hash !== "string" || typeof raw.prev !== "string") {
      log0.unsigned++
      continue
    }
    const { hash, prev, ...entry } = raw as ChainedEntry
    if (prev !== head || entryHash(entry as SuppressionEntry, prev) !== hash) {
      log0.tampered = true
    }
    head = hash
    log0.entries.push(entry as SuppressionEntry)
  }
  log0.head = head
  if (log0.tampered) {
    log.warn("suppressions.jsonl の鎖が切れている。抑止を使わない", { file })
  }
  if (log0.unsigned > 0) {
    log.warn("suppressions.jsonl の署名の無い行を使わない", {
      file,
      unsigned: log0.unsigned
    })
  }
  return log0
}

function appendEntries(
  projectDir: string,
  entries: readonly SuppressionEntry[]
): void {
  if (entries.length === 0) return
  fs.mkdirSync(projectDir, { recursive: true })
  let prev = readSuppressionLog(projectDir).head
  const lines = entries.map((entry) => {
    const hash = entryHash(entry, prev)
    const line = JSON.stringify({ ...entry, prev, hash })
    prev = hash
    return line
  })
  fs.appendFileSync(
    path.join(projectDir, SUPPRESSIONS_FILE),
    `${lines.join("\n")}\n`,
    "utf-8"
  )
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
  const at = new Date().toISOString()
  appendEntries(
    projectDir,
    records.map((r) => ({
      kind: "suppress" as const,
      fingerprint: r.fingerprint,
      ruling: "false-positive" as const,
      ruleId: r.ruleId,
      evaluationId,
      at
    }))
  )
  return records.length
}

/** 抑止を取り消す行を足す。evaluationId か fingerprint のどちらかを渡す */
export function retireSuppressions(
  projectDir: string,
  target: { evaluationId?: string; fingerprint?: string },
  reason: string
): number {
  const active = listSuppressions(projectDir, false)
  const hit = active.filter(
    (s) =>
      (target.evaluationId !== undefined &&
        s.evaluationId === target.evaluationId) ||
      (target.fingerprint !== undefined && s.fingerprint === target.fingerprint)
  )
  if (hit.length === 0) return 0
  appendEntries(projectDir, [
    { kind: "retire", ...target, reason, at: new Date().toISOString() }
  ])
  return hit.length
}

export interface SuppressionListing {
  fingerprint: string
  ruleId: string
  evaluationId: string
  at: string
  retiredAt: string | null
}

/** 抑止の一覧。includeRetired が偽なら取り消したものを含めない */
export function listSuppressions(
  projectDir: string,
  includeRetired: boolean
): SuppressionListing[] {
  const { entries } = readSuppressionLog(projectDir)
  const out: SuppressionListing[] = []
  for (const e of entries) {
    if (e.kind === "suppress") {
      out.push({
        fingerprint: e.fingerprint,
        ruleId: e.ruleId,
        evaluationId: e.evaluationId,
        at: e.at,
        retiredAt: null
      })
      continue
    }
    for (const s of out) {
      if (s.retiredAt !== null) continue
      if (
        (e.evaluationId !== undefined && s.evaluationId === e.evaluationId) ||
        (e.fingerprint !== undefined && s.fingerprint === e.fingerprint)
      )
        s.retiredAt = e.at
    }
  }
  return includeRetired ? out : out.filter((s) => s.retiredAt === null)
}

/**
 * 抑止の指紋の集合。取り消した抑止と、overruled が真を返す評価(outcomes.jsonl に残る、その評価の
 * 最新の裁定が false-positive でない評価)の抑止は使わない。裁定の行が保存期間で outcomes.jsonl から
 * 消えても、抑止は残す。鎖が切れていたら、抑止を 1 件も使わず tampered を返す
 */
export function readSuppressions(
  projectDir: string,
  overruled: (evaluationId: string) => boolean
): { fingerprints: Set<string>; tampered: boolean; unsigned: number } {
  const log1 = readSuppressionLog(projectDir)
  if (log1.tampered) {
    return { fingerprints: new Set(), tampered: true, unsigned: log1.unsigned }
  }
  const fingerprints = new Set(
    listSuppressions(projectDir, false)
      .filter((s) => !overruled(s.evaluationId))
      .map((s) => s.fingerprint)
  )
  return { fingerprints, tampered: false, unsigned: log1.unsigned }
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
