// 集計の JSON から、利用実績の報告の Markdown を作る。数値は集計の値をそのまま書く。
import type { EnabledPlugin, Source } from "./hook-sources.js"
import type { HookRow } from "./summarize.js"

export interface Report {
  range: { since: string; until: string; timezone: string }
  retention: {
    cleanupPeriodDays: number
    oldestRecord: string | null
    rangeStartsBeforeOldest: boolean
  }
  sessions: { count: number; subagentFiles: number }
  skipped: {
    unparseableLines: number
    malformedRecords: Record<string, number>
    unknownTypes: Record<string, number>
  }
  warnings: string[]
  plugins: EnabledPlugin[]
  hooks: HookRow[]
  skills: {
    listedMax: number
    listed: string[]
    invoked: { scope: string; name: string; count: number }[]
    neverInvoked: string[]
    origins: Record<string, "user" | "project">
  }
  agents: {
    listed: string[]
    invoked: { scope: string; via: string; type: string; count: number }[]
  }
  mcpTools: {
    scope: string
    plugin: string | null
    server: string
    count: number
  }[]
  instructions: {
    scope: string
    path: string
    kind: string
    isRule: boolean
    sessions: number
    chars: number
  }[]
}

const n = (v: number): string => v.toLocaleString("en-US")

// 表のセルに入れる。縦棒と改行で表が崩れないようにし、バッククォートを外す。
const cell = (s: string): string =>
  s.replaceAll("|", "\\|").replaceAll("\n", " ").replaceAll("`", "'")

const code = (s: string): string => `\`${cell(s)}\``

const table = (head: string[], rows: string[][]): string =>
  [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${r.join(" | ")} |`)
  ].join("\n")

const day = (iso: string, timezone: string): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date(iso))

function sourceLabel(h: HookRow): string {
  const s: Source = h.source
  switch (s.attribution) {
    case "exact":
      return s.kind === "settings" ? `設定 ${code(s.name ?? "")}` : `${s.name}`
    case "inferred":
      return `${s.name}(推定)`
    case "ambiguous":
      return `候補: ${s.candidates.join(", ")}`
    default: {
      const hint = h.command ?? h.excerpt
      return hint ? `不明 ${code(hint)}` : "不明"
    }
  }
}

const HOOK_HEAD = [
  "出どころ",
  "イベント",
  "回数",
  "文字数",
  "1回あたり",
  "本文の種類"
]

function hookTable(rows: HookRow[]): string {
  if (!rows.length) return "記録されていない。"
  const body = table(
    HOOK_HEAD,
    rows.map((h) => [
      sourceLabel(h),
      h.event,
      n(h.recorded),
      n(h.chars),
      n(Math.round(h.chars / h.recorded)),
      h.distinctContents === null ? "-" : n(h.distinctContents)
    ])
  )
  return body
}

const UNKNOWN_NOTE =
  "出どころが「不明」の行は、キャッシュからも消えたプラグインの hook か、Claude Code 2.1.319 の記録(コマンドの代わりに番号が残る)である。"

const EVERY_TURN = new Set(["UserPromptSubmit", "Stop"])

// 同じ本文を繰り返し注入しているか。出どころが同じ固定の hook が 2 本あると本文は 2 種類になるので、
// 種類が回数の半分以下なら繰り返しとみなす。本文が毎回変わる hook は種類が回数に近い。
export const repeatsSameText = (h: HookRow): boolean =>
  h.distinctContents !== null &&
  h.recorded >= 2 &&
  h.distinctContents * 2 <= h.recorded

const prefixOf = (name: string): string | null =>
  name.includes(":") ? name.split(":")[0] : null

const SCOPE_LABEL = {
  user: "ユーザー",
  project: "プロジェクト(共有)",
  local: "手元"
} as const

const PLUGIN_METHOD =
  '無効にするには `/plugin` を使うか、`claude plugin disable <プラグイン>` を実行する。有効にしている設定が「プロジェクト(共有)」のものを手元だけで外すなら、`.claude/settings.local.json` の `enabledPlugins` で `"<プラグイン>": false` にする。'

const SKILL_METHOD =
  '無効にするには、置き場所に合う settings ファイルの `skillOverrides` でスキル名に `"off"` を指定する。ユーザーのスキルは `~/.claude/settings.json`、プロジェクトのスキルは `.claude/settings.json`(共有)か `.claude/settings.local.json`(手元だけ)に書く。`/名前` での起動を残すなら `"user-invocable-only"`、説明だけを外すなら `"name-only"` にする。'

const HOOK_METHOD =
  "プラグインの hook だけを止める設定は無いので、止めるにはプラグインごと無効にする。settings ファイルの hook は、そのファイルの `hooks` から外す。"

function hookStop(h: HookRow): string {
  if (h.source.kind === "settings")
    return `${code(h.source.name ?? "")} から外す`
  if (h.source.kind === "plugin") return "プラグインを無効にする"
  return "-"
}

export function renderReport(r: Report): string {
  const out: string[] = ["# raziel 利用実績の報告"]
  const tz = r.range.timezone
  const spanDays = Math.round(
    (Date.parse(r.range.until) - Date.parse(r.range.since)) / 86_400_000
  )

  // 集計の範囲
  const scope: string[] = [
    `- 期間: ${day(r.range.since, tz)} 〜 ${day(r.range.until, tz)}(${tz}、${spanDays}日)`,
    `- セッション: ${n(r.sessions.count)}件(サブエージェントの記録 ${n(r.sessions.subagentFiles)}件)`
  ]
  const malformed = Object.entries(r.skipped.malformedRecords)
  const unknown = Object.entries(r.skipped.unknownTypes)
  const skippedParts = [
    r.skipped.unparseableLines
      ? `JSON として読めない行 ${n(r.skipped.unparseableLines)}件`
      : "",
    ...malformed.map(([k, v]) => `形の合わない ${k} ${n(v)}件`),
    ...unknown.map(([k, v]) => `知らない種類 ${k} ${n(v)}件`)
  ].filter(Boolean)
  scope.push(
    `- 読み飛ばした記録: ${skippedParts.length ? skippedParts.join("、") : "なし"}`
  )
  if (r.retention.rangeStartsBeforeOldest && r.retention.oldestRecord)
    scope.push(
      `- 期間の始まりが最古の記録(${day(r.retention.oldestRecord, tz)})より前である。保持期間(${r.retention.cleanupPeriodDays}日)を過ぎて消えた記録か、その頃にセッションが無かった。`
    )
  for (const w of r.warnings) scope.push(`- 警告: ${w}`)
  out.push("## 集計の範囲", scope.join("\n"))
  if (r.sessions.count === 0) return `${out.join("\n\n")}\n`

  const main = r.hooks.filter((h) => h.scope === "main")
  const sub = r.hooks.filter((h) => h.scope === "subagent")

  // 毎セッション読み込まれるもの
  const instr = r.instructions.filter((i) => i.scope === "main")
  out.push(
    "## 毎セッション読み込まれるもの",
    "### 指示書",
    instr.length
      ? table(
          ["パス", "種類", "文字数", "読み込まれたセッション"],
          instr.map((i) => [
            code(i.path),
            i.isRule ? `${i.kind}(paths 付きの rules)` : i.kind,
            n(i.chars),
            n(i.sessions)
          ])
        )
      : "記録されていない。",
    "### SessionStart の hook の注入",
    hookTable(main.filter((h) => h.event === "SessionStart")),
    "### スキルの一覧",
    `1つのセッションの一覧は最大 ${n(r.skills.listedMax)}件。期間中に一覧に載った名前は ${n(r.skills.listed.length)}件。`
  )

  out.push(
    "## 毎ターン注入されるもの",
    hookTable(main.filter((h) => EVERY_TURN.has(h.event))),
    "## ツールの実行ごとに注入されるもの",
    hookTable(
      main.filter((h) => h.event !== "SessionStart" && !EVERY_TURN.has(h.event))
    ),
    "## サブエージェントで注入されるもの",
    hookTable(sub),
    `サブエージェントの記録で読み込まれた指示書は ${n(r.instructions.filter((i) => i.scope === "subagent").length)}件。`
  )
  if (r.hooks.some((h) => h.source.attribution === "unknown"))
    out.push(UNKNOWN_NOTE)

  // 使われた実績
  const invokedNames = new Set(r.skills.invoked.map((s) => s.name))
  const plugins = new Set(r.plugins.map((p) => p.name))
  const groupOf = (name: string): string => {
    const p = prefixOf(name)
    if (p) return plugins.has(p) ? p : `${p}(導入済みのプラグインに無い)`
    const origin = r.skills.origins[name]
    if (origin)
      return origin === "user" ? "ユーザーのスキル" : "プロジェクトのスキル"
    return "同梱か同期のスキル"
  }
  const groups = new Map<string, { listed: number; unused: number }>()
  for (const name of r.skills.listed) {
    const g = groups.get(groupOf(name)) ?? { listed: 0, unused: 0 }
    g.listed++
    if (!invokedNames.has(name)) g.unused++
    groups.set(groupOf(name), g)
  }
  out.push(
    "## 使われた実績",
    "### スキル",
    r.skills.invoked.length
      ? table(
          ["スキル", "記録", "起動の回数"],
          r.skills.invoked.map((s) => [
            code(s.name),
            s.scope === "main" ? "主要" : "サブエージェント",
            n(s.count)
          ])
        )
      : "起動されたスキルは無い。",
    "一覧に載ったスキルを出どころごとに数えると、次のとおり。プラグインのスキルは1つずつ無効にできないので、起動されなかった数は参考として示す。",
    table(
      ["出どころ", "一覧に載った", "起動されなかった"],
      [...groups]
        .sort((a, b) => b[1].listed - a[1].listed)
        .map(([g, v]) => [g, n(v.listed), n(v.unused)])
    ),
    "### エージェント",
    `期間中に一覧に載った種類は ${n(r.agents.listed.length)}件。`,
    r.agents.invoked.length
      ? table(
          ["種類", "記録", "経路", "起動の回数"],
          r.agents.invoked.map((a) => [
            code(a.type),
            a.scope === "main" ? "主要" : "サブエージェント",
            a.via === "workflow" ? "Workflow" : "Agent ツール",
            n(a.count)
          ])
        )
      : "起動されたエージェントは無い。",
    "### MCP のツール",
    r.mcpTools.length
      ? table(
          ["サーバー", "プラグイン", "記録", "使用の回数"],
          r.mcpTools.map((m) => [
            code(m.server),
            m.plugin ?? "-",
            m.scope === "main" ? "主要" : "サブエージェント",
            n(m.count)
          ])
        )
      : "使われた MCP のツールは無い。"
  )

  // 無効にする候補
  const used = (p: string): boolean =>
    r.skills.invoked.some((s) => prefixOf(s.name) === p) ||
    r.agents.invoked.some((a) => prefixOf(a.type) === p) ||
    r.mcpTools.some((m) => m.plugin === p)
  const hookCharsOf = (p: string): number =>
    r.hooks
      .filter((h) => h.source.kind === "plugin" && h.source.name === p)
      .reduce((sum, h) => sum + h.chars, 0)
  const pluginRows = r.plugins
    .map((p) => ({
      p,
      skills: r.skills.listed.filter((s) => prefixOf(s) === p.name).length,
      hookChars: hookCharsOf(p.name)
    }))
    .filter((x) => !used(x.p.name) && (x.skills > 0 || x.hookChars > 0))
    .sort((a, b) => b.hookChars - a.hookChars || b.skills - a.skills)
  const skillRows = Object.entries(r.skills.origins).filter(
    ([name]) => r.skills.listed.includes(name) && !invokedNames.has(name)
  )
  const hookRows = r.hooks.filter(repeatsSameText)

  const cautions = [
    "使われなかったのは、期間中に使う機会が無かっただけのこともある。候補は外すかを検討する材料で、不要と判断したものではない。設定は変えていない。"
  ]
  if (spanDays < 14)
    cautions.push(
      `期間が${spanDays}日と短いので、ふだん使うものも候補に挙がりやすい。`
    )
  out.push(
    "## 無効にする候補",
    cautions.join(""),
    "### プラグイン",
    "期間中に、スキル・エージェント・MCP のツールのどれも使われなかったプラグイン。外すと、そのプラグインの hook も止まる。",
    ...(pluginRows.length
      ? [
          PLUGIN_METHOD,
          table(
            [
              "プラグイン",
              "一覧に載るスキル",
              "hook の注入の文字数",
              "有効にしている設定"
            ],
            pluginRows.map((x) => [
              code(x.p.key),
              n(x.skills),
              n(x.hookChars),
              SCOPE_LABEL[x.p.scope]
            ])
          )
        ]
      : ["該当なし。"]),
    "### ユーザーとプロジェクトのスキル",
    ...(skillRows.length
      ? [
          SKILL_METHOD,
          table(
            ["スキル", "置き場所"],
            skillRows.map(([name, origin]) => [
              code(name),
              origin === "user" ? "ユーザー" : "プロジェクト"
            ])
          )
        ]
      : ["該当なし。"]),
    "### 同じ本文を繰り返し注入している hook",
    "本文の種類が回数の半分以下の hook。毎回同じ文でも規律として必要なことがあるので、量と回数を示すにとどめる。",
    ...(hookRows.length
      ? [
          HOOK_METHOD,
          table(
            [
              "出どころ",
              "記録",
              "イベント",
              "回数",
              "本文の種類",
              "文字数",
              "止める方法"
            ],
            hookRows.map((h) => [
              sourceLabel(h),
              h.scope === "main" ? "主要" : "サブエージェント",
              h.event,
              n(h.recorded),
              n(h.distinctContents ?? 0),
              n(h.chars),
              hookStop(h)
            ])
          )
        ]
      : ["該当なし。"])
  )
  return `${out.join("\n\n")}\n`
}
