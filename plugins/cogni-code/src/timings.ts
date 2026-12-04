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
}

export const DEFAULT_TIMINGS: Timings = {
  startupMs: 60_000,
  requestMs: 60_000,
  stopStepMs: 2_000,
  retryDelayMs: 200,
  idleMs: 600_000,
  idleCheckMs: 60_000,
  gitMs: 10_000,
  rootsMs: 5_000
}
