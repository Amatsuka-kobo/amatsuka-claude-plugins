import { Approvals, type Asker, approvalStorePath } from "./approval.js"
import {
  configLocations,
  languageIdOf,
  resolveCandidates,
  type UnreadableConfig
} from "./config.js"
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
}

export type OpenDocument = {
  server: LanguageServer
  /** realpath 済みの絶対パス */
  file: string
  uri: string
  languageId: string
  /** 同期に使ったのと同じ内容 */
  text: string
  /** text を LF で分け、各行の末尾の CR を除いたもの */
  lines: string[]
  sync: SyncResult
  /** 承認されなかったために飛ばした候補 */
  skipped: SkippedCandidate[]
  /** 壊れていたために読み飛ばしたプロジェクトの設定 */
  unreadableConfigs: UnreadableConfig[]
}

/** ファイルを読む・ワークスペースを決める・候補を選ぶ・同期する、という全ツール共通の手順 */
export class Context {
  private readonly pool: Pool
  private readonly approvals: Approvals
  /** roots/list が成功したときの結果。変更の通知で捨てる */
  private cachedRoots: string[] | undefined
  /** 変更の通知のたびに増やす。取得中に通知が来た結果を保持しないために使う */
  private rootsGeneration = 0

  constructor(
    private readonly roots: RootsSource,
    private readonly env: NodeJS.ProcessEnv,
    private readonly timings: Timings,
    /** 利用者に承認を尋ねる処理 */
    ask: Asker
  ) {
    this.pool = new Pool(timings)
    this.approvals = new Approvals(approvalStorePath(env), ask)
    roots.onChanged(() => {
      this.cachedRoots = undefined
      this.rootsGeneration++
    })
  }

  /** 許可ディレクトリ。realpath 前の値を返す */
  async allowedDirs(): Promise<string[]> {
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
    const running = this.pool.run(
      workspace.root,
      candidates,
      async (server, skipped) => {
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
        const lines = text
          .split("\n")
          .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line))
        const languageId = languageIdOf(server.definition, workspace.file)
        const sync = await server.sync(workspace.file, languageId, text)
        return fn({
          server,
          file: workspace.file,
          uri: sync.uri,
          languageId,
          text,
          lines,
          sync,
          skipped,
          unreadableConfigs
        })
      },
      {
        preferLocalBin: workspace.trusted,
        approve: (definition) =>
          this.approvals.check(definition, workspace.mainWorktree)
      }
    )
    if (unreadableConfigs.length === 0) return running
    // 候補が残らなかったときも、読み飛ばした設定を呼び出し元へ伝える
    return running.catch((err: unknown) => {
      if (!(err instanceof AllCandidatesFailedError)) throw err
      throw new AllCandidatesFailedError(
        err.failures,
        err.skipped,
        unreadableConfigs
      )
    })
  }

  stop(): Promise<void> {
    return this.pool.stopAll()
  }
}
