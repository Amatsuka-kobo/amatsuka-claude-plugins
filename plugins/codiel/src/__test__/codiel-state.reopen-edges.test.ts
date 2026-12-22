import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import type { RunState } from "../codiel-state.js"
import {
  commitFiles,
  git,
  init,
  latestState,
  passThrough,
  run,
  statePath,
  tmpProject,
  UNTIL_PR
} from "./helpers/codiel-state-fixtures.js"

// .codiel を git に無視させ、作業ツリーを片付いた状態にしたプロジェクト
function cleanProject(): string {
  const root = tmpProject()
  fs.writeFileSync(path.join(root, ".gitignore"), ".codiel/\n")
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
  const r = run(root, ["pass-gate", "workflow", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toContain(
    "マージした(外していない)サブ intent が 1 件もありません"
  )
})

test("reopen --to intent --mode standard は、人の答えを待つサブがあれば外さず、resume --sub を案内する", () => {
  const root = workflowRun()
  editState(root, (st) => {
    const a = st.subs?.find((e) => e.slug === "sub-a")
    if (a) a.merged = true
  })
  editSub(root, "sub-b", (st) => {
    st.status = "awaiting_human"
    Object.assign(st.phases.design, {
      status: "awaiting_human",
      verdict: "ASK"
    })
  })
  expect(stop(root).code).toBe(0)
  const r = reopen(root, "--to", "intent", "--mode", "standard")
  expect(r.code).toBe(1)
  expect(r.err).toContain("resume --slug demo --sub sub-b")
  expect(latestState(root, "demo").status).toBe("stopped")
  expect(subEntry(root, "sub-b").dropped).toBeUndefined()
  // 親が stopped のまま、CLI で待ちを解いてから呼び直すと、未マージのサブを外す
  const resumed = run(root, ["resume", "--slug", "demo", "--sub", "sub-b"])
  expect(resumed.code, resumed.err).toBe(0)
  expect(latestState(root, "demo").status).toBe("stopped")
  const again = reopen(root, "--to", "intent", "--mode", "standard")
  expect(again.code, again.err).toBe(0)
  expect(subEntry(root, "sub-b").dropped).toBe(true)
  const dir = path.join(root, ".codiel/runs/demo/subs")
  expect(fs.existsSync(path.join(dir, "sub-b/archive/dropped.json"))).toBe(true)
  expect(fs.existsSync(path.join(dir, "sub-a/state.json"))).toBe(true)
})

test("resume --sub は、親が active で worktree の無いサブにも通り、サブの待ちを解く", () => {
  const root = workflowRun()
  editState(root, (st) => {
    const b = st.subs?.find((e) => e.slug === "sub-b")
    if (b) b.worktree = ".codiel/worktrees/gone"
  })
  editSub(root, "sub-b", (st) => {
    st.status = "awaiting_human"
    st.phases.design.status = "awaiting_human"
  })
  const r = run(root, ["resume", "--slug", "demo", "--sub", "sub-b"])
  expect(r.code, r.err).toBe(0)
  const st = JSON.parse(fs.readFileSync(subStatePath(root, "sub-b"), "utf8"))
  expect(st.status).toBe("active")
  expect(st.phases.design.status).toBe("in_progress")
})

test.each([
  "completed",
  "rejected",
  "awaiting_outcome"
] as const)("resume --sub は、親の run が %s のとき、終端状態を理由に拒否する", (status) => {
  const root = workflowRun()
  editState(root, (st) => {
    st.status = status
  })
  const r = run(root, ["resume", "--slug", "demo", "--sub", "sub-b"])
  expect(r.code).toBe(1)
  expect(r.err).toContain(`親の run が終端状態です(${status})`)
})

test("sub-drop は、人の答えを待つサブを外さず、resume --sub を案内する。読めない state のサブは外せる", () => {
  const root = workflowRun()
  editSub(root, "sub-b", (st) => {
    st.phases.design.status = "awaiting_human"
  })
  const r = drop(root, "sub-b")
  expect(r.code).toBe(1)
  expect(r.err).toContain("resume --slug demo --sub sub-b")
  expect(subEntry(root, "sub-b").dropped).toBeUndefined()
  fs.writeFileSync(
    path.join(root, ".codiel/runs/demo/subs/sub-b/state.json"),
    "{ broken"
  )
  expect(drop(root, "sub-b").code).toBe(0)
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

test("reopen は、design を戻すと steps/design-review/ を rewinds/<m>/ へ移す", () => {
  const root = stoppedInPr()
  const dir = path.join(root, ".codiel/runs/demo")
  const file = "steps/design-review/review.md"
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  fs.writeFileSync(path.join(dir, file), "x\n")
  expect(reopen(root, "--to", "design").code).toBe(0)
  expect(fs.existsSync(path.join(dir, "rewinds/1", file))).toBe(true)
  expect(fs.existsSync(path.join(dir, file))).toBe(false)
})

test("reopen は、implement を戻したときだけ steps/implement-review/ を rewinds/<m>/ へ移す", () => {
  const root = stoppedInPr()
  const dir = path.join(root, ".codiel/runs/demo")
  const files = ["review.md", "report.md"].map(
    (f) => `steps/implement-review/${f}`
  )
  fs.mkdirSync(path.join(dir, "steps/implement-review"), { recursive: true })
  for (const f of files) fs.writeFileSync(path.join(dir, f), "x\n")
  expect(reopen(root, "--to", "test-loop").code).toBe(0)
  for (const f of files) expect(fs.existsSync(path.join(dir, f)), f).toBe(true)
  expect(stop(root).code).toBe(0)
  expect(reopen(root, "--to", "implement").code).toBe(0)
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

test("1.2 の置き場の run(try-1/state.json、サブを持つ)は、get --sub と subs で読める", () => {
  const root = workflowRun()
  const runs = path.join(root, ".codiel/runs")
  fs.mkdirSync(path.join(runs, "old"))
  fs.renameSync(path.join(runs, "demo"), path.join(runs, "old/try-1"))
  const p = path.join(runs, "old/try-1/state.json")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  // 1.2 以前の state の形を再現するため、読まれない raguelRunId も残す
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
