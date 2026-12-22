// 1.3 で始めた run の state(raguelContract・raguelRunId・評価の記録を持つ)を 1.4 の codiel-state が
// そのまま続けられることを確かめる。Raguel の記録は置かない

import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  git,
  init,
  latestState,
  passThrough,
  run,
  statePath,
  tmpProject,
  UNTIL_PR
} from "./helpers/codiel-state-fixtures.js"

type Json = Record<string, unknown>

// 1.3 の init が書いた形に、Raguel の項目を足す。phases は評価の ID と判定を持たせる
function as13(
  root: string,
  slug = "demo",
  edit: (st: Json) => void = () => {}
) {
  const p = statePath(root, slug)
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  st.raguelContract = 2
  st.raguelRunId = slug
  st.approvedStops = ["ev-approved"]
  st.rewoundEvaluations = ["ev-rewound"]
  for (const ph of Object.values(st.phases) as Json[]) {
    ph.evaluationId = ph.status === "passed" ? "ev-old" : null
    if (ph.status === "passed" && ph.verdict === null) ph.verdict = "PROCEED"
  }
  edit(st)
  fs.writeFileSync(p, JSON.stringify(st, null, 2))
}

function ownerOf(root: string) {
  return JSON.parse(fs.readFileSync(statePath(root, "demo"), "utf8"))
}

test("1.3 の run は、Raguel の項目を読み飛ばして pass-gate で次のフェーズへ進める", () => {
  const root = tmpProject()
  init(root)
  run(root, ["start-phase", "intent", "--slug", "demo"])
  as13(root)
  const r = run(root, ["pass-gate", "intent", "--slug", "demo"])
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases.intent.status).toBe("passed")
  expect(run(root, ["start-phase", "discuss", "--slug", "demo"]).code).toBe(0)
  expect(run(root, ["get", "--slug", "demo"]).code).toBe(0)
})

test("raguelContract を持たない run も、pass-gate を通せる", () => {
  const root = tmpProject()
  init(root)
  run(root, ["start-phase", "intent", "--slug", "demo"])
  as13(root, "demo", (st) => {
    delete st.raguelContract
  })
  const r = run(root, ["pass-gate", "intent", "--slug", "demo"])
  expect(r.code, r.err).toBe(0)
})

test("Raguel の ASK で awaiting_human になった run は、resume で同じフェーズから再開し、pass-gate で通せる", () => {
  const root = tmpProject()
  init(root)
  run(root, ["start-phase", "intent", "--slug", "demo"])
  as13(root, "demo", (st) => {
    st.status = "awaiting_human"
    Object.assign((st.phases as Record<string, Json>).intent, {
      status: "awaiting_human",
      verdict: "ASK",
      evaluationId: "ev-ask",
      askKind: "raguel"
    })
  })
  const resumed = run(root, ["resume", "--slug", "demo"])
  expect(resumed.code, resumed.err).toBe(0)
  expect(resumed.out.state.status).toBe("active")
  expect(resumed.out.state.phase).toBe("intent")
  expect(resumed.out.state.phases.intent.status).toBe("in_progress")
  const gate = run(root, ["pass-gate", "intent", "--slug", "demo"])
  expect(gate.code, gate.err).toBe(0)
  expect(gate.out.state.phases.intent.status).toBe("passed")
  // 通したフェーズに、ASK の判定を持ち越さない
  expect(gate.out.state.phases.intent.verdict).toBeNull()
})

test("Raguel の STOP で awaiting_human になった run は、裁定の記録なしに resume して pass-gate で通せる", () => {
  const root = tmpProject()
  init(root)
  run(root, ["start-phase", "intent", "--slug", "demo"])
  as13(root, "demo", (st) => {
    st.status = "awaiting_human"
    Object.assign((st.phases as Record<string, Json>).intent, {
      status: "awaiting_human",
      verdict: "STOP",
      evaluationId: "ev-stop",
      askKind: "raguel"
    })
  })
  expect(run(root, ["resume", "--slug", "demo"]).code).toBe(0)
  const gate = run(root, ["pass-gate", "intent", "--slug", "demo"])
  expect(gate.code, gate.err).toBe(0)
  expect(run(root, ["start-phase", "discuss", "--slug", "demo"]).code).toBe(0)
})

// run ブランチの上で implement を始めた run
function implementRun(): string {
  const root = tmpProject()
  fs.writeFileSync(path.join(root, ".gitignore"), ".codiel/\n")
  git(root, "add", ".gitignore")
  git(root, "commit", "-q", "-m", "ignore")
  expect(init(root).code).toBe(0)
  git(root, "switch", "-q", "-c", "codiel/demo")
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
  return root
}

test("stopReason が raguel-stop で止まった run は、--human-approved なしに reopen で同じフェーズから再開できる", () => {
  const root = implementRun()
  as13(root, "demo", (st) => {
    Object.assign((st.phases as Record<string, Json>).implement, {
      verdict: "STOP",
      evaluationId: "ev-stop",
      askKind: "raguel"
    })
  })
  expect(
    run(root, ["stop", "--slug", "demo", "--reason", "raguel-stop"]).code
  ).toBe(0)
  const r = run(root, ["reopen", "--slug", "demo"])
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.status).toBe("active")
  expect(r.out.state.phase).toBe("implement")
  expect(r.out.state.phases.implement.status).toBe("pending")
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
  const gate = run(root, ["pass-gate", "implement", "--slug", "demo"])
  expect(gate.code, gate.err).toBe(0)
  // 戻したフェーズの記録は、1.4 の形の新しい state に置き換わる
  expect("evaluationId" in latestState(root, "demo").phases.implement).toBe(
    false
  )
})

test("1.3 の Workflow モードの run は、サブの Raguel の項目を読み飛ばし、人の答えを待つサブは resume --sub を案内して外さない", () => {
  const root = tmpProject()
  init(root, "demo", {}, ["--mode", "workflow"])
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
  as13(root, "demo", (st) => {
    Object.assign((st.subs as Json[])[0], {
      raguelRunId: "demo.s1",
      approvedStops: ["ev-approved"]
    })
  })
  const subStatePath = path.join(
    root,
    ".codiel/runs/demo/subs/sub-a/state.json"
  )
  const sub = JSON.parse(fs.readFileSync(subStatePath, "utf8"))
  sub.raguelRunId = "demo.s1"
  sub.raguelContract = 2
  Object.assign(sub.phases.design, {
    status: "awaiting_human",
    verdict: "STOP",
    evaluationId: "ev-sub-stop",
    askKind: "raguel"
  })
  fs.writeFileSync(subStatePath, JSON.stringify(sub))
  const list = run(root, ["subs", "--slug", "demo"])
  expect(list.code, list.err).toBe(0)
  expect(list.out.subs[0]).toMatchObject({ slug: "sub-a", needsHuman: true })
  const dropped = run(root, ["sub-drop", "--slug", "demo", "--sub", "sub-a"])
  expect(dropped.code).toBe(1)
  expect(dropped.err).toContain("resume --slug demo --sub sub-a")
  expect(ownerOf(root).subs[0].dropped).toBeUndefined()
})

test("1.3 の run の文書のフェーズの後の連続性は、評価の記録なしに成果物のパスだけを許す", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", ["intent", "discuss", "design", "test-spec"])
  as13(root)
  fs.mkdirSync(path.join(root, "docs/codiel/tests/units/demo"), {
    recursive: true
  })
  fs.writeFileSync(
    path.join(root, "docs/codiel/tests/units/demo/spec.md"),
    "spec\n"
  )
  git(root, "add", "-A")
  git(root, "commit", "-q", "-m", "spec")
  expect(run(root, ["start-phase", "dev-plan", "--slug", "demo"]).code).toBe(0)
  fs.mkdirSync(path.join(root, "src"), { recursive: true })
  fs.writeFileSync(path.join(root, "src/extra.ts"), "x\n")
  git(root, "add", "-A")
  git(root, "commit", "-q", "-m", "product")
  const r = run(root, ["pass-gate", "dev-plan", "--slug", "demo"])
  expect(r.code, r.err).toBe(0)
  const again = run(root, ["start-phase", "test-code", "--slug", "demo"])
  expect(again.code).toBe(1)
  expect(again.err).toContain("src/extra.ts")
})

test("1.3 の run の integration は、読むときに ticket と vcs に直り、書き込みで置き換わる", () => {
  for (const [integration, service] of [
    ["github", "github"],
    ["local", "none"],
    // integration を持たない 1.0.x の run
    [undefined, "github"]
  ]) {
    const root = tmpProject()
    init(root)
    const p = statePath(root, "demo")
    const old = JSON.parse(fs.readFileSync(p, "utf8"))
    delete old.ticket
    delete old.vcs
    fs.writeFileSync(p, JSON.stringify({ ...old, integration }))
    const got = run(root, ["get", "--slug", "demo"]).out.state
    expect(got).toMatchObject({ ticket: service, vcs: service })
    expect("integration" in got).toBe(false)
    expect(run(root, ["start-phase", "intent", "--slug", "demo"]).code).toBe(0)
    const saved = JSON.parse(fs.readFileSync(p, "utf8"))
    expect(saved).toMatchObject({ ticket: service, vcs: service })
    expect("integration" in saved).toBe(false)
  }
})

test("1.3 のサブの state は、親の ticket と vcs で読む", () => {
  const root = tmpProject()
  init(root, "demo", { mode: "workflow" })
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
  const parent = statePath(root, "demo")
  const sub = path.join(path.dirname(parent), "subs/sub-a/state.json")
  // 親とサブの値が食い違っていても、親の値を使う
  for (const [p, integration] of [
    [parent, "local"],
    [sub, "github"]
  ]) {
    const st = JSON.parse(fs.readFileSync(p, "utf8"))
    delete st.ticket
    delete st.vcs
    fs.writeFileSync(p, JSON.stringify({ ...st, integration }))
  }
  const got = run(root, ["get", "--slug", "demo", "--sub", "sub-a"]).out.state
  expect(got).toMatchObject({ ticket: "none", vcs: "none" })
  expect("integration" in got).toBe(false)
})
