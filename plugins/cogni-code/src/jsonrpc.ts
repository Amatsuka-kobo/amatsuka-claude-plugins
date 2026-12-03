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

/** Content-Length で区切る JSON-RPC 2.0 の接続 */
export class JsonRpcConnection {
  private buffer: Buffer = Buffer.alloc(0)
  private nextId = 1
  private readonly pending = new Map<Id, Pending>()
  private closedWith: Error | undefined
  private requestHandler:
    | ((method: string, params: unknown) => unknown)
    | undefined
  private notificationHandler:
    | ((method: string, params: unknown) => void)
    | undefined

  constructor(
    input: NodeJS.ReadableStream,
    private readonly output: NodeJS.WritableStream
  ) {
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
    this.buffer = Buffer.concat([this.buffer, chunk])
    for (;;) {
      const headerEnd = this.buffer.indexOf(HEADER_END)
      if (headerEnd < 0) return
      const header = this.buffer.subarray(0, headerEnd).toString("ascii")
      const length = Number(/Content-Length: *(\d+)/i.exec(header)?.[1])
      const bodyStart = headerEnd + HEADER_END.length
      if (Number.isNaN(length)) {
        // 長さの無いヘッダは読めない。そこまでを捨てて続きを読む
        this.buffer = this.buffer.subarray(bodyStart)
        continue
      }
      if (this.buffer.length < bodyStart + length) return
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
      this.dispatch(message)
    }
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
