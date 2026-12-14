/**
 * codiel の run の state(<projectRoot>/.codiel/runs/<runId>/state.json)から、Raguel が使う記録だけを読む。
 * state は codiel-state だけが書き、hook が書き込みを止めるので、オーケストレーターの申告に当たらない。
 * codiel の src は import せず、ここで独立に読む(ARCHITECTURE の禁止事項)。
 */

import fs from "node:fs"
import path from "node:path"
import { log } from "../core/log.js"

// codiel の slug の形。サブの run ID(<slug>.s<k>)と、置き場の外を指す値は読まない
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

/**
 * codiel-state がフェーズを戻したときに残した、戻す前の評価の evaluationId(1.3 設計書 8章 S5)。
 * common/resubmission-loop はこれを比べる相手から外す。state が無い・読めないときは空
 */
export function readRewoundEvaluations(
  projectRoot: string,
  runId: string
): Set<string> {
  if (!SLUG_RE.test(runId)) return new Set()
  const file = path.join(projectRoot, ".codiel", "runs", runId, "state.json")
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT")
      log.warn("codiel の state を読めません", { path: file })
    return new Set()
  }
  const list =
    raw !== null && typeof raw === "object"
      ? (raw as { rewoundEvaluations?: unknown }).rewoundEvaluations
      : undefined
  return new Set(
    Array.isArray(list)
      ? list.filter((id): id is string => typeof id === "string")
      : []
  )
}
