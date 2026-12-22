import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  advanceRunTo,
  decision,
  hook,
  patchState,
  RECORDED,
  setupRun,
  writeArchitecture,
  writeConfig
} from "./helpers/guard-write-fixtures.js"

// ---------------------------------------------------------------------------
// E2E のレポートと runsDir(設計書 §6.17.6、§8.2 の R 系)。slug は demo、testsDir と runsDir は
// ケースに書いたものを除いて既定の docs/codiel/tests と docs/codiel/runs とする。
// mapped のケースでは、ドメイン x の範囲を src/x/** とする。
// ---------------------------------------------------------------------------

const REPORT_DIR =
  "docs/codiel/tests/e2e/frontend/login/reports/20261001-121500-demo-try1"
const RUN_DOC = (name: string) => `docs/codiel/runs/demo/${name}`

// phase を in_progress にし、mapped でドメイン x を当てた run を作る。
function setupMappedRun(phase: string): string {
  const root = setupRun()
  advanceRunTo(root, phase)
  writeArchitecture(root, { x: ["src/x/**"] })
  patchState(root, (s) => {
    s.domainMode = "mapped"
    s.domain = "x"
  })
  return root
}

test("R-1: implement・mapped・domain x で、E2E のレポートを通す", () => {
  const root = setupMappedRun("implement")
  expect(decision(root, `${REPORT_DIR}/summary.md`)).toBe(null)
  expect(decision(root, `${REPORT_DIR}/results.json`)).toBe(null)
})

test("R-2: implement・mapped・domain x で、仕様のディレクトリの cases.md はテストの保護が免除より先に効く", () => {
  const root = setupMappedRun("implement")
  const cases = "docs/codiel/tests/e2e/frontend/login/cases.md"
  const r = hook(root, "Write", path.join(root, cases))
  expect(r?.permissionDecision).toBe("deny")
  expect(r?.permissionDecisionReason).toContain(`テスト(${cases})`)
})

test("R-3: test-loop・domain なしで、E2E のレポートの failure.md はテストの保護の対象外で通す", () => {
  const root = setupRun()
  advanceRunTo(root, "test-loop")
  expect(decision(root, `${REPORT_DIR}/failure.md`)).toBe(null)
})

test("R-4: intent-sync で runsDir が notes/runs なら、docs/ の外の <runsDir>/ を通す", () => {
  const root = setupRun()
  advanceRunTo(root, "intent-sync")
  writeConfig(root, JSON.stringify({ runsDir: "notes/runs" }))
  expect(decision(root, "notes/runs/demo/design.md")).toBe(null)
  expect(decision(root, "notes/other.md")).toBe(null)
})

test("R-5: コード系フェーズと pr 以降で、<runsDir>/ の run の文書は通す", () => {
  for (const phase of [
    "test-code",
    "implement",
    "fix-loop",
    "review",
    "triage",
    "finalize"
  ]) {
    const root = setupRun()
    advanceRunTo(root, phase)
    expect(decision(root, RUN_DOC("design.md")), phase).toBe(null)
  }
})

test("R-7: intent-sync で config.json の runsDir が /abs なら、<runsDir>/ を通す規則だけを外す", () => {
  const root = setupRun()
  advanceRunTo(root, "intent-sync")
  writeConfig(root, JSON.stringify({ runsDir: "/abs" }))
  expect(decision(root, "notes/runs/demo/design.md")).toBe("deny")
  // docs/ と .codiel/ を通す規則は残る
  expect(decision(root, RUN_DOC("design.md"))).toBe(null)
})

test("R-9: test-code は config.json が不正でも、書き込みを通す", () => {
  const root = setupRun()
  advanceRunTo(root, "test-code")
  writeConfig(root, "{ runsDir: ")
  expect(decision(root, RECORDED)).toBe(null)
})

// --- .codiel/config.json の保護(testsDir と runsDir を書き換えて、テストの保護を外すのを防ぐ) ---

test("implement と test-loop と fix-loop の間、config.json への Write と Edit は deny になる", () => {
  for (const phase of ["implement", "test-loop", "fix-loop"]) {
    const root = setupRun()
    advanceRunTo(root, phase)
    for (const tool of ["Write", "Edit"]) {
      const r = hook(root, tool, path.join(root, ".codiel/config.json"))
      expect(r?.permissionDecision, `${phase} ${tool}`).toBe("deny")
      expect(r?.permissionDecisionReason).toContain("testsDir と runsDir")
    }
  }
})

test("文書フェーズ(intent)の間も、config.json への Write は deny になり、run の文書は通す", () => {
  const root = setupRun()
  expect(decision(root, ".codiel/config.json")).toBe("deny")
  expect(decision(root, ".codiel/runs/demo/intent.md")).toBe(null)
})

test("awaiting_human の run でも config.json への Write は deny になる", () => {
  const root = setupRun()
  advanceRunTo(root, "implement")
  patchState(root, (s) => {
    s.status = "awaiting_human"
  })
  expect(decision(root, ".codiel/config.json")).toBe("deny")
})

test("worktree の中の config.json の写しも deny し、config.json が不正でも deny は変わらない", () => {
  const root = setupRun()
  advanceRunTo(root, "implement")
  writeConfig(root, "{ runsDir: ")
  expect(decision(root, ".codiel/config.json")).toBe("deny")
  expect(decision(root, ".codiel/worktrees/demo/s1/.codiel/config.json")).toBe(
    "deny"
  )
})

test("config.json を書き換えられないので、testsDir の cases.md の保護は外れない", () => {
  const root = setupRun()
  advanceRunTo(root, "implement")
  expect(decision(root, ".codiel/config.json")).toBe("deny")
  expect(decision(root, "docs/codiel/tests/e2e/frontend/login/cases.md")).toBe(
    "deny"
  )
})

test("run が無いときと、run が終わった後は、config.json への Write を通す", () => {
  const none = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  expect(hook(none, "Write", path.join(none, ".codiel/config.json"))).toBe(null)
  const done = setupRun()
  patchState(done, (s) => {
    s.status = "completed"
  })
  expect(hook(done, "Write", path.join(done, ".codiel/config.json"))).toBe(null)
})
