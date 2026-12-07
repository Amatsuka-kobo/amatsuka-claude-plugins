// Bash のコマンドから、扱うファイルやフォルダに見えるパスを抜き出す。
//
// シェルを解釈するのではなく、字句で拾える範囲だけを拾う。
// - 引用符を解いた語を、空白と演算子(; & | ( ) ` と改行)で区切る。
// - `/` を含む語はパスとみなす。含まない語は、基準のディレクトリにその名前があればパスとみなす。
//   `--opt=value` の value も同じく判定する。コマンド名(各コマンドの最初の語)は判定しない。
// - リダイレクト(< > >> &> >&)の先はパスとして判定する。
// - `cd [オプション] <dir>` の移動先は、そのコマンドの後に続く語の基準にし、移動先そのものも拾う。
//   サブシェル `( … )` の中の cd は、閉じた後の基準に残さない。
// - `$` を含む語と glob(`*` `?` `[`)を含む語は外す。`$( … )` とバッククォートの中のコマンドは見る。
//   展開の結果はシェルを動かさないと分からないためである。
// - `#` で始まる語から行末まで(コメント)と、heredoc の本文は見ない。
// - `~` と `~/` はホームディレクトリに置き換える。

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/** これより長い語はパスとして扱わない(PATH_MAX)。実体化の時間を抑える。 */
const MAX_WORD_BYTES = 4096
/** 拾うパスの上限。巨大な heredoc や生成したコマンドで hook を遅くしない。 */
// ponytail: 先頭から 500 個で打ち切る。足りなければ上限を上げる。
const MAX_PATHS = 500

/** コマンドの先頭に来ても、コマンド名ではなく次の語がコマンド名になる予約語。 */
const KEYWORDS = new Set([
  "then",
  "do",
  "else",
  "elif",
  "if",
  "while",
  "until",
  "!",
  "{",
  "time"
])

function expandHome(word: string): string {
  if (word === "~") return os.homedir()
  if (word.startsWith("~/")) return path.join(os.homedir(), word.slice(2))
  return word
}

function usable(word: string): boolean {
  return (
    word !== "" &&
    !/[$*?[]/.test(word) &&
    Buffer.byteLength(word) <= MAX_WORD_BYTES
  )
}

function looksLikePath(word: string, base: string): string | null {
  if (!usable(word)) return null
  const expanded = expandHome(word)
  const absolute = path.resolve(base, expanded)
  if (expanded.includes("/") || fs.existsSync(absolute)) return absolute
  return null
}

/** command の中のパスに見える語の絶対パス。cwd を基準に解決する。 */
export function pathsInCommand(command: string, cwd: string): string[] {
  const found = new Set<string>()
  const bases: string[] = []
  let base = cwd
  let expectCommand = true
  let cdPending = false
  let redirectNext = false
  let heredocNext = false
  const heredocs: { delimiter: string; strip: boolean }[] = []
  let heredocStrip = false

  let current = ""
  let has = false

  const add = (absolute: string | null): void => {
    if (absolute !== null && found.size < MAX_PATHS) found.add(absolute)
  }

  const finishWord = (): void => {
    if (!has) return
    const word = current
    current = ""
    has = false
    if (heredocNext) {
      heredocs.push({ delimiter: word, strip: heredocStrip })
      heredocNext = false
      return
    }
    if (redirectNext) {
      redirectNext = false
      add(looksLikePath(word, base))
      return
    }
    if (cdPending) {
      if (word.startsWith("-") && word !== "-") return // cd のオプション
      cdPending = false
      if (!usable(word)) return
      // 移動先はまだ無くてもよい(mkdir の直後の cd)。
      const target = path.resolve(base, expandHome(word))
      add(target)
      base = target
      return
    }
    if (expectCommand) {
      if (KEYWORDS.has(word)) return
      expectCommand = false
      if (word === "cd") cdPending = true
      return
    }
    const value = word.startsWith("-")
      ? word.includes("=")
        ? word.slice(word.indexOf("=") + 1)
        : ""
      : word
    add(looksLikePath(value, base))
  }

  const endCommand = (): void => {
    finishWord()
    expectCommand = true
    cdPending = false
    redirectNext = false
  }

  // heredoc の本文を読み飛ばし、終わりの区切り語の行の次の位置を返す。
  const skipHeredocs = (from: number): number => {
    let i = from
    while (heredocs.length > 0) {
      const { delimiter, strip } = heredocs[0]
      const end = command.indexOf("\n", i)
      const line = command.slice(i, end < 0 ? command.length : end)
      i = end < 0 ? command.length : end + 1
      if ((strip ? line.replace(/^\t+/, "") : line) === delimiter)
        heredocs.shift()
      if (end < 0) break
    }
    return i
  }

  for (let i = 0; i < command.length; i++) {
    if (found.size >= MAX_PATHS) break
    const c = command[i]
    const next = command[i + 1]
    if (c === "'") {
      const end = command.indexOf("'", i + 1)
      const stop = end < 0 ? command.length : end
      current += command.slice(i + 1, stop)
      has = true
      i = stop
      continue
    }
    if (c === '"') {
      let j = i + 1
      while (j < command.length && command[j] !== '"') {
        if (command[j] === "\\" && j + 1 < command.length) {
          current += command[j + 1]
          j += 2
          continue
        }
        current += command[j]
        j++
      }
      has = true
      i = j
      continue
    }
    if (c === "\\") {
      if (next === "\n") {
        i++ // 行継続
        continue
      }
      if (next !== undefined) {
        current += next
        has = true
        i++
      }
      continue
    }
    if (c === "#" && !has) {
      const end = command.indexOf("\n", i)
      if (end < 0) break
      i = end - 1 // 改行は次の周回で区切りとして扱う
      continue
    }
    if (c === "\n") {
      endCommand()
      if (heredocs.length > 0) i = skipHeredocs(i + 1) - 1
      continue
    }
    if (c === " " || c === "\t" || c === "\r") {
      finishWord()
      continue
    }
    if (c === "<" || c === ">") {
      finishWord()
      if (c === "<" && next === "<") {
        heredocNext = true
        heredocStrip = command[i + 2] === "-"
        i += heredocStrip ? 2 : 1
        continue
      }
      // >> と >& と <& はまとめて 1 つのリダイレクトにする。>&1 のような番号は先として扱わない。
      if (next === ">" || next === "&") i++
      if (command[i] === "&" && /\d/.test(command[i + 1] ?? "")) {
        i++
        continue
      }
      redirectNext = true
      continue
    }
    if (c === "&" && next === ">") {
      finishWord()
      i += command[i + 2] === ">" ? 2 : 1
      redirectNext = true
      continue
    }
    if (c === "(") {
      endCommand()
      bases.push(base)
      continue
    }
    if (c === ")") {
      endCommand()
      base = bases.pop() ?? base
      continue
    }
    if (c === ";" || c === "&" || c === "|" || c === "`") {
      endCommand()
      continue
    }
    current += c
    has = true
  }
  finishWord()
  return [...found]
}
