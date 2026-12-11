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

/** トークンの末尾の `.method()` の連鎖・引用符・括弧・区切りを落とす(`/").toString()` の `/` を残す) */
function trimEnd(token: string): string {
  return token.replace(/(?:\.\w+\([^)]*\))+$/, "").replace(/["'`()\]},;]+$/, "")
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
 * フラグは前方一致で見る(`--force").toString()`・`--force>/dev/null` の後ろに何が続いてもよい)。
 * --force-with-lease と --force-if-includes は、相手が進んでいれば失敗するので数えない
 */
function findForcePush(line: string): number[] {
  const found: number[] = []
  for (const m of line.matchAll(/\bgit\s+push\b([^;&|\n]*)/g)) {
    const forced = m[1]
      .trim()
      .split(/\s+/)
      .map((t) => t.replace(/^["'`([{]+/, ""))
      .some(
        (a) =>
          /^--force(?![\w-])/.test(a) ||
          /^-[A-Za-z]*f[A-Za-z]*(?![\w-])/.test(a) ||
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

/** TRUNCATE の位置の一覧 */
function findTruncate(line: string, ctx: LineInfo): number[] {
  const flags = ctx.sql || ctx.exec ? "gi" : "g"
  const positions = [
    ...allIndexes(line, TRUNCATE_TABLE_RE),
    ...[...line.matchAll(new RegExp(TRUNCATE_STATEMENT_SRC, flags))].map(
      (m) => m.index
    ),
    ...[...line.matchAll(new RegExp(TRUNCATE_LOOSE_SRC, flags))].map(
      (m) => m.index
    )
  ]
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
  "query|execute|exec|run|raw|prepare|unsafe|system|spawn|popen|call|check_call|check_output|sh|command|execa|executeRaw|queryRaw|execFile|shell_exec|passthru|proc_open"
const EXEC_SUFFIX = "(?:Sync|Raw|Unsafe|Async|File)?"

/** 実行する呼び出し(`db.query(`・`execSync(`・`Popen(`・`sh(`)と、括弧なしの `system "…"` */
const EXEC_CALL_RE = new RegExp(
  `\\b(?:${EXEC_NAMES})${EXEC_SUFFIX}\\s*\\(|\\b(?:system|exec|sh|spawn)\\s+["'\`]`,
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
function isExecLine(additions: string[], index: number): boolean {
  const line = additions[index]
  return (
    EXEC_CALL_RE.test(line) ||
    EXEC_TAG_RE.test(line) ||
    (index > 0 && PREV_OPEN_RE.test(additions[index - 1]))
  )
}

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
  const exec = info.exec || (file.backtickExec && lit === "backtick")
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
  const marks: PermissionMark[] = SETTINGS_PATH_RE.test(file.path)
    ? permissionMarks(file)
    : []
  const info = {
    code: CODE_EXT_RE.test(file.path),
    backtickExec: /\.(?:rb|php)$/i.test(file.path)
  }
  const sql = /\.sql$/i.test(file.path)
  const infos: LineInfo[] = file.additions.map((line, index) => ({
    sql,
    exec: isExecLine(file.additions, index),
    spans: info.code ? literalSpans(line) : []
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
    message: string
  ) => {
    if (marks[index] === "skip") return
    let best: Verdict | undefined
    for (const pos of positions) {
      best = heavier(
        best,
        judge(check, info, file.additions[index], infos[index], pos)
      )
      if (!best.skip && best.reason === undefined) break
    }
    if (best === undefined || best.skip) return
    hits.push({ index, message, reason: best.reason ?? askReason(index) })
  }
  file.additions.forEach((line, index) => {
    for (const check of LINE_CHECKS) {
      decide(index, check, check.find(line, infos[index]), check.message)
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
