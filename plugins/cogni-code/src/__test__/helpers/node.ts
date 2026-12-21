import { execFileSync } from "node:child_process"

let cached: string | undefined

/**
 * node の実行ファイルのパス。npm の本体と、npm が作る .cmd が起動する node を指す。
 * bun test では process.execPath が bun を指すので、PATH の node に聞く
 */
export function nodeExecPath(): string {
  if (process.versions.bun === undefined) return process.execPath
  if (cached === undefined) {
    try {
      cached = execFileSync("node", ["-p", "process.execPath"], {
        encoding: "utf8"
      }).trim()
    } catch (e) {
      throw new Error("PATH に node が無い", { cause: e })
    }
  }
  return cached
}
