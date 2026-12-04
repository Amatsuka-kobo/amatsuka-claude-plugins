#!/usr/bin/env node
// 指示の衝突の判定に使う本文を集め、目次かページを Markdown で標準出力に返す。/raziel:conflicts が実行する。
// コマンドの !`…` は 0 以外の終了コードで呼び出し全体を中断するので、誤りでも終了コード 0 で誤りの文を返す。
// 使い方: node collect.mjs [--project <path>] [--session <ID>] [--at <エポックミリ秒>] [--page <n>]
import { existsSync } from "node:fs"
import { parseArgs } from "node:util"
import { isEntry, skillOrigins } from "./lib/aggregate.js"
import { collect, pickSession, renderIndex, renderPage } from "./lib/collect.js"
import { HookSources } from "./lib/hook-sources.js"
import { configDir, findSessions, resolveProject } from "./lib/locate.js"

const fail = (message: string): string => `本文を集められなかった: ${message}\n`

const positiveInt = (v: string | undefined): number | undefined | null => {
  if (v === undefined) return undefined
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 ? n : null
}

export async function run(
  argv: string[],
  env = process.env,
  now = Date.now()
): Promise<string> {
  let values: {
    project?: string
    session?: string
    page?: string
    at?: string
  }
  try {
    values = parseArgs({
      args: argv,
      options: {
        project: { type: "string" },
        session: { type: "string" },
        page: { type: "string" },
        at: { type: "string" }
      },
      strict: true
    }).values
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  const page = positiveInt(values.page)
  if (page === null)
    return fail(`--page は 1 以上の整数で指定する: ${values.page}`)
  const at = positiveInt(values.at)
  if (at === null)
    return fail(`--at はエポックミリ秒の整数で指定する: ${values.at}`)
  if (values.project !== undefined && !existsSync(values.project))
    return fail(`--project のパスが無い: ${values.project}`)

  const project = resolveProject(values.project ?? process.cwd())
  const config = configDir(env)
  const { sources, settings } = HookSources.load(config, project.root)
  const { sessions } = await findSessions(project, config)
  const session = pickSession(sessions, values.session)
  if (!session)
    return values.session
      ? fail(
          `セッション ${values.session} の記録が無い。セッションの記録は最初のやり取りが終わるまで作られないので、最初のプロンプトでは実行できない。一度やり取りしてから実行し直す。`
        )
      : fail("このプロジェクトの記録が見つからない。")
  const collected = await collect(
    project,
    session,
    sessions,
    sources,
    {
      pluginNames: new Set(settings.plugins.map((p) => p.name)),
      origins: skillOrigins(config, project.root)
    },
    at ?? now
  )
  return page === undefined
    ? renderIndex(collected)
    : renderPage(collected, page)
}

if (isEntry(import.meta.url)) {
  try {
    process.stdout.write(await run(process.argv.slice(2)))
  } catch (e) {
    process.stdout.write(fail(e instanceof Error ? e.message : String(e)))
  }
}
