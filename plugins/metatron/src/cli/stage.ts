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

interface SubsectionDiff {
  heading: string | null
  before: string | null
  after: string | null
  changed: boolean
  /** 本文は同じで、ほかの小見出しとの前後が変わった。 */
  moved: boolean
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

function lcs(a: string[], b: string[]): Set<string> {
  const w = b.length + 1
  const t = new Int32Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      t[i * w + j] =
        a[i] === b[j]
          ? t[(i + 1) * w + j + 1] + 1
          : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
  const out = new Set<string>()
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.add(a[i])
      i++
      j++
    } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++
    else j++
  }
  return out
}

function subsectionDiffs(
  section: string,
  beforeBody: string | null,
  afterBody: string | null
): SubsectionDiff[] {
  const before = keyed(beforeBody)
  const after = keyed(afterBody)
  const order = after.map((s) => s.key)
  // 変更前にだけある小見出しは、変更前で直前にあった小見出しの後ろ(無ければ先頭)へ入れる。
  const afterKeys = new Set(order)
  before.forEach((sub, i) => {
    if (afterKeys.has(sub.key)) return
    const prev = i === 0 ? -1 : order.indexOf(before[i - 1].key)
    order.splice(prev + 1, 0, sub.key)
  })
  const beforeBy = new Map(before.map((s) => [s.key, s]))
  const afterBy = new Map(after.map((s) => [s.key, s]))
  // 並べ替えは本文が同じでも書き込まれる変更なので、共通の要素の中での位置が変わったものを示す。
  const common = (list: { key: string }[]) =>
    list.map((s) => s.key).filter((k) => beforeBy.has(k) && afterBy.has(k))
  // 最長共通部分列に入らない要素だけを、移した要素とみなす。
  const stay = lcs(common(before), common(after))
  // 末尾の要素の末尾の空行は stage が文書の末尾をそろえるときに変わるので、差として示さない。
  const lastKeys = new Set([before.at(-1)?.key, after.at(-1)?.key])
  const result = order.map((key) => {
    const b = beforeBy.get(key)
    const a = afterBy.get(key)
    const heading = (a ?? b)?.heading ?? null
    const moved = b !== undefined && a !== undefined && !stay.has(key)
    const text = (s: { body: string; line: string | null } | undefined) => {
      if (s === undefined) return null
      const body = lastKeys.has(key) ? s.body.replace(/\n+$/, "") : s.body
      return `${s.line ?? ""}\n${body}`
    }
    const changed = moved || text(b) !== text(a)
    const label = heading ?? "(冒頭)"
    const diff = changed
      ? unifiedDiff(b?.body ?? "", a?.body ?? "", {
          fromLabel: `${section} / ${label} (現行)`,
          toLabel: `${section} / ${label} (stage)`
        })
      : null
    return {
      heading,
      before: b?.body ?? null,
      after: a?.body ?? null,
      changed,
      moved,
      unified: diff?.unified ?? "",
      truncated: diff?.truncated ?? false
    }
  })
  // 空の本文のセクションの追加・削除と、冒頭の空行のようにどの要素にも出ない差は、
  // セクション全体を 1 つの単位として返す。
  const strip = (s: string | null) =>
    s === null ? null : s.replace(/\n+$/, "")
  if (
    !result.some((s) => s.changed) &&
    strip(beforeBody) !== strip(afterBody)
  ) {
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
        moved: false,
        unified: diff.unified,
        truncated: diff.truncated
      }
    ]
  }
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
  return `${reminder} なお unified diff は省略されている(diff.truncated)。diff.sections[].subsections から小見出しごとに提示すること。省略されたまま承認を求めない。`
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
      "diff.sections[].subsections の changed な要素を小見出しごとに全文提示し、単位ごとにユーザーの承認を得るまで commit-architecture を実行しないこと。CLI は承認の有無を判定できない。"
    )
  })
}
