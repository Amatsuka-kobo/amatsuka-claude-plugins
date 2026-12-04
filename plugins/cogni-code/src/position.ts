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
