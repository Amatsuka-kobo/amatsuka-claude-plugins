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
  type SectionChange,
  splitSubsections
} from "../lib/architecture.js"
import { loadConfig } from "../lib/config.js"
import { createStaging } from "../lib/staging.js"
import { type UnifiedDiffResult, unifiedDiff } from "./diff.js"
import {
  isPlainObject,
  loadInputJson,
  outsideDocumentMessage,
  readDocument
} from "./input.js"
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

interface SubsectionDiff {
  heading: string | null
  before: string | null
  after: string | null
  changed: boolean
  unified: string
  truncated: boolean
}

interface SectionDiff {
  heading: string
  mode: string
  before: string | null
  after: string | null
  subsections: SubsectionDiff[]
}

// 同名の中での出現順(n 番目)を足した突き合わせ用のキー。
function keyed(body: string | null): {
  key: string
  body: string
  line: string | null
  heading: string | null
}[] {
  const seen = new Map<string, number>()
  return splitSubsections(body ?? "").map((sub) => {
    const name = sub.heading ?? ""
    const n = seen.get(name) ?? 0
    seen.set(name, n + 1)
    // heading: null と空見出しを区別するため、先頭の印を変える。
    return {
      key: `${sub.heading === null ? "n" : "h"}${n}:${name}`,
      body: sub.body,
      line: sub.line,
      heading: sub.heading
    }
  })
}

// セクション全体を 1 つの単位として返す。
function wholeSection(
  section: string,
  beforeBody: string | null,
  afterBody: string | null
): SubsectionDiff[] {
  const diff = unifiedDiff(beforeBody ?? "", afterBody ?? "", {
    fromLabel: `${section} (現行)`,
    toLabel: `${section} (stage)`
  })
  return [
    {
      heading: null,
      before: beforeBody,
      after: afterBody,
      changed: true,
      unified: diff.unified,
      truncated: diff.truncated
    }
  ]
}

function subsectionDiffs(
  section: string,
  beforeBody: string | null,
  afterBody: string | null
): SubsectionDiff[] {
  const before = keyed(beforeBody)
  const after = keyed(afterBody)
  // 小見出しの分け方・名前・並びが変わると、項目の移り先を小見出しの組では示せない。
  // そのときはセクション全体を 1 つの単位にする。
  const keys = (list: { key: string }[]) =>
    list.map((s) => s.key).join("\u0000")
  if (keys(before) !== keys(after))
    return wholeSection(section, beforeBody, afterBody)
  // 末尾の要素の末尾の空行は stage が文書の末尾をそろえるときに変わるので、差として示さない。
  const last = after.length - 1
  const result = after.map((a, i) => {
    const b = before[i]
    const text = (s: { body: string; line: string | null }) =>
      `${s.line ?? ""}\n${i === last ? s.body.replace(/\n+$/, "") : s.body}`
    const changed = text(b) !== text(a)
    const label = a.heading ?? "(冒頭)"
    const diff = changed
      ? unifiedDiff(b.body, a.body, {
          fromLabel: `${section} / ${label} (現行)`,
          toLabel: `${section} / ${label} (stage)`
        })
      : null
    return {
      heading: a.heading,
      before: b.body,
      after: a.body,
      changed,
      unified: diff?.unified ?? "",
      truncated: diff?.truncated ?? false
    }
  })
  // 冒頭の空行のようにどの要素にも出ない差は、セクション全体を 1 つの単位として返す。
  const strip = (s: string | null) =>
    s === null ? null : s.replace(/\n+$/, "")
  if (!result.some((s) => s.changed) && strip(beforeBody) !== strip(afterBody))
    return wholeSection(section, beforeBody, afterBody)
  return result
}

function sectionDiffs(
  beforeText: string,
  afterText: string,
  headings: readonly { heading: string; mode: string }[]
): SectionDiff[] {
  const before = parseArchitectureForRead(beforeText)
  const after = parseArchitectureForRead(afterText)
  return headings.map((entry) => {
    const b = findSection(before, entry.heading)?.body ?? null
    const a = findSection(after, entry.heading)?.body ?? null
    return {
      heading: entry.heading,
      mode: entry.mode,
      before: b,
      after: a,
      subsections: subsectionDiffs(entry.heading, b, a)
    }
  })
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
  return `${reminder} なお unified diff は省略されている(diff.truncated)。照合と提示には diff.sections を使うこと。省略されたまま承認を求めない。`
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
  const file = readDocument(target.path, config.docRoot)
  if (file.outside) {
    // 外の本文との diff を返さず、リンク越しに書き込む staging も作らない。
    emitWriteFailure(
      command,
      "outside_root",
      outsideDocumentMessage(target.path),
      { valid: false, stagingId: null, path: target.path }
    )
    return
  }
  if (!file.exists && file.warnings.length > 0) {
    // 読めなかった文書を未作成として stage すると、commit の照合が必ず file_changed で止まる。
    emitWriteFailure(
      command,
      "write_failed",
      `${target.path} を読めないため、stage しません。権限を確かめてください。`,
      {
        valid: false,
        stagingId: null,
        path: target.path,
        warnings: file.warnings
      }
    )
    return
  }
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
      "diff.sections の before / after を、ユーザーが承認した文面と照合すること。一致すれば承認を取り直さずに commit-architecture を実行する。ただし warnings に行数以外の警告があれば、先に示して書き込んでよいかを尋ねる。承認を得ていないか一致しないセクションは、subsections の changed な要素を全文提示し、承認を得るまで commit-architecture を実行しないこと。CLI は承認の有無を判定できない。"
    )
  })
}
