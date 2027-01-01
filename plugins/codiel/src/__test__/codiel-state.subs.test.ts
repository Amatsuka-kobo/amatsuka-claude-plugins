import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import type { RunState } from "../codiel-state.js"
import { findActiveRun } from "../codiel-state.js"
import {
  commitFiles,
  git,
  init,
  passThrough,
  run,
  statePath,
  tmpProject
} from "./helpers/codiel-state-fixtures.js"

const WT = ".codiel/worktrees/demo/sub-a"
const BRANCH = "codiel/demo--sub-a"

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
    merged: false,
    round: 1,
    failures: 0
  })
  const st = readSub(root, "sub-a")
  expect(st.mode).toBe("sub")
  expect(st.runId).toBe("demo")
  expect(st.branch).toBe(BRANCH)
  expect(st.baseBranch).toBe("codiel/demo")
  expect(st.issue).toBe(12)
  expect("raguelRunId" in st).toBe(false)
  expect("raguelContract" in st).toBe(false)
  expect("raguelRunId" in r.out.sub).toBe(false)
  for (const ph of [
    "intent",
    "discuss",
    "workflow",
    "intent-sync",
    "triage",
    "adjust",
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

test("sub-add は、workflow フェーズの途中でも使え、通した後は使えない", () => {
  const root = withSubWorktree()
  expect(run(root, ["start-phase", "workflow", "--slug", "demo"]).code).toBe(0)
  const during = subAdd(root, "sub-b", ["--depends", "sub-a"])
  expect(during.code, during.err).toBe(0)
  expect(run(root, ["mark-ask", "workflow", "--slug", "demo"]).code).toBe(0)
  const asking = subAdd(root, "sub-c")
  expect(asking.code).toBe(1)
  expect(asking.err).toContain("resume --slug demo")
  const st = readParent(root)
  st.phases.workflow.status = "passed"
  fs.writeFileSync(statePath(root, "demo"), JSON.stringify(st))
  const after = subAdd(root, "sub-c")
  expect(after.code).toBe(1)
  expect(after.err).toMatch(/workflow フェーズを通した後/)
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

test("pass-gate --sub は、サブの state だけを通し、親の state を変えない", () => {
  const root = withSubWorktree()
  expect(
    run(root, ["start-phase", "design", "--slug", "demo", "--sub", "sub-a"])
      .code
  ).toBe(0)
  const ok = run(root, ["pass-gate", "design", ...SUB])
  expect(ok.code, ok.err).toBe(0)
  expect(ok.out.state.phases.design.status).toBe("passed")
  expect(readSub(root, "sub-a").phases.design.status).toBe("passed")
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
  // 失敗した単位をやり直すときは、要約を消す
  expect(update("--status", "failed").code).toBe(0)
  expect(update("--status", "pending").code).toBe(0)
  expect(readSub(root, "sub-a").implement?.steps.s1.summary).toBeUndefined()
  expect(update("--status", "running").code).toBe(0)
  expect(
    update("--status", "reviewing", "--summary", "a.ts を足した").code
  ).toBe(0)
  // merged へ進むときは、レビューの結果を求めない(Issue #369)
  const merged = update("--status", "merged")
  expect(merged.code, merged.err).toBe(0)
  expect(readSub(root, "sub-a").implement?.steps.s1.summary).toBe(
    "a.ts を足した"
  )
  expect(readParent(root).implement).toBeUndefined()
})

test("step-update --sub の test-loop の単位は、merged への遷移で要約を受けない", () => {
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
  expect(update("--status", "merged", "--summary", "不要").err).toMatch(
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
      "--ticket",
      "none",
      "--vcs",
      "none",
      "--image-upload",
      "none"
    ]).code
  ).toBe(0)
  expect(run(root, ["complete-phase", "pr", ...sub]).code).toBe(0)
})

test("サブは親の ticket と vcs を引き継ぎ、sub-add は課題キーを受ける", () => {
  const root = parentRun()
  const set = (ticket: string, vcs: string) =>
    run(root, [
      "set-integration",
      "--slug",
      "demo",
      "--ticket",
      ticket,
      "--vcs",
      vcs,
      "--image-upload",
      "none"
    ])
  expect(set("backlog", "gitlab").code).toBe(0)
  expect(subAdd(root, "sub-a", ["--issue", "12"]).code).toBe(1)
  const added = subAdd(root, "sub-a", ["--issue", "PROJ-12"])
  expect(added.code).toBe(0)
  expect(added.out.sub.issue).toBe("PROJ-12")
  const sub = () =>
    run(root, ["get", "--slug", "demo", "--sub", "sub-a"]).out.state
  expect(sub()).toMatchObject({
    issue: "PROJ-12",
    ticket: "backlog",
    vcs: "gitlab"
  })
  // 親の設定を途中で変えると、サブにも同じ値が当たる
  expect(set("backlog", "github").code).toBe(0)
  expect(sub()).toMatchObject({ ticket: "backlog", vcs: "github" })
})

test("mark-ask --sub はサブの state だけを awaiting_human にし、resume --sub で戻る", () => {
  const root = withSubWorktree()
  expect(run(root, ["start-phase", "workflow", "--slug", "demo"]).code).toBe(0)
  const sub = ["--slug", "demo", "--sub", "sub-a"]
  expect(run(root, ["start-phase", "design", ...sub]).code).toBe(0)
  const ask = run(root, ["mark-ask", "design", ...sub])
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

test("subs は、ask があるサブを人の判断待ちにし、nextReset を返す", () => {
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
  expect(subUpdate(root, "sub-a", ["--branch", `${BRANCH}.r1`]).code).toBe(0)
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
  expect(bad.err).toMatch(/を通した後にコミットがある/)
})

test("pass-gate --sub のコード系のゲートは、サブの worktree の HEAD を passedHead に記録する", () => {
  const root = withSubWorktree()
  const wt = path.join(root, WT)
  passSubPhases(root, "sub-a", ["design", "test-spec", "dev-plan"])
  expect(run(root, ["start-phase", "test-code", ...SUB]).code).toBe(0)
  commitFiles(wt, ["tests/a.test.ts"], "test")
  commitFiles(root, ["src/main-only.ts"], "main")
  const ok = run(root, ["pass-gate", "test-code", ...SUB])
  expect(ok.code, ok.err).toBe(0)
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
  const write = run(root, ["mark-ask", "review", ...SUB])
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
    run(root, ["mark-ask", "design", ...SUB])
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

test("subs は、フェーズの欠けたサブの state を broken として返す", () => {
  const root = parentRun({ "base-branch": "main" })
  expect(subAdd(root, "sub-a").code).toBe(0)
  editSub(root, "sub-a", (st) => {
    ;(st.phases as Record<string, unknown>).design = null
  })
  expect(subs(root)[0]).toMatchObject({ stage: "broken", ready: false })
  const broken = run(root, ["get", ...SUB])
  expect(broken.code).toBe(1)
  expect(broken.err).toMatch(/サブの state を読めません/)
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
  const r = run(root, ["pass-gate", "workflow", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/マージしていないサブ intent があります: sub-a/)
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

// code 系のフェーズのゲートを、サブの worktree にコミットを積んでから通す
function gateSubCode(root: string, phase: string) {
  commitFiles(wtOf(root), [`src/${phase}.ts`], phase)
  return run(root, ["pass-gate", phase, ...SUB])
}

test("sub-reset は、人の答えを待つフェーズがあるサブを作り直さず、resume --sub を案内する", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  editSub(root, "sub-a", (st) => {
    st.phases["fix-loop"].status = "awaiting_human"
    st.status = "awaiting_human"
  })
  const r = subReset(root, "fix-loop")
  expect(r.code).toBe(1)
  expect(r.err).toContain("resume --slug demo --sub sub-a")
  expect(readSub(root, "sub-a").phases["fix-loop"].status).toBe(
    "awaiting_human"
  )
})

test("skip-phase test-code --sub は HEAD を記録し、start-phase implement と sub-reset --from implement がそのまま働く", () => {
  const root = withSubWorktree()
  const wt = wtOf(root)
  git(root, "branch", "-f", "codiel/demo")
  passSubWithHead(root, ["design", "dev-plan"])
  for (const ph of ["test-spec", "test-code"]) {
    const skip = run(root, ["skip-phase", ph, ...SUB, "--reason", "理由"])
    expect(skip.code, skip.err).toBe(0)
  }
  expect(readSub(root, "sub-a").phases["test-code"].passedHead).toBe(
    git(wt, "rev-parse", "HEAD")
  )
  const start = run(root, ["start-phase", "implement", ...SUB])
  expect(start.code, start.err).toBe(0)
  const r = subReset(root, "implement")
  expect(r.code, r.err).toBe(0)
  expect(readSub(root, "sub-a").phases["test-code"].verdict).toBe("SKIPPED")
})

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
  for (const ph of ["intent-sync", "triage", "adjust", "finalize"])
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
  git(wt, "switch", "-q", "-c", `${BRANCH}.r1`)
  expect(subUpdate(root, "sub-a", ["--branch", `${BRANCH}.r1`]).code).toBe(0)
  expect(subReset(root, "implement").code).toBe(0)
  const st = readSub(root, "sub-a")
  expect(st.branch).toBe(`${BRANCH}.r1`)
  expect(st.rebaseHead).toBe(git(wt, "rev-parse", "HEAD"))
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
      summary: "前の回"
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
  expect(r.err).toMatch(/を通した後にコミットがある/)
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
  expect(after.subs?.[0]).toStrictEqual(before.subs?.[0])
  const { subs: _a, updatedAt: _u1, ...restAfter } = after
  const { subs: _b, updatedAt: _u2, ...restBefore } = before
  expect(restAfter).toStrictEqual(restBefore)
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
  expect(r.err).toMatch(/を通した後にコミットがある/)
})

test("sub-reset は、worktree のブランチが進みの表の branch と違うと拒否する", () => {
  const root = prSub()
  git(wtOf(root), "switch", "-q", "-c", `${BRANCH}.r1`)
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
  git(wt, "checkout", "-q", "-b", `${BRANCH}.r1`, base)
  git(wt, "cherry-pick", oldHead)
  expect(
    subUpdate(root, "sub-a", ["--branch", `${BRANCH}.r1`, "--base", base]).code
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
  expect(readSub(root, "sub-a").phases["fix-loop"].status).toBe("pending")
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
})

test("skip-phase fix-loop --sub は、前のゲートの後に評価していないコミットがあると拒否する", () => {
  const root = prSub()
  passSubWithHead(root, ["review"])
  const skip = () =>
    run(root, ["skip-phase", "fix-loop", ...SUB, "--reason", "high なし"])
  commitFiles(wtOf(root), ["src/evil.ts"], "evil")
  const r = skip()
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/を通した後にコミットがある/)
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
