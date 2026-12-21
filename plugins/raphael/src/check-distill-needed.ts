#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { listAntibodies, setAntibodyStatus } from "./lib/antibody-store.js"
import { writeFileAtomic } from "./lib/atomic.js"
import { truncateCommandLog } from "./lib/command-log.js"
import { loadConfig } from "./lib/config.js"
import { logError, readStdinSync, resolveProjectDir } from "./lib/hook-io.js"
import {
  computeDistillNagDigest,
  parseInfectionLine,
  recurrenceKeyOf
} from "./lib/infection-store.js"
import { loadStats, pruneOrphanStats, setNagDigest } from "./lib/stats-store.js"
import type { HookInput } from "./lib/types.js"

const DISTILLED_RETENTION_MS = 14 * 24 * 60 * 60 * 1_000

export interface CleanupResult {
  undistilledIds: string[]
  unresolvedRecurrenceKeys: string[]
}

export function cleanupProject(
  projectDir: string,
  now = new Date()
): CleanupResult {
  const result = cleanupInfections(projectDir, now)
  const knownIds = expireAntibodies(projectDir, now)
  try {
    pruneOrphanStats(projectDir, knownIds)
  } catch {
    // Stats cleanup is best-effort and must not stop other cleanup work.
  }
  try {
    truncateCommandLog(projectDir, 2_000)
  } catch (error) {
    logError(projectDir, "check-distill-needed", error)
  }
  return result
}

export function localDateString(value: Date): string {
  const year = String(value.getFullYear()).padStart(4, "0")
  const month = String(value.getMonth() + 1).padStart(2, "0")
  const day = String(value.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function cleanupInfections(projectDir: string, now: Date): CleanupResult {
  const directory = path.join(projectDir, ".raphael", "infections")
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if (isErrorCode(error, "ENOENT"))
      return { undistilledIds: [], unresolvedRecurrenceKeys: [] }
    throw error
  }

  const cutoff = now.getTime() - DISTILLED_RETENTION_MS
  const undistilledIds: string[] = []
  const unresolvedRecurrenceKeys = new Set<string>()
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => entry.name)
    .sort(codePointCompare)

  for (const file of files) {
    const filePath = path.join(directory, file)
    const raw = fs.readFileSync(filePath, "utf8")
    const lines = raw.split(/\r?\n/)
    if (lines.at(-1) === "") lines.pop()

    const retained: string[] = []
    for (const line of lines) {
      if (line.trim() === "") continue
      const record = parseInfectionLine(line)
      if (!record) {
        retained.push(line)
        continue
      }

      const resolvedAt =
        record.resolved_at === undefined || record.resolved_at === null
          ? Number.NaN
          : Date.parse(record.resolved_at)
      const distilledAt =
        record.distilled_at === null
          ? Number.NaN
          : Date.parse(record.distilled_at)
      const resolvedExpired =
        record.resolved === true &&
        Number.isFinite(resolvedAt) &&
        resolvedAt < cutoff
      const distilledExpired =
        record.distilled === true &&
        Number.isFinite(distilledAt) &&
        distilledAt < cutoff
      if (resolvedExpired || distilledExpired) continue

      if (!record.distilled) {
        undistilledIds.push(record.id)
        if (record.resolved !== true)
          unresolvedRecurrenceKeys.add(recurrenceKeyOf(record))
      }
      retained.push(line)
    }

    if (retained.length === 0) {
      fs.rmSync(filePath)
    } else if (
      retained.length !== lines.length ||
      retained.some((line, index) => line !== lines[index])
    ) {
      writeFileAtomic(filePath, `${retained.join("\n")}\n`)
    }
  }

  return {
    undistilledIds,
    unresolvedRecurrenceKeys: [...unresolvedRecurrenceKeys].sort(
      codePointCompare
    )
  }
}

function expireAntibodies(projectDir: string, now: Date): string[] {
  const today = localDateString(now)
  const { antibodies } = listAntibodies(projectDir)
  for (const antibody of antibodies) {
    if (antibody.status === "active" && antibody.expires < today) {
      setAntibodyStatus(projectDir, antibody.id, "expired")
    }
  }
  return antibodies.map(({ id }) => id)
}

function buildReason(
  projectDir: string,
  pluginRoot: string,
  unresolvedRecurrenceCount: number,
  undistilledCount: number
): string {
  const listScript = path.join(pluginRoot, "scripts", "list-antibodies.mjs")
  const updateScript = path.join(pluginRoot, "scripts", "update-antibody.mjs")
  return [
    "Raphael に未蒸留の infection record が蓄積しています。感染内容や secret をこのメッセージへ展開せず、蒸留を専用サブエージェントへ委譲してください。",
    'Agent ツールで subagent_type "raphael:antibody-synthesizer" を起動してください。',
    `対象 project: ${projectDir}`,
    `未解決の失敗の種類数: ${unresolvedRecurrenceCount}`,
    `未蒸留 infection 件数: ${undistilledCount}`,
    "抗体の確認と更新には次の絶対 plugin path を使用するよう指示してください。",
    `- node "${listScript}" --json --include-body`,
    `- node "${updateScript}"`,
    "注入後の成功フィードバックは synthesizer が state.injected と現在の session infections を読んで判断し、この hook では判断しません。"
  ].join("\n")
}

function run(): void {
  const input = readStdinSync()
  if (!input || input.stop_hook_active) return

  const session = validSession(input)
  if (session === null) return
  const projectDir = path.resolve(resolveProjectDir(input))

  try {
    const config = loadConfig(projectDir)
    const { undistilledIds, unresolvedRecurrenceKeys } =
      cleanupProject(projectDir)
    if (unresolvedRecurrenceKeys.length < config.distillThreshold) return

    const digest = computeDistillNagDigest(unresolvedRecurrenceKeys)
    const stats = loadStats(projectDir)
    if (stats.distill.last_nag_digest === digest) return

    const pluginRoot = path.resolve(
      process.env.CLAUDE_PLUGIN_ROOT || "<raphael plugin root>"
    )
    const reason = buildReason(
      projectDir,
      pluginRoot,
      unresolvedRecurrenceKeys.length,
      undistilledIds.length
    )
    setNagDigest(projectDir, digest)
    process.stdout.write(JSON.stringify({ decision: "block", reason }))
  } catch (error) {
    logError(projectDir, "check-distill-needed", error)
  }
}

function validSession(input: HookInput): string | null {
  return typeof input.session_id === "string" && input.session_id !== ""
    ? input.session_id
    : null
}

function isErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  )
}

function codePointCompare(left: string, right: string): number {
  const leftPoints = Array.from(left, (value) => value.codePointAt(0) ?? 0)
  const rightPoints = Array.from(right, (value) => value.codePointAt(0) ?? 0)
  const length = Math.min(leftPoints.length, rightPoints.length)
  for (let index = 0; index < length; index += 1) {
    const difference = leftPoints[index] - rightPoints[index]
    if (difference !== 0) return difference
  }
  return leftPoints.length - rightPoints.length
}

/** シンボリックリンク経由の起動でも、実行環境によらず同じ入口判定にするため realpath で比べる */
function isEntrypoint(): boolean {
  try {
    return (
      fs.realpathSync(process.argv[1] ?? "") ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    )
  } catch {
    return false
  }
}

if (isEntrypoint()) run()
