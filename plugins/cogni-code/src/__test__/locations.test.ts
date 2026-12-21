import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { OpenDocument } from "../context.js"
import {
  LineReader,
  LocationsError,
  locationLines,
  positionText,
  readTargets
} from "../locations.js"
import { CASE_INSENSITIVE, oddUri } from "./helpers/case.js"
import { RM } from "./helpers/rm.js"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, RM)
})

function mkdir(): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-loc-"))
  )
  dirs.push(dir)
  return dir
}

/**
 * Windows の管理共有(\\127.0.0.1\C$)を通る、同じパス。共有に届かなければ undefined。
 * ホストが localhost だと、URI は file://localhost/C$/… になる。Node.js は、この URI をパスに直せない
 */
function viaShare(dir: string): string | undefined {
  if (process.platform !== "win32" || !/^[A-Za-z]:\\/.test(dir))
    return undefined
  const shared = `\\\\127.0.0.1\\${dir[0]}$${dir.slice(2)}`
  return fs.existsSync(shared) ? shared : undefined
}

/** 管理共有に届く環境か。管理者でない Windows では、届かない */
const SHARE_REACHABLE =
  viaShare(fs.realpathSync.native(os.tmpdir())) !== undefined

/** 言語サーバーの定義の、拡張子と言語の対応 */
const LANGUAGES = { ".ts": "typescript", ".py": "python" }

/** ディスクに書いたファイルを、開いた文書として扱う */
function open(text: string, name = "a.txt") {
  const dir = mkdir()
  const file = path.join(dir, name)
  fs.writeFileSync(file, text)
  const doc = {
    file,
    uri: pathToFileURL(file).href,
    text,
    lines: text.split(/\r\n|\r|\n/),
    readableDirs: [dir],
    server: { definition: { extensionToLanguage: LANGUAGES } }
  } as unknown as OpenDocument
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
      [{ targetUri: "file:///a", targetRange: range(0, 0) }],
      // 安全な整数でない行と位置
      [
        {
          uri: "file:///a",
          range: {
            start: { line: 1e300, character: 0 },
            end: { line: 0, character: 0 }
          }
        }
      ],
      [
        {
          uri: "file:///a",
          range: {
            start: { line: 0, character: -1 },
            end: { line: 0, character: 0 }
          }
        }
      ],
      [
        {
          uri: "file:///a",
          range: {
            start: { line: 0.5, character: 0 },
            end: { line: 0, character: 0 }
          }
        }
      ]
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
    ).toEqual([`${file}:2:9`, '    | const 名前 = "あ"'])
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
    ).toBe("    | before")
  })

  test("doc を指すリンクの URI も、doc の位置として扱う", async () => {
    const { file, doc, reader } = open("before")
    const link = path.join(mkdir(), "link.txt")
    fs.symlinkSync(file, link)
    fs.writeFileSync(file, "after")
    expect(
      await locationLines(reader, { uri: uriOf(link), range: range(0, 0) })
    ).toEqual([`${doc.file}:1:1`, "    | before"])
  })

  test("ほかのファイルの行を、ディスクから1度だけ読む", async () => {
    const { dir, reader } = open("x")
    const other = path.join(dir, "b.txt")
    fs.writeFileSync(other, "one\r\ntwo\nthree")
    const target = { uri: uriOf(other), range: range(2, 0) }
    expect(await locationLines(reader, target)).toEqual([
      `${other}:3:1`,
      "    | three"
    ])
    fs.writeFileSync(other, "changed\nchanged\nchanged")
    expect((await locationLines(reader, target))[1]).toBe("    | three")
  })

  test("シンボリックリンクの先が読んでよいディレクトリか node_modules の中なら、行を読む", async () => {
    const { dir, doc, reader } = open("x")
    const allowed = mkdir()
    doc.readableDirs.push(allowed)
    const inAllowed = path.join(allowed, "real.txt")
    const inDependency = path.join(mkdir(), "node_modules", "p", "index.d.ts")
    const inWorkspace = path.join(dir, "sub", "real.txt")
    for (const real of [inAllowed, inDependency, inWorkspace]) {
      fs.mkdirSync(path.dirname(real), { recursive: true })
      fs.writeFileSync(real, "linked line")
      const link = path.join(
        dir,
        `link${path.basename(path.dirname(real))}.txt`
      )
      fs.symlinkSync(real, link)
      expect(
        await locationLines(reader, { uri: uriOf(link), range: range(0, 0) }),
        real
      ).toEqual([`${link}:1:1`, "    | linked line"])
    }
  })

  test("シンボリックリンクの先がワークスペースの外なら、行を読まずに位置だけを返す", async () => {
    const { dir, reader } = open("x")
    const outside = mkdir()
    const secret = path.join(outside, "credentials")
    fs.writeFileSync(secret, "aws_secret_access_key = x")
    // ファイルのリンクと、途中のディレクトリのリンクの両方
    const fileLink = path.join(dir, "secret.ts")
    fs.symlinkSync(secret, fileLink)
    const dirLink = path.join(dir, "aws")
    fs.symlinkSync(outside, dirLink)
    for (const link of [fileLink, path.join(dirLink, "credentials")]) {
      expect(
        await locationLines(reader, { uri: uriOf(link), range: range(0, 0) }),
        link
      ).toEqual([`${link}:1:1`])
    }
    expect(reader.wroteUnread).toBe(true)
  })

  test("シンボリックリンクを通らないワークスペースの外のファイルは、今までどおり行を読む", async () => {
    const { reader } = open("x")
    const lib = path.join(mkdir(), "lib.d.ts")
    fs.writeFileSync(lib, "declare const x: 1")
    expect(
      await locationLines(reader, { uri: uriOf(lib), range: range(0, 0) })
    ).toEqual([`${lib}:1:1`, "    | declare const x: 1"])
  })

  test("リンクを通らないワークスペースの外のファイルは、realpath と表記が違う URI でも行を読む", async () => {
    const { reader } = open("x")
    const lib = path.join(mkdir(), "lib", "api.py")
    fs.mkdirSync(path.dirname(lib))
    fs.writeFileSync(lib, "def get(): ...")
    const doubled = uriOf(lib).replace("/lib/", "//lib/")
    expect((await reader.read(doubled)).lines).toEqual(["def get(): ..."])
  })

  test("ワークスペースの外は、言語サーバーの言語の拡張子のファイルだけを読む", async () => {
    // tsserver は、node_modules のリンクを実体のパスに直して返す。リンクを通らない外の位置として届く
    const { dir, reader } = open("x")
    const outside = mkdir()
    const files = ["creds.json", "credentials", "id_ed25519.pem", ".env"].map(
      (name) => {
        const file = path.join(outside, name)
        fs.writeFileSync(file, "secret")
        return file
      }
    )
    for (const file of files)
      expect(
        await locationLines(reader, { uri: uriOf(file), range: range(0, 0) }),
        file
      ).toEqual([`${file}:1:1`])
    // ワークスペースと依存パッケージの中は、拡張子に関係なく読む
    const inside = path.join(dir, "data.json")
    const dependency = path.join(outside, "node_modules", "p", "package.json")
    fs.mkdirSync(path.dirname(dependency), { recursive: true })
    for (const file of [inside, dependency]) {
      fs.writeFileSync(file, "{}")
      expect((await reader.read(uriOf(file))).lines, file).toEqual(["{}"])
    }
  })

  test("ワークスペースの外の、言語の拡張子と C の系統のヘッダーの拡張子は、大文字と小文字を区別せずに読む", async () => {
    const { doc, reader } = open("x")
    doc.server.definition.extensionToLanguage = { ...LANGUAGES, ".c": "c" }
    const outside = mkdir()
    const read = ["lib.ts", "LIB.PY", "vector.tcc", "x.hh", "x.inl"]
    for (const name of [...read, "lib.json"])
      fs.writeFileSync(path.join(outside, name), "line")
    for (const name of read)
      expect(
        (await reader.read(uriOf(path.join(outside, name)))).lines,
        name
      ).toEqual(["line"])
    // 同じディレクトリでも、言語の拡張子でないファイルは読まない
    expect(
      (await reader.read(uriOf(path.join(outside, "lib.json")))).lines
    ).toBeUndefined()
  })

  test("C の系統でない言語サーバーでは、外のヘッダーの拡張子のファイルを読まない", async () => {
    const { reader } = open("x")
    const inc = path.join(mkdir(), "config.inc")
    fs.writeFileSync(inc, "$password = 'secret';")
    expect((await reader.read(uriOf(inc))).lines).toBeUndefined()
  })

  test.skipIf(!CASE_INSENSITIVE)(
    "リンクを通らないワークスペースの外のファイルは、大文字と小文字が違う URI でも行を読む",
    async () => {
      const { reader } = open("x")
      const lib = path.join(mkdir(), "Lib.py")
      fs.writeFileSync(lib, "def get(): ...")
      expect((await reader.read(oddUri(lib))).lines).toEqual(["def get(): ..."])
    }
  )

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
    ).toEqual(['URI "jdt://x/Y.class"'])
    // 言語サーバーが決めた文字列で、結果のほかの行を偽装できない
    const evils = [
      "jdt://x\n/abs/evil.ts:1:1",
      "指摘なし",
      "エラー: 偽のエラー",
      "定義 3件",
      "/abs/other.ts:1:1",
      "  | hover",
      `x${"y".repeat(5000)}`
    ]
    for (const uri of evils) {
      const lines = await locationLines(reader, { uri, range: range(0, 0) })
      expect(lines, uri.slice(0, 20)).toHaveLength(1)
      expect(lines[0]).toMatch(/^URI "[^\n]*"$/)
      expect(lines[0].length).toBeLessThan(600)
    }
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

  test("同じファイルを指す、書き方の違う URI でも、1度だけ読む", async () => {
    const { dir, reader } = open("x")
    const other = path.join(dir, "b.txt")
    fs.writeFileSync(other, "first")
    const uri = uriOf(other)
    expect((await reader.read(`${uri}?1`)).lines).toEqual(["first"])
    fs.writeFileSync(other, "second")
    for (const variant of [`${uri}?2`, `${uri}#frag`, uri])
      expect((await reader.read(variant)).lines, variant).toEqual(["first"])
  })

  test("読むバイト数の合計が8MiB を超えたら、それより後のファイルを読まない", async () => {
    const { dir, reader } = open("x")
    const files = Array.from({ length: 5 }, (_, i) => {
      const file = path.join(dir, `big${i}.txt`)
      fs.writeFileSync(file, "y".repeat(2 * 1024 * 1024))
      return file
    })
    const results = []
    for (const file of files) results.push(await reader.read(uriOf(file)))
    expect(results.slice(0, 4).every((r) => r.lines !== undefined)).toBe(true)
    expect(results[4].lines).toBeUndefined()
  })

  test("/proc・/sys・/dev の下のファイルを読まない", async () => {
    const { reader } = open("x")
    for (const file of [
      "/proc/self/status",
      "/proc/self/environ",
      "/sys/kernel/ostype",
      "/dev/null"
    ]) {
      if (!fs.existsSync(file)) continue
      expect((await reader.read(uriOf(file))).lines, file).toBeUndefined()
    }
    // リンクを通っても読まない
    if (fs.existsSync("/proc/self/status")) {
      const { dir, reader: second } = open("x")
      const link = path.join(dir, "status.txt")
      fs.symlinkSync("/proc/self/status", link)
      expect((await second.read(uriOf(link))).lines).toBeUndefined()
    }
  })

  test.skipIf(!CASE_INSENSITIVE)(
    "表記だけが違う URI(大文字と小文字、%3A)は、同じファイルとして読む",
    async () => {
      const { dir, file, doc, reader } = open("x\ny")
      // 対象の文書
      const own = await reader.read(oddUri(file))
      expect(own.path).toBe(doc.file)
      expect(own.lines).toEqual(["x", "y"])
      // ほかのファイル
      const other = path.join(dir, "other.txt")
      fs.writeFileSync(other, "o1\no2")
      expect((await reader.read(oddUri(other))).lines).toEqual(["o1", "o2"])
    }
  )

  test.skipIf(process.platform !== "win32")(
    "Windows のパスは、ドライブ文字と \\ のまま、行と列を続けて書く",
    async () => {
      const { file, doc, reader } = open("abc")
      expect(file).toMatch(/^[A-Za-z]:\\/)
      expect(
        await positionText(reader, doc.uri, { line: 0, character: 1 })
      ).toBe(`${file}:1:2`)
    }
  )

  test.skipIf(process.platform !== "win32" || !process.env.CI)(
    "ワークフローの Windows では、共有のテストを飛ばさない",
    () => {
      expect(SHARE_REACHABLE).toBe(true)
    }
  )

  test.skipIf(!SHARE_REACHABLE)(
    "共有の上の文書でも、同じ共有のほかのファイルを読む",
    async () => {
      const dir = mkdir()
      const real = fs.realpathSync.native(viaShare(dir) ?? "")
      // 実体のパスは、共有の形のままである
      expect(real.startsWith("\\\\127.0.0.1\\")).toBe(true)
      fs.writeFileSync(path.join(dir, "a.txt"), "x")
      fs.writeFileSync(path.join(dir, "other.txt"), "o1\no2")
      const file = path.join(real, "a.txt")
      const doc = {
        file,
        uri: uriOf(file),
        text: "x",
        lines: ["x"],
        readableDirs: [real]
      } as OpenDocument
      const reader = new LineReader(doc)
      const otherUri = uriOf(path.join(real, "other.txt"))
      expect(otherUri.startsWith("file://127.0.0.1/")).toBe(true)
      const read = await reader.read(otherUri)
      expect(read.lines).toEqual(["o1", "o2"])
      // 別の共有を指す URI は、読まない
      const elsewhere = otherUri.replace(
        /^file:\/\/[^/]+\/[^/]+\//,
        "file://127.0.0.1/IPC$/"
      )
      expect(elsewhere).not.toBe(otherUri)
      expect((await reader.read(elsewhere)).lines).toBeUndefined()
    }
  )

  test("行の先頭から65536を超える位置は、数えずに、UTF-16 の位置で書く", async () => {
    const smile = String.fromCodePoint(0x1f600)
    const { file, doc, reader } = open(smile.repeat(40000))
    expect(
      await positionText(reader, doc.uri, { line: 0, character: 60000 })
    ).toBe(`${file}:1:30001`)
    expect(
      await positionText(reader, doc.uri, { line: 0, character: 70000 })
    ).toBe(`${file}:1:70001`)
  })

  test("空の行では、位置だけを返す", async () => {
    const { file, doc, reader } = open("a\n\n  \nb")
    for (const line of [1, 2])
      expect(
        await locationLines(reader, { uri: doc.uri, range: range(line, 0) })
      ).toEqual([`${file}:${line + 1}:1`])
  })

  test("同時に読んでも、読むバイト数の合計が8MiB を超えない", async () => {
    const { dir, reader } = open("x")
    const files = Array.from({ length: 6 }, (_, i) => {
      const file = path.join(dir, `par${i}.txt`)
      fs.writeFileSync(file, "y".repeat(2 * 1024 * 1024))
      return file
    })
    const results = await Promise.all(
      files.map((file) => reader.read(uriOf(file)))
    )
    expect(results.filter((r) => r.lines !== undefined)).toHaveLength(4)
  })

  test("ほかのファイルの先頭の BOM を除く", async () => {
    // 実測では、vtsls が、ディスクから読むファイルの BOM を除いて、位置を数える
    const { dir, reader } = open("x")
    const other = path.join(dir, "bom.txt")
    fs.writeFileSync(other, `${String.fromCodePoint(0xfeff)}abc def`)
    expect(
      await locationLines(reader, { uri: uriOf(other), range: range(0, 4) })
    ).toEqual([`${other}:1:5`, "    | abc def"])
  })

  test("U+2028 か U+2029 を含むファイルの位置は、行と列を「?」と書き、行の内容を添えない", async () => {
    const mark = String.fromCodePoint(0x2028)
    const { file, doc, reader } = open(`a${mark}b\nsecond`)
    expect(reader.wroteUnsure).toBe(false)
    expect(
      await locationLines(reader, { uri: doc.uri, range: range(1, 0) })
    ).toEqual([`${file}:?:?`])
    expect(reader.wroteUnsure).toBe(true)
  })

  test("CR だけの改行を含むファイルの位置も、行と列を「?」と書く。CR LF だけなら書く", async () => {
    const cr = String.fromCodePoint(0x0d)
    const lone = open(`a${cr}b\nsecond`)
    expect(
      await locationLines(lone.reader, {
        uri: lone.doc.uri,
        range: range(1, 0)
      })
    ).toEqual([`${lone.file}:?:?`])
    expect(lone.reader.wroteUnsure).toBe(true)
    // 末尾の CR も、CR だけの改行である
    const tail = open(`a\nb${cr}`)
    expect(
      await locationLines(tail.reader, {
        uri: tail.doc.uri,
        range: range(1, 0)
      })
    ).toEqual([`${tail.file}:?:?`])
    const crlf = open(`a${cr}\nb${cr}\n`)
    expect(
      await locationLines(crlf.reader, {
        uri: crlf.doc.uri,
        range: range(1, 0)
      })
    ).toEqual([`${crlf.file}:2:1`, "    | b"])
    expect(crlf.reader.wroteUnsure).toBe(false)
  })

  test("ディスクから読んだほかのファイルが CR だけの改行を含むときも、行と列を「?」と書く", async () => {
    const { dir, reader } = open("x")
    const other = path.join(dir, "b.txt")
    fs.writeFileSync(other, `SECRET${String.fromCodePoint(0x0d)}y\nz`)
    expect(
      await locationLines(reader, { uri: uriOf(other), range: range(1, 0) })
    ).toEqual([`${other}:?:?`])
    expect(reader.wroteUnsure).toBe(true)
  })

  test("行の内容を読まなかったファイルの位置を書いたことを、覚える", async () => {
    const { dir, doc, reader } = open("x")
    await positionText(reader, doc.uri, { line: 0, character: 0 })
    await positionText(reader, "jdt://x/Y.class", { line: 0, character: 0 })
    expect(reader.wroteUnread).toBe(false)
    const missing = uriOf(path.join(dir, "none.txt"))
    expect(await positionText(reader, missing, { line: 2, character: 3 })).toBe(
      `${path.join(dir, "none.txt")}:3:4`
    )
    expect(reader.wroteUnread).toBe(true)
  })

  test("resetNotes は、印だけを消し、読んだ結果と読む量の残りを持ち越す", async () => {
    const { dir, reader } = open("x")
    const missing = uriOf(path.join(dir, "none.txt"))
    const other = path.join(dir, "b.txt")
    fs.writeFileSync(other, "first")
    await positionText(reader, missing, { line: 0, character: 0 })
    expect((await reader.read(uriOf(other))).lines).toEqual(["first"])
    expect(reader.wroteUnread).toBe(true)
    reader.resetNotes()
    expect(reader.wroteUnread).toBe(false)
    expect(reader.wroteUnsure).toBe(false)
    // 読み直さない
    fs.writeFileSync(other, "second")
    expect((await reader.read(uriOf(other))).lines).toEqual(["first"])
  })

  test("長いパスを切る", async () => {
    const { dir, reader } = open("x")
    const long = uriOf(path.join(dir, `${"x".repeat(70000)}.ts`))
    const text = await positionText(reader, long, { line: 0, character: 0 })
    expect(text.length).toBeLessThan(1200)
    expect(text.endsWith(":1:1")).toBe(true)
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
    expect(content.startsWith("    | a b")).toBe(true)
    expect(content.length).toBeLessThan(212)
    expect(content.endsWith("…")).toBe(true)
  })

  test("パスが行を分ける文字を含むなら、JSON の形にする", async () => {
    // Windows では、改行を含む名前のファイルを作れない。開いている文書の位置は、ディスクを読まずに書くので、ファイルを作らない
    const file = path.join(mkdir(), "a\nb.txt")
    const doc = {
      file,
      uri: pathToFileURL(file).href,
      text: "x",
      lines: ["x"]
    } as OpenDocument
    const text = await positionText(new LineReader(doc), doc.uri, {
      line: 0,
      character: 0
    })
    expect(text).not.toContain("\n")
    expect(text.endsWith(":1:1")).toBe(true)
  })
})
