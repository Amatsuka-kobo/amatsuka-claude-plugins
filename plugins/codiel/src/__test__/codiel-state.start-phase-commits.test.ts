import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  codeRun,
  commitFiles,
  gateArgs,
  git,
  init,
  latestState,
  passThrough,
  run,
  tmpProject,
  UNTIL_PR
} from "./helpers/codiel-state-fixtures.js"

test("start-phase は、直前のゲート付きフェーズの pass-gate の後にコミットがあれば code 系フェーズを開始しない(W4R2-04)", () => {
  const root = codeRun()
  expect(run(root, gateArgs("test-code")).code).toBe(0)
  const passed = git(root, "rev-parse", "HEAD")
  git(root, "commit", "-q", "--allow-empty", "-m", "unevaluated")
  const head = git(root, "rev-parse", "HEAD")
  const r = run(root, ["start-phase", "implement", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toContain(
    `test-code を通した後にコミットがある(${passed}..${head})。コミットを残すなら、run を stop してから reopen --to test-code でそのフェーズをやり直してください。残さないなら、コミットを取り消してから続けてください`
  )
  const st = latestState(root, "demo")
  expect(st.phases.implement.status).toBe("pending")
  expect(st.phases.implement.startHead).toBeUndefined()
  // コミットを戻せば開始できる
  git(root, "reset", "-q", "--hard", passed)
  expect(run(root, ["start-phase", "implement", "--slug", "demo"]).code).toBe(0)
})

const SPEC_DOC = "docs/codiel/tests/units/demo/spec.md"

const PLAN_DOC = "docs/codiel/runs/demo/dev-plan.md"

// 文書を書いてから test-spec と dev-plan を順に通す。
// commitAfter が真なら、各フェーズのゲート通過の直後に文書をコミットする
function passDocStage(
  root: string,
  order: string[],
  commitAfter: boolean
): void {
  passThrough(root, "demo", ["intent", "discuss", "design"])
  for (const ph of order) {
    const doc = ph === "test-spec" ? SPEC_DOC : PLAN_DOC
    fs.mkdirSync(path.dirname(path.join(root, doc)), { recursive: true })
    fs.writeFileSync(path.join(root, doc), `# ${ph}\n`)
    passThrough(root, "demo", [ph])
    if (commitAfter) commitFiles(root, [doc], ph)
  }
}

test("start-phase は、文書のフェーズの後に文書だけをコミットしていれば code 系フェーズを開始する", () => {
  const root = tmpProject()
  init(root)
  // test-spec を先に通して文書をコミットせず、dev-plan の後に dev-plan.md だけをコミットした
  passDocStage(root, ["test-spec", "dev-plan"], false)
  commitFiles(root, [PLAN_DOC], "dev-plan")
  const r = run(root, ["start-phase", "test-code", "--slug", "demo"])
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases["test-code"].startHead).toBe(
    git(root, "rev-parse", "HEAD")
  )
})

test("start-phase test-code は、test-spec と dev-plan の両方の文書のコミットを許し、先に通したほうの passedHead を起点にする", () => {
  for (const order of [
    ["test-spec", "dev-plan"],
    ["dev-plan", "test-spec"]
  ]) {
    const root = tmpProject()
    init(root)
    passDocStage(root, order, true)
    const st = latestState(root, "demo")
    // 後に通したほうの passedHead は、先に通したほうの文書のコミットを含む
    expect(st.phases[order[0]].passedHead).not.toBe(
      st.phases[order[1]].passedHead
    )
    const r = run(root, ["start-phase", "test-code", "--slug", "demo"])
    expect(r.code, `${order.join("→")}: ${r.err}`).toBe(0)
  }
})

test("start-phase は、文書のフェーズを通したときの HEAD が今の HEAD の祖先でなければ code 系フェーズを開始せず、その HEAD を出す", () => {
  const root = tmpProject()
  init(root)
  passDocStage(root, ["test-spec", "dev-plan"], true)
  const base = latestState(root, "demo").phases["test-spec"].passedHead
  // 通した後のコミットを捨てて、別の履歴に付け替えた
  git(root, "checkout", "-q", "--orphan", "other")
  git(root, "commit", "-q", "--allow-empty", "-m", "other")
  const r = run(root, ["start-phase", "test-code", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toContain(
    `test-spec・dev-plan を通したときの HEAD(${base})が、今の HEAD(${git(root, "rev-parse", "HEAD")})の祖先ではありません`
  )
  expect(latestState(root, "demo").phases["test-code"].status).toBe("pending")
})

test("start-phase は、文書のフェーズの後に文書のほかのファイルもコミットしていれば開始せず、そのパスを出す", () => {
  const root = tmpProject()
  init(root)
  commitFiles(root, ["old.txt"], "old")
  passDocStage(root, ["test-spec", "dev-plan"], true)
  const clean = git(root, "rev-parse", "HEAD")
  const base = latestState(root, "demo").phases["test-spec"].passedHead
  commitFiles(root, ["src/extra.ts"], "after")
  let r = run(root, ["start-phase", "test-code", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toContain(
    `test-spec・dev-plan を通した後に、文書のフェーズの成果物のほかのファイルのコミットがある(${base}..${git(root, "rev-parse", "HEAD")}: src/extra.ts)`
  )
  expect(latestState(root, "demo").phases["test-code"].status).toBe("pending")
  // 名前の変更は移動元も見る(移動先が成果物のパスでも、移動元は許されない)
  git(root, "reset", "-q", "--hard", clean)
  fs.renameSync(path.join(root, "old.txt"), path.join(root, PLAN_DOC))
  git(root, "add", "-A", "--", "old.txt", PLAN_DOC)
  git(root, "commit", "-q", "-m", "rename")
  r = run(root, ["start-phase", "test-code", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/: old\.txt\)/)
})

// intent-sync が設計資料を basicDesignDir(既定は docs/design)の下に書き、コミットした後、pr と review を通してから始める fix-loop
function intentSyncThenPr(
  config: string | null,
  rel: string
): { root: string; r: ReturnType<typeof run> } {
  const root = tmpProject()
  if (config !== null) {
    fs.mkdirSync(path.join(root, ".codiel"), { recursive: true })
    fs.writeFileSync(path.join(root, ".codiel/config.json"), config)
  }
  expect(init(root).code).toBe(0)
  passThrough(root, "demo", UNTIL_PR)
  commitFiles(root, [rel], "after intent-sync")
  // intent-sync の次に連続性を照らすのは、pr と review の後に始める fix-loop
  passThrough(root, "demo", ["pr", "review"])
  return { root, r: run(root, ["start-phase", "fix-loop", "--slug", "demo"]) }
}

test("start-phase fix-loop は、intent-sync の後の basicDesignDir(既定は docs/design)の下のコミットを許す", () => {
  const a = intentSyncThenPr(null, "docs/design/overview.md")
  expect(a.r.code, a.r.err).toBe(0)
  const b = intentSyncThenPr(
    '{"basicDesignDir": "specs/basic"}',
    "specs/basic/overview.md"
  )
  expect(b.r.code, b.r.err).toBe(0)
})

test("start-phase fix-loop は、intent-sync の後の製品コードと、設定で外れた既定の置き場のコミットを拒む", () => {
  const a = intentSyncThenPr(null, "src/product.ts")
  expect(a.r.code).toBe(1)
  expect(a.r.err).toContain("src/product.ts")
  const b = intentSyncThenPr(
    '{"basicDesignDir": "specs/basic"}',
    "docs/design/overview.md"
  )
  expect(b.r.code).toBe(1)
})

test("start-phase fix-loop は、basicDesignDir が不正なら、キーの名前と不正な理由を示して失敗する", () => {
  for (const [value, reason] of [
    ["1", "basicDesignDir は文字列にしてください"],
    ['"/abs"', "basicDesignDir には repoRoot 相対のパスを書いてください"],
    ['"../up"', "basicDesignDir に .. のセグメントは使えません"]
  ]) {
    const root = tmpProject()
    expect(init(root).code).toBe(0)
    passThrough(root, "demo", UNTIL_PR)
    commitFiles(root, ["docs/design/overview.md"], "after intent-sync")
    passThrough(root, "demo", ["pr", "review"])
    fs.mkdirSync(path.join(root, ".codiel"), { recursive: true })
    fs.writeFileSync(
      path.join(root, ".codiel/config.json"),
      `{"basicDesignDir": ${value}}`
    )
    const r = run(root, ["start-phase", "fix-loop", "--slug", "demo"])
    expect(r.code, value).toBe(1)
    expect(r.err, value).toContain(".codiel/config.json を読めません")
    expect(r.err, value).toContain(reason)
  }
})
