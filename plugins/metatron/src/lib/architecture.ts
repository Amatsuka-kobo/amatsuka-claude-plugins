// ARCHITECTURE.md の解析と、ドメインマップの抽出と検証。
//
// 規則の正本はファイル契約
// `harness-docs/design/2026-08-16-file-contract-freeze.md` の
// §1(マーカー `metatron:domains` と検証 4 項目)と
// §4(セクション構成・分割の規範アルゴリズム・`unclosed_fence` の 2 層)。
//
// このモジュールは**例外を投げない**。異常はすべて結果オブジェクトの
// `error` / `warnings` に載せて返す。読み取り・注入経路(フェイルオープン)は
// `parseArchitectureForRead` を使う(契約 §4-3)。
//
// パス解決は config.ts の責務であり、このモジュールは文字列
// (または既に解決済みの絶対パス)だけを受け取る。

import fs from "node:fs"
import {
  CHECKS_MARKER,
  type ChecksParse,
  parseChecksContent
} from "./checks.js"
import { pathInside, readRealFile, realFileInside } from "./inside-root.js"

/** 契約 §4-1。ファイルタイトルの行。 */
const ARCHITECTURE_TITLE = "# ARCHITECTURE"

/**
 * 契約 §4-1 の 8 セクション。見出し名と順序を固定する。
 *
 * 規約は ARCHITECTURE で扱わない(境界は references/document-boundary.md)。
 * 乖離の検出が、無いセクションを見つけるのに使う。
 */
export const ARCHITECTURE_HEADINGS = [
  "システム概要",
  "技術スタック",
  "ディレクトリ構成",
  "ドメインマップ",
  "コマンド定義",
  "テスト方針",
  "禁止事項",
  "変更時の追随"
] as const

/** ARCHITECTURE の行数の目安。超えたら(201 行以上で)警告する。 */
export const ARCHITECTURE_LINE_LIMIT = 200

/**
 * 改行コードを揃えて行に分ける。末尾の改行の後ろの空要素は含めない。
 * `cli/diff.ts` の diff と行数も、この分け方を使う。
 */
export function splitTextLines(text: string): string[] {
  if (text === "") return []
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")
  if (lines[lines.length - 1] === "") lines.pop()
  return lines
}

/** 行数。CRLF も 1 行と数える。 */
export function countArchitectureLines(text: string): number {
  return splitTextLines(text).length
}

/** 行数が目安を超えたときの警告。超えていなければ null。 */
export function lineLimitWarning(lineCount: number): string | null {
  if (lineCount <= ARCHITECTURE_LINE_LIMIT) return null
  return `ARCHITECTURE が ${String(lineCount)} 行あり、目安の ${String(ARCHITECTURE_LINE_LIMIT)} 行を超えています。削れる内容(writing-discipline.md の「削れる内容」)を洗い出してください。`
}

export const DOMAINS_HEADING = "ドメインマップ"

/** 契約 §1。旧マーカー `codiel:domains` は読まない。 */
export const DOMAINS_MARKER = "metatron:domains"

export const UNCLOSED_FENCE_WARNING =
  "閉じていないコードフェンスがあります。未閉フェンス以降を 1 セクションとして扱いました。"

// ---------------------------------------------------------------------------
// 行の分割と正規化(契約 §4-2「行の正規化」)
// ---------------------------------------------------------------------------

export interface ArchitectureLine {
  /** 改行を含む原文のまま。連結すると元の文字列に戻る。 */
  raw: string
  /** 判定用。末尾の改行と `\r` を除いたもの。 */
  text: string
}

type Line = ArchitectureLine

// 改行の直後で分割する。`raw` を連結すると元の文字列に戻る(バイト単位の再結合)。
function splitLines(text: string): Line[] {
  if (text === "") return []
  return text.split(/(?<=\n)/).map((raw) => ({
    raw,
    text: raw.replace(/\n$/, "").replace(/\r$/, "")
  }))
}

function joinRaw(lines: Line[], start: number, end: number): string {
  let out = ""
  for (let i = start; i < end; i++) out += lines[i].raw
  return out
}

function detectEol(text: string): "\n" | "\r\n" {
  return text.includes("\r\n") ? "\r\n" : "\n"
}

// 契約 §4-2 規則 1。行頭は 0〜3 個の半角スペースのインデントを許容する
// (タブは行頭のインデントとして扱わない)。
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/
// 契約 §4-2 規則 2。開始と同じ文字を同数以上連続させ、その後に info string を
// 持たない行。連続の後に半角スペース・タブのみが続く場合も終了フェンスとする。
const FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/
// 契約 §4-2 規則 4。`#` 2 個の直後に半角スペース。`#` 1 個と `###` 以下は見出しにしない。
const HEADING_RE = /^ {0,3}## (.*)$/

interface FenceState {
  char: string
  count: number
  info: string
}

function matchFenceOpen(lineText: string): FenceState | null {
  const m = FENCE_OPEN_RE.exec(lineText)
  if (!m) return null
  return { char: m[1][0], count: m[1].length, info: m[2] }
}

function isFenceClose(lineText: string, fence: FenceState): boolean {
  const m = FENCE_CLOSE_RE.exec(lineText)
  if (!m) return false
  if (m[1][0] !== fence.char) return false
  return m[1].length >= fence.count
}

export interface FenceScan {
  /** 行の分割結果。`raw` を連結すると元の文字列に戻る。 */
  lines: ArchitectureLine[]
  /** フェンスの内側(開始行・終了行を含む)。見出し判定から除外する。 */
  insideFence: boolean[]
  /** 契約 §4-2 規則 5。終端に達してもフェンスが閉じていない。 */
  unclosed: boolean
  /** 支配的な改行コード。 */
  eol: "\n" | "\r\n"
}

/**
 * 契約 §4-2 の状態機械そのもの。行を走査し、フェンスの内側に印を付ける。
 *
 * セクション分解(`parseArchitecture`)がフェンスを扱うための唯一の入口である。フェンス判定を各所で
 * 書き直すと、同じ文書に対して分解が食い違う(契約 §1 の「独自のフェンス判定を
 * 書かない」と同じ理由)。
 */
export function scanFences(text: string): FenceScan {
  const lines = splitLines(text)
  const insideFence = new Array<boolean>(lines.length).fill(false)

  let fence: FenceState | null = null
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text
    if (fence === null) {
      // 規則 1: フェンスの開始。
      const open = matchFenceOpen(t)
      if (open !== null) {
        fence = open
        insideFence[i] = true
      }
      continue
    }
    // 規則 2・3: フェンス内は本文。閉じるまで見出し判定を行わない。
    insideFence[i] = true
    if (isFenceClose(t, fence)) fence = null
  }

  return { lines, insideFence, unclosed: fence !== null, eol: detectEol(text) }
}

// ---------------------------------------------------------------------------
// セクション分解
// ---------------------------------------------------------------------------

export interface ArchitectureSection {
  /** `## ` を除いた見出し名(前後の空白を除去したもの)。 */
  heading: string
  /** 原文の見出し行(改行を含まない)。 */
  headingLine: string
  /** 見出し行の行番号(0 始まり)。 */
  startLine: number
  /** 末尾の空行を除いた本文の終端(排他的)。 */
  contentEndLine: number
  /** セクションの終端(排他的)。次の見出し行、または EOF。 */
  endLine: number
  /** 見出し行を除く本文。原文のまま(末尾の空行を含む)。 */
  body: string
  /** 見出し行を含むセクション全文。原文のまま。 */
  raw: string
}

export type ArchitectureError = "unclosed_fence"

export interface ArchitectureDocument {
  /** 与えられた原文。 */
  text: string
  /** 支配的な改行コード。書き戻すときはこれを使う。 */
  eol: "\n" | "\r\n"
  /** 最初の `##` 見出しより前の区画(ファイルタイトルを含む)。原文のまま。 */
  preamble: string
  /** 出現順のセクション。同名が複数あっても全件を保持する。 */
  sections: ArchitectureSection[]
  /** 契約 §4-2 規則 5。未閉フェンスなら `"unclosed_fence"`。 */
  error: ArchitectureError | null
  /** 拒否しない指摘(前置きの本文・同名見出しの重複)。 */
  warnings: string[]
}

/**
 * 契約 §4-2 の状態機械によるセクション分解。
 *
 * 例外を投げない。未閉フェンスは `error` に載せて返す。
 * 未閉フェンス以降はフェンス内として走査を続けるため、結果として
 * 「未閉フェンス以降が 1 セクション扱い」になる(契約 §4-3)。
 */
export function parseArchitecture(text: string): ArchitectureDocument {
  const scan = scanFences(text)
  const lines = scan.lines
  const eol = scan.eol

  const starts: number[] = []
  const headings: string[] = []

  for (let i = 0; i < lines.length; i++) {
    // 規則 3: フェンス内の行は本文。行頭が `## ` でも見出しにしない。
    if (scan.insideFence[i]) continue
    const heading = HEADING_RE.exec(lines[i].text)
    if (heading) {
      starts.push(i)
      headings.push(heading[1].trim())
    }
  }

  const sections: ArchitectureSection[] = []
  for (let s = 0; s < starts.length; s++) {
    const startLine = starts[s]
    const endLine = s + 1 < starts.length ? starts[s + 1] : lines.length
    let contentEndLine = endLine
    while (
      contentEndLine > startLine + 1 &&
      lines[contentEndLine - 1].text.trim() === ""
    ) {
      contentEndLine--
    }
    const body = joinRaw(lines, startLine + 1, endLine)
    sections.push({
      heading: headings[s],
      headingLine: lines[startLine].text,
      startLine,
      contentEndLine,
      endLine,
      body,
      raw: lines[startLine].raw + body
    })
  }

  const preambleEnd = starts.length > 0 ? starts[0] : lines.length
  const warnings: string[] = []

  // 契約 §4-1: `# ARCHITECTURE` と最初の `##` の間に本文を置かない。
  // あっても拒否せず警告する。
  let strayLines = 0
  for (let i = 0; i < preambleEnd; i++) {
    const t = lines[i].text
    if (t.trim() === "") continue
    if (/^ {0,3}# /.test(t)) continue
    strayLines++
  }
  if (strayLines > 0) {
    warnings.push(
      `${ARCHITECTURE_TITLE} と最初の ## 見出しの間に本文が ${strayLines} 行あります。` +
        "冒頭の概要は `## システム概要` に移してください。"
    )
  }

  // 契約 §4-2: 同名の見出しが複数あるときは最初のものを採り、重複を警告する。
  const counts = new Map<string, number>()
  for (const h of headings) counts.set(h, (counts.get(h) ?? 0) + 1)
  for (const [h, n] of counts) {
    if (n > 1) {
      warnings.push(
        `## ${h} が ${n} 個あります。最初のものだけを対象にします。`
      )
    }
  }

  return {
    text,
    eol,
    preamble: joinRaw(lines, 0, preambleEnd),
    sections,
    error: scan.unclosed ? "unclosed_fence" : null,
    warnings
  }
}

/**
 * 読み取り・注入経路(第 2 層・フェイルオープン)用の入口。
 * 未閉フェンスでも結果を返し、警告を 1 行添える(契約 §4-3)。
 */
export function parseArchitectureForRead(text: string): ArchitectureDocument {
  const doc = parseArchitecture(text)
  if (doc.error === null) return doc
  return { ...doc, warnings: [...doc.warnings, UNCLOSED_FENCE_WARNING] }
}

/** 同名の見出しが複数あるときは最初のものを返す(契約 §4-2)。 */
export function findSection(
  doc: ArchitectureDocument,
  heading: string
): ArchitectureSection | undefined {
  return doc.sections.find((s) => s.heading === heading)
}

// ---------------------------------------------------------------------------
// ドメインマップ(契約 §1)
// ---------------------------------------------------------------------------

export interface DomainsBlock {
  /** 開始フェンス行の行番号(0 始まり)。 */
  fenceLine: number
  /** 開始行と終了フェンスの間の文字列。原文のまま。 */
  content: string
  /** 終了フェンスが見つかったか。 */
  closed: boolean
}

// 開始行は ```json metatron:domains に固定する(契約 §1)。
// info string の空白の量は契約 §4-2 の正規化に従って許容するが、
// トークンの構成は固定する。`codiel:domains` は一致しない。
function isMarkerInfo(info: string, marker: string): boolean {
  const tokens = info
    .trim()
    .split(/[ \t]+/)
    .filter(Boolean)
  return tokens.length === 2 && tokens[0] === "json" && tokens[1] === marker
}

export interface MarkedBlockLookup {
  block: DomainsBlock | null
  warnings: string[]
}

/**
 * `metatron:domains` ブロックを探す。フェンスの判定は §4-2 の状態機械と同一の
 * 規則で行う(独自のフェンス判定を書かない。契約 §1)。
 */
export function findDomainsBlock(text: string): MarkedBlockLookup {
  return findMarkedBlock(text, DOMAINS_MARKER)
}

/**
 * `json <marker>` で始まるフェンスのブロックを探す。ドメインマップと検査の定義が使う。
 * 最初のブロックを採り、複数あるときと閉じていないときは警告を返す。
 */
export function findMarkedBlock(
  text: string,
  marker: string
): MarkedBlockLookup {
  const lines = splitLines(text)
  const blocks: DomainsBlock[] = []
  const warnings: string[] = []

  let fence: FenceState | null = null
  let openIndex = -1
  let isTarget = false

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text
    if (fence) {
      if (isFenceClose(t, fence)) {
        if (isTarget) {
          blocks.push({
            fenceLine: openIndex,
            content: joinRaw(lines, openIndex + 1, i),
            closed: true
          })
        }
        fence = null
        isTarget = false
      }
      continue
    }
    const open = matchFenceOpen(t)
    if (open) {
      fence = open
      openIndex = i
      isTarget = isMarkerInfo(open.info, marker)
    }
  }

  if (fence && isTarget) {
    blocks.push({
      fenceLine: openIndex,
      content: joinRaw(lines, openIndex + 1, lines.length),
      closed: false
    })
  }

  if (blocks.length > 1) {
    // 契約 §1 に未確定として残っている点。最初のものを採り、そのことを警告する。
    warnings.push(
      `\`${marker}\` ブロックが ${blocks.length} 個あります。最初のものだけを使用します。`
    )
  }
  if (blocks.length > 0 && !blocks[0].closed) {
    warnings.push(
      `\`${marker}\` ブロックが閉じていません。ファイル終端までを内容として扱いました。`
    )
  } else if (fence !== null) {
    // 契約 §1: 開始マーカーが他のフェンスに取り込まれ、ブロックとして認識されない
    // ときは警告を返す。返す値は「ブロックが無い」ときと同じ null だが、原因が違う。
    // 前者は書き手が意図して置いたブロックが読めていない状態であり、後者は最小
    // ARCHITECTURE のような正当な状態である。黙って null を返すと、書き手は自分の
    // ブロックが読まれていないことに気づけない。経路を問わず返す(拒否はしない)。
    warnings.push(
      `\`${marker}\` の走査中に閉じていないコードフェンスを検出しました。マーカーがフェンス内に取り込まれていないか確認してください。`
    )
  }

  return { block: blocks[0] ?? null, warnings }
}

export type DomainsReason =
  | "block_not_found"
  | "invalid_json"
  | "not_an_object"
  | "no_domains"
  | "invalid_globs"

export type DomainsValidation =
  | { ok: true; domains: Record<string, string[]> }
  | { ok: false; reason: DomainsReason; message: string }

/**
 * 契約 §1 の検証 4 項目のうち 2〜4(値の形)。1(有効な JSON)は
 * `parseDomainsContent` が担う。
 */
function validateDomainsValue(value: unknown): DomainsValidation {
  // 2. トップレベルがオブジェクトで、配列でない。
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      reason: "not_an_object",
      message: `\`${DOMAINS_MARKER}\` のトップレベルはオブジェクトである必要があります(配列・null は不可)。`
    }
  }
  const entries = Object.entries(value as Record<string, unknown>)
  // 4. キーが 1 個以上ある。
  if (entries.length === 0) {
    return {
      ok: false,
      reason: "no_domains",
      message: `\`${DOMAINS_MARKER}\` にドメインが 1 個もありません。分割が馴染まない場合は {"generic": ["**"]} に縮退させてください。`
    }
  }
  // 3. 各値が 1 要素以上の文字列配列である。
  for (const [key, globs] of entries) {
    if (!Array.isArray(globs) || globs.length === 0) {
      return {
        ok: false,
        reason: "invalid_globs",
        message: `ドメイン「${key}」の値が 1 要素以上の配列ではありません。`
      }
    }
    if (globs.some((g) => typeof g !== "string")) {
      return {
        ok: false,
        reason: "invalid_globs",
        message: `ドメイン「${key}」の値に文字列でない要素があります。`
      }
    }
  }
  return { ok: true, domains: value as Record<string, string[]> }
}

/** ブロック内の文字列を JSON として解釈し、契約 §1 の 4 項目を検証する。 */
function parseDomainsContent(content: string): DomainsValidation {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return {
      ok: false,
      reason: "invalid_json",
      message: `\`${DOMAINS_MARKER}\` ブロックが有効な JSON ではありません。`
    }
  }
  return validateDomainsValue(parsed)
}

export interface DomainsResult {
  ok: boolean
  domains: Record<string, string[]> | null
  reason: DomainsReason | null
  message: string | null
  warnings: string[]
}

/**
 * 文書から `metatron:domains` を抽出する。読み取り経路で使う。
 * 読めない場合は例外ではなく `{ ok: false, reason }` を返す(契約 §1)。
 */
export function extractDomains(text: string): DomainsResult {
  const { block, warnings } = findDomainsBlock(text)
  if (!block) {
    return {
      ok: false,
      domains: null,
      reason: "block_not_found",
      message: `\`${DOMAINS_MARKER}\` ブロックが見つかりません。`,
      warnings
    }
  }
  const result = parseDomainsContent(block.content)
  if (!result.ok) {
    return {
      ok: false,
      domains: null,
      reason: result.reason,
      message: result.message,
      warnings
    }
  }
  return {
    ok: true,
    domains: result.domains,
    reason: null,
    message: null,
    warnings
  }
}

// ---------------------------------------------------------------------------
// ファイル入口(パスは config.ts が解決したものを受け取る)
// ---------------------------------------------------------------------------

export interface ArchitectureFile {
  path: string
  /** 読み取りに成功したか。存在しない・読めないのいずれも false。 */
  exists: boolean
  /** 実体が root の外か、通常のファイルでないため読まなかった。 */
  outside: boolean
  text: string
  doc: ArchitectureDocument
  warnings: string[]
}

/**
 * hook が文書を読む窓口。存在しない場合も読めない場合も例外を投げず、
 * 空文書として返す(第 2 層・フェイルオープン)。
 * root の外を指す symlink の先は読まない。本文がモデルの API へ送られる。
 * 確かめた実体パスをリンクをたどらずに開くので、確かめた後に差し替えられても外を読まない。
 */
export function readArchitectureFile(
  filePath: string,
  root: string
): ArchitectureFile {
  const warnings: string[] = []
  let text = ""
  let exists = false
  let outside = false
  try {
    // 外を指す切れたリンクも、確かめた後に先を作られうるので外として扱う。
    if (!pathInside(filePath, root)) {
      outside = true
    } else {
      let real = realFileInside(filePath, root)
      // 行き着く先が中でまだ無いなら未作成(ENOENT)。あるのに通常のファイルでなければ外。
      // 確かめてから stat までに作られた文書を外と警告しないよう、確かめ直す。
      if (real === null) {
        fs.statSync(filePath)
        real = realFileInside(filePath, root)
      }
      const buf = real === null ? null : readRealFile(real)
      if (buf === null) outside = true
      else {
        text = buf.toString("utf8")
        exists = true
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code !== "ENOENT") {
      warnings.push(
        `ARCHITECTURE(${filePath})を読めませんでした。未作成として扱います。`
      )
    }
  }
  const doc = parseArchitectureForRead(text)
  return {
    path: filePath,
    exists,
    outside,
    text,
    doc,
    warnings: [...warnings, ...doc.warnings]
  }
}

/** 文書から検査の定義(`metatron:checks`)を読む。 */
export function extractChecks(
  text: string
): ChecksParse & { warnings: string[] } {
  const { block, warnings } = findMarkedBlock(text, CHECKS_MARKER)
  if (block === null) {
    return {
      ok: false,
      reason: "block_not_found",
      message: `\`${CHECKS_MARKER}\` ブロックが見つかりません。`,
      warnings
    }
  }
  return { ...parseChecksContent(block.content), warnings }
}
