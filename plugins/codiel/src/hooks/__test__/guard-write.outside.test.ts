import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  advanceRunTo,
  DOMAINS,
  hook,
  patchState,
  setupRun,
  writeArchitecture,
  writeConfig
} from "./helpers/guard-write-fixtures.js"
import { advanceSubTo, setupWorkflowRun } from "./helpers/workflow-fixtures.js"

// 中と判定した書き込みを観測できるようにする。config.json が不正なら、review は中への書き込みを
// 拒否し、外への書き込みは通す
const denyInside = (root: string): void => writeConfig(root, "{ ")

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
  denyInside(root)
  expect(hook(root, "Write", outsideFile())).toBe(null)
  // 中への書き込みは、design は通し、pr・review・triage は拒否する
  if (phase === "pr" || phase === "review" || phase === "triage")
    expect(
      hook(root, "Write", path.join(root, "src/app.ts"))?.permissionDecision
    ).toBe("deny")
})

test("ドメインを設定して委譲している間も、メインの作業ツリーの外への Write は素通し", () => {
  const root = setupRun()
  advanceRunTo(root, "implement")
  writeArchitecture(root, DOMAINS)
  patchState(root, (s) => {
    s.domain = "frontend"
  })
  expect(hook(root, "Write", outsideFile())).toBe(null)
})

test("外の symlink が作業ツリーの中を指すなら、中への書き込みとして判定する", () => {
  const root = setupRun()
  advanceRunTo(root, "review")
  denyInside(root)
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gw-link-"))
  fs.mkdirSync(path.join(root, "src"), { recursive: true })
  fs.symlinkSync(path.join(root, "src"), path.join(outside, "src"), "dir")
  expect(
    hook(root, "Write", path.join(outside, "src/app.ts"))?.permissionDecision
  ).toBe("deny")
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
])("%s モード: 外の link/../ と、指す先の無い外の symlink から中へ届く書き込みは deny", (mode) => {
  const root = setupRun()
  if (mode === "workflow")
    patchState(root, (s) => {
      s.mode = "workflow"
    })
  advanceRunTo(root, "review")
  denyInside(root)
  const { dotdot, dangling } = aliasesIntoRepo(root)
  expect(hook(root, "Write", dotdot)?.permissionDecision).toBe("deny")
  expect(hook(root, "Write", dangling)?.permissionDecision).toBe("deny")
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

// PR #576 の第2巡 R2-2: 外の symlink の後ろの `..` の先に、指す先の無い symlink を置く形
test("外の link/../ の先の、指す先の無い symlink から中へ届く書き込みは deny", () => {
  const root = setupRun()
  advanceRunTo(root, "review")
  denyInside(root)
  const o = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gw-dd-")))
  const p = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gw-dd-p-")))
  fs.mkdirSync(path.join(p, "child"))
  fs.symlinkSync(path.join(p, "child"), path.join(o, "link"), "dir")
  fs.mkdirSync(path.join(root, "src"), { recursive: true })
  fs.symlinkSync(path.join(root, "src/evil.ts"), path.join(p, "d"))
  expect(hook(root, "Write", `${o}/link/../d`)?.permissionDecision).toBe("deny")
})

// R2-3: 外にある、中のファイルへの hard link
test("外の hard link から中のファイルを書く書き込みは deny", () => {
  const root = setupRun()
  advanceRunTo(root, "review")
  denyInside(root)
  const inner = path.join(root, "src/app.ts")
  fs.mkdirSync(path.dirname(inner), { recursive: true })
  fs.writeFileSync(inner, "orig\n")
  const outer = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "gw-hl-")),
    "app.ts"
  )
  fs.linkSync(inner, outer)
  expect(hook(root, "Write", outer)?.permissionDecision).toBe("deny")
})

// R2-1: `.codiel/worktrees` が外への symlink のとき、サブの worktree を実体パスで書く形
test("外へ symlink した .codiel/worktrees のサブの worktree を実体パスで書いても判定する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "review")
  denyInside(main)
  const ext = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "gw-wtext-"))
  )
  const wtDir = path.join(main, ".codiel/worktrees")
  fs.renameSync(wtDir, path.join(ext, "worktrees"))
  fs.symlinkSync(path.join(ext, "worktrees"), wtDir, "dir")
  const target = path.join(fs.realpathSync(wt), "src/server/a.ts")
  expect(hook(main, "Write", target)?.permissionDecision).toBe("deny")
})
