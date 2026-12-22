import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import path from "node:path"
import { shortJson } from "./config.js"
import type { OpenDocument } from "./context.js"
import { columnOf } from "./position.js"
import { localFileOf } from "./read-file.js"
import { MAX_LINE_CHARS, oneLine, showPath } from "./tools.js"
import { isSameOrUnder } from "./workspace.js"

export type Position = { line: number; character: number }
export type Range = { start: Position; end: Position }
/** uri と、選択の範囲。full は、定義の全体の範囲(LocationLink の targetRange) */
export type Target = { uri: string; range: Range; full?: Range }

/** 言語サーバーが、位置でない値を返した */
export class LocationsError extends Error {
  constructor() {
    super("言語サーバーが、位置でない値を返した")
    this.name = "LocationsError"
  }
}

/** 行の内容を読むファイルの数の上限。1回の呼び出しごと */
const MAX_FILES = 100
/** 行の内容を読むファイルの大きさの上限 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024
/** 1回の呼び出しで、行の内容のために読むバイト数の合計の上限 */
const MAX_TOTAL_BYTES = 8 * 1024 * 1024
/** URI を載せるときの上限 */
const MAX_URI_CHARS = 500
/** パスを載せるときの上限 */
const MAX_PATH_CHARS = 1000
/** 行の内容のうち、整形のために処理する先頭の長さ */
const SCAN_CHARS = 65_536
const LINE_SEPARATOR = 0x2028
const PARAGRAPH_SEPARATOR = 0x2029
const BYTE_ORDER_MARK = 0xfeff

const CARRIAGE_RETURN = 0x0d
const LINE_FEED = 0x0a

/**
 * text が、U+2028・U+2029・CR だけの改行(LF が続かない CR)のどれかを含むか。
 * 実測では、tsserver が U+2028 と U+2029 を行の区切りに数える。
 * gopls と rust-analyzer は、CR だけの改行を数えない。clangd は、返す位置では数え、受け取る位置では数えない。
 * CR LF・CR・LF で数えた行と、言語サーバーの行がずれる
 */
export function hasLineSeparators(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === LINE_SEPARATOR || code === PARAGRAPH_SEPARATOR) return true
    if (code === CARRIAGE_RETURN && text.charCodeAt(i + 1) !== LINE_FEED)
      return true
  }
  return false
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** 0以上の、安全な整数。言語サーバーが返した巨大な数や小数を、位置として扱わない */
const isIndex = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0

function readPosition(value: unknown): Position {
  if (!isObject(value) || !isIndex(value.line) || !isIndex(value.character))
    throw new LocationsError()
  return { line: value.line, character: value.character }
}

/** 形を確かめて Range にする。違えば LocationsError */
export function readRange(value: unknown): Range {
  if (!isObject(value)) throw new LocationsError()
  return { start: readPosition(value.start), end: readPosition(value.end) }
}

function readTarget(value: unknown): Target {
  if (!isObject(value)) throw new LocationsError()
  // LocationLink
  if (typeof value.targetUri === "string")
    return {
      uri: value.targetUri,
      range: readRange(value.targetSelectionRange),
      full: readRange(value.targetRange)
    }
  if (typeof value.uri !== "string") throw new LocationsError()
  return { uri: value.uri, range: readRange(value.range) }
}

/** Location・Location[]・LocationLink[]・null を、Target の配列にする。形が違えば LocationsError */
export function readTargets(value: unknown): Target[] {
  if (value === null || value === undefined) return []
  if (Array.isArray(value)) return value.map(readTarget)
  return [readTarget(value)]
}

/** 読んだファイル。unsure が真なら、言語サーバーの行と、こちらの行がずれているかもしれない */
type FileLines = { lines: string[]; unsure: boolean }
type Read = {
  /** file: でない URI は undefined */
  path: string | undefined
  /** 読めないファイルと、上限を超えたファイルは undefined */
  lines: string[] | undefined
  unsure: boolean
}

/**
 * 1回の呼び出しの中で、ファイルの行を読んで覚える。
 * 対象の文書は、同期に使った内容(doc.lines)を使い、ディスクから読み直さない。
 * ほかのファイルは、言語サーバーが返した位置のファイルなので、許可ディレクトリの外でも読む。
 * ただし、読んでよいディレクトリ(doc.readableDirs)と依存パッケージの外は、リンクを通らない、言語サーバーの言語の拡張子のファイルに限る。
 * 信頼しないリポジトリが、~/.aws/credentials などを指すリンクを置けるので、行の内容が結果に入る。
 * 読むのは、通常のファイルで、上限までの大きさのものに限る
 */
export class LineReader {
  /** URI から、パスと行を引く */
  private readonly byUri = new Map<string, Promise<Read>>()
  /** パスから、読んだ行を引く。書き方の違う URI が、同じファイルを何度も読ませない */
  private readonly byPath = new Map<
    string,
    Promise<FileLines | "document" | undefined>
  >()
  /** 読むバイト数の残り。同時に読むファイルも数えるよう、読む前に引く */
  private readonly budget = { remaining: MAX_TOTAL_BYTES }
  private readonly own: FileLines
  private sawUnsure = false
  private sawUnread = false

  constructor(private readonly doc: OpenDocument) {
    this.own = { lines: doc.lines, unsure: hasLineSeparators(doc.text) }
  }

  /** 行と列を確かめられないファイルの位置を、結果に書いたか */
  get wroteUnsure(): boolean {
    return this.sawUnsure
  }

  /**
   * 行の内容を読まなかったファイルの位置を、結果に書いたか。
   * 読まなかったファイルは、U+2028・U+2029・CR だけの改行を含むかを確かめられない
   */
  get wroteUnread(): boolean {
    return this.sawUnread
  }

  /** 印だけを消す。読んだ結果と、読む量の残りは持ち越す */
  resetNotes(): void {
    this.sawUnsure = false
    this.sawUnread = false
  }

  /** 行の内容を読まなかったファイルの位置を、結果に書いた */
  noteUnread(): void {
    this.sawUnread = true
  }

  /** 行と列を確かめられないファイルの位置を、結果に書いた */
  noteUnsure(): void {
    this.sawUnsure = true
  }

  read(uri: string): Promise<Read> {
    let reading = this.byUri.get(uri)
    if (!reading) {
      reading = this.load(uri)
      this.byUri.set(uri, reading)
    }
    return reading
  }

  private document(): Read {
    return { path: this.doc.file, ...this.own }
  }

  private async load(uri: string): Promise<Read> {
    if (uri === this.doc.uri) return this.document()
    const file = localFileOf(uri, this.doc.file)
    if (file === undefined)
      return { path: undefined, lines: undefined, unsure: false }
    if (file === this.doc.file) return this.document()
    let reading = this.byPath.get(file)
    if (!reading) {
      reading = this.readOther(file)
      this.byPath.set(file, reading)
    }
    const read = await reading
    // リンクを通って対象の文書を指す URI は、対象の文書として扱う
    if (read === "document") return this.document()
    return read
      ? { path: file, ...read }
      : { path: file, lines: undefined, unsure: false }
  }

  /** 対象の文書でないファイルを読む。対象の文書を指すリンクなら "document" を返す */
  private async readOther(
    file: string
  ): Promise<FileLines | "document" | undefined> {
    const real = await realpath(file).catch(() => undefined)
    if (real === this.doc.file) return "document"
    // OS の状態を見せるファイルは読まない。/proc/self/environ は、このプロセスの環境変数である
    if (real === undefined || PSEUDO_FILESYSTEM.test(real)) return undefined
    if (!this.mayRead(real)) {
      // 表記だけが違うパス(大文字と小文字、ドライブ文字、重なった区切り)は、realpath と文字列が違っても、リンクを通っていない
      if (await passesLink(file)) return undefined
      // tsserver は、node_modules のリンクを実体のパスに直して返すので、リンクを通らない外の位置にも、リンク先が来る。
      // 外は、言語サーバーの言語の拡張子のファイルだけを読む。認証情報のファイル(~/.aws/credentials、gcloud の JSON)を読まない
      if (!this.isSource(real)) return undefined
    }
    if (this.byPath.size > MAX_FILES) return undefined
    let text = await readText(real, this.budget)
    if (text === undefined) return undefined
    // 実測では、vtsls が、ディスクから読むファイルの BOM を除いて、位置を数える
    if (text.charCodeAt(0) === BYTE_ORDER_MARK) text = text.slice(1)
    return { lines: text.split(/\r\n|\r|\n/), unsure: hasLineSeparators(text) }
  }

  /**
   * real が、言語サーバーの言語の拡張子か、C の系統の言語サーバーならヘッダーの拡張子を持つか。大文字と小文字を区別しない。
   * clangd と sourcekit-lsp は、定義の拡張子に無いヘッダー(libstdc++ の bits/vector.tcc など)の位置も返す
   */
  private isSource(real: string): boolean {
    const ext = path.extname(real).toLowerCase()
    const known = Object.keys(
      this.doc.server.definition.extensionToLanguage
    ).map((key) => key.toLowerCase())
    // ヘッダーの拡張子は、C の系統の言語サーバーだけに当てる。PHP の .inc は、データベースのパスワードを書く慣習がある
    const headers = known.some((key) => HEADER_USERS.has(key))
    return known.includes(ext) || (headers && HEADER_EXTENSIONS.has(ext))
  }

  /** real が、拡張子とリンクの有無に関係なく、行を読んでよい場所にあるか */
  private mayRead(real: string): boolean {
    return (
      DEPENDENCY.test(real) ||
      this.doc.readableDirs.some((dir) => isSameOrUnder(real, dir))
    )
  }
}

/**
 * file から上の要素のどれかが、シンボリックリンク(Windows ではジャンクションも)か。
 * 確かめられない要素は、リンクとして扱う
 */
async function passesLink(file: string): Promise<boolean> {
  for (let at = file; ; at = path.dirname(at)) {
    const stat = await lstat(at).catch(() => undefined)
    if (stat === undefined || stat.isSymbolicLink()) return true
    if (path.dirname(at) === at) return false
  }
}

/**
 * 依存パッケージの場所。pnpm は、node_modules のリンクの先を node_modules/.pnpm に置く。
 * npm で全体に入れた typescript など、リンクを通って届く型定義も node_modules の中にある
 */
const DEPENDENCY = /[\\/]node_modules[\\/]/

/** C の系統のヘッダーと、ヘッダーから読み込む実装の拡張子 */
const HEADER_EXTENSIONS = new Set([
  ".h",
  ".hh",
  ".hpp",
  ".hxx",
  ".inc",
  ".inl",
  ".ipp",
  ".tcc",
  ".tpp"
])

/** ヘッダーの位置を返す、C の系統の言語の拡張子。Swift は、C の API の定義として SDK のヘッダーを返す */
const HEADER_USERS = new Set([
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".cxx",
  ".hpp",
  ".m",
  ".mm",
  ".swift"
])

/** OS が、プロセスや機器の状態を見せるために置くファイルの場所 */
const PSEUDO_FILESYSTEM = /^\/(?:proc|sys|dev)(?:\/|$)/

/** 通常のファイルを、上限までの大きさなら読む。読めなければ undefined */
async function readText(
  file: string,
  budget: { remaining: number }
): Promise<string | undefined> {
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    // FIFO を開いても止まらないよう、ブロックしない指定で開く
    handle = await open(
      file,
      constants.O_RDONLY |
        (constants.O_NONBLOCK ?? 0) |
        (constants.O_NOCTTY ?? 0)
    )
    const stat = await handle.stat()
    if (
      !stat.isFile() ||
      stat.size > Math.min(MAX_FILE_BYTES, budget.remaining)
    )
      return undefined
    // 読む前に、大きさの分を引く。同時に読むほかのファイルが、同じ残りを見ない
    budget.remaining -= stat.size
    const buffer = Buffer.alloc(stat.size + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        length,
        buffer.length - length,
        length
      )
      if (bytesRead === 0) break
      length += bytesRead
    }
    // 確かめた後に伸びたファイルは、読まなかったものとして扱う
    if (length > stat.size) return undefined
    return buffer.toString("utf8", 0, length)
  } catch {
    return undefined
  } finally {
    await handle?.close().catch(() => {})
  }
}

/**
 * file: でない URI を、結果に載せる形にする。
 * 言語サーバーが決めた文字列なので、固定の語を先に置き、JSON の形にする。そのまま1行に出すと、結果のほかの行を偽装できる
 */
const shownUri = (uri: string): string => `URI ${shortJson(uri, MAX_URI_CHARS)}`

/** パスを、結果に載せる形にする。長いパスは切る。1件の長いパスで、結果の合計の上限を使い切らせない */
const shownPath = (file: string): string =>
  file.length > MAX_PATH_CHARS
    ? shortJson(file, MAX_PATH_CHARS)
    : showPath(file)

/**
 * `絶対パス:行:列` の文字列。file: でない URI は、URI だけを書く。
 * U+2028・U+2029・CR だけの改行のどれかを含むファイルは、行と列を「?」と書く。言語サーバーによって行の数え方が違い、確かめられない
 */
export async function positionText(
  reader: LineReader,
  uri: string,
  at: Position
): Promise<string> {
  const { path, lines, unsure } = await reader.read(uri)
  if (path === undefined) return shownUri(uri)
  if (unsure) {
    reader.noteUnsure()
    return `${shownPath(path)}:?:?`
  }
  if (lines === undefined) reader.noteUnread()
  const lineText = lines?.[at.line]
  // 行の内容が無いときと、行の先頭から遠い位置は、UTF-16 の位置に1を足した値にする。
  // 遠い位置を位置ごとに先頭から数えると、長い行に多数の位置があるときに、長く止まる
  const column =
    lineText === undefined || at.character > SCAN_CHARS
      ? at.character + 1
      : columnOf(lineText, at.character)
  return `${shownPath(path)}:${at.line + 1}:${column}`
}

/** 位置の無いシンボルの場所。パスか、file: でない URI */
export async function placeText(
  reader: LineReader,
  uri: string
): Promise<string> {
  const { path } = await reader.read(uri)
  return path === undefined ? shownUri(uri) : shownPath(path)
}

/** 行の内容を、結果に載せる形にする。字下げを除いて切り、行を分ける文字を空白にする */
export function shownContent(lineText: string): string {
  return oneLine(
    lineText.slice(0, SCAN_CHARS).trimStart(),
    MAX_LINE_CHARS
  ).trimEnd()
}

/**
 * positionText の1行と、行の内容の1行。行の内容が無ければ1行だけ。
 * 行の内容は、4文字の字下げと、引用の印「| 」で始める。ファイルの内容で、結果のほかの行を偽装できなくする
 */
export async function locationLines(
  reader: LineReader,
  target: Target
): Promise<string[]> {
  const head = await positionText(reader, target.uri, target.range.start)
  const { path, lines, unsure } = await reader.read(target.uri)
  const lineText =
    path === undefined || unsure ? undefined : lines?.[target.range.start.line]
  if (lineText === undefined) return [head]
  const content = shownContent(lineText)
  // 空の行には、行の内容を添えない
  return content === "" ? [head] : [head, `    | ${content}`]
}
