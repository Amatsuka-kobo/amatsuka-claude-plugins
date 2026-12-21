import { afterEach, describe, expect, test, vi } from "bun:test"
import { EventEmitter } from "node:events"
import { taskkillCommand, taskkillPath, WindowsTreeKill } from "../tree-kill.js"

describe("taskkillPath", () => {
  test("SystemRoot の下の System32 の taskkill.exe を指す", () => {
    expect(taskkillPath({ SystemRoot: "D:\\Win" })).toBe(
      "D:\\Win\\System32\\taskkill.exe"
    )
    expect(taskkillPath({ SystemRoot: "c:/windows" })).toBe(
      "c:\\windows\\System32\\taskkill.exe"
    )
  })

  test("SystemRoot がドライブから始まる絶対パスでなければ、既定の場所を使う", () => {
    const fallback = "C:\\Windows\\System32\\taskkill.exe"
    for (const root of [
      undefined,
      "",
      "Windows",
      ".\\Windows",
      "\\Windows",
      "..\\x",
      // ドライブだけを指す形は、そのドライブのカレントディレクトリから探される
      "C:",
      "C:foo",
      // 途中にドライブの形がある相対パス
      "x\\C:\\y",
      "\\\\server\\share",
      " C:\\Windows"
    ])
      expect(taskkillPath({ SystemRoot: root })).toBe(fallback)
  })
})

describe("taskkillCommand", () => {
  test("pid のプロセスと、その子プロセスを、強制的に終了する引数を作る", () => {
    const command = taskkillCommand(4242, { SystemRoot: "C:\\Windows" })
    expect(command.file).toBe("C:\\Windows\\System32\\taskkill.exe")
    expect(command.args).toEqual(["/pid", "4242", "/T", "/F"])
    // シェルを経由せず、標準入出力を持たせず、ウィンドウを出さない
    expect(command.options).toEqual({ stdio: "ignore", windowsHide: true })
  })
})

/** 偽の taskkill。終了とエラーを、テストから起こす */
class FakeKiller extends EventEmitter {
  killed = 0
  unref(): void {}
  kill(): boolean {
    this.killed++
    return true
  }
}

// 時計を止めたテストの後で、時計を戻す
afterEach(() => {
  vi.useRealTimers()
})

/** 偽の言語サーバーのプロセスと、起動した偽の taskkill を持つ */
function setup(
  options: { pid?: number; launchThrows?: boolean; timeoutMs?: number } = {}
) {
  const state = { exited: false, killed: 0 }
  const launched: { pid: number; killer: FakeKiller }[] = []
  const target = {
    pid: "pid" in options ? options.pid : 4242,
    kill: () => {
      state.killed++
      return true
    }
  }
  const tree = new WindowsTreeKill(
    target,
    () => state.exited,
    options.timeoutMs ?? 60_000,
    (pid) => {
      if (options.launchThrows) throw new Error("spawn EINVAL")
      const killer = new FakeKiller()
      launched.push({ pid, killer })
      return killer
    }
  )
  return { state, launched, tree }
}

describe("WindowsTreeKill", () => {
  test("言語サーバーの pid で、taskkill を起動する", () => {
    const s = setup()
    s.tree.kill()
    expect(s.launched.map((l) => l.pid)).toEqual([4242])
    expect(s.state.killed).toBe(0)
  })

  test("taskkill が動いている間は、もう1つを起動しない。言語サーバーも直接は止めない", () => {
    // 2つ目が動き出す前に、1つ目が言語サーバーを止めると、pid が空く。
    // 言語サーバーを先に止めると、taskkill が子プロセスをたどれない
    const s = setup()
    s.tree.kill()
    s.tree.kill()
    s.tree.kill()
    expect(s.launched).toHaveLength(1)
    expect(s.state.killed).toBe(0)
  })

  test("taskkill が成功で終わった後は、もう1度起動できる", () => {
    const s = setup()
    s.tree.kill()
    s.launched[0].killer.emit("exit", 0)
    expect(s.state.killed).toBe(0)
    s.tree.kill()
    expect(s.launched).toHaveLength(2)
  })

  test("taskkill が失敗で終わったら、言語サーバーのプロセスだけを止める", () => {
    for (const code of [1, 128, null]) {
      const s = setup()
      s.tree.kill()
      s.launched[0].killer.emit("exit", code)
      expect(s.state.killed).toBe(1)
      // 記録は消えていて、次の試みは taskkill を起動する
      s.tree.kill()
      expect(s.launched).toHaveLength(2)
    }
  })

  test("taskkill を起動できなければ、言語サーバーのプロセスだけを止める", () => {
    const failed = setup()
    failed.tree.kill()
    failed.launched[0].killer.emit("error", new Error("ENOENT"))
    expect(failed.state.killed).toBe(1)
    const thrown = setup({ launchThrows: true })
    expect(() => thrown.tree.kill()).not.toThrow()
    expect(thrown.state.killed).toBe(1)
    expect(thrown.launched).toHaveLength(0)
  })

  test("taskkill が上限の時間で終わらなければ、taskkill を止めて、言語サーバーのプロセスだけを止める", async () => {
    // 時計を止めて、上限の手前と、上限を過ぎた所を、決まった時刻で確かめる
    vi.useFakeTimers()
    const s = setup({ timeoutMs: 30 })
    s.tree.kill()
    vi.advanceTimersByTime(29)
    expect(s.state.killed).toBe(0)
    expect(s.launched[0].killer.killed).toBe(0)
    vi.advanceTimersByTime(2)
    expect(s.launched[0].killer.killed).toBe(1)
    expect(s.state.killed).toBe(1)
    // 記録は消えていて、次の試みは taskkill を起動する
    s.tree.kill()
    expect(s.launched).toHaveLength(2)
    // 打ち切った taskkill の、遅れた終了では、もう1度は止めない
    s.launched[0].killer.emit("exit", null)
    expect(s.state.killed).toBe(1)
  })

  test("taskkill が上限の時間より前に終われば、打ち切らない", async () => {
    vi.useFakeTimers()
    const s = setup({ timeoutMs: 30 })
    s.tree.kill()
    s.launched[0].killer.emit("exit", 0)
    vi.advanceTimersByTime(1000)
    expect(s.launched[0].killer.killed).toBe(0)
    expect(s.state.killed).toBe(0)
  })

  test("言語サーバーが終了した後は、taskkill を起動せず、プロセスも止めない", () => {
    // 終了した後の pid を、別のプロセスが使っているかもしれない
    const s = setup()
    s.state.exited = true
    s.tree.kill()
    expect(s.launched).toHaveLength(0)
    expect(s.state.killed).toBe(0)
  })

  test("taskkill の失敗が分かった時点で、言語サーバーが終了していれば、何もしない", () => {
    const s = setup()
    s.tree.kill()
    s.state.exited = true
    s.launched[0].killer.emit("exit", 1)
    expect(s.state.killed).toBe(0)
  })

  test("古い taskkill の遅れたイベントは、新しい taskkill の記録を消さない", () => {
    const s = setup()
    s.tree.kill()
    const first = s.launched[0].killer
    first.emit("exit", 0)
    s.tree.kill()
    // 1つ目の、遅れて届いたイベント
    first.emit("error", new Error("late"))
    s.tree.kill()
    expect(s.launched).toHaveLength(2)
  })

  test("taskkill が error を2度出しても、例外にならない", () => {
    const s = setup()
    s.tree.kill()
    const killer = s.launched[0].killer
    killer.emit("error", new Error("first"))
    expect(() => killer.emit("error", new Error("second"))).not.toThrow()
    expect(s.state.killed).toBe(1)
  })

  test("pid が無ければ、何もしない", () => {
    const s = setup({ pid: undefined })
    s.tree.kill()
    expect(s.launched).toHaveLength(0)
    expect(s.state.killed).toBe(0)
  })
})
