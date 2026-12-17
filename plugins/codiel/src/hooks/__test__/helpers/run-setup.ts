// guard-bash のテストが使う、run を作ってフェーズを進めるヘルパー
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { runStateInProcess } from "../../../__test__/helpers/state-in-process.js"

export const SLUG = "demo"
export const INIT_FLAGS = [
  "--intent",
  "docs/intents/2026-09-27-demo.md",
  "--ticket",
  "github",
  "--vcs",
  "github",
  "--scale",
  "standard",
  "--knowledge-target",
  "metatron",
  "--image-upload",
  "gh-attach,browser"
]

// 前提の組み立て用。子プロセスを起動せずプロセス内で実行し、失敗したら例外にする
export function cli(root: string, args: string[]): string {
  const r = runStateInProcess(root, args)
  if (r.code !== 0)
    throw new Error(
      `codiel-state ${args.join(" ")} が ${r.code} で終了: ${r.stderr}`
    )
  return r.stdout
}

export function git(root: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
    { cwd: root, encoding: "utf8" }
  ).trim()
}

// git のリポジトリ(空のコミット 1 つ)にする。code 系フェーズの start-phase が HEAD を読むため
export function newProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guard-bash-"))
  git(root, "init", "-q")
  git(root, "commit", "-q", "--allow-empty", "-m", "init")
  return root
}

export function passGateOf(root: string, phase: string, slug = SLUG): void {
  cli(root, ["pass-gate", phase, "--slug", slug])
}

// run を作成し、intent フェーズを in_progress にしたところで止める(phase=intent)。
export function setupRun(slug = SLUG): string {
  const root = newProject()
  cli(root, ["init", "--slug", slug, ...INIT_FLAGS])
  cli(root, ["start-phase", "intent", "--slug", slug])
  return root
}

// intent を pass させ、implement フェーズを in_progress にしたところで止める
// (phase=implement, test-loop は未着手 = passed ではない)。
export function setupRunAtImplement(root: string, slug = SLUG): void {
  passGateOf(root, "intent", slug)
  cli(root, ["start-phase", "discuss", "--slug", slug])
  cli(root, ["complete-phase", "discuss", "--slug", slug])
  for (const ph of ["design", "test-spec", "dev-plan", "test-code"]) {
    cli(root, ["start-phase", ph, "--slug", slug])
    passGateOf(root, ph, slug)
  }
  cli(root, ["start-phase", "implement", "--slug", slug])
}

// implement・test-loop・intent-sync まで pass-gate で通し、pr フェーズを
// in_progress にする(phase=pr, test-loop passed)。
export function setupRunAtPr(slug = SLUG): string {
  const root = setupRun(slug)
  setupRunAtImplement(root, slug)
  passGateOf(root, "implement", slug)
  cli(root, ["start-phase", "test-loop", "--slug", slug])
  passGateOf(root, "test-loop", slug)
  cli(root, ["start-phase", "intent-sync", "--slug", slug])
  passGateOf(root, "intent-sync", slug)
  cli(root, ["start-phase", "pr", "--slug", slug])
  return root
}

// pr・review を終え、fix-loop を skip して triage フェーズを in_progress に
// する(phase=triage)。gh issue create のマーカー検査を試すのに使う。
export function setupRunAtTriage(slug = SLUG): string {
  const root = setupRunAtPr(slug)
  cli(root, [
    "complete-phase",
    "pr",
    "--slug",
    slug,
    "--pr-url",
    "https://example.test/pull/1"
  ])
  cli(root, ["start-phase", "review", "--slug", slug])
  cli(root, ["complete-phase", "review", "--slug", slug])
  cli(root, ["skip-phase", "fix-loop", "--slug", slug, "--reason", "不要"])
  cli(root, ["start-phase", "triage", "--slug", slug])
  return root
}
