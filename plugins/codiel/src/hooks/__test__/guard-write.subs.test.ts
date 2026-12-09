import fs from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import {
  hook,
  patchState,
  RECORDED,
  SLUG,
  SPEC_DIR,
  writeSpec
} from "./helpers/guard-write-fixtures.js"
import {
  advanceSubTo,
  patchSub,
  SUB,
  SUB_INTENT,
  setupWorkflowRun,
  subStatePath
} from "./helpers/workflow-fixtures.js"

// ---------------------------------------------------------------------------
// Workflow モードの親 run と、サブ intent の worktree への書き込み。
// サブの worktree の中は、サブの state のフェーズと domain で判定する。
// ---------------------------------------------------------------------------

const decisionOf = (cwd: string, file: string) =>
  hook(cwd, "Write", file)?.permissionDecision ?? null

test("サブの worktree への書き込みは、サブの state のフェーズで判定する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "design")
  // 文書フェーズのサブは、コードを書けない。サブの文書は書ける
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBe("ask")
  expect(
    decisionOf(main, path.join(wt, `docs/codiel/runs/${SLUG}/${SUB}/design.md`))
  ).toBeNull()
  advanceSubTo(main, "implement")
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  // cwd がサブの worktree でも同じに判定する
  expect(decisionOf(wt, "src/server/a.ts")).toBeNull()
  // コード系フェーズのサブは、run の文書を書き換えない
  expect(
    decisionOf(main, path.join(wt, `docs/codiel/runs/${SLUG}/${SUB}/design.md`))
  ).toBe("ask")
})

test("フェーズを始めていないサブの worktree への書き込みは、人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBe("ask")
})

test("サブの worktree への書き込みには、サブの state の domain を当てる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  patchSub(main, (s) => {
    s.domain = "backend"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  const out = hook(main, "Write", path.join(wt, "src/app/page.tsx"))
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/backend の担当範囲外/)
  // 親の state の domain は、サブの worktree に当てない
  patchSub(main, (s) => {
    s.domain = null
  })
  patchState(main, (s) => {
    s.domain = "frontend"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
})

test("サブのテストの保護は、サブの worktree の spec.md から記録済みのテストを読む", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  // メインの作業ツリーの spec.md だけにあるテストは、サブでは保護しない
  writeSpec(main, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  expect(decisionOf(main, path.join(wt, RECORDED))).toBeNull()
  writeSpec(wt, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  const out = hook(main, "Write", path.join(wt, RECORDED))
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/改竄の疑い/)
  expect(decisionOf(main, path.join(wt, SPEC_DIR, "cases.md"))).toBe("ask")
  // テストを書くフェーズのサブは、保護に当たらない
  advanceSubTo(main, "test-code")
  expect(decisionOf(main, path.join(wt, RECORDED))).toBeNull()
})

test("fix-loop を通したサブの worktree では、コンフリクトの解消の書き込みを通す", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "fix-loop")
  patchSub(main, (s) => {
    s.phases["fix-loop"].status = "passed"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
})

test("人の判断を待つサブの worktree への書き込みは止めない", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "design")
  patchSub(main, (s) => {
    s.status = "awaiting_human"
    s.phases.design.status = "awaiting_human"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
})

test("マージ済みのサブの worktree は、サブの state で判定しない", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "design")
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBe("ask")
  patchState(main, (s) => {
    for (const e of s.subs ?? []) e.merged = true
  })
  // 親の workflow フェーズ(コード系)の規則で通る
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
})

test("読めないサブの state では、サブの worktree への書き込みを人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  fs.writeFileSync(subStatePath(main), "{ broken")
  const out = hook(main, "Write", path.join(wt, "src/server/a.ts"))
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/state を読めない/)
})

test("サブの state.json の直接の編集を拒否する", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, subStatePath(main))).toBe("deny")
})

test("サブ intent の文書への書き込みは、どのフェーズでも通す", () => {
  const { main } = setupWorkflowRun()
  // 親の workflow フェーズでは、ほかの intent 文書は想定外
  expect(decisionOf(main, "docs/intents/2026-09-27-other.md")).toBe("ask")
  expect(decisionOf(main, SUB_INTENT)).toBeNull()
  // 登録の前のサブ intent は、frontmatter の parent で見分ける
  const unregistered = "docs/intents/2026-09-27-sub-b.md"
  fs.mkdirSync(path.join(main, "docs/intents"), { recursive: true })
  fs.writeFileSync(
    path.join(main, unregistered),
    `---\nslug: sub-b\nparent: ${SLUG}\n---\n`
  )
  expect(decisionOf(main, unregistered)).toBeNull()
  fs.writeFileSync(
    path.join(main, unregistered),
    "---\nslug: sub-b\nparent: another\n---\n"
  )
  expect(decisionOf(main, unregistered)).toBe("ask")
})

test("親の workflow フェーズのメインの作業ツリーには、コード系フェーズの規則とテストの保護を当てる", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, "src/server/a.ts")).toBeNull()
  writeSpec(main, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  expect(decisionOf(main, RECORDED)).toBe("ask")
  expect(decisionOf(main, `docs/codiel/runs/${SLUG}/design.md`)).toBe("ask")
})

test("Workflow の待ちが残る間は、メインの作業ツリーの .codiel/ の外への書き込みを人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  patchState(main, (s) => {
    s.waits = [
      {
        id: "workflow-1-1",
        purpose: "サブ intent の実装",
        phase: "workflow",
        startedAt: "2026-12-09T00:00:00.000Z"
      }
    ]
  })
  const out = hook(main, "Write", "src/server/a.ts")
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/Workflow の実行中/)
  // サブの worktree の中と、.codiel/ の下は対象にしない
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  expect(
    decisionOf(
      main,
      path.join(path.dirname(subStatePath(main)), "reports/report.md")
    )
  ).toBeNull()
  // ほかの待ちでは確かめない
  patchState(main, (s) => {
    if (s.waits) s.waits[0].id = "gate-workflow-1"
  })
  expect(decisionOf(main, "src/server/a.ts")).toBeNull()
})
