import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  GATED,
  PHASES,
  SKIPPABLE,
  STAGES,
  stoppedAdjustRuns
} from "../codiel-state.js"
import {
  commitFiles,
  git,
  init,
  latestState,
  passGate,
  passThrough,
  run,
  statePath,
  stepAdd,
  tmpProject,
  UNTIL_FINALIZE,
  UNTIL_PR,
  withAdjustEnv
} from "./helpers/codiel-state-fixtures.js"

const INTENT = "docs/intents/2026-09-27-demo.md"

// .codiel を git に無視させて作業ツリーを片付け、run ブランチの上で始めた run
function branchRun(extra: Record<string, string | null> = {}): string {
  const root = tmpProject()
  fs.writeFileSync(path.join(root, ".gitignore"), ".codiel/\n")
  git(root, "add", ".gitignore")
  git(root, "commit", "-q", "-m", "ignore")
  expect(init(root, "demo", extra).code).toBe(0)
  git(root, "switch", "-q", "-c", "codiel/demo")
  return root
}

// triage まで通した run
function triageRun(): string {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_FINALIZE)
  return root
}

// triage の後の adjust に入った run
function adjustRun(): string {
  const root = triageRun()
  expect(run(root, ["adjust-start", "--slug", "demo"]).code).toBe(0)
  return root
}

const start = (root: string) => run(root, ["adjust-start", "--slug", "demo"])
const end = (root: string, ...extra: string[]) =>
  run(root, ["adjust-end", "--slug", "demo", ...extra])
const startPhase = (root: string, phase: string) =>
  run(root, ["start-phase", phase, "--slug", "demo"])
const headOf = (root: string) => git(root, "rev-parse", "HEAD")
const reopen = (root: string, ...args: string[]) =>
  run(root, ["reopen", "--slug", "demo", ...args])

test("STAGES は triage の後に adjust、その後に finalize を置き、adjust はゲートもスキップも持たない", () => {
  const flat = STAGES.flat()
  expect(flat.slice(-3)).toStrictEqual(["triage", "adjust", "finalize"])
  expect(PHASES).toContain("adjust")
  expect(GATED.has("adjust")).toBe(false)
  expect(SKIPPABLE.has("adjust")).toBe(false)
})

test("start-phase・complete-phase・skip-phase は adjust を拒み、adjust-start と adjust-end を案内する", () => {
  const root = triageRun()
  const s = run(root, ["start-phase", "adjust", "--slug", "demo"])
  expect(s.code).toBe(1)
  expect(s.err).toContain("adjust-start")
  const skip = run(root, [
    "skip-phase",
    "adjust",
    "--slug",
    "demo",
    "--reason",
    "x"
  ])
  expect(skip.code).toBe(1)
  expect(skip.err).toContain("adjust-start")
  expect(start(root).code).toBe(0)
  const c = run(root, ["complete-phase", "adjust", "--slug", "demo"])
  expect(c.code).toBe(1)
  expect(c.err).toContain("adjust-end")
  expect(latestState(root, "demo").phases.adjust.status).toBe("in_progress")
})

test("adjust-start は triage の後の adjust に入り、run を awaiting_human にして起点を記録する", () => {
  const root = triageRun()
  const head = git(root, "rev-parse", "HEAD")
  const r = start(root)
  expect(r.code, r.err).toBe(0)
  const st = r.out.state
  expect(st.status).toBe("awaiting_human")
  expect(st.phase).toBe("adjust")
  expect(st.phases.adjust.status).toBe("in_progress")
  expect(st.adjust).toMatchObject({
    from: "adjust",
    fromRunStatus: "active",
    fromPhaseStatus: "pending",
    startHead: head
  })
  expect(st.adjust.startTree).toBeUndefined()
  expect(typeof st.adjust.at).toBe("string")
  const again = start(root)
  expect(again.code).toBe(1)
  expect(again.err).toContain("adjust-end")
})

test("adjust-start は進行中のフェーズの割り込みとして入り、フェーズの status を変えない", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR)
  expect(run(root, ["start-phase", "pr", "--slug", "demo"]).code).toBe(0)
  const r = start(root)
  expect(r.code, r.err).toBe(0)
  const st = r.out.state
  expect(st.status).toBe("awaiting_human")
  expect(st.phase).toBe("pr")
  expect(st.phases.pr.status).toBe("in_progress")
  expect(st.adjust).toMatchObject({
    from: "pr",
    fromRunStatus: "active",
    fromPhaseStatus: "in_progress"
  })
})

test("adjust-start は待ちが残る間と、終わった run で失敗する", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss"])
  expect(
    run(root, ["wait-add", "--slug", "demo", "--id", "w1", "--purpose", "p"])
      .code
  ).toBe(0)
  const w = start(root)
  expect(w.code).toBe(1)
  expect(w.err).toContain("w1")
  expect(run(root, ["wait-clear", "--slug", "demo"]).code).toBe(0)
  expect(run(root, ["stop", "--slug", "demo", "--reason", "x"]).code).toBe(0)
  expect(start(root).code).toBe(1)
})

test("adjust の間は、使えるコマンド以外を adjust-end を案内して拒む", () => {
  const root = adjustRun()
  const blocked: string[][] = [
    ["start-phase", "review"],
    ["skip-phase", "fix-loop", "--reason", "x"],
    ["pass-gate", "fix-loop"],
    ["complete-phase", "pr"],
    ["mark-ask", "triage"],
    ["resume"],
    ["record-attempt", "pr"],
    ["step-add", "--id", "a", "--files", '["a"]', "--deps", "[]"],
    ["waves"],
    ["finalize"],
    ["close"],
    ["sub-add", "--sub", "s", "--intent", "docs/intents/x.md"]
  ]
  for (const args of blocked) {
    const r = run(root, [args[0], ...args.slice(1), "--slug", "demo"])
    expect(r.code, args.join(" ")).toBe(1)
    expect(r.err, args.join(" ")).toContain("adjust-end")
  }
  for (const args of [["get"], ["subs"], ["wait-clear"], ["clear-test-edit"]]) {
    const r = run(root, [...args, "--slug", "demo"])
    expect(r.code, args.join(" ") + r.err).toBe(0)
  }
})

test("adjust-end continue は、triage の後の adjust を通して finalize へ進める", () => {
  const root = adjustRun()
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  const st = r.out.state
  expect(st.adjust).toBeUndefined()
  expect(st.status).toBe("active")
  expect(st.phase).toBe("finalize")
  expect(st.phases.adjust.status).toBe("passed")
  expect(run(root, ["mark-ask", "finalize", "--slug", "demo"]).code).toBe(0)
  expect(run(root, ["resume", "--slug", "demo"]).code).toBe(0)
  expect(run(root, ["finalize", "--slug", "demo"]).out.state.status).toBe(
    "awaiting_outcome"
  )
})

test("adjust が有効の run の finalize は、adjust が passed でないと失敗し、init の後の環境変数の変更は効かない", () => {
  const root = withAdjustEnv("1", triageRun)
  const r = withAdjustEnv("0", () => run(root, ["finalize", "--slug", "demo"]))
  expect(r.code).toBe(1)
  expect(r.err).toContain("adjust")
})

test("adjustEnabled を持たない state は、有効として扱う", () => {
  const root = triageRun()
  const st = latestState(root, "demo")
  delete st.adjustEnabled
  fs.writeFileSync(statePath(root, "demo"), JSON.stringify(st))
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(1)
})

test("adjust が無効の run の finalize は、adjust を SKIPPED で通し、init の後の環境変数の変更は効かない", () => {
  const root = withAdjustEnv(undefined, triageRun)
  const r = withAdjustEnv("1", () => run(root, ["finalize", "--slug", "demo"]))
  expect(r.code, r.err).toBe(0)
  const st = latestState(root, "demo")
  expect(st.phases.adjust.status).toBe("passed")
  expect(st.phases.adjust.verdict).toBe("SKIPPED")
  expect(st.phase).toBe("finalize")
  expect(st.status).toBe("awaiting_outcome")
})

test("adjust が無効の run でも adjust-start は使え、adjust の間の finalize は失敗する", () => {
  const root = withAdjustEnv(undefined, triageRun)
  expect(start(root).code).toBe(0)
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(1)
  expect(end(root).code).toBe(0)
  expect(latestState(root, "demo").phases.adjust.verdict).toBeNull()
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(0)
})

test("adjust-end は --to continue を省略と同じに扱う", () => {
  const r = end(adjustRun(), "--to", "continue")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phase).toBe("finalize")
})

test("adjust-end は戻り先のフェーズを受けず、--to が要らないことと reopen を案内する", () => {
  const root = adjustRun()
  for (const to of ["design", "adjust", "bogus"]) {
    const r = end(root, "--to", to)
    expect(r.code, to).toBe(1)
    expect(r.err, to).toContain("--to は要りません")
    expect(r.err, to).toContain("reopen")
  }
  expect(latestState(root, "demo").adjust).toBeDefined()
})

test("フェーズの間の割り込みで製品のコードをコミットしても、次のコード系フェーズを始められる", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  const next = startPhase(root, "implement")
  expect(next.code, next.err).toBe(0)
})

test("割り込みの後に文書のフェーズを通しても、その次のコード系フェーズを始められる", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss", "design"])
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  expect(end(root).code).toBe(0)
  passThrough(root, "demo", ["test-spec", "dev-plan"])
  const next = startPhase(root, "test-code")
  expect(next.code, next.err).toBe(0)
})

test("implement の途中の割り込みは、コミットして終えても steps を変えずに続きへ戻る", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(startPhase(root, "implement").code).toBe(0)
  expect(stepAdd(root, "a", ["src/a.ts"]).code).toBe(0)
  const before = latestState(root, "demo").implement
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/b.ts"], "fix")
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phase).toBe("implement")
  expect(r.out.state.phases.implement.status).toBe("in_progress")
  expect(r.out.state.implement).toEqual(before)
})

test("adjust-end は、通したフェーズの passedHead だけを今の HEAD に書き換える", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss", "design"])
  for (const ph of ["test-spec", "dev-plan"])
    expect(startPhase(root, ph).code).toBe(0)
  expect(passGate(root, "test-spec").code).toBe(0)
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases["test-spec"].passedHead).toBe(headOf(root))
  expect(r.out.state.phases["dev-plan"].status).toBe("in_progress")
  expect(r.out.state.phases["dev-plan"].passedHead).toBeUndefined()
  expect(r.out.state.rebaseHead).toBeUndefined()
})

test("並列の test-spec の途中に dev-plan を通した後で割り込んでも、続きから test-code へ進める", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss", "design"])
  for (const ph of ["test-spec", "dev-plan"])
    expect(startPhase(root, ph).code).toBe(0)
  expect(passGate(root, "dev-plan").code).toBe(0)
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases["test-spec"].status).toBe("in_progress")
  expect(passGate(root, "test-spec").code).toBe(0)
  const next = startPhase(root, "test-code")
  expect(next.code, next.err).toBe(0)
})

test("adjust-end は、HEAD が動いたときだけ、値を持つ rebaseHead を今の HEAD に書き換える", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR)
  expect(run(root, ["stop", "--slug", "demo", "--reason", "x"]).code).toBe(0)
  expect(reopen(root, "--to", "implement").code).toBe(0)
  const before = latestState(root, "demo")
  expect(before.rebaseHead).toBe(headOf(root))
  expect(start(root).code).toBe(0)
  const same = end(root)
  expect(same.code, same.err).toBe(0)
  expect(same.out.state.rebaseHead).toBe(before.rebaseHead)
  expect(same.out.state.phases).toEqual(before.phases)
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  const moved = end(root)
  expect(moved.code, moved.err).toBe(0)
  expect(moved.out.state.rebaseHead).toBe(headOf(root))
  expect(startPhase(root, "implement").code).toBe(0)
})

test("adjust-end は、飛ばして通した passedHead の無いフェーズに passedHead を作らない", () => {
  const root = branchRun({ scale: "light" })
  passThrough(root, "demo", ["intent"])
  for (const ph of ["discuss", "design"])
    expect(
      run(root, ["skip-phase", ph, "--slug", "demo", "--reason", "x"]).code
    ).toBe(0)
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases.design.status).toBe("passed")
  expect(r.out.state.phases.design.passedHead).toBeUndefined()
})

test("adjust-end は、起点の前後どちらの書きかけも、古い state の startTree も問わない", () => {
  const root = triageRun()
  fs.writeFileSync(path.join(root, "wip.txt"), "before")
  expect(start(root).code).toBe(0)
  fs.writeFileSync(path.join(root, "wip2.txt"), "after")
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  st.adjust.startTree = "old"
  fs.writeFileSync(p, JSON.stringify(st))
  const r = end(root)
  expect(r.code, r.err).toBe(0)
})

test("adjust-end は、履歴の書き換えで起点が消えていると、起点と git reflog を示して失敗する", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss", "design"])
  commitFiles(root, ["src/a.ts"], "a")
  const base = headOf(root)
  expect(start(root).code).toBe(0)
  git(root, "reset", "-q", "--hard", "HEAD~1")
  const r = end(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain(base)
  expect(r.err).toContain("git reflog")
  expect(latestState(root, "demo").adjust.startHead).toBe(base)
})

test("adjust の間は待ちを記録でき、待ちが残る間の adjust-end は wait-done を示して失敗する", () => {
  const root = adjustRun()
  const add = run(root, [
    "wait-add",
    "--slug",
    "demo",
    "--id",
    "w1",
    "--purpose",
    "p"
  ])
  expect(add.code, add.err).toBe(0)
  const waiting = end(root)
  expect(waiting.code).toBe(1)
  expect(waiting.err).toContain("w1")
  expect(waiting.err).toContain("wait-done")
  const waits = path.join(path.dirname(statePath(root, "demo")), "waits")
  fs.mkdirSync(waits, { recursive: true })
  fs.writeFileSync(path.join(waits, "w1.md"), "done\n")
  const done = run(root, ["wait-done", "--slug", "demo", "--id", "w1"])
  expect(done.code, done.err).toBe(0)
  expect(end(root).code).toBe(0)
})

test("finalize の問いの間に入った triage の後の adjust は、finalize を pending に戻して終える", () => {
  const root = withAdjustEnv(undefined, triageRun)
  expect(run(root, ["mark-ask", "finalize", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.status).toBe("active")
  expect(r.out.state.phases.finalize.status).toBe("pending")
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(0)
})

test("adjust を終えた後の finalize の問いに割り込んだときも、finalize を pending、run を active に戻す", () => {
  const root = adjustRun()
  expect(end(root).code).toBe(0)
  expect(run(root, ["mark-ask", "finalize", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.status).toBe("active")
  expect(r.out.state.phase).toBe("finalize")
  expect(r.out.state.phases.adjust.status).toBe("passed")
  expect(r.out.state.phases.finalize.status).toBe("pending")
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(0)
})

// docs/chat/ に、追跡している記録の変更と、未追跡の記録を作る
function writeChat(root: string): void {
  fs.appendFileSync(path.join(root, "docs/chat/INDEX.md"), "added\n")
  fs.mkdirSync(path.join(root, "docs/chat/2026"), { recursive: true })
  fs.writeFileSync(path.join(root, "docs/chat/2026/a.md"), "chat")
}

// adjust の間に会話記録が書かれた run
function chatRun(): string {
  const root = triageRun()
  commitFiles(root, ["docs/chat/INDEX.md"], "chat index")
  expect(start(root).code).toBe(0)
  writeChat(root)
  return root
}

test("reopen は、docs/chat/ の会話記録の変更を数えず、docs/chat/ の外の変更は拒む(#755)", () => {
  const root = chatRun()
  expect(run(root, ["stop", "--slug", "demo", "--reason", "x"]).code).toBe(0)
  // 名前の始まりが同じだけのパスは数える
  const other = path.join(root, "docs/chat-notes.md")
  fs.writeFileSync(other, "x")
  expect(reopen(root, "--to", "test-loop").code).toBe(1)
  fs.rmSync(other)
  const r = reopen(root, "--to", "test-loop")
  expect(r.code, r.err).toBe(0)
})

test("git のルートより下に .codiel がある構成でも、reopen は docs/chat/ の会話記録を数えない(#755)", () => {
  const top = tmpProject()
  const root = path.join(top, "sub")
  fs.mkdirSync(path.join(root, ".codiel"), { recursive: true })
  fs.writeFileSync(path.join(top, ".gitignore"), ".codiel/\n")
  git(top, "add", ".gitignore")
  git(top, "commit", "-q", "-m", "ignore")
  expect(init(root, "demo", {}).code).toBe(0)
  git(top, "switch", "-q", "-c", "codiel/demo")
  passThrough(root, "demo", UNTIL_FINALIZE)
  fs.mkdirSync(path.join(root, "docs/chat"), { recursive: true })
  fs.writeFileSync(path.join(root, "docs/chat/a.md"), "chat")
  expect(run(root, ["stop", "--slug", "demo", "--reason", "x"]).code).toBe(0)
  const r = reopen(root, "--to", "test-loop")
  expect(r.code, r.err).toBe(0)
})

test("adjust-end は、今のブランチが run のブランチでないと失敗する", () => {
  const root = adjustRun()
  git(root, "switch", "-q", "-c", "other")
  const r = end(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("git switch codiel/demo")
})

test("割り込みの continue は、割り込む前の run の status とフェーズの status に戻す", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR)
  expect(run(root, ["start-phase", "pr", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  const a = end(root)
  expect(a.code, a.err).toBe(0)
  expect(a.out.state.status).toBe("active")
  expect(a.out.state.phase).toBe("pr")
  expect(a.out.state.adjust).toBeUndefined()
  // 人の答えを待っていた問いは、awaiting_human のまま戻す
  expect(run(root, ["mark-ask", "pr", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  const b = end(root)
  expect(b.code, b.err).toBe(0)
  expect(b.out.state.status).toBe("awaiting_human")
  expect(b.out.state.phases.pr.status).toBe("awaiting_human")
})

test("test-code を通す前の adjust で製品のコードを変えると、implementedBeforeRewind を立てる", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss"])
  expect(startPhase(root, "design").code).toBe(0)
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.implementedBeforeRewind).toBe(true)
})

test("test-code を通した後の adjust で製品のコードを変えても、implementedBeforeRewind を立てない", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.implementedBeforeRewind).toBeUndefined()
})

test("adjust で intent 文書・run の文書・領域ファイルだけを変えても、implementedBeforeRewind を立てない", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss"])
  expect(startPhase(root, "design").code).toBe(0)
  expect(start(root).code).toBe(0)
  commitFiles(
    root,
    [INTENT, "docs/codiel/runs/demo/design.md", "docs/intents/domains/impl.md"],
    "docs"
  )
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.implementedBeforeRewind).toBeUndefined()
})

test("stop は adjust を消して起点を adjustBaseHead に残し、reopen は --to を求めて起点を引き継ぐ", () => {
  const root = adjustRun()
  const base = git(root, "rev-parse", "HEAD")
  commitFiles(root, ["src/a.ts"], "fix")
  const stopped = run(root, ["stop", "--slug", "demo", "--reason", "user"])
  expect(stopped.code, stopped.err).toBe(0)
  expect(stopped.out.state.adjust).toBeUndefined()
  expect(stopped.out.state.adjustBaseHead).toBe(base)
  const noTo = reopen(root)
  expect(noTo.code).toBe(1)
  expect(noTo.err).toContain("--to")
  const r = reopen(root, "--to", "adjust")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.status).toBe("awaiting_human")
  expect(r.out.state.phase).toBe("adjust")
  expect(r.out.state.phases.adjust.status).toBe("in_progress")
  expect(r.out.state.adjust.startHead).toBe(base)
  expect(r.out.state.adjust.from).toBe("adjust")
  // 起点は止める前のままなので、adjust で入れたコミットに合わせて passedHead を書き換える
  const done = end(root)
  expect(done.code, done.err).toBe(0)
  expect(done.out.state.phases["fix-loop"].passedHead).toBe(headOf(root))
})

test("adjust 以外へ戻す reopen は、adjustBaseHead を消す", () => {
  const root = adjustRun()
  commitFiles(root, ["src/a.ts"], "fix")
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  const r = reopen(root, "--to", "pr")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.adjustBaseHead).toBeUndefined()
  expect(r.out.state.phase).toBe("pr")
  expect(r.out.state.implementedBeforeRewind).toBe(true)
})

test("triage まで通して止めた run は、reopen で adjust に戻る", () => {
  const root = triageRun()
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  const r = reopen(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.status).toBe("awaiting_human")
  expect(r.out.state.phase).toBe("adjust")
  expect(r.out.state.phases.adjust.status).toBe("in_progress")
  expect(r.out.state.phases.triage.status).toBe("passed")
  expect(r.out.state.adjust.startHead).toBe(git(root, "rev-parse", "HEAD"))
})

test("adjust を通して止めた run は、reopen で adjust に戻り、finalize を pending に戻す", () => {
  const root = adjustRun()
  expect(end(root).code).toBe(0)
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  const r = reopen(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phase).toBe("adjust")
  expect(r.out.state.phases.adjust.status).toBe("in_progress")
  expect(r.out.state.phases.finalize.status).toBe("pending")
})

test("reopen は PR 待ちの run を --to adjust だけで受け、その時点の HEAD を起点にする", () => {
  const root = adjustRun()
  expect(end(root).code).toBe(0)
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(0)
  for (const args of [[], ["--to", "pr"], ["--to", "intent"]]) {
    const r = reopen(root, ...args)
    expect(r.code, args.join(" ")).toBe(1)
    expect(r.err).toContain("adjust")
  }
  const head = git(root, "rev-parse", "HEAD")
  const r = reopen(root, "--to", "adjust")
  expect(r.code, r.err).toBe(0)
  const st = r.out.state
  expect(st.status).toBe("awaiting_human")
  expect(st.phase).toBe("adjust")
  expect(st.phases.adjust.status).toBe("in_progress")
  expect(st.phases.finalize.status).toBe("pending")
  expect(st.phases.triage.status).toBe("passed")
  expect(st.adjustBaseHead).toBe(head)
  expect(st.adjust.startHead).toBe(head)
  // 戻した後の adjust は continue で finalize へ戻れる
  expect(end(root).code).toBe(0)
  expect(statePath(root, "demo")).toBeTruthy()
})

test("サブの state は adjust を SKIPPED で持ち、adjust を持たない古い state は読み込み時に補う", () => {
  const root = branchRun({ mode: "workflow" })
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
  const sub = run(root, ["get", "--slug", "demo", "--sub", "sub-a"]).out.state
  expect(sub.phases.adjust).toMatchObject({
    status: "passed",
    verdict: "SKIPPED"
  })
  // 導入前の state(adjust が無い)
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  delete st.phases.adjust
  fs.writeFileSync(p, JSON.stringify(st))
  expect(
    run(root, ["get", "--slug", "demo"]).out.state.phases.adjust.status
  ).toBe("pending")
})

test("親が adjust の間は、サブの state を進めるコマンドと sub-add を拒み、sub-drop は workflow を通した後も受ける", () => {
  const root = branchRun({ mode: "workflow" })
  passThrough(root, "demo", ["intent", "discuss"])
  const add = (sub: string) =>
    run(root, [
      "sub-add",
      "--slug",
      "demo",
      "--sub",
      sub,
      "--intent",
      `docs/intents/2026-09-27-${sub}.md`,
      "--scale",
      "standard"
    ])
  expect(add("sub-a").code).toBe(0)
  expect(add("sub-b").code).toBe(0)
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  st.phases.workflow.status = "passed"
  fs.writeFileSync(p, JSON.stringify(st))
  const before = run(root, ["sub-drop", "--slug", "demo", "--sub", "sub-b"])
  expect(before.code).toBe(1)
  expect(start(root).code).toBe(0)
  const blocked = run(root, [
    "start-phase",
    "design",
    "--slug",
    "demo",
    "--sub",
    "sub-a"
  ])
  expect(blocked.code).toBe(1)
  expect(blocked.err).toContain("adjust-end")
  expect(add("sub-c").code).toBe(1)
  const dropped = run(root, ["sub-drop", "--slug", "demo", "--sub", "sub-b"])
  expect(dropped.code, dropped.err).toBe(0)
  // 書き換えるのは親の state だけで、サブの passedHead は sub-reset とマージの判定のために残す
  const subState = path.join(path.dirname(p), "subs", "sub-a", "state.json")
  const beforeSub = fs.readFileSync(subState, "utf8")
  commitFiles(root, ["src/a.ts"], "fix")
  const ended = end(root)
  expect(ended.code, ended.err).toBe(0)
  expect(ended.out.state.phases.intent.passedHead).toBe(headOf(root))
  expect(fs.readFileSync(subState, "utf8")).toBe(beforeSub)
})

test("adjust の間は、サブの待ちを resume --sub で解いてから sub-drop できる。親の resume は拒む", () => {
  const root = branchRun({ mode: "workflow" })
  passThrough(root, "demo", ["intent", "discuss"])
  const add = (sub: string) =>
    run(root, [
      "sub-add",
      "--slug",
      "demo",
      "--sub",
      sub,
      "--intent",
      `docs/intents/2026-09-27-${sub}.md`,
      "--scale",
      "standard"
    ])
  expect(add("sub-a").code).toBe(0)
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  st.phases.workflow.status = "passed"
  fs.writeFileSync(p, JSON.stringify(st))
  // sub-a は worktree を持たない。resume --sub は worktree の記録も実体も問わない
  expect(start(root).code).toBe(0)
  const sp = path.join(path.dirname(p), "subs", "sub-a", "state.json")
  const sub = JSON.parse(fs.readFileSync(sp, "utf8"))
  sub.phases.design.status = "awaiting_human"
  sub.status = "awaiting_human"
  fs.writeFileSync(sp, JSON.stringify(sub))
  const drop = () => run(root, ["sub-drop", "--slug", "demo", "--sub", "sub-a"])
  const waiting = drop()
  expect(waiting.code).toBe(1)
  expect(waiting.err).toContain("resume --slug demo --sub sub-a")
  const parent = run(root, ["resume", "--slug", "demo"])
  expect(parent.code).toBe(1)
  expect(parent.err).toContain("adjust-end")
  const resumed = run(root, ["resume", "--slug", "demo", "--sub", "sub-a"])
  expect(resumed.code, resumed.err).toBe(0)
  expect(drop().code).toBe(0)
})

test("adjust を持たない finalize 通過済みの state は、SKIPPED で補い、reopen --to adjust で戻せる", () => {
  const root = adjustRun()
  expect(end(root).code).toBe(0)
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(0)
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  delete st.phases.adjust
  fs.writeFileSync(p, JSON.stringify(st))
  const got = run(root, ["get", "--slug", "demo"]).out.state.phases.adjust
  expect(got).toMatchObject({ status: "passed", verdict: "SKIPPED" })
  const r = reopen(root, "--to", "adjust")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases.adjust.status).toBe("in_progress")
})

test("implement の steps に reviewing の単位があっても adjust を終えられ、steps を残す", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR.slice(0, 6))
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
  const p = statePath(root, "demo")
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  st.implement = {
    steps: {
      a: {
        status: "reviewing",
        files: ["a"],
        deps: [],
        final: false,
        group: null,
        worktree: null,
        branch: null,
        commits: { base: null, head: null },
        attempts: 0,
        domain: null
      }
    }
  }
  fs.writeFileSync(p, JSON.stringify(st))
  expect(start(root).code).toBe(0)
  const r = end(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.implement.steps.a.status).toBe("reviewing")
  expect(r.out.state.phases.implement.status).toBe("in_progress")
})

test("adjust-start は branch が null の run を拒む", () => {
  const root = tmpProject()
  expect(init(root, "demo", {}, ["--intent-only"]).code).toBe(0)
  passThrough(root, "demo", ["intent"])
  const r = start(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("branch")
})

test("adjust の途中で止めた run があるうちは、別の slug の init と reopen を拒み、その run の reopen を案内する(#438)", () => {
  const root = adjustRun()
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  git(root, "switch", "-q", "-c", "base-other")
  const otherIntent = "docs/intents/2026-09-27-other.md"
  const r = init(root, "other", { intent: otherIntent })
  expect(r.code).toBe(1)
  expect(r.err).toContain("demo")
  expect(r.err).toContain("reopen")
  // 止めた run 自身は reopen できる
  git(root, "switch", "-q", "codiel/demo")
  expect(reopen(root, "--to", "adjust").code).toBe(0)
})

test("止めた adjust の run がある間は別の slug の止まった run の reopen を拒み、止めた adjust の run が2つあればどちらからでも再開できる(#438)", () => {
  const root = tmpProject()
  fs.writeFileSync(path.join(root, ".gitignore"), ".codiel/\n")
  git(root, "add", ".gitignore")
  git(root, "commit", "-q", "-m", "ignore")
  // run other を始めて止める(adjust を持たない止まった run)
  expect(
    init(root, "other", { intent: "docs/intents/2026-09-27-other.md" }).code
  ).toBe(0)
  expect(run(root, ["stop", "--slug", "other", "--reason", "user"]).code).toBe(
    0
  )
  // run demo を triage まで進め、adjust の途中で止める
  expect(init(root, "demo").code).toBe(0)
  git(root, "switch", "-q", "-c", "codiel/demo")
  passThrough(root, "demo", UNTIL_FINALIZE)
  expect(start(root).code).toBe(0)
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  const r = run(root, ["reopen", "--slug", "other", "--to", "intent"])
  expect(r.code).toBe(1)
  expect(r.err).toContain("demo")
  // 止めた adjust の run が2つある形(修正前に作られた state)を作り、どちらも再開できることを確かめる
  const otherState = JSON.parse(
    fs.readFileSync(statePath(root, "other"), "utf8")
  )
  otherState.adjustBaseHead = git(root, "rev-parse", "HEAD")
  otherState.branch = "codiel/other"
  fs.writeFileSync(statePath(root, "other"), JSON.stringify(otherState))
  expect(reopen(root, "--to", "adjust").code).toBe(0)
})

test("get --active は止めた adjust の run を stoppedAdjustRuns に返す(#440)", () => {
  const root = adjustRun()
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  const r = run(root, ["get", "--active"])
  expect(r.code).toBe(0)
  expect(r.out.runs).toHaveLength(0)
  expect(r.out.stoppedAdjustRuns).toMatchObject([
    { slug: "demo", intent: INTENT, branch: "codiel/demo" }
  ])
})

test("state を読めない run があるときは、止めた adjust の run かを確かめられないので拒む側に数える(#440)", () => {
  const root = adjustRun()
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  fs.writeFileSync(statePath(root, "demo"), "{")
  expect(stoppedAdjustRuns(root)).toMatchObject([{ runId: "demo" }])
})

test("1.2 の古い置き場の読めない state と state の無いディレクトリは数えず、別の slug の読めない state は init を拒み、止めた run 自身の reopen は通す(#440)", () => {
  const root = adjustRun()
  const runs = path.join(root, ".codiel", "runs")
  fs.mkdirSync(path.join(runs, "legacy", "try-1"), { recursive: true })
  fs.writeFileSync(path.join(runs, "legacy", "try-1", "state.json"), "{")
  fs.mkdirSync(path.join(runs, "empty"), { recursive: true })
  expect(stoppedAdjustRuns(root)).toEqual([])
  expect(run(root, ["get", "--active"]).out.unreadableRuns).toEqual([])
  // 別の slug の読めない state
  fs.mkdirSync(path.join(runs, "broken"), { recursive: true })
  fs.writeFileSync(path.join(runs, "broken", "state.json"), "{")
  expect(run(root, ["get", "--active"]).out.unreadableRuns).toEqual(["broken"])
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  const r = init(root, "other", { intent: "docs/intents/2026-09-27-other.md" })
  expect(r.code).toBe(1)
  expect(r.err).toContain("broken")
  expect(reopen(root, "--to", "adjust").code).toBe(0)
})
