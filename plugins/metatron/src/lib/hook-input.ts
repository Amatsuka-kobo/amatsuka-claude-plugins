// hook の stdin の JSON を読む。stdin が閉じない環境で固まらないよう時間で打ち切る。
// 読めないときは空のオブジェクトを返す(フェイルオープン)。

/** stdin を待つ上限。 */
const STDIN_TIMEOUT_MS = 2000

export interface HookInput {
  cwd?: unknown
  [key: string]: unknown
}

export function readHookInput(): Promise<HookInput> {
  return new Promise((resolve) => {
    let data = ""
    let settled = false
    const finish = (value: HookInput): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      process.stdin.destroy()
      finish({})
    }, STDIN_TIMEOUT_MS)
    process.stdin.setEncoding("utf8")
    process.stdin.on("data", (chunk) => {
      data += chunk
    })
    process.stdin.on("end", () => {
      try {
        const parsed: unknown = JSON.parse(data)
        finish(
          typeof parsed === "object" && parsed !== null
            ? (parsed as HookInput)
            : {}
        )
      } catch {
        finish({})
      }
    })
    process.stdin.on("error", () => finish({}))
  })
}
