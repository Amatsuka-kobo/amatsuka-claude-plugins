import { safeJson } from "./config.js"

/**
 * 行の中の UTF-16 の位置(0始まり)を、符号位置の数で数えた列(1始まり)に直す。
 * 行の長さを超える位置は、行末の次の列にする。サロゲートペアの途中の位置は、その文字の列にする
 */
export function columnOf(lineText: string, utf16Offset: number): number {
  const end = Math.max(0, Math.min(utf16Offset, lineText.length))
  let column = 1
  for (let i = 0; i < end; ) {
    const point = lineText.codePointAt(i) ?? 0
    const width = point > 0xffff ? 2 : 1
    // 位置がサロゲートペアの途中なら、その文字を数えない
    if (i + width > end) break
    i += width
    column++
  }
  return column
}

/**
 * 同じ行の複数の位置を、columnOf と同じ規則で列に直す。行を1回だけ走査する。
 * 長い行に多数の診断があるとき、位置ごとに行の先頭から数えると、件数と位置の積の時間がかかる
 */
export function columnsOf(lineText: string, utf16Offsets: number[]): number[] {
  const order = utf16Offsets
    .map((offset, index) => ({
      end: Number.isFinite(offset)
        ? Math.max(0, Math.min(offset, lineText.length))
        : 0,
      index
    }))
    .sort((a, b) => a.end - b.end)
  const columns = new Array<number>(utf16Offsets.length)
  let i = 0
  let column = 1
  for (const { end, index } of order) {
    while (i < end) {
      const width = (lineText.codePointAt(i) ?? 0) > 0xffff ? 2 : 1
      // 位置がサロゲートペアの途中なら、その文字を数えない
      if (i + width > end) break
      i += width
      column++
    }
    columns[index] = column
  }
  return columns
}

/** 位置を求められなかった。利用者の指定の誤りである */
export class PositionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PositionError"
  }
}

// Letter・Number・結合文字・_
const IDENTIFIER = /[\p{L}\p{N}\p{M}_]/u
/** 対にならないサロゲート */
const LONE_SURROGATE = /\p{Cs}/u
/** - も識別子の文字に数える言語 */
const HYPHEN_LANGUAGES = new Set(["css", "scss", "less", "html"])
/**
 * $ も識別子の文字に数える言語。
 * 言語の仕様で、$ が識別子の文字であるものに限る。シェルや PHP の $name は、言語サーバーが $ の次の文字を変数の位置とする
 */
const DOLLAR_LANGUAGES = new Set([
  "javascript",
  "javascriptreact",
  "typescript",
  "typescriptreact",
  // Java は、言語の仕様から加えた。言語サーバーでは確かめていない。
  // Kotlin は入れない。Kotlin の $ は文字列テンプレートの始まりで、識別子の文字ではない
  "java"
])
/** エラーに添える行の内容の上限 */
const SHOWN_LINE_CHARS = 200
const LINE_BREAKING = /[\p{Cc}\p{Zl}\p{Zp}]+/gu

/** text の index にある符号位置の文字。無ければ空文字 */
function pointAt(text: string, index: number): string {
  const point = text.codePointAt(index)
  return point === undefined ? "" : String.fromCodePoint(point)
}

/** text の index の直前にある符号位置の文字。無ければ空文字 */
function pointBefore(text: string, index: number): string {
  if (index <= 0) return ""
  const low = text.charCodeAt(index - 1)
  const isLow = low >= 0xdc00 && low <= 0xdfff
  return isLow && index >= 2
    ? pointAt(text, index - 2)
    : pointAt(text, index - 1)
}

/**
 * lineText の中で、symbol が識別子の境界で現れる UTF-16 の位置(0始まり)を、左から順に返す。
 * 境界を確かめるのは、symbol の端が識別子の文字のときだけである。++ や . のような記号は、前後を見ない。
 * symbol は文字列として探す。正規表現には組み立てない
 */
export function findSymbol(
  lineText: string,
  symbol: string,
  languageId: string
): number[] {
  // 対にならないサロゲートは、絵文字の途中に一致してしまう
  if (symbol === "" || LONE_SURROGATE.test(symbol)) return []
  const hyphen = HYPHEN_LANGUAGES.has(languageId)
  const dollar = DOLLAR_LANGUAGES.has(languageId)
  const isIdentifier = (c: string) =>
    c !== "" &&
    (IDENTIFIER.test(c) || (hyphen && c === "-") || (dollar && c === "$"))
  const checkBefore = isIdentifier(pointAt(symbol, 0))
  const checkAfter = isIdentifier(pointBefore(symbol, symbol.length))
  const found: number[] = []
  let from = 0
  while (from <= lineText.length - symbol.length) {
    const at = lineText.indexOf(symbol, from)
    if (at < 0) break
    const end = at + symbol.length
    const bounded =
      !(checkBefore && isIdentifier(pointBefore(lineText, at))) &&
      !(checkAfter && isIdentifier(pointAt(lineText, end)))
    if (bounded) {
      found.push(at)
      from = end
    } else {
      // 1符号位置だけ進めて探し直す
      from = at + pointAt(lineText, at).length
    }
  }
  return found
}

/** エラーに添える行の内容。1行にして切る */
function shownLine(lineText: string): string {
  const flat = lineText
    .slice(0, SHOWN_LINE_CHARS * 4)
    .replace(LINE_BREAKING, " ")
  return flat.length > SHOWN_LINE_CHARS
    ? `${flat.slice(0, SHOWN_LINE_CHARS)}…`
    : flat
}

/**
 * 1始まりの line と occurrence から、LSP の位置を求める。lines は OpenDocument.lines。
 * ファイルが改行で終わるとき、lines の最後の空の要素は、行に数えない。
 * 求められなければ PositionError を投げる。文面の2行目に、その行の内容を添える
 */
export function locate(
  lines: string[],
  line: number,
  symbol: string,
  occurrence: number | undefined,
  languageId: string
): { position: { line: number; character: number }; matches: number } {
  const count = lines.at(-1) === "" ? lines.length - 1 : lines.length
  if (!Number.isInteger(line) || line < 1 || line > count)
    throw new PositionError(`${line}行目は無い。ファイルは${count}行`)
  const lineText = lines[line - 1]
  const found = findSymbol(lineText, symbol, languageId)
  const name = safeJson(symbol.slice(0, SHOWN_LINE_CHARS))
  const shown = `    ${shownLine(lineText)}`
  if (found.length === 0)
    throw new PositionError(`${line}行目に ${name} は無い\n${shown}`)
  const index = (occurrence ?? 1) - 1
  if (!Number.isInteger(index) || index < 0 || index >= found.length)
    throw new PositionError(
      `${line}行目の ${name} は${found.length}件で、${occurrence}番目は無い\n${shown}`
    )
  return {
    position: { line: line - 1, character: found[index] },
    matches: found.length
  }
}
