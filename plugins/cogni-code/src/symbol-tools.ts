import { realpath, stat } from "node:fs/promises"
import path from "node:path"
import { z } from "zod"
import { languageIdOf, safeJson } from "./config.js"
import type { Context, OpenDocument } from "./context.js"
import type { Diagnostics } from "./diagnostics.js"
import { JsonRpcError } from "./jsonrpc.js"
import { ServerExitedError } from "./language-server.js"
import {
  hasLineSeparators,
  LineReader,
  locationLines,
  MAX_FILE_BYTES,
  type Position,
  placeText,
  positionText,
  readRange,
  readTargets,
  type Target
} from "./locations.js"
import { locate } from "./position.js"
import { localFileOf, readRegularFile } from "./read-file.js"
import type { Timings } from "./timings.js"
import {
  errorLines,
  headerLines,
  infoOf,
  MAX_LINE_CHARS,
  MAX_OUTPUT_CHARS,
  oneLine,
  serverLabel,
  showPath
} from "./tools.js"
import { isSameOrUnder } from "./workspace.js"

/** 位置を問うツールの入力。列は受け取らない。LSP の位置は UTF-16 で数えるので、AI の数えた列はずれる */
export const POSITION_INPUT = {
  file: z.string().describe("絶対パス"),
  line: z.number().int().min(1).describe("1始まりの行番号"),
  symbol: z
    .string()
    .min(1)
    .max(200)
    .describe("その行にある識別子の文字列。列の代わりに使う"),
  occurrence: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "同じ行に symbol が複数あるとき、左から何番目かを1始まりで指定する。省くと1"
    )
}
export type PositionArgs = {
  file: string
  line: number
  symbol: string
  occurrence?: number
}

const POSITION_NOTE =
  "位置は、file(絶対パス)・line(1始まりの行番号)・symbol(その行にある識別子)で指定する。列は指定しない。同じ行に同じ識別子が複数あるときは、occurrence で左から何番目かを指定する。"

/** 8つのツールの説明文 */
export const DESCRIPTIONS = {
  inspect: [
    "シンボルの型とドキュメント、定義の位置と本文、参照の件数と先頭の20件、実装の位置を、言語サーバーから取って1回で返す。",
    "シンボルを調べるときは、最初にこのツールを使う。hover・definition・references・implementation を別々に呼ぶ必要が無くなる。",
    POSITION_NOTE
  ].join("\n"),
  hover: [
    "シンボルの型とドキュメントを、言語サーバーから取って返す。定義や参照も要るときは、inspect を使う。",
    POSITION_NOTE
  ].join("\n"),
  definition: [
    "シンボルの定義の位置を、言語サーバーから取って返す。型や参照も要るときは、inspect を使う。",
    POSITION_NOTE
  ].join("\n"),
  implementation: [
    "インターフェースや抽象メソッドの実装の位置を、言語サーバーから取って返す。",
    POSITION_NOTE
  ].join("\n"),
  references: [
    "シンボルを参照している位置の一覧を、言語サーバーから取って返す。宣言を含む。200件までを返し、超えたら総数を書く。",
    "名前を変える前や、使われ方を確かめるときに使う。文字列の検索と違い、同じ名前の別のシンボルを含まない。",
    POSITION_NOTE
  ].join("\n"),
  symbols: [
    "ファイルの中のシンボル(関数、クラス、変数など)の階層を、言語サーバーから取って返す。",
    "ファイルの全体を読まずに、構成と、各シンボルの位置を知るために使う。file は絶対パスで指定する。"
  ].join("\n"),
  workspace_symbols: [
    "名前が検索語に一致するシンボルを、ワークスペースの全体から探して返す。100件までを返す。",
    "定義されているファイルが分からないシンボルを探すときに使う。file は、ワークスペースと言語サーバーを決めるためだけに使う。探す言語のファイルを、絶対パスで1つ指定する。"
  ].join("\n"),
  call_hierarchy: [
    "シンボルを呼び出している箇所と、シンボルが呼び出している箇所を、言語サーバーから取って1回で返す。1階層分である。",
    POSITION_NOTE
  ].join("\n")
} satisfies Record<string, string>

/** ツールが使う操作。provider は、capabilities のキー */
type Operation = { tool: string; provider: string }
const HOVER: Operation = { tool: "hover", provider: "hoverProvider" }
const DEFINITION: Operation = {
  tool: "definition",
  provider: "definitionProvider"
}
const IMPLEMENTATION: Operation = {
  tool: "implementation",
  provider: "implementationProvider"
}
const REFERENCES: Operation = {
  tool: "references",
  provider: "referencesProvider"
}

const SYMBOLS: Operation = {
  tool: "symbols",
  provider: "documentSymbolProvider"
}
const WORKSPACE_SYMBOLS: Operation = {
  tool: "workspace_symbols",
  provider: "workspaceSymbolProvider"
}
const CALL_HIERARCHY: Operation = {
  tool: "call_hierarchy",
  provider: "callHierarchyProvider"
}

export const FILE_INPUT = { file: z.string().describe("絶対パス") }
export const WORKSPACE_SYMBOLS_INPUT = {
  file: z
    .string()
    .describe("絶対パス。ワークスペースと言語サーバーを決めるためだけに使う"),
  query: z.string().min(1).max(200).describe("シンボルの名前の検索語")
}

type Call = {
  doc: OpenDocument
  reader: LineReader
  /** 位置を問うツールだけ。LSP の位置 */
  position?: Position
  /** 位置を問うツールだけ。結果に載せる形にした symbol */
  symbol?: string
}
/** fn の結果。retry が真なら、読み込み待ちをやり直して、fn をもう1度だけ呼ぶ */
type Outcome = { lines: string[]; retry?: boolean }

const NOT_READY = "読み込みが終わっておらず、結果が欠けているかもしれない"
/** 通知待ちの言語サーバーで、通知が届かなかった。エラーが無いときに通知を送らない言語サーバーがある */
const NOT_NOTIFIED =
  "診断の通知が届かず、読み込みが終わったかを確かめられない。結果が欠けているかもしれない"
const BUSY = "索引の作成中で、結果が欠けているかもしれない"
const UNSURE_REFERENCES =
  "指定した位置が、参照の結果に含まれていない。別のシンボルの参照か、欠けた結果かもしれない。定義の行を指定して呼び直すと、正しい参照を得られることがある"
const TRUNCATED = "…(出力の上限を超えたので打ち切り)"
const UNSURE_FILES =
  "U+2028・U+2029・CR だけの改行のどれかを含むファイルがある。言語サーバーによって行の数え方が違うので、そのファイルの行と列は「?」と書き、行の内容は添えない"
const UNREAD_FILES =
  "行の内容を読まなかったファイルがある。そのファイルの行と列は、言語サーバーが返した0始まりの値を1始まりにしただけで、確かめていない。列は UTF-16 の位置で、符号位置の数ではない"
const UNSURE_DOCUMENT =
  "この文書は U+2028・U+2029・CR だけの改行のどれかを含む。言語サーバーによって行の数え方が違い、指定した位置を正しく問えないので、答えない。その文字を除くか、改行を LF か CR LF にそろえると、答える"
/** hover の本文の行の上限 */
const MAX_HOVER_LINES = 100
/** hover の本文の1行の上限。符号位置の数 */
const MAX_HOVER_LINE_CHARS = 500
/** hover の本文の合計の上限。文字列の長さ */
const MAX_HOVER_CHARS = 8000
/** hover の本文のうち、行に分ける先頭の長さ。上限の行数と1行の長さから決まる */
const MAX_HOVER_SCAN_CHARS = MAX_HOVER_LINES * (MAX_HOVER_LINE_CHARS * 2 + 2)
/** vtsls が、プロジェクトの読み込み中の hover に付ける印 */
const LOADING = "(loading...)"
/** definition と implementation で返す位置の上限 */
const MAX_TARGETS = 50
/** references で返す位置の上限 */
const MAX_REFERENCES = 200

/** symbols で返すシンボルの上限 */
const MAX_SYMBOLS = 500
/** symbols の字下げで表す階層の上限。これより深い階層は、同じ字下げで書く */
const MAX_SYMBOL_DEPTH = 50
/** workspace_symbols で返すシンボルの上限 */
const MAX_WORKSPACE_SYMBOLS = 100
/** call_hierarchy で返す、呼び出し元と呼び出し先のそれぞれの上限 */
const MAX_CALLS = 100
/** call_hierarchy で返す、1件の呼び出しの位置の上限 */
const MAX_CALL_SITES = 5
/** シンボルの名前の上限。符号位置の数 */
const MAX_NAME_CHARS = 200

/** LSP の SymbolKind の1〜26 */
const SYMBOL_KINDS = [
  "file",
  "module",
  "namespace",
  "package",
  "class",
  "method",
  "property",
  "field",
  "constructor",
  "enum",
  "interface",
  "function",
  "variable",
  "constant",
  "string",
  "number",
  "boolean",
  "array",
  "object",
  "key",
  "null",
  "enum member",
  "struct",
  "event",
  "operator",
  "type parameter"
]

/** 言語サーバーが、シンボルでない値を返した */
class SymbolsError extends Error {
  constructor() {
    super("言語サーバーが、シンボルでない値を返した")
    this.name = "SymbolsError"
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** 種類と名前。言語サーバーが決めた名前で、結果の行を偽装できない形にする */
function symbolLabel(value: Record<string, unknown>): string {
  const kind =
    typeof value.kind === "number"
      ? (SYMBOL_KINDS[value.kind - 1] ?? `kind ${value.kind}`)
      : "kind ?"
  const name =
    typeof value.name === "string" ? oneLine(value.name, MAX_NAME_CHARS) : ""
  const container =
    typeof value.containerName === "string" && value.containerName !== ""
      ? `(${oneLine(value.containerName, MAX_NAME_CHARS)})`
      : ""
  // 名前が無ければ、種類だけを書く
  return `${kind} ${name}${container}`.trimEnd()
}

/** 一覧の見出し。max を超えたら、総数を書く */
const countText = (label: string, total: number, max: number): string =>
  total > max ? `${label} ${max}件を表示(全${total}件)` : `${label} ${total}件`

/** シンボルの位置。uri と、range が無ければ undefined の at */
type Spot = { uri: string; at: Position | undefined }

/** DocumentSymbol・SymbolInformation・WorkspaceSymbol・CallHierarchyItem の位置を読む */
function spotOf(value: Record<string, unknown>, uri: string): Spot {
  if (isObject(value.location)) {
    if (typeof value.location.uri !== "string") throw new SymbolsError()
    return {
      uri: value.location.uri,
      at:
        value.location.range === undefined
          ? undefined
          : readRange(value.location.range).start
    }
  }
  return {
    uri: typeof value.uri === "string" ? value.uri : uri,
    at: readRange(value.selectionRange ?? value.range).start
  }
}

/** `<位置> <種類> <名前>` の1行 */
async function symbolLine(
  call: Call,
  value: unknown,
  uri: string
): Promise<string> {
  if (!isObject(value)) throw new SymbolsError()
  const spot = spotOf(value, uri)
  const position = spot.at
    ? await positionText(call.reader, spot.uri, spot.at)
    : await placeText(call.reader, spot.uri)
  return `${position} ${symbolLabel(value)}`
}

/** inspect で返す参照の上限 */
const MAX_INSPECT_REFERENCES = 20
/** inspect で返す定義の本文の行の上限 */
const MAX_BODY_LINES = 40
/** 行の内容のうち、整形のために処理する先頭の長さ */
const SCAN_CHARS = 65_536

/**
 * 定義の位置と、その本文。
 * 本文は、言語サーバーが定義の全体の範囲(full)を返したときはその範囲を、返さなかったときは定義の行から、上限の行数まで返す。
 * 字下げを保ち、各行の先頭に「    | 」を付ける。ファイルの内容で、打ち切りの行などの、結果のほかの行を偽装できなくする
 */
async function definitionBody(call: Call, target: Target): Promise<string[]> {
  const head = await positionText(call.reader, target.uri, target.range.start)
  const { path: file, lines, unsure } = await call.reader.read(target.uri)
  // 行を確かめられないファイルの本文は、載せない
  if (file === undefined || !lines || unsure) return [head]
  // ファイルが改行で終わるとき、最後の空の要素は、行に数えない
  const count = lines.at(-1) === "" ? lines.length - 1 : lines.length
  const start = (target.full ?? target.range).start.line
  const end = target.full
    ? Math.min(target.full.end.line, count - 1)
    : count - 1
  if (start > end) return [head]
  const total = end - start + 1
  const out = [head]
  for (let i = start; i < start + Math.min(total, MAX_BODY_LINES); i++)
    out.push(
      // タブの字下げは、空白4つにする。oneLine は、制御文字の連続を空白1つにする
      `    | ${oneLine(lines[i].slice(0, SCAN_CHARS).replaceAll("\t", "    "), MAX_LINE_CHARS).trimEnd()}`
    )
  if (!target.full)
    out.push(
      `    …(定義の範囲は分からない。定義の行から最大${MAX_BODY_LINES}行を載せた)`
    )
  else if (total > MAX_BODY_LINES)
    out.push(`    …(${MAX_BODY_LINES}行で打ち切り。全${total}行)`)
  return out
}

/** inspect が返す4つの部分の、見出しと操作。この順に並べる */
const INSPECT_PARTS: [string, Operation][] = [
  ["型とドキュメント", HOVER],
  ["定義", DEFINITION],
  ["参照", REFERENCES],
  ["実装", IMPLEMENTATION]
]

/** 対応の有無。initialize の応答の capabilities で判定する */
function supports(doc: OpenDocument, operation: Operation): boolean {
  const capabilities = doc.server.capabilities as Record<string, unknown>
  return Boolean(capabilities[operation.provider])
}

function unsupported(doc: OpenDocument, operation: Operation): string {
  return `言語サーバー ${serverLabel(doc.server.definition)} は ${operation.tool} に対応していない`
}

/**
 * 結果の一部が失敗したときの1行。言語サーバーが終了していたら、呼び出しの全体をエラーにする。
 * 終了した言語サーバーからは、残りの部分も取れない
 */
function failedPart(label: string, reason: unknown): string {
  if (reason instanceof ServerExitedError) throw reason
  const message = reason instanceof Error ? reason.message : String(reason)
  return `${label}: エラー: ${oneLine(message, 500)}`
}

/** 行の合計が上限を超える手前で止め、打ち切った旨を足す */
function capped(lines: string[]): string {
  const kept: string[] = []
  let total = 0
  for (const line of lines) {
    if (total + line.length + 1 > MAX_OUTPUT_CHARS) {
      kept.push(TRUNCATED)
      break
    }
    kept.push(line)
    total += line.length + 1
  }
  return kept.join("\n")
}

/** hover の contents を、本文の文字列にする。文字列・{ value }・その配列のどれでも読む */
function hoverText(result: unknown): string {
  const contents = (result as { contents?: unknown } | null)?.contents
  const one = (value: unknown): string => {
    if (typeof value === "string") return value
    const text = (value as { value?: unknown } | null)?.value
    return typeof text === "string" ? text : ""
  }
  return (Array.isArray(contents) ? contents.map(one) : [one(contents)])
    .filter((text) => text !== "")
    .join("\n")
}

/** 複数行の本文を、印を付けた行にする。言語サーバーが返した文面で、別の行を偽装できなくする */
function quoted(text: string): string[] {
  // 巨大な本文の全体を分けないよう、先に、載せ得る長さで切る
  const scanned = text.slice(0, MAX_HOVER_SCAN_CHARS)
  // 行を分ける文字で分ける。残りの制御文字は、oneLine が空白にする
  const all = scanned.split(/\r\n|[\n\r\v\f\x85\p{Zl}\p{Zp}]/u)
  const lines: string[] = []
  // 本文の合計を、文字列の長さで数える。結果の合計の上限と同じ数え方である。
  // 符号位置で数えると、絵文字の多い本文だけで、結果の合計の上限を使い切れる
  let total = 0
  let cut = all.length > MAX_HOVER_LINES || text.length > scanned.length
  for (const line of all.slice(0, MAX_HOVER_LINES)) {
    const shown = `  | ${oneLine(line, MAX_HOVER_LINE_CHARS)}`
    // 行をつなぐ改行も数える
    if (total + shown.length + 1 > MAX_HOVER_CHARS) {
      cut = true
      break
    }
    lines.push(shown)
    total += shown.length + 1
  }
  if (cut) lines.push("  …(打ち切り)")
  return lines
}

/** targets のどれかの範囲が、指定した位置を含むか */
async function includesPosition(
  call: Call,
  targets: Target[]
): Promise<boolean> {
  const at = call.position ?? { line: 0, character: 0 }
  const reaches = (a: Position, b: Position) =>
    a.line < b.line || (a.line === b.line && a.character <= b.character)
  for (const { uri, range } of targets)
    if (
      reaches(range.start, at) &&
      reaches(at, range.end) &&
      (await inDocument(call, uri))
    )
      return true
  return false
}

/** uri が、対象の文書を指すか。URI の表記の違いとリンクは、LineReader が吸収する */
const inDocument = async (call: Call, uri: string): Promise<boolean> =>
  (await call.reader.read(uri)).path === call.doc.file

/**
 * 定義のある文書の URI で fn を呼ぶ。開いていない文書への要求にエラーを返す言語サーバーがあるので、開いていなければ、fn の間だけ開く。
 * 開いたままにすると、次にその文書を調べる呼び出しが、変更の通知と、読み込みの待ちを飛ばす。
 * 読んでよいディレクトリの外の文書と、大きすぎる文書は、開かずに undefined を返す
 */
async function withDefinition<T>(
  call: Call,
  uri: string,
  fn: (uri: string) => Promise<T>
): Promise<T | undefined> {
  const { doc } = call
  if (await inDocument(call, uri)) return fn(doc.uri)
  const file = localFileOf(uri, doc.file)
  if (file === undefined) return undefined
  const real = await realpath(file)
  if (
    !doc.readableDirs.some((dir) => isSameOrUnder(real, dir)) ||
    (await stat(real)).size > MAX_FILE_BYTES
  )
    return undefined
  const languageId = languageIdOf(doc.server.definition, real)
  const text = await readRegularFile(real)
  const wasOpen = doc.server.documentState(real) !== undefined
  try {
    return await fn((await doc.server.sync(real, languageId, text)).uri)
  } finally {
    if (!wasOpen && !doc.server.hasExited) doc.server.closeDocument(real)
  }
}

/** 位置の一覧を、見出しと、位置ごとの行にする。max を超えたら、総数を書く */
async function listed(
  call: Call,
  label: string,
  targets: Target[],
  max: number
): Promise<string[]> {
  const head =
    targets.length > max
      ? `${label} ${max}件を表示(全${targets.length}件)`
      : `${label} ${targets.length}件`
  const lines = [head]
  for (const target of targets.slice(0, max))
    lines.push(...(await locationLines(call.reader, target)))
  return lines
}

export class SymbolTools {
  constructor(
    private readonly context: Context,
    private readonly diagnostics: Diagnostics,
    private readonly timings: Timings
  ) {}

  /**
   * ファイルを開き、位置を求め、読み込みを待ってから fn を呼ぶ。結果の先頭に、見出しと注記を置く。
   * 位置を求められないときと、required のどれにも対応していないときは、言語サーバーへリクエストを送らない。診断も要求しない。
   * 文書を開く通知と、変わったファイルの通知は、その前に送っている
   */
  private async run(
    file: string,
    at: PositionArgs | undefined,
    required: Operation[],
    fn: (call: Call, second: boolean) => Promise<Outcome>,
    /** required のどれにも対応していないときに返す行。省くと、先頭の操作の1行 */
    whenUnsupported?: (doc: OpenDocument) => string[]
  ): Promise<string> {
    if (!path.isAbsolute(file))
      return [
        showPath(file),
        ...errorLines(new Error("絶対パスで指定する"))
      ].join("\n")
    try {
      return await this.context.withDocument(file, async (doc) => {
        const header = headerLines(infoOf(doc))
        const notes: string[] = []
        const call: Call = { doc, reader: new LineReader(doc) }
        if (at) {
          // 実測では、vtsls が、U+2028 の後ろの行を1行ずれて数え、別のシンボルの結果を返した。
          // gopls・rust-analyzer・clangd は、CR だけの改行の後ろの行で、隣の行のシンボルの結果を返した。
          // 見出しは指定した位置のまま、中身が別のシンボルになるので、注記では済まない。
          // 行と識別子の照合より前に確かめる。呼び出し元が数えた行は、こちらの行とずれているかもしれない
          if (hasLineSeparators(doc.text)) throw new Error(UNSURE_DOCUMENT)
          const found = locate(
            doc.lines,
            at.line,
            at.symbol,
            at.occurrence,
            doc.languageId
          )
          call.position = found.position
          call.symbol = safeJson(at.symbol)
          if (at.occurrence === undefined && found.matches > 1)
            notes.push(
              `${at.line}行目に ${call.symbol} が${found.matches}件あった。左端を使った`
            )
        }
        if (!required.some((op) => supports(doc, op)))
          return capped([
            ...header,
            ...(whenUnsupported?.(doc) ?? [unsupported(doc, required[0])])
          ])
        // 通知待ちに使う時間は、呼び出しごとに数える
        const budget = { remainingMs: this.timings.pushBudgetMs }
        let primed = await this.diagnostics.prime(doc, budget)
        let outcome = await fn(call, false)
        if (outcome.retry) {
          primed = await this.diagnostics.prime(doc, budget)
          // 1回目の結果は捨てる。1回目に書いた位置の印を、2回目の結果の注記に残さない
          call.reader.resetNotes()
          outcome = await fn(call, true)
        }
        if (outcome.retry || (!primed.ready && primed.method !== "push"))
          notes.push(NOT_READY)
        else if (!primed.ready) notes.push(NOT_NOTIFIED)
        if (doc.server.isBusy()) notes.push(BUSY)
        if (call.reader.wroteUnsure) notes.push(UNSURE_FILES)
        if (call.reader.wroteUnread) notes.push(UNREAD_FILES)
        return capped([...header, ...notes, ...outcome.lines])
      })
    } catch (err) {
      // 言語サーバーを得た後のエラーには、どの言語サーバーかを添える
      const info = this.context.documentInfoOf(err)
      return capped([
        ...(info ? headerLines(info) : [showPath(file)]),
        ...errorLines(err)
      ])
    }
  }

  /** 位置のリクエストの引数 */
  private at(call: Call): {
    textDocument: { uri: string }
    position: Position
  } {
    return {
      textDocument: { uri: call.doc.uri },
      position: call.position ?? { line: 0, character: 0 }
    }
  }

  private async hoverLines(call: Call): Promise<Outcome & { empty?: boolean }> {
    const text = hoverText(
      await call.doc.server.request<unknown>(
        "textDocument/hover",
        this.at(call)
      )
    )
    if (text.trim() === "")
      return { lines: [`${call.symbol} の情報は無い`], empty: true }
    // 先頭と末尾の空の行は、載せない。先頭の行の字下げは残す
    const trimmed = text.replace(/^(?:[^\S\n]*\n)+/, "").trimEnd()
    return { lines: quoted(trimmed), retry: text.includes(LOADING) }
  }

  hover(args: PositionArgs): Promise<string> {
    return this.run(args.file, args, [HOVER], async (call) => {
      const outcome = await this.hoverLines(call)
      if (outcome.empty) return outcome
      const head = `hover ${await positionText(
        call.reader,
        call.doc.uri,
        call.position ?? { line: 0, character: 0 }
      )}`
      return { lines: [head, ...outcome.lines], retry: outcome.retry }
    })
  }

  /**
   * 参照の位置。宣言も含める。
   * 正しい結果は、指定した位置そのものを含む。含まなければ、定義の位置から1度だけ求め直す。
   * terraform-ls は、使っている位置から求めると、その式を囲む属性の参照を返す(#708)。
   * 求め直しても含まなければ、最初の結果を返し、unsure を真にする
   */
  private async findReferences(
    call: Call,
    definitions: () => Promise<Target[]>
  ): Promise<{ targets: Target[]; unsure: boolean }> {
    const { server } = call.doc
    const ask = async (at: ReturnType<SymbolTools["at"]>) =>
      readTargets(
        await server.request<unknown>("textDocument/references", {
          ...at,
          context: { includeDeclaration: true }
        })
      )
    const targets = await ask(this.at(call))
    if (
      !supports(call.doc, DEFINITION) ||
      (await includesPosition(call, targets))
    )
      return { targets, unsure: false }
    try {
      const [definition] = await definitions().catch((err: unknown) => {
        // 定義が無いことを、エラーで返す言語サーバーがある。terraform-ls は、定義の行から求めると、エラーを返す
        if (err instanceof JsonRpcError) return []
        throw err
      })
      if (!definition) return { targets, unsure: false }
      const position = definition.range.start
      // 定義の行から呼ばれた。宣言を結果に含めない言語サーバーでは、指定した位置が無くても正しい
      if (
        position.line === call.position?.line &&
        (await inDocument(call, definition.uri))
      )
        return { targets, unsure: false }
      const again = await withDefinition(call, definition.uri, (uri) =>
        ask({ textDocument: { uri }, position })
      )
      if (again && (await includesPosition(call, again)))
        return { targets: again, unsure: false }
    } catch (err) {
      // 求め直しの失敗で、最初の結果を捨てない
      if (err instanceof ServerExitedError) throw err
    }
    return { targets, unsure: true }
  }

  /** 位置の一覧を返すツール */
  private targets(
    args: PositionArgs,
    operation: Operation,
    method: string,
    label: string,
    max: number
  ): Promise<string> {
    return this.run(args.file, args, [operation], async (call) => {
      const targets = readTargets(
        await call.doc.server.request<unknown>(method, this.at(call))
      )
      if (targets.length === 0)
        return { lines: [`${call.symbol} の${label}は見つからない`] }
      return { lines: await listed(call, label, targets, max) }
    })
  }

  definition(args: PositionArgs): Promise<string> {
    return this.targets(
      args,
      DEFINITION,
      "textDocument/definition",
      "定義",
      MAX_TARGETS
    )
  }

  implementation(args: PositionArgs): Promise<string> {
    return this.targets(
      args,
      IMPLEMENTATION,
      "textDocument/implementation",
      "実装",
      MAX_TARGETS
    )
  }

  references(args: PositionArgs): Promise<string> {
    return this.run(args.file, args, [REFERENCES], async (call) => {
      const { targets, unsure } = await this.findReferences(call, async () =>
        readTargets(
          await call.doc.server.request<unknown>(
            "textDocument/definition",
            this.at(call)
          )
        )
      )
      const note = unsure ? [UNSURE_REFERENCES] : []
      if (targets.length === 0)
        return { lines: [`${call.symbol} の参照は見つからない`, ...note] }
      const [head, ...rest] = await listed(
        call,
        "参照",
        targets,
        MAX_REFERENCES
      )
      return { lines: [head, ...note, ...rest] }
    })
  }

  symbols(args: { file: string }): Promise<string> {
    return this.run(args.file, undefined, [SYMBOLS], async (call) => {
      const result = await call.doc.server.request<unknown>(
        "textDocument/documentSymbol",
        { textDocument: { uri: call.doc.uri } }
      )
      if (result === null || result === undefined)
        return { lines: ["シンボルは無い"] }
      if (!Array.isArray(result)) throw new SymbolsError()
      // 階層をたどる順(親、その子、次の親)に並べる
      const flat: { value: unknown; depth: number }[] = []
      // 再帰を使わない。深い入れ子の応答で、スタックがあふれる
      const stack: { value: unknown; depth: number }[] = result
        .map((value) => ({ value, depth: 0 }))
        .reverse()
      for (let next = stack.pop(); next; next = stack.pop()) {
        flat.push(next)
        const children = isObject(next.value) ? next.value.children : undefined
        if (!Array.isArray(children)) continue
        for (let i = children.length - 1; i >= 0; i--)
          stack.push({ value: children[i], depth: next.depth + 1 })
      }
      if (flat.length === 0) return { lines: ["シンボルは無い"] }
      const lines = [countText("シンボル", flat.length, MAX_SYMBOLS)]
      for (const { value, depth } of flat.slice(0, MAX_SYMBOLS))
        lines.push(
          `${"  ".repeat(Math.min(depth, MAX_SYMBOL_DEPTH))}${await symbolLine(call, value, call.doc.uri)}`
        )
      return { lines }
    })
  }

  workspaceSymbols(args: { file: string; query: string }): Promise<string> {
    const query = safeJson(args.query)
    return this.run(args.file, undefined, [WORKSPACE_SYMBOLS], async (call) => {
      const result = await call.doc.server.request<unknown>(
        "workspace/symbol",
        { query: args.query }
      )
      if (result !== null && result !== undefined && !Array.isArray(result))
        throw new SymbolsError()
      const all = result ?? []
      if (all.length === 0)
        return { lines: [`${query} に一致するシンボルは見つからない`] }
      const lines = [
        countText(
          `${query} に一致するシンボル`,
          all.length,
          MAX_WORKSPACE_SYMBOLS
        )
      ]
      for (const value of all.slice(0, MAX_WORKSPACE_SYMBOLS))
        lines.push(await symbolLine(call, value, call.doc.uri))
      return { lines }
    })
  }

  /**
   * 呼び出し元か呼び出し先の一覧。
   * 呼び出しの位置(fromRanges)は、どちらも呼び出す方の文書の中の範囲である。
   * 呼び出し元では from の文書、呼び出し先では、問い合わせた項目の文書を指す
   */
  private async calls(
    call: Call,
    label: string,
    key: "from" | "to",
    itemUri: string,
    result: unknown
  ): Promise<string[]> {
    if (result !== null && result !== undefined && !Array.isArray(result))
      throw new SymbolsError()
    const all = result ?? []
    const lines = [countText(label, all.length, MAX_CALLS)]
    for (const entry of all.slice(0, MAX_CALLS)) {
      if (!isObject(entry) || !isObject(entry[key])) throw new SymbolsError()
      const symbol = entry[key]
      lines.push(await symbolLine(call, symbol, itemUri))
      // 始まりが同じ範囲を、1度だけ書く。実測では、tsc が、同じ呼び出しに範囲を2つ返す
      const seen = new Set<string>()
      const sites = (
        Array.isArray(entry.fromRanges) ? entry.fromRanges : []
      ).filter((site) => {
        const { start } = readRange(site)
        const at = `${start.line}:${start.character}`
        if (seen.has(at)) return false
        seen.add(at)
        return true
      })
      if (sites.length === 0) continue
      const uri =
        key === "from" && typeof symbol.uri === "string" ? symbol.uri : itemUri
      lines.push("    呼び出しの位置")
      for (const site of sites.slice(0, MAX_CALL_SITES)) {
        const found = await locationLines(call.reader, {
          uri,
          range: readRange(site)
        })
        lines.push(...found.map((line) => `    ${line}`))
      }
      if (sites.length > MAX_CALL_SITES)
        lines.push(`    …ほか${sites.length - MAX_CALL_SITES}件`)
    }
    return lines
  }

  callHierarchy(args: PositionArgs): Promise<string> {
    return this.run(args.file, args, [CALL_HIERARCHY], async (call) => {
      const { server } = call.doc
      const prepared = await server.request<unknown>(
        "textDocument/prepareCallHierarchy",
        this.at(call)
      )
      const items = Array.isArray(prepared) ? prepared : []
      const item = items[0]
      if (!isObject(item))
        return { lines: [`${call.symbol} の呼び出しの階層は取れない`] }
      const itemUri = typeof item.uri === "string" ? item.uri : call.doc.uri
      const lines: string[] = []
      if (items.length > 1)
        lines.push(
          `呼び出しの階層の項目が${items.length}件あった。先頭を使った`
        )
      // 呼び出し元と呼び出し先を、並列に取る。一方の失敗で、もう一方を捨てない
      const parts = [
        ["呼び出し元", "from", "callHierarchy/incomingCalls"],
        ["呼び出し先", "to", "callHierarchy/outgoingCalls"]
      ] as const
      const settled = await Promise.allSettled(
        parts.map(async ([label, key, method]) =>
          this.calls(
            call,
            label,
            key,
            itemUri,
            await server.request<unknown>(method, { item })
          )
        )
      )
      for (const [index, result] of settled.entries()) {
        if (result.status === "fulfilled") lines.push(...result.value)
        else lines.push(failedPart(parts[index][0], result.reason))
      }
      return { lines }
    })
  }

  /**
   * 型とドキュメント、定義の位置と本文、参照、実装を、1回で返す。
   * 4つのリクエストを並列に送る。参照だけは、定義の位置から求め直すことがある。一部が失敗したときと、言語サーバーが対応しないときは、その部分に理由を書き、残りを返す
   */
  inspect(args: PositionArgs): Promise<string> {
    return this.run(
      args.file,
      args,
      INSPECT_PARTS.map(([, operation]) => operation),
      async (call) => {
        const { doc } = call
        const ask = async (method: string) =>
          readTargets(await doc.server.request<unknown>(method, this.at(call)))
        // 定義は、参照の求め直しにも使う。要求は1度だけ送る
        let asked: Promise<Target[]> | undefined
        const definitions = () => (asked ??= ask("textDocument/definition"))
        let retry = false
        const parts: [string, Operation, () => Promise<string[]>][] = [
          [
            "型とドキュメント",
            HOVER,
            async () => {
              const hover = await this.hoverLines(call)
              retry = hover.retry === true
              return hover.empty
                ? ["型とドキュメント: 情報は無い"]
                : ["型とドキュメント", ...hover.lines]
            }
          ],
          [
            "定義",
            DEFINITION,
            async () => {
              const targets = await definitions()
              if (targets.length === 0)
                return [`${call.symbol} の定義は見つからない`]
              const lines = [countText("定義", targets.length, MAX_TARGETS)]
              // 本文は、先頭の1件にだけ添える
              lines.push(...(await definitionBody(call, targets[0])))
              for (const target of targets.slice(1, MAX_TARGETS))
                lines.push(...(await locationLines(call.reader, target)))
              return lines
            }
          ],
          [
            "参照",
            REFERENCES,
            async () => {
              const { targets, unsure } = await this.findReferences(
                call,
                definitions
              )
              const note = unsure ? [UNSURE_REFERENCES] : []
              if (targets.length === 0)
                return [`${call.symbol} の参照は見つからない`, ...note]
              const shown = targets.slice(0, MAX_INSPECT_REFERENCES)
              const lines = [
                targets.length > shown.length
                  ? `参照 ${targets.length}件(先頭の${shown.length}件)`
                  : `参照 ${targets.length}件`,
                ...note
              ]
              for (const target of shown)
                lines.push(...(await locationLines(call.reader, target)))
              return lines
            }
          ],
          [
            "実装",
            IMPLEMENTATION,
            async () => {
              const targets = await ask("textDocument/implementation")
              if (targets.length === 0)
                return [`${call.symbol} の実装は見つからない`]
              return listed(call, "実装", targets, MAX_TARGETS)
            }
          ]
        ]
        const settled = await Promise.allSettled(
          parts.map(([label, operation, work]) =>
            supports(doc, operation)
              ? work()
              : Promise.resolve([`${label}: ${unsupported(doc, operation)}`])
          )
        )
        const lines: string[] = []
        for (const [index, result] of settled.entries()) {
          if (result.status === "fulfilled") lines.push(...result.value)
          else lines.push(failedPart(parts[index][0], result.reason))
        }
        return { lines, retry }
      },
      // どれにも対応しない言語サーバーには、診断も要求しない
      (doc) =>
        INSPECT_PARTS.map(
          ([label, operation]) => `${label}: ${unsupported(doc, operation)}`
        )
    )
  }
}
