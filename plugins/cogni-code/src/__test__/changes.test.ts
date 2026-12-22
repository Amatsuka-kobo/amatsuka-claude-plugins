import { afterEach, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  changedFiles,
  type FileChange,
  seenByGit,
  takeSnapshot
} from "../changes.js"
import { RM } from "./helpers/rm.js"

const GIT_MS = 5000
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, RM)
})

function mkdir(): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-changes-"))
  )
  dirs.push(dir)
  return dir
}

/** 受け継いだ GIT_DIR などに左右されないよう、環境から外して git を実行する */
function git(cwd: string, ...args: string[]): void {
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"])
    delete env[key]
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args
    ],
    { cwd, env, stdio: "ignore" }
  )
}

/** a.txt を1件コミットしたリポジトリを作る */
function mkRepo(): string {
  const root = mkdir()
  git(root, "init", "-b", "main")
  fs.writeFileSync(path.join(root, "a.txt"), "1")
  git(root, "add", "-A")
  git(root, "commit", "-m", "first")
  return root
}

let clock = Date.now() / 1000
/** ファイルを書き、更新時刻を必ず前と違う値にする */
function write(root: string, name: string, text: string): string {
  const file = path.join(root, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  clock += 10
  fs.utimesSync(file, clock, clock)
  return file
}

async function snap(root: string) {
  const snapshot = await takeSnapshot(root, GIT_MS)
  if (!snapshot) throw new Error("状態を取れなかった")
  return snapshot
}

/** fn の前後の状態を比べ、変わったファイルを、ルートからの相対パスで返す */
async function diff(root: string, fn: () => void): Promise<[string, number][]> {
  const before = await snap(root)
  fn()
  const after = await snap(root)
  const changes = await changedFiles(root, before, after, GIT_MS)
  if (!changes) throw new Error("変わったファイルを求められなかった")
  return changes.map((c: FileChange) => [path.relative(root, c.file), c.type])
}

test("前の時点で変更済みだったファイルをさらに変えると、type 2で挙がる", async () => {
  const root = mkRepo()
  write(root, "a.txt", "2")
  expect(await diff(root, () => write(root, "a.txt", "3"))).toEqual([
    ["a.txt", 2]
  ])
})

test("前の時点で変更の無かった追跡済みのファイルを変えると、type 2で挙がる", async () => {
  // git の一覧に無くても、ファイルは存在していた。作成として通知すると、tsc --lsp は無視する
  const root = mkRepo()
  expect(await diff(root, () => write(root, "a.txt", "2"))).toEqual([
    ["a.txt", 2]
  ])
})

test("前の時点で消えていたファイルを作り直すと、type 1で挙がる", async () => {
  const root = mkRepo()
  fs.rmSync(path.join(root, "a.txt"))
  expect(await diff(root, () => write(root, "a.txt", "again"))).toEqual([
    ["a.txt", 1]
  ])
})

test("ステージした新しいファイルが type 1で挙がる", async () => {
  const root = mkRepo()
  const changes = await diff(root, () => {
    write(root, "staged.txt", "x")
    git(root, "add", "staged.txt")
  })
  expect(changes).toEqual([["staged.txt", 1]])
})

test("新しく作ったファイルが type 1で挙がる", async () => {
  const root = mkRepo()
  expect(await diff(root, () => write(root, "new.txt", "x"))).toEqual([
    ["new.txt", 1]
  ])
})

test("消したファイルが type 3で挙がる", async () => {
  const root = mkRepo()
  expect(await diff(root, () => fs.rmSync(path.join(root, "a.txt")))).toEqual([
    ["a.txt", 3]
  ])
})

test("未追跡のファイルを消すと、type 3で挙がる", async () => {
  const root = mkRepo()
  write(root, "tmp.txt", "x")
  expect(await diff(root, () => fs.rmSync(path.join(root, "tmp.txt")))).toEqual(
    [["tmp.txt", 3]]
  )
})

test("未追跡のディレクトリの中のファイルの変更が挙がる", async () => {
  const root = mkRepo()
  write(root, "dir/sub/x.txt", "1")
  expect(await diff(root, () => write(root, "dir/sub/x.txt", "2"))).toEqual([
    [path.join("dir", "sub", "x.txt"), 2]
  ])
})

test("日本語と改行を含むファイル名が、そのままの絶対パスで挙がる", async () => {
  const root = mkRepo()
  // Windows では、改行を含む名前のファイルを作れない
  const names =
    process.platform === "win32"
      ? ["日本語 の名前.txt"]
      : ["日本語 の名前.txt", "line\nbreak.txt"]
  const before = await snap(root)
  for (const name of names) write(root, name, "x")
  const changes =
    (await changedFiles(root, before, await snap(root), GIT_MS)) ?? []
  expect(changes.map((c) => c.file).sort()).toEqual(
    names.map((name) => path.join(root, name)).sort()
  )
  expect(changes.every((c) => c.type === 1)).toBe(true)
})

test("名前を変えたファイルは、古い名前が type 3、新しい名前が type 1で挙がる", async () => {
  const root = mkRepo()
  expect(await diff(root, () => git(root, "mv", "a.txt", "b.txt"))).toEqual([
    ["a.txt", 3],
    ["b.txt", 1]
  ])
})

test("HEAD が動いたら、2つのコミットの差分のファイルが挙がる", async () => {
  const root = mkRepo()
  const changes = await diff(root, () => {
    write(root, "a.txt", "2")
    write(root, "c.txt", "new")
    git(root, "add", "-A")
    git(root, "commit", "-m", "second")
  })
  // コミットの後は作業ツリーがきれいで、git status には何も挙がらない
  expect(changes).toEqual([
    ["a.txt", 2],
    ["c.txt", 1]
  ])
})

test("新しいコミットが加えたファイルを、その後に書き換えていても、type 1で挙がる", async () => {
  const root = mkRepo()
  const changes = await diff(root, () => {
    write(root, "c.txt", "new")
    git(root, "add", "-A")
    git(root, "commit", "-m", "second")
    write(root, "c.txt", "edited")
  })
  expect(changes).toEqual([["c.txt", 1]])
})

test("新しいコミットが消したファイルは、type 3で挙がる", async () => {
  const root = mkRepo()
  const changes = await diff(root, () => {
    git(root, "rm", "-q", "a.txt")
    git(root, "commit", "-m", "remove")
  })
  expect(changes).toEqual([["a.txt", 3]])
})

test("名前を変えてコミットしたファイルは、古い名前が type 3で挙がる", async () => {
  const root = mkRepo()
  const changes = await diff(root, () => {
    git(root, "mv", "a.txt", "b.txt")
    git(root, "commit", "-m", "rename")
  })
  expect(changes).toEqual([
    ["a.txt", 3],
    ["b.txt", 1]
  ])
})

test(".gitignore が除外するパスの変更は挙がらない", async () => {
  const root = mkRepo()
  write(root, ".gitignore", "ignored/\n")
  git(root, "add", "-A")
  git(root, "commit", "-m", "ignore")
  expect(await diff(root, () => write(root, "ignored/x.txt", "x"))).toEqual([])
})

test("seenByGit は、追跡済みのファイルと、未追跡で除外されないファイルに、true を返す", async () => {
  const root = mkRepo()
  write(root, "new.txt", "x")
  // パスの指定に使う記号を含む名前も、そのままの名前として扱う。* は、Windows のファイルの名前に使えない
  write(root, "[a]1.txt", "x")
  for (const name of ["a.txt", "new.txt", "[a]1.txt"])
    expect(await seenByGit(root, path.join(root, name), GIT_MS)).toBe(true)
})

test("seenByGit は、.gitignore が除外するファイルと、入れ子のリポジトリの中のファイルに、false を返す", async () => {
  const root = mkRepo()
  write(root, ".gitignore", "ignored/\n")
  write(root, "ignored/x.txt", "x")
  const nested = path.join(root, "nested")
  fs.mkdirSync(nested)
  git(nested, "init", "-b", "main")
  write(root, "nested/a.txt", "1")
  // コミットのある入れ子のリポジトリ
  const committed = path.join(root, "committed")
  fs.mkdirSync(committed)
  git(committed, "init", "-b", "main")
  write(root, "committed/a.txt", "1")
  git(committed, "add", "-A")
  git(committed, "commit", "-m", "inner")
  for (const name of ["ignored/x.txt", "nested/a.txt", "committed/a.txt"])
    expect(await seenByGit(root, path.join(root, name), GIT_MS)).toBe(false)
})

test("seenByGit は、ファイルの名前の記号を、パターンとして扱わない", async () => {
  // [ab]1.gen は、パターンとして読むと、見ているファイルの a1.gen に当たる
  const root = mkRepo()
  write(root, ".gitignore", "*.gen\n!a1.gen\n")
  write(root, "a1.gen", "x")
  write(root, "[ab]1.gen", "x")
  expect(await seenByGit(root, path.join(root, "a1.gen"), GIT_MS)).toBe(true)
  expect(await seenByGit(root, path.join(root, "[ab]1.gen"), GIT_MS)).toBe(
    false
  )
})

test("seenByGit は、git のリポジトリでないディレクトリでは、undefined を返す", async () => {
  const dir = mkdir()
  const file = write(dir, "a.txt", "x")
  expect(await seenByGit(dir, file, GIT_MS)).toBeUndefined()
})

test("更新の時刻を保ったまま書き換えたファイルも、type 2で挙がる", async () => {
  // touch -r、cp -p、rsync -a は、更新の時刻を保つ。inode の変更の時刻(ctime)は、戻せない
  const root = mkRepo()
  for (const name of ["a.txt", "untracked.txt"]) {
    // write は、更新の時刻を、秒の単位の clock にする。同じ値を渡せば、細かい桁まで、元に戻る
    const file = write(root, name, "before")
    const kept = clock
    const before = await snap(root)
    // ファイルの時刻は、粗い時計で付く。ctime が、前と同じ値にならないように、待つ
    await new Promise((resolve) => setTimeout(resolve, 20))
    fs.writeFileSync(file, "after!")
    fs.utimesSync(file, kept, kept)
    expect(fs.statSync(file).mtimeMs).toBe(kept * 1000)
    const after = await snap(root)
    const changes = await changedFiles(root, before, after, GIT_MS)
    expect(
      changes?.map((c: FileChange) => [path.relative(root, c.file), c.type])
    ).toEqual([[name, 2]])
  }
})

test("変わっていなければ空の配列を返す", async () => {
  const root = mkRepo()
  write(root, "a.txt", "2")
  expect(await diff(root, () => {})).toEqual([])
})

test("コミットの無いリポジトリでも、状態を取れる", async () => {
  const root = mkdir()
  git(root, "init", "-b", "main")
  expect(await diff(root, () => write(root, "x.txt", "x"))).toEqual([
    ["x.txt", 1]
  ])
})

test("git のリポジトリでないディレクトリでは、takeSnapshot が undefined を返す", async () => {
  expect(await takeSnapshot(mkdir(), GIT_MS)).toBeUndefined()
})

test("マージの衝突の状態のファイルを書き換えると、type 2で挙がる", async () => {
  // AA は、2つのブランチがそれぞれ同じ名前のファイルを加えた状態。UU は、両方が書き換えた状態
  for (const shared of [false, true]) {
    const root = mkRepo()
    if (shared) {
      write(root, "y.txt", "base")
      git(root, "add", "-A")
      git(root, "commit", "-m", "base")
    }
    git(root, "checkout", "-q", "-b", "other")
    write(root, "y.txt", "theirs")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "theirs")
    git(root, "checkout", "-q", "main")
    write(root, "y.txt", "ours")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "ours")
    const before = await snap(root)
    try {
      git(root, "merge", "other")
    } catch {
      // 衝突するので、終了コードは0でない
    }
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: root,
      encoding: "utf8"
    })
    expect(status.slice(0, 2)).toBe(shared ? "UU" : "AA")
    write(root, "y.txt", "resolved")
    const changes =
      (await changedFiles(root, before, await snap(root), GIT_MS)) ?? []
    expect(changes.map((c) => [path.relative(root, c.file), c.type])).toEqual([
      ["y.txt", 2]
    ])
  }
})

test("git add -N した新しいファイルが type 1で挙がる", async () => {
  const root = mkRepo()
  const changes = await diff(root, () => {
    write(root, "n.txt", "x")
    git(root, "add", "-N", "n.txt")
  })
  expect(changes).toEqual([["n.txt", 1]])
})

test("git rm --cached したファイルは、存在していたので type 2で挙がる", async () => {
  const root = mkRepo()
  expect(
    await diff(root, () => git(root, "rm", "-q", "--cached", "a.txt"))
  ).toEqual([["a.txt", 2]])
})

test("コミットで消した後に作り直したファイルは、type 2で挙がる", async () => {
  const root = mkRepo()
  const changes = await diff(root, () => {
    git(root, "rm", "-q", "a.txt")
    git(root, "commit", "-m", "remove")
    write(root, "a.txt", "again")
  })
  expect(changes).toEqual([["a.txt", 2]])
})

test("サブモジュールの中の変更は挙げない", async () => {
  const sub = mkRepo()
  const root = mkRepo()
  git(
    root,
    "-c",
    "protocol.file.allow=always",
    "submodule",
    "add",
    "-q",
    sub,
    "lib"
  )
  git(root, "commit", "-m", "sub")
  expect(await diff(root, () => write(root, "lib/a.txt", "changed"))).toEqual(
    []
  )
})

// Windows では、> を含む名前のファイルを作れない
test.skipIf(process.platform === "win32")(
  "空白と矢印を含むファイル名の、名前の変更を読める",
  async () => {
    const root = mkRepo()
    write(root, "a b -> c.txt", "1")
    git(root, "add", "-A")
    git(root, "commit", "-m", "odd")
    expect(
      await diff(root, () => git(root, "mv", "a b -> c.txt", "d e.txt"))
    ).toEqual([
      ["a b -> c.txt", 3],
      ["d e.txt", 1]
    ])
  }
)

test("コミットの無いリポジトリで、作って最初のコミットに入れたファイルが type 1で挙がる", async () => {
  const root = mkdir()
  git(root, "init", "-b", "main")
  const changes = await diff(root, () => {
    write(root, "c.txt", "x")
    git(root, "add", "-A")
    git(root, "commit", "-m", "first")
  })
  expect(changes).toEqual([["c.txt", 1]])
})

test("未追跡の入れ子のリポジトリは挙げない", async () => {
  const root = mkRepo()
  const nested = path.join(root, "nested")
  fs.mkdirSync(nested)
  git(nested, "init", "-b", "main")
  write(root, "nested/a.txt", "1")
  git(nested, "add", "-A")
  git(nested, "commit", "-m", "inner")
  const before = await snap(root)
  expect([...before.paths.keys()]).toEqual([])
  expect(await diff(root, () => write(root, "nested/b.txt", "2"))).toEqual([])
})

test("HEAD のコミットが無くなっても、残っているファイルは type 2、消えたファイルは type 3で挙がる", async () => {
  // git checkout --orphan は、作業ツリーと index を残す
  const kept = mkRepo()
  write(kept, "b.txt", "1")
  git(kept, "add", "-A")
  git(kept, "commit", "-m", "b")
  expect(
    await diff(kept, () => {
      git(kept, "checkout", "-q", "--orphan", "o1")
      write(kept, "b.txt", "2")
    })
  ).toEqual([
    ["a.txt", 2],
    ["b.txt", 2]
  ])
  // git switch --orphan は、追跡済みのファイルを作業ツリーから消す
  const removed = mkRepo()
  expect(
    await diff(removed, () => git(removed, "switch", "-q", "--orphan", "o2"))
  ).toEqual([["a.txt", 3]])
})

test("入れ子のリポジトリの中で、別の git を起動しない", async () => {
  // gitlink として入ったリポジトリがあると、git status はその中で git status を起動し、その設定を読む
  const root = mkRepo()
  const nested = path.join(root, "vend")
  fs.mkdirSync(nested)
  git(nested, "init", "-b", "main")
  write(root, "vend/x.txt", "1")
  git(nested, "add", "-A")
  git(nested, "commit", "-m", "inner")
  git(root, "add", "-A")
  git(root, "commit", "-m", "gitlink")
  const marker = path.join(mkdir(), "ran")
  const hook = path.join(mkdir(), "hook.sh")
  fs.writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 })
  git(nested, "config", "core.fsmonitor", hook)
  write(root, "vend/x.txt", "2")
  await snap(root)
  expect(fs.existsSync(marker)).toBe(false)
})

test("コミットの差分を取れなければ、changedFiles は undefined を返す", async () => {
  const root = mkRepo()
  const after = await snap(root)
  const before = { ...after, head: `${"0".repeat(39)}1` }
  expect(await changedFiles(root, before, after, GIT_MS)).toBeUndefined()
})
