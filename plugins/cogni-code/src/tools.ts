import path from "node:path"
import { z } from "zod"
import { type ServerDefinition, unreadableNote } from "./config.js"
import type { Context, OpenDocument } from "./context.js"
import type {
  Diagnostic,
  DiagnosticMethod,
  Diagnostics,
  DiagnosticsResult,
  PushBudget
} from "./diagnostics.js"
import { skippedNote } from "./pool.js"
import type { Timings } from "./timings.js"

/** diagnostics ツールの入力の上限 */
export const MAX_FILES = 20
/** 1件のファイルで結果に載せる診断の上限 */
export const MAX_DIAGNOSTICS = 100
/** 診断に添える行の内容の上限。符号位置の数 */
const MAX_LINE_CHARS = 200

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
  "cogni-code は、言語サーバーに問い合わせて、コードの診断を返す。",
  "ファイルを編集した後は、diagnostics に編集したファイルの絶対パスを渡して、型エラーや構文エラーが残っていないかを確かめる。",
  "バックグラウンドのサブエージェントと、セッションの途中で作った worktree のファイルにも使える。",
  "言語サーバーは、PATH にあるものを使う。対応する言語サーバーが無いファイルは、理由を示すエラーになる。"
].join("\n")

const METHOD_TEXT: Record<DiagnosticMethod, string> = {
  pull: "要求(textDocument/diagnostic)",
  tsserver: "要求(typescript.tsserverRequest)",
  push: "通知待ち。内容が古いか、欠けているかもしれない"
}

// 制御文字と、行と段落の区切り。結果のテキストの行を分ける文字である
const LINE_BREAKING = /[\p{Cc}\p{Zl}\p{Zp}]+/gu

/** 言語サーバーが決めた文面を、1行にする */
function oneLine(text: string): string {
  return text.replace(LINE_BREAKING, " ")
}

/** パスを結果に載せる形にする。行を分ける文字を含むパスは、JSON の形にする */
function showPath(file: string): string {
  return oneLine(file) === file ? file : JSON.stringify(file)
}

/** サーバー名と出どころ。プロジェクトの設定が決めた値で、結果の行を偽装できない形にする */
function describeServer(definition: ServerDefinition): string {
  const name = /^[A-Za-z0-9_.-]+$/.test(definition.name)
    ? definition.name
    : JSON.stringify(definition.name)
  if (definition.source === "builtin") return `${name}(内蔵の対応表)`
  const origin =
    definition.source === "user" ? "ユーザーの設定" : "プロジェクトの設定"
  return `${name}(${origin} ${JSON.stringify(definition.sourcePath ?? "")})`
}

/** 診断の1件を、位置と文面の行と、その行の内容の行にする */
function diagnosticLines(doc: OpenDocument, d: Diagnostic): string[] {
  const code = d.code === undefined ? "" : ` ${oneLine(d.code)}:`
  const head = `${showPath(doc.file)}:${d.line}:${d.column} ${d.severity}${code} ${oneLine(d.message)}`
  const source = doc.lines[d.line - 1]
  if (source === undefined) return [head]
  const points = [...oneLine(source).trim()]
  const content =
    points.length > MAX_LINE_CHARS
      ? `${points.slice(0, MAX_LINE_CHARS).join("")}…`
      : points.join("")
  return [head, `    ${content}`]
}

function formatResult(doc: OpenDocument, result: DiagnosticsResult): string {
  const lines = [
    showPath(doc.file),
    `言語サーバー: ${describeServer(doc.server.definition)}、診断の取り方: ${METHOD_TEXT[result.method]}`,
    ...doc.skipped.map((skipped) => `飛ばした候補: ${skippedNote(skipped)}`)
  ]
  if (doc.unreadableConfigs.length > 0)
    lines.push(unreadableNote(doc.unreadableConfigs))
  if (result.status === "undetermined") {
    lines.push("言語サーバーから診断が届かず、判定できなかった")
    return lines.join("\n")
  }
  const total = result.diagnostics.length
  if (total === 0) {
    lines.push("指摘なし")
    return lines.join("\n")
  }
  lines.push(`${total}件`)
  for (const d of result.diagnostics.slice(0, MAX_DIAGNOSTICS))
    lines.push(...diagnosticLines(doc, d))
  if (total > MAX_DIAGNOSTICS) lines.push(`ほか${total - MAX_DIAGNOSTICS}件`)
  return lines.join("\n")
}

/** エラーを、ファイルの結果にする。2行目からは字下げして、別のファイルの結果と取り違えないようにする */
function formatError(file: string, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  const [first, ...rest] = message.split("\n")
  return [
    showPath(file),
    `エラー: ${oneLine(first)}`,
    ...rest.map((line) => `  ${oneLine(line)}`)
  ].join("\n")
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
  for (const file of new Set(files)) {
    if (!path.isAbsolute(file)) {
      sections.push(formatError(file, new Error("絶対パスで指定する")))
      continue
    }
    try {
      sections.push(
        await context.withDocument(file, async (doc) =>
          formatResult(doc, await diagnostics.collect(doc, budget))
        )
      )
    } catch (err) {
      sections.push(formatError(file, err))
    }
  }
  return sections.join("\n\n")
}
