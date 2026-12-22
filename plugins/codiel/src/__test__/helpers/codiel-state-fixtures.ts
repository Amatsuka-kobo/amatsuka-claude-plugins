import { expect } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { GATED } from "../../codiel-state.js"
import { runCli } from "./run-cli.js"

export const UNTIL_PR = [
  "intent",
  "discuss",
  "design",
  "test-spec",
  "dev-plan",
  "test-code",
  "implement",
  "test-loop",
  "intent-sync"
]

export const UNTIL_REVIEW = [...UNTIL_PR, "pr", "review"]

export const UNTIL_FINALIZE = [...UNTIL_REVIEW, "fix-loop", "triage"]

export const INIT_DEFAULTS: Record<string, string> = {
  intent: "docs/intents/2026-09-27-demo.md",
  ticket: "github",
  vcs: "github",
  scale: "standard",
  "knowledge-target": "metatron",
  "image-upload": "gh-attach,browser"
}

// git のリポジトリ(空のコミット 1 つ)にする。code 系フェーズの start-phase が HEAD を読むため
export function git(root: string, ...args: string[]): string {
  const r = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
    { cwd: root, encoding: "utf8" }
  )
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`)
  return r.stdout.trim()
}

export function tmpProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codiel-state-"))
  git(root, "init", "-q")
  git(root, "commit", "-q", "--allow-empty", "-m", "init")
  return root
}

export function run(cwd: string, args: string[]) {
  return runCli(cwd, args)
}

// AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE を value にして fn を呼ぶ。undefined は未設定
export function withAdjustEnv<T>(value: string | undefined, fn: () => T): T {
  const key = "AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE"
  const before = process.env[key]
  const set = (v: string | undefined) => {
    if (v === undefined) delete process.env[key]
    else process.env[key] = v
  }
  set(value)
  try {
    return fn()
  } finally {
    set(before)
  }
}

// init の必須フラグを既定値で埋める。over で値を替え、null を渡すとそのフラグを省く
export function init(
  root: string,
  slug = "demo",
  over: Record<string, string | null> = {},
  extra: string[] = []
) {
  const args = ["init", "--slug", slug]
  for (const [k, v] of Object.entries({ ...INIT_DEFAULTS, ...over }))
    if (v !== null) args.push(`--${k}`, v)
  return run(root, [...args, ...extra])
}

export function statePath(root: string, slug: string): string {
  return path.join(root, ".codiel/runs", slug, "state.json")
}

// pass-gate の検査の入口。intent を in_progress にした run を作る
export function gateRun(): string {
  const root = tmpProject()
  init(root)
  run(root, ["start-phase", "intent", "--slug", "demo"])
  return root
}

export function gateArgs(phase: string): string[] {
  return ["pass-gate", phase, "--slug", "demo"]
}

// test-code を in_progress にした run(開始の HEAD を記録済み)
export function codeRun(): string {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, 5))
  run(root, ["start-phase", "test-code", "--slug", "demo"])
  return root
}

// ファイルを書いて(内容が無ければ既存のまま)コミットする
export function commitFiles(
  root: string,
  rels: string[],
  message: string
): void {
  for (const rel of rels) {
    const file = path.join(root, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    if (!fs.existsSync(file)) fs.writeFileSync(file, `# ${rel}\n`)
  }
  git(root, "add", "--", ...rels)
  git(root, "commit", "-q", "-m", message)
}

export function stepAdd(
  root: string,
  id: string,
  files: string[],
  deps: string[] = [],
  extra: string[] = []
) {
  return run(root, [
    "step-add",
    "--slug",
    "demo",
    "--id",
    id,
    "--files",
    JSON.stringify(files),
    "--deps",
    JSON.stringify(deps),
    ...extra
  ])
}

// test-code と test-loop の仕様のディレクトリを登録する。--files は渡さない
export function specAdd(
  root: string,
  kind: string,
  id: string,
  extra: string[] = []
) {
  const args = ["step-add", "--slug", "demo", "--kind", kind, "--id", id]
  return run(root, [...args, ...extra])
}

// slug の run の state を読む
export function latestState(root: string, slug: string) {
  return JSON.parse(fs.readFileSync(statePath(root, slug), "utf8"))
}

// phase を pass-gate で通す
export function passGate(root: string, phase: string) {
  return run(root, gateArgs(phase))
}

// 各フェーズを start して、GATED は pass-gate、それ以外は complete-phase で通す
export function passThrough(
  root: string,
  slug: string,
  phases: string[]
): void {
  for (const ph of phases) {
    expect(run(root, ["start-phase", ph, "--slug", slug]).code, ph).toBe(0)
    const done = [
      GATED.has(ph) ? "pass-gate" : "complete-phase",
      ph,
      "--slug",
      slug
    ]
    if (ph === "pr") done.push("--pr-url", "u")
    expect(run(root, done).code, ph).toBe(0)
  }
}

// triage の後の adjust に入り、何も変えずに finalize へ進める
export function passAdjust(root: string, slug: string): void {
  // adjust-end は今のブランチを run のブランチと照らす
  if (git(root, "branch", "--show-current") !== `codiel/${slug}`)
    git(root, "switch", "-q", "-C", `codiel/${slug}`)
  expect(run(root, ["adjust-start", "--slug", slug]).code).toBe(0)
  const r = run(root, ["adjust-end", "--slug", slug, "--to", "continue"])
  expect(r.code, r.err).toBe(0)
}

export function fullRun(root: string, slug: string): void {
  passThrough(root, slug, UNTIL_FINALIZE)
  passAdjust(root, slug)
  expect(run(root, ["finalize", "--slug", slug]).code).toBe(0)
}

// --- 待ち ---
