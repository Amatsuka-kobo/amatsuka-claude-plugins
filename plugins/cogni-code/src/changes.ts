import { lstat } from "node:fs/promises"
import path from "node:path"
import { GitFailedError, runGit } from "./workspace.js"

/** ある時点の、git が挙げるパスの状態 */
export type Snapshot = {
  /** HEAD のコミット。コミットの無いリポジトリでは空の文字列 */
  head: string
  /** 絶対パスから、ファイルの状態の印。存在しないパスは null */
  paths: Map<string, string | null>
  /** paths のうち、HEAD に無いパス。未追跡のファイル、ステージした新しいファイル、名前を変えた先 */
  added: Set<string>
}

/** 1: 作成、2: 変更、3: 削除。LSP の FileChangeType と同じ値 */
export type FileChange = { file: string; type: 1 | 2 | 3 }

/**
 * ファイルの状態の印を返す。存在しなければ null。
 * 更新の時刻だけでは、時刻を保ったままの書き換え(touch -r、cp -p、rsync -a)を見落とす。
 * inode の変更の時刻(ctime)は、利用者のプログラムからは戻せない。
 * rename・リンク・chmod のように、中身を変えない操作でも、ctime は変わる。その場合も、変わったファイルとして挙げる
 */
async function stampOf(file: string): Promise<string | null> {
  try {
    const stat = await lstat(file)
    return `${stat.mtimeMs}:${stat.ctimeMs}`
  } catch {
    return null
  }
}

/**
 * rev のオブジェクトが、リポジトリにあるか。amend の後に gc をすると、前の HEAD は無くなる。
 * 無いと分かったときだけ、false を返す。git cat-file -e は、無いときに、終了コード1で終わる。
 * 打ち切りや、ほかの失敗では、あるかが分からない。undefined を返す
 */
export async function commitExists(
  root: string,
  rev: string,
  gitMs: number
): Promise<boolean | undefined> {
  try {
    await runGit(root, ["cat-file", "-e", rev], gitMs)
    return true
  } catch (e) {
    return e instanceof GitFailedError && e.exitCode === 1 ? false : undefined
  }
}

/**
 * git が file を見ているか。追跡済みのファイルと、未追跡で除外されないファイルで、true になる。
 * 見ているファイルは、変われば、状態の一覧に挙がる。.gitignore が除外するファイルと、入れ子のリポジトリの中のファイルは、挙がらない。
 * git が失敗したら undefined
 */
export async function seenByGit(
  root: string,
  file: string,
  gitMs: number
): Promise<boolean | undefined> {
  try {
    // --literal-pathspecs: ファイルの名前の * や [ を、パターンとして扱わせない
    const listed = await runGit(
      root,
      [
        "--no-optional-locks",
        "--literal-pathspecs",
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        file
      ],
      gitMs
    )
    // 見ているファイルなら、そのファイルだけを挙げる。見ないファイルには、何も挙げない
    return listed !== ""
  } catch {
    return undefined
  }
}

const ZERO_OBJECT = /^0+$/

/** root の今の状態を取る。git が失敗したら undefined */
export async function takeSnapshot(
  root: string,
  gitMs: number
): Promise<Snapshot | undefined> {
  let status: string
  try {
    // --porcelain=v2 --branch: HEAD のコミットと、パスごとの HEAD のオブジェクトを、1回の実行で取る
    // --untracked-files=all: 未追跡のディレクトリの中のファイルを、個別に挙げさせる
    // -z: 日本語や改行を含むファイル名を、エスケープせずに受け取る
    // --no-optional-locks: エージェント自身の git commit を、index のロックで失敗させない
    status = await runGit(
      root,
      [
        "--no-optional-locks",
        "status",
        "--porcelain=v2",
        "--branch",
        "-z",
        "--untracked-files=all",
        // サブモジュールと、gitlink として入った入れ子のリポジトリの中で、別の git を起動させない。
        // 起動すると、その入れ子のリポジトリの設定(core.fsmonitor など)のコマンドが動く
        "--ignore-submodules=all"
      ],
      gitMs
    )
  } catch {
    return undefined
  }
  let head = ""
  const listed: string[] = []
  const inHead = new Set<string>()
  const notInHead = new Set<string>()
  /** 先頭の count 個の欄の後ろを、パスとして取り出す。パスは空白を含むことがある */
  const pathAfter = (entry: string, count: number) =>
    path.join(root, entry.split(" ").slice(count).join(" "))
  const entries = status.split("\0")
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry.startsWith("# branch.oid ")) {
      const oid = entry.slice("# branch.oid ".length)
      // コミットの無いリポジトリでは (initial) になる
      head = oid === "(initial)" ? "" : oid
      continue
    }
    const kind = entry[0]
    if (kind === "?") {
      // 末尾が / の項目は、未追跡の入れ子のリポジトリ。中のファイルは挙がらないので、通知しない
      if (entry.endsWith("/")) continue
      const file = path.join(root, entry.slice(2))
      listed.push(file)
      notInHead.add(file)
      continue
    }
    if (kind !== "1" && kind !== "2" && kind !== "u") continue
    const fields = entry.split(" ")
    // 名前の変更とコピーは、新しいパスの次に、古いパスが続く
    const original = kind === "2" ? entries[++i] : undefined
    // サブモジュールは、中のファイルではなくディレクトリが1件だけ挙がる。通知しない
    if (fields[2]?.startsWith("S")) continue
    if (kind === "1") {
      const file = pathAfter(entry, 8)
      listed.push(file)
      // 欄7は、HEAD にあるオブジェクト。0だけなら、HEAD に無い
      if (ZERO_OBJECT.test(fields[6])) notInHead.add(file)
      else inHead.add(file)
    } else if (kind === "2") {
      const file = pathAfter(entry, 9)
      listed.push(file)
      notInHead.add(file)
      if (original) {
        const old = path.join(root, original)
        listed.push(old)
        inHead.add(old)
      }
    } else {
      // マージの衝突。欄9は、こちらのブランチ(HEAD)のオブジェクト
      const file = pathAfter(entry, 10)
      listed.push(file)
      if (ZERO_OBJECT.test(fields[8])) notInHead.add(file)
      else inHead.add(file)
    }
  }
  const paths = new Map<string, string | null>()
  await Promise.all(
    listed.map(async (file) => {
      paths.set(file, await stampOf(file))
    })
  )
  // git rm --cached したファイルは、追跡済みの項目と未追跡の項目の両方に挙がる。HEAD にあるので、加えない
  const added = new Set([...notInHead].filter((file) => !inHead.has(file)))
  return { head, paths, added }
}

/** rev のコミットに入っているファイルを、絶対パスで返す */
async function filesIn(
  root: string,
  rev: string,
  gitMs: number
): Promise<string[]> {
  const listed = await runGit(
    root,
    ["ls-tree", "-r", "--name-only", "-z", rev],
    gitMs
  )
  return listed
    .split("\0")
    .filter(Boolean)
    .map((relative) => path.join(root, relative))
}

/**
 * 2つのコミットの間で変わったパスと、その種類(A・M・D など)を返す。
 * コミットが無い状態(git init の直後、git checkout --orphan の後)は、空の文字列で表す。
 * git が失敗したら undefined を返す
 */
async function committedChanges(
  root: string,
  from: string,
  to: string,
  gitMs: number
): Promise<Map<string, string> | undefined> {
  const result = new Map<string, string>()
  if (from === to) return result
  try {
    if (from === "") {
      // 最初のコミット。入っているファイルは、すべて加えられたもの
      for (const file of await filesIn(root, to, gitMs)) result.set(file, "A")
    } else if (to === "") {
      // HEAD のコミットが無くなった。前のコミットにあったファイルは、存在していた。
      // 今も在るかは、呼び出し元が確かめる
      for (const file of await filesIn(root, from, gitMs)) result.set(file, "D")
    } else {
      // --no-renames を付けないと、名前を変えたファイルの古い名前が挙がらない
      const out = await runGit(
        root,
        ["diff", "--name-status", "--no-renames", "-z", from, to],
        gitMs
      )
      // 「種類 \0 パス \0」の繰り返しである
      const fields = out.split("\0")
      for (let i = 0; i + 1 < fields.length; i += 2)
        if (fields[i + 1]) result.set(path.join(root, fields[i + 1]), fields[i])
    }
  } catch {
    // 前の HEAD が消えている、時間切れ、など
    return undefined
  }
  return result
}

/**
 * before から after までに変わったファイルを返す。HEAD が動いていれば、2つのコミットの差分も含める。
 * コミットの差分を取れなければ undefined を返す。呼び出し元は、基準を進めずに次の呼び出しでやり直す
 */
export async function changedFiles(
  root: string,
  before: Snapshot,
  after: Snapshot,
  gitMs: number
): Promise<FileChange[] | undefined> {
  const committed = await committedChanges(root, before.head, after.head, gitMs)
  if (!committed) return undefined
  const candidates = new Set<string>(committed.keys())
  // 一覧に加わったパス、一覧から消えたパス、状態の印が変わったパス
  for (const [file, stamp] of after.paths)
    if (!before.paths.has(file) || before.paths.get(file) !== stamp)
      candidates.add(file)
  for (const file of before.paths.keys())
    if (!after.paths.has(file)) candidates.add(file)

  /**
   * before の時点で、ファイルが存在していたか。
   * git の一覧に無いことは、ファイルが無いことを意味しない。変更の無い追跡済みのファイルは、存在するが一覧に載らない
   */
  const existedBefore = (file: string): boolean => {
    if (before.paths.has(file)) return before.paths.get(file) !== null
    // 一覧に無かったパス。その後のコミットが変えたパスは、加えられたものだけが、存在しなかった
    const status = committed.get(file)
    if (status !== undefined) return status !== "A"
    // コミットに関わらないパスは、今 HEAD に無ければ、存在しなかった
    return !after.added.has(file)
  }
  const changes: FileChange[] = []
  await Promise.all(
    [...candidates].map(async (file) => {
      const known = after.paths.get(file)
      const exists =
        known === undefined ? (await stampOf(file)) !== null : known !== null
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
