import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { runTs } from "../../testing/run-ts.js"

export const SCRIPT = fileURLToPath(
  new URL("../../check-intent-env.ts", import.meta.url)
)

export const mockEnv = (binDir: string) => ({
  ...process.env,
  PATH: `${binDir}${path.delimiter}${path.dirname(process.execPath)}`
})

// スクリプトを起動し stdout の JSON を返す。pathDirs 指定時は PATH を差し替える
// (gh / git の有無を擬似するため)
export function runScript(
  cwd: string,
  pathDirs?: string[],
  extra: Record<string, string> = {},
  args: string[] = []
) {
  // PATH を指定しないときも実物の gh を見せない。gh auth status はネットワークに出て
  // 1 回 0.5 秒かかり、結果も環境で変わるため。git は実物を使う
  const dirs = pathDirs ?? [defaultBin()]
  const base = mockEnv(dirs.join(path.delimiter))
  const env: NodeJS.ProcessEnv = { ...base }
  Object.assign(env, extra)
  const stdout = runTs(SCRIPT, [cwd, ...args], { env })
  return JSON.parse(stdout)
}

// macOS では os.tmpdir() 自体がシンボリックリンクなので実体パスへ揃える
// (docRoot は開始ディレクトリを realpath で解決する)
let gitOnlyBin: string | null = null
function defaultBin(): string {
  gitOnlyBin ??= fakeBin()
  return gitOnlyBin
}

export function tmpdir(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "intent-env-")))
}

export function gitRepo(remoteUrl: string | null = null): string {
  const dir = tmpdir()
  execFileSync("git", ["init", "-q"], { cwd: dir })
  if (remoteUrl)
    execFileSync("git", ["remote", "add", "origin", remoteUrl], { cwd: dir })
  return dir
}

export function write(dir: string, relative: string, content: string): string {
  const target = path.join(dir, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
  return target
}

export function mkdir(dir: string, relative: string): string {
  const target = path.join(dir, relative)
  fs.mkdirSync(target, { recursive: true })
  return target
}

export const DOMAINS_CONFIG = JSON.stringify({
  domains: { frontend: ["src/app/**"], backend: ["src/server/**"] }
})

export const INTENT_DOC = (
  slug: string,
  status: string,
  issue: string,
  title: string,
  intentVersion: string = "v1"
): string =>
  [
    "---",
    `intent: ${intentVersion}`,
    `slug: ${slug}`,
    "created: 2026-08-16",
    `status: ${status}`,
    `issue: ${issue}`,
    "---",
    "",
    `# intent: ${title}`,
    "",
    "## ASIS",
    ""
  ].join("\n")

// node と同じディレクトリにある実物の glab・bee を隠し、テストから通信させないためのスタブ
const NOT_INSTALLED = "#!/bin/sh\nexit 127\n"

// PATH 制御用の bin ディレクトリ。スクリプトが spawn するのは git・gh・glab・bee のみ。
export function fakeBin({
  gh,
  glab = NOT_INSTALLED,
  bee = NOT_INSTALLED,
  git = true
}: {
  gh?: string
  glab?: string
  bee?: string
  git?: boolean
} = {}) {
  const dir = tmpdir()
  if (git) {
    const realGit = execFileSync("sh", ["-c", "command -v git"], {
      encoding: "utf8"
    }).trim()
    fs.symlinkSync(realGit, path.join(dir, "git"))
  }
  for (const [name, body] of [
    ["gh", gh],
    ["glab", glab],
    ["bee", bee]
  ] as const) {
    if (!body) continue
    const file = path.join(dir, name)
    fs.writeFileSync(file, body)
    fs.chmodSync(file, 0o755)
  }
  return dir
}

export const isRoot =
  typeof process.getuid === "function" && process.getuid() === 0
