/**
 * 誤検知の裁定の抑止(Issue #351)。record_outcome の false-positive で裁定した評価の
 * ask 以上の所見の指紋を、プロジェクトのケースファイルの置き場の suppressions.jsonl に残し、
 * 以後の評価で指紋が一致した所見を info に下げる。
 * 古いケースファイルは保存期間で消えるので、裁定の時点で指紋を書き写す。
 * 誤った裁定で抑止された秘密情報は、Codiel の review フェーズの security の観点で拾う前提である。
 */

import { randomUUID } from "node:crypto"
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

/** 記録の 1 行。line は 1 始まりの行番号 */
export type SuppressionRow =
  | { line: number; status: "signed"; entry: SuppressionEntry }
  | {
      line: number
      status: "unsigned"
      entry: SuppressionEntry | null
      raw: string
    }
  | { line: number; status: "broken"; raw: string }

/** 抑止の記録を読み、鎖を確かめた結果 */
export interface SuppressionLog {
  /** 署名の付いた、形の正しい行。鎖が切れていても読める行はすべて入れる */
  entries: SuppressionEntry[]
  /** ファイルの全行(空行を除く)を順に */
  rows: SuppressionRow[]
  /** 鎖が途中で切れている(行の書き換え・削除・差し込み・壊れた行)。切れていたら抑止を使わない */
  tampered: boolean
  /** 鎖が切れた行(prev か hash が合わない行と、壊れた行)の行番号 */
  breaks: number[]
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
    rows: [],
    tampered: false,
    breaks: [],
    unsigned: 0,
    head: CHAIN_SEED,
    danglingTail: false
  }
  if (!fs.existsSync(file)) return out
  const text = fs.readFileSync(file, "utf-8")
  out.danglingTail = text.length > 0 && !text.endsWith("\n")
  let head = CHAIN_SEED
  const lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? ""
    const line = i + 1
    if (!raw.trim()) continue
    let obj: unknown
    try {
      obj = JSON.parse(raw)
    } catch {
      obj = null
    }
    if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
      out.rows.push({ line, status: "broken", raw })
      out.breaks.push(line)
      continue
    }
    const o = obj as Partial<ChainedEntry>
    if (typeof o.hash !== "string" || typeof o.prev !== "string") {
      out.unsigned++
      // 鎖の形になる前の行(kind を持たない)は、抑止の行として読む
      const legacy = { kind: "suppress", ...o } as Partial<SuppressionEntry>
      out.rows.push({
        line,
        status: "unsigned",
        entry: isEntry(legacy) ? legacy : null,
        raw
      })
      continue
    }
    const { hash, prev, ...entry } = o as ChainedEntry
    if (!isEntry(entry) || prev !== head || entryHash(entry, prev) !== hash) {
      out.breaks.push(line)
    }
    head = hash
    if (isEntry(entry)) {
      out.entries.push(entry)
      out.rows.push({ line, status: "signed", entry })
    } else {
      out.rows.push({ line, status: "broken", raw })
    }
  }
  out.tampered = out.breaks.length > 0
  out.head = head
  if (out.tampered) {
    log.warn("suppressions.jsonl の鎖が切れている。抑止を使わない", {
      file,
      breaks: out.breaks
    })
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

// 時計の補正(WSL2 など)で生きたロックを古いと見誤らないよう、ロックの中の処理(数 ms)より十分長くとる
const LOCK_STALE_MS = 60_000

/**
 * 署名の無い行の長さの上限。一覧ではこの長さで切って返すので、超える行は人が全体を
 * 確かめられない。作り直しでも取り込まない
 */
export const UNSIGNED_RAW_MAX = 500
const LOCK_WAIT_MS = 5_000

/**
 * 記録の読み書きを、プロセスをまたいだ排他で行う(並行するサブの MCP サーバーが同じ置き場に書くため)。
 * ロックのファイルには所有者の印を書き、外すときは自分の印のときだけ消す。
 * 60 秒より古いロックは、落ちたプロセスの残りとして rename で 1 者だけが外す
 */
function withLock<T>(projectDir: string, fn: () => T): T {
  fs.mkdirSync(projectDir, { recursive: true })
  const lock = path.join(projectDir, `${SUPPRESSIONS_FILE}.lock`)
  const token = `${process.pid}-${randomUUID()}`
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      fs.writeFileSync(lock, token, { flag: "wx" })
      break
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
    }
    let stale = false
    try {
      stale = Date.now() - fs.lstatSync(lock).mtimeMs > LOCK_STALE_MS
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err
    }
    if (stale) {
      const aside = `${lock}.stale-${token}`
      try {
        fs.renameSync(lock, aside)
        fs.rmSync(aside, { force: true })
      } catch {
        // 他のプロセスが先に外した
      }
      continue
    }
    if (Date.now() > deadline) {
      throw new Error(`${lock} のロックを取れない`)
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
  }
  try {
    return fn()
  } finally {
    try {
      if (fs.readFileSync(lock, "utf-8") === token) fs.rmSync(lock)
    } catch {
      // 既に外されている
    }
  }
}

/** ロックの中で呼ぶ。current はロックの中で読んだ記録 */
function appendEntries(
  projectDir: string,
  entries: readonly SuppressionEntry[],
  current: SuppressionLog
): void {
  if (entries.length === 0) return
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
  if (records.length === 0) return { count: 0, tampered: false }
  return withLock(projectDir, () =>
    appendSuppressionsLocked(projectDir, records, evaluationId)
  )
}

function appendSuppressionsLocked(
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
  return withLock(projectDir, () =>
    retireSuppressionsLocked(projectDir, target, reason)
  )
}

function retireSuppressionsLocked(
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

export function listFromLog(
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

export interface RepairResult {
  kept: number
  adopted: number
  dropped: number
  /** 作り直す前に鎖が切れていた行の行番号 */
  breaks: number[]
  /** 作り直す前のファイルを残したパス */
  backup: string | null
}

/**
 * 鎖を作り直す(保守用。人が list_suppressions で記録を確かめた後に呼ぶ)。
 * 元のファイルを suppressions.jsonl.bak-<時刻> に残し、読める署名付きの行を元の順に署名し直す。
 * includeUnsigned が真なら、署名の無い抑止の行も元の位置で取り込む。偽なら署名の無い行はそのまま残す。
 * 壊れた行は捨てる
 */
export function repairSuppressions(
  projectDir: string,
  includeUnsigned: boolean
): RepairResult {
  const file = path.join(projectDir, SUPPRESSIONS_FILE)
  if (!fs.existsSync(file)) {
    return { kept: 0, adopted: 0, dropped: 0, breaks: [], backup: null }
  }
  return withLock(projectDir, () => {
    const current = readSuppressionLog(projectDir)
    const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`
    fs.copyFileSync(file, backup)
    const out: string[] = []
    let head = CHAIN_SEED
    let kept = 0
    let adopted = 0
    let dropped = 0
    for (const row of current.rows) {
      if (row.status === "broken") {
        dropped++
        continue
      }
      if (
        row.status === "unsigned" &&
        !(includeUnsigned && row.entry && row.raw.length <= UNSIGNED_RAW_MAX)
      ) {
        if (includeUnsigned) dropped++
        else out.push(row.raw)
        continue
      }
      const entry = row.entry as SuppressionEntry
      const [line] = chainLines([entry], head)
      head = JSON.parse(line as string).hash
      out.push(line as string)
      if (row.status === "signed") kept++
      else adopted++
    }
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, out.length > 0 ? `${out.join("\n")}\n` : "", "utf-8")
    fs.renameSync(tmp, file)
    return { kept, adopted, dropped, breaks: current.breaks, backup }
  })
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
