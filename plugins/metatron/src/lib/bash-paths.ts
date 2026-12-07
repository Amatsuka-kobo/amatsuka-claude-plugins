// Bash のコマンドから、扱うファイルやフォルダに見えるパスを抜き出す。
//
// シェルを解釈するのではなく、字句で拾える範囲だけを拾う。
// - 引用符(' と ")を解いた語を、空白と演算子(; & | ( ) < >)で区切る。
// - `/` を含む語はパスとみなす。含まない語は、基準のディレクトリにその名前があればパスとみなす。
//   `--opt=value` の value も同じく判定する。
// - `cd <dir>` の移動先は、後に続く語の基準にする。移動先そのものもパスに含める。
// - `$` を含む語(変数・コマンド置換)と glob(`*` `?` `[`)を含む語は外す。
//   展開の結果はシェルを動かさないと分からないためである。
// - `~` と `~/` はホームディレクトリに置き換える。

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const OPERATORS = new Set([";", "&", "|", "(", ")", "<", ">"])

interface Word {
  text: string
  /** 演算子で区切られた単純なコマンドの先頭の語か。 */
  first: boolean
}

// 引用符を解きながら語に分ける。閉じていない引用符は行の終わりまでを 1 語にする。
function splitWords(command: string): Word[] {
  const words: Word[] = []
  let current = ""
  let has = false
  let first = true
  const push = (): void => {
    if (has) words.push({ text: current, first })
    if (has) first = false
    current = ""
    has = false
  }
  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    if (c === "'" || c === '"') {
      const end = command.indexOf(c, i + 1)
      const stop = end < 0 ? command.length : end
      current += command.slice(i + 1, stop)
      has = true
      i = stop
      continue
    }
    if (c === "\\" && i + 1 < command.length) {
      current += command[i + 1]
      has = true
      i++
      continue
    }
    if (/\s/.test(c)) {
      if (c === "\n") {
        push()
        first = true
      } else push()
      continue
    }
    if (OPERATORS.has(c)) {
      push()
      // リダイレクトの先は、コマンドの続きの語として扱う。
      if (c !== "<" && c !== ">") first = true
      continue
    }
    current += c
    has = true
  }
  push()
  return words
}

function expandHome(word: string): string {
  if (word === "~") return os.homedir()
  if (word.startsWith("~/")) return path.join(os.homedir(), word.slice(2))
  return word
}

function looksLikePath(word: string, base: string): string | null {
  if (word === "" || /[$*?[]/.test(word)) return null
  const expanded = expandHome(word)
  const absolute = path.resolve(base, expanded)
  if (expanded.includes("/") || fs.existsSync(absolute)) return absolute
  return null
}

/** command の中のパスに見える語の絶対パス。cwd を基準に解決する。 */
export function pathsInCommand(command: string, cwd: string): string[] {
  const words = splitWords(command)
  const found: string[] = []
  let base = cwd
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (word.first && word.text === "cd") {
      const next = words[i + 1]
      const target =
        next === undefined || next.first ? null : looksLikePath(next.text, base)
      if (target !== null) {
        found.push(target)
        base = target
        i++
      }
      continue
    }
    if (word.first) continue // コマンド名(ls・cat など)は判定しない。
    const text = word.text.startsWith("-")
      ? word.text.includes("=")
        ? word.text.slice(word.text.indexOf("=") + 1)
        : ""
      : word.text
    const target = looksLikePath(text, base)
    if (target !== null) found.push(target)
  }
  return [...new Set(found)]
}
