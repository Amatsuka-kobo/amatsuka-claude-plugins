import { expect, test } from "bun:test"
import path from "node:path"
import {
  advanceRunTo,
  CASES,
  decision,
  hook,
  patchState,
  RECORDED,
  SPEC_DIR,
  setupRun,
  writeConfig,
  writeSpec
} from "./helpers/guard-write-fixtures.js"

// ---------------------------------------------------------------------------
// テストの保護(設計書 §6.13.6、§8.2 の P 系)。testsDir は既定の docs/codiel/tests とし、
// docs/codiel/tests/units/src/a.ts/spec.md の tests に src/__test__/a.test.ts を記録しておく。
// ---------------------------------------------------------------------------

// phase を in_progress にし、tests を記録した spec.md を置いた run を作る。
function setupProtectedRun(phase: string): string {
  const root = setupRun()
  advanceRunTo(root, phase)
  writeSpec(root, SPEC_DIR, `parallel: true\ntests:\n  - ${RECORDED}`)
  return root
}

test("P-1: implement で testsDir の cases.md は deny になり、理由はテストの保護", () => {
  const root = setupProtectedRun("implement")
  const r = hook(root, "Edit", path.join(root, CASES))
  expect(r?.permissionDecision).toBe("deny")
  expect(r?.permissionDecisionReason).toContain(
    `テスト(${CASES})の書き換えを拒否しました。implement 中にテストの期待値を変えると`
  )
})

test("P-2: test-loop で spec.md の tests に載ったファイルは deny", () => {
  const root = setupProtectedRun("test-loop")
  expect(decision(root, RECORDED)).toBe("deny")
  // 1 行の列で書いた tests と、別の仕様のディレクトリの記録も読む
  writeSpec(
    root,
    "docs/codiel/tests/e2e/cli/tool",
    `tests: ["test/e2e/tool.test.ts"]\nparallel: false`
  )
  expect(decision(root, "test/e2e/tool.test.ts")).toBe("deny")
})

test("P-3: implement で どの tests にも載っていないテストファイルは通す", () => {
  const root = setupProtectedRun("implement")
  expect(decision(root, "src/__test__/b.test.ts")).toBe(null)
})

test("P-4: test-code では cases.md も記録されたテストも通す", () => {
  const root = setupProtectedRun("test-code")
  expect(decision(root, CASES)).toBe(null)
  expect(decision(root, RECORDED)).toBe(null)
})

test("implement の途中で入った adjust の間は、cases.md も記録されたテストも通す", () => {
  const root = setupProtectedRun("implement")
  patchState(root, (s) => {
    s.status = "awaiting_human"
    s.adjust = { from: "implement" } as never
  })
  expect(decision(root, CASES)).toBe(null)
  expect(decision(root, RECORDED)).toBe(null)
})

test("P-5: fix-loop で testEdit が無ければ cases.md は deny", () => {
  const root = setupProtectedRun("fix-loop")
  expect(decision(root, CASES)).toBe("deny")
})

test("P-6: fix-loop で testEdit が真の間は cases.md も記録されたテストも通す", () => {
  const root = setupProtectedRun("fix-loop")
  patchState(root, (s) => {
    s.testEdit = true
  })
  expect(decision(root, CASES)).toBe(null)
  expect(decision(root, RECORDED)).toBe(null)
})

test("P-6b: test-loop で testEdit が真の間は cases.md も記録されたテストも通す", () => {
  const root = setupProtectedRun("test-loop")
  patchState(root, (s) => {
    s.testEdit = true
  })
  expect(decision(root, CASES)).toBe(null)
  expect(decision(root, RECORDED)).toBe(null)
})

test("P-7: implement では testEdit が真でも cases.md は deny(test-loop・fix-loop 以外では testEdit を見ない)", () => {
  const root = setupProtectedRun("implement")
  patchState(root, (s) => {
    s.testEdit = true
  })
  expect(decision(root, CASES)).toBe("deny")
})

test("P-8: implement で testsDir が qa/specs なら qa/specs の spec.md は deny、docs/codiel/tests の spec.md は通す", () => {
  const root = setupProtectedRun("implement")
  writeConfig(root, JSON.stringify({ testsDir: "qa/specs" }))
  expect(decision(root, "qa/specs/units/x.ts/spec.md")).toBe("deny")
  expect(decision(root, "docs/codiel/tests/units/x.ts/spec.md")).toBe(null)
})

test("P-9: intent-sync で testsDir が qa/specs なら、docs/ の外でも qa/specs の spec.md を通す", () => {
  const root = setupRun()
  advanceRunTo(root, "intent-sync")
  writeConfig(root, JSON.stringify({ testsDir: "qa/specs" }))
  expect(decision(root, "qa/specs/units/x.ts/spec.md")).toBe(null)
  expect(decision(root, "qa/tools/x.ts")).toBe(null)
})

test("P-10: implement で .codiel/config.json が JSON として読めなければ src への書き込みも deny", () => {
  const root = setupProtectedRun("implement")
  writeConfig(root, "{ testsDir: ")
  const r = hook(root, "Write", path.join(root, "src/index.ts"))
  expect(r?.permissionDecision).toBe("deny")
  expect(r?.permissionDecisionReason).toMatch(/config\.json が不正/)
})

test("サービスの設定だけが不正なら、実装とテスト仕様の書き込みは止めない", () => {
  const root = setupProtectedRun("implement")
  writeConfig(root, '{ "ticket": "jira", "hosts": { "gitlab": "x" } }')
  expect(decision(root, "src/index.ts")).toBe(null)
  const specRoot = setupRun()
  advanceRunTo(specRoot, "test-spec")
  writeConfig(specRoot, '{ "testsDir": "qa", "vcs": "svn" }')
  expect(decision(specRoot, "qa/units/x.ts/spec.md")).toBe(null)
})

test("設定が不正でも、intent-sync では testsDir を通す規則だけを外し、docs/ は通す", () => {
  const root = setupRun()
  advanceRunTo(root, "intent-sync")
  writeConfig(root, JSON.stringify({ testsDir: "/abs/specs" }))
  expect(decision(root, "docs/codiel/tests/units/x.ts/spec.md")).toBe(null)
  // 先に通す範囲の外は、保護の対象を決められないので止める
  expect(decision(root, "src/index.ts")).toBe("deny")
})

// テストの保護を当てる、implement・test-loop・fix-loop 以外のフェーズ
for (const phase of ["intent-sync", "pr", "review", "triage", "finalize"])
  test(`P-12: ${phase} は記録されたテストを deny し、コードと .codiel/ は通す。testEdit は見ない`, () => {
    const root = setupProtectedRun(phase)
    patchState(root, (s) => {
      s.testEdit = true
    })
    expect(decision(root, RECORDED)).toBe("deny")
    expect(decision(root, "src/index.ts")).toBe(null)
    expect(decision(root, ".codiel/runs/demo/notes.md")).toBe(null)
    // intent-sync は testsDir の下を書ける
    const spec = phase === "intent-sync" ? null : "deny"
    expect(decision(root, CASES)).toBe(spec)
    expect(decision(root, `${SPEC_DIR}/spec.md`)).toBe(spec)
    writeConfig(root, "{ testsDir: ")
    expect(decision(root, "src/index.ts")).toBe("deny")
    expect(decision(root, ".codiel/runs/demo/notes.md")).toBe(null)
  })
