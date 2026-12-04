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

/** 承認のダイアログを待つ上限。10分 */
export const APPROVAL_TIMEOUT_MS = 600_000

/**
 * elicitation の結果を、承認・断り・取り消しに直す Asker を作る。
 * elicit は、SDK の server.elicitInput を包んだ関数。timeoutMs を過ぎたら例外を投げる
 */
export function createAsker(
  elicit: (message: string, timeoutMs: number) => Promise<ElicitResultLike>,
  timeoutMs: number = APPROVAL_TIMEOUT_MS
): Asker {
  return async (message) => {
    let result: ElicitResultLike
    try {
      result = await elicit(message, timeoutMs)
    } catch {
      // クライアントが elicitation に対応しない、時間切れ、接続の切断
      return "cancelled"
    }
    if (result.action === "cancel") return "cancelled"
    if (result.action === "decline") return "declined"
    // 真偽値の true だけを承認として扱う
    return result.content?.approve === true ? "approved" : "declined"
  }
}
