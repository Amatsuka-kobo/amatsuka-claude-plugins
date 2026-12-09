import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import type { RunState } from "../codiel-state.js"
import { findActiveRun } from "../codiel-state.js"
import {
  commitFiles,
  git,
  init,
  passThrough,
  recordEvaluation,
  run,
  statePath,
  tmpProject
} from "./helpers/codiel-state-fixtures.js"

const WT = ".codiel/worktrees/demo/sub-a"
const BRANCH = "codiel/demo--sub-a-try-1"

function subAdd(root: string, sub: string, extra: string[] = []) {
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
    ...extra
  ])
}

function subUpdate(root: string, sub: string, extra: string[]) {
  return run(root, ["sub-update", "--slug", "demo", "--sub", sub, ...extra])
}

function subs(root: string, extra: string[] = []) {
  const r = run(root, ["subs", "--slug", "demo", ...extra])
  expect(r.code).toBe(0)
  return r.out.subs as Record<string, unknown>[]
}

function subStatePath(root: string, sub: string): string {
  return path.join(
    path.dirname(statePath(root, "demo")),
    "subs",
    sub,
    "state.json"
  )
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

function readSub(root: string, sub: string): RunState {
  return JSON.parse(fs.readFileSync(subStatePath(root, sub), "utf8"))
}

function readParent(root: string): RunState {
  return JSON.parse(fs.readFileSync(statePath(root, "demo"), "utf8"))
}

// Workflow モードの親 run を discuss まで通す。サブはまだ登録しない
function parentRun(over: Record<string, string | null> = {}): string {
  const root = tmpProject()
  expect(init(root, "demo", over, ["--mode", "workflow"]).code).toBe(0)
  passThrough(root, "demo", ["intent", "discuss"])
  return root
}

// サブ sub-a を登録し、worktree を作って記録する
function withSubWorktree(over: Record<string, string | null> = {}): string {
  const root = parentRun(over)
  expect(subAdd(root, "sub-a").code).toBe(0)
  git(root, "worktree", "add", "-q", "-b", BRANCH, WT)
  expect(
    subUpdate(root, "sub-a", [
      "--worktree",
      WT,
      "--base",
      git(root, "rev-parse", "HEAD")
    ]).code
  ).toBe(0)
  return root
}

// サブの state のフェーズを、通した状態に書き換える
function passSubPhases(root: string, sub: string, phases: string[]): void {
  editSub(root, sub, (st) => {
    for (const ph of phases) st.phases[ph].status = "passed"
  })
}

test("sub-add は進みの表に登録し、サブの state を作る", () => {
  const root = parentRun()
  const r = subAdd(root, "sub-a", ["--issue", "12"])
  expect(r.code).toBe(0)
  expect(r.out.sub).toMatchObject({
    k: 1,
    slug: "sub-a",
    intent: "docs/intents/2026-09-27-sub-a.md",
    issue: 12,
    scale: "standard",
    depends: [],
    branch: BRANCH,
    raguelRunId: "demo-try-1-s1",
    merged: false,
    round: 1,
    failures: 0
  })
  const st = readSub(root, "sub-a")
  expect(st.mode).toBe("sub")
  expect(st.runId).toBe("demo")
  expect(st.branch).toBe(BRANCH)
  expect(st.raguelRunId).toBe("demo-try-1-s1")
  expect(st.baseBranch).toBe("codiel/demo")
  expect(st.issue).toBe(12)
  expect(st.raguelContract).toBe(2)
  for (const ph of [
    "intent",
    "carry-over",
    "discuss",
    "workflow",
    "intent-sync",
    "triage",
    "finalize"
  ])
    expect(st.phases[ph], ph).toMatchObject({
      status: "passed",
      verdict: "SKIPPED"
    })
  for (const ph of ["design", "test-spec", "pr", "review", "fix-loop"])
    expect(st.phases[ph].status, ph).toBe("pending")
})

test("sub-add は、軽量のサブの design を SKIPPED で通す", () => {
  const root = parentRun()
  expect(subAdd(root, "light", ["--scale", "light"]).code).toBe(0)
  expect(readSub(root, "light").phases.design).toMatchObject({
    status: "passed",
    verdict: "SKIPPED"
  })
})

test("sub-add --merged は、前の try でマージ済みだったサブにだけ付けられ、state を作らない", () => {
  const root = parentRun({ "base-branch": "main" })
  const first = subAdd(root, "done", ["--merged"])
  expect(first.code).toBe(1)
  expect(first.err).toMatch(/前の try でマージ済みだった/)
  expect(subAdd(root, "done").code).toBe(0)
  expect(subAdd(root, "open").code).toBe(0)
  passSubPhases(root, "done", ["fix-loop"])
  expect(subUpdate(root, "done", ["--merged"]).code).toBe(0)
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  expect(init(root, "demo", { "base-branch": "main" }).code).toBe(0)
  expect(subAdd(root, "open", ["--merged"]).code).toBe(1)
  const r = subAdd(root, "done", ["--merged"])
  expect(r.code).toBe(0)
  expect(r.out.sub.merged).toBe(true)
  expect(r.out.subStatePath).toBeNull()
  const second = path.join(
    path.dirname(statePath(root, "demo", 2)),
    "subs",
    "done",
    "state.json"
  )
  expect(fs.existsSync(second)).toBe(false)
  expect(subs(root)[0]).toMatchObject({ stage: "merged", ready: false })
})

test("sub-add は、登録されていない依存先・登録済みの slug・不正な slug を拒否する", () => {
  const root = parentRun()
  const missing = subAdd(root, "sub-b", ["--depends", "sub-a"])
  expect(missing.code).toBe(1)
  expect(missing.err).toMatch(/依存先から順に sub-add/)
  expect(subAdd(root, "sub-a").code).toBe(0)
  expect(subAdd(root, "sub-b", ["--depends", "sub-a"]).code).toBe(0)
  expect(subAdd(root, "sub-a").err).toMatch(/登録済み/)
  for (const bad of ["../x", "Sub", "a".repeat(41)])
    expect(subAdd(root, bad).code, bad).toBe(1)
})

test("sub-add と --sub は、標準の run では使えない", () => {
  const root = tmpProject()
  init(root)
  const add = subAdd(root, "sub-a")
  expect(add.code).toBe(1)
  expect(add.err).toMatch(/mode が workflow の run でだけ/)
  const get = run(root, ["get", "--slug", "demo", "--sub", "sub-a"])
  expect(get.code).toBe(1)
  expect(get.err).toMatch(/mode が workflow の run でだけ/)
})

test("sub-add は、workflow フェーズを始めた後は使えない", () => {
  const root = withSubWorktree()
  expect(run(root, ["start-phase", "workflow", "--slug", "demo"]).code).toBe(0)
  const r = subAdd(root, "sub-b")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/workflow フェーズを始める前にだけ/)
})

test("--sub は、進みの表に無い slug と、--sub を受けないコマンドを拒否する", () => {
  const root = withSubWorktree()
  const unknown = run(root, ["get", "--slug", "demo", "--sub", "nope"])
  expect(unknown.code).toBe(1)
  expect(unknown.err).toMatch(/登録されていません/)
  for (const cmd of [
    ["wait-add", "--id", "w", "--purpose", "p"],
    ["stop", "--reason", "x"],
    ["close"],
    ["finalize"]
  ]) {
    const r = run(root, [...cmd, "--slug", "demo", "--sub", "sub-a"])
    expect(r.code, cmd[0]).toBe(1)
    expect(r.err, cmd[0]).toMatch(/--sub を受けません/)
  }
})

test("start-phase --sub は、サブの state だけを書き換え、サブの worktree の HEAD を記録する", () => {
  const root = withSubWorktree()
  const before = fs.readFileSync(statePath(root, "demo"), "utf8")
  passSubPhases(root, "sub-a", ["design", "test-spec", "dev-plan"])
  commitFiles(path.join(root, WT), ["src/sub.ts"], "sub")
  const r = run(root, [
    "start-phase",
    "test-code",
    "--slug",
    "demo",
    "--sub",
    "sub-a"
  ])
  expect(r.code).toBe(0)
  expect(r.out.statePath).toBe(subStatePath(root, "sub-a"))
  expect(r.out.state.phases["test-code"].startHead).toBe(
    git(path.join(root, WT), "rev-parse", "HEAD")
  )
  expect(fs.readFileSync(statePath(root, "demo"), "utf8")).toBe(before)
})

test("pass-gate --sub は、サブの run ID の記録と、サブの worktree の文書で照合する", () => {
  const root = withSubWorktree()
  const wt = path.join(root, WT)
  const rel = "docs/codiel/runs/demo/sub-a/design.md"
  expect(
    run(root, ["start-phase", "design", "--slug", "demo", "--sub", "sub-a"])
      .code
  ).toBe(0)
  fs.mkdirSync(path.dirname(path.join(wt, rel)), { recursive: true })
  fs.writeFileSync(path.join(wt, rel), "# design\n")
  const sha256 = createHash("sha256")
    .update(fs.readFileSync(path.join(wt, rel)))
    .digest("hex")
  const subject = {
    repoPath: wt,
    head: git(wt, "rev-parse", "HEAD"),
    files: [{ path: rel, sha256, isNew: true }]
  }
  const gate = (id: string) =>
    run(root, [
      "pass-gate",
      "design",
      "--slug",
      "demo",
      "--sub",
      "sub-a",
      "--evaluation-id",
      id,
      "--verdict",
      "PROCEED"
    ])
  // 親の run ID で記録した評価では通らない
  recordEvaluation(root, "demo", "design", "PROCEED", "e-parent", { subject })
  expect(gate("e-parent").code).toBe(1)
  recordEvaluation(root, "demo", "design", "PROCEED", "e-sub", {
    runId: "demo-try-1-s1",
    subject
  })
  const ok = gate("e-sub")
  expect(ok.code).toBe(0)
  expect(ok.out.state.phases.design.status).toBe("passed")
  expect(readParent(root).phases.design.verdict).toBe("SKIPPED")
})

test("step-update --sub は、報告のファイルをサブの steps/ に求める", () => {
  const root = withSubWorktree()
  passSubPhases(root, "sub-a", ["design", "test-spec", "dev-plan", "test-code"])
  const sub = ["--slug", "demo", "--sub", "sub-a"]
  expect(run(root, ["start-phase", "implement", ...sub]).code).toBe(0)
  expect(
    run(root, [
      "step-add",
      ...sub,
      "--id",
      "s1",
      "--files",
      '["src/a.ts"]',
      "--deps",
      "[]"
    ]).code
  ).toBe(0)
  expect(
    run(root, ["step-update", ...sub, "--id", "s1", "--status", "running"]).code
  ).toBe(0)
  const stepsDir = path.join(
    path.dirname(subStatePath(root, "sub-a")),
    "steps",
    "s1"
  )
  fs.mkdirSync(stepsDir, { recursive: true })
  fs.writeFileSync(path.join(stepsDir, "report.md"), "# report\n")
  // 親の try の steps/ に置いた報告は受けない
  const parentSteps = path.join(
    path.dirname(statePath(root, "demo")),
    "steps",
    "s1"
  )
  fs.mkdirSync(parentSteps, { recursive: true })
  fs.writeFileSync(path.join(parentSteps, "report.md"), "# report\n")
  const bad = run(root, [
    "step-update",
    ...sub,
    "--id",
    "s1",
    "--status",
    "reviewing",
    "--report",
    path.join(parentSteps, "report.md")
  ])
  expect(bad.code).toBe(1)
  const ok = run(root, [
    "step-update",
    ...sub,
    "--id",
    "s1",
    "--status",
    "reviewing",
    "--report",
    path.join(stepsDir, "report.md")
  ])
  expect(ok.code).toBe(0)
  expect(readParent(root).implement).toBeUndefined()
})

test("complete-phase pr --sub は、親の今の連携モードで --pr-url の要否を決める", () => {
  const root = withSubWorktree()
  passSubPhases(root, "sub-a", [
    "design",
    "test-spec",
    "dev-plan",
    "test-code",
    "implement",
    "test-loop"
  ])
  const sub = ["--slug", "demo", "--sub", "sub-a"]
  expect(run(root, ["start-phase", "pr", ...sub]).code).toBe(0)
  const github = run(root, ["complete-phase", "pr", ...sub])
  expect(github.code).toBe(1)
  expect(github.err).toMatch(/--pr-url が必要です/)
  expect(
    run(root, [
      "set-integration",
      "--slug",
      "demo",
      "--integration",
      "local",
      "--image-upload",
      "none"
    ]).code
  ).toBe(0)
  expect(run(root, ["complete-phase", "pr", ...sub]).code).toBe(0)
})

test("mark-ask --sub はサブの state だけを awaiting_human にし、resume --sub で戻る", () => {
  const root = withSubWorktree()
  expect(run(root, ["start-phase", "workflow", "--slug", "demo"]).code).toBe(0)
  const sub = ["--slug", "demo", "--sub", "sub-a"]
  expect(run(root, ["start-phase", "design", ...sub]).code).toBe(0)
  const ask = run(root, ["mark-ask", "design", ...sub, "--kind", "confirm"])
  expect(ask.code).toBe(0)
  expect(readSub(root, "sub-a").status).toBe("awaiting_human")
  const parent = readParent(root)
  expect(parent.status).toBe("active")
  expect(parent.phases.workflow.status).toBe("in_progress")
  expect(subs(root)[0]).toMatchObject({ needsHuman: true, ready: false })
  expect(run(root, ["resume", ...sub]).code).toBe(0)
  expect(readSub(root, "sub-a").phases.design.status).toBe("in_progress")
  expect(subs(root)[0]).toMatchObject({ needsHuman: false, ready: true })
})

test("subs は、サブの state から次の工程を導く", () => {
  const root = parentRun()
  expect(subAdd(root, "sub-a").code).toBe(0)
  expect(subAdd(root, "sub-b", ["--depends", "sub-a"]).code).toBe(0)
  const stageOf = () => subs(root).map((s) => [s.stage, s.ready])
  expect(stageOf()).toStrictEqual([
    ["implement", true],
    ["implement", false]
  ])
  passSubPhases(root, "sub-a", ["pr"])
  expect(stageOf()[0]).toStrictEqual(["review-fix", true])
  passSubPhases(root, "sub-a", ["fix-loop"])
  expect(stageOf()[0]).toStrictEqual(["merge", true])
  expect(subUpdate(root, "sub-a", ["--merged"]).code).toBe(0)
  expect(stageOf()).toStrictEqual([
    ["merged", false],
    ["implement", true]
  ])
  fs.writeFileSync(subStatePath(root, "sub-b"), "{ broken")
  expect(stageOf()[1]).toStrictEqual(["broken", false])
})

test("subs は、ask があるサブを人の判断待ちにし、nextReset と前の try の表を返す", () => {
  const root = parentRun({ "base-branch": "main" })
  expect(subAdd(root, "sub-a").code).toBe(0)
  expect(subUpdate(root, "sub-a", ["--ask", '{"kind":"undecided"}']).code).toBe(
    0
  )
  expect(subs(root)[0]).toMatchObject({
    needsHuman: true,
    ready: false,
    nextReset: 1
  })
  const archive = path.join(
    path.dirname(subStatePath(root, "sub-a")),
    "archive"
  )
  fs.mkdirSync(archive, { recursive: true })
  fs.writeFileSync(path.join(archive, "1.json"), "{}")
  expect(subs(root)[0].nextReset).toBe(2)
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  const r = init(root, "demo", { "base-branch": "main" })
  expect(r.code).toBe(0)
  expect(r.out.state.mode).toBe("workflow")
  expect(subs(root)).toStrictEqual([])
  expect(subs(root, ["--try", "1"]).map((s) => s.slug)).toStrictEqual(["sub-a"])
})

test("sub-update は、渡したフラグをまとめて反映し、空の文字列で ask と ruling を消す", () => {
  const root = parentRun()
  expect(subAdd(root, "sub-a").code).toBe(0)
  const r = subUpdate(root, "sub-a", [
    "--round",
    "3",
    "--failures",
    "2",
    "--ask",
    '{"kind":"failed","question":"q"}',
    "--ruling",
    "直して再提出",
    "--delegation",
    '{"sub":{"agentType":"x"}}',
    "--applied-wait",
    "workflow-1-1"
  ])
  expect(r.code).toBe(0)
  expect(r.out.sub).toMatchObject({
    round: 3,
    failures: 2,
    ask: { kind: "failed", question: "q" },
    ruling: "直して再提出",
    delegation: { sub: { agentType: "x" } },
    appliedWait: "workflow-1-1"
  })
  const cleared = subUpdate(root, "sub-a", ["--ask", "", "--ruling", ""])
  expect(cleared.code).toBe(0)
  expect(cleared.out.sub.ask).toBeUndefined()
  expect(cleared.out.sub.ruling).toBeUndefined()
})

test("sub-update は、決まった形でない worktree とブランチの名前を拒否する", () => {
  const root = parentRun()
  expect(subAdd(root, "sub-a").code).toBe(0)
  expect(subUpdate(root, "sub-a", ["--worktree", "src"]).code).toBe(1)
  expect(subUpdate(root, "sub-a", ["--branch", "main"]).code).toBe(1)
  expect(subUpdate(root, "sub-a", ["--branch", `${BRANCH}-r1`]).code).toBe(0)
  expect(subUpdate(root, "sub-a", ["--round", "0"]).code).toBe(1)
  expect(subUpdate(root, "sub-a", ["--ask", "{x"]).code).toBe(1)
})

test("get --active は、サブの state を run として拾わない", () => {
  const root = withSubWorktree()
  const r = run(root, ["get", "--active"])
  expect(r.code).toBe(0)
  expect(r.out.runs).toHaveLength(1)
  expect(r.out.runs[0].state.mode).toBe("workflow")
})

test("start-phase workflow は、サブ intent の文書のコミットを許す", () => {
  const root = parentRun()
  expect(subAdd(root, "sub-a").code).toBe(0)
  commitFiles(root, ["docs/intents/2026-09-27-sub-a.md"], "sub intent")
  expect(run(root, ["start-phase", "workflow", "--slug", "demo"]).code).toBe(0)
})

test("init --mode workflow は --scale light を拒否する", () => {
  const root = tmpProject()
  const r = init(root, "demo", { scale: "light" }, ["--mode", "workflow"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/--scale standard/)
})

test("try-2 以降の init は、終端のどの状態の try からも mode を引き継ぐ", () => {
  for (const status of [
    "stopped",
    "completed",
    "rejected",
    "awaiting_outcome"
  ]) {
    const root = tmpProject()
    init(root, "demo", { "base-branch": "main" }, ["--mode", "workflow"])
    const p = statePath(root, "demo")
    const st = JSON.parse(fs.readFileSync(p, "utf8"))
    st.status = status
    fs.writeFileSync(p, JSON.stringify(st))
    const r = init(root, "demo", { "base-branch": "main" })
    expect(r.code, status).toBe(0)
    expect(r.out.state.mode, status).toBe("workflow")
  }
})

test("try-2 以降の init は、前の try のサブの未解決の STOP があると、人の承認を求める", () => {
  const root = withSubWorktree({ "base-branch": "main" })
  recordEvaluation(root, "demo", "design", "STOP", "e-stop", {
    runId: "demo-try-1-s1"
  })
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  const r = init(root, "demo", { "base-branch": "main" })
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/e-stop/)
  expect(
    init(root, "demo", { "base-branch": "main" }, ["--human-approved"]).code
  ).toBe(0)
})

// ---- 以下は、--sub のコマンドがサブの state とサブの worktree だけを使うことの確認 ----

const SUB = ["--slug", "demo", "--sub", "sub-a"]

test("--sub を受けるコマンドは、サブの state だけを書き換え、親の state を変えない", () => {
  const root = withSubWorktree()
  passSubPhases(root, "sub-a", [
    "design",
    "test-spec",
    "dev-plan",
    "test-code",
    "implement",
    "test-loop",
    "pr",
    "review"
  ])
  const before = fs.readFileSync(statePath(root, "demo"), "utf8")
  const calls: string[][] = [
    ["get"],
    ["set-domain", "--domain", "impl"],
    ["clear-domain"],
    ["waves"],
    ["record-attempt", "fix-loop"],
    ["start-phase", "fix-loop"],
    ["set-test-edit"],
    ["clear-test-edit"]
  ]
  for (const [cmd, ...rest] of calls) {
    const r = run(root, [
      cmd,
      ...(cmd.includes("-phase") || cmd === "record-attempt" ? rest : []),
      ...SUB,
      ...(cmd.includes("-phase") || cmd === "record-attempt" ? [] : rest)
    ])
    expect(r.code, cmd).toBe(0)
  }
  expect(readSub(root, "sub-a").phases["fix-loop"].attempts).toBe(1)
  expect(fs.readFileSync(statePath(root, "demo"), "utf8")).toBe(before)
})

test("skip-phase --sub は、サブの fix-loop を飛ばし、次の工程が merge になる", () => {
  const root = withSubWorktree()
  passSubPhases(root, "sub-a", [
    "design",
    "test-spec",
    "dev-plan",
    "test-code",
    "implement",
    "test-loop",
    "pr",
    "review"
  ])
  const r = run(root, [
    "skip-phase",
    "fix-loop",
    ...SUB,
    "--reason",
    "所見なし"
  ])
  expect(r.code).toBe(0)
  expect(subs(root)[0].stage).toBe("merge")
  expect(readParent(root).phases["fix-loop"].status).toBe("pending")
})

test("start-phase --sub の連続性は、サブの worktree の HEAD で照らす", () => {
  const root = withSubWorktree()
  const wt = path.join(root, WT)
  passSubPhases(root, "sub-a", ["design", "test-spec", "dev-plan", "test-code"])
  editSub(root, "sub-a", (st) => {
    st.phases["test-code"].passedHead = git(wt, "rev-parse", "HEAD")
  })
  // メインの作業ツリーのコミットは、サブの連続性に関わらない
  commitFiles(root, ["src/main-only.ts"], "main")
  expect(run(root, ["start-phase", "implement", ...SUB]).code).toBe(0)
  editSub(root, "sub-a", (st) => {
    st.phases.implement.status = "pending"
    delete st.phases.implement.startHead
  })
  commitFiles(wt, ["src/after-gate.ts"], "sub")
  const bad = run(root, ["start-phase", "implement", ...SUB])
  expect(bad.code).toBe(1)
  expect(bad.err).toMatch(/評価の後にコミットがある/)
})

test("pass-gate --sub のコード系のゲートは、サブの worktree の HEAD で照合する", () => {
  const root = withSubWorktree()
  const wt = path.join(root, WT)
  passSubPhases(root, "sub-a", ["design", "test-spec", "dev-plan"])
  const start = run(root, ["start-phase", "test-code", ...SUB])
  expect(start.code).toBe(0)
  const base = start.out.state.phases["test-code"].startHead
  commitFiles(wt, ["tests/a.test.ts"], "test")
  commitFiles(root, ["src/main-only.ts"], "main")
  const gate = (id: string) =>
    run(root, [
      "pass-gate",
      "test-code",
      ...SUB,
      "--evaluation-id",
      id,
      "--verdict",
      "PROCEED"
    ])
  // メインの作業ツリーの HEAD を評価した記録では通らない
  recordEvaluation(root, "demo", "test-code", "PROCEED", "e-main", {
    runId: "demo-try-1-s1",
    subject: { repoPath: root, head: git(root, "rev-parse", "HEAD"), base }
  })
  const bad = gate("e-main")
  expect(bad.code).toBe(1)
  expect(bad.err).toMatch(/現在の HEAD/)
  recordEvaluation(root, "demo", "test-code", "PROCEED", "e-sub", {
    runId: "demo-try-1-s1",
    subject: { repoPath: wt, head: git(wt, "rev-parse", "HEAD"), base }
  })
  const ok = gate("e-sub")
  expect(ok.code).toBe(0)
  expect(ok.out.state.phases["test-code"].passedHead).toBe(
    git(wt, "rev-parse", "HEAD")
  )
})

test("findActiveRun は、サブの state でなく親の run を返す", () => {
  const root = withSubWorktree()
  const active = findActiveRun(root)
  expect(active?.state.mode).toBe("workflow")
  expect(active?.statePath).toBe(statePath(root, "demo"))
})

test("マージ済みのサブの state は get --sub で読め、ほかのコマンドは拒否する", () => {
  const root = withSubWorktree()
  passSubPhases(root, "sub-a", ["pr", "fix-loop"])
  editSub(root, "sub-a", (st) => {
    st.pr = { url: "https://example.test/pr/1" }
  })
  const early = subUpdate(root, "sub-a", ["--round", "2"])
  expect(early.code).toBe(0)
  expect(subUpdate(root, "sub-a", ["--merged"]).code).toBe(0)
  const get = run(root, ["get", ...SUB])
  expect(get.code).toBe(0)
  expect(get.out.state.pr.url).toBe("https://example.test/pr/1")
  const write = run(root, ["set-domain", ...SUB, "--domain", "impl"])
  expect(write.code).toBe(1)
  expect(write.err).toMatch(/マージ済み/)
  expect(subs(root)[0]).toMatchObject({
    stage: "merged",
    prUrl: "https://example.test/pr/1"
  })
})

test("sub-update --merged は、fix-loop が passed でないサブを拒否する", () => {
  const root = withSubWorktree()
  const r = subUpdate(root, "sub-a", ["--merged"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/fix-loop が passed のサブ intent にだけ/)
})

test("記録した worktree が git の作業ツリーでなければ、--sub のコマンドを拒否する", () => {
  for (const kind of ["dir", "symlink"]) {
    const root = parentRun()
    expect(subAdd(root, "sub-a").code).toBe(0)
    fs.mkdirSync(path.dirname(path.join(root, WT)), { recursive: true })
    if (kind === "dir") fs.mkdirSync(path.join(root, WT))
    else fs.symlinkSync(root, path.join(root, WT))
    expect(subUpdate(root, "sub-a", ["--worktree", WT]).code, kind).toBe(0)
    const r = run(root, ["start-phase", "design", ...SUB])
    expect(r.code, kind).toBe(1)
    expect(r.err, kind).toMatch(/サブの worktree が/)
  }
})

test("親の run を止めた後は、サブの state と進みの表を書き換えられない", () => {
  const root = withSubWorktree()
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  for (const r of [
    subAdd(root, "sub-b"),
    subUpdate(root, "sub-a", ["--round", "3"]),
    run(root, ["start-phase", "design", ...SUB]),
    run(root, ["set-domain", ...SUB, "--domain", "impl"])
  ]) {
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/終端状態/)
  }
  expect(run(root, ["get", ...SUB]).code).toBe(0)
})

test("コマンドを省いた --sub と、subs --sub は、文言で止まる", () => {
  const root = withSubWorktree()
  for (const args of [
    ["--sub", "sub-a", "--slug", "demo"],
    ["subs", ...SUB]
  ]) {
    const r = run(root, args)
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/--sub を受けません/)
    expect(r.err).not.toMatch(/TypeError/)
  }
})

test("sub-update は、オブジェクトでない --ask と、値の無い --ask・--ruling を拒否する", () => {
  const root = parentRun()
  expect(subAdd(root, "sub-a").code).toBe(0)
  expect(subUpdate(root, "sub-a", ["--ask", '{"kind":"failed"}']).code).toBe(0)
  for (const bad of [
    ["--ask", "null"],
    ["--ask", "[1]"],
    ["--ask", '"x"'],
    ["--ask"],
    ["--ruling"],
    ["--delegation", "1"]
  ])
    expect(subUpdate(root, "sub-a", bad).code, bad.join(" ")).toBe(1)
  expect(subs(root)[0].ask).toStrictEqual({ kind: "failed" })
})

test("sub-add と sub-update は、桁の多い数を拒否する", () => {
  const root = parentRun()
  const big = "9".repeat(400)
  expect(subAdd(root, "sub-a", ["--issue", big]).code).toBe(1)
  expect(subAdd(root, "sub-a").code).toBe(0)
  expect(subUpdate(root, "sub-a", ["--round", big]).code).toBe(1)
  expect(subUpdate(root, "sub-a", ["--failures", big]).code).toBe(1)
})

test("sub-add は、親の intent や登録済みのサブと同じ intent のパスを拒否する", () => {
  const root = parentRun()
  const same = (intent: string) =>
    run(root, [
      "sub-add",
      "--slug",
      "demo",
      "--sub",
      "sub-x",
      "--intent",
      intent,
      "--scale",
      "standard"
    ])
  expect(same("docs/intents/2026-09-27-demo.md").code).toBe(1)
  expect(subAdd(root, "sub-a").code).toBe(0)
  expect(same("docs/intents/2026-09-27-sub-a.md").code).toBe(1)
})

test("subs は、フェーズの欠けたサブの state を broken として返し、壊れた前の try の state は文言で止まる", () => {
  const root = parentRun({ "base-branch": "main" })
  expect(subAdd(root, "sub-a").code).toBe(0)
  editSub(root, "sub-a", (st) => {
    ;(st.phases as Record<string, unknown>).design = null
  })
  expect(subs(root)[0]).toMatchObject({ stage: "broken", ready: false })
  const broken = run(root, ["get", ...SUB])
  expect(broken.code).toBe(1)
  expect(broken.err).toMatch(/サブの state を読めません/)
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  expect(init(root, "demo", { "base-branch": "main" }).code).toBe(0)
  fs.writeFileSync(statePath(root, "demo", 1), "{ broken")
  const r = run(root, ["subs", "--slug", "demo", "--try", "1"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/state を読めません/)
  expect(r.err).not.toMatch(/SyntaxError/)
})

test("step-update --sub は、worktree の記録を受けない", () => {
  const root = withSubWorktree()
  passSubPhases(root, "sub-a", ["design", "test-spec", "dev-plan", "test-code"])
  expect(run(root, ["start-phase", "implement", ...SUB]).code).toBe(0)
  expect(
    run(root, [
      "step-add",
      ...SUB,
      "--id",
      "s1",
      "--files",
      '["src/a.ts"]',
      "--deps",
      "[]"
    ]).code
  ).toBe(0)
  const r = run(root, [
    "step-update",
    ...SUB,
    "--id",
    "s1",
    "--status",
    "running",
    "--worktree",
    ".codiel/worktrees/demo/sub-b"
  ])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/--sub を付けた step-update では指定できません/)
})

test("pass-gate workflow は、マージしていないサブ intent があると拒否する", () => {
  const root = withSubWorktree()
  expect(run(root, ["start-phase", "workflow", "--slug", "demo"]).code).toBe(0)
  recordEvaluation(root, "demo", "workflow", "PROCEED", "e-wf")
  const r = run(root, [
    "pass-gate",
    "workflow",
    "--slug",
    "demo",
    "--evaluation-id",
    "e-wf",
    "--verdict",
    "PROCEED"
  ])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/マージしていないサブ intent があります: sub-a/)
})

test("try-2 以降の init は、評価の記録に無いサブの state の STOP も数える", () => {
  const root = withSubWorktree({ "base-branch": "main" })
  editSub(root, "sub-a", (st) => {
    Object.assign(st.phases.design, {
      status: "awaiting_human",
      verdict: "STOP",
      evaluationId: "e-state-stop"
    })
  })
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  const r = init(root, "demo", { "base-branch": "main" })
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/e-state-stop/)
})
