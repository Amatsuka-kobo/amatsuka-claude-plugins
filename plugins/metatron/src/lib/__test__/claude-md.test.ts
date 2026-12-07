import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, expect, test } from "vitest"
import { existingMentions } from "../claude-md.js"

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

function mkTmp(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "metatron-claude-md-"))
  tmpDirs.push(dir)
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), body, "utf8")
  }
  return dir
}

const mentioned = (files: Record<string, string>): Set<string> =>
  existingMentions(mkTmp(files))

test("L1: CLAUDE.md が無ければ何も数えない", () => {
  expect(mentioned({})).toStrictEqual(new Set())
})

test("L3: 行の途中・箇条書き・./ 付きの @メンションも数える", () => {
  for (const text of [
    "詳細は @ARCHITECTURE.md を読む。\n- @./docs/GOTCHAS.md\n",
    "See @ARCHITECTURE.md. Also @docs/GOTCHAS.md\n"
  ]) {
    expect(mentioned({ "CLAUDE.md": text }), text).toStrictEqual(
      new Set(["ARCHITECTURE.md", "docs/GOTCHAS.md"])
    )
  }
})

test("L4: .claude/CLAUDE.md の ../ 付きの @メンションは docRoot からの相対で数える", () => {
  expect(
    mentioned({ ".claude/CLAUDE.md": "@../ARCHITECTURE.md\n" })
  ).toStrictEqual(new Set(["ARCHITECTURE.md"]))
})

test("L6: コードフェンスとインラインコードの中の @ は import にならないので数えない", () => {
  expect(
    mentioned({
      "CLAUDE.md":
        "# P\n\n```\n@ARCHITECTURE.md\n```\n\n書き方は `@docs/GOTCHAS.md` の形。\n"
    })
  ).toStrictEqual(new Set())
})

test("L7: CRLF の CLAUDE.md も読む", () => {
  expect(
    mentioned({ "CLAUDE.md": "# P\r\n\r\n@ARCHITECTURE.md\r\n" })
  ).toStrictEqual(new Set(["ARCHITECTURE.md"]))
})

test("L9: info string 付きのフェンス行は閉じにならず、インラインコードの <!-- はコメントにならない", () => {
  expect(
    mentioned({
      "CLAUDE.md": "```\n```ts\n@ARCHITECTURE.md\n```\n@docs/GOTCHAS.md\n"
    })
  ).toStrictEqual(new Set(["docs/GOTCHAS.md"]))
  expect(
    mentioned({
      "CLAUDE.md": "`<!--` は始まりの記号\n@ARCHITECTURE.md\n`-->`\n"
    })
  ).toStrictEqual(new Set(["ARCHITECTURE.md"]))
})

test("L8: 長いフェンス・字下げしたフェンス・HTML コメントの中の @ は数えない", () => {
  for (const text of [
    "````\n```\n@ARCHITECTURE.md\n```\n@docs/GOTCHAS.md\n````\n",
    "- 例\n\n    ```\n    @ARCHITECTURE.md\n    @docs/GOTCHAS.md\n    ```\n",
    "<!--\n@ARCHITECTURE.md\n-->\n<!-- @docs/GOTCHAS.md -->\n"
  ]) {
    expect(mentioned({ "CLAUDE.md": text }), text).toStrictEqual(new Set())
  }
})
