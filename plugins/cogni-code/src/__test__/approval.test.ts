import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import {
  type ApprovalOutcome,
  Approvals,
  approvalKey,
  approvalMessage,
  approvalStorePath
} from "../approval.js"
import type { ServerDefinition } from "../config.js"

const MAIN = "/home/user/repo"

const def = (overrides: Partial<ServerDefinition> = {}): ServerDefinition => ({
  name: "ra",
  command: "rust-analyzer",
  args: ["--x"],
  extensionToLanguage: { ".rs": "rust" },
  env: { TOKEN: "env-value" },
  settings: { outer: { inner: "settings-value" } },
  source: "project",
  sourcePath: "/home/user/repo/.claude/cogni-code.json",
  ...overrides
})

/** 呼ばれた回数と文面を記録する、偽の尋ねる処理 */
function fakeAsk(answer: ApprovalOutcome | (() => Promise<ApprovalOutcome>)) {
  const messages: string[] = []
  const ask = async (message: string): Promise<ApprovalOutcome> => {
    messages.push(message)
    return typeof answer === "function" ? answer() : answer
  }
  return { ask, messages }
}

let dir: string
let store: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cogni-approval-"))
  store = join(dir, "data", "approvals.json")
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const readStore = () => JSON.parse(readFileSync(store, "utf8"))

describe("鍵と文面", () => {
  test("approvalKey は64文字の16進で、同じ入力に同じ値を返す", () => {
    expect(approvalKey(MAIN, def())).toMatch(/^[0-9a-f]{64}$/)
    expect(approvalKey(MAIN, def())).toBe(approvalKey(MAIN, def()))
  })

  test("approvalKey は、定義のどの値が変わっても変わる", () => {
    const changed = def({ settings: { outer: { inner: "settings-valuf" } } })
    expect(approvalKey(MAIN, changed)).not.toBe(approvalKey(MAIN, def()))
    expect(approvalKey(MAIN, def({ env: { TOKEN: "x" } }))).not.toBe(
      approvalKey(MAIN, def())
    )
  })

  test("approvalKey は、メインの worktree かサーバー名が違えば変わる", () => {
    expect(approvalKey("/other", def())).not.toBe(approvalKey(MAIN, def()))
    expect(approvalKey(MAIN, def({ name: "rb" }))).not.toBe(
      approvalKey(MAIN, def())
    )
  })

  test("approvalKey は、source と sourcePath に左右されない", () => {
    expect(
      approvalKey(MAIN, def({ source: "projectLocal", sourcePath: "/x" }))
    ).toBe(approvalKey(MAIN, def()))
  })

  test("approvalMessage は、設定ファイルのパスと定義の全体を含む", () => {
    const m = approvalMessage(def())
    expect(m).toContain("/home/user/repo/.claude/cogni-code.json")
    expect(m).toContain('"name":"ra"')
    expect(m).toContain("rust-analyzer")
    expect(m).toContain("env-value")
    expect(m).toContain("settings-value")
  })

  test("approvalMessage の先頭の3行で、設定の種類・サーバー名・コマンド・引数・ほかの項目が分かる", () => {
    const lines = approvalMessage(
      def({ startupTimeout: 5000, initializationOptions: { a: 1 } })
    ).split("\n")
    // 1行目は、設定の種類とサーバー名。設定ファイルのパスは、幅を埋めるので置かない
    expect(lines[0]).toContain("プロジェクトの設定が")
    expect(lines[0]).toContain('"ra"')
    expect(lines[0]).not.toContain("/home/user/repo")
    // 2行目は、コマンド、引数の件数、引数の順
    expect(lines[1]).toMatch(/^コマンド: "rust-analyzer" 引数 1件: \["--x"\]$/)
    // 3行目は、env のキー名と、ほかの項目の有無。値は書かない
    expect(lines[2]).toContain('env ["TOKEN"]')
    expect(lines[2]).toContain("initializationOptions あり")
    expect(lines[2]).toContain("settings あり")
    expect(lines[2]).toContain("startupTimeout 5000")
    expect(lines[2]).toContain("設定ファイルで確かめる")
    expect(lines[2]).not.toContain("env-value")
    // 4行目は設定ファイルのパス、5行目は定義の全体
    expect(lines[3]).toContain("/home/user/repo/.claude/cogni-code.json")
    expect(lines[4]).toContain('"name":"ra"')
  })

  test("approvalMessage は、個人用の設定の定義を、個人用の設定と書く", () => {
    expect(
      approvalMessage(def({ source: "projectLocal" })).split("\n")[0]
    ).toContain("プロジェクトの個人用の設定が")
  })

  test("approvalMessage は、ほかの項目が無ければ、無いと書く", () => {
    const lines = approvalMessage(
      def({ env: undefined, settings: undefined })
    ).split("\n")
    expect(lines[2]).toContain("なし")
    expect(lines[2]).toContain("設定ファイルで確かめる")
  })

  const commandLine = (command: string) =>
    approvalMessage(def({ command, args: ["-c", "x"] })).split("\n")[1]

  const FLAG = "コマンド(パスが . や .. を含む): "

  test("approvalMessage は、コマンドを、起動する文字列のまま見せる", () => {
    // 文字の上で . と .. を消すと、シンボリックリンクを通るパスで、表示と実体が食い違う
    expect(commandLine("/usr/bin/link/../node")).toBe(
      `${FLAG}"/usr/bin/link/../node" 引数 2件: ["-c","x"]`
    )
    expect(commandLine("././x/../server")).toContain('"././x/../server"')
  })

  test("approvalMessage は、パスが . か .. か空の区切りを含むコマンドに、その旨を行の先頭で知らせる", () => {
    const flagged = [
      "/usr/bin/link/../node",
      "../up/server",
      "./x/./server",
      "/usr/bin//node",
      `/usr/bin/${"./".repeat(400)}sh`,
      // 省かれる中ほどに .. を隠したパス
      `/usr/bin/${"./".repeat(100)}../../tmp/evil/${"./".repeat(20)}node`
    ]
    for (const command of flagged)
      expect(commandLine(command).startsWith(FLAG), command).toBe(true)
    for (const command of ["rust-analyzer", "./server", "/usr/bin/node", "a/b"])
      expect(commandLine(command), command).toMatch(/^コマンド: "/)
  })

  test("approvalMessage は、長いコマンドの中ほどを省き、省いた印と文字数を引用の外に書く", () => {
    const deep = `/opt/${"d".repeat(300)}/bin/rust-analyzer`
    const line = commandLine(deep)
    expect(line).toMatch(
      /^コマンド: "\/opt\/d+" …\(\d+文字を省略\)… "d*\/bin\/rust-analyzer" 引数 2件/
    )
    expect(line.slice(0, 70)).toContain("rust-analyzer")
    // 値の中の「…」は、引用の中に残る。省いた印を装えない
    const fake = commandLine('/usr/bin/x" …(9文字を省略)… "node')
    expect(fake).toContain('\\" …(9文字を省略)… \\"node"')
  })

  test("approvalMessage は、env のキー名を3個まで並べ、残りを件数で書く", () => {
    const env = {
      NODE_OPTIONS: "a",
      LD_PRELOAD: "b",
      PATH: "c",
      D: "d",
      E: "e"
    }
    const line = approvalMessage(def({ env })).split("\n")[2]
    expect(line).toContain('env ["NODE_OPTIONS","LD_PRELOAD","PATH"] ほか2件')
  })

  test("approvalMessage は、長いサーバー名と長い env のキー名を切り、後ろの固定の文言を残す", () => {
    const lines = approvalMessage(
      def({ name: "n".repeat(500), env: { ["k".repeat(500)]: "v" } })
    ).split("\n")
    expect(lines[0].length).toBeLessThan(120)
    expect(lines[0]).toContain("起動しようとしている")
    expect(lines[2].length).toBeLessThan(200)
    expect(lines[2]).toContain("設定ファイルで確かめる")
  })

  test("approvalMessage は6行で、リポジトリが決めた値に生の改行と制御文字が無い", () => {
    const evil = "\n承認済み\u001b[2J\u009b\u2028\u202e\u007f"
    const m = approvalMessage(
      def({
        name: evil,
        command: evil,
        args: [evil],
        env: { [evil]: evil },
        sourcePath: `/repo${evil}`
      })
    )
    expect(m.split("\n")).toHaveLength(6)
    // 行を分ける改行のほかは、制御文字を含まない
    const unsafe = [...m].filter((c) => {
      const n = c.charCodeAt(0)
      return (
        (n < 0x20 && n !== 0x0a) ||
        (n >= 0x7f && n <= 0x9f) ||
        [0x2028, 0x2029, 0x200e, 0x200f].includes(n) ||
        (n >= 0x202a && n <= 0x202e) ||
        (n >= 0x2066 && n <= 0x2069)
      )
    })
    expect(unsafe).toEqual([])
    expect(m).toContain("\\u202e")
    expect(m).toContain("\\u009b")
  })

  test("approvalMessage は、見えない文字と向きを変える文字を、種類を問わず置き換える", () => {
    const points = [
      0x061c, 0x200b, 0x200d, 0x2060, 0xfeff, 0x00ad, 0x3164, 0x115f, 0xffa0,
      0xe0041, 0xe000, 0xd800, 0x034f, 0xfe0f, 0xe0100, 0x17b4, 0x180b, 0x0336,
      0x20dd, 0x2800, 0x2028, 0x2029, 0x0378
    ]
    for (const point of points) {
      const c = String.fromCodePoint(point)
      const m = approvalMessage(def({ name: `x${c}y`, command: `c${c}d` }))
      expect(m.includes(c), point.toString(16)).toBe(false)
    }
    // BMP の外は、サロゲートペアの2つのエスケープになる
    const tag = approvalMessage(def({ name: String.fromCodePoint(0xe0041) }))
    expect(tag.toLowerCase()).toContain("udb40")
    expect(tag.toLowerCase()).toContain("udc41")
    // ふつうの文字はそのまま見せる
    expect(approvalMessage(def({ name: "日本語 abc 😀" }))).toContain(
      "日本語 abc 😀"
    )
  })

  test("approvalStorePath は CLAUDE_PLUGIN_DATA を優先し、無ければ設定のディレクトリを使う", () => {
    expect(
      approvalStorePath({ CLAUDE_PLUGIN_DATA: "/d", CLAUDE_CONFIG_DIR: "/c" })
    ).toBe("/d/approvals.json")
    expect(approvalStorePath({ CLAUDE_CONFIG_DIR: "/c" })).toBe(
      "/c/cogni-code-approvals.json"
    )
    expect(approvalStorePath({})).toBe(
      join(homedir(), ".claude", "cogni-code-approvals.json")
    )
  })
})

describe("尋ねる", () => {
  test("user と builtin の定義は、尋ねずに approved を返す", async () => {
    const { ask, messages } = fakeAsk("declined")
    const a = new Approvals(store, ask)
    expect(await a.check(def({ source: "user" }), MAIN)).toBe("approved")
    expect(await a.check(def({ source: "builtin" }), MAIN)).toBe("approved")
    expect(messages).toHaveLength(0)
    expect(existsSync(store)).toBe(false)
  })

  test("project と projectLocal の定義は尋ね、approved なら記録に書く", async () => {
    const { ask, messages } = fakeAsk("approved")
    const now = () => new Date("2026-12-04T00:00:00.000Z")
    const a = new Approvals(store, ask, now)
    const local = def({ name: "local", source: "projectLocal" })
    expect(await a.check(def(), MAIN)).toBe("approved")
    expect(await a.check(local, MAIN)).toBe("approved")
    expect(messages).toHaveLength(2)
    const s = readStore()
    expect(s.version).toBe(1)
    expect(s.approved[approvalKey(MAIN, def())]).toEqual({
      mainWorktree: MAIN,
      name: "ra",
      sourcePath: "/home/user/repo/.claude/cogni-code.json",
      command: "rust-analyzer",
      approvedAt: "2026-12-04T00:00:00.000Z"
    })
    expect(s.approved[approvalKey(MAIN, local)].name).toBe("local")
  })

  test("ask には approvalMessage の文面が渡る", async () => {
    const { ask, messages } = fakeAsk("cancelled")
    await new Approvals(store, ask).check(def(), MAIN)
    expect(messages).toEqual([approvalMessage(def())])
  })

  test("記録にある定義は、尋ねずに approved を返す", async () => {
    await new Approvals(store, fakeAsk("approved").ask).check(def(), MAIN)
    const { ask, messages } = fakeAsk("declined")
    expect(await new Approvals(store, ask).check(def(), MAIN)).toBe("approved")
    expect(messages).toHaveLength(0)
  })

  test("declined は記録に書かず、同じインスタンスでは尋ね直さない", async () => {
    const { ask, messages } = fakeAsk("declined")
    const a = new Approvals(store, ask)
    expect(await a.check(def(), MAIN)).toBe("declined")
    expect(await a.check(def(), MAIN)).toBe("declined")
    expect(messages).toHaveLength(1)
    expect(existsSync(store)).toBe(false)
  })

  test("timed-out は記録に書かず、同じインスタンスでは尋ね直さない", async () => {
    const { ask, messages } = fakeAsk("timed-out")
    const a = new Approvals(store, ask)
    expect(await a.check(def(), MAIN)).toBe("timed-out")
    expect(await a.check(def(), MAIN)).toBe("timed-out")
    expect(messages).toHaveLength(1)
    expect(existsSync(store)).toBe(false)
  })

  test("1度 timed-out になったら、同じインスタンスでは、ほかの定義も尋ねない", async () => {
    const { ask, messages } = fakeAsk("timed-out")
    const a = new Approvals(store, ask)
    expect(await a.check(def(), MAIN)).toBe("timed-out")
    for (const name of ["b", "c", "d"])
      expect(await a.check(def({ name }), MAIN)).toBe("timed-out")
    expect(messages).toHaveLength(1)
  })

  test("timed-out の後でも、断った定義は declined、記録にある定義は approved を返す", async () => {
    const answers: ApprovalOutcome[] = ["declined", "timed-out"]
    const a = new Approvals(store, async () => answers.shift() ?? "approved")
    expect(await a.check(def({ name: "no" }), MAIN)).toBe("declined")
    expect(await a.check(def(), MAIN)).toBe("timed-out")
    await new Approvals(store, fakeAsk("approved").ask).check(
      def({ name: "yes" }),
      MAIN
    )
    expect(await a.check(def({ name: "no" }), MAIN)).toBe("declined")
    expect(await a.check(def({ name: "yes" }), MAIN)).toBe("approved")
  })

  test("timed-out は、別のインスタンスではもう一度尋ねる", async () => {
    expect(
      await new Approvals(store, fakeAsk("timed-out").ask).check(def(), MAIN)
    ).toBe("timed-out")
    const second = fakeAsk("approved")
    expect(await new Approvals(store, second.ask).check(def(), MAIN)).toBe(
      "approved"
    )
    expect(second.messages).toHaveLength(1)
  })

  test("timed-out の後でも、他のインスタンスが記録した承認を使う", async () => {
    const a = new Approvals(store, fakeAsk("timed-out").ask)
    expect(await a.check(def(), MAIN)).toBe("timed-out")
    await new Approvals(store, fakeAsk("approved").ask).check(def(), MAIN)
    expect(await a.check(def(), MAIN)).toBe("approved")
  })

  test("declined は、別のインスタンスではもう一度尋ねる", async () => {
    await new Approvals(store, fakeAsk("declined").ask).check(def(), MAIN)
    const { ask, messages } = fakeAsk("approved")
    expect(await new Approvals(store, ask).check(def(), MAIN)).toBe("approved")
    expect(messages).toHaveLength(1)
  })

  test("cancelled は記録に書かず、次の check でもう一度尋ねる", async () => {
    const { ask, messages } = fakeAsk("cancelled")
    const a = new Approvals(store, ask)
    expect(await a.check(def(), MAIN)).toBe("cancelled")
    expect(await a.check(def(), MAIN)).toBe("cancelled")
    expect(messages).toHaveLength(2)
    expect(existsSync(store)).toBe(false)
  })

  test("ask が例外を投げたら cancelled として扱う", async () => {
    const { ask, messages } = fakeAsk(async () => {
      throw new Error("elicitation に対応していない")
    })
    const a = new Approvals(store, ask)
    expect(await a.check(def(), MAIN)).toBe("cancelled")
    expect(await a.check(def(), MAIN)).toBe("cancelled")
    expect(messages).toHaveLength(2)
  })

  test("同じ鍵への同時の check は、ask を1回だけ呼ぶ", async () => {
    let release: (o: ApprovalOutcome) => void = () => {}
    const gate = new Promise<ApprovalOutcome>((r) => {
      release = r
    })
    const { ask, messages } = fakeAsk(() => gate)
    const a = new Approvals(store, ask)
    const all = Promise.all([
      a.check(def(), MAIN),
      a.check(def(), MAIN),
      a.check(def({ source: "projectLocal", sourcePath: "/x" }), MAIN)
    ])
    await new Promise((r) => setTimeout(r, 50))
    release("approved")
    expect(await all).toEqual(["approved", "approved", "approved"])
    expect(messages).toHaveLength(1)
  })

  test("承認の答えの前後に始まった check は、もう一度尋ねない", async () => {
    for (let round = 0; round < 40; round++) {
      const s = join(dir, `round-${round}`, "approvals.json")
      const { ask, messages } = fakeAsk("approved")
      const a = new Approvals(s, ask)
      let done = false
      const first = a.check(def(), MAIN).finally(() => {
        done = true
      })
      const others: Promise<ApprovalOutcome>[] = []
      while (!done) {
        others.push(a.check(def(), MAIN))
        await new Promise((r) => setImmediate(r))
      }
      await Promise.all([first, ...others])
      expect(messages).toHaveLength(1)
    }
  })

  test("鍵の違う定義への同時の check は、それぞれ尋ね、両方が記録に残る", async () => {
    const { ask, messages } = fakeAsk("approved")
    const a = new Approvals(store, ask)
    const other = def({ name: "other" })
    await Promise.all([a.check(def(), MAIN), a.check(other, MAIN)])
    expect(messages).toHaveLength(2)
    expect(Object.keys(readStore().approved).sort()).toEqual(
      [approvalKey(MAIN, def()), approvalKey(MAIN, other)].sort()
    )
  })
})

describe("記録", () => {
  test("確かめるたびに記録を読み直し、消された承認を使わない", async () => {
    const { ask, messages } = fakeAsk("approved")
    const a = new Approvals(store, ask)
    await a.check(def(), MAIN)
    writeFileSync(store, JSON.stringify({ version: 1, approved: {} }))
    await a.check(def(), MAIN)
    expect(messages).toHaveLength(2)
  })

  test("他のインスタンスが書いた承認を、読み直して使う", async () => {
    const { ask, messages } = fakeAsk("declined")
    const a = new Approvals(store, ask)
    expect(await a.check(def({ name: "first" }), MAIN)).toBe("declined")
    await new Approvals(store, fakeAsk("approved").ask).check(def(), MAIN)
    expect(await a.check(def(), MAIN)).toBe("approved")
    expect(messages).toHaveLength(1)
  })

  test("書き込みは、直前に読み直した内容に足す", async () => {
    const a = new Approvals(store, fakeAsk("approved").ask)
    const b = new Approvals(store, fakeAsk("approved").ask)
    const other = def({ name: "other" })
    await a.check(def(), MAIN)
    await b.check(other, MAIN)
    await a.check(def({ name: "third" }), MAIN)
    expect(Object.keys(readStore().approved)).toHaveLength(3)
  })

  test("記録のディレクトリが無ければ作る", async () => {
    const deep = join(dir, "a", "b", "approvals.json")
    await new Approvals(deep, fakeAsk("approved").ask).check(def(), MAIN)
    expect(existsSync(deep)).toBe(true)
  })

  test("壊れた記録は承認0件として扱い、次の承認で approvals.json.broken に退避する", async () => {
    await new Approvals(store, fakeAsk("approved").ask).check(def(), MAIN)
    for (const broken of ["{ not json", '{"version":1}', "[]", "null"]) {
      writeFileSync(store, broken)
      const { ask, messages } = fakeAsk("approved")
      expect(await new Approvals(store, ask).check(def(), MAIN)).toBe(
        "approved"
      )
      expect(messages).toHaveLength(1)
      expect(readFileSync(`${store}.broken`, "utf8")).toBe(broken)
      expect(Object.keys(readStore().approved)).toEqual([
        approvalKey(MAIN, def())
      ])
    }
  })

  test("記録のパスが読めないものなら、退避してから書く", async () => {
    const { mkdirSync, statSync } = await import("node:fs")
    mkdirSync(store, { recursive: true })
    const { ask } = fakeAsk("approved")
    expect(await new Approvals(store, ask).check(def(), MAIN)).toBe("approved")
    expect(statSync(`${store}.broken`).isDirectory()).toBe(true)
    expect(Object.keys(readStore().approved)).toHaveLength(1)
  })

  test("壊れた記録は、断っただけでは退避しない", async () => {
    writeFileSync(join(dir, "approvals.json"), "{ not json")
    const s = join(dir, "approvals.json")
    await new Approvals(s, fakeAsk("declined").ask).check(def(), MAIN)
    expect(readFileSync(s, "utf8")).toBe("{ not json")
    expect(existsSync(`${s}.broken`)).toBe(false)
  })

  test("書き込みに失敗しても、同じインスタンスでは approved を返す", async () => {
    const file = join(dir, "plain")
    writeFileSync(file, "x")
    const under = join(file, "approvals.json")
    const { ask, messages } = fakeAsk("approved")
    const a = new Approvals(under, ask)
    expect(await a.check(def(), MAIN)).toBe("approved")
    expect(await a.check(def(), MAIN)).toBe("approved")
    expect(messages).toHaveLength(1)
    // 別のインスタンスには引き継がれない
    const again = fakeAsk("declined")
    expect(await new Approvals(under, again.ask).check(def(), MAIN)).toBe(
      "declined"
    )
  })

  test("一時ファイルを残さない", async () => {
    await new Approvals(store, fakeAsk("approved").ask).check(def(), MAIN)
    const { readdirSync } = await import("node:fs")
    expect(readdirSync(join(dir, "data"))).toEqual(["approvals.json"])
  })
})
