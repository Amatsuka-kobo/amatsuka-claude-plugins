import { expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { runTs } from "../../testing/run-ts.js"
import {
  advanceRunTo,
  CLI,
  hook,
  INIT_DEFAULTS,
  initOnly,
  intentPath,
  SLUG,
  setupRun,
  writeConfig
} from "./helpers/guard-write-fixtures.js"

// ---------------------------------------------------------------------------
// docs/intents/** の規則(設計書 §6.8)。判定の順序は
// どのフェーズでも通し、テストの保護と config.json の検査に回さない
// ---------------------------------------------------------------------------

test("state.intent のファイルは intent・discuss・design・implement フェーズで書き込める", () => {
  const rootIntent = setupRun()
  expect(hook(rootIntent, "Write", intentPath(rootIntent))).toBe(null)

  for (const phase of ["discuss", "design", "implement"]) {
    const root = setupRun()
    advanceRunTo(root, phase)
    expect(hook(root, "Write", intentPath(root))).toBe(null)
  }
})

test("state.intent のファイルは review・fix-loop・finalize フェーズでも書き込める", () => {
  for (const phase of ["review", "fix-loop", "finalize"]) {
    const root = setupRun()
    advanceRunTo(root, phase)
    expect(hook(root, "Write", intentPath(root))).toBe(null)
  }
})

test("docs/intents/** は、どのフェーズでも通す", () => {
  const root = setupRun()
  for (const phase of [
    "intent",
    "discuss",
    "design",
    "test-spec",
    "dev-plan",
    "test-code",
    "implement",
    "test-loop",
    "intent-sync",
    "pr",
    "review",
    "fix-loop",
    "triage",
    "finalize"
  ]) {
    advanceRunTo(root, phase)
    for (const f of [
      "docs/intents/2026-09-27-other.md",
      "docs/intents/domains/frontend.md",
      "docs/intents/design/api.md"
    ])
      expect(hook(root, "Write", path.join(root, f)), `${phase} ${f}`).toBe(
        null
      )
  }
})

test("docs/intents/** は config.json が不正でも通し、隣のパスは拒否する(大文字小文字の違う綴りも同じ)", () => {
  const root = setupRun()
  advanceRunTo(root, "implement")
  writeConfig(root, "{ ")
  for (const f of [
    "docs/intents/2026-09-27-other.md",
    "docs/Intents/Domains/frontend.md",
    "docs/intents/Design/api.md"
  ])
    expect(hook(root, "Write", path.join(root, f)), f).toBe(null)
  expect(
    hook(root, "Write", path.join(root, "docs/notes.md"))?.permissionDecision
  ).toBe("deny")
})

test("phase null で docs/intents/*.md 以外(.codiel 外のソース)への書き込みも素通し(#578)", () => {
  const root = initOnly()
  expect(hook(root, "Write", path.join(root, "src/app.ts"))).toBe(null)
})

test("active run が無ければ docs/intents/** への書き込みも素通し", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"))
  expect(
    hook(root, "Write", path.join(root, "docs/intents/2026-09-27-x.md"))
  ).toBe(null)
  expect(
    hook(root, "Write", path.join(root, "docs/intents/domains/frontend.md"))
  ).toBe(null)
})

// ---------------------------------------------------------------------------
// intent 文書の基準は repoRoot(git ルート)である(設計書 §6.2.1・§6.3.1・§6.8)。
// `.codiel` を git ルートの下のディレクトリに作った構成では codielRoot と一致しない。
// ---------------------------------------------------------------------------

// git ルート repo の下の repo/app に .codiel を置き、cwd=repo/app で init する。
function setupNestedRun(): { repo: string; app: string } {
  const repo = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "gw-nested-"))
  )
  execFileSync("git", ["init", "-q"], { cwd: repo, stdio: "ignore" })
  const app = path.join(repo, "app")
  fs.mkdirSync(app)
  const args = ["init", "--slug", SLUG]
  for (const [k, v] of Object.entries(INIT_DEFAULTS)) args.push(`--${k}`, v)
  runTs(CLI, args, { cwd: app })
  return { repo, app }
}

test(".codiel が git ルートの下にあっても、docs/intents/** は repoRoot 基準で通る", () => {
  const { repo, app } = setupNestedRun()
  advanceRunTo(app, "implement")
  writeConfig(app, "{ ")
  expect(
    hook(app, "Write", path.join(repo, "docs/intents/domains/frontend.md"))
  ).toBeNull()
  expect(
    hook(app, "Write", path.join(repo, "docs/notes.md"))?.permissionDecision
  ).toBe("deny")
})

test("symlink 経由の cwd で docs/intents/domains/ がまだ無くても、持続層への書き込みと見分ける", () => {
  const real = fs.realpathSync(setupRun())
  advanceRunTo(real, "implement")
  writeConfig(real, "{ ")
  const link = path.join(
    fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gw-link-"))),
    "repo-link"
  )
  fs.symlinkSync(real, link, "dir")
  // 親ディレクトリ(docs/intents/domains/)が無いので、1 段の実体化では論理パスのまま残り、
  // 実体パスの repoRoot との相対が ../ に落ちて拒否になる
  expect(
    hook(link, "Write", path.join(link, "docs/intents/domains/frontend.md"))
  ).toBeNull()
})
