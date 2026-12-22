import { expect, test } from "bun:test"
import fs from "node:fs"
import {
  commitFiles,
  git,
  init,
  latestState,
  passGate,
  passThrough,
  run,
  statePath,
  tmpProject,
  UNTIL_PR,
  UNTIL_REVIEW
} from "./helpers/codiel-state-fixtures.js"

test("test-code が passed でないと start-phase implement が失敗し、pass-gate test-code の後に開始できる", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, 5))
  const pending = run(root, ["start-phase", "implement", "--slug", "demo"])
  expect(pending.code).toBe(1)
  expect(pending.err).toMatch(/前フェーズが未完了です: test-code\(pending\)/)
  expect(run(root, ["start-phase", "test-code", "--slug", "demo"]).code).toBe(0)
  const inProgress = run(root, ["start-phase", "implement", "--slug", "demo"])
  expect(inProgress.code).toBe(1)
  expect(inProgress.err).toMatch(/test-code\(in_progress\)/)
  const complete = run(root, ["complete-phase", "test-code", "--slug", "demo"])
  expect(complete.code).toBe(1)
  expect(complete.err).toMatch(/ゲート対象フェーズです/)
  expect(passGate(root, "test-code").code).toBe(0)
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
})

test("skip-phase test-spec と test-code は軽量でない run でも通り、test-code だけが passedHead を持つ", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, 3))
  const skip = (ph: string) =>
    run(root, ["skip-phase", ph, "--slug", "demo", "--reason", "理由"])
  expect(skip("test-spec").code).toBe(0)
  expect(skip("dev-plan").err).toMatch(/dev-plan はスキップできません/)
  passThrough(root, "demo", ["dev-plan"])
  const r = skip("test-code")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases["test-spec"].passedHead).toBeUndefined()
  expect(r.out.state.phases["test-code"]).toMatchObject({
    status: "passed",
    verdict: "SKIPPED",
    note: "理由",
    passedHead: git(root, "rev-parse", "HEAD")
  })
  commitFiles(root, ["src/after-skip.ts"], "after skip")
  const bad = run(root, ["start-phase", "implement", "--slug", "demo"])
  expect(bad.code).toBe(1)
  expect(bad.err).toMatch(/test-code を通した後にコミットがある/)
})

test("skip-phase test-code は、前のゲートの後のコードのコミットがあると拒否する", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, 5))
  commitFiles(root, ["src/after-gate.ts"], "after gate")
  const r = run(root, [
    "skip-phase",
    "test-code",
    "--slug",
    "demo",
    "--reason",
    "理由"
  ])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/文書のフェーズの成果物のほかのファイル/)
})

test("skip-phase test-code は rebaseHead を使い終え、implement を開始できる", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, 5))
  const state = latestState(root, "demo")
  state.rebaseHead = git(root, "rev-parse", "HEAD")
  fs.writeFileSync(statePath(root, "demo"), JSON.stringify(state))
  commitFiles(root, ["docs/intents/domains/a.md"], "doc")
  const step = (...args: string[]) => run(root, [...args, "--slug", "demo"])
  expect(step("skip-phase", "test-code", "--reason", "理由").code).toBe(0)
  const r = step("start-phase", "implement")
  expect(r.code, r.err).toBe(0)
})

test("intent-sync は pass-gate で通し、通るまで pr を開始できない", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, -1))
  const early = run(root, ["start-phase", "pr", "--slug", "demo"])
  expect(early.code).toBe(1)
  expect(early.err).toMatch(/intent-sync/)
  expect(run(root, ["start-phase", "intent-sync", "--slug", "demo"]).code).toBe(
    0
  )
  const complete = run(root, [
    "complete-phase",
    "intent-sync",
    "--slug",
    "demo"
  ])
  expect(complete.code).toBe(1)
  expect(complete.err).toMatch(/ゲート対象フェーズです/)
  const gate = passGate(root, "intent-sync")
  expect(gate.code).toBe(0)
  expect(run(root, ["start-phase", "pr", "--slug", "demo"]).code).toBe(0)
})

test("start-phase は前ステージ未passedなら失敗する", () => {
  const root = tmpProject()
  init(root)
  const r = run(root, ["start-phase", "design", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/intent/)
})

test("GATEDフェーズは pass-gate でのみ passed になり、verdict と評価の記録を持たない", () => {
  const root = tmpProject()
  init(root)
  run(root, ["start-phase", "intent", "--slug", "demo"])
  let r = run(root, ["complete-phase", "intent", "--slug", "demo"])
  expect(r.code).toBe(1) // GATED に complete-phase は使えない
  r = passGate(root, "intent")
  expect(r.code).toBe(0)
  expect(r.out.state.phases.intent.status).toBe("passed")
  expect(r.out.state.phases.intent.verdict).toBeNull()
  expect("evaluationId" in r.out.state.phases.intent).toBe(false)
})

test("pass-gate は無くなったフラグ(--evaluation-id・--verdict・--human-approved・--jev-approved)を拒否し、フェーズを通さない", () => {
  const root = tmpProject()
  init(root)
  run(root, ["start-phase", "intent", "--slug", "demo"])
  for (const flag of [
    ["--evaluation-id", "ev1"],
    ["--verdict", "PROCEED"],
    ["--human-approved"],
    ["--jev-approved"]
  ]) {
    const r = run(root, ["pass-gate", "intent", "--slug", "demo", ...flag])
    expect(r.code, flag[0]).toBe(1)
    expect(r.err, flag[0]).toContain(`${flag[0]} は 1.4 で無くなりました`)
  }
  expect(
    run(root, ["get", "--slug", "demo"]).out.state.phases.intent.status
  ).toBe("in_progress")
})

test("並列ステージ(test-spec/dev-plan)は design passed 後に両方 start できる", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", ["intent", "discuss", "design"])
  expect(run(root, ["start-phase", "test-spec", "--slug", "demo"]).code).toBe(0)
  expect(run(root, ["start-phase", "dev-plan", "--slug", "demo"]).code).toBe(0)
  // 片方だけ passed では implement に進めない
  passGate(root, "test-spec")
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(1)
})

test("discuss は intent passed 後に start でき、complete-phase で passed になる(pass-gate は拒否)", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", ["intent"])
  expect(run(root, ["start-phase", "discuss", "--slug", "demo"]).code).toBe(0)
  const rGate = passGate(root, "discuss")
  expect(rGate.code).toBe(1)
  expect(rGate.err).toMatch(/ゲート対象フェーズではありません/)
  const r = run(root, ["complete-phase", "discuss", "--slug", "demo"])
  expect(r.code).toBe(0)
  expect(r.out.state.phases.discuss.status).toBe("passed")
})

test("design は discuss が passed になるまで start できない", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", ["intent"])
  const r = run(root, ["start-phase", "design", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/discuss/)
})

test("不正なフェーズ名は complete-phase・mark-ask・record-attempt・skip-phase・start-phase で拒否される", () => {
  const root = tmpProject()
  init(root)
  for (const args of [
    ["complete-phase", "bogus"],
    ["mark-ask", "bogus"],
    ["record-attempt", "bogus"],
    ["skip-phase", "bogus", "--reason", "理由"],
    ["start-phase", "init"]
  ]) {
    const r = run(root, [...args, "--slug", "demo"])
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/不正なフェーズ/)
  }
})

// --- 軽量の経路 ---

test("軽量の run は discuss と design を skip でき、続けて test-spec と dev-plan を開始できる", () => {
  const root = tmpProject()
  init(root, "demo", { scale: "light" })
  passThrough(root, "demo", ["intent"])
  for (const ph of ["discuss", "design"]) {
    const r = run(root, [
      "skip-phase",
      ph,
      "--slug",
      "demo",
      "--reason",
      "軽量"
    ])
    expect(r.code).toBe(0)
    expect(r.out.state.phases[ph].status).toBe("passed")
    expect(r.out.state.phases[ph].verdict).toBe("SKIPPED")
    expect(r.out.state.phases[ph].note).toBe("軽量")
  }
  expect(run(root, ["start-phase", "test-spec", "--slug", "demo"]).code).toBe(0)
  expect(run(root, ["start-phase", "dev-plan", "--slug", "demo"]).code).toBe(0)
})

test("標準の run では discuss と design の skip が失敗する", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", ["intent"])
  const discuss = run(root, [
    "skip-phase",
    "discuss",
    "--slug",
    "demo",
    "--reason",
    "理由"
  ])
  expect(discuss.code).toBe(1)
  expect(discuss.err).toMatch(/scale が light の run だけ/)
  passThrough(root, "demo", ["discuss"])
  const design = run(root, [
    "skip-phase",
    "design",
    "--slug",
    "demo",
    "--reason",
    "理由"
  ])
  expect(design.code).toBe(1)
  expect(design.err).toMatch(/scale が light の run だけ/)
  expect(
    run(root, ["get", "--slug", "demo"]).out.state.phases.design.status
  ).toBe("pending")
})

test("skip-phase fix-loop は review まで passed なら passed/verdict SKIPPED にでき、続けて triage を start できる", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_REVIEW)
  const r = run(root, [
    "skip-phase",
    "fix-loop",
    "--slug",
    "demo",
    "--reason",
    "critical/high ゼロ"
  ])
  expect(r.code).toBe(0)
  expect(r.out.state.phases["fix-loop"].status).toBe("passed")
  expect(r.out.state.phases["fix-loop"].verdict).toBe("SKIPPED")
  expect(r.out.state.phases["fix-loop"].note).toBe("critical/high ゼロ")
  expect(run(root, ["start-phase", "triage", "--slug", "demo"]).code).toBe(0)
})

test("skip-phase は SKIPPABLE 以外のフェーズと --reason の省略で失敗する", () => {
  const root = tmpProject()
  init(root, "demo", { scale: "light" })
  const notSkippable = run(root, [
    "skip-phase",
    "implement",
    "--slug",
    "demo",
    "--reason",
    "理由"
  ])
  expect(notSkippable.code).toBe(1)
  expect(notSkippable.err).toMatch(/スキップできません/)
  passThrough(root, "demo", ["intent"])
  const noReason = run(root, ["skip-phase", "discuss", "--slug", "demo"])
  expect(noReason.code).toBe(1)
  expect(noReason.err).toMatch(/--reason が必要です/)
})

test("skip-phase fix-loop は review が passed でない状態では失敗する", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", [...UNTIL_PR, "pr"])
  run(root, ["start-phase", "review", "--slug", "demo"]) // review は in_progress のまま
  const r = run(root, [
    "skip-phase",
    "fix-loop",
    "--slug",
    "demo",
    "--reason",
    "理由"
  ])
  expect(r.code).toBe(1)
})

// --- 文書だけで終える run ---
