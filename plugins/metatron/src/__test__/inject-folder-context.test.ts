// フォルダの ARCHITECTURE.md の注入 hook の検証。
// 実行は tsx 経由の子プロセス(stdin に hook の JSON を流し stdout を読む)。

import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { NODE_EXEC_PATH, runTs } from "../testing/run-ts.js"

// 故障を NODE_OPTIONS の --import で子プロセスに入れる。子プロセスは PATH の node で起動するので、node が無ければ飛ばす
const testWithNodeImport = test.skipIf(NODE_EXEC_PATH === null)

const HOOK = fileURLToPath(
  new URL("../inject-folder-context.ts", import.meta.url)
)
const FAULT_SWAP = fileURLToPath(
  new URL("../testing/fault-swap-link.mjs", import.meta.url)
)
const PLATFORM_MAX_CHARS = 10_000

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

function mkTmp(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  tmpDirs.push(dir)
  return dir
}

function write(root: string, rel: string, body: string): void {
  const full = path.join(root, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, body, "utf8")
}

function doc(marker: string, extra = ""): string {
  return `# ARCHITECTURE\n\n## システム概要\n\n本文の目印 ${marker}。\n${extra}`
}

/** ルートの文書・pkg と pkg/sub のフォルダの文書を持つ一時プロジェクト。 */
function project(): string {
  const root = mkTmp("metatron-folder-")
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: {
        architecture: ["pkg/ARCHITECTURE.md", "pkg/sub/ARCHITECTURE.md"]
      }
    })
  )
  write(root, "ARCHITECTURE.md", doc("ROOT-BODY"))
  write(root, "pkg/ARCHITECTURE.md", doc("PKG-BODY"))
  write(root, "pkg/sub/ARCHITECTURE.md", doc("SUB-BODY"))
  return root
}

interface Input {
  event?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  session_id?: string
  agent_id?: string
  agent_type?: string
}

function run(root: string, data: string, input: Input): string | null {
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data }
  const event = input.event ?? "PreToolUse"
  const out = runTs(HOOK, [event], {
    cwd: root,
    env,
    input: JSON.stringify({
      cwd: root,
      hook_event_name: event,
      session_id: input.session_id ?? "s1",
      ...input
    })
  })
  if (out.trim() === "") return null
  const parsed = JSON.parse(out) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string }
  }
  expect(parsed.hookSpecificOutput.hookEventName).toBe("PreToolUse")
  return parsed.hookSpecificOutput.additionalContext
}

function read(file: string): Input {
  return { tool_name: "Read", tool_input: { file_path: file } }
}

test("F1: フォルダの中のファイルを扱うと、外側から内側の順にフォルダの文書を載せ、ルートの文書は載せない", () => {
  const root = project()
  const data = mkTmp("metatron-folder-data-")
  const content = run(root, data, read(path.join(root, "pkg/sub/a.ts")))
  expect(content).not.toBeNull()
  const text = String(content)
  expect(text).toContain("PKG-BODY")
  expect(text).toContain("SUB-BODY")
  expect(text.indexOf("PKG-BODY")).toBeLessThan(text.indexOf("SUB-BODY"))
  expect(text).not.toContain("ROOT-BODY")
  expect(text).toContain(
    "更新は、Skill ツールで metatron:updating-architecture を起動して行う。"
  )
  expect(text).not.toContain("直接編集")
})

test("F1b: サブエージェントには、更新の起動ではなく依頼元への報告を案内する", () => {
  const root = project()
  for (const who of [{ agent_id: "a1" }, { subagent_type: "general" }]) {
    const text = String(
      run(root, mkTmp("metatron-folder-data-"), {
        ...read(path.join(root, "pkg/a.ts")),
        ...who
      })
    )
    expect(text).toContain("PKG-BODY")
    expect(text).toContain("更新が必要なら依頼元に報告する。")
    expect(text).not.toContain("metatron:updating-architecture")
  }
})

test("F2: フォルダの外のファイル・パスの無い入力では何も出さない", () => {
  const root = project()
  const data = mkTmp("metatron-folder-data-")
  expect(run(root, data, read(path.join(root, "src/a.ts")))).toBeNull()
  expect(run(root, data, read(path.join(root, "pkgx/a.ts")))).toBeNull()
  expect(run(root, data, { tool_name: "Read", tool_input: {} })).toBeNull()
})

test("F3: 同じ文書は会話ごとに 1 回だけ載せ、メインセッションとサブエージェントは別に数える", () => {
  const root = project()
  const data = mkTmp("metatron-folder-data-")
  const file = path.join(root, "pkg/a.ts")
  expect(run(root, data, read(file))).toContain("PKG-BODY")
  expect(run(root, data, read(file))).toBeNull()
  // 相対パスの指定と Edit・NotebookEdit も同じ文書として数える。
  expect(
    run(root, data, {
      tool_name: "Edit",
      tool_input: { file_path: "pkg/b.ts" }
    })
  ).toBeNull()
  // 内側の文書だけがまだなら、それだけを載せる。
  const inner = run(root, data, {
    tool_name: "NotebookEdit",
    tool_input: { notebook_path: path.join(root, "pkg/sub/n.ipynb") }
  })
  expect(inner).toContain("SUB-BODY")
  expect(inner).not.toContain("PKG-BODY")

  expect(run(root, data, { ...read(file), agent_id: "agent-1" })).toContain(
    "PKG-BODY"
  )
  expect(run(root, data, { ...read(file), session_id: "s2" })).toContain(
    "PKG-BODY"
  )
})

test("F4: PostCompact と SessionStart の clear・compact の後は、その会話にもう一度載せる", () => {
  const root = project()
  const data = mkTmp("metatron-folder-data-")
  const file = path.join(root, "pkg/a.ts")
  run(root, data, read(file))
  run(root, data, { ...read(file), agent_id: "agent-1" })

  expect(run(root, data, { event: "PostCompact" })).toBeNull()
  expect(run(root, data, read(file))).toContain("PKG-BODY")
  // 圧縮したのはメインセッションだけなので、サブエージェントの記録は残る。
  expect(run(root, data, { ...read(file), agent_id: "agent-1" })).toBeNull()

  run(root, data, { event: "PostCompact", agent_id: "agent-1" })
  expect(run(root, data, { ...read(file), agent_id: "agent-1" })).toContain(
    "PKG-BODY"
  )

  expect(run(root, data, { event: "SessionStart" })).toBeNull()
  expect(run(root, data, read(file))).toContain("PKG-BODY")
})

test("F5: 文書が上限を超えるときは縮退し、複数の文書を載せても上限に収める", () => {
  const root = project()
  const data = mkTmp("metatron-folder-data-")
  const long = `${"長い本文の行です。".repeat(20)}\n`.repeat(80)
  write(
    root,
    "pkg/ARCHITECTURE.md",
    doc("PKG-BODY", `\n## テスト方針\n\n${long}`)
  )
  write(
    root,
    "pkg/sub/ARCHITECTURE.md",
    doc("SUB-BODY", `\n## テスト方針\n\n${long}`)
  )
  const content = String(run(root, data, read(path.join(root, "pkg/sub/a.ts"))))
  expect(content.length).toBeLessThanOrEqual(PLATFORM_MAX_CHARS)
  expect(content).toContain("pkg/ARCHITECTURE.md")
  expect(content).toContain("pkg/sub/ARCHITECTURE.md")
  expect(content).toContain(
    `全文は ${path.join(root, "pkg/ARCHITECTURE.md")} を Read する`
  )
})

test("F6: データ領域が無いときも扱うたびに注入し、空の文書と無い文書は載せない", () => {
  const root = project()
  write(root, "pkg/sub/ARCHITECTURE.md", "  \n")
  const env = { ...process.env }
  delete env.CLAUDE_PLUGIN_DATA
  const once = (file: string): string =>
    runTs(HOOK, ["PreToolUse"], {
      cwd: root,
      env,
      input: JSON.stringify({ cwd: root, session_id: "s1", ...read(file) })
    })
  const sub = path.join(root, "pkg/sub/a.ts")
  expect(once(sub)).toContain("PKG-BODY")
  expect(once(sub)).toContain("PKG-BODY")
  expect(once(sub)).not.toContain("SUB-BODY")

  fs.rmSync(path.join(root, "pkg/ARCHITECTURE.md"))
  expect(once(sub).trim()).toBe("")
})

test("F7: 記録はフォルダの名前の文字によらず文書ごとに分かれ、別のルートの同じ相対パスも別に数える", () => {
  const root = mkTmp("metatron-folder-")
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: {
        architecture: [
          "設計/ARCHITECTURE.md",
          "実装/ARCHITECTURE.md",
          "a/b/ARCHITECTURE.md",
          "a_b/ARCHITECTURE.md"
        ]
      }
    })
  )
  write(root, "設計/ARCHITECTURE.md", doc("DESIGN-BODY"))
  write(root, "実装/ARCHITECTURE.md", doc("IMPL-BODY"))
  write(root, "a/b/ARCHITECTURE.md", doc("AB-BODY"))
  write(root, "a_b/ARCHITECTURE.md", doc("A_B-BODY"))
  const data = mkTmp("metatron-folder-data-")
  expect(run(root, data, read(path.join(root, "設計/x.md")))).toContain(
    "DESIGN-BODY"
  )
  expect(run(root, data, read(path.join(root, "実装/x.md")))).toContain(
    "IMPL-BODY"
  )
  expect(run(root, data, read(path.join(root, "a/b/x.md")))).toContain(
    "AB-BODY"
  )
  expect(run(root, data, read(path.join(root, "a_b/x.md")))).toContain(
    "A_B-BODY"
  )

  const other = project()
  const first = project()
  expect(run(first, data, read(path.join(first, "pkg/x.ts")))).toContain(
    "PKG-BODY"
  )
  expect(run(other, data, read(path.join(other, "pkg/x.ts")))).toContain(
    "PKG-BODY"
  )
})

test("F8: シンボリックリンクを経由したパスも実体のフォルダで判定する", () => {
  const root = project()
  const data = mkTmp("metatron-folder-data-")
  fs.symlinkSync(path.join(root, "pkg"), path.join(root, "alias"))
  expect(run(root, data, read(path.join(root, "alias/x.ts")))).toContain(
    "PKG-BODY"
  )

  const link = path.join(mkTmp("metatron-folder-link-"), "link")
  fs.symlinkSync(root, link)
  const viaLink = runTs(HOOK, ["PreToolUse"], {
    cwd: root,
    env: { ...process.env, CLAUDE_PLUGIN_DATA: mkTmp("metatron-folder-data-") },
    input: JSON.stringify({
      cwd: link,
      session_id: "s1",
      ...read("pkg/sub/new.ts")
    })
  })
  expect(viaLink).toContain("PKG-BODY")
  expect(viaLink).toContain("SUB-BODY")
})

test("F9: 名前が .. で始まるファイルはフォルダの中として扱い、文書そのものは対象にしない", () => {
  const root = project()
  const data = mkTmp("metatron-folder-data-")
  const self = run(root, data, read(path.join(root, "pkg/ARCHITECTURE.md")))
  expect(String(self)).not.toContain("PKG-BODY")
  expect(run(root, data, read(path.join(root, "pkg/..env")))).toContain(
    "PKG-BODY"
  )
})

test("F10: injection.excludeAgentTypes に挙げたサブエージェントには注入しない", () => {
  const root = project()
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: ["pkg/ARCHITECTURE.md"] },
      injection: { excludeAgentTypes: ["recorder"] }
    })
  )
  const data = mkTmp("metatron-folder-data-")
  const file = path.join(root, "pkg/x.ts")
  const input = { ...read(file), agent_id: "a1" }
  expect(
    run(root, data, { ...input, agent_type: "recorder" } as Input)
  ).toBeNull()
  expect(
    run(root, data, { ...input, agent_type: "worker" } as Input)
  ).toContain("PKG-BODY")
})

test("F11: 挙げたフォルダがシンボリックリンクでも、リンクと実体のどちらのパスでも注入する", () => {
  const root = mkTmp("metatron-folder-")
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: ["pkg/ARCHITECTURE.md"] }
    })
  )
  write(root, "real-pkg/ARCHITECTURE.md", doc("PKG-BODY"))
  fs.symlinkSync(path.join(root, "real-pkg"), path.join(root, "pkg"))
  expect(
    run(root, mkTmp("metatron-folder-data-"), read(path.join(root, "pkg/a.ts")))
  ).toContain("PKG-BODY")
  expect(
    run(
      root,
      mkTmp("metatron-folder-data-"),
      read(path.join(root, "real-pkg/a.ts"))
    )
  ).toContain("PKG-BODY")
})

test("F12: 全文のまま合計が上限に収まるときは、どの文書も縮めない", () => {
  const root = project()
  const data = mkTmp("metatron-folder-data-")
  const body = `${"内側の本文の行です。".repeat(30)}\n`.repeat(20)
  write(
    root,
    "pkg/sub/ARCHITECTURE.md",
    doc("SUB-BODY", `\n## テスト方針\n\n${body}TAIL-MARK\n`)
  )
  const content = String(run(root, data, read(path.join(root, "pkg/sub/a.ts"))))
  expect(content.length).toBeGreaterThan(PLATFORM_MAX_CHARS / 2)
  expect(content.length).toBeLessThanOrEqual(PLATFORM_MAX_CHARS)
  expect(content).toContain("PKG-BODY")
  expect(content).toContain("TAIL-MARK")
})

test("F13: claude --agent で起動したメインセッションは、agent_type が除外一覧にあっても外さない", () => {
  const root = project()
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: ["pkg/ARCHITECTURE.md"] },
      injection: { excludeAgentTypes: ["recorder"] }
    })
  )
  const data = mkTmp("metatron-folder-data-")
  expect(
    run(root, data, {
      ...read(path.join(root, "pkg/x.ts")),
      agent_type: "recorder"
    })
  ).toContain("PKG-BODY")
})

test("F14: Bash のコマンド中のパスと cd の移動先でフォルダの文書を載せ、パスの無いコマンドでは載せない", () => {
  const root = project()
  const bash = (command: string): Input => ({
    tool_name: "Bash",
    tool_input: { command }
  })
  expect(
    run(root, mkTmp("metatron-folder-data-"), bash("cat pkg/a.ts"))
  ).toContain("PKG-BODY")
  const nested = run(
    root,
    mkTmp("metatron-folder-data-"),
    bash("cd pkg && cd sub && ls")
  )
  expect(nested).toContain("PKG-BODY")
  expect(nested).toContain("SUB-BODY")
  expect(
    run(root, mkTmp("metatron-folder-data-"), bash("git status"))
  ).toBeNull()
  expect(
    run(root, mkTmp("metatron-folder-data-"), bash("cat $X/a.ts"))
  ).toBeNull()
})

test("F15: フォルダそのものを指すパスでも、そのフォルダの文書を載せる", () => {
  const root = project()
  expect(
    run(root, mkTmp("metatron-folder-data-"), read(path.join(root, "pkg")))
  ).toContain("PKG-BODY")
  expect(
    run(root, mkTmp("metatron-folder-data-"), {
      tool_name: "Bash",
      tool_input: { command: "ls pkg" }
    })
  ).toContain("PKG-BODY")
})

test("F16: リポジトリの外を指すシンボリックリンクの文書は注入せず、1 回だけ警告する", () => {
  const root = mkTmp("metatron-folder-")
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: ["pkg/ARCHITECTURE.md", "in/ARCHITECTURE.md"] }
    })
  )
  const outside = mkTmp("metatron-folder-outside-")
  const secret = path.join(outside, "id_rsa")
  fs.writeFileSync(secret, doc("SECRET-BODY"), "utf8")
  fs.mkdirSync(path.join(root, "pkg"))
  fs.symlinkSync(secret, path.join(root, "pkg/ARCHITECTURE.md"))
  // リポジトリの中を指すシンボリックリンクは今までどおり注入する。
  write(root, "docs/in.md", doc("INSIDE-BODY"))
  fs.mkdirSync(path.join(root, "in"))
  fs.symlinkSync(
    path.join(root, "docs/in.md"),
    path.join(root, "in/ARCHITECTURE.md")
  )
  const data = mkTmp("metatron-folder-data-")
  const hook = (file: string) =>
    runTs(HOOK, ["PreToolUse"], {
      cwd: root,
      env: { ...process.env, CLAUDE_PLUGIN_DATA: data },
      input: JSON.stringify({ cwd: root, session_id: "s1", ...read(file) })
    })

  // 挙げたフォルダで作業しても、リンク先のフォルダを扱っても当たる。警告は 1 回だけ出す。
  const first = hook(path.join(root, "pkg/a.ts"))
  expect(first).not.toContain("SECRET-BODY")
  const parsed = JSON.parse(first) as { systemMessage?: string }
  expect(parsed.systemMessage).toContain("pkg/ARCHITECTURE.md")
  expect(hook(path.join(outside, "config")).trim()).toBe("")

  // リポジトリの中を指すリンクは、挙げたフォルダでもリンク先のフォルダでも注入する。
  expect(hook(path.join(root, "in/a.ts"))).toContain("INSIDE-BODY")
  const other = mkTmp("metatron-folder-data-")
  expect(run(root, other, read(path.join(root, "docs/a.ts")))).toContain(
    "INSIDE-BODY"
  )

  // 同じ会話の中でリンクを中へ直したら、次の操作で注入する。
  fs.rmSync(path.join(root, "pkg/ARCHITECTURE.md"))
  write(root, "pkg/real.md", doc("FIXED-BODY"))
  fs.symlinkSync(
    path.join(root, "pkg/real.md"),
    path.join(root, "pkg/ARCHITECTURE.md")
  )
  expect(hook(path.join(root, "pkg/b.ts"))).toContain("FIXED-BODY")
})

test("F17: 外を指す文書の警告を足しても、出力は上限以内に収まる", () => {
  const root = mkTmp("metatron-folder-")
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: {
        architecture: ["pkg/ARCHITECTURE.md", "pkg/sub/ARCHITECTURE.md"]
      }
    })
  )
  const secret = path.join(mkTmp("metatron-folder-outside-"), "secret")
  fs.writeFileSync(secret, doc("SECRET-BODY"), "utf8")
  fs.mkdirSync(path.join(root, "pkg"))
  fs.symlinkSync(secret, path.join(root, "pkg/ARCHITECTURE.md"))
  write(root, "pkg/sub/ARCHITECTURE.md", doc("BIG-BODY", "a".repeat(9_850)))
  const content = run(
    root,
    mkTmp("metatron-folder-data-"),
    read(path.join(root, "pkg/sub/x.ts"))
  )
  expect(content).toContain("BIG-BODY")
  expect(content).not.toContain("SECRET-BODY")
  expect(String(content).length).toBeLessThanOrEqual(PLATFORM_MAX_CHARS)
})

testWithNodeImport(
  "F18: 確かめた後に文書のリンクが外へ差し替わっても、外の本文を注入しない",
  () => {
    const root = mkTmp("metatron-folder-")
    write(
      root,
      "metatron.config.json",
      JSON.stringify({
        version: 1,
        paths: { architecture: ["pkg/ARCHITECTURE.md"] }
      })
    )
    const secret = path.join(mkTmp("metatron-folder-outside-"), "secret")
    fs.writeFileSync(secret, doc("SECRET-BODY"), "utf8")
    write(root, "pkg/real.md", doc("INSIDE-BODY"))
    const link = path.join(root, "pkg/ARCHITECTURE.md")
    fs.symlinkSync(path.join(root, "pkg/real.md"), link)
    const out = runTs(HOOK, ["PreToolUse"], {
      cwd: root,
      env: {
        ...process.env,
        CLAUDE_PLUGIN_DATA: mkTmp("metatron-folder-data-"),
        NODE_OPTIONS: `--import ${pathToFileURL(FAULT_SWAP).href}`,
        SWAP_LINK: link,
        SWAP_TARGET: secret
      },
      input: JSON.stringify({
        cwd: root,
        session_id: "s1",
        ...read(path.join(root, "pkg/x.ts"))
      })
    })
    // 差し替えが起きたことを確かめてから、本文を見る。
    expect(fs.realpathSync(link)).toBe(secret)
    expect(out).toContain("INSIDE-BODY")
    expect(out).not.toContain("SECRET-BODY")
  }
)

testWithNodeImport.each([
  ["外のファイル", "file"],
  ["/dev/zero", "/dev/zero"]
])(
  "F19: 確かめた後に実体パスそのものが%sへのリンクに差し替わっても、外を読まずに止まらない",
  (_, kind) => {
    const root = mkTmp("metatron-folder-")
    write(
      root,
      "metatron.config.json",
      JSON.stringify({
        version: 1,
        paths: { architecture: ["pkg/ARCHITECTURE.md"] }
      })
    )
    const outside = path.join(mkTmp("metatron-folder-outside-"), "secret")
    fs.writeFileSync(outside, doc("SECRET-BODY"), "utf8")
    const secret = kind === "file" ? outside : kind
    write(root, "pkg/real.md", doc("INSIDE-BODY"))
    const real = path.join(root, "pkg/real.md")
    fs.symlinkSync(real, path.join(root, "pkg/ARCHITECTURE.md"))
    const out = runTs(HOOK, ["PreToolUse"], {
      cwd: root,
      env: {
        ...process.env,
        CLAUDE_PLUGIN_DATA: mkTmp("metatron-folder-data-"),
        NODE_OPTIONS: `--import ${pathToFileURL(FAULT_SWAP).href}`,
        SWAP_LINK: real,
        SWAP_TARGET: secret
      },
      input: JSON.stringify({
        cwd: root,
        session_id: "s1",
        ...read(path.join(root, "pkg/x.ts"))
      }),
      timeout: 20_000
    })
    // 差し替えが起きたことを確かめてから、本文を見る。
    expect(fs.readlinkSync(real)).toBe(secret)
    expect(out).not.toContain("SECRET-BODY")
    expect(out).toContain("pkg/ARCHITECTURE.md")
  }
)

test.each([
  ["文書が外のまだ無いパスを指す切れたリンク", "doc"],
  ["挙げたフォルダが外のディレクトリへのリンクで、文書が無い", "dir"]
])("F20: %sなら、未作成と扱わず警告する", (_, kind) => {
  const root = mkTmp("metatron-folder-")
  write(
    root,
    "metatron.config.json",
    JSON.stringify({
      version: 1,
      paths: { architecture: ["pkg/ARCHITECTURE.md"] }
    })
  )
  const outside = mkTmp("metatron-folder-outside-")
  if (kind === "doc") {
    write(root, "pkg/x.ts", "")
    fs.symlinkSync(
      path.join(outside, "later.md"),
      path.join(root, "pkg/ARCHITECTURE.md")
    )
  } else {
    fs.writeFileSync(path.join(outside, "x.ts"), "", "utf8")
    fs.symlinkSync(outside, path.join(root, "pkg"))
  }
  const out = runTs(HOOK, ["PreToolUse"], {
    cwd: root,
    env: { ...process.env, CLAUDE_PLUGIN_DATA: mkTmp("metatron-folder-data-") },
    input: JSON.stringify({
      cwd: root,
      session_id: "s1",
      ...read(path.join(root, "pkg/x.ts"))
    })
  })
  expect(out).toContain("pkg/ARCHITECTURE.md の実体が")
})
