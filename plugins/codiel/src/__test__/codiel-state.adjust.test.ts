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
import { gitTreeFingerprint } from "../git.js"
import {
  commitFiles,
  git,
  init,
  latestState,
  passThrough,
  run,
  statePath,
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
const end = (root: string, to: string, ...extra: string[]) =>
  run(root, ["adjust-end", "--slug", "demo", "--to", to, ...extra])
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
  expect(typeof st.adjust.startTree).toBe("string")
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
    ["wait-add", "--id", "w1", "--purpose", "p"],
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
  const r = end(root, "continue")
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
  expect(end(root, "continue").code).toBe(0)
  expect(latestState(root, "demo").phases.adjust.verdict).toBeNull()
  expect(run(root, ["finalize", "--slug", "demo"]).code).toBe(0)
})

test("adjust-end continue は、intent 文書の変更だけを許し、intent 文書の書きかけも許す", () => {
  const root = adjustRun()
  commitFiles(root, [INTENT], "intent")
  fs.writeFileSync(path.join(root, INTENT), "# edited\n")
  const r = end(root, "continue")
  expect(r.code, r.err).toBe(0)
})

test("adjust-end continue は、起点の後に intent 文書以外のコミットがあると失敗する", () => {
  const root = adjustRun()
  commitFiles(root, ["src/a.ts"], "fix")
  const r = end(root, "continue")
  expect(r.code).toBe(1)
  expect(r.err).toContain("src/a.ts")
  expect(r.err).toContain("--to")
  expect(latestState(root, "demo").adjust).toBeDefined()
})

test("adjust-end continue は、起点の作業ツリーから変わっていると失敗し、起点の前からの書きかけは許す", () => {
  const root = triageRun()
  fs.writeFileSync(path.join(root, "wip.txt"), "before")
  expect(start(root).code).toBe(0)
  expect(end(root, "continue").code).toBe(0)
  const root2 = triageRun()
  expect(start(root2).code).toBe(0)
  fs.writeFileSync(path.join(root2, "wip.txt"), "x")
  const r = end(root2, "continue")
  expect(r.code).toBe(1)
  expect(r.err).toContain("--to")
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

for (const to of ["continue", "test-loop"]) {
  test(`adjust-end --to ${to} は、docs/chat/ の会話記録の変更を数えず、docs/chat/ の外の変更は拒む(#755)`, () => {
    const root = chatRun()
    // 名前の始まりが同じだけのパスは数える
    const other = path.join(root, "docs/chat-notes.md")
    fs.writeFileSync(other, "x")
    expect(end(root, to).code).toBe(1)
    fs.rmSync(other)
    const r = end(root, to)
    expect(r.code, r.err).toBe(0)
  })

  test(`git のルートより下に .codiel がある構成でも、adjust-end --to ${to} は docs/chat/ の会話記録を数えない(#755)`, () => {
    const top = tmpProject()
    const root = path.join(top, "sub")
    fs.mkdirSync(path.join(root, ".codiel"), { recursive: true })
    fs.writeFileSync(path.join(top, ".gitignore"), ".codiel/\n")
    git(top, "add", ".gitignore")
    git(top, "commit", "-q", "-m", "ignore")
    expect(init(root, "demo", {}).code).toBe(0)
    git(top, "switch", "-q", "-c", "codiel/demo")
    passThrough(root, "demo", UNTIL_FINALIZE)
    expect(start(root).code).toBe(0)
    fs.mkdirSync(path.join(root, "docs/chat"), { recursive: true })
    fs.writeFileSync(path.join(root, "docs/chat/a.md"), "chat")
    const r = end(root, to)
    expect(r.code, r.err).toBe(0)
  })
}

test("reopen は、docs/chat/ の会話記録の変更を数えない(#755)", () => {
  const root = chatRun()
  expect(run(root, ["stop", "--slug", "demo", "--reason", "x"]).code).toBe(0)
  const r = reopen(root, "--to", "test-loop")
  expect(r.code, r.err).toBe(0)
})

test("adjust-end continue は、今のブランチが run のブランチでないと失敗する", () => {
  const root = adjustRun()
  git(root, "switch", "-q", "-c", "other")
  const r = end(root, "continue")
  expect(r.code).toBe(1)
  expect(r.err).toContain("codiel/demo")
})

test("割り込みの continue は、割り込む前の run の status とフェーズの status に戻す", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR)
  expect(run(root, ["start-phase", "pr", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  const a = end(root, "continue")
  expect(a.code, a.err).toBe(0)
  expect(a.out.state.status).toBe("active")
  expect(a.out.state.phase).toBe("pr")
  expect(a.out.state.adjust).toBeUndefined()
  // 人の答えを待っていた問いは、awaiting_human のまま戻す
  expect(run(root, ["mark-ask", "pr", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  const b = end(root, "continue")
  expect(b.code, b.err).toBe(0)
  expect(b.out.state.status).toBe("awaiting_human")
  expect(b.out.state.phases.pr.status).toBe("awaiting_human")
})

test("adjust-end にフェーズ名を渡すと、そのフェーズから戻し、adjust を消して控えを rewinds/ に残す", () => {
  const root = branchRun()
  passThrough(root, "demo", UNTIL_PR)
  expect(run(root, ["start-phase", "pr", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  const head = git(root, "rev-parse", "HEAD")
  const r = end(root, "intent-sync")
  expect(r.code, r.err).toBe(0)
  const st = r.out.state
  expect(st.adjust).toBeUndefined()
  expect(st.adjustBaseHead).toBeUndefined()
  expect(st.status).toBe("active")
  expect(st.phase).toBe("intent-sync")
  expect(st.phases["intent-sync"].status).toBe("pending")
  expect(st.phases.pr.status).toBe("pending")
  expect(st.phases["test-loop"].status).toBe("passed")
  expect(st.rebaseHead).toBe(head)
  const saved = JSON.parse(
    fs.readFileSync(
      path.join(root, ".codiel/runs/demo/rewinds/1/state.json"),
      "utf8"
    )
  )
  expect(saved.adjust).toBeDefined()
})

test("adjust-end は adjust と finalize を --to に取らず、コミットしていない変更があるフェーズ名の戻しを拒む", () => {
  const root = adjustRun()
  for (const to of ["adjust", "finalize", "bogus"])
    expect(end(root, to).code, to).toBe(1)
  expect(run(root, ["adjust-end", "--slug", "demo"]).code).toBe(1)
  fs.writeFileSync(path.join(root, "wip.txt"), "x")
  const dirty = end(root, "pr")
  expect(dirty.code).toBe(1)
  expect(dirty.err).toContain("wip.txt")
  expect(latestState(root, "demo").adjust).toBeDefined()
})

test("adjust で製品のコードを変えて戻すと、implementedBeforeRewind を立てる", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss"])
  expect(run(root, ["start-phase", "design", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  commitFiles(root, ["src/a.ts"], "fix")
  const r = end(root, "design")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.implementedBeforeRewind).toBe(true)
})

test("adjust で intent 文書と run の文書だけを変えて戻しても、implementedBeforeRewind を立てない", () => {
  const root = branchRun()
  passThrough(root, "demo", ["intent", "discuss"])
  expect(run(root, ["start-phase", "design", "--slug", "demo"]).code).toBe(0)
  expect(start(root).code).toBe(0)
  commitFiles(root, [INTENT, "docs/codiel/runs/demo/design.md"], "docs")
  const r = end(root, "design")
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
  // 止めて再開するだけで、adjust で入れたコミットを continue の検査から外せない
  expect(end(root, "continue").code).toBe(1)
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
  expect(end(root, "continue").code).toBe(0)
  expect(run(root, ["stop", "--slug", "demo", "--reason", "user"]).code).toBe(0)
  const r = reopen(root)
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phase).toBe("adjust")
  expect(r.out.state.phases.adjust.status).toBe("in_progress")
  expect(r.out.state.phases.finalize.status).toBe("pending")
})

test("reopen は PR 待ちの run を --to adjust だけで受け、その時点の HEAD を起点にする", () => {
  const root = adjustRun()
  expect(end(root, "continue").code).toBe(0)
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
  expect(end(root, "continue").code).toBe(0)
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
  expect(end(root, "continue").code).toBe(0)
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

test("implement の steps に reviewing の単位があっても、adjust を通して implement へ戻せる", () => {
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
  const r = end(root, "implement")
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.implement).toBeUndefined()
  expect(r.out.state.phases.implement.status).toBe("pending")
})

test("adjust-start は branch が null の run を拒む", () => {
  const root = tmpProject()
  expect(init(root, "demo", {}, ["--intent-only"]).code).toBe(0)
  passThrough(root, "demo", ["intent"])
  const r = start(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("branch")
})

test("gitTreeFingerprint は、git のルートより下のディレクトリからでも変更の中身を読む", () => {
  const root = tmpProject()
  const app = path.join(root, "app")
  fs.mkdirSync(path.join(app, ".codiel/runs"), { recursive: true })
  const skip = (_top: string, rel: string | null) =>
    rel?.startsWith(".codiel/runs/") ?? false
  fs.writeFileSync(path.join(app, "f.txt"), "one")
  const a = gitTreeFingerprint(app, skip)
  fs.writeFileSync(path.join(app, "f.txt"), "two")
  const b = gitTreeFingerprint(app, skip)
  expect(a).not.toBe(b)
  // 数えない置き場の変更は、git のルートからの相対パスがずれていても指紋に出ない
  fs.writeFileSync(path.join(app, ".codiel/runs/state.json"), "x")
  expect(gitTreeFingerprint(app, skip)).toBe(b)
})

test("gitTreeFingerprint は、index だけを差し替えた変更(MM)も指紋に出す", () => {
  const root = tmpProject()
  fs.writeFileSync(path.join(root, "f.txt"), "base")
  git(root, "add", "f.txt")
  git(root, "commit", "-q", "-m", "f")
  const skip = () => false
  fs.writeFileSync(path.join(root, "f.txt"), "one")
  git(root, "add", "f.txt")
  fs.writeFileSync(path.join(root, "f.txt"), "two")
  const a = gitTreeFingerprint(root, skip)
  fs.writeFileSync(path.join(root, "f.txt"), "three")
  git(root, "add", "f.txt")
  fs.writeFileSync(path.join(root, "f.txt"), "two")
  expect(gitTreeFingerprint(root, skip)).not.toBe(a)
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
