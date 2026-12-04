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
