// 検査の層(契約 §12)。ARCHITECTURE の `metatron:checks` の定義を実行する。
//
// 読み取りの層(常に exit 0)にも書き込みの層にも当たらない。lint と CI に組み込むため、
// 違反は 1、定義や走査の問題は 2、想定外の内部エラーは 3 で終える。

import { extractChecks } from "../lib/architecture.js"
import { runChecks } from "../lib/checks.js"
import { loadConfig } from "../lib/config.js"
import { pathInside } from "../lib/inside-root.js"
import {
  outsideDocumentMessage,
  outsideFolderMessage,
  readDocument
} from "./input.js"
import { emitResult, note, noteWarnings } from "./output.js"
import { resolveTarget } from "./target.js"

export const EXIT_VIOLATIONS = 1
export const EXIT_CHECK_UNUSABLE = 2
export const EXIT_INTERNAL = 3

export interface CheckContext {
  flags: Record<string, string | true>
  cwd: string
}

function fail(error: string, message: string, warnings: string[]): void {
  emitResult("check", { ok: false, error, message, warnings })
  noteWarnings(warnings)
  note(message)
  process.exitCode = EXIT_CHECK_UNUSABLE
}

export function runCheck(ctx: CheckContext): void {
  const config = loadConfig(ctx.cwd)
  const resolved = resolveTarget(config, ctx.flags)
  if (!resolved.ok) {
    fail("unknown_architecture", resolved.message, [...config.warnings])
    return
  }
  const { target } = resolved
  const file = readDocument(target.path, config.docRoot)
  const warnings = [...config.warnings, ...file.warnings]
  // フォルダが外を指すと、走査の境界ごと外へ移る。文書が中を指すリンクでも止める。
  if (!pathInside(target.baseDir, config.docRoot)) {
    fail("outside_root", outsideFolderMessage(target.baseDir), warnings)
    return
  }
  if (file.outside) {
    fail("outside_root", outsideDocumentMessage(target.path), warnings)
    return
  }
  if (!file.exists) {
    fail("architecture_missing", `${target.path} がありません。`, warnings)
    return
  }
  const parsed = extractChecks(file.text)
  warnings.push(...parsed.warnings)
  if (!parsed.ok) {
    fail(parsed.reason, parsed.message, warnings)
    return
  }
  const result = runChecks(target.baseDir, parsed.checks)
  if (!result.ok) {
    fail(result.reason, result.message, warnings)
    return
  }
  emitResult("check", {
    ok: result.violations.length === 0,
    violations: result.violations,
    checked: result.checked,
    skipped: result.skipped,
    warnings
  })
  noteWarnings(warnings)
  for (const v of result.violations) {
    note(`${v.file}:${String(v.line)}: ${v.message}(${v.specifier})`)
  }
  if (result.violations.length > 0) process.exitCode = EXIT_VIOLATIONS
}
