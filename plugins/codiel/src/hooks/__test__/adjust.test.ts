import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { runTs } from "../../testing/run-ts.js"
import { ghPostPhaseProblem } from "../lib.js"
import { hook, MARKER } from "./helpers/guard-bash-fixtures.js"
import {
  cli,
  git,
  SLUG,
  setupRunAtPr,
  setupRunAtTriage
} from "./helpers/run-setup.js"

const MCP_HOOK = fileURLToPath(
  new URL("../guard-github-mcp.ts", import.meta.url)
)

// triage を終えて adjust に入った run(ステージとしての adjust)
function setupRunInAdjust(): string {
  const root = setupRunAtTriage()
  cli(root, ["complete-phase", "triage", "--slug", SLUG])
  cli(root, ["adjust-start", "--slug", SLUG])
  return root
}

// pr フェーズの途中で adjust に割り込んだ run(test-loop は passed)
function setupRunInterrupted(): string {
  const root = setupRunAtPr()
  cli(root, ["adjust-start", "--slug", SLUG])
  return root
}

const PUSH = "git push origin codiel/demo"
const PR_CREATE = `gh pr create --label codiel --title t --body "x ${MARKER}"`
const ISSUE_CREATE = `gh issue create -t x --body "x ${MARKER}"`

for (const [name, setup] of [
  ["ステージとしての adjust", setupRunInAdjust],
  ["pr フェーズへの割り込み", setupRunInterrupted]
] as const) {
  test(`${name}の間は、push と PR の作成を adjust を理由に拒み、Issue の作成を許す`, () => {
    const root = setup()
    const push = hook(root, PUSH)
    expect(push?.permissionDecision).toBe("deny")
    expect(push?.permissionDecisionReason).toContain("adjust")
    const pr = hook(root, PR_CREATE)
    expect(pr?.permissionDecision).toBe("deny")
    expect(pr?.permissionDecisionReason).toContain("adjust")
    expect(hook(root, ISSUE_CREATE)).toBe(null)
    // 起票の本文には、今と同じくマーカーを求める
    expect(
      hook(root, "gh issue create -t x --body nomarker")?.permissionDecision
    ).toBe("deny")
  })
}

test("adjust を終えると、割り込みで拒んだ push は pr フェーズの規則に戻る", () => {
  const root = setupRunAtPr()
  git(root, "switch", "-q", "-c", "codiel/demo")
  cli(root, ["adjust-start", "--slug", SLUG])
  expect(hook(root, PUSH)?.permissionDecision).toBe("deny")
  cli(root, ["adjust-end", "--slug", SLUG, "--to", "continue"])
  expect(hook(root, PUSH)).toBe(null)
})

function mcp(root: string, tool: string, input: Record<string, unknown>) {
  const out = runTs(MCP_HOOK, [], {
    input: JSON.stringify({
      cwd: root,
      tool_name: `mcp__github__${tool}`,
      tool_input: input
    })
  })
  return out === ""
    ? null
    : (
        JSON.parse(out) as {
          hookSpecificOutput: { permissionDecision: string }
        }
      ).hookSpecificOutput
}

test("adjust の間は、GitHub MCP の Issue の作成を許し、PR の作成を拒む", () => {
  const root = setupRunInAdjust()
  const body = `内容\n\n${MARKER}`
  expect(mcp(root, "create_issue", { title: "t", body })).toBe(null)
  expect(mcp(root, "issue_write", { method: "create", title: "t", body })).toBe(
    null
  )
  expect(
    mcp(root, "create_pull_request", { title: "t", body })?.permissionDecision
  ).toBe("deny")
})

test("ghPostPhaseProblem は adjust があるとき Issue の作成を許し、PR の作成を拒む", () => {
  const phases = { "test-loop": { status: "passed" } } as never
  const base = { phase: "pr", phases }
  expect(ghPostPhaseProblem("issue", base)).not.toBeNull()
  expect(ghPostPhaseProblem("pr", base)).toBeNull()
  const adjust = { ...base, adjust: {} as never }
  expect(ghPostPhaseProblem("issue", adjust)).toBeNull()
  expect(ghPostPhaseProblem("pr", adjust)).toContain("adjust")
})

test("adjust の途中で止めた run がある間は、push と PR の作成を拒み、reopen --to adjust を案内する", () => {
  const root = setupRunAtTriage()
  cli(root, ["complete-phase", "triage", "--slug", SLUG])
  fs.writeFileSync(path.join(root, ".gitignore"), ".raguel/\n.codiel/\n")
  git(root, "add", ".gitignore")
  git(root, "commit", "-q", "-m", "ignore")
  git(root, "switch", "-q", "-c", "codiel/demo")
  cli(root, ["adjust-start", "--slug", SLUG])
  cli(root, ["stop", "--slug", SLUG, "--reason", "user"])
  for (const command of [PUSH, PR_CREATE]) {
    const r = hook(root, command)
    expect(r?.permissionDecision, command).toBe("deny")
    expect(r?.permissionDecisionReason).toContain("reopen")
    expect(r?.permissionDecisionReason).toContain("--to adjust")
  }
  expect(
    mcp(root, "create_pull_request", { title: "t", body: MARKER })
      ?.permissionDecision
  ).toBe("deny")
  // adjust に戻れば、止めた run の拒否は外れる(adjust の間の拒否に変わる)
  cli(root, ["reopen", "--slug", SLUG, "--to", "adjust"])
  expect(hook(root, PUSH)?.permissionDecisionReason).not.toContain("止めた")
})

// adjust の途中で止めた run(ブランチ codiel/demo)があり、別のブランチ other にいる
function setupStoppedFromOtherBranch(): string {
  const root = setupRunAtTriage()
  cli(root, ["complete-phase", "triage", "--slug", SLUG])
  git(root, "switch", "-q", "-c", "codiel/demo")
  cli(root, ["adjust-start", "--slug", SLUG])
  cli(root, ["stop", "--slug", SLUG, "--reason", "user"])
  git(root, "switch", "-q", "-c", "other")
  return root
}

test("別のブランチからでも、止めた run のブランチへの push と --head 指定の PR の作成は拒む", () => {
  const root = setupStoppedFromOtherBranch()
  for (const command of [
    "git push origin codiel/demo",
    "git push origin HEAD:codiel/demo",
    "git push origin HEAD:refs/heads/codiel/demo",
    "git push origin codiel/demo:other",
    `git push -u origin ${"+"}codiel/demo`,
    "git push --all",
    "git push origin 'refs/heads/*:refs/heads/*'",
    `gh pr create --label codiel --head codiel/demo --title t --body "x ${MARKER}"`,
    `gh pr create --label codiel -H owner:codiel/demo --title t --body "x ${MARKER}"`
  ])
    expect(hook(root, command)?.permissionDecision, command).toBe("deny")
  expect(
    mcp(root, "create_pull_request", { head: "codiel/demo", title: "t" })
      ?.permissionDecision
  ).toBe("deny")
})

test("止めた run と関係の無いブランチへの push と PR の作成は拒まない", () => {
  const root = setupStoppedFromOtherBranch()
  expect(hook(root, "git push origin other")).toBe(null)
  expect(hook(root, "git push origin HEAD:other")).toBe(null)
  expect(
    mcp(root, "create_pull_request", { head: "other", title: "t" })
      ?.permissionDecision
  ).not.toBe("deny")
})

test("git -C で別の作業ツリーの今のブランチを送る push と、gh pr new も拒む", () => {
  const root = setupStoppedFromOtherBranch()
  // root は other にいるので、cwd と -C の指す先で今のブランチが違う作業ツリーを用意する
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "wt-"))
  git(root, "worktree", "add", "-q", other, "codiel/demo")
  const viaC = hook(root, `git -C ${other} push origin`)
  expect(viaC?.permissionDecision).toBe("deny")
  expect(
    hook(root, `git -C ${other} push origin HEAD`)?.permissionDecision
  ).toBe("deny")
  expect(
    hook(
      root,
      `gh pr new --label codiel --head codiel/demo --title t --body "x ${MARKER}"`
    )?.permissionDecision
  ).toBe("deny")
  expect(hook(root, "git push origin")).toBe(null)
})

test("--head の短いフラグの結合と = の形も読み、値を読めない --head と --repo 付きの push は拒む", () => {
  const root = setupStoppedFromOtherBranch()
  const pr = (flags: string) =>
    `gh pr create --label codiel ${flags} --title t --body "x ${MARKER}"`
  for (const flags of [
    "-dH codiel/demo",
    "-Hcodiel/demo",
    "--head=codiel/demo",
    "-H=codiel/demo",
    "-H",
    "--head="
  ])
    expect(hook(root, pr(flags))?.permissionDecision, flags).toBe("deny")
  for (const flags of ["-dH other", "-Hother", "--head=other"])
    expect(hook(root, pr(flags)), flags).toBe(null)
  for (const command of [
    "git push --repo=origin codiel/demo",
    "git push --repo origin codiel/demo",
    "git push -uo opt origin codiel/demo",
    "git push --push-option=x origin codiel/demo"
  ])
    expect(hook(root, command)?.permissionDecision, command).toBe("deny")
})

test("解析できない宛先・行頭の cd・GIT_DIR の前置きの push は拒み、関係の無い push は通す", () => {
  const root = setupStoppedFromOtherBranch()
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "wt-"))
  git(root, "worktree", "add", "-q", wt, "codiel/demo")
  for (const command of [
    "B=codiel/demo; git push origin $B",
    'git push origin "$(echo codiel/demo)"',
    "git push origin `echo codiel/demo`",
    "git push origin codiel/demo^",
    "git push origin :",
    "git push origin ~/x",
    `cd ${wt} && git push origin`,
    `cd ${wt} && git push origin HEAD`,
    `GIT_DIR=${wt}/.git git push origin`,
    "git push origin CODIEL/DEMO",
    "gh pr create --label codiel --head $B --title t --body x"
  ])
    expect(hook(root, command)?.permissionDecision, command).toBe("deny")
  const msg = hook(
    root,
    "git push origin codiel/demo"
  )?.permissionDecisionReason
  expect(msg).toContain("reopen --slug <slug> --to adjust")
  expect(msg).toContain("--to <フェーズ>")
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), "free-"))
  expect(hook(root, "git push origin other")).toBe(null)
  expect(hook(root, `cd ${bare} && echo ok`)).toBe(null)
})
