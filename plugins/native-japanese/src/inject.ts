#!/usr/bin/env node
// SessionStart と SubagentStart では references/discipline.md を、UserPromptSubmit では
// references/reminder.md を、Read か MCP の read_file で文書のファイルを読んだ後の PostToolUse では
// references/after-read.md を、ignore-file の目印の行を除いて additionalContext として注入する。
// PreToolUse では、セッションごとに最初の1回だけ references/discipline.md を注入する。
// SessionStart の出力をモデルに渡さない Grok Build 向けで、Grok Build 向けの hook の宣言だけが使う。
// hook の出力は 1 つにつき 1 万字までしか渡らないので、規律は 2 つの hook に分けて注入する。
// 引数 words があれば WORD_SECTIONS のセクションだけを、無ければそれ以外のすべてを出力する。
// 環境変数 AMATSUKA_JAPANESE_MODE が MODES の値のときは、discipline.md と reminder.md のうち
// 口調を定める部分だけを references/modes/<モード>.md の文に入れ替える。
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
// 口調のモード。追加するときは references/modes/<モード>.md を置き、ここに値を加える
const MODES = ["business", "friendly"]
// 引数 words の回に出力するセクションの見出し
const WORD_SECTIONS = ["翻訳調の言い換え", "避ける言葉"]
const WORDS = process.argv[2] === "words"
// friendly の会話でそのまま使う単語の行と、「直す」「分ける」の使い分けの項目。残すと、例外を書いても言い換えられる
const FRIENDLY_ROWS =
  /^(?:\| (?:直す|消す|移す|変える|分ける|選ぶ) \||- .*(?:「修正する」「修正方法」|「分割する」と書く)).*\r?\n/gm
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
const isDiscipline = FILES[event] === FILES.SessionStart
if (WORDS && !isDiscipline) process.exit(0)
if (event === "PreToolUse" && !firstInSession(sessionId)) process.exit(0)

// 形態素解析の取得は SessionStart の 1 回目でだけ起動する。失敗しても注入は続ける。
if (event === "SessionStart" && !WORDS) {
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
if (isDiscipline) body = selectSections(body)
if (body.trim() === "") process.exit(0)
body = applyMode(body, FILES[event] as string)

process.stdout.write(
  `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: body
    }
  })}\n`
)

// 規律のうち、この回に出力するセクションを選ぶ。words の回には、本文の題(「# 」の行)を付ける
function selectSections(text: string): string {
  const parts = text.split(/^(?=## )/m)
  const isWord = (s: string) =>
    WORD_SECTIONS.includes(/^## (.*?)[ \t]*\r?$/m.exec(s)?.[1] ?? "")
  if (!WORDS) return parts.filter((s) => !isWord(s)).join("")
  const words = parts.filter(isWord).join("").trimEnd()
  if (words === "") return ""
  const title = /^# .*$/m.exec(text)?.[0].trimEnd()
  return `${title ? `${title}\n\n` : ""}${words}\n`
}

// モードのファイルは、1行目が要約の1行目、「## 」から後が「くだけた形」のセクションと入れ替わる。
// 未設定か MODES に無い値のときと、ファイルを読めないときは、本文をそのまま返す。
// 引数 words の回はモードのファイルを読まず、friendly の行だけを除く
function applyMode(text: string, file: string): string {
  const mode = process.env.AMATSUKA_JAPANESE_MODE
  if (!mode || !MODES.includes(mode)) return text
  if (WORDS) return mode === "friendly" ? text.replace(FRIENDLY_ROWS, "") : text
  let tone: string
  try {
    tone = fs.readFileSync(
      new URL(`../references/modes/${mode}.md`, import.meta.url),
      "utf8"
    )
  } catch {
    return text
  }
  const heading = tone.search(/^## /m)
  if (heading < 0) return text
  // 置換の文字列にある $ を特別な記号として読ませないよう、関数で渡す
  if (file.endsWith("/reminder.md"))
    return text.replace(/^.*/, () => tone.slice(0, heading).trim())
  if (file.endsWith("/discipline.md"))
    return text.replace(
      /^## くだけた形[ \t]*\r?\n[\s\S]*?(?=^## |$(?![\s\S]))/m,
      () => `${tone.slice(heading).trimEnd()}\n\n`
    )
  return text
}

// このセッションで初めて呼ばれたときだけ true を返す。目印のファイルを排他で作れたら初めてとみなす。
// 目印を置けないとき(置き場が無い、session_id をファイル名にできない)は false を返し、注入しない。
// 毎回注入すると、ツールの呼び出しのたびに全文が届く。
// 2 つの hook は並列に動くので、目印は回ごとに分ける。
// 区切りの + は session_id に使えない文字なので、別のセッションの目印と重ならない
function firstInSession(session: unknown): boolean {
  const dataDir = process.env.CLAUDE_PLUGIN_DATA
  if (!dataDir || typeof session !== "string" || !/^[\w.-]+$/.test(session))
    return false
  const dir = path.join(dataDir, "injected")
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, WORDS ? `${session}+words` : session), "", {
      flag: "wx"
    })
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
