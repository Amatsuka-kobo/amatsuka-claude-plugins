// 全プラグインの hooks.json・grok-hooks.json の1行と MCP サーバーの宣言を、AMATSUKA_JS_RUNTIME で選んだ実行環境で実際に動かす。
// 選んだ実行環境だけが PATH に残るようにして流し、ほかの実行環境に頼らずに動くことと、
// node(PATH はそのまま)で流したときと同じ標準出力・標準エラーになることを確かめる。
// RUNTIME_SMOKE_RUNTIME に node・bun・deno のどれかを入れると、その実行環境だけを流す(CI のマトリクス)。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の1〜3と5を参照。
// 他のプラグインのファイルはファイルとして読んで起動するだけで、import はしない。

import { afterAll, describe, expect, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { hasCommand, whichSync } from "./helpers/commands.js"

const pluginsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
)
const isWindows = process.platform === "win32"
const ALL_RUNTIMES = ["node", "bun", "deno"]
const only = process.env.RUNTIME_SMOKE_RUNTIME
if (only !== undefined && !ALL_RUNTIMES.includes(only)) {
  throw new Error(
    `RUNTIME_SMOKE_RUNTIME must be node, bun or deno (got: ${only})`
  )
}
const runtimes = (only ? [only] : ALL_RUNTIMES).filter(hasCommand)
const requireAll = process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES === "1"

// Windows の CI の一時ディレクトリは 8.3 形式の短い名前(RUNNER~1)を含む。Claude Code が渡す長い名前のパスに揃える
const tmp = fs.realpathSync.native(
  fs.mkdtempSync(path.join(os.tmpdir(), "runtime-smoke-"))
)
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const basePath = process.env.PATH ?? process.env.Path ?? ""

/** PATH から、選んだ実行環境のほかの2つを持つディレクトリを外す */
function pathWithOnly(runtime: string): string {
  const others = ALL_RUNTIMES.filter((r) => r !== runtime)
  return basePath
    .split(path.delimiter)
    .filter(
      (dir) => dir !== "" && others.every((o) => whichSync(o, dir) === "")
    )
    .join(path.delimiter)
}

/**
 * Claude Code が hook と MCP サーバーに渡す形の環境変数を作る。
 * 手元のセッションの CLAUDE_*・AMATSUKA_* は持ち込まない。HOME は空のディレクトリにし、利用者の設定を読ませない
 */
function makeEnv(
  runtime: string,
  searchPath: string,
  dirs: { home: string; project: string; data: string; tmp: string },
  pluginRoot: string
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    // Windows の環境変数は大文字と小文字を区別しないので、Path・Temp のような別の綴りも除く
    if (/^(CLAUDE_|AMATSUKA_)/.test(k) || /^(path|tmpdir|temp|tmp)$/i.test(k))
      continue
    env[k] = v
  }
  return {
    ...env,
    PATH: searchPath,
    HOME: dirs.home,
    USERPROFILE: dirs.home,
    // native-japanese は差し戻した違反を一時ディレクトリに記録し、同じ違反を2度目は差し戻さない
    TMPDIR: dirs.tmp,
    TEMP: dirs.tmp,
    TMP: dirs.tmp,
    CLAUDE_PLUGIN_ROOT: pluginRoot,
    CLAUDE_PLUGIN_DATA: dirs.data,
    CLAUDE_PROJECT_DIR: dirs.project,
    AMATSUKA_JS_RUNTIME: runtime,
    // native-japanese は形態素解析の辞書をネットワークから取る子プロセスを切り離して残すので、取得を止める
    AMATSUKA_NATIVE_JAPANESE_MORPH: "off"
  }
}

/** 実行ごとに、空のプロジェクト(git リポジトリ)・HOME・プラグインのデータの置き場・一時ディレクトリを同じパスに作り直す */
function freshDirs(base: string) {
  fs.rmSync(base, { recursive: true, force: true })
  const dirs = {
    home: path.join(base, "home"),
    project: path.join(base, "project"),
    data: path.join(base, "data"),
    tmp: path.join(base, "tmp")
  }
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true })
  spawnSync("git", ["init", "-q", dirs.project], { stdio: "ignore" })
  fs.writeFileSync(path.join(dirs.project, "README.md"), "# smoke\n")
  fs.writeFileSync(path.join(dirs.project, "transcript.jsonl"), "")
  return dirs
}

// --- hook ---

type Hook = { type: string; command?: string }
type Group = { matcher?: string; hooks: Hook[] }

// Grok Build 向けの grok-hooks.json も、Claude Code と同じ形の入力を受け取るので同じように流す
const HOOK_FILES = [
  { host: "claude", name: "hooks.json" },
  { host: "grok", name: "grok-hooks.json" }
]

const hookCases = fs
  .readdirSync(pluginsDir)
  .sort()
  .flatMap((plugin) =>
    HOOK_FILES.flatMap(({ host, name }) => {
      const file = path.join(pluginsDir, plugin, "hooks", name)
      if (!fs.existsSync(file)) return []
      const json = JSON.parse(fs.readFileSync(file, "utf8")) as {
        hooks: Record<string, Group[]>
      }
      const prefix = host === "claude" ? plugin : `${plugin} ${host}`
      return Object.entries(json.hooks).flatMap(([event, groups]) =>
        groups.flatMap((g, gi) =>
          g.hooks
            .filter((h) => h.type === "command" && h.command)
            .map((h, hi) => ({
              plugin,
              host,
              event,
              matcher: g.matcher ?? "",
              command: h.command as string,
              id: `${prefix.replace(" ", "-")}-${event}-${gi}-${hi}`,
              key: [prefix, event, g.matcher].filter(Boolean).join(" ")
            }))
        )
      )
    })
  )

/** matcher に当たる最初の名前。正規表現の形(^(A|B)$)と * にも対応する */
function firstName(matcher: string, fallback: string): string {
  return (
    matcher
      .replace(/^\^\(|\)\$$/g, "")
      .split("|")
      .find((t) => /^[A-Za-z]+$/.test(t)) ?? fallback
  )
}

function toolInput(tool: string, project: string): Record<string, unknown> {
  const file = path.join(project, "README.md")
  switch (tool) {
    case "Bash":
      return { command: "git status", description: "status" }
    case "Read":
      return { file_path: file }
    case "Edit":
      return { file_path: file, old_string: "smoke", new_string: "スモーク" }
    case "NotebookEdit":
      return { notebook_path: path.join(project, "a.ipynb"), new_source: "" }
    default:
      return { file_path: file, content: "# スモーク\n" }
  }
}

/** イベントに合った最小の入力。共通の項目に、イベントごとの項目を足す */
function hookInput(event: string, matcher: string, project: string) {
  const input: Record<string, unknown> = {
    session_id: "runtime-smoke",
    transcript_path: path.join(project, "transcript.jsonl"),
    cwd: project,
    hook_event_name: event,
    permission_mode: "default"
  }
  if (event === "SessionStart") input.source = firstName(matcher, "startup")
  if (event === "UserPromptSubmit") input.prompt = "README を読んで"
  if (event === "Stop" || event === "SubagentStop")
    input.stop_hook_active = false
  if (event === "SubagentStart" || event === "SubagentStop") {
    input.agent_id = "agent-smoke"
    input.agent_type = firstName(matcher, "general-purpose")
  }
  if (event === "SubagentStop")
    input.agent_transcript_path = path.join(project, "transcript.jsonl")
  if (event === "PostCompact") input.trigger = firstName(matcher, "manual")
  if (/ToolUse/.test(event)) {
    const tool = firstName(matcher, "Bash")
    input.tool_name = tool
    input.tool_input = toolInput(tool, project)
    input.tool_use_id = "toolu_smoke"
  }
  if (event === "PostToolUse") input.tool_response = { success: true }
  if (event === "PostToolUseFailure") input.error = "Exit code 1"
  return input
}

type Fixture = {
  env?: Record<string, string>
  input?: Record<string, unknown>
  /** プロジェクトからの相対パスと中身 */
  files?: Record<string, string>
}

/**
 * 最小の入力では何も出さずに終わるプラグインに、出力を返す入力を1行ずつ与える。
 * 出力が無いと、hook が本来の処理まで進んだかを確かめられない。キーは「プラグイン イベント matcher」
 */
const architecture = "# ARCHITECTURE\n\n## システム概要\n\nスモーク用。\n"
// metatron は正本への編集を拒否し、paths.architecture に挙げたフォルダのファイルを扱うときに本文を載せる
const metatronGuard: Fixture = {
  input: {
    tool_input: {
      file_path: "ARCHITECTURE.md",
      old_string: "スモーク",
      new_string: "smoke"
    }
  },
  files: { "ARCHITECTURE.md": architecture }
}
const metatronFolder: Fixture = {
  input: { tool_input: { file_path: "pkg/a.ts" } },
  files: {
    "metatron.config.json": JSON.stringify({
      paths: { architecture: ["pkg/ARCHITECTURE.md"] }
    }),
    "pkg/ARCHITECTURE.md": architecture,
    "pkg/a.ts": ""
  }
}
// native-japanese は書き込んだ日本語の違反を差し戻す
const nativeJapaneseCheck: Fixture = {
  input: {
    tool_input: {
      file_path: "README.md",
      content: "まとめると、このテストは通ります。\n"
    }
  },
  files: { "README.md": "まとめると、このテストは通ります。\n" }
}
const guidepostQuestion = {
  ".guidepost/queue/questions/20260727T120000000.md":
    "---\ntourId: 20260727-120000-abcdef0\nstopId: stop-02\ncreatedAt: 2026-07-27T12:00:00.000Z\n---\nこの変更が必要な理由は？\n"
}

const fixtures: Record<string, Fixture> = {
  "agent-policy SessionStart": {
    env: { AMATSUKA_AGENT_AUTO_INJECTION: "claude" }
  },
  "agent-policy PreToolUse Edit|Write|NotebookEdit|mcp__.*": {
    env: { AMATSUKA_AGENT_DELEGATION_GATE: "1" },
    files: {
      ".claude/agent-policy/delegation-gate.json": JSON.stringify({
        denyGlobs: ["README.md"]
      })
    }
  },
  "better-agentics SessionStart": {
    env: { AMATSUKA_AGENT_ENABLE_ORCHESTRATION: "1" }
  },
  "better-agentics SubagentStart": {
    env: { AMATSUKA_AGENT_ENABLE_ORCHESTRATION: "1" },
    files: {
      ".claude/agents/general-purpose.md":
        "---\nname: general-purpose\nbetter-agentics-role: complex-impl\n---\n\nスモーク用。\n"
    }
  },
  "chat-history Stop": {
    files: {
      "docs/chat/.keep": "",
      "transcript.jsonl": `${JSON.stringify({ type: "user", message: { role: "user", content: "質問です" } })}\n`
    }
  },
  "codiel PreToolUse Bash": {
    input: {
      tool_input: { command: "git push --force origin feature" }
    }
  },
  "guidepost Stop": { files: guidepostQuestion },
  "guidepost PreToolUse *": { files: guidepostQuestion },
  "metatron SubagentStart": { files: { "ARCHITECTURE.md": architecture } },
  "metatron PreToolUse Edit|Write|NotebookEdit": metatronGuard,
  "metatron PreToolUse Read|Write|Edit|NotebookEdit|Bash": metatronFolder,
  "metatron grok PreToolUse ^(write|search_replace|Write|Edit|NotebookEdit)$":
    metatronGuard,
  "metatron grok PreToolUse ^(read_file|write|search_replace|run_terminal_command|Read|Write|Edit|NotebookEdit|Bash)$":
    metatronFolder,
  "native-japanese PostToolUse ^(Write|Edit|MultiEdit|NotebookEdit|mcp__.+__(replace_content|replace_symbol_body|insert_after_symbol|insert_before_symbol|replace_in_files|create_text_file|replace_lines|insert_at_line))$":
    nativeJapaneseCheck,
  "native-japanese grok PostToolUse ^(write|search_replace|Write|Edit|MultiEdit)$":
    nativeJapaneseCheck,
  "pitcrew PreToolUse Write|Edit": {
    files: {
      ".pitcrew/comments/c-001.md":
        "---\nurgency: urgent\npaths: README.md\n---\n急ぎのやつ。\n"
    }
  },
  "pitcrew Stop": {
    files: {
      ".pitcrew/comments/c-001.md": "---\nurgency: normal\n---\n通常のやつ。\n"
    }
  },
  "prefetch UserPromptSubmit": {
    files: {
      ".prefetch/manifest.md":
        "| fr-1 | 予測 | 条件 | running | .prefetch/fr-1/result.md |\n"
    }
  },
  "raphael PreToolUse Bash|Edit|Write": {
    input: { tool_input: { command: "pnpm test -- --run" } },
    files: {
      ".raphael/antibodies/ab-2026-0724-001.md":
        '---\nid: ab-2026-0724-001\ncreated: 2026-07-24\nsource: "manual"\ntrigger:\n  event: PreToolUse\n  tool: Bash\n  pattern: "pnpm test"\nstatus: active\nexpires: 2099-08-23\n---\n\nRun the focused test first.\n'
    }
  }
}

/** fixtures を与えても node の基準で何も出さない行の id。hookCases の並びで書く */
const SILENT_HOOKS = [
  // 進行中の run の状態を作らないと止めない
  "codiel-PreToolUse-1-0",
  "codiel-Stop-0-0",
  // 注入済みの記録を消すだけ
  "metatron-SessionStart-1-0",
  "metatron-PostCompact-0-0",
  "metatron-grok-SessionStart-0-0",
  "metatron-grok-PostCompact-0-0",
  "metatron-grok-PostCompact-0-1",
  // レビューの材料をファイルに書くだけ
  "pitcrew-SubagentStop-0-0",
  "pitcrew-PostToolUse-0-0",
  "pitcrew-PostToolUse-1-0",
  "pitcrew-PostToolUseFailure-0-0",
  // 失敗をファイルに記録するだけ
  "raphael-PostToolUse-0-0",
  "raphael-PostToolUseFailure-0-0",
  // 蒸留を待つ失敗の記録と統計を作らないと案内しない
  "raphael-UserPromptSubmit-0-0",
  "raphael-Stop-0-0"
]

type Shell = {
  name: string
  run: (
    command: string,
    env: NodeJS.ProcessEnv,
    cwd: string,
    input: string
  ) => ReturnType<typeof spawnSync>
}

// 新しい PATH では探せないので、シェルは今の PATH で絶対パスにしてから起動する
const shells: Shell[] = []
if (hasCommand("sh")) {
  const sh = whichSync("sh")
  shells.push({
    name: "sh",
    run: (command, env, cwd, input) =>
      spawnSync(sh, ["-c", command], {
        env,
        cwd,
        input,
        encoding: "utf8",
        timeout: 50_000
      })
  })
}
// Git Bash の無い Windows の Claude Code は、hook を PowerShell で流す
if (isWindows) {
  for (const name of ["pwsh", "powershell"].filter(hasCommand)) {
    const exe = whichSync(name)
    shells.push({
      name,
      run: (command, env, cwd, input) => {
        // Claude Code は ${CLAUDE_PLUGIN_ROOT} を ${env:CLAUDE_PLUGIN_ROOT} に書き換え、末尾に判定を付けて起動する
        const line = `${command.replaceAll("$" + "{CLAUDE_PLUGIN_ROOT}", "$" + "{env:CLAUDE_PLUGIN_ROOT}")}\n; if (-not $?) { if ($LASTEXITCODE -eq 2) { exit 2 } }`
        return spawnSync(
          exe,
          ["-NoProfile", "-NonInteractive", "-Command", line],
          { env, cwd, input, encoding: "utf8", timeout: 50_000 }
        )
      }
    })
  }
}

function runHook(
  c: (typeof hookCases)[number],
  shell: Shell,
  runtime: string,
  searchPath: string
) {
  const dirs = freshDirs(path.join(tmp, c.id))
  const fixture = fixtures[c.key] ?? {}
  for (const [rel, content] of Object.entries(fixture.files ?? {})) {
    const file = path.join(dirs.project, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  const r = shell.run(
    c.command,
    {
      ...makeEnv(runtime, searchPath, dirs, path.join(pluginsDir, c.plugin)),
      ...fixture.env
    },
    dirs.project,
    JSON.stringify({
      ...hookInput(c.event, c.matcher, dirs.project),
      ...fixture.input
    })
  )
  // PowerShell は出力の改行を CRLF にすることがある
  let stdout = String(r.stdout ?? "")
    .replace(/\r\n/g, "\n")
    .trimEnd()
  // chat-history は実行ごとに UUID を振るので、比べる前に伏せる
  if (c.plugin === "chat-history")
    stdout = stdout.replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      "<uuid>"
    )
  return {
    status: r.status,
    stdout,
    stderr: normalizeStderr(String(r.stderr ?? "")),
    error: r.error ? String(r.error) : ""
  }
}

/** 実行環境の違いで必ず出る行を除いた標準エラー */
function normalizeStderr(s: string): string {
  return s.replace(/\r\n/g, "\n").trimEnd()
}

// node で、PATH をそのままにして sh で流した結果を基準にする
const reference = new Map<string, ReturnType<typeof runHook>>()
function referenceOf(c: (typeof hookCases)[number]) {
  let r = reference.get(c.id)
  if (r === undefined) {
    r = runHook(c, shells[0], "node", basePath)
    reference.set(c.id, r)
  }
  return r
}

describe("実行環境の揃い", () => {
  // bun test に test.runIf は無いので skipIf で書く
  test.skipIf(!requireAll)(
    "CI では選んだ実行環境と OS のシェルが揃っている",
    () => {
      expect(runtimes).toEqual(only ? [only] : ALL_RUNTIMES)
      expect(hasCommand("node")).toBe(true)
      expect(shells.map((s) => s.name)).toEqual(
        isWindows ? ["sh", "pwsh", "powershell"] : ["sh"]
      )
    }
  )

  test.each(runtimes)("%s: PATH にはその実行環境だけが残る", (runtime) => {
    const p = pathWithOnly(runtime)
    expect(whichSync(runtime, p)).not.toBe("")
    for (const other of ALL_RUNTIMES.filter((r) => r !== runtime))
      expect(whichSync(other, p), `${other} が PATH に残る`).toBe("")
  })

  test.each(HOOK_FILES)("$name を持つ全プラグインの1行を流す", ({
    host,
    name
  }) => {
    const withHooks = fs
      .readdirSync(pluginsDir)
      .filter((p) => fs.existsSync(path.join(pluginsDir, p, "hooks", name)))
    expect(
      new Set(hookCases.filter((c) => c.host === host).map((c) => c.plugin))
    ).toEqual(new Set(withHooks))
  })

  test("入力の上書きは hooks.json にある1行を指す", () => {
    const keys = new Set(hookCases.map((c) => c.key))
    for (const key of Object.keys(fixtures)) expect(keys).toContain(key)
  })

  test("どのプラグインにも、node の基準で出力を返す1行がある", () => {
    const silent = [...new Set(hookCases.map((c) => c.plugin))].filter(
      (plugin) =>
        hookCases
          .filter((c) => c.plugin === plugin)
          .every((c) => referenceOf(c).stdout === "")
    )
    expect(silent).toEqual([])
  }, 300_000)

  // 出力が空の行は、例外で落ちても fail-open で exit 0 なら通ってしまう。
  // 空と分かっている行を一覧に持ち、出力が消えた行や、新しく出すようになった行を見逃さない
  test("node の基準で出力が空の行は、一覧のとおり", () => {
    const silent = hookCases
      .filter((c) => referenceOf(c).stdout === "")
      .map((c) => c.id)
    expect(silent).toEqual(SILENT_HOOKS)
  }, 300_000)
})

describe("hooks.json・grok-hooks.json の1行", () => {
  const matrix = shells.flatMap((shell) =>
    runtimes.flatMap((runtime) =>
      hookCases.map((c) => ({
        ...c,
        shell,
        runtime,
        label: `${shell.name} ${runtime} ${c.key}`
      }))
    )
  )

  test.each(matrix)("$label", (c) => {
    const ref = referenceOf(c)
    expect(ref.status, `node の基準が失敗した: ${ref.stderr}${ref.error}`).toBe(
      0
    )
    const r = runHook(c, c.shell, c.runtime, pathWithOnly(c.runtime))
    expect(r.status, r.stderr + r.error).toBe(0)
    expect(r.stderr).toBe(ref.stderr)
    if (r.stdout !== "") {
      // 出力は JSON で、hookSpecificOutput を返すならイベント名が合う
      const out = JSON.parse(r.stdout) as {
        hookSpecificOutput?: { hookEventName?: string }
      }
      expect(typeof out).toBe("object")
      if (out.hookSpecificOutput !== undefined)
        expect(out.hookSpecificOutput.hookEventName).toBe(c.event)
    }
    expect(r.stdout).toBe(ref.stdout)
  }, 120_000)
})

// --- MCP サーバー ---

type Server = { command: string; cwd?: string }

/**
 * Claude Code の .mcp.json は ${CLAUDE_PLUGIN_ROOT} を展開してプロジェクトで起動する。
 * Codex の .codex-plugin/mcp.json は相対の command と cwd をプラグインのルートから解決する
 */
const serverCases = fs
  .readdirSync(pluginsDir)
  .sort()
  .flatMap((plugin) => {
    const root = path.join(pluginsDir, plugin)
    const decls: { host: string; file: string }[] = [
      { host: "claude", file: path.join(root, ".mcp.json") },
      { host: "codex", file: path.join(root, ".codex-plugin", "mcp.json") }
    ]
    return decls
      .filter((d) => fs.existsSync(d.file))
      .flatMap((d) => {
        const json = JSON.parse(fs.readFileSync(d.file, "utf8")) as {
          mcpServers: Record<string, Server>
        }
        return Object.entries(json.mcpServers).map(([name, s]) => ({
          plugin,
          root,
          host: d.host,
          name,
          command:
            d.host === "claude"
              ? // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code が置き換える変数をそのまま書く
                s.command.replaceAll("${CLAUDE_PLUGIN_ROOT}", root)
              : path.resolve(root, s.command),
          id: `${plugin}-${d.host}-${name}`
        }))
      })
  })

/** initialize と tools/list を送り、返ったツールの名前と、終了コードと標準エラーを返す */
function handshake(
  s: (typeof serverCases)[number],
  runtime: string,
  searchPath: string
): Promise<{ tools: string[] | null; code: number | null; stderr: string }> {
  const dirs = freshDirs(path.join(tmp, s.id))
  const cwd = s.host === "claude" ? dirs.project : s.root
  return new Promise((resolve) => {
    // Windows では拡張子の無いパスから、同じ場所の .exe が起動する
    const child = spawn(s.command, [], {
      cwd,
      env: makeEnv(runtime, searchPath, dirs, s.root),
      stdio: ["pipe", "pipe", "pipe"]
    })
    let out = ""
    let stderr = ""
    let tools: string[] | null = null
    const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`)
    const timer = setTimeout(() => child.kill(), 40_000)
    child.on("error", (e) => {
      stderr += String(e)
    })
    child.stderr.on("data", (c) => {
      stderr += c
    })
    child.stdout.on("data", (c) => {
      out += c
      for (;;) {
        const i = out.indexOf("\n")
        if (i < 0) break
        const line = out.slice(0, i).trim()
        out = out.slice(i + 1)
        if (line === "") continue
        const m = JSON.parse(line) as {
          id?: number
          result?: { tools?: { name: string }[] }
        }
        if (m.id === 1) {
          send({ jsonrpc: "2.0", method: "notifications/initialized" })
          send({ jsonrpc: "2.0", id: 2, method: "tools/list" })
        } else if (m.id === 2) {
          tools = (m.result?.tools ?? []).map((t) => t.name).sort()
          child.stdin.end()
        }
      }
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ tools, code, stderr })
    })
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "runtime-smoke", version: "0" }
      }
    })
  })
}

describe("MCP サーバーの宣言", () => {
  test("MCP サーバーを宣言するプラグインがある", () => {
    expect(serverCases.length).toBeGreaterThan(0)
  })

  const matrix = runtimes.flatMap((runtime) =>
    serverCases.map((s) => ({
      ...s,
      runtime,
      label: `${runtime} ${s.plugin} ${s.host} ${s.name}`
    }))
  )

  test.each(
    matrix
  )("$label: initialize と tools/list に応答する", async (s) => {
    const ref = await handshake(s, "node", basePath)
    expect(ref.tools, `node の基準が失敗した: ${ref.stderr}`).not.toBeNull()
    const r = await handshake(s, s.runtime, pathWithOnly(s.runtime))
    expect(r.tools, r.stderr).not.toBeNull()
    expect(r.tools?.length).toBeGreaterThan(0)
    expect(r.tools).toEqual(ref.tools)
    expect(r.code, r.stderr).toBe(0)
  }, 120_000)
})
