import { execFile } from "node:child_process"
import * as fs from "node:fs/promises"
import * as path from "node:path"

export class WorkspaceError extends Error {}

export type Workspace = { file: string; root: string; mainWorktree: string }

/** cwd で git を実行し、標準出力を返す。timeoutMs で打ち切り、失敗は WorkspaceError */
export function runGit(
  cwd: string,
  args: string[],
  timeoutMs: number
): Promise<string> {
  // 受け継いだ環境変数で、別のリポジトリを見に行かないようにする
  const env = { ...process.env }
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k]
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        env,
        timeout: timeoutMs,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024
      },
      (err, stdout, stderr) => {
        if (err) {
          const reason = err.killed
            ? `${timeoutMs}ms で打ち切った`
            : stderr.trim() || err.message
          reject(
            new WorkspaceError(
              `git ${args.join(" ")} が失敗した(${cwd}): ${reason}`
            )
          )
          return
        }
        resolve(stdout)
      }
    )
  })
}

/** 失敗したら undefined */
async function tryRealpath(p: string): Promise<string | undefined> {
  try {
    return await fs.realpath(p)
  } catch {
    return undefined
  }
}

function isSameOrUnder(child: string, parent: string): boolean {
  const rel = path.relative(parent, child)
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))
}

/** git worktree list --porcelain の worktree 行を realpath に通して返す。realpath が失敗する行は読み飛ばす */
async function listWorktrees(cwd: string, gitMs: number): Promise<string[]> {
  const out = await runGit(cwd, ["worktree", "list", "--porcelain"], gitMs)
  const paths: string[] = []
  for (const line of out.split("\n")) {
    if (!line.startsWith("worktree ")) continue
    const real = await tryRealpath(line.slice("worktree ".length))
    if (real !== undefined) paths.push(real)
  }
  return paths
}

/**
 * file のワークスペースを求め、許可を判定する。戻り値の file・root・mainWorktree は realpath 済み。
 * allowedDirs は realpath 前の値を受け取り、この関数の中で realpath に通す。
 * 次の場合は WorkspaceError を投げる。相対パス、存在しないファイル、rev-parse の失敗、許可されていないルート。
 */
export async function resolveWorkspace(
  file: string,
  allowedDirs: string[],
  gitMs: number
): Promise<Workspace> {
  if (!path.isAbsolute(file))
    throw new WorkspaceError(`file は絶対パスで指定する: ${file}`)
  const realFile = await tryRealpath(file)
  if (realFile === undefined)
    throw new WorkspaceError(`ファイルが存在しない: ${file}`)

  const top = await runGit(
    path.dirname(realFile),
    ["rev-parse", "--show-toplevel"],
    gitMs
  )
  const root = await tryRealpath(top.trim())
  if (root === undefined)
    throw new WorkspaceError(
      `ワークスペースルートを解決できない: ${top.trim()}`
    )

  const allowed: string[] = []
  for (const dir of allowedDirs) {
    const real = await tryRealpath(dir)
    if (real !== undefined) allowed.push(real)
  }
  if (allowed.length === 0)
    throw new WorkspaceError("許可されたディレクトリが無い")

  if (!(await isAllowed(root, allowed, gitMs))) {
    throw new WorkspaceError(
      `許可されていないワークスペースのため言語サーバーを起動しない: ${root}`
    )
  }

  const mainWorktree = (await listWorktrees(root, gitMs))[0]
  if (mainWorktree === undefined)
    throw new WorkspaceError(`メインの worktree を解決できない: ${root}`)
  return { file: realFile, root, mainWorktree }
}

/** 許可の判定。worktree かどうかを root の .git からは判定しない(.git ファイルは偽装できる) */
async function isAllowed(
  root: string,
  allowed: string[],
  gitMs: number
): Promise<boolean> {
  // 条件1: 許可ディレクトリと同じか、その下にある
  if (allowed.some((a) => isSameOrUnder(root, a))) return true
  for (const a of allowed) {
    // 許可ディレクトリが git の管理下に無ければ、条件2と3は飛ばす
    try {
      // 条件2: 許可ディレクトリを含むリポジトリのトップレベル
      const aTop = await tryRealpath(
        (await runGit(a, ["rev-parse", "--show-toplevel"], gitMs)).trim()
      )
      if (aTop === root) return true
      // 条件3: 許可ディレクトリの git worktree list に載っている
      if ((await listWorktrees(a, gitMs)).includes(root)) return true
    } catch (e) {
      if (!(e instanceof WorkspaceError)) throw e
    }
  }
  return false
}
