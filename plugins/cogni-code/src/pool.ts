import type { ApprovalOutcome } from "./approval.js"
import {
  canonicalDefinition,
  needsApproval,
  type ServerDefinition,
  shortJson,
  type UnreadableConfig,
  unreadableNote
} from "./config.js"
import {
  LanguageServer,
  ServerExitedError,
  StartError
} from "./language-server.js"
import type { Timings } from "./timings.js"

/** 承認されなかったために飛ばした候補 */
export type SkippedCandidate = {
  definition: ServerDefinition
  outcome: "declined" | "cancelled" | "timed-out"
}

export type RunOptions = {
  /**
   * ワークスペースの node_modules/.bin を PATH の先頭に加えるか。ワークスペースの中を指すパスのコマンドを起動するか。
   * セッションのリポジトリとその worktree でだけ true にする
   */
  preferLocalBin: boolean
  /** 候補を起動してよいかを返す。Approvals.check を渡す。同時の呼び出しを1回の問いにまとめるのは、渡す関数の責任である */
  approve: (definition: ServerDefinition) => Promise<ApprovalOutcome>
  /** 候補を起動する直前に、その候補の定義を渡して呼ぶ。承認の後、プロセスを作る前である */
  beforeStart?: (definition: ServerDefinition) => Promise<void>
  /** 使う言語サーバーが決まった時点で呼ぶ。同じプロセスへの他の呼び出しを待つより前である */
  onAcquired?: (server: LanguageServer, skipped: SkippedCandidate[]) => void
}

const SKIP_GUIDE = {
  cancelled:
    "承認の答えを得られなかった。対話のできるセッションで、メインエージェントが呼ぶとダイアログが出る",
  declined: "利用者が承認を断った。MCP サーバーを再起動すると、もう一度尋ねる",
  "timed-out":
    "このセッションの承認のダイアログに、上限まで答えが無かった。以後は、どの定義も尋ねない。ダイアログが画面に残っていても、そこで承認しても届かない。MCP サーバーを再起動すると、もう一度尋ねる"
} as const

/** 飛ばした候補を、結果やエラーに添える1行の文面にする。リポジトリが決めた値は JSON の形で見せる */
export function skippedNote({ definition, outcome }: SkippedCandidate): string {
  const name = shortJson(definition.name)
  const command = shortJson(definition.command)
  const path = shortJson(definition.sourcePath ?? "", 500)
  return `${name}(コマンド: ${command}、設定ファイル: ${path}): 承認されていないので起動しなかった。${SKIP_GUIDE[outcome]}`
}

/** 候補がすべて、起動の失敗か承認されないことで使えなかった */
export class AllCandidatesFailedError extends Error {
  constructor(
    readonly failures: StartError[],
    readonly skipped: SkippedCandidate[],
    readonly unreadableConfigs: UnreadableConfig[] = []
  ) {
    super(
      [
        "言語サーバーを使えなかった。候補ごとの理由は次のとおり。",
        ...failures.map(
          (f) => `- ${f.serverName}(${f.command}): ${f.failure}\n${f.detail}`
        ),
        ...skipped.map((s) => `- ${skippedNote(s)}`),
        ...(unreadableConfigs.length === 0
          ? []
          : [unreadableNote(unreadableConfigs)])
      ].join("\n")
    )
    this.name = "AllCandidatesFailedError"
  }
}

/** 停止した Pool に呼び出しが来た */
export class PoolStoppedError extends Error {
  constructor() {
    super("cogni-code は停止の処理中である")
    this.name = "PoolStoppedError"
  }
}

type Entry = {
  /** 起動の結果。同じ組への同時の呼び出しが共有する */
  starting: Promise<LanguageServer>
  /** 起動が済んだら入る */
  server: LanguageServer | undefined
  /** 直列化のための待ち行列の末尾 */
  tail: Promise<void>
  /** 処理中と待機中の呼び出しの数 */
  active: number
  /** 最後の呼び出しが終わった時刻 */
  lastDone: number
  /** この組が稼働している間は試し直さない、起動に失敗した組の鍵 */
  failed: Set<string>
}

/** ワークスペースルートとサーバー定義の組ごとに、言語サーバーのプロセスを保持する */
export class Pool {
  private readonly entries = new Map<string, Entry>()
  private idleTimer: NodeJS.Timeout | undefined
  /** stopAll で中断する。起動中の言語サーバーを止め、候補の切り替えを打ち切る */
  private readonly aborter = new AbortController()

  constructor(private readonly timings: Timings) {}

  /** アイドルを調べるタイマーが動いていれば true。テストで確かめるために公開する */
  get hasIdleTimer(): boolean {
    return this.idleTimer !== undefined
  }

  /**
   * root で candidates のどれかが稼働していればそれを、無ければ先頭から順に起動して最初に起動できたものを使い、fn を実行する。
   * 起動する候補は、その直前に options.approve で確かめ、承認されなければ飛ばす。fn の第2引数に、この呼び出しで飛ばした候補を渡す。
   * 同じプロセスへの fn は1件ずつ実行する。プロセスが違えば並列に実行する。
   */
  async run<T>(
    root: string,
    candidates: ServerDefinition[],
    fn: (server: LanguageServer, skipped: SkippedCandidate[]) => Promise<T>,
    /** 渡し忘れを型で止めるため、既定を持たない */
    options: RunOptions
  ): Promise<T> {
    if (this.aborter.signal.aborted) throw new PoolStoppedError()
    const { entry, server, skipped } = await this.acquire(
      root,
      candidates,
      options
    )
    options.onAcquired?.(server, skipped)
    entry.active++
    const previous = entry.tail
    let release: () => void = () => {}
    entry.tail = new Promise<void>((resolve) => {
      release = resolve
    })
    try {
      await previous
      // 待っている間に終了したプロセスには、fn を呼ばない
      if (server.hasExited) throw new ServerExitedError(server.name)
      // fn がリクエストを待っていなくても、プロセスの終了で失敗させる
      const result = fn(server, skipped)
      result.catch(() => {})
      return await Promise.race([
        result,
        server.exited.then(() => {
          throw new ServerExitedError(server.name)
        })
      ])
    } finally {
      entry.active--
      entry.lastDone = performance.now()
      release()
    }
  }

  async stopAll(): Promise<void> {
    this.stopIdleTimer()
    this.aborter.abort()
    const entries = [...this.entries.values()]
    this.entries.clear()
    await Promise.all(
      entries.map(async (entry) => {
        const server = await entry.starting.catch(() => undefined)
        await server?.stop()
      })
    )
  }

  /** 名前が同じでも内容の違う定義は、別のプロセスにする */
  private key(root: string, definition: ServerDefinition): string {
    return `${root}\0${canonicalDefinition(definition)}`
  }

  private async acquire(
    root: string,
    candidates: ServerDefinition[],
    options: RunOptions,
    /** この呼び出しで得た、承認されなかった答え。同じ内容の定義を2度尋ねない */
    refused = new Map<string, SkippedCandidate["outcome"]>(),
    /** この呼び出しで起動に失敗した組の鍵と、その理由。選び直しに引き継ぐ */
    failedKeys: string[] = [],
    failures: StartError[] = []
  ): Promise<{
    entry: Entry
    server: LanguageServer
    skipped: SkippedCandidate[]
  }> {
    const keys = candidates.map((candidate) => this.key(root, candidate))
    // 稼働中の候補があれば、先頭でなくてもそれを使う。
    // その前に、それより優先の高い候補のうち、承認が要るものだけを確かめる。取り消しの後に尋ね直すためである
    const runningIndex = keys.findIndex((key) => {
      const entry = this.entries.get(key)
      return entry?.server !== undefined && !entry.server.hasExited
    })
    const running =
      runningIndex < 0 ? undefined : this.entries.get(keys[runningIndex])
    const end = running ? runningIndex : candidates.length
    const skipped: SkippedCandidate[] = []
    // 承認を待つ間、予備の候補をアイドルで停止させない
    if (running) running.active++
    try {
      for (let i = 0; i < end; i++) {
        const candidate = candidates[i]
        const key = keys[i]
        // 予備が稼働している間は、承認の要らない定義と起動に失敗した定義を試し直さない
        if (running && (!needsApproval(candidate) || running.failed.has(key)))
          continue
        // 同じ内容の定義が、この呼び出しで起動に失敗している
        if (failedKeys.includes(key)) continue
        // 停止した後は、次の候補を起動しない
        if (this.aborter.signal.aborted) throw new PoolStoppedError()
        // 承認の答えを使い回すのは、承認が要る定義だけ。同じ内容でも、ユーザーの設定と内蔵の定義は起動する
        const answered = needsApproval(candidate) ? refused.get(key) : undefined
        if (answered) {
          skipped.push({ definition: candidate, outcome: answered })
          continue
        }
        let entry = this.liveEntry(key)
        if (!entry) {
          // 起動中でも稼働中でもない候補だけ、起動の前に承認を確かめる
          const outcome = await options.approve(candidate)
          // 承認は長く待つ。その間の停止と、他の呼び出しによる起動を確かめ直す
          if (this.aborter.signal.aborted) throw new PoolStoppedError()
          if (outcome !== "approved") {
            refused.set(key, outcome)
            skipped.push({ definition: candidate, outcome })
            continue
          }
          if (options.beforeStart && !this.liveEntry(key)) {
            await options.beforeStart(candidate)
            if (this.aborter.signal.aborted) throw new PoolStoppedError()
          }
          // 待っている間に、他の呼び出しが同じ候補を起動していれば、それを使う
          entry =
            this.liveEntry(key) ??
            this.startEntry(key, candidate, root, options.preferLocalBin)
        }
        try {
          const server = await entry.starting
          for (const failedKey of [...failedKeys, ...(running?.failed ?? [])])
            entry.failed.add(failedKey)
          return { entry, server, skipped }
        } catch (err) {
          if (!(err instanceof StartError)) throw err
          failures.push(err)
          failedKeys.push(key)
          running?.failed.add(key)
        }
      }
    } finally {
      if (running) {
        running.active--
        running.lastDone = performance.now()
      }
    }
    if (running) {
      if (
        running.server &&
        !running.server.hasExited &&
        this.entries.get(keys[runningIndex]) === running
      )
        return { entry: running, server: running.server, skipped }
      // 承認を待つ間に、予備の候補が終了した。先頭から選び直す
      return this.acquire(
        root,
        candidates,
        options,
        refused,
        failedKeys,
        failures
      )
    }
    // 停止による中断で失敗した候補を、候補の全滅として報告しない
    if (this.aborter.signal.aborted) throw new PoolStoppedError()
    throw new AllCandidatesFailedError(failures, skipped)
  }

  /** 起動中か稼働中の組を返す。終了したプロセスの組は消す */
  private liveEntry(key: string): Entry | undefined {
    const entry = this.entries.get(key)
    if (!entry?.server?.hasExited) return entry
    this.entries.delete(key)
    return undefined
  }

  private startEntry(
    key: string,
    definition: ServerDefinition,
    root: string,
    preferLocalBin: boolean
  ): Entry {
    const entry: Entry = {
      starting: LanguageServer.start(definition, root, this.timings, {
        signal: this.aborter.signal,
        preferLocalBin
      }),
      server: undefined,
      tail: Promise.resolve(),
      active: 0,
      lastDone: performance.now(),
      failed: new Set()
    }
    this.entries.set(key, entry)
    const forget = () => {
      if (this.entries.get(key) === entry) this.entries.delete(key)
      if (this.entries.size === 0) this.stopIdleTimer()
    }
    entry.starting.then((server) => {
      entry.server = server
      entry.lastDone = performance.now()
      void server.exited.then(forget)
    }, forget)
    this.startIdleTimer()
    return entry
  }

  private startIdleTimer(): void {
    if (this.idleTimer) return
    this.idleTimer = setInterval(
      () => this.stopIdle(),
      this.timings.idleCheckMs
    )
    this.idleTimer.unref()
  }

  private stopIdleTimer(): void {
    clearInterval(this.idleTimer)
    this.idleTimer = undefined
  }

  /** 呼び出しが idleMs の間無かったプロセスを停止する。処理中か待機中の呼び出しがあれば停止しない */
  private stopIdle(): void {
    const now = performance.now()
    for (const [key, entry] of this.entries) {
      if (!entry.server || entry.active > 0) continue
      if (now - entry.lastDone < this.timings.idleMs) continue
      this.entries.delete(key)
      void entry.server.stop()
    }
    if (this.entries.size === 0) this.stopIdleTimer()
  }
}
