import fs from "node:fs"
import { expect, test } from "vitest"
import { GATED, SKIPPABLE, STAGES } from "../codiel-state.js"
import {
  git,
  init,
  passThrough,
  recordEvaluation,
  run,
  statePath,
  tmpProject,
  UNTIL_PR
} from "./helpers/codiel-state-fixtures.js"

test("STAGES は 14 ステージで、workflow が discuss の直後、intent-sync が test-loop と pr の間のゲート対象フェーズである", () => {
  expect(STAGES).toStrictEqual([
    ["intent"],
    ["discuss"],
    ["workflow"],
    ["design"],
    ["test-spec", "dev-plan"],
    ["test-code"],
    ["implement"],
    ["test-loop"],
    ["intent-sync"],
    ["pr"],
    ["review"],
    ["fix-loop"],
    ["triage"],
    ["adjust"],
    ["finalize"]
  ])
  expect([...GATED].sort()).toStrictEqual([
    "design",
    "dev-plan",
    "fix-loop",
    "implement",
    "intent",
    "intent-sync",
    "test-code",
    "test-loop",
    "test-spec",
    "workflow"
  ])
  expect([...SKIPPABLE].sort()).toStrictEqual(["design", "discuss", "fix-loop"])
})

// --- テスト駆動のフェーズ(設計書 §6.1.1・§6.13.2、A6-1) ---

test("STAGES の 6 番目が test-code で、GATED に含まれ SKIPPABLE に含まれない", () => {
  expect(STAGES[5]).toStrictEqual(["test-code"])
  expect(GATED.has("test-code")).toBe(true)
  expect(SKIPPABLE.has("test-code")).toBe(false)
})

test("init は codiel/<slug> が既にあれば失敗し、state を書かない", () => {
  const root = tmpProject()
  git(root, "branch", "codiel/demo")
  const r = init(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/codiel\/demo が既にあります/)
  expect(fs.existsSync(statePath(root, "demo"))).toBe(false)
})

// phase を開始し、評価 stopId の STOP を mark-ask で記録してから resume する
function stopAndResume(root: string, phase: string, stopId: string): void {
  recordEvaluation(root, "demo", phase, "STOP", stopId)
  const marked = run(root, [
    "mark-ask",
    phase,
    "--slug",
    "demo",
    "--kind",
    "raguel",
    "--verdict",
    "STOP",
    "--evaluation-id",
    stopId
  ])
  expect(marked.code).toBe(0)
  expect(run(root, ["resume", "--slug", "demo"]).code).toBe(0)
}

const gateWith = (root: string, phase: string, id: string) =>
  run(root, [
    "pass-gate",
    phase,
    "--slug",
    "demo",
    "--evaluation-id",
    id,
    "--verdict",
    "PROCEED"
  ])

test("mark-ask を経ずに STOP を記録した後の PROCEED では、implement の pass-gate が失敗する(C3-04)", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
  recordEvaluation(root, "demo", "implement", "STOP", "ev-stop")
  recordEvaluation(root, "demo", "implement", "PROCEED", "ev-fixed")
  const r = gateWith(root, "implement", "ev-fixed")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/Raguel の STOP が記録されています/)
})

test("implement では、STOP の後の新しい PROCEED でも pass-gate が失敗する", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
  stopAndResume(root, "implement", "ev-stop")
  recordEvaluation(root, "demo", "implement", "PROCEED", "ev-fixed")
  const r = gateWith(root, "implement", "ev-fixed")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/Raguel の STOP が記録されています/)
})
