import { lstat } from "node:fs/promises"
import path from "node:path"
import { runGit } from "./workspace.js"

/** ある時点の、git が挙げるパスの状態 */
export type Snapshot = {
  /** HEAD のコミット。コミットの無いリポジトリでは空の文字列 */
  head: string
  /** 絶対パスから更新時刻(ミリ秒)。存在しないパスは null */
  paths: Map<string, number | null>
  /** paths のうち、HEAD に無いパス。未追跡のファイル、ステージした新しいファイル、名前を変えた先 */
  added: Set<string>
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
  const listed: string[] = []
  const added = new Set<string>()
  const entries = status.split("\0")
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    // 1件は「XY <パス>」の形である
    if (entry.length < 4) continue
    const [index, worktree] = entry
    const file = path.join(root, entry.slice(3))
    listed.push(file)
    const renamed = "RC".includes(index) || "RC".includes(worktree)
    // 未追跡、ステージした新しいファイル、名前を変えた先は、HEAD に無い
    if (index === "?" || index === "A" || renamed) added.add(file)
    // 名前の変更とコピーは、新しいパスの次に、古いパスが続く
    if (renamed) {
      const old = entries[++i]
      if (old) listed.push(path.join(root, old))
    }
  }
  const paths = new Map<string, number | null>()
  await Promise.all(
    listed.map(async (file) => {
      paths.set(file, await mtimeOf(file))
    })
  )
  return { head, paths, added }
}

/** 2つのコミットの間で変わったパスと、その種類(A・M・D など)を返す。取れなければ空 */
async function committedChanges(
  root: string,
  from: string,
  to: string,
  gitMs: number
): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  if (from === to || from === "" || to === "") return result
  let out: string
  try {
    // --no-renames を付けないと、名前を変えたファイルの古い名前が挙がらない
    out = await runGit(
      root,
      ["diff", "--name-status", "--no-renames", "-z", from, to],
      gitMs
    )
  } catch {
    // 前の HEAD が消えているなど。差分は取らずに、一覧の違いだけを使う
    return result
  }
  // 「種類 \0 パス \0」の繰り返しである
  const fields = out.split("\0")
  for (let i = 0; i + 1 < fields.length; i += 2)
    if (fields[i + 1]) result.set(path.join(root, fields[i + 1]), fields[i])
  return result
}

/** before から after までに変わったファイルを返す。HEAD が動いていれば、2つのコミットの差分も含める */
export async function changedFiles(
  root: string,
  before: Snapshot,
  after: Snapshot,
  gitMs: number
): Promise<FileChange[]> {
  const committed = await committedChanges(root, before.head, after.head, gitMs)
  const candidates = new Set<string>(committed.keys())
  // 一覧に加わったパス、一覧から消えたパス、更新時刻が変わったパス
  for (const [file, mtime] of after.paths)
    if (!before.paths.has(file) || before.paths.get(file) !== mtime)
      candidates.add(file)
  for (const file of before.paths.keys())
    if (!after.paths.has(file)) candidates.add(file)

  /**
   * before の時点で、ファイルが存在していたか。
   * git の一覧に無いことは、ファイルが無いことを意味しない。変更の無い追跡済みのファイルは、存在するが一覧に載らない
   */
  const existedBefore = (file: string): boolean => {
    if (before.paths.has(file)) return before.paths.get(file) !== null
    // 一覧に無かったパス。その後のコミットが加えたか、今は HEAD に無いなら、存在しなかった
    if (committed.get(file) === "A") return false
    return !after.added.has(file)
  }
  const changes: FileChange[] = []
  await Promise.all(
    [...candidates].map(async (file) => {
      const known = after.paths.get(file)
      const exists =
        known === undefined ? (await mtimeOf(file)) !== null : known !== null
      const existed = existedBefore(file)
      if (exists) changes.push({ file, type: existed ? 2 : 1 })
      else if (existed) changes.push({ file, type: 3 })
      // 前にも今にも無いパスは、通知しない
    })
  )
  return changes.sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : 0
  )
}
