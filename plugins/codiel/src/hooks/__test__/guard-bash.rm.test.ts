// 取り消しにくい場所への rm -rf の判定(#594・#651)。rm の起動ごとに、`/`・`~`・`$HOME` で始まる引数を解いて判定する

import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { gitMainToplevel } from "../lib.js"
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

// /tmp の外に置いた git の作業ツリー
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

test("rm の前と後ろのリダイレクトを読み飛ばして、消す対象を読む", () => {
  const root = newProject()
  expect(verdict(root, "rm -rf build >| /tmp")).toBe(undefined)
  for (const command of [
    "rm -rf ~ >| log",
    "A=1>out rm -rf ~",
    "2>/dev/null rm -rf ~",
    "A=1 2> /dev/null rm -rf ~"
  ])
    expect(verdict(root, command), command).toBe("deny")
})

test("取り消しにくい場所でなければ、作業ツリーの中でも外でも通す", () => {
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
    // 作業ツリーの外の作業用の場所(#651)
    "rm -rf /usr/local/x",
    "rm -rf /var/folders/ab/T/ws",
    "rm -rf ~/work",
    "rm -rf ~/c++",
    'rm -rf "$HOME/work"',
    `rm -rf ${home}/work`,
    `rm -rf ${root}-sibling`,
    `rm -rf ${root}/../x`,
    "rm -rf /tmp/../srv/x",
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

test("/・ホーム・その祖先の削除は deny(~・$HOME・.. で指すものと、起動の書き方を変えたもの)", () => {
  const root = newProject()
  for (const command of [
    "rm -rf /",
    "rm -rf ~",
    'rm -rf "$HOME"',
    `rm -rf \${HOME}/`,
    `rm -rf ${home}`,
    `rm -rf ${path.dirname(home)}`,
    "rm -rf /tmp/..",
    "rm -fr ~",
    "rm -rfv ~",
    "rm -r -f ~",
    "rm --recursive --force ~",
    "rm -rf -- ~",
    "sudo rm -rf ~",
    "eval rm -rf ~",
    'bash -c "rm -rf ~"',
    "echo x | xargs rm -rf ~",
    "cd /tmp && rm -rf ~",
    "if true; then rm -rf ~; fi",
    "timeout 5 rm -rf ~",
    "rm -rf ~ > /dev/null 2>&1",
    "rm -rf ~root",
    "rm -rf ~-"
  ]) {
    const r = hook(root, command)
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason, command).toContain(
      "取り消しにくい場所への rm -rf"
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

test(".claude/worktrees の下の作業ツリーが cwd のとき、その中の削除は通し、ルートと主の作業ツリーのルートは止める", () => {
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
  fs.mkdirSync(path.join(root, ".claude", "worktrees", "w2", "x"), {
    recursive: true
  })
  for (const command of [
    `rm -rf ${wt}`,
    `rm -rf ${wt}/.git`,
    `rm -rf ${root}`,
    // linked worktree の中からも、主の作業ツリーの .git とほかの worktree は止める
    `rm -rf ${root}/.git`,
    `rm -rf ${root}/.claude`,
    `rm -rf ${root}/.claude/worktrees/w2`,
    `rm -rf ${root}/.claude/worktrees/w2/x`
  ])
    expect(verdict(wt, command), command).toBe("deny")
  expect(verdict(wt, `rm -rf ${root}/build`)).toBe(undefined)
  // cwd の worktree の中でも、入れ子の .git(サブモジュールや clone)は止める
  expect(verdict(wt, `rm -rf ${wt}/vendor/lib/.git`)).toBe("deny")
  // 絞り込みのある find は、cwd の worktree のルートを始点にしても通す
  expect(
    verdict(wt, `find ${wt} -name node_modules -prune -exec rm -rf {} +`)
  ).toBe(undefined)
  expect(verdict(wt, "rm -rf /run/media/someone/usb")).toBe("deny")
  // 大文字と小文字だけが違う別の worktree は、cwd の worktree の例外に入れない
  expect(verdict(wt, `rm -rf ${root}/.claude/worktrees/W1/x`)).toBe("deny")
})

test("ホームが /home・/Users の直下でなければ、ホームの隣をほかのユーザーのホームとみなさない", () => {
  const root = newProject()
  const env = { HOME: "/github/home" }
  expect(verdict(root, "rm -rf /github/workspace", env)).toBe(undefined)
  for (const command of ["rm -rf /home", "rm -rf /mnt", "rm -rf /Volumes"])
    expect(verdict(root, command, env), command).toBe("deny")
})

test("/tmp そのもの・ドライブのルート・WSL の Windows のホームは止め、その中身は通す", () => {
  const root = newProject()
  for (const command of [
    "rm -rf /tmp",
    "rm -rf /tmp/",
    "find /tmp -exec rm -rf {} +",
    "rm -rf /mnt/c",
    "rm -rf /mnt/c/Users/someone",
    "rm -rf /media/user/disk",
    "rm -rf /Volumes/Backup",
    "rm -rf /snap"
  ])
    expect(verdict(root, command), command).toBe("deny")
  for (const command of [
    "rm -rf /tmp/*",
    "rm -rf /mnt/c/work/build",
    "rm -rf /mnt/c/Users/someone/AppData/Local/Temp/x"
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("主の作業ツリーのルートは、hook の cwd と違うサブディレクトリから求めても正しい", () => {
  const root = newProject()
  fs.mkdirSync(path.join(root, "sub"))
  expect(gitMainToplevel(path.join(root, "sub"))).toBe(root)
  expect(gitMainToplevel(root)).toBe(root)
})

test("WSL の Windows のシステムのディレクトリは、大文字と小文字を区別せずに止める", () => {
  const root = newProject()
  for (const command of [
    "rm -rf /mnt/c/Users",
    "rm -rf /mnt/c/users/someone",
    "rm -rf /mnt/c/Windows",
    "rm -rf '/mnt/c/Program Files'",
    "rm -rf /mnt/c/ProgramData"
  ])
    expect(verdict(root, command), command).toBe("deny")
})

test("extglob・大文字と小文字の違い・/media/<user>・macOS の実体の書き方でも止める", () => {
  const root = newProject()
  for (const command of [
    "rm -rf /!(tmp)",
    "rm -rf ~/!(zz)",
    `rm -rf ${root}/@(.git)`,
    `rm -rf ${root}/.GIT`,
    `rm -rf ${root}/.Claude/worktrees/x`,
    "rm -rf /USR",
    "rm -rf /media/someone",
    "rm -rf /media/someone/*",
    "rm -rf /private/etc",
    "rm -rf /lib32"
  ])
    expect(verdict(root, command), command).toBe("deny")
})

test("git の問い合わせが失敗しても、.git を持つ祖先をたどって作業ツリーを守る", () => {
  const root = newProject()
  const wt = path.join(root, ".claude", "worktrees", "w1")
  git(root, "worktree", "add", "-q", "-b", "w1", wt)
  const noGit = { PATH: "/nonexistent" }
  for (const [cwd, command] of [
    [os.tmpdir(), `cd ${root} && rm -rf ${root}`],
    [os.tmpdir(), `cd ${wt} && rm -rf ${root}/*`],
    [root, `rm -rf ${root}/*`],
    [root, `rm -rf ${root}/.claude`],
    [wt, `rm -rf ${path.dirname(root)}/*`]
  ])
    expect(verdict(cwd, command, noGit), command).toBe("deny")
  expect(verdict(wt, `rm -rf ${wt}/build`, noGit)).toBe(undefined)
})

test("システムの最上位のディレクトリとほかのユーザーのホームは止め、その中身は通す", () => {
  const root = newProject()
  for (const command of [
    "rm -rf /etc",
    "rm -rf /usr",
    "rm -rf /var",
    "rm -rf /root",
    `rm -rf ${path.dirname(home)}/someone-else`
  ])
    expect(verdict(root, command), command).toBe("deny")
  for (const command of [
    "rm -rf /usr/local/x",
    "rm -rf /var/folders/ab/T/ws",
    `rm -rf ${path.dirname(home)}/someone-else/x`
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("git の問い合わせが失敗しても、.git と worktree の置き場は字面で止める", () => {
  const root = newProject()
  const noGit = { PATH: "/nonexistent" }
  for (const command of [
    `rm -rf ${root}/.git`,
    `rm -rf ${root}/.git/objects`,
    `rm -rf ${root}/.claude/worktrees/x`,
    `rm -rf ${root}/.codiel/worktrees`
  ])
    expect(verdict(root, command, noGit), command).toBe("deny")
  expect(verdict(root, `rm -rf ${root}/.github`, noGit)).toBe(undefined)
})

test("グロブの後ろの .. は、判定できない理由で止める", () => {
  const root = newProject()
  const r = hook(root, "rm -rf /tmp/a/*/..")
  expect(r?.permissionDecision).toBe("deny")
  expect(r?.permissionDecisionReason).toContain("判定できません")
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
    `find ${root} -name __pycache__ -exec rm -rf {} +`,
    "find /usr/local -name x -execdir rm -rf {} +"
  ])
    expect(verdict(root, command), command).toBe(undefined)
  for (const command of [
    "find ~ -exec rm -rf {} +",
    "find ~ -name x -exec rm -rf {} +",
    `find ${root} -exec rm -rf {} +`
  ])
    expect(verdict(root, command), command).toBe("deny")
})

test("変数・グロブ・{} を含む区切りの手前を消す対象として判定する", () => {
  const root = newProject()
  fs.mkdirSync(path.join(root, ".claude", "worktrees"), { recursive: true })
  for (const command of [
    `rm -rf ~/\${NAME}`,
    "rm -rf ~/$NAME",
    "rm -rf ~/[a-z]*",
    "xargs -I{} rm -rf ~/{}",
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
    `rm -rf /tmp/\${NAME}`,
    `rm -rf /usr/local/\${NAME}`,
    "rm -rf /usr/local/app/[id]",
    "rm -rf /usr/local/cache/{a,b}",
    "xargs -I{} rm -rf /usr/local/cache/{}"
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("受け手がシェルの heredoc・here-string と、-c の値の中の削除は止める", () => {
  const root = newProject()
  for (const command of [
    "bash <<EOF\nrm -rf ~\nEOF",
    "cat <<EOF | bash\nrm -rf ~\nEOF",
    "bash <<< 'rm -rf ~'",
    "bash -ce 'rm -rf ~'",
    "bash -c -e 'rm -rf ~'",
    "su -c 'rm -rf ~' root",
    "fish -c 'rm -rf ~'",
    "pwsh -Command 'rm -rf ~'"
  ])
    expect(verdict(root, command), command).toBe("deny")
  // 受け手がシェルでない heredoc と、パイプの前の引数を読む形は対象外
  for (const command of [
    "cat > n.sh <<EOF\nrm -rf ~root\nEOF",
    "cat <<EOF | tee n.sh\nrm -rf ~root\nEOF"
  ])
    expect(verdict(root, command), command).toBe(undefined)
})

test("ホームが作業ツリーの中にあっても、作業ツリーの .git とルートは止める", () => {
  const root = newProject()
  const inner = path.join(root, "inner")
  fs.mkdirSync(inner)
  for (const h of [root, inner]) {
    expect(verdict(root, `rm -rf ${root}/.git`, { HOME: h }), h).toBe("deny")
    expect(verdict(root, `rm -rf ${root}`, { HOME: h }), h).toBe("deny")
  }
  expect(verdict(root, `rm -rf ${root}/build`, { HOME: root })).toBe(undefined)
})

test("symlink で取り消しにくい場所を指す削除は止める", () => {
  const root = newProject()
  fs.symlinkSync(home, path.join(root, "link"), "dir")
  expect(verdict(root, `rm -rf ${root}/link`)).toBe("deny")
  expect(verdict(root, `rm -rf ${root}/link/x`)).toBe(undefined)
})

test("cd で動いた先の作業ツリーも候補にし、git の作業ツリーの外の cwd でも取り消しにくい場所でなければ通す", () => {
  const root = newProject()
  fs.mkdirSync(path.join(root, "sub"))
  expect(verdict(root, `cd sub && rm -rf ${root}/sub/x`)).toBe(undefined)
  const bare = fs.mkdtempSync(path.join(home, ".guard-bash-rm-"))
  created.push(bare)
  expect(verdict(bare, "rm -rf /tmp/other")).toBe(undefined)
  expect(verdict(bare, `rm -rf ${bare}/build`)).toBe(undefined)
  expect(verdict(bare, `cd ${root} && rm -rf ${root}/build`)).toBe(undefined)
  expect(verdict(bare, `cd ${root} && rm -rf ${root}`)).toBe("deny")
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
    "bash<<'EOF'\nrm -rf ~\nEOF",
    "bash<<<'rm -rf ~'",
    "function f { rm -rf ~; }; f",
    "f() { rm -rf ~; }; f",
    "while true; do rm -rf ~; done",
    // 字句解析できない行は、rm の語をすべて起動とみなす
    "echo don't; rm -rf ~",
    "echo x | tee n <<END-OF-MSG\nhello\nEND-OF-MSG\nrm -rf ~"
  ])
    expect(verdict(root, command), command).toBe("deny")
})
