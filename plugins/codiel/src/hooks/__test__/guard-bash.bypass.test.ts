// guard-bash の抜け道を塞いだことを確かめる(#435)。
// 対象は RAGUEL_CONFIG、gh api と curl、push の書き方、止めた run の記録、プロジェクトの外の cwd、読めない state である
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import { hook, MARKER } from "./helpers/guard-bash-fixtures.js"
import {
  cli,
  git,
  newProject,
  raguelConfigPath,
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

function stopped(): string {
  const root = setupRun()
  cli(root, ["stop", "--slug", SLUG, "--reason", "user"])
  return root
}

// --- RAGUEL_CONFIG の差し替え ---

const CLI = "node scripts/codiel-state.mjs adjust-end --slug demo --to continue"
const RAGUEL_CONFIG_SWAPS = [
  `RAGUEL_CONFIG=/tmp/empty.json ${CLI}`,
  `export RAGUEL_CONFIG=/tmp/empty.json; ${CLI}`,
  `env RAGUEL_CONFIG=/tmp/empty.json ${CLI}`,
  `declare -x RAGUEL_CONFIG=/tmp/empty.json; ${CLI}`,
  `export "RAGUEL_CONFIG=/tmp/empty.json"; ${CLI}`,
  `RAGUEL_CONFIG+=x ${CLI}`,
  `unset RAGUEL_CONFIG; ${CLI}`,
  `env -u RAGUEL_CONFIG ${CLI}`,
  `env --unset=RAGUEL_CONFIG ${CLI}`,
  `env -i PATH=/usr/bin ${CLI}`,
  `bash -c "RAGUEL_CONFIG=/tmp/empty.json ${CLI}"`,
  `env -C /tmp RAGUEL_CONFIG=/tmp/empty.json ${CLI}`,
  `time RAGUEL_CONFIG=/tmp/empty.json ${CLI}`,
  `{ RAGUEL_CONFIG=/tmp/empty.json ${CLI}; }`,
  `if :; then RAGUEL_CONFIG=/tmp/empty.json ${CLI}; fi`,
  `timeout 5 env RAGUEL_CONFIG=/tmp/empty.json ${CLI}`
]

test("run が active の間は、RAGUEL_CONFIG を差し替えるコマンドを拒む", () => {
  const root = setupRun()
  for (const command of RAGUEL_CONFIG_SWAPS) {
    const r = hook(root, command)
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason).toContain("RAGUEL_CONFIG")
  }
})

// 止めた後は .codiel/config.json の書き換えで同じ差し替えができるので、環境変数も設定と同じ期間だけ拒む
test("止めた run だけがあるときは、RAGUEL_CONFIG の差し替えを拒まない", () => {
  const root = stopped()
  for (const command of RAGUEL_CONFIG_SWAPS)
    expect(decision(root, command), command).toBe(undefined)
})

test("RAGUEL_CONFIG を読むだけのコマンドと、run が無いときの差し替えは通す", () => {
  const root = setupRun()
  for (const command of [
    "echo $RAGUEL_CONFIG",
    'cat "$RAGUEL_CONFIG"',
    "grep -rn RAGUEL_CONFIG README.md",
    "env | grep RAGUEL",
    'grep -rn "env -i" src',
    'grep -rn "RAGUEL_CONFIG=" src',
    "rg 'RAGUEL_CONFIG=/tmp/x' -n .",
    'echo "RAGUEL_CONFIG=/tmp/x"',
    'git commit --allow-empty -m "RAGUEL_CONFIG=/tmp/x の例を書く"',
    'git commit --allow-empty -m "docs: env -i を使わない"',
    "grep env -i README.md"
  ])
    expect(decision(root, command), command).toBe(undefined)
  expect(decision(newProject(), RAGUEL_CONFIG_SWAPS[0])).toBe(undefined)
})

// --- 止めた run の Raguel の記録 ---

// 設定は、止めた run が残るだけでは守らない(README の既知の限界)
test("止めた run がある間も Raguel の記録はシェルで書き換えられず、.codiel/config.json は書き換えられる", () => {
  const root = stopped()
  const env = { RAGUEL_CONFIG: raguelConfigPath(root) }
  const r = hook(root, "echo x >> .raguel/cases/demo/outcomes.jsonl", env)
  expect(r?.permissionDecision).toBe("deny")
  expect(r?.permissionDecisionReason).toContain("Raguel の設定と記録")
  expect(hook(root, "echo '{}' > .codiel/config.json", env)).toBe(null)
  // cd の後の相対パスも、cd の行き先を基準に解く
  const cdWrite = hook(
    root,
    "cd .raguel && echo x >> cases/demo/outcomes.jsonl",
    env
  )
  expect(cdWrite?.permissionDecision).toBe("deny")
  expect(cdWrite?.permissionDecisionReason).toContain("片付ける")
})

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

// cd・-C・設定の置き場の環境変数で、alias を読む置き場を変えうるときは、未知のサブコマンドを push とみなす(#488)
test("設定の置き場を変えうる書き方で呼んだ未知の git サブコマンドは拒み、組み込みのサブコマンドは通す", () => {
  const root = setupRun()
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "other-"))
  const other = path.join(parent, "git")
  fs.mkdirSync(other)
  git(other, "init", "-q")
  git(other, "config", "alias.p", "push")
  for (const command of [
    `git -C ${other} p origin x`,
    `git -C ${parent} -C git p origin x`,
    `cd ${other} && git p origin x`,
    `{ cd ${other}; git p origin x; }`,
    `if true; then cd ${other}; git p origin x; fi`,
    `builtin cd ${other} && git p origin x`,
    `env -C ${other} git p origin x`,
    `env --chdir=${other} git p origin x`,
    `sudo -D ${other} git p origin x`,
    `git --git-dir=${other}/.git p origin x`,
    `GIT_DIR=${other}/.git git p origin x`,
    `export GIT_DIR=${other}/.git; git p origin x`,
    "export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.p GIT_CONFIG_VALUE_0=push; git p origin x",
    `HOME=${other} git p origin x`,
    `XDG_CONFIG_HOME=${other} git p origin x`,
    `GIT_COMMON_DIR=${other}/.git git p origin x`,
    `export CDPATH=${parent}; cd git && git p origin x`,
    `echo ${other} | xargs -I{} git -C {} p origin x`,
    `find ${other} -maxdepth 0 -exec git -C {} p origin x \\;`,
    `git -c include.path=${other}/cfg p origin x`,
    `V=${other}/cfg git --config-env=include.path=V p origin x`,
    `git config include.path ${other}/cfg && git p origin x`,
    `printf '[alias]\\n\\tp = push\\n' >> .git/config && git p origin x`,
    `cd ${other} && git st2`,
    `cd ${other} && setsid git p origin x`,
    `cd ${other} && taskset -c 0 git p origin x`,
    `cd ${other} && doas git p origin x`,
    `echo ${other} | sudo xargs -I{} git -C {} p origin x`,
    `"cd" ${other} && git p origin x`,
    `c''d ${other} && git p origin x`,
    `git "-C" ${other} p origin x`,
    `git '--git-dir' ${other}/.git p origin x`,
    `export GIT_""DIR=${other}/.git; git p origin x`,
    `printf '[alias]\\n\\tp = push\\n' >> .git//config && git p origin x`,
    "PATH=/tmp/bin:$PATH git foo origin x",
    "git --exec-path=/tmp/bin foo origin x",
    `cd ${other} && git 2>&1 p origin x`,
    `sudo -u grep git -C ${other} p origin x`,
    `echo ${other} | xargs -a grep git -C {} p origin x`,
    `read -r GIT_DIR <<< ${other}/.git; export GIT_DIR; git p origin x`,
    `read HOME <<< ${other}; export HOME; git p origin x`,
    `n=HOME; export "$n=${other}"; git p origin x`,
    `n=GIT_DIR; env "\${n}=${other}/.git" git p origin x`,
    `cd ${other} && rg --pre git -C ${other} p origin x`,
    `echo ${other} | xargs --process-slot-var=V grep git -C ${other} p origin x`,
    `n=HOME; declare -n r=$n; r=${other}; export HOME; git p origin x`,
    `. ./env.sh; git p origin x`,
    `cd ${other} && cat <(git p origin x)`,
    `cd ${other} && echo $(git p origin x)`,
    `cd ${other} && echo \`git p origin x\``,
    `cd ${other} && echo x | tee >(git p origin x)`,
    `cd ${other} && cat < <(git p origin x)`,
    `cd ${other} && diff <(git p origin x) <(git log)`,
    `cd ${other} && cat <(git -C . p origin x)`,
    `cd ${other} && grep x <(git p origin x)`,
    `cd ${other} && echo "$(git p origin x)"`
  ])
    expect(decision(root, command), command).toBe("deny")
  git(root, "config", "alias.lg", "log")
  for (const command of [
    `git -C ${other} status`,
    `cd ${other} && git log -1`,
    `cd ${other} && git 2>&1 status`,
    `cd ${other} && echo $(git log -1)`,
    `cd ${other} && diff <(git log -1) <(git status)`,
    "git -C $DIR status",
    'cd "$d" && grep -rn git src',
    "grep -e GIT_DIR= -e git src",
    "echo $HOME && git lg",
    'cd "$d" && git mergetool --tool-help',
    "GIT_CONFIG_NOSYSTEM=1 git lg"
  ])
    expect(decision(root, command), command).toBe(undefined)
})

test("クォートの中の > の後ろの & は区切りとして読み、後ろの git の alias の push を拒む", () => {
  const root = setupRun()
  git(root, "config", "alias.p", "push")
  for (const command of ['echo ">"&git p origin x', "echo '>'&git p origin x"])
    expect(decision(root, command), command).toBe("deny")
})

test("gh の alias の置き場を変える書き方と、囮の curl の後ろの gh api の書き込みを拒む", () => {
  const root = setupRun()
  for (const command of [
    "GH_CONFIG_DIR=/tmp/x gh p",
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

// --- 行の走査とコマンドの中のコマンド(#435 の反例探し) ---

test("heredoc と here-string でシェルへ渡す本文の xargs・eval・置換・find -exec の push を拒む", () => {
  const root = setupRun()
  for (const command of [
    "bash <<'EOF'\nxargs git push origin codiel/demo < /dev/null\nEOF",
    "bash <<'EOF'\neval \"git push origin codiel/demo\"\nEOF",
    "bash <<< 'echo $(git push origin codiel/demo)'",
    "bash <<'EOF'\nfind . -maxdepth 0 -exec git push origin codiel/demo \\;\nEOF"
  ])
    expect(decision(root, command), command).toBe("deny")
})

test("env -S の値をコマンドとして読み、xargs の後ろの git-push とインタプリタの push を拒む", () => {
  const root = setupRun()
  for (const command of [
    'env -S "git push origin codiel/demo"',
    'env --split-string="git push origin codiel/demo"',
    'env -S "RAGUEL_CONFIG=/tmp/empty.json node a.mjs"',
    "echo origin | xargs git-push",
    `echo x | xargs python3 -c "import os; os.system('git push origin x')"`
  ])
    expect(decision(root, command), command).toBe("deny")
})

// 安全を優先して受け入れる誤検知。README の「迷う書き方」の例と合わせる
test("引数の中の git push とブランチ名の git-push は、push できないフェーズで拒む(受け入れる誤検知)", () => {
  const root = setupRun()
  for (const command of [
    'git commit --allow-empty -m "docs: git push の手順を書く"',
    'grep -rn "git push" docs',
    'node scripts/codiel-state.mjs stop --slug demo --reason "git push の前"',
    "git checkout -b fix/git-push"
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

test("<<< の直後に空白を置かない here-string の push も拒む", () => {
  const root = setupRun()
  for (const command of [
    'bash <<<"git push origin codiel/demo"',
    "bash <<<'git push origin codiel/demo'"
  ])
    expect(decision(root, command), command).toBe("deny")
})
