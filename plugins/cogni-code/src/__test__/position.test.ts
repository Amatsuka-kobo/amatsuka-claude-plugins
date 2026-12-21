import { describe, expect, test } from "bun:test"
import {
  columnOf,
  columnsOf,
  findSymbol,
  locate,
  PositionError
} from "../position.js"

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

test("columnsOf は、複数の位置の列を、columnOf と同じ値で返す", () => {
  const line = `あ${String.fromCodePoint(0x1f600)} ERR ${String.fromCodePoint(0x1f600)}z`
  const offsets = [9, 0, 3, 99, 1, 2, 3, -1]
  expect(columnsOf(line, offsets)).toEqual(
    offsets.map((offset) => columnOf(line, offset))
  )
})

test("columnsOf は、長い行の多数の位置を、1回の走査で求める", () => {
  const line = "x".repeat(2_000_000)
  const offsets = Array.from({ length: 5000 }, (_, i) => line.length - i)
  const began = performance.now()
  const columns = columnsOf(line, offsets)
  // 位置ごとに行の先頭から数えると、5000×200万文字で、分の単位になる。桁の違いを見る
  expect(performance.now() - began).toBeLessThan(5000)
  expect(columns[0]).toBe(line.length + 1)
  expect(columns[4999]).toBe(line.length - 4999 + 1)
})

describe("findSymbol", () => {
  test("識別子の境界で照合する", () => {
    expect(findSymbol("const userId = id", "id", "typescript")).toEqual([15])
  })

  test("前後が識別子の文字なら一致しない", () => {
    expect(findSymbol("ids id_ 1id", "id", "typescript")).toEqual([])
  })

  test("同じ行の複数の一致を、左から返す", () => {
    expect(findSymbol("a(a, a)", "a", "typescript")).toEqual([0, 2, 5])
  })

  test("日本語の識別子と、日本語の後ろの識別子", () => {
    expect(findSymbol("const 名前 = 値 + x", "x", "ts")).toEqual([15])
    expect(findSymbol("const 名前 = 値 + x", "名前", "ts")).toEqual([6])
  })

  test("サロゲートペアの後ろの位置", () => {
    const line = `${String.fromCodePoint(0x1f600)} x`
    expect(findSymbol(line, "x", "ts")).toEqual([3])
  })

  test("CSS では - も識別子の文字", () => {
    for (const id of ["css", "scss", "less", "html"])
      expect(findSymbol("margin-top: top", "top", id), id).toEqual([12])
    expect(findSymbol("margin-top: top", "top", "typescript")).toEqual([7, 12])
  })

  test("正規表現の特殊な文字を、文字として扱う", () => {
    expect(findSymbol("a.b(x) a+b", "a.b", "ts")).toEqual([0])
    expect(findSymbol("a.b(x) a+b", "a+b", "ts")).toEqual([7])
  })

  test("記号だけの symbol は、前後が識別子の文字でも一致する", () => {
    expect(findSymbol("a.b", ".", "ts")).toEqual([1])
    expect(findSymbol("i++", "++", "ts")).toEqual([1])
  })

  test("結合文字も、識別子の文字に数える", () => {
    // 分解形の「é」は、e と結合文字の2つの符号位置である
    const accent = String.fromCodePoint(0x301)
    expect(findSymbol(`cafe${accent} cafe`, "cafe", "ts")).toEqual([6])
  })

  test("$ は、言語の仕様で識別子の文字である言語でだけ、識別子の文字に数える", () => {
    for (const id of [
      "javascript",
      "javascriptreact",
      "typescript",
      "typescriptreact",
      "java"
    ]) {
      expect(findSymbol("const $foo = foo", "foo", id), id).toEqual([13])
      expect(findSymbol("$el el", "$el", id), id).toEqual([0])
    }
    // シェルの $name は、name で指定する。言語サーバーは、$ の次の文字を変数の位置とする
    expect(findSymbol("echo $beta; beta=1", "beta", "shellscript")).toEqual([
      6, 12
    ])
    expect(findSymbol("$x = x", "x", "php")).toEqual([1, 5])
    // Kotlin の $ は、文字列テンプレートの始まりである。識別子の文字ではない
    expect(findSymbol('println("Hello, $name")', "name", "kotlin")).toEqual([
      17
    ])
    expect(findSymbol('val s = "$a$b"', "b", "kotlin")).toEqual([12])
  })

  test("対にならないサロゲートを含む symbol は、どこにも一致しない", () => {
    const smile = String.fromCodePoint(0x1f600)
    expect(findSymbol(`${smile}x`, smile.slice(1), "ts")).toEqual([])
    expect(findSymbol(`${smile}x`, smile, "ts")).toEqual([0])
  })

  test("一致は重ならない", () => {
    expect(findSymbol("+++", "++", "ts")).toEqual([0])
    expect(findSymbol("aaa", "aa", "ts")).toEqual([])
  })
})

describe("locate", () => {
  const message = (run: () => unknown): string => {
    try {
      run()
    } catch (err) {
      expect(err).toBeInstanceOf(PositionError)
      return (err as Error).message
    }
    throw new Error("例外が投げられなかった")
  }

  test("1始まりの行と occurrence を受け取る", () => {
    expect(locate(["x", "f(a, a)"], 2, "a", 2, "ts")).toEqual({
      position: { line: 1, character: 5 },
      matches: 2
    })
  })

  test("occurrence を省くと左端", () => {
    expect(locate(["f(a, a)"], 1, "a", undefined, "ts")).toEqual({
      position: { line: 0, character: 2 },
      matches: 2
    })
  })

  test("行が範囲外なら、行数を書いたエラー", () => {
    expect(message(() => locate(["x"], 2, "x", 1, "ts"))).toContain(
      "2行目は無い。ファイルは1行"
    )
  })

  test("末尾の改行でできた空の要素を、行に数えない", () => {
    expect(message(() => locate(["x", ""], 2, "x", 1, "ts"))).toContain(
      "ファイルは1行"
    )
    expect(message(() => locate([""], 1, "x", 1, "ts"))).toContain(
      "ファイルは0行"
    )
  })

  test("symbol が行に無ければ、行の内容を添えたエラー", () => {
    const m = message(() => locate(["const a = 1"], 1, "b", 1, "ts"))
    expect(m).toContain('1行目に "b" は無い')
    expect(m).toContain("const a = 1")
  })

  test("occurrence が一致の件数を超えたら、件数と行の内容を添えたエラー", () => {
    const m = message(() => locate(["a a"], 1, "a", 3, "ts"))
    expect(m).toContain('"a" は2件')
    expect(m).toContain("a a")
  })

  test("エラーに添える行の内容と symbol を、1行にして切る", () => {
    const long = message(() => locate(["y".repeat(1000)], 1, "b", 1, "ts"))
    expect(long.length).toBeLessThan(500)
    const lines = message(() => locate(["a\tb"], 1, "x\ny", 1, "ts"))
    expect(lines.split("\n")).toHaveLength(2)
  })
})
