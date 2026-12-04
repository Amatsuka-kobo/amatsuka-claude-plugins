import type { ServerDefinition } from "./config.js"
import {
  LanguageServer,
  ServerExitedError,
  StartError
} from "./language-server.js"
import type { Timings } from "./timings.js"

/** 同じ拡張子の候補が、すべて起動に失敗した */
export class AllCandidatesFailedError extends Error {
  constructor(readonly failures: StartError[]) {
    super(
      [
        "言語サーバーを起動できなかった。候補ごとの理由は次のとおり。",
        ...failures.map(
          (f) => `- ${f.serverName}(${f.command}): ${f.failure}\n${f.detail}`
        )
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
}

/** ワークスペースルートとサーバー名の組ごとに、言語サーバーのプロセスを保持する */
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
   * 同じプロセスへの fn は1件ずつ実行する。プロセスが違えば並列に実行する。
   */
  async run<T>(
    root: string,
    candidates: ServerDefinition[],
    fn: (server: LanguageServer) => Promise<T>,
    /** ワークスペースの node_modules/.bin を PATH の先頭に加えるか。渡し忘れを型で止めるため、既定を持たない */
    preferLocalBin: boolean
  ): Promise<T> {
    if (this.aborter.signal.aborted) throw new PoolStoppedError()
    const { entry, server } = await this.acquire(
      root,
      candidates,
      preferLocalBin
    )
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
      const result = fn(server)
      result.catch(() => {})
      return await Promise.race([
        result,
        server.exited.then(() => {
          throw new ServerExitedError(server.name)
        })
      ])
    } finally {
      entry.active--
      entry.lastDone = Date.now()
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

  private key(root: string, name: string): string {
    return `${root}\0${name}`
  }

  private async acquire(
    root: string,
    candidates: ServerDefinition[],
    preferLocalBin: boolean
  ): Promise<{ entry: Entry; server: LanguageServer }> {
    // 稼働中の候補があれば、先頭でなくてもそれを使う
    for (const candidate of candidates) {
      const entry = this.entries.get(this.key(root, candidate.name))
      if (entry?.server && !entry.server.hasExited)
        return { entry, server: entry.server }
    }
    const failures: StartError[] = []
    for (const candidate of candidates) {
      // 停止した後は、次の候補を起動しない
      if (this.aborter.signal.aborted) throw new PoolStoppedError()
      const key = this.key(root, candidate.name)
      let entry = this.entries.get(key)
      if (entry?.server?.hasExited) {
        this.entries.delete(key)
        entry = undefined
      }
      entry ??= this.startEntry(key, candidate, root, preferLocalBin)
      try {
        return { entry, server: await entry.starting }
      } catch (err) {
        if (!(err instanceof StartError)) throw err
        failures.push(err)
      }
    }
    // 停止による中断で失敗した候補を、候補の全滅として報告しない
    if (this.aborter.signal.aborted) throw new PoolStoppedError()
    throw new AllCandidatesFailedError(failures)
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
      lastDone: Date.now()
    }
    this.entries.set(key, entry)
    const forget = () => {
      if (this.entries.get(key) === entry) this.entries.delete(key)
      if (this.entries.size === 0) this.stopIdleTimer()
    }
    entry.starting.then((server) => {
      entry.server = server
      entry.lastDone = Date.now()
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
    const now = Date.now()
    for (const [key, entry] of this.entries) {
      if (!entry.server || entry.active > 0) continue
      if (now - entry.lastDone < this.timings.idleMs) continue
      this.entries.delete(key)
      void entry.server.stop()
    }
    if (this.entries.size === 0) this.stopIdleTimer()
  }
}
