// hook が、Raguel の記録を守る run があるかを調べる(#435)。lib.ts は codiel-state.ts から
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

// root の .codiel/runs の直下の、終わっていない run の slug。1.2 以前の置き場の run は数えない。
// 直下の state.json を読めない run は、終わっているかを確かめられないので数える(記録の保護の側に倒す)
export function unfinishedRuns(root: string): string[] {
  const runsRoot = path.join(root, ".codiel", "runs")
  let dirs: fs.Dirent[]
  try {
    dirs = fs.readdirSync(runsRoot, { withFileTypes: true })
  } catch {
    return []
  }
  return dirs.flatMap((d) => {
    if (!d.isDirectory()) return []
    const direct = fs.existsSync(path.join(runsRoot, d.name, "state.json"))
    try {
      const r = readRun(root, d.name)
      if (r === null || r.legacy) return []
      if (typeof r.state.phases !== "object" || r.state.phases === null)
        return direct ? [d.name] : []
      return UNFINISHED.has(r.state.status) ? [d.name] : []
    } catch {
      return direct ? [d.name] : []
    }
  })
}
