/**
 * code/destructive-ops — 破壊操作の検出(sealed, 既定 stop)。設計書 §6.4.2。
 * 旧 code/dangerous-patterns のうち、実行すると取り消せない操作だけを持つ。
 * `.md`・テストファイル・コメント行の一致は ask に下げる(patternScan.ts)。
 * リテラルを区別するのは、コードの拡張子の許可リスト(CODE_EXT_RE)のファイルだけである。
 * それ以外(.json・.yml・.sql・シェル・Makefile など)は、リテラルを区別せず stop にする。
 * 許可リストのファイルでは、正規表現リテラルの中の一致を出さず、文字列リテラルの中の
 * 一致は ask に下げる。行のどこかに SQL・コマンドの実行の呼び出しがあれば、その行の
 * 文字列リテラルは実行される文脈とみなし、取り消せない操作(rm・force push など)は stop のままにする。
 */

import type { Finding, Rule } from "../../core/types.js"
import { getSeverity } from "../util.js"
import type { DetailedDiffFile } from "./diffParse.js"
import { type Hit, scanDiffAdditions } from "./patternScan.js"

const RULE_ID = "code/destructive-ops"

/** DELETE FROM の文末(`;`)を探す行数の上限 */
const DELETE_LOOKAHEAD_LINES = 10

/** リテラルを区別するコードの拡張子 */
const CODE_EXT_RE =
  /\.(?:tsx?|jsx?|mjs|mts|cjs|cts|py|rb|go|java|kt|rs|php|cs|swift|scala)$/i

/** トークンの末尾の引用符・括弧・区切りを落とす(`/"])` の `/` を残す) */
function trimEnd(token: string): string {
  return token.replace(/["'`)\]},;]+$/, "")
}

/** フラグの前後の引用符・括弧を落とす(`"--force"` → `--force`) */
function bare(token: string): string {
  return token.replace(/^["'`([{]+/, "").replace(/["'`)\]},;]+$/, "")
}

/** rm -rf の対象として危険な語。`${X:?}` の形の変数展開は、空なら止まるので外す */
function isDangerousRmTarget(raw: string): boolean {
  const t = trimEnd(raw)
  return (
    /^["']?\/\*?$/.test(t) ||
    /^["']?~(\/\*?)?$/.test(t) ||
    /^["']?\$(HOME|\{HOME\})["']?(\/\*?)?$/.test(t) ||
    (/^\$\{?[A-Za-z_]\w*/.test(t) && !/^\$\{[A-Za-z_]\w*:\?/.test(t)) ||
    /^"\$\{?[A-Za-z_]\w*\}?"\//.test(t)
  )
}

/** 危険な再帰削除(rm の -r と -f)の位置の一覧 */
function findDangerousRm(line: string): number[] {
  const found: number[] = []
  for (const m of line.matchAll(/\brm\s+([^;&|\n]*)/g)) {
    let recursive = false
    let force = false
    const targets: string[] = []
    for (const token of m[1].trim().split(/\s+/)) {
      const flag = bare(token)
      if (flag === "--recursive") recursive = true
      else if (flag === "--force") force = true
      else if (/^-[A-Za-z]+$/.test(flag)) {
        if (/[rR]/.test(flag)) recursive = true
        if (flag.includes("f")) force = true
      } else if (token !== "" && !flag.startsWith("--")) targets.push(token)
    }
    if (recursive && force && targets.some(isDangerousRmTarget)) {
      found.push(m.index)
    }
  }
  return found
}

/**
 * git push の --force・-f・+<refspec>の位置の一覧。対象のブランチを問わない。
 * --force-with-lease と --force-if-includes は、相手が進んでいれば失敗するので数えない
 */
function findForcePush(line: string): number[] {
  const found: number[] = []
  for (const m of line.matchAll(/\bgit\s+push\b([^;&|\n]*)/g)) {
    const forced = m[1]
      .trim()
      .split(/\s+/)
      .map(bare)
      .some(
        (a) =>
          a === "--force" ||
          /^-[A-Za-z]*f[A-Za-z]*$/.test(a) ||
          /^\+\S+/.test(a)
      )
    if (forced) found.push(m.index)
  }
  return found
}

const RESET_HARD_RE = /\bgit\s+reset\b[^;&|\n]*\s--hard(?=\s|$|[;&|"'`)])/
const CLEAN_FORCE_RE =
  /\bgit\s+clean\b[^;&|\n]*\s(-[A-Za-z]*f[A-Za-z]*|--force)(?=\s|$|[;&|"'`)])/

/** WHERE を持たない DELETE FROM の位置の一覧。文ごとに、文末の `;` まで次の行も見る */
function findDeleteWithoutWhere(additions: string[], index: number): number[] {
  const line = additions[index]
  const found: number[] = []
  for (const m of line.matchAll(/\bDELETE\s+FROM\b/gi)) {
    let statement = line.slice(m.index)
    for (
      let j = index + 1;
      !statement.includes(";") &&
      j < additions.length &&
      j <= index + DELETE_LOOKAHEAD_LINES;
      j++
    ) {
      statement += `\n${additions[j]}`
    }
    const end = statement.indexOf(";")
    if (!/\bWHERE\b/i.test(end >= 0 ? statement.slice(0, end) : statement)) {
      found.push(m.index)
    }
  }
  return found
}

function allIndexes(line: string, re: RegExp): number[] {
  return [...line.matchAll(new RegExp(re, "gi"))].map((m) => m.index)
}

/**
 * `TRUNCATE x` の緩い形。大文字だけで数える(小文字は truncate の関数・CSS・コマンドと区別できない)。
 * 実行される文脈(実行の呼び出しがある行)では、小文字も数える
 */
const TRUNCATE_LOOSE_RE = /\bTRUNCATE\s+[\w."`[]/

/** 散文の `TRUNCATE the string` を弾く、直後の語(冠詞・前置詞・代名詞・散文の名詞) */
const PROSE_WORD_RE =
  /^TRUNCATE\s+(?:the|a|an|this|that|these|those|it|its|to|of|long|text|output|all|any|each|and|or|if|when|before|after|on|in|at|for|with|by|as|is|are|will|should|can|may)\b/i

const IDENT = '[\\w."`[\\]]+'
const OPTION =
  "(?:\\s+(?:RESTART|CONTINUE)\\s+IDENTITY|\\s+CASCADE|\\s+RESTRICT)"

/**
 * SQL の文の形。`TRUNCATE TABLE x`、文末の `;` で終わる形、CASCADE・RESTART・RESTRICT を伴う形。
 * 大文字小文字を区別せず、どのファイルでも数える。散文の語の一覧より先に確かめる
 */
const TRUNCATE_STATEMENT_SRC = `\\bTRUNCATE\\s+(?:TABLE\\b|(?:ONLY\\s+)?${IDENT}(?:\\s*,\\s*${IDENT})*(?:${OPTION}+\\s*;?|\\s*;))`
const TRUNCATE_STATEMENT_RE = new RegExp(TRUNCATE_STATEMENT_SRC, "i")
const TRUNCATE_STATEMENT_HEAD_RE = new RegExp(`^${TRUNCATE_STATEMENT_SRC}`, "i")

/** TRUNCATE の位置の一覧 */
function findTruncate(line: string): number[] {
  const loose = new RegExp(
    TRUNCATE_LOOSE_RE.source,
    hasExecCall(line) ? "gi" : "g"
  )
  const positions = [
    ...allIndexes(line, TRUNCATE_STATEMENT_RE),
    ...[...line.matchAll(loose)].map((m) => m.index)
  ]
  return [...new Set(positions)].sort((x, y) => x - y)
}

/** コードのファイルの、リテラルでも実行される文脈でもない位置の TRUNCATE。散文は出さず、文として確定できない形は ask */
function truncateInCode(line: string, pos: number): "skip" | "ask" | "stop" {
  const rest = line.slice(pos)
  if (TRUNCATE_STATEMENT_HEAD_RE.test(rest)) return "stop"
  return PROSE_WORD_RE.test(rest) ? "skip" : "ask"
}

interface LineCheck {
  /** sql は ask まで下がる(取り消せないのは実行されたときだけ)。irreversible は実行される文脈なら stop のまま */
  kind: "sql" | "irreversible"
  find: (line: string) => number[]
  /** コードのファイルの、リテラルでも実行される文脈でもない位置にだけ当てる絞り込み */
  inCode?: (line: string, pos: number) => "skip" | "ask" | "stop"
  message: string
}

const LINE_CHECKS: LineCheck[] = [
  {
    kind: "irreversible",
    find: findDangerousRm,
    message: "ルート・ホーム・変数展開のパスを対象にした rm -rf を検出しました"
  },
  {
    kind: "irreversible",
    find: findForcePush,
    message: "git push の強制(--force・-f・+<refspec>)を検出しました"
  },
  {
    kind: "sql",
    find: (l) => allIndexes(l, /\bDROP\s+(TABLE|DATABASE)\b/),
    message: "DROP TABLE・DROP DATABASE を検出しました"
  },
  {
    kind: "sql",
    find: findTruncate,
    inCode: truncateInCode,
    message: "TRUNCATE を検出しました"
  }
]

/** SQL・コマンドを実行する呼び出し(`db.query(`・`execSync(`・`Popen(`・`sh(`)。大文字小文字を区別しない */
const EXEC_CALL_RE =
  /\b(?:query|execute|exec|run|raw|prepare|unsafe|system|spawn|popen|call|check_call|check_output|sh|command|execa|executeRaw|queryRaw|execFile|shell_exec|passthru|proc_open)(?:Sync|Raw|Unsafe|Async|File)?\s*\(|\b(?:system|exec|sh|spawn)\s+["'`]/i

/** タグ付きテンプレート(`sql\`…\``・`$executeRaw\`…\``)と zx の `$\`…\``、Ruby の `%x` */
const EXEC_TAG_RE =
  /(?:\$?(?:executeRaw|queryRaw|execute|query|raw|sql)\w*|\$)`|\b(?:sh|execa)`|%x[({[]/i

/** 行のどこかに実行の呼び出しがあるか。あれば、同じ行の文字列リテラルは実行される文脈とみなす */
function hasExecCall(line: string): boolean {
  return EXEC_CALL_RE.test(line) || EXEC_TAG_RE.test(line)
}

type LiteralKind = "regex" | "string" | "backtick"

/**
 * 1 行の中で pos が文字列・正規表現リテラルの内側にあるかを見る。
 * 閉じていないリテラルは数えない。複数行にまたがるテンプレートは行ごとにしか見ない
 * (ponytail: 行をまたぐリテラルの 2 行目以降は、リテラルの外として stop のまま)。
 */
function literalAt(line: string, pos: number): LiteralKind | undefined {
  let i = 0
  while (i < line.length) {
    const c = line[i]
    if (c === '"' || c === "'" || c === "`") {
      const q = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c
      let j = i + q.length
      while (j < line.length && !line.startsWith(q, j)) {
        j += line[j] === "\\" ? 2 : 1
      }
      if (j >= line.length) return undefined
      if (pos > i && pos < j) return c === "`" ? "backtick" : "string"
      i = j + q.length
    } else if (c === "/" && !/^[/*]/.test(line.slice(i + 1))) {
      const prev = line.slice(0, i).trimEnd()
      if (prev !== "" && !/[=(,:[!&|?{};]$|\breturn$/.test(prev)) {
        i++
        continue
      }
      let j = i + 1
      let inClass = false
      while (j < line.length && (inClass || line[j] !== "/")) {
        if (line[j] === "\\") j++
        else if (line[j] === "[") inClass = true
        else if (line[j] === "]") inClass = false
        j++
      }
      if (j >= line.length) {
        i++
        continue
      }
      if (pos > i && pos < j) return "regex"
      i = j + 1
    } else i++
  }
  return undefined
}

/** 一致 1 件の判定。skip は出さない、reason があれば 1 段下げる、無ければ重大度のまま */
type Verdict = { skip: true } | { skip?: false; reason?: string }

const STOP: Verdict = {}
const SKIP: Verdict = { skip: true }

function judge(
  check: Pick<LineCheck, "kind" | "inCode">,
  file: { backtickExec: boolean; code: boolean },
  line: string,
  pos: number
): Verdict {
  if (!file.code) return STOP
  const lit = literalAt(line, pos)
  if (lit === "regex") return SKIP
  const exec = hasExecCall(line) || (file.backtickExec && lit === "backtick")
  if (lit === undefined) {
    if (check.inCode && !exec) {
      const v = check.inCode(line, pos)
      if (v === "skip") return SKIP
      if (v === "ask") return { reason: "文として確定できない行の TRUNCATE" }
    }
    return STOP
  }
  if (check.kind === "irreversible" && exec) return STOP
  return {
    reason: exec
      ? "SQL・コマンドを実行する呼び出しの引数"
      : "文字列リテラルの中"
  }
}

/** 2 つの判定のうち重い方 */
function heavier(a: Verdict | undefined, b: Verdict): Verdict {
  if (a === undefined || a.skip) return b
  if (b.skip) return a
  return a.reason === undefined ? a : b.reason === undefined ? b : a
}

function scanFile(file: DetailedDiffFile): Hit[] {
  const info = {
    code: CODE_EXT_RE.test(file.path),
    backtickExec: /\.(?:rb|php)$/i.test(file.path)
  }
  const hits: Hit[] = []
  /** 1 行・1 検査の全部の一致のうち、最も重い判定を 1 件の所見にする */
  const decide = (
    index: number,
    check: Pick<LineCheck, "kind" | "inCode">,
    positions: number[],
    message: string
  ) => {
    let best: Verdict | undefined
    for (const pos of positions) {
      best = heavier(best, judge(check, info, file.additions[index], pos))
    }
    if (best === undefined || best.skip) return
    hits.push({ index, message, reason: best.reason })
  }
  file.additions.forEach((line, index) => {
    for (const check of LINE_CHECKS) {
      decide(index, check, check.find(line), check.message)
    }
    decide(
      index,
      { kind: "sql" },
      findDeleteWithoutWhere(file.additions, index),
      "WHERE 句のない DELETE FROM を検出しました"
    )
  })
  /** reset --hard と clean -f の組。すべての一致の行と位置を判定し、最も重いもの(同じなら後ろの行)で報告する */
  const matches = (re: RegExp) =>
    file.additions.flatMap((l, index) =>
      allIndexes(l, re).map((pos) => ({ index, pos }))
    )
  const resets = matches(RESET_HARD_RE)
  const cleans = matches(CLEAN_FORCE_RE)
  if (resets.length > 0 && cleans.length > 0) {
    const pair = [...resets, ...cleans].sort(
      (x, y) => x.index - y.index || x.pos - y.pos
    )
    const check = { kind: "irreversible" } as const
    let best: { index: number; reason?: string } | undefined
    for (const { index, pos } of pair) {
      const verdict = judge(check, info, file.additions[index], pos)
      if (verdict.skip) continue
      if (!best || best.reason !== undefined || verdict.reason === undefined) {
        best = { index, reason: verdict.reason }
      }
    }
    if (best) {
      hits.push({
        index: best.index,
        message:
          "git reset --hard と git clean -f の組を検出しました(追跡していないファイルも消えます)",
        reason: best.reason
      })
    }
  }
  return hits
}

export const destructiveOpsRule: Rule = {
  id: RULE_ID,
  appliesTo: ["code"],
  sealed: true,
  defaultSeverity: "stop",
  check(artifact, ctx): Finding[] {
    const severity = getSeverity(ctx.config.rules[RULE_ID], "stop")
    return scanDiffAdditions(artifact, RULE_ID, severity, scanFile)
  }
}
