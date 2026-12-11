/**
 * code/destructive-ops — 破壊操作の検出(sealed, 既定 stop)。設計書 §6.4.2。
 * 旧 code/dangerous-patterns のうち、実行すると取り消せない操作だけを持つ。
 * `.md`・テストファイル・コメント行の一致は ask に下げる(patternScan.ts)。
 * スクリプト(.sql・シェル・Makefile・Dockerfile・.github の YAML)以外のファイルでは、
 * 文字列・正規表現リテラルの中の一致は出さない。SQL・コマンドを実行する呼び出しの
 * 引数のリテラルは、実行されるので ask に下げて出す。
 */

import type { Finding, Rule } from "../../core/types.js"
import { getSeverity } from "../util.js"
import type { DetailedDiffFile } from "./diffParse.js"
import { type Hit, scanDiffAdditions, trimToken } from "./patternScan.js"

const RULE_ID = "code/destructive-ops"

/** DELETE FROM の文末(`;`)を探す行数の上限 */
const DELETE_LOOKAHEAD_LINES = 10

/** rm -rf の対象として危険な語。`${X:?}` の形の変数展開は、空なら止まるので外す */
function isDangerousRmTarget(raw: string): boolean {
  const t = trimToken(raw)
  return (
    /^["']?\/\*?$/.test(t) ||
    /^["']?~(\/\*?)?$/.test(t) ||
    /^["']?\$(HOME|\{HOME\})["']?(\/\*?)?$/.test(t) ||
    (/^\$\{?[A-Za-z_]\w*/.test(t) && !/^\$\{[A-Za-z_]\w*:\?/.test(t)) ||
    /^"\$\{?[A-Za-z_]\w*\}?"\//.test(t)
  )
}

/** 危険な rm -rf の位置。無ければ -1 */
function findDangerousRm(line: string): number {
  for (const m of line.matchAll(/\brm\s+([^;&|\n]*)/g)) {
    let recursive = false
    let force = false
    const targets: string[] = []
    for (const token of m[1].trim().split(/\s+/)) {
      if (token === "--recursive") recursive = true
      else if (token === "--force") force = true
      else if (/^-[A-Za-z]+$/.test(token)) {
        if (/[rR]/.test(token)) recursive = true
        if (token.includes("f")) force = true
      } else if (token !== "" && !token.startsWith("--")) targets.push(token)
    }
    if (recursive && force && targets.some(isDangerousRmTarget)) return m.index
  }
  return -1
}

/**
 * git push の --force・-f・+<refspec>の位置。対象のブランチを問わない。無ければ -1。
 * --force-with-lease と --force-if-includes は、相手が進んでいれば失敗するので数えない
 */
function findForcePush(line: string): number {
  const m = line.match(/\bgit\s+push\b([^;&|\n]*)/)
  if (!m) return -1
  const forced = m[1]
    .trim()
    .split(/\s+/)
    .map(trimToken)
    .some(
      (a) =>
        a === "--force" || /^-[A-Za-z]*f[A-Za-z]*$/.test(a) || /^\+\S+/.test(a)
    )
  return forced ? (m.index ?? 0) : -1
}

const RESET_HARD_RE = /\bgit\s+reset\b[^;&|\n]*\s--hard(?=\s|$|[;&|"'`)])/
const CLEAN_FORCE_RE =
  /\bgit\s+clean\b[^;&|\n]*\s(-[A-Za-z]*f[A-Za-z]*|--force)(?=\s|$|[;&|"'`)])/

/** WHERE を持たない DELETE FROM。文末の `;` まで次の行も見る */
function deleteWithoutWhere(additions: string[], index: number): boolean {
  const line = additions[index]
  const m = line.match(/\bDELETE\s+FROM\b/i)
  if (!m) return false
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
  return !/\bWHERE\b/i.test(end >= 0 ? statement.slice(0, end) : statement)
}

/** `TRUNCATE TABLE x` か、`TRUNCATE x;` のように文末の `;` で終わる SQL の文 */
const TRUNCATE_RE =
  /\bTRUNCATE\s+TABLE\b|\bTRUNCATE\s+(?:ONLY\s+)?[\w."`[\]]+(?:\s*,\s*[\w."`[\]]+)*(?:\s+(?:RESTART\s+IDENTITY|CONTINUE\s+IDENTITY|CASCADE|RESTRICT))*\s*;/

const TRUNCATE_TABLE_RE = /\bTRUNCATE\s+TABLE\b/i

function regexIndex(re: RegExp): (line: string) => number {
  return (line) => line.search(re)
}

/** 一致した位置を返す(無ければ -1)。位置は文字列・正規表現リテラルの内外の判定に使う */
const LINE_CHECKS: { find: (line: string) => number; message: string }[] = [
  {
    find: findDangerousRm,
    message: "ルート・ホーム・変数展開のパスを対象にした rm -rf を検出しました"
  },
  {
    find: findForcePush,
    message: "git push の強制(--force・-f・+<refspec>)を検出しました"
  },
  {
    find: regexIndex(/\bDROP\s+(TABLE|DATABASE)\b/i),
    message: "DROP TABLE・DROP DATABASE を検出しました"
  },
  {
    find: (l) => {
      const t = l.search(TRUNCATE_TABLE_RE)
      return t >= 0 ? t : l.search(TRUNCATE_RE)
    },
    message: "TRUNCATE を検出しました"
  }
]

/** スクリプト。リテラルの中の語も実行され得るので、リテラルを区別しない */
function isScriptPath(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1)
  return (
    /\.(sql|sh|bash)$/i.test(name) ||
    /\.mk$/.test(name) ||
    name === "Makefile" ||
    name.startsWith("Dockerfile") ||
    (/(^|\/)\.github\//.test(path) && /\.ya?ml$/i.test(path))
  )
}

/** SQL・コマンドを実行する呼び出しの引数(`db.query(`・`execSync(`)か、`sql` のタグ付きテンプレートの直前 */
const EXEC_PREFIX_RE =
  /(?:\b(?:query|queryRaw|execute|executeRaw|exec|execSync|execFile|run|raw|prepare|unsafe|system|spawn|spawnSync|popen|Exec|Command)\w*\s*\((?:[^()]*,)?\s*|\bsql\s*)$/

type Literal = "exec" | "plain"

/**
 * 1 行の中で pos が文字列・正規表現リテラルの内側にあるかを見る。
 * 閉じていないリテラルは数えない。複数行にまたがるテンプレートは行ごとにしか見ない
 * (ponytail: 行をまたぐリテラルの 2 行目以降は、リテラルの外として stop のまま)。
 */
function literalAt(line: string, pos: number): Literal | undefined {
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
      if (pos > i && pos < j) {
        return EXEC_PREFIX_RE.test(line.slice(0, i)) ? "exec" : "plain"
      }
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
      if (pos > i && pos < j) return "plain"
      i = j + 1
    } else i++
  }
  return undefined
}

function scanFile(file: DetailedDiffFile): Hit[] {
  const script = isScriptPath(file.path)
  const hits: Hit[] = []
  /** スクリプト以外のリテラルの中の一致は、出さないか(plain)、ask に下げる(exec) */
  const push = (index: number, pos: number, message: string) => {
    const lit = script ? undefined : literalAt(file.additions[index], pos)
    if (lit === "plain") return
    hits.push({
      index,
      message,
      reason:
        lit === "exec" ? "SQL・コマンドを実行する呼び出しの引数" : undefined
    })
  }
  file.additions.forEach((line, index) => {
    for (const check of LINE_CHECKS) {
      const pos = check.find(line)
      if (pos >= 0) push(index, pos, check.message)
    }
    if (deleteWithoutWhere(file.additions, index)) {
      push(
        index,
        line.search(/\bDELETE\s+FROM\b/i),
        "WHERE 句のない DELETE FROM を検出しました"
      )
    }
  })
  const reset = file.additions.findIndex((l) => RESET_HARD_RE.test(l))
  const clean = file.additions.findIndex((l) => CLEAN_FORCE_RE.test(l))
  if (reset >= 0 && clean >= 0) {
    const index = Math.max(reset, clean)
    push(
      index,
      file.additions[index].search(
        index === reset ? RESET_HARD_RE : CLEAN_FORCE_RE
      ),
      "git reset --hard と git clean -f の組を検出しました(追跡していないファイルも消えます)"
    )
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
