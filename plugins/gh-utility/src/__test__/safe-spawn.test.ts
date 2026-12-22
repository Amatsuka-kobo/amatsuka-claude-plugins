import { afterEach, expect, test, vi } from "bun:test"
import path from "node:path"

const spawnSync = vi.fn(() => ({ status: 0, stdout: "", stderr: "" }))
vi.mock("node:child_process", () => ({ spawnSync }))

const { safeSpawn } = await import("../safe-spawn.js")

const originalPath = process.env.PATH
afterEach(() => {
  process.env.PATH = originalPath
  spawnSync.mockClear()
})

test("PATH の空の要素と相対の要素を外し、絶対パスの要素だけを渡す", () => {
  const abs = path.resolve("/usr/bin")
  process.env.PATH = ["", ".", abs, "bin", ""].join(path.delimiter)
  safeSpawn("gh", ["--version"])
  const call = spawnSync.mock.calls[0] as unknown as [
    string,
    string[],
    { env: { PATH: string } }
  ]
  expect(call[2].env.PATH).toBe(abs)
})

test("絶対パスの要素が残らないときは起動せず status: null を返す", () => {
  process.env.PATH = [".", ""].join(path.delimiter)
  const res = safeSpawn("gh", ["--version"])
  expect(res.status).toBeNull()
  expect(spawnSync).not.toHaveBeenCalled()
})
