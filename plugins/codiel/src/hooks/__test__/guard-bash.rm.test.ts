// 作業ツリー外への rm -rf の判定(#594)。rm の起動ごとに、引数のパスを解いて判定する
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, expect, test } from "vitest"
import { hook } from "./helpers/guard-bash-fixtures.js"
import { git } from "./helpers/run-setup.js"

function verdict(cwd: string, command: string): string | undefined {
  return hook(cwd, command)?.permissionDecision
}

const home = os.homedir()

// /tmp の外に置いた git の作業ツリー。/tmp の下は削除を通すので、作業ツリーの判定は外で確かめる
const created: string[] = []
function newProject(): string {
  const root = fs.mkdtempSync(path.join(home, ".guard-bash-rm-"))
  created.push(root)
  git(root, "init", "-q")
  return fs.realpathSync(root)
}
afterAll(() => {
  for (const dir of created) fs.rmSync(dir, { recursive: true, force: true })
})

test("作業ツリーの中と /tmp の下の削除は、絶対パスで指しても通す", () => {
  const root = newProject()
  fs.mkdirSync(path.join(root, "build"))
  for (const command of [
    "rm -rf build",
    `rm -rf ${root}/build`,
    `rm -fr ${root}/build ${root}/dist`,
    `rm -Rf ${root}/build`,
    `rm -rfv ${root}/build`,
    `rm -r -f ${root}/build`,
    `rm --recursive --force ${root}/build`,
    `rm -rf ${path.join(root, "src", "..", "build")}`,
    "rm -rf /tmp/x/y",
    "rm -rf ./a/../b",
    `rm -rf -- ${root}/build`,
    // 再帰か強制のどちらかが無い削除は判定しない
    "rm -f /etc/hosts-copy",
    "rm -r /var/empty-dir",
    // 削除のコマンドを語に含むだけの語は、削除の起動ではない
    'grep -rn "rm -rf /home" docs',
    'git commit -m "rm -rf /usr を禁止する"',
    "git checkout -b fix/rm-rf-home"
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("作業ツリーの外の削除は deny(絶対パス・~・$HOME・.. で外へ出るもの)", () => {
  const root = newProject()
  const sibling = `${root}-sibling`
  for (const command of [
    "rm -rf /usr/local/x",
    "rm -rf /",
    "rm -rf ~/work",
    "rm -rf ~",
    'rm -rf "$HOME/work"',
    `rm -rf \${HOME}/work`,
    `rm -rf ${home}/work`,
    `rm -rf ${sibling}`,
    `rm -rf ../${path.basename(root)}-sibling`,
    "rm -rf /tmp/../etc",
    "rm -rf /tmp",
    "rm -fr /usr/local/x",
    "rm -rfv /usr/local/x",
    "rm -r -f /usr/local/x",
    "rm --recursive --force /usr/local/x",
    "rm -rf -- /usr/local/x",
    "sudo rm -rf /usr/local/x",
    'bash -c "rm -rf /usr/local/x"',
    "echo x | xargs rm -rf /usr/local/x",
    "cd /usr/local && rm -rf x"
  ]) {
    const r = hook(root, command)
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason, command).toContain(
      "作業ツリー外への rm -rf"
    )
  }
})

test("解けない引数(変数・コマンド置換・グロブ)を含む削除は止める", () => {
  const root = newProject()
  for (const command of [
    'rm -rf "$DIR"',
    "rm -rf $TMPDIR/x",
    "rm -rf $(pwd)/build",
    "rm -rf `pwd`/build",
    "rm -rf build/*",
    "rm -rf /tmp/x/?",
    "rm -rf build build2 $X"
  ])
    expect(verdict(root, command), command).toBe("deny")
})

test("作業ツリーの中でも、.git・ほかの作業ツリーの置き場と、それらを含む上位のディレクトリは止める", () => {
  const root = newProject()
  for (const command of [
    "rm -rf .git",
    `rm -rf ${root}/.git/hooks`,
    "rm -rf .claude/worktrees",
    "rm -rf .claude/worktrees/other",
    "rm -rf .codiel/worktrees/x",
    "rm -rf .claude",
    "rm -rf .codiel",
    "rm -rf .",
    `rm -rf ${root}`,
    "rm -rf src/.."
  ])
    expect(verdict(root, command), command).toBe("deny")
  // 同じ階層の別のディレクトリは通す
  for (const command of [
    "rm -rf .claude/cache",
    "rm -rf .codiel/cache",
    "rm -rf .github",
    "rm -rf .gitignore-dir"
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("symlink で作業ツリーの外を指す削除は止める", () => {
  const root = newProject()
  const outside = fs.mkdtempSync(path.join(os.homedir(), ".guard-bash-rm-"))
  try {
    fs.symlinkSync(outside, path.join(root, "link"), "dir")
    for (const command of [
      "rm -rf link",
      "rm -rf link/x",
      `rm -rf ${root}/link`
    ])
      expect(verdict(root, command), command).toBe("deny")
  } finally {
    fs.rmSync(outside, { recursive: true, force: true })
  }
})

test("cd で動いた先も基準にして判定する", () => {
  const root = newProject()
  fs.mkdirSync(path.join(root, "sub"))
  expect(verdict(root, "cd sub && rm -rf build")).toBe(undefined)
  expect(verdict(root, "cd /usr/local && rm -rf build")).toBe("deny")
})

test("git の作業ツリーの外の cwd では、/tmp の下だけ通す", () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gb-rm-"))
  expect(verdict(outside, `rm -rf ${outside}/x`)).toBe(undefined)
  expect(verdict(outside, "rm -rf /tmp/other")).toBe(undefined)
  expect(verdict(outside, "rm -rf build")).toBe(undefined)
  const bare = fs.mkdtempSync(path.join(home, ".guard-bash-rm-"))
  created.push(bare)
  expect(verdict(bare, "rm -rf build")).toBe("deny")
  expect(verdict(bare, "rm -rf /tmp/other")).toBe(undefined)
  expect(verdict(outside, "rm -rf /usr/local/x")).toBe("deny")
})

test("rm の引数にパスが無ければ止めない", () => {
  const root = newProject()
  expect(verdict(root, "find . -name '*.log' | xargs rm -rf")).toBe(undefined)
  expect(verdict(root, "rm -rf")).toBe(undefined)
})
