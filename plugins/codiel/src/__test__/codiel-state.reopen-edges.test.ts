import fs from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import type { RunState } from "../codiel-state.js"
import {
  casesProjectDir,
  commitFiles,
  git,
  init,
  latestState,
  passThrough,
  recordEvaluation,
  run,
  statePath,
  tmpProject,
  UNTIL_PR
} from "./helpers/codiel-state-fixtures.js"

// .raguel と .codiel を git に無視させ、作業ツリーを片付いた状態にしたプロジェクト
function cleanProject(): string {
  const root = tmpProject()
  fs.writeFileSync(path.join(root, ".gitignore"), ".raguel/\n.codiel/\n")
  git(root, "add", ".gitignore")
  git(root, "commit", "-q", "-m", "ignore")
  return root
}

// run ブランチの上で始めた run
function branchRun(extra: Record<string, string | null> = {}): string {
  const root = cleanProject()
  expect(init(root, "demo", extra).code).toBe(0)
  git(root, "switch", "-q", "-c", "codiel/demo")
  return root
}

// implement を始めたところで止めた run
function stoppedInImplement(reason = "user"): string {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
  expect(run(root, ["stop", "--slug", "demo", "--reason", reason]).code).toBe(0)
  return root
}

// pr を始めたところで止めた run。pr の前のゲートを通した後に、製品のファイルのコミットが 1 件ある
function stoppedInPr(): string {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR)
  expect(run(root, ["start-phase", "pr", "--slug", "demo"]).code).toBe(0)
  commitFiles(root, ["src/late.ts"], "late")
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  return root
}

const reopen = (root: string, ...args: string[]) =>
  run(root, ["reopen", "--slug", "demo", ...args])

const stop = (root: string) =>
  run(root, ["stop", "--slug", "demo", "--reason", "user"])

function editState(root: string, edit: (st: RunState) => void): void {
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  edit(st)
  fs.writeFileSync(p, JSON.stringify(st))
}

function subStatePath(root: string, sub: string): string {
  return path.join(root, ".codiel/runs/demo/subs", sub, "state.json")
}

function editSub(
  root: string,
  sub: string,
  edit: (st: RunState) => void
): void {
  const p = subStatePath(root, sub)
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  edit(st)
  fs.writeFileSync(p, JSON.stringify(st))
}

const subEntry = (root: string, sub: string) =>
  latestState(root, "demo").subs?.find((e: { slug: string }) => e.slug === sub)

// discuss まで通した Workflow モードの親 run に、サブを 2 件(b は a に依存)登録する
function workflowRun(): string {
  const root = branchRun({ mode: "workflow" })
  passThrough(root, "demo", ["intent", "discuss"])
  expect(addSub(root, "sub-a").code).toBe(0)
  expect(addSub(root, "sub-b", "sub-a").code).toBe(0)
  return root
}

function addSub(root: string, sub: string, depends?: string) {
  return run(root, [
    "sub-add",
    "--slug",
    "demo",
    "--sub",
    sub,
    "--intent",
    `docs/intents/2026-09-27-${sub}.md`,
    "--scale",
    "standard",
    ...(depends ? ["--depends", depends] : [])
  ])
}

const drop = (root: string, sub: string, ...extra: string[]) =>
  run(root, ["sub-drop", "--slug", "demo", "--sub", sub, ...extra])

// サブの design が、STOP の確認で人の裁定を待っている state にする
function awaitStop(root: string, sub: string, evaluationId: string): void {
  editSub(root, sub, (st) => {
    Object.assign(st.phases.design, {
      status: "awaiting_human",
      verdict: "STOP",
      evaluationId
    })
  })
}

// workflow を始めた後に、サブのマージの代わりに製品のファイルをコミットして止めた run
function stoppedWorkflow(): string {
  const root = workflowRun()
  expect(run(root, ["start-phase", "workflow", "--slug", "demo"]).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "product")
  expect(stop(root).code).toBe(0)
  return root
}

const startWorkflow = (root: string) =>
  run(root, ["start-phase", "workflow", "--slug", "demo"])

test("Workflow モードの reopen は、既定の戻り先(workflow)と --to discuss の後に start-phase workflow を通す", () => {
  const byDefault = stoppedWorkflow()
  const r = reopen(byDefault)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phase).toBe("workflow")
  expect(startWorkflow(byDefault).code).toBe(0)

  const toDiscuss = stoppedWorkflow()
  const d = reopen(toDiscuss, "--to", "discuss")
  expect(d.code, d.err).toBe(0)
  expect(d.out.state.phase).toBe("discuss")
  for (const args of [
    ["start-phase", "discuss", "--slug", "demo"],
    ["complete-phase", "discuss", "--slug", "demo"]
  ])
    expect(run(toDiscuss, args).code).toBe(0)
  const s = startWorkflow(toDiscuss)
  expect(s.code, s.err).toBe(0)
})

test("reopen の後に discuss の文書と intent 文書のほかのファイルをコミットすると、start-phase workflow が失敗する", () => {
  const root = stoppedWorkflow()
  expect(reopen(root).code).toBe(0)
  commitFiles(root, ["src/b.ts"], "after reopen")
  const s = startWorkflow(root)
  expect(s.code).toBe(1)
  expect(s.err).toContain("src/b.ts")
  // 戻す前のコミット(src/a.ts)は、戻した時点の HEAD で数えない
  expect(s.err).not.toContain("src/a.ts")
})

test("workflow が in_progress の間に全サブを外すと、pass-gate workflow が失敗する", () => {
  const root = workflowRun()
  expect(startWorkflow(root).code).toBe(0)
  expect(drop(root, "sub-b").code).toBe(0)
  expect(drop(root, "sub-a").code).toBe(0)
  const r = run(root, [
    "pass-gate",
    "workflow",
    "--slug",
    "demo",
    "--evaluation-id",
    "ev",
    "--verdict",
    "PROCEED"
  ])
  expect(r.code).toBe(1)
  expect(r.err).toContain(
    "マージした(外していない)サブ intent が 1 件もありません"
  )
})

test("戻すフェーズの裁定の無い ASK は、後に PROCEED を足しても承認を求め、承認した ASK は次から求めない", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
  recordEvaluation(root, "demo", "implement", "ASK", "ev-ask")
  recordEvaluation(root, "demo", "implement", "PROCEED", "ev-ok")
  expect(stop(root).code).toBe(0)
  const denied = reopen(root)
  expect(denied.code).toBe(1)
  expect(denied.err).toContain("--human-approved")
  expect(denied.err).toContain("ev-ask")
  const r = reopen(root, "--human-approved")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.approvedStops).toStrictEqual(["ev-ask"])
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
  expect(stop(root).code).toBe(0)
  const again = reopen(root)
  expect(again.code, again.err).toBe(0)
})

test("reopen --to intent --mode standard は人の答えを待つサブに承認を求め、承認すると未マージのサブだけを外す", () => {
  const root = workflowRun()
  editState(root, (st) => {
    const a = st.subs?.find((e) => e.slug === "sub-a")
    if (a) a.merged = true
  })
  editSub(root, "sub-b", (st) => {
    Object.assign(st.phases.design, {
      status: "awaiting_human",
      verdict: "ASK"
    })
  })
  expect(stop(root).code).toBe(0)
  const denied = reopen(root, "--to", "intent", "--mode", "standard")
  expect(denied.code).toBe(1)
  expect(denied.err).toContain("--human-approved")
  expect(latestState(root, "demo").status).toBe("stopped")
  expect(subEntry(root, "sub-b").dropped).toBeUndefined()
  const r = reopen(
    root,
    "--to",
    "intent",
    "--mode",
    "standard",
    "--human-approved"
  )
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.mode).toBe("standard")
  expect(subEntry(root, "sub-b").dropped).toBe(true)
  expect(subEntry(root, "sub-a").dropped).toBeUndefined()
  const dir = path.join(root, ".codiel/runs/demo/subs")
  expect(fs.existsSync(path.join(dir, "sub-b/archive/dropped.json"))).toBe(true)
  expect(fs.existsSync(path.join(dir, "sub-b/state.json"))).toBe(false)
  expect(fs.existsSync(path.join(dir, "sub-a/state.json"))).toBe(true)
})

test("Raguel の索引にだけある裁定の無い ASK を持つサブの sub-drop は、承認を求める", () => {
  const root = workflowRun()
  recordEvaluation(root, "demo", "design", "ASK", "ev-sub-ask", {
    runId: "demo.s2"
  })
  const denied = drop(root, "sub-b")
  expect(denied.code).toBe(1)
  expect(denied.err).toContain("--human-approved")
  expect(denied.err).toContain("ev-sub-ask")
  const r = drop(root, "sub-b", "--human-approved")
  expect(r.code, r.err).toBe(0)
  expect(r.out.sub.approvedStops).toStrictEqual(["ev-sub-ask"])
})

test("名前を変えて移動元が消えた作業ツリーでは、reopen が移動元のパスを挙げて失敗する", () => {
  const root = stoppedInImplement()
  commitFiles(root, ["src/a.ts"], "product")
  fs.mkdirSync(path.join(root, ".codiel/reports"), { recursive: true })
  git(root, "mv", "-f", "src/a.ts", ".codiel/reports/a.ts")
  const r = reopen(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("src/a.ts")
  expect(latestState(root, "demo").status).toBe("stopped")
})

test("reopen は waits/ と戻すフェーズの単位の steps/ を rewinds/<m>/ に移し、戻さない記録は残す", () => {
  const root = stoppedInImplement()
  const dir = path.join(root, ".codiel/runs/demo")
  const put = (rel: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), "x\n")
  }
  const files = [
    "waits/w1.md",
    "steps/step-1/report.md",
    "steps/merge-1/report.md",
    "steps/test-code-u1/report.md",
    "steps/test-loop-u1/report.md",
    "steps/intent-sync/report.md",
    "steps/other/report.md"
  ]
  for (const f of files) put(f)
  expect(reopen(root).code).toBe(0)
  const has = (rel: string) => fs.existsSync(path.join(dir, rel))
  for (const f of [
    "waits/w1.md",
    "steps/step-1/report.md",
    "steps/merge-1/report.md",
    "steps/test-loop-u1/report.md",
    "steps/intent-sync/report.md"
  ]) {
    expect(has(`rewinds/1/${f}`), f).toBe(true)
    expect(has(f), f).toBe(false)
  }
  expect(has("steps/test-code-u1/report.md")).toBe(true)
  expect(has("steps/other/report.md")).toBe(true)
  expect(has("rewinds/1/state.json")).toBe(true)
  // 2 回目は rewinds/2/ を作る
  expect(stop(root).code).toBe(0)
  expect(reopen(root).code).toBe(0)
  expect(has("rewinds/2/state.json")).toBe(true)
})

test("reopen は、戻さない steps/intent-sync/report.md と戻さないフェーズの単位の記録を残し、test-code を戻すと test-code-* を移す", () => {
  const root = stoppedInPr()
  const dir = path.join(root, ".codiel/runs/demo")
  for (const f of [
    "steps/intent-sync/report.md",
    "steps/step-1/report.md",
    "steps/test-code-u1/report.md",
    "steps/test-code-review/review.md",
    "steps/test-code-review/report.md",
    "steps/test-loop-u1/report.md"
  ]) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), "x\n")
  }
  expect(reopen(root).code).toBe(0)
  for (const f of [
    "steps/intent-sync/report.md",
    "steps/step-1/report.md",
    "steps/test-code-u1/report.md",
    "steps/test-code-review/review.md",
    "steps/test-code-review/report.md",
    "steps/test-loop-u1/report.md"
  ])
    expect(fs.existsSync(path.join(dir, f)), f).toBe(true)
  expect(fs.existsSync(path.join(dir, "rewinds/1/steps"))).toBe(false)
  expect(run(root, ["start-phase", "pr", "--slug", "demo"]).code).toBe(0)
  expect(stop(root).code).toBe(0)
  expect(reopen(root, "--to", "test-code").code).toBe(0)
  expect(fs.existsSync(path.join(dir, "rewinds/2/steps/test-code-u1"))).toBe(
    true
  )
  expect(fs.existsSync(path.join(dir, "steps/test-code-u1"))).toBe(false)
  // test-code のレビューの記録も移り、戻した後のレビューを回し直させる(Issue #369)
  for (const f of ["review.md", "report.md"])
    expect(
      fs.existsSync(path.join(dir, `rewinds/2/steps/test-code-review/${f}`)),
      f
    ).toBe(true)
  expect(fs.existsSync(path.join(dir, "steps/test-code-review"))).toBe(false)
})

test("reopen は、test-spec を戻すと steps/test-spec-review/ を rewinds/<m>/ へ移し、戻さないときは残す", () => {
  const root = stoppedInPr()
  const dir = path.join(root, ".codiel/runs/demo")
  const files = ["review.md", "report.md"].map(
    (f) => `steps/test-spec-review/${f}`
  )
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), "x\n")
  }
  expect(reopen(root).code).toBe(0)
  for (const f of files) expect(fs.existsSync(path.join(dir, f)), f).toBe(true)
  expect(run(root, ["start-phase", "pr", "--slug", "demo"]).code).toBe(0)
  expect(stop(root).code).toBe(0)
  expect(reopen(root, "--to", "test-spec").code).toBe(0)
  for (const f of files) {
    expect(fs.existsSync(path.join(dir, "rewinds/2", f)), f).toBe(true)
    expect(fs.existsSync(path.join(dir, f)), f).toBe(false)
  }
})

test("戻さないゲートの passedHead が今の HEAD の祖先でないと、reopen が失敗する", () => {
  const root = stoppedInImplement()
  git(root, "commit", "-q", "--allow-empty", "-m", "gate")
  const gate = git(root, "rev-parse", "HEAD")
  editState(root, (st) => {
    st.phases["test-code"].passedHead = gate
  })
  git(root, "reset", "-q", "--hard", "HEAD~1")
  const r = reopen(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("test-code")
  expect(r.err).toContain("祖先ではありません")
  expect(latestState(root, "demo").status).toBe("stopped")
})

test("戻さないフェーズの評価が Raguel の索引に無いと、reopen が失敗して --to intent を案内する", () => {
  const root = stoppedInImplement()
  const index = path.join(casesProjectDir(root), "evaluations.jsonl")
  const rows = fs
    .readFileSync(index, "utf8")
    .split("\n")
    .filter((l) => l !== "" && !l.includes('"evaluationId":"e-design"'))
  fs.writeFileSync(index, `${rows.join("\n")}\n`)
  const r = reopen(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("design")
  expect(r.err).toContain("--to intent")
  expect(reopen(root, "--to", "intent").code).toBe(0)
})

test("戻すフェーズの単位の worktree がディスクに残っていると、reopen が失敗する", () => {
  const root = stoppedInImplement()
  const wt = ".codiel/worktrees/demo/s1"
  editState(root, (st) => {
    st.implement = { steps: { s1: { worktree: wt } as never } }
  })
  fs.mkdirSync(path.join(root, wt), { recursive: true })
  const r = reopen(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain(wt)
  fs.rmSync(path.join(root, wt), { recursive: true })
  expect(reopen(root).code).toBe(0)
})

test("wait-add の待ちを残した run は、reopen が失敗する", () => {
  const root = stoppedInImplement()
  editState(root, (st) => {
    st.waits = [
      {
        id: "w1",
        purpose: "x",
        phase: "implement",
        startedAt: "2026-12-12T00:00:00.000Z"
      }
    ]
  })
  const r = reopen(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("w1")
})

test("intent を通す前に止めた run は、run のブランチでなくても intent 文書だけが未コミットなら --to intent で戻せる", () => {
  const root = cleanProject()
  expect(init(root).code).toBe(0)
  expect(run(root, ["start-phase", "intent", "--slug", "demo"]).code).toBe(0)
  expect(
    run(root, ["stop", "--slug", "demo", "--reason", "commit-failed"]).code
  ).toBe(0)
  expect(git(root, "branch", "--show-current")).not.toBe("codiel/demo")
  const intent = path.join(root, "docs/intents/2026-09-27-demo.md")
  fs.mkdirSync(path.dirname(intent), { recursive: true })
  fs.writeFileSync(intent, "# intent\n")
  fs.writeFileSync(path.join(root, "wip.txt"), "x")
  const dirty = reopen(root, "--to", "intent")
  expect(dirty.code).toBe(1)
  expect(dirty.err).toContain("wip.txt")
  fs.rmSync(path.join(root, "wip.txt"))
  const r = reopen(root, "--to", "intent")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phase).toBe("intent")
})

test("implementedBeforeRewind は、コードのフェーズを始める前の reopen では立たず、一度立てたら残る", () => {
  const design = branchRun()
  passThrough(design, "demo", ["intent", "discuss"])
  expect(run(design, ["start-phase", "design", "--slug", "demo"]).code).toBe(0)
  expect(stop(design).code).toBe(0)
  const d = reopen(design)
  expect(d.code, d.err).toBe(0)
  expect(d.out.state.implementedBeforeRewind).toBeFalsy()

  const root = stoppedInImplement()
  expect(reopen(root).out.state.implementedBeforeRewind).toBe(true)
  expect(stop(root).code).toBe(0)
  const back = reopen(root, "--to", "design")
  expect(back.code, back.err).toBe(0)
  expect(back.out.state.phases.implement.startHead).toBeUndefined()
  expect(back.out.state.implementedBeforeRewind).toBe(true)
})

test("rebaseHead は complete-phase で消えず、pass-gate で消える。reopen --to pr の後に fix-loop を始められる", () => {
  const root = stoppedInPr()
  const r = reopen(root)
  expect(r.code, r.err).toBe(0)
  const head = git(root, "rev-parse", "HEAD")
  expect(r.out.state.rebaseHead).toBe(head)
  expect(r.out.state.phase).toBe("pr")
  const step = (...args: string[]) => run(root, [...args, "--slug", "demo"])
  expect(step("start-phase", "pr").code).toBe(0)
  expect(step("complete-phase", "pr", "--pr-url", "u").code).toBe(0)
  expect(latestState(root, "demo").rebaseHead).toBe(head)
  expect(step("start-phase", "review").code).toBe(0)
  expect(step("complete-phase", "review").code).toBe(0)
  expect(latestState(root, "demo").rebaseHead).toBe(head)
  const fix = step("start-phase", "fix-loop")
  expect(fix.code, fix.err).toBe(0)
  passThrough(root, "demo", ["fix-loop"])
  expect(latestState(root, "demo").rebaseHead).toBeUndefined()
})

test("rebaseHead は skip-phase で消えない", () => {
  const root = stoppedInPr()
  expect(reopen(root).code).toBe(0)
  const head = git(root, "rev-parse", "HEAD")
  const step = (...args: string[]) => run(root, [...args, "--slug", "demo"])
  expect(step("start-phase", "pr").code).toBe(0)
  expect(step("complete-phase", "pr", "--pr-url", "u").code).toBe(0)
  expect(step("start-phase", "review").code).toBe(0)
  expect(step("complete-phase", "review").code).toBe(0)
  const skip = step("skip-phase", "fix-loop", "--reason", "x")
  expect(skip.code, skip.err).toBe(0)
  expect(latestState(root, "demo").rebaseHead).toBe(head)
})

test("別の slug に active の run があると、reopen が失敗する", () => {
  const root = stoppedInImplement()
  expect(
    init(root, "other", { intent: "docs/intents/2026-09-27-other.md" }).code
  ).toBe(0)
  const r = reopen(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("other")
})

test("stopReason が raguel-stop の run は、STOP の記録が無くても --human-approved を求める", () => {
  const root = stoppedInImplement("raguel-stop")
  const denied = reopen(root)
  expect(denied.code).toBe(1)
  expect(denied.err).toContain("--human-approved")
  expect(reopen(root, "--human-approved").code).toBe(0)
})

test("外したサブへの sub-reset は失敗し、外したサブしか無い run の start-phase workflow は失敗する", () => {
  const root = workflowRun()
  expect(drop(root, "sub-b").code).toBe(0)
  const reset = run(root, [
    "sub-reset",
    "--slug",
    "demo",
    "--sub",
    "sub-b",
    "--from",
    "design"
  ])
  expect(reset.code).toBe(1)
  expect(reset.err).toContain("sub-drop で外しています")
  expect(drop(root, "sub-a").code).toBe(0)
  const s = startWorkflow(root)
  expect(s.code).toBe(1)
  expect(s.err).toContain("外していないサブ intent が 1 件も登録されていません")
})

test("sub-drop は、進みの表の approvedStops にある STOP で awaiting_human になったフェーズを数えない", () => {
  const control = workflowRun()
  awaitStop(control, "sub-b", "ev-sub")
  expect(drop(control, "sub-b").code).toBe(1)

  const root = workflowRun()
  awaitStop(root, "sub-b", "ev-sub")
  editState(root, (st) => {
    const b = st.subs?.find((e) => e.slug === "sub-b")
    if (b) b.approvedStops = ["ev-sub"]
  })
  const r = drop(root, "sub-b")
  expect(r.code, r.err).toBe(0)
})

test("sub-reset は、進みの表の approvedStops にある STOP で awaiting_human になったフェーズを数えない", () => {
  const WT = ".codiel/worktrees/demo/sub-b"
  const prepare = () => {
    const root = workflowRun()
    git(root, "worktree", "add", "-q", "-b", "codiel/demo--sub-b", WT)
    const update = run(root, [
      "sub-update",
      "--slug",
      "demo",
      "--sub",
      "sub-b",
      "--worktree",
      WT,
      "--base",
      git(root, "rev-parse", "HEAD")
    ])
    expect(update.code, update.err).toBe(0)
    awaitStop(root, "sub-b", "ev-sub")
    return root
  }
  const reset = (root: string) =>
    run(root, [
      "sub-reset",
      "--slug",
      "demo",
      "--sub",
      "sub-b",
      "--from",
      "design"
    ])
  const control = prepare()
  const denied = reset(control)
  expect(denied.code).toBe(1)
  expect(denied.err).toContain("--human-approved")

  const root = prepare()
  editState(root, (st) => {
    const b = st.subs?.find((e) => e.slug === "sub-b")
    if (b) b.approvedStops = ["ev-sub"]
  })
  const r = reset(root)
  expect(r.code, r.err).toBe(0)
})

test("reopen は、サブの STOP を索引・サブの state・archive・dropped.json のどれからも数え、承認するとサブの approvedStops に足す", () => {
  const root = workflowRun()
  expect(addSub(root, "sub-c").code).toBe(0)
  expect(drop(root, "sub-c").code).toBe(0)
  const subs = path.join(root, ".codiel/runs/demo/subs")
  const stopRow = (id: string, runId: string, phase: string) =>
    recordEvaluation(root, "demo", phase, "STOP", id, { runId })
  const stoppedState = (runId: string, phase: string, id: string): RunState => {
    const st = JSON.parse(
      fs.readFileSync(subStatePath(root, "sub-a"), "utf8")
    ) as RunState
    st.raguelRunId = runId
    Object.assign(st.phases[phase], {
      status: "awaiting_human",
      verdict: "STOP",
      evaluationId: id
    })
    return st
  }
  // sub-a: 索引(元の run ID と .r1)と archive/1.json
  stopRow("ev-a-idx", "demo.s1", "design")
  stopRow("ev-a-r1", "demo.s1.r1", "design")
  stopRow("ev-a-arch", "demo.s9", "design")
  fs.mkdirSync(path.join(subs, "sub-a/archive"), { recursive: true })
  fs.writeFileSync(
    path.join(subs, "sub-a/archive/1.json"),
    JSON.stringify(stoppedState("demo.s9", "design", "ev-a-arch"))
  )
  // sub-b: サブの state の STOP(索引の run ID は別)と、evaluationId を持たない確認の STOP と、索引に無い evaluationId の確認の STOP
  stopRow("ev-b-state", "demo.s8", "dev-plan")
  editSub(root, "sub-b", (st) => {
    st.raguelRunId = "demo.s8"
    Object.assign(st.phases["dev-plan"], {
      status: "awaiting_human",
      verdict: "STOP",
      evaluationId: "ev-b-state"
    })
    Object.assign(st.phases.design, {
      status: "awaiting_human",
      verdict: "STOP",
      evaluationId: null,
      askKind: "confirm"
    })
    Object.assign(st.phases["test-spec"], {
      status: "awaiting_human",
      verdict: "STOP",
      evaluationId: "ev-fake",
      askKind: "confirm"
    })
  })
  // sub-c: 外したサブの archive/dropped.json
  stopRow("ev-c-dropped", "demo.s7", "design")
  fs.writeFileSync(
    path.join(subs, "sub-c/archive/dropped.json"),
    JSON.stringify(stoppedState("demo.s7", "design", "ev-c-dropped"))
  )
  expect(stop(root).code).toBe(0)

  const denied = reopen(root)
  expect(denied.code).toBe(1)
  for (const id of [
    "ev-a-idx",
    "ev-a-r1",
    "ev-a-arch",
    "ev-b-state",
    "ev-c-dropped",
    "ev-fake"
  ])
    expect(denied.err, id).toContain(id)

  const r = reopen(root, "--human-approved")
  expect(r.code, r.err).toBe(0)
  const approved = (sub: string): string[] =>
    [...(subEntry(root, sub).approvedStops ?? [])].sort()
  expect(approved("sub-a")).toStrictEqual(["ev-a-arch", "ev-a-idx", "ev-a-r1"])
  expect(approved("sub-b")).toStrictEqual(["ev-b-state"])
  expect(approved("sub-c")).toStrictEqual(["ev-c-dropped"])

  // 確認の STOP は承認の記録に足さないので、次の reopen でも承認を求める
  expect(stop(root).code).toBe(0)
  const again = reopen(root)
  expect(again.code).toBe(1)
  expect(again.err).toContain("--human-approved")
  expect(again.err).toContain("ev-fake")
  expect(again.err).not.toContain("ev-a-idx")
})

test("1.2 の置き場の run(try-1/state.json、サブを持つ)は、get --sub と subs で読める", () => {
  const root = workflowRun()
  const runs = path.join(root, ".codiel/runs")
  fs.mkdirSync(path.join(runs, "old"))
  fs.renameSync(path.join(runs, "demo"), path.join(runs, "old/try-1"))
  const p = path.join(runs, "old/try-1/state.json")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  fs.writeFileSync(
    p,
    JSON.stringify({ ...st, runId: "old", try: 1, raguelRunId: "old-try-1" })
  )
  const sub = run(root, ["get", "--slug", "old", "--sub", "sub-a"])
  expect(sub.code, sub.err).toBe(0)
  expect(sub.out.state.mode).toBe("sub")
  const list = run(root, ["subs", "--slug", "old"])
  expect(list.code, list.err).toBe(0)
  expect(list.out.subs.map((e: { slug: string }) => e.slug)).toStrictEqual([
    "sub-a",
    "sub-b"
  ])
})

test("読めないサブの state があると、reopen と sub-drop は --human-approved を求める", () => {
  const dropRoot = workflowRun()
  fs.writeFileSync(subStatePath(dropRoot, "sub-b"), "{not json")
  const denied = drop(dropRoot, "sub-b")
  expect(denied.code).toBe(1)
  expect(denied.err).toContain("--human-approved")
  expect(drop(dropRoot, "sub-b", "--human-approved").code).toBe(0)

  const root = workflowRun()
  fs.writeFileSync(subStatePath(root, "sub-b"), "{not json")
  expect(stop(root).code).toBe(0)
  const r = reopen(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("--human-approved")
  expect(r.err).toContain("sub-b")
  expect(reopen(root, "--human-approved").code).toBe(0)
})

test("sub-add --merged と subs --try は失敗する", () => {
  const root = workflowRun()
  const merged = run(root, [
    "sub-add",
    "--slug",
    "demo",
    "--sub",
    "sub-c",
    "--intent",
    "docs/intents/2026-09-27-sub-c.md",
    "--scale",
    "standard",
    "--merged"
  ])
  expect(merged.code).toBe(1)
  expect(merged.err).toContain("--merged")
  const tried = run(root, ["subs", "--slug", "demo", "--try", "1"])
  expect(tried.code).toBe(1)
  expect(tried.err).toContain("--try")
})
