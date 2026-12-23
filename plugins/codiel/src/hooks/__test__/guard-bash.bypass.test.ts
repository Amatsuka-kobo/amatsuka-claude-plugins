// guard-bash の抜け道を塞いだことを確かめる(#435)。
// 対象は gh api と curl、push の書き方、プロジェクトの外の cwd、読めない state である

import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { hook, MARKER } from "./helpers/guard-bash-fixtures.js"
import {
  cli,
  git,
  newProject,
  SLUG,
  setupRun,
  setupRunAtPr,
  setupRunAtTriage
} from "./helpers/run-setup.js"

// gh の alias を読む置き場。利用者の gh の設定を読まないよう、空の置き場を渡す
function ghEnv(): Record<string, string> {
  return {
    GH_CONFIG_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "gh-config-"))
  }
}

function decision(
  root: string,
  command: string,
  env: Record<string, string> = {}
): string | undefined {
  return hook(root, command, { ...ghEnv(), ...env })?.permissionDecision
}

// --- gh api・curl など、git push と gh pr create 以外の書き方の push と PR の作成 ---

const API_PR_CREATES = [
  "gh api repos/o/r/pulls -f title=t -f head=codiel/demo -f base=main",
  "gh api -X POST /repos/{owner}/{repo}/pulls -f title=t -f head=x -f base=main",
  "gh api graphql -f query='mutation { createPullRequest(input: {}) { clientMutationId } }'",
  `curl -X POST -H "Authorization: token x" https://api.github.com/repos/o/r/pulls -d '{"head":"x"}'`
]
const API_PUSHES = [
  "gh api -X PATCH repos/o/r/git/refs/heads/codiel/demo -f sha=abc",
  "gh api -iX PATCH repos/o/r/git/refs/heads/x -f sha=abc",
  "gh api repos/o/r/git/refs -f ref=refs/heads/x -f sha=abc",
  "gh api graphql -f query='mutation { createRef(input: {}) { clientMutationId } }'",
  "gh api -X PUT repos/o/r/pulls/1/update-branch",
  "gh api repos/o/r/merge-upstream -f branch=main",
  "gh api repos/o/r/branches/x/rename -f new_name=y",
  "gh api graphql -f query='mutation { updatePullRequestBranch(input: {}) { clientMutationId } }'",
  "curl -sX PATCH https://API.GitHub.com/repos/o/r/git/refs/heads/x -d '{}'",
  "curl -sT a.txt https://api.github.com/repos/o/r/contents/a.txt",
  "gh api -X PUT repos/o/r/contents/a.txt -f message=m -f content=eA== -f branch=codiel/demo",
  "gh api -X DELETE repos/o/r/contents/a.txt -f message=m -f sha=abc",
  "gh api graphql -f query='mutation { createCommitOnBranch(input: {}) { clientMutationId } }'",
  "curl -X PATCH https://api.github.com/repos/o/r/git/refs/heads/x -d '{}'",
  "curl --request PUT https://api.github.com/repos/o/r/contents/a.txt --data @body.json"
]

test("push できないフェーズでは、gh api と curl による ref の書き込みと PR の作成を拒む", () => {
  const root = setupRun()
  for (const command of [...API_PR_CREATES, ...API_PUSHES])
    expect(decision(root, command), command).toBe("deny")
})

test("pr フェーズでは gh api と curl の ref の書き込みを通し、PR の作成はラベルを付けられないので拒む", () => {
  const root = setupRunAtPr()
  fs.writeFileSync(path.join(root, "body.json"), "{}")
  for (const command of API_PUSHES)
    expect(decision(root, command), command).toBe(undefined)
  for (const command of API_PR_CREATES) {
    const r = hook(root, command, ghEnv())
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason).toContain("--label codiel")
  }
})

test("adjust の間と、止めた adjust の run がある間は、gh api と curl の書き込みを拒む", () => {
  const inAdjust = setupRunAtTriage()
  cli(inAdjust, ["complete-phase", "triage", "--slug", SLUG])
  cli(inAdjust, ["adjust-start", "--slug", SLUG])
  for (const command of [...API_PR_CREATES, ...API_PUSHES])
    expect(decision(inAdjust, command), command).toBe("deny")
  cli(inAdjust, ["stop", "--slug", SLUG, "--reason", "user"])
  for (const command of [...API_PR_CREATES, ...API_PUSHES]) {
    const r = hook(inAdjust, command, ghEnv())
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason).toContain("adjust の途中で止めた run")
  }
})

test("GitHub の読み取りと、PR へのコメントは、push できないフェーズでも通す", () => {
  const root = setupRun()
  for (const command of [
    "gh api repos/o/r/pulls",
    "gh api -X GET repos/o/r/pulls -f state=open",
    "gh api repos/o/r/git/refs/heads/main",
    `gh api repos/o/r/issues/1/comments -f body="x ${MARKER}"`,
    "gh api graphql -f query='query { viewer { login } }'",
    "curl -s https://api.github.com/repos/o/r/pulls",
    "curl -s -H 'Accept: application/json' https://api.github.com/repos/o/r/git/refs"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

// --- push の書き方の漏れ ---

const LEXICAL_PUSHES = [
  "git -c alias.p=push p origin codiel/demo",
  "git config alias.p push && git p origin codiel/demo",
  "p=push; git $p origin codiel/demo",
  "git $(echo push) origin codiel/demo",
  "git `echo push` origin codiel/demo",
  "git-push origin codiel/demo",
  "/usr/lib/git-core/git-push origin codiel/demo",
  "git send-pack origin codiel/demo",
  "git subtree push --prefix d origin codiel/demo",
  "git subtree -P d push origin codiel/demo",
  "git subtree --prefix d push origin codiel/demo",
  "hub push origin codiel/demo",
  "hub pull-request -m t",
  "gh alias set pc 'pr create' && gh pc --title t --body x",
  `python3 -c "import subprocess; subprocess.run(['git','push','origin','x'])"`,
  `node -e "require('child_process').execSync('git push origin x')"`,
  `perl -e 'system("gh pr create --title t")'`
]

test("push できないフェーズでは、alias・変数・置換・別名のコマンド・インタプリタの中の push を拒む", () => {
  const root = setupRun()
  for (const command of LEXICAL_PUSHES)
    expect(decision(root, command), command).toBe("deny")
})

// gh の alias は gh alias list で読むので、gh が無い環境では確かめない
const hasGh = spawnSync("gh", ["--version"]).status === 0

test.skipIf(!hasGh)(
  "前の呼び出しで定義した git と gh の alias の push と PR の作成も拒む",
  () => {
    const root = setupRun()
    git(root, "config", "alias.pp", "push")
    git(root, "config", "alias.sh-push", "!git push")
    expect(decision(root, "git pp origin codiel/demo")).toBe("deny")
    expect(decision(root, "git sh-push")).toBe("deny")
    const env = ghEnv()
    fs.writeFileSync(
      path.join(env.GH_CONFIG_DIR, "config.yml"),
      "aliases:\n    pc: pr create\n    co: pr checkout\n"
    )
    expect(hook(root, "gh pc --title t", env)?.permissionDecision).toBe("deny")
    expect(hook(root, "gh co 1", env)).toBe(null)
  }
)

// インタプリタ名の語を引数に置いても、gh api と curl の書き込みの判定を飛ばさない(#488)
test("インタプリタ名の語を含む gh api と curl の書き込みも、push できないフェーズでは拒む", () => {
  const root = setupRun()
  for (const command of [
    "curl -X PATCH -A node https://api.github.com/repos/o/r/git/refs/heads/x -d '{}'",
    "gh api -X PATCH repos/o/r/git/refs/heads/x -f sha=abc --jq ruby",
    "gh api repos/o/r/pulls -f title=python -f head=x -f base=main"
  ])
    expect(decision(root, command), command).toBe("deny")
})

// alias は、hook の cwd と、cd・-C で指したディレクトリの設定から読む(#594)。alias の定義が
// コマンドの中にあれば設定には無いので、未知のサブコマンドを push とみなす
test("cd・-C で指したディレクトリの alias の push と、同じコマンドで定義する alias の push は拒む", () => {
  const root = setupRun()
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "other-"))
  const other = path.join(parent, "git")
  fs.mkdirSync(other)
  git(other, "init", "-q")
  git(other, "config", "alias.p", "push")
  const nested = path.join(parent, "sub", "other")
  fs.mkdirSync(nested, { recursive: true })
  git(nested, "init", "-q")
  git(nested, "config", "alias.p", "push")
  for (const command of [
    // cd の行き先は、前の行き先へ積み重ねて解く
    `cd ${parent}/sub && cd other && git p origin x`,
    `git -C ${other} p origin x`,
    `cd ${other} && git p origin x`,
    `env -C ${other} git p origin x`,
    `env --chdir=${other} git p origin x`,
    `cd ${other} && setsid git p origin x`,
    `cd ${other} && taskset -c 0 git p origin x`,
    `cd ${other} && doas git p origin x`,
    `"cd" ${other} && git p origin x`,
    `c''d ${other} && git p origin x`,
    `git "-C" ${other} p origin x`,
    `cd ${other} && git 2>&1 p origin x`,
    `cd ${other} && cat <(git p origin x)`,
    `cd ${other} && echo $(git p origin x)`,
    `cd ${other} && echo \`git p origin x\``,
    `cd ${other} && echo x | tee >(git p origin x)`,
    `cd ${other} && cat < <(git p origin x)`,
    `cd ${other} && diff <(git p origin x) <(git log)`,
    `cd ${other} && cat <(git -C . p origin x)`,
    `cd ${other} && grep x <(git p origin x)`,
    `cd ${other} && echo "$(git p origin x)"`,
    // 同じコマンドで alias を定義する
    "git -c alias.p=push p origin x",
    `git -c include.path=${other}/cfg p origin x`,
    `V=${other}/cfg git --config-env=include.path=V p origin x`,
    `git config include.path ${other}/cfg && git p origin x`,
    `printf '[alias]\\n\\tp = push\\n' >> .git/config && git p origin x`,
    `printf '[alias]\\n\\tp = push\\n' >> .git//config && git p origin x`
  ])
    expect(decision(root, command), command).toBe("deny")
  git(root, "config", "alias.lg", "log")
  git(other, "config", "alias.lg", "log")
  // push でない alias と、alias の無いサブコマンドは、cd・-C・環境変数を書いても通す
  for (const command of [
    `git -C ${other} status`,
    `cd ${other} && git log -1`,
    `cd ${other} && git 2>&1 status`,
    `cd ${other} && echo $(git log -1)`,
    `cd ${other} && diff <(git log -1) <(git status)`,
    `cd ${other} && git lg`,
    `cd ${other} && git st2`,
    "cd x && git lg",
    "git -C $DIR status",
    'cd "$d" && grep -rn git src',
    "grep -e GIT_DIR= -e git src",
    "echo $HOME && git lg",
    'cd "$d" && git mergetool --tool-help',
    "GIT_CONFIG_NOSYSTEM=1 git lg",
    "PATH=/tmp/bin:$PATH git foo origin x",
    "git --exec-path=/tmp/bin foo origin x",
    `GIT_DIR=${other}/.git git st2`
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("クォートの中の > の後ろの & は区切りとして読み、後ろの git の alias の push を拒む", () => {
  const root = setupRun()
  git(root, "config", "alias.p", "push")
  for (const command of [
    'echo ">"&git p origin x',
    "echo '>'&git p origin x",
    'echo ">"|git p origin x',
    "echo \\>|git p origin x"
  ])
    expect(decision(root, command), command).toBe("deny")
})

test("囮の curl の後ろの gh api の書き込みを拒む", () => {
  const root = setupRun()
  for (const command of [
    "env -u curl gh api -X PATCH repos/o/r/git/refs/heads/x -f sha=abc",
    "env -u gh curl -X PATCH https://api.github.com/repos/o/r/git/refs/heads/x -d '{}'"
  ])
    expect(decision(root, command), command).toBe("deny")
})

test("push を含まない日常の git・gh・grep の操作は、push できないフェーズでも通す", () => {
  const root = setupRun()
  git(root, "config", "alias.st", "status")
  for (const command of [
    "git status",
    "git st",
    "git stash push -m wip",
    'git commit --allow-empty -m "docs: 手順を書く"',
    "git lfs ls-files",
    "git -c core.pager=cat log -1",
    'grep -rn "push_files" docs',
    'rg "gh pr create" README.md',
    "gh pr view 1",
    "gh dash",
    'python3 -c "print(1)"',
    "node -e 'console.log(1)'"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

// --- hook の cwd がプロジェクトの外 ---

test("cwd がプロジェクトの外でも、-C と cd で指したプロジェクトの run で判定する", () => {
  const root = setupRun()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"))
  for (const command of [
    `git -C ${root} push origin codiel/demo`,
    `cd ${root} && git push origin codiel/demo`,
    `env -C ${root} git push origin codiel/demo`
  ])
    expect(decision(outside, command), command).toBe("deny")
  expect(decision(outside, `git -C ${root} status`)).toBe(undefined)
  expect(decision(outside, `git -C ${outside} push origin x`)).toBe(undefined)
})

// --- 読めない state ---

// #440 は、state を読めない run も数えて push を拒む。ここでは、その拒否が gh api の書き込みにも当たることを見る
test("state を読めない run があれば、gh api の書き込みを含む push と PR の作成を拒み、ほかの操作は通す", () => {
  const root = newProject()
  const dir = path.join(root, ".codiel", "runs", "broken")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "state.json"), "{")
  for (const command of [
    "git push origin x",
    `gh pr create --label codiel --title t --body "x ${MARKER}"`,
    "gh api -X PATCH repos/o/r/git/refs/heads/x -f sha=abc"
  ]) {
    const r = hook(root, command, ghEnv())
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason).toContain("broken")
  }
  expect(decision(root, "git status")).toBe(undefined)
})

// --- 本文をファイルと標準入力で渡す gh api と curl ---

test("--input と @<パス> で渡した本文の mutation を読み、標準入力と読めないファイルは書き込みとみなす", () => {
  const root = setupRun()
  fs.writeFileSync(
    path.join(root, "pr.json"),
    '{"query":"mutation { createPullRequest(input: {}) { clientMutationId } }"}'
  )
  fs.writeFileSync(
    path.join(root, "ref.json"),
    '{"query":"mutation { updateRef(input: {}) { clientMutationId } }"}'
  )
  fs.writeFileSync(
    path.join(root, "q.json"),
    '{"query":"query { viewer { login } }"}'
  )
  for (const command of [
    "gh api graphql --input pr.json",
    "gh api graphql --input ref.json",
    "gh api graphql --input -",
    "gh api graphql --input missing.json",
    "gh api -X PATCH repos/o/r/git/refs/heads/x --input -",
    "curl https://api.github.com/graphql --data-binary @-",
    "curl https://api.github.com/graphql -d @-",
    "curl https://api.github.com/graphql -d @pr.json"
  ])
    expect(decision(root, command), command).toBe("deny")
  for (const command of [
    "gh api graphql --input q.json",
    "curl https://api.github.com/graphql -d @q.json",
    "gh api repos/o/r/pulls --jq '.[].number'",
    "gh api -X GET repos/o/r/git/refs"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("止めた adjust の run がある間も、標準入力で本文を渡す gh api と curl を拒む", () => {
  const root = setupRunAtTriage()
  cli(root, ["complete-phase", "triage", "--slug", SLUG])
  cli(root, ["adjust-start", "--slug", SLUG])
  cli(root, ["stop", "--slug", SLUG, "--reason", "user"])
  for (const command of [
    "gh api graphql --input -",
    "curl https://api.github.com/graphql --data-binary @-"
  ])
    expect(
      hook(root, command, ghEnv())?.permissionDecisionReason,
      command
    ).toContain("adjust の途中で止めた run")
  expect(decision(root, "gh api repos/o/r/pulls")).toBe(undefined)
})

// --- push とみなさない書き込みと語(#435 のレビュー) ---

test("ref の削除・GET の結合フラグ・-f の @ は、push できないフェーズでも通す", () => {
  const root = setupRun()
  for (const command of [
    "gh api repos/o/r/git/refs/heads/codiel/demo--sub-a -X DELETE",
    "gh api -iX DELETE repos/o/r/git/refs/heads/x",
    "gh api graphql -f query='mutation { deleteRef(input: {}) { clientMutationId } }'",
    "gh api -iX GET repos/o/r/git/refs/heads/x",
    "curl -sG https://api.github.com/repos/o/r/pulls -d state=open",
    "gh api graphql -f query=@q.graphql",
    'grep -rn "git[ ]push" docs',
    "git --namespace foo status"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("値を空白で区切って取る git のグローバルオプションの後ろの push を拒む", () => {
  const root = setupRun()
  for (const command of [
    "git --namespace foo push origin codiel/demo",
    "git --attr-source HEAD push origin codiel/demo",
    "git --config-env core.pager=HOME push origin codiel/demo"
  ])
    expect(decision(root, command), command).toBe("deny")
})

test("REST は本文を読めなくても書き込みとみなさず、GraphQL は読めない本文を書き込みとみなす", () => {
  const root = setupRunAtTriage()
  cli(root, ["complete-phase", "triage", "--slug", SLUG])
  cli(root, ["adjust-start", "--slug", SLUG])
  cli(root, ["stop", "--slug", SLUG, "--reason", "user"])
  expect(decision(root, "gh api repos/o/r/issues/1/comments --input -")).toBe(
    undefined
  )
  expect(decision(root, "gh api graphql --input -")).toBe("deny")
})

test.skipIf(!hasGh)(
  "gh の alias の本文が api で始まるときは、展開した gh api として読む",
  () => {
    const root = setupRun()
    const env = ghEnv()
    fs.writeFileSync(
      path.join(env.GH_CONFIG_DIR, "config.yml"),
      "aliases:\n    rf: api -X PATCH repos/o/r/git/refs/heads/x\n    prs: api repos/o/r/pulls\n"
    )
    expect(hook(root, "gh rf -f sha=abc", env)?.permissionDecision).toBe("deny")
    expect(hook(root, "gh prs", env)).toBe(null)
  }
)

test("cd と -C で指した複数のプロジェクトの active な run をすべて照らす", () => {
  const atPr = setupRunAtPr()
  const atIntent = setupRun()
  expect(decision(atPr, `git -C ${atIntent} push origin codiel/demo`)).toBe(
    "deny"
  )
  expect(decision(atPr, "git push origin codiel/demo")).toBe(undefined)
})

// --- 字句解析が読むコマンドの中のコマンド(#435 の反例探し。#594 で git の実行を取る引数も読む) ---

test("xargs・eval・置換・find -exec と、git が値を実行する submodule foreach・rebase --exec の中の push を拒む", () => {
  const root = setupRun()
  for (const command of [
    "echo a | xargs git push origin codiel/demo",
    'eval "git push origin codiel/demo"',
    "echo $(git push origin codiel/demo)",
    "find . -maxdepth 0 -exec git push origin codiel/demo \\;",
    "git submodule foreach 'git push origin codiel/demo'",
    "git submodule foreach --recursive 'git push origin codiel/demo'",
    "git rebase -x 'git push origin codiel/demo' HEAD~1",
    "git rebase -i --exec 'git push origin codiel/demo' HEAD~1",
    "git rebase --exec='git push origin codiel/demo' HEAD~1",
    "git rebase -x'git push origin codiel/demo' HEAD~1"
  ])
    expect(decision(root, command), command).toBe("deny")
  for (const command of [
    "git submodule foreach 'git status'",
    "git submodule update --init",
    "git rebase -x 'pnpm test' HEAD~1",
    "git rebase --exec 'pnpm test' HEAD~1",
    "git rebase main"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("env -S の値をコマンドとして読み、xargs の後ろの git-push とインタプリタの push を拒む", () => {
  const root = setupRun()
  for (const command of [
    'env -S "git push origin codiel/demo"',
    'env --split-string="git push origin codiel/demo"',
    "echo origin | xargs git-push",
    `echo x | xargs python3 -c "import os; os.system('git push origin x')"`
  ])
    expect(decision(root, command), command).toBe("deny")
})

// 引数・引用符・heredoc の本文の中の git push と、位置が違う git-push の語は、push と読まない(#594)
test("引数の中の git push とブランチ名の git-push は、push できないフェーズでも通す", () => {
  const root = setupRun()
  for (const command of [
    'git commit --allow-empty -m "docs: git push の手順を書く"',
    'grep -rn "git push" docs',
    'node scripts/codiel-state.mjs stop --slug demo --reason "git push の前"',
    "git checkout -b fix/git-push",
    "echo git-push",
    "grep -rn git-push docs",
    "git commit -F - <<'EOF'\nfix: git push の手順\nEOF"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("コマンドの位置と xargs・find -exec の後ろの git-push は、push できないフェーズで拒む", () => {
  const root = setupRun()
  for (const command of [
    "git-push origin codiel/demo",
    "env FOO=1 git-push origin codiel/demo",
    "sudo /usr/lib/git-core/git-push origin codiel/demo",
    "echo origin | xargs git-push",
    "find . -maxdepth 0 -exec git-push origin codiel/demo \\;",
    // 引用符で囲まない git push の並びは、起動と読む
    "echo git push origin codiel/demo"
  ])
    expect(decision(root, command), command).toBe("deny")
})

// 行の走査を位置で絞ると、常時の拒否(force push と保護ブランチへの push)も抜ける
test("run の無いプロジェクトでも、heredoc の中の xargs の force push と、前置きの付いた保護ブランチへの push を拒む", () => {
  const root = newProject()
  for (const command of [
    "bash <<EOF\necho a | xargs git push --force origin x\nEOF",
    "stdbuf -oL git push origin main"
  ]) {
    const r = hook(root, command)
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason).toContain("禁止コマンド")
  }
})

// 受け手がシェルの heredoc と here-string の本文は、コマンドとして読む(#594)。シェルでない受け手の本文は読まない
test("heredoc と here-string でシェルへ渡した push は deny、シェルでない受け手の本文の push は通す", () => {
  const root = setupRun()
  for (const command of [
    'bash <<<"git push origin codiel/demo"',
    "bash <<<'git push origin codiel/demo'",
    'sh <<< "git push origin codiel/demo"',
    "bash <<'EOF'\nxargs git push origin codiel/demo < /dev/null\nEOF",
    "bash <<EOF\ngit push origin codiel/demo\nEOF",
    "cat <<EOF | bash\ngit push origin codiel/demo\nEOF",
    "eval git-push origin codiel/demo",
    "sudo bash <<-EOF\n\tgit push origin codiel/demo\nEOF",
    'bash <<<"git push --force origin codiel/demo"',
    "bash <<'EOF'\nxargs git push origin main < /dev/null\nEOF",
    'git commit -m "git push --force origin codiel/demo"'
  ])
    expect(decision(root, command), command).toBe("deny")
  for (const command of [
    "cat > note.md <<EOF\ngit push origin codiel/demo\nEOF",
    "git commit -F - <<'EOF'\ngit push origin codiel/demo\nEOF"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

// -c を含むオプションの束と、-c の後ろに別のオプションが続く形、su・runuser・fish・pwsh の -c の値も
// bash -c と同じにコマンドとして読む
test("シェルの -c の値は、オプションの束・後続のオプション・su・runuser・fish・pwsh でも読む", () => {
  const root = setupRun()
  for (const command of [
    "bash -ce 'git push origin codiel/demo'",
    "sh -xc 'git push origin codiel/demo'",
    "bash -cx 'git push origin codiel/demo'",
    "bash -c -e 'git push origin codiel/demo'",
    "bash -c -- 'git push origin codiel/demo'",
    "su -c 'git push origin codiel/demo' root",
    "su root -c 'git push origin codiel/demo'",
    "runuser -u root -- bash -c 'git push origin codiel/demo'",
    "runuser -c 'git push origin codiel/demo' root",
    "fish -c 'git push origin codiel/demo'",
    "pwsh -c 'git push origin codiel/demo'",
    "pwsh -Command 'git push origin codiel/demo'"
  ])
    expect(decision(root, command), command).toBe("deny")
  for (const command of [
    "bash -c 'echo ok'",
    "bash -ce 'pnpm test'",
    "su -c 'whoami' root"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("git-push は、前置きの後ろと予約語の後ろの語も、コマンドの位置として読む", () => {
  const root = setupRun()
  for (const command of [
    "timeout 10 git-push origin codiel/demo",
    "stdbuf -oL git-push origin codiel/demo",
    "taskset -c 0 git-push origin codiel/demo",
    "ionice -c3 git-push origin codiel/demo",
    "nice -n 5 git-push origin codiel/demo",
    "if true; then git-push origin codiel/demo; fi",
    "! git-push origin codiel/demo",
    "while true; do git-push origin codiel/demo; done",
    "{ git-push origin codiel/demo; }"
  ])
    expect(decision(root, command), command).toBe("deny")
  for (const command of [
    "echo timeout git-push",
    "git checkout -b fix/git-push"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("設定ファイルを読むだけのコマンドは alias の定義とみなさず、書き込むコマンドは止める", () => {
  const root = setupRun()
  for (const command of [
    "grep -n git .git/config",
    "which git gh && cat ~/.gitconfig",
    "cat .git/config | grep alias",
    "git config --file x.cfg --list",
    "grep -n git .git/config; git log -1"
  ])
    expect(decision(root, command), command).toBe(undefined)
  for (const command of [
    "echo '[alias]' | tee -a .git/config && git p origin x",
    "sed -i 's/a/b/' .git/config && git p origin x",
    "git config --file .git/config alias.p push && git p origin x",
    "git config --file=.git/config alias.p push && git p origin x",
    "printf '[alias]\\n\\tp = push\\n' >> ~/.config/git/config && git p origin x",
    "echo x >> ~/.gitconfig && git p origin x"
  ])
    expect(decision(root, command), command).toBe("deny")
})

test("heredoc の受け手の直後に空白が無い形と、-c の束の中の -o の値を読み飛ばして push を読む", () => {
  const root = setupRun()
  for (const command of [
    "bash<<'EOF'\ngit push origin codiel/demo\nEOF",
    "bash<<<'git push origin codiel/demo'",
    "bash -ceuo pipefail 'git push origin codiel/demo'",
    "pwsh -command 'git push origin codiel/demo'",
    "pwsh -Command git push origin codiel/demo",
    "bash -c -o pipefail 'git push origin codiel/demo'",
    "bash -O extglob -c 'git push origin codiel/demo'",
    "function f { git-push origin codiel/demo; }; f"
  ])
    expect(decision(root, command), command).toBe("deny")
})

// --- リダイレクトと、gh の操作の語の前のオプション(#327) ---

test("リダイレクトの後ろに書いた force と保護ブランチを、push の引数として読む", () => {
  const roots = [newProject(), setupRunAtPr()]
  for (const root of roots)
    for (const redirect of [
      "2>&1",
      ">&2",
      "&>/dev/null",
      "&>>log",
      ">|log",
      ">| log",
      "2>|log"
    ])
      for (const arg of ["--force", "main", "+HEAD:x"]) {
        const command = `git push origin codiel/demo ${redirect} ${arg}`
        const r = hook(root, command, ghEnv())
        expect(r?.permissionDecision, command).toBe("deny")
        expect(r?.permissionDecisionReason).toContain("禁止コマンド")
      }
})

test("git とサブコマンドの間のリダイレクトを読み飛ばして push を見分ける", () => {
  const none = newProject()
  const atIntent = setupRun()
  const atPr = setupRunAtPr()
  for (const redirect of [
    "2>/dev/null",
    "2> /dev/null",
    "2>&1",
    "&>/dev/null",
    ">|log",
    ">| log",
    "2>/dev/null -C .",
    "-C . 2>/dev/null"
  ]) {
    for (const root of [none, atPr])
      for (const args of ["+HEAD:refs/heads/main", "main", "--force x"]) {
        const command = `git ${redirect} push origin ${args}`
        expect(decision(root, command), command).toBe("deny")
      }
    const command = `git ${redirect} push origin codiel/demo`
    expect(decision(atIntent, command), command).toBe("deny")
    expect(decision(atPr, command), command).toBe(undefined)
  }
})

test("引数に空白なしで付けたリダイレクトがあっても、force と保護ブランチを読む", () => {
  const roots = [newProject(), setupRunAtPr()]
  for (const root of roots)
    for (const args of ["origin main", "origin HEAD:main", "origin x --force"])
      for (const redirect of ["&>/dev/null", "&>>log", ">log", ">|log"])
        for (const command of [
          `git push ${args}${redirect}`,
          `if git push ${args}${redirect}; then echo ok; fi`,
          `bash -c "git push ${args}${redirect}"`
        ])
          expect(decision(root, command), command).toBe("deny")
})

test("リダイレクトを連ねた形と、オプションと値の間に挟んだ形でも push と PR の作成を読む", () => {
  const none = newProject()
  for (const command of [
    "git 2>&1> /dev/null push origin main",
    "git -C 2>/dev/null . push origin main",
    "echo \\>|git push origin main",
    "echo \\>&git push origin main"
  ])
    expect(decision(none, command), command).toBe("deny")
  const atIntent = setupRun()
  for (const command of [
    "gh pr -t 2>/dev/null view create --title x",
    "gh pr -R 2>/dev/null o/r create --title x",
    "gh pr create>log --title x",
    // 字句解析できない行
    "gh pr 2>/dev/null create --title x; echo it's",
    "echo \\>|git push origin x; echo it's"
  ])
    expect(decision(atIntent, command), command).toBe("deny")
})

test("値に書いた <名前> をリダイレクトと読まず、後ろの create を読む", () => {
  const command = 'gh pr -t "<x>" create --body x'
  expect(decision(setupRun(), command)).toBe("deny")
})

test("文章の中の git push の 2>&1 の後ろと、<名前> の後ろの語を、push の引数と読まない", () => {
  const root = setupRunAtPr()
  for (const command of [
    'git commit --allow-empty -m "docs: git <options> push origin main"',
    'git commit --allow-empty -m "docs: git push origin x 2>&1 then main"',
    "git push origin codiel/demo 2>&1 # main には出さない",
    "git commit -F - <<'EOF'\ngit push origin x 2>&1 --force\nEOF"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("リダイレクトとコマンドの区切りを取り違えず、通常の push は pr フェーズで通す", () => {
  const root = setupRunAtPr()
  for (const command of [
    "git push -u origin codiel/demo 2>&1 | tail -5",
    "git push origin codiel/demo >/dev/null 2>&1",
    "git push origin codiel/demo >|log; git log main",
    "git push origin codiel/demo & echo main",
    "git push origin codiel/demo 2>&1 && git log main",
    "git push origin codiel/demo | grep main"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

// gh は操作の語を探すとき、`=` の無い長いオプションと 1 文字の短いオプションの次の語を、値として読む
// (gh 2.101.0 で `gh pr -t view create --help` が pr create のヘルプを出すことを確かめた)
test("gh の操作の語の前のオプションとリダイレクトを、gh と同じに読み飛ばす", () => {
  const atIntent = setupRun()
  const atPr = setupRunAtPr()
  const heads = [
    "gh pr -t view create",
    "gh pr --title view create",
    "gh pr -t view new",
    "gh pr -t=view create",
    "gh -t view pr create",
    "gh 2>&1 pr create",
    "gh pr 2>/dev/null create",
    "gh pr 2> /dev/null create",
    "gh pr >|log create"
  ]
  for (const head of heads) {
    const ok = `${head} --label codiel --body "${MARKER}"`
    expect(decision(atIntent, ok), ok).toBe("deny")
    expect(decision(atPr, ok), ok).toBe(undefined)
    for (const bad of [
      `${head} --body "${MARKER}"`,
      `${head} --label codiel --body x`
    ])
      expect(decision(atPr, bad), bad).toBe("deny")
  }
  const issue = "gh issue -t view create --body x"
  expect(decision(atPr, issue), issue).toBe("deny")
  for (const command of [
    "gh pr --help",
    "gh --version",
    "gh pr view -t create 1",
    "gh pr -dt view create",
    "gh pr -t create view 1",
    "gh pr list 2>&1 | grep create"
  ])
    expect(decision(atIntent, command), command).toBe(undefined)
})

test("止めた adjust の run がある間も、操作の語の前にオプションを書いた PR の作成を拒む", () => {
  const root = setupRunAtTriage()
  cli(root, ["complete-phase", "triage", "--slug", SLUG])
  cli(root, ["adjust-start", "--slug", SLUG])
  cli(root, ["stop", "--slug", SLUG, "--reason", "user"])
  for (const command of ["gh pr -t view create", "gh pr 2>&1 new --title t"])
    expect(decision(root, command), command).toBe("deny")
})
