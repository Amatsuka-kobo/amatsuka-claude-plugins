// `scan` と `diff-architecture`(設計書 §9-1・§9-3)。どちらも読み取り経路であり、
// 書き込みを行わず、常に exit 0 で返す。
//
// **ファイルの読み取りとセクション分解は CLI の責務**である。scan.ts は
// architecture.ts に依存せず、セクション本文の文字列と抽出済みの domains を受け取る。

import {
  extractDomains,
  parseArchitectureForRead
} from "../lib/architecture.js"
import { loadConfig } from "../lib/config.js"
import { realDirInside } from "../lib/inside-root.js"
import {
  diffArchitecture,
  type ArchitectureSection as ScanArchitectureSection,
  scan
} from "../lib/scan.js"
import { outsideDocumentMessage, readDocument } from "./input.js"
import {
  emitReadFailure,
  emitResult,
  messageOf,
  noteWarnings
} from "./output.js"
import { resolveTarget } from "./target.js"

export interface AnalysisContext {
  flags: Record<string, string | true>
  cwd: string
}

/** フォルダ自体が docRoot の外を指すときの説明。 */
function outsideFolderMessage(dir: string): string {
  return `${dir} の実体が、metatron.config.json のあるフォルダの外にあるため、走査しません。そのフォルダの外を指すシンボリックリンクになっていないか確かめてください。`
}

export function runScan(ctx: AnalysisContext): void {
  const command = "scan"
  try {
    // --architecture にフォルダの文書を渡したときは、そのフォルダを走査する。
    let options: { root: string; boundary: string } | undefined
    if (ctx.flags.architecture !== undefined) {
      const config = loadConfig(ctx.cwd)
      const resolved = resolveTarget(config, ctx.flags)
      if (!resolved.ok) {
        emitReadFailure(command, "unknown_architecture", resolved.message, {
          warnings: config.warnings
        })
        return
      }
      const root = resolved.target.baseDir
      if (!realDirInside(root, config.docRoot)) {
        emitReadFailure(command, "outside_root", outsideFolderMessage(root), {
          warnings: config.warnings
        })
        return
      }
      options = { root, boundary: config.docRoot }
    }
    const result = scan(ctx.cwd, options ?? {})
    noteWarnings(result.warnings)
    emitResult(command, { ok: true, ...result })
  } catch (error) {
    emitReadFailure(command, "internal_error", messageOf(error))
  }
}

export function runDiffArchitecture(ctx: AnalysisContext): void {
  const command = "diff-architecture"
  try {
    const config = loadConfig(ctx.cwd)
    const resolved = resolveTarget(config, ctx.flags)
    if (!resolved.ok) {
      emitReadFailure(command, "unknown_architecture", resolved.message, {
        warnings: config.warnings
      })
      return
    }
    const { target } = resolved
    if (!realDirInside(target.baseDir, config.docRoot)) {
      emitReadFailure(
        command,
        "outside_root",
        outsideFolderMessage(target.baseDir),
        { path: target.path, warnings: config.warnings }
      )
      return
    }
    const file = readDocument(target.path, config.docRoot)
    if (file.outside) {
      emitReadFailure(
        command,
        "outside_root",
        outsideDocumentMessage(target.path),
        { path: target.path, warnings: [...config.warnings, ...file.warnings] }
      )
      return
    }
    const doc = parseArchitectureForRead(file.text)
    const domains = extractDomains(file.text)

    const sections: ScanArchitectureSection[] = doc.sections.map((section) => ({
      heading: section.heading,
      body: section.body
    }))

    const scanned = scan(ctx.cwd, {
      root: target.baseDir,
      boundary: config.docRoot
    })
    const result = diffArchitecture({
      scan: scanned,
      sections,
      architectureExists: file.exists,
      domains: domains.ok ? domains.domains : null
    })

    const warnings = [
      ...config.warnings,
      ...file.warnings,
      ...doc.warnings,
      ...domains.warnings,
      ...scanned.warnings,
      ...result.warnings
    ]
    noteWarnings(warnings)

    emitResult(command, {
      ok: true,
      root: scanned.root,
      architecture: {
        path: target.path,
        exists: file.exists,
        headings: doc.sections.map((s) => s.heading)
      },
      domains: {
        ok: domains.ok,
        reason: domains.reason
      },
      findings: result.findings,
      sources: result.sources,
      skipped: result.skipped,
      truncation: scanned.truncation,
      warnings
    })
  } catch (error) {
    emitReadFailure(command, "internal_error", messageOf(error))
  }
}
