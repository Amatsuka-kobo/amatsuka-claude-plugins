import { afterEach, describe, expect, it } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { resolveProject } from "../locate.js"

const original = process.env.PATH
afterEach(() => {
  process.env.PATH = original
})

describe("resolveProject", () => {
  it("git の worktree の中なら元のリポジトリをルートにし、PATH が空なら git を起動せずそのパスをルートにする", () => {
    const repo = realpathSync(mkdtempSync(path.join(tmpdir(), "raziel-git-")))
    try {
      execFileSync("git", ["init", "-q", repo])
      const sub = path.join(repo, "sub")
      mkdirSync(sub)
      expect(resolveProject(sub).root).toBe(repo)
      // 空の PATH を Node は「git なし」と扱うが、Bun は既定の PATH で git を起動する
      process.env.PATH = ""
      expect(resolveProject(sub)).toEqual({ root: sub, worktrees: [] })
    } finally {
      process.env.PATH = original
      rmSync(repo, { recursive: true, force: true })
    }
  })
})
