// bin/cogni-code-mcp を拡張子なしのパスで起動し、MCP サーバーが応答することを確かめる。
// Unix では shebang の sh のランチャー、Windows では同じ場所の .exe が動く。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の2と5を参照。

import { afterAll, describe, expect, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
)
const launcher = path.join(pluginRoot, "bin", "cogni-code-mcp")
const project = fs.mkdtempSync(path.join(os.tmpdir(), "cogni-code-launcher-"))
afterAll(() => fs.rmSync(project, { recursive: true, force: true }))

/** 実際に起動でき、終了コード0を返すかで、その実行環境が使えるかを決める */
function hasRuntime(name: string): boolean {
  const r = spawnSync(name, ["--version"], { stdio: "ignore" })
  return r.error === undefined && r.status === 0
}

const runtimes = ["node", "bun", "deno"].filter(hasRuntime)

function env(runtime: string | undefined): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...process.env }
  if (runtime === undefined) delete e.AMATSUKA_JS_RUNTIME
  else e.AMATSUKA_JS_RUNTIME = runtime
  return e
}

/** initialize と tools/list を送り、返ったツールの数と、終了コードか標準エラーを返す */
function handshake(
  runtime: string | undefined
): Promise<{ tools: number | null; code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    // プロジェクトのディレクトリで起動する。Claude Code は MCP サーバーをプロジェクトで起動する
    const child = spawn(launcher, [], {
      cwd: project,
      env: env(runtime),
      stdio: ["pipe", "pipe", "pipe"]
    })
    let out = ""
    let stderr = ""
    let tools: number | null = null
    const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`)
    const timer = setTimeout(() => child.kill(), 20_000)
    child.stderr.on("data", (c) => {
      stderr += c
    })
    child.stdout.on("data", (c) => {
      out += c
      for (;;) {
        const i = out.indexOf("\n")
        if (i < 0) break
        const line = out.slice(0, i).trim()
        out = out.slice(i + 1)
        if (line === "") continue
        const m = JSON.parse(line) as {
          id?: number
          result?: { tools?: unknown[] }
        }
        if (m.id === 1) {
          send({ jsonrpc: "2.0", method: "notifications/initialized" })
          send({ jsonrpc: "2.0", id: 2, method: "tools/list" })
        } else if (m.id === 2) {
          tools = m.result?.tools?.length ?? null
          child.stdin.end()
        }
      }
    })
    child.on("exit", (code) => {
      clearTimeout(timer)
      resolve({ tools, code, stderr })
    })
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "launcher-test", version: "0" }
      }
    })
  })
}

describe("MCP サーバーのランチャー", () => {
  test("Unix 用の sh のランチャーと Windows 用の .exe がある", () => {
    expect(fs.existsSync(launcher)).toBe(true)
    expect(fs.existsSync(`${launcher}.exe`)).toBe(true)
  })

  test.each(runtimes)("%s で起動し、9ツールを返す", async (runtime) => {
    const r = await handshake(runtime)
    expect(r.tools, r.stderr).toBe(9)
    expect(r.code).toBe(0)
  }, 30_000)

  test("未設定なら node で起動する", async () => {
    const r = await handshake(undefined)
    expect(r.tools, r.stderr).toBe(9)
    expect(r.code).toBe(0)
  }, 30_000)

  test("不正な値は理由を出して終了コード1になる", async () => {
    for (const value of ["python", "de\u00adno"]) {
      const r = await handshake(value)
      expect(r.tools).toBeNull()
      expect(r.code).toBe(1)
      expect(r.stderr).toContain(
        "AMATSUKA_JS_RUNTIME must be node, bun or deno"
      )
    }
  }, 30_000)

  // bun test に test.runIf は無いので skipIf で書く
  test.skipIf(process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES !== "1")(
    "CI では node・bun・deno が揃っている",
    () => {
      expect(runtimes).toEqual(["node", "bun", "deno"])
    }
  )
})
