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
  /** 署名の付いた、形の正しい行。鎖が切れていても読める行はすべて入れる */
  entries: SuppressionEntry[]
  /** 署名の無い、形の正しい抑止の行(鎖の形になる前の記録や手で足した行)。使わない */
  unsignedEntries: SuppressionEntry[]
  /** 鎖が途中で切れている(行の書き換え・削除・差し込み・壊れた行)。切れていたら抑止を使わない */
  tampered: boolean
  /** 署名の無い行の数 */
  unsigned: number
  /** 次に足す行の prev */
  head: string
  /** ファイルが改行で終わっていない(書き込みの途中で落ちた断片がある) */
  danglingTail: boolean
}

function isEntry(e: Partial<SuppressionEntry> | null): e is SuppressionEntry {
  if (!e || typeof e.at !== "string") return false
  if (e.kind === "suppress") {
    return (
      typeof e.fingerprint === "string" &&
      e.ruling === "false-positive" &&
      typeof e.ruleId === "string" &&
      typeof e.evaluationId === "string"
    )
  }
  if (e.kind === "retire") {
    return (
      typeof e.reason === "string" &&
      (typeof e.evaluationId === "string" || typeof e.fingerprint === "string")
    )
  }
  return false
}

export function readSuppressionLog(projectDir: string): SuppressionLog {
  const file = path.join(projectDir, SUPPRESSIONS_FILE)
  const out: SuppressionLog = {
    entries: [],
    unsignedEntries: [],
    tampered: false,
    unsigned: 0,
    head: CHAIN_SEED,
    danglingTail: false
  }
  if (!fs.existsSync(file)) return out
  const text = fs.readFileSync(file, "utf-8")
  out.danglingTail = text.length > 0 && !text.endsWith("\n")
  let head = CHAIN_SEED
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    let raw: Partial<ChainedEntry> | null
    try {
      raw = JSON.parse(line) as Partial<ChainedEntry> | null
    } catch {
      out.tampered = true
      continue
    }
    if (typeof raw?.hash !== "string" || typeof raw.prev !== "string") {
      out.unsigned++
      // 鎖の形になる前の行(kind を持たない)も、抑止の行として読む
      const legacy = { kind: "suppress", ...raw } as Partial<SuppressionEntry>
      if (isEntry(legacy)) out.unsignedEntries.push(legacy)
      continue
    }
    const { hash, prev, ...entry } = raw as ChainedEntry
    if (!isEntry(entry) || prev !== head || entryHash(entry, prev) !== hash) {
      out.tampered = true
    }
    head = hash
    if (isEntry(entry)) out.entries.push(entry)
  }
  out.head = head
  if (out.tampered) {
    log.warn("suppressions.jsonl の鎖が切れている。抑止を使わない", { file })
  }
  if (out.unsigned > 0) {
    log.warn("suppressions.jsonl の署名の無い行を使わない", {
      file,
      unsigned: out.unsigned
    })
  }
  return out
}

function chainLines(
  entries: readonly SuppressionEntry[],
  head: string
): string[] {
  let prev = head
  return entries.map((entry) => {
    const hash = entryHash(entry, prev)
    const line = JSON.stringify({ ...entry, prev, hash })
    prev = hash
    return line
  })
}

function appendEntries(
  projectDir: string,
  entries: readonly SuppressionEntry[],
  current: SuppressionLog
): void {
  if (entries.length === 0) return
  fs.mkdirSync(projectDir, { recursive: true })
  // 改行で終わっていない断片の後ろに続けると、断片と新しい行が 1 行に繋がるので改行を挟む
  const lead = current.danglingTail ? "\n" : ""
  fs.appendFileSync(
    path.join(projectDir, SUPPRESSIONS_FILE),
    `${lead}${chainLines(entries, current.head).join("\n")}\n`,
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

/** 書き込みの結果。鎖が切れていれば、書いた行は使われない */
export interface WriteResult {
  count: number
  /** 鎖が切れていて、書いた行が評価で使われない */
  tampered: boolean
}

/**
 * 抑止の行を足す。同じ評価で既に有効な同じ指紋は足さない(同じ評価を 2 回裁定したとき)
 */
export function appendSuppressions(
  projectDir: string,
  records: readonly AskFindingRecord[],
  evaluationId: string
): WriteResult {
  const current = readSuppressionLog(projectDir)
  const active = new Set(
    listFromLog(current, false)
      .filter((s) => s.evaluationId === evaluationId)
      .map((s) => s.fingerprint)
  )
  const at = new Date().toISOString()
  const fresh = [...new Map(records.map((r) => [r.fingerprint, r])).values()]
    .filter((r) => !active.has(r.fingerprint))
    .map((r) => ({
      kind: "suppress" as const,
      fingerprint: r.fingerprint,
      ruling: "false-positive" as const,
      ruleId: r.ruleId,
      evaluationId,
      at
    }))
  appendEntries(projectDir, fresh, current)
  return { count: fresh.length, tampered: current.tampered }
}

/**
 * 抑止を取り消す行を足す。evaluationId か fingerprint のどちらかを渡す。
 * stillSuppressed は、取り消した指紋のうち、別の評価の裁定で抑止が残るもの
 */
export function retireSuppressions(
  projectDir: string,
  target: { evaluationId?: string; fingerprint?: string },
  reason: string
): WriteResult & { stillSuppressed: string[] } {
  const current = readSuppressionLog(projectDir)
  const active = listFromLog(current, false)
  const matches = (s: SuppressionListing) =>
    (target.evaluationId !== undefined &&
      s.evaluationId === target.evaluationId) ||
    (target.fingerprint !== undefined && s.fingerprint === target.fingerprint)
  const hit = active.filter(matches)
  if (hit.length === 0) {
    return { count: 0, tampered: current.tampered, stillSuppressed: [] }
  }
  appendEntries(
    projectDir,
    [{ kind: "retire", ...target, reason, at: new Date().toISOString() }],
    current
  )
  const remaining = new Set(
    active.filter((s) => !matches(s)).map((s) => s.fingerprint)
  )
  return {
    count: hit.length,
    tampered: current.tampered,
    stillSuppressed: [
      ...new Set(hit.map((s) => s.fingerprint).filter((f) => remaining.has(f)))
    ]
  }
}

export interface SuppressionListing {
  fingerprint: string
  ruleId: string
  evaluationId: string
  at: string
  retiredAt: string | null
}

function listFromLog(
  log1: Pick<SuppressionLog, "entries">,
  includeRetired: boolean
): SuppressionListing[] {
  const out: SuppressionListing[] = []
  for (const e of log1.entries) {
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

/** 抑止の一覧。includeRetired が偽なら取り消したものを含めない */
export function listSuppressions(
  projectDir: string,
  includeRetired: boolean
): SuppressionListing[] {
  return listFromLog(readSuppressionLog(projectDir), includeRetired)
}

/**
 * 鎖を作り直す(保守用。人が記録を確かめた後に呼ぶ)。読める署名付きの行を順に残して署名し直す。
 * includeUnsigned が真なら、署名の無い抑止の行も取り込む(鎖の形になる前の記録の移行)。
 * 壊れた行は捨てる
 */
export function repairSuppressions(
  projectDir: string,
  includeUnsigned: boolean
): { kept: number; adopted: number; dropped: number } {
  const current = readSuppressionLog(projectDir)
  const file = path.join(projectDir, SUPPRESSIONS_FILE)
  if (!fs.existsSync(file)) return { kept: 0, adopted: 0, dropped: 0 }
  const adopted = includeUnsigned ? current.unsignedEntries : []
  // 署名の無い行は、鎖の形になる前の記録として先頭に置く
  const entries = [...adopted, ...current.entries]
  const lines = fs
    .readFileSync(file, "utf-8")
    .split("\n")
    .filter((l) => l.trim() !== "").length
  const tmp = `${file}.tmp`
  fs.writeFileSync(
    tmp,
    entries.length > 0 ? `${chainLines(entries, CHAIN_SEED).join("\n")}\n` : "",
    "utf-8"
  )
  fs.renameSync(tmp, file)
  return {
    kept: current.entries.length,
    adopted: adopted.length,
    dropped: lines - entries.length
  }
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
    listFromLog(log1, false)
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
    const matched = fps.every((fp) => suppressed.has(fp))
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
