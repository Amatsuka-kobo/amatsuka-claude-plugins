// 作業ツリー外への rm -rf の判定(#594)。rm の起動ごとに、`/`・`~`・`$HOME` で始まる引数を解いて判定する

import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { hook } from "./helpers/guard-bash-fixtures.js"
import { git } from "./helpers/run-setup.js"

function verdict(
  cwd: string,
  command: string,
  env: Record<string, string> = {}
): string | undefined {
  return hook(cwd, command, env)?.permissionDecision
}

const home = os.homedir()

// /tmp の外に置いた git の作業ツリー。/tmp の下は削除を通すので、作業ツリーの判定は外で確かめる
const created: string[] = []
function newProject(): string {
  const root = fs.mkdtempSync(path.join(home, ".guard-bash-rm-"))
  created.push(root)
  git(root, "init", "-q")
  git(root, "commit", "-q", "--allow-empty", "-m", "init")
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
    "rm -rf /tmp/foo-*",
    `rm -rf -- ${root}/build`,
    // 相対パスと、変数・コマンド置換で始まる引数は判定しない
    "rm -rf ./a/../b",
    "rm -rf ../x",
    "rm -rf build > /dev/null 2>&1",
    "cd packages/a && rm -rf ../b/dist",
    'D=$(mktemp -d); rm -rf "$D"',
    'rm -rf "$(mktemp -d)"',
    "rm -rf packages/*/dist",
    "rm -rf {dist,coverage}",
    `rm -rf ${root}/packages/*/dist`,
    `rm -rf ${root}/build/*`,
    // 再帰か強制のどちらかが無い削除は判定しない
    "rm -f /etc/hosts-copy",
    "rm -r /var/empty-dir",
    // rm の起動でない語
    'grep -rn "rm -rf /home" docs',
    'git commit -m "rm -rf /usr を禁止する"',
    "git checkout -b fix/rm-rf-home",
    "echo rm -rf /usr/local/x",
    "git rm -rf --cached /usr/local/x",
    // リダイレクトの演算子と行き先は引数に数えない
    `rm -rf ${root}/build 2> /dev/null`,
    `rm -rf ${root}/build &> /dev/null`,
    `rm -rf ${root}/dist ${root}/coverage 2> /dev/null; pnpm build`,
    `rm -rf ${root}/build >> /dev/null 2>&1`,
    "rm -rf build 2> /dev/null",
    "rm -rf build &> /dev/null",
    "rm -rf dist coverage 2> /dev/null; pnpm build",
    // 絞り込みのある find
    "find /tmp -maxdepth 1 -name 'vitest-*' -exec rm -rf {} +",
    // 引数が無い削除
    "find . -name '*.log' | xargs rm -rf",
    "rm -rf",
    // $HOME で始まる別の変数
    'rm -rf "$HOMEBREW_CACHE/downloads"',
    "rm -rf $HOMEDIR/build"
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("作業ツリーの外の削除は deny(絶対パス・~・$HOME・.. で外へ出るもの)", () => {
  const root = newProject()
  for (const command of [
    "rm -rf /usr/local/x",
    "rm -rf /",
    "rm -rf ~/work",
    "rm -rf ~",
    'rm -rf "$HOME/work"',
    `rm -rf \${HOME}/work`,
    `rm -rf ${home}/work`,
    `rm -rf ${root}-sibling`,
    `rm -rf ${root}/../x`,
    "rm -rf /tmp/../etc",
    "rm -rf /tmp",
    "rm -fr /usr/local/x",
    "rm -rfv /usr/local/x",
    "rm -r -f /usr/local/x",
    "rm --recursive --force /usr/local/x",
    "rm -rf -- /usr/local/x",
    "sudo rm -rf /usr/local/x",
    "eval rm -rf ~/x",
    'bash -c "rm -rf /usr/local/x"',
    "echo x | xargs rm -rf /usr/local/x",
    "cd /usr/local && rm -rf /usr/local/x",
    "if true; then rm -rf /usr/local/x; fi",
    "timeout 5 rm -rf /usr/local/x",
    "rm -rf /usr/local/x > /dev/null 2>&1",
    "rm -rf ~root",
    "rm -rf ~-"
  ]) {
    const r = hook(root, command)
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason, command).toContain(
      "作業ツリー外への rm -rf"
    )
  }
})

test("作業ツリーのルート・.git・ほかの作業ツリーの置き場は止める", () => {
  const root = newProject()
  fs.mkdirSync(path.join(root, ".claude", "worktrees", "other"), {
    recursive: true
  })
  fs.mkdirSync(path.join(root, ".codiel", "worktrees", "x"), {
    recursive: true
  })
  for (const command of [
    `rm -rf ${root}`,
    `rm -rf ${root}/.git`,
    `rm -rf ${root}/.git/hooks`,
    `rm -rf ${root}/.claude/worktrees`,
    `rm -rf ${root}/.claude/worktrees/other`,
    `rm -rf ${root}/.codiel/worktrees/x`,
    `rm -rf ${root}/.claude/*`,
    `rm -rf ${root}/.git*`,
    `rm -rf ${root}/.[a-z]*`
  ])
    expect(verdict(root, command), command).toBe("deny")
  for (const command of [
    `rm -rf ${root}/.github`,
    `rm -rf ${root}/.claude/cache`,
    `rm -rf ${root}/.codiel/cache`
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test(".claude/worktrees の下の作業ツリーが cwd のとき、その中の削除は通し、ルートと主の作業ツリーは止める", () => {
  const root = newProject()
  const wt = path.join(root, ".claude", "worktrees", "w1")
  git(root, "worktree", "add", "-q", "-b", "w1", wt)
  fs.mkdirSync(path.join(wt, "build"))
  for (const command of [
    "rm -rf build",
    `rm -rf ${wt}/build`,
    `rm -rf ${wt}/build/*`
  ])
    expect(verdict(wt, command), command).toBe(undefined)
  for (const command of [
    `rm -rf ${wt}`,
    `rm -rf ${wt}/.git`,
    `rm -rf ${root}/build`
  ])
    expect(verdict(wt, command), command).toBe("deny")
})

test("find -exec の後ろの rm は、{} を find の始点として判定し、絞り込みが無ければ始点そのものも消す", () => {
  const root = newProject()
  for (const command of [
    "find . -name '*.o' -exec rm -rf {} +",
    `find ${root}/build -exec rm -rf {} +`,
    `find ${root}/build -name '*.o' -exec rm -rf {} +`,
    "find /tmp/x -exec rm -rf {} \\;",
    "find /tmp -maxdepth 1 -name 'vitest-*' -mmin +60 -exec rm -rf {} +",
    `find ${root} -type d -name __pycache__ -prune -exec rm -rf {} +`,
    `find ${root} -name __pycache__ -exec rm -rf {} +`
  ])
    expect(verdict(root, command), command).toBe(undefined)
  for (const command of [
    "find ~ -exec rm -rf {} +",
    "find ~ -name x -exec rm -rf {} +",
    "find /usr/local -name x -execdir rm -rf {} +",
    `find ${root} -exec rm -rf {} +`,
    "find /tmp -exec rm -rf {} +"
  ])
    expect(verdict(root, command), command).toBe("deny")
})

test("変数・グロブ・{} を含む区切りの手前を消す対象として判定する", () => {
  const root = newProject()
  fs.mkdirSync(path.join(root, ".claude", "worktrees"), { recursive: true })
  for (const command of [
    `rm -rf ~/\${NAME}`,
    "rm -rf ~/$NAME",
    `rm -rf /usr/local/\${NAME}`,
    "rm -rf /usr/local/app/[id]",
    "rm -rf /usr/local/cache/{a,b}",
    "xargs -I{} rm -rf /usr/local/cache/{}",
    `rm -rf ${root}/$D`,
    `rm -rf ${root}/"$D"`,
    `rm -rf ${root}/\${D}`,
    `rm -rf ${root}/$(cat name)`,
    `rm -rf ${root}/*`,
    `rm -rf ${root}/.cl*`,
    `rm -rf ${root}/.claude`,
    `rm -rf ${root}/.claude/*`,
    `rm -rf ${root}/.git*`,
    `rm -rf ${root}/{dist,coverage}`,
    "rm -rf /*",
    "rm -rf /tmp/../*"
  ])
    expect(verdict(root, command), command).toBe("deny")
  for (const command of [
    `rm -rf ${root}/dist/*.js`,
    `rm -rf ${root}/dist/$D`,
    `rm -rf ${root}/packages/*/dist`,
    "rm -rf /tmp/vitest-*",
    "rm -rf /tmp/*",
    `rm -rf /tmp/\${NAME}`
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("受け手がシェルの heredoc・here-string と、-c の値の中の削除は止める", () => {
  const root = newProject()
  for (const command of [
    "bash <<EOF\nrm -rf /usr/local/x\nEOF",
    "cat <<EOF | bash\nrm -rf ~/x\nEOF",
    "bash <<< 'rm -rf /usr/local/x'",
    "bash -ce 'rm -rf /usr/local/x'",
    "bash -c -e 'rm -rf /usr/local/x'",
    "su -c 'rm -rf /usr/local/x' root",
    "fish -c 'rm -rf /usr/local/x'",
    "pwsh -Command 'rm -rf /usr/local/x'"
  ])
    expect(verdict(root, command), command).toBe("deny")
  // 受け手がシェルでない heredoc と、パイプの前の引数を読む形は対象外
  for (const command of [
    "cat > n.sh <<EOF\nrm -rf /usr/local/x\nEOF",
    "cat <<EOF | tee n.sh\nrm -rf /usr/local/x\nEOF"
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("作業ツリーのルートがホームと同じか祖先なら、その作業ツリーは使わない", () => {
  const root = newProject()
  const inner = path.join(root, "inner")
  fs.mkdirSync(inner)
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "gb-home-"))
  const at = (h: string, command: string) => verdict(root, command, { HOME: h })
  expect(at(elsewhere, `rm -rf ${root}/build`)).toBe(undefined)
  expect(at(root, `rm -rf ${root}/build`)).toBe("deny")
  expect(at(inner, `rm -rf ${root}/build`)).toBe("deny")
  expect(at(root, "rm -rf ~/.ssh")).toBe("deny")
  expect(at(root, "rm -rf /tmp/x")).toBe(undefined)
})

test("symlink で作業ツリーの外を指す削除は止める", () => {
  const root = newProject()
  const outside = fs.mkdtempSync(path.join(home, ".guard-bash-rm-"))
  created.push(outside)
  fs.symlinkSync(outside, path.join(root, "link"), "dir")
  for (const command of [`rm -rf ${root}/link`, `rm -rf ${root}/link/x`])
    expect(verdict(root, command), command).toBe("deny")
})

test("cd で動いた先の作業ツリーも候補にし、git の作業ツリーの外の cwd では /tmp の下だけ通す", () => {
  const root = newProject()
  fs.mkdirSync(path.join(root, "sub"))
  expect(verdict(root, `cd sub && rm -rf ${root}/sub/x`)).toBe(undefined)
  const bare = fs.mkdtempSync(path.join(home, ".guard-bash-rm-"))
  created.push(bare)
  expect(verdict(bare, "rm -rf /tmp/other")).toBe(undefined)
  expect(verdict(bare, `rm -rf ${bare}/build`)).toBe("deny")
  expect(verdict(bare, `cd ${root} && rm -rf ${root}/build`)).toBe(undefined)
})

test("切った区切りより後ろの .. と、絞り込みにならない find の条件は止める", () => {
  const root = newProject()
  for (const command of [
    `rm -rf ${root}/dist/*/../../..`,
    `rm -rf ${root}/dist/$D/..`,
    `find ${root} -type d -exec rm -rf {} +`,
    `find ${root} -mmin +60 -exec rm -rf {} +`,
    `find ${root} -newer x -exec rm -rf {} +`,
    `find ${root} -mindepth 0 -exec rm -rf {} +`,
    `find ${root} -exec echo x \\; -name y -exec rm -rf {} +`
  ])
    expect(verdict(root, command), command).toBe("deny")
  for (const command of [
    `find ${root} -mindepth 1 -exec rm -rf {} +`,
    `find ${root} -path '*/node_modules' -exec rm -rf {} +`,
    `find ${root} -iname '*.tmp' -exec rm -rf {} +`
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("heredoc・here-string の受け手の直後に空白が無い形と、関数の中の削除と、字句解析できない行の削除を止める", () => {
  const root = newProject()
  for (const command of [
    "bash<<'EOF'\nrm -rf /usr/local/x\nEOF",
    "bash<<<'rm -rf /usr/local/x'",
    "function f { rm -rf ~/x; }; f",
    "f() { rm -rf ~/x; }; f",
    "while true; do rm -rf ~/x; done",
    // 字句解析できない行は、rm の語をすべて起動とみなす
    "echo don't; rm -rf /usr/local/x",
    "echo x | tee n <<END-OF-MSG\nhello\nEND-OF-MSG\nrm -rf /usr/local/x"
  ])
    expect(verdict(root, command), command).toBe("deny")
})
