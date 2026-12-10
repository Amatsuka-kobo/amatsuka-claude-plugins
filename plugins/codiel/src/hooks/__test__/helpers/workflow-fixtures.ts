import fs from "node:fs"
import path from "node:path"
import {
  type RunState,
  readState,
  STAGES,
  type SubEntry,
  writeState
} from "../../../codiel-state.js"
import {
  git,
  patchState,
  SLUG,
  setupGitRun,
  statePathFor
} from "./guard-write-fixtures.js"

export const SUB = "sub-a"
export const SUB_BRANCH = `codiel/${SLUG}--${SUB}-try-1`
export const PARENT_BRANCH = `codiel/${SLUG}`
export const SUB_WT_REL = `.codiel/worktrees/${SLUG}/${SUB}`
export const SUB_INTENT = `docs/intents/2026-09-27-${SUB}.md`

// 親 run が受け持ち、サブの state では通した扱いにするフェーズ
const PARENT_ONLY = [
  "intent",
  "carry-over",
  "discuss",
  "workflow",
  "intent-sync",
  "triage",
  "finalize"
]
// Workflow モードの親 run が、サブ intent に任せるフェーズ
const SUB_ONLY = ["design", "test-spec", "dev-plan", "test-code", "implement"]

export function subStatePath(main: string, sub = SUB): string {
  return path.join(
    path.dirname(statePathFor(main, SLUG)),
    "subs",
    sub,
    "state.json"
  )
}

export function patchSub(
  main: string,
  fn: (s: RunState) => void,
  sub = SUB
): void {
  const p = subStatePath(main, sub)
  const s = readState(p)
  fn(s)
  writeState(p, s)
}

// サブの state を、phase を進めている状態にする。phase より前のフェーズは通した扱いにする
export function advanceSubTo(main: string, phase: string, sub = SUB): void {
  const order = STAGES.flat()
  patchSub(
    main,
    (s) => {
      for (const ph of order) {
        if (PARENT_ONLY.includes(ph)) continue
        const before = order.indexOf(ph) < order.indexOf(phase)
        s.phases[ph].status = before
          ? "passed"
          : ph === phase
            ? "in_progress"
            : "pending"
      }
      s.phase = phase
    },
    sub
  )
}

// Workflow モードの親 run を workflow フェーズまで進め、サブ intent を 1 件登録して worktree を作る。
// 返すのは、メインの作業ツリーとサブの worktree の絶対パスである
export function setupWorkflowRun(): { main: string; wt: string } {
  const main = setupGitRun("discuss")
  const entry: SubEntry = {
    k: 1,
    slug: SUB,
    intent: SUB_INTENT,
    issue: null,
    scale: "standard",
    depends: [],
    worktree: SUB_WT_REL,
    branch: SUB_BRANCH,
    raguelRunId: `${SLUG}-try-1-s1`,
    merged: false,
    round: 1,
    failures: 0
  }
  patchState(main, (s) => {
    s.mode = "workflow"
    s.phases.discuss.status = "passed"
    for (const ph of SUB_ONLY)
      Object.assign(s.phases[ph], { status: "passed", verdict: "SKIPPED" })
    s.phases.workflow = {
      status: "in_progress",
      attempts: 0,
      evaluationId: null,
      verdict: null,
      note: null
    }
    s.phase = "workflow"
    s.subs = [entry]
  })
  git(main, ["worktree", "add", "-q", "-b", SUB_BRANCH, SUB_WT_REL])
  const parent = readState(statePathFor(main, SLUG))
  const sub: RunState = {
    ...structuredClone(parent),
    mode: "sub",
    branch: SUB_BRANCH,
    raguelRunId: entry.raguelRunId,
    intent: SUB_INTENT,
    phase: null,
    domain: null
  }
  delete sub.subs
  for (const ph of STAGES.flat())
    sub.phases[ph] = PARENT_ONLY.includes(ph)
      ? {
          status: "passed",
          attempts: 0,
          evaluationId: null,
          verdict: "SKIPPED",
          note: "mode: sub"
        }
      : {
          status: "pending",
          attempts: 0,
          evaluationId: null,
          verdict: null,
          note: null
        }
  fs.mkdirSync(path.dirname(subStatePath(main)), { recursive: true })
  writeState(subStatePath(main), sub)
  return { main, wt: path.join(main, SUB_WT_REL) }
}
