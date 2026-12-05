import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import type { ServerDefinition } from "../config.js"
import { LanguageServer } from "../language-server.js"
import { DEFAULT_TIMINGS } from "../timings.js"
import { shimTarget } from "../windows-command.js"
import { RM } from "./helpers/rm.js"

const ON_CI_WINDOWS = process.platform === "win32" && !!process.env.CI
const dirs: string[] = []
const started: LanguageServer[] = []

afterAll(async () => {
  await Promise.all(started.map((server) => server.stop()))
  for (const dir of dirs) fs.rmSync(dir, RM)
})

/** npm の本体。npm.cmd は、spawn で起動できない */
const npmCli = path.join(
  path.dirname(process.execPath),
  "node_modules",
  "npm",
  "bin",
  "npm-cli.js"
)

type Descendant = { pid: number; commandLine: string }

/** pid のプロセスの、子孫の pid とコマンドライン。PowerShell で、親の pid から引く */
function descendants(pid: number): Descendant[] {
  const out = execFileSync(
    path.join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe"
    ),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)" }'
    ],
    { encoding: "utf8", timeout: 60000 }
  )
  const children = new Map<number, Descendant[]>()
  for (const row of out.split(/\r?\n/)) {
    const [child, parent, ...rest] = row.trim().split(" ")
    const childPid = Number(child)
    const parentPid = Number(parent)
    if (!Number.isInteger(childPid) || !Number.isInteger(parentPid)) continue
    children.set(parentPid, [
      ...(children.get(parentPid) ?? []),
      { pid: childPid, commandLine: rest.join(" ") }
    ])
  }
  const found: Descendant[] = []
  const queue = [pid]
  for (let next = queue.shift(); next !== undefined; next = queue.shift())
    for (const child of children.get(next) ?? []) {
      found.push(child)
      queue.push(child.pid)
    }
  return found
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(cond: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  while (!cond()) {
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return true
}

/** 一時ディレクトリに、npm でパッケージを入れる。node_modules/.bin を返す */
function npmInstall(...packages: string[]): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-shim-"))
  )
  dirs.push(dir)
  fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}')
  execFileSync(
    process.execPath,
    [npmCli, "install", "--no-audit", "--no-fund", ...packages],
    { cwd: dir, stdio: "pipe", timeout: 150000 }
  )
  return path.join(dir, "node_modules", ".bin")
}

// パッケージマネージャーが作る .cmd を、Windows のランナーで作って確かめる。ネットワークを使う
describe.skipIf(!ON_CI_WINDOWS)("パッケージマネージャーが作る .cmd", () => {
  test("pnpm が作る .cmd から、スクリプトを読める", () => {
    const bin = path.resolve("node_modules", ".bin")
    const name = fs.readdirSync(bin).find((entry) => /^tsc\.cmd$/i.test(entry))
    expect(name).toBeDefined()
    const text = fs.readFileSync(path.join(bin, name ?? ""), "utf8")
    expect(shimTarget(text), text).toBe("..\\typescript\\bin\\tsc")
  })

  test("npm が作る .cmd から、スクリプトを読める。.cmd は、そのままでは起動できない", () => {
    const bin = npmInstall("semver")
    const shim = path.join(bin, "semver.cmd")
    const text = fs.readFileSync(shim, "utf8")
    expect(shimTarget(text), text).toBe("..\\semver\\bin\\semver.js")
    expect(() => execFileSync(shim, ["1.2.3"])).toThrow(/EINVAL/)
  }, 180000)

  test("npm で入れた実物の言語サーバーを、名前だけのコマンドで起動して、止める", async () => {
    // TypeScript 7 は tsserver.js を持たず、typescript-language-server が使えない
    const bin = npmInstall("typescript-language-server", "typescript@5")
    // 言語サーバーは、ワークスペースの node_modules から TypeScript を探す
    const root = path.dirname(path.dirname(bin))
    const definition: ServerDefinition = {
      name: "typescript",
      command: "typescript-language-server",
      args: ["--stdio"],
      extensionToLanguage: { ".ts": "typescript" },
      env: { PATH: [bin, path.dirname(process.execPath)].join(path.delimiter) },
      source: "user"
    }
    const options = { preferLocalBin: false }
    const server = await LanguageServer.start(
      definition,
      root,
      DEFAULT_TIMINGS,
      options
    )
    started.push(server)
    expect(server.hasExited).toBe(false)
    expect(server.capabilities.hoverProvider).toBeTruthy()
    // 言語サーバーは、tsserver を子プロセスとして起動する。tsserver が現れるまで待つ。その間に見えた子孫を、全部覚える
    const pid = server.pid ?? 0
    const seen = new Map<number, string>()
    const isTsserver = (commandLine: string) => /tsserver/i.test(commandLine)
    await until(() => {
      for (const child of descendants(pid))
        seen.set(child.pid, child.commandLine)
      return [...seen.values()].some(isTsserver)
    }, 60000)
    const tsservers = [...seen].filter(([, commandLine]) =>
      isTsserver(commandLine)
    )
    expect(tsservers.length, [...seen.values()].join("\n")).toBeGreaterThan(0)
    await server.stop()
    expect(server.hasExited).toBe(true)
    // 止めた後に、tsserver を含む、見えた子孫が残らない
    await until(() => ![...seen.keys()].some(alive), 10000)
    expect([...seen].filter(([child]) => alive(child))).toEqual([])
    // 強制的に終了した後も、同じワークスペースで起動し直せる
    const again = await LanguageServer.start(
      definition,
      root,
      DEFAULT_TIMINGS,
      options
    )
    started.push(again)
    expect(again.capabilities.hoverProvider).toBeTruthy()
    await again.stop()
    expect(again.hasExited).toBe(true)
  }, 240000)
})
