import { expect, test } from "bun:test"
import { patchPaths } from "../patch-paths.js"

test("作る・書き換える・消す・移すファイルのパスを、書かれた順に返す", () => {
  const patch = [
    "*** Begin Patch",
    "*** Add File: docs/a.md",
    "+本文",
    "*** Update File: b.md",
    "*** Move to: c.md",
    "@@",
    "+足した行",
    "*** Delete File: d.md",
    "*** End Patch"
  ].join("\n")
  expect(patchPaths(patch)).toEqual(["docs/a.md", "b.md", "c.md", "d.md"])
})

test("CRLF のパッチも読み、パッチの形でない文字列は空の配列にする", () => {
  expect(patchPaths("*** Begin Patch\r\n*** Add File: a.md\r\n+x\r\n")).toEqual(
    ["a.md"]
  )
  expect(patchPaths("echo '*** Add File: x'")).toEqual([])
  expect(patchPaths("")).toEqual([])
})
