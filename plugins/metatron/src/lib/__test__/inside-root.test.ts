import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, expect, test } from "vitest"
import { pathInside, readRealFile } from "../inside-root.js"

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

test("pathInside は、まだ無い部分や切れたリンクを含むパスも行き着く先で判定する", () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-inside-"))
  )
  const outside = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-outside-"))
  )
  tmpDirs.push(root, outside)
  fs.symlinkSync(outside, path.join(root, "out"))
  fs.symlinkSync(path.join(outside, "none"), path.join(root, "dangling"))
  fs.symlinkSync("docs/none", path.join(root, "inner"))
  expect(pathInside(path.join(root, "out/sub/a.md"), root)).toBe(false)
  expect(pathInside(path.join(root, "dangling/a.md"), root)).toBe(false)
  expect(pathInside(path.join(root, "inner"), root)).toBe(true)
  expect(pathInside(path.join(root, "new/a.md"), root)).toBe(true)
})
