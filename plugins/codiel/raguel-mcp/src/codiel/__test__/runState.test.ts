import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
// 2 者比較テスト。テスト時だけ codiel の src の型を相対パスで読み、項目の名前の食い違いを型検査で止める
import type { RunState } from "../../../../src/codiel-state"
import { makeTmpDir } from "../../subject/__test__/helpers/gitRepo.js"
import { readRewoundEvaluations } from "../runState"

const FIELD: keyof RunState = "rewoundEvaluations"

function project(runId: string, state: string): string {
  const root = makeTmpDir("raguel-runstate-")
  const dir = path.join(root, ".codiel", "runs", runId)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "state.json"), state)
  return root
}

describe("readRewoundEvaluations", () => {
  it("run の state の rewoundEvaluations の文字列だけを返す", () => {
    const root = project(
      "demo",
      JSON.stringify({ [FIELD]: ["ev-1", 2, "ev-2"] })
    )
    expect(readRewoundEvaluations(root, "demo")).toEqual(
      new Set(["ev-1", "ev-2"])
    )
  })

  it("state が無い・壊れている・項目が無いときは空", () => {
    const root = project("demo", "{")
    expect(readRewoundEvaluations(root, "demo").size).toBe(0)
    expect(readRewoundEvaluations(root, "other").size).toBe(0)
    const plain = project("demo", JSON.stringify({ phase: "design" }))
    expect(readRewoundEvaluations(plain, "demo").size).toBe(0)
  })

  it("slug の形でない run ID(サブの run ID・置き場の外を指す値)は読まない", () => {
    const root = project("demo.s1", JSON.stringify({ [FIELD]: ["ev-1"] }))
    expect(readRewoundEvaluations(root, "demo.s1").size).toBe(0)
    expect(readRewoundEvaluations(root, "../demo").size).toBe(0)
  })
})
