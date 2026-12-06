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

type Process = { pid: number; parent: number; commandLine: string }

/** 動いているプロセスの、pid・親の pid・コマンドライン。PowerShell で取る */
function processes(): Process[] {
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
  const found: Process[] = []
  for (const row of out.split(/\r?\n/)) {
    const [pid, parent, ...rest] = row.trim().split(" ")
    if (!Number.isInteger(Number(pid)) || !Number.isInteger(Number(parent)))
      continue
    found.push({
      pid: Number(pid),
      parent: Number(parent),
      commandLine: rest.join(" ")
    })
  }
  return found
}

/** pid のプロセスの、子孫 */
function descendants(pid: number): Process[] {
  const all = processes()
  const found: Process[] = []
  const queue = [pid]
  for (let next = queue.shift(); next !== undefined; next = queue.shift())
    for (const child of all.filter((p) => p.parent === next)) {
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

// 入れるバージョンを固定する。新しいリリースで、関係の無い変更のジョブが落ちないようにする。依存の先のバージョンは、固定していない
const SEMVER = "semver@7.8.6"
const TS_LANGUAGE_SERVER = "typescript-language-server@6.1.0"
// TypeScript 7 は tsserver.js を持たず、typescript-language-server が使えない
const TYPESCRIPT = "typescript@5.9.3"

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
    const bin = npmInstall(SEMVER)
    const shim = path.join(bin, "semver.cmd")
    const text = fs.readFileSync(shim, "utf8")
    expect(shimTarget(text), text).toBe("..\\semver\\bin\\semver.js")
    expect(() => execFileSync(shim, ["1.2.3"])).toThrow(/EINVAL/)
  }, 180000)

  // 言語サーバーは、npm install -g で入れることが多い。.cmd の置き場所と、指すパスの形が、ローカルと違う
  test("npm がグローバルに入れて作る .cmd から、スクリプトを読める", () => {
    const prefix = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), "cogni-global-"))
    )
    dirs.push(prefix)
    execFileSync(
      process.execPath,
      [
        npmCli,
        "install",
        "--global",
        "--prefix",
        prefix,
        "--no-audit",
        "--no-fund",
        SEMVER
      ],
      { stdio: "pipe", timeout: 150000 }
    )
    const text = fs.readFileSync(path.join(prefix, "semver.cmd"), "utf8")
    expect(shimTarget(text), text).toBe("node_modules\\semver\\bin\\semver.js")
  }, 180000)

  /** 言語サーバーを、名前だけのコマンドで起動し、応答を確かめて、止める。止めた後に、プロセスが残らないことを見る */
  async function startAndStop(
    bin: string,
    command: string,
    extension: string,
    languageId: string
  ): Promise<void> {
    const root = path.dirname(path.dirname(bin))
    const definition: ServerDefinition = {
      name: command,
      command,
      args: ["--stdio"],
      extensionToLanguage: { [extension]: languageId },
      env: { PATH: [bin, path.dirname(process.execPath)].join(path.delimiter) },
      source: "user"
    }
    const server = await LanguageServer.start(
      definition,
      root,
      DEFAULT_TIMINGS,
      { preferLocalBin: false }
    )
    started.push(server)
    expect(server.hasExited).toBe(false)
    expect(server.capabilities.hoverProvider).toBeTruthy()
    const pid = server.pid ?? 0
    const children = descendants(pid)
    await server.stop()
    expect(server.hasExited).toBe(true)
    await until(() => !alive(pid) && !children.some((p) => alive(p.pid)), 15000)
    expect(alive(pid)).toBe(false)
    expect(children.filter((p) => alive(p.pid))).toEqual([])
    const marker = path.basename(root).toLowerCase()
    const leftovers = () =>
      processes().filter((p) => p.commandLine.toLowerCase().includes(marker))
    await until(() => leftovers().length === 0, 15000)
    expect(leftovers().map((p) => p.commandLine)).toEqual([])
  }

  /** 一時ディレクトリを作り、install で、パッケージを入れる。node_modules/.bin を返す */
  function installWith(
    install: (dir: string) => void,
    files: Record<string, string> = {}
  ): string {
    const dir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), "cogni-shim-"))
    )
    dirs.push(dir)
    fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}')
    for (const [name, text] of Object.entries(files))
      fs.writeFileSync(path.join(dir, name), text)
    install(dir)
    return path.join(dir, "node_modules", ".bin")
  }

  /** PATH の .cmd が指すスクリプトを、node で実行する。pnpm.cmd は、spawn で起動できない */
  function runShim(name: string, args: string[], cwd: string): void {
    const found = (process.env.PATH ?? "")
      .split(path.delimiter)
      .map((dir) => path.join(dir, `${name}.cmd`))
      .find((file) => fs.existsSync(file))
    if (!found) throw new Error(`${name}.cmd が PATH に無い`)
    const target = shimTarget(fs.readFileSync(found, "utf8"))
    if (!target) throw new Error(`${found} を読めない`)
    execFileSync(
      process.execPath,
      [path.join(path.dirname(found), target), ...args],
      { cwd, stdio: "pipe", timeout: 200000 }
    )
  }

  const PYRIGHT = "pyright@1.1.414"
  const YARN = "yarn@1.22.22"

  test("npm で入れた pyright-langserver を、起動して、止める", async () => {
    const bin = npmInstall(PYRIGHT)
    await startAndStop(bin, "pyright-langserver", ".py", "python")
  }, 240000)

  test("pnpm で入れた実物の言語サーバーを、起動して、止める", async () => {
    // pnpm の .cmd は、NODE_PATH を設定する。設定せずに、起動できる
    const bin = installWith(
      (dir) =>
        runShim("pnpm", ["add", TS_LANGUAGE_SERVER, TYPESCRIPT, PYRIGHT], dir),
      // 一時ディレクトリを、ほかのワークスペースの一部として扱わせない
      { "pnpm-workspace.yaml": "packages: []\n" }
    )
    const text = fs.readFileSync(
      path.join(bin, "pyright-langserver.cmd"),
      "utf8"
    )
    expect(text).toContain("NODE_PATH")
    expect(shimTarget(text), text).toBe("..\\pyright\\langserver.index.js")
    await startAndStop(bin, "typescript-language-server", ".ts", "typescript")
    await startAndStop(bin, "pyright-langserver", ".py", "python")
  }, 400000)

  test("yarn 1 で入れた実物の言語サーバーを、起動して、止める", async () => {
    const yarnBin = npmInstall(YARN)
    const yarnJs = path.join(yarnBin, "..", "yarn", "bin", "yarn.js")
    const bin = installWith((dir) => {
      execFileSync(
        process.execPath,
        [yarnJs, "add", TS_LANGUAGE_SERVER, TYPESCRIPT, PYRIGHT],
        { cwd: dir, stdio: "pipe", timeout: 200000 }
      )
    })
    const text = fs.readFileSync(
      path.join(bin, "pyright-langserver.cmd"),
      "utf8"
    )
    expect(shimTarget(text), text).toBe("..\\pyright\\langserver.index.js")
    await startAndStop(bin, "typescript-language-server", ".ts", "typescript")
    await startAndStop(bin, "pyright-langserver", ".py", "python")
  }, 500000)

  test("npm で入れた実物の言語サーバーを、名前だけのコマンドで起動して、止める", async () => {
    const bin = npmInstall(TS_LANGUAGE_SERVER, TYPESCRIPT)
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
    // 言語サーバーは、tsserver を子プロセスとして起動する。tsserver が現れるまで待つ
    const pid = server.pid ?? 0
    const isTsserver = (p: Process) => /tsserver/i.test(p.commandLine)
    let children: Process[] = []
    await until(() => {
      children = descendants(pid)
      return children.some(isTsserver)
    }, 60000)
    expect(
      children.filter(isTsserver).length,
      children.map((p) => p.commandLine).join("\n")
    ).toBeGreaterThan(0)
    // 止めた後の検査は、コマンドラインの中の、一時ディレクトリの名前に頼る。tsserver のコマンドラインが、その名前を含むことを、先に確かめる
    const marker = path.basename(root).toLowerCase()
    const named = (p: Process) => p.commandLine.toLowerCase().includes(marker)
    const tsservers = children.filter(isTsserver)
    expect(tsservers.filter(named), tsservers[0]?.commandLine).toEqual(
      tsservers
    )
    await server.stop()
    expect(server.hasExited).toBe(true)
    // 止めた後に、このワークスペースのプロセスが、1つも残らない。親子の関係が切れたプロセスも、見つかる
    const leftovers = () => processes().filter(named)
    await until(() => leftovers().length === 0, 15000)
    expect(leftovers().map((p) => p.commandLine)).toEqual([])
    // コマンドラインに名前の入らない子孫も、残らない
    await until(() => !children.some((p) => alive(p.pid)), 10000)
    expect(children.filter((p) => alive(p.pid))).toEqual([])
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
