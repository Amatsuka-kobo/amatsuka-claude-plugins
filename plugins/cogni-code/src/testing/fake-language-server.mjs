// テスト用の偽の言語サーバー。標準入出力で JSON-RPC を話す。依存を持たない。
// 引数とログの形式は harness-docs/plans/2026-12-04-cogni-code-foundation-plan.md の
// 「偽の言語サーバーの契約」が定める。
import { appendFileSync, writeSync } from "node:fs"

/** 同じ名前の引数の値をすべて返す */
const values = (name) =>
  process.argv
    .slice(2)
    .filter((a) => a.startsWith(`--${name}=`))
    .map((a) => a.slice(name.length + 3))
const has = (name) => process.argv.includes(`--${name}`)

const logPath = values("log")[0]
const fail = values("fail")[0]
const hang = new Set(values("hang"))
const exitOn = new Set(values("exit-on"))
const sendRequests = values("send-request")
const registers = values("register")
let flaky = Number(values("flaky")[0] ?? 0)
const stderrLines = Number(values("stderr-lines")[0] ?? 0)

const log = (entry) => {
  if (logPath) appendFileSync(logPath, `${JSON.stringify(entry)}\n`)
}

if (has("ignore-sigterm")) process.on("SIGTERM", () => {})
// 書いた直後に終了しても末尾が欠けないよう、同期的に書く
for (let i = 1; i <= stderrLines; i++) writeSync(2, `line ${i}\n`)
// 改行の無い長い出力
const stderrBytes = Number(values("stderr-bytes")[0] ?? 0)
for (let rest = stderrBytes; rest > 0; rest -= 65536) writeSync(2, "x".repeat(Math.min(rest, 65536)))
log({ boot: { pid: process.pid, cwd: process.cwd(), env: process.env } })

const send = (message) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8")
  process.stdout.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]))
}

let nextId = 1
/** 送ったリクエストの id から method を引く */
const outgoing = new Map()
const request = (method, params) => {
  const id = `s${nextId++}`
  outgoing.set(id, method)
  send({ id, method, params })
}

const afterInitialized = () => {
  // 本文の届かない、巨大な長さのヘッダだけを送る
  if (has("bogus-length")) process.stdout.write("Content-Length: 99999999999\r\n\r\n")
  for (const method of sendRequests) request(method, { items: [{ section: "a" }] })
  registers.forEach((method, index) => {
    request("client/registerCapability", {
      registrations: [{ id: `reg-${index}`, method, registerOptions: {} }]
    })
  })
}

const onNotification = (method, params) => {
  if (method === "exit" && !has("ignore-exit")) process.exit(0)
  if (method === "initialized") afterInitialized()
  if (method === "$/test/exit") process.exit(1)
  if (method === "$/test/progress") {
    send({ method: "$/progress", params: { token: "t", value: { kind: params.kind } } })
  }
  if (method === "$/test/unregister") {
    request("client/unregisterCapability", {
      unregisterations: [{ id: `reg-${params.index}`, method: registers[params.index] }]
    })
  }
}

const onRequest = (id, method, params) => {
  if (exitOn.has(method)) process.exit(1)
  if (method === "initialize") {
    if (fail === "exit") process.exit(1)
    if (fail === "hang") return
    if (fail === "init-error-exit") {
      // エラーを返した直後に終了する。応答を書き切ってから終了コード1で終わる
      const body = JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: "boom" } })
      writeSync(1, `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
      process.exit(1)
    }
    if (fail === "init-error") {
      send({ id, error: { code: -32603, message: "boom" } })
      return
    }
    const sync = { openClose: true, change: 1 }
    if (has("save")) sync.save = true
    if (has("save-include-text")) sync.save = { includeText: true }
    send({ id, result: { capabilities: { textDocumentSync: sync } } })
    return
  }
  if (hang.has(method)) return
  if (method === "shutdown") {
    send({ id, result: null })
    return
  }
  if (method === "test/echo") {
    if (flaky > 0) {
      flaky--
      send({ id, error: { code: -32801, message: "content modified" } })
      return
    }
    send({ id, result: params ?? null })
    return
  }
  send({ id, error: { code: -32601, message: `unknown method: ${method}` } })
}

const dispatch = (message) => {
  if (message.method !== undefined) {
    log({ in: { method: message.method, params: message.params } })
    if (message.id === undefined || message.id === null) onNotification(message.method, message.params)
    else onRequest(message.id, message.method, message.params)
    return
  }
  const method = outgoing.get(message.id)
  if (method === undefined) return
  outgoing.delete(message.id)
  if (message.error) log({ reply: { method, error: { code: message.error.code } } })
  else log({ reply: { method, result: message.result } })
}

let buffer = Buffer.alloc(0)
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const headerEnd = buffer.indexOf("\r\n\r\n")
    if (headerEnd < 0) return
    const length = Number(/Content-Length: *(\d+)/i.exec(buffer.subarray(0, headerEnd).toString())?.[1])
    if (buffer.length < headerEnd + 4 + length) return
    const body = buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString("utf8")
    buffer = buffer.subarray(headerEnd + 4 + length)
    dispatch(JSON.parse(body))
  }
})
process.stdin.on("end", () => process.exit(0))
