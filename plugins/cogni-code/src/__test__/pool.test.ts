import { afterEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ApprovalOutcome } from "../approval.js"
import type { ServerDefinition } from "../config.js"
import { type LanguageServer, ServerExitedError } from "../language-server.js"
import {
  AllCandidatesFailedError,
  Pool,
  PoolStoppedError,
  type RunOptions,
  type SkippedCandidate,
  skippedNote
} from "../pool.js"
import { DEFAULT_TIMINGS, type Timings } from "../timings.js"
import { RM } from "./helpers/rm.js"
import { hasBooted, signal, sleep, until } from "./helpers/wait.js"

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
  retryDelayMs: 10
}
const IDLE: Timings = { ...T, idleMs: 100, idleCheckMs: 20 }

const pools: Pool[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.stopAll()))
  for (const dir of dirs.splice(0)) fs.rmSync(dir, RM)
})

function mkdir(): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-pool-"))
  )
  dirs.push(dir)
  return dir
}

/** options を省いたら、preferLocalBin を true、approve を常に承認にして呼ぶ、テスト用の Pool */
class TestPool extends Pool {
  override run<R>(
    root: string,
    candidates: ServerDefinition[],
    fn: (server: LanguageServer, skipped: SkippedCandidate[]) => Promise<R>,
    options: Partial<RunOptions> = {}
  ): Promise<R> {
    return super.run(root, candidates, fn, {
      preferLocalBin: true,
      approve: async () => "approved",
      ...options
    })
  }
}

/** 定義ごとに答えを決め、呼ばれた定義の名前を記録する、偽の承認 */
function approver(
  answer: (d: ServerDefinition) => ApprovalOutcome | Promise<ApprovalOutcome>
) {
  const calls: string[] = []
  const approve = async (d: ServerDefinition): Promise<ApprovalOutcome> => {
    calls.push(d.name)
    return answer(d)
  }
  return { approve, calls }
}

/** 名前が names に入っている定義だけを outcome で断る */
const refuse = (outcome: "declined" | "cancelled", ...names: string[]) =>
  approver((d) => (names.includes(d.name) ? outcome : "approved"))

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
  // A は、B が始まるまで終わらない。並列に実行しないと、B が始まらず、A が上限で終わる
  const started = signal()
  const first = p.run(mkdir(), candidates, async (server) => {
    pidA = server.pid
    events.push("A start")
    await Promise.race([started.promise, sleep(10_000)])
    events.push("A end")
  })
  const second = p.run(mkdir(), candidates, async (server) => {
    pidB = server.pid
    events.push("B start")
    started.fire()
  })
  await Promise.all([first, second])
  expect(pidA).not.toBe(pidB)
  // B は、A の終わりを待たずに始まる。A と B のどちらが先に始まるかは、プロセスの起動の速さで変わる
  expect([...events].sort()).toEqual(["A end", "A start", "B start"])
  expect(events.indexOf("B start")).toBeLessThan(events.indexOf("A end"))
})

test("同じ root でも、サーバーが違えば起動を待たせない", async () => {
  // B の起動が、A の起動の失敗より先に終わることを見る。A の起動の上限を、B の起動より、秒の単位で長くする
  const p = pool({ ...T, startupMs: 6000 })
  const root = mkdir()
  // A の起動は上限の6秒まで終わらない
  const log = path.join(mkdir(), "a.jsonl")
  const slow = p
    .run(root, [def("a", [`--log=${log}`, "--fail=hang"])], async () => "a")
    .catch((e: unknown) => e)
  await until(() => hasBooted(log), "A の起動")
  // B は、A の起動の失敗より先に終わる
  const order: string[] = []
  const quick = p
    .run(root, [def("b")], async () => "b")
    .then((value) => {
      order.push("b")
      return value
    })
  const failed = slow.then((value) => {
    order.push("a")
    return value
  })
  expect(await quick).toBe("b")
  expect(await failed).toBeInstanceOf(AllCandidatesFailedError)
  expect(order).toEqual(["b", "a"])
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

test("信頼しないワークスペースで、相対パスの候補は起動せず、次の候補を使う。信頼の値を、起動まで渡す", async () => {
  const relative = { ...def("relative"), command: "bin/ra" }
  const untrusted = pool()
  expect(
    await untrusted.run(
      mkdir(),
      [relative, def("good")],
      async (server) => server.name,
      { preferLocalBin: false }
    )
  ).toBe("good")
  // 候補が残らなければ、起動しなかった理由が、エラーに入る
  const err = await untrusted
    .run(mkdir(), [relative], async () => "x", { preferLocalBin: false })
    .catch((e: unknown) => e)
  expect(err).toBeInstanceOf(AllCandidatesFailedError)
  const failed = (err as AllCandidatesFailedError).failures[0]
  expect(failed?.failure).toBe("untrusted-path")
  expect((err as AllCandidatesFailedError).message).toContain(
    "セッションのリポジトリ"
  )
  // 信頼するワークスペースでは、起動を試みる。ファイルが無いので、見つからない
  const trusted = await pool()
    .run(mkdir(), [relative], async () => "x")
    .catch((e: unknown) => e)
  expect((trusted as AllCandidatesFailedError).failures[0]?.failure).toBe(
    "not-found"
  )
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
  let finished = false
  const err = await p
    .run(mkdir(), [def("a")], async (server) => {
      server.notify("$/test/exit", null)
      // 通知を待つ処理を模す。リクエストは送らない
      await sleep(5000)
      finished = true
      return "done"
    })
    .catch((e: unknown) => e)
  expect(err).toBeInstanceOf(ServerExitedError)
  // fn が終わるのを待たずに、失敗する
  expect(finished).toBe(false)
})

test("候補の切り替え中に stopAll を呼ぶと、すぐに終わり、次の候補を起動しない", async () => {
  // 起動の上限を長くして、上限を待たずに終わることを、半分の時間で見分ける
  const p = pool({ ...T, startupMs: 20_000 })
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
  await until(() => hasBooted(hanging), "先頭の候補の起動")
  const firstPid = (
    JSON.parse(fs.readFileSync(hanging, "utf8").split("\n")[0] as string) as {
      boot: { pid: number }
    }
  ).boot.pid
  const began = performance.now()
  await p.stopAll()
  // 起動の上限(20秒)を待たずに終わる
  expect(performance.now() - began).toBeLessThan(10_000)
  expect(await result).toBeInstanceOf(PoolStoppedError)
  await until(() => !isAlive(firstPid), "先頭の候補の終了")
  // 止めた後は、次の候補を起動しない。起動しないことは、待っても確かめきれないので、短く待つだけにする
  await sleep(100)
  expect(fs.existsSync(marker)).toBe(false)
})

test("最後の候補の起動中に stopAll を呼ぶと、候補の全滅ではなく PoolStoppedError で失敗する", async () => {
  const p = pool()
  const log = path.join(mkdir(), "only.jsonl")
  const result = p
    .run(mkdir(), [def("only", [`--log=${log}`, "--fail=hang"])], async () => 1)
    .catch((e: unknown) => e)
  await until(() => hasBooted(log), "候補の起動")
  await p.stopAll()
  expect(await result).toBeInstanceOf(PoolStoppedError)
})

test("待機中の run も ServerExitedError ですぐに失敗する", async () => {
  // リクエストの上限を長くして、上限を待たずに失敗することを、半分の時間で見分ける
  const p = pool({ ...T, requestMs: 10_000 })
  const root = mkdir()
  const candidates = [def("a")]
  const first = p
    .run(root, candidates, async (server) => {
      server.notify("$/test/exit", null)
      await server.exited
    })
    .catch((e: unknown) => e)
  let called = false
  const began = performance.now()
  const second = await p
    .run(root, candidates, async () => {
      called = true
    })
    .catch((e: unknown) => e)
  await first
  expect(second).toBeInstanceOf(ServerExitedError)
  expect(called).toBe(false)
  // リクエストの上限(10秒)を待たずに失敗する
  expect(performance.now() - began).toBeLessThan(5000)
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
  // アイドルの時間を1秒にして、10秒までに止まることを見る。負荷で数秒遅れても、外れない。
  // アイドルの判定が十数倍に延びた製品は、10秒では止まらない
  const p = pool({ ...IDLE, idleMs: 1000 })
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
  await until(() => !isAlive(first), "アイドルでの停止", 10_000)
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

test("approve が approved を返した候補を起動する", async () => {
  const p = pool()
  const { approve, calls } = approver(() => "approved")
  const name = await p.run(mkdir(), [def("a")], async (s) => s.name, {
    approve
  })
  expect(name).toBe("a")
  expect(calls).toEqual(["a"])
})

test("approve が declined を返した候補を飛ばし、次の候補を使う。fn に飛ばした候補が渡る", async () => {
  const p = pool()
  const root = mkdir()
  const log = path.join(mkdir(), "a.jsonl")
  const a = def("a", [`--log=${log}`])
  const { approve } = refuse("declined", "a")
  const result = await p.run(
    root,
    [a, def("b")],
    async (server, skipped) => ({ name: server.name, skipped }),
    { approve }
  )
  expect(result.name).toBe("b")
  expect(result.skipped).toEqual([{ definition: a, outcome: "declined" }])
  expect(fs.existsSync(log)).toBe(false)
})

test("approve が cancelled を返した候補も飛ばし、outcome が cancelled で渡る", async () => {
  const p = pool()
  const a = def("a")
  const { approve } = refuse("cancelled", "a")
  const skipped = await p.run(
    mkdir(),
    [a, def("b")],
    async (_server, skipped) => skipped,
    { approve }
  )
  expect(skipped).toEqual([{ definition: a, outcome: "cancelled" }])
})

test("飛ばした候補が無ければ、fn に空の配列が渡る", async () => {
  const skipped = await pool().run(
    mkdir(),
    [def("a")],
    async (_server, skipped) => skipped
  )
  expect(skipped).toEqual([])
})

test("前の候補が起動できたら、後ろの候補の approve を呼ばない", async () => {
  const p = pool()
  const { approve, calls } = approver(() => "approved")
  await p.run(mkdir(), [def("a"), def("b")], async () => 1, { approve })
  expect(calls).toEqual(["a"])
})

test("予備の候補が稼働中なら、承認の要らない優先の高い候補は確かめない", async () => {
  const p = pool()
  const root = mkdir()
  const candidates = [def("a"), def("b")]
  const first = refuse("cancelled", "a")
  const pid = await p.run(root, candidates, async (s) => s.pid, first)
  const second = approver(() => "approved")
  const again = await p.run(
    root,
    candidates,
    async (server, skipped) => ({ pid: server.pid, skipped }),
    second
  )
  expect(again.pid).toBe(pid)
  expect(again.skipped).toEqual([])
  expect(second.calls).toEqual([])
})

test("同じ名前で内容の違う定義は、別のプロセスになる", async () => {
  const p = pool()
  const root = mkdir()
  const logs = mkdir()
  const one = def("a", [`--log=${path.join(logs, "1.jsonl")}`])
  const two = def("a", [`--log=${path.join(logs, "2.jsonl")}`])
  const pid1 = await pidOf(p, root, [one])
  const pid2 = await pidOf(p, root, [two])
  expect(pid1).not.toBe(pid2)
  expect(isAlive(pid1)).toBe(true)
})

test("内容が同じなら、出どころが違っても同じプロセスを使う", async () => {
  const p = pool()
  const root = mkdir()
  const pid1 = await pidOf(p, root, [def("a")])
  const { approve, calls } = approver(() => "declined")
  const pid2 = await p.run(
    root,
    [def("a", [], { source: "project", sourcePath: "/x" })],
    async (s) => s.pid,
    { approve }
  )
  expect(pid2).toBe(pid1)
  expect(calls).toEqual([])
})

test("同じ名前の先頭の定義が declined なら、同じ名前の次の定義を使う", async () => {
  const p = pool()
  const logs = mkdir()
  const projectLog = path.join(logs, "project.jsonl")
  const project = def("a", [`--log=${projectLog}`], { source: "project" })
  const user = def("a", [`--log=${path.join(logs, "user.jsonl")}`])
  const { approve } = approver((d) =>
    d.source === "project" ? "declined" : "approved"
  )
  const result = await p.run(
    mkdir(),
    [project, user],
    async (server, skipped) => ({ definition: server.definition, skipped }),
    { approve }
  )
  expect(result.definition).toBe(user)
  expect(result.skipped).toEqual([{ definition: project, outcome: "declined" }])
  expect(fs.existsSync(projectLog)).toBe(false)
})

test("候補がすべて飛ばされたら AllCandidatesFailedError で、skipped に全件、failures は空", async () => {
  const p = pool()
  const a = def("a")
  const b = def("b")
  const { approve } = approver((d) =>
    d.name === "a" ? "declined" : "cancelled"
  )
  const err = await p
    .run(mkdir(), [a, b], async () => 1, { approve })
    .catch((e) => e)
  expect(err).toBeInstanceOf(AllCandidatesFailedError)
  expect(err.failures).toEqual([])
  expect(err.skipped).toEqual([
    { definition: a, outcome: "declined" },
    { definition: b, outcome: "cancelled" }
  ])
})

test("起動の失敗と飛ばしが混ざったら、failures と skipped の両方に入る", async () => {
  const p = pool()
  const a = def("a")
  const { approve } = refuse("declined", "a")
  const err = await p
    .run(mkdir(), [a, def("bad", ["--fail=exit"])], async () => 1, { approve })
    .catch((e) => e)
  expect(err).toBeInstanceOf(AllCandidatesFailedError)
  expect(err.failures.map((f: { serverName: string }) => f.serverName)).toEqual(
    ["bad"]
  )
  expect(err.skipped).toEqual([{ definition: a, outcome: "declined" }])
  expect(err.message).toContain("bad")
})

test("AllCandidatesFailedError の文面に、飛ばしたサーバー名・設定ファイルのパス・コマンドがある", () => {
  const a = def("server-a", [], {
    command: "cmd-a",
    source: "project",
    sourcePath: "/repo/.claude/cogni-code.json"
  })
  const err = new AllCandidatesFailedError(
    [],
    [{ definition: a, outcome: "declined" }]
  )
  expect(err.message).toContain("server-a")
  expect(err.message).toContain("cmd-a")
  expect(err.message).toContain("/repo/.claude/cogni-code.json")
})

test("skippedNote は、リポジトリが決めた値を JSON の形で1行にする", () => {
  const a = def("a\n- 偽の行", [], {
    command: "cmd\nx",
    source: "project",
    sourcePath: "/repo\n/x.json"
  })
  const note = skippedNote({ definition: a, outcome: "declined" })
  expect(note.split("\n")).toHaveLength(1)
  expect(note).toContain("MCP サーバーを再起動すると、もう一度尋ねる")
})

test("skippedNote は、答えが無かった候補に、残ったダイアログでは承認できないことと、尋ね直す方法を書く", () => {
  const a = def("a", [], { source: "project", sourcePath: "/repo/x.json" })
  const note = skippedNote({ definition: a, outcome: "timed-out" })
  expect(note.split("\n")).toHaveLength(1)
  expect(note).toContain(
    "このセッションの承認のダイアログに、上限まで答えが無かった"
  )
  expect(note).toContain("どの定義も尋ねない")
  expect(note).toContain("そこで承認しても届かない")
  expect(note).toContain("MCP サーバーを再起動すると、もう一度尋ねる")
})

test("起動の失敗も飛ばしも無い文面は、句点で終わる1行になる", () => {
  expect(new AllCandidatesFailedError([], []).message).toBe(
    "言語サーバーを使えなかった。候補ごとの理由は次のとおり。"
  )
})

test("文面の案内は、cancelled と declined で違う", () => {
  const message = (outcome: "declined" | "cancelled") =>
    new AllCandidatesFailedError([], [{ definition: def("a"), outcome }])
      .message
  expect(message("cancelled")).toContain(
    "対話のできるセッションで、メインエージェントが呼ぶとダイアログが出る"
  )
  expect(message("cancelled")).not.toContain("再起動")
  expect(message("declined")).toContain(
    "MCP サーバーを再起動すると、もう一度尋ねる"
  )
  expect(message("declined")).not.toContain("メインエージェント")
})

test("unreadableConfigs を渡すと、文面に設定ファイルのパスと理由が載る", () => {
  const unreadable = [{ path: "/repo/.claude/cogni-code.json", reason: "壊れ" }]
  const err = new AllCandidatesFailedError([], [], unreadable)
  expect(err.unreadableConfigs).toEqual(unreadable)
  expect(err.message).toContain('"/repo/.claude/cogni-code.json": "壊れ"')
  expect(new AllCandidatesFailedError([], []).unreadableConfigs).toEqual([])
})

test("同じ候補への同時の run は、起動を1回だけ行う", async () => {
  const p = pool()
  const root = mkdir()
  const candidates = [def("a", [], { source: "project" })]
  const { approve, calls } = approver(async () => {
    await sleep(30)
    return "approved" as const
  })
  const pids = await Promise.all(
    [1, 2, 3].map(() =>
      p.run(root, candidates, async (s) => s.pid, { approve })
    )
  )
  expect(new Set(pids).size).toBe(1)
  expect(calls).toHaveLength(3)
})

test("approve を待つ間に stopAll が呼ばれたら、候補を起動せずに PoolStoppedError で失敗する", async () => {
  const p = pool()
  const log = path.join(mkdir(), "a.jsonl")
  let release: (o: ApprovalOutcome) => void = () => {}
  const { approve, calls } = approver(
    () =>
      new Promise<ApprovalOutcome>((r) => {
        release = r
      })
  )
  const running = p
    .run(mkdir(), [def("a", [`--log=${log}`])], async () => 1, { approve })
    .catch((e) => e)
  await until(() => calls.length > 0, "承認の問い合わせ")
  await p.stopAll()
  release("approved")
  expect(await running).toBeInstanceOf(PoolStoppedError)
  await sleep(100)
  expect(fs.existsSync(log)).toBe(false)
})

/** 承認が要る定義には answers を順に返し、尽きたら最後の答えを返す。ほかの定義は承認する */
function sequence(...answers: ApprovalOutcome[]) {
  let i = 0
  return approver((d) =>
    d.source === "user"
      ? "approved"
      : answers[Math.min(i++, answers.length - 1)]
  )
}

test("予備の候補が稼働中でも、承認の答えが出ていない優先の高い定義は、次の呼び出しで尋ね直す", async () => {
  const p = pool()
  const root = mkdir()
  const project = def("a", [`--log=${path.join(mkdir(), "a.jsonl")}`], {
    source: "project"
  })
  const candidates = [project, def("b")]
  const { approve, calls } = sequence("cancelled", "approved")
  const first = await p.run(
    root,
    candidates,
    async (server, skipped) => ({ name: server.name, skipped }),
    { approve }
  )
  expect(first.name).toBe("b")
  expect(first.skipped).toEqual([{ definition: project, outcome: "cancelled" }])
  const second = await p.run(
    root,
    candidates,
    async (server, skipped) => ({ definition: server.definition, skipped }),
    { approve }
  )
  expect(second.definition).toBe(project)
  expect(second.skipped).toEqual([])
  expect(calls).toEqual(["a", "b", "a"])
})

test("断った定義は、予備の候補が稼働中の呼び出しでも skipped に載る", async () => {
  const p = pool()
  const root = mkdir()
  const project = def("a", [], { source: "project", command: "never-run" })
  const candidates = [project, def("b")]
  const { approve } = approver((d) =>
    d.source === "project" ? "declined" : "approved"
  )
  const run = () =>
    p.run(
      root,
      candidates,
      async (server, skipped) => ({ pid: server.pid, skipped }),
      { approve }
    )
  const first = await run()
  const second = await run()
  expect(second.pid).toBe(first.pid)
  expect(second.skipped).toEqual([{ definition: project, outcome: "declined" }])
})

test("予備の候補が稼働中に、承認の要らない定義と起動に失敗した定義は試し直さない", async () => {
  const p = pool()
  const root = mkdir()
  const project = def("a", ["--fail=exit"], { source: "project" })
  const candidates = [def("bad", ["--fail=exit"]), project, def("b")]
  const { approve, calls } = sequence("cancelled", "approved")
  const name = () => p.run(root, candidates, async (s) => s.name, { approve })
  expect(await name()).toBe("b")
  expect(calls).toEqual(["bad", "a", "b"])
  // 2回目に承認されて起動に失敗する。3回目は尋ねも試しもしない
  expect(await name()).toBe("b")
  expect(calls).toEqual(["bad", "a", "b", "a"])
  expect(await name()).toBe("b")
  expect(calls).toEqual(["bad", "a", "b", "a"])
})

test("同じ内容の定義が2つ並ぶと、1回の呼び出しで approve を1回だけ呼び、取り消した定義を起動しない", async () => {
  const p = pool()
  const log = path.join(mkdir(), "a.jsonl")
  const local = def("a", [`--log=${log}`], { source: "projectLocal" })
  const project = def("a", [`--log=${log}`], { source: "project" })
  const { approve, calls } = sequence("cancelled", "approved")
  const result = await p.run(
    mkdir(),
    [local, project, def("b")],
    async (server, skipped) => ({ name: server.name, skipped }),
    { approve }
  )
  expect(result.name).toBe("b")
  expect(calls).toEqual(["a", "b"])
  expect(result.skipped).toEqual([
    { definition: local, outcome: "cancelled" },
    { definition: project, outcome: "cancelled" }
  ])
  expect(fs.existsSync(log)).toBe(false)
})

test("プロジェクトの定義が承認されなくても、同じ内容の承認の要らない定義は起動する", async () => {
  for (const outcome of ["declined", "cancelled"] as const) {
    const p = pool()
    const project = def("a", [], { source: "project", sourcePath: "/x" })
    const builtin = def("a", [], { source: "builtin" })
    const { approve } = approver((d) =>
      d.source === "project" ? outcome : "approved"
    )
    const result = await p.run(
      mkdir(),
      [project, builtin],
      async (server, skipped) => ({ definition: server.definition, skipped }),
      { approve }
    )
    expect(result.definition).toBe(builtin)
    expect(result.skipped).toEqual([{ definition: project, outcome }])
  }
})

test("同じ内容の定義が2つあり起動に失敗したら、1回の呼び出しで起動を1度だけ試す", async () => {
  const p = pool()
  const local = def("a", ["--fail=exit"], { source: "projectLocal" })
  const project = def("a", ["--fail=exit"], { source: "project" })
  const { approve, calls } = approver(() => "approved")
  const err = await p
    .run(mkdir(), [local, project], async () => 1, { approve })
    .catch((e) => e)
  expect(err).toBeInstanceOf(AllCandidatesFailedError)
  expect(err.failures).toHaveLength(1)
  expect(calls).toEqual(["a"])
})

test("稼働中の候補が入れ替わっても、起動に失敗した候補を試し直さない", async () => {
  const p = pool()
  const root = mkdir()
  const local = def("l", ["--fail=exit"], { source: "projectLocal" })
  const project = def("p", [], { source: "project" })
  const candidates = [local, project, def("b")]
  let asked = 0
  const { approve, calls } = approver((d) =>
    d.name === "p" && asked++ === 0 ? "cancelled" : "approved"
  )
  const name = () => p.run(root, candidates, async (s) => s.name, { approve })
  expect(await name()).toBe("b")
  expect(await name()).toBe("p")
  expect(calls).toEqual(["l", "p", "b", "p"])
  expect(await name()).toBe("p")
  expect(await name()).toBe("p")
  expect(calls).toEqual(["l", "p", "b", "p"])
})

test("承認を待つ間は、予備の候補をアイドルで停止しない", async () => {
  const p = pool(IDLE)
  const root = mkdir()
  const project = def("a", [], { source: "project", command: "never-run" })
  const candidates = [project, def("b", ["--hang=shutdown"])]
  let delay = 0
  const { approve } = approver(async (d) => {
    if (d.source !== "project") return "approved"
    await sleep(delay)
    return "cancelled"
  })
  const pid = () => p.run(root, candidates, async (s) => s.pid, { approve })
  const first = await pid()
  delay = 400
  expect(await pid()).toBe(first)
  expect(isAlive(first)).toBe(true)
})

test("承認を待つ間に予備が終了して選び直すとき、この呼び出しで起動に失敗した候補を試し直さない", async () => {
  const p = pool()
  const root = mkdir()
  const failing = def("f", ["--fail=exit"], { source: "project" })
  const waiting = def("w", [], { source: "project", command: "never-run" })
  const candidates = [failing, waiting, def("b")]
  let round = 0
  let spare = 0
  const { approve, calls } = approver(async (d) => {
    if (d.source !== "project") return "approved"
    if (round === 0) return "cancelled"
    if (d.name === "f") return "approved"
    // 予備を終了させてから答える
    process.kill(spare, "SIGKILL")
    await until(() => !isAlive(spare), "予備の終了")
    // 終了を Pool が処理するのを待つ
    await sleep(200)
    return "cancelled"
  })
  const pid = () => p.run(root, candidates, async (s) => s.pid, { approve })
  spare = await pid()
  round = 1
  const next = await pid()
  expect(next).not.toBe(spare)
  expect(calls.filter((name) => name === "f")).toHaveLength(2)
})

test("beforeStart は、起動する候補ごとに、承認の後、起動の前に1度呼ばれる", async () => {
  const p = pool()
  const log = path.join(mkdir(), "a.jsonl")
  const a = def("a", [`--log=${log}`])
  const events: string[] = []
  await p.run(mkdir(), [a], async () => 1, {
    approve: async (d) => {
      events.push(`approve:${d.name}`)
      return "approved"
    },
    beforeStart: async (d) => {
      events.push(`before:${d.name}:${fs.existsSync(log)}`)
    }
  })
  expect(events).toEqual(["approve:a", "before:a:false"])
  expect(fs.existsSync(log)).toBe(true)
})

test("起動に失敗して次の候補へ進むと、次の候補でも beforeStart が呼ばれる", async () => {
  const p = pool()
  const called: string[] = []
  await p.run(mkdir(), [def("bad", ["--fail=exit"]), def("b")], async () => 1, {
    beforeStart: async (d) => {
      called.push(d.name)
    }
  })
  expect(called).toEqual(["bad", "b"])
})

test("稼働中の候補を使う呼び出しと、承認されなかった候補では、beforeStart を呼ばない", async () => {
  const p = pool()
  const root = mkdir()
  const called: string[] = []
  const options = {
    approve: async (d: ServerDefinition): Promise<ApprovalOutcome> =>
      d.source === "project" ? "declined" : "approved",
    beforeStart: async (d: ServerDefinition) => {
      called.push(d.name)
    }
  }
  const candidates = [def("p", [], { source: "project" }), def("b")]
  await p.run(root, candidates, async () => 1, options)
  await p.run(root, candidates, async () => 1, options)
  expect(called).toEqual(["b"])
})

test("beforeStart を待つ間に他の呼び出しが同じ候補を起動しても、プロセスは1つになる", async () => {
  const p = pool()
  const root = mkdir()
  const candidates = [def("a")]
  const pids = await Promise.all(
    [1, 2, 3].map(() =>
      p.run(root, candidates, async (s) => s.pid, {
        beforeStart: () => sleep(50)
      })
    )
  )
  expect(new Set(pids).size).toBe(1)
})
