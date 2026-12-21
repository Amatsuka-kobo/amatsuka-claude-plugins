// 実行ファイルを探す・起動できるかを確かめる、launchers.test.ts と runtime-smoke.test.ts の共通の関数。

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

/** 実際に起動でき、終了コード0を返すかで、その実行ファイルが使えるかを決める(壊れたシムを除く) */
export function hasCommand(name: string): boolean {
  const probe: Record<string, string[]> = {
    sh: ["-c", "exit 0"],
    pwsh: ["-NoProfile", "-Command", "exit 0"],
    powershell: ["-NoProfile", "-Command", "exit 0"]
  }
  const r = spawnSync(name, probe[name] ?? ["--version"], { stdio: "ignore" })
  return r.error === undefined && r.status === 0
}

/** PATH から実行ファイルを探す。見つからなければ空文字列 */
export function whichSync(
  name: string,
  searchPath = process.env.PATH ?? ""
): string {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""]
  for (const dir of searchPath.split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const p = path.join(dir, name + ext)
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p
    }
  }
  return ""
}
