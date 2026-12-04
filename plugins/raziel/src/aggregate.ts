#!/usr/bin/env node
// セッションの記録を集計し、JSON を標準出力に返す。記録は読むだけで、外部へ送らない。
// 使い方: node aggregate.mjs [--days <n>] [--since <YYYY-MM-DD>] [--until <YYYY-MM-DD>] [--project <path>]
import { aggregate, isEntry } from "./lib/aggregate.js"

if (isEntry(import.meta.url)) {
  try {
    const { code, output } = await aggregate(process.argv.slice(2))
    process.stdout.write(`${JSON.stringify(output)}\n`)
    process.exitCode = code
  } catch (e) {
    process.stdout.write(
      `${JSON.stringify({
        ok: false,
        error: "failed",
        message: e instanceof Error ? e.message : String(e)
      })}\n`
    )
    process.exitCode = 1
  }
}
