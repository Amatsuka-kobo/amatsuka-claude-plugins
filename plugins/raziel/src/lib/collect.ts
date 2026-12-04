// 指示の衝突の判定に使う本文を、今の設定を表す1つのセッション(元のセッション)から集める。
// 記録は読むだけで、外部へ送らない。
import { statSync } from "node:fs"
import path from "node:path"
import type { Project, SessionFiles } from "./locate.js"
import { normalizeInstructionPath } from "./locate.js"
import { isObj, isStr, isStrArray, readJsonl } from "./records.js"
import type { Attributor, HookRow, SkillContext } from "./summarize.js"
import { Summary } from "./summarize.js"

export type Frequency =
  | "毎ターン"
  | "毎セッション"
  | "ツールの実行ごと"
  | "サブエージェント"

const ORDER: Frequency[] = [
  "毎ターン",
  "毎セッション",
  "ツールの実行ごと",
  "サブエージェント"
]

export interface Item {
  id: string
  frequency: Frequency
  // 出どころの見出し。同じ本文を持つ出どころが複数あれば並べる
  labels: string[]
  text: string
  chars: number
  truncated: boolean
}

export const ITEM_MAX = 8_000
export const TOTAL_MAX = 80_000
export const PAGE_MAX = 25_000
const MIN_CHARS = 20

const count = (s: string): number => [...s].length

// 行末と末尾の空白を除く。末尾の改行だけが違う本文を別の件にしないため。
export const normalize = (s: string): string =>
  s
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trim()

// 見出しに使う文字列から改行を除く。
const oneLine = (s: string): string => s.replace(/\s*\n\s*/g, " ").trim()

// 元のセッションを選ぶ。指定が無ければ、最後に書き込まれた主要の記録とする。
export function pickSession(
  sessions: SessionFiles[],
  id?: string
): SessionFiles | undefined {
  if (id)
    return sessions.find((s) => path.basename(s.sessionFile, ".jsonl") === id)
  return [...sessions].sort(
    (a, b) => statSync(b.sessionFile).mtimeMs - statSync(a.sessionFile).mtimeMs
  )[0]
}

const TOOL_EVENTS = new Set([
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PostToolBatch"
])

function hookFrequency(h: HookRow): Frequency {
  if (h.scope === "subagent") return "サブエージェント"
  if (h.event === "UserPromptSubmit" || h.event === "Stop") return "毎ターン"
  if (h.event === "SessionStart") return "毎セッション"
  if (TOOL_EVENTS.has(h.event)) return "ツールの実行ごと"
  return "毎セッション"
}

function hookLabel(h: HookRow): string {
  const s = h.source
  const name =
    s.attribution === "ambiguous"
      ? `候補: ${s.candidates.join(", ")}`
      : s.attribution === "inferred"
        ? `${s.name}(推定)`
        : s.kind === "settings"
          ? `設定 ${s.name}`
          : `${s.name}`
  return oneLine(`hook / ${h.event} / ${name}`)
}

interface Raw {
  frequency: Frequency
  label: string
  text: string
}

// 主要の記録から、output style・指示書・MCP サーバーの指示を、記録の順に当てて最後の状態を取る。
async function readSessionState(
  file: string,
  project: Project,
  at: number
): Promise<Raw[]> {
  let style: { name: string; prompt: string } | null = null
  const files = new Map<string, string>()
  const mcp = new Map<string, string>()
  for await (const line of readJsonl(file)) {
    if (!line.ok || !isObj(line.value)) continue
    if (afterCutoff(line.value, at)) continue
    const a = line.value.attachment
    if (line.value.type !== "attachment" || !isObj(a)) continue
    if (a.type === "output_style_instructions") {
      let s: unknown = a.style
      if (isStr(s)) {
        try {
          s = JSON.parse(s)
        } catch {
          // 解釈できない文字列は、外したのか分からないので直前の値を残す
          continue
        }
      }
      // style が null の記録は、output style を外したことを表す
      style =
        isObj(s) && isStr(s.prompt)
          ? { name: isStr(s.name) ? s.name : "不明", prompt: s.prompt }
          : null
    } else if (a.type === "instructions" && Array.isArray(a.files)) {
      for (const f of a.files)
        if (isObj(f) && isStr(f.path) && isStr(f.content))
          files.set(normalizeInstructionPath(f.path, project), f.content)
      if (isStrArray(a.removed))
        for (const p of a.removed)
          files.delete(normalizeInstructionPath(p, project))
    } else if (a.type === "nested_memory") {
      const c = a.content
      if (isObj(c) && isStr(c.path) && isStr(c.content))
        files.set(normalizeInstructionPath(c.path, project), c.content)
    } else if (a.type === "mcp_instructions_delta") {
      const names = isStrArray(a.addedNames) ? a.addedNames : []
      const blocks = isStrArray(a.addedBlocks) ? a.addedBlocks : []
      names.forEach((n, i) => {
        if (isStr(blocks[i])) mcp.set(n, blocks[i])
      })
      if (isStrArray(a.removedNames))
        for (const n of a.removedNames) mcp.delete(n)
    }
  }
  const raws: Raw[] = []
  if (style)
    raws.push({
      frequency: "毎セッション",
      label: oneLine(`output style / ${style.name}`),
      text: style.prompt
    })
  for (const [p, text] of files)
    raws.push({
      frequency: "毎セッション",
      label: oneLine(`指示書 / ${p}`),
      text
    })
  for (const [n, text] of mcp)
    raws.push({
      frequency: "毎セッション",
      label: oneLine(`MCP サーバーの指示 / ${n}`),
      text
    })
  return raws
}

// 目次を作った時刻より後に書かれたレコードは読まない。目次とページで件を揃えるため。
const afterCutoff = (rec: Record<string, unknown>, at: number): boolean => {
  if (!isStr(rec.timestamp)) return false
  const t = Date.parse(rec.timestamp)
  return !Number.isNaN(t) && t > at
}

// hook の行を、セッションをまたいで同じものと見なすためのキー。
export const rowKey = (h: HookRow): string =>
  [
    h.scope,
    h.event,
    h.record,
    h.command ?? "",
    h.source.kind,
    h.source.name ?? ""
  ].join("\0")

// 本文が毎回変わる行。3回以上注入され、すべての本文が異なる。
export const isDynamic = (h: HookRow): boolean =>
  h.recorded >= 3 && h.distinctContents === h.recorded

// 本文が毎回変わる行のキー。出どころが ambiguous の注入文は本文ごとに別の行になるので、
// 同じキーの行の回数と本文の種類を合算してから判定する。
export function dynamicRowKeys(rows: HookRow[]): Set<string> {
  const sums = new Map<string, { recorded: number; distinct: number }>()
  for (const h of rows) {
    if (h.distinctContents === null) continue
    const k = rowKey(h)
    const s = sums.get(k) ?? { recorded: 0, distinct: 0 }
    s.recorded += h.recorded
    s.distinct += h.distinctContents
    sums.set(k, s)
  }
  return new Set(
    [...sums]
      .filter(([, s]) => s.recorded >= 3 && s.distinct === s.recorded)
      .map(([k]) => k)
  )
}

export interface Excluded {
  blocking: number
  unknown: number
  dynamic: number
}

// 判定に使う hook の注入文。検査の結果を返す文・毎回変わる文・出どころの分からない文は外す。
// 毎回変わるかは元のセッションの回数だけでは決まらないので、直近の記録で毎回変わった行(dynamicKeys)も外す。
export function hookRaws(
  rows: (HookRow & { texts: string[] })[],
  dynamicKeys: Set<string> = new Set(),
  excluded: Excluded = { blocking: 0, unknown: 0, dynamic: 0 }
): Raw[] {
  const local = dynamicRowKeys(rows)
  return rows
    .filter((h) => {
      if (h.record === "hook_blocking_error") excluded.blocking++
      else if (h.source.attribution === "unknown") excluded.unknown++
      else if (local.has(rowKey(h)) || dynamicKeys.has(rowKey(h)))
        excluded.dynamic++
      else return true
      return false
    })
    .flatMap((h) =>
      h.texts.map((text) => ({
        frequency: hookFrequency(h),
        label: hookLabel(h),
        text
      }))
    )
}

// 同じ本文をまとめ、頻度と量の順に並べ、件と全体の上限で切る。
export function buildItems(raws: Raw[]): {
  items: Item[]
  omitted: number
  short: number
} {
  const merged = new Map<string, Raw & { labels: string[] }>()
  let short = 0
  for (const r of raws) {
    const text = normalize(r.text)
    if (count(text) < MIN_CHARS) {
      short++
      continue
    }
    const m = merged.get(text)
    if (!m) merged.set(text, { ...r, text, labels: [r.label] })
    else {
      if (!m.labels.includes(r.label)) m.labels.push(r.label)
      // 頻度の高い方に置く
      if (ORDER.indexOf(r.frequency) < ORDER.indexOf(m.frequency))
        m.frequency = r.frequency
    }
  }
  const sorted = [...merged.values()].sort(
    (a, b) =>
      ORDER.indexOf(a.frequency) - ORDER.indexOf(b.frequency) ||
      count(b.text) - count(a.text)
  )
  const items: Item[] = []
  let total = 0
  let omitted = 0
  for (const m of sorted) {
    const room = Math.min(ITEM_MAX, TOTAL_MAX - total)
    if (room < 200) {
      omitted++
      continue
    }
    const chars = [...m.text]
    const truncated = chars.length > room
    const text = truncated ? chars.slice(0, room).join("") : m.text
    total += count(text)
    items.push({
      id: `I${items.length + 1}`,
      frequency: m.frequency,
      labels: m.labels,
      text,
      chars: chars.length,
      truncated
    })
  }
  return { items, omitted, short }
}

// 本文の中の ~~~~ より長い囲みの記号を作る。
const fenceFor = (text: string): string => {
  const longest = Math.max(
    3,
    ...[...text.matchAll(/~{3,}/g)].map((m) => m[0].length)
  )
  return "~".repeat(Math.max(4, longest + 1))
}

const itemBlock = (it: Item): string => {
  const fence = fenceFor(it.text)
  const head = `## ${it.id} ${it.labels.join("、")} / ${it.frequency}`
  const note = it.truncated
    ? `\n\n本文は ${it.chars.toLocaleString("en-US")}字のうち先頭だけを載せた。`
    : ""
  return `${head}${note}\n\n${fence}text\n${it.text}\n${fence}`
}

export function paginate(items: Item[]): Item[][] {
  const pages: Item[][] = []
  let page: Item[] = []
  let size = 0
  for (const it of items) {
    const s = count(itemBlock(it))
    if (page.length && size + s > PAGE_MAX) {
      pages.push(page)
      page = []
      size = 0
    }
    page.push(it)
    size += s
  }
  if (page.length) pages.push(page)
  return pages
}

export interface Collected {
  sessionId: string
  // 目次を作った時刻(エポックミリ秒)。これより後に書かれたレコードは読まない
  at: number
  subagentFiles: number
  items: Item[]
  pages: Item[][]
  omitted: number
  excluded: Excluded & { short: number }
}

// 直近の記録で本文が毎回変わった hook の行を、元のセッションの回数だけでは判定できない行の判定に使う。
export const DYNAMIC_WINDOW_DAYS = 7

async function dynamicKeys(
  project: Project,
  sessions: SessionFiles[],
  sources: Attributor,
  skillContext: SkillContext,
  at: number
): Promise<Set<string>> {
  const summary = new Summary(
    project,
    { since: at - DYNAMIC_WINDOW_DAYS * 86_400_000, until: at },
    sources,
    skillContext
  )
  for (const s of sessions) {
    await summary.addFile(s.sessionFile, "main")
    for (const f of s.subagentFiles) await summary.addFile(f, "subagent")
  }
  return dynamicRowKeys(summary.result().hooks)
}

export async function collect(
  project: Project,
  session: SessionFiles,
  sessions: SessionFiles[],
  sources: Attributor,
  skillContext: SkillContext,
  at: number
): Promise<Collected> {
  const summary = new Summary(
    project,
    { since: Number.NEGATIVE_INFINITY, until: at },
    sources,
    skillContext
  )
  summary.captureTexts()
  await summary.addFile(session.sessionFile, "main")
  for (const f of session.subagentFiles) await summary.addFile(f, "subagent")
  const excluded: Excluded = { blocking: 0, unknown: 0, dynamic: 0 }
  const raws = [
    ...hookRaws(
      summary.capturedInjections(),
      await dynamicKeys(project, sessions, sources, skillContext, at),
      excluded
    ),
    ...(await readSessionState(session.sessionFile, project, at))
  ]
  const { items, omitted, short } = buildItems(raws)
  return {
    sessionId: path.basename(session.sessionFile, ".jsonl"),
    at,
    subagentFiles: session.subagentFiles.length,
    items,
    pages: paginate(items),
    omitted,
    excluded: { ...excluded, short }
  }
}

export function renderIndex(c: Collected): string {
  const lines = [
    "# 判定の入力の目次",
    "",
    `- 元のセッション: ${c.sessionId}(サブエージェントの記録 ${c.subagentFiles}件)`,
    `- 読んだ記録の時点: ${new Date(c.at).toISOString()}(--at ${c.at})`
  ]
  const ex = c.excluded
  const parts = [
    ex.blocking ? `検査の結果を返す hook ${ex.blocking}行` : "",
    ex.dynamic ? `本文が毎回変わる hook ${ex.dynamic}行` : "",
    ex.unknown ? `出どころを割り出せない hook ${ex.unknown}行` : "",
    ex.short ? `20字未満の本文 ${ex.short}件` : ""
  ].filter(Boolean)
  if (parts.length) lines.push(`- 入力から外したもの: ${parts.join("、")}`)
  if (!c.items.length) {
    lines.push(
      "- 判定の入力が無い。元のセッションに、比べられる指示の本文が記録されていない。"
    )
    return `${lines.join("\n")}\n`
  }
  const total = c.items.reduce((s, it) => s + count(it.text), 0)
  lines.push(
    `- 件数: ${c.items.length}件 / 合計 ${total.toLocaleString("en-US")}字 / ページ: ${c.pages.length}`
  )
  if (c.omitted)
    lines.push(
      `- 全体の上限(${TOTAL_MAX.toLocaleString("en-US")}字)を超えたため、${c.omitted}件を入力から外した。`
    )
  if (c.items.some((it) => it.truncated))
    lines.push("- 本文が長い件は、先頭だけを入力にした。")
  lines.push(
    "",
    "| ID | 出どころ | 頻度 | 文字数 | ページ |",
    "| --- | --- | --- | --- | --- |"
  )
  c.pages.forEach((page, p) => {
    for (const it of page)
      lines.push(
        `| ${it.id} | ${it.labels.join("、").replaceAll("|", "\\|")} | ${it.frequency} | ${it.chars.toLocaleString("en-US")} | ${p + 1} |`
      )
  })
  return `${lines.join("\n")}\n`
}

export function renderPage(c: Collected, n: number): string {
  const page = c.pages[n - 1]
  if (!page)
    return `ページ ${n} は無い。ページは 1 から ${c.pages.length} までである。\n`
  return `# 判定の入力 ページ ${n}/${c.pages.length}(元のセッション: ${c.sessionId}、--at ${c.at})\n\n${page.map(itemBlock).join("\n\n")}\n`
}
