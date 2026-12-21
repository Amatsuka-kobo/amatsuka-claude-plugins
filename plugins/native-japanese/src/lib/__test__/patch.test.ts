import { expect, test } from "bun:test"
import { parsePatch } from "../patch.js"

test("新しく作ったファイルは、足した行の全体を1つの本文にする", () => {
  expect(
    parsePatch(
      "*** Begin Patch\n*** Add File: docs/a.md\n+# 見出し\n+\n+本文。\n*** End Patch"
    )
  ).toEqual([
    { path: "docs/a.md", whole: true, bodies: ["# 見出し\n\n本文。\n"] }
  ])
})

test("書き換えたファイルは、足した行の連続するまとまりごとに本文を分ける", () => {
  const patch = [
    "*** Begin Patch",
    "*** Update File: a.md",
    "@@",
    " 前の行",
    "-古い行",
    "+新しい行1",
    "+新しい行2",
    " 間の行",
    "@@ 見出し",
    "+後ろに足した行",
    "*** End Patch"
  ].join("\n")
  expect(parsePatch(patch)).toEqual([
    {
      path: "a.md",
      whole: false,
      bodies: ["新しい行1\n新しい行2\n", "後ろに足した行\n"]
    }
  ])
})

test("複数のファイルを分け、消したファイルと足した行の無いファイルは返さない", () => {
  const patch = [
    "*** Begin Patch",
    "*** Add File: a.md",
    "+甲",
    "*** Delete File: b.md",
    "*** Update File: c.md",
    "@@",
    "-消すだけ",
    "*** Update File: d.md",
    "*** Move to: e.md",
    "@@",
    "+乙",
    "*** End Patch"
  ].join("\n")
  expect(parsePatch(patch)).toEqual([
    { path: "a.md", whole: true, bodies: ["甲\n"] },
    { path: "e.md", whole: false, bodies: ["乙\n"] }
  ])
})

test("CRLF のパッチも読み、パッチの形でない文字列は空の配列にする", () => {
  expect(
    parsePatch(
      "*** Begin Patch\r\n*** Add File: a.md\r\n+甲\r\n*** End Patch\r\n"
    )
  ).toEqual([{ path: "a.md", whole: true, bodies: ["甲\n"] }])
  expect(parsePatch("echo +hello")).toEqual([])
  expect(parsePatch("")).toEqual([])
})
