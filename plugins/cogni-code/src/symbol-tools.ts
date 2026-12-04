import path from "node:path"
import { z } from "zod"
import { safeJson } from "./config.js"
import type { Context, OpenDocument } from "./context.js"
import type { Diagnostics } from "./diagnostics.js"
import {
  LineReader,
  locationLines,
  type Position,
  positionText,
  readTargets,
  type Target
} from "./locations.js"
import { locate } from "./position.js"
import type { Timings } from "./timings.js"
import {
  errorLines,
  headerLines,
  infoOf,
  MAX_OUTPUT_CHARS,
  oneLine,
  serverLabel,
  showPath
} from "./tools.js"

/** 位置を問うツールの入力。列は受け取らない。LSP の位置は UTF-16 で数えるので、AI の数えた列はずれる */
export const POSITION_INPUT = {
  file: z.string().describe("絶対パス"),
  line: z.number().int().min(1).describe("1始まりの行番号"),
  symbol: z
    .string()
    .min(1)
    .max(200)
    .describe("その行にある識別子の文字列。列の代わりに使う"),
  occurrence: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "同じ行に symbol が複数あるとき、左から何番目かを1始まりで指定する。省くと1"
    )
}
export type PositionArgs = {
  file: string
  line: number
  symbol: string
  occurrence?: number
}

/** ツールが使う操作。provider は、capabilities のキー */
type Operation = { tool: string; provider: string }
const HOVER: Operation = { tool: "hover", provider: "hoverProvider" }
const DEFINITION: Operation = {
  tool: "definition",
  provider: "definitionProvider"
}
const IMPLEMENTATION: Operation = {
  tool: "implementation",
  provider: "implementationProvider"
}
const REFERENCES: Operation = {
  tool: "references",
  provider: "referencesProvider"
}

type Call = {
  doc: OpenDocument
  reader: LineReader
  /** 位置を問うツールだけ。LSP の位置 */
  position?: Position
  /** 位置を問うツールだけ。結果に載せる形にした symbol */
  symbol?: string
}
/** fn の結果。retry が真なら、読み込み待ちをやり直して、fn をもう1度だけ呼ぶ */
type Outcome = { lines: string[]; retry?: boolean }

const NOT_READY = "読み込みが終わっておらず、結果が欠けているかもしれない"
const BUSY = "索引の作成中で、結果が欠けているかもしれない"
const TRUNCATED = "…(出力の上限を超えたので打ち切り)"
/** hover の本文の行の上限 */
const MAX_HOVER_LINES = 100
/** hover の本文の1行の上限。符号位置の数 */
const MAX_HOVER_LINE_CHARS = 500
/** vtsls が、プロジェクトの読み込み中の hover に付ける印 */
const LOADING = "(loading...)"
/** definition と implementation で返す位置の上限 */
const MAX_TARGETS = 50
/** references で返す位置の上限 */
const MAX_REFERENCES = 200

/** 対応の有無。initialize の応答の capabilities で判定する */
function supports(doc: OpenDocument, operation: Operation): boolean {
  const capabilities = doc.server.capabilities as Record<string, unknown>
  return Boolean(capabilities[operation.provider])
}

function unsupported(doc: OpenDocument, operation: Operation): string {
  return `言語サーバー ${serverLabel(doc.server.definition)} は ${operation.tool} に対応していない`
}

/** 行の合計が上限を超える手前で止め、打ち切った旨を足す */
function capped(lines: string[]): string {
  const kept: string[] = []
  let total = 0
  for (const line of lines) {
    if (total + line.length + 1 > MAX_OUTPUT_CHARS) {
      kept.push(TRUNCATED)
      break
    }
    kept.push(line)
    total += line.length + 1
  }
  return kept.join("\n")
}

/** hover の contents を、本文の文字列にする。文字列・{ value }・その配列のどれでも読む */
function hoverText(result: unknown): string {
  const contents = (result as { contents?: unknown } | null)?.contents
  const one = (value: unknown): string => {
    if (typeof value === "string") return value
    const text = (value as { value?: unknown } | null)?.value
    return typeof text === "string" ? text : ""
  }
  return (Array.isArray(contents) ? contents.map(one) : [one(contents)])
    .filter((text) => text !== "")
    .join("\n")
}

/** 複数行の本文を、印を付けた行にする。言語サーバーが返した文面で、別の行を偽装できなくする */
function quoted(text: string): string[] {
  // 行を分ける文字で分ける。残りの制御文字は、oneLine が空白にする
  const all = text.split(/\r\n|[\n\r\v\f\x85\p{Zl}\p{Zp}]/u)
  const lines = all
    .slice(0, MAX_HOVER_LINES)
    .map((line) => `  | ${oneLine(line, MAX_HOVER_LINE_CHARS)}`)
  if (all.length > MAX_HOVER_LINES) lines.push("  | …(打ち切り)")
  return lines
}

/** 位置の一覧を、見出しと、位置ごとの行にする。max を超えたら、総数を書く */
async function listed(
  call: Call,
  label: string,
  targets: Target[],
  max: number
): Promise<string[]> {
  const head =
    targets.length > max
      ? `${label} ${max}件を表示(全${targets.length}件)`
      : `${label} ${targets.length}件`
  const lines = [head]
  for (const target of targets.slice(0, max))
    lines.push(...(await locationLines(call.reader, target)))
  return lines
}

export class SymbolTools {
  constructor(
    private readonly context: Context,
    private readonly diagnostics: Diagnostics,
    private readonly timings: Timings
  ) {}

  /**
   * ファイルを開き、位置を求め、読み込みを待ってから fn を呼ぶ。結果の先頭に、見出しと注記を置く。
   * 位置を求められないときと、required のどれにも対応していないときは、言語サーバーへ何も送らない
   */
  private async run(
    file: string,
    at: PositionArgs | undefined,
    required: Operation[] | undefined,
    fn: (call: Call, second: boolean) => Promise<Outcome>
  ): Promise<string> {
    if (!path.isAbsolute(file))
      return [
        showPath(file),
        ...errorLines(new Error("絶対パスで指定する"))
      ].join("\n")
    try {
      return await this.context.withDocument(file, async (doc) => {
        const header = headerLines(infoOf(doc))
        const notes: string[] = []
        const call: Call = { doc, reader: new LineReader(doc) }
        if (at) {
          const found = locate(
            doc.lines,
            at.line,
            at.symbol,
            at.occurrence,
            doc.languageId
          )
          call.position = found.position
          call.symbol = safeJson(at.symbol)
          if (at.occurrence === undefined && found.matches > 1)
            notes.push(
              `${at.line}行目に ${call.symbol} が${found.matches}件あった。左端を使った`
            )
        }
        if (required && !required.some((op) => supports(doc, op)))
          return capped([...header, unsupported(doc, required[0])])
        // 通知待ちに使う時間は、呼び出しごとに数える
        const budget = { remainingMs: this.timings.pushBudgetMs }
        let primed = await this.diagnostics.prime(doc, budget)
        let outcome = await fn(call, false)
        if (outcome.retry) {
          primed = await this.diagnostics.prime(doc, budget)
          outcome = await fn(call, true)
        }
        if (!primed.ready || outcome.retry) notes.push(NOT_READY)
        if (doc.server.isBusy()) notes.push(BUSY)
        return capped([...header, ...notes, ...outcome.lines])
      })
    } catch (err) {
      // 言語サーバーを得た後のエラーには、どの言語サーバーかを添える
      const info = this.context.documentInfoOf(err)
      return capped([
        ...(info ? headerLines(info) : [showPath(file)]),
        ...errorLines(err)
      ])
    }
  }

  /** 位置のリクエストの引数 */
  private at(call: Call): {
    textDocument: { uri: string }
    position: Position
  } {
    return {
      textDocument: { uri: call.doc.uri },
      position: call.position ?? { line: 0, character: 0 }
    }
  }

  private async hoverLines(call: Call): Promise<Outcome> {
    const text = hoverText(
      await call.doc.server.request<unknown>(
        "textDocument/hover",
        this.at(call)
      )
    )
    if (text.trim() === "") return { lines: [`${call.symbol} の情報は無い`] }
    return { lines: quoted(text), retry: text.includes(LOADING) }
  }

  hover(args: PositionArgs): Promise<string> {
    return this.run(args.file, args, [HOVER], async (call) => {
      const outcome = await this.hoverLines(call)
      if (outcome.lines.length === 1 && !outcome.lines[0].startsWith("  | "))
        return outcome
      const head = `hover ${await positionText(
        call.reader,
        call.doc.uri,
        call.position ?? { line: 0, character: 0 }
      )}`
      return { lines: [head, ...outcome.lines], retry: outcome.retry }
    })
  }

  /** 位置の一覧を返すツール */
  private targets(
    args: PositionArgs,
    operation: Operation,
    method: string,
    label: string,
    max: number,
    extra: Record<string, unknown> = {}
  ): Promise<string> {
    return this.run(args.file, args, [operation], async (call) => {
      const targets = readTargets(
        await call.doc.server.request<unknown>(method, {
          ...this.at(call),
          ...extra
        })
      )
      if (targets.length === 0)
        return { lines: [`${call.symbol} の${label}は見つからない`] }
      return { lines: await listed(call, label, targets, max) }
    })
  }

  definition(args: PositionArgs): Promise<string> {
    return this.targets(
      args,
      DEFINITION,
      "textDocument/definition",
      "定義",
      MAX_TARGETS
    )
  }

  implementation(args: PositionArgs): Promise<string> {
    return this.targets(
      args,
      IMPLEMENTATION,
      "textDocument/implementation",
      "実装",
      MAX_TARGETS
    )
  }

  references(args: PositionArgs): Promise<string> {
    return this.targets(
      args,
      REFERENCES,
      "textDocument/references",
      "参照",
      MAX_REFERENCES,
      // 宣言も含める
      { context: { includeDeclaration: true } }
    )
  }
}
