import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import { unfinishedRuns } from "../runs.js"

function writeRun(root: string, slug: string, content: string): void {
  const dir = path.join(root, ".codiel", "runs", slug)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "state.json"), content)
}

const state = (status: string) =>
  JSON.stringify({ version: 2, runId: "x", status, phases: {} })

test("終わっていない run と、直下の state.json を読めない run を数え、終えた run と古い置き場の run は数えない", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "runs-"))
  for (const status of [
    "active",
    "awaiting_human",
    "awaiting_outcome",
    "stopped",
    "completed",
    "rejected"
  ])
    writeRun(root, status, state(status))
  writeRun(root, "broken", "{")
  writeRun(
    root,
    "no-phases",
    JSON.stringify({ version: 2, status: "completed" })
  )
  // 1.2 以前の置き場(try-<n>/)の読めない state は数えない
  writeRun(root, path.join("legacy", "try-1"), "{")
  // state.json の無い run のディレクトリは数えない
  fs.mkdirSync(path.join(root, ".codiel", "runs", "empty"))
  expect(unfinishedRuns(root).sort()).toEqual(
    [
      "active",
      "awaiting_human",
      "awaiting_outcome",
      "broken",
      "no-phases",
      "stopped"
    ].sort()
  )
})

test(".codiel/runs が無ければ空を返す", () => {
  expect(
    unfinishedRuns(fs.mkdtempSync(path.join(os.tmpdir(), "runs-")))
  ).toEqual([])
})
