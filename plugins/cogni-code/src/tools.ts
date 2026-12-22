import path from "node:path"
import { z } from "zod"
import {
  type ServerDefinition,
  safeJson,
  shortJson,
  unreadableNote
} from "./config.js"
import type { Context, DocumentInfo, OpenDocument } from "./context.js"
import type {
  Diagnostic,
  DiagnosticMethod,
  Diagnostics,
  DiagnosticsResult,
  PushBudget,
  Severity
} from "./diagnostics.js"
import { AllCandidatesFailedError, skippedNote } from "./pool.js"
import type { Timings } from "./timings.js"

/** diagnostics ツールの入力の上限 */
export const MAX_FILES = 20
/** 1件のファイルで結果に載せる診断の上限 */
export const MAX_DIAGNOSTICS = 100
/** 診断に添える行の内容の上限。符号位置の数 */
export const MAX_LINE_CHARS = 200
/** 診断の文面の上限。符号位置の数 */
const MAX_MESSAGE_CHARS = 500
/** 診断のコードの上限。符号位置の数 */
const MAX_CODE_CHARS = 50
/** エラーの文面の、2行目から載せる行の上限 */
const MAX_ERROR_LINES = 20
/**
 * 起動に失敗した候補ごとに載せる、理由の行の上限。標準エラー出力の末尾から取る。
 * 例外で終わったプロセスは、原因の行の後にスタックの行を10行ほど出すので、数行に絞ると原因が落ちる
 */
const MAX_FAILURE_DETAIL_LINES = 20
/** 1件のファイルの結果に、最低限使える長さ。合計の上限に近くても、ここまでは載せる */
const MIN_SECTION_CHARS = 5_000
/** 文字列のうち、整形のために処理する先頭の長さ */
const SCAN_CHARS = 65_536
/**
 * 結果の合計の目安。これを超えたら、後のファイルは診断を取らずに、名前だけを並べる。
 * クライアントが長い結果を切り詰めると、後ろのファイルの結果が黙って失われる
 */
export const MAX_OUTPUT_CHARS = 60_000

/**
 * diagnostics ツールの入力の形。文字列の配列で、1〜20件であることだけを確かめる。
 * 絶対パスかどうかは、ファイルごとに確かめる。形の検査で拒むと、相対パスが1件あるだけで呼び出しの全体が失敗する
 */
export const DIAGNOSTICS_INPUT = {
  files: z
    .array(z.string())
    .min(1)
    .max(MAX_FILES)
    .describe(`診断を取るファイルの絶対パス。1〜${MAX_FILES}件`)
}

export const DIAGNOSTICS_DESCRIPTION = [
  "ファイルの診断(型エラー、構文エラー、未使用の指摘など)を、言語サーバーから取って返す。",
  "ファイルを編集した後に、エラーが残っていないかを確かめるために使う。ディスクの今の内容を読むので、保存した後に呼ぶ。",
  `ファイルは絶対パスで、1回に${MAX_FILES}件まで渡せる。結果はファイルごとに分かれ、あるファイルが失敗しても、他のファイルの結果は返る。`
].join("\n")

/** MCP サーバーの instructions */
export const INSTRUCTIONS = [
  "cogni-code は、言語サーバーに問い合わせて、コードの診断と、シンボルの情報を返す。どのツールも、ファイルを書き換えない。",
  "ファイルを編集した後は、diagnostics に編集したファイルの絶対パスを渡して、型エラーや構文エラーが残っていないかを確かめる。",
  "シンボル(関数、型、変数など)を調べるときは、inspect を最初に使う。型とドキュメント、定義の位置と本文、参照、実装を、1回で返す。",
  "位置は、file(絶対パス)・line(1始まりの行番号)・symbol(その行にある識別子)で指定する。列は指定しない。同じ行に同じ識別子が複数あるときは、occurrence で左から何番目かを指定する。",
  "hover・definition・implementation・references は、inspect の結果の一部だけが要るときに使う。references は、inspect より多くの参照(200件まで)を返す。",
  "symbols は、ファイルの中のシンボルの一覧を返す。workspace_symbols は、名前からシンボルを探す。call_hierarchy は、呼び出し元と呼び出し先を返す。",
  "バックグラウンドのサブエージェントと、セッションの途中で作った worktree のファイルにも使える。",
  "言語サーバーは、PATH と、プロジェクトの node_modules/.bin にあるものを使う。対応する言語サーバーが無いファイルは、理由を示すエラーになる。"
].join("\n")

const METHOD_TEXT: Record<DiagnosticMethod, string> = {
  pull: "要求(textDocument/diagnostic)",
  tsserver: "要求(typescript.tsserverRequest)",
  push: "通知待ち。内容が古いか、欠けているかもしれない"
}

/** 重大度の高い順 */
const SEVERITIES: Severity[] = ["error", "warning", "info", "hint"]

// 制御文字と、行と段落の区切り。結果のテキストの行を分ける文字である
const LINE_BREAKING = /[\p{Cc}\p{Zl}\p{Zp}]+/gu

/** 言語サーバーが決めた文面を、1行にして、符号位置の数が max を超えたら切り詰める */
export function oneLine(text: string, max?: number): string {
  if (max === undefined) return text.replace(LINE_BREAKING, " ")
  // 制御文字の連続を縮めてから切る。巨大な文字列の全体は処理しない
  const flat = text.slice(0, SCAN_CHARS).replace(LINE_BREAKING, " ")
  const points = [...flat.slice(0, max * 2 + 2)]
  return points.length > max ? `${points.slice(0, max).join("")}…` : flat
}

/** パスを結果に載せる形にする。行を分ける文字を含むパスは、JSON の形にする */
export function showPath(file: string): string {
  return oneLine(file) === file ? file : safeJson(file)
}

/** サーバー名。プロジェクトの設定が決めた値で、結果の行を偽装できない形にする */
export function serverLabel(definition: ServerDefinition): string {
  return /^[A-Za-z0-9_.-]{1,100}$/.test(definition.name)
    ? definition.name
    : shortJson(definition.name)
}

/** サーバー名と出どころ */
function describeServer(definition: ServerDefinition): string {
  const name = serverLabel(definition)
  if (definition.source === "builtin") return `${name}(内蔵の対応表)`
  const origin =
    definition.source === "user" ? "ユーザーの設定" : "プロジェクトの設定"
  return `${name}(${origin} ${shortJson(definition.sourcePath ?? "", 500)})`
}

/**
 * ファイルの結果の先頭に置く行。ファイル、答えた言語サーバー、飛ばした候補、読み飛ばした設定を書く。
 * 言語サーバーに問い合わせるツールは、どれもこの行で結果を始める。detail は、言語サーバーの行の末尾に添える
 */
export function headerLines(info: DocumentInfo, detail?: string): string[] {
  const server = `言語サーバー: ${describeServer(info.definition)}`
  const lines = [
    showPath(info.file),
    detail === undefined ? server : `${server}、${detail}`,
    ...info.skipped.map((skipped) => `飛ばした候補: ${skippedNote(skipped)}`)
  ]
  if (info.unreadableConfigs.length > 0)
    lines.push(unreadableNote(info.unreadableConfigs))
  if (!info.changesTracked)
    lines.push(
      "セッションのリポジトリの外のファイルなので、開いていないファイルの変更は言語サーバーへ伝えていない。結果が古いかもしれない"
    )
  return lines
}

/** OpenDocument から、見出しに書く情報を取り出す */
export function infoOf(doc: OpenDocument): DocumentInfo {
  return {
    file: doc.file,
    definition: doc.server.definition,
    skipped: doc.skipped,
    unreadableConfigs: doc.unreadableConfigs,
    changesTracked: doc.changesTracked
  }
}

/**
 * エラーの文面を、結果の行にする。
 * 2行目からは印を付ける。言語サーバーが返した文面で、別のファイルの結果や空の行を偽装できなくする
 */
export function errorLines(err: unknown): string[] {
  if (err instanceof AllCandidatesFailedError) return candidatesFailedLines(err)
  const message = err instanceof Error ? err.message : String(err)
  const [first, ...rest] = message.slice(0, 200_000).split("\n")
  const lines = [`エラー: ${oneLine(first, MAX_MESSAGE_CHARS)}`]
  for (const line of rest.slice(0, MAX_ERROR_LINES))
    lines.push(`  | ${oneLine(line, MAX_MESSAGE_CHARS)}`)
  if (rest.length > MAX_ERROR_LINES)
    lines.push(`  | …ほか${rest.length - MAX_ERROR_LINES}行`)
  return lines
}

/**
 * 候補がすべて使えなかったエラーを、結果の行にする。
 * 候補ごとの理由は、候補ごとに上限を当てる。飛ばした候補と、承認の方法と、読み飛ばした設定は、行数の上限で切らない
 */
function candidatesFailedLines(err: AllCandidatesFailedError): string[] {
  const lines = [
    "エラー: 言語サーバーを使えなかった。候補ごとの理由は次のとおり。"
  ]
  for (const failure of err.failures) {
    lines.push(
      `  | - ${shortJson(failure.serverName)}(${shortJson(failure.command)}): ${failure.failure}`
    )
    const detail = failure.detail.split("\n").filter((line) => line.trim())
    for (const line of detail.slice(-MAX_FAILURE_DETAIL_LINES))
      lines.push(`  |     ${oneLine(line, MAX_MESSAGE_CHARS)}`)
  }
  for (const skipped of err.skipped) lines.push(`  | - ${skippedNote(skipped)}`)
  if (err.unreadableConfigs.length > 0)
    lines.push(`  | ${unreadableNote(err.unreadableConfigs)}`)
  return lines
}

/** 重大度ごとの件数を「error 2件、hint 5件」の形にする。0件の重大度は書かない */
function countBySeverity(list: Diagnostic[]): string {
  return SEVERITIES.map(
    (severity) =>
      [severity, list.filter((d) => d.severity === severity).length] as const
  )
    .filter(([, count]) => count > 0)
    .map(([severity, count]) => `${severity} ${count}件`)
    .join("、")
}

/** 診断の1件を、位置と文面の行と、その行の内容の行にする */
function diagnosticLines(doc: OpenDocument, d: Diagnostic): string[] {
  const code =
    d.code === undefined ? "" : ` ${oneLine(d.code, MAX_CODE_CHARS)}:`
  const message = oneLine(d.message, MAX_MESSAGE_CHARS)
  const head = `${showPath(doc.file)}:${d.line}:${d.column} ${d.severity}${code} ${message}`
  const source = doc.lines[d.line - 1]
  if (source === undefined) return [head]
  // 行の先頭の字下げを除いてから切り詰める。長い行の全体は処理しない
  const content = source.slice(0, SCAN_CHARS).trimStart()
  return [head, `    ${oneLine(content, MAX_LINE_CHARS).trimEnd()}`]
}

/**
 * list の診断を、room 文字に収まる分だけ行にする。収まらなければ、途中で止める。
 * 1件めは、room を超えても載せる
 */
function emit(
  doc: OpenDocument,
  list: Diagnostic[],
  room: number
): { lines: string[]; shown: number } {
  const lines: string[] = []
  let used = 0
  let shown = 0
  for (const d of list) {
    const next = diagnosticLines(doc, d)
    const length = next.reduce((sum, line) => sum + line.length + 1, 0)
    if (shown > 0 && used + length > room) break
    lines.push(...next)
    used += length
    shown++
  }
  return { lines, shown }
}

/** room は、この結果の診断の行に使える長さ */
function formatResult(
  doc: OpenDocument,
  result: DiagnosticsResult,
  room: number
): string {
  const lines = headerLines(
    infoOf(doc),
    `診断の取り方: ${METHOD_TEXT[result.method]}`
  )
  if (result.status === "undetermined") {
    // terraform-ls などは、エラーの無いファイルに通知を送らない。検査が終わっていないことと見分けられない
    lines.push(
      result.reason === "budget-exhausted"
        ? "1回の呼び出しで待てる時間の合計を使い切ったので、判定できなかった。このファイルだけを渡して、もう1度呼ぶ"
        : "言語サーバーから診断が届かず、判定できなかった。エラーが無いときに通知を送らない言語サーバーもある。その言語の検査コマンドなど、別の手段で確かめる"
    )
    return lines.join("\n")
  }
  if (result.status === "unverified") {
    lines.push(
      result.reason === "changes-unknown"
        ? "診断は届いていない。ただし、ほかのファイルが変わったかを git から求められないので、今の内容に対する結果かは確かめられない"
        : "診断は届いていない。ただし、言語サーバーが通知に version を付けないので、今の内容に対する結果かは確かめられない"
    )
    return lines.join("\n")
  }
  const all = result.diagnostics
  if (all.length === 0) {
    lines.push("指摘なし")
    return lines.join("\n")
  }
  if (all.length <= MAX_DIAGNOSTICS) {
    // すべて載せられるなら、位置の順に載せる
    const whole = emit(doc, all, room)
    if (whole.shown === all.length) {
      lines.push(`${all.length}件`, ...whole.lines)
      return lines.join("\n")
    }
  }
  // 件数か長さの上限を超えたら、重大度の高い順に載せる。位置の順のまま切ると、後ろのエラーが隠れる
  const ranked = [...all].sort(
    (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)
  )
  const part = emit(doc, ranked.slice(0, MAX_DIAGNOSTICS), room)
  const rest = ranked.slice(part.shown)
  lines.push(
    `${all.length}件(${countBySeverity(all)})`,
    ...part.lines,
    `ほか${rest.length}件(${countBySeverity(rest)})`
  )
  return lines.join("\n")
}

/** files のそれぞれの診断を取り、結果のテキストを返す。あるファイルが失敗しても、他のファイルの結果を返す */
export async function runDiagnostics(
  context: Context,
  diagnostics: Diagnostics,
  files: string[],
  timings: Timings
): Promise<string> {
  // 通知待ちに使う時間は、ファイルをまたいで合計する
  const budget: PushBudget = { remainingMs: timings.pushBudgetMs }
  const sections: string[] = []
  const targets = [...new Set(files)]
  let total = 0
  for (const [index, file] of targets.entries()) {
    if (total > MAX_OUTPUT_CHARS) {
      // 残りは、言語サーバーに問い合わせない。結果が切り詰められて黙って失われるより、取っていないと伝える
      sections.push(
        [
          "出力の上限を超えたので、次のファイルは診断を取っていない。ファイルを分けて呼び直す",
          ...targets.slice(index).map((rest) => `  ${showPath(rest)}`)
        ].join("\n")
      )
      break
    }
    let lines: string[]
    if (!path.isAbsolute(file)) {
      lines = [showPath(file), ...errorLines(new Error("絶対パスで指定する"))]
    } else {
      try {
        lines = [
          await context.withDocument(file, async (doc) =>
            formatResult(
              doc,
              await diagnostics.collect(doc, budget),
              // 1件のファイルの結果だけで、合計の上限を大きく超えないようにする
              Math.max(MIN_SECTION_CHARS, MAX_OUTPUT_CHARS - total)
            )
          )
        ]
      } catch (err) {
        // 言語サーバーを得た後のエラーには、どの言語サーバーかを添える
        const info = context.documentInfoOf(err)
        lines = [
          ...(info ? headerLines(info) : [showPath(file)]),
          ...errorLines(err)
        ]
      }
    }
    const section = lines.join("\n")
    total += section.length
    sections.push(section)
  }
  return sections.join("\n\n")
}
