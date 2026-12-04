import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, describe, expect, test } from "vitest"
import type { OpenDocument } from "../context.js"
import {
  LineReader,
  LocationsError,
  locationLines,
  positionText,
  readTargets
} from "../locations.js"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true })
})

function mkdir(): string {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-loc-"))
  )
  dirs.push(dir)
  return dir
}

/** ディスクに書いたファイルを、開いた文書として扱う */
function open(text: string, name = "a.txt") {
  const dir = mkdir()
  const file = path.join(dir, name)
  fs.writeFileSync(file, text)
  const doc = {
    file,
    uri: pathToFileURL(file).href,
    text,
    lines: text.split(/\r\n|\r|\n/)
  } as OpenDocument
  return { dir, file, doc, reader: new LineReader(doc) }
}

const range = (line: number, start: number, end = start + 1) => ({
  start: { line, character: start },
  end: { line, character: end }
})
const uriOf = (file: string) => pathToFileURL(file).href

describe("readTargets", () => {
  test("Location を1件の配列にする", () => {
    const loc = { uri: "file:///a", range: range(1, 2) }
    expect(readTargets(loc)).toEqual([loc])
    expect(readTargets([loc, loc])).toEqual([loc, loc])
  })

  test("LocationLink の targetSelectionRange を range に、targetRange を full にする", () => {
    expect(
      readTargets([
        {
          targetUri: "file:///a",
          targetRange: range(1, 0, 9),
          targetSelectionRange: range(1, 4, 7)
        }
      ])
    ).toEqual([
      { uri: "file:///a", range: range(1, 4, 7), full: range(1, 0, 9) }
    ])
  })

  test("null と空の配列を、空の配列にする", () => {
    expect(readTargets(null)).toEqual([])
    expect(readTargets(undefined)).toEqual([])
    expect(readTargets([])).toEqual([])
  })

  test("位置でない値に LocationsError を投げる", () => {
    const bad: unknown[] = [
      "x",
      7,
      [{ uri: 1, range: range(0, 0) }],
      [{ uri: "file:///a" }],
      [{ uri: "file:///a", range: { start: {} } }],
      [
        {
          uri: "file:///a",
          range: { start: { line: 0, character: "1" }, end: range(0, 0).end }
        }
      ],
      [{ targetUri: "file:///a", targetRange: range(0, 0) }]
    ]
    for (const value of bad)
      expect(() => readTargets(value), JSON.stringify(value)).toThrow(
        LocationsError
      )
  })
})

describe("locationLines", () => {
  test("絶対パス・1始まりの行・符号位置の列と、行の内容を返す", async () => {
    const { file, doc, reader } = open('x\n  const 名前 = "あ"\n')
    expect(
      await locationLines(reader, { uri: doc.uri, range: range(1, 8, 10) })
    ).toEqual([`${file}:2:9`, '    const 名前 = "あ"'])
  })

  test("サロゲートペアの後ろの列を、符号位置で数える", async () => {
    const { file, doc, reader } = open(`${String.fromCodePoint(0x1f600)} x`)
    expect(await positionText(reader, doc.uri, { line: 0, character: 3 })).toBe(
      `${file}:1:3`
    )
  })

  test("doc の位置を、ディスクから読み直さずに doc.lines から引く", async () => {
    const { file, doc, reader } = open("before")
    fs.writeFileSync(file, "after")
    expect(
      (await locationLines(reader, { uri: doc.uri, range: range(0, 0) }))[1]
    ).toBe("    before")
  })

  test("doc を指すリンクの URI も、doc の位置として扱う", async () => {
    const { file, doc, reader } = open("before")
    const link = path.join(mkdir(), "link.txt")
    fs.symlinkSync(file, link)
    fs.writeFileSync(file, "after")
    expect(
      await locationLines(reader, { uri: uriOf(link), range: range(0, 0) })
    ).toEqual([`${doc.file}:1:1`, "    before"])
  })

  test("ほかのファイルの行を、ディスクから1度だけ読む", async () => {
    const { dir, reader } = open("x")
    const other = path.join(dir, "b.txt")
    fs.writeFileSync(other, "one\r\ntwo\rthree")
    const target = { uri: uriOf(other), range: range(2, 0) }
    expect(await locationLines(reader, target)).toEqual([
      `${other}:3:1`,
      "    three"
    ])
    fs.writeFileSync(other, "changed\nchanged\nchanged")
    expect((await locationLines(reader, target))[1]).toBe("    three")
  })

  test("シンボリックリンクを通るファイルの行も読む", async () => {
    const { dir, reader } = open("x")
    const real = path.join(mkdir(), "real.txt")
    fs.writeFileSync(real, "linked line")
    const link = path.join(dir, "link.txt")
    fs.symlinkSync(real, link)
    expect(
      await locationLines(reader, { uri: uriOf(link), range: range(0, 0) })
    ).toEqual([`${link}:1:1`, "    linked line"])
  })

  test("範囲外の行では、位置だけを返す", async () => {
    const { file, doc, reader } = open("x")
    expect(
      await locationLines(reader, { uri: doc.uri, range: range(999, 0) })
    ).toEqual([`${file}:1000:1`])
  })

  test("file: でない URI を、URI だけで返す", async () => {
    const { reader } = open("x")
    expect(
      await locationLines(reader, {
        uri: "jdt://x/Y.class",
        range: range(3, 4)
      })
    ).toEqual(["jdt://x/Y.class"])
    const evil = await locationLines(reader, {
      uri: "jdt://x\n/abs/evil.ts:1:1",
      range: range(0, 0)
    })
    expect(evil).toHaveLength(1)
    expect(evil[0]).not.toContain("\n")
  })

  test("読めないファイル・ディレクトリ・2MiB を超えるファイルでは、位置だけを返す", async () => {
    const { dir, reader } = open("x")
    const missing = path.join(dir, "missing.txt")
    const big = path.join(dir, "big.txt")
    fs.writeFileSync(big, "y".repeat(2 * 1024 * 1024 + 1))
    for (const file of [missing, dir, big])
      expect(
        await locationLines(reader, { uri: uriOf(file), range: range(0, 0) }),
        file
      ).toEqual([`${file}:1:1`])
  })

  test("100件を超えるファイルを読まない", async () => {
    const { dir, reader } = open("x")
    const files = Array.from({ length: 101 }, (_, i) => {
      const file = path.join(dir, `f${i}.txt`)
      fs.writeFileSync(file, "line")
      return file
    })
    const results = []
    for (const file of files) results.push(await reader.read(uriOf(file)))
    expect(results[99].lines).toEqual(["line"])
    expect(results[100].lines).toBeUndefined()
    expect(results[100].path).toBe(files[100])
  })

  test("行の内容は、字下げを除いて200文字で切り、行を分ける文字を空白にする", async () => {
    const { doc, reader } = open(`\t  a\u000bb${"z".repeat(500)}`)
    const [, content] = await locationLines(reader, {
      uri: doc.uri,
      range: range(0, 0)
    })
    expect(content.startsWith("    a b")).toBe(true)
    expect(content.length).toBeLessThan(210)
    expect(content.endsWith("…")).toBe(true)
  })

  test("パスが行を分ける文字を含むなら、JSON の形にする", async () => {
    const { doc, reader } = open("x", "a\nb.txt")
    const text = await positionText(reader, doc.uri, { line: 0, character: 0 })
    expect(text).not.toContain("\n")
    expect(text.endsWith(":1:1")).toBe(true)
  })
})
