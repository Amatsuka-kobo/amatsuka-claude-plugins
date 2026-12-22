import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  git,
  init,
  latestState,
  passAdjust,
  passThrough,
  run,
  statePath,
  tmpProject,
  UNTIL_FINALIZE,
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

const reopen = (root: string, ...args: string[]) =>
  run(root, ["reopen", "--slug", "demo", ...args])

test("init は run の直下に state を書く", () => {
  const root = tmpProject()
  const r = init(root)
  expect(r.code).toBe(0)
  expect(r.out.statePath).toBe(statePath(root, "demo"))
  expect("try" in r.out.state).toBe(false)
  expect("carry-over" in r.out.state.phases).toBe(false)
  expect(fs.existsSync(path.join(root, ".codiel/runs/demo/reports"))).toBe(true)
})

test("init は同じ slug の run があると失敗し、reopen を案内する", () => {
  const root = tmpProject()
  expect(init(root).code).toBe(0)
  expect(run(root, ["stop", "--slug", "demo", "--reason", "x"]).code).toBe(0)
  const r = init(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("codiel-state reopen --slug demo")
})

test("init は 1.2 の置き場を持つ slug を拒み、-try-<数字> を含む slug を受ける", () => {
  const root = tmpProject()
  for (const slug of ["demo-try-2", "a-try-1-b", "try-1"]) {
    expect(init(root, slug).code, slug).toBe(0)
    expect(run(root, ["stop", "--slug", slug, "--reason", "x"]).code).toBe(0)
  }
  fs.mkdirSync(path.join(root, ".codiel/runs/old/try-1"), { recursive: true })
  const r = init(root, "old", { intent: "docs/intents/2026-09-27-old.md" })
  expect(r.code).toBe(1)
  expect(r.err).toContain("1.2 以前の codiel で始めた run")
})

// 1.2 の try-1/ に置いた active の state
function writeLegacyRun(root: string, status: string): string {
  expect(init(root, "src").code).toBe(0)
  const st = latestState(root, "src")
  fs.rmSync(path.join(root, ".codiel/runs/src"), { recursive: true })
  const dir = path.join(root, ".codiel/runs/old/try-1")
  fs.mkdirSync(dir, { recursive: true })
  const p = path.join(dir, "state.json")
  fs.writeFileSync(
    p,
    JSON.stringify({
      ...st,
      runId: "old",
      try: 1,
      // 1.2 以前の state の形を再現するため、読まれない raguelRunId も残す
      raguelRunId: "old-try-1",
      status
    })
  )
  return p
}

test("1.2 の置き場の run は、読み取りと stop だけを受け、get --active が legacyRuns に返す", () => {
  const root = tmpProject()
  const p = writeLegacyRun(root, "active")
  expect(run(root, ["get", "--slug", "old"]).out.statePath).toBe(p)
  const start = run(root, ["start-phase", "intent", "--slug", "old"])
  expect(start.code).toBe(1)
  expect(start.err).toContain("1.2 以前の codiel で始めた run")
  const active = run(root, ["get", "--active"])
  expect(active.out.runs).toStrictEqual([])
  expect(active.out.legacyRuns).toStrictEqual([
    { slug: "old", statePath: p, status: "active" }
  ])
  // 別の slug の init は、古い置き場の active の run を数えない
  expect(
    init(root, "fresh", { intent: "docs/intents/2026-09-27-fresh.md" }).code
  ).toBe(0)
  expect(run(root, ["stop", "--slug", "old", "--reason", "migrate"]).code).toBe(
    0
  )
  expect(JSON.parse(fs.readFileSync(p, "utf8")).status).toBe("stopped")
})

test("1.2 の置き場の awaiting_outcome の run は、runs に返り、record-outcome を受ける", () => {
  const root = tmpProject()
  const p = writeLegacyRun(root, "awaiting_outcome")
  const active = run(root, ["get", "--active"])
  expect(
    active.out.runs.map((r: { statePath: string }) => r.statePath)
  ).toStrictEqual([p])
  expect(
    run(root, ["record-outcome", "--slug", "old", "--outcome", "approved"]).code
  ).toBe(0)
  expect(JSON.parse(fs.readFileSync(p, "utf8")).status).toBe("completed")
})

test("reopen は止まった run を、最初の passed でないフェーズへ同じ state のまま戻す", () => {
  const root = stoppedInImplement()
  const head = git(root, "rev-parse", "HEAD")
  const r = reopen(root)
  expect(r.code, r.err).toBe(0)
  const st = r.out.state
  expect(r.out.statePath).toBe(statePath(root, "demo"))
  expect(st.status).toBe("active")
  expect(st.phase).toBe("implement")
  expect(st.stopReason).toBe(null)
  expect(st.phases.implement).toStrictEqual({
    status: "pending",
    attempts: 0,
    verdict: null,
    note: null
  })
  expect(st.phases["test-code"].status).toBe("passed")
  expect(st.rebaseHead).toBe(head)
  expect(st.implementedBeforeRewind).toBe(true)
  const saved = JSON.parse(
    fs.readFileSync(
      path.join(root, ".codiel/runs/demo/rewinds/1/state.json"),
      "utf8"
    )
  )
  expect(saved.status).toBe("stopped")
  // 戻したフェーズは start-phase で始め直せ、連続性は rebaseHead と照らす
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
})

test("reopen --to はステージ全体と後のステージを戻し、前のフェーズの記録を残す", () => {
  const root = stoppedInImplement()
  const r = reopen(root, "--to", "dev-plan")
  expect(r.code, r.err).toBe(0)
  const st = r.out.state
  for (const ph of [
    "test-spec",
    "dev-plan",
    "test-code",
    "implement",
    "fix-loop"
  ])
    expect(st.phases[ph].status, ph).toBe("pending")
  expect(st.phases.design.status).toBe("passed")
  expect(st.phases.design.passedHead).toBeDefined()
  // モードに合わないために SKIPPED で作ったフェーズは戻さない
  expect(st.phases.workflow.verdict).toBe("SKIPPED")
  expect(st.phase).toBe("dev-plan")
})

test("reopen は、最初の passed でないフェーズより後と finalize とモードに無いフェーズを拒む", () => {
  const root = stoppedInImplement()
  for (const to of ["test-loop", "finalize", "workflow"]) {
    const r = reopen(root, "--to", to)
    expect(r.code, to).toBe(1)
  }
  expect(latestState(root, "demo").status).toBe("stopped")
})

test("reopen は、コミットしていない変更と、run のブランチでないときに失敗する", () => {
  const root = stoppedInImplement()
  fs.writeFileSync(path.join(root, "wip.txt"), "x")
  const dirty = reopen(root)
  expect(dirty.code).toBe(1)
  expect(dirty.err).toContain("wip.txt")
  fs.rmSync(path.join(root, "wip.txt"))
  git(root, "switch", "-q", "-c", "other")
  const off = reopen(root)
  expect(off.code).toBe(1)
  expect(off.err).toContain("codiel/demo")
  expect(latestState(root, "demo").status).toBe("stopped")
})

test("reopen は待ちが残る run と、止まっていない run・終わった run を拒む", () => {
  const root = branchRun()
  expect(reopen(root).code).toBe(1)
  passThrough(root, "demo", UNTIL_FINALIZE)
  passAdjust(root, "demo")
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(0)
  expect(reopen(root, "--to", "triage").code).toBe(1)
  expect(
    run(root, ["record-outcome", "--slug", "demo", "--outcome", "rejected"])
      .code
  ).toBe(0)
  const r = reopen(root, "--to", "intent")
  expect(r.code).toBe(1)
  expect(r.err).toContain("新しい slug")
})

test("reopen は intent だけの run を、run ブランチを付けて intent から始め直す", () => {
  const root = cleanProject()
  expect(init(root, "demo", {}, ["--intent-only"]).code).toBe(0)
  passThrough(root, "demo", ["intent"])
  expect(run(root, ["close", "--slug", "demo"]).code).toBe(0)
  expect(reopen(root, "--to", "design").code).toBe(1)
  const r = reopen(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.branch).toBe("codiel/demo")
  expect(r.out.state.phase).toBe("intent")
  expect(r.out.state.phases.intent.status).toBe("pending")
})

test("reopen --to intent は --scale と --mode を書き換え、モードに合わないフェーズを作り直す", () => {
  const root = stoppedInImplement()
  expect(reopen(root, "--to", "design", "--mode", "workflow").code).toBe(1)
  expect(
    reopen(root, "--to", "intent", "--mode", "workflow", "--scale", "light")
      .code
  ).toBe(1)
  const r = reopen(root, "--to", "intent", "--mode", "workflow")
  expect(r.code, r.err).toBe(0)
  const st = r.out.state
  expect(st.mode).toBe("workflow")
  expect(st.phases.workflow.status).toBe("pending")
  for (const ph of [
    "design",
    "test-spec",
    "dev-plan",
    "test-code",
    "implement"
  ])
    expect(st.phases[ph].verdict, ph).toBe("SKIPPED")
})

// discuss まで通した Workflow モードの親 run に、サブを 2 件(b は a に依存)登録する
function workflowRun(): string {
  const root = branchRun({ mode: "workflow" })
  passThrough(root, "demo", ["intent", "discuss"])
  const add = (sub: string, depends?: string) =>
    run(root, [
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
  expect(add("sub-a").code).toBe(0)
  const b = add("sub-b", "sub-a")
  expect(b.code).toBe(0)
  expect(b.out.sub.branch).toBe("codiel/demo--sub-b")
  return root
}

const drop = (root: string, sub: string, ...extra: string[]) =>
  run(root, ["sub-drop", "--slug", "demo", "--sub", sub, ...extra])

test("sub-drop はサブの state を archive/dropped.json に移し、進みの表に印を付ける", () => {
  const root = workflowRun()
  const a = drop(root, "sub-a")
  expect(a.code).toBe(1)
  expect(a.err).toContain("sub-b")
  const r = drop(root, "sub-b")
  expect(r.code, r.err).toBe(0)
  expect(r.out.sub.dropped).toBe(true)
  const dir = path.join(root, ".codiel/runs/demo/subs/sub-b")
  expect(fs.existsSync(path.join(dir, "state.json"))).toBe(false)
  expect(fs.existsSync(path.join(dir, "archive/dropped.json"))).toBe(true)
  const subs = run(root, ["subs", "--slug", "demo"]).out.subs
  expect(subs[1]).toMatchObject({
    slug: "sub-b",
    stage: "dropped",
    ready: false
  })
  expect(drop(root, "sub-b").code).toBe(1)
  expect(
    run(root, [
      "sub-update",
      "--slug",
      "demo",
      "--sub",
      "sub-b",
      "--round",
      "2"
    ]).code
  ).toBe(1)
})

test("外した slug の sub-add は拒み、外したサブの intent は別の slug で登録し直せ、番号を使い直さない", () => {
  const root = workflowRun()
  expect(drop(root, "sub-b").code).toBe(0)
  const args = (sub: string) => [
    "sub-add",
    "--slug",
    "demo",
    "--sub",
    sub,
    "--intent",
    "docs/intents/2026-09-27-sub-b.md",
    "--scale",
    "standard"
  ]
  const again = run(root, args("sub-b"))
  expect(again.code).toBe(1)
  expect(again.err).toContain("sub-drop で外しています")
  const c = run(root, args("sub-c"))
  expect(c.code, c.err).toBe(0)
  expect(c.out.sub.k).toBe(3)
  expect("raguelRunId" in c.out.sub).toBe(false)
})

test("sub-drop は workflow を通した後には使えない", () => {
  const root = workflowRun()
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  st.phases.workflow.status = "passed"
  fs.writeFileSync(p, JSON.stringify(st))
  const r = drop(root, "sub-b")
  expect(r.code).toBe(1)
  expect(r.err).toContain("workflow")
})
