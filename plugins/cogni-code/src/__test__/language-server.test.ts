import { afterEach, describe, expect, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { ServerDefinition } from "../config.js"
import { JsonRpcError, JsonRpcTimeoutError } from "../jsonrpc.js"
import {
  LanguageServer,
  ServerExitedError,
  StartError,
  type StartOptions
} from "../language-server.js"
import { DEFAULT_TIMINGS, type Timings } from "../timings.js"
import { nodeExecPath } from "./helpers/node.js"
import { RM } from "./helpers/rm.js"

const FAKE = fileURLToPath(
  new URL("../testing/fake-language-server.mjs", import.meta.url)
)
const T: Timings = {
  ...DEFAULT_TIMINGS,
  // 負荷で、偽の言語サーバーの起動が2秒を超えることがある。起動の上限を確かめるテストは、別の値を渡す
  startupMs: 20_000,
  requestMs: 300,
  // Windows では、taskkill の起動に100ミリ秒以上かかる。1段階を、それより十分長くする
  stopStepMs: process.platform === "win32" ? 500 : 100,
  retryDelayMs: 10
}

type LogEntry = {
  boot?: {
    pid: number
    cwd: string
    env: Record<string, string>
    argv: string[]
  }
  in?: { method: string; params: Record<string, unknown> }
  signal?: string
  reply?: { method: string; result?: unknown; error?: { code: number } }
}

/** preferLocalBin を省いたら true で起動する、テスト用の入口 */
const startServer = (
  def: ServerDefinition,
  root: string,
  timings: Timings,
  options: Partial<StartOptions> = {}
) =>
  LanguageServer.start(def, root, timings, {
    preferLocalBin: true,
    ...options
  })

const started: LanguageServer[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.stop()))
  for (const dir of dirs.splice(0)) fs.rmSync(dir, RM)
})

function mkdir(): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-ls-"))
  )
  dirs.push(dir)
  return dir
}

type Env = {
  root: string
  logPath: string
  def: ServerDefinition
  log: () => LogEntry[]
}

function env(
  args: string[] = [],
  overrides: Partial<ServerDefinition> = {}
): Env {
  const root = mkdir()
  const logPath = path.join(mkdir(), "log.jsonl")
  const def: ServerDefinition = {
    name: "fake",
    command: process.execPath,
    args: [FAKE, `--log=${logPath}`, ...args],
    extensionToLanguage: { ".txt": "plaintext" },
    source: "user",
    ...overrides
  }
  const log = (): LogEntry[] =>
    fs.existsSync(logPath)
      ? fs
          .readFileSync(logPath, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as LogEntry)
      : []
  return { root, logPath, def, log }
}

async function start(
  args: string[] = [],
  overrides: Partial<ServerDefinition> = {},
  timings: Timings = T
): Promise<Env & { server: LanguageServer }> {
  const e = env(args, overrides)
  const server = await startServer(e.def, e.root, timings)
  started.push(server)
  return { ...e, server }
}

/** 条件が真になるまで待つ。偽の言語サーバーがログを書くのを待つために使う */
async function until(cond: () => boolean, ms = 10_000): Promise<void> {
  const deadline = performance.now() + ms
  while (!cond()) {
    if (performance.now() > deadline) throw new Error("条件が満たされなかった")
    await new Promise((r) => setTimeout(r, 10))
  }
}

const received = (log: LogEntry[], method: string) =>
  log
    .filter((e) => e.in?.method === method)
    .map((e) => e.in?.params as Record<string, unknown>)
const methods = (log: LogEntry[]) =>
  log.flatMap((e) => (e.in ? [e.in.method] : []))
const startError = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error("起動に成功してしまった")
    },
    (e: unknown) => e as StartError
  )

function write(root: string, name: string, text: string): string {
  const file = path.join(root, name)
  fs.writeFileSync(file, text)
  return file
}

describe("起動", () => {
  test("initialize に processId・rootUri・workspaceFolders と、設計書の表の capabilities を送る", async () => {
    const { root, log } = await start()
    const [params] = received(log(), "initialize")
    const rootUri = pathToFileURL(root).href
    expect(params).toMatchObject({
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri }],
      capabilities: {
        textDocument: {
          synchronization: { didSave: true },
          publishDiagnostics: { versionSupport: true },
          diagnostic: { dynamicRegistration: true },
          hover: { contentFormat: ["markdown", "plaintext"] },
          definition: { linkSupport: true },
          references: {},
          implementation: { linkSupport: true },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          callHierarchy: {}
        },
        workspace: {
          configuration: true,
          workspaceFolders: true,
          didChangeWatchedFiles: { dynamicRegistration: true },
          symbol: {}
        },
        window: { workDoneProgress: true }
      }
    })
    expect(params).not.toHaveProperty("initializationOptions")
    await until(() => methods(log()).includes("initialized"))
  })

  test("カレントディレクトリは root、PATH の先頭は <root>/node_modules/.bin", async () => {
    const { root, log } = await start()
    const boot = log()[0]?.boot
    expect(boot?.cwd).toBe(root)
    expect(boot?.env.PATH?.split(path.delimiter)[0]).toBe(
      path.join(root, "node_modules", ".bin")
    )
  })

  test("preferLocalBin が false なら、PATH の先頭に node_modules/.bin を加えない", async () => {
    const e = env()
    const server = await startServer(e.def, e.root, T, {
      preferLocalBin: false
    })
    started.push(server)
    const first = e.log()[0]?.boot?.env.PATH?.split(path.delimiter)[0]
    expect(first).not.toBe(path.join(e.root, "node_modules", ".bin"))
    expect(first).toBe(process.env.PATH?.split(path.delimiter)[0])
  })

  test("initializationOptions と env をサーバー定義から渡す", async () => {
    const { log } = await start([], {
      initializationOptions: { a: 1 },
      env: { COGNI_TEST: "yes" }
    })
    expect(received(log(), "initialize")[0]?.initializationOptions).toEqual({
      a: 1
    })
    expect(log()[0]?.boot?.env.COGNI_TEST).toBe("yes")
  })

  test("settings があれば initialized の後に workspace/didChangeConfiguration を送る", async () => {
    const { log } = await start([], { settings: { a: { x: 1 } } })
    await until(() =>
      methods(log()).includes("workspace/didChangeConfiguration")
    )
    const order = methods(log())
    expect(order.indexOf("workspace/didChangeConfiguration")).toBeGreaterThan(
      order.indexOf("initialized")
    )
    expect(received(log(), "workspace/didChangeConfiguration")[0]).toEqual({
      settings: { a: { x: 1 } }
    })
  })

  test("pid は偽のサーバーの boot.pid と同じ", async () => {
    const { server, log } = await start()
    expect(server.pid).toBe<unknown>(log()[0]?.boot?.pid)
  })

  test("コマンドが無ければ StartError で failure は not-found、detail はコマンド名", async () => {
    const e = env([], { command: "cogni-code-no-such-command" })
    const err = await startError(startServer(e.def, e.root, T))
    expect(err).toBeInstanceOf(StartError)
    expect(err.failure).toBe("not-found")
    expect(err.detail).toBe("cogni-code-no-such-command")
    expect(err.serverName).toBe("fake")
  })

  test("名前だけのコマンドを、ワークスペースのルートから探さない", async () => {
    // 信頼しないリポジトリが、ルートに、言語サーバーと同じ名前の実行ファイルを置いた場合である。
    // Windows の CreateProcess は、名前だけのコマンドを、カレントディレクトリからも探す
    const e = env([], { command: "cogni-code-probe" })
    const exe = process.platform === "win32" ? ".exe" : ""
    const planted = path.join(e.root, `cogni-code-probe${exe}`)
    fs.copyFileSync(process.execPath, planted)
    fs.chmodSync(planted, 0o755)
    const err = await startError(startServer(e.def, e.root, T))
    expect(err).toBeInstanceOf(StartError)
    expect(err.failure).toBe("not-found")
    expect(e.log()).toEqual([])
  })

  describe("引数の受け渡し", () => {
    /** シェルが解釈する記号を含む引数 */
    const ODD = [
      "a&b",
      "c|d",
      "%PATH%",
      "%CD%",
      '"q"',
      "^x",
      "a b",
      "<in",
      ">out",
      "!v!",
      "(p)",
      "e\\",
      'f\\"g',
      "日本語",
      ""
    ]

    test("設定の args は、記号を含んでも、解釈を変えられずに渡る", async () => {
      const e = env(ODD)
      const server = await startServer(e.def, e.root, T)
      started.push(server)
      expect(e.log()[0]?.boot?.argv.slice(1)).toEqual(ODD)
    })

    // npm が作る形の .cmd を、探す場所に置く。指すスクリプトは、偽の言語サーバーである
    test.skipIf(process.platform !== "win32")(
      "Windows で、.cmd のコマンドを、シェルを通さずに起動する。記号を含む args も、そのまま渡る",
      async () => {
        const e = env(ODD)
        const base = mkdir()
        fs.mkdirSync(path.join(base, "bin"))
        fs.mkdirSync(path.join(base, "pkg"))
        fs.copyFileSync(FAKE, path.join(base, "pkg", "fake.mjs"))
        fs.writeFileSync(
          path.join(base, "bin", "fakels.cmd"),
          [
            "@ECHO off",
            "GOTO start",
            ":find_dp0",
            "SET dp0=%~dp0",
            "EXIT /b",
            ":start",
            "SETLOCAL",
            "CALL :find_dp0",
            "",
            'IF EXIST "%dp0%\\node.exe" (',
            '  SET "_prog=%dp0%\\node.exe"',
            ") ELSE (",
            '  SET "_prog=node"',
            "  SET PATHEXT=%PATHEXT:;.JS;=;%",
            ")",
            "",
            'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\..\\pkg\\fake.mjs" %*',
            ""
          ].join("\r\n")
        )
        const def = {
          ...e.def,
          command: "fakels",
          // 偽の言語サーバーのパスは、.cmd が指す。args には書かない
          args: e.def.args.slice(1),
          env: {
            PATH: [path.join(base, "bin"), path.dirname(nodeExecPath())].join(
              path.delimiter
            )
          }
        }
        const server = await startServer(def, e.root, T)
        started.push(server)
        const boot = e.log()[0]?.boot
        expect(boot?.pid).toBe(server.pid)
        expect(boot?.argv.slice(1)).toEqual(ODD)
      }
    )

    test.skipIf(process.platform !== "win32")(
      "Windows で、読めない形の .cmd は、起動せずに unsupported-script",
      async () => {
        const e = env()
        const bin = mkdir()
        const marker = path.join(mkdir(), "ran.txt")
        fs.writeFileSync(
          path.join(bin, "plain.cmd"),
          `@echo ran> "${marker}"\r\n`
        )
        const err = await startError(
          startServer(
            { ...e.def, command: "plain", env: { PATH: bin } },
            e.root,
            T
          )
        )
        expect(err.failure).toBe("unsupported-script")
        expect(fs.existsSync(marker)).toBe(false)
      }
    )
  })

  describe("ワークスペースの中を指すパスのコマンド", () => {
    /** ルートの bin に、node を置く。コマンドは、ルートからの相対パス */
    function planted() {
      const e = env()
      const exe = process.platform === "win32" ? ".exe" : ""
      fs.mkdirSync(path.join(e.root, "bin"))
      const file = path.join(e.root, "bin", `node${exe}`)
      fs.copyFileSync(process.execPath, file)
      fs.chmodSync(file, 0o755)
      return { ...e, def: { ...e.def, command: `bin/node${exe}` } }
    }

    test.skipIf(process.platform !== "linux")(
      "信頼しないワークスペースでは、/proc/self/cwd を通る絶対パスのコマンドも、起動しない",
      async () => {
        const e = planted()
        const err = await startError(
          startServer(
            { ...e.def, command: "/proc/self/cwd/bin/node" },
            e.root,
            T,
            { preferLocalBin: false }
          )
        )
        expect(err).toBeInstanceOf(StartError)
        expect(err.failure).toBe("untrusted-path")
        expect(e.log()).toEqual([])
      }
    )

    test("信頼しないワークスペースでは、起動しない", async () => {
      // ユーザーの設定は、承認なしで起動する。リポジトリが、同じパスにファイルを置ける
      const e = planted()
      const err = await startError(
        startServer(e.def, e.root, T, { preferLocalBin: false })
      )
      expect(err).toBeInstanceOf(StartError)
      expect(err.failure).toBe("untrusted-path")
      expect(err.detail).toContain("セッションのリポジトリ")
      expect(e.log()).toEqual([])
    })

    test("セッションのリポジトリとその worktree では、ルートから解決して起動する", async () => {
      const e = planted()
      const server = await startServer(e.def, e.root, T)
      started.push(server)
      expect(server.pid).toBe<unknown>(e.log()[0]?.boot?.pid)
    })

    test("信頼しないワークスペースでも、絶対パスのコマンドは起動する", async () => {
      const e = env()
      const server = await startServer(e.def, e.root, T, {
        preferLocalBin: false
      })
      started.push(server)
      expect(path.isAbsolute(e.def.command)).toBe(true)
      expect(server.pid).toBe<unknown>(e.log()[0]?.boot?.pid)
    })
  })

  test("名前だけのコマンドを、PATH から探して起動する", async () => {
    const name = path.basename(process.execPath, ".exe")
    const { server, log } = await start([], {
      command: name,
      env: { PATH: path.dirname(process.execPath) }
    })
    expect(server.pid).toBe<unknown>(log()[0]?.boot?.pid)
  })

  test("--fail=exit は failure exited、--fail=hang は timeout", async () => {
    const a = env(["--fail=exit"])
    expect((await startError(startServer(a.def, a.root, T))).failure).toBe(
      "exited"
    )
    const b = env(["--fail=hang"])
    const err = await startError(
      startServer(b.def, b.root, { ...T, startupMs: 200 })
    )
    expect(err.failure).toBe("timeout")
  })

  test("--fail=init-error は initialize-error で、detail が boom を含む", async () => {
    const e = env(["--fail=init-error", "--stderr-lines=3"])
    const err = await startError(startServer(e.def, e.root, T))
    expect(err.failure).toBe("initialize-error")
    expect(err.detail).toContain("boom")
    expect(err.detail).toContain("line 3")
  })

  test("startupTimeout があれば、Timings.startupMs より優先する", async () => {
    const e = env(["--fail=hang"], { startupTimeout: 100 })
    const began = performance.now()
    const err = await startError(
      startServer(e.def, e.root, { ...T, startupMs: 10_000 })
    )
    expect(err.failure).toBe("timeout")
    // startupMs(10秒)でなく、startupTimeout(100ミリ秒)で打ち切る。半分の時間で見分ける
    expect(performance.now() - began).toBeLessThan(5000)
  })

  test("--stderr-lines=5000 と --fail=exit で、detail は line 4981 から line 5000 の20行", async () => {
    const e = env(["--fail=exit", "--stderr-lines=5000"])
    const err = await startError(startServer(e.def, e.root, T))
    const expected = Array.from(
      { length: 20 },
      (_, i) => `line ${4981 + i}`
    ).join("\n")
    expect(err.detail).toBe(expected)
  })
})

// sh で、子プロセスを持つ言語サーバーを作る。Windows では、Git に付属する sh が PATH にあるときだけ実行する。
// Windows には、プロセスのセッションが無い。setsid を付けても、子プロセスごと止められることだけを確かめる
const hasSh = spawnSync("sh", ["-c", "exit 0"]).status === 0

describe.skipIf(process.platform === "win32" && !hasSh)(
  "子プロセスを持つ言語サーバー",
  () => {
    /** sh が子プロセス(sleep)を残して、偽の言語サーバーに置き換わる。setsid を付けると子は別のセッションへ抜ける */
    function wrapped(args: string[], detachChild: boolean): Env {
      const e = env(args)
      const quoted = e.def.args.map((a) => `'${a}'`).join(" ")
      const child = detachChild ? "setsid sleep 5" : "sleep 5"
      return {
        ...e,
        def: {
          ...e.def,
          command: "sh",
          args: ["-c", `${child} & exec '${process.execPath}' ${quoted}`]
        }
      }
    }
    const within = <T>(p: Promise<T>, ms: number): Promise<T | "timeout"> =>
      Promise.race([
        p,
        new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))
      ])

    test("子プロセスが標準出力を持ち続けても、本体の終了を検知する", async () => {
      const e = wrapped([], false)
      // リクエストの上限を長くして、上限を待たずに失敗することを、半分の時間で見分ける
      const server = await startServer(e.def, e.root, {
        ...T,
        requestMs: 10_000
      })
      started.push(server)
      server.notify("$/test/exit", null)
      expect(await within(server.exited, 10_000)).not.toBe("timeout")
      expect(server.hasExited).toBe(true)
      const began = performance.now()
      await expect(server.request("test/echo", 1)).rejects.toBeInstanceOf(
        ServerExitedError
      )
      expect(performance.now() - began).toBeLessThan(5000)
    })

    test("別のセッションへ抜けた子プロセスが残っても、stop が上限で終わる", async () => {
      const e = wrapped(
        ["--hang=shutdown", "--ignore-exit", "--ignore-sigterm"],
        true
      )
      const server = await startServer(e.def, e.root, T)
      started.push(server)
      expect(await within(server.stop(), T.stopStepMs * 4 + 10_000)).not.toBe(
        "timeout"
      )
      expect(server.hasExited).toBe(true)
    })

    test("別のセッションへ抜けた子プロセスが残っても、起動の失敗が上限で返る", async () => {
      const e = wrapped(["--fail=hang"], true)
      const result = await within(
        startError(startServer(e.def, e.root, { ...T, startupMs: 300 })),
        2000
      )
      expect(result).not.toBe("timeout")
      expect((result as StartError).failure).toBe("timeout")
    })
  }
)

describe("言語サーバーが起動した子プロセス", () => {
  /** 偽の言語サーバーが起動した子プロセスの pid */
  const childOf = async (e: Env): Promise<number> => {
    const pid = () =>
      (
        e.log().find((entry) => "child" in entry) as
          | { child: { pid: number } }
          | undefined
      )?.child.pid
    await until(() => pid() !== undefined)
    return pid() as number
  }
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  test("shutdown と exit に応じる言語サーバーを止めると、子プロセスも残らない", async () => {
    const e = await start(["--spawn-child"])
    const pid = await childOf(e)
    expect(alive(pid)).toBe(true)
    await e.server.stop()
    expect(e.server.hasExited).toBe(true)
    await until(() => !alive(pid), 5000)
    // Windows では、shutdown の後に、exit を送らずに、子プロセスごと終了する
    expect(methods(e.log()).includes("shutdown")).toBe(true)
    expect(methods(e.log()).includes("exit")).toBe(process.platform !== "win32")
  })

  test("shutdown と exit に応じない言語サーバーを止めても、子プロセスは残らない", async () => {
    const e = await start(["--spawn-child", "--hang=shutdown", "--ignore-exit"])
    const pid = await childOf(e)
    await e.server.stop()
    expect(e.server.hasExited).toBe(true)
    await until(() => !alive(pid), 5000)
  })

  // Windows では、言語サーバーが先に終了すると、残った子プロセスを止められない
  test.skipIf(process.platform === "win32")(
    "自分で終了した言語サーバーの子プロセスも残らない",
    async () => {
      const e = await start(["--spawn-child"])
      const pid = await childOf(e)
      e.server.notify("$/test/exit", null)
      await e.server.exited
      await until(() => !alive(pid), 5000)
    }
  )

  // Linux と macOS では、起動の失敗の処理が止めなくても、終了の後の処理が子プロセスを止める。
  // 起動の失敗の処理だけを確かめられるのは、Windows である
  test("起動に失敗した言語サーバーの子プロセスも残らない", async () => {
    const e = env(["--spawn-child", "--fail=hang"])
    const err = await startError(
      startServer(e.def, e.root, { ...T, startupMs: 300 })
    )
    expect(err.failure).toBe("timeout")
    const pid = await childOf(e)
    await until(() => !alive(pid), 5000)
  })
})

describe("壊れた出力と中断", () => {
  test("改行の無い長い標準エラー出力でも、detail は短い", async () => {
    const e = env(["--fail=exit", "--stderr-bytes=2000000"])
    const err = await startError(startServer(e.def, e.root, T))
    expect(err.failure).toBe("exited")
    expect(err.detail.length).toBeLessThan(200_000)
    expect(err.detail.endsWith("x")).toBe(true)
  })

  test("巨大な Content-Length を送る言語サーバーは、停止して終了として扱う", async () => {
    const { server } = await start(["--bogus-length"])
    await until(() => server.hasExited)
    await expect(server.request("test/echo", 1)).rejects.toBeInstanceOf(
      ServerExitedError
    )
  })

  test("spawn が同期で例外を投げる定義は、StartError で失敗する", async () => {
    const e = env([], { env: { A: `x${String.fromCharCode(0)}` } })
    const err = await startError(startServer(e.def, e.root, T))
    expect(err).toBeInstanceOf(StartError)
    expect(err.failure).toBe("exited")
  })

  test("起動中に signal が中断されたら、すぐに StartError で失敗し、プロセスが残らない", async () => {
    const e = env(["--fail=hang"])
    const controller = new AbortController()
    // 起動の上限を長くして、上限を待たずに失敗することを、半分の時間で見分ける
    const pending = startError(
      startServer(
        e.def,
        e.root,
        { ...T, startupMs: 20_000 },
        { signal: controller.signal }
      )
    )
    await until(() => e.log().length > 0)
    const pid = e.log()[0]?.boot?.pid as number
    const began = performance.now()
    controller.abort()
    const err = await pending
    expect(performance.now() - began).toBeLessThan(10_000)
    expect(err).toBeInstanceOf(StartError)
    expect(() => process.kill(pid, 0)).toThrow()
  })

  test("開いている文書が通常のファイルでなくなったら、待たずに didClose を送る", async () => {
    const { server, root, log } = await start()
    const a = write(root, "a.txt", "a1")
    const b = write(root, "b.txt", "b1")
    await server.sync(a, "plaintext", "a1")
    fs.rmSync(a)
    execFileSync("mkfifo", [a])
    await server.sync(b, "plaintext", "b1")
    await server.request("test/echo", null)
    expect(received(log(), "textDocument/didClose")).toEqual([
      { textDocument: { uri: pathToFileURL(a).href } }
    ])
  })
})

describe("信頼しない入力", () => {
  test("PATH の空の要素と相対パスの要素を、子プロセスに渡さない", async () => {
    const original = process.env.PATH
    const nodeDir = path.dirname(process.execPath)
    // どの OS でも、場所の決まる絶対パスである
    const other = os.tmpdir()
    // Windows では、区切りで始まるパスは、今のドライブで指す先が変わる。除く
    const rooted = process.platform === "win32" ? ["\\rooted\\bin"] : []
    process.env.PATH = [
      "",
      "./node_modules/.bin",
      "rel/bin",
      nodeDir,
      ...rooted,
      other,
      ""
    ].join(path.delimiter)
    try {
      const untrusted = env()
      const a = await startServer(untrusted.def, untrusted.root, T, {
        preferLocalBin: false
      })
      started.push(a)
      expect(untrusted.log()[0]?.boot?.env.PATH?.split(path.delimiter)).toEqual(
        [nodeDir, other]
      )
      const trusted = env()
      const b = await startServer(trusted.def, trusted.root, T, {
        preferLocalBin: true
      })
      started.push(b)
      expect(trusted.log()[0]?.boot?.env.PATH?.split(path.delimiter)).toEqual([
        path.join(trusted.root, "node_modules", ".bin"),
        nodeDir,
        other
      ])
    } finally {
      process.env.PATH = original
    }
  })

  test("サーバー定義の env の PATH からも、絶対パスでない要素を除く", async () => {
    const e = env([], {
      env: { PATH: `:rel:${path.dirname(process.execPath)}` }
    })
    const server = await startServer(e.def, e.root, T, {
      preferLocalBin: false
    })
    started.push(server)
    expect(e.log()[0]?.boot?.env.PATH).toBe(path.dirname(process.execPath))
  })

  test("絶対パスの要素が残らない PATH でも、子プロセスの PATH に空の要素を作らない", async () => {
    // 空の要素は、カレントディレクトリ(ワークスペースルート)を指す
    for (const value of ["", "bin", ":rel:"])
      for (const preferLocalBin of [false, true]) {
        const e = env([], { env: { PATH: value } })
        const server = await startServer(e.def, e.root, T, { preferLocalBin })
        started.push(server)
        const entries = e.log()[0]?.boot?.env.PATH?.split(path.delimiter) ?? []
        expect(entries.length, value).toBeGreaterThan(0)
        for (const entry of entries)
          expect(path.isAbsolute(entry), `${value}: ${entry}`).toBe(true)
      }
    // node_modules/.bin のスクリプトが node を見つけられるよう、node のあるディレクトリを残す
    const e = env([], { env: { PATH: "" } })
    started.push(await startServer(e.def, e.root, T, { preferLocalBin: true }))
    expect(e.log()[0]?.boot?.env.PATH?.split(path.delimiter)).toEqual([
      path.join(e.root, "node_modules", ".bin"),
      path.dirname(process.execPath)
    ])
  })

  test("開いている文書がシンボリックリンクに替わったら、リンク先を読まずに didClose を送る", async () => {
    const { server, root, log } = await start()
    const outside = path.join(mkdir(), "secret.txt")
    fs.writeFileSync(outside, "SECRET-OUTSIDE")
    const a = write(root, "a.txt", "a1")
    const b = write(root, "b.txt", "b1")
    await server.sync(a, "plaintext", "a1")
    fs.rmSync(a)
    fs.symlinkSync(outside, a)
    await server.sync(b, "plaintext", "b1")
    await server.request("test/echo", null)
    expect(received(log(), "textDocument/didChange")).toEqual([])
    expect(received(log(), "textDocument/didClose")).toEqual([
      { textDocument: { uri: pathToFileURL(a).href } }
    ])
    expect(JSON.stringify(log())).not.toContain("SECRET-OUTSIDE")
  })

  test("save が includeText を宣言していれば、didSave に text を付ける", async () => {
    const { server, root, log } = await start(["--save-include-text"])
    const file = write(root, "a.txt", "one")
    await server.sync(file, "plaintext", "one")
    await server.request("test/echo", null)
    expect(received(log(), "textDocument/didSave")).toEqual([
      { textDocument: { uri: pathToFileURL(file).href }, text: "one" }
    ])
  })

  test("initialize のエラーを返した直後に終了しても、エラーの文面を取りこぼさない", async () => {
    for (let i = 0; i < 30; i++) {
      const e = env(["--fail=init-error-exit"])
      const err = await startError(
        startServer(e.def, e.root, T, { preferLocalBin: true })
      )
      expect(err.failure).toBe("initialize-error")
      expect(err.detail).toContain("boom")
    }
  })
})

describe("サーバーからのリクエスト", () => {
  const reply = (log: LogEntry[], method: string) =>
    log.find((e) => e.reply?.method === method)?.reply

  test("workspace/configuration に、settings の該当セクションか null を返す", async () => {
    const a = await start(["--send-request=workspace/configuration"], {
      settings: { a: { x: 1 } }
    })
    await until(() => reply(a.log(), "workspace/configuration") !== undefined)
    expect(reply(a.log(), "workspace/configuration")?.result).toEqual([
      { x: 1 }
    ])
    const b = await start(["--send-request=workspace/configuration"])
    await until(() => reply(b.log(), "workspace/configuration") !== undefined)
    expect(reply(b.log(), "workspace/configuration")?.result).toEqual([null])
  })

  test("window/workDoneProgress/create と workspace/diagnostic/refresh に null を返す", async () => {
    const { log } = await start([
      "--send-request=window/workDoneProgress/create",
      "--send-request=workspace/diagnostic/refresh"
    ])
    await until(() => log().filter((e) => e.reply).length === 2)
    expect(reply(log(), "window/workDoneProgress/create")).toEqual({
      method: "window/workDoneProgress/create",
      result: null
    })
    expect(reply(log(), "workspace/diagnostic/refresh")?.result).toBeNull()
  })

  test("workspace/workspaceFolders に、root の1件を返す", async () => {
    const { root, log } = await start([
      "--send-request=workspace/workspaceFolders"
    ])
    await until(() => reply(log(), "workspace/workspaceFolders") !== undefined)
    expect(reply(log(), "workspace/workspaceFolders")?.result).toMatchObject([
      { uri: pathToFileURL(root).href }
    ])
  })

  test("未知のリクエストに code -32601 のエラーを返す", async () => {
    const { log } = await start(["--send-request=test/unknown"])
    await until(() => reply(log(), "test/unknown") !== undefined)
    expect(reply(log(), "test/unknown")?.error).toEqual({ code: -32601 })
  })

  test("client/registerCapability で hasRegistration が true になり、解除で false になる", async () => {
    const { server } = await start(["--register=textDocument/diagnostic"])
    await until(() => server.hasRegistration("textDocument/diagnostic"))
    expect(server.hasRegistration("workspace/didChangeWatchedFiles")).toBe(
      false
    )
    server.notify("$/test/unregister", { index: 0 })
    await until(() => !server.hasRegistration("textDocument/diagnostic"))
  })

  test("同じ method の登録が2件あるとき、1件を解除しても true のまま", async () => {
    const { server, log } = await start([
      "--register=textDocument/diagnostic",
      "--register=textDocument/diagnostic"
    ])
    await until(
      () =>
        log().filter((e) => e.reply?.method === "client/registerCapability")
          .length === 2
    )
    server.notify("$/test/unregister", { index: 0 })
    await until(() =>
      log().some((e) => e.reply?.method === "client/unregisterCapability")
    )
    expect(server.hasRegistration("textDocument/diagnostic")).toBe(true)
    server.notify("$/test/unregister", { index: 1 })
    await until(() => !server.hasRegistration("textDocument/diagnostic"))
  })

  test("$/progress の開始で isBusy が true、終了で false", async () => {
    const { server } = await start()
    expect(server.isBusy()).toBe(false)
    server.notify("$/test/progress", { kind: "begin" })
    await until(() => server.isBusy())
    server.notify("$/test/progress", { kind: "end" })
    await until(() => !server.isBusy())
  })
})

describe("同期", () => {
  const docEvents = (log: LogEntry[]) =>
    log.flatMap((e) =>
      e.in?.method.startsWith("textDocument/")
        ? [
            {
              method: e.in.method.slice("textDocument/".length),
              uri: (e.in.params.textDocument as { uri: string }).uri,
              version: (e.in.params.textDocument as { version?: number })
                .version
            }
          ]
        : []
    )
  /** 偽のサーバーが、送った通知をすべて記録し終えるのを待つ */
  const settle = async (server: LanguageServer) => {
    await server.request("test/echo", null)
  }

  test("初回の sync は didOpen を version 1 で送り、opened は true", async () => {
    const { server, root, log } = await start()
    const file = write(root, "a.txt", "hello")
    const result = await server.sync(file, "plaintext", "hello")
    await settle(server)
    const uri = pathToFileURL(file).href
    expect(result).toEqual({
      uri,
      version: 1,
      opened: true,
      sentAny: true,
      sentTarget: true
    })
    const [params] = received(log(), "textDocument/didOpen")
    expect(params?.textDocument).toEqual({
      uri,
      languageId: "plaintext",
      version: 1,
      text: "hello"
    })
  })

  test("内容が同じなら何も送らず、sentAny は false", async () => {
    const { server, root, log } = await start()
    const file = write(root, "a.txt", "hello")
    await server.sync(file, "plaintext", "hello")
    const result = await server.sync(file, "plaintext", "hello")
    await settle(server)
    expect(result).toMatchObject({ version: 1, opened: false, sentAny: false })
    expect(docEvents(log()).map((e) => e.method)).toEqual(["didOpen"])
  })

  test("内容が変われば全文の didChange を送り、version が1増える", async () => {
    const { server, root, log } = await start()
    const file = write(root, "a.txt", "one")
    await server.sync(file, "plaintext", "one")
    fs.writeFileSync(file, "two")
    const result = await server.sync(file, "plaintext", "two")
    await settle(server)
    expect(result).toMatchObject({ version: 2, opened: false, sentAny: true })
    const [params] = received(log(), "textDocument/didChange")
    expect(params).toEqual({
      textDocument: { uri: pathToFileURL(file).href, version: 2 },
      contentChanges: [{ text: "two" }]
    })
  })

  test("開いたままの別の文書がディスクで変わっていれば、その文書にも didChange を送る", async () => {
    const { server, root, log } = await start()
    const a = write(root, "a.txt", "a1")
    const b = write(root, "b.txt", "b1")
    await server.sync(a, "plaintext", "a1")
    await server.sync(b, "plaintext", "b1")
    fs.writeFileSync(b, "b2")
    const result = await server.sync(a, "plaintext", "a1")
    await settle(server)
    expect(result).toMatchObject({ version: 1, opened: false, sentAny: true })
    expect(received(log(), "textDocument/didChange")).toEqual([
      {
        textDocument: { uri: pathToFileURL(b).href, version: 2 },
        contentChanges: [{ text: "b2" }]
      }
    ])
  })

  test("ディスクから消えた文書に didClose を送る", async () => {
    const { server, root, log } = await start()
    const a = write(root, "a.txt", "a1")
    const b = write(root, "b.txt", "b1")
    await server.sync(a, "plaintext", "a1")
    await server.sync(b, "plaintext", "b1")
    fs.rmSync(b)
    await server.sync(a, "plaintext", "a1")
    await settle(server)
    expect(received(log(), "textDocument/didClose")).toEqual([
      { textDocument: { uri: pathToFileURL(b).href } }
    ])
  })

  test("--save のときだけ、didOpen と didChange の後に didSave を送る", async () => {
    const withSave = await start(["--save"])
    const file = write(withSave.root, "a.txt", "one")
    await withSave.server.sync(file, "plaintext", "one")
    fs.writeFileSync(file, "two")
    await withSave.server.sync(file, "plaintext", "two")
    await settle(withSave.server)
    expect(docEvents(withSave.log()).map((e) => e.method)).toEqual([
      "didOpen",
      "didSave",
      "didChange",
      "didSave"
    ])
    const without = await start()
    const other = write(without.root, "a.txt", "one")
    await without.server.sync(other, "plaintext", "one")
    await settle(without.server)
    expect(docEvents(without.log()).map((e) => e.method)).toEqual(["didOpen"])
  })

  test("51件目を開くと、最も長く使っていない文書に didClose を送る", async () => {
    // 52件の通知の後の、届いたことを確かめる要求を、短い上限(300ミリ秒)で打ち切らない。Windows のランナーで、打ち切られた
    const { server, root, log } = await start(
      [],
      {},
      {
        ...T,
        requestMs: 10_000
      }
    )
    const files = Array.from({ length: 51 }, (_, i) =>
      write(root, `f${i}.txt`, `${i}`)
    )
    for (const [i, file] of files.slice(0, 50).entries())
      await server.sync(file, "plaintext", `${i}`)
    // 0番を使い直すと、最も長く使っていないのは1番になる
    await server.sync(files[0] as string, "plaintext", "0")
    await server.sync(files[50] as string, "plaintext", "50")
    await settle(server)
    expect(received(log(), "textDocument/didClose")).toEqual([
      { textDocument: { uri: pathToFileURL(files[1] as string).href } }
    ])
  })

  test("closeDocument の後の sync は didOpen を送り、version は1に戻らない", async () => {
    const { server, root, log } = await start()
    const file = write(root, "a.txt", "one")
    await server.sync(file, "plaintext", "one")
    server.closeDocument(file)
    const result = await server.sync(file, "plaintext", "one")
    await settle(server)
    expect(result).toMatchObject({ version: 2, opened: true, sentAny: true })
    expect(docEvents(log()).map((e) => [e.method, e.version])).toEqual([
      ["didOpen", 1],
      ["didClose", undefined],
      ["didOpen", 2]
    ])
  })

  test("U+FEFF で始まる text と、\\r\\n を含む text を、そのまま送る", async () => {
    const { server, root, log } = await start()
    const text = "﻿a\r\nb�\r\n"
    const file = write(root, "a.txt", text)
    await server.sync(file, "plaintext", text)
    await settle(server)
    const [params] = received(log(), "textDocument/didOpen")
    expect(params?.textDocument).toMatchObject({ text })
  })
})

describe("リクエストと停止", () => {
  test("--hang=test/echo のリクエストは requestMs で JsonRpcTimeoutError になる", async () => {
    const { server } = await start(["--hang=test/echo"])
    await expect(server.request("test/echo", 1)).rejects.toBeInstanceOf(
      JsonRpcTimeoutError
    )
  })

  test("--flaky=2 は送り直して成功し、--flaky=4 は JsonRpcError で失敗する", async () => {
    const ok = await start(["--flaky=2"])
    expect(await ok.server.request("test/echo", { v: 1 })).toEqual({ v: 1 })
    const ng = await start(["--flaky=4"])
    const err = await ng.server.request("test/echo", 1).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(JsonRpcError)
    expect((err as JsonRpcError).code).toBe(-32801)
    // 最初の1回と送り直しの3回で、4回目のエラーを受けて諦める
    expect(received(ng.log(), "test/echo")).toHaveLength(4)
  })

  test("--exit-on=test/echo で、処理中の request が ServerExitedError で失敗し、exited が解決する", async () => {
    const { server } = await start(["--exit-on=test/echo"])
    await expect(server.request("test/echo", 1)).rejects.toBeInstanceOf(
      ServerExitedError
    )
    await server.exited
    expect(server.hasExited).toBe(true)
  })

  test("終了した後の request と sync は、すぐに ServerExitedError で失敗する", async () => {
    // リクエストの上限を長くして、上限を待たずに失敗することを、半分の時間で見分ける
    const { server, root } = await start([], {}, { ...T, requestMs: 10_000 })
    server.notify("$/test/exit", null)
    await server.exited
    const began = performance.now()
    await expect(server.request("test/echo", 1)).rejects.toBeInstanceOf(
      ServerExitedError
    )
    const file = write(root, "a.txt", "x")
    await expect(server.sync(file, "plaintext", "x")).rejects.toBeInstanceOf(
      ServerExitedError
    )
    expect(performance.now() - began).toBeLessThan(5000)
  })

  test("stop は shutdown と exit を送り、プロセスが終了する", async () => {
    const { server, log } = await start()
    await server.stop()
    expect(server.hasExited).toBe(true)
    const order = methods(log())
    // Windows では、shutdown の後に、exit を送らずに、子プロセスごと終了する
    if (process.platform === "win32") expect(order.at(-1)).toBe("shutdown")
    else expect(order.slice(-2)).toEqual(["shutdown", "exit"])
  })

  test("--hang=shutdown --ignore-exit --ignore-sigterm でも、stop が段階ごとの上限で終わる", async () => {
    // 段階の数を、時間で見る。1段階を2秒にして、3段階と4段階の間に、秒の単位の余裕を作る。
    // Windows では、shutdown の後に強制的に終了する。段階を確かめないので、延ばさない
    const win = process.platform === "win32"
    const step = win ? T.stopStepMs : 2000
    const { server } = await start(
      ["--hang=shutdown", "--ignore-exit", "--ignore-sigterm"],
      {},
      { ...T, stopStepMs: step }
    )
    const began = performance.now()
    await server.stop()
    const elapsed = performance.now() - began
    expect(server.hasExited).toBe(true)
    if (win) {
      expect(elapsed).toBeLessThan(step * 4 + 10_000)
      return
    }
    // shutdown・exit・SIGTERM の3段階を待ち切って、SIGKILL で終了している。SIGTERM の段階だけが延びても、外れる
    expect(elapsed).toBeGreaterThanOrEqual(step * 3 - 20)
    expect(elapsed).toBeLessThan(step * 4)
  })

  test("--hang=shutdown --ignore-exit は、SIGTERM の段階で終了する", async () => {
    // 段階の数を、時間で見る。1段階を2秒にして、2段階と3段階の間に、秒の単位の余裕を作る。
    // Windows では、shutdown の後に強制的に終了する。段階を確かめないので、延ばさない
    const win = process.platform === "win32"
    const step = win ? T.stopStepMs : 2000
    const { server, log } = await start(
      ["--hang=shutdown", "--ignore-exit", "--log-sigterm"],
      {},
      { ...T, stopStepMs: step }
    )
    const began = performance.now()
    await server.stop()
    const elapsed = performance.now() - began
    expect(server.hasExited).toBe(true)
    if (win) {
      expect(elapsed).toBeLessThan(step * 4 + 10_000)
      return
    }
    // shutdown と exit の2段階を待ち切り、3段階目を待ち切る前に終わる。段階が増えても、延びても、外れる
    expect(elapsed).toBeGreaterThanOrEqual(step * 2 - 20)
    expect(elapsed).toBeLessThan(step * 3)
    // SIGTERM を受け取って終了した
    expect(log().some((entry) => entry.signal === "SIGTERM")).toBe(true)
  })
})

describe("診断の通知の記録", () => {
  test("publishDiagnostics を受け取ると、published がファイルごとの最後の1件を返す", async () => {
    const { server, root } = await start(["--diag=push"])
    const a = write(root, "a.txt", "ok\nERR here")
    expect(server.published(a)).toBeUndefined()
    await server.sync(a, "plaintext", "ok\nERR here")
    await until(() => server.published(a) !== undefined)
    const first = server.published(a)
    expect(first?.file).toBe(a)
    expect(first?.version).toBe(1)
    expect(first?.diagnostics).toHaveLength(1)
    expect(first?.seq).toBe(1)
    await server.sync(a, "plaintext", "ok")
    await until(() => server.published(a)?.version === 2)
    expect(server.published(a)?.diagnostics).toEqual([])
    expect(server.published(a)?.seq).toBe(2)
  })

  test("version 付きの通知を受け取ると、sawVersionedPublish が true になる", async () => {
    const versioned = await start(["--diag=push"])
    const a = write(versioned.root, "a.txt", "x")
    expect(versioned.server.sawVersionedPublish).toBe(false)
    await versioned.server.sync(a, "plaintext", "x")
    await until(() => versioned.server.published(a) !== undefined)
    expect(versioned.server.sawVersionedPublish).toBe(true)

    const plain = await start(["--diag=push-unversioned"])
    const b = write(plain.root, "b.txt", "x")
    await plain.server.sync(b, "plaintext", "x")
    await until(() => plain.server.published(b) !== undefined)
    expect(plain.server.published(b)?.version).toBeUndefined()
    expect(plain.server.sawVersionedPublish).toBe(false)
  })

  test("documentState は、今の version と、それを送った時点の通知の通し番号を返す", async () => {
    const { server, root } = await start(["--diag=push"])
    const a = write(root, "a.txt", "1")
    await server.sync(a, "plaintext", "1")
    expect(server.documentState(a)).toEqual({
      version: 1,
      sentAfterSeq: 0,
      reopened: false
    })
    await until(() => server.published(a) !== undefined)
    await server.sync(a, "plaintext", "2")
    expect(server.documentState(a)).toEqual({
      version: 2,
      sentAfterSeq: 1,
      reopened: false
    })
  })

  test("内容の変わらない文書を sync しても、documentState は変わらない", async () => {
    const { server, root } = await start(["--diag=push"])
    const a = write(root, "a.txt", "1")
    await server.sync(a, "plaintext", "1")
    await until(() => server.published(a) !== undefined)
    await server.sync(a, "plaintext", "1")
    expect(server.documentState(a)).toEqual({
      version: 1,
      sentAfterSeq: 0,
      reopened: false
    })
  })

  test("開いていない文書の documentState は undefined", async () => {
    const { server, root } = await start()
    const a = write(root, "a.txt", "1")
    expect(server.documentState(a)).toBeUndefined()
    await server.sync(a, "plaintext", "1")
    server.closeDocument(a)
    expect(server.documentState(a)).toBeUndefined()
  })

  test("waitForPublish は、通知が届いたら待ちを終え、届かなければ時間で終える", async () => {
    const { server, root } = await start(["--diag=push", "--diag-delay=60"])
    const a = write(root, "a.txt", "1")
    await server.sync(a, "plaintext", "1")
    // 届いた時点で終える。上限(20秒)までは待たない
    const began = performance.now()
    await server.waitForPublish(20_000)
    expect(performance.now() - began).toBeLessThan(10_000)
    expect(server.published(a)).toBeDefined()
    const again = performance.now()
    await server.waitForPublish(80)
    expect(performance.now() - again).toBeGreaterThanOrEqual(70)
  })

  test("通知の uri がリンクを通るパスでも、published は実体のパスで引ける", async () => {
    const linkParent = mkdir()
    const { server, root } = await start([
      "--diag=push",
      `--diag-uri-via=${path.join(linkParent, "link")}`
    ])
    fs.symlinkSync(root, path.join(linkParent, "link"))
    const a = write(root, "a.txt", "ERR")
    await server.sync(a, "plaintext", "ERR")
    await until(() => server.published(a) !== undefined)
    expect(server.published(a)?.file).toBe(a)
  })

  test("偽の言語サーバーは --diag=push で、ERR の行ごとに1件の診断を version 付きで送る", async () => {
    const { server, root } = await start(["--diag=push"])
    const text = "ok\n  ERR one\nWARN two"
    const a = write(root, "a.txt", text)
    await server.sync(a, "plaintext", text)
    await until(() => server.published(a) !== undefined)
    expect(server.published(a)?.diagnostics).toEqual([
      {
        range: {
          start: { line: 1, character: 2 },
          end: { line: 1, character: 5 }
        },
        severity: 1,
        code: "E1",
        source: "fake",
        message: "bad:   ERR one"
      },
      {
        range: {
          start: { line: 2, character: 0 },
          end: { line: 2, character: 4 }
        },
        severity: 2,
        code: "E1",
        source: "fake",
        message: "bad: WARN two"
      }
    ])
  })

  test("閉じた文書の通知は記録せず、閉じた時点で記録を消す", async () => {
    const { server, root, log } = await start([
      "--diag=push",
      "--close-publishes-empty"
    ])
    const a = write(root, "a.txt", "ERR")
    await server.sync(a, "plaintext", "ERR")
    await until(() => server.published(a)?.version === 1)
    server.closeDocument(a)
    expect(server.published(a)).toBeUndefined()
    await server.request("test/echo", null)
    await until(() => received(log(), "textDocument/didClose").length === 1)
    expect(server.published(a)).toBeUndefined()
  })

  test("開いていない文書の通知は記録しない", async () => {
    const linkParent = mkdir()
    const { server, root } = await start([
      "--diag=push",
      `--diag-uri-via=${path.join(linkParent, "nowhere")}`
    ])
    const a = write(root, "a.txt", "ERR")
    await server.sync(a, "plaintext", "ERR")
    await server.waitForPublish(300)
    expect(server.published(a)).toBeUndefined()
    expect(
      server.published(path.join(linkParent, "nowhere", "a.txt"))
    ).toBeUndefined()
  })

  test("version 付きの通知を受け取った後は、version の無い通知で記録を上書きしない", async () => {
    const { server, root } = await start([
      "--diag=push",
      "--close-publishes-empty"
    ])
    const a = write(root, "a.txt", "ERR")
    const b = write(root, "b.txt", "ERR")
    await server.sync(a, "plaintext", "ERR")
    await until(() => server.published(a)?.version === 1)
    // b を閉じて開き直す。閉じたときの version の無い空の通知が、開き直した後に届く
    await server.sync(b, "plaintext", "ERR")
    await until(() => server.published(b)?.version === 1)
    server.closeDocument(b)
    await server.sync(b, "plaintext", "ERR")
    await until(() => server.published(b)?.version === 2)
    await server.request("test/echo", null)
    expect(server.published(b)?.version).toBe(2)
  })

  test("閉じた直後に開き直した文書は、次に内容が変わるまで reopened が true になる", async () => {
    const { server, root } = await start()
    const a = write(root, "a.txt", "1")
    await server.sync(a, "plaintext", "1")
    expect(server.documentState(a)?.reopened).toBe(false)
    server.closeDocument(a)
    await server.sync(a, "plaintext", "1")
    expect(server.documentState(a)?.reopened).toBe(true)
    await server.sync(a, "plaintext", "1")
    expect(server.documentState(a)?.reopened).toBe(true)
    await server.sync(a, "plaintext", "2")
    expect(server.documentState(a)?.reopened).toBe(false)
  })

  test("閉じてから pushWaitMs より後に開いた文書は、reopened にならない", async () => {
    const { server, root } = await start([], {}, { ...T, pushWaitMs: 30 })
    const a = write(root, "a.txt", "1")
    await server.sync(a, "plaintext", "1")
    server.closeDocument(a)
    await new Promise((r) => setTimeout(r, 80))
    await server.sync(a, "plaintext", "1")
    expect(server.documentState(a)?.reopened).toBe(false)
  })

  test("開いていない文書の通知でも、version があれば sawVersionedPublish が true になる", async () => {
    const { server, root } = await start()
    const a = write(root, "a.txt", "1")
    await server.sync(a, "plaintext", "1")
    server.notify("$/test/publish", {
      uri: "file:///nowhere/else.txt",
      version: 3,
      diagnostics: []
    })
    await server.request("test/echo", null)
    await new Promise((r) => setTimeout(r, 50))
    expect(server.sawVersionedPublish).toBe(true)
    expect(server.published(a)).toBeUndefined()
  })

  test("diagnostics が配列でない通知は記録しない", async () => {
    const { server, root } = await start()
    const a = write(root, "a.txt", "1")
    const sync = await server.sync(a, "plaintext", "1")
    for (const diagnostics of [{ 0: {} }, null, undefined, "x"]) {
      server.notify("$/test/publish", {
        uri: sync.uri,
        version: 1,
        diagnostics
      })
    }
    await server.request("test/echo", null)
    await new Promise((r) => setTimeout(r, 50))
    expect(server.published(a)).toBeUndefined()
    server.notify("$/test/publish", {
      uri: sync.uri,
      version: 1,
      diagnostics: []
    })
    await server.waitForPublish(1000)
    expect(server.published(a)?.diagnostics).toEqual([])
  })

  test("言語サーバーが終了したら、waitForPublish の待ちを終える", async () => {
    const { server, root } = await start()
    const a = write(root, "a.txt", "1")
    await server.sync(a, "plaintext", "1")
    const began = performance.now()
    const waiting = server.waitForPublish(20_000)
    server.notify("$/test/exit", {})
    await waiting
    expect(performance.now() - began).toBeLessThan(10_000)
  })
})

describe("偽の言語サーバーの、シンボルを調べる操作", () => {
  const TEXT = "def foo\n  def bar\nfoo()\n"
  const at = (uri: string, line: number, character: number) => ({
    textDocument: { uri },
    position: { line, character }
  })
  type Hover = { contents: { value: string } } | null

  test("--lsp=hover で、hover に対応すると示し、位置の語を返す", async () => {
    const { server, root } = await start(["--lsp=hover"])
    const caps = server.capabilities as Record<string, unknown>
    expect(caps.hoverProvider).toBe(true)
    expect(caps.definitionProvider).toBeUndefined()
    const { uri } = await server.sync(
      write(root, "a.txt", TEXT),
      "plaintext",
      TEXT
    )
    const hover = await server.request<Hover>(
      "textDocument/hover",
      at(uri, 2, 1)
    )
    expect(hover?.contents.value).toBe("type of foo\n\ndoc line")
  })

  test("--hover-loading=1 で、最初の hover にだけ (loading...) を付ける", async () => {
    const { server, root } = await start(["--lsp=all", "--hover-loading=1"])
    const { uri } = await server.sync(
      write(root, "a.txt", TEXT),
      "plaintext",
      TEXT
    )
    const ask = () => server.request<Hover>("textDocument/hover", at(uri, 2, 1))
    expect((await ask())?.contents.value.startsWith("(loading...)\n")).toBe(
      true
    )
    expect((await ask())?.contents.value).not.toContain("(loading...)")
  })

  test("--replies で、応答を順に差し替え、最後の応答を繰り返す", async () => {
    const replies = path.join(mkdir(), "replies.json")
    fs.writeFileSync(
      replies,
      JSON.stringify({
        "textDocument/hover": [
          { result: null },
          { error: { code: -32603, message: "boom" } }
        ]
      })
    )
    const { server, root } = await start(["--lsp=all", `--replies=${replies}`])
    const { uri } = await server.sync(
      write(root, "a.txt", TEXT),
      "plaintext",
      TEXT
    )
    const ask = () => server.request<Hover>("textDocument/hover", at(uri, 2, 1))
    expect(await ask()).toBeNull()
    await expect(ask()).rejects.toThrow("boom")
    await expect(ask()).rejects.toThrow("boom")
    // 差し替えていない method は、既定の応答を返す
    const defs = await server.request<unknown[]>(
      "textDocument/definition",
      at(uri, 2, 1)
    )
    expect(defs).toHaveLength(1)
  })

  test("定義・参照・シンボル・呼び出しの階層の、既定の応答を返す", async () => {
    const { server, root } = await start(["--lsp=all", "--refs=2"])
    const { uri } = await server.sync(
      write(root, "a.txt", TEXT),
      "plaintext",
      TEXT
    )
    const range = (line: number, start: number, end: number) => ({
      start: { line, character: start },
      end: { line, character: end }
    })
    expect(
      await server.request("textDocument/definition", at(uri, 2, 1))
    ).toEqual([{ uri, range: range(0, 4, 7) }])
    expect(
      await server.request("textDocument/references", {
        ...at(uri, 2, 1),
        context: { includeDeclaration: true }
      })
    ).toEqual([
      { uri, range: range(0, 4, 7) },
      { uri, range: range(2, 0, 3) },
      { uri, range: range(0, 0, 1) },
      { uri, range: range(0, 0, 1) }
    ])
    const symbols = await server.request<
      { name: string; children: { name: string }[] }[]
    >("textDocument/documentSymbol", { textDocument: { uri } })
    expect(symbols.map((x) => x.name)).toEqual(["foo"])
    expect(symbols[0].children.map((x) => x.name)).toEqual(["bar"])
    expect(await server.request("workspace/symbol", { query: "ba" })).toEqual([
      { name: "bar", kind: 12, location: { uri, range: range(1, 6, 9) } }
    ])
    const items = await server.request<{ name: string }[]>(
      "textDocument/prepareCallHierarchy",
      at(uri, 2, 1)
    )
    expect(items.map((x) => x.name)).toEqual(["foo"])
    const incoming = await server.request<
      { from: { name: string }; fromRanges: unknown[] }[]
    >("callHierarchy/incomingCalls", { item: items[0] })
    expect(incoming[0].from.name).toBe("caller_of_foo")
    expect(incoming[0].fromRanges).toEqual([range(2, 0, 3)])
    const outgoing = await server.request<{ to: { name: string } }[]>(
      "callHierarchy/outgoingCalls",
      { item: items[0] }
    )
    expect(outgoing[0].to.name).toBe("callee_of_foo")
  })
})

describe("差分の同期を宣言した言語サーバー", () => {
  const range = (endLine: number, endCharacter: number) => ({
    start: { line: 0, character: 0 },
    end: { line: endLine, character: endCharacter }
  })

  test("変更を、古い内容の全体を範囲にして送る", async () => {
    // 実測では、vtsls が、全文だけの変更を受けて終了することがある
    for (const flag of [
      "--sync=incremental",
      "--sync=incremental --sync=number"
    ]) {
      const { server, root, log } = await start([
        ...flag.split(" "),
        "--diag=static"
      ])
      const a = write(
        root,
        "a.txt",
        `one\r\nあ${String.fromCodePoint(0x1f600)}`
      )
      await server.sync(
        a,
        "plaintext",
        `one\r\nあ${String.fromCodePoint(0x1f600)}`
      )
      await server.sync(a, "plaintext", "x\n")
      await server.sync(a, "plaintext", "")
      await server.sync(a, "plaintext", "last")
      await server.request("test/echo", null)
      expect(
        received(log(), "textDocument/didChange").map((p) => p.contentChanges),
        flag
      ).toEqual([
        // 2行目は「あ」と絵文字で、UTF-16 では3
        [{ range: range(1, 3), text: "x\n" }],
        [{ range: range(1, 0), text: "" }],
        [{ range: range(0, 0), text: "last" }]
      ])
    }
  })

  test("範囲つきの変更の後も、言語サーバーの持つ内容が、送った内容と同じになる", async () => {
    const { server, root } = await start([
      "--sync=incremental",
      "--diag=static"
    ])
    const a = write(root, "a.txt", "ERR\nok\n")
    const { uri } = await server.sync(a, "plaintext", "ERR\nok\n")
    await server.sync(a, "plaintext", "ok\nWARN here\n")
    const report = await server.request<{ items: { message: string }[] }>(
      "textDocument/diagnostic",
      { textDocument: { uri } }
    )
    expect(report.items.map((i) => i.message)).toEqual(["bad: WARN here"])
  })

  test("行の区切りに数えられることのある文字を含む文書は、範囲を計算せずに、閉じて開き直す", async () => {
    // tsserver は、U+2028 と U+2029 も行の区切りに数える。こちらの行の数え方で範囲を計算すると、古い行が残る
    const marks = [0x2028, 0x2029, 0x85, 0x0b, 0x0c].map((n) =>
      String.fromCodePoint(n)
    )
    for (const mark of marks) {
      const { server, root, log } = await start([
        "--sync=incremental",
        "--line-breaks=unicode",
        "--diag=static"
      ])
      const before = `x${mark}y\nWARN old\n`
      const a = write(root, "a.txt", before)
      const { uri } = await server.sync(a, "plaintext", before)
      const second = await server.sync(a, "plaintext", "ok\n")
      const report = await server.request<{ items: unknown[] }>(
        "textDocument/diagnostic",
        { textDocument: { uri } }
      )
      expect(report.items, mark.codePointAt(0)?.toString(16)).toEqual([])
      expect(received(log(), "textDocument/didChange")).toEqual([])
      expect(received(log(), "textDocument/didClose")).toHaveLength(1)
      const opens = received(log(), "textDocument/didOpen")
      expect(opens).toHaveLength(2)
      expect(opens[1].textDocument).toMatchObject({ version: 2, text: "ok\n" })
      expect(second.version).toBe(2)
      // 開き直した後の内容は、範囲つきの変更で送れる
      await server.sync(a, "plaintext", "ERR\n")
      await server.request("test/echo", null)
      expect(received(log(), "textDocument/didChange")).toHaveLength(1)
    }
  })

  test("開き直した文書は、開き直した文書として扱い、古い通知の記録を持たない", async () => {
    const mark = String.fromCodePoint(0x0c)
    const { server, root } = await start(["--sync=incremental", "--diag=push"])
    const before = `ERR${mark}x\n`
    const a = write(root, "a.txt", before)
    await server.sync(a, "plaintext", before)
    await until(() => server.published(a) !== undefined)
    expect(server.documentState(a)?.reopened).toBe(false)
    await server.sync(a, "plaintext", "ok\n")
    expect(server.documentState(a)).toMatchObject({
      version: 2,
      reopened: true
    })
    // 開き直す前の内容への通知を、持ち越さない
    const published = server.published(a)
    expect(published === undefined || published.version === 2).toBe(true)
  })

  test("CR だけの改行を含む文書も、範囲を計算せずに、開き直す", async () => {
    // CR を行の区切りに数えない言語サーバーでは、CR も数えて計算した範囲の終わりが、文書の外になる
    const { server, root, log } = await start([
      "--sync=incremental",
      "--diag=static"
    ])
    const a = write(root, "a.txt", "one\rtwo\n")
    await server.sync(a, "plaintext", "one\rtwo\n")
    await server.sync(a, "plaintext", "x\r\ny\r")
    await server.sync(a, "plaintext", "p\r\nq\n")
    await server.sync(a, "plaintext", "z\n")
    await server.request("test/echo", null)
    // 1回目と2回目の書き換えは、古い内容が CR だけの改行を含むので、開き直す。
    // 3回目は、古い内容が CR LF と LF だけなので、範囲つきの変更で送る
    expect(received(log(), "textDocument/didOpen")).toHaveLength(3)
    expect(
      received(log(), "textDocument/didChange").map((p) => p.contentChanges)
    ).toEqual([
      [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: 2, character: 0 }
          },
          text: "z\n"
        }
      ]
    ])
  })

  test("全文の同期を宣言した言語サーバーでは、行の区切りに数えられる文字があっても、開き直さない", async () => {
    const mark = String.fromCodePoint(0x2028)
    const { server, root, log } = await start(["--diag=static"])
    const a = write(root, "a.txt", `x${mark}y`)
    await server.sync(a, "plaintext", `x${mark}y`)
    await server.sync(a, "plaintext", "two")
    await server.request("test/echo", null)
    expect(received(log(), "textDocument/didClose")).toEqual([])
    expect(
      received(log(), "textDocument/didChange").map((p) => p.contentChanges)
    ).toEqual([[{ text: "two" }]])
  })

  test("全文の同期を宣言した言語サーバーには、全文だけを送る", async () => {
    const { server, root, log } = await start(["--diag=static"])
    const a = write(root, "a.txt", "one")
    await server.sync(a, "plaintext", "one")
    await server.sync(a, "plaintext", "two")
    await server.request("test/echo", null)
    expect(
      received(log(), "textDocument/didChange").map((p) => p.contentChanges)
    ).toEqual([[{ text: "two" }]])
  })
})
