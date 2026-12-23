import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { hook, MARKER } from "./helpers/guard-bash-fixtures.js"
import {
  git,
  patchState,
  SLUG,
  setupGitRun
} from "./helpers/guard-write-fixtures.js"
import {
  advanceSubTo,
  PARENT_BRANCH,
  patchSub,
  SUB_BRANCH,
  setupWorkflowRun,
  subStatePath
} from "./helpers/workflow-fixtures.js"

// ---------------------------------------------------------------------------
// Workflow モードの親 run と、サブ intent の push・PR の作成。
// コマンドの cd・pushd・git -C の行き先がサブの worktree なら、サブの state で判定する。
// hook の入力の cwd は、サブの担当の呼び出しでもメインの作業ツリーのままである。
// ---------------------------------------------------------------------------

const decisionOf = (cwd: string, cmd: string) =>
  hook(cwd, cmd)?.permissionDecision ?? null

const PR_CREATE = `gh pr create --title t --body "本文 ${MARKER}" --label codiel`

// サブを、test-loop を通して pr を進めている状態にする
function subAtPr() {
  const run = setupWorkflowRun()
  advanceSubTo(run.main, "pr")
  return run
}

test("サブの test-loop の合格の後は、cd と git -C のどちらでも、サブのブランチの push を通す", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && git push -u origin ${SUB_BRANCH}`,
    `git -C ${wt} push origin ${SUB_BRANCH}`,
    `cd "${wt}" && git push origin ${SUB_BRANCH}:${SUB_BRANCH}`
  ])
    expect(decisionOf(main, cmd), cmd).toBeNull()
  // cwd がサブの worktree のときも同じ
  expect(decisionOf(wt, `git push -u origin ${SUB_BRANCH}`)).toBeNull()
})

test("サブの test-loop の合格の前は、サブのブランチの push を拒否する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  const out = hook(main, `cd ${wt} && git push -u origin ${SUB_BRANCH}`)
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/test-loop の合格の後/)
})

test("サブの文脈では、refspec の無い push・HEAD・ほかのブランチ・保護ブランチの push を拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && git push`,
    `cd ${wt} && git push origin`,
    `cd ${wt} && git push origin HEAD`,
    `cd ${wt} && git push origin ${PARENT_BRANCH}`,
    `cd ${wt} && git push origin ${SUB_BRANCH} ${PARENT_BRANCH}`,
    `cd ${wt} && git push origin main`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

test("ブランチを作り直した後は、進みの表の今のブランチだけを通す", () => {
  const { main, wt } = subAtPr()
  patchState(main, (s) => {
    for (const e of s.subs ?? []) e.branch = `${SUB_BRANCH}-r1`
  })
  expect(decisionOf(main, `cd ${wt} && git push origin ${SUB_BRANCH}`)).toBe(
    "deny"
  )
  expect(
    decisionOf(main, `cd ${wt} && git push origin ${SUB_BRANCH}-r1`)
  ).toBeNull()
})

test("サブ PR の作成は、サブの pr フェーズで、親ブランチを base にしたものだけを通す", () => {
  const { main, wt } = subAtPr()
  expect(
    decisionOf(main, `cd ${wt} && ${PR_CREATE} --base ${PARENT_BRANCH}`)
  ).toBeNull()
  const noBase = hook(main, `cd ${wt} && ${PR_CREATE}`)
  expect(noBase?.permissionDecision).toBe("deny")
  expect(noBase?.permissionDecisionReason).toMatch(/親ブランチに向けて/)
  expect(decisionOf(main, `cd ${wt} && ${PR_CREATE} --base main`)).toBe("deny")
  // ラベルの無い PR は、標準の run と同じく拒否する
  expect(
    decisionOf(
      main,
      `cd ${wt} && gh pr create --title t --body "本文 ${MARKER}" --base ${PARENT_BRANCH}`
    )
  ).toBe("deny")
  advanceSubTo(main, "implement")
  expect(
    decisionOf(main, `cd ${wt} && ${PR_CREATE} --base ${PARENT_BRANCH}`)
  ).toBe("deny")
})

test("workflow フェーズの間も、Issue の作成は拒否しない", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && gh issue create --title t --body "${MARKER}"`,
    `gh issue new --title t --body "${MARKER}"; echo $PWD`,
    "env gh issue new --title t",
    "sh -c 'gh issue new --title t'"
  ])
    expect(decisionOf(main, cmd), cmd).toBeNull()
  expect(decisionOf(main, `cd ${wt} && gh issue create --body x`)).toBe("deny")
})

test("別名の gh pr new も、サブの state と create と同じ条件で判定する(#594)", () => {
  const { main, wt } = subAtPr()
  const PR_NEW = PR_CREATE.replace(" create ", " new ")
  expect(
    decisionOf(main, `cd ${wt} && ${PR_NEW} --base ${PARENT_BRANCH}`)
  ).toBeNull()
  for (const cmd of [
    `cd ${wt} && ${PR_NEW}`,
    `cd ${wt} && ${PR_NEW} --base main`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
  advanceSubTo(main, "implement")
  expect(
    decisionOf(main, `cd ${wt} && ${PR_NEW} --base ${PARENT_BRANCH}`)
  ).toBe("deny")
})

test("親とサブ、または別々の作業ツリーにまたがる push は、拒否する", () => {
  const { main, wt } = subAtPr()
  const out = hook(
    main,
    `git -C ${wt} push origin ${SUB_BRANCH} && git push origin ${PARENT_BRANCH}`
  )
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/複数の作業ツリー/)
})

test("cd も git -C も無い push は、親の state で判定する", () => {
  const { main } = subAtPr()
  // 親の workflow フェーズでは、サブのブランチの push を通さない
  expect(decisionOf(main, `git push origin ${SUB_BRANCH}`)).toBe("deny")
})

test("親の workflow フェーズでは、親ブランチの push だけを test-loop の合格の前でも通す", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, `git push -u origin ${PARENT_BRANCH}`)).toBeNull()
  for (const cmd of [
    "git push",
    "git push origin HEAD",
    "git push origin feature/x",
    `git push origin ${PARENT_BRANCH} feature/x`
  ]) {
    const out = hook(main, cmd)
    expect(out?.permissionDecision, cmd).toBe("deny")
    expect(out?.permissionDecisionReason, cmd).toMatch(/だけを送る形/)
  }
})

test("親の workflow フェーズの後は、標準の run と同じ push の規則に戻る", () => {
  const { main } = setupWorkflowRun()
  patchState(main, (s) => {
    s.phases.workflow.status = "passed"
    s.phases["test-loop"].status = "in_progress"
    s.phase = "test-loop"
  })
  const out = hook(main, `git push -u origin ${PARENT_BRANCH}`)
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/test-loop の合格の後/)
})

test("gh pr merge と gh pr close は、親の workflow フェーズでも今までどおり通る", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, "gh pr merge 12 --merge")).toBeNull()
  expect(decisionOf(main, "gh pr close 12")).toBeNull()
})

test("読めないサブの state では、サブの文脈の push を人に確かめる", () => {
  const { main, wt } = subAtPr()
  patchSub(main, (s) => {
    ;(s as unknown as { phases: unknown }).phases = null
  })
  const out = hook(main, `cd ${wt} && git push origin ${SUB_BRANCH}`)
  expect(["ask", "deny"]).toContain<unknown>(out?.permissionDecision)
  expect(out?.permissionDecisionReason).toContain("人に知らせ")
})

test("サブの state が壊れていると、不具合として人に知らせる手を理由に示す", () => {
  const { main, wt } = subAtPr()
  fs.writeFileSync(subStatePath(main), "{")
  const out = hook(main, `cd ${wt} && git push origin ${SUB_BRANCH}`)
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toContain("不具合として人に知らせ")
  expect(out?.permissionDecisionReason).toContain("報告で返")
})

test("--base と --head は、書かれた値のすべてを確かめる", () => {
  const { main, wt } = subAtPr()
  for (const flags of [
    `--base ${PARENT_BRANCH} --base trunk`,
    `-B ${PARENT_BRANCH} -B trunk`,
    `--base=${PARENT_BRANCH} --base=trunk`,
    `--base ${PARENT_BRANCH} -Btrunk`,
    `--base ${PARENT_BRANCH} --head other`,
    `--base ${PARENT_BRANCH} -H other`
  ])
    expect(decisionOf(main, `cd ${wt} && ${PR_CREATE} ${flags}`), flags).toBe(
      "deny"
    )
  expect(
    decisionOf(
      main,
      `cd ${wt} && ${PR_CREATE} --base ${PARENT_BRANCH} --head ${SUB_BRANCH}`
    )
  ).toBeNull()
})

test("サブの文脈の gh pr edit は、base を親ブランチのほかへ変えられない", () => {
  const { main, wt } = subAtPr()
  expect(decisionOf(main, `cd ${wt} && gh pr edit 12 --base trunk`)).toBe(
    "deny"
  )
  expect(
    decisionOf(main, `cd ${wt} && gh pr edit 12 --title "新しい題"`)
  ).toBeNull()
})

test("触る ref を変えるオプションを持つ push と、origin のほかへの push を拒否する", () => {
  const sub = subAtPr()
  const parent = setupWorkflowRun()
  const cases: [string, string, string][] = [
    [sub.main, `cd ${sub.wt} && git push`, SUB_BRANCH],
    [parent.main, "git push", PARENT_BRANCH]
  ]
  for (const [cwd, prefix, branch] of cases)
    for (const args of [
      `--delete origin ${branch}`,
      `-d origin ${branch}`,
      `origin ${branch} --delete`,
      `--tags origin ${branch}`,
      `--follow-tags origin ${branch}`,
      `--all origin ${branch}`,
      `--mirror origin ${branch}`,
      `--prune origin ${branch}`,
      `upstream ${branch}`,
      `https://example.invalid/x.git ${branch}`
    ])
      expect(decisionOf(cwd, `${prefix} ${args}`), `${prefix} ${args}`).toBe(
        "deny"
      )
  expect(
    decisionOf(
      parent.main,
      `git -c remote.origin.pushurl=https://example.invalid/x.git push origin ${PARENT_BRANCH}`
    )
  ).not.toBeNull()
})

test("push の後ろのリダイレクトとパイプは、refspec に数えない", () => {
  const sub = subAtPr()
  const parent = setupWorkflowRun()
  for (const tail of [
    "2>&1",
    "> /dev/null",
    "2>/dev/null",
    "2>&1 | tail -5",
    ">> /dev/null 2>&1"
  ]) {
    expect(
      decisionOf(
        sub.main,
        `cd ${sub.wt} && git push -u origin ${SUB_BRANCH} ${tail}`
      ),
      tail
    ).toBeNull()
    expect(
      decisionOf(parent.main, `git push -u origin ${PARENT_BRANCH} ${tail}`),
      tail
    ).toBeNull()
  }
  // リダイレクトの後ろに別の refspec を続けても、通さない
  expect(
    decisionOf(
      parent.main,
      `git push origin ${PARENT_BRANCH} 2> err.log feature/x`
    )
  ).not.toBeNull()
})

test("サブの push と gh pr merge を続けて呼んでも、作業ツリーにまたがるコマンドと見なさない", () => {
  const { main, wt } = subAtPr()
  expect(
    decisionOf(
      main,
      `git -C ${wt} push origin ${SUB_BRANCH} && gh pr merge 12 --merge`
    )
  ).toBeNull()
})

test("別々のサブの worktree にまたがる push は、拒否する", () => {
  const { main, wt } = subAtPr()
  const other = `.codiel/worktrees/${SLUG}/sub-b`
  git(main, [
    "worktree",
    "add",
    "-q",
    "-b",
    `codiel/${SLUG}--sub-b-try-1`,
    other
  ])
  patchState(main, (s) => {
    const first = (s.subs ?? [])[0]
    s.subs = [
      first,
      {
        ...first,
        k: 2,
        slug: "sub-b",
        worktree: other,
        branch: `codiel/${SLUG}--sub-b-try-1`
      }
    ]
  })
  const out = hook(
    main,
    `git -C ${wt} push origin ${SUB_BRANCH} && git -C ${main}/${other} push origin codiel/${SLUG}--sub-b-try-1`
  )
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/複数の作業ツリー/)
})

test("gh pr merge と gh pr close は、標準の run でも今までどおり通る", () => {
  const main = setupGitRun("implement")
  expect(decisionOf(main, "gh pr merge 12 --merge")).toBeNull()
  expect(decisionOf(main, "gh pr close 12")).toBeNull()
})

test("& を使うリダイレクトの後ろに引数を続けた push と PR の操作を拒否する", () => {
  const sub = subAtPr()
  const parent = setupWorkflowRun()
  for (const tail of [
    "2>&1 main",
    "2>&1 --delete",
    ">&2 other-branch",
    "&>/dev/null other-branch",
    "&>> f other-branch",
    ">| f other-branch"
  ]) {
    expect(
      decisionOf(
        sub.main,
        `cd ${sub.wt} && git push -u origin ${SUB_BRANCH} ${tail}`
      ),
      tail
    ).not.toBeNull()
    expect(
      decisionOf(parent.main, `git push -u origin ${PARENT_BRANCH} ${tail}`),
      tail
    ).not.toBeNull()
  }
  for (const tail of ["2>&1 --base main", ">&2 --base other", "2>&1 --head x"])
    expect(
      decisionOf(
        sub.main,
        `cd ${sub.wt} && ${PR_CREATE} --base ${PARENT_BRANCH} ${tail}`
      ),
      tail
    ).not.toBeNull()
  // 末尾のリダイレクトと、その後ろの別のコマンドは通す
  expect(
    decisionOf(
      sub.main,
      `cd ${sub.wt} && git push -u origin ${SUB_BRANCH} >/dev/null 2>&1 && echo ok`
    )
  ).toBeNull()
})

test("クォートしたリダイレクトの形の refspec を持つ push を拒否する", () => {
  const { main, wt } = subAtPr()
  for (const args of [
    `-u origin ${SUB_BRANCH} '>' other-branch`,
    `-u origin ${SUB_BRANCH} '>' --delete`,
    `-u origin ${SUB_BRANCH} '>x'`,
    `'>' x origin ${SUB_BRANCH}`,
    `-u origin ${SUB_BRANCH} ">x"`,
    `-u origin ${SUB_BRANCH} \\>x`
  ])
    expect(
      decisionOf(main, `cd ${wt} && git push ${args}`),
      args
    ).not.toBeNull()
})

test("環境変数の代入と、-C のほかの git のオプションを付けた push を拒否する", () => {
  const { main } = setupWorkflowRun()
  for (const cmd of [
    `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=remote.origin.pushurl GIT_CONFIG_VALUE_0=https://example.invalid/x.git git push origin ${PARENT_BRANCH}`,
    `env GIT_DIR=/tmp/other/.git git push origin ${PARENT_BRANCH}`,
    `export GIT_DIR=/tmp/other/.git; git push origin ${PARENT_BRANCH}`,
    `git --git-dir=/tmp/other/.git push origin ${PARENT_BRANCH}`,
    `git --work-tree=/tmp/other push origin ${PARENT_BRANCH}`
  ])
    expect(decisionOf(main, cmd), cmd).not.toBeNull()
})

test("gh pr edit --base は、Workflow モードの run ではどこから呼んでも親ブランチだけを受ける", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    "gh pr edit 12 --base main",
    `gh pr edit ${SUB_BRANCH} --base main`,
    `cd ${wt} && gh pr -R o/r edit 12 --base main`
  ])
    expect(decisionOf(main, cmd), cmd).not.toBeNull()
  expect(decisionOf(main, `gh pr edit 12 --base ${PARENT_BRANCH}`)).toBeNull()
})

test("gh のオプションを前に置いたサブ PR の作成も、サブの state で判定する", () => {
  const { main, wt } = subAtPr()
  expect(
    decisionOf(
      main,
      `cd ${wt} && gh -R o/r ${PR_CREATE.replace(/^gh /, "")} --base ${PARENT_BRANCH}`
    )
  ).toBeNull()
})

test("行き先を求められない cd の後の push は、拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && cd - && git push origin ${PARENT_BRANCH}`,
    `cd "$WT" && git push origin ${SUB_BRANCH}`,
    `cd && git push origin ${PARENT_BRANCH}`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

test("リダイレクトを続けた後ろの引数と、行の継続で分けたリダイレクトの後ろの引数を検査する", () => {
  const sub = subAtPr()
  const parent = setupWorkflowRun()
  for (const tail of [
    "2>&1 >/dev/null other-branch",
    "2>&1 >/dev/null --delete",
    "2>&1 2>/dev/null main",
    "2>&1 >/dev/null --repo=https://example.invalid/x.git",
    ">|/tmp/o 2>/dev/null codiel/other",
    "&>/tmp/o </dev/null codiel/other",
    "2>&\\\n1 codiel/other",
    "'2'>/dev/null"
  ]) {
    expect(
      decisionOf(
        sub.main,
        `cd ${sub.wt} && git push origin ${SUB_BRANCH} ${tail}`
      ),
      tail
    ).not.toBeNull()
    expect(
      decisionOf(parent.main, `git push origin ${PARENT_BRANCH} ${tail}`),
      tail
    ).not.toBeNull()
  }
  for (const cmd of [
    "gh pr edit 5 2>&1 >/dev/null --base main",
    "gh pr edit 5 2>&\\\n1 --base main",
    `cd ${sub.wt} && ${PR_CREATE} --base ${PARENT_BRANCH} 2>&1 >/dev/null --base main`
  ])
    expect(decisionOf(sub.main, cmd), cmd).not.toBeNull()
})

test("同じコマンドのほかの場所のクォートと、タイトルの中の記号では、契約どおりの操作を止めない", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && git push -u origin ${SUB_BRANCH} 2>&1 | grep -v "remote:"`,
    `cd "${wt}" && git push -u origin ${SUB_BRANCH} >/dev/null 2>&1 && echo done`,
    `cd ${wt} && ${PR_CREATE.replace("gh pr create", 'gh pr create --title "修正: a>&b x=y"')} --base ${PARENT_BRANCH}`
  ])
    expect(decisionOf(main, cmd), cmd).toBeNull()
})

test("展開とサブシェルを使った push と PR の操作は、拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `( cd ${wt} && git push origin ${SUB_BRANCH} )`,
    `cd ${wt} && git push origin $BRANCH`,
    `cd ${wt} && git push origin ${SUB_BRANCH} && gh pr create --title "$(date)" --base ${PARENT_BRANCH}`,
    `{ cd ${wt}; git push origin ${SUB_BRANCH}; }`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

test("変数を設定するコマンドと並べた push と、gh pr new を拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `export "GIT_DIR=/tmp/x"; git push origin ${PARENT_BRANCH}`,
    `read -r GIT_DIR <<< /tmp/x; export GIT_DIR; git push origin ${PARENT_BRANCH}`,
    `printf -v GIT_DIR /tmp/x; git push origin ${PARENT_BRANCH}`,
    `cd ${wt} && gh pr new --title t --base main`
  ])
    expect(decisionOf(main, cmd), cmd).not.toBeNull()
})

test("行の先頭の cd <絶対パス> && のほかの cd を含む push は、拒否する", () => {
  const { main, wt } = subAtPr()
  expect(
    decisionOf(main, `cd - ; cd ${wt} && git push origin ${SUB_BRANCH}`)
  ).toBe("deny")
})

test("bash と区切りの読み方が食い違う制御文字を含む push と PR の操作は、拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && git push origin ${SUB_BRANCH} >o\r# --delete ${PARENT_BRANCH}`,
    `cd ${wt} && ${PR_CREATE} --base ${PARENT_BRANCH}\r# --base main`,
    `gh pr edit 12 --title x\r# --base main`,
    `cd ${wt} && git push -u 2147483648>/dev/null origin ${SUB_BRANCH}`,
    `cd ${wt} && git push "orig\\in" ${SUB_BRANCH}`
  ])
    expect(decisionOf(main, cmd), JSON.stringify(cmd)).toBe("deny")
})

test("push の横に、決まった形でないコマンドを並べた行は、拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && git push -u origin ${SUB_BRANCH}; bash -c 'git push origin --delete ${PARENT_BRANCH}'`,
    `cd ${wt} && git push -u origin ${SUB_BRANCH} && trap 'git push origin --delete ${PARENT_BRANCH}' EXIT`,
    `cd ${wt} && git remote set-url origin https://example.invalid/x.git && git push -u origin ${SUB_BRANCH}`,
    `cd ${wt} && git add -A && git commit -m x && git push -u origin ${SUB_BRANCH}`,
    `cd ${wt} ; git push -u origin ${SUB_BRANCH}`,
    `cd ${wt} | git push -u origin ${SUB_BRANCH}`,
    `git push -u origin ${PARENT_BRANCH} | sh`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

test("git と push の間のリダイレクトでは、push の検査を外せない", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && git 2>&1 push origin --delete ${PARENT_BRANCH}`,
    `cd ${wt} && git -C ${wt} >/dev/null push origin ${SUB_BRANCH}:main`,
    `git 2>/dev/null push origin HEAD:refs/heads/main`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
  expect(
    decisionOf(main, `cd ${wt} && git 2>&1 push -u origin ${SUB_BRANCH}`)
  ).toBeNull()
})

test("workflow フェーズの間も、既存の字句解析が見つけた gh の投稿にマーカーの検査を当てる", () => {
  const { main, wt } = subAtPr()
  expect(
    decisionOf(main, `cd ${wt} && bash -c 'gh pr comment 1 --body nomarker'`)
  ).toBe("deny")
})

test("値を取るフラグの値が - で始まる PR の操作と、gh pr new を拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `cd ${wt} && gh pr create --body "本文 ${MARKER}" --label codiel --title --base ${PARENT_BRANCH}`,
    `cd ${wt} && gh pr new --title t --base main`,
    `gh -R o/r pr new --title t`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
  // 読めない行の gh pr new は、gh pr create と同じに止める
  expect(decisionOf(main, "gh pr new --title t --body x; echo $PWD")).toBe(
    "deny"
  )
  // new という語を持つだけの gh のコマンドは止めない
  expect(decisionOf(main, "gh issue list --search new")).toBeNull()
  expect(decisionOf(main, "gh pr list --label new | jq .")).toBeNull()
})

test("親が workflow フェーズでない間は、Workflow モードの run でも既存の規則だけで判定する", () => {
  const { main } = setupWorkflowRun()
  patchState(main, (s) => {
    for (const ph of Object.keys(s.phases))
      if (ph !== "fix-loop" && ph !== "triage" && ph !== "finalize")
        s.phases[ph].status = "passed"
    s.phase = "pr"
  })
  // 展開を含む push も、標準の run と同じく通る
  expect(
    decisionOf(main, 'git push -u origin "$(git branch --show-current)"')
  ).toBeNull()
})

test("cd の並びの後ろは && とパイプだけを受け、cd の行き先は実在するディレクトリに限る", () => {
  const { main, wt } = subAtPr()
  const create = `${PR_CREATE} --base ${PARENT_BRANCH}`
  for (const cmd of [
    // 失敗する cd の後ろの `;`・`||`・改行のコマンドは、前の場所で動く
    `cd ${main} && cd ${wt}/nope && echo; ${create}`,
    `cd ${main} && cd ${wt} && echo x || ${create}`,
    `cd ${main} && cd ${wt} && echo x\n${create}`,
    `cd ${wt} && git push -u origin ${SUB_BRANCH}; echo done`,
    `cd ${wt}/nope && git push -u origin ${SUB_BRANCH}`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

test("gh の操作の語の前にオプションを書いた行と、gh を行の先頭に置かない PR の操作を通さない", () => {
  const { main } = subAtPr()
  for (const cmd of [
    `gh pr -t view create --title x --body "本文 ${MARKER}" --label codiel`,
    `gh pr -t edit create --title x --body "本文 ${MARKER}" --label codiel`,
    "gh pr -t view edit 12 --base trunk",
    "gh -t pr issue create --title x"
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
  // 別名の new は create と同じに読むので、前置きを付けても止める
  for (const cmd of [
    "time gh pr new --title t --body x --base main",
    "command gh pr new --title t --base main"
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
  // -R と --repo は、操作の語の前に書ける
  expect(decisionOf(main, "gh -R o/r pr view 12")).toBeNull()
  expect(decisionOf(main, "gh --repo=o/r pr edit 12 --add-label x")).toBeNull()
  expect(decisionOf(main, "gh issue edit 3 --add-label x; ls")).toBeNull()
})

test("git の読み方を変えるオプションと、git という名前の別のプログラムでは push を通さない", () => {
  const { main } = subAtPr()
  for (const cmd of [
    `git --namespace ns push origin ${PARENT_BRANCH}`,
    `git --config-env core.abc=HOME push origin ${PARENT_BRANCH}`,
    `git -c alias.p=push p origin ${PARENT_BRANCH}`,
    `./git push origin ${PARENT_BRANCH}`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("ask")
  for (const cmd of [
    `echo x >> .git/config && git push origin ${PARENT_BRANCH}`,
    `git push origin ${PARENT_BRANCH} > push.log`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

// 標準の run と同じ書き方を、Workflow モードでも通さない(#327)
test("リダイレクトを挟んだ push と gh の PR の作成を通さない", () => {
  const { main } = subAtPr()
  for (const cmd of [
    `git push origin ${PARENT_BRANCH} 2>&1 --force`,
    `git push origin ${PARENT_BRANCH} 2>&1 main`,
    `git push origin ${PARENT_BRANCH} >|log main`,
    "git 2>/dev/null push origin +HEAD:refs/heads/main",
    "gh pr 2>/dev/null create --title t --base main"
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
  // 許すブランチへの push は、リダイレクトを挟んでも通す
  expect(
    decisionOf(main, `git 2>/dev/null push origin ${PARENT_BRANCH}`)
  ).toBeNull()
})

test("値を取るフラグ --recover・--attach の後ろの --base= を、base の指定と読まない", () => {
  const { main, wt } = subAtPr()
  for (const flag of ["--recover", "--attach"])
    expect(
      decisionOf(
        main,
        `cd ${wt} && ${PR_CREATE} ${flag} --base=${PARENT_BRANCH}`
      ),
      flag
    ).toBe("deny")
})

test("ヒアドキュメントの本文に git と push を書いたコミットは止めない", () => {
  const { main } = subAtPr()
  expect(
    decisionOf(
      main,
      "git commit -F - <<'EOF'\nfix: hook が git の push を読む\ngh pr edit の説明\nEOF"
    )
  ).toBeNull()
})

test("cd と git -C の値に . か .. の区切りがある行は、拒否する", () => {
  const { main, wt } = subAtPr()
  fs.symlinkSync(path.join(main, "docs"), path.join(wt, "lnk"))
  for (const cmd of [
    `cd ${wt}/lnk/.. && git push origin ${SUB_BRANCH}`,
    `git -C ${wt}/lnk/.. push origin ${SUB_BRANCH}`,
    `cd ${wt}/lnk/.. && ${PR_CREATE} --base ${PARENT_BRANCH}`,
    `cd ${wt}/./ && git push origin ${SUB_BRANCH}`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

test("fd の番号の形の行き先は、>& の後ろだけで受ける", () => {
  const { main } = subAtPr()
  for (const tail of [">1", ">-", "&>1", ">>12", "<1"])
    expect(
      decisionOf(main, `git push origin ${PARENT_BRANCH} ${tail}`),
      tail
    ).toBe("deny")
  expect(
    decisionOf(main, `git push origin ${PARENT_BRANCH} >/dev/null 2>&1`)
  ).toBeNull()
})

test("push も PR の操作も含まない git と gh のコマンドは、workflow フェーズの間も止めない", () => {
  const { main } = subAtPr()
  for (const cmd of [
    "git switch -c feature/x",
    "git log -c -1",
    "git stash push -m wip",
    "git --no-pager log -3",
    'git commit -m "gh pr create の検査を足す"'
  ])
    expect(decisionOf(main, cmd), cmd).toBeNull()
})

test("1 語の中に push か PR の操作を書いたコマンド(bash -c など)は、push なら人に確かめ、gh の起動なら止める", () => {
  const { main } = subAtPr()
  expect(
    decisionOf(main, `bash -c 'git push origin --delete ${PARENT_BRANCH}'`)
  ).toBe("ask")
  for (const cmd of [
    "bash -c 'gh pr new --title t --base main'",
    "env -S 'gh pr new --title t'"
  ])
    expect(decisionOf(main, cmd), cmd).toBe("deny")
})

test("パスとファイルの名前に git と push の語が並ぶだけの行は止めない", () => {
  const { main, wt } = subAtPr()
  // worktree のパスに、git … push の並びを作る
  const alias = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "gw-alias-")),
    "git",
    "web-push"
  )
  fs.mkdirSync(path.dirname(alias), { recursive: true })
  fs.symlinkSync(wt, alias)
  for (const cmd of [
    `cd "${alias}" && node /plugin/scripts/codiel-state.mjs get --slug demo --sub sub-a`,
    `cd "${alias}" && pnpm test 2>&1 | tail -20`,
    `cd "${alias}" && git add -- src/a.ts`,
    `cd "${wt}" && pnpm vitest run src/git/push.test.ts`,
    `cd "${wt}" && timeout 600 pnpm vitest run src/git/push.test.ts`,
    `cd "${wt}" && env CI=1 pnpm vitest run tests/git-push/a.test.ts`,
    `cd "${wt}" && node /plugin/scripts/codiel-state.mjs step-add --slug demo --sub sub-a --id step-1 --files src/git/push.ts`,
    // スキルはランチャーの名前で呼ぶ(bin/codiel-run)
    `cd "${wt}" && codiel-run codiel-state.mjs step-add --slug demo --sub sub-a --id step-1 --files src/git/push.ts`
  ])
    expect(decisionOf(main, cmd), cmd).toBeNull()
  // 1 語の中にコマンドを書く形は、今までどおり人に確かめる
  expect(
    decisionOf(main, `cd "${wt}" && bash -c 'git push origin other'`)
  ).toBe("ask")
  expect(decisionOf(main, "xargs -I{} sh -c 'gh pr new --title t'")).toBe(
    "deny"
  )
})

test("コマンドの名前によらず、1 語の中に書いた push と PR の操作は人に確かめる", () => {
  const { main, wt } = subAtPr()
  // シェルが空白に展開する変数。語を空白なしでつなぐ書き方に使う
  const IFS = "$" + "{IFS}"
  for (const tail of [
    `node -e 'require("child_process").execSync("git push origin main")'`,
    `python3 -c 'import os;os.system("git push origin codiel/demo")'`,
    `perl -e 'system("git push origin codiel/demo")'`,
    `ruby -e 'system(%q(git push origin codiel/demo))'`,
    `awk 'BEGIN{system("git push origin codiel/demo")}' /dev/null`,
    `node -e 'require("child_process").execSync("gh pr create --base main --title t")'`,
    `X=1 bash -c 'git${IFS}push origin codiel/demo:main'`,
    `nice bash -c 'git${IFS}push origin codiel/demo:main'`,
    `ssh localhost 'git${IFS}push origin main'`,
    `stdbuf -oL bash -c 'gh${IFS}pr${IFS}create --base main'`
  ])
    expect(decisionOf(main, `cd "${wt}" && ${tail}`), tail).toBe("ask")
  // gh の起動は、別名の new も create と同じに止める
  expect(decisionOf(main, "flock /tmp/l sh -c 'gh pr new --title t'")).toBe(
    "deny"
  )
})

// phase-workflow.md の「ブランチの作り直し」の手順8・「マージ」の手順7・「サブを外す」の手順3と4の
// コマンドを、そのまま流す(#435 のレビュー。ref の削除を push とみなして止めた退行の再発を防ぐ)
const WORKFLOW_REFERENCE_COMMANDS = [
  `gh api repos/o/r/git/refs/heads/${SUB_BRANCH} -X DELETE`,
  `gh api repos/o/r/git/refs/heads/${SUB_BRANCH}-r1 -X DELETE`,
  "gh pr close 5",
  `git branch -D ${SUB_BRANCH}`
]

test("workflow フェーズでは、phase-workflow.md のサブの片付けのコマンドを通す", () => {
  const { main } = setupWorkflowRun()
  for (const cmd of WORKFLOW_REFERENCE_COMMANDS)
    expect(decisionOf(main, cmd), cmd).toBeNull()
})

test("親が adjust に割り込んだ間も、phase-workflow.md のサブの片付けのコマンドを通す", () => {
  const { main } = setupWorkflowRun()
  patchState(main, (s) => {
    s.adjust = {
      from: "workflow",
      fromRunStatus: "active",
      fromPhaseStatus: "in_progress",
      startHead: "0000000000000000000000000000000000000000"
    } as never
  })
  for (const cmd of WORKFLOW_REFERENCE_COMMANDS)
    expect(decisionOf(main, cmd), cmd).toBeNull()
})

test("push と PR の操作に見える文字を引数に含むだけの行は、拒否せずに人に確かめる", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    "grep -rn 'gh pr create' README.md",
    `cd "${wt}" && rg -n "git push" src | head`,
    `cd "${wt}" && pnpm vitest run -t "git push を拒否" 2>&1 | tail -20`,
    "printf '%s\\n' 'git push の説明' > note.md",
    `git -C .codiel/worktrees/demo/web-push commit -m "$(cat <<'EOF'\n要約\nEOF\n)"`
  ])
    expect(decisionOf(main, cmd), cmd).toBe("ask")
})

test("変数・ヒアドキュメント・ほかのコマンドと組んだ push と PR の操作は、受ける形を示して拒否する", () => {
  const { main, wt } = subAtPr()
  for (const cmd of [
    `W=${wt}; cd $W && git add a && git commit -q -F - <<'EOF'\n要約\nEOF\ngit push -u origin ${SUB_BRANCH} 2>&1 | tail -2`,
    `W=${wt}; cd $W && gh pr create --base ${PARENT_BRANCH} --label codiel --title t --body-file - <<'EOF'\n${MARKER}\nEOF`,
    `cd ${wt} && sed 's/a/b/' a > b && gh pr edit 77 --body-file b`,
    `git push -u origin ${SUB_BRANCH} > push.log 2>&1`
  ]) {
    const out = hook(main, cmd)
    expect(out?.permissionDecision, cmd).toBe("deny")
    expect(out?.permissionDecisionReason).toMatch(/受けるのは/)
  }
})
