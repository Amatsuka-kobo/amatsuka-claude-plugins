import { constants } from "node:fs"
import { open, realpath } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { shortJson } from "./config.js"
import type { OpenDocument } from "./context.js"
import { columnOf } from "./position.js"
import { MAX_LINE_CHARS, oneLine, showPath } from "./tools.js"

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
const MAX_FILE_BYTES = 2 * 1024 * 1024
/** 1回の呼び出しで、行の内容のために読むバイト数の合計の上限 */
const MAX_TOTAL_BYTES = 8 * 1024 * 1024
/** URI を1行にして載せるときの上限 */
const MAX_URI_CHARS = 500
/** 行の内容のうち、整形のために処理する先頭の長さ */
const SCAN_CHARS = 65_536

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** 0以上の、安全な整数。言語サーバーが返した巨大な数や小数を、位置として扱わない */
const isIndex = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0

function readPosition(value: unknown): Position {
  if (!isObject(value) || !isIndex(value.line) || !isIndex(value.character))
    throw new LocationsError()
  return {
    line: Math.floor(value.line),
    character: Math.floor(value.character)
  }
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

type Read = { path: string | undefined; lines: string[] | undefined }

/**
 * 1回の呼び出しの中で、ファイルの行を読んで覚える。
 * 対象の文書は、同期に使った内容(doc.lines)を使い、ディスクから読み直さない。
 * ほかのファイルは、言語サーバーが返した位置のファイルなので、許可ディレクトリの外でも読む。
 * 読むのは、通常のファイルで、上限までの大きさのものに限る
 */
export class LineReader {
  /** URI から、パスと行を引く */
  private readonly byUri = new Map<string, Promise<Read>>()
  /** パスから、読んだ行を引く。書き方の違う URI が、同じファイルを何度も読ませない */
  private readonly byPath = new Map<string, Promise<string[] | undefined>>()
  /** これまでに読んだバイト数 */
  private readBytes = 0

  constructor(private readonly doc: OpenDocument) {}

  /** uri のパスと行。file: でない URI は path が undefined。読めないファイルと、上限を超えたファイルは lines が undefined */
  read(uri: string): Promise<Read> {
    let reading = this.byUri.get(uri)
    if (!reading) {
      reading = this.load(uri)
      this.byUri.set(uri, reading)
    }
    return reading
  }

  private async load(uri: string): Promise<Read> {
    if (uri === this.doc.uri)
      return { path: this.doc.file, lines: this.doc.lines }
    let file: string
    try {
      if (!uri.startsWith("file:")) return { path: undefined, lines: undefined }
      file = fileURLToPath(uri)
    } catch {
      return { path: undefined, lines: undefined }
    }
    if (file === this.doc.file) return { path: file, lines: this.doc.lines }
    let lines = this.byPath.get(file)
    if (!lines) {
      lines = this.readOther(file)
      this.byPath.set(file, lines)
    }
    const read = await lines
    // リンクを通って対象の文書を指す URI は、対象の文書として扱う
    return read === SAME_AS_DOCUMENT
      ? { path: this.doc.file, lines: this.doc.lines }
      : { path: file, lines: read }
  }

  /** 対象の文書でないファイルを読む。対象の文書を指すリンクなら SAME_AS_DOCUMENT を返す */
  private async readOther(file: string): Promise<string[] | undefined> {
    const real = await realpath(file).catch(() => undefined)
    if (real === this.doc.file) return SAME_AS_DOCUMENT
    // OS の状態を見せるファイルは読まない。/proc/self/environ は、このプロセスの環境変数である
    if (real === undefined || PSEUDO_FILESYSTEM.test(real)) return undefined
    if (this.byPath.size > MAX_FILES) return undefined
    const text = await readText(real, MAX_TOTAL_BYTES - this.readBytes)
    if (text === undefined) return undefined
    this.readBytes += Buffer.byteLength(text)
    return text.split(/\r\n|\r|\n/)
  }
}

/** readOther が返す印。ファイルが、対象の文書を指すリンクだった */
const SAME_AS_DOCUMENT: string[] = []
/** OS が、プロセスや機器の状態を見せるために置くファイルの場所 */
const PSEUDO_FILESYSTEM = /^\/(?:proc|sys|dev)(?:\/|$)/

/** 通常のファイルを、上限までの大きさなら読む。読めなければ undefined */
async function readText(
  file: string,
  remaining: number
): Promise<string | undefined> {
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    // FIFO を開いても止まらないよう、ブロックしない指定で開く
    handle = await open(
      file,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOCTTY
    )
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > Math.min(MAX_FILE_BYTES, remaining))
      return undefined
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

/** `絶対パス:行:列` の文字列。file: でない URI は、URI だけを書く */
export async function positionText(
  reader: LineReader,
  uri: string,
  at: Position
): Promise<string> {
  const { path, lines } = await reader.read(uri)
  if (path === undefined) return shownUri(uri)
  const lineText = lines?.[at.line]
  // 行の内容が無いときと、行の先頭から遠い位置は、UTF-16 の位置に1を足した値にする。
  // 遠い位置を位置ごとに先頭から数えると、長い行に多数の位置があるときに、長く止まる
  const column =
    lineText === undefined || at.character > SCAN_CHARS
      ? at.character + 1
      : columnOf(lineText, at.character)
  return `${showPath(path)}:${at.line + 1}:${column}`
}

/** 位置の無いシンボルの場所。パスか、file: でない URI */
export async function placeText(
  reader: LineReader,
  uri: string
): Promise<string> {
  const { path } = await reader.read(uri)
  return path === undefined ? shownUri(uri) : showPath(path)
}

/** 行の内容を、結果に載せる形にする。字下げを除いて切り、行を分ける文字を空白にする */
export function shownContent(lineText: string): string {
  return oneLine(
    lineText.slice(0, SCAN_CHARS).trimStart(),
    MAX_LINE_CHARS
  ).trimEnd()
}

/** positionText の1行と、4文字の字下げを付けた行の内容。行の内容が無ければ1行だけ */
export async function locationLines(
  reader: LineReader,
  target: Target
): Promise<string[]> {
  const head = await positionText(reader, target.uri, target.range.start)
  const { path, lines } = await reader.read(target.uri)
  const lineText =
    path === undefined ? undefined : lines?.[target.range.start.line]
  if (lineText === undefined) return [head]
  const content = shownContent(lineText)
  // 空の行には、行の内容を添えない
  return content === "" ? [head] : [head, `    ${content}`]
}
