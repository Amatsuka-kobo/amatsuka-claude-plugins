// テスト用の偽の言語サーバー。標準入出力で JSON-RPC を話す。依存を持たない。
// 引数とログの形式は harness-docs/plans/2026-12-04-cogni-code-foundation-plan.md の
// 「偽の言語サーバーの契約」が定める。
import { spawn } from "node:child_process"
import { appendFileSync, readFileSync, writeSync } from "node:fs"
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
// --log-sigterm: SIGTERM を受け取ったことをログに書いてから、終了する。停止のどの段階で終了したかを、時間でなく、ログで確かめるために使う
if (has("log-sigterm"))
  process.on("SIGTERM", () => {
    log({ signal: "SIGTERM" })
    process.exit(0)
  })
// 書いた直後に終了しても末尾が欠けないよう、同期的に書く
for (let i = 1; i <= stderrLines; i++) writeSync(2, `line ${i}\n`)
// 改行の無い長い出力
const stderrBytes = Number(values("stderr-bytes")[0] ?? 0)
for (let rest = stderrBytes; rest > 0; rest -= 65536) writeSync(2, "x".repeat(Math.min(rest, 65536)))
log({ boot: { pid: process.pid, cwd: process.cwd(), env: process.env, argv: process.argv.slice(2) } })
// --spawn-child: 何もせずに動き続ける子プロセスを起動して、その pid をログに書く。標準入出力は持たせない。
// Windows の Node.js は、起動した子プロセスを、自分の終了と一緒に終了させる。Node.js でない言語サーバーの子プロセスは、
// 親が終了しても残る。その場合を再現するために、Windows では、親の終了に縛られない形(detached)で起動する。
// Linux と macOS では、同じプロセスグループに置く
if (has("spawn-child")) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
    detached: process.platform === "win32",
    windowsHide: true
  })
  log({ child: { pid: child.pid } })
}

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

// --diag-uri-odd: 同じファイルを指す、表記の違う uri で通知する。大文字と小文字を入れ替え、Windows ではドライブ文字の後のコロンを %3A にする
const swapCase = (text) => text.replace(/[a-zA-Z]/g, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))
const oddUri = (uri) => pathToFileURL(swapCase(fileURLToPath(uri))).href.replace(/^file:\/\/\/([a-zA-Z]):/, "file:///$1%3A")
const outUri = (uri) =>
  diagUriVia ? pathToFileURL(join(diagUriVia, basename(fileURLToPath(uri)))).href : has("diag-uri-odd") ? oddUri(uri) : uri

// --deps=stale-on-open: pyright と同じく、ほかのファイルの内容を覚え、開いている文書への変わったファイルの通知を使わない。
// 文書の「use NAME」の行は、同じディレクトリの NAME を使う。NAME の内容が BREAK を含むと、その行が診断になる。
// NAME が無いと、code が MISSING の診断になる。無かったファイルは、作成の通知(種類1)でだけ読み直す
const depsStaleOnOpen = values("deps").includes("stale-on-open")
/** uri から、解析に使ったファイルの内容を引く */
const analyzed = new Map()
const MISSING = Symbol("missing")
const contentOf = (uri) => {
  if (!analyzed.has(uri)) {
    let text = docs.get(uri)?.text
    if (text === undefined) {
      try {
        text = readFileSync(fileURLToPath(uri), "utf8")
      } catch {
        text = MISSING
      }
    }
    analyzed.set(uri, text)
  }
  return analyzed.get(uri)
}
const depDiagnosticsOf = (uri, text) =>
  !depsStaleOnOpen
    ? []
    : text.split("\n").flatMap((line, i) => {
        const found = /^use (\S+)/.exec(line)
        if (!found) return []
        const dep = pathToFileURL(join(fileURLToPath(uri), "..", found[1])).href
        const content = contentOf(dep)
        if (content !== MISSING && !content.includes("BREAK")) return []
        const code = content === MISSING ? "MISSING" : "DEP"
        return [{ range: rangeOfLine(i, line), severity: 1, code, source: "fake", message: `broken: ${found[1]}` }]
      })
const rangeOfLine = (i, line) => ({ start: { line: i, character: 0 }, end: { line: i, character: line.length } })

// --deps=on-lint: bash-language-server と同じく、文書を受け取ったときだけ解析し、そのときに、ほかのファイルをディスクから読む。
// 文書の「use NAME」の行は、同じディレクトリの NAME を使う。NAME の内容が BREAK を含むか、NAME が無いと、その行が診断になる。
// NAME が変わっても、文書を受け取り直すまで、通知を送らない
const depsOnLint = values("deps").includes("on-lint")
const lintDepsOf = (uri, text) =>
  !depsOnLint
    ? []
    : text.split("\n").flatMap((line, i) => {
        const found = /^use (\S+)/.exec(line)
        if (!found) return []
        let content = "BREAK"
        try {
          content = readFileSync(join(fileURLToPath(uri), "..", found[1]), "utf8")
        } catch {}
        if (!content.includes("BREAK")) return []
        return [{ range: rangeOfLine(i, line), severity: 1, code: "DEP", source: "fake", message: `broken: ${found[1]}` }]
      })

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
    const diagnostics = [...diagnosticsOf(text), ...lintDepsOf(uri, text)]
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
  // 作業中を知らせたまま、終了を送らない
  if (has("progress")) send({ method: "$/progress", params: { token: "t", value: { kind: "begin" } } })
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
    // 覚えた内容(analyzed)は更新しない。pyright が、開いた時点の内容を、それを使う文書の解析に反映しないことを模す
    docs.set(uri, { version, text })
    publish(uri)
  }
  if (method === "textDocument/didChange") {
    const { uri, version } = params.textDocument
    // 範囲つきの変更は、今の本文の範囲を置き換える
    let text = docs.get(uri)?.text ?? ""
    for (const change of params.contentChanges) {
      if (!change.range) {
        text = change.text
        continue
      }
      // --line-breaks=unicode なら、tsserver と同じく、U+2028 と U+2029 も行の区切りに数える
      const breakPattern = values("line-breaks").includes("unicode") ? "\\r\\n|[\\r\\n\\u2028\\u2029]" : "\\r\\n|\\r|\\n"
      const lines = text.split(new RegExp(breakPattern))
      const offsetOf = ({ line, character }) => {
        let offset = 0
        const breaks = text.match(new RegExp(breakPattern, "g")) ?? []
        for (let i = 0; i < line; i++) offset += lines[i].length + breaks[i].length
        return offset + character
      }
      text = text.slice(0, offsetOf(change.range.start)) + change.text + text.slice(offsetOf(change.range.end))
    }
    docs.set(uri, { version, text })
    analyzed.set(uri, text)
    publish(uri)
  }
  if (method === "workspace/didChangeWatchedFiles") {
    // 開いていないファイルだけ、次の解析で読み直す。無かったファイルは、変更の通知(種類2)では読み直さない
    for (const change of params.changes) {
      if (docs.has(change.uri)) continue
      if (analyzed.get(change.uri) === MISSING && change.type !== 1) continue
      analyzed.delete(change.uri)
    }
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

// ---- シンボルを調べる操作 ----
// 引数と既定の応答は harness-docs/plans/2026-12-04-cogni-code-symbol-tools-plan.md の
// 「偽の言語サーバーに加える引数」が定める。
const OPERATIONS = ["hover", "definition", "implementation", "references", "documentSymbol", "workspaceSymbol", "callHierarchy"]
const lsp = new Set(values("lsp"))
/** method ごとの、差し替える応答の列。先頭から使い、最後の1つは繰り返す */
const replies = values("replies")[0] ? JSON.parse(readFileSync(values("replies")[0], "utf8")) : {}
const slow = new Map(
  values("slow").map((value) => {
    const at = value.lastIndexOf(":")
    return [value.slice(0, at), Number(value.slice(at + 1))]
  })
)
let hoverLoading = Number(values("hover-loading")[0] ?? 0)
const refsExtra = Number(values("refs")[0] ?? 0)
// --refs-from-use=<empty|other>: terraform-ls と同じく、定義でない位置から参照を求めると、空か、別のシンボルの参照を返す。
// 定義の位置から求めると、宣言を除いた参照を返す。開いていない文書では、エラーを返す。定義の行から定義を求めると、エラーを返す
const refsFromUse = values("refs-from-use")[0]
const WORD = /[\p{L}\p{N}_]/u
const rangeOf = (line, start, length) => ({
  start: { line, character: start },
  end: { line, character: start + length }
})
const linesOf = (uri) => (docs.get(uri)?.text ?? "").split("\n")
/** 位置にある識別子と、その範囲 */
const wordAt = (uri, position) => {
  const line = linesOf(uri)[position.line] ?? ""
  let start = position.character
  let end = position.character
  while (start > 0 && WORD.test(line[start - 1])) start--
  while (end < line.length && WORD.test(line[end])) end++
  return { word: line.slice(start, end), range: rangeOf(position.line, start, end - start) }
}
/** 開いている文書の「def NAME」の行 */
const definitions = () =>
  [...docs.keys()].flatMap((uri) =>
    linesOf(uri).flatMap((line, i) => {
      const found = /^(\s*)def ([\p{L}\p{N}_]+)/u.exec(line)
      if (!found) return []
      return [{ uri, name: found[2], indent: found[1].length, range: rangeOf(i, found[1].length + 4, found[2].length) }]
    })
  )
/** 開いている文書の中で、word が識別子の境界で現れる位置 */
const occurrences = (word) =>
  word === ""
    ? []
    : [...docs.keys()].flatMap((uri) =>
        linesOf(uri).flatMap((line, i) => {
          const found = []
          for (let from = 0; ; ) {
            const at = line.indexOf(word, from)
            if (at < 0) break
            const before = line[at - 1] ?? ""
            const after = line[at + word.length] ?? ""
            if (!WORD.test(before) && !WORD.test(after)) found.push({ uri, range: rangeOf(i, at, word.length) })
            from = at + word.length
          }
          return found
        })
      )
const callItem = (name, uri) => ({ name, kind: 12, uri, range: rangeOf(0, 0, 1), selectionRange: rangeOf(0, 0, 1) })

/** 既定の応答。扱わない method は undefined */
const defaultReply = (method, params) => {
  const uri = params?.textDocument?.uri
  if (method === "textDocument/hover") {
    const { word } = wordAt(uri, params.position)
    const loading = hoverLoading > 0
    if (loading) hoverLoading--
    return { contents: { kind: "markdown", value: `${loading ? "(loading...)\n" : ""}type of ${word}\n\ndoc line` } }
  }
  if (method === "textDocument/definition" || method === "textDocument/implementation") {
    const { word } = wordAt(uri, params.position)
    return definitions()
      .filter((d) => d.name === word)
      .map((d) => ({ uri: d.uri, range: d.range }))
  }
  if (method === "textDocument/references") {
    const { word } = wordAt(uri, params.position)
    if (refsFromUse) {
      const isDeclaration = (at) =>
        definitions().some((d) => d.uri === at.uri && d.range.start.line === at.range.start.line)
      if (!isDeclaration({ uri, range: { start: params.position } }))
        return refsFromUse === "other" ? [{ uri, range: rangeOf(1, 6, 3) }] : []
      return occurrences(word).filter((at) => !isDeclaration(at))
    }
    const extra = Array.from({ length: refsExtra }, () => ({ uri, range: rangeOf(0, 0, 1) }))
    return [...occurrences(word), ...extra]
  }
  if (method === "textDocument/documentSymbol") {
    const top = []
    for (const d of definitions().filter((x) => x.uri === uri)) {
      const symbol = { name: d.name, kind: 12, range: d.range, selectionRange: d.range, children: [] }
      if (d.indent > 0 && top.length > 0) top.at(-1).children.push(symbol)
      else top.push(symbol)
    }
    return top
  }
  if (method === "workspace/symbol") {
    return definitions()
      .filter((d) => d.name.includes(params.query))
      .map((d) => ({ name: d.name, kind: 12, location: { uri: d.uri, range: d.range } }))
  }
  if (method === "textDocument/prepareCallHierarchy") {
    const { word, range } = wordAt(uri, params.position)
    return [{ name: word, kind: 12, uri, range, selectionRange: range }]
  }
  if (method === "callHierarchy/incomingCalls") {
    const { item } = params
    return [{ from: callItem(`caller_of_${item.name}`, item.uri), fromRanges: [item.selectionRange] }]
  }
  if (method === "callHierarchy/outgoingCalls") {
    const { item } = params
    return [{ to: callItem(`callee_of_${item.name}`, item.uri), fromRanges: [item.selectionRange] }]
  }
  return undefined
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
    // --sync=incremental なら、差分の同期を宣言する。--sync=number なら、種類を数だけで宣言する
    const kind = values("sync").includes("incremental") ? 2 : 1
    const sync = { openClose: true, change: kind }
    if (has("save")) sync.save = true
    if (has("save-include-text")) sync.save = { includeText: true }
    const capabilities = { textDocumentSync: values("sync").includes("number") ? kind : sync }
    if (diag.has("static")) {
      capabilities.diagnosticProvider = { interFileDependencies: false, workspaceDiagnostics: false }
    }
    if (diag.has("tsserver")) {
      capabilities.executeCommandProvider = { commands: ["typescript.tsserverRequest"] }
    }
    for (const name of OPERATIONS) if (lsp.has("all") || lsp.has(name)) capabilities[`${name}Provider`] = true
    // --server-name=<名前> なら、initialize の応答に、言語サーバーの名前を入れる
    const serverInfo = values("server-name")[0] ? { serverInfo: { name: values("server-name")[0] } } : {}
    later(Number(values("init-delay")[0] ?? 0), () => send({ id, result: { capabilities, ...serverInfo } }))
    return
  }
  if (hang.has(method)) return
  if (method === "shutdown") {
    send({ id, result: null })
    return
  }
  const scripted = replies[method]
  if (scripted) {
    const reply = scripted.length > 1 ? scripted.shift() : scripted[0]
    later(slow.get(method) ?? 0, () => send("error" in reply ? { id, error: reply.error } : { id, result: reply.result }))
    return
  }
  if (method === "textDocument/diagnostic" && pulls) {
    const text = docs.get(params.textDocument.uri)?.text ?? ""
    later(diagDelay, () => {
      if (has("diag-unchanged")) send({ id, result: { kind: "unchanged", resultId: "r" } })
      else if (has("diag-bad-items")) send({ id, result: { kind: "full", items: "x" } })
      else send({ id, result: { kind: "full", items: [...diagnosticsOf(text), ...depDiagnosticsOf(params.textDocument.uri, text)] } })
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
  if (refsFromUse && method === "textDocument/references" && !docs.has(params.textDocument.uri)) {
    send({ id, error: { code: -32603, message: "document not open" } })
    return
  }
  if (
    refsFromUse &&
    method === "textDocument/definition" &&
    definitions().some((d) => d.uri === params.textDocument.uri && d.range.start.line === params.position.line)
  ) {
    send({ id, error: { code: -32098, message: "no reference origin found" } })
    return
  }
  const result = defaultReply(method, params)
  if (result !== undefined) {
    later(slow.get(method) ?? 0, () => send({ id, result }))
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
