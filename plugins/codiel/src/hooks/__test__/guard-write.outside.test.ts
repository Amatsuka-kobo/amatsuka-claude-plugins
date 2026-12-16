import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import {
  advanceRunTo,
  DOMAINS,
  hook,
  patchState,
  setupRun,
  writeArchitecture
} from "./helpers/guard-write-fixtures.js"

// chat-history などが run の間に書く、メインの作業ツリーの外の一時ファイル(#574)
function outsideFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gw-outside-"))
  return path.join(dir, "temp", "a.session-title.md")
}

test.each([
  "intent",
  "design",
  "pr",
  "review",
  "triage"
])("%s フェーズ中も、メインの作業ツリーの外への Write は素通し(無出力)", (phase) => {
  const root = setupRun()
  advanceRunTo(root, phase)
  expect(hook(root, "Write", outsideFile())).toBe(null)
})

test("ドメインを設定して委譲している間も、メインの作業ツリーの外への Write は素通し", () => {
  const root = setupRun()
  advanceRunTo(root, "implement")
  writeArchitecture(root, DOMAINS)
  patchState(root, (s) => {
    s.domain = "frontend"
  })
  expect(hook(root, "Write", outsideFile())).toBe(null)
  // 作業ツリーの中の範囲外は、今までどおり確かめる
  expect(
    hook(root, "Write", path.join(root, "src/server/a.ts"))?.permissionDecision
  ).toBe("ask")
})

test("外の symlink が作業ツリーの中を指すなら、中への書き込みとして判定する", () => {
  const root = setupRun()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gw-link-"))
  fs.mkdirSync(path.join(root, "src"), { recursive: true })
  fs.symlinkSync(path.join(root, "src"), path.join(outside, "src"), "dir")
  expect(
    hook(root, "Write", path.join(outside, "src/app.ts"))?.permissionDecision
  ).toBe("ask")
})

// 外のパスを起点に、OS がたどると作業ツリーの中へ届く 2 つの形(PR #576 の第1巡 R1-1・R1-2)
function aliasesIntoRepo(root: string): { dotdot: string; dangling: string } {
  fs.mkdirSync(path.join(root, "src/sub"), { recursive: true })
  const o = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gw-alias-")))
  fs.symlinkSync(path.join(root, "src/sub"), path.join(o, "link"), "dir")
  // 指す先はまだ無い。書き込むと src/evil.ts ができる
  fs.symlinkSync(path.join(root, "src/evil.ts"), path.join(o, "x"))
  return { dotdot: `${o}/link/../a.ts`, dangling: path.join(o, "x") }
}

test.each([
  "standard",
  "workflow"
])("%s モード: 外の link/../ と、指す先の無い外の symlink から中へ届く書き込みは ask", (mode) => {
  const root = setupRun()
  if (mode === "workflow")
    patchState(root, (s) => {
      s.mode = "workflow"
    })
  advanceRunTo(root, "design")
  const { dotdot, dangling } = aliasesIntoRepo(root)
  expect(hook(root, "Write", dotdot)?.permissionDecision).toBe("ask")
  expect(hook(root, "Write", dangling)?.permissionDecision).toBe("ask")
})

test("外への Write を通しても、state.json への別名の書き込みは deny のまま", () => {
  const root = setupRun()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gw-link-"))
  fs.symlinkSync(
    path.join(root, ".codiel/runs"),
    path.join(outside, "runs"),
    "dir"
  )
  expect(
    hook(root, "Write", path.join(outside, "runs/demo/state.json"))
      ?.permissionDecision
  ).toBe("deny")
})
