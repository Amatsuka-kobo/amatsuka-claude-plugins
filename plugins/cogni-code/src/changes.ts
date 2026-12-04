import { lstat } from "node:fs/promises"
import path from "node:path"
import { runGit } from "./workspace.js"

/** ある時点の、git が挙げるパスの状態 */
export type Snapshot = {
  /** HEAD のコミット。コミットの無いリポジトリでは空の文字列 */
  head: string
  /** 絶対パスから更新時刻(ミリ秒)。存在しないパスは null */
  paths: Map<string, number | null>
}

/** 1: 作成、2: 変更、3: 削除。LSP の FileChangeType と同じ値 */
export type FileChange = { file: string; type: 1 | 2 | 3 }

/** 更新時刻を返す。存在しなければ null */
async function mtimeOf(file: string): Promise<number | null> {
  try {
    return (await lstat(file)).mtimeMs
  } catch {
    return null
  }
}

/** root の今の状態を取る。git が失敗したら undefined */
export async function takeSnapshot(
  root: string,
  gitMs: number
): Promise<Snapshot | undefined> {
  let status: string
  try {
    // --untracked-files=all: 未追跡のディレクトリの中のファイルを、個別に挙げさせる
    // -z: 日本語や改行を含むファイル名を、エスケープせずに受け取る
    // --no-optional-locks: エージェント自身の git commit を、index のロックで失敗させない
    status = await runGit(
      root,
      [
        "--no-optional-locks",
        "status",
        "--porcelain",
        "-z",
        "--untracked-files=all"
      ],
      gitMs
    )
  } catch {
    return undefined
  }
  const head = await runGit(
    root,
    ["rev-parse", "--verify", "--quiet", "HEAD"],
    gitMs
  ).then(
    (out) => out.trim(),
    // コミットの無いリポジトリ
    () => ""
  )
  const relatives: string[] = []
  const entries = status.split("\0")
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    // 1件は「XY <パス>」の形である
    if (entry.length < 4) continue
    relatives.push(entry.slice(3))
    // 名前の変更とコピーは、新しいパスの次に、古いパスが続く
    if ("RC".includes(entry[0]) || "RC".includes(entry[1])) {
      const old = entries[++i]
      if (old) relatives.push(old)
    }
  }
  const paths = new Map<string, number | null>()
  await Promise.all(
    relatives.map(async (relative) => {
      const file = path.join(root, relative)
      paths.set(file, await mtimeOf(file))
    })
  )
  return { head, paths }
}

/** before から after までに変わったファイルを返す。HEAD が動いていれば、2つのコミットの差分も含める */
export async function changedFiles(
  root: string,
  before: Snapshot,
  after: Snapshot,
  gitMs: number
): Promise<FileChange[]> {
  const candidates = new Set<string>()
  // 一覧に加わったパス、一覧から消えたパス、更新時刻が変わったパス
  for (const [file, mtime] of after.paths)
    if (!before.paths.has(file) || before.paths.get(file) !== mtime)
      candidates.add(file)
  for (const file of before.paths.keys())
    if (!after.paths.has(file)) candidates.add(file)
  if (before.head !== after.head && before.head !== "" && after.head !== "") {
    try {
      // --no-renames を付けないと、名前を変えたファイルの古い名前が挙がらない
      const out = await runGit(
        root,
        ["diff", "--name-only", "--no-renames", "-z", before.head, after.head],
        gitMs
      )
      for (const relative of out.split("\0"))
        if (relative) candidates.add(path.join(root, relative))
    } catch {
      // 前の HEAD が消えているなど。差分は取らずに、一覧の違いだけを返す
    }
  }
  const changes = await Promise.all(
    [...candidates].map(async (file): Promise<FileChange> => {
      const known = after.paths.get(file)
      const exists =
        known === undefined ? (await mtimeOf(file)) !== null : known !== null
      // 前の一覧に無く今は存在するパスを作成、存在しないパスを削除、それ以外を変更とする
      const type = !exists ? 3 : before.paths.has(file) ? 2 : 1
      return { file, type }
    })
  )
  return changes.sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : 0
  )
}
