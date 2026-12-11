/**
 * code/unsafe-exec — コードの実行と権限の付与の検出(sealed, 既定 ask)。設計書 §6.4.2。
 * 旧 code/dangerous-patterns のうち、破壊操作ではないものを持つ。
 * `.md`・テストファイル・コメント行の一致は info に下げる(patternScan.ts)。
 */

import type { Finding, Rule } from "../../core/types.js"
import { getSeverity } from "../util.js"
import type { DetailedDiffFile } from "./diffParse.js"
import { type Hit, scanDiffAdditions, scanLines } from "./patternScan.js"

const RULE_ID = "code/unsafe-exec"

/** `.exec(` などを child_process の呼び出しとみなす識別子。ファイルの import 名を足して使う */
const CHILD_PROCESS_NAMES = ["cp", "childProcess", "child_process"]

const IMPORT_RE =
  /(?:import\s+(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s+from|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\()\s*["'](?:node:)?child_process["']/

const CALL_RE =
  /(?<![\w$])(?:([A-Za-z_$][\w$]*)\s*\.\s*)?(exec|execSync|execFile|execFileSync|spawn|spawnSync)\s*\(/g

/** シェルを経由しない関数。引数が配列で、シェルを呼ぶ形でなければ、外部入力は引数として渡るだけになる */
const NO_SHELL_FUNCTIONS = new Set([
  "execFile",
  "execFileSync",
  "spawn",
  "spawnSync"
])
// 本物のシェル。第 1 引数にあれば、引数の中身によらず除外しない
const SHELL_PROGRAMS = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "ash",
  "ksh",
  "csh",
  "fish",
  "busybox",
  "cmd",
  "powershell",
  "pwsh"
])
const SHELL_NAME_ARG_RE = new RegExp(
  `["'\`](?:[^"'\`]*[\\/])?(?:${[...SHELL_PROGRAMS].join("|")})(?:\\.exe)?["'\`]`,
  "i"
)
// `-C`・`-c` でコードを実行し得ない、既知の非シェルのプログラム。これ以外では実行フラグを見る。
// docker・kubectl・npm などは exec・run でシェルを起動できるので入れない
const SAFE_PROGRAMS = new Set(["git", "make", "ls", "cat", "grep", "rg"])
// シェルとインタープリタが文字列を実行するフラグ(大文字小文字を区別しない)。PowerShell の短縮形を含む
// シェルとインタープリタが文字列を実行するフラグ(大文字小文字を区別しない)。PowerShell の短縮形を含む
const EXEC_FLAG_RE =
  /["'`](?:-c|\/c|-e|-ec|-enc|-encodedcommand|-co(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)["'`]/i
// `-C` をディレクトリの指定に使う既知のプログラム。これらでは小文字の `-c`・`-e` だけを実行フラグとみなす
const DIR_FLAG_PROGRAMS = new Set(["tar", "pnpm", "npm", "yarn", "cargo", "go"])
const EXEC_FLAG_LOWER_RE = /["'`](?:-c|-e)["'`]/

interface CallText {
  args: string[]
  /** 呼び出しが同じ行の中で括弧の対応まで閉じている */
  closed: boolean
  /** 開き括弧の次から、閉じ括弧の手前(閉じなければ行末)まで */
  text: string
}

/** line[open] の `(` から始まる呼び出しを、文字列を飛ばして括弧の対応で読み、トップレベルの引数に分ける */
function readCall(line: string, open: number): CallText {
  const args: string[] = []
  let depth = 0
  let start = open + 1
  let quote: string | null = null
  for (let i = open + 1; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === "\\") i++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch
    else if ("([{".includes(ch)) depth++
    else if (")]}".includes(ch)) {
      if (depth === 0) {
        if (ch === ")") {
          args.push(line.slice(start, i))
          return { args, closed: true, text: line.slice(open + 1, i) }
        }
      } else depth--
    } else if (ch === "," && depth === 0) {
      args.push(line.slice(start, i))
      start = i + 1
    }
  }
  args.push(line.slice(start))
  return { args, closed: false, text: line.slice(open + 1) }
}

function programName(arg: string): string {
  const lit = arg.trim().match(/^(["'`])(.*)\1$/)
  if (!lit) return ""
  const base = lit[2].slice(lit[2].lastIndexOf("/") + 1)
  // python3.11 → python
  return base
    .replace(/\.exe$/i, "")
    .toLowerCase()
    .replace(/[\d.]+$/, "")
}

/**
 * 外部入力が引数として渡るだけの呼び出しか。次をすべて満たすときだけ true にする。
 * 呼び出しが同じ行で閉じる・第 2 引数が配列リテラル・第 1 引数が連結でもシェルでもない・
 * 配列にシェルの実行フラグが無い・第 3 引数が無いか、`shell` の語と展開を含まないオブジェクトリテラル。
 * ponytail: 複数行の呼び出しは読まず、除外しない側に倒す。要るなら複数行を連結して読む
 */
function isArgvOnlyCall(call: CallText): boolean {
  const { args } = call
  if (!call.closed || args.length < 2 || args.length > 3) return false
  const [first, argv, opts] = args.map((a) => a.trim())
  const program = programName(first)
  if (EXTERNAL_INPUT_RE.test(first) || SHELL_PROGRAMS.has(program)) return false
  if (!argv.startsWith("[") || !argv.endsWith("]")) return false
  // 引数にシェルの名前があれば、プログラムによらずシェルを起動し得る(docker exec … sh -c など)
  // 安全なプログラム(git・grep など)の引数の "sh"・"cmd" は、パスや検索語のことが多いので見ない
  if (!SAFE_PROGRAMS.has(program) && SHELL_NAME_ARG_RE.test(argv)) return false
  if (!SAFE_PROGRAMS.has(program)) {
    const flags = DIR_FLAG_PROGRAMS.has(program)
      ? EXEC_FLAG_LOWER_RE
      : EXEC_FLAG_RE
    if (flags.test(argv)) return false
  }
  if (/\bshell\b/.test(call.text)) return false
  if (opts !== undefined) {
    if (!opts.startsWith("{") || !opts.endsWith("}") || opts.includes("...")) {
      return false
    }
  }
  return true
}

/** 外部入力を連結した可能性のある引数(テンプレートの埋め込みか、変数との + 連結) */
const EXTERNAL_INPUT_RE = /\$\{|\+\s*[A-Za-z_$]/

function childProcessCall(line: string, names: Set<string>): boolean {
  for (const m of line.matchAll(CALL_RE)) {
    const receiver = m[1]
    if (receiver === undefined) {
      // `foo().exec(` のように、受け手の分からないメソッド呼び出しは数えない
      if (line[(m.index ?? 0) - 1] === ".") continue
    } else if (!names.has(receiver)) {
      continue
    }
    const call = readCall(line, (m.index ?? 0) + m[0].length - 1)
    if (NO_SHELL_FUNCTIONS.has(m[2]) && isArgvOnlyCall(call)) continue
    if (EXTERNAL_INPUT_RE.test(call.text)) return true
  }
  return false
}

const LINE_CHECKS = [
  {
    // メソッド呼び出し(`model.eval()` など)は除く
    test: (l: string) => /(?<![.\w$])eval\s*\(/.test(l),
    message: "eval() の使用を検出しました(コードの注入の経路になります)"
  },
  {
    test: (l: string) => /\bnew\s+Function\s*\(/.test(l),
    message: "new Function() の使用を検出しました(コードの注入の経路になります)"
  },
  {
    test: (l: string) =>
      /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(sh|bash|zsh)\b/.test(l),
    message: "ダウンロードした内容をシェルへ直接渡すパターンを検出しました"
  },
  {
    test: (l: string) => /\bchmod\s+(-R\s+)?777\b/.test(l),
    message: "chmod 777 を検出しました(過剰な権限の付与)"
  }
]

function scanFile(file: DetailedDiffFile): Hit[] {
  const names = new Set(CHILD_PROCESS_NAMES)
  for (const line of file.additions) {
    const m = line.match(IMPORT_RE)
    const name = m?.[1] ?? m?.[2]
    if (name) names.add(name)
  }
  const hits = scanLines(file, LINE_CHECKS)
  file.additions.forEach((line, index) => {
    if (childProcessCall(line, names)) {
      hits.push({
        index,
        message:
          "外部入力を連結した可能性のある child_process の呼び出しを検出しました"
      })
    }
  })
  return hits
}

export const unsafeExecRule: Rule = {
  id: RULE_ID,
  appliesTo: ["code"],
  sealed: true,
  defaultSeverity: "ask",
  check(artifact, ctx): Finding[] {
    const severity = getSeverity(ctx.config.rules[RULE_ID], "ask")
    return scanDiffAdditions(artifact, RULE_ID, severity, scanFile)
  }
}
