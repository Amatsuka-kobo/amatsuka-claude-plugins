import { execFile } from "node:child_process"
import * as fs from "node:fs/promises"
import * as path from "node:path"
import {
  findOnPath,
  isRegularFile,
  viaProcCwd,
  windowsPathEntries
} from "./windows-command.js"

export class WorkspaceError extends Error {}

export type Workspace = {
  file: string
  root: string
  mainWorktree: string
  /**
   * セッションのリポジトリか、その worktree なら true。
   * 許可ディレクトリの下に置かれただけの別のリポジトリは false で、プロジェクトの設定と node_modules/.bin を使わない
   */
  trusted: boolean
  /** 許可ディレクトリ。realpath 済み */
  allowed: string[]
}

/** git が、0でない終了コードで終わったか、起動できなかった。exitCode は、終了コード。起動できなければ undefined */
export class GitFailedError extends WorkspaceError {
  constructor(
    message: string,
    readonly exitCode: number | undefined
  ) {
    super(message)
    this.name = "GitFailedError"
  }
}

/** git を、上限の時間で打ち切った。許可の判定の失敗と、区別する */
export class GitTimeoutError extends WorkspaceError {
  constructor(message: string) {
    super(message)
    this.name = "GitTimeoutError"
  }
}

/**
 * git の実行ファイル。Windows では、PATH から自分で探した絶対パスにする。見つからなければ undefined。
 * Linux と macOS では、名前のままにする。PATH に絶対パスの要素が1つも無ければ undefined。
 * Windows は、名前だけのコマンドを、カレントディレクトリからも探す。
 * 最初の問い合わせのカレントディレクトリは、問い合わせるファイルのあるディレクトリで、許可を確かめる前である
 */
export function gitCommandFor(
  platform: NodeJS.Platform,
  pathEnv: string,
  isFile?: (file: string) => boolean
): string | undefined {
  // Linux と macOS では、絞った PATH を渡して、OS に探させる。
  // 要素が残らないと、PATH が空になり、OS はカレントディレクトリから探す(Linux で実測した)。そのときは、起動しない
  if (platform !== "win32")
    return gitPathEnv(platform, pathEnv) === "" ? undefined : "git"
  return findOnPath("git", windowsPathEntries(pathEnv), isFile)
}

/**
 * 探した git を、PATH の文字列と組にして覚える。git は、1回の呼び出しで何度も起動する。
 * PATH が変わるか、覚えたファイルが無くなったら、探し直す。見つからなかった結果は、覚えない。後から入れた git を使えるようにする
 */
export function cachedGitCommand(
  find: (pathEnv: string) => string | undefined,
  isFile: (file: string) => boolean = isRegularFile
): (pathEnv: string) => string | undefined {
  let found: { pathEnv: string; command: string } | undefined
  return (pathEnv) => {
    if (
      found?.pathEnv === pathEnv &&
      (found.command === "git" || isFile(found.command))
    )
      return found.command
    const command = find(pathEnv)
    found = command === undefined ? undefined : { pathEnv, command }
    return command
  }
}

const gitCommand = cachedGitCommand((pathEnv) =>
  gitCommandFor(process.platform, pathEnv)
)

/**
 * git に渡す PATH。Linux と macOS では、絶対パスの要素だけを残す。
 * 空の要素と相対の要素は、カレントディレクトリを指す。git のカレントディレクトリは、問い合わせるファイルのあるディレクトリになる。
 * 残すと、そのディレクトリに置かれた git という名前のファイルが、許可を確かめる前に起動される。git が起動する子プロセスも、同じである。
 * Windows では、git を絶対パスで起動するので、変えない。undefined を返す
 */
export function gitPathEnv(
  platform: NodeJS.Platform,
  pathEnv: string
): string | undefined {
  // Windows の環境変数の名前は Path である。PATH を加えると、大文字と小文字だけが違う名前が並ぶ
  if (platform === "win32") return undefined
  return pathEnv
    .split(path.posix.delimiter)
    .filter((entry) => entry.startsWith("/") && !viaProcCwd(entry))
    .join(path.posix.delimiter)
}

/** cwd で git を実行し、標準出力を返す。timeoutMs で打ち切り、失敗は WorkspaceError */
export function runGit(
  cwd: string,
  args: string[],
  timeoutMs: number
): Promise<string> {
  // 受け継いだ環境変数で、別のリポジトリを見に行かないようにする
  const env = { ...process.env }
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k]
  const command = gitCommand(process.env.PATH ?? "")
  const pathEnv = gitPathEnv(process.platform, process.env.PATH ?? "")
  if (pathEnv !== undefined) env.PATH = pathEnv
  if (command === undefined)
    return Promise.reject(
      new WorkspaceError(
        `git ${args.join(" ")} が失敗した(${cwd}): git が PATH に見つからない`
      )
    )
  return new Promise((resolve, reject) => {
    // cwd がディレクトリでないと、execFile は、コールバックを呼ばずに、その場で例外を投げる。git の失敗として扱う
    try {
      execFile(
        command,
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
            const message = `git ${args.join(" ")} が失敗した(${cwd}): ${reason}`
            reject(
              err.killed
                ? new GitTimeoutError(message)
                : new GitFailedError(
                    message,
                    typeof err.code === "number" ? err.code : undefined
                  )
            )
            return
          }
          resolve(stdout)
        }
      )
    } catch (e) {
      reject(
        new GitFailedError(
          `git ${args.join(" ")} が失敗した(${cwd}): ${e instanceof Error ? e.message : String(e)}`,
          undefined
        )
      )
    }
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

export function isSameOrUnder(child: string, parent: string): boolean {
  const rel = path.relative(parent, child)
  if (rel === "") return true
  return (
    rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
  )
}

/**
 * 一覧に載ったまま、無くなっていることを見た worktree。リポジトリの共通ディレクトリごとに、一覧のパスから、
 * 管理用のディレクトリを見分ける値への対応を持つ。
 * git worktree remove を使わずに消した worktree は、一覧に残る。その跡地に、同じリポジトリを指す .git ファイルを持つ
 * ディレクトリが置かれると、git から見て、修復した worktree と見分けられない。
 * このプロセスが、無くなっていることを見たパスは、後で現れても、信頼しない。どの許可ディレクトリから着いても、同じである。
 * 忘れるのは、リポジトリの中の、worktree の管理用のディレクトリが、別のものになった(prune の後の git worktree add)
 * ときだけである。リポジトリの中を、直接読んで見る。リポジトリの .git の中に書ける利用者にしか、できない。
 * git が返した一覧に、パスが無いことでは、忘れない。一覧は、許可ディレクトリの状態で変わる。
 * prune しただけのパスは、記録に残るが、一覧に載らないので、どのみち、信頼しない。
 * 呼び出しの無い間に消えて現れたパスと、プロセスの起動の前に用意された跡地は、見分けられない
 */
const vanishedWorktrees = new Map<string, Map<string, string | undefined>>()

/**
 * 一覧を取って記録を直す処理の、リポジトリごとの状態。鍵は、共通ディレクトリである。
 * tail は、最後に並べた処理。queued は、まだ始まっていない処理で、鍵は、一覧を取る許可ディレクトリである
 */
const listings = new Map<
  string,
  { tail: Promise<unknown>; queued: Map<string, Promise<string[]>> }
>()

/**
 * common のリポジトリの、worktree のパスから、その管理用のディレクトリ(<common>/worktrees/<名前>)を見分ける値への対応。
 * 値は、ディレクトリの名前と、inode と、作成の時刻である。git が作り直すと、変わる。
 * inode は、bigint で取る。Windows のファイル番号は、53ビットを超える。
 * 作成の時刻を持たないファイルシステムでは、名前と inode だけで見分けることになる。
 * statx を使えない環境では、作成の時刻が ctime と同じ値になり、ディレクトリの中にファイルが作られるたびに、値が変わる
 */
async function worktreeAdmins(common: string): Promise<Map<string, string>> {
  const admins = new Map<string, string>()
  const dir = path.join(common, "worktrees")
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return admins
  }
  for (const name of names) {
    try {
      const admin = path.join(dir, name)
      // gitdir は、worktree の .git ファイルのパスを持つ
      const pointer = (
        await fs.readFile(path.join(admin, "gitdir"), "utf8")
      ).replace(/\r?\n$/, "")
      const stat = await fs.stat(admin, { bigint: true })
      admins.set(
        path.dirname(path.resolve(admin, pointer)),
        `${name}:${stat.ino}:${stat.birthtimeNs}`
      )
    } catch {
      // 読めない項目は、値が無い。adminReplaced が、作り直したとは見なさない
    }
  }
  return admins
}

/**
 * 管理用のディレクトリが、作り直されたか。before は記録したときの値、now は今の値。
 * どちらかを読めなかったときは、分からない。作り直したとは見なさず、記録を忘れない
 */
export function adminReplaced(
  before: string | undefined,
  now: string | undefined
): boolean {
  return before !== undefined && now !== undefined && before !== now
}

/**
 * common のリポジトリの worktree のうち、信頼できるものの、realpath 済みのパス。
 * 一覧は、許可ディレクトリ cwd を、git の cwd にして取る。git が読む設定と、見つけるリポジトリは、どこで実行するかで変わる。
 * 共通ディレクトリや、worktree のトップレベル(core.worktree があると、別の場所になる)からは、取らない。
 * リポジトリごとに、1つずつ行う。同時に行うと、先に取った古い一覧が、後から、新しい記録を直してしまう。
 * まだ始まっていない処理が、同じ許可ディレクトリにあれば、分け合う。分け合う処理は、どの呼び出しよりも後に始まる。
 * 別のリポジトリの git が遅くても、待たない。
 * 取った一覧は、最初の行(メインの worktree)を、common と照らす。合わなければ、WorkspaceError にして、記録も直さない
 */
function listWorktrees(
  cwd: string,
  common: string,
  gitMs: number
): Promise<string[]> {
  let state = listings.get(common)
  if (!state) {
    state = { tail: Promise.resolve(), queued: new Map() }
    listings.set(common, state)
  }
  const { queued } = state
  const waiting = queued.get(cwd)
  if (waiting) return waiting
  const start = () => {
    queued.delete(cwd)
    return listWorktreesNow(cwd, common, gitMs)
  }
  const run = state.tail.then(start, start)
  queued.set(cwd, run)
  state.tail = run.catch(() => undefined)
  return run
}

/**
 * cwd のリポジトリの worktree のパスを、git が挙げる順に返す。最初は、メインの worktree である。
 * -z を付けて、NUL 区切りで読む。行で読むと、改行を含むパスが分かれ、git の設定によっては、パスが引用符付きになる。
 * -z を知らない git(2.36 より前)は、使い方の誤り(終了コード129)で終わる。そのときは、行で読む。
 * 行で読む形では、パスや gitdir ファイルの中の「改行 + worktree <ディレクトリ>」が、別の項目になる。
 * その git では、git を2回起動するので、待ちの上限も、2回ぶんになる
 */
async function worktreePaths(cwd: string, gitMs: number): Promise<string[]> {
  const read = async (flags: string[], separator: string) =>
    (await runGit(cwd, ["worktree", "list", "--porcelain", ...flags], gitMs))
      .split(separator)
      .filter((line) => line.startsWith("worktree "))
      .map((line) => line.slice("worktree ".length))
  try {
    return await read(["-z"], "\0")
  } catch (e) {
    if (!(e instanceof GitFailedError) || e.exitCode !== 129) throw e
    return read([], "\n")
  }
}

async function listWorktreesNow(
  cwd: string,
  common: string,
  gitMs: number
): Promise<string[]> {
  const listed = await worktreePaths(cwd, gitMs)
  // 一覧が、common のリポジトリのものかを、確かめる。共通ディレクトリを求めた後に、cwd が、別のリポジトリになっていると、
  // 別のリポジトリの一覧が返る。その一覧で、記録を直さない。最初の行は、メインの worktree である。git は、その行を、
  // 共通ディレクトリから作る。共通ディレクトリそのものか、末尾の /.git を除いたものになる
  const first = listed[0]
  if (
    first === undefined ||
    ((await tryRealpath(first)) !== common &&
      (await tryRealpath(path.join(first, ".git"))) !== common)
  )
    throw new WorkspaceError(
      `git worktree list が、別のリポジトリの一覧を返した: ${cwd}`
    )
  // 管理用のディレクトリは、先に読む。無いことを見てから、記録するまでの間を、空けない
  const admins = await worktreeAdmins(common)
  const reals = await Promise.all(listed.map((item) => tryRealpath(item)))
  const adminOf = (item: string) => admins.get(path.resolve(item))
  // 記録は、リポジトリごとに持つ。別のリポジトリの worktree には、当てない
  const vanished = vanishedWorktrees.get(common) ?? new Map()
  vanishedWorktrees.set(common, vanished)
  // git が、管理用のディレクトリを、作り直したら、忘れる。管理用のディレクトリは、リポジトリの中を、直接読んで見る。
  // git が返した一覧に、パスが無いことでは、忘れない。一覧は、cwd の状態で変わるので、記録を消す根拠にしない。
  // 一覧に無いパスは、どのみち、信頼しない
  for (const [item, admin] of vanished)
    if (adminReplaced(admin, adminOf(item))) vanished.delete(item)
  const paths: string[] = []
  for (const [index, item] of listed.entries()) {
    const real = reals[index]
    if (real === undefined && !vanished.has(item))
      vanished.set(item, adminOf(item))
    if (real !== undefined && !vanished.has(item)) paths.push(real)
  }
  return paths
}

/**
 * メインの worktree を返す。worktree の一覧の先頭の行である。
 * 先頭の行を realpath できないときは、次の行に繰り上げずに WorkspaceError にする
 */
async function resolveMainWorktree(
  root: string,
  gitMs: number
): Promise<string> {
  const [first] = await worktreePaths(root, gitMs)
  const real = first === undefined ? undefined : await tryRealpath(first)
  if (real === undefined)
    throw new WorkspaceError(`メインの worktree を解決できない: ${root}`)
  return real
}

/** git の共通ディレクトリを realpath に通して返す。求められなければ WorkspaceError */
async function commonDir(cwd: string, gitMs: number): Promise<string> {
  const out = await runGit(
    cwd,
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    gitMs
  )
  const real = await tryRealpath(out.replace(/\r?\n$/, ""))
  // 求められないときに undefined 同士を「同じ」と判定しないよう、失敗にする
  if (real === undefined)
    throw new WorkspaceError(`git の共通ディレクトリを解決できない: ${cwd}`)
  return real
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
  // FIFO やディレクトリは、読むと止まるか読めない
  if (!(await fs.stat(realFile)).isFile())
    throw new WorkspaceError(`通常のファイルではない: ${file}`)

  const top = await runGit(
    path.dirname(realFile),
    ["rev-parse", "--show-toplevel"],
    gitMs
  )
  // 末尾の改行だけを除く。trim すると、名前の末尾が空白のディレクトリを別のディレクトリと取り違える
  const topPath = top.replace(/\r?\n$/, "")
  const root = await tryRealpath(topPath)
  if (root === undefined)
    throw new WorkspaceError(`ワークスペースルートを解決できない: ${topPath}`)
  // core.worktree の設定などで、ファイルを含まないルートが返ることがある
  if (!isSameOrUnder(realFile, root))
    throw new WorkspaceError(
      `ファイルがワークスペースルートの下に無い: ${realFile}(ルート: ${root})`
    )

  const allowed: string[] = []
  for (const dir of allowedDirs) {
    const real = await tryRealpath(dir)
    if (real !== undefined) allowed.push(real)
  }
  if (allowed.length === 0)
    throw new WorkspaceError("許可されたディレクトリが無い")

  const permission = await isAllowed(root, allowed, gitMs)
  if (permission === "denied") {
    throw new WorkspaceError(
      `許可されていないワークスペースのため言語サーバーを起動しない: ${root}`
    )
  }

  const mainWorktree = await resolveMainWorktree(root, gitMs)
  return {
    file: realFile,
    root,
    mainWorktree,
    trusted: permission === "trusted",
    allowed
  }
}

/**
 * root が、common のリポジトリで、無くなっていることを見た worktree か。記録は、一覧のパスで持つ。
 * 解決したパスで照らす。一覧の別の行が、シンボリックリンクで、記録したパスに解決されることがある
 */
async function isVanished(common: string, root: string): Promise<boolean> {
  for (const item of vanishedWorktrees.get(common)?.keys() ?? [])
    if (path.resolve(item) === root || (await tryRealpath(item)) === root)
      return true
  return false
}

/** 許可の判定。条件3は、一覧に載ることと共通ディレクトリが同じことの両方を求める */
async function isAllowed(
  root: string,
  allowed: string[],
  gitMs: number
): Promise<"trusted" | "allowed" | "denied"> {
  // worktree の一覧は、どの条件で決まる場合も、どの許可ディレクトリの分も、先に取る。無くなっている worktree を、見ておく。
  // git を打ち切った許可ディレクトリは、分からないものとして、飛ばす。ほかの許可ディレクトリで決まれば、それを返す。
  // 決まらず、許可ディレクトリの下でもなければ、「許可されていない」でなく、打ち切ったことを返す
  let timedOut: GitTimeoutError | undefined
  /** WorkspaceError は、git の管理下に無いことを表す。打ち切りは、覚えて、飛ばす */
  const skipped = (e: unknown): undefined => {
    if (!(e instanceof WorkspaceError)) throw e
    if (e instanceof GitTimeoutError) timedOut ??= e
    return undefined
  }
  // 許可ディレクトリごとの共通ディレクトリとトップレベルと一覧を、並べて取る。git が固まった、別々のリポジトリの
  // 許可ディレクトリが、いくつあっても、ここで待つのは、上限の時間の1回ぶんである。遅いが、打ち切られない
  // 許可ディレクトリでは、共通ディレクトリと一覧を、順に待つ。同じリポジトリの一覧は、1つずつ取るので、その分も待つ
  const lists = new Map<string, Promise<string[] | undefined>>()
  const facts = await Promise.all(
    allowed.map(async (a) => {
      const [common, top] = await Promise.all([
        commonDir(a, gitMs).catch(skipped),
        // git が失敗したら undefined。パスを解決できなければ、path が undefined
        runGit(a, ["rev-parse", "--show-toplevel"], gitMs)
          .then(async (out) => ({
            path: await tryRealpath(out.replace(/\r?\n$/, ""))
          }))
          .catch(skipped)
      ])
      // トップレベルを求められない許可ディレクトリ(.git の中、bare リポジトリ)では、一覧を取らない
      if (common === undefined || top === undefined)
        return { a, common, top, paths: undefined }
      // 一覧は、許可ディレクトリそのものを cwd にして取る。同じ許可ディレクトリが2度あれば、1回だけ取る
      if (!lists.has(a))
        lists.set(a, listWorktrees(a, common, gitMs).catch(skipped))
      return { a, common, top, paths: await lists.get(a) }
    })
  )
  for (const { a, common, top, paths } of facts) {
    // トップレベルを求められない許可ディレクトリ(.git の中、bare リポジトリ、git の管理下に無い)では、条件2と3は飛ばす
    if (top === undefined) continue
    // 条件2: 許可ディレクトリを含むリポジトリのトップレベル。一覧を取れなくても、確かめる
    if (top.path === root) return "trusted"
    if (common === undefined || !paths?.includes(root)) continue
    try {
      // 条件3: 許可ディレクトリの git worktree list に載っていて、同じリポジトリを共有している。
      // 一覧に載るだけでは足りない。消した worktree の跡地に別のリポジトリが置かれても、一覧にはパスが残る。
      // 共有の確認だけでも足りない。.git ファイルを置けば、別のディレクトリが同じリポジトリを指せる。
      // 一覧を取ってから、ここまでの間に、別の呼び出しが、無くなっていることを見たかもしれない。最後に、今の記録とも照らす
      // ワークスペースの共通ディレクトリは、許可ディレクトリごとに求め直す。1回の失敗を、ほかの許可ディレクトリに持ち越さない。
      // 先に取った一覧と共通ディレクトリは、ほかの許可ディレクトリを待つ間に、古くなる。信頼を決める前に、一覧を取り直し、
      // その後で、許可ディレクトリの共通ディレクトリも、求め直して照らす。一覧の最初の行の照合は、リンクを置けば通るので、
      // それだけを、一覧が同じリポジトリのものである根拠にしない
      if (
        (await listWorktrees(a, common, gitMs)).includes(root) &&
        (await commonDir(root, gitMs)) === common &&
        (await commonDir(a, gitMs)) === common &&
        !(await isVanished(common, root))
      )
        return "trusted"
    } catch (e) {
      skipped(e)
    }
  }
  // 条件1: 許可ディレクトリと同じか、その下にある。セッションのリポジトリとは別のリポジトリである。
  // 打ち切った許可ディレクトリが、信頼する根拠になったかは、分からない。信頼しない方に倒して、呼び出しは通す
  if (allowed.some((a) => isSameOrUnder(root, a))) return "allowed"
  if (timedOut) throw timedOut
  return "denied"
}
