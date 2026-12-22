import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  hook,
  patchState,
  RECORDED,
  SLUG,
  SPEC_DIR,
  writeConfig,
  writeSpec
} from "./helpers/guard-write-fixtures.js"
import {
  advanceSubTo,
  patchSub,
  SUB,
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
  // 文書フェーズのサブは、コードもサブの文書も書ける(#578)
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  expect(
    decisionOf(main, path.join(wt, `docs/codiel/runs/${SLUG}/${SUB}/design.md`))
  ).toBeNull()
  advanceSubTo(main, "implement")
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  // cwd がサブの worktree でも同じに判定する
  expect(decisionOf(wt, "src/server/a.ts")).toBeNull()
  // review のサブは、テストの保護が当たる
  advanceSubTo(main, "review")
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  expect(decisionOf(main, path.join(wt, SPEC_DIR, "cases.md"))).toBe("deny")
})

test("フェーズを始めていないサブの worktree への書き込みは通す", () => {
  const { main, wt } = setupWorkflowRun()
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  expect(decisionOf(main, path.join(wt, SPEC_DIR, "cases.md"))).toBeNull()
})

test("サブのテストの保護は、サブの worktree の spec.md から記録済みのテストを読む", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  // メインの作業ツリーの spec.md だけにあるテストは、サブでは保護しない
  writeSpec(main, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  expect(decisionOf(main, path.join(wt, RECORDED))).toBeNull()
  writeSpec(wt, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  const out = hook(main, "Write", path.join(wt, RECORDED))
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/テストの期待値/)
  expect(decisionOf(main, path.join(wt, SPEC_DIR, "cases.md"))).toBe("deny")
  // テストを書くフェーズのサブは、保護に当たらない
  advanceSubTo(main, "test-code")
  expect(decisionOf(main, path.join(wt, RECORDED))).toBeNull()
})

test("fix-loop を通したサブの worktree では、コードの競合の解消は通し、テストの競合は修正に戻す手順へ案内する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "fix-loop")
  patchSub(main, (s) => {
    s.phases["fix-loop"].status = "passed"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  const out = hook(main, "Write", path.join(wt, SPEC_DIR, "cases.md"))
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(
    /git merge --abort.*phase-workflow\.md.*--ruling.*sub-reset --from fix-loop/
  )
})

for (const phase of ["pr", "review"])
  test(`${phase} のサブは、記録されたテストを deny し、サブの worktree のコードは通す`, () => {
    const { main, wt } = setupWorkflowRun()
    advanceSubTo(main, phase)
    writeSpec(wt, SPEC_DIR, `tests:\n  - ${RECORDED}`)
    expect(decisionOf(main, path.join(wt, RECORDED))).toBe("deny")
    expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  })

test("進行中でないサブの worktree はテストの保護だけを当て、形の欠けた state は拒否する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  const target = path.join(wt, "src/server/a.ts")
  const cases = path.join(wt, SPEC_DIR, "cases.md")
  for (const status of ["awaiting_human", "stopped", "completed"]) {
    patchSub(main, (s) => {
      s.status = status as never
    })
    expect(decisionOf(main, target), status).toBeNull()
    expect(decisionOf(main, cases), status).toBe("deny")
  }
  // status の無い state と、中身の無い state
  const raw = JSON.parse(fs.readFileSync(subStatePath(main), "utf8"))
  delete raw.status
  fs.writeFileSync(subStatePath(main), JSON.stringify(raw))
  expect(decisionOf(main, target)).toBeNull()
  expect(decisionOf(main, cases)).toBe("deny")
  fs.writeFileSync(subStatePath(main), "{}")
  const out = hook(main, "Write", target)
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/形が欠けている/)
})

test("マージ済みのサブの worktree は、サブの state で判定しない", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "test-code")
  const cases = path.join(wt, SPEC_DIR, "cases.md")
  expect(decisionOf(main, cases)).toBeNull()
  patchState(main, (s) => {
    for (const e of s.subs ?? []) e.merged = true
  })
  // 親の workflow フェーズのテストの保護が当たる
  expect(decisionOf(main, cases)).toBe("deny")
})

test("読めないサブの state では、サブの worktree への書き込みを拒否する", () => {
  const { main, wt } = setupWorkflowRun()
  fs.writeFileSync(subStatePath(main), "{ broken")
  const out = hook(main, "Write", path.join(wt, "src/server/a.ts"))
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/state を読めない/)
})

test("サブの state.json の直接の編集を拒否する", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, subStatePath(main))).toBe("deny")
})

test("親の workflow フェーズのメインの作業ツリーには、コード系フェーズの規則とテストの保護を当てる", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, "src/server/a.ts")).toBeNull()
  writeSpec(main, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  expect(decisionOf(main, RECORDED)).toBe("deny")
})

test("メインの作業ツリーを symlink 越しに指しても、サブの worktree の新しいファイルをサブの state で判定する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "review")
  const alias = `${main}-alias`
  fs.symlinkSync(main, alias)
  const viaAlias = path.join(
    alias,
    path.relative(main, wt),
    "docs/codiel/tests/units/new/cases.md"
  )
  expect(decisionOf(alias, viaAlias)).toBe("deny")
  advanceSubTo(main, "test-code")
  expect(decisionOf(alias, viaAlias)).toBeNull()
})

test("worktree と名前の先頭が同じ別のディレクトリは、サブの worktree と見なさない", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "design")
  // `<サブの worktree>x` は、サブの worktree の外である
  expect(decisionOf(main, `${wt}x/src/a.ts`)).toBeNull()
})

test("親が人の判断を待つ間も、サブの worktree への書き込みをサブの state で判定する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "review")
  patchState(main, (s) => {
    s.status = "awaiting_human"
  })
  expect(decisionOf(main, path.join(wt, SPEC_DIR, "cases.md"))).toBe("deny")
  // メインの作業ツリーへの書き込みは、今までどおり止めない
  expect(decisionOf(main, `${SPEC_DIR}/cases.md`)).toBeNull()
})

test("サブの domain、Workflow の待ち、symlink を通るパスがあっても、範囲の確認はしない(#585)", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  patchSub(main, (s) => {
    s.domain = "backend"
  })
  patchState(main, (s) => {
    s.waits = [{ id: "workflow-1-1", kind: "workflow", taskId: "t" }] as never
  })
  expect(decisionOf(main, path.join(wt, "src/app/page.tsx"))).toBeNull()
  expect(decisionOf(main, "src/server/a.ts")).toBeNull()
  fs.mkdirSync(path.join(main, "src/inner"), { recursive: true })
  fs.symlinkSync(path.join(main, "src/inner"), path.join(wt, "s"))
  expect(decisionOf(main, `${wt}/s/../escaped.ts`)).toBeNull()
})

test("`.codiel` が外を指す symlink でも、サブの worktree のサブの state のテストの保護が効く(PR #587 の R1-1)", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  writeSpec(wt, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  const real = `${main}-codiel-real`
  fs.renameSync(path.join(main, ".codiel"), real)
  fs.symlinkSync(real, path.join(main, ".codiel"), "dir")
  const viaReal = (rel: string) => path.join(fs.realpathSync(wt), rel)
  expect(decisionOf(main, viaReal(RECORDED))).toBe("deny")
  expect(decisionOf(main, path.join(wt, RECORDED))).toBe("deny")
  advanceSubTo(main, "review")
  expect(decisionOf(main, viaReal(RECORDED))).toBe("deny")
})

test("サブの worktree の docs/intents/** は、config.json が不正でも通し、隣のパスは拒否する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  writeConfig(main, "{ ")
  expect(decisionOf(main, path.join(wt, "docs/intents/x.md"))).toBeNull()
  expect(decisionOf(main, path.join(wt, "docs/notes.md"))).toBe("deny")
})
