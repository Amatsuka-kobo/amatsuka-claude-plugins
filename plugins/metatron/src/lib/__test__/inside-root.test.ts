import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathInside, readRealFile, resolveLoose } from "../inside-root.js"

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

test("pathInside は、切れたリンクの相対パスを親のリンクを解いた先から解決する", () => {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-inside-"))
  )
  tmpDirs.push(base)
  const root = path.join(base, "repo")
  fs.mkdirSync(path.join(root, "a/b"), { recursive: true })
  fs.mkdirSync(path.join(root, "top"))
  fs.symlinkSync("../../top", path.join(root, "a/b/c"))
  fs.symlinkSync("../../x", path.join(root, "top/ARCHITECTURE.md"))
  expect(pathInside(path.join(root, "a/b/c/ARCHITECTURE.md"), root)).toBe(false)

  fs.mkdirSync(path.join(root, "pkgs/p"), { recursive: true })
  fs.mkdirSync(path.join(root, "docs"))
  fs.symlinkSync("../../docs/new.md", path.join(root, "pkgs/p/ARCHITECTURE.md"))
  fs.symlinkSync("pkgs/p", path.join(root, "p"))
  expect(pathInside(path.join(root, "p/ARCHITECTURE.md"), root)).toBe(true)
})

test("pathInside は、同じリンクを何度も書いた鎖でも、たどったリンクの総数 40 で止めて外にする", () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-inside-"))
  )
  tmpDirs.push(root)
  for (let k = 0; k < 14; k++) {
    const next = `l${String(k + 1)}`
    fs.symlinkSync(
      `${next}/../${next}/../${next}`,
      path.join(root, `l${String(k)}`)
    )
  }
  // 末尾をフォルダにし、.. で止まらずにリンクの総数の上限まで届かせる。
  fs.mkdirSync(path.join(root, "l14"))
  fs.symlinkSync("l0/x.md", path.join(root, "ARCHITECTURE.md"))
  const started = performance.now()
  expect(pathInside(path.join(root, "ARCHITECTURE.md"), root)).toBe(false)
  expect(() => resolveLoose(path.join(root, "ARCHITECTURE.md"))).toThrow(
    /ELOOP/
  )
  expect(performance.now() - started).toBeLessThan(2000)
})

test("pathInside は、無い要素の後の .. を解けないものとして外にする", () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-inside-"))
  )
  tmpDirs.push(root)
  fs.writeFileSync(path.join(root, "notes.md"), "N")
  fs.symlinkSync("missing/../notes.md", path.join(root, "ARCHITECTURE.md"))
  expect(pathInside(path.join(root, "ARCHITECTURE.md"), root)).toBe(false)
})

test("pathInside は、要素の多い切れたリンクも要素の数に比例する時間で解く", () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-inside-"))
  )
  tmpDirs.push(root)
  fs.symlinkSync(
    Array(2000).fill("a").join("/"),
    path.join(root, "ARCHITECTURE.md")
  )
  const started = performance.now()
  expect(pathInside(path.join(root, "ARCHITECTURE.md"), root)).toBe(true)
  expect(performance.now() - started).toBeLessThan(1000)
})
