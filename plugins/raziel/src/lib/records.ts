import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { createInterface } from "node:readline"

// 記録の 1 行。JSON として読めない行は ok: false で返す。
export type Line = { ok: true; value: unknown } | { ok: false }

// 呼び出し側が途中で抜けてもファイルを閉じる。閉じないと記録の数だけ fd が残る。
export async function* readJsonl(file: string): AsyncGenerator<Line> {
  const input = createReadStream(file, { encoding: "utf8" })
  const rl = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })
  try {
    for await (const line of rl) {
      if (!line.trim()) continue
      try {
        yield { ok: true, value: JSON.parse(line) }
      } catch {
        yield { ok: false }
      }
    }
  } finally {
    rl.close()
    input.destroy()
  }
}

// 2026-12-04 の調査で記録に現れた種類。ここに無い種類は unknownTypes に数える。
export const KNOWN_TOP_TYPES = new Set([
  "attachment",
  "assistant",
  "user",
  "system",
  "api-request",
  "api-request-blob",
  "api-request-shape",
  "last-prompt",
  "atis-latch",
  "mode",
  "session-owner",
  "permission-mode",
  "ai-title",
  "data-flow-records",
  "queue-operation",
  "worktree-state",
  "relocated",
  "pr-link",
  "tools-used",
  "file-history-delta",
  "file-history-snapshot",
  "bridge-session",
  "cost-state",
  "custom-title",
  "agent-name",
  "derived-from",
  "started",
  "result",
  "launched",
  "summary"
])

export const KNOWN_ATTACHMENT_TYPES = new Set([
  "hook_success",
  "hook_additional_context",
  "hook_blocking_error",
  "hook_system_message",
  "hook_non_blocking_error",
  "skill_listing",
  "agent_listing_delta",
  "instructions",
  "nested_memory",
  "invoked_skills",
  "command_permissions",
  "output_style",
  "output_style_instructions",
  "mcp_instructions_delta",
  "deferred_tools_delta",
  "deferred_tools_record",
  "prompt_snapshot",
  "environment",
  "date",
  "model",
  "language",
  "advisor_tool",
  "session_context",
  "credential_org",
  "remote_session_change",
  "queued_command",
  "total_tokens_reminder",
  "silent_turn_reminder",
  "edited_text_file",
  "goal_status",
  "batching_reminder_sent",
  "bash_output_audience_note",
  "read_truncation_notice",
  "file",
  "compact_file_reference",
  "thinking_drop",
  "task_reminder",
  "task_status",
  "structured_output",
  "auto_mode",
  "diagnostics"
])

export type Obj = Record<string, unknown>

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v)

export const isStr = (v: unknown): v is string => typeof v === "string"

export const isStrArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(isStr)

// 注入文の量。length(UTF-16 のコード単位)ではなくコードポイント数で数える。
export function measure(text: string): { chars: number; bytes: number } {
  return { chars: [...text].length, bytes: Buffer.byteLength(text, "utf8") }
}

export const digest = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 12)

export const excerptOf = (text: string): string =>
  [...text].slice(0, 40).join("")

// 2.1.319 の一部で command 欄がイベント内の順番のラベルに置き換わっている。
export const isCommandLabel = (command: string): boolean =>
  /^command hook( \d+)?$/.test(command)
