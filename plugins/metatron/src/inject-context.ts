#!/usr/bin/env node
// SessionStart・SubagentStart の注入 hook。
//
// ARCHITECTURE の正本(ルートの ARCHITECTURE.md)の本文を注入する。メインセッションには
// SessionStart で案内文と本文を、サブエージェントには SubagentStart で本文を渡す。
// CLAUDE.md の @メンションを経由しないので、利用者の CLAUDE.md に metatron 用の行は要らない。
// 入力の hook_event_name が SubagentStart ならサブエージェント向けを、それ以外(無い・読めないを
// 含む)は SessionStart 向けを組み立てる。
//
// 出力の形式は契約 `harness-docs/design/2026-08-16-file-contract-freeze.md` §13。
//
// 不変条件:
// 1. 出力の総文字数は additionalContext の上限(PLATFORM_MAX_CHARS)以下に収める。超えると
//    Claude Code は本文の代わりにファイルパスと先頭 2,000 文字だけを渡す。本文を
//    全文 → 見出しと各セクションの要約 1 行 → 見出しだけ → パスの案内だけ、の順に縮退させる。
// 2. 案内文(CLI の絶対パスなど)は縮退で削らず、常に出力の先頭に置く。
// 3. セクションの分解は lib のパーサ(parseArchitectureForRead・scanFences)を使う。CLI が
//    1 セクションと見なす範囲と、注入が切り出す範囲を食い違わせない。
//
// 第 2 層(機構自身の動作)なので**フェイルオープン**する。設定の解決が例外で失敗したときは
// 何も出さずに exit 0 で終える。誤った CLI パスを広告しないためである。
// SessionStart では文書が無くても CLI の案内は出す。`/metatron:init` がその状態で CLI を使う。
// SubagentStart では文書が無ければ何も出さない。

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  type ArchitectureDocument,
  type ArchitectureSection,
  type FenceScan,
  readArchitectureFile,
  scanFences
} from "./lib/architecture.js"
import { existingMentions } from "./lib/claude-md.js"
import {
  LEGACY_ARCHITECTURE_PATH,
  loadConfig,
  type ResolvedConfig
} from "./lib/config.js"
import { injectContext } from "./lib/emit.js"

/** Claude Code が additionalContext に課す上限。超えると本文の代わりにファイルパスが渡る。 */
const PLATFORM_MAX_CHARS = 10_000
/** 警告行の上限。 */
const MAX_WARNING_LINES = 3
/** stdin を待つ上限。stdin が閉じない環境でも hook を固まらせない。 */
const STDIN_TIMEOUT_MS = 2000
/** 廃止した rules 3 ファイルの既定の置き場。残っていたら移行を案内する。 */
const LEGACY_RULES_DIR = ".claude/rules/metatron"
/** 廃止した rules のファイル名。置き場に他のファイルがあっても、これだけを旧 rules とみなす。 */
const LEGACY_RULES_FILES = [
  "conventions.md",
  "protected-paths.md",
  "testing-policy.md"
]

// 旧版の config は `paths.rulesDir` で rules の置き場を変えられた。現行の config の解決は
// このキーを無視するので、移行の案内のためだけに設定ファイルを直接読む。
function legacyRulesDir(config: ResolvedConfig): string {
  try {
    const raw = JSON.parse(fs.readFileSync(config.configPath, "utf8")) as {
      paths?: { rulesDir?: unknown }
    }
    const dir = raw?.paths?.rulesDir
    // 旧版の解決(契約 §3 規則 2・3)が受け付けた値だけを使う。旧版が拒否した値
    // (空文字列・絶対パス・"." のように docRoot そのものを指す値・ルート外)のときは、
    // 旧版と同じく既定の置き場を見る。
    if (typeof dir === "string" && dir.trim() !== "") {
      const value = dir.replace(/\\/g, "/")
      const looksAbsolute =
        path.isAbsolute(value) ||
        /^[A-Za-z]:\//.test(value) ||
        value.startsWith("//")
      const relative = path.relative(
        config.docRoot,
        path.resolve(config.docRoot, value)
      )
      const escapes =
        relative === "" ||
        relative === ".." ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
      if (!looksAbsolute && !escapes) return relative.split(path.sep).join("/")
    }
  } catch {
    // 設定が無い・読めないときは既定の置き場を見る。
  }
  return LEGACY_RULES_DIR
}

// hook 自身の位置からプラグインルートを求める。ソース(src/)からもバンドル(scripts/)からも
// 1 階層上がプラグインルートになる(契約 §12)。
function metatronCliPath(env: NodeJS.ProcessEnv): string {
  const fromEnv = env.CLAUDE_PLUGIN_ROOT
  const root =
    typeof fromEnv === "string" && fromEnv !== ""
      ? path.resolve(fromEnv)
      : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
  return path.join(root, "scripts", "metatron.mjs")
}

// 呼び出し規約は契約 §12。
function cliLines(cli: string): string[] {
  return [
    `全文取得は次の CLI を使う(絶対パス。M = ${cli}):`,
    "  読む:     node M get architecture",
    "※長い入力は一時ファイルへ書き、--input <path> で渡す(CLI の呼び出し規約)。"
  ]
}

// 更新は stage → commit の CLI 手順を見せず、スキルへ誘導する。手順が見えると、
// スキルを起動せずに CLI へ直行し、乖離の検出・草案の検査・承認の手順を飛ばす。
function updateLines(): string[] {
  return [
    "ARCHITECTURE の更新は、Skill ツールで metatron:updating-architecture を起動して行う。",
    "計画書に stage-* の手順が書かれていても、先にスキルを起動する。"
  ]
}

// 今後の振る舞いを残す前に置き場を決めさせる。判定表の中身は毎セッション読ませない。
const PLACEMENT_LINE =
  "今後の振る舞いを残すとき(置き場を指定されたときを除き、頼まれたときも、自分で memory などに残そうとするときも)は、書く前に Skill ツールで metatron:placing-instructions を起動し、置き場を決める。"

// 移行が要る状態の案内。旧 rules が残っている、または CLAUDE.md に @メンションが残っている。
function migrationLines(
  config: ResolvedConfig,
  hasArchitecture: boolean
): { lines: string[]; screen: string[] } {
  const lines: string[] = []
  const rulesDir = legacyRulesDir(config)
  if (
    LEGACY_RULES_FILES.some((name) =>
      fs.existsSync(path.join(config.docRoot, rulesDir, name))
    )
  ) {
    lines.push(
      `廃止した rules(${rulesDir}/)が残っている。/metatron:update で ARCHITECTURE と CLAUDE.md へ移行する。`
    )
  }
  if (!hasArchitecture) return { lines, screen: lines }
  // 設定ファイルが無いことは文書の読み込みに影響しないので、画面には出さずモデルにだけ伝える。
  const screen = [...lines]
  if (!fs.existsSync(config.configPath)) {
    lines.push(
      "metatron.config.json が無く、codiel が metatron の利用を判定できない。/metatron:update で作る。"
    )
  }
  // 本文はこの hook が注入するので、正本を指す @行が残ると二重に読み込まれる。
  // 0.6 までの link-claude-md は旧既定や独自パスを指す行を書いたので、移した後に指す先が
  // 無くなった行も探す。フォルダの文書や残した旧既定の文書を指す行は、消すと読まれなく
  // なるので案内しない。
  const { duplicate, dangling } = staleMentions(config)
  if (duplicate.length > 0) {
    const line = `CLAUDE.md に ${duplicate.map((rel) => `@${rel}`).join("・")} が残っており、本文が二重に読み込まれる。/metatron:update で消す。`
    lines.push(line)
    screen.push(line)
  }
  if (dangling.length > 0) {
    const line = `CLAUDE.md の ${dangling.map((rel) => `@${rel}`).join("・")} は指す先が無い(移した後の残り)。/metatron:update で消す。`
    lines.push(line)
    screen.push(line)
  }
  return { lines, screen }
}

// 設定ファイルの paths.architecture に書かれた値を、名前によらずそのまま集める。
// 0.6 までは独自の名前のファイルを正本にできたので、その @行を見つけるのに使う。
function rawArchitecturePaths(config: ResolvedConfig): string[] {
  try {
    const raw = JSON.parse(fs.readFileSync(config.configPath, "utf8")) as {
      paths?: { architecture?: unknown }
    }
    const value = raw?.paths?.architecture
    const items = Array.isArray(value) ? value : [value]
    return items
      .filter((v): v is string => typeof v === "string" && v.trim() !== "")
      .map((v) => path.posix.normalize(v.replace(/\\/g, "/")))
  } catch {
    return []
  }
}

// CLAUDE.md の @行を 2 つに分けて返す。1 つは正本を指す行(二重の読み込み)である。
// もう 1 つは ARCHITECTURE の文書を指していたが、指す先が無くなった行である。
function staleMentions(config: ResolvedConfig): {
  duplicate: string[]
  dangling: string[]
} {
  const mentions = [...existingMentions(config.docRoot)]
  const documents = new Set([
    LEGACY_ARCHITECTURE_PATH,
    ...rawArchitecturePaths(config)
  ])
  const duplicate: string[] = []
  const dangling: string[] = []
  for (const rel of mentions) {
    const absolute = path.resolve(config.docRoot, rel)
    if (rel === config.architectureRelative) {
      duplicate.push(rel)
      continue
    }
    const looksLikeArchitecture =
      documents.has(rel) || path.basename(rel) === config.architectureRelative
    if (looksLikeArchitecture && !fs.existsSync(absolute)) dangling.push(rel)
  }
  return { duplicate, dangling }
}

// ---------------------------------------------------------------------------
// 要約(縮退の 2 つ目のステージ)
// ---------------------------------------------------------------------------

function toLf(text: string): string {
  return text.replace(/\r\n/g, "\n")
}

function trimEnd(text: string): string {
  return text.replace(/\s+$/, "")
}

// 文の途中で切らない。句点があればそこまで、無ければ行全体を採る。
function firstSentence(text: string): string {
  const at = text.indexOf("。")
  if (at >= 0) return text.slice(0, at + 1)
  return text
}

// 表の区切り行。パイプを含み、罫線の文字(ハイフン・コロン・パイプ・空白)だけからなる。
function isTableDelimiter(line: string): boolean {
  return line.includes("|") && /^[-\s|:]+$/.test(line)
}

// 次の非空行の添字。フェンスに入ったら打ち切る(フェンスの開始行は表の一部になり得ない)。
function nextNonEmptyLine(scan: FenceScan, from: number): number {
  for (let i = from; i < scan.lines.length; i++) {
    if (scan.insideFence[i]) return -1
    if (scan.lines[i].text.trim() !== "") return i
  }
  return -1
}

// 表の本体行を読み飛ばし、最後に読み飛ばした行の添字を返す。
// 空行・パイプを含まない行・フェンスの開始で表は終わる。
function tableEndLine(scan: FenceScan, from: number): number {
  let i = from
  while (i < scan.lines.length && !scan.insideFence[i]) {
    const text = scan.lines[i].text.trim()
    if (text === "" || !text.includes("|")) break
    i++
  }
  return i - 1
}

// 要約に採るのは「そのセクションのフェンス外の最初の散文行」。
// 表・コードフェンス・Mermaid の中身・小見出しは採らない。
function summarizeSection(section: ArchitectureSection): string | null {
  const scan = scanFences(section.body)
  for (let i = 0; i < scan.lines.length; i++) {
    if (scan.insideFence[i]) continue
    const line = scan.lines[i].text.trim()
    if (line === "") continue
    if (/^#{1,6}\s/.test(line)) continue // 小見出し
    // パイプを含む行の次の非空行が区切り行ならヘッダー行とみなし、表を丸ごと飛ばす
    // (GFM は行頭・行末のパイプを省略できるため、先頭パイプの有無で判定してはならない)。
    if (line.includes("|")) {
      const delim = nextNonEmptyLine(scan, i + 1)
      if (delim >= 0 && isTableDelimiter(scan.lines[delim].text.trim())) {
        i = tableEndLine(scan, delim + 1)
        continue
      }
    }
    if (line.startsWith("|")) continue // 表の断片(ヘッダーと区切りを伴わない行)
    if (/^[-=*_\s|:]+$/.test(line)) continue // 表の区切り・水平線・箇条書きの空項目
    if (line.startsWith("<!--")) continue // コメント
    const prose = trimEnd(
      line.replace(/^([-*+]|\d+[.)])\s+/, "").replace(/^>\s?/, "")
    ).trim()
    if (prose === "") continue
    return firstSentence(prose)
  }
  return null
}

// ---------------------------------------------------------------------------
// 本文の組み立てと縮退
// ---------------------------------------------------------------------------

type ArchMode = "full" | "outline" | "headings" | "none"

/** 縮退の順。上限に収まった最初のステージを使う。 */
const ARCH_MODES: readonly ArchMode[] = ["full", "outline", "headings", "none"]

function renderArchitecture(
  config: ResolvedConfig,
  doc: ArchitectureDocument,
  mode: ArchMode
): string {
  const head = `## 技術的前提(${config.architectureRelative})`
  const readAll = `全文は ${config.architecturePath} を Read する`
  if (mode === "none") return `${head}\n\n${readAll}。`
  if (mode === "headings") {
    return [
      head,
      "",
      `${readAll}(以下はセクションの一覧)。`,
      "",
      ...doc.sections.map((s) => `- ${s.heading}`)
    ].join("\n")
  }
  if (mode === "outline") {
    return [
      head,
      "",
      `${readAll}(以下はセクションの一覧と各セクションの要約 1 行)。`,
      "",
      ...doc.sections.map((s) => {
        const summary = summarizeSection(s)
        return summary === null
          ? `- ${s.heading}`
          : `- ${s.heading}: ${summary}`
      })
    ].join("\n")
  }
  // 最初の `##` より前の本文(前置き)も載せる。タイトル行(`# ...`)だけは見出しと重なるので除く。
  const preamble = trimEnd(
    toLf(doc.preamble).replace(/^\s*#\s[^\n]*(\n|$)/, "")
  ).trim()
  const parts = [
    preamble,
    ...doc.sections.map((s) => trimEnd(toLf(s.raw)))
  ].filter((raw) => raw !== "")
  return [head, ...parts].join("\n\n")
}

// 案内文の後に本文を置き、上限に収まる最初のステージを使う。どのステージでも収まらないときは案内文だけを出す。
function fitToBudget(
  guide: string,
  config: ResolvedConfig,
  doc: ArchitectureDocument
): string {
  // セクションが無い文書では、見出しの一覧に載せるものが無いので全文とパスの案内だけを試す。
  const modes =
    doc.sections.length === 0 ? (["full", "none"] as const) : ARCH_MODES
  for (const mode of modes) {
    const content = `${guide}\n\n${renderArchitecture(config, doc, mode)}\n`
    if (content.length <= PLATFORM_MAX_CHARS) return content
  }
  return capToBudget(`${guide}\n\n${renderArchitecture(config, doc, "none")}\n`)
}

// 上限を超える出力を切り詰める。案内が異常に長いとき(壊れた設定の値など)の最後の守りである。
function capToBudget(content: string): string {
  return content.length <= PLATFORM_MAX_CHARS
    ? content
    : `${content.slice(0, PLATFORM_MAX_CHARS - 1)}\n`
}

/** 警告 1 行の上限。設定の値をそのまま埋め込む警告が出力を占めないようにする。 */
const MAX_WARNING_CHARS = 300

function clipWarning(warning: string): string {
  return warning.length <= MAX_WARNING_CHARS
    ? warning
    : `${warning.slice(0, MAX_WARNING_CHARS)}…`
}

// 文書が無い・読めない・空白だけのとき doc は null。読めなかった理由は warnings に入る。
function readArchitecture(config: ResolvedConfig): {
  doc: ArchitectureDocument | null
  unreadable: boolean
  warnings: string[]
} {
  const file = readArchitectureFile(config.architecturePath)
  const empty = !file.exists || file.text.trim() === ""
  return {
    doc: empty ? null : file.doc,
    unreadable: !file.exists && file.warnings.length > 0,
    warnings: file.warnings
  }
}

function buildSessionStart(
  config: ResolvedConfig,
  env: NodeJS.ProcessEnv
): { content: string; systemMessage?: string } {
  const cli = metatronCliPath(env)
  const arch = readArchitecture(config)
  const hasArchitecture = arch.doc !== null

  const lines = ["# metatron: 案内", ""]
  if (!hasArchitecture) {
    // 読めない正本や移す候補があるときに init を案内すると、正本を一から起こして文書が 2 つになる。
    lines.push(
      arch.unreadable
        ? `正本の ${config.architectureRelative} を読めない。権限などを確かめる。**\`/metatron:init\` で作り直さない。**`
        : config.migrationCandidates.length > 0
          ? `正本の ${config.architectureRelative} がまだ無い。**新しく作らず、${config.migrationCandidates.join("・")} を \`/metatron:update\` で移す。**`
          : "このプロジェクトにはまだ ARCHITECTURE が無い。**`/metatron:init` で作成する。**",
      ...cliLines(cli)
    )
  } else {
    lines.push(
      `${config.architectureRelative} は metatron の管理下にあり、本文(上限を超えるときは短くしたもの)をこの案内の後に載せる。**直接編集は PreToolUse hook が拒否する。**`,
      ...cliLines(cli),
      ...updateLines(),
      "サブエージェントには SubagentStart hook が同じ本文を注入する。委譲の依頼文には、文書の原文も要約も書き写さない。"
    )
  }
  lines.push(PLACEMENT_LINE)
  const migration = migrationLines(config, hasArchitecture)
  lines.push(...migration.lines)
  // 設定由来の理由(壊れた設定・未知 version・パス不正)は伏せない(契約 §2)。
  const warnings = [...config.warnings, ...arch.warnings].slice(
    0,
    MAX_WARNING_LINES
  )
  for (const warning of warnings) lines.push(`※注意: ${clipWarning(warning)}`)
  const guide = lines.join("\n")
  // 二重の読み込み・旧 rules は、モデル経由でなく画面にも出す。
  return {
    content:
      arch.doc === null
        ? capToBudget(`${guide}\n`)
        : fitToBudget(guide, config, arch.doc),
    ...(migration.screen.length === 0
      ? {}
      : { systemMessage: `metatron: ${migration.screen.join(" ")}` })
  }
}

// SubagentStart はサブエージェントの再開やチームメイトのメッセージごとにも発火する。
// 同じサブエージェントに本文を重ねないよう、注入した agent_id をプラグインのデータ領域に記録する。
// 記録できないとき(データ領域が無い・書けない)は毎回注入する(フェイルオープン)。
// ponytail: 記録は消さずに溜まる。1 件 0 バイトなので、増えて困ったら古いものを消す処理を足す。
function alreadyInjected(
  env: NodeJS.ProcessEnv,
  sessionId: unknown,
  agentId: unknown
): boolean {
  const data = env.CLAUDE_PLUGIN_DATA
  if (typeof data !== "string" || data === "") return false
  if (typeof agentId !== "string" || agentId === "") return false
  const session = typeof sessionId === "string" ? sessionId : "unknown"
  const name = `${session}__${agentId}`.replace(/[^A-Za-z0-9._-]/g, "_")
  const marker = path.join(data, "subagent-injected", name)
  try {
    if (fs.existsSync(marker)) return true
    fs.mkdirSync(path.dirname(marker), { recursive: true })
    fs.writeFileSync(marker, "")
  } catch {
    // 記録できなくても注入は続ける。
  }
  return false
}

// サブエージェント向け。文書が無いとき・除外一覧にある agent_type のとき・同じサブエージェントに
// 注入済みのときは何も出さない(null)。更新と記録はメインセッションが行うので、CLI と更新の案内は載せない。
function buildSubagentStart(
  config: ResolvedConfig,
  input: InjectHookInput,
  env: NodeJS.ProcessEnv
): string | null {
  const agentType = input.agent_type
  if (
    typeof agentType === "string" &&
    config.excludeAgentTypes.includes(agentType)
  )
    return null
  const arch = readArchitecture(config)
  if (arch.doc === null) return null
  if (alreadyInjected(env, input.session_id, input.agent_id)) return null
  const guide = [
    "# metatron: ARCHITECTURE",
    "",
    "以下はプロジェクトの技術的前提である。前提として読むだけにし、直接編集しない。"
  ].join("\n")
  return fitToBudget(guide, config, arch.doc)
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

interface InjectHookInput {
  cwd?: unknown
  hook_event_name?: unknown
  session_id?: unknown
  agent_id?: unknown
  agent_type?: unknown
}

// 入力から cwd・イベント名・agent_type を取る。stdin が閉じない環境で固まらないよう時間で打ち切る。
function readHookInput(): Promise<InjectHookInput> {
  return new Promise((resolve) => {
    let data = ""
    let settled = false
    const finish = (value: InjectHookInput): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      process.stdin.destroy()
      finish({})
    }, STDIN_TIMEOUT_MS)
    process.stdin.setEncoding("utf8")
    process.stdin.on("data", (chunk) => {
      data += chunk
    })
    process.stdin.on("end", () => {
      try {
        const parsed: unknown = JSON.parse(data)
        finish(
          typeof parsed === "object" && parsed !== null
            ? (parsed as InjectHookInput)
            : {}
        )
      } catch {
        finish({})
      }
    })
    process.stdin.on("error", () => finish({}))
  })
}

try {
  const hookInput = await readHookInput()
  const startDir =
    typeof hookInput.cwd === "string" && hookInput.cwd !== ""
      ? hookInput.cwd
      : process.cwd()
  const config = loadConfig(startDir)
  // イベント名は hooks.json が引数で渡す。stdin を読めないときにサブエージェントへ
  // SessionStart 向けの案内を出さないためである。引数が無ければ入力の値を使い、
  // それも SubagentStart でなければ SessionStart として扱う。
  const event = process.argv[2] ?? hookInput.hook_event_name
  if (event === "SubagentStart") {
    const content = buildSubagentStart(config, hookInput, process.env)
    if (content !== null) injectContext(content, undefined, "SubagentStart")
  } else {
    const { content, systemMessage } = buildSessionStart(config, process.env)
    injectContext(content, systemMessage)
  }
} catch {
  // フェイルオープン(契約 §12)。何も出力せず正常終了する。
}
