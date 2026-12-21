import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { isObj, isStr, readJsonl } from "./records.js"

export interface Project {
  root: string
  // 今ある worktree のパス(ルートを除く)
  worktrees: string[]
}

export interface SessionFiles {
  dir: string
  sessionFile: string
  subagentFiles: string[]
}

export const configDir = (env = process.env): string =>
  env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude")

export const encodePath = (p: string): string => p.replace(/[^A-Za-z0-9]/g, "-")

// git を探す PATH は、絶対パスの要素だけに絞る。空の PATH を Node は「git なし」と扱うが、
// Bun は既定の PATH で git を起動する。空の要素と相対の要素は cwd の git を起動し得るので外す。
// Windows の PATH の名前は Path のことがあるので、大文字小文字を区別せずに探し、元の名前のまま差し替える
const git = (cwd: string, args: string[]): string | undefined => {
  const key =
    Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH"
  const gitPath = (process.env[key] ?? "")
    .split(path.delimiter)
    .filter((e) => path.isAbsolute(e))
    .join(path.delimiter)
  if (gitPath === "") return undefined
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      env: { ...process.env, [key]: gitPath },
      stdio: ["ignore", "pipe", "ignore"]
    })
  } catch {
    return undefined
  }
}

// git の worktree の中なら元のリポジトリをルートにする。git の外ならそのパスがルート。
export function resolveProject(project: string): Project {
  const abs = path.resolve(project)
  const common = git(abs, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir"
  ])?.trim()
  if (!common) return { root: abs, worktrees: [] }
  const root = path.dirname(common)
  const worktrees = (git(abs, ["worktree", "list", "--porcelain"]) ?? "")
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length))
    .filter((p) => p !== root)
  return { root, worktrees }
}

export const isInside = (p: string, base: string): boolean =>
  p === base || p.startsWith(`${base}/`)

const belongs = (p: string, project: Project): boolean =>
  [project.root, ...project.worktrees].some((b) => isInside(p, b))

// cwd を持つ最初のレコードか worktree-state で、記録がプロジェクトのものかを決める。
async function sessionBelongs(
  file: string,
  project: Project
): Promise<boolean> {
  for await (const line of readJsonl(file)) {
    if (!line.ok || !isObj(line.value)) continue
    const rec = line.value
    const ws = rec.worktreeSession
    if (isObj(ws) && isStr(ws.originalCwd) && belongs(ws.originalCwd, project))
      return true
    if (isStr(rec.cwd)) return belongs(rec.cwd, project)
  }
  return false
}

function listSubagentFiles(sessionDir: string): string[] {
  const base = path.join(sessionDir, "subagents")
  if (!existsSync(base)) return []
  return (readdirSync(base, { recursive: true }) as string[])
    .filter((f) => /(^|\/)agent-[^/]*\.jsonl$/.test(f))
    .map((f) => path.join(base, f))
    .sort()
}

export async function findSessions(
  project: Project,
  config: string
): Promise<{ dirs: string[]; sessions: SessionFiles[] }> {
  const projectsDir = path.join(config, "projects")
  if (!existsSync(projectsDir)) return { dirs: [], sessions: [] }
  const prefix = encodePath(project.root)
  const exact = new Set(project.worktrees.map(encodePath))
  const dirs = readdirSync(projectsDir)
    .filter((d) => d.startsWith(prefix) || exact.has(d))
    .map((d) => path.join(projectsDir, d))
    .filter((d) => statSync(d).isDirectory())
    .sort()

  const sessions: SessionFiles[] = []
  for (const dir of dirs) {
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith(".jsonl")) continue
      const sessionFile = path.join(dir, name)
      if (!(await sessionBelongs(sessionFile, project))) continue
      sessions.push({
        dir,
        sessionFile,
        subagentFiles: listSubagentFiles(
          path.join(dir, name.slice(0, -".jsonl".length))
        )
      })
    }
  }
  return {
    dirs: [...new Set(sessions.map((s) => s.dir))],
    sessions
  }
}

// 指示書のパスを、ルートか worktree の下ならルートからの相対パスに直す。
export function normalizeInstructionPath(p: string, project: Project): string {
  const wt = p.match(
    new RegExp(`^${escapeRe(project.root)}/\\.claude/worktrees/[^/]+/(.+)$`)
  )
  if (wt) return wt[1]
  for (const base of [...project.worktrees].sort((a, b) => b.length - a.length))
    if (p.startsWith(`${base}/`)) return p.slice(base.length + 1)
  if (p.startsWith(`${project.root}/`)) return p.slice(project.root.length + 1)
  return p
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
