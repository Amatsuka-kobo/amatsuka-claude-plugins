import { describe, expect, test, vi } from "bun:test"
import { PassThrough } from "node:stream"
import {
  JsonRpcConnection,
  JsonRpcError,
  JsonRpcTimeoutError,
  METHOD_NOT_FOUND
} from "../jsonrpc.js"

type Message = Record<string, unknown>

/** 相手役。接続の入力へバイト列を書き、接続の出力からメッセージを読む */
function setup() {
  const toConn = new PassThrough()
  const fromConn = new PassThrough()
  const conn = new JsonRpcConnection(toConn, fromConn)
  const sent: Message[] = []
  const raw: string[] = []
  let buf = Buffer.alloc(0)
  const waiters: Array<() => void> = []
  fromConn.on("data", (chunk: Buffer) => {
    raw.push(chunk.toString("utf8"))
    buf = Buffer.concat([buf, chunk])
    for (;;) {
      const head = buf.indexOf("\r\n\r\n")
      if (head < 0) break
      const len = Number(
        /Content-Length: (\d+)/i.exec(buf.subarray(0, head).toString())?.[1]
      )
      if (buf.length < head + 4 + len) break
      sent.push(
        JSON.parse(
          buf.subarray(head + 4, head + 4 + len).toString("utf8")
        ) as Message
      )
      buf = buf.subarray(head + 4 + len)
    }
    for (const w of waiters.splice(0)) w()
  })
  /** 接続が n 件目を送るまで待つ */
  const waitSent = async (n: number): Promise<void> => {
    while (sent.length < n) await new Promise<void>((r) => waiters.push(r))
  }
  return { conn, toConn, fromConn, sent, raw, waitSent }
}

function frame(message: Message): Buffer {
  const body = Buffer.from(
    JSON.stringify({ jsonrpc: "2.0", ...message }),
    "utf8"
  )
  return Buffer.concat([
    Buffer.from(`Content-Length: ${body.length}\r\n\r\n`),
    body
  ])
}

const tick = (ms = 20) => new Promise<void>((r) => setTimeout(r, ms))

describe("受信", () => {
  test("分割して届いたメッセージを1件として読む", async () => {
    const { conn, toConn } = setup()
    const got: unknown[] = []
    conn.onNotification((method, params) => got.push([method, params]))
    const bytes = frame({ method: "n", params: { a: "日本語" } })
    toConn.write(bytes.subarray(0, 8))
    await tick()
    toConn.write(bytes.subarray(8, bytes.length - 5))
    await tick()
    expect(got).toEqual([])
    toConn.write(bytes.subarray(bytes.length - 5))
    await tick()
    expect(got).toEqual([["n", { a: "日本語" }]])
  })

  test("連結して届いた2件を2件として読む", async () => {
    const { conn, toConn } = setup()
    const got: string[] = []
    conn.onNotification((method) => got.push(method))
    toConn.write(
      Buffer.concat([frame({ method: "a" }), frame({ method: "b" })])
    )
    await tick()
    expect(got).toEqual(["a", "b"])
  })
})

describe("大きな応答", () => {
  test("分割して届く大きな本文を、届くたびに、全体をコピーしない", async () => {
    // 届くたびに全体をつなぎ直すと、40MB の応答で、コピーが14秒かかった。つなぐのは、本文が揃ったときだけにする
    const { conn, toConn } = setup()
    const got: unknown[] = []
    conn.onNotification((method, params) => got.push([method, params]))
    const text = "x".repeat(8 * 1024 * 1024)
    const message = frame({ method: "big", params: { text } })
    const concat = vi.spyOn(Buffer, "concat")
    const CHUNK = 64 * 1024
    for (let at = 0; at < message.length; at += CHUNK)
      toConn.write(message.subarray(at, at + CHUNK))
    toConn.write(frame({ method: "after", params: 1 }))
    while (got.length < 2) await tick(5)
    const calls = concat.mock.calls.length
    concat.mockRestore()
    expect(got[0]).toEqual(["big", { text }])
    expect(got[1]).toEqual(["after", 1])
    // 130個に分かれて届く。つなぐ回数は、分かれた数に比例しない
    expect(calls).toBeLessThan(10)
  })
})

describe("壊れた入力", () => {
  const rawFrame = (body: string) =>
    Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)

  test("本文が null や配列のメッセージを捨てて、次のメッセージを読む", async () => {
    const { conn, toConn } = setup()
    const got: string[] = []
    conn.onNotification((method) => got.push(method))
    toConn.write(rawFrame("null"))
    toConn.write(rawFrame("[1,2]"))
    toConn.write(rawFrame('"text"'))
    toConn.write(frame({ method: "after" }))
    await tick()
    expect(got).toEqual(["after"])
  })

  test("通知の handler が例外を投げても、次のメッセージを読む", async () => {
    const { conn, toConn } = setup()
    const got: string[] = []
    conn.onNotification((method) => {
      if (method === "bad") throw new Error("handler failed")
      got.push(method)
    })
    toConn.write(frame({ method: "bad" }))
    toConn.write(frame({ method: "after" }))
    await tick()
    expect(got).toEqual(["after"])
  })

  test("上限を超える Content-Length を受けたら onBroken を呼び、待っているリクエストを失敗させる", async () => {
    const toConn = new PassThrough()
    const fromConn = new PassThrough()
    fromConn.resume()
    const broken: Error[] = []
    const conn = new JsonRpcConnection(toConn, fromConn, {
      onBroken: (e) => broken.push(e)
    })
    const pending = conn.request("m", null, 60_000).catch((e: unknown) => e)
    toConn.write(Buffer.from("Content-Length: 99999999999\r\n\r\n"))
    const err = await pending
    expect(broken).toHaveLength(1)
    expect(err).toBe(broken[0])
  })
})

describe("壊れた入力の上限", () => {
  const broken = (options: { bodyTimeoutMs?: number } = {}) => {
    const toConn = new PassThrough()
    const fromConn = new PassThrough()
    fromConn.resume()
    const errors: Error[] = []
    const conn = new JsonRpcConnection(toConn, fromConn, {
      onBroken: (e) => errors.push(e),
      ...options
    })
    return { conn, toConn, errors }
  }

  test("宣言した長さの本文が bodyTimeoutMs のうちに揃わなければ onBroken を呼ぶ", async () => {
    const { conn, toConn, errors } = broken({ bodyTimeoutMs: 50 })
    const pending = conn.request("m", null, 60_000).catch((e: unknown) => e)
    toConn.write(Buffer.from("Content-Length: 200000000\r\n\r\n{"))
    const err = await pending
    expect(errors).toHaveLength(1)
    expect(err).toBe(errors[0])
  })

  test("本文が時間内に揃えば onBroken を呼ばない", async () => {
    const { conn, toConn, errors } = broken({ bodyTimeoutMs: 50 })
    const got: string[] = []
    conn.onNotification((method) => got.push(method))
    const bytes = frame({ method: "slow" })
    toConn.write(bytes.subarray(0, bytes.length - 3))
    await tick(20)
    toConn.write(bytes.subarray(bytes.length - 3))
    await tick(80)
    expect(got).toEqual(["slow"])
    expect(errors).toEqual([])
  })

  test("ヘッダの終わりが届かないまま 64KB を超えたら onBroken を呼ぶ", async () => {
    const { toConn, errors } = broken()
    toConn.write(Buffer.from("not a language server\n".repeat(4000)))
    await tick()
    expect(errors).toHaveLength(1)
  })

  test("Content-Length は行頭のヘッダだけを読む", async () => {
    const { conn, toConn, errors } = broken()
    const got: string[] = []
    conn.onNotification((method) => got.push(method))
    const body = JSON.stringify({ jsonrpc: "2.0", method: "ok" })
    toConn.write(
      Buffer.from(
        `X-Content-Length: 3\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
      )
    )
    await tick()
    expect(got).toEqual(["ok"])
    expect(errors).toEqual([])
  })
})

describe("送信", () => {
  test("長さをバイトで数える", async () => {
    const { conn, raw, waitSent } = setup()
    conn.notify("n", { text: "日本語" })
    await waitSent(1)
    const all = raw.join("")
    const body = all.slice(all.indexOf("\r\n\r\n") + 4)
    const declared = Number(/Content-Length: (\d+)/.exec(all)?.[1])
    expect(declared).toBe(Buffer.byteLength(body, "utf8"))
    expect(declared).toBeGreaterThan(body.length)
  })
})

describe("リクエスト", () => {
  test("応答を id で対応付ける", async () => {
    const { conn, toConn, sent, waitSent } = setup()
    const first = conn.request<string>("m1", null, 1000)
    const second = conn.request<string>("m2", null, 1000)
    await waitSent(2)
    toConn.write(frame({ id: sent[1]?.id, result: "second" }))
    toConn.write(frame({ id: sent[0]?.id, result: "first" }))
    expect(await first).toBe("first")
    expect(await second).toBe("second")
  })

  test("エラー応答は JsonRpcError で失敗する", async () => {
    const { conn, toConn, sent, waitSent } = setup()
    const pending = conn.request("m", null, 1000)
    await waitSent(1)
    toConn.write(
      frame({ id: sent[0]?.id, error: { code: -32801, message: "modified" } })
    )
    const err = await pending.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(JsonRpcError)
    expect((err as JsonRpcError).code).toBe(-32801)
  })

  test("上限を過ぎたら $/cancelRequest を送って失敗する", async () => {
    const { conn, sent, waitSent } = setup()
    const err = await conn.request("slow", null, 50).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(JsonRpcTimeoutError)
    await waitSent(2)
    expect(sent[1]?.method).toBe("$/cancelRequest")
    expect(sent[1]?.params).toEqual({ id: sent[0]?.id })
  })
})

describe("相手からのリクエスト", () => {
  test("相手からのリクエストに応答する", async () => {
    const { conn, toConn, sent, waitSent } = setup()
    conn.onRequest((method, params) => ({ method, params, a: 1 }))
    toConn.write(frame({ id: 7, method: "ask", params: [1] }))
    await waitSent(1)
    expect(sent[0]).toEqual({
      jsonrpc: "2.0",
      id: 7,
      result: { method: "ask", params: [1], a: 1 }
    })
  })

  test("handler が JsonRpcError を投げたらエラー応答を返す", async () => {
    const { conn, toConn, sent, waitSent } = setup()
    conn.onRequest(() => {
      throw new JsonRpcError(METHOD_NOT_FOUND, "unknown")
    })
    toConn.write(frame({ id: "x", method: "ask" }))
    await waitSent(1)
    expect(sent[0]?.id).toBe("x")
    expect(sent[0]?.error).toMatchObject({ code: -32601 })
  })
})

describe("close", () => {
  test("close で待っているリクエストがすべて、渡した error で失敗する", async () => {
    const { conn, waitSent } = setup()
    const a = conn.request("a", null, 60_000).catch((e: unknown) => e)
    const b = conn.request("b", null, 60_000).catch((e: unknown) => e)
    await waitSent(2)
    const reason = new Error("gone")
    conn.close(reason)
    expect(await a).toBe(reason)
    expect(await b).toBe(reason)
  })

  test("close の後の request は、渡した error ですぐに失敗する", async () => {
    const { conn } = setup()
    const reason = new Error("gone")
    conn.close(reason)
    const started = performance.now()
    const err = await conn.request("m", null, 60_000).catch((e: unknown) => e)
    expect(err).toBe(reason)
    // リクエストの上限(60秒)を待たずに失敗する。テストの上限(20秒)より短い時間で見分ける
    expect(performance.now() - started).toBeLessThan(10_000)
  })

  test("close の後の notify は例外にならない", () => {
    const { conn, sent } = setup()
    conn.close(new Error("gone"))
    expect(() => conn.notify("n", null)).not.toThrow()
    expect(sent).toEqual([])
  })

  test("出力のストリームが error を出しても、プロセスが落ちない", async () => {
    const { conn, fromConn } = setup()
    fromConn.destroy(new Error("EPIPE"))
    await tick()
    expect(() => conn.notify("n", null)).not.toThrow()
    await tick()
  })
})
