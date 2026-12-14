// #290: 走査の後に対象のファイルが外を指すリンクへ差し替えられても、外の中身を読まない。
// 走査はリンクをたどらないので、通常の入力では読み込みに届かない。realFileInside を
// 「呼ばれた時点でファイルを外へのリンクに差し替える」実装に替え、読み込みの直前の確認を検証する。

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, expect, test, vi } from "vitest"
import type { CheckDefinition } from "../checks.js"

const swapped: string[] = []

vi.mock("../inside-root.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../inside-root.js")>()
  return {
    ...actual,
    realFileInside(file: string, root: string): string | null {
      const target = process.env.SWAP_TARGET
      if (target !== undefined && path.basename(file) === "x.ts") {
        fs.rmSync(file)
        fs.symlinkSync(target, file)
        swapped.push(file)
      }
      return actual.realFileInside(file, root)
    }
  }
})

const { runChecks } = await import("../checks.js")

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
  delete process.env.SWAP_TARGET
})

function mkTmp(): string {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-checks-link-"))
  )
  tmpDirs.push(dir)
  return dir
}

const CROSS: CheckDefinition = {
  id: "cross",
  kind: "no-import",
  from: ["src/**"],
  exceptFrom: [],
  to: ["secret/**"],
  exceptTo: [],
  message: "x"
}

test("差し替えられた外へのリンクは読まず、違反にも数えない", () => {
  const outside = mkTmp()
  const secret = path.join(outside, "x.ts")
  fs.writeFileSync(secret, 'import s from "../secret/s"\n')
  const root = mkTmp()
  fs.mkdirSync(path.join(root, "src"))
  fs.writeFileSync(path.join(root, "src/x.ts"), "export const x = 1\n")
  fs.writeFileSync(path.join(root, "src/y.ts"), "export const y = 1\n")

  process.env.SWAP_TARGET = secret
  const result = runChecks(root, [CROSS])
  delete process.env.SWAP_TARGET

  expect(swapped).toEqual([path.join(root, "src/x.ts")])
  expect(result).toMatchObject({ ok: true, violations: [] })
})
