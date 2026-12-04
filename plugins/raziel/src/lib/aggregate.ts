// セッションの記録を集計する。記録は読むだけで、外部へ送らない。
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { type EnabledPlugin, HookSources } from "./hook-sources.js"
import { configDir, findSessions, resolveProject } from "./locate.js"
import { type Range, Summary } from "./summarize.js"

class ArgError extends Error {}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

// ローカルの時刻帯の日付の 0 時。
function localDay(s: string, name: string): Date {
  const m = s.match(DAY)
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
  // Date は 13 月や 2 月 30 日を繰り上げるので、月と日が入力のままかを確かめる
  if (
    !d ||
    d.getMonth() !== Number(m?.[2]) - 1 ||
    d.getDate() !== Number(m?.[3])
  )
    throw new ArgError(`${name} は YYYY-MM-DD で指定する: ${s}`)
  return d
}

// 利用者が置いたスキル。<configDir>/skills と <ルート>/.claude/skills の下の、SKILL.md を持つディレクトリ。
export function skillOrigins(
  config: string,
  root: string
): Map<string, "user" | "project"> {
  const origins = new Map<string, "user" | "project">()
  const dirs: ["user" | "project", string][] = [
    ["user", path.join(config, "skills")],
    ["project", path.join(root, ".claude", "skills")]
  ]
  for (const [origin, dir] of dirs) {
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir))
      if (existsSync(path.join(dir, name, "SKILL.md")))
        origins.set(name, origin)
  }
  return origins
}

const addDays = (d: Date, n: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

export function parseRange(
  values: { days?: string; since?: string; until?: string },
  now = new Date()
): Range {
  if (values.days !== undefined && values.since !== undefined)
    throw new ArgError("--days と --since は同時に指定できない")
  const untilDay = values.until
    ? localDay(values.until, "--until")
    : new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let sinceDay: Date
  if (values.since) {
    sinceDay = localDay(values.since, "--since")
  } else {
    const days = values.days === undefined ? 30 : Number(values.days)
    if (!Number.isInteger(days) || days < 1)
      throw new ArgError(`--days は 1 以上の整数で指定する: ${values.days}`)
    sinceDay = addDays(untilDay, -(days - 1))
  }
  if (!Number.isFinite(sinceDay.getTime()))
    throw new ArgError(`--days が大きすぎる: ${values.days}`)
  if (sinceDay > untilDay)
    throw new ArgError("--since が --until より後になっている")
  return {
    since: sinceDay.getTime(),
    until: addDays(untilDay, 1).getTime() - 1
  }
}

export type AggregateReport = {
  ok: true
  range: { since: string; until: string; timezone: string }
  project: { root: string; recordDirs: string[] }
  plugins: EnabledPlugin[]
  retention: {
    cleanupPeriodDays: number
    oldestRecord: string | null
    rangeStartsBeforeOldest: boolean
  }
  warnings: string[]
} & ReturnType<Summary["result"]>

export type AggregateOutput =
  | AggregateReport
  | { ok: false; error: "invalid-args"; message: string }

export async function aggregate(
  argv: string[],
  env = process.env,
  now = new Date()
): Promise<{ code: number; output: AggregateOutput }> {
  let values: Record<string, string | undefined>
  let range: Range
  try {
    values = parseArgs({
      args: argv,
      options: {
        days: { type: "string" },
        since: { type: "string" },
        until: { type: "string" },
        project: { type: "string" }
      },
      strict: true
    }).values
    range = parseRange(values, now)
    if (values.project !== undefined && !existsSync(values.project))
      throw new ArgError(`--project のパスが無い: ${values.project}`)
  } catch (e) {
    return {
      code: 1,
      output: {
        ok: false,
        error: "invalid-args",
        message: e instanceof Error ? e.message : String(e)
      }
    }
  }

  const project = resolveProject(values.project ?? process.cwd())
  const config = configDir(env)
  const { sources, settings } = HookSources.load(config, project.root)
  const { dirs, sessions } = await findSessions(project, config)
  const summary = new Summary(project, range, sources, {
    pluginNames: new Set(settings.plugins.map((p) => p.name)),
    origins: skillOrigins(config, project.root)
  })
  // 最後の書き込みが期間より前のファイルは、全体を読まずに最古の記録だけを取る
  const stale = (f: string): boolean => statSync(f).mtimeMs < range.since
  for (const s of sessions) {
    if (stale(s.sessionFile)) await summary.noteOldest(s.sessionFile)
    else await summary.addFile(s.sessionFile, "main")
    for (const f of s.subagentFiles)
      if (stale(f)) await summary.noteOldest(f)
      else
        await summary.addFile(
          f,
          "subagent",
          f.includes("/subagents/workflows/")
        )
  }

  const warnings: string[] = []
  if (env.CLAUDE_CODE_PROJECT_DIR_NAME)
    warnings.push(
      "CLAUDE_CODE_PROJECT_DIR_NAME が設定されている。記録のディレクトリ名が変わるので、集計から漏れる記録がある"
    )
  if (sessions.length === 0)
    warnings.push("このプロジェクトの記録が見つからない")
  const oldest = summary.oldestRecord
  return {
    code: 0,
    output: {
      ok: true,
      range: {
        since: new Date(range.since).toISOString(),
        until: new Date(range.until).toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
      },
      project: { root: project.root, recordDirs: dirs },
      plugins: settings.plugins,
      retention: {
        cleanupPeriodDays: settings.cleanupPeriodDays,
        oldestRecord: oldest === null ? null : new Date(oldest).toISOString(),
        rangeStartsBeforeOldest: oldest === null || range.since < oldest
      },
      warnings,
      ...summary.result()
    }
  }
}

// シンボリックリンク経由で起動されても入口と分かるよう、実体のパスで比べる。
// 入口のモジュールの import.meta.url を渡す。
export const isEntry = (moduleUrl: string): boolean => {
  try {
    return (
      realpathSync(process.argv[1] ?? "") ===
      realpathSync(fileURLToPath(moduleUrl))
    )
  } catch {
    return false
  }
}
