import type { OpenDocument } from "./context.js"
import {
  type LanguageServer,
  type Published,
  ServerExitedError
} from "./language-server.js"
import { columnsOf } from "./position.js"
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
   * unverified は、空の通知を受け取ったが、今の内容に対するものかを確かめられない。「指摘なし」とは言えない
   */
  status: "ok" | "undetermined" | "unverified"
  /**
   * unverified の理由。無ければ、通知に version が無い。
   * changes-unknown は、内容を送った後にほかのファイルが変わったかを、git から求められなかった。
   * undetermined の理由。無ければ、待ち1回の上限まで待っても、通知が届かなかった。
   * budget-exhausted は、1回の呼び出しで待てる時間の合計を使い切り、待ちを打ち切ったか、待たなかった
   */
  reason?: "changes-unknown" | "budget-exhausted"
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

/** 列を求める前の診断。line と character は、0始まりの行と UTF-16 の位置 */
type Located = Omit<Diagnostic, "line" | "column"> & {
  line: number
  character: number
}

/** 位置を、1始まりの行と符号位置の列に直す。同じ行の診断は、行を1回だけ走査して求める */
function locate(doc: OpenDocument, list: Located[]): Diagnostic[] {
  const byLine = new Map<number, number[]>()
  list.forEach((item, index) => {
    const indexes = byLine.get(item.line)
    if (indexes) indexes.push(index)
    else byLine.set(item.line, [index])
  })
  const columns = new Array<number>(list.length)
  for (const [line, indexes] of byLine) {
    const text = doc.lines[line]
    const found =
      text === undefined
        ? indexes.map((i) => list[i].character + 1)
        : columnsOf(
            text,
            indexes.map((i) => list[i].character)
          )
    indexes.forEach((i, n) => {
      columns[i] = found[n]
    })
  }
  return list.map(({ character: _character, ...rest }, index) => ({
    ...rest,
    line: rest.line + 1,
    column: columns[index]
  }))
}

/** LSP の Diagnostic を読む。形が違えば DiagnosticsError */
function readLsp(item: unknown): Located {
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
    // 言語サーバーが負・小数・無限大の位置を返しても、0以上の整数にする
    line: clampIndex(start.line),
    character: clampIndex(start.character),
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

/** LSP の Diagnostic の一覧を直す。形の違うものがあれば DiagnosticsError */
export function fromLspAll(doc: OpenDocument, items: unknown[]): Diagnostic[] {
  return locate(doc, items.map(readLsp))
}

/** LSP の Diagnostic を1件直す */
export function fromLsp(doc: OpenDocument, item: unknown): Diagnostic {
  return fromLspAll(doc, [item])[0]
}

const LINE_SEPARATOR = String.fromCharCode(0x2028)
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029)
/** LSP の行の区切り */
const LSP_BREAK = /\r\n|\r|\n/g
/** tsserver の行の区切り。LSP の区切りに加えて、行と段落の区切りの文字も数える */
const TS_BREAK = new RegExp(
  `\\r\\n|[\\r\\n${LINE_SEPARATOR}${PARAGRAPH_SEPARATOR}]`,
  "g"
)

/** 区切りで分けた各行の、文書の先頭からの位置 */
function lineStarts(text: string, separator: RegExp): number[] {
  const starts = [0]
  for (const match of text.matchAll(separator))
    starts.push(match.index + match[0].length)
  return starts
}

/**
 * tsserver の位置(1始まりの行と位置)を、LSP の数え方の0始まりの行と UTF-16 の位置に直す関数を作る。
 * tsserver は、U+2028 と U+2029 も行の区切りに数える。その文字を含む文書では、行の番号がずれる。
 * 行の先頭の位置は、文書ごとに1回だけ求める。位置ごとに求めると、件数と文書の長さの積の時間がかかる
 */
export function tsPositionMapper(
  text: string
): (line: number, offset: number) => { line: number; character: number } {
  const plain = (line: number, offset: number) => ({
    line: line - 1,
    character: offset - 1
  })
  if (!text.includes(LINE_SEPARATOR) && !text.includes(PARAGRAPH_SEPARATOR))
    return plain
  const tsStarts = lineStarts(text, TS_BREAK)
  const starts = lineStarts(text, LSP_BREAK)
  return (line, offset) => {
    const start = tsStarts[line - 1]
    if (start === undefined) return plain(line, offset)
    const absolute = start + offset - 1
    // absolute 以下で最も後ろの行頭を、二分探索で引く
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle] <= absolute) low = middle
      else high = middle - 1
    }
    return { line: low, character: absolute - starts[low] }
  }
}

/** tsserver の位置を1つ直す */
export function fromTsPosition(
  text: string,
  line: number,
  offset: number
): { line: number; character: number } {
  return tsPositionMapper(text)(line, offset)
}

/** tsserver の診断を読む。位置は start の中にあり、1始まりである */
function readTsserver(
  toLsp: ReturnType<typeof tsPositionMapper>,
  item: unknown
): Located {
  const start = isObject(item) && item.start
  if (
    !isObject(item) ||
    !isObject(start) ||
    typeof start.line !== "number" ||
    typeof start.offset !== "number" ||
    typeof item.text !== "string"
  )
    throw new DiagnosticsError("言語サーバーが、診断でない値を返した")
  const at = toLsp(start.line, start.offset)
  return {
    line: clampIndex(at.line),
    character: clampIndex(at.character),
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

const WATCHED_FILES = "workspace/didChangeWatchedFiles"
/**
 * 変更の通知を登録するが、ほかのファイルが変わった後に、文書を開き直して検査し直させる言語サーバー。
 * initialize の応答で名乗る名前で、見分ける
 */
const RECHECKS_THOUGH_REGISTERED = new Set(["gopls"])

/** 言語サーバーの今の状態から、診断の取り方を選ぶ。動的な登録は待たない */
export function pickMethod(server: LanguageServer): DiagnosticMethod {
  const capabilities = server.capabilities
  if (capabilities.diagnosticProvider || server.hasRegistration(PULL))
    return "pull"
  const commands = capabilities.executeCommandProvider?.commands
  if (Array.isArray(commands) && commands.includes(TS_REQUEST))
    return "tsserver"
  return "push"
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
    const deadline = performance.now() + this.timings.registrationMs
    while (method === "push" && performance.now() < deadline) {
      await delay(Math.min(POLL_MS, Math.max(0, deadline - performance.now())))
      method = this.pick(server)
    }
    return method
  }

  private pick(server: LanguageServer): DiagnosticMethod {
    return pickMethod(server)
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
   * リクエストの前に、言語サーバーの読み込みを待つ。withDocument の fn の中から呼ぶ。
   * 診断を要求して応答を待つと、その後の hover や定義のリクエストが、欠けずに返る。診断の内容は使わない。
   * ready が false なら、読み込みが終わっていないかもしれない。
   * 順3では、文書を初めて開いた呼び出しに限り、最初の通知を待つ。診断を取る処理と違い、開き直さず、version も確かめない
   */
  async prime(
    doc: OpenDocument,
    budget: PushBudget
  ): Promise<{ method: DiagnosticMethod; ready: boolean }> {
    const method = await this.chooseMethod(doc.server)
    if (method !== "push") {
      try {
        if (method === "pull") await this.pull(doc)
        else await this.tsserver(doc)
        return { method, ready: true }
      } catch (err) {
        // 終了した言語サーバーへは、後のリクエストも送れない
        if (err instanceof ServerExitedError || doc.server.hasExited) throw err
        return { method, ready: false }
      }
    }
    if (!doc.sync.opened) return { method, ready: true }
    const began = performance.now()
    const deadline =
      began + Math.min(this.timings.pushWaitMs, Math.max(0, budget.remainingMs))
    try {
      while (!doc.server.published(doc.file)) {
        if (doc.server.hasExited) throw new ServerExitedError(doc.server.name)
        const rest = deadline - performance.now()
        if (rest <= 0) return { method, ready: false }
        await doc.server.waitForPublish(rest)
        if (doc.server.hasExited) throw new ServerExitedError(doc.server.name)
      }
      return { method, ready: true }
    } finally {
      budget.remainingMs -= performance.now() - began
    }
  }

  /**
   * 通知(publishDiagnostics)を待って取る。予備の経路である。
   * 届かなければ、文書を開き直してもう1回だけ待つ。それでも届かなければ、判定できなかったと返す
   */
  private async push(
    doc: OpenDocument,
    budget: PushBudget
  ): Promise<DiagnosticsResult> {
    const undetermined = (): DiagnosticsResult => ({
      method: "push",
      status: "undetermined",
      ...(budget.remainingMs <= 0 ? { reason: "budget-exhausted" } : {}),
      diagnostics: []
    })
    // 文書を受け取ったときだけ解析する言語サーバーがある。実測では、bash-language-server は、source 先が変わっても通知を送り直さない。
    // 内容を送った後にほかのファイルが変わっていれば、受け取り済みの診断を使わず、開き直して解析させる。
    // version を付けない言語サーバーは、対象にしない。開き直すと、エラーの無いファイルの空の通知を採れなくなる。
    // 変更の通知を登録する言語サーバーは、通知を受けて、自分で診断を送り直すものとして扱い、対象にしない。
    // ただし、gopls は、対象にする。実物の gopls(0.24.0)は、送り直すが、すぐには届かず、直後の呼び出しが、古い診断を返した。
    // 開き直すと、直後の呼び出しでも、今の内容の診断が返った。ほかの、登録する言語サーバーは、実物で確かめていない
    const rechecks =
      doc.server.sawVersionedPublish &&
      (!doc.server.hasRegistration(WATCHED_FILES) ||
        RECHECKS_THOUGH_REGISTERED.has(doc.server.infoName ?? ""))
    if (rechecks && doc.server.isStale(doc.file)) {
      if (budget.remainingMs <= 0) return undetermined()
      doc.server.closeDocument(doc.file)
      await doc.server.sync(doc.file, doc.languageId, doc.text)
      const fresh = await this.awaitPublish(doc, budget, true)
      // 届かなければ、古い診断を返さない
      return fresh ? this.pushed(doc, fresh) : undetermined()
    }
    let found = await this.awaitPublish(doc, budget, false)
    /** この呼び出しで、対象の文書の内容を送った。届いた通知は、今のディスクの内容で解析した結果である */
    let sentNow = doc.sync.sentTarget
    if (!found) {
      if (budget.remainingMs <= 0) return undetermined()
      sentNow = true
      // 起動の直後に続けて開いた文書のうち、後の1件にしか通知を送らない言語サーバーがある
      doc.server.closeDocument(doc.file)
      await doc.server.sync(doc.file, doc.languageId, doc.text)
      found = await this.awaitPublish(doc, budget, true)
    }
    if (!found) return undetermined()
    const result = this.pushed(doc, found)
    // ほかのファイルが変わったかを求められないワークスペースでは、開き直さない。呼び出しのたびに開き直すと、複数のファイルで合計の上限に当たる。
    // 代わりに、受け取り済みの空の診断を「指摘なし」としない
    if (
      rechecks &&
      !doc.changesKnown &&
      !sentNow &&
      result.diagnostics.length === 0
    )
      return { ...result, status: "unverified", reason: "changes-unknown" }
    return result
  }

  private pushed(doc: OpenDocument, found: Published): DiagnosticsResult {
    return {
      method: "push",
      // version の無い通知は、どの内容に対するものかを確かめられない。空なら「指摘なし」としない
      status:
        found.version === undefined && found.diagnostics.length === 0
          ? "unverified"
          : "ok",
      diagnostics: sortDiagnostics(fromLspAll(doc, found.diagnostics))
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
    const began = performance.now()
    const deadline =
      began + Math.min(this.timings.pushWaitMs, Math.max(0, budget.remainingMs))
    try {
      let found = this.accepted(doc)
      // 受け取り済みで、この呼び出しの同期で何も送っていなければ、後続を待たない
      if (found && !reopened && !doc.sync.sentAny) return found
      while (!found) {
        // 終了した言語サーバーからは、通知が届かない。上限まで待たない
        if (doc.server.hasExited) throw new ServerExitedError(doc.server.name)
        const rest = deadline - performance.now()
        if (rest <= 0) return undefined
        await doc.server.waitForPublish(rest)
        // 終了した言語サーバーを、上限まで待たない
        if (doc.server.hasExited) throw new ServerExitedError(doc.server.name)
        found = this.accepted(doc)
      }
      // 採った後も、しばらくは後続の通知を待ち、最後に届いたものを返す
      const settleEnd = Math.min(
        performance.now() + this.timings.pushSettleMs,
        deadline
      )
      // 終了した言語サーバーからは、後続が届かない。待たずに、受け取り済みの、今の内容に対する通知を返す
      for (
        let rest = settleEnd - performance.now();
        rest > 0 && !doc.server.hasExited;
      ) {
        await doc.server.waitForPublish(rest)
        found = this.accepted(doc) ?? found
        rest = settleEnd - performance.now()
      }
      return found
    } finally {
      budget.remainingMs -= performance.now() - began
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
    return sortDiagnostics(fromLspAll(doc, report.items))
  }

  private async tsserver(doc: OpenDocument): Promise<Diagnostic[]> {
    const all: Located[] = []
    const toLsp = tsPositionMapper(doc.text)
    for (const command of TS_COMMANDS) {
      const response = await doc.server.request<unknown>(
        "workspace/executeCommand",
        { command: TS_REQUEST, arguments: [command, { file: doc.file }] }
      )
      if (!isObject(response) || !Array.isArray(response.body))
        throw new DiagnosticsError(
          `言語サーバーが、${command} に診断の一覧を返さなかった`
        )
      for (const item of response.body) all.push(readTsserver(toLsp, item))
    }
    return sortDiagnostics(locate(doc, all))
  }
}
