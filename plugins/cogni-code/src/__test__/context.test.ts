import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, expect, test } from "vitest"
import { UnsupportedExtensionError } from "../config.js"
import { Context, type RootsSource } from "../context.js"
import { DEFAULT_TIMINGS, type Timings } from "../timings.js"
import { WorkspaceError } from "../workspace.js"

const FAKE = fileURLToPath(
  new URL("../testing/fake-language-server.mjs", import.meta.url)
)
const T: Timings = {
  ...DEFAULT_TIMINGS,
  startupMs: 2000,
  requestMs: 300,
  stopStepMs: 100,
  retryDelayMs: 10,
  gitMs: 5000,
  rootsMs: 100
}

const contexts: Context[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.stop()))
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true })
})

function mkdir(): string {
  const dir = fs.realpathSync(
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
  timings: Timings = T
): Context {
  // 開発者の ~/.claude/cogni-code.json に左右されないよう、設定のディレクトリを一時ディレクトリに向ける
  const c = new Context(source, { CLAUDE_CONFIG_DIR: mkdir(), ...env }, timings)
  contexts.push(c)
  return c
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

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

test("lines は LF で分け、行末の CR を含まない", async () => {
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
  const first = c.withDocument(a, async (d) => {
    await sleep(150)
    await d.server.request("test/echo", "first done")
  })
  await sleep(50)
  const second = c.withDocument(b, async (d) => {
    await d.server.request("test/echo", "second done")
  })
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
  const first = c.withDocument(a, async () => {
    await sleep(200)
  })
  await sleep(50)
  const second = c.withDocument(b, async (d) => d.text)
  await sleep(50)
  fs.writeFileSync(b, "v2")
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
  const first = c.withDocument(a, async () => {
    await sleep(300)
  })
  await sleep(50)
  const texts: string[] = []
  const viaFifo = c
    .withDocument(fifo, async (d) => texts.push(d.text))
    .catch((e: unknown) => e)
  const viaLink = c
    .withDocument(link, async (d) => texts.push(d.text))
    .catch((e: unknown) => e)
  await sleep(100)
  // 許可の確認が済んだ後、順番が来る前に差し替える
  fs.rmSync(fifo)
  execFileSync("mkfifo", [fifo])
  fs.rmSync(link)
  fs.symlinkSync(outside, link)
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
  const first = c.withDocument(a, async () => {
    await sleep(300)
  })
  await sleep(50)
  const texts: string[] = []
  const second = c
    .withDocument(target, async (d) => texts.push(d.text))
    .catch((e: unknown) => e)
  await sleep(100)
  fs.rmSync(dir, { recursive: true })
  fs.symlinkSync(outsideDir, dir)
  await first
  expect(await second).toBeInstanceOf(WorkspaceError)
  expect(texts).toEqual([])
})

test("roots の取得中に変更の通知が来たら、古い結果を保持しない", async () => {
  let current = ["/old"]
  const source = roots(async () => {
    const snapshot = current
    await sleep(100)
    return snapshot
  })
  const c = context(source, {}, { ...T, rootsMs: 1000 })
  const first = c.allowedDirs()
  await sleep(20)
  current = ["/new"]
  source.fire()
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
  const began = Date.now()
  expect(await c.allowedDirs()).toEqual(["/project"])
  expect(Date.now() - began).toBeLessThan(1000)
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
