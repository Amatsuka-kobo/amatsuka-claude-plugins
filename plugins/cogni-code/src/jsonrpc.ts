/** 相手が返した JSON-RPC のエラー。相手へ返すエラーを指定するときにも投げる */
export class JsonRpcError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message)
    this.name = "JsonRpcError"
  }
}

/** リクエストが上限時間までに応答を得られなかった */
export class JsonRpcTimeoutError extends Error {
  constructor(method: string, timeoutMs: number) {
    super(`${method} が ${timeoutMs}ms 以内に応答しなかった`)
    this.name = "JsonRpcTimeoutError"
  }
}

export const METHOD_NOT_FOUND = -32601
const INTERNAL_ERROR = -32603
const HEADER_END = Buffer.from("\r\n\r\n")
/** これを超える長さの宣言は、壊れた出力として扱う */
const MAX_MESSAGE_BYTES = 256 * 1024 * 1024

type Id = number | string
type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}
type Incoming = {
  id?: Id | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string }
}

/** ヘッダの終わりが来ないまま溜めてよい長さ */
const MAX_HEADER_BYTES = 64 * 1024
const DEFAULT_BODY_TIMEOUT_MS = 60_000

export type JsonRpcOptions = {
  /**
   * 相手の出力が壊れていて読み続けられないときに1度だけ呼ばれる。
   * 呼ばれた時点で接続は閉じてあり、待っていたリクエストは同じ error で失敗している。
   */
  onBroken?: (error: Error) => void
  /** ヘッダを受け取ってから本文が揃うまでの上限。既定は60秒 */
  bodyTimeoutMs?: number
}

/** Content-Length で区切る JSON-RPC 2.0 の接続 */
export class JsonRpcConnection {
  private buffer: Buffer = Buffer.alloc(0)
  /** まだ buffer につないでいない、届いた分 */
  private arrived: Buffer[] = []
  private arrivedBytes = 0
  /** 読みかけのメッセージが揃う長さ。buffer の先頭から数える。0 は、決まっていない */
  private wanted = 0
  private nextId = 1
  private readonly pending = new Map<Id, Pending>()
  private closedWith: Error | undefined
  private requestHandler:
    | ((method: string, params: unknown) => unknown)
    | undefined
  private notificationHandler:
    | ((method: string, params: unknown) => void)
    | undefined

  private readonly onBroken: ((error: Error) => void) | undefined
  private readonly bodyTimeoutMs: number
  /** ヘッダを受け取ってから本文が揃うまでの上限。本文が揃ったら止める */
  private bodyTimer: NodeJS.Timeout | undefined

  constructor(
    input: NodeJS.ReadableStream,
    private readonly output: NodeJS.WritableStream,
    options: JsonRpcOptions = {}
  ) {
    this.onBroken = options.onBroken
    this.bodyTimeoutMs = options.bodyTimeoutMs ?? DEFAULT_BODY_TIMEOUT_MS
    input.on("data", (chunk: Buffer | string) =>
      this.receive(Buffer.from(chunk))
    )
    // 相手が終了した後の書き込みで EPIPE が出る。握りつぶさないとプロセスが落ちる
    input.on("error", () => {})
    output.on("error", () => {})
  }

  /** 応答を待つ。timeoutMs を過ぎたら $/cancelRequest を送り JsonRpcTimeoutError で失敗する。close の後は、close に渡した error ですぐに失敗する */
  request<T>(method: string, params: unknown, timeoutMs: number): Promise<T> {
    if (this.closedWith) return Promise.reject(this.closedWith)
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.send({ method: "$/cancelRequest", params: { id } })
        reject(new JsonRpcTimeoutError(method, timeoutMs))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer
      })
      this.send({ id, method, params })
    })
  }

  /** close の後は何もしない */
  notify(method: string, params: unknown): void {
    this.send({ method, params })
  }

  /** 相手からのリクエスト。handler が JsonRpcError を投げたらそのコードのエラー応答を返す */
  onRequest(handler: (method: string, params: unknown) => unknown): void {
    this.requestHandler = handler
  }

  onNotification(handler: (method: string, params: unknown) => void): void {
    this.notificationHandler = handler
  }

  /** 待っているリクエストをすべて error で失敗させる */
  close(error: Error): void {
    if (this.closedWith) return
    this.closedWith = error
    clearTimeout(this.bodyTimer)
    this.bodyTimer = undefined
    this.buffer = Buffer.alloc(0)
    this.arrived = []
    this.arrivedBytes = 0
    this.wanted = 0
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer)
      reject(error)
    }
    this.pending.clear()
  }

  private send(message: Record<string, unknown>): void {
    if (this.closedWith) return
    const body = Buffer.from(
      JSON.stringify({ jsonrpc: "2.0", ...message }),
      "utf8"
    )
    try {
      this.output.write(
        Buffer.concat([
          Buffer.from(`Content-Length: ${body.length}\r\n\r\n`),
          body
        ])
      )
    } catch {
      // 破棄済みのストリームへの書き込み。相手はもう居ないので捨てる
    }
  }

  private receive(chunk: Buffer): void {
    if (this.closedWith) return
    // 本文が揃うまでは、届いた分を並べておくだけにする。届くたびに全体をつなぎ直すと、大きな応答で、コピーが長さの2乗になる
    this.arrived.push(chunk)
    this.arrivedBytes += chunk.length
    if (this.buffer.length + this.arrivedBytes < this.wanted) return
    this.buffer = Buffer.concat([this.buffer, ...this.arrived])
    this.arrived = []
    this.arrivedBytes = 0
    this.wanted = 0
    for (;;) {
      const headerEnd = this.buffer.indexOf(HEADER_END)
      if (headerEnd < 0) {
        // 言語サーバーでない出力は、ヘッダの終わりが来ないまま溜まり続ける
        if (this.buffer.length > MAX_HEADER_BYTES) {
          this.broken(
            `言語サーバーの出力に、${MAX_HEADER_BYTES} バイトを超えてもヘッダの終わりが無い`
          )
        }
        return
      }
      const header = this.buffer.subarray(0, headerEnd).toString("ascii")
      const length = Number(
        /(?:^|\r\n)Content-Length: *(\d+)/i.exec(header)?.[1]
      )
      const bodyStart = headerEnd + HEADER_END.length
      if (Number.isNaN(length)) {
        // 長さの無いヘッダは読めない。そこまでを捨てて続きを読む
        this.buffer = this.buffer.subarray(bodyStart)
        continue
      }
      if (length > MAX_MESSAGE_BYTES) {
        // 本文が届く見込みの無い長さ。待ち続けると以後の応答をすべて取りこぼす
        this.broken(
          `言語サーバーが ${length} バイトのメッセージを宣言した。出力が壊れている`
        )
        return
      }
      if (this.buffer.length < bodyStart + length) {
        this.wanted = bodyStart + length
        // 上限より小さくても、届かない長さを宣言されると以後の応答をすべて取りこぼす
        this.bodyTimer ??= setTimeout(() => {
          this.broken(
            `言語サーバーが宣言した ${length} バイトの本文が、${this.bodyTimeoutMs}ms のうちに揃わなかった`
          )
        }, this.bodyTimeoutMs)
        return
      }
      clearTimeout(this.bodyTimer)
      this.bodyTimer = undefined
      const body = this.buffer
        .subarray(bodyStart, bodyStart + length)
        .toString("utf8")
      this.buffer = this.buffer.subarray(bodyStart + length)
      let message: Incoming
      try {
        message = JSON.parse(body) as Incoming
      } catch {
        continue
      }
      // 形の違うメッセージと handler の例外で、プロセスを落とさない
      if (typeof message !== "object" || message === null) continue
      try {
        this.dispatch(message)
      } catch {
        // 次のメッセージを読み続ける
      }
    }
  }

  /** 壊れた出力として接続を閉じ、onBroken を呼ぶ */
  private broken(reason: string): void {
    const error = new Error(reason)
    this.close(error)
    this.onBroken?.(error)
  }

  private dispatch(message: Incoming): void {
    if (message.method !== undefined) {
      if (message.id === undefined || message.id === null) {
        this.notificationHandler?.(message.method, message.params)
      } else {
        void this.answer(message.id, message.method, message.params)
      }
      return
    }
    if (message.id === undefined || message.id === null) return
    const waiter = this.pending.get(message.id)
    if (!waiter) return
    this.pending.delete(message.id)
    clearTimeout(waiter.timer)
    if (message.error)
      waiter.reject(new JsonRpcError(message.error.code, message.error.message))
    else waiter.resolve(message.result)
  }

  private async answer(id: Id, method: string, params: unknown): Promise<void> {
    try {
      if (!this.requestHandler)
        throw new JsonRpcError(METHOD_NOT_FOUND, `${method} は扱えない`)
      const result = await this.requestHandler(method, params)
      this.send({ id, result: result ?? null })
    } catch (err) {
      const code = err instanceof JsonRpcError ? err.code : INTERNAL_ERROR
      const message = err instanceof Error ? err.message : String(err)
      this.send({ id, error: { code, message } })
    }
  }
}
