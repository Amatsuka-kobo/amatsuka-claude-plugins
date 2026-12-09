import { AsyncLocalStorage } from "node:async_hooks"
import fs from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, parse, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Approvals, type Asker, approvalStorePath } from "./approval.js"
import {
  changedFiles,
  commitExists,
  type Snapshot,
  seenByGit,
  takeSnapshot
} from "./changes.js"
import {
  canonicalDefinition,
  configLocations,
  languageIdOf,
  resolveCandidates,
  type ServerDefinition,
  type UnreadableConfig
} from "./config.js"
import { pickMethod } from "./diagnostics.js"
import type { LanguageServer, SyncResult } from "./language-server.js"
import {
  AllCandidatesFailedError,
  Pool,
  type SkippedCandidate
} from "./pool.js"
import { readRegularFile } from "./read-file.js"
import type { Timings } from "./timings.js"
import { resolveWorkspace, WorkspaceError } from "./workspace.js"

/** セッションが許可したディレクトリの取得元。MCP の roots/list を包む */
export type RootsSource = {
  listRoots(): Promise<string[]>
  onChanged(handler: () => void): void
  /** クライアントが roots の能力を宣言しているか。この関数が無ければ、宣言しているものとして扱う */
  supported?(): boolean
}

/** MCP クライアントと、このサーバーの起動のされ方 */
export type Host = {
  /** initialize でクライアントが名乗った名前。initialize の前は undefined */
  clientName(): string | undefined
  /** このサーバーの作業ディレクトリ */
  cwd: string
  /** このプラグインのルート */
  pluginRoot: string
}

/** ツールの呼び出しに付く _meta から、Codex がサンドボックスの作業ディレクトリとして渡すパスを取り出す */
function sandboxCwd(
  meta: Record<string, unknown> | undefined
): string | undefined {
  const state = meta?.["codex/sandbox-state"]
  if (typeof state !== "object" || state === null) return undefined
  const uri = (state as Record<string, unknown>).sandboxCwd
  if (typeof uri !== "string") return undefined
  try {
    const url = new URL(uri)
    // ホストを持つ URL は、他のマシンや UNC のパスを指すので使わない
    if (url.protocol !== "file:" || url.hostname !== "") return undefined
    return fileURLToPath(url)
  } catch {
    return undefined
  }
}

/** dir が、ファイルシステムのルートか、ホームディレクトリか、その祖先か。プロジェクトの境界にならない */
function isTooBroad(dir: string): boolean {
  const resolved = resolve(dir)
  return resolved === parse(resolved).root || isInside(homedir(), resolved)
}

/**
 * シンボリックリンクの先と、拡張子に関係なく行を読んでよいディレクトリ。ワークスペースのルートと、許可ディレクトリである。
 * ホームディレクトリやルートを許可していても、その全体は加えない。~/.aws/credentials などを、拡張子に関係なく読むことになる
 */
export function readableDirsOf(root: string, allowed: string[]): string[] {
  return [root, ...allowed.filter((dir) => !isTooBroad(dir))]
}

/** dir が parent と同じか、その中にあるか */
function isInside(dir: string, parent: string): boolean {
  const rel = relative(parent, dir)
  return !rel.startsWith("..") && !isAbsolute(rel)
}

export type OpenDocument = {
  server: LanguageServer
  /** realpath 済みの絶対パス */
  file: string
  uri: string
  languageId: string
  /** 同期に使ったのと同じ内容 */
  text: string
  /** text を CR LF・CR・LF で分けたもの。LSP の行の数え方と同じ */
  lines: string[]
  sync: SyncResult
  /** 承認されなかったために飛ばした候補 */
  skipped: SkippedCandidate[]
  /** 壊れていたために読み飛ばしたプロジェクトの設定 */
  unreadableConfigs: UnreadableConfig[]
  /**
   * 変わったファイルを言語サーバーへ伝える対象のワークスペースなら true。
   * セッションのリポジトリとその worktree だけが対象である。ほかのワークスペースでは、開いていないファイルの変更が言語サーバーに届かないことがある
   */
  changesTracked: boolean
  /**
   * 前の呼び出しの後にファイルが変わったかを、git から求められなかったときだけ false。
   * 偽になるのは、変わったファイルを git から求めないワークスペースと、git が失敗したときである。
   * 診断を要求で取る言語サーバーでは、git から求めないが、使わないので true にする
   */
  changesKnown: boolean
  /**
   * シンボリックリンクをたどった先の行を読んでよいディレクトリ。realpath 済み。
   * ワークスペースのルートと、許可ディレクトリである
   */
  readableDirs: string[]
}

/** 結果の見出しに書く、文書と言語サーバーの情報。エラーになった呼び出しでも取れる */
export type DocumentInfo = {
  file: string
  definition: ServerDefinition
  skipped: SkippedCandidate[]
  unreadableConfigs: UnreadableConfig[]
  changesTracked: boolean
}

const WATCHED_FILES = "workspace/didChangeWatchedFiles"

/**
 * files のどれかが、file と同じファイルか。パスの文字列が一致しなかったときに使う。
 * git は、索引の表記でパスを返す。大文字と小文字を区別しないファイルシステムでは、ディスクの表記(realpath)と違うことがある。
 * 大文字と小文字を畳んだパスが同じ候補を、リンクをたどらずに、デバイスと inode の番号で比べる。
 * realpath で比べると、追跡しているシンボリックリンクの変更を、リンク先の変更として数える
 */
async function listsSameFile(files: string[], file: string): Promise<boolean> {
  // 表記だけが違う候補に絞る。inode だけで比べると、対象の文書へのハードリンクも、同じファイルになる
  const fold = (name: string) => name.normalize("NFC").toLowerCase()
  const folded = fold(file)
  const candidates = files.filter((candidate) => fold(candidate) === folded)
  if (candidates.length === 0) return false
  const target = await fs.stat(file, { bigint: true }).catch(() => undefined)
  // inode の番号を持たないファイルシステムでは、比べられない
  if (!target || target.ino === 0n) return false
  for (const candidate of candidates) {
    const stat = await fs
      .lstat(candidate, { bigint: true })
      .catch(() => undefined)
    if (stat && stat.dev === target.dev && stat.ino === target.ino) return true
  }
  return false
}
/** FileChangeType の Created と Changed */
const CREATED = 1
const CHANGED = 2
const DELETED = 3

function baselineKey(root: string, definition: ServerDefinition): string {
  return `${root}\0${canonicalDefinition(definition)}`
}

/** ファイルを読む・ワークスペースを決める・候補を選ぶ・同期する、という全ツール共通の手順 */
export class Context {
  private readonly pool: Pool
  private readonly approvals: Approvals
  /** 言語サーバーごとの、変わったファイルを求める基準の状態 */
  private readonly baselines = new WeakMap<LanguageServer, Snapshot>()
  /** 変更の通知を登録しない、通知待ちの言語サーバーごとの、変更を求める基準 */
  private readonly pushBaselines = new WeakMap<LanguageServer, Snapshot>()
  /** 言語サーバーへの最初の呼び出しの時刻。その後の呼び出しでは、言語サーバーが古い内容を覚えているかもしれない */
  private readonly firstCalls = new WeakMap<LanguageServer, number>()
  /**
   * 変わったファイルを、git から求められなかった呼び出しがあった言語サーバー。次に通知できたときに、外す。
   * 求められなかった呼び出しの間に、言語サーバーが、ファイルが消えたのを見ているかもしれない。
   * 基準の時点で在ったファイルも、言語サーバーにとっては、新しく現れたファイルかもしれない
   */
  private readonly gaps = new WeakSet<LanguageServer>()
  /** 基準を、起動の後に取った言語サーバーの、その基準に載っていた、在るファイル。次の通知で使って、消す */
  private readonly lateFiles = new WeakMap<LanguageServer, string[]>()
  /** 起動の直前に取った状態と、取った時刻。ワークスペースルートとサーバー定義の組が鍵。起動した言語サーバーの基準になる */
  private readonly pendingBaselines = new Map<
    string,
    { snapshot: Snapshot; at: number }
  >()
  /** 言語サーバーを得た後に失敗した呼び出しの、エラーから文書の情報を引く */
  private readonly failedDocuments = new WeakMap<object, DocumentInfo>()
  /** 実行中のツールの呼び出しに付いた _meta */
  private readonly callMeta = new AsyncLocalStorage<
    Record<string, unknown> | undefined
  >()
  /** roots/list が成功したときの結果。変更の通知で捨てる */
  private cachedRoots: string[] | undefined
  /** 変更の通知のたびに増やす。取得中に通知が来た結果を保持しないために使う */
  private rootsGeneration = 0

  constructor(
    private readonly roots: RootsSource,
    private readonly env: NodeJS.ProcessEnv,
    private readonly timings: Timings,
    /** 利用者に承認を尋ねる処理 */
    ask: Asker,
    private readonly host?: Host
  ) {
    this.pool = new Pool(timings)
    this.approvals = new Approvals(
      () => approvalStorePath(env, host?.clientName()),
      ask
    )
    roots.onChanged(() => {
      this.cachedRoots = undefined
      this.rootsGeneration++
    })
  }

  /** fn の中の allowedDirs が、ツールの呼び出しに付く _meta を使えるようにする */
  withCallMeta<T>(
    meta: Record<string, unknown> | undefined,
    fn: () => Promise<T>
  ): Promise<T> {
    return this.callMeta.run(meta, fn)
  }

  /**
   * クライアントが roots の能力を宣言しないときの許可ディレクトリ。上から順に当てる。
   * - CLAUDE_PROJECT_DIR
   * - クライアントが Codex のとき、呼び出しに付くサンドボックスの作業ディレクトリ
   * - クライアントが Grok のとき、このサーバーの作業ディレクトリ。Grok はプロジェクトを作業ディレクトリにして起動する
   * どれも、プロジェクトの境界にならない広いディレクトリと、プラグインのルートの中は使わない
   */
  private dirsWithoutRoots(): string[] {
    const projectDir = this.env.CLAUDE_PROJECT_DIR
    if (projectDir) return [projectDir]
    const client = this.host?.clientName()?.toLowerCase() ?? ""
    const candidate = client.startsWith("codex")
      ? sandboxCwd(this.callMeta.getStore())
      : client.startsWith("grok")
        ? this.host?.cwd
        : undefined
    if (
      candidate &&
      this.host &&
      !isTooBroad(candidate) &&
      !isInside(candidate, this.host.pluginRoot)
    )
      return [candidate]
    throw new WorkspaceError(
      "許可されたディレクトリを取得できなかった。クライアントが roots に対応せず、CLAUDE_PROJECT_DIR も、クライアントが示すプロジェクトのディレクトリも無い"
    )
  }

  /** 許可ディレクトリ。realpath 前の値を返す */
  async allowedDirs(): Promise<string[]> {
    if (this.roots.supported?.() === false) return this.dirsWithoutRoots()
    if (this.cachedRoots) return this.cachedRoots
    let timer: NodeJS.Timeout | undefined
    const generation = this.rootsGeneration
    try {
      const listed = await Promise.race([
        this.roots.listRoots(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("roots/list が応答しなかった")),
            this.timings.rootsMs
          )
        })
      ])
      // 取得中に変更の通知が来ていたら、古い一覧なので取り直す
      if (generation !== this.rootsGeneration) return this.allowedDirs()
      this.cachedRoots = listed
      return listed
    } catch {
      // 取れなかった結果は保持しない。次の呼び出しで取り直す
      const projectDir = this.env.CLAUDE_PROJECT_DIR
      if (projectDir) return [projectDir]
      throw new WorkspaceError(
        "許可されたディレクトリを取得できなかった。roots/list が使えず、CLAUDE_PROJECT_DIR も無い"
      )
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * file を1度だけ読み、ワークスペースと候補を決め、1回の pool.run の中で同期と fn を続けて実行する。
   * fn の中から withDocument を呼ばない。同じ言語サーバーへの呼び出しは1件ずつ処理するので、入れ子の呼び出しは戻らない
   */
  async withDocument<T>(
    file: string,
    fn: (doc: OpenDocument) => Promise<T>
  ): Promise<T> {
    const workspace = await resolveWorkspace(
      file,
      await this.allowedDirs(),
      this.timings.gitMs
    )
    const { candidates, unreadableConfigs } = await resolveCandidates(
      workspace.file,
      configLocations(
        workspace.root,
        workspace.mainWorktree,
        this.env,
        workspace.trusted
      )
    )
    // 変わったファイルを git から求めるのは、セッションのリポジトリとその worktree だけ。
    // git status は、リポジトリの設定(core.fsmonitor など)のコマンドを実行する
    const changesTracked = workspace.trusted
    let info: DocumentInfo | undefined
    const running = this.pool.run(
      workspace.root,
      candidates,
      async (server, skipped) => {
        const firstCall = this.firstCalls.get(server)
        // ファイルの更新の時刻と比べるので、補正されない時計でなく、時刻で持つ
        if (firstCall === undefined) this.firstCalls.set(server, Date.now())
        // 順番が来てから読む。待っている間の変更を取りこぼさない
        // BOM は除かない。UTF-8 として不正なバイトは U+FFFD になる
        const text = await readRegularFile(workspace.file).catch(
          (err: unknown) => {
            // 許可を確かめた後に、FIFO やリンクへ差し替えられた
            throw new WorkspaceError(
              err instanceof Error ? err.message : String(err)
            )
          }
        )
        // LSP は、CR LF・CR・LF のどれも行の区切りとして数える
        const lines = text.split(/\r\n|\r|\n/)
        const languageId = languageIdOf(server.definition, workspace.file)
        // 変わったファイルは、対象の文書を開く前に伝える。pyright は、開いている文書への通知を使わない。
        // 対象の文書を読んだ後に状態を取る。読んだ後の変更は、次の呼び出しが didChange で送る
        const { files: changed, known: changesKnown } = changesTracked
          ? await this.notifyChanges(server)
          : { files: [], known: false }
        // これから開く文書は、git が挙げていなくても、変わったファイルとして伝える。
        // git の失敗、.gitignore のファイル、信頼しないワークスペースでは、git から変更を求められない。
        // 起動したばかりの言語サーバーは、古い内容を覚えていないので、伝えない
        const stale =
          firstCall !== undefined &&
          !server.documentState(workspace.file) &&
          server.hasRegistration(WATCHED_FILES) &&
          !changed.includes(workspace.file) &&
          !(await listsSameFile(changed, workspace.file))
        if (stale)
          server.notify(WATCHED_FILES, {
            changes: [
              {
                uri: pathToFileURL(workspace.file).href,
                type: await this.kindOnOpen(
                  server,
                  workspace.file,
                  firstCall,
                  changesKnown
                )
              }
            ]
          })
        const notified = changed.length > 0 || stale
        const synced = await server.sync(workspace.file, languageId, text)
        // 変わったファイルを伝えたら、開いている文書の診断も変わり得る。何かを送った呼び出しとして扱う
        const sync = { ...synced, sentAny: synced.sentAny || notified }
        return fn({
          server,
          file: workspace.file,
          uri: sync.uri,
          languageId,
          text,
          lines,
          sync,
          skipped,
          unreadableConfigs,
          changesTracked,
          changesKnown,
          readableDirs: readableDirsOf(workspace.root, workspace.allowed)
        })
      },
      {
        preferLocalBin: workspace.trusted,
        approve: (definition) =>
          this.approvals.check(definition, workspace.mainWorktree),
        beforeStart: async (definition) => {
          if (!changesTracked) return
          const key = baselineKey(workspace.root, definition)
          // 同時の起動では、先に取った状態を残す。後の状態で上書きすると、基準が起動より後ろにずれる。
          // 起動の上限より古い保留は、起動に失敗した候補の残りなので、取り直す
          const pending = this.pendingBaselines.get(key)
          if (
            pending &&
            performance.now() - pending.at < this.timings.startupMs
          )
            return
          const snapshot = await takeSnapshot(
            workspace.root,
            this.timings.gitMs
          )
          // 状態を取っている間に、他の呼び出しが保留を置いていれば、それを残す
          const placed = this.pendingBaselines.get(key)
          if (placed && placed !== pending) return
          if (snapshot)
            this.pendingBaselines.set(key, { snapshot, at: performance.now() })
          else this.pendingBaselines.delete(key)
        },
        // 言語サーバーを得た時点で、文書の情報を持つ。順番を待つ間に失敗しても、見出しを付けられる
        onAcquired: (server, skipped) => {
          info = {
            file: workspace.file,
            definition: server.definition,
            skipped,
            unreadableConfigs,
            changesTracked
          }
        }
      }
    )
    return running.catch((err: unknown) => {
      // 候補が残らなかったときも、読み飛ばした設定を呼び出し元へ伝える
      const failure =
        err instanceof AllCandidatesFailedError && unreadableConfigs.length > 0
          ? new AllCandidatesFailedError(
              err.failures,
              err.skipped,
              unreadableConfigs
            )
          : err
      // 言語サーバーを得た後の失敗は、どの言語サーバーかを呼び出し元が引けるようにする
      if (info && typeof failure === "object" && failure !== null)
        this.failedDocuments.set(failure, info)
      throw failure
    })
  }

  /** withDocument が投げたエラーから、文書と言語サーバーの情報を引く。言語サーバーを得る前の失敗なら undefined */
  documentInfoOf(err: unknown): DocumentInfo | undefined {
    return typeof err === "object" && err !== null
      ? this.failedDocuments.get(err)
      : undefined
  }

  /**
   * これから開く、git が挙げなかった文書を、作成と変更のどちらで通知するかを決める。
   * 言語サーバーが知らないパスは、作成で通知する。pyright は、無かったファイルを、変更の通知では読み直さない。
   * 作成の通知で、pyright は、全体を解析し直す。知っていると言えるパスだけを、変更で通知する。
   * 変更にするのは、次の全部に当たるときである。
   * - git から変更を求められた。信頼しないワークスペースと、git の失敗では、知っているかが分からない。
   *   ディレクトリごとの rename で現れたファイルは、時刻が変わらないので、時刻では決めない
   * - 最初の呼び出しの後に、変わっていない。変わったかは、inode の変更の時刻(ctime)で見る。
   *   書き込みのほか、rename とリンクでも、chmod などのメタデータの変更でも更新される。作成の時刻は、rename とリンクでは変わらない。
   *   git が見ているファイルにも当てる。sparse checkout の解除などで、git status に挙がらないまま、現れることがある
   * - git が見ているパスである。git が見ないパス(.gitignore が除外するファイル)は、ディレクトリごとの rename で現れても、git が挙げない
   */
  private async kindOnOpen(
    server: LanguageServer,
    file: string,
    firstCall: number,
    changesKnown: boolean
  ): Promise<typeof CREATED | typeof CHANGED> {
    if (!changesKnown) return CREATED
    const touched = await fs
      .stat(file)
      .then((stat) => stat.ctimeMs)
      .catch(() => Number.POSITIVE_INFINITY)
    if (touched >= firstCall) return CREATED
    const seen = await seenByGit(server.root, file, this.timings.gitMs)
    return seen === true ? CHANGED : CREATED
  }

  /**
   * 設計書の同期の手順1。言語サーバーが workspace/didChangeWatchedFiles を登録していれば、前回の通知の後に変わったファイルを送り、送ったファイルのパスを返す。
   * 基準は、言語サーバーを起動する直前の状態から始め、通知したときに進める。登録していない間は進めないので、後から登録されたときに、その間の変更をまとめて送る
   */
  private async notifyChanges(
    server: LanguageServer
  ): Promise<{ files: string[]; known: boolean }> {
    const none = (known: boolean) => ({ files: [], known })
    const root = server.root
    let base = this.baselines.get(server)
    if (!base) {
      const key = baselineKey(root, server.definition)
      base = this.pendingBaselines.get(key)?.snapshot
      this.pendingBaselines.delete(key)
      if (!base) {
        // 起動の直前の状態が無ければ、今の状態を基準にする
        base = await takeSnapshot(root, this.timings.gitMs)
        if (!base) {
          this.gaps.add(server)
          return none(false)
        }
        // 後から取った基準は、起動からここまでの変更を含まない。その間に、言語サーバーが、ファイルが消えたのを見ているかもしれない。
        // 基準に載っている、在るファイルを、次の通知で、変更と作成の両方で通知する。
        // 基準に載るのは、git status が挙げるファイルである。変更の無い追跡済みのファイルは、載らない
        this.gaps.add(server)
        this.lateFiles.set(
          server,
          [...base.paths].flatMap(([file, stamp]) =>
            stamp === null ? [] : [file]
          )
        )
      }
      this.baselines.set(server, base)
      // 最初の呼び出しより後に取った基準は、それまでの変更を含まない。開いている文書の診断は、古いかもしれない。
      // 最初の呼び出しでは、開いている文書が無いので、進めても何も起きない
      server.noteChanged()
    }
    if (!server.hasRegistration(WATCHED_FILES))
      return none(
        pickMethod(server) === "push"
          ? await this.detectForPush(server, base)
          : true
      )
    const now = await takeSnapshot(root, this.timings.gitMs)
    // git が失敗したら、通知せず、基準も変えない
    if (!now) {
      this.gaps.add(server)
      return none(false)
    }
    let changes = await changedFiles(root, base, now, this.timings.gitMs)
    let known = true
    if (!changes) {
      this.gaps.add(server)
      // コミットの差分を取れなかった。基準を進めると、その分の変更を通知しないままになるので、進めない。
      // ただし、前の HEAD のコミットが無くなっていたら(amend の後の gc など)、待っても取れない。
      // 無いと分かったときだけ、コミットの差分を除いて、状態の印の比較で分かる変更を通知し、基準を今の状態に進める。
      // 次の呼び出しからは、変更を求められる。消えたコミットと今の HEAD の間の変更は、通知できない
      if (
        base.head === "" ||
        (await commitExists(root, base.head, this.timings.gitMs)) !== false
      )
        return none(false)
      changes = await changedFiles(
        root,
        { ...base, head: now.head },
        now,
        this.timings.gitMs
      )
      if (!changes) return none(false)
      known = false
      server.noteChanged()
    }
    this.baselines.set(server, now)
    // 求められなかった呼び出しの後の、最初の通知。在るファイルは、変更と作成の両方で通知する。
    // pyright は、無かったファイルを、変更の通知では読み直さない。tsc --lsp は、知っているファイルの作成の通知を無視する。
    // 順は、変更、作成にする。実物の tsc --lsp(7.0.2)は、作成、変更の順では、書き換えを反映しなかった。
    // 作成と分かったファイルも、両方で通知する。失敗の間に作られたファイルを、言語サーバーが、その間に読んでいるかもしれない。
    // 変わったファイルが無くても、ここで印を消す。消えて戻ったファイルは、ctime が変わるので、変わったファイルに挙がる。
    // 祖先のディレクトリごと rename で戻したファイルは、ctime が変わらず、挙がらない。その分は、通知できない
    const afterGap = this.gaps.delete(server)
    // 基準を後から取ったときの、基準に載っていたファイル。変わったファイルに挙がっていなければ、加える
    const late = this.lateFiles.get(server) ?? []
    this.lateFiles.delete(server)
    const listed = new Set(changes.map((change) => change.file))
    const all = [
      ...changes,
      ...late
        .filter((file) => !listed.has(file))
        .map((file) => ({ file, type: CHANGED }))
    ]
    if (all.length === 0) return none(known)
    // 受け取り済みの診断は、変わる前の内容に対するものである。開き直して検査し直させる言語サーバーのために、世代を進める
    server.noteChanged()
    server.notify(WATCHED_FILES, {
      changes: all.flatMap((change) => {
        const uri = pathToFileURL(change.file).href
        return afterGap && change.type !== DELETED
          ? [
              { uri, type: CHANGED },
              { uri, type: CREATED }
            ]
          : [{ uri, type: change.type }]
      })
    })
    return { files: all.map((change) => change.file), known }
  }

  /**
   * 変更の通知を登録しない、通知待ちの言語サーバーのために、前の呼び出しの後にファイルが変わったかを git から求める。
   * 変わっていれば、言語サーバーに知らせず、変更の世代だけを進める。受け取り済みの診断を、診断を取る処理が使わなくなる。
   * 基準は、通知のための基準と別に持つ。起動の直後は、登録がまだ届いていないだけの言語サーバーも、ここを通る。
   * 今の状態を取れなければ false を返す。番号も基準も進めない。
   * 今の状態は取れたが、差分を取れなければ、変わったものとして、番号と基準を進める
   */
  private async detectForPush(
    server: LanguageServer,
    base: Snapshot
  ): Promise<boolean> {
    const previous = this.pushBaselines.get(server) ?? base
    const now = await takeSnapshot(server.root, this.timings.gitMs)
    const changes = now
      ? await changedFiles(server.root, previous, now, this.timings.gitMs)
      : undefined
    if (!now) {
      // 後から、変更の通知を登録されたときのために、覚える
      this.gaps.add(server)
      return false
    }
    this.pushBaselines.set(server, now)
    // 今の状態は取れたが、差分を取れなかった(前の HEAD のコミットが消えた、など)。基準を進めないと、以後も取れない。
    // 変わっていないと言えないので、変わったものとして扱う
    if (!changes || changes.length > 0) server.noteChanged()
    return true
  }

  stop(): Promise<void> {
    return this.pool.stopAll()
  }
}
