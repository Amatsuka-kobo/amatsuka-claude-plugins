import { expect, test } from "bun:test"
import fs from "node:fs"
import { GATED, SKIPPABLE, STAGES } from "../codiel-state.js"
import {
  git,
  init,
  statePath,
  tmpProject
} from "./helpers/codiel-state-fixtures.js"

test("STAGES は 15 ステージで、workflow が discuss の直後、intent-sync が test-loop と pr の間のゲート対象フェーズである", () => {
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
  expect([...SKIPPABLE].sort()).toStrictEqual([
    "design",
    "discuss",
    "fix-loop",
    "test-code",
    "test-spec"
  ])
})

// --- テスト駆動のフェーズ(設計書 §6.1.1・§6.13.2、A6-1) ---

test("STAGES の 6 番目が test-code で、GATED と SKIPPABLE に含まれる", () => {
  expect(STAGES[5]).toStrictEqual(["test-code"])
  expect(GATED.has("test-code")).toBe(true)
  expect(SKIPPABLE.has("test-code")).toBe(true)
})

test("init は codiel/<slug> が既にあれば失敗し、state を書かない", () => {
  const root = tmpProject()
  git(root, "branch", "codiel/demo")
  const r = init(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/codiel\/demo が既にあります/)
  expect(fs.existsSync(statePath(root, "demo"))).toBe(false)
})
