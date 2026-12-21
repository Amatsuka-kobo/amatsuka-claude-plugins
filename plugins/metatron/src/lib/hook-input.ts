// hook の stdin の JSON を読む。stdin が閉じない環境で固まらないよう時間で打ち切る。
// 読めないときは空のオブジェクトを返し、時間切れなら何も出さずに終了する(フェイルオープン)。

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
    // 打ち切ったら何も出さずに終える。Deno は destroy の後も stdin の EOF まで終了しない
    const timer = setTimeout(() => {
      process.stdin.destroy()
      process.exit(0)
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
