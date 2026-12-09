#!/usr/bin/env node
// SessionStart と SubagentStart で、references/guide.md の目印を skills ディレクトリの
// 絶対パスに置き換えた案内文を additionalContext として注入する。
// PreToolUse では、セッションごとに最初の1回だけ同じ案内文を注入する。Grok Build 向けの hook の宣言だけが使う。
// どの失敗でも何も書かず exit 0 で終える。

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { run } from "./lib/run.js"

// 注入の目印を残す日数。これより古い目印は、次に目印を作るときに消す
const MARKER_DAYS = 7

// このセッションで初めて呼ばれたときだけ true を返す。目印のファイルを排他で作れたら初めてとみなす。
// 目印を置けないとき(置き場が無い、session_id をファイル名にできない)は false を返し、注入しない。
// 毎回注入すると、ツールの呼び出しのたびに案内文が届く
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

const GUIDE = new URL("../references/guide.md", import.meta.url)
const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url))

let stdin = ""
try {
  stdin = fs.readFileSync(0, "utf8")
} catch {}

// 読み手が先に閉じた標準出力への書き込みの失敗で、終了コードを 0 以外にしない。
process.stdout.on("error", () => {})
process.stdout.write(
  run(stdin, () => fs.readFileSync(GUIDE, "utf8"), SKILLS_DIR, firstInSession)
)
