#!/usr/bin/env node
// SessionStart と SubagentStart で、references/guide.md の目印を skills ディレクトリの
// 絶対パスに置き換えた案内文を additionalContext として注入する。
// どの失敗でも何も書かず exit 0 で終える。

import fs from "node:fs"
import { fileURLToPath } from "node:url"
import { run } from "./lib/run.js"

const GUIDE = new URL("../references/guide.md", import.meta.url)
const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url))

let stdin = ""
try {
  stdin = fs.readFileSync(0, "utf8")
} catch {}

// 読み手が先に閉じた標準出力への書き込みの失敗で、終了コードを 0 以外にしない。
process.stdout.on("error", () => {})
process.stdout.write(
  run(stdin, () => fs.readFileSync(GUIDE, "utf8"), SKILLS_DIR)
)
