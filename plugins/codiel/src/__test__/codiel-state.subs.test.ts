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
  recordRuling,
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

function editState(root: string, edit: (st: RunState) => void): void {
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  edit(st)
  fs.writeFileSync(p, JSON.stringify(st))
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
  // 親ブランチ。サブの worktree は、親ブランチの HEAD から作る
  git(root, "branch", "-f", "codiel/demo")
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
  // サブを登録しないまま止めた try を挟んでも、それより前の try のマージを見る
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  expect(init(root, "demo", { "base-branch": "main" }).code).toBe(0)
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  expect(init(root, "demo", { "base-branch": "main" }).code).toBe(0)
  expect(subAdd(root, "open", ["--merged"]).code).toBe(1)
  // slug が同じでも、別の intent のサブは、マージ済みにしない
  const other = subAdd(root, "done", [
    "--merged",
    "--intent",
    "docs/intents/2026-01-01-other.md"
  ])
  expect(other.code).toBe(1)
  expect(other.err).toMatch(/同じ intent のサブ/)
  // 読めない try は飛ばし、それより前の try を見る
  fs.writeFileSync(statePath(root, "demo", 2), "{broken")
  expect(subAdd(root, "done", ["--merged"]).code).toBe(0)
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

test("step-update --sub は、報告とタスクレビューの結果を、ファイルでなく要約で受けて state に残す", () => {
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
  const update = (...extra: string[]) =>
    run(root, ["step-update", ...sub, "--id", "s1", ...extra])
  expect(update("--status", "running").code).toBe(0)
  // 要約が無い呼び出しと、空の要約は受けない
  const missing = update("--status", "reviewing")
  expect(missing.code).toBe(1)
  expect(missing.err).toMatch(/--summary が必要です/)
  expect(update("--status", "reviewing", "--summary", "  ").code).toBe(1)
  // 標準の run のファイルの引数は、サブの文脈では受けない
  const stepsDir = path.join(
    path.dirname(subStatePath(root, "sub-a")),
    "steps",
    "s1"
  )
  fs.mkdirSync(stepsDir, { recursive: true })
  fs.writeFileSync(path.join(stepsDir, "report.md"), "# report\n")
  const file = update(
    "--status",
    "reviewing",
    "--report",
    path.join(stepsDir, "report.md")
  )
  expect(file.code).toBe(1)
  expect(file.err).toMatch(/--report を指定できません/)
  // 要約を求めない遷移では、要約のフラグを受けない
  const early = update("--status", "failed", "--summary", "早い")
  expect(early.code).toBe(1)
  expect(early.err).toMatch(/遷移では指定できません/)
  const ok = update("--status", "reviewing", "--summary", "a.ts を足した")
  expect(ok.code, ok.err).toBe(0)
  expect(readSub(root, "sub-a").implement?.steps.s1.summary).toBe(
    "a.ts を足した"
  )
  const noReview = update("--status", "merged")
  expect(noReview.code).toBe(1)
  expect(noReview.err).toMatch(/--review-summary が必要です/)
  expect(update("--status", "merged", "--review", "x.md").err).toMatch(
    /--review を指定できません/
  )
  // 修正のラウンドに入るときは、所見の要約を残し、前の報告の要約を消す
  expect(update("--status", "running").err).toMatch(
    /--review-summary が必要です/
  )
  expect(
    update("--status", "running", "--review-summary", "境界の値を直す").code
  ).toBe(0)
  const round = readSub(root, "sub-a").implement?.steps.s1
  expect(round?.summary).toBeUndefined()
  expect(round?.reviewSummary).toBe("境界の値を直す")
  // 失敗した単位をやり直すときは、どちらの要約も消す
  expect(update("--status", "failed").code).toBe(0)
  expect(update("--status", "pending").code).toBe(0)
  const retried = readSub(root, "sub-a").implement?.steps.s1
  expect(retried?.summary).toBeUndefined()
  expect(retried?.reviewSummary).toBeUndefined()
  expect(update("--status", "running").code).toBe(0)
  expect(
    update("--status", "reviewing", "--summary", "a.ts を足した").code
  ).toBe(0)
  const merged = update("--status", "merged", "--review-summary", "所見なし")
  expect(merged.code, merged.err).toBe(0)
  expect(readSub(root, "sub-a").implement?.steps.s1.reviewSummary).toBe(
    "所見なし"
  )
  expect(readParent(root).implement).toBeUndefined()
})

test("step-update --sub の test-loop の単位は、タスクレビューの要約を求めない", () => {
  const root = withSubWorktree()
  passSubPhases(root, "sub-a", [
    "design",
    "test-spec",
    "dev-plan",
    "test-code",
    "implement"
  ])
  const sub = ["--slug", "demo", "--sub", "sub-a"]
  expect(run(root, ["start-phase", "test-loop", ...sub]).code).toBe(0)
  editSub(root, "sub-a", (st) => {
    st.testLoop = {
      units: {
        u1: {
          status: "running",
          attempts: 0,
          worktree: null,
          branch: null,
          commits: { base: null, head: null }
        } as never
      }
    }
  })
  const update = (...extra: string[]) =>
    run(root, [
      "step-update",
      ...sub,
      "--kind",
      "test-loop",
      "--id",
      "u1",
      ...extra
    ])
  const first = update("--status", "reviewing", "--summary", "全件パス")
  expect(first.code, first.err).toBe(0)
  expect(update("--status", "merged", "--review-summary", "不要").err).toMatch(
    /遷移では指定できません/
  )
  const merged = update("--status", "merged")
  expect(merged.code, merged.err).toBe(0)
  expect(merged.out.state.testLoop.units.u1.summary).toBe("全件パス")
})

test("標準の run の step-update は、要約のフラグを受けない", () => {
  const root = withSubWorktree()
  const r = run(root, [
    "step-update",
    "--slug",
    "demo",
    "--id",
    "s1",
    "--status",
    "running",
    "--summary",
    "x"
  ])
  expect(r.code).toBe(1)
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

test("try-2 以降の init は、stopped・completed・rejected の try から mode を引き継ぐ", () => {
  for (const status of ["stopped", "completed", "rejected"]) {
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

test("init は、PR の結果を待つ try の上に、次の try を作らない", () => {
  for (const mode of ["standard", "workflow"]) {
    const root = tmpProject()
    init(root, "demo", { "base-branch": "main" }, ["--mode", mode])
    const p = statePath(root, "demo")
    const st = JSON.parse(fs.readFileSync(p, "utf8"))
    st.status = "awaiting_outcome"
    fs.writeFileSync(p, JSON.stringify(st))
    const r = init(root, "demo", { "base-branch": "main" }, [
      "--mode",
      "workflow",
      "--human-approved"
    ])
    expect(r.code, mode).toBe(1)
    expect(r.err, mode).toMatch(/PR の結果を待っています/)
    expect(fs.existsSync(statePath(root, "demo", 2)), mode).toBe(false)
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

// ---- sub-reset ----

const UNTIL_PR_SUB = [
  "design",
  "test-spec",
  "dev-plan",
  "test-code",
  "implement",
  "test-loop",
  "pr"
]
const SUB_GATED = [
  "design",
  "test-spec",
  "dev-plan",
  "test-code",
  "implement",
  "test-loop",
  "fix-loop"
]

function subReset(root: string, from: string, extra: string[] = []) {
  return run(root, [
    "sub-reset",
    "--slug",
    "demo",
    "--sub",
    "sub-a",
    "--from",
    from,
    ...extra
  ])
}

function wtOf(root: string): string {
  return path.join(root, WT)
}

// フェーズを通した状態にする。ゲート付きのフェーズは、worktree の今の HEAD を passedHead に持つ
function passSubWithHead(root: string, phases: string[]): void {
  const head = git(wtOf(root), "rev-parse", "HEAD")
  editSub(root, "sub-a", (st) => {
    for (const ph of phases) {
      st.phases[ph].status = "passed"
      if (SUB_GATED.includes(ph)) st.phases[ph].passedHead = head
    }
  })
}

// サブの報告の置き場(reports/ と steps/)にファイルを置く
function writeSubReports(root: string): string {
  const dir = path.dirname(subStatePath(root, "sub-a"))
  fs.mkdirSync(path.join(dir, "reports"), { recursive: true })
  fs.writeFileSync(path.join(dir, "reports", "review-1.md"), "# review\n")
  fs.mkdirSync(path.join(dir, "steps", "s1"), { recursive: true })
  fs.writeFileSync(path.join(dir, "steps", "s1", "report.md"), "# report\n")
  return dir
}

// 作り直す前のサブ。test-code までの変更をコミットし、その HEAD で PR まで通した状態にする
function prSub(): string {
  const root = withSubWorktree()
  commitFiles(wtOf(root), ["src/cherry-picked.ts"], "cherry-pick")
  // 親ブランチ。fix-loop からのやり直しは、親ブランチから届かないコミットを数える
  git(root, "branch", "-f", "codiel/demo")
  passSubWithHead(root, UNTIL_PR_SUB)
  editSub(root, "sub-a", (st) => {
    st.phase = "pr"
    st.domain = "impl"
    st.testEdit = true
    st.pr = { url: "https://example.test/pr/1" }
    st.implement = { steps: { s1: { status: "merged" } as never } }
    st.testCode = { units: { u1: { status: "merged" } as never } }
    st.testLoop = { units: { u1: { status: "merged" } as never } }
  })
  return root
}

// 設計からやり直す前の、ブランチの作り直しを模す。worktree を親ブランチの HEAD(進みの表の base)に戻す
function rewindToBase(root: string): void {
  const base = readParent(root).subs?.[0].base as string
  git(wtOf(root), "reset", "-q", "--hard", base)
}

// code 系のフェーズのゲートを、サブの worktree の HEAD の評価で通す
function gateSubCode(root: string, phase: string) {
  const wt = wtOf(root)
  const st = readSub(root, "sub-a")
  commitFiles(wt, [`src/${phase}.ts`], phase)
  recordEvaluation(root, "demo", phase, "PROCEED", `e-${phase}`, {
    runId: st.raguelRunId,
    subject: {
      repoPath: wt,
      head: git(wt, "rev-parse", "HEAD"),
      base: st.phases[phase].startHead
    }
  })
  return run(root, [
    "pass-gate",
    phase,
    ...SUB,
    "--evaluation-id",
    `e-${phase}`,
    "--verdict",
    "PROCEED"
  ])
}

test("sub-reset は、前の state を archive/<m>.json に残し、nextReset と同じ番号を使う", () => {
  const root = prSub()
  const old = readSub(root, "sub-a")
  expect(subs(root)[0].nextReset).toBe(1)
  const r = subReset(root, "implement")
  expect(r.code).toBe(0)
  const archive = path.join(
    path.dirname(subStatePath(root, "sub-a")),
    "archive"
  )
  expect(
    JSON.parse(fs.readFileSync(path.join(archive, "1.json"), "utf8"))
  ).toStrictEqual(old)
  expect(subs(root)[0].nextReset).toBe(2)
  expect(subReset(root, "implement").code).toBe(0)
  expect(fs.existsSync(path.join(archive, "2.json"))).toBe(true)
})

test("sub-reset は、from より前の passed を写し、from 以降を pending に戻して、SKIPPED を位置によらず残す", () => {
  const root = prSub()
  const wt = wtOf(root)
  expect(subReset(root, "implement").code).toBe(0)
  const st = readSub(root, "sub-a")
  for (const ph of ["design", "test-spec", "dev-plan", "test-code"])
    expect(st.phases[ph], ph).toMatchObject({
      status: "passed",
      passedHead: expect.any(String)
    })
  for (const ph of ["implement", "test-loop", "pr", "review", "fix-loop"])
    expect(st.phases[ph].status, ph).toBe("pending")
  for (const ph of ["intent-sync", "triage", "finalize"])
    expect(st.phases[ph], ph).toMatchObject({
      status: "passed",
      verdict: "SKIPPED"
    })
  // 作り直した state の現在のフェーズは、写した最後の passed のフェーズ
  expect(st.phase).toBe("test-code")
  expect(st.rebaseHead).toBe(git(wt, "rev-parse", "HEAD"))
  expect(st.branch).toBe(BRANCH)
  expect(st.mode).toBe("sub")
  expect(st.baseBranch).toBe("codiel/demo")
})

test("sub-reset は、進みの表の branch をサブの state に写し、rebaseHead に進みの表の worktree の HEAD を入れる", () => {
  const root = prSub()
  const wt = wtOf(root)
  // ブランチの作り直しの後を模す。新しい名前のブランチを同じパスの worktree に切り替える
  git(wt, "switch", "-q", "-c", `${BRANCH}-r1`)
  expect(subUpdate(root, "sub-a", ["--branch", `${BRANCH}-r1`]).code).toBe(0)
  expect(subReset(root, "implement").code).toBe(0)
  const st = readSub(root, "sub-a")
  expect(st.branch).toBe(`${BRANCH}-r1`)
  expect(st.rebaseHead).toBe(git(wt, "rev-parse", "HEAD"))
})

test("sub-reset は、進みの表とサブの state の raguelRunId を -r<m> 付きにし、pass-gate --sub は新しい ID で照合する", () => {
  const root = prSub()
  expect(subReset(root, "implement").code).toBe(0)
  expect(readSub(root, "sub-a").raguelRunId).toBe("demo-try-1-s1-r1")
  expect(readParent(root).subs?.[0].raguelRunId).toBe("demo-try-1-s1-r1")
  expect(subReset(root, "implement").code).toBe(0)
  expect(readSub(root, "sub-a").raguelRunId).toBe("demo-try-1-s1-r2")
  expect(run(root, ["start-phase", "implement", ...SUB]).code).toBe(0)
  const wt = wtOf(root)
  commitFiles(wt, ["src/impl.ts"], "impl")
  const subject = {
    repoPath: wt,
    head: git(wt, "rev-parse", "HEAD"),
    base: readSub(root, "sub-a").phases.implement.startHead
  }
  const gate = () =>
    run(root, [
      "pass-gate",
      "implement",
      ...SUB,
      "--evaluation-id",
      "e-impl",
      "--verdict",
      "PROCEED"
    ])
  recordEvaluation(root, "demo", "implement", "PROCEED", "e-impl", {
    runId: "demo-try-1-s1-r1",
    subject
  })
  expect(gate().code).toBe(1)
  recordEvaluation(root, "demo", "implement", "PROCEED", "e-impl", {
    runId: "demo-try-1-s1-r2",
    subject
  })
  expect(gate().code).toBe(0)
})

test("sub-reset は、raguelRunId が 64 文字を超えるときに失敗し、何も書き換えない", () => {
  const root = tmpProject()
  const slug = "a".repeat(40)
  expect(init(root, slug, {}, ["--mode", "workflow"]).code).toBe(0)
  passThrough(root, slug, ["intent", "discuss"])
  const sub = ["--slug", slug, "--sub", "sub-a"]
  expect(
    run(root, [
      "sub-add",
      ...sub,
      "--intent",
      "docs/intents/2026-09-27-sub-a.md",
      "--scale",
      "standard"
    ]).code
  ).toBe(0)
  const wt = `.codiel/worktrees/${slug}/sub-a`
  git(root, "worktree", "add", "-q", "-b", `codiel/${slug}--sub-a-try-1`, wt)
  expect(run(root, ["sub-update", ...sub, "--worktree", wt]).code).toBe(0)
  // 14 桁の try の番号にして、-s1-r1 を付けた ID を 65 文字にする
  const runs = path.join(root, ".codiel/runs", slug)
  fs.renameSync(path.join(runs, "try-1"), path.join(runs, "try-99999999999999"))
  const before = fs.readdirSync(path.join(runs, "try-99999999999999", "subs"))
  const r = run(root, ["sub-reset", ...sub, "--from", "design"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/64 文字/)
  expect(
    fs.existsSync(
      path.join(runs, "try-99999999999999", "subs", "sub-a", "archive")
    )
  ).toBe(false)
  expect(
    fs.readdirSync(path.join(runs, "try-99999999999999", "subs"))
  ).toStrictEqual(before)
})

test("sub-reset --from implement は、実装のステップの記録を消し、同じ id のステップを登録し直せる", () => {
  const root = prSub()
  expect(subReset(root, "implement").code).toBe(0)
  const st = readSub(root, "sub-a")
  expect(st.implement).toBeUndefined()
  // テストコードと回帰の単位は design からのやり直しだけで消す
  expect(st.testCode).toBeDefined()
  expect(run(root, ["start-phase", "implement", ...SUB]).code).toBe(0)
  const add = () =>
    run(root, [
      "step-add",
      ...SUB,
      "--id",
      "s1",
      "--files",
      '["src/a.ts"]',
      "--deps",
      "[]"
    ])
  // 作り直す前の s1 は merged で、そのままでは登録し直せなかった
  expect(add().code).toBe(0)
  expect(readSub(root, "sub-a").implement?.steps.s1.status).toBe("pending")
})

test("sub-reset --from design は、実装・テストコード・回帰の単位の記録も消す", () => {
  const root = prSub()
  rewindToBase(root)
  expect(subReset(root, "design").code).toBe(0)
  const st = readSub(root, "sub-a")
  expect(st.implement).toBeUndefined()
  expect(st.testCode).toBeUndefined()
  expect(st.testLoop).toBeUndefined()
  expect(st.phase).toBeNull()
  for (const ph of PHASES_FOR_RESET)
    expect(st.phases[ph].status, ph).toBe("pending")
})

const PHASES_FOR_RESET = [
  "design",
  "test-spec",
  "dev-plan",
  "test-code",
  "implement",
  "test-loop",
  "pr",
  "review",
  "fix-loop"
]

test("sub-reset は、domain とテストの編集の許可を消し、pr を戻すときは PR の URL を消す", () => {
  const root = prSub()
  expect(subReset(root, "implement").code).toBe(0)
  const st = readSub(root, "sub-a")
  expect(st.domain).toBeUndefined()
  expect(st.testEdit).toBeUndefined()
  expect(st.pr.url).toBeNull()
})

test("sub-reset --from fix-loop は、PR の URL を残し、domain とテストの編集の許可を消す", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  expect(subReset(root, "fix-loop").code).toBe(0)
  const st = readSub(root, "sub-a")
  expect(st.pr.url).toBe("https://example.test/pr/1")
  expect(st.domain).toBeUndefined()
  expect(st.testEdit).toBeUndefined()
  expect(st.implement).toBeDefined()
  expect(st.phase).toBe("review")
  expect(st.phases.review.status).toBe("passed")
  expect(st.phases["fix-loop"].status).toBe("pending")
})

test("sub-reset --from implement は、前の回の報告を archive/<m>/ に移し、単位の要約も作り直す", () => {
  const root = prSub()
  const dir = writeSubReports(root)
  editSub(root, "sub-a", (st) => {
    Object.assign(st.implement?.steps.s1 ?? {}, {
      summary: "前の回",
      reviewSummary: "前の回の確認"
    })
  })
  expect(subReset(root, "implement").code).toBe(0)
  expect(
    fs.readFileSync(
      path.join(dir, "archive", "1", "reports", "review-1.md"),
      "utf8"
    )
  ).toBe("# review\n")
  expect(
    fs.existsSync(path.join(dir, "archive", "1", "steps", "s1", "report.md"))
  ).toBe(true)
  expect(fs.existsSync(path.join(dir, "reports", "review-1.md"))).toBe(false)
  expect(fs.existsSync(path.join(dir, "steps"))).toBe(false)
  // 報告の置き場は、次の回のために空のまま残る
  expect(fs.readdirSync(path.join(dir, "reports"))).toStrictEqual([])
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
  const stale = run(root, [
    "step-update",
    ...SUB,
    "--id",
    "s1",
    "--status",
    "running"
  ])
  expect(stale.code).toBe(0)
  expect(readSub(root, "sub-a").implement?.steps.s1.summary).toBeUndefined()
  expect(
    JSON.parse(fs.readFileSync(path.join(dir, "archive", "1.json"), "utf8"))
      .implement.steps.s1.summary
  ).toBe("前の回")
})

test("sub-reset --from design も報告を移し、--from fix-loop は報告を移さない", () => {
  const design = prSub()
  const designDir = writeSubReports(design)
  rewindToBase(design)
  expect(subReset(design, "design").code).toBe(0)
  expect(fs.existsSync(path.join(designDir, "archive", "1", "reports"))).toBe(
    true
  )
  const fix = prSub()
  passSubWithHead(fix, ["review"])
  const fixDir = writeSubReports(fix)
  expect(subReset(fix, "fix-loop").code).toBe(0)
  expect(fs.existsSync(path.join(fixDir, "reports", "review-1.md"))).toBe(true)
  expect(fs.existsSync(path.join(fixDir, "steps", "s1", "report.md"))).toBe(
    true
  )
  expect(fs.existsSync(path.join(fixDir, "archive", "1"))).toBe(false)
})

test("sub-reset --from implement の後、implement から pr まで前のステージの検査に拒否されずに進める", () => {
  const root = prSub()
  expect(subReset(root, "implement").code).toBe(0)
  expect(run(root, ["start-phase", "implement", ...SUB]).code).toBe(0)
  const gated = gateSubCode(root, "implement")
  expect(gated.code, gated.err).toBe(0)
  // その フェーズを通したら、rebaseHead は使い終わる
  expect(readSub(root, "sub-a").rebaseHead).toBeUndefined()
  expect(run(root, ["start-phase", "test-loop", ...SUB]).code).toBe(0)
  const loop = gateSubCode(root, "test-loop")
  expect(loop.code, loop.err).toBe(0)
  const pr = run(root, ["start-phase", "pr", ...SUB])
  expect(pr.code, pr.err).toBe(0)
})

test("sub-reset の後の start-phase --sub は、コード系の経路で rebaseHead との完全な一致を求める", () => {
  const root = prSub()
  expect(subReset(root, "implement").code).toBe(0)
  commitFiles(wtOf(root), ["src/after-reset.ts"], "after")
  const r = run(root, ["start-phase", "implement", ...SUB])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/評価の後にコミットがある/)
  expect(r.err).toContain(readSub(root, "sub-a").rebaseHead as string)
})

test("sub-reset --from fix-loop の後、start-phase fix-loop --sub は rebaseHead と照らし、通したら rebaseHead を消す", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  expect(subReset(root, "fix-loop").code).toBe(0)
  expect(run(root, ["start-phase", "fix-loop", ...SUB]).code).toBe(0)
  const gated = gateSubCode(root, "fix-loop")
  expect(gated.code, gated.err).toBe(0)
  expect(readSub(root, "sub-a").rebaseHead).toBeUndefined()
})

test("sub-reset は、軽量のサブの design を SKIPPED のまま残し、--from design の後に test-spec から始められる", () => {
  const root = parentRun()
  expect(subAdd(root, "sub-a", ["--scale", "light"]).code).toBe(0)
  git(root, "worktree", "add", "-q", "-b", BRANCH, WT)
  expect(
    subUpdate(root, "sub-a", [
      "--worktree",
      WT,
      "--base",
      git(root, "rev-parse", "HEAD")
    ]).code
  ).toBe(0)
  git(root, "branch", "-f", "codiel/demo")
  passSubWithHead(root, ["test-spec", "dev-plan", "test-code"])
  expect(subReset(root, "design").code).toBe(0)
  const st = readSub(root, "sub-a")
  expect(st.phases.design).toMatchObject({
    status: "passed",
    verdict: "SKIPPED",
    note: "scale: light"
  })
  expect(st.phases["test-spec"].status).toBe("pending")
  expect(run(root, ["start-phase", "test-spec", ...SUB]).code).toBe(0)
})

test("sub-reset は、壊れたサブの state を --from design で作り直し、sub-add と同じ値にする", () => {
  for (const damage of ["json", "phases"]) {
    const root = withSubWorktree()
    const fresh = readSub(root, "sub-a")
    if (damage === "json")
      fs.writeFileSync(subStatePath(root, "sub-a"), "{ broken")
    else
      editSub(root, "sub-a", (st) => {
        ;(st.phases as Record<string, unknown>).design = null
      })
    expect(subs(root)[0].stage, damage).toBe("broken")
    const other = subReset(root, "implement")
    expect(other.code, damage).toBe(1)
    expect(other.err, damage).toMatch(/--from design/)
    const r = subReset(root, "design")
    expect(r.code, damage).toBe(0)
    const st = readSub(root, "sub-a")
    expect(st.phases, damage).toStrictEqual(fresh.phases)
    expect(st.mode).toBe("sub")
    expect(st.intent).toBe(fresh.intent)
    expect(st.baseBranch).toBe("codiel/demo")
    expect(st.raguelRunId).toBe("demo-try-1-s1-r1")
    expect(subs(root)[0].stage, damage).toBe("implement")
    const archived = fs.readFileSync(
      path.join(path.dirname(subStatePath(root, "sub-a")), "archive", "1.json"),
      "utf8"
    )
    if (damage === "json") expect(archived).toBe("{ broken")
  }
})

test("sub-reset は、親の run が終端のとき・サブがマージ済みのとき・標準の run のときに拒否する", () => {
  const stopped = prSub()
  run(stopped, ["stop", "--slug", "demo", "--reason", "x"])
  const a = subReset(stopped, "implement")
  expect(a.code).toBe(1)
  expect(a.err).toMatch(/終端状態/)
  const merged = prSub()
  passSubWithHead(merged, ["review", "fix-loop"])
  expect(subUpdate(merged, "sub-a", ["--merged"]).code).toBe(0)
  const b = subReset(merged, "implement")
  expect(b.code).toBe(1)
  expect(b.err).toMatch(/マージ済み/)
  const standard = tmpProject()
  init(standard)
  const c = subReset(standard, "implement")
  expect(c.code).toBe(1)
  expect(c.err).toMatch(/mode が workflow の run でだけ/)
  // どれも、サブの state を作り直さず、archive も作らない
  for (const root of [stopped, merged])
    expect(
      fs.existsSync(
        path.join(path.dirname(subStatePath(root, "sub-a")), "archive")
      )
    ).toBe(false)
})

test("sub-reset は、サブが進めないフェーズと、worktree を記録していないサブを拒否する", () => {
  const root = prSub()
  for (const bad of ["intent", "workflow", "finalize", "triage", "bogus"]) {
    const r = subReset(root, bad)
    expect(r.code, bad).toBe(1)
    expect(r.err, bad).toMatch(/--from/)
  }
  expect(run(root, ["sub-reset", ...SUB]).code).toBe(1)
  const noWorktree = parentRun()
  expect(subAdd(noWorktree, "sub-a").code).toBe(0)
  const r = subReset(noWorktree, "design")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/worktree/)
})

test("sub-reset は、親の state と進みの表のほかの項目を変えない", () => {
  const root = prSub()
  expect(
    subUpdate(root, "sub-a", ["--round", "3", "--failures", "1"]).code
  ).toBe(0)
  const before = readParent(root)
  expect(subReset(root, "implement").code).toBe(0)
  const after = readParent(root)
  expect(after.subs?.[0]).toStrictEqual({
    ...before.subs?.[0],
    raguelRunId: "demo-try-1-s1-r1"
  })
  const { subs: _a, updatedAt: _u1, ...restAfter } = after
  const { subs: _b, updatedAt: _u2, ...restBefore } = before
  expect(restAfter).toStrictEqual(restBefore)
})

test("try-2 以降の init は、作り直す前の run ID(-r<m> の無いものと、前の -r<番号>)の未解決の STOP を調べる", () => {
  for (const old of ["demo-try-1-s1", "demo-try-1-s1-r1"]) {
    const root = withSubWorktree({ "base-branch": "main" })
    expect(subReset(root, "design").code).toBe(0)
    expect(subReset(root, "design").code).toBe(0)
    expect(readSub(root, "sub-a").raguelRunId).toBe("demo-try-1-s1-r2")
    recordEvaluation(root, "demo", "design", "STOP", "e-old-stop", {
      runId: old
    })
    run(root, ["stop", "--slug", "demo", "--reason", "x"])
    const r = init(root, "demo", { "base-branch": "main" })
    expect(r.code, old).toBe(1)
    expect(r.err, old).toMatch(/e-old-stop/)
    expect(
      init(root, "demo", { "base-branch": "main" }, ["--human-approved"]).code
    ).toBe(0)
  }
})

// ---- sub-reset が、評価していない変更と人の裁定を隠さないことの確認 ----

test("sub-reset --from は、design・implement・fix-loop だけを受ける", () => {
  const root = prSub()
  for (const from of [
    "test-spec",
    "dev-plan",
    "test-code",
    "test-loop",
    "pr",
    "review"
  ]) {
    const r = subReset(root, from)
    expect(r.code, from).toBe(1)
    expect(r.err, from).toMatch(/--from には/)
  }
})

test("sub-reset --from fix-loop は、前の回のゲートの後に評価していないコミットがあると拒否する", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  commitFiles(wtOf(root), ["src/evil.ts"], "evil")
  const r = subReset(root, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/親ブランチの取り込みのほかのコミット/)
  expect(readSub(root, "sub-a").rebaseHead).toBeUndefined()
})

test("sub-reset --from fix-loop は、前の回のゲートの後の親ブランチの取り込みを受ける", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  const wt = wtOf(root)
  // 親ブランチが進み、サブの worktree へマージする
  commitFiles(root, ["src/from-parent.ts"], "parent")
  git(root, "branch", "-f", "codiel/demo")
  git(wt, "merge", "-q", "--no-ff", "-m", "merge parent", "codiel/demo")
  const r = subReset(root, "fix-loop")
  expect(r.code, r.err).toBe(0)
  expect(readSub(root, "sub-a").rebaseHead).toBe(git(wt, "rev-parse", "HEAD"))
  expect(run(root, ["start-phase", "fix-loop", ...SUB]).code).toBe(0)
})

test("sub-reset --from implement は、test-code までの変更と違うファイルを含む積み直しを拒否する", () => {
  const root = prSub()
  commitFiles(wtOf(root), ["src/prod-not-evaluated.ts"], "extra")
  const r = subReset(root, "implement")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/前の回の test-code までの変更と違います/)
})

test("sub-reset --from design は、コミットを持つブランチを拒否する", () => {
  const root = prSub()
  const r = subReset(root, "design")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/親ブランチの HEAD から作り直したブランチでだけ/)
})

test("作り直したフェーズを通した後の start-phase --sub は、通したフェーズの passedHead と照らす", () => {
  const root = prSub()
  expect(subReset(root, "implement").code).toBe(0)
  expect(run(root, ["start-phase", "implement", ...SUB]).code).toBe(0)
  expect(gateSubCode(root, "implement").code).toBe(0)
  commitFiles(wtOf(root), ["src/after-gate.ts"], "after")
  const r = run(root, ["start-phase", "test-loop", ...SUB])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/評価の後にコミットがある/)
})

test("sub-reset は、人の裁定を待つフェーズか未解決の STOP があるサブを、--human-approved なしでは作り直さない", () => {
  const waiting = prSub()
  passSubWithHead(waiting, ["review"])
  editSub(waiting, "sub-a", (st) => {
    st.phases["fix-loop"].status = "awaiting_human"
    st.status = "awaiting_human"
  })
  const asked = subReset(waiting, "fix-loop")
  expect(asked.code).toBe(1)
  expect(asked.err).toMatch(/人の裁定を待つフェーズ\(fix-loop\)/)

  const stopped = prSub()
  passSubWithHead(stopped, ["review"])
  recordEvaluation(stopped, "demo", "test-loop", "STOP", "e-stop", {
    runId: "demo-try-1-s1"
  })
  const r = subReset(stopped, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/e-stop/)
  expect(readSub(stopped, "sub-a").raguelRunId).toBe("demo-try-1-s1")
  expect(subReset(stopped, "fix-loop", ["--human-approved"]).code).toBe(0)
  expect(readSub(stopped, "sub-a").raguelRunId).toBe("demo-try-1-s1-r1")
})

test("sub-reset は、人が作り直しを承認した STOP を後の作り直しで数えず、新しい STOP は数える", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  recordEvaluation(root, "demo", "test-loop", "STOP", "e-stop", {
    runId: "demo-try-1-s1"
  })
  expect(subReset(root, "fix-loop", ["--human-approved"]).code).toBe(0)
  const again = subReset(root, "fix-loop")
  expect(again.code, again.err).toBe(0)
  recordEvaluation(root, "demo", "fix-loop", "STOP", "e-new", {
    runId: "demo-try-1-s1-r2"
  })
  const r = subReset(root, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/e-new/)
  expect(r.err).not.toMatch(/e-stop/)
})

test("sub-reset は、人が作り直しを承認した後も、人の裁定を待つフェーズを承認なしには作り直さない", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  recordEvaluation(root, "demo", "test-loop", "STOP", "e-stop", {
    runId: "demo-try-1-s1"
  })
  expect(subReset(root, "fix-loop", ["--human-approved"]).code).toBe(0)
  editSub(root, "sub-a", (st) => {
    st.phases["fix-loop"].status = "awaiting_human"
    st.status = "awaiting_human"
  })
  const r = subReset(root, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/人の裁定を待つフェーズ\(fix-loop\)/)
})

test("fix-loop の途中の STOP に誤検知の裁定を記録して作業へ戻ると、後の PROCEED の評価でゲートが通る", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  expect(run(root, ["start-phase", "fix-loop", ...SUB]).code).toBe(0)
  const wt = wtOf(root)
  commitFiles(wt, ["src/fix.ts"], "fix")
  const st = readSub(root, "sub-a")
  recordEvaluation(root, "demo", "fix-loop", "STOP", "e-mid-stop", {
    runId: st.raguelRunId,
    subject: {
      repoPath: wt,
      head: git(wt, "rev-parse", "HEAD"),
      base: st.phases["fix-loop"].startHead
    }
  })
  const asked = run(root, [
    "mark-ask",
    "fix-loop",
    ...SUB,
    "--kind",
    "raguel",
    "--evaluation-id",
    "e-mid-stop",
    "--verdict",
    "STOP"
  ])
  expect(asked.code, asked.err).toBe(0)
  expect(run(root, ["resume", ...SUB]).code).toBe(0)
  // 裁定の無い間は、PROCEED の評価でも通らない
  const blocked = run(root, [
    "pass-gate",
    "fix-loop",
    ...SUB,
    "--evaluation-id",
    "e-later",
    "--verdict",
    "PROCEED"
  ])
  expect(blocked.code).toBe(1)
  expect(blocked.err).toMatch(/STOP が記録されています/)
  // 誤検知のほかの裁定では、外れない
  recordRuling(root, "demo", "fix-loop", "e-mid-stop", "as-is")
  expect(
    run(root, [
      "pass-gate",
      "fix-loop",
      ...SUB,
      "--evaluation-id",
      "e-later",
      "--verdict",
      "PROCEED"
    ]).err
  ).toMatch(/STOP が記録されています/)
  recordRuling(root, "demo", "fix-loop", "e-mid-stop", "false-positive")
  const passed = gateSubCode(root, "fix-loop")
  expect(passed.code, passed.err).toBe(0)
})

test("誤検知の裁定は、ほかの run の評価の ID と、評価の ID を持たない STOP を外さない", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  expect(run(root, ["start-phase", "fix-loop", ...SUB]).code).toBe(0)
  recordEvaluation(root, "demo", "fix-loop", "STOP", "e-foreign", {
    runId: "other-try-1"
  })
  recordRuling(root, "demo", "fix-loop", "e-foreign", "false-positive")
  const gate = () =>
    run(root, [
      "pass-gate",
      "fix-loop",
      ...SUB,
      "--evaluation-id",
      "e-later",
      "--verdict",
      "PROCEED"
    ])
  editSub(root, "sub-a", (st) => {
    Object.assign(st.phases["fix-loop"], {
      verdict: "STOP",
      evaluationId: "e-foreign"
    })
  })
  expect(gate().err).toMatch(/STOP が記録されています/)
  editSub(root, "sub-a", (st) => {
    st.phases["fix-loop"].evaluationId = null
  })
  expect(gate().err).toMatch(/STOP が記録されています/)
})

test("mark-ask は、誤検知の裁定を記録済みの STOP を、新しい評価で置き換える", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  expect(run(root, ["start-phase", "fix-loop", ...SUB]).code).toBe(0)
  const st = readSub(root, "sub-a")
  const ask = (id: string) => {
    recordEvaluation(root, "demo", "fix-loop", "STOP", id, {
      runId: st.raguelRunId
    })
    const r = run(root, [
      "mark-ask",
      "fix-loop",
      ...SUB,
      "--kind",
      "raguel",
      "--evaluation-id",
      id,
      "--verdict",
      "STOP"
    ])
    expect(r.code, r.err).toBe(0)
    expect(run(root, ["resume", ...SUB]).code).toBe(0)
  }
  ask("e-first")
  // 裁定の無い STOP は、残す
  ask("e-second")
  expect(readSub(root, "sub-a").phases["fix-loop"].evaluationId).toBe("e-first")
  recordRuling(root, "demo", "fix-loop", "e-first", "false-positive")
  ask("e-third")
  expect(readSub(root, "sub-a").phases["fix-loop"].evaluationId).toBe("e-third")
})

test("subs は、sub-reset が進みの表を書く前に止まっていても、サブの state の Raguel の run ID を返す", () => {
  const root = prSub()
  editSub(root, "sub-a", (st) => {
    st.raguelRunId = "demo-try-1-s1-r1"
  })
  expect(subs(root)[0].raguelRunId).toBe("demo-try-1-s1-r1")
})

test("try-2 以降の init は、作り直す前のサブの state に残る STOP も数える", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  editSub(root, "sub-a", (st) => {
    Object.assign(st.phases["test-loop"], {
      verdict: "STOP",
      evaluationId: "e-archived-stop"
    })
  })
  expect(subReset(root, "fix-loop", ["--human-approved"]).code).toBe(0)
  editState(root, (st) => {
    st.baseBranch = "main"
  })
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  const r = init(root, "demo", { "base-branch": "main" })
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/e-archived-stop/)
})

test("sub-reset は、進みの表を書く前に止まった作り直しを、番号を進めずに進みの表へ反映する", () => {
  const root = prSub()
  expect(subReset(root, "implement").code).toBe(0)
  // サブの state を書いた後、進みの表を書く前に止まった状態にする
  editState(root, (st) => {
    if (st.subs) st.subs[0].raguelRunId = "demo-try-1-s1"
  })
  const r = subReset(root, "implement")
  expect(r.code).toBe(0)
  expect(r.out.repaired).toBe(true)
  expect(readParent(root).subs?.[0].raguelRunId).toBe("demo-try-1-s1-r1")
  expect(subs(root)[0].nextReset).toBe(2)
})

test("sub-reset は、worktree のブランチが進みの表の branch と違うと拒否する", () => {
  const root = prSub()
  git(wtOf(root), "switch", "-q", "-c", `${BRANCH}-r1`)
  const r = subReset(root, "implement")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/進みの表の branch/)
})

test("sub-reset は、archive がディレクトリでないときに、文言で止まる", () => {
  const root = prSub()
  fs.writeFileSync(
    path.join(path.dirname(subStatePath(root, "sub-a")), "archive"),
    "x"
  )
  const r = subReset(root, "implement")
  expect(r.code).toBe(1)
  expect(r.err).not.toMatch(/\n\s+at /)
})

test("sub-reset --from implement は、同じファイルでも内容が test-code の時点と違う積み直しを拒否する", () => {
  const root = prSub()
  const wt = wtOf(root)
  // ブランチを作り直し、同じ名前のファイルを別の内容でコミットする
  rewindToBase(root)
  fs.mkdirSync(path.join(wt, "src"), { recursive: true })
  fs.writeFileSync(
    path.join(wt, "src/cherry-picked.ts"),
    "// 評価していない内容\n"
  )
  git(wt, "add", "--", "src/cherry-picked.ts")
  git(wt, "commit", "-q", "-m", "tampered")
  const r = subReset(root, "implement")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/前の回の test-code までの変更と違います/)
})

test("sub-reset は、進みの表の base が親ブランチの上のコミットでなければ拒否する", () => {
  const root = prSub()
  const wt = wtOf(root)
  // 評価していないコミットを積んだ HEAD を、base として書き込む
  commitFiles(wt, ["src/evil.ts"], "evil")
  const evil = git(wt, "rev-parse", "HEAD")
  expect(subUpdate(root, "sub-a", ["--base", evil]).code).toBe(0)
  for (const from of ["design", "implement"]) {
    const r = subReset(root, from)
    expect(r.code, from).toBe(1)
    expect(r.err, from).toMatch(
      /親ブランチ codiel\/demo の上のコミットではありません/
    )
  }
})

test("sub-update --base は、コミットの ID の形でない値を拒否する", () => {
  const root = parentRun()
  expect(subAdd(root, "sub-a").code).toBe(0)
  for (const bad of ["HEAD", "main", "--all", "abc", "codiel/demo"])
    expect(subUpdate(root, "sub-a", ["--base", bad]).code, bad).toBe(1)
})

// 親ブランチを 1 コミット進め、新しいブランチに前の回の test-code までの変更を cherry-pick する
function rebuildOnAdvancedParent(root: string): string {
  const wt = wtOf(root)
  const oldHead = git(wt, "rev-parse", "HEAD")
  commitFiles(root, ["src/from-other-sub.ts"], "other sub")
  git(root, "branch", "-f", "codiel/demo")
  const base = git(root, "rev-parse", "HEAD")
  git(wt, "checkout", "-q", "-b", `${BRANCH}-r1`, base)
  git(wt, "cherry-pick", oldHead)
  expect(
    subUpdate(root, "sub-a", ["--branch", `${BRANCH}-r1`, "--base", base]).code
  ).toBe(0)
  return wt
}

test("sub-reset --from implement は、親ブランチが進んだ後の cherry-pick を受ける", () => {
  const root = prSub()
  rebuildOnAdvancedParent(root)
  const r = subReset(root, "implement")
  expect(r.code, r.err).toBe(0)
  expect(run(root, ["start-phase", "implement", ...SUB]).code).toBe(0)
})

test("sub-reset --from implement は、実行権限だけを変えた積み直しを拒否する", () => {
  const root = prSub()
  const wt = rebuildOnAdvancedParent(root)
  fs.chmodSync(path.join(wt, "src/cherry-picked.ts"), 0o755)
  git(wt, "commit", "-q", "-a", "--amend", "--no-edit")
  const r = subReset(root, "implement")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/前の回の test-code までの変更と違います/)
})

test("sub-reset は、親ブランチと同じ名前のタグで親ブランチを差し替えられない", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  const wt = wtOf(root)
  commitFiles(wt, ["src/evil.ts"], "evil")
  git(root, "tag", "codiel/demo", git(wt, "rev-parse", "HEAD"))
  const r = subReset(root, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/親ブランチの取り込みのほかのコミット/)
})

test("sub-reset --from fix-loop は、review を終えていないサブを拒否する", () => {
  const root = prSub()
  const r = subReset(root, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/review を終えたサブでだけ/)
})

test("sub-reset --from fix-loop は、続けて呼んでも前の作り直しの位置を起点にする", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  expect(subReset(root, "fix-loop").code).toBe(0)
  const r = subReset(root, "fix-loop")
  expect(r.code, r.err).toBe(0)
  expect(readSub(root, "sub-a").raguelRunId).toMatch(/-r2$/)
})

test("sub-reset は、evaluationId の無い STOP も人の承認なしには外さない", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  editSub(root, "sub-a", (st) => {
    st.phases["fix-loop"].verdict = "STOP"
  })
  const r = subReset(root, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/fix-loop の STOP/)
  expect(subReset(root, "fix-loop", ["--human-approved"]).code).toBe(0)
})

test("sub-reset は、archive を書いた後に止まった作り直しを、同じ番号でやり直す", () => {
  const root = prSub()
  const dir = path.dirname(subStatePath(root, "sub-a"))
  // 前の呼び出しが、archive/1.json を書いた直後に止まった状態
  fs.mkdirSync(path.join(dir, "archive"), { recursive: true })
  fs.copyFileSync(
    subStatePath(root, "sub-a"),
    path.join(dir, "archive", "1.json")
  )
  const r = subReset(root, "implement")
  expect(r.code, r.err).toBe(0)
  expect(
    fs.readdirSync(path.join(dir, "archive")).filter((f) => f.endsWith(".json"))
  ).toEqual(["1.json"])
  expect(readSub(root, "sub-a").raguelRunId).toMatch(/-r1$/)
})

test("skip-phase fix-loop --sub は、前のゲートの後に評価していないコミットがあると拒否する", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  const skip = () =>
    run(root, ["skip-phase", "fix-loop", ...SUB, "--reason", "high なし"])
  commitFiles(wtOf(root), ["src/evil.ts"], "evil")
  const r = skip()
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/評価の後にコミットがある/)
  git(wtOf(root), "reset", "-q", "--hard", "HEAD~1")
  expect(skip().code).toBe(0)
})

test("sub-reset --from implement は、サブモジュールを無視する設定があっても、差し替えた参照を拒否する", () => {
  const root = withSubWorktree()
  const wt = wtOf(root)
  const link = (sha: string, msg: string) => {
    git(wt, "update-index", "--add", "--cacheinfo", `160000,${sha},vendor/x`)
    git(wt, "commit", "-q", "-m", msg)
  }
  link("1".repeat(40), "good")
  git(root, "branch", "-f", "codiel/demo")
  passSubWithHead(root, UNTIL_PR_SUB)
  rewindToBase(root)
  link("2".repeat(40), "evil")
  git(root, "config", "diff.ignoreSubmodules", "all")
  const r = subReset(root, "implement")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/前の回の test-code までの変更と違います/)
})

test("途中で止まった sub-reset は、違う --from の呼び直しを止め、同じ --from で進みの表を直す", () => {
  const root = prSub()
  const before = readParent(root).subs?.[0].raguelRunId as string
  expect(subReset(root, "implement").code).toBe(0)
  // 進みの表を書く前に止まった状態
  editState(root, (st) => {
    ;(st.subs ?? [])[0].raguelRunId = before
  })
  const wrong = subReset(root, "design")
  expect(wrong.code).toBe(1)
  expect(wrong.err).toMatch(/--from implement で呼び直してください/)
  const r = subReset(root, "implement")
  expect(r.code, r.err).toBe(0)
  expect(readParent(root).subs?.[0].raguelRunId).toMatch(/-r1$/)
})

test("軽量のサブの sub-reset --from design は、途中で止まった後に同じ --from で呼び直せる", () => {
  const root = parentRun()
  expect(subAdd(root, "sub-a", ["--scale", "light"]).code).toBe(0)
  git(root, "worktree", "add", "-q", "-b", BRANCH, WT)
  git(root, "branch", "-f", "codiel/demo")
  expect(
    subUpdate(root, "sub-a", [
      "--worktree",
      WT,
      "--base",
      git(root, "rev-parse", "HEAD")
    ]).code
  ).toBe(0)
  const before = readParent(root).subs?.[0].raguelRunId as string
  expect(subReset(root, "design").code).toBe(0)
  editState(root, (st) => {
    ;(st.subs ?? [])[0].raguelRunId = before
  })
  const r = subReset(root, "design")
  expect(r.code, r.err).toBe(0)
  expect(readParent(root).subs?.[0].raguelRunId).toMatch(/-r1$/)
})

test("sub-reset --from fix-loop は、skip-phase fix-loop を挟んだ2回目でも、評価済みのコミットを数えない", () => {
  const root = prSub()
  const wt = wtOf(root)
  passSubWithHead(root, ["review"])
  // 1巡目: fix-loop を通し、修正のコミットを積む
  expect(run(root, ["start-phase", "fix-loop", ...SUB]).code).toBe(0)
  const gated = gateSubCode(root, "fix-loop")
  expect(gated.code, gated.err).toBe(0)
  // 親ブランチを取り込み、fix-loop から作り直して、指摘が無いので飛ばす
  const mergeParent = (file: string) => {
    commitFiles(root, [file], file)
    git(root, "branch", "-f", "codiel/demo")
    git(wt, "merge", "-q", "--no-ff", "-m", "merge parent", "codiel/demo")
  }
  mergeParent("src/other-1.ts")
  expect(subReset(root, "fix-loop").code).toBe(0)
  expect(
    run(root, ["skip-phase", "fix-loop", ...SUB, "--reason", "high なし"]).code
  ).toBe(0)
  // 2回目の取り込みの後も、作り直せる
  mergeParent("src/other-2.ts")
  const r = subReset(root, "fix-loop")
  expect(r.code, r.err).toBe(0)
})

test("sub-reset --from fix-loop は、親ブランチの取り込みでないマージコミットを拒否する", () => {
  const root = prSub()
  const wt = wtOf(root)
  passSubWithHead(root, ["review"])
  commitFiles(wt, ["src/evil.ts"], "evil")
  const tree = git(wt, "rev-parse", "HEAD^{tree}")
  git(wt, "reset", "-q", "--hard", "HEAD~1")
  const fake = git(
    wt,
    "commit-tree",
    tree,
    "-p",
    "HEAD",
    "-p",
    "HEAD~1",
    "-m",
    "fake merge"
  )
  git(wt, "reset", "-q", "--hard", fake)
  const r = subReset(root, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/親ブランチの取り込みでないマージコミット/)
})
