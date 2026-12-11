import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { CaseStore } from "../casefile/store.js"
import {
  listSuppressions,
  readSuppressionLog,
  retireSuppressions,
  type SuppressionListing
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
  reason: z.string().min(1).describe("取り消す理由")
})

function projectDir(deps: PipelineDeps): string | { error: string } {
  const rt = deps.runtime()
  if (!rt.ok) return { error: `設定(${rt.path})を読み込めない: ${rt.error}` }
  return new CaseStore(rt.runtime.loaded.config, deps.projectRoot).projectDir
}

/** 誤検知の抑止の一覧(Issue #387)。鎖が切れていれば tampered を返す */
export function handleListSuppressions(
  args: { includeRetired?: boolean },
  deps: PipelineDeps
):
  | { suppressions: SuppressionListing[]; tampered: boolean; unsigned: number }
  | { error: string } {
  const dir = projectDir(deps)
  if (typeof dir !== "string") return dir
  const { tampered, unsigned } = readSuppressionLog(dir)
  return {
    suppressions: listSuppressions(dir, args.includeRetired ?? false),
    tampered,
    unsigned
  }
}

/** 誤検知の抑止を取り消す。記録の行は消さず、取り消しの行を鎖に足す */
export function handleRetireSuppression(
  args: { evaluationId?: string; fingerprint?: string; reason: string },
  deps: PipelineDeps
): { retired: number } | { retired: 0; reason: string } {
  const { evaluationId, fingerprint, reason } = args
  if ((evaluationId === undefined) === (fingerprint === undefined)) {
    return {
      retired: 0,
      reason: "evaluationId か fingerprint のどちらか一方を渡す"
    }
  }
  const dir = projectDir(deps)
  if (typeof dir !== "string") return { retired: 0, reason: dir.error }
  const retired = retireSuppressions(
    dir,
    {
      ...(evaluationId !== undefined && { evaluationId }),
      ...(fingerprint !== undefined && { fingerprint })
    },
    reason
  )
  return retired > 0
    ? { retired }
    : { retired: 0, reason: "取り消す対象の抑止が見つからない" }
}

export function registerSuppressionTools(
  server: McpServer,
  deps: PipelineDeps
): void {
  server.registerTool(
    "list_suppressions",
    {
      description:
        "誤検知の裁定で書き写した抑止の一覧を返す(保守用。codiel の run からは呼ばない)。既定では取り消したものを含めない。",
      inputSchema: listSuppressionsInput
    },
    (args) => {
      try {
        return toResponse(handleListSuppressions(args, deps))
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        log.error("list_suppressions の内部エラー", { message })
        return toResponse({ error: message })
      }
    }
  )
  server.registerTool(
    "retire_suppression",
    {
      description:
        "誤検知の裁定で書き写した抑止を取り消す(保守用。codiel の run からは呼ばない)。evaluationId か fingerprint のどちらかを渡す。",
      inputSchema: retireSuppressionInput
    },
    (args) => {
      try {
        return toResponse(handleRetireSuppression(args, deps))
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        log.error("retire_suppression の内部エラー", { message })
        return toResponse({ retired: 0, reason: message })
      }
    }
  )
}
