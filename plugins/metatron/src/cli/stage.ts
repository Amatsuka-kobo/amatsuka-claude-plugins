// `stage-architecture`(設計書 §7-3・§7-4)。
//
// **書き込みを行わない**。diff と stagingId を返すだけで、確定は
// `commit-architecture --staging-id <id>` が行う。契約 §4-3 の分類では
// 書き込み経路(第 1 層・フェイルクローズド)であり、拒否は非 0 終了で返す。

import {
  ARCHITECTURE_LINE_LIMIT,
  countArchitectureLines,
  findSection,
  lineLimitWarning,
  parseArchitectureForRead,
  prepareArchitectureUpdate,
  type SectionChange
} from "../lib/architecture.js"
import { loadConfig } from "../lib/config.js"
import { createStaging } from "../lib/staging.js"
import { type UnifiedDiffResult, unifiedDiff } from "./diff.js"
import { isPlainObject, loadInputJson, readDocument } from "./input.js"
import {
  EXIT_USAGE,
  emitResult,
  emitWriteFailure,
  noteWarnings
} from "./output.js"
import { commandLine } from "./paths.js"
import { resolveTarget } from "./target.js"

export interface StageContext {
  flags: Record<string, string | true>
  cwd: string
}

interface SectionDiff {
  heading: string
  mode: string
  before: string | null
  after: string | null
}

function sectionDiffs(
  beforeText: string,
  afterText: string,
  headings: readonly { heading: string; mode: string }[]
): SectionDiff[] {
  const before = parseArchitectureForRead(beforeText)
  const after = parseArchitectureForRead(afterText)
  return headings.map((entry) => ({
    heading: entry.heading,
    mode: entry.mode,
    before: findSection(before, entry.heading)?.body ?? null,
    after: findSection(after, entry.heading)?.body ?? null
  }))
}

// 省略の有無は文字列ではなくフィールドで返す。呼び出し元が「提示できる差分が返って
// いない」ことを機械的に判別できないと、省略されたまま承認を求めてしまうため。
function diffPayload(
  diff: UnifiedDiffResult,
  sections: SectionDiff[]
): Record<string, unknown> {
  return {
    unified: diff.unified,
    truncated: diff.truncated,
    truncatedReason: diff.truncatedReason,
    beforeLines: diff.beforeLines,
    afterLines: diff.afterLines,
    maxLines: diff.maxLines,
    sections
  }
}

function withTruncationNote(diff: UnifiedDiffResult, reminder: string): string {
  if (!diff.truncated) return reminder
  return `${reminder} なお unified diff は省略されている(diff.truncated)。diff.sections の before / after からセクション単位で全文を提示すること。省略されたまま承認を求めない。`
}

// ---------------------------------------------------------------------------
// stage-architecture
// ---------------------------------------------------------------------------

export function runStageArchitecture(ctx: StageContext): void {
  const command = "stage-architecture"

  const input = loadInputJson(ctx.flags)
  if (!input.ok) {
    emitWriteFailure(
      command,
      input.error,
      input.message,
      { valid: false },
      EXIT_USAGE
    )
    return
  }
  if (!isPlainObject(input.value)) {
    emitWriteFailure(
      command,
      "invalid_input",
      `${input.source} のトップレベルは { sections: [{ heading, body } | { heading, remove: true }] } のオブジェクトである必要があります。`,
      { valid: false },
      EXIT_USAGE
    )
    return
  }

  const config = loadConfig(ctx.cwd)
  const resolved = resolveTarget(config, ctx.flags)
  if (!resolved.ok) {
    emitWriteFailure(
      command,
      "unknown_architecture",
      resolved.message,
      { valid: false, stagingId: null },
      EXIT_USAGE
    )
    return
  }
  const { target } = resolved
  const file = readDocument(target.path)
  const rawSections = (input.value as { sections?: unknown }).sections
  const reason = (input.value as { reason?: unknown }).reason
  const changes = rawSections as SectionChange[]

  const update = prepareArchitectureUpdate(file.text, changes)
  const warnings = [...config.warnings, ...file.warnings, ...update.warnings]
  noteWarnings(warnings)

  if (!update.ok) {
    // 契約 §4-3・設計書 §7-4: 検証に失敗したら stagingId を発行しない。
    emitWriteFailure(command, update.error, update.message, {
      valid: false,
      stagingId: null,
      path: target.path,
      warnings
    })
    return
  }

  const staged = createStaging({
    projectRoot: config.docRoot,
    kind: "architecture",
    targetPath: target.path,
    nextContent: update.text,
    baseHash: file.hash,
    meta: {
      applied: update.applied,
      reason: typeof reason === "string" ? reason : null
    }
  })
  if (!staged.ok) {
    emitWriteFailure(command, staged.error, staged.reasons.join(" / "), {
      valid: false,
      stagingId: null,
      path: target.path,
      warnings
    })
    return
  }

  const diff = unifiedDiff(file.text, update.text, {
    fromLabel: `${target.relative} (現行)`,
    toLabel: `${target.relative} (stage)`
  })
  const lineCount = countArchitectureLines(update.text)
  const lineWarning = lineLimitWarning(lineCount)
  if (lineWarning !== null) {
    warnings.push(lineWarning)
    noteWarnings([lineWarning])
  }

  emitResult(command, {
    ok: true,
    valid: true,
    stagingId: staged.stagingId,
    path: target.path,
    baseExists: file.exists,
    created: update.created,
    applied: update.applied,
    lineCount,
    lineLimit: ARCHITECTURE_LINE_LIMIT,
    diff: diffPayload(
      diff,
      sectionDiffs(file.text, update.text, update.applied)
    ),
    expiresAt: new Date(staged.expiresAt).toISOString(),
    warnings,
    next: commandLine(`commit-architecture --staging-id ${staged.stagingId}`),
    reminder: withTruncationNote(
      diff,
      "diff を全文提示してユーザーの承認を得るまで commit-architecture を実行しないこと。CLI は承認の有無を判定できない。"
    )
  })
}
