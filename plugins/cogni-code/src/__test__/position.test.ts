import { expect, test } from "vitest"
import { columnOf } from "../position.js"

test("ASCII だけの行では、位置に1を足した値になる", () => {
  expect(columnOf("const a = 1", 0)).toBe(1)
  expect(columnOf("const a = 1", 6)).toBe(7)
})

test("日本語の行では、UTF-16 の位置と同じ数え方になる", () => {
  expect(columnOf("あいう", 2)).toBe(3)
})

test("絵文字の後ろでは、サロゲートペアを1文字と数える", () => {
  const line = `${String.fromCodePoint(0x1f600)}a`
  expect(columnOf(line, 2)).toBe(2)
  expect(columnOf(`あ${String.fromCodePoint(0x1f600)} ERR`, 4)).toBe(4)
})

test("行の長さを超える位置は、行末の次の列になる", () => {
  expect(columnOf("ab", 99)).toBe(3)
  expect(columnOf("", 5)).toBe(1)
})

test("サロゲートペアの途中の位置は、その文字の列になる", () => {
  expect(columnOf(`${String.fromCodePoint(0x1f600)}a`, 1)).toBe(1)
})
