import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { windowsCanonicalPath } from "../lib.js"
import {
  advanceRunTo,
  advanceToImplement,
  hook,
  RECORDED,
  SPEC_DIR,
  setupRun,
  writeSpec
} from "./helpers/guard-write-fixtures.js"

test("state.json への直接書き込みは run の有無に関わらず deny(古い置き場の try-1/ も同じ)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  for (const rel of [
    ".codiel/runs/demo/state.json",
    ".codiel/runs/demo/try-1/state.json"
  ]) {
    const r = hook(root, "Write", path.join(root, rel))
    expect(r?.permissionDecision, rel).toBe("deny")
  }
})

test("サブの archive/<m>.json と archive/dropped.json への書き込みは、state.json と同じ文言で deny", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  for (const name of ["1.json", "dropped.json"]) {
    const r = hook(
      root,
      "Write",
      path.join(root, ".codiel/runs/demo/subs/sub-a/archive", name)
    )
    expect(r?.permissionDecision, name).toBe("deny")
    expect(r?.permissionDecisionReason, name).toContain(
      "state.json とサブの archive/*.json は codiel-state スクリプト経由でのみ変更できます"
    )
  }
})

test("アクティブ run がなければ通常の書き込みは素通し(無出力)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  const r = hook(root, "Edit", path.join(root, "src/index.ts"))
  expect(r).toBe(null)
})

test("文書フェーズ(intent)中は、src への書き込みも .codiel 配下も素通し(#578)", () => {
  const root = setupRun()
  expect(hook(root, "Write", path.join(root, "src/app.ts"))).toBe(null)
  expect(
    hook(root, "Write", path.join(root, ".codiel/runs/demo/try-1/issue.md"))
  ).toBe(null)
})

test("implement フェーズ中: src は素通し、testsDir の cases.md と spec.md は deny", () => {
  const root = setupRun()
  advanceToImplement(root)
  expect(hook(root, "Edit", path.join(root, "src/app.ts"))).toBe(null)
  expect(
    hook(
      root,
      "Edit",
      path.join(root, "docs/codiel/tests/e2e/frontend/login/cases.md")
    )?.permissionDecision
  ).toBe("deny")
  expect(
    hook(
      root,
      "Edit",
      path.join(root, "docs/codiel/tests/e2e/frontend/login/spec.md")
    )?.permissionDecision
  ).toBe("deny")
  expect(
    hook(
      root,
      "Write",
      path.join(root, ".codiel/runs/demo/try-1/steps/step-1/report.md")
    )
  ).toBe(null)
})

test("cwd がサブディレクトリでも state.json への絶対パス書き込みは deny(バイパス再現)", () => {
  const root = setupRun()
  const srcDir = path.join(root, "src")
  fs.mkdirSync(srcDir, { recursive: true })
  const abs = path.join(root, ".codiel/runs/demo/try-1/state.json")
  const r = hook(srcDir, "Write", abs)
  expect(r?.permissionDecision).toBe("deny")
})

test("symlink を通した state.json への Write は deny", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  const tryDir = path.join(root, ".codiel/runs/demo/try-1")
  fs.mkdirSync(tryDir, { recursive: true })
  fs.symlinkSync(tryDir, path.join(root, "link"), "dir")
  const r = hook(root, "Write", path.join(root, "link", "state.json"))
  expect(r?.permissionDecision).toBe("deny")
})

test("symlink を通した alias/../state.json への Write は deny", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  const reports = path.join(root, ".codiel/runs/demo/try-1/reports")
  fs.mkdirSync(reports, { recursive: true })
  fs.symlinkSync(reports, path.join(root, "alias"), "dir")
  // path.join は .. を畳むので、生の文字列で渡す
  const r = hook(root, "Write", `${root}/alias/../state.json`)
  expect(r?.permissionDecision).toBe("deny")
})

test(".codiel/runs 自体が外のディレクトリへの symlink のとき、別名を通した state.json への Write は deny(H3)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gw-runs-"))
  fs.mkdirSync(path.join(outside, "x/try-1"), { recursive: true })
  fs.mkdirSync(path.join(root, ".codiel"))
  fs.symlinkSync(outside, path.join(root, ".codiel/runs"), "dir")
  fs.symlinkSync(
    path.join(outside, "x/try-1"),
    path.join(root, ".codiel/alias"),
    "dir"
  )
  const r = hook(root, "Write", path.join(root, ".codiel/alias/state.json"))
  expect(r?.permissionDecision).toBe("deny")
})

test("存在しない中間ディレクトリを挟んだ nodir/../alias/state.json への Write は deny", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  const tryDir = path.join(root, ".codiel/runs/demo/try-1")
  fs.mkdirSync(tryDir, { recursive: true })
  fs.symlinkSync(tryDir, path.join(root, "alias"), "dir")
  const r = hook(root, "Write", `${root}/nodir/../alias/state.json`)
  expect(r?.permissionDecision).toBe("deny")
})

test("state.json 保護は大文字パスでもバイパスされない(ケース非依存)", () => {
  const root = setupRun()
  const abs = path.join(root, ".CODIEL/RUNS/demo/try-1/state.json")
  const r = hook(root, "Write", abs)
  expect(r?.permissionDecision).toBe("deny")
})

test("discuss フェーズ中: .codiel 配下(agenda.md/discussion.md)も src も素通し", () => {
  const root = setupRun()
  advanceRunTo(root, "discuss")
  expect(
    hook(root, "Write", path.join(root, ".codiel/runs/demo/try-1/agenda.md"))
  ).toBe(null)
  expect(
    hook(
      root,
      "Write",
      path.join(root, ".codiel/runs/demo/try-1/discussion.md")
    )
  ).toBe(null)
  expect(hook(root, "Write", path.join(root, "src/app.ts"))).toBe(null)
  expect(hook(root, "Write", path.join(root, "docs/notes.md"))).toBe(null)
})

test("intent-sync は、src への書き込みも docs と .codiel も素通し", () => {
  const root = setupRun()
  advanceRunTo(root, "intent-sync")
  for (const f of [
    "src/app.ts",
    "docs/notes.md",
    ".codiel/runs/demo/try-1/issue.md"
  ])
    expect(hook(root, "Write", path.join(root, f)), f).toBe(null)
})

test("intent〜dev-plan の各フェーズでは、src への書き込みを素通しする(#578)", () => {
  const root = setupRun()
  for (const phase of [
    "intent",
    "discuss",
    "design",
    "test-spec",
    "dev-plan"
  ]) {
    advanceRunTo(root, phase)
    expect(hook(root, "Write", path.join(root, "src/app.ts")), phase).toBe(null)
  }
})

test("discuss フェーズ中: <runsDir>/<slug>/ の agenda.md・discussion.md は素通し", () => {
  const root = setupRun()
  advanceRunTo(root, "discuss")
  for (const f of ["agenda.md", "discussion.md"])
    expect(
      hook(root, "Write", path.join(root, `docs/codiel/runs/demo/${f}`)),
      f
    ).toBe(null)
})

test("cwd がサブディレクトリでも intent-sync のテストの保護が機能する", () => {
  const root = setupRun()
  advanceRunTo(root, "intent-sync")
  writeSpec(root, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  const srcDir = path.join(root, "src")
  fs.mkdirSync(srcDir, { recursive: true })
  const r = hook(srcDir, "Write", path.join(root, RECORDED))
  expect(r?.permissionDecision).toBe("deny")
})

test("テストの保護の理由の文は、フェーズごとに次に取れる手を含む", () => {
  const root = setupRun()
  writeSpec(root, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  const reason = (phase: string) => {
    advanceRunTo(root, phase)
    return hook(root, "Write", path.join(root, RECORDED))
      ?.permissionDecisionReason
  }
  expect(reason("intent-sync")).toMatch(/人に知らせてください。どのフェーズ/)
  expect(reason("pr")).toMatch(/fix-loop の所見として/)
  expect(reason("review")).toMatch(/fix-loop の所見として/)
  expect(reason("triage")).toMatch(/adjust で直してください/)
  expect(reason("finalize")).toMatch(/adjust で直してください/)
  expect(reason("implement")).toMatch(/テストを変えずに実装を直してください/)
})

test("内部エラーで判定できない書き込みは deny", () => {
  const out = hook(os.tmpdir(), "Write", 5 as unknown as string)
  expect(out?.permissionDecision).toBe("deny")
  expect(out?.permissionDecisionReason).toMatch(/内部エラー/)
})

// Windows では、どれも state.json か archive/1.json の中身を書き換える(#820)
test.each([
  ".codiel/runs/demo/state.json::$DATA",
  ".codiel/runs/demo/STATE.JSON::$data",
  ".codiel/runs/demo/state.json.",
  ".codiel/runs/demo/state.json ",
  ".codiel/runs/demo/state.json. .",
  ".codiel/runs/demo/STATE~1.JSO",
  ".codiel/runs/demo/STATE~1.JSO::$DATA",
  ".codiel/runs/demo/ST12AB~1.JSO",
  ".codiel/runs/demo::$INDEX_ALLOCATION/state.json",
  ".codiel/runs/demo:$I30:$INDEX_ALLOCATION/state.json",
  ".codiel/runs::$INDEX_ALLOCATION/demo/state.json",
  ".codiel::$INDEX_ALLOCATION/runs/demo/state.json",
  ".codiel./runs /demo/state.json",
  "CODIEL~1/runs/demo/state.json",
  ".codiel/runs/demo/subs/a/archive/1.json::$DATA",
  ".codiel/runs/demo/subs/a/archive/1.json.",
  ".codiel/runs/demo/subs/a/archive/1~1.JSO",
  ".codiel/runs/demo/subs/a/archive::$INDEX_ALLOCATION/1.json",
  ".codiel/runs/demo/subs/a/archive./1.json"
])("Windows で state.json か archive を指す %j への書き込みは deny", (rel) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  for (const file of [`${root}/${rel}`, rel])
    expect(hook(root, "Write", file)?.permissionDecision, file).toBe("deny")
})

test("リンクの名前に ::$INDEX_ALLOCATION を付けた state.json への書き込みも deny", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  fs.mkdirSync(path.join(root, ".codiel/runs/demo"), { recursive: true })
  fs.symlinkSync(path.join(root, ".codiel/runs/demo"), path.join(root, "link"))
  const file = `${root}/link::$INDEX_ALLOCATION/state.json`
  expect(hook(root, "Write", file)?.permissionDecision).toBe("deny")
})

test.each([
  ".codiel/runs/demo/reports/a.md",
  ".codiel/runs/demo/reports/a~1.md",
  ".codiel/runs/demo/state.json.md",
  ".codiel/runs/demo/my-state.json",
  ".codiel/runs/demo/results.json",
  ".codiel/runs/demo/archive.json",
  "src/state.json",
  "src/archive/1.json",
  "src/a:b.ts",
  ".github/...md"
])("state.json と archive のどちらも指さない %j は通す", (rel) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  expect(hook(root, "Write", `${root}/${rel}`)).toBe(null)
})

test("runs の実体が外にあるとき、実体のパスで書いた大文字の STATE.JSON も deny", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gw-out-"))
  fs.mkdirSync(path.join(root, ".codiel"))
  fs.symlinkSync(outside, path.join(root, ".codiel/runs"))
  for (const rel of ["demo/STATE.JSON", "demo/subs/a/ARCHIVE/1.JSON"])
    expect(
      hook(root, "Write", path.join(outside, rel))?.permissionDecision,
      rel
    ).toBe("deny")
  expect(hook(root, "Write", path.join(outside, "demo/a.json"))).toBe(null)
})

test.each([
  ["\\\\?\\C:\\p\\state.json::$DATA", "C:\\p\\state.json"],
  ["C:\\p.\\a.md", "C:\\p\\a.md"],
  ["C:\\p\\..\\a~1.md", "C:\\p\\..\\a~1.md"]
])("windowsCanonicalPath は %j を %j に直す", (from, to) => {
  expect(windowsCanonicalPath(from)).toBe(to)
})
