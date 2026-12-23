// ARCHITECTURE の本文を注入の上限に収める。
//
// Claude Code は additionalContext が上限(PLATFORM_MAX_CHARS)を超えると、本文の代わりに
// ファイルパスと先頭 2,000 文字だけを渡す。そこで本文を
// 全文 → 見出しと各セクションの要約 1 行 → 見出しだけ → パスの案内だけ、の順に縮退させる。
// ルートの文書の注入(inject-context)とフォルダの文書の注入(inject-folder-context)が使う。

import {
  type ArchitectureDocument,
  type ArchitectureSection,
  type FenceScan,
  scanFences
} from "./architecture.js"

/** Claude Code が additionalContext に課す上限。超えると本文の代わりにファイルパスが渡る。 */
export const PLATFORM_MAX_CHARS = 10_000

// ---------------------------------------------------------------------------
// 要約(縮退の 2 つ目のステージ)
// ---------------------------------------------------------------------------

function toLf(text: string): string {
  return text.replace(/\r\n/g, "\n")
}

function trimEnd(text: string): string {
  return text.replace(/\s+$/, "")
}

// 文の終わり。句点か、空白が続くピリオドとする。略語のピリオドは文の終わりとみなさない。
const SENTENCE_END = /。|(?<!\b(?:e\.g|i\.e|etc|vs|cf))\.\s/i

/** 1 文を探すためにつなぐ行数の上限。 */
const MAX_SENTENCE_LINES = 5

// `from` 行目から始まる段落の最初の 1 文を採る。折り返した続きの行はつなぐ。
// 上限までに文が終わらなければ、最初の行だけを採る。
function firstSentence(scan: FenceScan, from: number, first: string): string {
  let text = first
  for (let i = from + 1; ; i++) {
    const at = `${text} `.search(SENTENCE_END)
    if (at >= 0) return text.slice(0, at + 1)
    if (i >= scan.lines.length || i > from + MAX_SENTENCE_LINES) return first
    const next = scan.lines[i].text.trim()
    // 空行・フェンス・見出し・箇条書き・引用・表・コメントで段落は終わる。
    if (
      scan.insideFence[i] ||
      next === "" ||
      /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||<!--|`{3,}|~{3,})/.test(next)
    ) {
      return first
    }
    // 日本語の行は空白を挟まずにつなぐ。
    text += /[^\x20-\x7e]$/.test(text) ? next : ` ${next}`
  }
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
    return firstSentence(scan, i, prose)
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
  relative: string,
  absolutePath: string,
  doc: ArchitectureDocument,
  mode: ArchMode
): string {
  const head = `## 技術的前提(${relative})`
  const readAll = `全文は ${absolutePath} を Read する`
  // 最初の `##` より前の本文(前置き)。タイトル行(`# ...`)だけは見出しと重なるので除く。
  const preamble = trimEnd(
    toLf(doc.preamble).replace(/^\s*#\s[^\n]*(\n|$)/, "")
  ).trim()
  // 縮めたときは前置きを載せないので、あることだけを示す。frontmatter は本文に数えない。
  const preambleBody = toLf(doc.preamble)
    .replace(/^---\n[\s\S]*?\n---(\n|$)/, "")
    .replace(/^\s*#\s[^\n]*(\n|$)/, "")
    .trim()
  const notice =
    preambleBody === "" || doc.sections.length === 0
      ? []
      : ["最初の ## 見出しより前にも本文がある。", ""]
  if (mode === "none") {
    return trimEnd([head, "", `${readAll}。`, "", ...notice].join("\n"))
  }
  if (mode === "headings") {
    return [
      head,
      "",
      `${readAll}(以下はセクションの一覧)。`,
      "",
      ...notice,
      ...doc.sections.map((s) => `- ${s.heading}`)
    ].join("\n")
  }
  if (mode === "outline") {
    return [
      head,
      "",
      `${readAll}(以下はセクションの一覧と各セクションの要約 1 行)。`,
      "",
      ...notice,
      ...doc.sections.map((s) => {
        const summary = summarizeSection(s)
        return summary === null
          ? `- ${s.heading}`
          : `- ${s.heading}: ${summary}`
      })
    ].join("\n")
  }
  const parts = [
    preamble,
    ...doc.sections.map((s) => trimEnd(toLf(s.raw)))
  ].filter((raw) => raw !== "")
  return [head, ...parts].join("\n\n")
}

// 案内文の後に本文を置き、上限に収まる最初のステージを使う。どのステージでも収まらないときは案内文だけを出す。
export function fitToBudget(
  guide: string,
  relative: string,
  absolutePath: string,
  doc: ArchitectureDocument,
  max: number = PLATFORM_MAX_CHARS
): string {
  // セクションが無い文書では、見出しの一覧に載せるものが無いので全文とパスの案内だけを試す。
  const modes =
    doc.sections.length === 0 ? (["full", "none"] as const) : ARCH_MODES
  for (const mode of modes) {
    const content = `${guide}\n\n${renderArchitecture(relative, absolutePath, doc, mode)}\n`
    if (content.length <= max) return content
  }
  return capToBudget(
    `${guide}\n\n${renderArchitecture(relative, absolutePath, doc, "none")}\n`,
    max
  )
}

// 上限を超える出力を切り詰める。案内が異常に長いとき(壊れた設定の値など)の最後の守りである。
export function capToBudget(
  content: string,
  max: number = PLATFORM_MAX_CHARS
): string {
  return content.length <= max ? content : `${content.slice(0, max - 1)}\n`
}

/** 警告 1 行の上限。設定の値をそのまま埋め込む警告が出力を占めないようにする。 */
const MAX_WARNING_CHARS = 300

export function clipWarning(warning: string): string {
  return warning.length <= MAX_WARNING_CHARS
    ? warning
    : `${warning.slice(0, MAX_WARNING_CHARS)}…`
}
