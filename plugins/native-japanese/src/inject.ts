#!/usr/bin/env node
// SessionStart と SubagentStart では references/discipline.md を、UserPromptSubmit では
// references/reminder.md を、Read か MCP の read_file で文書のファイルを読んだ後の PostToolUse では
// references/after-read.md を、ignore-file の目印の行を除いて additionalContext として注入する。
// PreToolUse では、セッションごとに最初の1回だけ references/discipline.md を注入する。
// SessionStart の出力をモデルに渡さない Grok Build 向けで、Grok Build 向けの hook の宣言だけが使う。
// どの失敗でも何も書かず exit 0 で終える。
// SessionStart では、形態素解析の取得を切り離した子プロセスで起動する。

import fs from "node:fs"
import path from "node:path"
import { maybeStartFetch } from "./morph-runtime.js"

const FILES: Record<string, string> = {
  SessionStart: "../references/discipline.md",
  SubagentStart: "../references/discipline.md",
  UserPromptSubmit: "../references/reminder.md",
  PostToolUse: "../references/after-read.md",
  PreToolUse: "../references/discipline.md"
}
const DOCUMENT = /\.(?:md|mdx|markdown|txt|rst|adoc)$/i
// 注入の目印を残す日数。これより古い目印は、次に目印を作るときに消す
const MARKER_DAYS = 7

let event: unknown
let readsDocument = false
let sessionId: unknown
try {
  const input = JSON.parse(fs.readFileSync(0, "utf8")) as {
    hook_event_name?: unknown
    session_id?: unknown
    tool_name?: unknown
    tool_input?: {
      file_path?: unknown
      relative_path?: unknown
      target_file?: unknown
    } | null
  } | null
  event = input?.hook_event_name
  sessionId = input?.session_id
  // MCP の read_file(Serena など)はパスを relative_path で、Grok Build の read_file は target_file で受け取る
  const filePath =
    input?.tool_input?.file_path ??
    input?.tool_input?.relative_path ??
    input?.tool_input?.target_file
  readsDocument =
    (input?.tool_name === "Read" ||
      input?.tool_name === "read_file" ||
      (typeof input?.tool_name === "string" &&
        /^mcp__.+__read_file$/.test(input.tool_name))) &&
    typeof filePath === "string" &&
    DOCUMENT.test(filePath)
} catch {
  process.exit(0)
}
if (typeof event !== "string" || !Object.hasOwn(FILES, event)) process.exit(0)
if (event === "PostToolUse" && !readsDocument) process.exit(0)
if (event === "PreToolUse" && !firstInSession(sessionId)) process.exit(0)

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

// このセッションで初めて呼ばれたときだけ true を返す。目印のファイルを排他で作れたら初めてとみなす。
// 目印を置けないとき(置き場が無い、session_id をファイル名にできない)は false を返し、注入しない。
// 毎回注入すると、ツールの呼び出しのたびに全文が届く
function firstInSession(session: unknown): boolean {
  const dataDir = process.env.CLAUDE_PLUGIN_DATA
  if (!dataDir || typeof session !== "string" || !/^[\w.-]+$/.test(session))
    return false
  const dir = path.join(dataDir, "injected")
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, session), "", { flag: "wx" })
  } catch {
    return false
  }
  // 目印を作れた回にだけ、古い目印を消す。消せなくても注入は続ける
  try {
    const limit = Date.now() - MARKER_DAYS * 24 * 60 * 60 * 1000
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name)
      if (fs.statSync(file).mtimeMs < limit) fs.rmSync(file, { force: true })
    }
  } catch {}
  return true
}
