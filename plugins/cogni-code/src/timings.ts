/** 上限と間隔の数値。単位はミリ秒。テストで差し替える */
export type Timings = {
  /** 起動の上限の既定 */
  startupMs: number
  /** リクエストの打ち切り */
  requestMs: number
  /** 停止の各段階 */
  stopStepMs: number
  /** ContentModified などの送り直しの間隔 */
  retryDelayMs: number
  /** アイドル停止までの時間 */
  idleMs: number
  /** アイドルを調べる間隔 */
  idleCheckMs: number
  /** git の子プロセスの打ち切り */
  gitMs: number
  /** roots/list の応答待ち */
  rootsMs: number
  /** 診断の動的な登録を待つ時間 */
  registrationMs: number
  /** 採った診断の通知の後に、後続の通知を待つ時間 */
  pushSettleMs: number
  /** 1件の文書で診断の通知を待つ上限。待ち1回ごと */
  pushWaitMs: number
  /** 1回の呼び出しで診断の通知待ちに使う合計の上限 */
  pushBudgetMs: number
}

export const DEFAULT_TIMINGS: Timings = {
  startupMs: 60_000,
  requestMs: 60_000,
  stopStepMs: 2_000,
  retryDelayMs: 200,
  idleMs: 600_000,
  idleCheckMs: 60_000,
  gitMs: 10_000,
  rootsMs: 5_000,
  registrationMs: 2_000,
  pushSettleMs: 1_000,
  pushWaitMs: 10_000,
  pushBudgetMs: 30_000
}
