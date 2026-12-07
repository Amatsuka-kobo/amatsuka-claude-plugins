import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterEach, describe, expect, test, vi } from "vitest"
import { Context, type OpenDocument } from "../context.js"
import {
  type Diagnostic,
  Diagnostics,
  DiagnosticsError,
  type DiagnosticsResult,
  fromLsp,
  fromLspAll,
  fromTsPosition,
  tsPositionMapper
} from "../diagnostics.js"
import { DEFAULT_TIMINGS, type Timings } from "../timings.js"
import { CASE_INSENSITIVE } from "./helpers/case.js"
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
  registrationMs: 300,
  pushSettleMs: 50,
  // 結果を確かめるテストでは、通知は、すぐ届く。上限は、遅いランナーでも間に合うように、長くする。
  // 300ミリ秒の上限では、Windows のジョブで、通知が間に合わず、診断が空になることがあった
  pushWaitMs: 5000,
  pushBudgetMs: 12_000
}
/** 通知が届かず、上限まで待ち切ることを確かめるテストに渡す。待ちを、短くする */
const QUICK: Timings = { ...T, pushWaitMs: 300, pushBudgetMs: 700 }

const contexts: Context[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.stop()))
  for (const dir of dirs.splice(0)) fs.rmSync(dir, RM)
})

function mkdir(): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-diag-"))
  )
  dirs.push(dir)
  return dir
}

type LogEntry = { in?: { method: string; params: Record<string, unknown> } }

/** 偽の言語サーバーを .txt に対応させたユーザーの設定で、Context と Diagnostics を作る */
function setup(
  argsOf: string[] | ((root: string) => string[]),
  timings: Timings = T
) {
  const root = mkdir()
  const args = typeof argsOf === "function" ? argsOf(root) : argsOf
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"])
    delete env[key]
  execFileSync("git", ["init", "-b", "main"], {
    cwd: root,
    env,
    stdio: "ignore"
  })
  const logPath = path.join(mkdir(), "log.jsonl")
  const userDir = mkdir()
  fs.writeFileSync(
    path.join(userDir, "cogni-code.json"),
    JSON.stringify({
      lspServers: {
        fake: {
          command: process.execPath,
          args: [FAKE, `--log=${logPath}`, ...args],
          extensionToLanguage: { ".txt": "plaintext" }
        }
      }
    })
  )
  const context = new Context(
    { listRoots: async () => [root], onChanged() {} },
    { CLAUDE_CONFIG_DIR: userDir, CLAUDE_PLUGIN_DATA: mkdir() },
    timings,
    async () => "approved"
  )
  contexts.push(context)
  const diagnostics = new Diagnostics(timings)
  const write = (name: string, text: string): string => {
    const file = path.join(root, name)
    fs.writeFileSync(file, text)
    return file
  }
  const withDoc = <R>(file: string, fn: (doc: OpenDocument) => Promise<R>) =>
    context.withDocument(file, fn)
  /**
   * 診断を取る。elapsed は collect だけにかかった時間。
   * waits は、通知を待った呼び出しごとの、渡した上限(ミリ秒)。「待たずに返る」を、時間でなく、待ちの回数で確かめるために記録する
   */
  const collect = (file: string, remainingMs = timings.pushBudgetMs) =>
    withDoc(file, async (doc) => {
      const budget = { remainingMs }
      const waits = recordWaits(doc)
      const began = performance.now()
      const result = await diagnostics.collect(doc, budget)
      return { ...result, elapsed: performance.now() - began, budget, waits }
    })
  const choose = (file: string) =>
    withDoc(file, async (doc) => {
      const began = performance.now()
      const method = await diagnostics.chooseMethod(doc.server)
      return { method, elapsed: performance.now() - began }
    })
  const received = (method: string) =>
    (fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8") : "")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as LogEntry)
      .filter((e) => e.in?.method === method)
      .map((e) => e.in?.params as Record<string, unknown>)
  return { root, write, withDoc, collect, choose, received, diagnostics }
}

/** doc の言語サーバーが、通知を待つたびに、渡された上限を記録する。記録の配列を返す */
function recordWaits(doc: OpenDocument): number[] {
  const waits: number[] = []
  const original = doc.server.waitForPublish.bind(doc.server)
  doc.server.waitForPublish = (ms: number) => {
    waits.push(ms)
    return original(ms)
  }
  return waits
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
async function until(cond: () => boolean, ms = 10_000): Promise<void> {
  const deadline = performance.now() + ms
  while (!cond()) {
    if (performance.now() > deadline) throw new Error("条件が満たされなかった")
    await sleep(10)
  }
}
const brief = (r: DiagnosticsResult) =>
  r.diagnostics.map((d: Diagnostic) => `${d.line}:${d.column} ${d.severity}`)
const FACE = String.fromCodePoint(0x1f600)

describe("方法の選択", () => {
  test("diagnosticProvider があれば pull を選ぶ", async () => {
    const s = setup(["--diag=static"])
    expect((await s.choose(s.write("a.txt", "x"))).method).toBe("pull")
  })

  test("textDocument/diagnostic が動的に登録されていれば pull を選ぶ", async () => {
    const s = setup(["--diag=dynamic"])
    expect((await s.choose(s.write("a.txt", "x"))).method).toBe("pull")
  })

  test("typescript.tsserverRequest があれば tsserver を選ぶ", async () => {
    const s = setup(["--diag=tsserver"])
    expect((await s.choose(s.write("a.txt", "x"))).method).toBe("tsserver")
  })

  test("diagnosticProvider と tsserverRequest の両方があれば pull を選ぶ", async () => {
    const s = setup(["--diag=static", "--diag=tsserver"])
    expect((await s.choose(s.write("a.txt", "x"))).method).toBe("pull")
  })

  test("どちらも無ければ push を選ぶ", async () => {
    const s = setup(["--diag=push"])
    expect((await s.choose(s.write("a.txt", "x"))).method).toBe("push")
  })

  test("最初の呼び出しでは、動的な登録を registrationMs まで待ってから選ぶ", async () => {
    // 登録が届く前に上限が来ると、push を選ぶ。上限を長くして、負荷で登録が遅れても、届くようにする
    const s = setup(["--diag=dynamic", "--diag-register-delay=100"], {
      ...T,
      registrationMs: 5000
    })
    const r = await s.choose(s.write("a.txt", "x"))
    expect(r.method).toBe("pull")
    // 届いた時点で選ぶ。上限までは待たない
    expect(r.elapsed).toBeLessThan(2500)
  })

  test("登録が届かなければ、registrationMs だけ待って push を選ぶ", async () => {
    const s = setup([])
    const r = await s.choose(s.write("a.txt", "x"))
    expect(r.method).toBe("push")
    expect(r.elapsed).toBeGreaterThanOrEqual(T.registrationMs - 20)
  })

  // 登録の待ちは、テストから数えられない。待ちを2秒にして、待ったかどうかを、半分の時間で見分ける
  const SLOW_REGISTRATION = { ...T, registrationMs: 2000 }

  test("2回目の呼び出しでは、登録を待たない", async () => {
    const s = setup([], SLOW_REGISTRATION)
    const file = s.write("a.txt", "x")
    const first = await s.choose(file)
    expect(first.elapsed).toBeGreaterThanOrEqual(1980)
    const second = await s.choose(file)
    expect(second.method).toBe("push")
    expect(second.elapsed).toBeLessThan(1000)
  })

  test("tsserver を選べるときは、最初の呼び出しでも登録を待たない", async () => {
    const s = setup(["--diag=tsserver"], SLOW_REGISTRATION)
    const r = await s.choose(s.write("a.txt", "x"))
    expect(r.method).toBe("tsserver")
    expect(r.elapsed).toBeLessThan(1000)
  })

  test("登録が解除された後は push を選び、登録し直されたら pull を選ぶ", async () => {
    const s = setup(["--diag=dynamic"])
    const file = s.write("a.txt", "x")
    const methods = await s.withDoc(file, async (doc) => {
      const seen = [await s.diagnostics.chooseMethod(doc.server)]
      doc.server.notify("$/test/unregister-diag", {})
      await until(() => !doc.server.hasRegistration("textDocument/diagnostic"))
      seen.push(await s.diagnostics.chooseMethod(doc.server))
      doc.server.notify("$/test/register", {})
      await until(() => doc.server.hasRegistration("textDocument/diagnostic"))
      seen.push(await s.diagnostics.chooseMethod(doc.server))
      return seen
    })
    expect(methods).toEqual(["pull", "push", "pull"])
  })
})

describe("pull", () => {
  test("pull は、ERR の行の診断を、1始まりの行と符号位置の列で返す", async () => {
    const s = setup(["--diag=static"])
    const r = await s.collect(s.write("a.txt", `ok\nあ${FACE} ERR`))
    expect(r.method).toBe("pull")
    expect(r.status).toBe("ok")
    expect(r.diagnostics).toEqual([
      {
        line: 2,
        column: 4,
        severity: "error",
        message: `bad: あ${FACE} ERR`,
        code: "E1",
        source: "fake"
      }
    ])
  })

  test("pull は、エラーの無いファイルに status ok と空の配列を返す", async () => {
    const s = setup(["--diag=static"])
    const r = await s.collect(s.write("a.txt", "fine"))
    expect(r.status).toBe("ok")
    expect(r.diagnostics).toEqual([])
    // 要求の応答で返る。通知を待たない
    expect(r.waits).toEqual([])
  })

  test("pull は、要求に previousResultId を付けない", async () => {
    const s = setup(["--diag=static"])
    const file = s.write("a.txt", "ERR")
    await s.collect(file)
    await s.collect(file)
    const sent = s.received("textDocument/diagnostic")
    expect(sent).toHaveLength(2)
    for (const params of sent)
      expect(Object.keys(params)).toEqual(["textDocument"])
  })

  test("pull は、kind が unchanged の応答を DiagnosticsError にする", async () => {
    const s = setup(["--diag=static", "--diag-unchanged"])
    await expect(s.collect(s.write("a.txt", "ERR"))).rejects.toBeInstanceOf(
      DiagnosticsError
    )
  })

  test("pull は、items が配列でない応答を DiagnosticsError にする", async () => {
    const s = setup(["--diag=static", "--diag-bad-items"])
    await expect(s.collect(s.write("a.txt", "ERR"))).rejects.toBeInstanceOf(
      DiagnosticsError
    )
  })

  test("severity の1〜4が error・warning・info・hint になり、無ければ error になる", async () => {
    const s = setup(["--diag=static"])
    const r = await s.collect(s.write("a.txt", "ERR\nWARN\nINFO\nHINT\nNOSEV"))
    expect(brief(r)).toEqual([
      "1:1 error",
      "2:1 warning",
      "3:1 info",
      "4:1 hint",
      "5:1 error"
    ])
  })

  test("code が数値でも文字列として返る", async () => {
    const s = setup(["--diag=static"])
    const r = await s.collect(s.write("a.txt", "NUMCODE"))
    expect(r.diagnostics[0].code).toBe("7")
  })

  test("診断は、行、列の順に並ぶ", async () => {
    const s = setup(["--diag=static"])
    const r = await s.collect(s.write("a.txt", "WARN ERR\nERR"))
    expect(brief(r)).toEqual(["1:1 warning", "1:6 error", "2:1 error"])
  })

  test("動的に登録した言語サーバーでも、pull で診断を取る", async () => {
    const s = setup(["--diag=dynamic", "--diag-register-delay=50"])
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect(r.method).toBe("pull")
    expect(brief(r)).toEqual(["1:1 error"])
  })
})

describe("tsserver", () => {
  test("tsserver は、構文・型・提案の3つを取って合わせる", async () => {
    const s = setup(["--diag=tsserver"])
    const r = await s.collect(s.write("a.txt", "ERR\nWARN\nHINT"))
    expect(r.method).toBe("tsserver")
    expect(r.status).toBe("ok")
    expect(brief(r)).toEqual(["1:1 error", "2:1 warning", "3:1 hint"])
    expect(r.diagnostics[0]).toEqual({
      line: 1,
      column: 1,
      severity: "error",
      message: "bad: ERR",
      code: "2322"
    })
  })

  test("tsserver の arguments は、コマンド名と { file: 絶対パス } の2つ", async () => {
    const s = setup(["--diag=tsserver"])
    const file = s.write("a.txt", "x")
    await s.collect(file)
    expect(s.received("workspace/executeCommand")).toEqual(
      [
        "syntacticDiagnosticsSync",
        "semanticDiagnosticsSync",
        "suggestionDiagnosticsSync"
      ].map((command) => ({
        command: "typescript.tsserverRequest",
        arguments: [command, { file }]
      }))
    )
  })

  test("tsserver は、start の中の1始まりの offset を、符号位置の列に直す", async () => {
    const s = setup(["--diag=tsserver"])
    const r = await s.collect(s.write("a.txt", `あ${FACE} ERR`))
    expect(brief(r)).toEqual(["1:4 error"])
  })

  test("tsserver は、エラーの無いファイルに status ok と空の配列を返す", async () => {
    const s = setup(["--diag=tsserver"])
    const r = await s.collect(s.write("a.txt", "fine"))
    expect(r.status).toBe("ok")
    expect(r.diagnostics).toEqual([])
    // 要求の応答で返る。通知を待たない
    expect(r.waits).toEqual([])
  })

  test("tsserver の行は、U+2028 と U+2029 も区切りに数える。こちらの行と位置に直す", () => {
    const text = `/* a${String.fromCodePoint(0x2028)}b */\nconst x: number = true\r\nlast${String.fromCodePoint(0x2029)}end`
    // tsserver の3行目の7文字目は、こちらの2行目(0始まりで1)の位置6
    expect(fromTsPosition(text, 3, 7)).toEqual({ line: 1, character: 6 })
    // 区切りの文字の後ろは、同じ行の続きになる
    expect(fromTsPosition(text, 2, 1)).toEqual({ line: 0, character: 5 })
    expect(fromTsPosition(text, 5, 2)).toEqual({ line: 2, character: 6 })
    // 区切りの文字を含まない文書では、そのまま1を引いた値になる
    expect(fromTsPosition("a\nbc", 2, 2)).toEqual({ line: 1, character: 1 })
    // 範囲外の行は、そのまま1を引く
    expect(fromTsPosition("a", 9, 3)).toEqual({ line: 8, character: 2 })
  })

  test("tsserver は、body の無い応答を DiagnosticsError にする", async () => {
    const s = setup(["--diag=tsserver", "--diag-no-body"])
    await expect(s.collect(s.write("a.txt", "ERR"))).rejects.toBeInstanceOf(
      DiagnosticsError
    )
  })

  test("category の error・warning・suggestion・message が error・warning・hint・info になる", async () => {
    const s = setup(["--diag=tsserver"])
    const r = await s.collect(s.write("a.txt", "ERR\nWARN\nHINT\nMSG"))
    expect(brief(r)).toEqual([
      "1:1 error",
      "2:1 warning",
      "3:1 hint",
      "4:1 info"
    ])
  })
})

describe("push", () => {
  const messages = (r: DiagnosticsResult) => r.diagnostics.map((d) => d.message)

  test("push は、今の version と同じ version の通知を採る", async () => {
    const s = setup(["--diag=push"])
    const r = await s.collect(s.write("a.txt", "ok\nERR"))
    expect(r.method).toBe("push")
    expect(r.status).toBe("ok")
    expect(brief(r)).toEqual(["2:1 error"])
  })

  test("push は、エラーの無いファイルに status ok と空の配列を返す", async () => {
    const s = setup(["--diag=push"])
    const r = await s.collect(s.write("a.txt", "fine"))
    expect(r.status).toBe("ok")
    expect(r.diagnostics).toEqual([])
  })

  test("起動の直後でも、1つ前の version の通知を採らない", async () => {
    const s = setup(["--diag=push", "--stale-then=100"])
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect(r.status).toBe("ok")
    expect(brief(r)).toEqual(["1:1 error"])
  })

  test("push は、1つ前の version の通知を採らず、今の version の通知を待つ", async () => {
    const s = setup(["--diag=push", "--stale-then=100"])
    const file = s.write("a.txt", "fine")
    await s.collect(file)
    fs.writeFileSync(file, "ERR")
    const r = await s.collect(file)
    expect(brief(r)).toEqual(["1:1 error"])
    expect(r.elapsed).toBeGreaterThanOrEqual(90)
  })

  test("version 付きの通知を受け取った言語サーバーでは、version の無い通知を捨てる", async () => {
    const s = setup(
      ["--diag=push", "--diag-only-first=1", "--close-publishes-empty"],
      QUICK
    )
    const file = s.write("a.txt", "ERR")
    expect((await s.collect(file)).status).toBe("ok")
    fs.writeFileSync(file, "ERR\nERR")
    // 通知は届かない。開き直しで届くのは、閉じたときの version の無い空の通知だけ
    const r = await s.collect(file)
    expect(r.status).toBe("undetermined")
    expect(r.diagnostics).toEqual([])
  })

  test("version を付けない言語サーバーでは、今の内容を送った後に届いた通知を採る", async () => {
    const s = setup(["--diag=push-unversioned"], QUICK)
    const file = s.write("a.txt", "ERR")
    expect(brief(await s.collect(file))).toEqual(["1:1 error"])
    fs.writeFileSync(file, "ok\nWARN")
    expect(brief(await s.collect(file))).toEqual(["2:1 warning"])
  })

  test("version を付けない言語サーバーでは、今の内容を送る前に届いていた通知を採らない", async () => {
    const s = setup(["--diag=push-unversioned", "--diag-only-first=1"], QUICK)
    const file = s.write("a.txt", "ERR")
    expect((await s.collect(file)).status).toBe("ok")
    fs.writeFileSync(file, "fine")
    const r = await s.collect(file)
    expect(r.status).toBe("undetermined")
    expect(r.diagnostics).toEqual([])
  })

  test("version を付けない言語サーバーでも、内容の変わらない2回目の呼び出しは、受け取り済みの通知を待たずに返す", async () => {
    const s = setup(["--diag=push-unversioned"])
    const file = s.write("a.txt", "ERR")
    await s.collect(file)
    const r = await s.collect(file)
    expect(brief(r)).toEqual(["1:1 error"])
    expect(r.waits).toEqual([])
  })

  test("採った通知の後、pushSettleMs の間に届いた通知があれば、最後のものを返す", async () => {
    const s = setup(["--diag=push", "--diag-again=20"])
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect(messages(r)).toEqual(["bad: ERR", "late"])
  })

  test("今の version の通知を受け取り済みで、同期で何も送らなかったら、待たずに返す", async () => {
    const s = setup(["--diag=push"])
    const file = s.write("a.txt", "ERR")
    await s.collect(file)
    const r = await s.collect(file)
    expect(brief(r)).toEqual(["1:1 error"])
    expect(r.waits).toEqual([])
  })

  test("pushWaitMs の間に届かなければ、文書を閉じて開き直し、もう1回待つ", async () => {
    const s = setup(["--diag=push", "--diag-skip-first=1"], QUICK)
    const file = s.write("a.txt", "ERR")
    const r = await s.collect(file)
    expect(r.status).toBe("ok")
    expect(brief(r)).toEqual(["1:1 error"])
    expect(r.elapsed).toBeGreaterThanOrEqual(QUICK.pushWaitMs - 20)
    expect(s.received("textDocument/didClose")).toHaveLength(1)
    expect(s.received("textDocument/didOpen")).toHaveLength(2)
  })

  test("時計が進んでも、通知待ちを、短く切らない", async () => {
    // 時計の補正で、performance.now() が、数秒進むことがある(WSL2 で見た)。待ちの上限は、時計の補正に左右されない数え方で数える
    const s = setup([], QUICK)
    const file = s.write("a.txt", "ERR")
    const real = Date.now.bind(Date)
    let jumped = 0
    const spy = vi.spyOn(Date, "now").mockImplementation(() => {
      jumped += 10_000
      return real() + jumped
    })
    try {
      const began = performance.now()
      const r = await s.collect(file)
      expect(r.status).toBe("undetermined")
      expect(performance.now() - began).toBeGreaterThanOrEqual(
        2 * QUICK.pushWaitMs - 40
      )
    } finally {
      spy.mockRestore()
    }
  })

  test("開き直しても届かなければ、status が undetermined で、診断は空になる", async () => {
    const s = setup([], QUICK)
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect(r.method).toBe("push")
    expect(r.status).toBe("undetermined")
    expect(r.diagnostics).toEqual([])
  })

  test("undetermined のとき、以前の診断を返さない", async () => {
    const s = setup(["--diag=push", "--diag-only-first=1"], QUICK)
    const file = s.write("a.txt", "ERR")
    expect(brief(await s.collect(file))).toEqual(["1:1 error"])
    fs.writeFileSync(file, "fine")
    const r = await s.collect(file)
    expect(r.status).toBe("undetermined")
    expect(r.diagnostics).toEqual([])
  })

  test("開き直しの後は、version の無い空の通知を採らない(1回目の呼び出し)", async () => {
    const s = setup(
      ["--diag=push", "--diag-skip-first=9", "--close-publishes-empty"],
      QUICK
    )
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect(r.status).toBe("undetermined")
  })

  test("開き直しの後でも、version の無い空でない通知は採る", async () => {
    const s = setup(["--diag=push-unversioned", "--diag-skip-first=1"], QUICK)
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect(r.status).toBe("ok")
    expect(brief(r)).toEqual(["1:1 error"])
  })

  test("残り時間が尽きた後のファイルは、待たずに undetermined になる", async () => {
    const s = setup([])
    const file = s.write("a.txt", "ERR")
    await s.choose(file)
    const r = await s.collect(file, 0)
    expect(r.status).toBe("undetermined")
    expect(r.waits).toEqual([])
    expect(s.received("textDocument/didClose")).toHaveLength(0)
  })

  test("待った時間を、PushBudget から引く", async () => {
    const s = setup([], QUICK)
    const file = s.write("a.txt", "ERR")
    await s.choose(file)
    const r = await s.collect(file)
    expect(r.elapsed).toBeGreaterThanOrEqual(2 * QUICK.pushWaitMs - 40)
    expect(r.budget.remainingMs).toBeLessThanOrEqual(
      QUICK.pushBudgetMs - 2 * QUICK.pushWaitMs + 40
    )
    // 引くのは、待った時間だけである。待った時間は、collect にかかった時間を超えない。
    // 負荷で待ちが延びると、残りは負になる。0以上を期待にしない
    expect(r.budget.remainingMs).toBeGreaterThanOrEqual(
      QUICK.pushBudgetMs - r.elapsed - 5
    )
  })

  test("2回目の待ちに渡す上限は、1回目に待った分だけ、短くなる", async () => {
    // 残り時間(5秒)を、待ち2回分(6秒)より短くする。2回目の待ちは、残りの2秒で打ち切る。
    // 1回目の待ちが、2秒遅れて終わると、2回目の待ちに入らない。余裕を、秒の単位にする
    const SLOW = { ...T, pushWaitMs: 3000, pushBudgetMs: 5000 }
    const s = setup([], SLOW)
    const file = s.write("a.txt", "ERR")
    await s.choose(file)
    const r = await s.collect(file)
    expect(r.status).toBe("undetermined")
    expect(r.waits.length).toBeGreaterThanOrEqual(2)
    expect(r.waits[0]).toBeGreaterThan(SLOW.pushWaitMs - 40)
    expect(r.waits.at(-1)).toBeGreaterThan(0)
    expect(r.waits.at(-1)).toBeLessThanOrEqual(
      SLOW.pushBudgetMs - SLOW.pushWaitMs + 40
    )
  })

  test("残り時間が1回の待ちより短ければ、残り時間で打ち切る", async () => {
    const s = setup([])
    const file = s.write("a.txt", "ERR")
    await s.choose(file)
    const r = await s.collect(file, 100)
    expect(r.status).toBe("undetermined")
    // 待ちに渡す上限が、残り時間を超えない。待ちを繰り返しても、上限の合計は、残り時間を超えない。
    // タイマーが早く起きると、短い2回目の待ちが入る。その分の余裕を持たせる
    expect(r.waits.length).toBeGreaterThan(0)
    expect(Math.max(...r.waits)).toBeLessThanOrEqual(100)
    expect(r.waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(140)
  })

  test("通知の uri がシンボリックリンクを通るパスでも、文書と照合できる", async () => {
    const linkParent = mkdir()
    const link = path.join(linkParent, "link")
    const s = setup(["--diag=push", `--diag-uri-via=${link}`])
    fs.symlinkSync(s.root, link)
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect(r.status).toBe("ok")
    expect(brief(r)).toEqual(["1:1 error"])
  })
})

describe.skipIf(!CASE_INSENSITIVE)("通知の uri の表記", () => {
  test("大文字と小文字、%3A の表記が違っても、文書と照合できる", async () => {
    const s = setup(["--diag=push", "--diag-uri-odd"])
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect(r.status).toBe("ok")
    expect(brief(r)).toEqual(["1:1 error"])
  })
})

describe("「指摘なし」を誤って返さない", () => {
  /** エラーのあるファイルに返してはならない結果 */
  const clean = (r: DiagnosticsResult) =>
    r.diagnostics.length === 0 && r.status !== "undetermined"

  test("version の一致した空の通知だけが、status ok の「指摘なし」になる", async () => {
    const s = setup(["--diag=push"])
    const r = await s.collect(s.write("a.txt", "fine"))
    expect([r.status, r.diagnostics.length]).toEqual(["ok", 0])
  })

  test("version の無い空の通知は、status unverified になる", async () => {
    const s = setup(["--diag=push-unversioned"])
    const file = s.write("a.txt", "fine")
    const first = await s.collect(file)
    expect([first.status, first.diagnostics.length]).toEqual(["unverified", 0])
    const second = await s.collect(file)
    expect(second.status).toBe("unverified")
    // 開き直しをせずに返る。2回目は、受け取り済みの通知を、待たずに返す
    expect(s.received("textDocument/didClose")).toHaveLength(0)
    expect(second.waits).toEqual([])
  })

  test("version の無い通知でも、診断が1件以上あれば status ok で返す", async () => {
    const s = setup(["--diag=push-unversioned"])
    const r = await s.collect(s.write("a.txt", "ERR"))
    expect([r.status, r.diagnostics.length]).toEqual(["ok", 1])
  })

  test("判定できなかった後に同じファイルを呼び直しても、閉じたときの空の通知を採らない", async () => {
    for (const mode of ["push", "push-unversioned"]) {
      const s = setup(
        [`--diag=${mode}`, "--diag-skip-first=99", "--close-publishes-empty"],
        QUICK
      )
      const file = s.write("a.txt", "ERR")
      expect((await s.collect(file)).status).toBe("undetermined")
      // 続けて呼ぶ場合と、待ち1回の上限の6倍より後に呼ぶ場合
      expect((await s.collect(file)).status).toBe("undetermined")
      await sleep(QUICK.pushWaitMs * 6 + 200)
      expect((await s.collect(file)).status).toBe("undetermined")
      expect((await s.collect(file)).status).toBe("undetermined")
    }
  })

  test("遅い言語サーバーで判定できなかった後も、エラーのあるファイルに空の結果を返さない", async () => {
    for (const mode of ["push", "push-unversioned"]) {
      // 遅延は、起動の直後の登録の待ちと2回の待ちの合計(900ms)より、秒の単位で長くする
      const s = setup(
        [`--diag=${mode}`, "--diag-delay=3000", "--close-publishes-empty"],
        QUICK
      )
      const file = s.write("a.txt", "ERR here")
      expect((await s.collect(file)).status).toBe("undetermined")
      for (let i = 0; i < 3; i++)
        expect(clean(await s.collect(file))).toBe(false)
    }
  })

  test("内容を書き換えた後に、前の内容に対する遅れた空の通知を「指摘なし」として返さない", async () => {
    const s = setup(
      [
        "--diag=push-unversioned",
        "--diag-delay=3000",
        "--close-publishes-empty"
      ],
      QUICK
    )
    const file = s.write("a.txt", "clean")
    expect((await s.collect(file)).status).toBe("undetermined")
    fs.writeFileSync(file, "ERR now")
    for (let i = 0; i < 4; i++) {
      const r = await s.collect(file)
      // version の無い空の通知は、確かめられない結果としてだけ返る
      expect(r.status === "ok" && r.diagnostics.length === 0).toBe(false)
    }
    // 書き換えた後の内容に対する通知が、遅延(3秒)の後に届くのを待つ
    await sleep(3500)
    expect(brief(await s.collect(file))).toEqual(["1:1 error"])
  })

  test("変わったファイルを通知した呼び出しでは、受け取り済みの通知をすぐに返さず、後続を待つ", async () => {
    const s = setup(["--diag=push"])
    const file = s.write("a.txt", "ERR")
    await s.collect(file)
    const quick = await s.collect(file)
    expect(quick.waits).toEqual([])
    const waited = await s.withDoc(file, async (doc) => {
      const waits = recordWaits(doc)
      const began = performance.now()
      await s.diagnostics.collect(
        { ...doc, sync: { ...doc.sync, sentAny: true } },
        { remainingMs: T.pushBudgetMs }
      )
      return { waits, elapsed: performance.now() - began }
    })
    // 後続の通知を、pushSettleMs だけ待つ。待った時間の下限は、負荷で延びても外れない
    expect(waited.elapsed).toBeGreaterThanOrEqual(T.pushSettleMs - 10)
    expect(waited.waits.length).toBeGreaterThan(0)
    expect(Math.max(...waited.waits)).toBeLessThanOrEqual(T.pushSettleMs)
  })
})

describe("ほかのファイルが変わった後の push", () => {
  // bash-language-server は、文書を受け取ったときだけ解析する。source 先が変わっても、通知を送り直さない
  const ARGS = ["--diag=push", "--deps=on-lint"]
  // このまとまりは、開き直した後の結果を確かめる。待つ時間は、確かめない。通知待ちの上限は、長いままにする
  const PATIENT = T
  const codes = (r: DiagnosticsResult) => r.diagnostics.map((d) => d.code)
  const opens = (s: ReturnType<typeof setup>, file: string) =>
    s
      .received("textDocument/didOpen")
      .filter(
        (p) =>
          (p.textDocument as { uri: string }).uri === pathToFileURL(file).href
      ).length

  test("開いている別の文書が変わったら、対象の文書を開き直して、新しい診断を返す", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "use b.txt")
    const b = s.write("b.txt", "ok")
    expect(codes(await s.collect(a))).toEqual([])
    await s.collect(b)
    s.write("b.txt", "BREAK")
    expect(codes(await s.collect(a))).toEqual(["DEP"])
    expect(opens(s, a)).toBe(2)
  })

  test("開いていないファイルが変わったときも、対象の文書を開き直して、新しい診断を返す", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "use b.txt")
    s.write("b.txt", "ok")
    expect(codes(await s.collect(a))).toEqual([])
    s.write("b.txt", "BREAK")
    expect(codes(await s.collect(a))).toEqual(["DEP"])
    expect(opens(s, a)).toBe(2)
  })

  test("変更の後に呼んだ文書は、どれも開き直す。先に呼んだ文書だけでは終わらない", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "use b.txt")
    const a2 = s.write("a2.txt", "use b.txt")
    s.write("b.txt", "ok")
    await s.collect(a)
    await s.collect(a2)
    s.write("b.txt", "BREAK")
    expect(codes(await s.collect(a))).toEqual(["DEP"])
    expect(codes(await s.collect(a2))).toEqual(["DEP"])
  })

  test("変更の後に、先に関係の無い文書を呼んでも、後で呼んだ文書を開き直す", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "use b.txt")
    const x = s.write("x.txt", "ok")
    s.write("b.txt", "ok")
    await s.collect(a)
    await s.collect(x)
    s.write("b.txt", "BREAK")
    await s.collect(x)
    expect(codes(await s.collect(a))).toEqual(["DEP"])
  })

  test("何も変わっていなければ、開き直さない。変更の後の2回目の呼び出しも、開き直さない", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "use b.txt")
    s.write("b.txt", "ok")
    await s.collect(a)
    await s.collect(a)
    expect(opens(s, a)).toBe(1)
    s.write("b.txt", "BREAK")
    await s.collect(a)
    expect(opens(s, a)).toBe(2)
    const again = await s.collect(a)
    expect(codes(again)).toEqual(["DEP"])
    expect(opens(s, a)).toBe(2)
  })

  test("対象の文書だけが変わったときは、開き直さずに、変更を送る", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "ok")
    await s.collect(a)
    s.write("a.txt", "ERR")
    expect(codes(await s.collect(a))).toEqual(["E1"])
    expect(opens(s, a)).toBe(1)
  })

  test("version を付けない言語サーバーでは、開き直さない", async () => {
    const s = setup(["--diag=push-unversioned", "--deps=on-lint"])
    const a = s.write("a.txt", "use b.txt")
    s.write("b.txt", "ok")
    await s.collect(a)
    s.write("b.txt", "BREAK")
    await s.collect(a)
    expect(opens(s, a)).toBe(1)
  })

  test("変わったファイルを git から求めないワークスペースでは、開き直さず、受け取り済みの空の診断を「指摘なし」としない", async () => {
    const s = setup(ARGS, PATIENT)
    // 許可ディレクトリの下に置いただけの、別のリポジトリ
    const nested = path.join(s.root, "vendor")
    fs.mkdirSync(nested)
    const env = { ...process.env }
    for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"])
      delete env[key]
    execFileSync("git", ["init", "-b", "main"], {
      cwd: nested,
      env,
      stdio: "ignore"
    })
    const a = s.write("vendor/a.txt", "use b.txt")
    s.write("vendor/b.txt", "ok")
    // 今の呼び出しで送った内容に対する通知は、そのまま採る
    expect((await s.collect(a)).status).toBe("ok")
    s.write("vendor/b.txt", "BREAK")
    const r = await s.collect(a)
    expect(r.status).toBe("unverified")
    expect(r.diagnostics).toEqual([])
    expect(opens(s, a)).toBe(1)
  })

  test("git から求めないワークスペースでも、受け取り済みの診断が1件以上あれば、そのまま返す", async () => {
    const s = setup(ARGS, PATIENT)
    const nested = path.join(s.root, "vendor")
    fs.mkdirSync(nested)
    const env = { ...process.env }
    for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"])
      delete env[key]
    execFileSync("git", ["init", "-b", "main"], {
      cwd: nested,
      env,
      stdio: "ignore"
    })
    const a = s.write("vendor/a.txt", "ERR")
    await s.collect(a)
    const r = await s.collect(a)
    expect(r.status).toBe("ok")
    expect(codes(r)).toEqual(["E1"])
  })

  // 開いているほかの文書の変更は、git が挙げなくても、同期で分かる
  test(".gitignore のファイルでも、開いていれば、変更の後に対象の文書を開き直す", async () => {
    const s = setup(ARGS, PATIENT)
    s.write(".gitignore", "b.txt\n")
    const a = s.write("a.txt", "use b.txt")
    const b = s.write("b.txt", "ok")
    expect(codes(await s.collect(a))).toEqual([])
    await s.collect(b)
    s.write("b.txt", "BREAK")
    expect(codes(await s.collect(a))).toEqual(["DEP"])
    expect(opens(s, a)).toBe(2)
  })

  test("開いていたほかの文書が消えたら、対象の文書を開き直す", async () => {
    const s = setup(ARGS, PATIENT)
    s.write(".gitignore", "b.txt\n")
    const a = s.write("a.txt", "use b.txt")
    const b = s.write("b.txt", "ok")
    await s.collect(a)
    await s.collect(b)
    fs.rmSync(b)
    expect(codes(await s.collect(a))).toEqual(["DEP"])
    expect(opens(s, a)).toBe(2)
  })

  test("git から求めないワークスペースでも、開いているほかの文書が変わったら、対象の文書を開き直す", async () => {
    const s = setup(ARGS, PATIENT)
    const nested = path.join(s.root, "vendor")
    fs.mkdirSync(nested)
    const env = { ...process.env }
    for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"])
      delete env[key]
    execFileSync("git", ["init", "-b", "main"], {
      cwd: nested,
      env,
      stdio: "ignore"
    })
    const a = s.write("vendor/a.txt", "use b.txt")
    const b = s.write("vendor/b.txt", "ok")
    await s.collect(a)
    await s.collect(b)
    s.write("vendor/b.txt", "BREAK")
    const r = await s.collect(a)
    expect(r.status).toBe("ok")
    expect(codes(r)).toEqual(["DEP"])
  })

  test("対象の文書の変更を送った後は、それを使うほかの文書を開き直す", async () => {
    const s = setup(ARGS, PATIENT)
    s.write(".gitignore", "b.txt\n")
    const a = s.write("a.txt", "use b.txt")
    const b = s.write("b.txt", "ok")
    await s.collect(a)
    await s.collect(b)
    s.write("b.txt", "BREAK")
    await s.collect(b)
    expect(codes(await s.collect(a))).toEqual(["DEP"])
  })

  test("同期で送り直したほかの文書は、後で呼んでも開き直さない", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "ok")
    const c = s.write("c.txt", "ok")
    await s.collect(a)
    await s.collect(c)
    s.write("c.txt", "ERR")
    await s.collect(a)
    expect(codes(await s.collect(c))).toEqual(["E1"])
    expect(opens(s, c)).toBe(1)
  })

  // 変更の通知を受ける言語サーバーは、通知を受けて、自分で診断を送り直すものとして扱う。実物では確かめていない
  test("変更の通知を登録する言語サーバーでは、開き直さない", async () => {
    const s = setup([...ARGS, "--register=workspace/didChangeWatchedFiles"])
    const a = s.write("a.txt", "use b.txt")
    const b = s.write("b.txt", "ok")
    await s.collect(a)
    await s.collect(b)
    s.write("b.txt", "BREAK")
    await s.collect(a)
    expect(
      s.received("workspace/didChangeWatchedFiles").length
    ).toBeGreaterThanOrEqual(1)
    expect(opens(s, a)).toBe(1)
  })

  // 実物の gopls は、変更の通知の後に、診断を送り直すが、すぐには届かない。直後の呼び出しが、古い診断を返した(#181 で実測した)
  test("変更の通知を登録する言語サーバーでも、gopls は、開き直す", async () => {
    const s = setup(
      [
        ...ARGS,
        "--register=workspace/didChangeWatchedFiles",
        "--server-name=gopls"
      ],
      PATIENT
    )
    const a = s.write("a.txt", "use b.txt")
    // b.txt は、開かない。開いている文書の送り直しでなく、変わったファイルの通知だけで、開き直すことを見る
    s.write("b.txt", "ok")
    await s.collect(a)
    s.write("b.txt", "BREAK")
    expect(codes(await s.collect(a))).toEqual(["DEP"])
    expect(opens(s, a)).toBe(2)
    // 変わっていなければ、開き直さない
    expect(codes(await s.collect(a))).toEqual(["DEP"])
    expect(opens(s, a)).toBe(2)
  })

  test("最初の呼び出しで git が失敗し、後の呼び出しで基準を取ったときは、その間の変更を取りこぼさない", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "use b.txt")
    s.write("b.txt", "ok")
    // 壊れた index では、git status が失敗する。rev-parse は通る
    const index = path.join(s.root, ".git", "index")
    fs.writeFileSync(index, "junk")
    expect(codes(await s.collect(a))).toEqual([])
    fs.rmSync(index)
    s.write("b.txt", "BREAK")
    expect(codes(await s.collect(a))).toEqual(["DEP"])
  })

  test("前の HEAD のコミットが消えて差分を取れなくても、次の呼び出しからは、変更を求められる", async () => {
    const s = setup(ARGS, PATIENT)
    const a = s.write("a.txt", "use b.txt")
    s.write("b.txt", "ok")
    const env = { ...process.env }
    for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"])
      delete env[key]
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.invalid",
          // 利用者の設定で署名が有効だと、コミットが止まる
          "-c",
          "commit.gpgsign=false",
          ...args
        ],
        { cwd: s.root, env, stdio: "ignore" }
      )
    git("add", "-A")
    git("commit", "-m", "one")
    await s.collect(a)
    git("commit", "--amend", "-m", "two")
    git("reflog", "expire", "--expire=now", "--all")
    git("gc", "--prune=now")
    // 差分を取れない呼び出し。変わっていないと言えないので、開き直す
    expect((await s.collect(a)).status).toBe("ok")
    expect(opens(s, a)).toBe(2)
    // 基準が進んでいるので、変更を求められる
    expect((await s.collect(a)).status).toBe("ok")
    expect(opens(s, a)).toBe(2)
    s.write("b.txt", "BREAK")
    expect(codes(await s.collect(a))).toEqual(["DEP"])
  })

  test("開き直しても通知が届かなければ、古い診断を返さず、status が undetermined になる", async () => {
    const s = setup([...ARGS, "--diag-only-first=1"], QUICK)
    const a = s.write("a.txt", "use b.txt")
    s.write("b.txt", "ok")
    expect((await s.collect(a)).status).toBe("ok")
    s.write("b.txt", "BREAK")
    const r = await s.collect(a)
    expect(r.status).toBe("undetermined")
    expect(r.diagnostics).toEqual([])
  })
})

describe("想定しない応答", () => {
  test("U+2028 を含む大きな文書の多数の位置を、文書を1回だけ走査して直す", () => {
    const lines = Array.from({ length: 20000 }, (_, i) => `ERR ${i}`)
    const text = `${String.fromCodePoint(0x2028)}\n${lines.join("\n")}`
    const began = performance.now()
    const map = tsPositionMapper(text)
    const results = lines.map((_, i) => map(i + 3, 1))
    // 位置ごとに文書を走査すると、2万行×2万回で、分の単位になる。桁の違いを見る
    expect(performance.now() - began).toBeLessThan(5000)
    // tsserver の3行目は、こちらの2行目(0始まりで1)
    expect(results[0]).toEqual({ line: 1, character: 0 })
    expect(results[19999]).toEqual({ line: 20000, character: 0 })
    expect(map(3, 1)).toEqual(fromTsPosition(text, 3, 1))
  })

  test("長い1行に多数の診断があっても、すぐに終わる", async () => {
    const s = setup(["--diag=static"])
    const line = "y".repeat(1_000_000)
    const file = s.write("a.txt", line)
    const elapsed = await s.withDoc(file, async (doc) => {
      const items = Array.from({ length: 5000 }, (_, i) => ({
        range: { start: { line: 0, character: line.length - i } },
        message: "m"
      }))
      const began = performance.now()
      const list = fromLspAll(doc, items)
      expect(list).toHaveLength(5000)
      // 渡した順のまま返る。先頭は行末、末尾は行末から4999文字前
      expect(list[0].column).toBe(line.length + 1)
      expect(list[4999].column).toBe(line.length - 4999 + 1)
      return performance.now() - began
    })
    // 位置ごとに行の先頭から数えると、5000×100万文字で、分の単位になる。桁の違いを見る
    expect(elapsed).toBeLessThan(5000)
  })

  test("言語サーバーが先に終了していたら、通知を待たずに失敗する", async () => {
    // 2回目の通知は届かない。今の内容の通知を、受け取っていない状態にする
    const s = setup(["--diag=push", "--diag-only-first=1"])
    const file = s.write("a.txt", "ERR")
    await s.collect(file)
    fs.writeFileSync(file, "ERR\nERR")
    // 外側の呼び出しは、言語サーバーの終了で、内側の処理より先に失敗する。内側の処理が終わるのを、別に待つ。
    // 待たずに外側の結果だけを見ると、内側が何をしても、期待が通ってしまう
    let inner: Promise<{ waits: number[]; failed: boolean }> | undefined
    await s
      .withDoc(file, (doc) => {
        inner = (async () => {
          process.kill(doc.server.pid, "SIGKILL")
          await until(() => doc.server.hasExited)
          const waits = recordWaits(doc)
          const failed = await s.diagnostics
            .collect(doc, { remainingMs: T.pushBudgetMs })
            .then(
              () => false,
              () => true
            )
          return { waits, failed }
        })()
        return inner
      })
      .catch((e) => e)
    expect(await inner).toEqual({ waits: [], failed: true })
  })

  test("言語サーバーが終了していても、今の内容の通知を受け取り済みなら、後続を待たずに、それを返す", async () => {
    // 終了した言語サーバーからは、後続の通知が届かない。受け取り済みの通知は、今の内容に対するものである
    const s = setup(["--diag=push"])
    const file = s.write("a.txt", "ERR")
    await s.collect(file)
    let inner: Promise<{ waits: number[]; count: number }> | undefined
    await s
      .withDoc(file, (doc) => {
        inner = (async () => {
          process.kill(doc.server.pid, "SIGKILL")
          await until(() => doc.server.hasExited)
          const waits = recordWaits(doc)
          // この呼び出しの同期で、ほかの文書を送った場面にする
          const result = await s.diagnostics.collect(
            { ...doc, sync: { ...doc.sync, sentAny: true } },
            { remainingMs: T.pushBudgetMs }
          )
          return { waits, count: result.diagnostics.length }
        })()
        return inner
      })
      .catch((e) => e)
    expect(await inner).toEqual({ waits: [], count: 1 })
  })

  test("severity と category が toString などでも、error として扱う", async () => {
    const s = setup(["--diag=static"])
    const file = s.write("a.txt", "x")
    const result = await s.withDoc(file, async (doc) =>
      fromLsp(doc, {
        range: { start: { line: 0, character: 0 } },
        message: "m",
        severity: "toString"
      })
    )
    expect(result.severity).toBe("error")
  })

  test("負・小数・無限大の位置は、0以上の整数に丸める", async () => {
    const s = setup(["--diag=static"])
    const file = s.write("a.txt", "x")
    const at = (line: number, character: number) =>
      s.withDoc(file, async (doc) => {
        const d = fromLsp(doc, {
          range: { start: { line, character } },
          message: "m"
        })
        return [d.line, d.column]
      })
    expect(await at(-5, -3)).toEqual([1, 1])
    expect(await at(1.7, 0.9)).toEqual([2, 1])
    for (const [line, column] of [
      await at(Number.POSITIVE_INFINITY, Number.NaN),
      await at(1e308, 1e308)
    ]) {
      expect(Number.isSafeInteger(line)).toBe(true)
      expect(Number.isSafeInteger(column)).toBe(true)
    }
  })
})

describe("prime", () => {
  /** 順3のテスト用。登録を待つ間に通知が届くと、待ちの有無を見分けられない */
  const push = (pushWaitMs: number): Timings => ({
    ...T,
    registrationMs: 20,
    pushWaitMs,
    pushBudgetMs: 5000
  })
  const prime = (
    s: ReturnType<typeof setup>,
    file: string,
    remainingMs = 5000
  ) =>
    s.withDoc(file, async (doc) => {
      const budget = { remainingMs }
      const waits = recordWaits(doc)
      const began = performance.now()
      const result = await s.diagnostics.prime(doc, budget)
      return { ...result, elapsed: performance.now() - began, budget, waits }
    })

  test("順1で診断を要求し、結果を捨てる", async () => {
    const s = setup(["--diag=static"])
    const result = await prime(s, s.write("a.txt", "ERR"))
    expect(result).toMatchObject({ method: "pull", ready: true })
    expect(s.received("textDocument/diagnostic")).toHaveLength(1)
  })

  test("順2で診断を要求する", async () => {
    const s = setup(["--diag=tsserver"])
    const result = await prime(s, s.write("a.txt", "ERR"))
    expect(result).toMatchObject({ method: "tsserver", ready: true })
    expect(s.received("workspace/executeCommand")).toHaveLength(3)
  })

  test("順1の診断の要求が失敗しても、例外を投げない", async () => {
    const replies = path.join(mkdir(), "replies.json")
    fs.writeFileSync(
      replies,
      JSON.stringify({
        "textDocument/diagnostic": [
          { error: { code: -32603, message: "boom" } }
        ]
      })
    )
    const s = setup(["--diag=static", `--replies=${replies}`])
    const result = await prime(s, s.write("a.txt", "ERR"))
    expect(result).toMatchObject({ method: "pull", ready: false })
  })

  test("順3で文書を初めて開いた呼び出しでは、最初の通知を待つ", async () => {
    const s = setup(["--diag=push", "--diag-delay=300"], push(2000))
    const result = await prime(s, s.write("a.txt", "ERR"))
    expect(result).toMatchObject({ method: "push", ready: true })
    expect(result.elapsed).toBeGreaterThanOrEqual(250)
  })

  test("順3で通知が届かなければ、開き直さずに ready を偽にする", async () => {
    const s = setup(["--diag=push", "--diag-delay=5000"], push(150))
    const file = s.write("a.txt", "ERR")
    const result = await prime(s, file)
    expect(result).toMatchObject({ method: "push", ready: false })
    expect(result.elapsed).toBeGreaterThanOrEqual(130)
    // 待ちに渡す上限は、pushWaitMs(150)を超えない。開き直して待ち直さない
    expect(result.waits.length).toBeGreaterThan(0)
    expect(Math.max(...result.waits)).toBeLessThanOrEqual(150)
    // 待ちを繰り返しても、上限の合計は、pushWaitMs を超えない。タイマーが早く起きた分の余裕を持たせる
    expect(result.waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(
      190
    )
    expect(result.budget.remainingMs).toBeLessThanOrEqual(5000 - 130)
    expect(s.received("textDocument/didClose")).toHaveLength(0)
    // 開いたままの文書では、待たない
    const again = await prime(s, file)
    expect(again).toMatchObject({ method: "push", ready: true })
    expect(again.waits).toEqual([])
  })

  test("順3の待ちの途中で言語サーバーが終了したら、エラーにする", async () => {
    const s = setup(["--diag=push", "--diag-delay=5000"], push(2000))
    const file = s.write("a.txt", "ERR")
    // 外側の呼び出しは、言語サーバーの終了で、内側の prime より先に失敗する。内側の結果を、別に待つ。
    // 外側のエラーだけを見ると、prime が何を返しても、期待が通ってしまう
    let inner: Promise<{ rejected: string } | { resolved: unknown }> | undefined
    await s
      .withDoc(file, (doc) => {
        setTimeout(() => process.kill(doc.server.pid, "SIGKILL"), 80)
        inner = s.diagnostics.prime(doc, { remainingMs: 5000 }).then(
          (resolved) => ({ resolved }),
          (e: unknown) => ({ rejected: String(e) })
        )
        return inner
      })
      .catch((e: unknown) => e)
    expect(await inner).toEqual({
      rejected: expect.stringContaining("終了した")
    })
  })
})
