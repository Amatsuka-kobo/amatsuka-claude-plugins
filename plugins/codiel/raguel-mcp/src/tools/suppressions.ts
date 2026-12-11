import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { CaseStore } from "../casefile/store.js"
import {
  listFromLog,
  type RepairResult,
  readSuppressionLog,
  repairSuppressions,
  retireSuppressions,
  type SuppressionEntry,
  type SuppressionListing,
  UNSIGNED_RAW_MAX
} from "../casefile/suppressions.js"
import { log } from "../core/log.js"
import type { PipelineDeps } from "../core/pipeline.js"
import { toResponse } from "./shared.js"

export const listSuppressionsInput = z.strictObject({
  includeRetired: z
    .boolean()
    .optional()
    .describe("取り消した抑止も含めるか。既定は false")
})

export const retireSuppressionInput = z.strictObject({
  evaluationId: z
    .string()
    .min(1)
    .optional()
    .describe("この評価の裁定で書き写した抑止をすべて取り消す"),
  fingerprint: z
    .string()
    .min(1)
    .optional()
    .describe("この指紋の抑止を取り消す"),
  reason: z.string().trim().min(1).max(500).describe("取り消す理由")
})

export const repairSuppressionsInput = z.strictObject({
  includeUnsigned: z
    .boolean()
    .describe(
      "署名の無い抑止の行(鎖の形になる前の記録や手で足した行)も取り込むか。人が記録を確かめてから true にする"
    )
})

const TAMPERED_WARNING =
  "抑止の記録の鎖が切れているので、抑止は使われない。記録を確かめ、repair_suppressions で鎖を作り直す"

function storeOf(deps: PipelineDeps): CaseStore | { error: string } {
  const rt = deps.runtime()
  if (!rt.ok) return { error: `設定(${rt.path})を読み込めない: ${rt.error}` }
  return new CaseStore(rt.runtime.loaded.config, deps.projectRoot)
}

/**
 * 誤検知の抑止の一覧(Issue #387)。effective は、鎖が切れておらず、取り消されておらず、
 * 裁定が覆されていない(評価で実際に使われる)抑止か
 */
export function handleListSuppressions(
  args: { includeRetired?: boolean },
  deps: PipelineDeps
):
  | {
      suppressions: (SuppressionListing & { effective: boolean })[]
      tampered: boolean
      /** 鎖が切れた行の行番号 */
      breaks: number[]
      /** 署名の無い行。repair_suppressions(includeUnsigned: true)で取り込む前に確かめる */
      unsignedRows: {
        line: number
        entry: SuppressionEntry | null
        raw: string
        truncated: boolean
        length: number
      }[]
    }
  | { error: string } {
  const store = storeOf(deps)
  if ("error" in store) return store
  const log1 = readSuppressionLog(store.projectDir)
  const { tampered, breaks } = log1
  const unsignedRows = log1.rows.flatMap((r) =>
    r.status === "unsigned"
      ? [
          {
            line: r.line,
            // 取り込まれる値そのもの。取り込めない行と長すぎる行は null(作り直しでも取り込まない)
            entry: r.raw.length <= UNSIGNED_RAW_MAX ? r.entry : null,
            raw: r.raw.slice(0, UNSIGNED_RAW_MAX),
            truncated: r.raw.length > UNSIGNED_RAW_MAX,
            length: r.raw.length
          }
        ]
      : []
  )
  const suppressions = listFromLog(log1, args.includeRetired ?? false).map(
    (s) => {
      const outcome = store.lookupOutcome(s.evaluationId)
      const overruled =
        outcome !== undefined && outcome.ruling !== "false-positive"
      return {
        ...s,
        effective: !tampered && s.retiredAt === null && !overruled
      }
    }
  )
  return { suppressions, tampered, breaks, unsignedRows }
}

/** 誤検知の抑止を取り消す。記録の行は消さず、取り消しの行を鎖に足す */
export function handleRetireSuppression(
  args: { evaluationId?: string; fingerprint?: string; reason: string },
  deps: PipelineDeps
):
  | { retired: number; stillSuppressed: string[]; warning?: string }
  | { retired: 0; reason: string } {
  const { evaluationId, fingerprint, reason } = args
  if ((evaluationId === undefined) === (fingerprint === undefined)) {
    return {
      retired: 0,
      reason: "evaluationId か fingerprint のどちらか一方を渡す"
    }
  }
  const store = storeOf(deps)
  if ("error" in store) return { retired: 0, reason: store.error }
  const result = retireSuppressions(
    store.projectDir,
    {
      ...(evaluationId !== undefined && { evaluationId }),
      ...(fingerprint !== undefined && { fingerprint })
    },
    reason
  )
  if (result.count === 0) {
    return { retired: 0, reason: "取り消す対象の抑止が見つからない" }
  }
  return {
    retired: result.count,
    stillSuppressed: result.stillSuppressed,
    ...(result.tampered && { warning: TAMPERED_WARNING })
  }
}

/** 抑止の記録の鎖を作り直す(保守用。人が記録を確かめた後に呼ぶ) */
export function handleRepairSuppressions(
  args: { includeUnsigned: boolean },
  deps: PipelineDeps
): RepairResult | { error: string } {
  const store = storeOf(deps)
  if ("error" in store) return store
  return repairSuppressions(store.projectDir, args.includeUnsigned)
}

function wrap<T>(name: string, fn: () => T, onError: (m: string) => unknown) {
  try {
    return toResponse(fn())
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    log.error(`${name} の内部エラー`, { message })
    return toResponse(onError(message))
  }
}

export function registerSuppressionTools(
  server: McpServer,
  deps: PipelineDeps
): void {
  server.registerTool(
    "list_suppressions",
    {
      description:
        "誤検知の裁定で書き写した抑止の一覧を返す(保守用。codiel の run からは呼ばない)。既定では取り消したものを含めない。effective は評価で実際に使われるか。",
      inputSchema: listSuppressionsInput
    },
    (args) =>
      wrap(
        "list_suppressions",
        () => handleListSuppressions(args, deps),
        (error) => ({ error })
      )
  )
  server.registerTool(
    "retire_suppression",
    {
      description:
        "誤検知の裁定で書き写した抑止を取り消す(保守用。codiel の run からは呼ばない)。evaluationId か fingerprint のどちらかを渡す。",
      inputSchema: retireSuppressionInput
    },
    (args) =>
      wrap(
        "retire_suppression",
        () => handleRetireSuppression(args, deps),
        (reason) => ({ retired: 0, reason })
      )
  )
  server.registerTool(
    "repair_suppressions",
    {
      description:
        "抑止の記録の鎖を作り直す(保守用。codiel の run からは呼ばない)。呼ぶ前に list_suppressions の breaks と unsignedRows を人に見せて確認を取る。元のファイルを suppressions.jsonl.bak-<時刻> に残し、読める行を元の順に署名し直し、壊れた行は捨てる。",
      inputSchema: repairSuppressionsInput
    },
    (args) =>
      wrap(
        "repair_suppressions",
        () => handleRepairSuppressions(args, deps),
        (error) => ({ error })
      )
  )
}
