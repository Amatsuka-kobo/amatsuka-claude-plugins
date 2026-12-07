import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, expect, test } from "vitest"
import { pathsInCommand } from "../bash-paths.js"

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

function project(): string {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "metatron-bash-paths-"))
  )
  tmpDirs.push(root)
  fs.mkdirSync(path.join(root, "pkg", "sub"), { recursive: true })
  fs.writeFileSync(path.join(root, "pkg", "a.ts"), "")
  fs.writeFileSync(path.join(root, "README.md"), "")
  return root
}

test("B1: / を含む語と、基準のディレクトリにある名前をパスとして拾い、コマンド名とオプションは拾わない", () => {
  const root = project()
  expect(pathsInCommand("cat pkg/a.ts README.md -n missing", root)).toEqual([
    path.join(root, "pkg/a.ts"),
    path.join(root, "README.md")
  ])
  expect(pathsInCommand("ls -la", root)).toEqual([])
})

test("B2: 引用符・演算子・--opt=value・リダイレクトの先を解く", () => {
  const root = project()
  expect(
    pathsInCommand(
      `grep -r "x y" 'pkg/sub' && echo hi > pkg/out.txt; node --input=pkg/a.ts`,
      root
    )
  ).toEqual([
    path.join(root, "pkg/sub"),
    path.join(root, "pkg/out.txt"),
    path.join(root, "pkg/a.ts")
  ])
})

test("B3: cd の移動先を後の語の基準にし、移動先そのものも拾う", () => {
  const root = project()
  expect(pathsInCommand("cd pkg && cat a.ts && cd sub", root)).toEqual([
    path.join(root, "pkg"),
    path.join(root, "pkg/a.ts"),
    path.join(root, "pkg/sub")
  ])
})

test("B4: 変数と glob を含む語は拾わず、~ はホームディレクトリに置き換える", () => {
  const root = project()
  expect(pathsInCommand("cat $DIR/a.ts pkg/*.ts pkg/a?.ts", root)).toEqual([])
  expect(pathsInCommand("cat ~/x/y.md", root)).toEqual([
    path.join(os.homedir(), "x/y.md")
  ])
})
