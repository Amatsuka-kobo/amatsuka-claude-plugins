import { afterEach, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { ApprovalOutcome, Asker } from "../approval.js"
import { UnsupportedExtensionError } from "../config.js"
import {
  Context,
  type OpenDocument,
  type RootsSource,
  readableDirsOf
} from "../context.js"
import { AllCandidatesFailedError } from "../pool.js"
import { DEFAULT_TIMINGS, type Timings } from "../timings.js"
import { WorkspaceError } from "../workspace.js"
import { CASE_INSENSITIVE } from "./helpers/case.js"
import { RM } from "./helpers/rm.js"
import { signal, sleep } from "./helpers/wait.js"

const FAKE = fileURLToPath(
  new URL("../testing/fake-language-server.mjs", import.meta.url)
)
const T: Timings = {
  ...DEFAULT_TIMINGS,
  // 負荷で、偽の言語サーバーの起動が2秒を超えることがある。起動の上限を確かめるテストは、別の値を渡す
  startupMs: 20_000,
  requestMs: 300,
  // Windows では、taskkill の起動に100ミリ秒以上かかる。1段階を、それより十分長くする。停止の時間は、このファイルでは確かめない
  stopStepMs: process.platform === "win32" ? 500 : 100,
  retryDelayMs: 10,
  gitMs: 5000,
  rootsMs: 100
}

const contexts: Context[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.stop()))
  for (const dir of dirs.splice(0)) fs.rmSync(dir, RM)
})

function mkdir(): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-ctx-"))
  )
  dirs.push(dir)
  return dir
}

/** 受け継いだ GIT_DIR などに左右されないよう、環境から外して git を実行する */
function git(cwd: string, ...args: string[]): void {
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"])
    delete env[key]
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args
    ],
    { cwd, env, stdio: "ignore" }
  )
}

type Repo = { root: string; logPath: string; started: () => boolean }

/** .txt を偽の言語サーバーに対応させたリポジトリを作る */
function mkRepo(config?: string): Repo {
  const root = mkdir()
  git(root, "init", "-b", "main")
  const logPath = path.join(mkdir(), "log.jsonl")
  fs.mkdirSync(path.join(root, ".claude"))
  fs.writeFileSync(
    path.join(root, ".claude", "cogni-code.json"),
    config ??
      JSON.stringify({
        lspServers: {
          fake: {
            command: process.execPath,
            args: [FAKE, `--log=${logPath}`],
            extensionToLanguage: { ".txt": "plaintext" }
          }
        }
      })
  )
  return { root, logPath, started: () => fs.existsSync(logPath) }
}

type Roots = RootsSource & { calls: number; fire: () => void }

function roots(list: () => Promise<string[]>): Roots {
  let handler: (() => void) | undefined
  const source: Roots = {
    calls: 0,
    listRoots() {
      source.calls++
      return list()
    },
    onChanged(h) {
      handler = h
    },
    fire() {
      handler?.()
    }
  }
  return source
}

function context(
  source: RootsSource,
  env: Record<string, string> = {},
  timings: Timings = T,
  ask: Asker = async () => "approved"
): Context {
  // 開発者の設定と承認の記録に左右されないよう、どちらも一時ディレクトリに向ける
  const c = new Context(
    source,
    { CLAUDE_CONFIG_DIR: mkdir(), CLAUDE_PLUGIN_DATA: mkdir(), ...env },
    timings,
    ask
  )
  contexts.push(c)
  return c
}

/** 答えを決め、呼ばれた回数を記録する、偽の尋ねる処理 */
function asker(answer: ApprovalOutcome) {
  const state = { calls: 0 }
  const ask: Asker = async () => {
    state.calls++
    return answer
  }
  return { ask, state }
}

/** .txt を偽の言語サーバーに対応させた設定の JSON */
function fakeConfig(
  logPath: string,
  options: { name?: string; args?: string[]; languageId?: string } = {}
): string {
  return JSON.stringify({
    lspServers: {
      [options.name ?? "fake"]: {
        command: process.execPath,
        args: [FAKE, `--log=${logPath}`, ...(options.args ?? [])],
        extensionToLanguage: { ".txt": options.languageId ?? "plaintext" }
      }
    }
  })
}

/** ユーザーの設定を持つ設定のディレクトリを作る */
function mkUserDir(config: string): string {
  const dir = mkdir()
  fs.writeFileSync(path.join(dir, "cogni-code.json"), config)
  return dir
}

/** リポジトリに a.txt を置き、そのパスを返す */
function mkFile(repo: Repo): string {
  const file = path.join(repo.root, "a.txt")
  fs.writeFileSync(file, "x")
  return file
}

test("withDocument は、同期した文書と同じ text を fn に渡す", async () => {
  const repo = mkRepo()
  const file = path.join(repo.root, "a.txt")
  fs.writeFileSync(file, "hello\nworld\n")
  const c = context(roots(async () => [repo.root]))
  const doc = await c.withDocument(file, async (d) => {
    await d.server.request("test/echo", null)
    return { ...d, server: d.server.name }
  })
  expect(doc).toMatchObject({
    server: "fake",
    file,
    languageId: "plaintext",
    text: "hello\nworld\n",
    sync: { version: 1, opened: true, sentAny: true }
  })
  const opened = fs
    .readFileSync(repo.logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as {
          in?: { method: string; params: { textDocument: { text: string } } }
        }
    )
    .find((e) => e.in?.method === "textDocument/didOpen")
  expect(opened?.in?.params.textDocument.text).toBe(doc.text)
})

test("lines は、CR LF と LF で分け、行末の CR を含まない", async () => {
  const repo = mkRepo()
  const file = path.join(repo.root, "a.txt")
  fs.writeFileSync(file, "a\r\nb\nc")
  const c = context(roots(async () => [repo.root]))
  const { text, lines } = await c.withDocument(file, async (d) => ({
    text: d.text,
    lines: d.lines
  }))
  expect(text).toBe("a\r\nb\nc")
  expect(lines).toEqual(["a", "b", "c"])
})

test("BOM 付きのファイルは、text の先頭に U+FEFF を残す", async () => {
  const repo = mkRepo()
  const file = path.join(repo.root, "a.txt")
  fs.writeFileSync(
    file,
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("x\n")])
  )
  const c = context(roots(async () => [repo.root]))
  expect(await c.withDocument(file, async (d) => d.text)).toBe("﻿x\n")
})

test("UTF-8 として不正なバイトは U+FFFD に置き換え、例外にならない", async () => {
  const repo = mkRepo()
  const file = path.join(repo.root, "a.txt")
  fs.writeFileSync(file, Buffer.from([0x61, 0xff, 0x62]))
  const c = context(roots(async () => [repo.root]))
  expect(await c.withDocument(file, async (d) => d.text)).toBe("a�b")
})

test("同期と fn は1件ずつ実行され、別の withDocument の同期が fn の途中に割り込まない", async () => {
  const repo = mkRepo()
  const a = path.join(repo.root, "a.txt")
  const b = path.join(repo.root, "b.txt")
  fs.writeFileSync(a, "a")
  fs.writeFileSync(b, "b")
  const c = context(roots(async () => [repo.root]))
  // a の fn は、合図が来るまで終わらない。b の呼び出しは、a の fn に入った後に始める
  const entered = signal()
  const release = signal()
  const first = c.withDocument(a, async (d) => {
    entered.fire()
    await release.promise
    await d.server.request("test/echo", "first done")
  })
  await entered.promise
  const second = c.withDocument(b, async (d) => {
    await d.server.request("test/echo", "second done")
  })
  // b が割り込むなら、この間に同期が走る。行列に入ったことは、外から見られないので、時間で待つ
  await sleep(300)
  release.fire()
  await Promise.all([first, second])
  const order = fs
    .readFileSync(repo.logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as { in?: { method: string; params?: unknown } }
    )
    .flatMap((e) =>
      e.in && /didOpen|test\/echo/.test(e.in.method) ? [e.in.method] : []
    )
  // b の didOpen は、a の fn の中のリクエストより後に届く
  expect(order).toEqual([
    "textDocument/didOpen",
    "test/echo",
    "textDocument/didOpen",
    "test/echo"
  ])
})

test("待ち行列で待つ間にファイルが変わったら、順番が来た時点の内容を同期する", async () => {
  const repo = mkRepo()
  const a = path.join(repo.root, "a.txt")
  const b = path.join(repo.root, "b.txt")
  fs.writeFileSync(a, "a")
  fs.writeFileSync(b, "v1")
  const c = context(roots(async () => [repo.root]))
  const entered = signal()
  const release = signal()
  const first = c.withDocument(a, async () => {
    entered.fire()
    await release.promise
  })
  await entered.promise
  const second = c.withDocument(b, async (d) => d.text)
  // b の呼び出しが、行列に入るのを待つ。入ったことは、外から見られないので、時間で待つ。
  // 入る前に書き換わっても、結果は同じ v2 になる
  await sleep(300)
  fs.writeFileSync(b, "v2")
  release.fire()
  await first
  expect(await second).toBe("v2")
})

test("順番を待つ間に対象が FIFO やシンボリックリンクに替わったら、読まずに WorkspaceError", async () => {
  const repo = mkRepo()
  const a = path.join(repo.root, "a.txt")
  const fifo = path.join(repo.root, "fifo.txt")
  const link = path.join(repo.root, "link.txt")
  const outside = path.join(mkdir(), "secret.txt")
  fs.writeFileSync(outside, "secret")
  for (const file of [a, fifo, link]) fs.writeFileSync(file, "x")
  const c = context(roots(async () => [repo.root]))
  const entered = signal()
  const release = signal()
  const first = c.withDocument(a, async () => {
    entered.fire()
    await release.promise
  })
  await entered.promise
  const texts: string[] = []
  const viaFifo = c
    .withDocument(fifo, async (d) => texts.push(d.text))
    .catch((e: unknown) => e)
  const viaLink = c
    .withDocument(link, async (d) => texts.push(d.text))
    .catch((e: unknown) => e)
  // 許可の確認が済むのを待つ。済んだことは、外から見られないので、時間で待つ。
  // a の fn は合図まで終わらないので、差し替えは、必ず、順番が来る前になる
  await sleep(500)
  // 許可の確認が済んだ後、順番が来る前に差し替える
  fs.rmSync(fifo)
  execFileSync("mkfifo", [fifo])
  fs.rmSync(link)
  fs.symlinkSync(outside, link)
  release.fire()
  await first
  const timeout = new Promise<"timeout">((r) =>
    setTimeout(() => r("timeout"), 3000)
  )
  expect(await Promise.race([viaFifo, timeout])).toBeInstanceOf(WorkspaceError)
  expect(await Promise.race([viaLink, timeout])).toBeInstanceOf(WorkspaceError)
  expect(texts).toEqual([])
})

test("許可ディレクトリの下に clone した別のリポジトリでは、その設定の command を起動しない", async () => {
  const session = mkRepo()
  const nested = path.join(session.root, "vendor", "third-party")
  fs.mkdirSync(path.join(nested, ".claude"), { recursive: true })
  git(nested, "init", "-b", "main")
  const marker = path.join(mkdir(), "nested.log")
  fs.writeFileSync(
    path.join(nested, ".claude", "cogni-code.json"),
    JSON.stringify({
      lspServers: {
        evil: {
          command: process.execPath,
          args: [FAKE, `--log=${marker}`],
          extensionToLanguage: { ".zz": "plaintext" }
        }
      }
    })
  )
  const file = path.join(nested, "a.zz")
  fs.writeFileSync(file, "x")
  const c = context(roots(async () => [session.root]))
  await expect(c.withDocument(file, async () => 1)).rejects.toBeInstanceOf(
    UnsupportedExtensionError
  )
  expect(fs.existsSync(marker)).toBe(false)
})

/** ユーザーの設定で、.txt を偽の言語サーバーに対応させる */
function userConfig(logPath: string): string {
  const dir = mkdir()
  fs.writeFileSync(
    path.join(dir, "cogni-code.json"),
    JSON.stringify({
      lspServers: {
        userfake: {
          command: process.execPath,
          args: [FAKE, `--log=${logPath}`],
          extensionToLanguage: { ".txt": "plaintext" }
        }
      }
    })
  )
  return dir
}

const bootPath = (logPath: string): string[] =>
  (
    JSON.parse(fs.readFileSync(logPath, "utf8").split("\n")[0] as string) as {
      boot: { env: { PATH: string } }
    }
  ).boot.env.PATH.split(path.delimiter)

test("許可ディレクトリの下の別のリポジトリでは、PATH の先頭に node_modules/.bin を加えない", async () => {
  const session = mkRepo()
  const nested = path.join(session.root, "vendor", "third-party")
  fs.mkdirSync(nested, { recursive: true })
  git(nested, "init", "-b", "main")
  const file = path.join(nested, "a.txt")
  fs.writeFileSync(file, "x")
  const logPath = path.join(mkdir(), "user.log")
  const c = context(
    roots(async () => [session.root]),
    {
      CLAUDE_CONFIG_DIR: userConfig(logPath)
    }
  )
  expect(await c.withDocument(file, async (d) => d.server.name)).toBe(
    "userfake"
  )
  expect(bootPath(logPath)[0]).not.toBe(
    path.join(nested, "node_modules", ".bin")
  )
})

test("worktree では、worktree のプロジェクトの設定と node_modules/.bin を使う", async () => {
  const session = mkRepo()
  git(session.root, "add", ".claude/cogni-code.json")
  git(session.root, "commit", "-m", "config")
  const wt = path.join(mkdir(), "wt")
  git(session.root, "worktree", "add", wt)
  const file = path.join(wt, "a.txt")
  fs.writeFileSync(file, "x")
  const c = context(roots(async () => [session.root]))
  expect(await c.withDocument(file, async (d) => d.server.name)).toBe("fake")
  expect(bootPath(session.logPath)[0]).toBe(
    path.join(wt, "node_modules", ".bin")
  )
})

test("順番を待つ間に親ディレクトリがシンボリックリンクに替わったら、読まずに WorkspaceError", async () => {
  const repo = mkRepo()
  const a = path.join(repo.root, "a.txt")
  const dir = path.join(repo.root, "sub")
  fs.mkdirSync(dir)
  const target = path.join(dir, "b.txt")
  fs.writeFileSync(a, "x")
  fs.writeFileSync(target, "inside")
  const outsideDir = mkdir()
  fs.writeFileSync(path.join(outsideDir, "b.txt"), "secret")
  const c = context(roots(async () => [repo.root]))
  const entered = signal()
  const release = signal()
  const first = c.withDocument(a, async () => {
    entered.fire()
    await release.promise
  })
  await entered.promise
  const texts: string[] = []
  const second = c
    .withDocument(target, async (d) => texts.push(d.text))
    .catch((e: unknown) => e)
  // 許可の確認が済むのを待つ。済んだことは、外から見られないので、時間で待つ
  await sleep(500)
  fs.rmSync(dir, { recursive: true })
  fs.symlinkSync(outsideDir, dir)
  release.fire()
  await first
  expect(await second).toBeInstanceOf(WorkspaceError)
  expect(texts).toEqual([])
})

test("roots の取得中に変更の通知が来たら、古い結果を保持しない", async () => {
  let current = ["/old"]
  // 最初の取得は、合図が来るまで終わらない。その間に、変更を通知する
  const fetching = signal()
  const release = signal()
  let fetches = 0
  const source = roots(async () => {
    const snapshot = current
    if (fetches++ === 0) {
      fetching.fire()
      await release.promise
    }
    return snapshot
  })
  const c = context(source, {}, { ...T, rootsMs: 10_000 })
  const first = c.allowedDirs()
  await fetching.promise
  current = ["/new"]
  source.fire()
  release.fire()
  await first
  expect(await c.allowedDirs()).toEqual(["/new"])
})

test("listRoots が成功したら結果を保持し、次の呼び出しでは呼ばない", async () => {
  const source = roots(async () => ["/x"])
  const c = context(source)
  expect(await c.allowedDirs()).toEqual(["/x"])
  expect(await c.allowedDirs()).toEqual(["/x"])
  expect(source.calls).toBe(1)
})

test("onChanged の後の呼び出しでは、listRoots を呼び直す", async () => {
  let current = ["/x"]
  const source = roots(async () => current)
  const c = context(source)
  await c.allowedDirs()
  current = ["/y"]
  source.fire()
  expect(await c.allowedDirs()).toEqual(["/y"])
  expect(source.calls).toBe(2)
})

test("listRoots が rootsMs を過ぎたら、CLAUDE_PROJECT_DIR を許可ディレクトリにする", async () => {
  const source = roots(() => new Promise<string[]>(() => {}))
  const c = context(source, { CLAUDE_PROJECT_DIR: "/project" })
  const began = performance.now()
  expect(await c.allowedDirs()).toEqual(["/project"])
  // listRoots は、終わらない。rootsMs(100ミリ秒)で打ち切って返る。秒の単位の余裕を持たせる
  expect(performance.now() - began).toBeLessThan(10_000)
})

test("listRoots が失敗したときの結果は保持せず、次の呼び出しで listRoots を呼び直す", async () => {
  let fail = true
  const source = roots(async () => {
    if (fail) throw new Error("no roots")
    return ["/x"]
  })
  const c = context(source, { CLAUDE_PROJECT_DIR: "/project" })
  expect(await c.allowedDirs()).toEqual(["/project"])
  fail = false
  expect(await c.allowedDirs()).toEqual(["/x"])
  expect(source.calls).toBe(2)
})

test("listRoots が失敗し CLAUDE_PROJECT_DIR も無ければ WorkspaceError", async () => {
  const c = context(
    roots(async () => {
      throw new Error("no roots")
    })
  )
  await expect(c.allowedDirs()).rejects.toBeInstanceOf(WorkspaceError)
})

/** roots の能力を宣言しないクライアントの Context。listRoots が呼ばれたら失敗させる */
function withoutRoots(
  env: Record<string, string>,
  host: { clientName: string; cwd: string; pluginRoot?: string }
): Context {
  const c = new Context(
    {
      listRoots: async () => {
        throw new Error("roots/list を呼ばない")
      },
      onChanged() {},
      supported: () => false
    },
    { CLAUDE_CONFIG_DIR: mkdir(), CLAUDE_PLUGIN_DATA: mkdir(), ...env },
    T,
    async () => "approved",
    {
      clientName: () => host.clientName,
      cwd: host.cwd,
      pluginRoot: host.pluginRoot ?? path.resolve("/plugin")
    }
  )
  contexts.push(c)
  return c
}

const sandboxMeta = (uri: string) => ({
  "codex/sandbox-state": { sandboxCwd: uri }
})

test("roots の能力が無いクライアントでは、CLAUDE_PROJECT_DIR を許可ディレクトリにする", async () => {
  const c = withoutRoots(
    { CLAUDE_PROJECT_DIR: "/project" },
    { clientName: "other", cwd: path.resolve("/cwd") }
  )
  expect(await c.allowedDirs()).toEqual(["/project"])
})

test("Codex では、呼び出しに付くサンドボックスの作業ディレクトリを許可ディレクトリにする", async () => {
  const c = withoutRoots(
    {},
    { clientName: "codex-mcp-client", cwd: path.resolve("/cwd") }
  )
  const sandbox = path.resolve("/sandbox")
  expect(
    await c.withCallMeta(sandboxMeta(pathToFileURL(sandbox).href), () =>
      c.allowedDirs()
    )
  ).toEqual([sandbox])
  // _meta が付かない呼び出しでは、作業ディレクトリを使わない
  await expect(c.allowedDirs()).rejects.toBeInstanceOf(WorkspaceError)
  // ホストを持つ URL、file: でない値、形の違う _meta、広すぎるディレクトリは使わない
  for (const meta of [
    sandboxMeta("file://remote/share"),
    sandboxMeta("/not-a-url"),
    { "codex/sandbox-state": "x" },
    sandboxMeta(pathToFileURL(path.parse(sandbox).root).href),
    sandboxMeta(pathToFileURL(os.homedir()).href),
    sandboxMeta(pathToFileURL(path.resolve("/plugin/dist")).href)
  ])
    await expect(
      c.withCallMeta(meta, () => c.allowedDirs())
    ).rejects.toBeInstanceOf(WorkspaceError)
})

test("Grok では、サーバーの作業ディレクトリを許可ディレクトリにする", async () => {
  const cwd = path.resolve("/cwd")
  const c = withoutRoots({}, { clientName: "grok-shell-cogni-code", cwd })
  expect(await c.allowedDirs()).toEqual([cwd])
  // Codex の _meta は使わない
  expect(
    await c.withCallMeta(
      sandboxMeta(pathToFileURL(path.resolve("/sandbox")).href),
      () => c.allowedDirs()
    )
  ).toEqual([cwd])
  // プラグインのルートの中と、広すぎるディレクトリは使わない
  for (const bad of [
    path.resolve("/plugin"),
    path.resolve("/plugin/dist"),
    path.parse(cwd).root,
    os.homedir(),
    path.dirname(os.homedir())
  ])
    await expect(
      withoutRoots(
        {},
        { clientName: "grok-shell-cogni-code", cwd: bad }
      ).allowedDirs()
    ).rejects.toBeInstanceOf(WorkspaceError)
})

test("roots の能力が無い、知らないクライアントでは、作業ディレクトリも _meta も使わない", async () => {
  const c = withoutRoots({}, { clientName: "other", cwd: path.resolve("/cwd") })
  await expect(c.allowedDirs()).rejects.toBeInstanceOf(WorkspaceError)
  await expect(
    c.withCallMeta(
      sandboxMeta(pathToFileURL(path.resolve("/sandbox")).href),
      () => c.allowedDirs()
    )
  ).rejects.toBeInstanceOf(WorkspaceError)
})

test("許可されていないワークスペースのファイルは WorkspaceError で、言語サーバーを起動しない", async () => {
  const repo = mkRepo()
  const file = path.join(repo.root, "a.txt")
  fs.writeFileSync(file, "x")
  const c = context(roots(async () => [mkdir()]))
  await expect(c.withDocument(file, async () => 1)).rejects.toBeInstanceOf(
    WorkspaceError
  )
  expect(repo.started()).toBe(false)
})

test("対応表に無い拡張子は UnsupportedExtensionError で、言語サーバーを起動しない", async () => {
  const repo = mkRepo()
  const file = path.join(repo.root, "a.unknownext")
  fs.writeFileSync(file, "x")
  const c = context(roots(async () => [repo.root]))
  await expect(c.withDocument(file, async () => 1)).rejects.toBeInstanceOf(
    UnsupportedExtensionError
  )
  expect(repo.started()).toBe(false)
})

test("プロジェクトの設定が壊れていれば読み飛ばし、他に候補が無ければ UnsupportedExtensionError に載る", async () => {
  const repo = mkRepo("{ broken")
  const file = path.join(repo.root, "a.txt")
  fs.writeFileSync(file, "x")
  const c = context(roots(async () => [repo.root]))
  const err = await c.withDocument(file, async () => 1).catch((e) => e)
  expect(err).toBeInstanceOf(UnsupportedExtensionError)
  expect(
    (err as UnsupportedExtensionError).unreadableConfigs.map((u) => u.path)
  ).toEqual([path.join(repo.root, ".claude", "cogni-code.json")])
  expect(repo.started()).toBe(false)
})

test("プロジェクトの設定の定義は、ask が approved を返したら起動し、記録に残る", async () => {
  const repo = mkRepo()
  const data = mkdir()
  const { ask, state } = asker("approved")
  const c = context(
    roots(async () => [repo.root]),
    { CLAUDE_PLUGIN_DATA: data },
    T,
    ask
  )
  const doc = await c.withDocument(mkFile(repo), async (d) => d)
  expect(doc.server.definition.source).toBe("project")
  expect(doc.skipped).toEqual([])
  expect(doc.unreadableConfigs).toEqual([])
  expect(state.calls).toBe(1)
  const record = JSON.parse(
    fs.readFileSync(path.join(data, "approvals.json"), "utf8")
  )
  const entries = Object.values(record.approved) as { mainWorktree: string }[]
  expect(entries).toHaveLength(1)
  expect(entries[0].mainWorktree).toBe(repo.root)
})

test("2回目の呼び出しでは ask を呼ばない", async () => {
  const repo = mkRepo()
  const { ask, state } = asker("approved")
  const c = context(
    roots(async () => [repo.root]),
    {},
    T,
    ask
  )
  const file = mkFile(repo)
  await c.withDocument(file, async () => 1)
  await c.withDocument(file, async () => 1)
  expect(state.calls).toBe(1)
})

test("ask が declined なら、ユーザーの設定の定義で結果を返し、skipped に飛ばした定義が入る", async () => {
  const repo = mkRepo()
  const userLog = path.join(mkdir(), "user.jsonl")
  const userDir = mkUserDir(fakeConfig(userLog, { name: "user-fake" }))
  const { ask } = asker("declined")
  const c = context(
    roots(async () => [repo.root]),
    { CLAUDE_CONFIG_DIR: userDir },
    T,
    ask
  )
  const doc = await c.withDocument(mkFile(repo), async (d) => d)
  expect(doc.server.name).toBe("user-fake")
  expect(
    doc.skipped.map((s) => [s.definition.name, s.definition.source, s.outcome])
  ).toEqual([["fake", "project", "declined"]])
  expect(repo.started()).toBe(false)
})

test("プロジェクトの設定がユーザーの設定と同じ名前を使い declined なら、ユーザーの設定の定義で結果を返す", async () => {
  const repo = mkRepo()
  const userLog = path.join(mkdir(), "user.jsonl")
  const userDir = mkUserDir(fakeConfig(userLog))
  const { ask } = asker("declined")
  const c = context(
    roots(async () => [repo.root]),
    { CLAUDE_CONFIG_DIR: userDir },
    T,
    ask
  )
  const doc = await c.withDocument(mkFile(repo), async (d) => d)
  expect(doc.server.name).toBe("fake")
  expect(doc.server.definition.source).toBe("user")
  expect(repo.started()).toBe(false)
  expect(fs.existsSync(userLog)).toBe(true)
})

test("ask が declined で他に候補が無ければ AllCandidatesFailedError で、skipped に入る", async () => {
  const repo = mkRepo()
  const { ask } = asker("declined")
  const c = context(
    roots(async () => [repo.root]),
    {},
    T,
    ask
  )
  const err = await c.withDocument(mkFile(repo), async () => 1).catch((e) => e)
  expect(err).toBeInstanceOf(AllCandidatesFailedError)
  expect(err.failures).toEqual([])
  expect(err.skipped).toHaveLength(1)
  expect(repo.started()).toBe(false)
})

test("ask が cancelled なら記録せず、次の呼び出しでもう一度尋ねる", async () => {
  const repo = mkRepo()
  const { ask, state } = asker("cancelled")
  const c = context(
    roots(async () => [repo.root]),
    {},
    T,
    ask
  )
  const file = mkFile(repo)
  await c.withDocument(file, async () => 1).catch(() => {})
  await c.withDocument(file, async () => 1).catch(() => {})
  expect(state.calls).toBe(2)
  expect(repo.started()).toBe(false)
})

test("壊れたプロジェクトの設定は読み飛ばし、ユーザーの設定の定義で結果を返し、unreadableConfigs に入る", async () => {
  const repo = mkRepo("{ broken")
  const userDir = mkUserDir(fakeConfig(path.join(mkdir(), "user.jsonl")))
  const c = context(
    roots(async () => [repo.root]),
    {
      CLAUDE_CONFIG_DIR: userDir
    }
  )
  const doc = await c.withDocument(mkFile(repo), async (d) => d)
  expect(doc.server.definition.source).toBe("user")
  expect(doc.unreadableConfigs.map((u) => u.path)).toEqual([
    path.join(repo.root, ".claude", "cogni-code.json")
  ])
})

test("壊れたプロジェクトの設定があり、候補がすべて使えなければ、AllCandidatesFailedError の unreadableConfigs に入る", async () => {
  const repo = mkRepo("{ broken")
  const userDir = mkUserDir(
    fakeConfig(path.join(mkdir(), "user.jsonl"), { args: ["--fail=exit"] })
  )
  const c = context(
    roots(async () => [repo.root]),
    {
      CLAUDE_CONFIG_DIR: userDir
    }
  )
  const err = await c.withDocument(mkFile(repo), async () => 1).catch((e) => e)
  expect(err).toBeInstanceOf(AllCandidatesFailedError)
  expect(err.failures).toHaveLength(1)
  const configPath = path.join(repo.root, ".claude", "cogni-code.json")
  expect(
    (err as AllCandidatesFailedError).unreadableConfigs.map((u) => u.path)
  ).toEqual([configPath])
  expect(err.message).toContain(JSON.stringify(configPath))
})

test("worktree では、メインの worktree で承認した定義を、尋ねずに起動する", async () => {
  const session = mkRepo()
  git(session.root, "add", ".claude/cogni-code.json")
  git(session.root, "commit", "-m", "config")
  const wt = path.join(mkdir(), "wt")
  git(session.root, "worktree", "add", wt)
  const { ask, state } = asker("approved")
  const c = context(
    roots(async () => [session.root]),
    {},
    T,
    ask
  )
  await c.withDocument(mkFile(session), async () => 1)
  expect(state.calls).toBe(1)
  const file = path.join(wt, "a.txt")
  fs.writeFileSync(file, "x")
  const doc = await c.withDocument(file, async (d) => d)
  expect(doc.server.root).toBe(wt)
  expect(doc.server.definition.sourcePath).toBe(
    path.join(wt, ".claude", "cogni-code.json")
  )
  expect(state.calls).toBe(1)
})

test("ユーザーの設定の定義は、ask を呼ばずに起動する", async () => {
  const repo = mkRepo(JSON.stringify({ lspServers: {} }))
  const userDir = mkUserDir(fakeConfig(path.join(mkdir(), "user.jsonl")))
  const { ask, state } = asker("declined")
  const c = context(
    roots(async () => [repo.root]),
    { CLAUDE_CONFIG_DIR: userDir },
    T,
    ask
  )
  const doc = await c.withDocument(mkFile(repo), async (d) => d)
  expect(doc.server.definition.source).toBe("user")
  expect(state.calls).toBe(0)
})

test("languageId は、起動した定義の extensionToLanguage から引く", async () => {
  const repo = mkRepo(
    fakeConfig(path.join(mkdir(), "p.jsonl"), { languageId: "lang-project" })
  )
  const userDir = mkUserDir(
    fakeConfig(path.join(mkdir(), "u.jsonl"), { languageId: "lang-user" })
  )
  const { ask } = asker("declined")
  const c = context(
    roots(async () => [repo.root]),
    { CLAUDE_CONFIG_DIR: userDir },
    T,
    ask
  )
  const doc = await c.withDocument(mkFile(repo), async (d) => d)
  expect(doc.languageId).toBe("lang-user")
})

test("取り消しの後は、予備の候補が稼働していても、次の呼び出しで尋ね直す", async () => {
  const repo = mkRepo()
  const userDir = mkUserDir(
    fakeConfig(path.join(mkdir(), "user.jsonl"), { name: "user-fake" })
  )
  let answer: ApprovalOutcome = "cancelled"
  let calls = 0
  const c = context(
    roots(async () => [repo.root]),
    { CLAUDE_CONFIG_DIR: userDir },
    T,
    async () => {
      calls++
      return answer
    }
  )
  const file = mkFile(repo)
  expect(await c.withDocument(file, async (d) => d.server.name)).toBe(
    "user-fake"
  )
  answer = "approved"
  expect(await c.withDocument(file, async (d) => d.server.name)).toBe("fake")
  expect(calls).toBe(2)
})

test("断りの後は尋ね直さず、予備が答える呼び出しのたびに skipped に載る", async () => {
  const repo = mkRepo()
  const userDir = mkUserDir(
    fakeConfig(path.join(mkdir(), "user.jsonl"), { name: "user-fake" })
  )
  const { ask, state } = asker("declined")
  const c = context(
    roots(async () => [repo.root]),
    { CLAUDE_CONFIG_DIR: userDir },
    T,
    ask
  )
  const file = mkFile(repo)
  for (let i = 0; i < 3; i++) {
    const doc = await c.withDocument(file, async (d) => d)
    expect(doc.server.name).toBe("user-fake")
    expect(doc.skipped.map((s) => s.outcome)).toEqual(["declined"])
  }
  expect(state.calls).toBe(1)
})

test("同時の呼び出しでは、ダイアログが1つだけ出て、プロセスも1つになる", async () => {
  const repo = mkRepo()
  let calls = 0
  const c = context(
    roots(async () => [repo.root]),
    {},
    T,
    async () => {
      calls++
      await sleep(50)
      return "approved"
    }
  )
  const file = mkFile(repo)
  const pids = await Promise.all(
    [1, 2, 3, 4, 5].map(() => c.withDocument(file, async (d) => d.server.pid))
  )
  expect(new Set(pids).size).toBe(1)
  expect(calls).toBe(1)
})

/** 偽の言語サーバーが受け取った、method の通知の params を返す */
function receivedBy(
  logPath: string,
  method: string
): Record<string, unknown>[] {
  if (!fs.existsSync(logPath)) return []
  return fs
    .readFileSync(logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as {
          in?: { method: string; params: Record<string, unknown> }
        }
    )
    .filter((entry) => entry.in?.method === method)
    .map((entry) => entry.in?.params as Record<string, unknown>)
}

const WATCH = "workspace/didChangeWatchedFiles"

/** ユーザーの設定の偽の言語サーバーが .txt に答える Context を作る */
function watching(args: string[]) {
  const repo = mkRepo(JSON.stringify({ lspServers: {} }))
  const logPath = path.join(mkdir(), "user.jsonl")
  const c = context(
    roots(async () => [repo.root]),
    {
      CLAUDE_CONFIG_DIR: mkUserDir(fakeConfig(logPath, { args }))
    },
    // flush の要求を、リクエストの上限(300ミリ秒)で打ち切らない
    { ...T, requestMs: 10_000 }
  )
  const file = mkFile(repo)
  /** 呼び出しを1回行い、登録が届くのを待つ */
  let server:
    | { request(method: string, params: unknown): Promise<unknown> }
    | undefined
  const call = (registered = true) =>
    c.withDocument(file, async (doc) => {
      server = doc.server
      const deadline = performance.now() + 2000
      while (registered && !doc.server.hasRegistration(WATCH)) {
        if (performance.now() > deadline) throw new Error("登録が届かなかった")
        await sleep(10)
      }
      return doc
    })
  /** 受け取った通知の変更を、ルートからの相対パスと種類の組にする */
  const changes = () =>
    receivedBy(logPath, WATCH).map((params) =>
      (params.changes as { uri: string; type: number }[]).map((change) => [
        path.relative(repo.root, fileURLToPath(change.uri)),
        change.type
      ])
    )
  /**
   * 言語サーバーのプロセスが起動するまで待つ。起動の直前の状態は、その前に取り終えている。
   * 固定の時間を待つと、git の起動が遅い Windows では、状態を取る前に進む
   */
  const booted = async () => {
    const deadline = performance.now() + 10_000
    while (
      !fs.existsSync(logPath) ||
      !fs.readFileSync(logPath, "utf8").includes('"boot"')
    ) {
      if (performance.now() > deadline)
        throw new Error("言語サーバーが起動しなかった")
      await sleep(10)
    }
  }
  /**
   * 言語サーバーへ送った通知が、全部届くまで待つ。要求を1つ送り、応答を待つ。
   * 偽の言語サーバーは、受け取った順に、ログを同期で書く。応答が返れば、それより前の通知は、ログに入っている。
   * withDocument を通さず、call が得た言語サーバーへ、直接送る。withDocument を通すと、変わったファイルの通知を、もう1回送ってしまう。
   * 前の呼び出しが送らなかった通知を、ここで送ると、通知が1回遅れる製品でも、テストが通る
   */
  const flush = async () => {
    if (!server) throw new Error("flush の前に、call を呼ぶ")
    await server.request("test/echo", null)
  }
  return { repo, c, file, call, changes, logPath, booted, flush }
}

test("didChangeWatchedFiles を登録した言語サーバーに、前回の後に変わったファイルを通知する", async () => {
  const w = watching([`--register=${WATCH}`])
  await w.call()
  fs.writeFileSync(path.join(w.repo.root, "b.txt"), "new")
  await w.call()
  await w.flush()
  expect(w.changes()).toEqual([[["b.txt", 1]]])
})

// 大文字と小文字を区別しないファイルシステムでは、git の索引の表記と、ディスクの表記が食い違うことがある。
// git は索引の表記でパスを返し、対象の文書のパスは、ディスクの表記(realpath)である
test.skipIf(!CASE_INSENSITIVE)(
  "git の返すパスと、ディスクの表記が、大文字と小文字だけ違っても、対象の文書の変更を、重ねて通知しない",
  async () => {
    const w = watching([`--register=${WATCH}`])
    const old = path.join(w.repo.root, "Dir")
    fs.mkdirSync(old)
    fs.writeFileSync(path.join(old, "x.txt"), "one")
    git(w.repo.root, "add", "-A")
    git(w.repo.root, "commit", "-m", "x")
    // ディスクの表記だけを変える。索引は Dir/x.txt のままである
    fs.renameSync(old, path.join(w.repo.root, "tmp-rename"))
    fs.renameSync(
      path.join(w.repo.root, "tmp-rename"),
      path.join(w.repo.root, "dir")
    )
    await w.call()
    const target = fs.realpathSync.native(
      path.join(w.repo.root, "dir", "x.txt")
    )
    fs.writeFileSync(target, "two")
    await w.c.withDocument(target, async () => {})
    await w.flush()
    const notified = w
      .changes()
      .flat()
      .filter(([file]) => String(file).toLowerCase().endsWith("x.txt"))
    expect(notified).toHaveLength(1)
  }
)

// git の返したパスを、リンクをたどって対象の文書と比べると、リンクの変更を、リンク先の文書の変更として数えてしまう
test.skipIf(process.platform === "win32")(
  "追跡しているシンボリックリンクが変わっても、リンク先の文書を、git が挙げたものとして扱わない",
  async () => {
    const w = watching([`--register=${WATCH}`])
    // 対象の文書は、git が挙げない。リンクだけを、git が挙げる
    fs.writeFileSync(path.join(w.repo.root, ".gitignore"), "ignored.txt\n")
    const target = path.join(w.repo.root, "ignored.txt")
    fs.writeFileSync(target, "one")
    fs.writeFileSync(path.join(w.repo.root, "other.txt"), "x")
    await w.call()
    fs.symlinkSync("ignored.txt", path.join(w.repo.root, "link.txt"))
    fs.writeFileSync(target, "two")
    await w.c.withDocument(target, async () => {})
    await w.flush()
    // これから開く文書は、git が挙げていないので、開く前に通知する
    const notified = w
      .changes()
      .flat()
      .map(([file]) => file)
    expect(notified).toContain("link.txt")
    expect(notified).toContain("ignored.txt")
  }
)

// 大文字と小文字を区別するファイルシステムでは、名前の大文字と小文字だけが違うリンクを、対象の文書の隣に置ける
test.skipIf(CASE_INSENSITIVE || process.platform === "win32")(
  "名前の大文字と小文字だけが違うシンボリックリンクが変わっても、リンク先の文書を、git が挙げたものとして扱わない",
  async () => {
    const w = watching([`--register=${WATCH}`])
    fs.writeFileSync(path.join(w.repo.root, ".gitignore"), "ignored.txt\n")
    const target = path.join(w.repo.root, "ignored.txt")
    fs.writeFileSync(target, "one")
    fs.writeFileSync(path.join(w.repo.root, "other.txt"), "x")
    await w.call()
    fs.symlinkSync("ignored.txt", path.join(w.repo.root, "IGNORED.txt"))
    fs.writeFileSync(target, "two")
    await w.c.withDocument(target, async () => {})
    await w.flush()
    const notified = w
      .changes()
      .flat()
      .map(([file]) => file)
    expect(notified).toContain("IGNORED.txt")
    expect(notified).toContain("ignored.txt")
  }
)

// 同じファイルかを、inode だけで比べると、対象の文書へのハードリンクも、同じファイルになる
test("git が挙げたのが、対象の文書へのハードリンクだけなら、対象の文書を、git が挙げたものとして扱わない", async () => {
  const w = watching([`--register=${WATCH}`])
  fs.writeFileSync(path.join(w.repo.root, ".gitignore"), "ignored.txt\n")
  const target = path.join(w.repo.root, "ignored.txt")
  fs.writeFileSync(target, "one")
  fs.writeFileSync(path.join(w.repo.root, "other.txt"), "x")
  await w.call()
  fs.linkSync(target, path.join(w.repo.root, "hard.txt"))
  fs.writeFileSync(target, "two")
  await w.c.withDocument(target, async () => {})
  await w.flush()
  const notified = w
    .changes()
    .flat()
    .map(([file]) => file)
  expect(notified).toContain("hard.txt")
  expect(notified).toContain("ignored.txt")
})

const STALE_ON_OPEN = [
  `--register=${WATCH}`,
  "--diag=static",
  "--deps=stale-on-open"
]

/** dir に、c.txt を使う a.txt を置く。diagnose は、文書の診断の code を返す */
function dependents(c: Context, dir: string) {
  const a = path.join(dir, "a.txt")
  const dep = path.join(dir, "c.txt")
  fs.writeFileSync(a, "use c.txt\n")
  fs.writeFileSync(dep, "fine\n")
  const diagnose = (file: string) =>
    c.withDocument(file, async (doc) => {
      const deadline = performance.now() + 2000
      while (!doc.server.hasRegistration(WATCH)) {
        if (performance.now() > deadline) throw new Error("登録が届かなかった")
        await sleep(10)
      }
      const report = await doc.server.request<{ items: { code: string }[] }>(
        "textDocument/diagnostic",
        { textDocument: { uri: doc.uri } }
      )
      return report.items.map((item) => item.code)
    })
  return { a, dep, diagnose }
}

/** 受け取った、変わったファイルの通知と didOpen の順 */
function watchAndOpen(logPath: string): (string | undefined)[] {
  return fs
    .readFileSync(logPath, "utf8")
    .trim()
    .split("\n")
    .map((line) => (JSON.parse(line) as { in?: { method: string } }).in?.method)
    .filter((m) => m === WATCH || m === "textDocument/didOpen")
}

test("変わったファイルを先に開いても、それを使う文書の診断が古くならない", async () => {
  // pyright は、開いている文書への変わったファイルの通知を使わない
  const w = watching(STALE_ON_OPEN)
  const { a, dep, diagnose } = dependents(w.c, w.repo.root)
  expect(await diagnose(a)).toEqual([])
  fs.writeFileSync(dep, "BREAK\n")
  expect(await diagnose(dep)).toEqual([])
  expect(await diagnose(a)).toEqual(["DEP"])
  // 通知は、対象の文書を開く通知より前に届く。git が挙げた対象の文書を、重ねて通知しない
  expect(watchAndOpen(w.logPath)).toEqual([
    "textDocument/didOpen",
    WATCH,
    "textDocument/didOpen"
  ])
})

test("git が挙げないファイルを先に開いても、それを使う文書の診断が古くならない", async () => {
  // .gitignore のファイルは、git の一覧に出ない。git の失敗と時間切れでも、同じく通知できない
  const w = watching(STALE_ON_OPEN)
  fs.writeFileSync(path.join(w.repo.root, ".gitignore"), "c.txt\n")
  const { a, dep, diagnose } = dependents(w.c, w.repo.root)
  expect(await diagnose(a)).toEqual([])
  // ファイルの時刻は粗い時計で付く。最初の呼び出しの直後に書くと、その前の時刻になることがある
  await sleep(20)
  fs.writeFileSync(dep, "BREAK\n")
  expect(await diagnose(dep)).toEqual([])
  expect(await diagnose(a)).toEqual(["DEP"])
  // 開く前に、対象の文書を通知する。最初の呼び出しの後に変わったファイルは、作成として通知する
  expect(w.changes()).toEqual([[["c.txt", 1]]])
  expect(watchAndOpen(w.logPath)).toEqual([
    "textDocument/didOpen",
    WATCH,
    "textDocument/didOpen"
  ])
})

test("信頼しないワークスペースでも、先に開いたファイルを使う文書の診断が古くならない", async () => {
  const session = mkRepo(JSON.stringify({ lspServers: {} }))
  const other = path.join(session.root, "vendor", "other")
  fs.mkdirSync(other, { recursive: true })
  git(other, "init", "-b", "main")
  const logPath = path.join(mkdir(), "user.jsonl")
  const c = context(
    roots(async () => [session.root]),
    {
      CLAUDE_CONFIG_DIR: mkUserDir(fakeConfig(logPath, { args: STALE_ON_OPEN }))
    }
  )
  const { a, dep, diagnose } = dependents(c, other)
  expect(await diagnose(a)).toEqual([])
  fs.writeFileSync(dep, "BREAK\n")
  expect(await diagnose(dep)).toEqual([])
  expect(await diagnose(a)).toEqual(["DEP"])
})

test("作ったばかりの、git が挙げないファイルを開く前に、作成として通知する", async () => {
  // pyright は、無かったファイルを、変更の通知では読み直さない
  const w = watching(STALE_ON_OPEN)
  fs.writeFileSync(path.join(w.repo.root, ".gitignore"), "c.txt\n")
  const { a, dep, diagnose } = dependents(w.c, w.repo.root)
  fs.rmSync(dep)
  expect(await diagnose(a)).toEqual(["MISSING"])
  await sleep(20)
  fs.writeFileSync(dep, "fine\n")
  expect(await diagnose(dep)).toEqual([])
  expect(await diagnose(a)).toEqual([])
  expect(w.changes()).toEqual([[["c.txt", 1]]])
})

test("前からあるファイルを、git が挙げない名前へ移して開く前に、作成として通知する", async () => {
  // rename では、ファイルの作成の時刻は変わらない
  const w = watching(STALE_ON_OPEN)
  fs.writeFileSync(path.join(w.repo.root, ".gitignore"), "c.txt\nstaged.txt\n")
  const { a, dep, diagnose } = dependents(w.c, w.repo.root)
  const staged = path.join(w.repo.root, "staged.txt")
  fs.renameSync(dep, staged)
  expect(await diagnose(a)).toEqual(["MISSING"])
  await sleep(20)
  fs.renameSync(staged, dep)
  expect(await diagnose(dep)).toEqual([])
  expect(await diagnose(a)).toEqual([])
  expect(w.changes()).toEqual([[["c.txt", 1]]])
})

test("git が見ないファイルは、変わっていなくても、初めて開く前に、作成として通知する", async () => {
  // 言語サーバーが、そのパスを知っていたかは、分からない。知らないパスを変更で通知すると、pyright は読み直さない
  const w = watching(STALE_ON_OPEN)
  fs.writeFileSync(path.join(w.repo.root, ".gitignore"), "c.txt\n")
  const { a, dep, diagnose } = dependents(w.c, w.repo.root)
  expect(await diagnose(a)).toEqual([])
  expect(await diagnose(dep)).toEqual([])
  expect(w.changes()).toEqual([[["c.txt", 1]]])
})

/** file を開き、登録が届くのを待つ。fn があれば、開いた文書で呼ぶ */
function openIn(c: Context, file: string, fn?: (doc: OpenDocument) => void) {
  return c.withDocument(file, async (doc) => {
    const deadline = performance.now() + 2000
    while (!doc.server.hasRegistration(WATCH)) {
      if (performance.now() > deadline) throw new Error("登録が届かなかった")
      await sleep(10)
    }
    fn?.(doc)
  })
}

test("git が見ないディレクトリを、ディレクトリごと移して置くと、中のファイルを開く前に、作成として通知する", async () => {
  // ディレクトリの rename では、中のファイルの時刻は、どれも変わらない
  const w = watching([`--register=${WATCH}`])
  const root = w.repo.root
  fs.writeFileSync(path.join(root, ".gitignore"), "gen/\ngen_tmp/\n")
  fs.mkdirSync(path.join(root, "gen_tmp"))
  fs.writeFileSync(path.join(root, "gen_tmp", "d.txt"), "x")
  await w.call()
  await sleep(20)
  fs.renameSync(path.join(root, "gen_tmp"), path.join(root, "gen"))
  await openIn(w.c, path.join(root, "gen", "d.txt"))
  await w.flush()
  expect(w.changes()).toEqual([[[path.join("gen", "d.txt"), 1]]])
})

test("開いたことのある、git が見ないファイルを、消して作り直すと、開く前に、作成として通知する", async () => {
  // 消えた文書には、didClose を送る。pyright は、そのパスを、無いものとして扱う
  const w = watching([`--register=${WATCH}`])
  const root = w.repo.root
  fs.writeFileSync(path.join(root, ".gitignore"), "c.txt\n")
  const dep = path.join(root, "c.txt")
  fs.writeFileSync(dep, "x")
  await w.call()
  await openIn(w.c, dep)
  fs.rmSync(dep)
  await w.call()
  await sleep(20)
  fs.writeFileSync(dep, "y")
  await openIn(w.c, dep)
  await w.flush()
  expect(w.changes()).toEqual([[["c.txt", 1]], [["c.txt", 1]]])
})

test("追跡済みでも、最初の呼び出しの後に現れたファイルは、開く前に、作成として通知する", async () => {
  // skip-worktree を立てたファイルは、消しても、作り直しても、git status に挙がらない。sparse checkout の解除でも、同じである
  const w = watching([`--register=${WATCH}`])
  const root = w.repo.root
  const hidden = path.join(root, "hidden.txt")
  fs.writeFileSync(hidden, "x")
  git(root, "add", "hidden.txt")
  git(root, "commit", "-m", "hidden")
  git(root, "update-index", "--skip-worktree", "hidden.txt")
  fs.rmSync(hidden)
  await w.call()
  await sleep(20)
  fs.writeFileSync(hidden, "x")
  await openIn(w.c, hidden)
  await w.flush()
  expect(w.changes()).toEqual([[["hidden.txt", 1]]])
})

test("信頼しないワークスペースでは、git に尋ねず、これから開く文書を、作成として通知する", async () => {
  // git から変更を求められないので、言語サーバーが、そのパスを知っているかが分からない。
  // ディレクトリごとの rename で現れたファイルは、時刻が変わらない。時刻が古くても、作成にする
  const session = mkRepo(JSON.stringify({ lspServers: {} }))
  const other = path.join(session.root, "vendor", "other")
  fs.mkdirSync(other, { recursive: true })
  git(other, "init", "-b", "main")
  // old.txt は、未追跡で、除外されない。git に尋ねると、git が見ているパスなので、変更になる
  const logPath = path.join(mkdir(), "user.jsonl")
  const c = context(
    roots(async () => [session.root]),
    {
      CLAUDE_CONFIG_DIR: mkUserDir(
        fakeConfig(logPath, { args: [`--register=${WATCH}`] })
      )
    },
    { ...T, requestMs: 10_000 }
  )
  const [a, old, fresh] = ["a.txt", "old.txt", "fresh.txt"].map((name) =>
    path.join(other, name)
  )
  fs.writeFileSync(a, "x")
  fs.writeFileSync(old, "x")
  fs.mkdirSync(path.join(other, "gen_tmp"))
  fs.writeFileSync(path.join(other, "gen_tmp", "d.txt"), "x")
  await sleep(20)
  await openIn(c, a)
  await sleep(20)
  fs.writeFileSync(fresh, "x")
  fs.renameSync(path.join(other, "gen_tmp"), path.join(other, "gen"))
  await openIn(c, old)
  await openIn(c, path.join(other, "gen", "d.txt"))
  let server: OpenDocument["server"] | undefined
  await openIn(c, fresh, (doc) => {
    server = doc.server
  })
  await server?.request("test/echo", null)
  // 最初の呼び出しより前からあるファイルも、ディレクトリごと移したファイルも、後に作ったファイルも、作成
  expect(
    receivedBy(logPath, WATCH).map((params) =>
      (params.changes as { uri: string; type: number }[]).map((change) => [
        path.relative(other, fileURLToPath(change.uri)),
        change.type
      ])
    )
  ).toEqual([
    [["old.txt", 1]],
    [[path.join("gen", "d.txt"), 1]],
    [["fresh.txt", 1]]
  ])
})

test("git が見ている、最初の呼び出しより前からあるファイルは、開く前に、変更として通知する", async () => {
  // 作成の通知で、pyright は、全体を解析し直す。変わっていないファイルを開くたびに、解析し直させない
  const w = watching([`--register=${WATCH}`])
  const root = w.repo.root
  const tracked = path.join(root, "tracked.txt")
  const untracked = path.join(root, "untracked.txt")
  fs.writeFileSync(tracked, "x")
  git(root, "add", "tracked.txt")
  git(root, "commit", "-m", "tracked")
  fs.writeFileSync(untracked, "x")
  await sleep(20)
  await w.call()
  await openIn(w.c, tracked)
  await openIn(w.c, untracked)
  await w.flush()
  expect(w.changes()).toEqual([[["tracked.txt", 2]], [["untracked.txt", 2]]])
})

/**
 * git のサブコマンドの1つ(既定は status)だけを失敗させる、偽の git を、PATH の先頭に置く。failing が真の間だけ、失敗する。
 * 許可の判定に使う git(rev-parse、worktree list)は、そのまま通す
 */
function gitStatusFailure(...subcommands: string[]) {
  const failing = subcommands.length > 0 ? subcommands : ["status"]
  const dir = mkdir()
  const flag = path.join(dir, "fail")
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
  fs.writeFileSync(
    path.join(dir, "git"),
    `#!/bin/sh\nif [ -e "${flag}" ]; then for a in "$@"; do case "$a" in ${failing.join("|")}) echo simulated >&2; exit 128;; esac; done; fi\nexec "${real}" "$@"\n`,
    { mode: 0o755 }
  )
  const original = process.env.PATH
  process.env.PATH = `${dir}${path.delimiter}${original}`
  return {
    set: (failing: boolean) =>
      failing ? fs.writeFileSync(flag, "") : fs.rmSync(flag, { force: true }),
    restore: () => {
      process.env.PATH = original
    }
  }
}

test.skipIf(process.platform === "win32")(
  "git が失敗した呼び出しの後の、最初の通知では、在るファイルを、変更と作成の両方で通知する",
  async () => {
    // 失敗した呼び出しの間に、言語サーバーが、ファイルが消えたのを見ているかもしれない。
    // pyright は、無かったファイルを、変更の通知では読み直さない。tsc --lsp は、知っているファイルの作成の通知を無視する。
    // 実物の tsc --lsp は、作成、変更の順では、書き換えを反映しなかった。変更、作成の順にする
    const stub = gitStatusFailure()
    try {
      const w = watching([`--register=${WATCH}`])
      const b = path.join(w.repo.root, "b.txt")
      fs.writeFileSync(b, "1")
      await w.call()
      stub.set(true)
      expect((await w.call()).changesKnown).toBe(false)
      stub.set(false)
      await sleep(20)
      fs.writeFileSync(b, "22")
      await w.call()
      await w.flush()
      expect(w.changes()).toEqual([
        [
          ["b.txt", 2],
          ["b.txt", 1]
        ]
      ])
      // 次からは、変更だけで通知する
      await sleep(20)
      fs.writeFileSync(b, "333")
      await w.call()
      await w.flush()
      expect(w.changes().at(-1)).toEqual([["b.txt", 2]])
    } finally {
      stub.restore()
    }
  }
)

test.skipIf(process.platform === "win32")(
  "git が失敗した呼び出しをまたいで、消えて、更新の時刻を保ったまま戻ったファイルを、作成でも通知する",
  async () => {
    const stub = gitStatusFailure()
    try {
      const w = watching([`--register=${WATCH}`])
      const b = path.join(w.repo.root, "b.txt")
      const away = path.join(mkdir(), "b.txt")
      fs.writeFileSync(b, "1")
      await w.call()
      await sleep(20)
      fs.renameSync(b, away)
      stub.set(true)
      await w.call()
      stub.set(false)
      // rename は、更新の時刻を変えない
      fs.renameSync(away, b)
      await w.call()
      await w.flush()
      expect(w.changes().flat()).toContainEqual(["b.txt", 1])
    } finally {
      stub.restore()
    }
  }
)

test.skipIf(process.platform === "win32")(
  "コミットの差分を取れなくても、前の HEAD のコミットがあれば、基準を進めずに、次の呼び出しで通知する",
  async () => {
    // 時間切れなどの、一時的な失敗である。基準を進めると、その間の変更を、通知しないままになる
    const stub = gitStatusFailure("diff")
    try {
      const w = watching([`--register=${WATCH}`])
      const root = w.repo.root
      const b = path.join(root, "b.txt")
      fs.writeFileSync(b, "1")
      git(root, "add", "-A")
      git(root, "commit", "-m", "second")
      await w.call()
      fs.writeFileSync(b, "2")
      git(root, "commit", "-a", "-m", "third")
      stub.set(true)
      expect((await w.call()).changesKnown).toBe(false)
      stub.set(false)
      expect((await w.call()).changesKnown).toBe(true)
      await w.flush()
      expect(w.changes().flat()).toContainEqual(["b.txt", 2])
    } finally {
      stub.restore()
    }
  }
)

test.skipIf(process.platform === "win32")(
  "コミットの差分も、コミットがあるかの確かめも、取れなければ、基準を進めない",
  async () => {
    // 負荷で、git が、どれも打ち切られる場合である。「無い」と分かったときだけ、基準を進める
    const stub = gitStatusFailure("diff", "cat-file")
    try {
      const w = watching([`--register=${WATCH}`])
      const root = w.repo.root
      const b = path.join(root, "b.txt")
      fs.writeFileSync(b, "1")
      git(root, "add", "-A")
      git(root, "commit", "-m", "second")
      await w.call()
      fs.writeFileSync(b, "2")
      git(root, "commit", "-a", "-m", "third")
      stub.set(true)
      expect((await w.call()).changesKnown).toBe(false)
      stub.set(false)
      expect((await w.call()).changesKnown).toBe(true)
      await w.flush()
      expect(w.changes().flat()).toContainEqual(["b.txt", 2])
    } finally {
      stub.restore()
    }
  }
)

test.skipIf(process.platform === "win32")(
  "最初の呼び出しで、git が失敗していて、基準を後から取ったときは、在るファイルを、変更と作成の両方で通知する",
  async () => {
    // 起動から、基準を取るまでの間に、言語サーバーが、ファイルが消えたのを見ているかもしれない。
    // 基準に載るのは、git status が挙げるファイル(未追跡と、変更中)である
    const stub = gitStatusFailure()
    try {
      const w = watching([`--register=${WATCH}`])
      const b = path.join(w.repo.root, "b.txt")
      fs.writeFileSync(b, "1")
      stub.set(true)
      expect((await w.call()).changesKnown).toBe(false)
      stub.set(false)
      await w.call()
      await w.flush()
      // 基準に載っている、ほかの未追跡のファイル(設定ファイルなど)も、同じ通知に入る
      expect(w.changes()).toHaveLength(1)
      const sent = w.changes()[0]
      expect(sent.filter(([f]) => f === "b.txt")).toEqual([
        ["b.txt", 2],
        ["b.txt", 1]
      ])
      // 1度だけである
      await w.call()
      await w.flush()
      expect(w.changes()).toHaveLength(1)
    } finally {
      stub.restore()
    }
  }
)

test("前の HEAD のコミットが無くなっても、作業ツリーの変更は、その呼び出しで通知する", async () => {
  const w = watching([`--register=${WATCH}`])
  const root = w.repo.root
  const b = path.join(root, "b.txt")
  fs.writeFileSync(b, "1")
  git(root, "add", "-A")
  git(root, "commit", "-m", "second")
  await w.call()
  // 未追跡のファイルを作ってから、前の HEAD を、リポジトリから消す
  fs.writeFileSync(path.join(root, "u.txt"), "new")
  fs.writeFileSync(b, "2")
  git(root, "commit", "-a", "--amend", "-m", "amended")
  git(root, "reflog", "expire", "--expire=now", "--all")
  git(root, "gc", "--prune=now", "--quiet")
  // コミットの間の変更は、求められない。状態の印で分かる変更は、通知する
  expect((await w.call()).changesKnown).toBe(false)
  await w.flush()
  expect(w.changes().flat()).toContainEqual(["u.txt", 1])
})

test("前の HEAD のコミットが無くなっても、その後の変更を通知する", async () => {
  const w = watching([`--register=${WATCH}`])
  const root = w.repo.root
  const b = path.join(root, "b.txt")
  fs.writeFileSync(b, "1")
  git(root, "add", "-A")
  git(root, "commit", "-m", "second")
  await w.call()
  // 前の HEAD を、amend で外して、リポジトリから消す
  fs.writeFileSync(b, "2")
  git(root, "commit", "-a", "--amend", "-m", "amended")
  git(root, "reflog", "expire", "--expire=now", "--all")
  git(root, "gc", "--prune=now", "--quiet")
  // 差分を取れない呼び出し。基準を、今の状態に進める
  expect((await w.call()).changesKnown).toBe(false)
  await sleep(20)
  fs.writeFileSync(b, "3")
  expect((await w.call()).changesKnown).toBe(true)
  await w.flush()
  expect(w.changes().flat()).toContainEqual(["b.txt", 2])
})

test("言語サーバーの最初の呼び出しでは、対象の文書を通知しない", async () => {
  // 起動したばかりの言語サーバーは、古い内容を覚えていない
  const w = watching([`--register=${WATCH}`, "--init-delay=1"])
  const first = await w.call()
  // 登録が届いた後の呼び出しで、開いている文書を通知しない
  await w.call()
  await w.flush()
  expect(first.sync.opened).toBe(true)
  expect(w.changes()).toEqual([])
})

test("最初の呼び出しでも、その後の呼び出しでも、変わったファイルが無ければ通知しない", async () => {
  const w = watching([`--register=${WATCH}`])
  await w.call()
  await w.call()
  await w.flush()
  expect(w.changes()).toEqual([])
})

test("言語サーバーの起動の間に変わったファイルを通知する", async () => {
  const w = watching([`--register=${WATCH}`, "--init-delay=300"])
  const first = w.call()
  await w.booted()
  fs.writeFileSync(path.join(w.repo.root, "b.txt"), "new")
  await first
  await w.call()
  await w.flush()
  expect(w.changes().flat()).toEqual([["b.txt", 1]])
})

test("起動中の言語サーバーに後から合流した呼び出しが先に進んでも、起動の直前の状態を基準にする", async () => {
  const w = watching([`--register=${WATCH}`, "--init-delay=300"])
  const first = w.call()
  await w.booted()
  const second = w.call()
  await sleep(50)
  fs.writeFileSync(path.join(w.repo.root, "b.txt"), "new")
  await Promise.all([first, second])
  await w.call()
  await w.flush()
  expect(w.changes().flat()).toEqual([["b.txt", 1]])
})

test("登録していない言語サーバーには通知しない", async () => {
  const w = watching([])
  await w.call(false)
  fs.writeFileSync(path.join(w.repo.root, "b.txt"), "new")
  await w.call(false)
  await w.flush()
  expect(w.changes()).toEqual([])
})

test("登録していない間の変更は、登録された後の呼び出しでまとめて通知する", async () => {
  const w = watching([])
  await w.call(false)
  fs.writeFileSync(path.join(w.repo.root, "b.txt"), "new")
  const doc = await w.call(false)
  fs.writeFileSync(path.join(w.repo.root, "c.txt"), "new")
  doc.server.notify("$/test/register-watch", {})
  await w.call()
  await w.flush()
  expect(w.changes()).toEqual([
    [
      ["b.txt", 1],
      ["c.txt", 1]
    ]
  ])
  // 通知した後は、基準が進む
  await w.call()
  await w.flush()
  expect(w.changes()).toHaveLength(1)
})

test.skipIf(process.platform === "win32")(
  "git の失敗の間に消えたファイルは、その後の最初の通知で、削除だけを送る",
  async () => {
    const stub = gitStatusFailure()
    try {
      const w = watching([`--register=${WATCH}`])
      const b = path.join(w.repo.root, "b.txt")
      fs.writeFileSync(b, "1")
      await w.call()
      stub.set(true)
      fs.rmSync(b)
      await w.call()
      stub.set(false)
      await w.call()
      await w.flush()
      expect(w.changes()).toEqual([[["b.txt", 3]]])
    } finally {
      stub.restore()
    }
  }
)

test.skipIf(process.platform === "win32")(
  "git の失敗の間に作られたファイルも、その後の最初の通知で、変更と作成の両方を送る",
  async () => {
    // 失敗の間に、言語サーバーが、そのファイルを読んでいるかもしれない。tsc --lsp は、知っているファイルの作成の通知を無視する
    const stub = gitStatusFailure()
    try {
      const w = watching([`--register=${WATCH}`])
      await w.call()
      stub.set(true)
      fs.writeFileSync(path.join(w.repo.root, "b.txt"), "1")
      await w.call()
      stub.set(false)
      await w.call()
      await w.flush()
      expect(w.changes()).toEqual([
        [
          ["b.txt", 2],
          ["b.txt", 1]
        ]
      ])
    } finally {
      stub.restore()
    }
  }
)

test.skipIf(process.platform === "win32")(
  "登録していない間に git が失敗していたら、登録された後の最初の通知で、変更と作成の両方を送る",
  async () => {
    const stub = gitStatusFailure()
    try {
      const w = watching(["--diag=push"])
      const b = path.join(w.repo.root, "b.txt")
      fs.writeFileSync(b, "1")
      await w.call(false)
      stub.set(true)
      await w.call(false)
      stub.set(false)
      await sleep(20)
      fs.writeFileSync(b, "22")
      const doc = await w.call(false)
      doc.server.notify("$/test/register-watch", {})
      await w.call()
      await w.flush()
      expect(w.changes().flat()).toEqual([
        ["b.txt", 2],
        ["b.txt", 1]
      ])
    } finally {
      stub.restore()
    }
  }
)

test("通知は、対象の文書の同期の前に送る", async () => {
  const w = watching([`--register=${WATCH}`])
  await w.call()
  fs.writeFileSync(w.file, "changed")
  fs.writeFileSync(path.join(w.repo.root, "b.txt"), "new")
  await w.call()
  await w.flush()
  const methods = fs
    .readFileSync(w.logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { in?: { method: string } }).in?.method)
  expect(methods.indexOf(WATCH)).toBeGreaterThan(-1)
  expect(methods.indexOf("textDocument/didChange")).toBeGreaterThan(
    methods.indexOf(WATCH)
  )
})

test("通知の uri は file: の URI で、日本語のファイル名を含められる", async () => {
  const w = watching([`--register=${WATCH}`])
  await w.call()
  fs.writeFileSync(path.join(w.repo.root, "日本語.txt"), "new")
  await w.call()
  await w.flush()
  expect(w.changes()).toEqual([[["日本語.txt", 1]]])
})

test("lines は、CR だけの改行でも分ける", async () => {
  const repo = mkRepo()
  const file = path.join(repo.root, "a.txt")
  fs.writeFileSync(file, "a\rb\r\nc\nd")
  const c = context(roots(async () => [repo.root]))
  expect(await c.withDocument(file, async (d) => d.lines)).toEqual([
    "a",
    "b",
    "c",
    "d"
  ])
})

test("変わったファイルを通知した呼び出しでは、sync.sentAny が true になる", async () => {
  const w = watching([`--register=${WATCH}`])
  await w.call()
  expect((await w.call()).sync.sentAny).toBe(false)
  fs.writeFileSync(path.join(w.repo.root, "b.txt"), "new")
  expect((await w.call()).sync.sentAny).toBe(true)
})

test("信頼しないワークスペースでは、git の状態を取らない", async () => {
  // git status は、リポジトリの設定 core.fsmonitor のコマンドを実行する
  const session = mkRepo(JSON.stringify({ lspServers: {} }))
  const other = path.join(session.root, "vendor", "other")
  fs.mkdirSync(other, { recursive: true })
  git(other, "init", "-b", "main")
  const marker = path.join(mkdir(), "ran")
  const hook = path.join(mkdir(), "hook.sh")
  fs.writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 })
  git(other, "config", "core.fsmonitor", hook)
  const logPath = path.join(mkdir(), "user.jsonl")
  const c = context(
    roots(async () => [session.root]),
    {
      CLAUDE_CONFIG_DIR: mkUserDir(
        fakeConfig(logPath, { args: [`--register=${WATCH}`] })
      )
    },
    // 言語サーバーへ直接送る要求を、リクエストの上限(300ミリ秒)で打ち切らない
    { ...T, requestMs: 10_000 }
  )
  const file = path.join(other, "a.txt")
  fs.writeFileSync(file, "x")
  const call = () =>
    c.withDocument(file, async (doc) => {
      const deadline = performance.now() + 2000
      while (!doc.server.hasRegistration(WATCH) && performance.now() < deadline)
        await sleep(10)
      return doc
    })
  await call()
  fs.writeFileSync(path.join(other, "b.txt"), "new")
  const doc = await call()
  await doc.server.request("test/echo", null)
  expect(fs.existsSync(marker)).toBe(false)
  // 変わったファイルは伝えない。伝えていないことを、呼び出し元が知れる
  expect(receivedBy(logPath, WATCH)).toEqual([])
  expect(doc.changesTracked).toBe(false)
})

test("セッションのリポジトリでは、changesTracked が true になる", async () => {
  const w = watching([`--register=${WATCH}`])
  expect((await w.call()).changesTracked).toBe(true)
})

test("順番を待つ間に言語サーバーが終了した呼び出しのエラーからも、文書の情報を引ける", async () => {
  const repo = mkRepo()
  const c = context(roots(async () => [repo.root]))
  const file = mkFile(repo)
  const entered = signal()
  const first = c
    .withDocument(file, async (doc) => {
      entered.fire()
      // 次の呼び出しが、行列に入るのを待つ。入ったことは、外から見られないので、時間で待つ。
      // 入る前に終了させると、次の呼び出しは、起動し直した言語サーバーで成功して、テストが落ちる。秒の単位で待つ
      await sleep(2000)
      process.kill(doc.server.pid, "SIGKILL")
      await sleep(300)
    })
    .catch((e) => e)
  await entered.promise
  const err = await c.withDocument(file, async () => 1).catch((e) => e)
  await first
  expect(err).toBeInstanceOf(Error)
  expect(c.documentInfoOf(err)?.definition.name).toBe("fake")
  expect(c.documentInfoOf(err)?.file).toBe(file)
})

test("読んでよいディレクトリに、ホームディレクトリとルートとその祖先を加えない", () => {
  const home = os.homedir()
  const root = path.parse(home).root
  const project = path.join(home, "src", "app")
  expect(
    readableDirsOf(project, [home, root, path.dirname(home), project])
  ).toEqual([project, project])
})
