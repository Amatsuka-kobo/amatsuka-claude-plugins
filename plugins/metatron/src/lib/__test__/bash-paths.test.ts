import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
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

test("B5: &> と >& と行頭のリダイレクトの先を拾い、>&1 の番号は拾わない", () => {
  const root = project()
  const out = path.join(root, "pkg/log.txt")
  expect(pathsInCommand("echo hi &> pkg/log.txt", root)).toEqual([out])
  expect(pathsInCommand("echo hi >& pkg/log.txt", root)).toEqual([out])
  expect(pathsInCommand("> pkg/log.txt", root)).toEqual([out])
  expect(pathsInCommand("echo hi 2>&1 >>pkg/log.txt", root)).toEqual([out])
})

test("B6: サブシェルの中の cd は外に残さず、cd のオプションとまだ無い移動先と予約語の後の cd を扱う", () => {
  const root = project()
  expect(pathsInCommand("(cd /tmp && ls); cat pkg/a.ts", root)).toEqual([
    "/tmp",
    path.join(root, "pkg/a.ts")
  ])
  expect(pathsInCommand("cd -P pkg && cat sub/x", root)).toEqual([
    path.join(root, "pkg"),
    path.join(root, "pkg/sub/x")
  ])
  expect(
    pathsInCommand("mkdir new && cd new && cat ../pkg/a.ts", root)
  ).toEqual([path.join(root, "new"), path.join(root, "pkg/a.ts")])
  expect(pathsInCommand("if true; then cd pkg; fi; cat a.ts", root)).toEqual([
    path.join(root, "pkg"),
    path.join(root, "pkg/a.ts")
  ])
})

test("B7: 行継続を解き、コメントと heredoc の本文は見ない", () => {
  const root = project()
  expect(pathsInCommand("cat \\\npkg/a.ts", root)).toEqual([
    path.join(root, "pkg/a.ts")
  ])
  expect(pathsInCommand("ls # pkg/sub", root)).toEqual([])
  expect(
    pathsInCommand(
      "cat <<'EOF' > pkg/out.md\nsee pkg/sub/x\nEOF\ncat README.md",
      root
    )
  ).toEqual([path.join(root, "pkg/out.md"), path.join(root, "README.md")])
})

test("B8: 二重引用符の中のエスケープを解き、バッククォートと $( ) の中のコマンドも見る", () => {
  const root = project()
  expect(pathsInCommand('cat "pkg/a\\"b" pkg/sub', root)).toEqual([
    path.join(root, 'pkg/a"b'),
    path.join(root, "pkg/sub")
  ])
  expect(pathsInCommand("echo `cat pkg/a.ts`", root)).toEqual([
    path.join(root, "pkg/a.ts")
  ])
  expect(pathsInCommand("echo $(cat pkg/a.ts)", root)).toEqual([
    path.join(root, "pkg/a.ts")
  ])
})

test("B9: 長すぎる語は拾わず、拾うパスは上限で打ち切る", () => {
  const root = project()
  const long = `a/${"b/".repeat(3000)}c`
  const started = Date.now()
  expect(pathsInCommand(`echo ${long}`, root)).toEqual([])
  const many = Array.from({ length: 2000 }, (_, i) => `x/y${i}`).join(" ")
  expect(pathsInCommand(`echo ${many}`, root)).toHaveLength(500)
  expect(Date.now() - started).toBeLessThan(2000)
})
