import { afterEach, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { Context } from "../context.js"
import { registerTools } from "../register.js"
import { DESCRIPTIONS } from "../symbol-tools.js"
import { DEFAULT_TIMINGS, type Timings } from "../timings.js"
import { INSTRUCTIONS } from "../tools.js"
import { RM } from "./helpers/rm.js"

const FAKE = fileURLToPath(
  new URL("../testing/fake-language-server.mjs", import.meta.url)
)
const T: Timings = {
  ...DEFAULT_TIMINGS,
  // 負荷で、偽の言語サーバーの起動が2秒を超えることがある。起動の上限を確かめるテストは、別の値を渡す
  startupMs: 20_000,
  requestMs: 1000,
  // Windows では、taskkill の起動に100ミリ秒以上かかる。1段階を、それより十分長くする。停止の時間は、このファイルでは確かめない
  stopStepMs: process.platform === "win32" ? 500 : 100,
  retryDelayMs: 10,
  gitMs: 5000,
  rootsMs: 100,
  registrationMs: 300
}
/** 設計書の表の9つのツール */
const NAMES = [
  "diagnostics",
  "inspect",
  "hover",
  "definition",
  "implementation",
  "references",
  "symbols",
  "workspace_symbols",
  "call_hierarchy"
]

const contexts: Context[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.stop()))
  for (const dir of dirs.splice(0)) fs.rmSync(dir, RM)
})

function mkdir(): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-reg-"))
  )
  dirs.push(dir)
  return dir
}

/** 9つのツールを登録した MCP サーバーに、メモリの中でつないだクライアント */
async function connected() {
  const root = mkdir()
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"])
    delete env[key]
  execFileSync("git", ["init", "-b", "main"], {
    cwd: root,
    env,
    stdio: "ignore"
  })
  const userDir = mkdir()
  fs.writeFileSync(
    path.join(userDir, "cogni-code.json"),
    JSON.stringify({
      lspServers: {
        fake0: {
          command: process.execPath,
          args: [FAKE, "--diag=static", "--lsp=all"],
          extensionToLanguage: { ".txt": "plaintext" }
        }
      }
    })
  )
  const context = new Context(
    { listRoots: async () => [root], onChanged() {} },
    { CLAUDE_CONFIG_DIR: userDir, CLAUDE_PLUGIN_DATA: mkdir() },
    T,
    async () => "approved"
  )
  contexts.push(context)
  const server = new McpServer({ name: "s", version: "0" })
  registerTools(server, context, T)
  const client = new Client({ name: "c", version: "0" })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const file = path.join(root, "a.txt")
  fs.writeFileSync(file, "def foo\nfoo()\n")
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args })
    const content = result.content as { type: string; text: string }[]
    return { text: content[0]?.text ?? "", isError: result.isError === true }
  }
  return { client, file, call }
}

test("registerTools は、9つのツールを、読み取り専用として登録する", async () => {
  const { client } = await connected()
  const { tools } = await client.listTools()
  expect(tools.map((t) => t.name).sort()).toEqual([...NAMES].sort())
  for (const tool of tools) {
    expect(tool.annotations?.readOnlyHint, tool.name).toBe(true)
    expect(tool.description?.length ?? 0, tool.name).toBeGreaterThan(20)
  }
})

test("登録したツールを、クライアントから呼べる", async () => {
  const { file, call } = await connected()
  const at = { file, line: 2, symbol: "foo" }
  const expected: [string, Record<string, unknown>, string][] = [
    ["diagnostics", { files: [file] }, "指摘なし"],
    ["inspect", at, "型とドキュメント"],
    ["hover", at, "  | type of foo"],
    ["definition", at, "定義 1件"],
    ["implementation", at, "実装 1件"],
    ["references", at, "参照 2件"],
    ["symbols", { file }, "シンボル 1件"],
    ["workspace_symbols", { file, query: "fo" }, "に一致するシンボル 1件"],
    ["call_hierarchy", at, "呼び出し元 1件"]
  ]
  for (const [name, args, part] of expected) {
    const { text, isError } = await call(name, args)
    expect(isError, name).toBe(false)
    expect(text.split("\n")[0], name).toBe(file)
    expect(text, name).toContain(part)
  }
})

test("位置の入力を、スキーマで確かめる", async () => {
  const { file, call } = await connected()
  const bad: Record<string, unknown>[] = [
    { file, line: 0, symbol: "foo" },
    { file, line: 1.5, symbol: "foo" },
    { file, line: 1, symbol: "" },
    { file, line: 1, symbol: "x".repeat(201) },
    { file, line: 1, symbol: "foo", occurrence: 0 },
    { file, line: 1 }
  ]
  for (const args of bad) {
    const result = await call("hover", args).catch(() => ({ isError: true }))
    expect(result.isError, JSON.stringify(args).slice(0, 60)).toBe(true)
  }
})

test("8つのツールに、説明文がある", () => {
  expect(Object.keys(DESCRIPTIONS).sort()).toEqual(
    NAMES.filter((name) => name !== "diagnostics").sort()
  )
})

test("instructions は、9つのツールの使いどころを書く", () => {
  for (const name of NAMES) expect(INSTRUCTIONS, name).toContain(name)
  expect(INSTRUCTIONS).toMatch(/inspect を最初に使う/)
  expect(INSTRUCTIONS).toContain("line")
  expect(INSTRUCTIONS).toContain("symbol")
  expect(INSTRUCTIONS).toContain("occurrence")
  expect(INSTRUCTIONS.split("\n").length).toBeLessThanOrEqual(8)
})
