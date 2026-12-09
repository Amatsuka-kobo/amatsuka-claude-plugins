import fs from "node:fs"
import { expect, test } from "vitest"
import type { RunState } from "../codiel-state.js"
import {
  commitFiles,
  git,
  init,
  latestState,
  passThrough,
  recordEvaluation,
  run,
  statePath,
  tmpProject
} from "./helpers/codiel-state-fixtures.js"

const INTENT = "docs/intents/2026-09-27-demo.md"
const MODE_SKIPPED = [
  "design",
  "test-spec",
  "dev-plan",
  "test-code",
  "implement"
]

// Workflow モードの親 run を、discuss まで通し、サブ intent を 1 件登録した状態にする
function workflowRun(): string {
  const root = tmpProject()
  expect(init(root, "demo", {}, ["--mode", "workflow"]).code).toBe(0)
  passThrough(root, "demo", ["intent", "discuss"])
  expect(
    run(root, [
      "sub-add",
      "--slug",
      "demo",
      "--sub",
      "sub-a",
      "--intent",
      "docs/intents/2026-09-27-sub-a.md",
      "--scale",
      "standard"
    ]).code
  ).toBe(0)
  return root
}

// 全サブ intent を、親ブランチへマージ済みにする
function mergeSubs(root: string): void {
  editState(root, (st) => {
    for (const sub of st.subs ?? []) sub.merged = true
  })
}

function startWorkflow(root: string) {
  return run(root, ["start-phase", "workflow", "--slug", "demo"])
}

// state を直接書き換える(1.1.x が書いた形や、前の try から引き継いだ状態を作る)
function editState(root: string, edit: (st: RunState) => void, tryN = 1): void {
  const p = statePath(root, "demo", tryN)
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  edit(st)
  fs.writeFileSync(p, JSON.stringify(st))
}

test("init は mode を standard にし、workflow を SKIPPED で通す", () => {
  const root = tmpProject()
  const st = init(root).out.state
  expect(st.mode).toBe("standard")
  expect(st.phases.workflow).toMatchObject({
    status: "passed",
    verdict: "SKIPPED"
  })
  expect(st.phases.design.status).toBe("pending")
})

test("init --mode workflow は design から implement までを SKIPPED で通し、workflow を pending にする", () => {
  const root = tmpProject()
  const r = init(root, "demo", {}, ["--mode", "workflow"])
  expect(r.code).toBe(0)
  const st = r.out.state
  expect(st.mode).toBe("workflow")
  expect(st.phases.workflow.status).toBe("pending")
  for (const ph of MODE_SKIPPED)
    expect(st.phases[ph], ph).toMatchObject({
      status: "passed",
      verdict: "SKIPPED"
    })
  expect(st.phases["test-loop"].status).toBe("pending")
})

test("init は不正な --mode を拒否する", () => {
  const root = tmpProject()
  const r = init(root, "demo", {}, ["--mode", "sub"])
  expect(r.code).toBe(1)
})

test("workflow のキーと mode の無い state でも、標準の run を続けられる", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", ["intent", "discuss"])
  editState(root, (st) => {
    delete st.mode
    delete st.phases.workflow
  })
  const r = run(root, ["start-phase", "design", "--slug", "demo"])
  expect(r.code).toBe(0)
  expect(r.out.state.phases.workflow).toMatchObject({
    status: "passed",
    verdict: "SKIPPED"
  })
})

test("try-2 以降の init は、--mode を省くと前の try の mode を引き継ぐ", () => {
  const root = tmpProject()
  init(root, "demo", { "base-branch": "main" }, ["--mode", "workflow"])
  run(root, ["stop", "--slug", "demo", "--reason", "x"])
  const r = init(root, "demo", { "base-branch": "main" })
  expect(r.code).toBe(0)
  expect(r.out.state.try).toBe(2)
  expect(r.out.state.mode).toBe("workflow")
  expect(r.out.state.phases.implement.verdict).toBe("SKIPPED")
})

test("start-phase workflow は、intent のゲートの後のコミットが discuss の文書と intent 文書だけなら通り、startHead を記録する", () => {
  const root = workflowRun()
  commitFiles(
    root,
    [
      "docs/codiel/runs/demo/agenda.md",
      "docs/codiel/runs/demo/discussion.md",
      INTENT
    ],
    "discuss"
  )
  const r = startWorkflow(root)
  expect(r.code).toBe(0)
  expect(r.out.state.phases.workflow.startHead).toBe(
    git(root, "rev-parse", "HEAD")
  )
})

test("start-phase workflow は、intent のゲートの後にほかのファイルのコミットがあると拒否する", () => {
  const root = workflowRun()
  commitFiles(root, ["src/a.ts"], "code")
  const r = startWorkflow(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/ほかのファイルのコミットがある/)
  expect(r.err).toMatch(/src\/a\.ts/)
})

test("try-2 以降の start-phase workflow は、carry-over のゲートの後のコードのコミットを拒否する", () => {
  const root = workflowRun()
  const passed = git(root, "rev-parse", "HEAD")
  // carry-over のゲートを通した状態にする
  editState(root, (st) => {
    Object.assign(st.phases["carry-over"], {
      status: "passed",
      verdict: "PROCEED",
      passedHead: passed
    })
  })
  commitFiles(root, ["docs/codiel/runs/demo/discussion.md"], "discuss")
  expect(startWorkflow(root).code).toBe(0)
  editState(root, (st) => {
    st.phases.workflow.status = "pending"
    delete st.phases.workflow.startHead
  })
  commitFiles(root, ["src/carried.ts"], "code")
  const r = startWorkflow(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/src\/carried\.ts/)
})

test("start-phase workflow は、直前のゲートの HEAD が今の HEAD の祖先でないと拒否する", () => {
  const root = workflowRun()
  const main = git(root, "rev-parse", "--abbrev-ref", "HEAD")
  git(root, "checkout", "-q", "--orphan", "other")
  git(root, "commit", "-q", "--allow-empty", "-m", "other")
  const other = git(root, "rev-parse", "HEAD")
  git(root, "checkout", "-q", main)
  editState(root, (st) => {
    Object.assign(st.phases["carry-over"], {
      status: "passed",
      verdict: "PROCEED",
      passedHead: other
    })
  })
  const r = startWorkflow(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/祖先ではありません/)
})

test("Workflow モードの start-phase test-loop は、workflow のゲートの HEAD と照らす", () => {
  const root = workflowRun()
  mergeSubs(root)
  passThrough(root, "demo", ["workflow"])
  expect(latestState(root, "demo").phases.workflow.passedHead).toBe(
    git(root, "rev-parse", "HEAD")
  )
  commitFiles(root, ["src/late.ts"], "late")
  const bad = run(root, ["start-phase", "test-loop", "--slug", "demo"])
  expect(bad.code).toBe(1)
  expect(bad.err).toMatch(/評価の後にコミットがある/)
  expect(bad.err).toMatch(/workflow/)
})

test("Workflow モードの start-phase test-loop は、workflow のゲートの後にコミットが無ければ通る", () => {
  const root = workflowRun()
  mergeSubs(root)
  passThrough(root, "demo", ["workflow"])
  expect(run(root, ["start-phase", "test-loop", "--slug", "demo"]).code).toBe(0)
})

test("標準の run では、start-phase workflow を SKIPPED のため拒否する", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", ["intent", "discuss"])
  const r = startWorkflow(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/passed のため開始できません/)
})

test("close は、モードに合わないために SKIPPED で通したフェーズを進めたフェーズに数えない", () => {
  for (const mode of ["standard", "workflow"]) {
    const root = tmpProject()
    expect(
      init(root, "demo", {}, ["--mode", mode, "--intent-only"]).code,
      mode
    ).toBe(0)
    run(root, ["start-phase", "intent", "--slug", "demo"])
    recordEvaluation(root, "demo", "intent", "PROCEED", "e-intent")
    expect(
      run(root, [
        "pass-gate",
        "intent",
        "--slug",
        "demo",
        "--evaluation-id",
        "e-intent",
        "--verdict",
        "PROCEED"
      ]).code,
      mode
    ).toBe(0)
    const r = run(root, ["close", "--slug", "demo"])
    expect(r.code, mode).toBe(0)
    expect(r.out.state.status).toBe("completed")
  }
})

test("start-phase workflow は、サブ intent が 1 件も登録されていないと拒否する", () => {
  const root = tmpProject()
  init(root, "demo", {}, ["--mode", "workflow"])
  passThrough(root, "demo", ["intent", "discuss"])
  const r = startWorkflow(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/サブ intent が 1 件も登録されていません/)
})

test("start-phase workflow は、HEAD を記録して通したゲートが無いと拒否する", () => {
  const root = workflowRun()
  editState(root, (st) => {
    delete st.phases.intent.passedHead
  })
  commitFiles(root, ["src/unevaluated.ts"], "code")
  const r = startWorkflow(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/HEAD を記録して通したゲートがありません/)
})

test("一覧に無い mode を持つ state でも、close は例外で落ちない", () => {
  const root = tmpProject()
  init(root, "demo", {}, ["--intent-only"])
  editState(root, (st) => {
    ;(st as { mode?: string }).mode = "future"
  })
  const r = run(root, ["close", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).not.toMatch(/TypeError/)
})
