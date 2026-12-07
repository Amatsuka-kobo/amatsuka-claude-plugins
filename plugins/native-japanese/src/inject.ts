#!/usr/bin/env node
// SessionStart と SubagentStart では references/discipline.md を、UserPromptSubmit では
// references/reminder.md を、Read か MCP の read_file で文書のファイルを読んだ後の PostToolUse では
// references/after-read.md を、ignore-file の目印の行を除いて additionalContext として注入する。
// どの失敗でも何も書かず exit 0 で終える。
// SessionStart では、形態素解析の取得を切り離した子プロセスで起動する。

import fs from "node:fs"
import { maybeStartFetch } from "./morph-runtime.js"

const FILES: Record<string, string> = {
  SessionStart: "../references/discipline.md",
  SubagentStart: "../references/discipline.md",
  UserPromptSubmit: "../references/reminder.md",
  PostToolUse: "../references/after-read.md"
}
const DOCUMENT = /\.(?:md|mdx|markdown|txt|rst|adoc)$/i

let event: unknown
let readsDocument = false
try {
  const input = JSON.parse(fs.readFileSync(0, "utf8")) as {
    hook_event_name?: unknown
    tool_name?: unknown
    tool_input?: { file_path?: unknown; relative_path?: unknown } | null
  } | null
  event = input?.hook_event_name
  // MCP の read_file(Serena など)はパスを relative_path で受け取る
  const filePath =
    input?.tool_input?.file_path ?? input?.tool_input?.relative_path
  readsDocument =
    (input?.tool_name === "Read" ||
      (typeof input?.tool_name === "string" &&
        /^mcp__.+__read_file$/.test(input.tool_name))) &&
    typeof filePath === "string" &&
    DOCUMENT.test(filePath)
} catch {
  process.exit(0)
}
if (typeof event !== "string" || !Object.hasOwn(FILES, event)) process.exit(0)
if (event === "PostToolUse" && !readsDocument) process.exit(0)

// 形態素解析の取得は SessionStart でだけ起動する。失敗しても注入は続ける。
if (event === "SessionStart") {
  try {
    maybeStartFetch(process.env)
  } catch {}
}

let body: string
try {
  body = fs.readFileSync(
    new URL(FILES[event] as string, import.meta.url),
    "utf8"
  )
} catch {
  process.exit(0)
}
// 検査を外すための目印は注入先に要らないので、行全体が目印である行と
// その直後の空行 1 行を取り除く。行の途中に書いた目印は残す。
body = body.replace(
  /^[ \t]*<!-- native-japanese: ignore-file -->[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)?/gm,
  ""
)
if (body.trim() === "") process.exit(0)

process.stdout.write(
  `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: body
    }
  })}\n`
)
