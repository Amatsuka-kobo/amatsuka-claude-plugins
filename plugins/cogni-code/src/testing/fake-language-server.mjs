// テスト用の偽の言語サーバー。標準入出力で JSON-RPC を話す。依存を持たない。
// 引数とログの形式は harness-docs/plans/2026-12-04-cogni-code-foundation-plan.md の
// 「偽の言語サーバーの契約」が定める。
import { appendFileSync, writeSync } from "node:fs"
import { basename, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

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

// ---- 診断 ----
const diag = new Set(values("diag"))
const diagDelay = Number(values("diag-delay")[0] ?? 0)
const diagSkipFirst = Number(values("diag-skip-first")[0] ?? 0)
const diagOnlyFirst = Number(values("diag-only-first")[0] ?? 0)
const diagAgain = values("diag-again")[0]
const staleThen = values("stale-then")[0]
const diagUriVia = values("diag-uri-via")[0]
const pushes = diag.has("push") || diag.has("push-unversioned")
const pulls = diag.has("static") || diag.has("dynamic")
/** uri から、開いている文書の version と本文を引く */
const docs = new Map()
let pushCount = 0
const later = (ms, fn) => (ms > 0 ? setTimeout(fn, ms) : fn())

const WORDS = [
  ["ERR", 1, "E1"],
  ["WARN", 2, "E1"],
  ["INFO", 3, "E1"],
  ["HINT", 4, "E1"],
  ["NOSEV", undefined, "E1"],
  ["NUMCODE", 1, 7]
]
/** 本文の行が含む語ごとに、診断を1件作る */
const diagnosticsOf = (text) =>
  text.split("\n").flatMap((line, i) =>
    WORDS.flatMap(([word, severity, code]) => {
      const at = line.indexOf(word)
      if (at < 0) return []
      return [
        {
          range: { start: { line: i, character: at }, end: { line: i, character: at + word.length } },
          ...(severity === undefined ? {} : { severity }),
          code,
          source: "fake",
          message: `bad: ${line}`
        }
      ]
    })
  )

const TS_COMMANDS = {
  syntacticDiagnosticsSync: [["ERR", "error"]],
  semanticDiagnosticsSync: [["WARN", "warning"]],
  suggestionDiagnosticsSync: [
    ["HINT", "suggestion"],
    ["MSG", "message"]
  ]
}
/** tsserver の形の診断を作る。位置は1始まりで、start と end の中に入る */
const tsDiagnosticsOf = (command, text) =>
  text.split("\n").flatMap((line, i) =>
    (TS_COMMANDS[command] ?? []).flatMap(([word, category]) => {
      const at = line.indexOf(word)
      if (at < 0) return []
      return [
        {
          start: { line: i + 1, offset: at + 1 },
          end: { line: i + 1, offset: at + 1 + word.length },
          text: `bad: ${line}`,
          category,
          code: 2322
        }
      ]
    })
  )

const outUri = (uri) => (diagUriVia ? pathToFileURL(join(diagUriVia, basename(fileURLToPath(uri)))).href : uri)

/** didOpen と didChange の後に、診断の通知を送る */
const publish = (uri) => {
  if (!pushes) return
  pushCount++
  if (pushCount <= diagSkipFirst) return
  if (diagOnlyFirst > 0 && pushCount > diagOnlyFirst) return
  const { version, text } = docs.get(uri)
  const versioned = diag.has("push")
  const notify = (v, diagnostics) =>
    send({
      method: "textDocument/publishDiagnostics",
      params: { uri: outUri(uri), ...(versioned ? { version: v } : {}), diagnostics }
    })
  later(diagDelay, () => {
    const diagnostics = diagnosticsOf(text)
    if (staleThen !== undefined) {
      notify(version - 1, [])
      setTimeout(() => notify(version, diagnostics), Number(staleThen))
      return
    }
    notify(version, diagnostics)
    if (diagAgain !== undefined) {
      const late = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, severity: 1, message: "late" }
      setTimeout(() => notify(version, [...diagnostics, late]), Number(diagAgain))
    }
  })
}

const registerDiagnostic = (id) =>
  request("client/registerCapability", {
    registrations: [{ id, method: "textDocument/diagnostic", registerOptions: {} }]
  })

const afterInitialized = () => {
  if (diag.has("dynamic")) later(Number(values("diag-register-delay")[0] ?? 0), () => registerDiagnostic("diag-0"))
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
  if (method === "textDocument/didOpen") {
    const { uri, version, text } = params.textDocument
    docs.set(uri, { version, text })
    publish(uri)
  }
  if (method === "textDocument/didChange") {
    const { uri, version } = params.textDocument
    docs.set(uri, { version, text: params.contentChanges[0].text })
    publish(uri)
  }
  if (method === "textDocument/didClose") {
    const { uri } = params.textDocument
    docs.delete(uri)
    if (has("close-publishes-empty")) {
      send({ method: "textDocument/publishDiagnostics", params: { uri: outUri(uri), diagnostics: [] } })
    }
  }
  if (method === "$/test/publish") send({ method: "textDocument/publishDiagnostics", params })
  if (method === "$/test/register") registerDiagnostic("diag-1")
  if (method === "$/test/register-watch") {
    request("client/registerCapability", {
      registrations: [{ id: "watch-late", method: "workspace/didChangeWatchedFiles", registerOptions: {} }]
    })
  }
  if (method === "$/test/unregister-diag") {
    request("client/unregisterCapability", {
      unregisterations: ["diag-0", "diag-1"].map((id) => ({ id, method: "textDocument/diagnostic" }))
    })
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
    // 捕まえない例外で終わる。標準エラー出力は、原因の行の後にスタックの行が続く
    if (fail === "throw") throw new Error("CAUSE_LINE")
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
    const capabilities = { textDocumentSync: sync }
    if (diag.has("static")) {
      capabilities.diagnosticProvider = { interFileDependencies: false, workspaceDiagnostics: false }
    }
    if (diag.has("tsserver")) {
      capabilities.executeCommandProvider = { commands: ["typescript.tsserverRequest"] }
    }
    later(Number(values("init-delay")[0] ?? 0), () => send({ id, result: { capabilities } }))
    return
  }
  if (hang.has(method)) return
  if (method === "shutdown") {
    send({ id, result: null })
    return
  }
  if (method === "textDocument/diagnostic" && pulls) {
    const text = docs.get(params.textDocument.uri)?.text ?? ""
    later(diagDelay, () => {
      if (has("diag-unchanged")) send({ id, result: { kind: "unchanged", resultId: "r" } })
      else if (has("diag-bad-items")) send({ id, result: { kind: "full", items: "x" } })
      else send({ id, result: { kind: "full", items: diagnosticsOf(text) } })
    })
    return
  }
  if (method === "workspace/executeCommand" && diag.has("tsserver") && params.command === "typescript.tsserverRequest") {
    const [command, args] = params.arguments
    const text = docs.get(pathToFileURL(args.file).href)?.text ?? ""
    later(diagDelay, () => {
      if (has("diag-no-body")) send({ id, result: {} })
      else send({ id, result: { body: tsDiagnosticsOf(command, text) } })
    })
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
