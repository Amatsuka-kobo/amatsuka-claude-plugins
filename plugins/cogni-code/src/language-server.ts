import { type ChildProcess, spawn } from "node:child_process"
import { realpathSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { ServerCapabilities } from "vscode-languageserver-protocol"
import type { ServerDefinition } from "./config.js"
import { JsonRpcConnection, JsonRpcError, METHOD_NOT_FOUND } from "./jsonrpc.js"
import { launchEnv } from "./launch-env.js"
import { localFileOf, readRegularFile } from "./read-file.js"
import type { Timings } from "./timings.js"
import { WindowsTreeKill } from "./tree-kill.js"
import {
  planWindowsLaunch,
  pointsIntoWorkspace,
  pyrightSettings
} from "./windows-command.js"

export type StartFailure =
  | "not-found"
  | "untrusted-path"
  | "unsupported-script"
  | "exited"
  | "initialize-error"
  | "timeout"

/**
 * 言語サーバーを起動できなかった。detail は failure ごとに次の内容になる。
 * not-found はコマンド名。untrusted-path と unsupported-script は起動しない理由。exited と timeout は標準エラー出力の末尾20行。
 * initialize-error は initialize のエラーの文面、改行、標準エラー出力の末尾20行。
 */
export class StartError extends Error {
  constructor(
    readonly serverName: string,
    readonly command: string,
    readonly failure: StartFailure,
    readonly detail: string
  ) {
    super(`${serverName}(${command})を起動できなかった: ${failure}\n${detail}`)
    this.name = "StartError"
  }
}

/** 言語サーバーのプロセスが終了している */
export class ServerExitedError extends Error {
  constructor(serverName: string) {
    super(`言語サーバー ${serverName} が終了した`)
    this.name = "ServerExitedError"
  }
}

export type StartOptions = {
  /** 中断されたら、起動中のプロセスを止めて StartError で失敗する */
  signal?: AbortSignal
  /**
   * ワークスペースの node_modules/.bin を PATH の先頭に加えるか。ワークスペースの中を指すパスのコマンドを起動するか。
   * セッションのリポジトリとその worktree でだけ true にする。渡し忘れを型で止めるため、既定を持たない
   */
  preferLocalBin: boolean
}

export type SyncResult = {
  uri: string
  version: number
  opened: boolean
  sentAny: boolean
  /** この同期で、対象の文書の内容を送った(開いたか、変更を送った)なら true */
  sentTarget: boolean
}

const STDERR_TAIL_LINES = 20
/** 標準エラー出力の1行のうち、保持する末尾の文字数 */
const STDERR_LINE_CHARS = 8192
const MAX_OPEN_DOCUMENTS = 50
/** CR と LF のほかに、行の区切りに数える言語サーバーがある文字。VT・FF・FS・GS・RS・NEL・LS・PS */
const AMBIGUOUS_BREAKS = new Set([
  0x0b, 0x0c, 0x1c, 0x1d, 0x1e, 0x85, 0x2028, 0x2029
])

const CARRIAGE_RETURN = 0x0d
const LINE_FEED = 0x0a

const ON_WINDOWS = process.platform === "win32"
/**
 * text が、行の区切りに数えるかどうかが言語サーバーで分かれる文字を含むか。
 * 実測では、tsserver が U+2028 と U+2029 を数える。
 * CR だけの改行も含める。CR は LSP の仕様で行の区切りだが、LF だけを数える言語サーバーでは確かめていない。
 * CR も数えて計算した範囲の終わりは、LF だけを数える言語サーバーでは、文書の外になる
 */
export function hasAmbiguousBreaks(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (AMBIGUOUS_BREAKS.has(code)) return true
    if (code === CARRIAGE_RETURN && text.charCodeAt(i + 1) !== LINE_FEED)
      return true
  }
  return false
}

/** 通知の uri からパスを引いた結果を持つ数 */
const MAX_RESOLVED_URIS = 1000
const MAX_RETRIES = 3
const CONTENT_MODIFIED = -32801
const SERVER_CANCELLED = -32802

const CLIENT_CAPABILITIES = {
  textDocument: {
    synchronization: { didSave: true },
    publishDiagnostics: { versionSupport: true },
    diagnostic: { dynamicRegistration: true },
    hover: { contentFormat: ["markdown", "plaintext"] },
    definition: { linkSupport: true },
    references: {},
    implementation: { linkSupport: true },
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    callHierarchy: {}
  },
  workspace: {
    configuration: true,
    workspaceFolders: true,
    didChangeWatchedFiles: { dynamicRegistration: true },
    symbol: {}
  },
  window: { workDoneProgress: true }
}

type OpenDocument = {
  uri: string
  languageId: string
  /** 最後に送った全文 */
  text: string
  /** 最後に使った順。大きいほど新しい */
  usedAt: number
  /** 今の version を送った時点で、最後に受け取っていた診断の通知の通し番号 */
  sentAfterSeq: number
  /** 閉じた直後に開き直した文書なら true。次に内容を送るまで保つ */
  reopened: boolean
  /** 今の内容を送った時点の、変更の世代 */
  sentEpoch: number
}

/** 受け取った publishDiagnostics の1件 */
export type Published = {
  /** 通知の uri に当たる、開いている文書のパス。開いている文書に当たらない通知は、記録しない */
  file: string
  version: number | undefined
  diagnostics: unknown[]
  /** 受け取った順の通し番号。1始まり */
  seq: number
}

/** 開いている文書の、今の状態 */
export type DocumentState = {
  /** 最後に送った version */
  version: number
  /** その version を送った時点で、最後に受け取っていた通知の通し番号。まだ無ければ0 */
  sentAfterSeq: number
  /**
   * 閉じた直後に開き直した文書で、その後に内容を送っていなければ true。
   * 文書を閉じたときに、version の無い空の通知を返す言語サーバーがある。その通知は、開き直した後に届く
   */
  reopened: boolean
}

/** 標準エラー出力の末尾の行だけを保持する。改行の無い長い出力は、行の末尾だけを残す */
class StderrTail {
  private lines: string[] = []
  private partial = ""

  push(chunk: string): void {
    const parts = (this.partial + chunk).split("\n")
    this.partial = (parts.pop() ?? "").slice(-STDERR_LINE_CHARS)
    for (const line of parts) this.lines.push(line.slice(-STDERR_LINE_CHARS))
    if (this.lines.length > STDERR_TAIL_LINES) {
      this.lines = this.lines.slice(-STDERR_TAIL_LINES)
    }
  }

  text(): string {
    const all = this.partial === "" ? this.lines : [...this.lines, this.partial]
    return all.slice(-STDERR_TAIL_LINES).join("\n")
  }
}

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 言語サーバーの1プロセス。起動・初期化・文書の同期・リクエスト・停止を担う */
export class LanguageServer {
  readonly name: string
  readonly exited: Promise<void>
  private exitedFlag = false
  private capabilitiesValue: ServerCapabilities = {}
  private readonly connection: JsonRpcConnection
  /** 登録の ID から method を引く */
  private readonly registrations = new Map<string, string>()
  private progressDepth = 0
  private readonly documents = new Map<string, OpenDocument>()
  /** 文書ごとの version。閉じても消さず、増やし続ける */
  private readonly versions = new Map<string, number>()
  private useCounter = 0
  /** 開いている文書の、最後に受け取った診断の通知 */
  private readonly publishedByFile = new Map<string, Published>()
  /** 開いている文書の uri からパスを引く */
  private readonly openByUri = new Map<string, string>()
  /** 通知の uri から、実体のパスを引いた結果。リンクを通る uri を、通知のたびに解決しないために持つ */
  private readonly resolvedUris = new Map<string, string>()
  /** 閉じた文書と、閉じた時刻。開き直しを見分けるために持つ */
  private readonly closedAt = new Map<string, number>()
  private publishSeq = 0
  /** 変更の世代。ワークスペースのファイルが変わるたびに進む。文書が受け取り済みの診断が古いかを、文書ごとに見分ける */
  private epoch = 0
  private sawVersioned = false
  /** 次の診断の通知を待っている呼び出し */
  private readonly publishWaiters = new Set<() => void>()
  private readonly notificationHandlers = new Map<
    string,
    Set<(params: unknown) => void>
  >()
  private stopping: Promise<void> | undefined

  /** Windows で、言語サーバーを子プロセスごと止める。ほかの OS では undefined */
  private readonly treeKill: WindowsTreeKill | undefined

  /** 言語サーバーに渡す設定。定義の settings に、起動のときに足したものを含む */
  private settings: unknown
  /** 言語サーバーが、initialize の応答で名乗った名前(serverInfo.name)。名乗らなければ undefined */
  infoName: string | undefined

  private constructor(
    /** 起動に使ったサーバー定義 */
    readonly definition: ServerDefinition,
    readonly root: string,
    private readonly timings: Timings,
    private readonly child: ChildProcess,
    private readonly stderr: StderrTail,
    /** 標準入出力がすべて閉じたら解決する。子プロセスがパイプを握っていると解決しない */
    private readonly closed: Promise<void>
  ) {
    this.name = definition.name
    if (ON_WINDOWS)
      this.treeKill = new WindowsTreeKill(
        child,
        () => this.exitedFlag,
        // 停止が待つ1段階の中で、taskkill の失敗を知る
        timings.stopStepMs
      )
    // 起動の後の error を、受ける先が無いままにしない。プロセスを止める処理の失敗でも、error が出る
    child.on("error", () => {})
    this.connection = new JsonRpcConnection(
      // biome-ignore lint/style/noNonNullAssertion: stdio を pipe で起動している
      child.stdout!,
      // biome-ignore lint/style/noNonNullAssertion: stdio を pipe で起動している
      child.stdin!,
      // 出力が壊れた言語サーバーは読み続けられない。止めて、次の呼び出しで起動し直させる
      { onBroken: () => this.kill("SIGKILL"), bodyTimeoutMs: timings.requestMs }
    )
    this.connection.onRequest((method, params) => this.answer(method, params))
    this.connection.onNotification((method, params) =>
      this.receive(method, params)
    )
    // 終了は exit で判定する。close は、言語サーバーの子プロセスがパイプを握っていると来ない
    this.exited = new Promise<void>((resolve) => {
      child.once("exit", () => {
        this.exitedFlag = true
        this.connection.close(new ServerExitedError(this.name))
        // 通知を待っている呼び出しを、上限まで待たせない
        for (const done of [...this.publishWaiters]) done()
        // 同じプロセスグループに残った子プロセスを止める
        this.kill("SIGKILL")
        resolve()
      })
    })
  }

  static async start(
    definition: ServerDefinition,
    root: string,
    timings: Timings,
    options: StartOptions
  ): Promise<LanguageServer> {
    const { signal, preferLocalBin } = options
    const { searchPath, env } = launchEnv({
      definitionEnv: definition.env,
      processEnv: process.env,
      root,
      execDir: path.dirname(process.execPath),
      preferLocalBin,
      windows: ON_WINDOWS
    })
    const fail = (failure: StartFailure, detail: string) =>
      new StartError(definition.name, definition.command, failure, detail)
    // ユーザーの設定のコマンドは、承認なしで起動する。ワークスペースの中を指すパスは、
    // セッションのリポジトリとその worktree でだけ起動する。ほかのリポジトリは、同じパスにファイルを置ける
    if (!preferLocalBin && pointsIntoWorkspace(definition.command))
      throw fail(
        "untrusted-path",
        "コマンドが、ワークスペースの中を指し得るパスである。セッションのリポジトリとその worktree でだけ起動する。ほかのワークスペースでも使うには、名前か絶対パスで書く"
      )
    // Windows は、名前だけのコマンドを、カレントディレクトリ(ワークスペースのルート)からも探す。
    // OS に探させず、探す場所から自分で探して、絶対パスで起動する。.cmd は、指すスクリプトを node で起動する
    let file = definition.command
    let args = definition.args
    if (ON_WINDOWS) {
      const plan = planWindowsLaunch(definition.command, searchPath, root)
      if ("failure" in plan) throw fail(plan.failure, plan.detail)
      file = plan.file
      args = [...plan.args, ...definition.args]
    }
    // 言語サーバーに渡す設定。定義は、変えない。定義は、言語サーバーを見分ける鍵に使う。
    // Windows では、pyright が、ワークスペースのルートの python.exe を起動しないように、Python の絶対パスを足す
    const settings = ON_WINDOWS
      ? pyrightSettings(
          definition.command,
          definition.settings,
          searchPath,
          undefined,
          definition.args
        )
      : definition.settings
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, {
        cwd: root,
        // 停止のシグナルを、言語サーバーが起動した子プロセスにも届ける。
        // Windows には、プロセスグループへのシグナルが無い。別のコンソールも開かせない
        detached: !ON_WINDOWS,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env
      })
    } catch (err) {
      // NUL を含む引数や環境変数では、spawn が同期で例外を投げる
      throw fail("exited", err instanceof Error ? err.message : String(err))
    }
    const stderr = new StderrTail()
    child.stderr?.setEncoding("utf8")
    child.stderr?.on("data", (chunk: string) => stderr.push(chunk))
    // close は、標準エラー出力を読み切った後に来る。exit は読み切る前に来ることがある
    const closed = new Promise<void>((resolve) =>
      child.once("close", () => resolve())
    )
    const spawnError = new Promise<NodeJS.ErrnoException>((resolve) =>
      child.once("error", resolve)
    )

    const spawned = await Promise.race([
      new Promise<"ok">((resolve) => child.once("spawn", () => resolve("ok"))),
      spawnError
    ])
    if (spawned !== "ok") {
      throw fail(
        spawned.code === "ENOENT" ? "not-found" : "exited",
        definition.command
      )
    }

    const server = new LanguageServer(
      definition,
      root,
      timings,
      child,
      stderr,
      closed
    )
    server.settings = settings
    const abort = () => server.kill("SIGKILL")
    if (signal?.aborted) abort()
    signal?.addEventListener("abort", abort, { once: true })
    const rootUri = pathToFileURL(root).href
    const startupMs = definition.startupTimeout ?? timings.startupMs
    const params: Record<string, unknown> = {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: path.basename(root) }],
      capabilities: CLIENT_CAPABILITIES
    }
    if (definition.initializationOptions !== undefined) {
      params.initializationOptions = definition.initializationOptions
    }
    try {
      const result = await server.connection.request<{
        capabilities?: ServerCapabilities
        serverInfo?: { name?: unknown }
      }>("initialize", params, startupMs)
      server.capabilitiesValue = result?.capabilities ?? {}
      const infoName = result?.serverInfo?.name
      server.infoName = typeof infoName === "string" ? infoName : undefined
    } catch (err) {
      if (!(err instanceof ServerExitedError)) server.kill("SIGKILL")
      // 標準エラー出力を読み切るのを待つ。パイプを握る子プロセスが残っても、上限で打ち切る
      await server.drainStderr()
      if (err instanceof ServerExitedError) throw fail("exited", stderr.text())
      if (err instanceof JsonRpcError) {
        throw fail("initialize-error", `${err.message}\n${stderr.text()}`)
      }
      throw fail("timeout", stderr.text())
    } finally {
      signal?.removeEventListener("abort", abort)
    }
    server.connection.notify("initialized", {})
    if (settings !== undefined) {
      server.connection.notify("workspace/didChangeConfiguration", {
        settings
      })
    }
    return server
  }

  get pid(): number {
    return this.child.pid ?? -1
  }

  get capabilities(): ServerCapabilities {
    return this.capabilitiesValue
  }

  /** プロセスが終了していれば true */
  get hasExited(): boolean {
    return this.exitedFlag
  }

  /** client/registerCapability で登録され、解除されていない登録が1件でもあれば true */
  hasRegistration(method: string): boolean {
    for (const registered of this.registrations.values())
      if (registered === method) return true
    return false
  }

  /** file を開いていれば、その今の状態。開いていなければ undefined */
  documentState(file: string): DocumentState | undefined {
    const doc = this.documents.get(file)
    if (!doc) return undefined
    return {
      version: this.versions.get(file) ?? 0,
      sentAfterSeq: doc.sentAfterSeq,
      reopened: doc.reopened
    }
  }

  /** file の、最後に受け取った診断の通知。無ければ undefined */
  published(file: string): Published | undefined {
    return this.publishedByFile.get(file)
  }

  /** version 付きの診断の通知を一度でも受け取っていれば true */
  get sawVersionedPublish(): boolean {
    return this.sawVersioned
  }

  /** 次の publishDiagnostics を受け取るか、ms が過ぎるまで待つ */
  waitForPublish(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.publishWaiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.publishWaiters.add(done)
    })
  }

  /** $/progress の開始が終了より多ければ true */
  isBusy(): boolean {
    return this.progressDepth > 0
  }

  /** 設計書の同期の手順2〜5 */
  async sync(
    file: string,
    languageId: string,
    text: string
  ): Promise<SyncResult> {
    this.assertAlive()
    let sentAny = false
    /** この同期で送り直した、対象のほかの文書 */
    const resent: OpenDocument[] = []
    // 手順2: 開いている文書をディスクと照合する。対象の文書は引数の text を使う
    for (const [openFile, doc] of [...this.documents]) {
      if (openFile === file) continue
      let current: string | undefined
      try {
        // FIFO やリンクに替わった文書は、読まずに消えたものとして扱う
        current = await readRegularFile(openFile)
      } catch {
        current = undefined
      }
      if (current === undefined) {
        this.close(openFile)
        sentAny = true
        this.epoch++
      } else if (current !== doc.text) {
        this.change(openFile, doc, current)
        sentAny = true
        this.epoch++
        resent.push(doc)
      }
    }
    // 送り直した文書は、今のディスクの内容で解析し直される。後に送り直した文書の分も含めて、古くない
    for (const doc of resent) doc.sentEpoch = this.epoch
    this.assertAlive()
    // 手順3と4: 対象の文書を開くか、変わっていれば変更を送る
    const existing = this.documents.get(file)
    let opened = false
    let sentTarget = false
    if (!existing) {
      const uri = pathToFileURL(file).href
      const version = this.nextVersion(file)
      this.documents.set(file, {
        uri,
        languageId,
        text,
        usedAt: ++this.useCounter,
        sentAfterSeq: this.publishSeq,
        reopened: this.wasJustClosed(file),
        sentEpoch: this.epoch
      })
      this.openByUri.set(uri, file)
      this.connection.notify("textDocument/didOpen", {
        textDocument: { uri, languageId, version, text }
      })
      this.saved(uri, text)
      opened = true
      sentAny = true
      sentTarget = true
    } else {
      existing.usedAt = ++this.useCounter
      if (existing.text !== text) {
        this.change(file, existing, text)
        sentAny = true
        sentTarget = true
        // 対象の文書の変更は、それを使うほかの文書の診断を古くする。対象の文書は、今の内容を送ったので、古くない
        this.epoch++
        const sent = this.documents.get(file)
        if (sent) sent.sentEpoch = this.epoch
      }
    }
    // 手順5: 上限を超えたら、最も長く使っていない文書から閉じる
    while (this.documents.size > MAX_OPEN_DOCUMENTS) {
      let oldest: string | undefined
      let oldestUsedAt = Number.POSITIVE_INFINITY
      for (const [openFile, doc] of this.documents) {
        if (doc.usedAt < oldestUsedAt) {
          oldest = openFile
          oldestUsedAt = doc.usedAt
        }
      }
      if (oldest === undefined) break
      this.close(oldest)
    }
    const uri = pathToFileURL(file).href
    return {
      uri,
      version: this.versions.get(file) ?? 0,
      opened,
      sentAny,
      sentTarget
    }
  }

  /** requestMs で打ち切る。ContentModified と ServerCancelled は retryDelayMs おいて3回まで送り直す */
  async request<T>(method: string, params: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      this.assertAlive()
      try {
        return await this.connection.request<T>(
          method,
          params,
          this.timings.requestMs
        )
      } catch (err) {
        const retryable =
          err instanceof JsonRpcError &&
          (err.code === CONTENT_MODIFIED || err.code === SERVER_CANCELLED)
        if (!retryable || attempt >= MAX_RETRIES) throw err
        await delay(this.timings.retryDelayMs)
      }
    }
  }

  notify(method: string, params: unknown): void {
    this.connection.notify(method, params)
  }

  /** 戻り値を呼ぶと登録を外す */
  onNotification(
    method: string,
    handler: (params: unknown) => void
  ): () => void {
    let handlers = this.notificationHandlers.get(method)
    if (!handlers) {
      handlers = new Set()
      this.notificationHandlers.set(method, handlers)
    }
    handlers.add(handler)
    return () => {
      handlers.delete(handler)
    }
  }

  /** ワークスペースのファイルが変わった。開いている文書が受け取り済みの診断は、古いかもしれない */
  noteChanged(): void {
    this.epoch++
  }

  /**
   * file の内容を送った後に、ほかのファイルが変わっていれば true。
   * 通知待ちの言語サーバーは、文書を受け取ったときだけ解析するものがある。受け取り済みの診断は、ほかのファイルの変更を反映しない
   */
  isStale(file: string): boolean {
    const doc = this.documents.get(file)
    return doc !== undefined && doc.sentEpoch < this.epoch
  }

  /** 対象の文書に didClose を送り、次の sync で開き直させる。version は増やし続ける */
  closeDocument(file: string): void {
    if (this.documents.has(file)) this.close(file)
  }

  /**
   * shutdown、exit、SIGTERM、SIGKILL の順。各段階を stopStepMs で打ち切る。
   * Windows では、shutdown の後に、exit を送らずに、子プロセスごと強制的に終了する。その後、3段階まで終了を待つ
   */
  stop(): Promise<void> {
    this.stopping ??= this.runStop()
    return this.stopping
  }

  private async runStop(): Promise<void> {
    const step = this.timings.stopStepMs
    /** プロセスが終了するか、1段階の上限が過ぎるまで待つ。終了していれば true */
    const waitExit = async (): Promise<boolean> => {
      let timer: NodeJS.Timeout | undefined
      await Promise.race([
        this.exited,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, step)
        })
      ])
      clearTimeout(timer)
      return this.exitedFlag
    }
    if (this.exitedFlag) return
    await this.connection.request("shutdown", null, step).catch(() => {})
    if (this.exitedFlag) return
    if (ON_WINDOWS) {
      // Windows では、exit を送らない。言語サーバーが先に終了すると、残った子プロセスをたどれない。
      // shutdown で後始末を済ませた言語サーバーを、生きている間に、子プロセスごと終了する
      this.kill("SIGKILL")
      if (await waitExit()) return
      // taskkill が失敗で終わっていたときのために、もう1度だけ試す。taskkill が動いていれば、何もしない
      this.kill("SIGKILL")
      if (await waitExit()) return
      // taskkill の起動には、時間がかかる。Linux と macOS と同じく、shutdown の後に3段階まで待つ
      await waitExit()
    } else {
      this.connection.notify("exit", null)
      if (await waitExit()) return
      this.kill("SIGTERM")
      if (await waitExit()) return
      this.kill("SIGKILL")
      await waitExit()
    }
    // 別のセッションへ抜けた子プロセスがパイプを握っていても、こちらの読み口は閉じる
    this.child.stdout?.destroy()
    this.child.stderr?.destroy()
    this.child.stdin?.destroy()
  }

  /** 標準入出力が閉じるのを、停止の1段階の上限まで待つ */
  private async drainStderr(): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      this.closed,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, this.timings.stopStepMs)
      })
    ])
    clearTimeout(timer)
  }

  /**
   * プロセスグループにシグナルを送る。既に居なければ何もしない。
   * Windows では、taskkill で、言語サーバーとその子プロセスを強制的に終了する。SIGTERM と SIGKILL の区別は無い
   */
  private kill(signal: NodeJS.Signals): void {
    if (this.child.pid === undefined) return
    if (this.treeKill) {
      this.treeKill.kill()
      return
    }
    try {
      process.kill(-this.child.pid, signal)
    } catch {
      // 既に終了している
    }
  }

  private assertAlive(): void {
    if (this.exitedFlag) throw new ServerExitedError(this.name)
  }

  private nextVersion(file: string): number {
    const version = (this.versions.get(file) ?? 0) + 1
    this.versions.set(file, version)
    return version
  }

  /** 言語サーバーが、差分の同期(TextDocumentSyncKind.Incremental)を宣言しているか */
  private get incremental(): boolean {
    const sync = this.capabilitiesValue.textDocumentSync
    const kind = typeof sync === "object" && sync !== null ? sync.change : sync
    return kind === 2
  }

  /**
   * 文書を閉じて、新しい内容で開き直す。範囲を計算しないので、行の数え方が言語サーバーと違っても、内容がずれない。
   * 順3の規則では、開き直した文書として扱う
   */
  private reopen(file: string, doc: OpenDocument, text: string): void {
    this.connection.notify("textDocument/didClose", {
      textDocument: { uri: doc.uri }
    })
    this.publishedByFile.delete(file)
    doc.text = text
    doc.sentAfterSeq = this.publishSeq
    doc.reopened = true
    this.connection.notify("textDocument/didOpen", {
      textDocument: {
        uri: doc.uri,
        languageId: doc.languageId,
        version: this.nextVersion(file),
        text
      }
    })
    this.saved(doc.uri, text)
  }

  private change(file: string, doc: OpenDocument, text: string): void {
    // 範囲の終わりは、こちらの行の数え方(CR LF・CR・LF)で計算する。
    // 古い内容が、言語サーバーによっては行の区切りに数える文字を含むと、範囲がずれて、古い行が残る。
    // 実測では、tsserver が U+2028 と U+2029 を行の区切りに数える
    if (this.incremental && hasAmbiguousBreaks(doc.text)) {
      this.reopen(file, doc, text)
      return
    }
    // 差分の同期を宣言した言語サーバーには、古い内容の全体を範囲にして送る。
    // 実測では、vtsls が、2つの文書を開いた状態で全文だけの変更を受けると、終了する
    const lines = doc.text.split(/\r\n|\r|\n/)
    const whole = {
      start: { line: 0, character: 0 },
      end: { line: lines.length - 1, character: lines[lines.length - 1].length }
    }
    const change = this.incremental ? { range: whole, text } : { text }
    doc.text = text
    doc.sentAfterSeq = this.publishSeq
    doc.reopened = false
    this.connection.notify("textDocument/didChange", {
      textDocument: { uri: doc.uri, version: this.nextVersion(file) },
      contentChanges: [change]
    })
    this.saved(doc.uri, text)
  }

  private close(file: string): void {
    const doc = this.documents.get(file)
    if (!doc) return
    this.documents.delete(file)
    this.openByUri.delete(doc.uri)
    // 閉じた文書の通知は持たない。プロジェクト全体の診断を送る言語サーバーで、記録が増え続けない
    this.publishedByFile.delete(file)
    // 記録が増え続けないよう、上限に達したらすべて消す。消えても、version の無い空の通知が「指摘なし」になることは無い
    if (this.closedAt.size >= MAX_RESOLVED_URIS) this.closedAt.clear()
    this.closedAt.set(file, performance.now())
    this.connection.notify("textDocument/didClose", {
      textDocument: { uri: doc.uri }
    })
  }

  /** 言語サーバーが保存の通知を受けると宣言していれば didSave を送る。送る内容はディスクと同じである */
  private saved(uri: string, text: string): void {
    const sync = this.capabilitiesValue.textDocumentSync
    if (typeof sync !== "object" || sync === null || !sync.save) return
    // includeText を宣言した言語サーバーには、本文を付ける決まりである
    const includeText = typeof sync.save === "object" && sync.save.includeText
    this.connection.notify("textDocument/didSave", {
      textDocument: { uri },
      ...(includeText ? { text } : {})
    })
  }

  private answer(method: string, params: unknown): unknown {
    switch (method) {
      case "workspace/configuration": {
        const items =
          (params as { items?: Array<{ section?: string }> } | undefined)
            ?.items ?? []
        return items.map((item) => this.settingsSection(item.section))
      }
      case "client/registerCapability": {
        const list = (
          params as { registrations?: Array<{ id: string; method: string }> }
        ).registrations
        for (const registration of list ?? [])
          this.registrations.set(registration.id, registration.method)
        return null
      }
      case "client/unregisterCapability": {
        // LSP の仕様の綴りは unregisterations である
        const list = (params as { unregisterations?: Array<{ id: string }> })
          .unregisterations
        for (const registration of list ?? [])
          this.registrations.delete(registration.id)
        return null
      }
      case "window/workDoneProgress/create":
      case "workspace/diagnostic/refresh":
        return null
      case "workspace/workspaceFolders":
        return [
          { uri: pathToFileURL(this.root).href, name: path.basename(this.root) }
        ]
      default:
        throw new JsonRpcError(METHOD_NOT_FOUND, `${method} は扱えない`)
    }
  }

  /** settings から、ドットで区切ったセクションの値を引く。無ければ null */
  private settingsSection(section: string | undefined): unknown {
    let value: unknown = this.settings
    if (section === undefined || section === "") return value ?? null
    for (const key of section.split(".")) {
      if (typeof value !== "object" || value === null) return null
      value = (value as Record<string, unknown>)[key]
    }
    return value ?? null
  }

  private receive(method: string, params: unknown): void {
    if (method === "$/progress") {
      const kind = (params as { value?: { kind?: string } } | undefined)?.value
        ?.kind
      if (kind === "begin") this.progressDepth++
      else if (kind === "end")
        this.progressDepth = Math.max(0, this.progressDepth - 1)
    }
    // 他のハンドラより先に記録する。ハンドラが published を読める
    if (method === "textDocument/publishDiagnostics") this.recordPublish(params)
    for (const handler of this.notificationHandlers.get(method) ?? [])
      handler(params)
  }

  /** file を、待ち1回の上限より短い時間の前に閉じていれば true。記録は消す */
  private wasJustClosed(file: string): boolean {
    const at = this.closedAt.get(file)
    this.closedAt.delete(file)
    return at !== undefined && performance.now() - at < this.timings.pushWaitMs
  }

  /** 通知の uri から、開いている文書のパスを引く。開いていなければ undefined */
  private openFileOf(uri: string): string | undefined {
    const direct = this.openByUri.get(uri)
    if (direct !== undefined) return direct
    let file = this.resolvedUris.get(uri)
    if (file === undefined) {
      try {
        // 通知の uri は、リンクを通るパスのことがある。文書と照合できるよう、実体のパスに直す
        const local = localFileOf(uri, this.root)
        // JS の実装の realpathSync は、Windows と macOS で、大文字と小文字の表記を直さない
        file = local === undefined ? "" : realpathSync.native(local)
      } catch {
        // 消えたファイル
        file = ""
      }
      // 言語サーバーが多数の uri を送っても、増え続けないようにする
      if (this.resolvedUris.size >= MAX_RESOLVED_URIS) this.resolvedUris.clear()
      this.resolvedUris.set(uri, file)
    }
    return this.documents.has(file) ? file : undefined
  }

  private recordPublish(params: unknown): void {
    const p = params as
      | { uri?: unknown; version?: unknown; diagnostics?: unknown }
      | undefined
    if (typeof p?.uri !== "string") return
    const version = typeof p.version === "number" ? p.version : undefined
    // どの文書の通知でも、version を付ける言語サーバーだと分かる
    if (version !== undefined) this.sawVersioned = true
    const file = this.openFileOf(p.uri)
    // 開いていない文書の通知は記録しない
    if (file === undefined) return
    // version 付きの通知を送る言語サーバーでは、version の無い通知を捨てる。文書を閉じたときの空の通知がこれに当たる
    if (version === undefined && this.sawVersioned) return
    // 診断が配列でない通知は、空の診断として扱わない。「指摘なし」と取り違えない
    if (!Array.isArray(p.diagnostics)) return
    this.publishedByFile.set(file, {
      file,
      version,
      diagnostics: p.diagnostics,
      seq: ++this.publishSeq
    })
    for (const done of [...this.publishWaiters]) done()
  }
}
