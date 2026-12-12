// hook が、Raguel の設定と記録を守る run があるかを調べる(#435)。lib.ts は codiel-state.ts から
// import されるので、codiel-state.ts を実行時に読むこの関数は別のファイルに置く
import fs from "node:fs"
import path from "node:path"
import { type RunStatus, readRun } from "../codiel-state.js"

// 人が reopen で続けられる run の status。Raguel の記録は、この run の再開と adjust-end の検査に使われる
const UNFINISHED = new Set<RunStatus>([
  "active",
  "awaiting_human",
  "awaiting_outcome",
  "stopped"
])

// root の .codiel/runs の直下の、終わっていない run の slug。1.2 以前の置き場の run と、
// state を読めない run(再開できない)は数えない
export function unfinishedRuns(root: string): string[] {
  let dirs: fs.Dirent[]
  try {
    dirs = fs.readdirSync(path.join(root, ".codiel", "runs"), {
      withFileTypes: true
    })
  } catch {
    return []
  }
  return dirs.flatMap((d) => {
    if (!d.isDirectory()) return []
    try {
      const r = readRun(root, d.name)
      return r !== null && !r.legacy && UNFINISHED.has(r.state.status)
        ? [d.name]
        : []
    } catch {
      return []
    }
  })
}
