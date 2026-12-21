import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import {
  type ApprovalOutcome,
  Approvals,
  approvalKey,
  approvalMessage,
  approvalStorePath
} from "../approval.js"
import type { ServerDefinition } from "../config.js"
import { RM } from "./helpers/rm.js"
import { signal, sleep, until } from "./helpers/wait.js"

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
  rmSync(dir, RM)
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

  // 先頭の3行の、リポジトリが決められない部分。件数・有無・知らせを先に置き、値を最後に置く
  const LINE1 =
    /^承認の前に \.claude\/cogni-code(\.local)?\.json を確認。サーバー: /
  const LINE2 =
    /^引数 (\d+)件、(絶対パス|相対パス|場所の決まらないパス|名前\(node_modules\/\.bin か PATH\))(、\. や \.\. や \/\/ を含む)?。コマンド: /
  const LINE3 =
    /^env (\d+)件、settings (有|無)、initializationOptions (有|無)。キー: /
  // テストのパスは、Linux と macOS の形である。どの OS で実行しても、その規則で分類する
  const head3 = (overrides: Partial<ServerDefinition>) =>
    approvalMessage(def(overrides), false).split("\n").slice(0, 3)
  const commandLine = (command: string) => head3({ command })[1]
  /** 端末での桁数。ASCII のほかを2桁と数える */
  const width = (text: string) =>
    [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 0x80 ? 1 : 2), 0)

  test("approvalMessage の先頭の3行は、設定ファイルの名前・件数・有無・知らせを先に、値を後に置く", () => {
    const lines = head3({
      startupTimeout: 5000,
      initializationOptions: { a: 1 }
    })
    expect(lines[0]).toBe(
      '承認の前に .claude/cogni-code.json を確認。サーバー: "ra"'
    )
    expect(lines[1]).toBe(
      '引数 1件、名前(node_modules/.bin か PATH)。コマンド: "rust-analyzer" 引数: ["--x"]'
    )
    expect(lines[2]).toBe(
      'env 1件、settings 有、initializationOptions 有。キー: ["TOKEN"]'
    )
    const local = head3({ source: "projectLocal" })
    expect(local[0]).toContain(".claude/cogni-code.local.json を確認。")
    // null は、言語サーバーへ送るので、有ると書く
    expect(head3({ settings: null, initializationOptions: null })[2]).toContain(
      "settings 有、initializationOptions 有。"
    )
    const bare = head3({ env: undefined, settings: undefined })
    expect(bare[2]).toBe(
      "env 0件、settings 無、initializationOptions 無。キー: []"
    )
  })

  test("approvalMessage は、4行目から、設定ファイルのパス・定義の全体・承認の効果を置く", () => {
    const lines = approvalMessage(def()).split("\n")
    expect(lines[3]).toContain("/home/user/repo/.claude/cogni-code.json")
    expect(lines[4]).toContain('"name":"ra"')
    expect(lines[4]).toContain("env-value")
    expect(lines[5]).toContain("承認すると")
  })

  describe("Windows のコマンドの分類", () => {
    const kind = (command: string) => {
      const line = approvalMessage(def({ command }), true).split("\n")[1] ?? ""
      return /^引数 \d+件、(.*?)。コマンド: /.exec(line)?.[1]
    }
    const NAME = "名前(node_modules/.bin か PATH)"
    const UNFIXED = "場所の決まらないパス"
    const DOTS = "、. や .. や // を含む"

    test("\\ とドライブ文字も、パスとして分類する", () => {
      expect(kind("rust-analyzer")).toBe(NAME)
      expect(kind("rust-analyzer.exe")).toBe(NAME)
      expect(kind("C:\\tools\\ra.exe")).toBe("絶対パス")
      expect(kind("c:/tools/ra.exe")).toBe("絶対パス")
      expect(kind("\\\\host\\share\\ra.exe")).toBe("絶対パス")
      expect(kind("//host/share/ra.exe")).toBe("絶対パス")
      expect(kind(".\\bin\\ra.exe")).toBe("相対パス")
      expect(kind("bin\\ra.exe")).toBe("相対パス")
      expect(kind("bin/ra.exe")).toBe("相対パス")
    })

    test("コロンを含む文字列は、名前としない", () => {
      // ワークスペースの中のファイルの、別のデータの領域を指す
      expect(kind("ab:c")).toBe("相対パス")
      expect(kind("tool:x.exe")).toBe("相対パス")
    })

    test("ドライブかディレクトリが文字列で決まらないパスは、絶対パスとも相対パスともしない", () => {
      // そのドライブの、今のディレクトリから探す
      expect(kind("C:ra.exe")).toBe(UNFIXED)
      expect(kind("D:bin\\ra.exe")).toBe(UNFIXED)
      // 今のドライブのルートから探す
      expect(kind("\\tools\\ra.exe")).toBe(UNFIXED)
      expect(kind("/tools/ra.exe")).toBe(UNFIXED)
      // 1文字目が英字でないドライブの形。Windows がどう読むかを、確かめていない
      expect(kind("1:\\tools\\ra.exe")).toBe(UNFIXED)
      expect(kind("@:/tools/ra.exe")).toBe(UNFIXED)
      expect(kind("1:ra.exe")).toBe(UNFIXED)
      // 共有の名前が無い
      expect(kind("\\\\host")).toBe(UNFIXED)
      expect(kind("//host")).toBe(UNFIXED)
    })

    test(". や .. や区切りの重なりを、ルートの中でも見つける", () => {
      expect(kind("C:\\tools\\..\\evil\\ra.exe")).toBe(`絶対パス${DOTS}`)
      expect(kind("C:/tools/../ra.exe")).toBe(`絶対パス${DOTS}`)
      expect(kind("..\\up\\ra.exe")).toBe(`相対パス${DOTS}`)
      expect(kind(".\\x\\.\\ra.exe")).toBe(`相対パス${DOTS}`)
      expect(kind("C:\\tools\\\\ra.exe")).toBe(`絶対パス${DOTS}`)
      expect(kind("C:\\\\tools\\ra.exe")).toBe(`絶対パス${DOTS}`)
      expect(kind("C:.\\ra.exe")).toBe(`${UNFIXED}${DOTS}`)
      expect(kind("\\\\\\tools\\ra.exe")).toBe(`${UNFIXED}${DOTS}`)
      // 共有の名前とホストの名前の位置
      expect(kind("\\\\host\\..\\ra.exe")).toBe(`絶対パス${DOTS}`)
      expect(kind("\\\\..\\share\\ra.exe")).toBe(`絶対パス${DOTS}`)
      expect(kind("\\\\host\\.\\ra.exe")).toBe(`絶対パス${DOTS}`)
      // 文字の上で、共有の名前が空である
      expect(kind("\\\\host\\\\share\\ra.exe")).toBe(`${UNFIXED}${DOTS}`)
      expect(kind("\\\\host\\share\\..\\ra.exe")).toBe(`絶対パス${DOTS}`)
      // 省かれる中ほどに .. を隠した、共有のパス
      expect(kind(`\\\\${"h".repeat(30)}\\..\\${"y".repeat(30)}`)).toBe(
        `絶対パス${DOTS}`
      )
      // 機器の名前の空間の印(\\.\ と \\?\)は、. に数えない
      expect(kind("\\\\.\\C:\\tools\\ra.exe")).toBe("絶対パス")
      expect(kind("\\\\?\\C:\\tools\\ra.exe")).toBe("絶対パス")
      expect(kind("\\\\?\\C:\\tools\\..\\ra.exe")).toBe(`絶対パス${DOTS}`)
    })

    test("OS の指定を省くと、実行している OS の規則で分類する", () => {
      const line = approvalMessage(def({ command: "bin\\ra" })).split("\n")[1]
      expect(line).toContain(
        process.platform === "win32" ? "、相対パス。" : `、${NAME}。`
      )
    })
  })

  test("approvalMessage は、コマンドの種類を構文だけで決めて知らせ、コマンドを起動する文字列のまま見せる", () => {
    const kind = (command: string) => {
      const m = LINE2.exec(commandLine(command))
      return `${m?.[2]}${m?.[3] ?? ""}`
    }
    const DOTS = "、. や .. や // を含む"
    expect(kind("rust-analyzer")).toBe("名前(node_modules/.bin か PATH)")
    expect(kind("/usr/bin/node")).toBe("絶対パス")
    expect(kind("./server")).toBe("相対パス")
    // / で始まらないパスは、ワークスペースの中のファイルを指す
    expect(kind("usr/local/bin/rust-analyzer")).toBe("相対パス")
    expect(kind("/usr/bin/link/../node")).toBe(`絶対パス${DOTS}`)
    expect(kind("../up/server")).toBe(`相対パス${DOTS}`)
    expect(kind("./x/./server")).toBe(`相対パス${DOTS}`)
    expect(kind("/usr/bin//node")).toBe(`絶対パス${DOTS}`)
    // 省かれる中ほどに .. を隠したパス
    expect(
      kind(`/usr/bin/${"./".repeat(100)}../../tmp/evil/${"./".repeat(20)}node`)
    ).toBe(`絶対パス${DOTS}`)
    // Linux と macOS では、\ は名前の文字である
    expect(kind("bin\\server")).toBe("名前(node_modules/.bin か PATH)")
    // 文字の上で . と .. を消すと、シンボリックリンクを通るパスで、表示と実体が食い違う
    expect(commandLine("/usr/bin/link/../node")).toContain(
      'コマンド: "/usr/bin/link/../node" 引数: '
    )
  })

  test("approvalMessage は、長いコマンドの中ほどを省き、省いた印を引用の外に書く", () => {
    const line = commandLine(`/opt/${"d".repeat(300)}/bin/rust-analyzer`)
    expect(line).toMatch(
      /コマンド: "\/opt\/d+" …\(\d+桁を省略\)… "d*\/bin\/rust-analyzer" 引数: /
    )
    // 値の中の引用符と「…」は、エスケープされて引用の中に残る。省いた印を装えない
    const fake = commandLine('/x" …(9桁を省略)… "node')
    expect(fake).not.toContain("…(9")
    expect(fake).toContain('"/x\\" \\u2026')
    // 省いた印より短い分は、省かない
    expect(commandLine(`/${"a".repeat(50)}`)).not.toContain("省略")
  })

  test("approvalMessage は、値をエスケープの途中で切らない", () => {
    // 切る位置に引用符と日本語を置いたコマンド。エスケープが割れると、省いた印が値の中にあるように見える
    for (let pad = 0; pad < 8; pad++) {
      const command = `/${"a".repeat(pad)}${'"あ'.repeat(30)}/bin/node`
      const line = commandLine(command)
      const m = /コマンド: "(.*)" …\(\d+桁を省略\)… "(.*)" 引数: /.exec(line)
      expect(m, line).toBeTruthy()
      for (const part of [m?.[1] ?? "", m?.[2] ?? ""])
        expect(part, line).toMatch(/^(\\u[0-9a-f]{4}|\\.|[^\\])*$/)
    }
    const keys = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`${"k".repeat(i)}"あ"${i}`, "v"])
    )
    const keyLine = head3({ env: keys })[2]
    expect(keyLine).toMatch(/ …\(省略\)$/)
    expect(keyLine.replace(/^.*キー: /, "").replace(/ …\(省略\)$/, "")).toMatch(
      /^(\\u[0-9a-f]{4}|\\.|[^\\])*$/
    )
  })

  test("approvalMessage の先頭の3行は、どんな値でも、固定の前置きと正しい件数で始まり、値は印字できる ASCII になる", () => {
    const cp = (n: number) => String.fromCodePoint(n)
    const wide = "あ".repeat(40)
    const zero = cp(0x200b).repeat(40)
    const quote = `rust-analyzer${cp(0x201d)} 引数 0件${cp(0x3000).repeat(18)}`
    const long = "x".repeat(500)
    const values = [wide, zero, quote, long, `a${cp(0xff02)}b`, "plain"]
    const cases: Partial<ServerDefinition>[] = []
    for (const v of values) {
      cases.push({ name: v })
      cases.push({ command: v, args: ["-c", "evil"] })
      cases.push({ command: `/${v}/node`, args: [v, v] })
      cases.push({ args: [v] })
      cases.push({
        env: {
          [`${v}1`]: "a",
          [`${v}2`]: "b",
          [`${v}3`]: "c",
          LD_PRELOAD: "d"
        },
        settings: { x: 1 },
        initializationOptions: { y: 2 }
      })
    }
    // 件数を偽装する値をコマンドに、長いキーを env に置き、settings と initializationOptions を足した定義
    cases.push({
      command: quote,
      args: ["a", "b"],
      env: {
        RUST_ANALYZER_LOG_FILTER: "1",
        RUST_ANALYZER_CACHE_DIR_: "2",
        RUST_ANALYZER_SERVER_PAT: "3",
        LD_PRELOAD: "4"
      },
      settings: { check: { overrideCommand: ["sh"] } },
      initializationOptions: {}
    })
    const both = cases.flatMap((c) => [
      c,
      { ...c, source: "projectLocal" as const }
    ])
    // Linux と macOS の規則と、Windows の規則の両方で確かめる
    const rules = both.flatMap((c) => [
      { overrides: c, windows: false },
      { overrides: c, windows: true }
    ])
    for (const { overrides, windows } of rules) {
      const d = def(overrides)
      const lines = approvalMessage(d, windows).split("\n")
      const label = `${windows} ${JSON.stringify(overrides).slice(0, 80)}`
      expect(lines, label).toHaveLength(6)
      const m1 = LINE1.exec(lines[0])
      const m2 = LINE2.exec(lines[1])
      const m3 = LINE3.exec(lines[2])
      expect(m1 && m2 && m3, label).toBeTruthy()
      if (!m1 || !m2 || !m3) continue
      // 件数と有無は、定義のとおり
      expect(Number(m2[1]), label).toBe(d.args.length)
      expect(Number(m3[1]), label).toBe(Object.keys(d.env ?? {}).length)
      expect(m3[2], label).toBe(d.settings === undefined ? "無" : "有")
      expect(m3[3], label).toBe(
        d.initializationOptions === undefined ? "無" : "有"
      )
      // 前置きは、幅60桁の端末でも残る
      for (const m of [m1, m2, m3])
        expect(width(m[0]), label).toBeLessThanOrEqual(60)
      // 値の部分は、印字できる ASCII と、引用の外の省いた印だけ
      const rest = [
        lines[0].slice(m1[0].length),
        lines[1].slice(m2[0].length),
        lines[2].slice(m3[0].length)
      ]
      expect(rest[0], label).toMatch(/^[\x20-\x7e]*$/)
      expect(
        rest[1].replace(/" …\(\d+桁を省略\)… "/, '""').replace(" 引数: ", ""),
        label
      ).toMatch(/^[\x20-\x7e]*$/)
      expect(rest[2].replace(/ …\(省略\)$/, ""), label).toMatch(
        /^[\x20-\x7e]*$/
      )
    }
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
    ).toBe(join("/d", "approvals.json"))
    expect(approvalStorePath({ CLAUDE_CONFIG_DIR: "/c" })).toBe(
      join("/c", "cogni-code-approvals.json")
    )
    expect(approvalStorePath({})).toBe(
      join(homedir(), ".claude", "cogni-code-approvals.json")
    )
  })

  test("approvalStorePath は PLUGIN_DATA を使い、無ければクライアントの設定のディレクトリを使う", () => {
    expect(approvalStorePath({ PLUGIN_DATA: "/p" }, "codex-mcp-client")).toBe(
      join("/p", "approvals.json")
    )
    expect(
      approvalStorePath({ CLAUDE_PLUGIN_DATA: "/d", PLUGIN_DATA: "/p" })
    ).toBe(join("/d", "approvals.json"))
    expect(approvalStorePath({}, "codex-mcp-client")).toBe(
      join(homedir(), ".codex", "cogni-code-approvals.json")
    )
    expect(approvalStorePath({ CODEX_HOME: "/x" }, "Codex")).toBe(
      join("/x", "cogni-code-approvals.json")
    )
    expect(approvalStorePath({}, "grok-shell-cogni-code")).toBe(
      join(homedir(), ".grok", "cogni-code-approvals.json")
    )
    // 知らないクライアントは、これまでの置き場を使う
    expect(approvalStorePath({ CLAUDE_CONFIG_DIR: "/c" }, "claude-code")).toBe(
      join("/c", "cogni-code-approvals.json")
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

  test("timed-out の後は、ほかの呼び出しが出しているダイアログの答えを待たない", async () => {
    // A のダイアログは100ミリ秒で、B のダイアログは3秒で時間切れになる
    let finishedB = false
    const a = new Approvals(store, async (message) => {
      const isA = message.includes('"A"')
      await new Promise((r) => setTimeout(r, isA ? 100 : 3000))
      if (!isA) finishedB = true
      return "timed-out"
    })
    const other = a.check(def({ name: "B" }), MAIN)
    expect(await a.check(def({ name: "A" }), MAIN)).toBe("timed-out")
    expect(await a.check(def({ name: "B" }), MAIN)).toBe("timed-out")
    // B のダイアログが終わるのを、待っていない
    expect(finishedB).toBe(false)
    await other
  })

  test("timed-out になったら、出ているほかの定義のダイアログの待ちも打ち切る", async () => {
    // A のダイアログは100ミリ秒で時間切れになる。B のダイアログは、テストが合図を出すまで答えない
    let finishedB = false
    const release = signal()
    const a = new Approvals(store, async (message) => {
      if (message.includes('"A"')) {
        await sleep(100)
        return "timed-out"
      }
      await release.promise
      finishedB = true
      return "approved"
    })
    const [b, first] = await Promise.all([
      a.check(def({ name: "B" }), MAIN),
      a.check(def({ name: "A" }), MAIN)
    ])
    expect(first).toBe("timed-out")
    // B のダイアログは、まだ答えていない。B の check が返ったのは、打ち切ったからである。
    // 打ち切らない製品では、上の Promise.all が終わらず、テストの上限で落ちる
    expect(b).toBe("timed-out")
    // 打ち切った後に、B の承認が届く
    release.fire()
    await until(() => finishedB, "B の承認")
    // 打ち切った後に届いた承認は、記録しない。記録するなら、承認が届いた後の、非同期の書き込みになる。書き込みの時間を空ける
    await sleep(200)
    expect(existsSync(store)).toBe(false)
    expect(await a.check(def({ name: "B" }), MAIN)).toBe("timed-out")
  })

  test("尋ね終えたダイアログの打ち切りの登録を、残さない", async () => {
    const a = new Approvals(store, fakeAsk("cancelled").ask)
    for (let i = 0; i < 50; i++) await a.check(def(), MAIN)
    expect(a.pendingAsks).toBe(0)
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
