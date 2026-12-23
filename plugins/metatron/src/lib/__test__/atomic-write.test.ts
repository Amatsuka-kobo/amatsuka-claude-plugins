// 設定ファイルと正本を置き換える writeFileAtomic の検証。

import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { writeFileAtomic } from "../atomic-write.js"
import { installWriteFaults } from "./helpers/write-faults.js"

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

function mkTmp(): string {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-atomic-"))
  )
  tmpDirs.push(dir)
  return dir
}

test("書き込みの途中で ENOSPC になっても、元のファイルは変わらず一時ファイルも残らない", () => {
  const root = mkTmp()
  const file = path.join(root, "a.md")
  fs.writeFileSync(file, "旧の本文\n")

  // 先頭の 4 バイトだけ書いてディスクが尽きた状態を再現する
  const faults = installWriteFaults(root, { partialBytes: 4 })
  try {
    expect(() => writeFileAtomic(file, "新しい本文\n")).toThrow("ENOSPC")
  } finally {
    faults.restore()
  }
  expect(fs.readFileSync(file, "utf8")).toBe("旧の本文\n")
  expect(fs.readdirSync(root)).toStrictEqual(["a.md"])
})

test.each([
  ["実体がある", true],
  ["実体が未作成の", false]
])("%s symlink へ書くと、リンクを残して先のファイルを更新する", (_, exists) => {
  const root = mkTmp()
  const real = path.join(root, "real.md")
  const link = path.join(root, "link.md")
  if (exists) fs.writeFileSync(real, "旧\n")
  fs.symlinkSync("real.md", link)

  writeFileAtomic(link, "新\n")

  expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)
  expect(fs.readFileSync(real, "utf8")).toBe("新\n")
  expect(fs.readdirSync(root).sort()).toStrictEqual(["link.md", "real.md"])
})
