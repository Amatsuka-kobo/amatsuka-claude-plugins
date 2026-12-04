#!/usr/bin/env node
// 集計して、利用実績の報告を Markdown で標準出力に返す。/raziel:usage が実行する。
// コマンドの !`…` は 0 以外の終了コードで呼び出し全体を中断するので、誤りでも終了コード 0 で誤りの文を返す。
// 使い方: node report.mjs [--days <n>] [--since <YYYY-MM-DD>] [--until <YYYY-MM-DD>] [--project <path>]
import { aggregate, isEntry } from "./lib/aggregate.js"
import { renderReport } from "./lib/render.js"

export async function report(
  argv: string[],
  env = process.env,
  now = new Date()
): Promise<string> {
  try {
    const { output } = await aggregate(argv, env, now)
    if (!output.ok) return `集計できなかった: ${output.message}\n`
    return renderReport(output)
  } catch (e) {
    return `集計できなかった: ${e instanceof Error ? e.message : String(e)}\n`
  }
}

if (isEntry(import.meta.url))
  process.stdout.write(await report(process.argv.slice(2)))
