import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, expect, test } from "vitest"
import type { ServerDefinition } from "../config.js"
import { type LanguageServer, ServerExitedError } from "../language-server.js"
import { AllCandidatesFailedError, Pool, PoolStoppedError } from "../pool.js"
import { DEFAULT_TIMINGS, type Timings } from "../timings.js"

const FAKE = fileURLToPath(
  new URL("../testing/fake-language-server.mjs", import.meta.url)
)
const T: Timings = {
  ...DEFAULT_TIMINGS,
  startupMs: 2000,
  requestMs: 300,
  stopStepMs: 100,
  retryDelayMs: 10
}
const IDLE: Timings = { ...T, idleMs: 100, idleCheckMs: 20 }

const pools: Pool[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.stopAll()))
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true })
})

function mkdir(): string {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-pool-"))
  )
  dirs.push(dir)
  return dir
}

/** preferLocalBin を省いたら true で呼ぶ、テスト用の Pool */
class TestPool extends Pool {
  override run<R>(
    root: string,
    candidates: ServerDefinition[],
    fn: (server: LanguageServer) => Promise<R>,
    preferLocalBin = true
  ): Promise<R> {
    return super.run(root, candidates, fn, preferLocalBin)
  }
}

function pool(timings: Timings = T): TestPool {
  const p = new TestPool(timings)
  pools.push(p)
  return p
}

function def(
  name: string,
  args: string[] = [],
  overrides: Partial<ServerDefinition> = {}
): ServerDefinition {
  return {
    name,
    command: process.execPath,
    args: [FAKE, ...args],
    extensionToLanguage: { ".txt": "plaintext" },
    source: "user",
    ...overrides
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const pidOf = (p: TestPool, root: string, candidates: ServerDefinition[]) =>
  p.run(root, candidates, async (server) => server.pid)
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test("同じ root と候補への同時の run は、プロセスを1つだけ起動する", async () => {
  const p = pool()
  const root = mkdir()
  const candidates = [def("a")]
  const pids = await Promise.all([
    pidOf(p, root, candidates),
    pidOf(p, root, candidates),
    pidOf(p, root, candidates)
  ])
  expect(new Set(pids).size).toBe(1)
})

test("同じプロセスへの run は1件ずつ実行する", async () => {
  const p = pool()
  const root = mkdir()
  const candidates = [def("a")]
  const events: string[] = []
  const first = p.run(root, candidates, async () => {
    events.push("1 start")
    await sleep(80)
    events.push("1 end")
  })
  const second = p.run(root, candidates, async () => {
    events.push("2 start")
  })
  await Promise.all([first, second])
  expect(events).toEqual(["1 start", "1 end", "2 start"])
})

test("root が違えば別のプロセスになり、並列に実行する", async () => {
  const p = pool()
  const candidates = [def("a")]
  const events: string[] = []
  let pidA = 0
  let pidB = 0
  const first = p.run(mkdir(), candidates, async (server) => {
    pidA = server.pid
    events.push("A start")
    await sleep(150)
    events.push("A end")
  })
  await sleep(50)
  const second = p.run(mkdir(), candidates, async (server) => {
    pidB = server.pid
    events.push("B start")
  })
  await Promise.all([first, second])
  expect(pidA).not.toBe(pidB)
  expect(events).toEqual(["A start", "B start", "A end"])
})

test("同じ root でも、サーバーが違えば起動を待たせない", async () => {
  const p = pool()
  const root = mkdir()
  // A の起動は上限の2秒まで終わらない
  const slow = p
    .run(root, [def("a", ["--fail=hang"])], async () => "a")
    .catch((e: unknown) => e)
  await sleep(50)
  const began = Date.now()
  expect(await p.run(root, [def("b")], async () => "b")).toBe("b")
  expect(Date.now() - began).toBeLessThan(1000)
  expect(await slow).toBeInstanceOf(AllCandidatesFailedError)
})

test("先頭の候補が起動に失敗したら、次の候補を使う", async () => {
  const p = pool()
  const name = await p.run(
    mkdir(),
    [def("bad", ["--fail=exit"]), def("good")],
    async (server) => server.name
  )
  expect(name).toBe("good")
})

test("稼働中の候補があれば、先頭でなくてもそれを使い、先頭を試し直さない", async () => {
  const p = pool()
  const root = mkdir()
  const marker = path.join(mkdir(), "started.log")
  // 先頭の候補は、起動されるたびに記録を残して失敗する
  const candidates = [
    def("bad", [`--log=${marker}`, "--fail=exit"]),
    def("good")
  ]
  const first = await pidOf(p, root, candidates)
  const startsAfterFirst = fs
    .readFileSync(marker, "utf8")
    .split("\n")
    .filter(Boolean).length
  const second = await pidOf(p, root, candidates)
  expect(second).toBe(first)
  expect(
    fs.readFileSync(marker, "utf8").split("\n").filter(Boolean).length
  ).toBe(startsAfterFirst)
})

test("候補がすべて失敗したら AllCandidatesFailedError で、failures が候補の順に並ぶ", async () => {
  const p = pool()
  const err = await p
    .run(
      mkdir(),
      [def("x", ["--fail=exit"]), def("y", ["--fail=init-error"])],
      async () => 1
    )
    .catch((e: unknown) => e)
  expect(err).toBeInstanceOf(AllCandidatesFailedError)
  const failures = (err as AllCandidatesFailedError).failures
  expect(failures.map((f) => [f.serverName, f.failure])).toEqual([
    ["x", "exited"],
    ["y", "initialize-error"]
  ])
  expect((err as Error).message).toContain("x")
  expect((err as Error).message).toContain("boom")
})

test("fn の実行中にサーバーが終了したら、その run は ServerExitedError で失敗する", async () => {
  const p = pool()
  const err = await p
    .run(mkdir(), [def("a")], async (server) => {
      server.notify("$/test/exit", null)
      return server.request("test/echo", 1)
    })
    .catch((e: unknown) => e)
  expect(err).toBeInstanceOf(ServerExitedError)
})

test("fn がリクエストを待っていなくても、プロセスが終了したら ServerExitedError で失敗する", async () => {
  const p = pool()
  const began = Date.now()
  const err = await p
    .run(mkdir(), [def("a")], async (server) => {
      server.notify("$/test/exit", null)
      // 通知を待つ処理を模す。リクエストは送らない
      await sleep(2000)
      return "done"
    })
    .catch((e: unknown) => e)
  expect(err).toBeInstanceOf(ServerExitedError)
  expect(Date.now() - began).toBeLessThan(1500)
})

test("候補の切り替え中に stopAll を呼ぶと、すぐに終わり、次の候補を起動しない", async () => {
  const p = pool()
  const marker = path.join(mkdir(), "second.log")
  const hanging = path.join(mkdir(), "first.log")
  const result = p
    .run(
      mkdir(),
      [
        def("slow", [`--log=${hanging}`, "--fail=hang"]),
        def("next", [`--log=${marker}`])
      ],
      async (server) => server.name
    )
    .catch((e: unknown) => e)
  await sleep(150)
  const firstPid = (
    JSON.parse(fs.readFileSync(hanging, "utf8").split("\n")[0] as string) as {
      boot: { pid: number }
    }
  ).boot.pid
  const began = Date.now()
  await p.stopAll()
  // 起動の上限(2秒)を待たずに終わる
  expect(Date.now() - began).toBeLessThan(1000)
  expect(await result).toBeInstanceOf(PoolStoppedError)
  await sleep(300)
  expect(fs.existsSync(marker)).toBe(false)
  expect(isAlive(firstPid)).toBe(false)
})

test("最後の候補の起動中に stopAll を呼ぶと、候補の全滅ではなく PoolStoppedError で失敗する", async () => {
  const p = pool()
  const result = p
    .run(mkdir(), [def("only", ["--fail=hang"])], async () => 1, true)
    .catch((e: unknown) => e)
  await sleep(150)
  await p.stopAll()
  expect(await result).toBeInstanceOf(PoolStoppedError)
})

test("待機中の run も ServerExitedError ですぐに失敗する", async () => {
  const p = pool()
  const root = mkdir()
  const candidates = [def("a")]
  const first = p
    .run(root, candidates, async (server) => {
      server.notify("$/test/exit", null)
      await server.exited
    })
    .catch((e: unknown) => e)
  let called = false
  const began = Date.now()
  const second = await p
    .run(root, candidates, async () => {
      called = true
    })
    .catch((e: unknown) => e)
  await first
  expect(second).toBeInstanceOf(ServerExitedError)
  expect(called).toBe(false)
  // リクエストの上限(300ms)を待たずに失敗する
  expect(Date.now() - began).toBeLessThan(250)
})

test("サーバーが終了した後の run は、起動し直す", async () => {
  const p = pool()
  const root = mkdir()
  const candidates = [def("a")]
  let server: LanguageServer | undefined
  const first = await p.run(root, candidates, async (s) => {
    server = s
    return s.pid
  })
  server?.notify("$/test/exit", null)
  await server?.exited
  const second = await pidOf(p, root, candidates)
  expect(second).not.toBe(first)
})

test("アイドルのプロセスを停止し、次の run で先頭の候補から試し直す", async () => {
  const p = pool(IDLE)
  const root = mkdir()
  const marker = path.join(mkdir(), "started.log")
  const candidates = [
    def("bad", [`--log=${marker}`, "--fail=exit"]),
    def("good")
  ]
  const starts = () =>
    fs.readFileSync(marker, "utf8").split("\n").filter(Boolean).length
  const first = await pidOf(p, root, candidates)
  const before = starts()
  await sleep(400)
  expect(isAlive(first)).toBe(false)
  const second = await pidOf(p, root, candidates)
  expect(second).not.toBe(first)
  expect(starts()).toBeGreaterThan(before)
})

test("fn の実行中と、run が待っている間は、アイドルでも停止しない", async () => {
  const p = pool(IDLE)
  const root = mkdir()
  const candidates = [def("a")]
  const pids: number[] = []
  const first = p.run(root, candidates, async (server) => {
    pids.push(server.pid)
    await sleep(300)
    return server.request<number>("test/echo", 1)
  })
  const second = p.run(root, candidates, async (server) => {
    pids.push(server.pid)
    return server.request<number>("test/echo", 2)
  })
  expect(await first).toBe(1)
  expect(await second).toBe(2)
  expect(pids[0]).toBe(pids[1])
})

test("stopAll で全プロセスが終了し、アイドルを調べるタイマーも止まる", async () => {
  const p = pool(IDLE)
  const a = await pidOf(p, mkdir(), [def("a")])
  const b = await pidOf(p, mkdir(), [def("a")])
  await p.stopAll()
  expect(isAlive(a)).toBe(false)
  expect(isAlive(b)).toBe(false)
  expect(p.hasIdleTimer).toBe(false)
})
