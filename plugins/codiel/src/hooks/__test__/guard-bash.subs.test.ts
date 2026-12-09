import { expect, test } from "vitest"
import { hook, MARKER } from "./helpers/guard-bash-fixtures.js"
import { patchState } from "./helpers/guard-write-fixtures.js"
import {
  advanceSubTo,
  PARENT_BRANCH,
  patchSub,
  SUB_BRANCH,
  setupWorkflowRun
} from "./helpers/workflow-fixtures.js"

// ---------------------------------------------------------------------------
// Workflow モードの親 run と、サブ intent の push・PR の作成。
// コマンドの cd・pushd・git -C の行き先がサブの worktree なら、サブの state で判定する。
// hook の入力の cwd は、サブの担当の呼び出しでもメインの作業ツリーのままである。
// ---------------------------------------------------------------------------

const decisionOf = (cwd: string, cmd: string) =>
  hook(cwd, cmd)?.permissionDecision ?? null

const PR_CREATE = `gh pr create --title t --body "本文 ${MARKER}" --label codiel`

// サブを、test-loop を通して pr を進めている状態にする
function subAtPr() {
  const run = setupWorkflowRun()
  advanceSubTo(run.main, "pr")
  return run
}

test("サブの test-loop の合格の後は、cd と git -C のどちらでも、サブのブランチの push を通す", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && git push -u origin ${SUB_BRANCH}`,
    `git -C ${wt} push origin ${SUB_BRANCH}`,
    `( cd ${wt} && git push origin ${SUB_BRANCH}:${SUB_BRANCH} )`
  ])
    expect(decisionOf(main, cmd), cmd).toBeNull()
  // cwd がサブの worktree のときも同じ
  expect(decisionOf(wt, `git push -u origin ${SUB_BRANCH}`)).toBeNull()
})

test("サブの test-loop の合格の前は、サブのブランチの push を拒否する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  const out = hook(main, `cd ${wt} && git push -u origin ${SUB_BRANCH}`)
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/test-loop の合格の後/)
})

test("サブの文脈では、refspec の無い push・HEAD・ほかのブランチ・保護ブランチの push を拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && git push`,
    `cd ${wt} && git push origin`,
    `cd ${wt} && git push origin HEAD`,
    `cd ${wt} && git push origin ${PARENT_BRANCH}`,
    `cd ${wt} && git push origin ${SUB_BRANCH} ${PARENT_BRANCH}`,
    `cd ${wt} && git push origin main`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

test("ブランチを作り直した後は、進みの表の今のブランチだけを通す", () => {
  const { main, wt } = subAtPr()
  patchState(main, (s) => {
    for (const e of s.subs ?? []) e.branch = `${SUB_BRANCH}-r1`
  })
  expect(decisionOf(main, `cd ${wt} && git push origin ${SUB_BRANCH}`)).toBe(
    "deny"
  )
  expect(
    decisionOf(main, `cd ${wt} && git push origin ${SUB_BRANCH}-r1`)
  ).toBeNull()
})

test("サブ PR の作成は、サブの pr フェーズで、親ブランチを base にしたものだけを通す", () => {
  const { main, wt } = subAtPr()
  expect(
    decisionOf(main, `cd ${wt} && ${PR_CREATE} --base ${PARENT_BRANCH}`)
  ).toBeNull()
  const noBase = hook(main, `cd ${wt} && ${PR_CREATE}`)
  expect(noBase?.permissionDecision).toBe("deny")
  expect(noBase?.permissionDecisionReason).toMatch(/親ブランチに向けて/)
  expect(decisionOf(main, `cd ${wt} && ${PR_CREATE} --base main`)).toBe("deny")
  // ラベルの無い PR は、標準の run と同じく拒否する
  expect(
    decisionOf(
      main,
      `cd ${wt} && gh pr create --title t --body "本文 ${MARKER}" --base ${PARENT_BRANCH}`
    )
  ).toBe("deny")
  advanceSubTo(main, "implement")
  expect(
    decisionOf(main, `cd ${wt} && ${PR_CREATE} --base ${PARENT_BRANCH}`)
  ).toBe("deny")
})

test("サブの文脈の Issue の作成を拒否する", () => {
  const { main, wt } = subAtPr()
  expect(
    decisionOf(main, `cd ${wt} && gh issue create --title t --body "${MARKER}"`)
  ).toBe("deny")
})

test("親とサブ、または別々の作業ツリーにまたがる push は、人に確かめる", () => {
  const { main, wt } = subAtPr()
  const out = hook(
    main,
    `git -C ${wt} push origin ${SUB_BRANCH} && git push origin ${PARENT_BRANCH}`
  )
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/複数の作業ツリー/)
})

test("cd も git -C も無い push は、親の state で判定する", () => {
  const { main } = subAtPr()
  // 親の workflow フェーズでは、サブのブランチの push を通さない
  expect(decisionOf(main, `git push origin ${SUB_BRANCH}`)).toBe("deny")
})

test("親の workflow フェーズでは、親ブランチの push だけを test-loop の合格の前でも通す", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, `git push -u origin ${PARENT_BRANCH}`)).toBeNull()
  for (const cmd of [
    "git push",
    "git push origin HEAD",
    "git push origin feature/x",
    `git push origin ${PARENT_BRANCH} feature/x`
  ]) {
    const out = hook(main, cmd)
    expect(out?.permissionDecision, cmd).toBe("deny")
    expect(out?.permissionDecisionReason, cmd).toMatch(/親ブランチだけ/)
  }
})

test("親の workflow フェーズの後は、標準の run と同じ push の規則に戻る", () => {
  const { main } = setupWorkflowRun()
  patchState(main, (s) => {
    s.phases.workflow.status = "passed"
    s.phases["test-loop"].status = "in_progress"
    s.phase = "test-loop"
  })
  const out = hook(main, `git push -u origin ${PARENT_BRANCH}`)
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/test-loop の合格の後/)
})

test("gh pr merge と gh pr close は、親の workflow フェーズでも今までどおり通る", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, "gh pr merge 12 --merge")).toBeNull()
  expect(decisionOf(main, "gh pr close 12")).toBeNull()
})

test("読めないサブの state では、サブの文脈の push を人に確かめる", () => {
  const { main, wt } = subAtPr()
  patchSub(main, (s) => {
    ;(s as unknown as { phases: unknown }).phases = null
  })
  const out = hook(main, `cd ${wt} && git push origin ${SUB_BRANCH}`)
  expect(["ask", "deny"]).toContain(out?.permissionDecision)
})
