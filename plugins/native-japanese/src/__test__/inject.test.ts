import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { runTs } from "../testing/run-ts.js"

const SCRIPT = fileURLToPath(new URL("../inject.ts", import.meta.url))
const DISCIPLINE = fileURLToPath(
  new URL("../../references/discipline.md", import.meta.url)
)
const REMINDER = fileURLToPath(
  new URL("../../references/reminder.md", import.meta.url)
)
const TSX_CLI = createRequire(import.meta.url).resolve("tsx/cli")
const SESSION_START = JSON.stringify({ hook_event_name: "SessionStart" })
const MORPH_RUNTIME = fileURLToPath(
  new URL("../morph-runtime.ts", import.meta.url)
)
const ARCHIVE = fileURLToPath(new URL("../lib/archive.ts", import.meta.url))
const STUB = fileURLToPath(
  new URL("../testing/fetch-morph-stub.mjs", import.meta.url)
)

// 実物の取得を起動しないよう CLAUDE_PLUGIN_DATA を、端末の設定で結果が変わらないよう
// AMATSUKA_JAPANESE_MODE を外した環境で動かす。
const {
  CLAUDE_PLUGIN_DATA: _,
  AMATSUKA_JAPANESE_MODE: __,
  ...BASE_ENV
} = process.env

function inject(input: string, script = SCRIPT, args: string[] = []): string {
  return runTs(script, args, { input, env: BASE_ENV })
}

// src/inject.ts と、それが読み込む morph-runtime.ts と lib/archive.ts を複製した
// プラグインルートを一時ディレクトリに作り、inject.ts のパスを返す。
// 取得の起動先 scripts/fetch-morph.mjs は、目印のファイルを書くだけの差し替えにする。
// discipline が null なら references/ を置かない。置くときは discipline.md と
// reminder.md に同じ本文を書く。
function makePluginRoot(discipline: string | null): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-japanese-"))
  fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}\n')
  fs.mkdirSync(path.join(root, "src", "lib"), { recursive: true })
  const script = path.join(root, "src", "inject.ts")
  fs.copyFileSync(SCRIPT, script)
  fs.copyFileSync(MORPH_RUNTIME, path.join(root, "src", "morph-runtime.ts"))
  fs.copyFileSync(ARCHIVE, path.join(root, "src", "lib", "archive.ts"))
  fs.mkdirSync(path.join(root, "scripts"))
  fs.copyFileSync(STUB, path.join(root, "scripts", "fetch-morph.mjs"))
  if (discipline !== null) {
    fs.mkdirSync(path.join(root, "references"))
    fs.writeFileSync(path.join(root, "references", "discipline.md"), discipline)
    fs.writeFileSync(path.join(root, "references", "reminder.md"), discipline)
  }
  return script
}

function removePluginRoot(script: string): void {
  fs.rmSync(path.dirname(path.dirname(script)), {
    recursive: true,
    force: true
  })
}

function withPluginRoot(
  discipline: string | null,
  run: (script: string) => void
): void {
  const script = makePluginRoot(discipline)
  try {
    run(script)
  } finally {
    removePluginRoot(script)
  }
}

function additionalContext(event: string, args: string[] = []): string {
  const out = inject(JSON.stringify({ hook_event_name: event }), SCRIPT, args)
  expect(out.endsWith("\n")).toBe(true)
  expect(out.slice(0, -1)).not.toContain("\n")
  const json = JSON.parse(out)
  expect(json.hookSpecificOutput.hookEventName).toBe(event)
  return json.hookSpecificOutput.additionalContext
}

test.each([
  "SessionStart",
  "SubagentStart"
])("%s で discipline.md を 2 回に分け、それぞれ 1 行の JSON で注入する", (event) => {
  const main = additionalContext(event)
  const words = additionalContext(event, ["words"])
  for (const body of [main, words])
    expect(body.startsWith("# 日本語の書き方\n\n## ")).toBe(true)
  const headings = (body: string) => body.match(/^## .*$/gm)
  expect(headings(words)).toEqual(["## 翻訳調の言い換え", "## 避ける言葉"])
  expect(headings(main)).toEqual([
    "## 適用範囲",
    "## 文",
    "## くだけた形",
    "## 構成"
  ])

  // 2 回を合わせると、全セクションが重複なくそろう
  const parts = (body: string) =>
    sections(body)
      .map((s) => s.trimEnd())
      .slice(1)
  const whole = fs
    .readFileSync(DISCIPLINE, "utf8")
    .replace("<!-- native-japanese: ignore-file -->\n\n", "")
  expect([...parts(main), ...parts(words)].sort()).toEqual(parts(whole).sort())
})

test("words を渡しても、2 回目のセクションが無い本文と、規律を渡さないイベントでは何も出力しない", () => {
  withPluginRoot("# 見出し\n\n## 文\n\n本文\n", (script) => {
    expect(inject(SESSION_START, script, ["words"])).toBe("")
  })
  const prompt = JSON.stringify({ hook_event_name: "UserPromptSubmit" })
  expect(inject(prompt, SCRIPT, ["words"])).toBe("")
})

test("UserPromptSubmit で reminder.md を 1 行の JSON で注入する", () => {
  const out = inject(JSON.stringify({ hook_event_name: "UserPromptSubmit" }))
  expect(out.endsWith("\n")).toBe(true)
  expect(out.slice(0, -1)).not.toContain("\n")
  expect(JSON.parse(out)).toEqual({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: fs.readFileSync(REMINDER, "utf8")
    }
  })
})

const AFTER_READ = fileURLToPath(
  new URL("../../references/after-read.md", import.meta.url)
)

function postToolUse(toolName: string, filePath: unknown): string {
  return JSON.stringify({
    hook_event_name: "PostToolUse",
    tool_name: toolName,
    tool_input: { file_path: filePath }
  })
}

test.each([
  "/work/docs/design.md",
  "/work/NOTES.TXT",
  "/work/guide.mdx"
])("Read で文書のファイル %s を読んだ後に after-read.md を注入する", (file) => {
  expect(JSON.parse(inject(postToolUse("Read", file)))).toEqual({
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: fs.readFileSync(AFTER_READ, "utf8")
    }
  })
})

test("MCP の read_file で relative_path の文書を読んだ後にも注入する", () => {
  const input = JSON.stringify({
    hook_event_name: "PostToolUse",
    tool_name: "mcp__plugin_serena_serena__read_file",
    tool_input: { relative_path: "docs/design.md" }
  })
  expect(JSON.parse(inject(input)).hookSpecificOutput.additionalContext).toBe(
    fs.readFileSync(AFTER_READ, "utf8")
  )
})

test.each([
  ["文書でないファイルを Read した", postToolUse("Read", "/work/src/index.ts")],
  [
    "MCP の read_file で文書でないファイルを読んだ",
    postToolUse("mcp__serena__read_file", "src/index.ts")
  ],
  ["Read 以外のツール", postToolUse("Write", "/work/docs/design.md")],
  ["file_path が文字列でない", postToolUse("Read", 1)],
  [
    "tool_input が無い",
    JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Read" })
  ]
])("PostToolUse で%sなら何も出力しない", (_, input) => {
  expect(inject(input)).toBe("")
})

test("reminder.md は 1,000 文字以内", () => {
  expect(fs.readFileSync(REMINDER, "utf8").length).toBeLessThanOrEqual(1000)
})

// 文書を読むたびに入るので、要約より短い上限に収める
test("after-read.md は 400 文字以内", () => {
  expect(fs.readFileSync(AFTER_READ, "utf8").length).toBeLessThanOrEqual(400)
})

test("注入文に ignore-file の行が含まれない", () => {
  expect(
    JSON.parse(inject(SESSION_START)).hookSpecificOutput.additionalContext
  ).not.toContain("ignore-file")
})

test.each([
  ["イベント名が無い", "{}"],
  ["未知のイベント名", JSON.stringify({ hook_event_name: "Stop" })],
  ["JSON として読めない", "not json"],
  ["標準入力が空", ""],
  ["JSON の null", "null"],
  ["イベント名が文字列でない", JSON.stringify({ hook_event_name: 1 })]
])("%s なら何も出力しない", (_, input) => {
  expect(inject(input)).toBe("")
})

test("差し替えた本文を注入する(一時ディレクトリでの起動の対照)", () => {
  withPluginRoot("# 見出し\n\n- 本文\n", (script) => {
    expect(
      JSON.parse(inject(SESSION_START, script)).hookSpecificOutput
        .additionalContext
    ).toBe("# 見出し\n\n- 本文\n")
  })
})

test("目印の無い本文はそのまま注入し、行の途中の目印は残す", () => {
  const body = "# 見出し\n\n- 本文 <!-- native-japanese: ignore-file --> の例\n"
  withPluginRoot(body, (script) => {
    expect(
      JSON.parse(inject(SESSION_START, script)).hookSpecificOutput
        .additionalContext
    ).toBe(body)
  })
})

test("前後に空白のある目印の行も取り除く", () => {
  withPluginRoot(
    "  <!-- native-japanese: ignore-file -->\t\n\n# 見出し\n",
    (script) => {
      expect(
        JSON.parse(inject(SESSION_START, script)).hookSpecificOutput
          .additionalContext
      ).toBe("# 見出し\n")
    }
  )
})

test("注入元のファイルが無ければ何も出力しない", () => {
  withPluginRoot(null, (script) => {
    expect(inject(SESSION_START, script)).toBe("")
  })
})

test.each([
  "SessionStart",
  "UserPromptSubmit"
])("%s で注入する本文が空白だけなら何も出力しない", (event) => {
  withPluginRoot(" \n\t\n  \n", (script) => {
    expect(inject(JSON.stringify({ hook_event_name: event }), script)).toBe("")
  })
})

test("失敗しても stderr に書かない", () => {
  withPluginRoot(null, (script) => {
    for (const input of ["not json", SESSION_START]) {
      const result = spawnSync(process.execPath, [TSX_CLI, script], {
        input,
        encoding: "utf8",
        env: { ...BASE_ENV, NODE_NO_WARNINGS: "1" }
      })
      expect(result.status).toBe(0)
      expect(result.stdout).toBe("")
      expect(result.stderr).toBe("")
    }
  })
})

test.each([
  [[]],
  [["words"]]
])("規律は、引数 %j の回の出力が 10,000 文字以内", (args) => {
  expect(additionalContext("SubagentStart", args).length).toBeLessThanOrEqual(
    10000
  )
})

// --- SessionStart からの取得の起動

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// 差し替えた起動先で inject を動かし、終わった時点の結果と目印のパスを run に渡す。
// 子プロセスが差し替えを読み終える前に消さないよう、後始末は run の後に行う。
async function injectWithStub(
  input: string,
  env: NodeJS.ProcessEnv,
  run: (
    result: { status: number | null; stdout: string },
    marker: string
  ) => Promise<void>,
  { args = [], body = "# 見出し\n" }: { args?: string[]; body?: string } = {}
): Promise<void> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "native-japanese-data-"))
  const script = makePluginRoot(body)
  try {
    const result = spawnSync(process.execPath, [TSX_CLI, script, ...args], {
      input,
      encoding: "utf8",
      env: { ...BASE_ENV, CLAUDE_PLUGIN_DATA: data, ...env }
    })
    await run(result, path.join(data, "stub-started"))
  } finally {
    removePluginRoot(script)
    fs.rmSync(data, { recursive: true, force: true })
  }
}

async function waitFor(file: string, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (fs.existsSync(file)) return true
    await sleep(100)
  }
  return fs.existsSync(file)
}

test("SessionStart で取得を起動しても子プロセスを待たずに終わる", async () => {
  await injectWithStub(
    SESSION_START,
    { NJ_STUB_DELAY_MS: "1500" },
    async (result, marker) => {
      expect(result.status).toBe(0)
      expect(result.stdout.endsWith("\n")).toBe(true)
      expect(result.stdout.slice(0, -1)).not.toContain("\n")
      expect(JSON.parse(result.stdout).hookSpecificOutput.hookEventName).toBe(
        "SessionStart"
      )
      expect(fs.existsSync(marker)).toBe(false)
      expect(await waitFor(marker, 10_000)).toBe(true)
    }
  )
})

test.each([
  [
    "AMATSUKA_NATIVE_JAPANESE_MORPH=off",
    SESSION_START,
    { AMATSUKA_NATIVE_JAPANESE_MORPH: "off" }
  ],
  [
    "AMATSUKA_NATIVE_JAPANESE_CHECK=off",
    SESSION_START,
    { AMATSUKA_NATIVE_JAPANESE_CHECK: "off" }
  ],
  ["SubagentStart", JSON.stringify({ hook_event_name: "SubagentStart" }), {}],
  [
    "UserPromptSubmit",
    JSON.stringify({ hook_event_name: "UserPromptSubmit" }),
    {}
  ]
])("%s では取得を起動しない", async (_, input, env) => {
  await injectWithStub(
    input,
    { NJ_STUB_DELAY_MS: "0", ...env },
    async (result, marker) => {
      expect(result.status).toBe(0)
      expect(
        JSON.parse(result.stdout).hookSpecificOutput.additionalContext
      ).toBe("# 見出し\n")
      expect(await waitFor(marker, 1500)).toBe(false)
    }
  )
})

test("SessionStart でも、words の回では取得を起動しない", async () => {
  const body = "# 見出し\n\n## 避ける言葉\n\n本文\n"
  await injectWithStub(
    SESSION_START,
    { NJ_STUB_DELAY_MS: "0" },
    async (result, marker) => {
      expect(result.status).toBe(0)
      expect(
        JSON.parse(result.stdout).hookSpecificOutput.additionalContext
      ).toBe(body)
      expect(await waitFor(marker, 1500)).toBe(false)
    },
    { args: ["words"], body }
  )
})

test("取得の起動が例外を投げても、注入の JSON を書いて exit 0 で終える", () => {
  withPluginRoot("# 見出し\n", (script) => {
    fs.writeFileSync(
      path.join(path.dirname(script), "morph-runtime.ts"),
      'export function maybeStartFetch(): void {\n  throw new Error("boom")\n}\n'
    )
    const result = spawnSync(process.execPath, [TSX_CLI, script], {
      input: SESSION_START,
      encoding: "utf8",
      env: {
        ...BASE_ENV,
        CLAUDE_PLUGIN_DATA: os.tmpdir(),
        NODE_NO_WARNINGS: "1"
      }
    })
    expect(result.status).toBe(0)
    expect(result.stderr).toBe("")
    expect(JSON.parse(result.stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: "# 見出し\n"
      }
    })
  })
})

test("Grok Build の read_file で target_file の文書を読んだ後にも注入する", () => {
  const out = inject(
    JSON.stringify({
      hook_event_name: "PostToolUse",
      tool_name: "read_file",
      tool_input: { target_file: "/work/docs/design.md" }
    })
  )
  expect(JSON.parse(out).hookSpecificOutput.additionalContext).toBe(
    fs.readFileSync(AFTER_READ, "utf8")
  )
})

function preToolUse(
  dataDir: string | undefined,
  sessionId: unknown,
  args: string[] = []
): string {
  return runTs(SCRIPT, args, {
    input: JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: sessionId,
      tool_name: "run_terminal_command",
      tool_input: { command: "ls" }
    }),
    env: dataDir ? { ...BASE_ENV, CLAUDE_PLUGIN_DATA: dataDir } : BASE_ENV
  })
}

test("PreToolUse では、セッションごとに最初の1回だけ discipline.md を注入する", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "native-japanese-pre-"))
  try {
    const first = JSON.parse(preToolUse(data, "s1"))
    expect(first.hookSpecificOutput.hookEventName).toBe("PreToolUse")
    expect(first.hookSpecificOutput.additionalContext).toContain(
      "日本語の書き方"
    )
    // 同じセッションの2回目は注入しない
    expect(preToolUse(data, "s1")).toBe("")
    // 別のセッション(サブエージェントを含む)には、もう一度注入する
    expect(preToolUse(data, "s2")).not.toBe("")
    expect(fs.readdirSync(path.join(data, "injected")).sort()).toEqual([
      "s1",
      "s2"
    ])
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }
})

test("PreToolUse の目印は回ごとに分かれ、どちらの回もセッションで1回ずつ注入する", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "native-japanese-pre-"))
  try {
    expect(preToolUse(data, "s1", ["words"])).toContain("## 避ける言葉")
    expect(preToolUse(data, "s1")).toContain("## 適用範囲")
    expect(preToolUse(data, "s1", ["words"])).toBe("")
    expect(preToolUse(data, "s1")).toBe("")
    expect(fs.readdirSync(path.join(data, "injected")).sort()).toEqual([
      "s1",
      "s1+words"
    ])
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }
})

test("PreToolUse で目印を置けないときは注入しない", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "native-japanese-pre-"))
  try {
    // 置き場が無い
    expect(preToolUse(undefined, "s1")).toBe("")
    // session_id をファイル名にできない
    expect(preToolUse(data, "../escape")).toBe("")
    expect(preToolUse(data, undefined)).toBe("")
    expect(fs.existsSync(path.join(data, "injected", "s1"))).toBe(false)
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }
})

test("PreToolUse で目印を作ったときに、7日より古い目印を消す", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "native-japanese-pre-"))
  try {
    const dir = path.join(data, "injected")
    fs.mkdirSync(dir)
    const old = path.join(dir, "old")
    const recent = path.join(dir, "recent")
    fs.writeFileSync(old, "")
    fs.writeFileSync(recent, "")
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
    fs.utimesSync(old, eightDaysAgo, eightDaysAgo)
    expect(preToolUse(data, "s1")).not.toBe("")
    expect(fs.readdirSync(dir).sort()).toEqual(["recent", "s1"])
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }
})

function injectWithMode(
  event: string,
  mode: string,
  script = SCRIPT,
  env: NodeJS.ProcessEnv = {},
  args: string[] = []
): string {
  const out = runTs(script, args, {
    input: JSON.stringify({ hook_event_name: event, session_id: "s1" }),
    env: { ...BASE_ENV, ...env, AMATSUKA_JAPANESE_MODE: mode }
  })
  return JSON.parse(out).hookSpecificOutput.additionalContext
}

function sections(body: string): string[] {
  return body.split(/^(?=## )/m)
}

test.each([
  "",
  "normal",
  "Business",
  "../modes/business",
  "constructor"
])("AMATSUKA_JAPANESE_MODE が %p のときは、未設定と同じ文を注入する", (mode) => {
  for (const event of ["SessionStart", "UserPromptSubmit"])
    expect(injectWithMode(event, mode)).toBe(additionalContext(event))
})

test.each([
  "business",
  "friendly"
])("%s では、くだけた形のセクションと要約の1行目だけを入れ替える", (mode) => {
  const [first = "", ...rest] = sections(
    fs.readFileSync(
      fileURLToPath(
        new URL(`../../references/modes/${mode}.md`, import.meta.url)
      ),
      "utf8"
    )
  )
  const tone = rest.join("").trimEnd()
  const base = sections(additionalContext("SessionStart"))
  const expected = base.map((s) =>
    s.startsWith("## くだけた形") ? `${tone}\n\n` : s
  )
  expect(expected).not.toEqual(base)

  const data = fs.mkdtempSync(path.join(os.tmpdir(), "native-japanese-mode-"))
  try {
    const bodies = [
      injectWithMode("SessionStart", mode),
      injectWithMode("SubagentStart", mode),
      injectWithMode("PreToolUse", mode, SCRIPT, { CLAUDE_PLUGIN_DATA: data })
    ]
    for (const body of bodies) {
      expect(sections(body)).toEqual(expected)
      expect(body.length).toBeLessThanOrEqual(10000)
    }
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }

  // 2 回目は、friendly で除く言い換え表の 6 行と使い分けの 2 項目のほかは、未設定と同じ文になる
  for (const event of ["SessionStart", "SubagentStart"]) {
    const words = injectWithMode(event, mode, SCRIPT, {}, ["words"])
    const removed = additionalContext(event, ["words"])
      .split("\n")
      .filter((line) => !words.split("\n").includes(line))
    expect(removed.map((line) => line.split(" | ")[0].slice(0, 5))).toEqual(
      mode === "friendly"
        ? [
            "| 移す",
            "| 直す",
            "| 消す",
            "| 変える",
            "| 分ける",
            "| 選ぶ",
            "- コード",
            "- PR・"
          ]
        : []
    )
    expect(words.length).toBeLessThanOrEqual(10000)
  }

  const reminder = injectWithMode("UserPromptSubmit", mode)
  const lines = additionalContext("UserPromptSubmit").split("\n")
  expect(reminder.split("\n")).toEqual([first.trim(), ...lines.slice(1)])
  expect(reminder.length).toBeLessThanOrEqual(1000)
})

test("モードのファイルを読めないときは、未設定と同じ文を注入する", () => {
  const discipline = "# 見出し\n\n## くだけた形\n\n本文\n"
  withPluginRoot(discipline, (script) => {
    for (const event of ["SubagentStart", "UserPromptSubmit"])
      expect(injectWithMode(event, "business", script)).toBe(discipline)
  })
})
