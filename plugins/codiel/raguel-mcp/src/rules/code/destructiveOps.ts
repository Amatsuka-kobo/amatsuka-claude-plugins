/**
 * code/destructive-ops — 破壊操作の検出(sealed, 既定 stop)。設計書 §6.4.2。
 * 旧 code/dangerous-patterns のうち、実行すると取り消せない操作だけを持つ。
 * `.md`・テストファイル・コメント行の一致は ask に下げる(patternScan.ts)。
 * リテラルを区別するのは、コードの拡張子の許可リスト(CODE_EXT_RE)のファイルだけである。
 * それ以外(.json・.yml・.sql・シェル・Makefile など)は、リテラルを区別せず stop にする。
 * 許可リストのファイルでは、正規表現リテラルの中の一致を出さず、文字列リテラルの中の
 * 一致は ask に下げる。行のどこかに SQL・コマンドの実行の呼び出しがあれば(直前の行が
 * 開き括弧か呼び出しの語で終わるときも)、その行の文字列リテラルは実行される文脈とみなし、
 * 取り消せない操作(rm・force push など)は stop のままにする。
 * Claude Code の設定(.claude/settings.json・settings.local.json)の許可設定の要素
 * (ツール名と括弧を持つ文字列だけの行)は、実行されない文字列なので数えない(Issue #381)。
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

/** Claude Code の設定ファイル(~/.claude/settings.json も同じ名前)。大文字小文字と `\` の区切りを許す */
const SETTINGS_PATH_RE = /(?:^|[\\/])\.claude[\\/]settings(?:\.local)?\.json$/i

/** 許可設定の要素の JSON の文字列(`Tool(...)` の形。中の `\"` は 1 つの文字列に含める) */
const PERM_STR = String.raw`"[A-Za-z][\w:-]*\((?:[^"\\]|\\.)*\)"`

/**
 * 1 行を JSON の文字列と記号(`[ ] { } : ,`)に切り出す。空白は飛ばす。
 * 閉じない引用符・コメント・引用符の外の語が 1 文字でもあれば junk にする(行の長さに線形)
 */
function jsonTokens(line: string): { tokens: string[]; junk: boolean } {
  const tokens: string[] = []
  let junk = false
  let i = 0
  while (i < line.length) {
    const c = line[i]
    if (c === '"') {
      let j = i + 1
      while (j < line.length && line[j] !== '"') j += line[j] === "\\" ? 2 : 1
      if (j >= line.length) return { tokens, junk: true }
      tokens.push(line.slice(i, j + 1))
      i = j + 1
    } else {
      if ("[]{}:,".includes(c)) tokens.push(c)
      else if (!/\s/.test(c)) junk = true
      i++
    }
  }
  return { tokens, junk }
}

const PERM_STR_RE = new RegExp(`^${PERM_STR}$`)

/** 設定の許可設定の要素の扱い。skip は数えない、ask は配列のキーが見えないので ask に下げる */
type PermissionMark = "skip" | "ask" | undefined

/** 重い方(数える > ask > skip)。undefined は数える */
function heavierMark(a: PermissionMark, b: PermissionMark): PermissionMark {
  const rank = { skip: 0, ask: 1 } as const
  const r = (m: PermissionMark) => (m === undefined ? 2 : rank[m])
  return r(a) >= r(b) ? a : b
}

/**
 * 設定ファイルの追加行ごとに、許可設定の要素の扱いを決める。
 * hunk の文脈行と追加行を通して、行を JSON の文字列と記号に分けて読み、直近の
 * `"allow"`・`"deny"`・`"ask"` の `[` から対応する `]` までを配列の範囲とする(同じ行で閉じて
 * 次のキーを開く形も読む)。deny・ask の要素は数えず、allow の要素は今までどおり数え、
 * キーが hunk に見えない要素は ask に下げる。
 * 行は、記号が `[ ] , :` だけで、キーが allow・deny・ask だけで、キー以外の文字列がすべて
 * `Tool(...)` の形のときだけ要素の行にする。それ以外(`"command": "…"`・`{` を含む行)は数える
 */
function permissionMarks(file: DetailedDiffFile): PermissionMark[] {
  const marks: PermissionMark[] = []
  for (const hunk of file.hunks) {
    let key: string | undefined
    let open = false
    let pending: string | undefined
    for (const raw of hunk) {
      const kind = raw[0]
      if (kind !== " " && kind !== "+") continue
      const { tokens, junk } = jsonTokens(raw.slice(1))
      if (junk) {
        // コメントなど JSON の外の文字がある行は要素とみなさず、配列の状態を捨てる
        open = false
        key = undefined
        pending = undefined
        if (kind === "+") marks.push(undefined)
        continue
      }
      let pure = true
      let mark: PermissionMark = "skip"
      let elements = 0
      tokens.forEach((t, i) => {
        if (t === "[") {
          open = pending !== undefined
          key = pending
          pending = undefined
        } else if (t === "]") {
          open = false
          pending = undefined
        } else if (t === ":" || t === ",") {
          // 区切り
        } else if (t === "{" || t === "}") {
          pure = false
          pending = undefined
        } else if (tokens[i + 1] === ":") {
          if (/^"(?:allow|deny|ask)"$/.test(t)) pending = t.slice(1, -1)
          else {
            pure = false
            pending = undefined
          }
        } else {
          pending = undefined
          if (!PERM_STR_RE.test(t)) pure = false
          else {
            elements++
            mark = heavierMark(
              mark,
              open ? (key === "allow" ? undefined : "skip") : "ask"
            )
          }
        }
      })
      if (kind === "+") marks.push(pure && elements > 0 ? mark : undefined)
    }
  }
  return marks.length === file.additions.length
    ? marks
    : file.additions.map(() => undefined)
}

const TRAILING_PUNCT = "\"'`()]},;\\"

/** 末尾の文字が chars に含まれる間だけ落とす(正規表現の `+$` は長い入力で二乗になる) */
function stripTrailing(s: string, chars: string): string {
  let end = s.length
  while (end > 0 && chars.includes(s[end - 1])) end--
  return s.slice(0, end)
}

const isWordCode = (c: number) =>
  (c >= 48 && c <= 57) ||
  (c >= 65 && c <= 90) ||
  c === 95 ||
  (c >= 97 && c <= 122)

/**
 * 末尾の `.name(...)`・`?.name(...)`・`.name` の連鎖のうち、呼び出しを含む部分の開始位置(無ければ -1)。
 * 末尾から 1 回だけ走査する(長い入力でも線形)。`/.git` のように呼び出しの無い `.name` は連鎖とみなさない
 */
function chainStart(t: string): number {
  let end = t.length
  let cut = -1
  for (;;) {
    let nameEnd = end
    let call = false
    if (t[end - 1] === ")") {
      const q = end >= 2 ? t.lastIndexOf(")", end - 2) : -1
      const open = t.indexOf("(", q + 1)
      if (open < 0 || open > end - 2) break
      nameEnd = open
      call = true
    }
    let p = nameEnd
    while (p > 0 && isWordCode(t.charCodeAt(p - 1))) p--
    if (p === nameEnd || p === 0 || t[p - 1] !== ".") break
    let start = p - 1
    if (start > 0 && t[start - 1] === "?") start--
    if (call || t[start - 1] === ")") cut = start
    end = start
  }
  return cut
}

/** トークンの末尾のメソッドの連鎖・引用符・括弧・区切りを落とす(`/").toString()` の `/` を残す) */
function trimEnd(token: string): string {
  const cut = chainStart(token)
  return stripTrailing(cut < 0 ? token : token.slice(0, cut), TRAILING_PUNCT)
}

/** フラグの前後の引用符・括弧を落とす(`"--force"` → `--force`) */
function bare(token: string): string {
  return stripTrailing(token.replace(/^["'`([{]+/, ""), "\"'`)]},;")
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

/**
 * Python の f-string(`f"…"`・`rf'…'`)のリテラルの内側の区間。閉じなければ行末まで。
 * 三連引用符も読む。閉じ位置の探索は 1 回の走査にする
 */
function fstringRanges(line: string): [number, number][] {
  const ranges: [number, number][] = []
  const re = /\b(?:f|rf|fr)(["'])/gi
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const q = m[1]
    const triple = line.startsWith(q.repeat(3), m.index + m[0].length - 1)
    const open = m.index + m[0].length - 1 + (triple ? 3 : 1)
    const close = line.indexOf(triple ? q.repeat(3) : q, open)
    const end = close < 0 ? line.length : close
    ranges.push([open, end])
    re.lastIndex = Math.max(end + 1, re.lastIndex)
  }
  return ranges
}

/**
 * 危険な再帰削除(rm の -r と -f)の位置の一覧。
 * 実行される文脈では、f-string のリテラルの中の波括弧の補間(`{d}`)を変数展開とみなす
 */
function findDangerousRm(line: string, ctx?: LineInfo): number[] {
  const found: number[] = []
  const ranges = ctx && (ctx.exec || ctx.cont) ? fstringRanges(line) : []
  let r = 0
  for (const m of line.matchAll(/\brm\s+([^;&|\n]*)/g)) {
    while (r < ranges.length && ranges[r][1] < m.index) r++
    const fstring = r < ranges.length && ranges[r][0] <= m.index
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
      } else if (token !== "" && !flag.startsWith("--")) {
        targets.push(
          fstring
            ? token.replace(/^(["']?)\{[A-Za-z_][^{}\s]*\}/, "$1$$x")
            : token
        )
      }
    }
    if (recursive && force && targets.some(isDangerousRmTarget)) {
      found.push(m.index)
    }
  }
  return found
}

/** git の後ろで、値を次の 1 語に取るオプション */
const GIT_VALUE_OPTIONS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env"
])

/** pos から始まる 1 語の終わり。空白・`;`・`&`・`|` で終わり、引用符で始まれば閉じ引用符まで含む(`"my dir"`) */
function wordEnd(line: string, pos: number): number {
  let p = pos
  const q = line[p]
  if (q === '"' || q === "'") {
    const close = line.indexOf(q, p + 1)
    if (close >= 0) p = close + 1
  }
  while (p < line.length && !/[\s;&|]/.test(line[p])) p++
  return p
}

/**
 * git push の --force・-f・+<refspec>の位置の一覧。対象のブランチを問わない。
 * フラグは前方一致で見る(`--force").toString()`・`--force>/dev/null` の後ろに何が続いてもよい)。
 * --force-with-lease と --force-if-includes は、相手が進んでいれば失敗するので数えない
 */
function findForcePush(line: string): number[] {
  const found: number[] = []
  const gitRe = /\bgit(?=\s)/g
  for (let m = gitRe.exec(line); m; m = gitRe.exec(line)) {
    // `git -C dir push`・`git -c x=y push` のように、git と push の間のオプションを 1 語ずつ読み飛ばす
    let p = m.index + 3
    let pushEnd = -1
    for (;;) {
      while (p < line.length && /\s/.test(line[p])) p++
      if (p >= line.length || ";&|".includes(line[p])) break
      const e = wordEnd(line, p)
      const word = line.slice(p, e)
      if (/^push(?![\w-])/.test(word)) {
        pushEnd = p + 4
        break
      }
      if (!word.startsWith("-")) break
      p = e
      if (GIT_VALUE_OPTIONS.has(word)) {
        while (p < line.length && /\s/.test(line[p])) p++
        p = wordEnd(line, p)
      }
    }
    if (pushEnd < 0) {
      gitRe.lastIndex = Math.max(p, gitRe.lastIndex)
      continue
    }
    let end = pushEnd
    while (end < line.length && !";&|\n".includes(line[end])) end++
    const forced = line
      .slice(pushEnd, end)
      .trim()
      .split(/\s+/)
      .map((t) => t.replace(/^["'`([{]+/, ""))
      .some(
        (a) =>
          /^--force(?![\w-])/.test(a) ||
          /^-([A-Za-z]+)(?![\w-])/.exec(a)?.[1].includes("f") === true ||
          /^\+\S+/.test(a)
      )
    if (forced) found.push(m.index)
    gitRe.lastIndex = end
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
  const wheres = allIndexes(line, /\bWHERE\b/)
  let w = 0
  let semi = -1
  let noSemi = false
  /** 行末まで文が続くときの、次の行以降の WHERE(行ごとに 1 回だけ調べる) */
  let tailWhere: boolean | undefined
  for (const m of line.matchAll(/\bDELETE\s+FROM\b/gi)) {
    while (w < wheres.length && wheres[w] < m.index) w++
    if (!noSemi && semi < m.index) {
      semi = line.indexOf(";", m.index)
      noSemi = semi < 0
    }
    if (semi >= m.index) {
      if (!(w < wheres.length && wheres[w] < semi)) found.push(m.index)
      continue
    }
    if (w < wheres.length) continue
    if (tailWhere === undefined) {
      let statement = ""
      for (
        let j = index + 1;
        j < additions.length && j <= index + DELETE_LOOKAHEAD_LINES;
        j++
      ) {
        statement += `${additions[j]}\n`
        if (additions[j].includes(";")) break
      }
      const end = statement.indexOf(";")
      tailWhere = /\bWHERE\b/i.test(
        end >= 0 ? statement.slice(0, end) : statement
      )
    }
    if (!tailWhere) found.push(m.index)
  }
  return found
}

function allIndexes(line: string, re: RegExp): number[] {
  return [...line.matchAll(new RegExp(re, "gi"))].map((m) => m.index)
}

/** 1 行ごとに 1 回だけ計算する文脈 */
interface LineInfo {
  /** .sql のファイル */
  sql: boolean
  /** 実行の呼び出しがある行(直前の行が開き括弧か呼び出しの語で終わる行を含む) */
  exec: boolean
  /** 実行の呼び出しの引数が前の行から続いている行(引数の 3 行目以降) */
  cont: boolean
  /** コード以外のファイルで、`psql` などの SQL として読む行(散文の語を除いて数える) */
  shell: "line" | "body" | undefined
  /** 文字列・正規表現リテラルの区間(開始位置の昇順) */
  spans: Span[]
}

/**
 * `TRUNCATE x` の緩い形。大文字だけで数える(小文字は truncate の関数・CSS・コマンドと区別できない)。
 * .sql と実行される文脈では、小文字も数える
 */
const TRUNCATE_LOOSE_SRC = '\\bTRUNCATE\\s+[\\w."`[]'
const TRUNCATE_TABLE_RE = /\bTRUNCATE\s+TABLE\b/gi

/** 散文の `TRUNCATE the string` を弾く、直後の語(冠詞・前置詞・代名詞・散文の名詞) */
const PROSE_WORD_RE =
  /^TRUNCATE\s+(?:the|a|an|this|that|these|those|it|its|to|of|long|text|output|all|any|each|and|or|if|when|before|after|on|in|at|for|with|by|as|is|are|will|should|can|may)\b/i

const IDENT = '[\\w."`[\\]]+'
const OPTION =
  "(?:\\s+(?:RESTART|CONTINUE)\\s+IDENTITY|\\s+CASCADE|\\s+RESTRICT)"

/**
 * SQL の文の形。`TRUNCATE TABLE x`、文末の `;` で終わる形、CASCADE・RESTART・RESTRICT を伴う形。
 * `TRUNCATE TABLE` は大文字小文字を区別せずどのファイルでも数える。それ以外の文の形は、
 * .sql と実行される文脈でだけ大文字小文字を区別せず、他は大文字だけで数える。
 * 散文の語の一覧より先に確かめる
 */
const TRUNCATE_STATEMENT_SRC = `\\bTRUNCATE\\s+(?:ONLY\\s+)?${IDENT}(?:\\s*,\\s*${IDENT})*(?:${OPTION}+\\s*;?|\\s*;)`
const TRUNCATE_STATEMENT_HEAD_RE = new RegExp(`^${TRUNCATE_STATEMENT_SRC}`)

/**
 * コード以外のファイルの SQL クライアントの行で、小文字も数える文の形。識別子の並びの後に
 * hard(`;`・CASCADE などの SQL の終わり)か、soft(引用符・`)`・行末・SQL のコメント)が続くもの。
 * soft は散文(`install mysql then truncate logs"`)と区別できないので、文の先頭(shellStatementStart)でだけ数える
 */
const SHELL_STATEMENT_RE = new RegExp(
  `\\bTRUNCATE\\s+(?:ONLY\\s+)?${IDENT}(?:\\s*,\\s*${IDENT})*(?:(?<hard>${OPTION}+|\\s*;)|(?<soft>\\s*(?:["'\`)]|$)|\\s+(?:--|/\\*)))`,
  "gi"
)

/**
 * pos の直前が、文の先頭(行頭・引用符の開き・`;`・`-c `・`-e `・`-tc ` のような短いオプションのまとまり・
 * `--command=`・`--execute=`)か。直前の SQL のブロックコメントは読み飛ばす
 */
function shellStatementStart(
  line: string,
  pos: number,
  opens: readonly number[]
): boolean {
  let k = pos - 1
  for (;;) {
    while (k >= 0 && /\s/.test(line[k])) k--
    if (k >= 1 && line[k] === "/" && line[k - 1] === "*") {
      // 対応する `/*` は、行ごとに 1 回集めた位置(opens)から二分探索で引く
      const open = lastBefore(opens, k - 2)
      if (open < 0) return false
      k = open - 1
    } else break
  }
  if (k < 0 || "\"'`;".includes(line[k])) return true
  let w = k
  while (w > 0 && !/\s/.test(line[w - 1])) w--
  const token = line.slice(w, k + 1)
  return (
    (k < pos - 1 && /^-[A-Za-z]*[ce]$|^--(?:command|execute)$/.test(token)) ||
    /^--(?:command|execute)=$/.test(token)
  )
}

/** 行の中の `/*` の位置を、左から順に集める */
function blockOpens(line: string): number[] {
  const out: number[] = []
  for (let i = line.indexOf("/*"); i >= 0; i = line.indexOf("/*", i + 2)) {
    out.push(i)
  }
  return out
}

/** sorted のうち、limit 未満で最大の値。無ければ -1 */
function lastBefore(sorted: readonly number[], limit: number): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((sorted[mid] ?? 0) < limit) lo = mid + 1
    else hi = mid
  }
  return lo > 0 ? (sorted[lo - 1] ?? -1) : -1
}

/**
 * 小文字の truncate を数えない末尾の範囲の開始位置。無ければ行の長さ。
 * ヒアドキュメントの中(body)は、SQL のコメント(空白の後ろの `--`)から後ろ。
 * それ以外は、シェルのコメント(引用符の外の、空白の後ろの `#`。`\#`・`\"` のエスケープを読む)から後ろ
 */
function commentStart(line: string, body: boolean): number {
  if (body) {
    let q = ""
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (q) {
        if (c === q) q = ""
      } else if (c === '"' || c === "'") q = c
      else if (
        c === "-" &&
        line[i + 1] === "-" &&
        (i === 0 || /\s/.test(line[i - 1]))
      ) {
        return i
      }
    }
    return line.length
  }
  let quote = ""
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quote === "'") {
      if (c === "'") quote = ""
    } else if (c === "\\") i++
    else if (quote) {
      if (c === quote) quote = ""
    } else if (c === '"' || c === "'") quote = c
    else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) return i
  }
  return line.length
}

/** TRUNCATE の位置の一覧 */
function findTruncate(line: string, ctx: LineInfo): number[] {
  const flags = ctx.sql || ctx.exec || ctx.cont ? "gi" : "g"
  const positions = [
    ...allIndexes(line, TRUNCATE_TABLE_RE),
    ...[...line.matchAll(new RegExp(TRUNCATE_STATEMENT_SRC, flags))].map(
      (m) => m.index
    ),
    ...[...line.matchAll(new RegExp(TRUNCATE_LOOSE_SRC, flags))].map(
      (m) => m.index
    )
  ]
  if (ctx.shell) {
    const end = commentStart(line, ctx.shell === "body")
    const opens = blockOpens(line)
    for (const m of line.matchAll(SHELL_STATEMENT_RE)) {
      if (
        m.index < end &&
        (m.groups?.hard !== undefined ||
          shellStatementStart(line, m.index, opens))
      ) {
        positions.push(m.index)
      }
    }
  }
  return [...new Set(positions)].sort((x, y) => x - y)
}

/** コードのファイルの、リテラルでも実行される文脈でもない位置の TRUNCATE。散文は出さず、文として確定できない形は ask */
function truncateInCode(line: string, pos: number): "skip" | "ask" | "stop" {
  const rest = line.slice(pos)
  if (
    /^TRUNCATE\s+TABLE\b/i.test(rest) ||
    TRUNCATE_STATEMENT_HEAD_RE.test(rest)
  ) {
    return "stop"
  }
  return PROSE_WORD_RE.test(rest) ? "skip" : "ask"
}

interface LineCheck {
  /** sql は ask まで下がる(取り消せないのは実行されたときだけ)。irreversible は実行される文脈なら stop のまま */
  kind: "sql" | "irreversible"
  find: (line: string, ctx: LineInfo) => number[]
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

/** SQL・コマンドを実行する呼び出しの名前。大文字小文字を区別しない */
const EXEC_NAMES =
  "query|execute|exec|run|raw|prepare|unsafe|system|spawn|popen|call|check_call|check_output|sh|command|execa|executeRaw|queryRaw|execFile|shell_exec|passthru|proc_open|ProcessBuilder|Process\\.Start|Command::new"
const EXEC_SUFFIX = "(?:Sync|Raw|Unsafe|Async|File)?"

/** 実行する呼び出しの開き括弧(`db.query(`・`execSync(`・`Popen(`・`sh(`・`ProcessBuilder(`・`Command::new(`) */
const EXEC_PAREN_SRC = `\\b(?:${EXEC_NAMES})${EXEC_SUFFIX}\\s*\\(`

/**
 * 引数が複数行にわたるとき、続く行を実行される文脈にする呼び出しの開き括弧。
 * `run(`・`query(` のような汎用の名前は含めない
 */
const CONT_PAREN_SRC = `\\b(?:exec|spawn|execa|system|popen|check_call|check_output|shell_exec|passthru|proc_open|ProcessBuilder|Process\\.Start|Command::new|subprocess\\.(?:run|call|Popen)|Popen)${EXEC_SUFFIX}\\s*\\(`

/** Rust の `.arg(`・`.args(` は、同じ行か直前の 10 行以内に `Command::new` があるときだけ実行の呼び出しとみなす(hasExecArg) */
/** `.arg(`・`.args(`。clap の `Arg::new(` を包むもの(2 つ目のグループ)は、実行の引数ではない */
const ARG_CALL_G = /\.args?\s*\(\s*\[?\s*(Arg::new\s*\()?/g

/**
 * リテラルの外のコメントの範囲。閉じたブロックコメントは blocks に入れ、`//` と閉じない `/*` の位置を
 * cut にする(cut から後ろはすべてコメント)。無ければ cut は行の長さ
 */
function codeComments(
  line: string,
  spans: Span[]
): { blocks: [number, number][]; cut: number } {
  const blocks: [number, number][] = []
  for (let i = line.indexOf("/"); i >= 0; i = line.indexOf("/", i + 1)) {
    if (spanAt(spans, i) !== undefined) continue
    if (line[i + 1] === "/") return { blocks, cut: i }
    if (line[i + 1] === "*") {
      const close = line.indexOf("*/", i + 2)
      if (close < 0) return { blocks, cut: i }
      blocks.push([i, close + 2])
      i = close + 1
    }
  }
  return { blocks, cut: line.length }
}

/**
 * リテラルとコメントの外に、clap の定義(`.arg(Arg::new(`)でない `.arg(`・`.args(` がある行。
 * clap の定義だけの行は、`.help("…")` の文言を実行しない
 */
function hasExecArg(line: string, spans: Span[]): boolean {
  const { blocks, cut } = codeComments(line, spans)
  let b = 0
  for (const m of line.matchAll(ARG_CALL_G)) {
    if (m.index >= cut) break
    while (b < blocks.length && (blocks[b]?.[1] ?? 0) <= m.index) b++
    const inBlock = b < blocks.length && (blocks[b]?.[0] ?? 0) <= m.index
    if (
      !inBlock &&
      m[1] === undefined &&
      spanAt(spans, m.index) === undefined
    ) {
      return true
    }
  }
  return false
}

/** 実行する呼び出しと、括弧なしの `system "…"` */
const EXEC_CALL_RE = new RegExp(
  `${EXEC_PAREN_SRC}|\\b(?:system|exec|sh|spawn)\\s+["'\`]`,
  "i"
)

/** タグ付きテンプレート(`sql\`…\``・`$executeRaw\`…\``)と zx の `$\`…\``、Ruby の `%x` */
const EXEC_TAG_RE =
  /(?:\$?(?:executeRaw|queryRaw|execute|query|raw|sql)\w*|\$)`|\b(?:sh|execa)`|%x[({[]/i

/** 直前の行が開き括弧か、実行の呼び出しの語で終わる(`execSync(` の折り返し) */
const PREV_OPEN_RE = new RegExp(
  `(?:[(\\[]|\\b(?:${EXEC_NAMES})${EXEC_SUFFIX})\\s*$`,
  "i"
)

/** 行が実行される文脈か。あれば、同じ行の文字列リテラルは実行されるとみなす */
function isExecLine(
  file: DetailedDiffFile,
  index: number,
  commandNew: boolean[],
  spans: Span[]
): boolean {
  const line = file.additions[index]
  return (
    EXEC_CALL_RE.test(line) ||
    (commandNew[index] && hasExecArg(line, spans)) ||
    EXEC_TAG_RE.test(line) ||
    (index > 0 &&
      file.additionLines[index] === file.additionLines[index - 1] + 1 &&
      PREV_OPEN_RE.test(file.additions[index - 1]))
  )
}

/** 実行の呼び出しの開き括弧から閉じ括弧までをたどる行数の上限 */
const EXEC_SPAN_LINES = 10

/**
 * 実行の呼び出しの引数が前の行から続いている行か。新しいファイルで隣り合う追加行(文脈行・別の hunk を
 * 挟まない)の中で、開き括弧の行から EXEC_SPAN_LINES 行以内、閉じ括弧までを数える。
 * リテラルの中とコメント行の括弧は数えない
 */
function execContinued(file: DetailedDiffFile, spans: Span[][]): boolean[] {
  const result: boolean[] = []
  /** 開いている括弧。exec は実行の呼び出しのもの、braces は自分までの `{` の数 */
  let stack: { exec: boolean; braces: number }[] = []
  /** 実行の呼び出しの開き括弧の、スタックの位置と行(開いている順) */
  let execAt: { depth: number; line: number }[] = []
  file.additions.forEach((line, i) => {
    if (i > 0 && file.additionLines[i] !== file.additionLines[i - 1] + 1) {
      stack = []
      execAt = []
    }
    const top = execAt[execAt.length - 1]
    // 実行の呼び出しの括弧の内側にあるネストした `{}` の中は、引数ではないので含めない
    result.push(
      top !== undefined &&
        i - top.line <= EXEC_SPAN_LINES &&
        stack[stack.length - 1].braces === stack[top.depth].braces
    )
    if (/^\s*(?:\/\/|#)/.test(line)) return
    const execParens = new Set(
      [...line.matchAll(new RegExp(CONT_PAREN_SRC, "gi"))].map(
        (m) => m.index + m[0].length - 1
      )
    )
    let k = 0
    for (let p = 0; p < line.length; p++) {
      if (k < spans[i].length && p === spans[i][k].start) {
        p = spans[i][k++].end
        continue
      }
      const c = line[p]
      if (c === "(" || c === "[" || c === "{") {
        const exec = execParens.has(p)
        const braces =
          (stack[stack.length - 1]?.braces ?? 0) + (c === "{" ? 1 : 0)
        if (exec) execAt.push({ depth: stack.length, line: i })
        stack.push({ exec, braces })
      } else if (c === ")" || c === "]" || c === "}") {
        if (stack.pop()?.exec) execAt.pop()
      }
    }
  })
  return result
}

/** Rust の `Command::new(` が同じ行か直前の 10 行以内(隣り合う追加行)にある行 */
function commandNewLines(file: DetailedDiffFile): boolean[] {
  let last = Number.NEGATIVE_INFINITY
  return file.additions.map((line, i) => {
    if (i > 0 && file.additionLines[i] !== file.additionLines[i - 1] + 1) {
      last = Number.NEGATIVE_INFINITY
    }
    if (line.includes("Command::new")) last = i
    return i - last <= EXEC_SPAN_LINES
  })
}

const HEREDOC_RE = /(?<!<)<<-?\s*(["']?)([A-Za-z_]\w*)\1/
const SQL_CLIENT_RE = /\b(?:psql|mysql|sqlite3)\b/
/** クライアントの引数に SQL を渡す形: `-c`・`-e` の値、パイプ、ヒアドキュメント、引用符付きの文字列 */
const SQL_ARGS_RE =
  /(?:^|\s)(?:-[A-Za-z]*[ce]|--command|--execute)(?=[\s="']|$)|<<|\||["']/

/** 行のヒアドキュメントの区切りの語。算術展開(`$((a << b))`)の `<<` は読まない */
function heredocDelimiter(line: string): string | undefined {
  const m = HEREDOC_RE.exec(line)
  if (!m) return undefined
  const open = line.lastIndexOf("((", m.index)
  if (open >= 0) {
    const close = line.indexOf("))", open)
    if (close < 0 || close > m.index) return undefined
  }
  return m[2]
}

/**
 * コード以外のファイルで、SQL として読む行か。`psql`・`mysql`・`sqlite3` を呼び、SQL を引数で渡す行と、
 * そのクライアントを呼ぶ行から始まるヒアドキュメントの中の行。コメント行は読まない。
 * 隣り合う追加行の中だけで数える
 */
function shellSqlLines(
  file: DetailedDiffFile
): ("line" | "body" | undefined)[] {
  let delimiter: string | undefined
  let sqlBody = false
  return file.additions.map((line, i) => {
    if (i > 0 && file.additionLines[i] !== file.additionLines[i - 1] + 1) {
      delimiter = undefined
    }
    if (delimiter !== undefined) {
      if (line.trim() === delimiter) {
        delimiter = undefined
        return undefined
      }
      return sqlBody && line.trim() !== "" && !/^\s*--/.test(line)
        ? "body"
        : undefined
    }
    if (/^\s*#/.test(line)) return undefined
    const client = SQL_CLIENT_RE.test(line)
    if (line.includes("<<")) {
      delimiter = heredocDelimiter(line)
      sqlBody = client
    }
    return client && SQL_ARGS_RE.test(line) ? "line" : undefined
  })
}

/** コマンドと引数を分けて渡す形(`"rm", ["-rf", "/"]`・`.arg("-rf").arg("/")`)を、空白で連結した 1 つの文字列にする */
const ARG_JOIN_RE = /["'`]\s*(?:,|\)\s*\.args?\()\s*(?:\[\s*)?["'`]/g

type LiteralKind = "regex" | "string" | "backtick"

/** リテラルの区間。start と end は引用符・スラッシュの位置で、内側は start より後ろ end より前 */
interface Span {
  start: number
  end: number
  kind: LiteralKind
}

/**
 * 1 行の文字列・正規表現リテラルの区間を、先頭から 1 回の走査で集める。
 * 閉じていない引用符に当たったら、そこで打ち切る(以降はリテラルとみなさない)。
 * 複数行にまたがるテンプレートは行ごとにしか見ない
 * (ponytail: 行をまたぐリテラルの 2 行目以降は、リテラルの外として stop のまま)。
 */
function literalSpans(line: string): Span[] {
  const spans: Span[] = []
  let seen: Uint8Array | undefined
  let i = 0
  while (i < line.length) {
    const c = line[i]
    if (c === '"' || c === "'" || c === "`") {
      const q = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c
      let j = i + q.length
      while (j < line.length && !line.startsWith(q, j)) {
        j += line[j] === "\\" ? 2 : 1
      }
      if (j >= line.length) break
      spans.push({ start: i, end: j, kind: c === "`" ? "backtick" : "string" })
      i = j + q.length
    } else if (c === "/" && line[i + 1] !== "/" && line[i + 1] !== "*") {
      let k = i - 1
      while (k >= 0 && /\s/.test(line[k])) k--
      if (
        k >= 0 &&
        !"=(,:[!&|?{};".includes(line[k]) &&
        !(
          line.startsWith("return", k - 5) &&
          (k === 5 || !isWordCode(line.charCodeAt(k - 6)))
        )
      ) {
        i++
        continue
      }
      let j = i + 1
      let inClass = false
      while (j < line.length && (inClass || line[j] !== "/")) {
        // 閉じずに行末へ着いた走査と同じ (位置, クラスの中か) に着いたら、同じく閉じない(線形にする)
        seen ??= new Uint8Array(line.length * 2)
        const key = j * 2 + (inClass ? 1 : 0)
        if (seen[key]) {
          j = line.length
          break
        }
        seen[key] = 1
        if (line[j] === "\\") j++
        else if (line[j] === "[") inClass = true
        else if (line[j] === "]") inClass = false
        j++
      }
      if (j >= line.length) {
        i++
        continue
      }
      spans.push({ start: i, end: j, kind: "regex" })
      i = j + 1
    } else i++
  }
  return spans
}

/** pos を内側に含む区間。区間は開始位置の昇順で重ならないので、二分探索で引く */
function spanAt(spans: Span[], pos: number): Span | undefined {
  let lo = 0
  let hi = spans.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const s = spans[mid]
    if (pos <= s.start) hi = mid - 1
    else if (pos >= s.end) lo = mid + 1
    else return s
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
  info: LineInfo,
  pos: number
): Verdict {
  if (!file.code) return STOP
  const lit = spanAt(info.spans, pos)?.kind
  if (lit === "regex") return SKIP
  if (lit === undefined) {
    if (check.inCode && !info.exec) {
      const v = check.inCode(line, pos)
      if (v === "skip") return SKIP
      if (v === "ask") return { reason: "文として確定できない行の TRUNCATE" }
    }
    return STOP
  }
  const exec =
    info.exec || info.cont || (file.backtickExec && lit === "backtick")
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
  const marks: PermissionMark[] = SETTINGS_PATH_RE.test(file.path)
    ? permissionMarks(file)
    : []
  const info = {
    code: CODE_EXT_RE.test(file.path),
    backtickExec: /\.(?:rb|php)$/i.test(file.path)
  }
  const sql = /\.sql$/i.test(file.path)
  const rawSpans = file.additions.map(literalSpans)
  const continued = execContinued(file, rawSpans)
  const shellSql = info.code ? [] : shellSqlLines(file)
  const commandNew = commandNewLines(file)
  const infos: LineInfo[] = file.additions.map((_line, index) => ({
    sql,
    exec: isExecLine(file, index, commandNew, rawSpans[index]),
    cont: continued[index],
    shell: shellSql[index],
    spans: info.code ? rawSpans[index] : []
  }))
  const hits: Hit[] = []
  /** キーが見えない許可設定の要素は ask に下げる */
  const askReason = (index: number) =>
    marks[index] === "ask"
      ? "許可設定の要素(配列のキーが diff に無い)"
      : undefined
  /** 1 行・1 検査の全部の一致のうち、最も重い判定を 1 件の所見にする。stop になったら打ち切る */
  const decide = (
    index: number,
    check: Pick<LineCheck, "kind" | "inCode">,
    positions: number[],
    message: string,
    line = file.additions[index],
    lineInfo = infos[index]
  ) => {
    if (marks[index] === "skip") return
    let best: Verdict | undefined
    for (const pos of positions) {
      best = heavier(best, judge(check, info, line, lineInfo, pos))
      if (!best.skip && best.reason === undefined) break
    }
    if (best === undefined || best.skip) return
    hits.push({ index, message, reason: best.reason ?? askReason(index) })
  }
  file.additions.forEach((line, index) => {
    for (const check of LINE_CHECKS) {
      const ctx = infos[index]
      const positions = check.find(line, ctx)
      const joined =
        positions.length === 0 &&
        check.kind === "irreversible" &&
        (!info.code || ctx.exec || ctx.cont) &&
        (line.includes(",") || line.includes(".arg"))
          ? line.replace(ARG_JOIN_RE, " ")
          : line
      if (joined === line) {
        decide(index, check, positions, check.message)
      } else {
        const jctx = {
          ...ctx,
          spans: info.code ? literalSpans(joined) : []
        }
        decide(
          index,
          check,
          check.find(joined, jctx),
          check.message,
          joined,
          jctx
        )
      }
    }
    decide(
      index,
      { kind: "sql" },
      findDeleteWithoutWhere(file.additions, index),
      "WHERE 句のない DELETE FROM を検出しました"
    )
  })
  /** reset --hard と clean -f の組。すべての一致の行と位置を判定し、最も重いもの(同じなら後ろの行)で報告する */
  const matches = (re: RegExp, has: (l: string) => boolean) =>
    file.additions.flatMap((l, index) =>
      has(l) && marks[index] !== "skip"
        ? allIndexes(l, re).map((pos) => ({ index, pos }))
        : []
    )
  const resets = matches(RESET_HARD_RE, (l) => l.includes("--hard"))
  const cleans = matches(
    CLEAN_FORCE_RE,
    (l) => l.includes("clean") && l.includes("-")
  )
  if (resets.length > 0 && cleans.length > 0) {
    const pair = [...resets, ...cleans].sort(
      (x, y) => x.index - y.index || x.pos - y.pos
    )
    const check = { kind: "irreversible" } as const
    let best: { index: number; reason?: string } | undefined
    for (const { index, pos } of pair) {
      const verdict = judge(
        check,
        info,
        file.additions[index],
        infos[index],
        pos
      )
      if (verdict.skip) continue
      if (!best || best.reason !== undefined || verdict.reason === undefined) {
        best = { index, reason: verdict.reason ?? askReason(index) }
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
