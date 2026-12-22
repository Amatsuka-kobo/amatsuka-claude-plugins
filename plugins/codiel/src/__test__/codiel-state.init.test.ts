import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  init,
  run,
  statePath,
  tmpProject,
  UNTIL_FINALIZE,
  withAdjustEnv
} from "./helpers/codiel-state-fixtures.js"

test("init は slug から識別子を作り、version 2 の state を書く", () => {
  const root = tmpProject()
  const r = init(root, "demo", {}, ["--base-branch", "main"])
  expect(r.code).toBe(0)
  const st = r.out.state
  expect(st.version).toBe(2)
  expect(st.runId).toBe("demo")
  expect("try" in st).toBe(false)
  expect(st.branch).toBe("codiel/demo")
  expect("raguelRunId" in st).toBe(false)
  expect("raguelContract" in st).toBe(false)
  expect(st.intent).toBe("docs/intents/2026-09-27-demo.md")
  expect(st.issue).toBeNull()
  expect(st.ticket).toBe("github")
  expect(st.vcs).toBe("github")
  expect("integration" in st).toBe(false)
  expect(st.scale).toBe("standard")
  expect(st.knowledgeTarget).toBe("metatron")
  expect(st.imageUpload).toStrictEqual({ ghAttach: true, browser: true })
  expect(st.baseBranch).toBe("main")
  expect(st.status).toBe("active")
  expect(st.phase).toBeNull()
  expect(st.pr).toStrictEqual({ url: null })
  expect(Object.keys(st.phases)).toStrictEqual([
    "intent",
    "discuss",
    "workflow",
    ...UNTIL_FINALIZE.slice(2),
    "adjust",
    "finalize"
  ])
  expect(st.phases.intent.status).toBe("pending")
  expect(r.out.statePath).toBe(statePath(root, "demo"))
  expect(fs.existsSync(statePath(root, "demo"))).toBe(true)
  expect(fs.existsSync(path.join(root, ".codiel/runs/demo/reports"))).toBe(true)
})

test("init --issue は番号を記録し、正の整数でない値を拒否する", () => {
  const root = tmpProject()
  const r = init(root, "demo", { issue: "42" })
  expect(r.code).toBe(0)
  expect(r.out.state.issue).toBe(42)
  for (const bad of ["abc", "0", "-1", "1.5"]) {
    const rb = init(root, `bad-${bad.length}`, { issue: bad })
    expect(rb.code).toBe(1)
    expect(rb.err).toMatch(/不正な --issue/)
  }
})

test("init は --slug と --intent を必須とする", () => {
  const root = tmpProject()
  const noSlug = run(root, [
    "init",
    "--intent",
    "docs/intents/x.md",
    "--ticket",
    "github",
    "--vcs",
    "github",
    "--scale",
    "standard",
    "--knowledge-target",
    "metatron",
    "--image-upload",
    "none"
  ])
  expect(noSlug.code).toBe(1)
  expect(noSlug.err).toMatch(/--slug が必要です/)
  const noIntent = init(root, "demo", { intent: null })
  expect(noIntent.code).toBe(1)
  expect(noIntent.err).toMatch(/--intent が必要です/)
  expect(fs.existsSync(path.join(root, ".codiel/runs"))).toBe(false)
})

test("init は --intent に絶対パスを受け付けない", () => {
  const root = tmpProject()
  const r = init(root, "demo", { intent: "/tmp/docs/intents/x.md" })
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/repoRoot 相対/)
  expect(fs.existsSync(statePath(root, "demo"))).toBe(false)
})

test("init は --intent を正規化して記録し、docs/intents/ 直下の .md 以外を拒否する", () => {
  const root = tmpProject()
  const dotted = init(root, "dotted", {
    intent: "./docs/intents/2026-09-27-dotted.md"
  })
  expect(dotted.code).toBe(0)
  expect(dotted.out.state.intent).toBe("docs/intents/2026-09-27-dotted.md")
  for (const bad of [
    "../docs/intents/x.md",
    "docs/intents/domains/frontend.md",
    "docs/intents/x.txt",
    "docs/x.md",
    "docs/tests/units/src/a.ts/spec.md",
    "src/index.ts"
  ]) {
    const r = init(root, "demo", { intent: bad })
    expect(r.code, bad).toBe(1)
    expect(r.err, bad).toMatch(/docs\/intents\/ 直下の \.md/)
  }
  expect(fs.existsSync(statePath(root, "demo"))).toBe(false)
})

test("init は slug の書式と 40 文字の上限を守る", () => {
  const root = tmpProject()
  const max = "a".repeat(40)
  // 同時に進められる run は 1 つだけなので、次の init の前に止める(C3-09)
  expect(init(root, max).code).toBe(0)
  run(root, ["stop", "--slug", max, "--reason", "test"])
  expect(init(root, "a1-b2-c3").code).toBe(0)
  for (const bad of [
    "a".repeat(41),
    "Demo",
    "demo_x",
    "-demo",
    "demo-",
    "de--mo",
    "デモ",
    "../demo"
  ]) {
    const r = init(root, bad)
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/不正な --slug/)
  }
  expect(fs.readdirSync(path.join(root, ".codiel/runs")).sort()).toStrictEqual(
    ["a1-b2-c3", max].sort()
  )
})

test("init は issue-<N> の形の slug を拒否し、issue-tracker は受け付ける", () => {
  const root = tmpProject()
  const r = init(root, "issue-12")
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/issue-<N> の形は使えません/)
  expect(fs.existsSync(statePath(root, "issue-12"))).toBe(false)
  const ok = init(root, "issue-tracker")
  expect(ok.code).toBe(0)
  expect(ok.out.state.runId).toBe("issue-tracker")
})

test("init は --ticket・--vcs・--scale を必須とし、値域の外を拒否する", () => {
  const root = tmpProject()
  const cases: [Record<string, string | null>, RegExp][] = [
    [{ ticket: null }, /--ticket が必要です/],
    [{ vcs: null }, /--vcs が必要です/],
    // auto は、開始時の判定で決めた値に直してから渡す
    [{ ticket: "auto" }, /不正な --ticket: auto/],
    [{ vcs: "auto" }, /不正な --vcs: auto/],
    [{ ticket: "artifacts" }, /不正な --ticket: artifacts/],
    [{ scale: null }, /--scale が必要です/],
    [{ scale: "heavy" }, /不正な --scale: heavy/]
  ]
  for (const [over, msg] of cases) {
    const r = init(root, "demo", over)
    expect(r.code).toBe(1)
    expect(r.err).toMatch(msg)
  }
  expect(fs.existsSync(statePath(root, "demo"))).toBe(false)
  const local = init(root, "demo", {
    ticket: "none",
    vcs: "none",
    scale: "light"
  })
  expect(local.out.state).toMatchObject({ ticket: "none", vcs: "none" })
  expect(local.out.state.scale).toBe("light")
})

test("init は ticket と vcs を別々に記録し、--issue をサービスの形で受ける", () => {
  const cases: [string, string, string, number | string | null][] = [
    ["backlog", "github", "PROJ-123", "PROJ-123"],
    ["backlog", "artifacts", "MY_PROJ2-1", "MY_PROJ2-1"],
    ["gitlab", "backlog", "12", 12],
    ["github", "gitlab", "12", 12],
    ["none", "github", "12", 12]
  ]
  for (const [ticket, vcs, issue, saved] of cases) {
    const r = init(tmpProject(), "demo", { ticket, vcs, issue })
    expect(r.code, `${ticket}/${vcs}`).toBe(0)
    expect(r.out.state).toMatchObject({ ticket, vcs, issue: saved })
  }
  for (const [ticket, issue] of [
    ["backlog", "12"],
    ["backlog", "proj-1"],
    ["backlog", "PROJ-0"],
    ["backlog", "PROJ-1; ls"],
    ["github", "PROJ-123"],
    ["gitlab", "0"],
    ["none", "PROJ-123"]
  ]) {
    const r = init(tmpProject(), "demo", { ticket, issue })
    expect(r.code, `${ticket} ${issue}`).toBe(1)
    expect(r.err).toMatch(/不正な --issue/)
  }
})

test("imageUpload は、ticket か vcs のどちらかが github なら記録する", () => {
  for (const [ticket, vcs, kept] of [
    ["github", "gitlab", true],
    ["backlog", "github", true],
    ["backlog", "gitlab", false]
  ] as const) {
    const r = init(tmpProject(), "demo", { ticket, vcs })
    expect(r.out.state.imageUpload, `${ticket}/${vcs}`).toStrictEqual({
      ghAttach: kept,
      browser: kept
    })
  }
})

// --- knowledgeTarget ---

test("init は --knowledge-target を必須とし、metatron と intents だけを記録する", () => {
  const root = tmpProject()
  const missing = init(root, "demo", { "knowledge-target": null })
  expect(missing.code).toBe(1)
  expect(missing.err).toMatch(/--knowledge-target が必要です/)
  const bad = init(root, "demo", { "knowledge-target": "adr" })
  expect(bad.code).toBe(1)
  expect(bad.err).toMatch(/不正な --knowledge-target: adr/)
  expect(fs.existsSync(statePath(root, "demo"))).toBe(false)
  expect(
    init(root, "one", { "knowledge-target": "metatron" }).out.state
      .knowledgeTarget
  ).toBe("metatron")
  run(root, ["stop", "--slug", "one", "--reason", "test"])
  expect(
    init(root, "two", { "knowledge-target": "intents" }).out.state
      .knowledgeTarget
  ).toBe("intents")
  const saved = JSON.parse(fs.readFileSync(statePath(root, "two"), "utf8"))
  expect(saved.knowledgeTarget).toBe("intents")
})

// --- 旧 state の candidates ---

test("candidates を持つ既存の state も、そのまま読める", () => {
  const root = tmpProject()
  init(root, "demo")
  const p = statePath(root, "demo")
  const saved = JSON.parse(fs.readFileSync(p, "utf8"))
  saved.candidates = { adr: true, gotchas: false }
  fs.writeFileSync(p, JSON.stringify(saved))
  const got = run(root, ["get", "--slug", "demo"])
  expect(got.code).toBe(0)
  expect(got.out.state.branch).toBe("codiel/demo")
})

// --- imageUpload ---

test("init は --image-upload の 4 つの値を imageUpload に記録する", () => {
  const root = tmpProject()
  const cases: [string, { ghAttach: boolean; browser: boolean }][] = [
    ["gh-attach", { ghAttach: true, browser: false }],
    ["browser", { ghAttach: false, browser: true }],
    ["gh-attach,browser", { ghAttach: true, browser: true }],
    ["none", { ghAttach: false, browser: false }]
  ]
  cases.forEach(([value, expected], i) => {
    const r = init(root, `img-${i}`, { "image-upload": value })
    expect(r.code).toBe(0)
    expect(r.out.state.imageUpload).toStrictEqual(expected)
    run(root, ["stop", "--slug", `img-${i}`, "--reason", "test"])
  })
})

test("init は --image-upload の省略と値域の外を拒否する", () => {
  const root = tmpProject()
  const missing = init(root, "demo", { "image-upload": null })
  expect(missing.code).toBe(1)
  expect(missing.err).toMatch(/--image-upload が必要です/)
  for (const bad of ["browser,gh-attach", "all", "gh-attach,", ""]) {
    const r = init(root, "demo", { "image-upload": bad })
    expect(r.code).toBe(1)
    expect(r.err).toMatch(/不正な --image-upload/)
  }
  expect(fs.existsSync(statePath(root, "demo"))).toBe(false)
})

test("ticket と vcs のどちらも github でない run は --image-upload にかかわらず imageUpload を両方 false にする", () => {
  const root = tmpProject()
  for (const [i, value] of [
    "gh-attach",
    "browser",
    "gh-attach,browser"
  ].entries()) {
    const r = init(root, `local-${i}`, {
      ticket: "none",
      vcs: "none",
      "image-upload": value
    })
    expect(r.code).toBe(0)
    expect(r.out.state.imageUpload).toStrictEqual({
      ghAttach: false,
      browser: false
    })
    run(root, ["stop", "--slug", `local-${i}`, "--reason", "test"])
  }
  // local でも値域の外は拒否する
  const bad = init(root, "local-bad", {
    ticket: "none",
    vcs: "none",
    "image-upload": "all"
  })
  expect(bad.code).toBe(1)
})

test("set-integration は ticket・vcs・imageUpload を書き換え、GitHub を使わなければ imageUpload を両方 false にする", () => {
  const root = tmpProject()
  init(root)
  const toLocal = run(root, [
    "set-integration",
    "--slug",
    "demo",
    "--ticket",
    "none",
    "--vcs",
    "none",
    "--image-upload",
    "gh-attach,browser"
  ])
  expect(toLocal.code).toBe(0)
  expect(toLocal.out.state).toMatchObject({ ticket: "none", vcs: "none" })
  expect(toLocal.out.state.imageUpload).toStrictEqual({
    ghAttach: false,
    browser: false
  })
  const toGithub = run(root, [
    "set-integration",
    "--slug",
    "demo",
    "--ticket",
    "github",
    "--vcs",
    "github",
    "--image-upload",
    "gh-attach"
  ])
  expect(toGithub.code).toBe(0)
  const saved = run(root, ["get", "--slug", "demo"]).out.state
  expect(saved).toMatchObject({ ticket: "github", vcs: "github" })
  expect(saved.imageUpload).toStrictEqual({ ghAttach: true, browser: false })
})

test("set-integration は、記録済みの課題を指せなくなる ticket への変更を拒む", () => {
  const change = (from: string, issue: string | null, to: string) => {
    const root = tmpProject()
    init(root, "demo", { ticket: from, issue })
    return run(root, [
      "set-integration",
      "--slug",
      "demo",
      "--ticket",
      to,
      "--vcs",
      "github",
      "--image-upload",
      "none"
    ])
  }
  for (const [from, issue, to] of [
    ["github", "12", "backlog"],
    ["github", "12", "gitlab"],
    ["backlog", "PROJ-1", "github"],
    ["none", "12", "backlog"]
  ]) {
    const r = change(from, issue, to)
    expect(r.code, `${from} ${to}`).toBe(1)
    expect(r.err).toMatch(/ticket を .* に変えられません/)
  }
  for (const [from, issue, to] of [
    ["github", null, "backlog"],
    ["github", "12", "none"],
    ["none", "12", "github"],
    ["backlog", "PROJ-1", "none"]
  ] as const)
    expect(change(from, issue, to).code, `${from} ${to}`).toBe(0)
})

test("init は課題の置き場を config.json から写し、課題を記録した run では後の変更を反映しない", () => {
  const root = tmpProject()
  const config = (body: object) => {
    fs.mkdirSync(path.join(root, ".codiel"), { recursive: true })
    fs.writeFileSync(
      path.join(root, ".codiel/config.json"),
      JSON.stringify(body)
    )
  }
  const set = (ticket: string) =>
    run(root, [
      "set-integration",
      "--slug",
      "demo",
      "--ticket",
      ticket,
      "--vcs",
      "gitlab",
      "--image-upload",
      "none"
    ]).out.state
  const host = "https://gl.example.com"
  config({ ticket: "gitlab", ticketProject: "g/a", hosts: { gitlab: host } })
  const st = init(root, "demo", { ticket: "gitlab", vcs: "gitlab", issue: "3" })
  expect(st.out.state).toMatchObject({ ticketProject: "g/a", ticketHost: host })
  // 同じ番号が別のプロジェクトの課題を指さないよう、置き場を変えない
  config({ ticket: "gitlab", ticketProject: "g/b" })
  expect(set("gitlab")).toMatchObject({
    ticketProject: "g/a",
    ticketHost: host
  })
  expect(set("none")).toMatchObject({ ticketProject: null, ticketHost: null })
})

test("設定が無い run は、課題の置き場を null で持つ", () => {
  const st = init(tmpProject()).out.state
  expect(st).toMatchObject({ ticketProject: null, ticketHost: null })
})

test("--integration を渡すと、--ticket と --vcs に分かれたことを案内する", () => {
  const r = run(tmpProject(), ["set-integration", "--integration", "github"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/--ticket と --vcs に分かれました/)
})

test("set-integration は引数の省略・値域の外・終端の run を拒否する", () => {
  const root = tmpProject()
  init(root)
  const base = ["set-integration", "--slug", "demo"]
  const cases: [string[], RegExp][] = [
    [["--image-upload", "none"], /--ticket が必要です/],
    [["--ticket", "none", "--image-upload", "none"], /--vcs が必要です/],
    [["--ticket", "none", "--vcs", "none"], /--image-upload が必要です/],
    [
      ["--ticket", "svn", "--vcs", "none", "--image-upload", "none"],
      /不正な --ticket/
    ],
    [
      ["--ticket", "github", "--vcs", "github", "--image-upload", "both"],
      /不正な --image-upload/
    ]
  ]
  for (const [args, msg] of cases) {
    const r = run(root, [...base, ...args])
    expect(r.code).toBe(1)
    expect(r.err).toMatch(msg)
  }
  expect(run(root, ["get", "--slug", "demo"]).out.state.vcs).toBe("github")
  run(root, ["stop", "--slug", "demo", "--reason", "test"])
  const stopped = run(root, [
    ...base,
    "--ticket",
    "none",
    "--vcs",
    "none",
    "--image-upload",
    "none"
  ])
  expect(stopped.code).toBe(1)
  expect(stopped.err).toMatch(/すでに終端状態です/)
})

// --- init の重複と domainMode ---

test("init --domain-mode はモードを記録し、未指定ならキーを持たせない", () => {
  const root = tmpProject()
  const mapped = init(root, "one", {}, ["--domain-mode", "mapped"])
  run(root, ["stop", "--slug", "one", "--reason", "test"])
  const unscoped = init(root, "two", {}, ["--domain-mode", "unscoped"])
  run(root, ["stop", "--slug", "two", "--reason", "test"])
  const unspecified = init(root, "three")
  expect(mapped.out.state.domainMode).toBe("mapped")
  expect(unscoped.out.state.domainMode).toBe("unscoped")
  const saved = ["one", "two", "three"].map((s) =>
    JSON.parse(fs.readFileSync(statePath(root, s), "utf8"))
  )
  expect(saved[0].domainMode).toBe("mapped")
  expect(saved[1].domainMode).toBe("unscoped")
  expect("domainMode" in saved[2]).toBe(false)
  expect(unspecified.out.state.version).toBe(2)
})

test("init --domain-mode は不正値を拒否して state.json を作らない", () => {
  const root = tmpProject()
  const r = init(root, "demo", {}, ["--domain-mode", "invalid"])
  expect(r.code).toBe(1)
  expect(r.err).toContain("invalid")
  expect(r.err).toContain("mapped")
  expect(r.err).toContain("unscoped")
  expect(fs.existsSync(statePath(root, "demo"))).toBe(false)
})

test("同じ slug の state がある間は init が失敗する", () => {
  const root = tmpProject()
  init(root)
  const r = init(root)
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/既にあります/)
  expect(r.err).toContain("reopen")
})

test("終端状態(stopped)の slug でも init は失敗し、reopen を案内する", () => {
  const root = tmpProject()
  init(root)
  run(root, ["stop", "--slug", "demo", "--reason", "test"])
  const r = init(root)
  expect(r.code).toBe(1)
  expect(r.err).toContain("reopen --slug demo")
})

test("別の slug に未完了の run があると init が失敗し、その run を終端にした後は通る(C3-09)", () => {
  const root = tmpProject()
  expect(init(root, "first").code).toBe(0)
  const blocked = init(root, "second")
  expect(blocked.code).toBe(1)
  expect(blocked.err).toMatch(/first/)
  expect(fs.existsSync(statePath(root, "second"))).toBe(false)
  expect(run(root, ["stop", "--slug", "first", "--reason", "test"]).code).toBe(
    0
  )
  expect(init(root, "second").code).toBe(0)
})

// --- get / stop と --slug ---

test("get は run の state を返す", () => {
  const root = tmpProject()
  init(root)
  const r = run(root, ["get", "--slug", "demo"])
  expect(r.code).toBe(0)
  expect(r.out.state.runId).toBe("demo")
})

test("get --active はアクティブな v2 の run の一覧を返す", () => {
  const root = tmpProject()
  init(root, "one")
  init(root, "two")
  run(root, ["stop", "--slug", "two", "--reason", "test"])
  const r = run(root, ["get", "--active"])
  expect(r.code).toBe(0)
  expect(
    r.out.runs.map((x: { state: { runId: string } }) => x.state.runId)
  ).toStrictEqual(["one"])
  expect(r.err).toBe("")
})

test("stop は終端状態のときに失敗する", () => {
  const root = tmpProject()
  init(root)
  run(root, ["stop", "--slug", "demo", "--reason", "test"])
  const r = run(root, ["stop", "--slug", "demo", "--reason", "test again"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/すでに終端状態です/)
})

test("stop --reason intent-updated は stopReason に記録される", () => {
  const root = tmpProject()
  init(root)
  const r = run(root, ["stop", "--slug", "demo", "--reason", "intent-updated"])
  expect(r.code).toBe(0)
  expect(r.out.state.status).toBe("stopped")
  expect(r.out.state.stopReason).toBe("intent-updated")
})

test("--slug の省略・不正な形・存在しない run はどのコマンドでも失敗する", () => {
  const root = tmpProject()
  const noRun = run(root, ["start-phase", "intent", "--slug", "nope"])
  expect(noRun.code).toBe(1)
  expect(noRun.err).toMatch(/run が存在しません: nope/)
  const noRunClear = run(root, ["clear-test-edit", "--slug", "nope"])
  expect(noRunClear.code).toBe(1)
  expect(noRunClear.err).toMatch(/run が存在しません: nope/)
  const noSlug = run(root, ["start-phase", "intent"])
  expect(noSlug.code).toBe(1)
  expect(noSlug.err).toMatch(/--slug が必要です/)
  const noSlugClear = run(root, ["clear-test-edit"])
  expect(noSlugClear.code).toBe(1)
  expect(noSlugClear.err).toMatch(/--slug が必要です/)
  const traversal = run(root, ["get", "--slug", "../demo"])
  expect(traversal.code).toBe(1)
  expect(traversal.err).toMatch(/不正な --slug/)
})

// --- フェーズ列とゲート ---

test("init は AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE が 1・true・on のときだけ adjust を有効と記録する", () => {
  const root = tmpProject()
  const cases = { "1": true, " TRUE ": true, on: true, "0": false, yes: false }
  for (const [i, [value, expected]] of Object.entries(cases).entries()) {
    const slug = `s${i}`
    withAdjustEnv(value, () =>
      expect(init(root, slug).out.state.adjustEnabled, value).toBe(expected)
    )
    expect(run(root, ["stop", "--slug", slug, "--reason", "x"]).code).toBe(0)
  }
  withAdjustEnv(undefined, () =>
    expect(init(root, "unset").out.state.adjustEnabled).toBe(false)
  )
})
