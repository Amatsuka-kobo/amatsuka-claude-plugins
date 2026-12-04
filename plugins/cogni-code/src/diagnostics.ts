import type { OpenDocument } from "./context.js"
import {
  type LanguageServer,
  type Published,
  ServerExitedError
} from "./language-server.js"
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
  /**
   * undetermined は、通知が届かず判定できなかった。
   * unverified は、version の無い空の通知を受け取った。今の内容に対するものかを確かめられないので、「指摘なし」とは言えない
   */
  status: "ok" | "undetermined" | "unverified"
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

/** 位置を、0以上で、1を足しても安全な整数にする */
function clampIndex(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  return Math.min(Math.trunc(value), Number.MAX_SAFE_INTEGER - 1)
}

/** 行(0始まり)と UTF-16 の位置(0始まり)を、1始まりの行と符号位置の列に直す */
function position(
  doc: OpenDocument,
  line0: number,
  utf16: number
): { line: number; column: number } {
  // 言語サーバーが負・小数・無限大の位置を返しても、0以上の整数にする
  const line = clampIndex(line0)
  const offset = clampIndex(utf16)
  const text = doc.lines[line]
  return {
    line: line + 1,
    column: text === undefined ? offset + 1 : columnOf(text, offset)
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
      typeof item.severity === "number" &&
      Object.hasOwn(LSP_SEVERITY, item.severity)
        ? LSP_SEVERITY[item.severity]
        : "error",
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
      typeof item.category === "string" &&
      Object.hasOwn(TS_CATEGORY, item.category)
        ? TS_CATEGORY[item.category]
        : "error",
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
    const commands = capabilities.executeCommandProvider?.commands
    if (Array.isArray(commands) && commands.includes(TS_REQUEST))
      return "tsserver"
    return "push"
  }

  /** doc の診断を取る。withDocument の fn の中から呼ぶ */
  async collect(
    doc: OpenDocument,
    budget: PushBudget
  ): Promise<DiagnosticsResult> {
    const method = await this.chooseMethod(doc.server)
    if (method === "pull")
      return { method, status: "ok", diagnostics: await this.pull(doc) }
    if (method === "tsserver")
      return { method, status: "ok", diagnostics: await this.tsserver(doc) }
    return this.push(doc, budget)
  }

  /**
   * 通知(publishDiagnostics)を待って取る。予備の経路である。
   * 届かなければ、文書を開き直してもう1回だけ待つ。それでも届かなければ、判定できなかったと返す
   */
  private async push(
    doc: OpenDocument,
    budget: PushBudget
  ): Promise<DiagnosticsResult> {
    const undetermined: DiagnosticsResult = {
      method: "push",
      status: "undetermined",
      diagnostics: []
    }
    let found = await this.awaitPublish(doc, budget, false)
    if (!found) {
      if (budget.remainingMs <= 0) return undetermined
      // 起動の直後に続けて開いた文書のうち、後の1件にしか通知を送らない言語サーバーがある
      doc.server.closeDocument(doc.file)
      await doc.server.sync(doc.file, doc.languageId, doc.text)
      found = await this.awaitPublish(doc, budget, true)
    }
    if (!found) return undetermined
    return {
      method: "push",
      // version の無い通知は、どの内容に対するものかを確かめられない。空なら「指摘なし」としない
      status:
        found.version === undefined && found.diagnostics.length === 0
          ? "unverified"
          : "ok",
      diagnostics: sortDiagnostics(
        found.diagnostics.map((item) => fromLsp(doc, item))
      )
    }
  }

  /** doc の今の内容に対応する通知。まだ無ければ undefined */
  private accepted(doc: OpenDocument): Published | undefined {
    const published = doc.server.published(doc.file)
    const state = doc.server.documentState(doc.file)
    if (!published || !state) return undefined
    if (published.version !== undefined)
      return published.version === state.version ? published : undefined
    // version の無い通知は、version 付きの通知を送る言語サーバーでは捨てる。
    // 送らない言語サーバーでは、今の内容を送った後に届いたものを採る
    if (doc.server.sawVersionedPublish) return undefined
    if (published.seq <= state.sentAfterSeq) return undefined
    // 開き直した文書に届く空の通知は、閉じたときのものかもしれない。次に内容を送るまで採らない
    if (state.reopened && published.diagnostics.length === 0) return undefined
    return published
  }

  /** 採れる通知を待つ。待った時間を budget から引く。上限に達したら undefined */
  private async awaitPublish(
    doc: OpenDocument,
    budget: PushBudget,
    reopened: boolean
  ): Promise<Published | undefined> {
    const began = Date.now()
    const deadline =
      began + Math.min(this.timings.pushWaitMs, Math.max(0, budget.remainingMs))
    try {
      let found = this.accepted(doc)
      // 受け取り済みで、この呼び出しの同期で何も送っていなければ、後続を待たない
      if (found && !reopened && !doc.sync.sentAny) return found
      while (!found) {
        const rest = deadline - Date.now()
        if (rest <= 0) return undefined
        await doc.server.waitForPublish(rest)
        // 終了した言語サーバーを、上限まで待たない
        if (doc.server.hasExited) throw new ServerExitedError(doc.server.name)
        found = this.accepted(doc)
      }
      // 採った後も、しばらくは後続の通知を待ち、最後に届いたものを返す
      const settleEnd = Math.min(
        Date.now() + this.timings.pushSettleMs,
        deadline
      )
      for (let rest = settleEnd - Date.now(); rest > 0; ) {
        await doc.server.waitForPublish(rest)
        found = this.accepted(doc) ?? found
        rest = settleEnd - Date.now()
      }
      return found
    } finally {
      budget.remainingMs -= Date.now() - began
    }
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
