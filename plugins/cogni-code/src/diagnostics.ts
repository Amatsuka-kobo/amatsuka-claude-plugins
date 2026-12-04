import type { OpenDocument } from "./context.js"
import type { LanguageServer } from "./language-server.js"
import { columnOf } from "./position.js"
import type { Timings } from "./timings.js"

export type DiagnosticMethod = "pull" | "tsserver" | "push"
export type Severity = "error" | "warning" | "info" | "hint"

export type Diagnostic = {
  /** 1始まり */
  line: number
  /** 1始まり。符号位置の数で数える */
  column: number
  severity: Severity
  message: string
  code?: string
  source?: string
}

export type DiagnosticsResult = {
  method: DiagnosticMethod
  /** undetermined は、通知が届かず判定できなかった */
  status: "ok" | "undetermined"
  diagnostics: Diagnostic[]
}

/** 順3の待ちに使える残り時間。1回の diagnostics の呼び出しで1つ作り、ファイルをまたいで使う */
export type PushBudget = { remainingMs: number }

/** 言語サーバーが、診断として想定しない形の応答を返した */
export class DiagnosticsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "DiagnosticsError"
  }
}

const PULL = "textDocument/diagnostic"
const TS_REQUEST = "typescript.tsserverRequest"
const TS_COMMANDS = [
  "syntacticDiagnosticsSync",
  "semanticDiagnosticsSync",
  "suggestionDiagnosticsSync"
]
/** 登録を調べ直す間隔 */
const POLL_MS = 20

const LSP_SEVERITY: Record<number, Severity> = {
  1: "error",
  2: "warning",
  3: "info",
  4: "hint"
}
const TS_CATEGORY: Record<string, Severity> = {
  error: "error",
  warning: "warning",
  suggestion: "hint",
  message: "info"
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null

/** 行(0始まり)と UTF-16 の位置(0始まり)を、1始まりの行と符号位置の列に直す */
function position(
  doc: OpenDocument,
  line0: number,
  utf16: number
): { line: number; column: number } {
  const text = doc.lines[line0]
  return {
    line: line0 + 1,
    column: text === undefined ? utf16 + 1 : columnOf(text, utf16)
  }
}

/** LSP の Diagnostic を直す。形が違えば DiagnosticsError */
export function fromLsp(doc: OpenDocument, item: unknown): Diagnostic {
  const start = isObject(item) && isObject(item.range) && item.range.start
  if (
    !isObject(item) ||
    !isObject(start) ||
    typeof start.line !== "number" ||
    typeof start.character !== "number" ||
    typeof item.message !== "string"
  )
    throw new DiagnosticsError("言語サーバーが、診断でない値を返した")
  return {
    ...position(doc, start.line, start.character),
    severity:
      (typeof item.severity === "number" && LSP_SEVERITY[item.severity]) ||
      "error",
    message: item.message,
    ...(typeof item.code === "string" || typeof item.code === "number"
      ? { code: String(item.code) }
      : {}),
    ...(typeof item.source === "string" ? { source: item.source } : {})
  }
}

/** tsserver の診断を直す。位置は start の中にあり、1始まりである */
function fromTsserver(doc: OpenDocument, item: unknown): Diagnostic {
  const start = isObject(item) && item.start
  if (
    !isObject(item) ||
    !isObject(start) ||
    typeof start.line !== "number" ||
    typeof start.offset !== "number" ||
    typeof item.text !== "string"
  )
    throw new DiagnosticsError("言語サーバーが、診断でない値を返した")
  return {
    ...position(doc, start.line - 1, start.offset - 1),
    severity:
      (typeof item.category === "string" && TS_CATEGORY[item.category]) ||
      "error",
    message: item.text,
    ...(typeof item.code === "string" || typeof item.code === "number"
      ? { code: String(item.code) }
      : {})
  }
}

export function sortDiagnostics(list: Diagnostic[]): Diagnostic[] {
  return list.sort((a, b) => a.line - b.line || a.column - b.column)
}

export class Diagnostics {
  /** 一度でも方法を選んだ言語サーバー。登録を待つのは、最初の1回だけ */
  private readonly seen = new WeakSet<LanguageServer>()

  constructor(private readonly timings: Timings) {}

  /** 言語サーバーの今の状態から、診断の取り方を選ぶ。起動の直後の最初の呼び出しだけ、動的な登録を待つ */
  async chooseMethod(server: LanguageServer): Promise<DiagnosticMethod> {
    const first = !this.seen.has(server)
    this.seen.add(server)
    let method = this.pick(server)
    if (!first) return method
    // 動的な登録は、initialized の後に届く。到着を知らせる通知は無いので、繰り返し調べる
    const deadline = Date.now() + this.timings.registrationMs
    while (method === "push" && Date.now() < deadline) {
      await delay(Math.min(POLL_MS, Math.max(0, deadline - Date.now())))
      method = this.pick(server)
    }
    return method
  }

  private pick(server: LanguageServer): DiagnosticMethod {
    const capabilities = server.capabilities
    if (capabilities.diagnosticProvider || server.hasRegistration(PULL))
      return "pull"
    if (capabilities.executeCommandProvider?.commands?.includes(TS_REQUEST))
      return "tsserver"
    return "push"
  }

  /** doc の診断を取る。withDocument の fn の中から呼ぶ */
  async collect(
    doc: OpenDocument,
    _budget: PushBudget
  ): Promise<DiagnosticsResult> {
    const method = await this.chooseMethod(doc.server)
    if (method === "pull")
      return { method, status: "ok", diagnostics: await this.pull(doc) }
    if (method === "tsserver")
      return { method, status: "ok", diagnostics: await this.tsserver(doc) }
    throw new DiagnosticsError("通知待ちは未実装")
  }

  private async pull(doc: OpenDocument): Promise<Diagnostic[]> {
    // previousResultId は付けない。付けると「前回から変化なし」とだけ返ることがある
    const report = await doc.server.request<unknown>(PULL, {
      textDocument: { uri: doc.uri }
    })
    if (
      !isObject(report) ||
      report.kind !== "full" ||
      !Array.isArray(report.items)
    )
      throw new DiagnosticsError(
        `言語サーバーが、${PULL} に全体の診断を返さなかった`
      )
    return sortDiagnostics(report.items.map((item) => fromLsp(doc, item)))
  }

  private async tsserver(doc: OpenDocument): Promise<Diagnostic[]> {
    const all: Diagnostic[] = []
    for (const command of TS_COMMANDS) {
      const response = await doc.server.request<unknown>(
        "workspace/executeCommand",
        { command: TS_REQUEST, arguments: [command, { file: doc.file }] }
      )
      if (!isObject(response) || !Array.isArray(response.body))
        throw new DiagnosticsError(
          `言語サーバーが、${command} に診断の一覧を返さなかった`
        )
      for (const item of response.body) all.push(fromTsserver(doc, item))
    }
    return sortDiagnostics(all)
  }
}
