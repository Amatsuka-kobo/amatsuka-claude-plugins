import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, expect, test } from "vitest"
import { readRealFile } from "../inside-root.js"

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

test("readRealFile はリンクをたどらず、通常のファイルだけを読む", () => {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-inside-"))
  )
  tmpDirs.push(dir)
  const file = path.join(dir, "a.md")
  fs.writeFileSync(file, "A")
  fs.symlinkSync(file, path.join(dir, "link.md"))
  expect(readRealFile(file)?.toString()).toBe("A")
  expect(readRealFile(path.join(dir, "link.md"))).toBeNull()
  expect(readRealFile(dir)).toBeNull()
})
