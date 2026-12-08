import type { Asker } from "./approval.js"

/** MCP の elicitation の結果。SDK の ElicitResult のうち、使う部分 */
export type ElicitResultLike = {
  action: "accept" | "decline" | "cancel"
  content?: Record<string, unknown>
}

/** ダイアログの入力の形。真偽値1つで、既定は偽にする。Enter の連打で承認にならない */
export const APPROVAL_SCHEMA = {
  type: "object" as const,
  properties: {
    approve: {
      type: "boolean" as const,
      title: "この言語サーバーの起動を承認する",
      default: false
    }
  },
  required: ["approve"]
}

/**
 * 承認のダイアログを待つ上限。2分。
 * 利用者が見ていない間のサブエージェントの呼び出しを、長く止めない。実測では、待ちは指定より1割ほど長くなる
 */
export const APPROVAL_TIMEOUT_MS = 120_000

/** SDK が、リクエストの上限を過ぎたときに投げる McpError の符号(ErrorCode.RequestTimeout) */
const REQUEST_TIMEOUT_CODE = -32001

/** SDK のサーバーのうち、ダイアログを出すのに使う部分 */
type Elicitor = {
  elicitInput(
    params: { message: string; requestedSchema: typeof APPROVAL_SCHEMA },
    options: { timeout: number }
  ): Promise<ElicitResultLike>
}

/** SDK のサーバーの elicitInput を、createAsker に渡す形に包む */
export function elicitThrough(
  server: Elicitor
): (message: string, timeoutMs: number) => Promise<ElicitResultLike> {
  return (message, timeoutMs) =>
    server.elicitInput(
      { message, requestedSchema: APPROVAL_SCHEMA },
      { timeout: timeoutMs }
    )
}

/**
 * elicitation の結果を、承認・断り・取り消し・時間切れに直す Asker を作る。
 * elicit は、elicitThrough が返す関数。timeoutMs を過ぎたら、符号 -32001 の例外を投げる
 */
export function createAsker(
  elicit: (message: string, timeoutMs: number) => Promise<ElicitResultLike>,
  timeoutMs: number = APPROVAL_TIMEOUT_MS
): Asker {
  return async (message) => {
    let result: ElicitResultLike
    // 壁時計は、待っている間に戻ることがある
    const began = performance.now()
    try {
      result = await elicit(message, timeoutMs)
    } catch (err) {
      // 上限まで答えが無かった。利用者が見ていないので、次の呼び出しでは尋ね直さない。
      // 符号だけでは、クライアントが返した同じ符号のエラーと区別できないので、待った時間も確かめる。
      // タイマーは指定より少し早く切れることがあるので、1割の幅を持たせる
      if (
        (err as { code?: unknown } | null)?.code === REQUEST_TIMEOUT_CODE &&
        performance.now() - began >= timeoutMs * 0.9
      )
        return "timed-out"
      // クライアントが elicitation に対応しない、接続の切断
      return "cancelled"
    }
    if (result.action === "cancel") return "cancelled"
    if (result.action === "decline") return "declined"
    // 真偽値の true だけを承認として扱う
    return result.content?.approve === true ? "approved" : "declined"
  }
}
