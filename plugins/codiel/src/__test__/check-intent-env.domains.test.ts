import { expect, test } from "bun:test"
import path from "node:path"
import { readDomainsResult } from "../hooks/lib.js"
import {
  DOMAINS_CONFIG,
  gitRepo,
  mkdir,
  runScript,
  write
} from "./helpers/check-intent-env-fixtures.js"

// ドメインマップは .codiel/config.json の domains で持つ。readDomainsResult と
// check-intent-env が同じ答えを返すことを、1つの構成ごとに確かめる

function read(dir: string) {
  const { projectDocs } = runScript(dir)
  const result = readDomainsResult(dir)
  expect(projectDocs.domainsReadable).toBe(result.domains !== null)
  expect(projectDocs.domainCount).toBe(Object.keys(result.domains ?? {}).length)
  return result
}

function repoWithConfig(config: string | null): string {
  const dir = gitRepo()
  if (config !== null) write(dir, ".codiel/config.json", config)
  return dir
}

test("config.json の domains を読む", () => {
  const domains = { impl: ["src/**"], docs: ["docs/**", "README.md"] }
  expect(read(repoWithConfig(JSON.stringify({ domains })))).toStrictEqual({
    domains,
    unreadable: null
  })
})

test.each([
  ["domains_missing", null],
  ["domains_missing", "{}"],
  ["invalid_shape", '{"domains":null}'],
  ["invalid_shape", '{"domains":{}}'],
  ["invalid_shape", '{"domains":[]}'],
  ["invalid_shape", '{"domains":["src/**"]}'],
  ["invalid_shape", '{"domains":{"x":[]}}'],
  ["invalid_shape", '{"domains":{"x":[1]}}'],
  ["invalid_shape", '{"domains":{"x":"src/**"}}'],
  ["read_error", '{ "domains":'],
  ["read_error", "[]"]
])("マップを読めない理由は %s(config.json は %j)", (unreadable, config) => {
  expect(read(repoWithConfig(config)) as unknown).toStrictEqual({
    domains: null,
    unreadable
  })
})

test("config.json の別のキーが誤っていても、マップは読める", () => {
  const domains = { impl: ["src/**"] }
  const dir = repoWithConfig(JSON.stringify({ ticket: "jira", domains }))
  expect(read(dir).domains).toStrictEqual(domains)
})

test("サブフォルダから実行すると、祖先の .codiel のマップと git のルートの ARCHITECTURE.md を使う", () => {
  const dir = gitRepo()
  write(dir, "ARCHITECTURE.md", "# ARCHITECTURE\n")
  write(dir, "app/.codiel/config.json", DOMAINS_CONFIG)
  const sub = mkdir(dir, "app/src")
  expect(read(sub).unreadable).toBe(null)
  expect(runScript(sub).projectDocs.architecture).toBe(
    path.join(dir, "ARCHITECTURE.md")
  )
})

test("ARCHITECTURE.md に残る旧ブロックは読まない", () => {
  const dir = gitRepo()
  write(
    dir,
    "ARCHITECTURE.md",
    '```json metatron:domains\n{ "impl": ["src/**"] }\n```\n'
  )
  expect(read(dir) as unknown).toStrictEqual({
    domains: null,
    unreadable: "domains_missing"
  })
})
