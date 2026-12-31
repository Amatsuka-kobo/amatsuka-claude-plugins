import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  DOMAINS_CONFIG,
  gitRepo,
  INTENT_DOC,
  runScript,
  write
} from "./helpers/check-intent-env-fixtures.js"

// ---------------------------------------------------------------------------
// ケース 11: projectDocs と文書パスの解決
// ---------------------------------------------------------------------------

test("T14 回帰 7: ドメインマップの読み取り事実は従来どおり返る", () => {
  const readable = gitRepo()
  write(readable, ".codiel/config.json", DOMAINS_CONFIG)
  const readableOut = runScript(readable)
  expect(readableOut.projectDocs.domainsReadable).toBe(true)
  expect(readableOut.projectDocs.domainCount).toBe(2)

  const unreadable = gitRepo()
  const unreadableOut = runScript(unreadable)
  expect(unreadableOut.projectDocs.domainsReadable).toBe(false)
  expect(unreadableOut.projectDocs.domainCount).toBe(0)
})

test("ケース 11: ARCHITECTURE が無ければ projectDocs のパスは null", () => {
  const dir = gitRepo()
  const out = runScript(dir)
  expect(out.projectDocs.architecture).toBe(null)
  expect(out.configWarnings).toEqual([])
  expect(out.projectDocs.domainCount).toBe(0)
})

test("ARCHITECTURE.md が使えないファイルなら null と警告を返す", () => {
  const outside = write(gitRepo(), "x.md", "外\n")
  const cases: [string, (link: string, dir: string) => void][] = [
    ["外の既存ファイル", (link) => fs.symlinkSync(outside, link)],
    ["外のまだ無いパス", (link) => fs.symlinkSync(`${outside}.none`, link)],
    ["循環するリンク", (link) => fs.symlinkSync("ARCHITECTURE.md", link)],
    ["中のまだ無いパス", (link) => fs.symlinkSync("none.md", link)],
    ["フォルダ", (link) => fs.mkdirSync(link)]
  ]
  for (const [label, make] of cases) {
    const dir = gitRepo()
    make(path.join(dir, "ARCHITECTURE.md"), dir)
    const out = runScript(dir)
    expect(out.projectDocs.architecture, label).toBe(null)
    expect(out.configWarnings, label).toHaveLength(1)
  }
})

test("中を指すリンクの ARCHITECTURE.md は、ルートのパスを返す", () => {
  const dir = gitRepo()
  write(dir, "docs/arch.md", "# ARCHITECTURE\n")
  fs.symlinkSync("docs/arch.md", path.join(dir, "ARCHITECTURE.md"))
  const out = runScript(dir)
  expect(out.projectDocs.architecture).toBe(path.join(dir, "ARCHITECTURE.md"))
  expect(out.configWarnings).toEqual([])
})

test("projectDocs の項目", () => {
  expect(Object.keys(runScript(gitRepo()).projectDocs).sort()).toEqual([
    "architecture",
    "domainCount",
    "domainsReadable"
  ])
})

// ---------------------------------------------------------------------------
// ケース 17〜19: intent 文書
// ---------------------------------------------------------------------------

test("ケース 17: docs/intents/ が無ければ null を返し、作成もしない", () => {
  const dir = gitRepo()
  const out = runScript(dir)
  expect(out.intentsDir).toBe(null)
  expect(out.existingIntents).toEqual([])
  expect(fs.existsSync(path.join(dir, "docs", "intents"))).toBe(false)
})

test("ケース 18: intent 文書 2 件をファイル名昇順で返す", () => {
  const dir = gitRepo()
  write(
    dir,
    "docs/intents/2026-08-10-add-cache.md",
    INTENT_DOC("add-cache", "done", "42", "レスポンスキャッシュを入れる")
  )
  write(
    dir,
    "docs/intents/2026-08-16-add-oauth-login.md",
    INTENT_DOC("add-oauth-login", "approved", "", "OAuth ログインを足す")
  )
  write(dir, "docs/intents/notes.txt", "md ではないので拾わない\n")

  const out = runScript(dir)
  expect(out.intentsDir).toBe(path.join(dir, "docs/intents"))
  expect(out.existingIntents).toEqual([
    {
      file: "2026-08-10-add-cache.md",
      title: "レスポンスキャッシュを入れる",
      slug: "add-cache",
      status: "done",
      issue: "42",
      intent: "v1"
    },
    {
      file: "2026-08-16-add-oauth-login.md",
      title: "OAuth ログインを足す",
      slug: "add-oauth-login",
      status: "approved",
      issue: "",
      intent: "v1"
    }
  ])
})

test("ケース 19: frontmatter が壊れた intent 文書は落として続行する", () => {
  const dir = gitRepo()
  write(
    dir,
    "docs/intents/2026-08-01-broken.md",
    ["---", "intent: v1", "slug: broken", "# 閉じの --- が無い", ""].join("\n")
  )
  write(
    dir,
    "docs/intents/2026-08-02-nofm.md",
    "# intent: frontmatter が無い\n"
  )
  write(
    dir,
    "docs/intents/2026-08-03-ok.md",
    INTENT_DOC("ok", "approved", "", "正しい intent")
  )

  const out = runScript(dir)
  expect(out.existingIntents.map((i: { file: string }) => i.file)).toEqual([
    "2026-08-03-ok.md"
  ])
})

test("intent 書式: v1・v2・v3 の intent 文書をすべて列挙し、それぞれの intent の値を返す", () => {
  const dir = gitRepo()
  write(
    dir,
    "docs/intents/2026-08-10-add-cache.md",
    INTENT_DOC("add-cache", "done", "42", "レスポンスキャッシュを入れる")
  )
  write(
    dir,
    "docs/intents/2026-09-20-add-oauth-login.md",
    INTENT_DOC("add-oauth-login", "approved", "", "OAuth ログインを足す", "v2")
  )
  write(
    dir,
    "docs/intents/2026-12-31-add-export.md",
    INTENT_DOC("add-export", "approved", "", "書き出しを足す", "v3")
  )

  const out = runScript(dir)
  expect(
    out.existingIntents.map((i: { file: string; intent: string }) => ({
      file: i.file,
      intent: i.intent
    }))
  ).toEqual([
    { file: "2026-08-10-add-cache.md", intent: "v1" },
    { file: "2026-09-20-add-oauth-login.md", intent: "v2" },
    { file: "2026-12-31-add-export.md", intent: "v3" }
  ])
})

test("intent 書式 v2: リスト形式の値は項目値として読まない", () => {
  const dir = gitRepo()
  write(
    dir,
    "docs/intents/2026-09-21-list-value.md",
    [
      "---",
      "intent: v2",
      "slug: list-value",
      "status:",
      "  - approved",
      "issue: 7",
      "---",
      "",
      "# intent: リスト",
      ""
    ].join("\n")
  )

  const out = runScript(dir)
  expect(out.existingIntents[0].status).toBe("")
  expect(out.existingIntents[0].issue).toBe("7")
})

test("intent 書式 v2: ---x の行は frontmatter の閉じ区切りにならない", () => {
  const dir = gitRepo()
  write(
    dir,
    "docs/intents/2026-09-21-fake-close.md",
    [
      "---",
      "intent: v2",
      "slug: fake-close",
      "----x",
      "status: approved",
      "---",
      "",
      "# intent: 偽の閉じ",
      ""
    ].join("\n")
  )

  const out = runScript(dir)
  expect(out.existingIntents[0].status).toBe("approved")
})
