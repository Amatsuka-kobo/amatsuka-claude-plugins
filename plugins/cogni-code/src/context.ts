import { constants } from "node:fs"
import fs from "node:fs/promises"
import { configLocations, languageIdOf, resolveCandidates } from "./config.js"
import type { LanguageServer, SyncResult } from "./language-server.js"
import { Pool } from "./pool.js"
import type { Timings } from "./timings.js"
import { resolveWorkspace, WorkspaceError } from "./workspace.js"

/**
 * 通常のファイルだけを UTF-8 として読む。
 * 許可の確認から読み取りまでの間に、FIFO やシンボリックリンクへ差し替えられることがある。
 * リンクをたどらず、止まらない方法で開き、開いたものが通常のファイルかを確かめてから読む。
 */
async function readRegularFile(file: string): Promise<string> {
  let handle: fs.FileHandle | undefined
  try {
    handle = await fs.open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    const opened = await handle.stat()
    if (!opened.isFile()) {
      throw new WorkspaceError(`通常のファイルではない: ${file}`)
    }
    // 親ディレクトリがリンクに差し替えられていないかを、開いた後に確かめる
    const now = await fs.stat(file)
    if (
      (await fs.realpath(file)) !== file ||
      now.dev !== opened.dev ||
      now.ino !== opened.ino
    ) {
      throw new WorkspaceError(
        `許可を確かめた後に、ファイルが別のものに替わった: ${file}`
      )
    }
    return (await handle.readFile()).toString("utf8")
  } catch (err) {
    if (err instanceof WorkspaceError) throw err
    const reason = err instanceof Error ? err.message : String(err)
    throw new WorkspaceError(`ファイルを読めない: ${file}(${reason})`)
  } finally {
    await handle?.close()
  }
}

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
}

/** ファイルを読む・ワークスペースを決める・候補を選ぶ・同期する、という全ツール共通の手順 */
export class Context {
  private readonly pool: Pool
  /** roots/list が成功したときの結果。変更の通知で捨てる */
  private cachedRoots: string[] | undefined
  /** 変更の通知のたびに増やす。取得中に通知が来た結果を保持しないために使う */
  private rootsGeneration = 0

  constructor(
    private readonly roots: RootsSource,
    private readonly env: NodeJS.ProcessEnv,
    private readonly timings: Timings
  ) {
    this.pool = new Pool(timings)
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

  /** file を1度だけ読み、ワークスペースと候補を決め、1回の pool.run の中で同期と fn を続けて実行する */
  async withDocument<T>(
    file: string,
    fn: (doc: OpenDocument) => Promise<T>
  ): Promise<T> {
    const workspace = await resolveWorkspace(
      file,
      await this.allowedDirs(),
      this.timings.gitMs
    )
    const candidates = await resolveCandidates(
      workspace.file,
      configLocations(
        workspace.root,
        workspace.mainWorktree,
        this.env,
        workspace.trusted
      )
    )
    return this.pool.run(
      workspace.root,
      candidates,
      async (server) => {
        // 順番が来てから読む。待っている間の変更を取りこぼさない
        // BOM は除かない。UTF-8 として不正なバイトは U+FFFD になる
        const text = await readRegularFile(workspace.file)
        const lines = text
          .split("\n")
          .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line))
        const definition = candidates.find(
          (candidate) => candidate.name === server.name
        )
        // 稼働中のプロセスは候補のどれかなので、必ず見つかる
        const languageId = languageIdOf(
          definition ?? (candidates[0] as (typeof candidates)[number]),
          workspace.file
        )
        const sync = await server.sync(workspace.file, languageId, text)
        return fn({
          server,
          file: workspace.file,
          uri: sync.uri,
          languageId,
          text,
          lines,
          sync
        })
      },
      workspace.trusted
    )
  }

  stop(): Promise<void> {
    return this.pool.stopAll()
  }
}
