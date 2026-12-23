#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  findActiveRun,
  type RunState,
  readSubState,
  STOPPED_ADJUST_GUIDE,
  type SubEntry,
  stoppedAdjustRuns
} from "../codiel-state.js"
import { withoutInertBodies } from "./heredoc.js"
import {
  emit,
  findMainRoot,
  ghPostPhaseProblem,
  gitMainToplevel,
  gitToplevel,
  NOTIFY_HUMAN,
  pass,
  pushPhaseProblem,
  readStdin,
  resolvePhysicalPath,
  subForPath
} from "./lib.js"

interface GitInvocation {
  tokens: string[]
  gitIdx: number
  subIdx: number
  subcommand: string
}

// git の「サブコマンド」を正規表現ではなくトークン解析で特定する。
// `\bgit\b...\bpush\b` のような正規表現は `git stash push` や `git config push.default`
// のような「push という語を含むが push サブコマンドではない」コマンドを誤検知してしまうため、
// コマンド文字列をシェル演算子で分割 → トークン化 → オプションを読み飛ばして
// 最初の非オプショントークン(=サブコマンド)を特定する方式に置き換える。
// `&&` は単独の `&`(バックグラウンド実行・複数コマンド区切り)を含むため、
// 先に `&&` を、続けて単独 `&` を試すことで `cmd1 & cmd2` のような区切りも分割できるようにする。
// リダイレクトの `&` と `|`(`2>&1`・`>|`)でも分割する。リダイレクトは字句解析(parseCommands)が
// 読み分け、この粗い分割は、字句解析が読まないクォートと本文の中を拾うために残す(#327)。
const SEGMENT_SPLIT_RE = /;|&&|&|\|\||\||\n/

// 語がリダイレクトなら、行き先を含めた語の数を返す(行き先が続けば 1、次の語なら 2)。違えば 0。
// 文章や値に書いた `<options>` と `<!--` は、リダイレクトと読まない。クォートの有無は語に残らないので、
// `'<'` だけの引数は演算子と読む(既知の限界)
const REDIRECT_RE = /^(?!<(?:!--|[^<>]+>$))(\d*|&)[<>]/
const REDIRECT_OPERATOR_RE = /^(\d*|&)[<>]+[&|]?$/
function redirectWidth(tok: string): number {
  if (!REDIRECT_RE.test(tok)) return 0
  return REDIRECT_OPERATOR_RE.test(tok) ? 2 : 1
}

// from から続くリダイレクトを読み飛ばした位置
function skipRedirects(tokens: string[], from: number): number {
  let idx = from
  while (idx < tokens.length && redirectWidth(tokens[idx]) > 0)
    idx += redirectWidth(tokens[idx])
  return idx
}

// リダイレクトの演算子と行き先を除いた語
function withoutRedirects(tokens: string[]): string[] {
  const out: string[] = []
  let idx = skipRedirects(tokens, 0)
  while (idx < tokens.length) {
    out.push(tokens[idx])
    idx = skipRedirects(tokens, idx + 1)
  }
  return out
}

// 行末の `\` と改行(行の継続)を取り除き、1 行へ戻す。SEGMENT_SPLIT_RE は改行でも
// 分割するので、戻さないと `git push \⏎ --force origin main` の起動と引数が別の
// セグメントに分かれて検査を抜ける。bash と同じく空白は足さない。`\\` の直後の改行は
// 継続ではないので、改行の直前の `\` が奇数個のときだけ取り除く。
function joinContinuedLines(cmd: string): string {
  return cmd.replace(/(?<!\\)((?:\\\\)*)\\\n/g, "$1")
}
// git のサブコマンドより前で値を取るオプション。次のトークンが値として続く
// (`--git-dir=x` のように = で連結されている場合はそのトークン自身で完結する)。
// git 2.43 の `git --help` と、各オプションを空白で区切って渡して動くかで確かめた。--exec-path は = で
// つないだときだけ値を取る。--super-prefix は 2.40 で無くなったが、古い git のために残す
const VALUE_TAKING_OPTS = [
  "-C",
  "--git-dir",
  "--work-tree",
  "-c",
  "--namespace",
  "--config-env",
  "--attr-source",
  "--super-prefix"
]

// トークンが git 起動を指すかどうかを判定する。`(git ...)` のようなサブシェルの
// 先頭に付く `(` を剥がした上で、`git` 完全一致、または `/usr/bin/git` のような
// 絶対パス経由の起動(`/git` で終わる)を許容する。
// hub は git を包むコマンドで、`hub push` は git push と同じに動く(#435)。
function isGitToken(tok: string): boolean {
  const stripped = tok.replace(/^\(+/, "")
  return ["git", "hub"].includes(path.basename(stripped))
}

// cmd を gh と同じ字句解析でコマンドの語の列に分ける(parseCommands。閉じていないクォートか
// コマンド置換が残れば splitLoosely)。クォートを外した語で読むので `git "push"` も push と
// 読み、`bash -c "…"` の中の git も起動と見なす。heredoc の本文は読み飛ばす。
function gitCommandsByTokens(cmd: string): string[][] {
  return parseCommands(cmd) ?? splitLoosely(cmd)
}

// cmd の行の継続を 1 行へ戻し、`;` `&&` `&` `||` `|` 改行で区切って空白で分ける(字句解析の前の
// 読み方)。語の前後のクォート・括弧は外す。heredoc と here-string でシェルへ渡した本文の
// git も起動と読むので、force と保護ブランチの判定ではこの読み方も併せて当てる(誤検知の側に倒す)。
function gitCommandsByLines(cmd: string): string[][] {
  return joinContinuedLines(cmd)
    .split(SEGMENT_SPLIT_RE)
    .map((segment) =>
      segment
        .split(/\s+/)
        // here-string の `<<<"git push"` のように、`<<<` に続けて書いた語も読む
        .map((tok) =>
          tok.replace(/^<<<(?=.)/, "").replace(/^[("'`$]+|["'`)]+$/g, "")
        )
        .filter(Boolean)
    )
}

// 語の列ごとに `git`(env 等の前置後や絶対パス・サブシェルの `(` 付きでも可)の語を探し、
// その直後のオプションとリダイレクトを読み飛ばして最初の語をサブコマンドとして返す。
// 1 つのコマンドに複数の git の語が残る場合に備え、全ての git の語を走査する。
function findGitInvocations(commands: string[][]): GitInvocation[] {
  const invocations: GitInvocation[] = []
  for (const tokens of commands) {
    let gitIdx = tokens.findIndex((tok) => isGitToken(tok))
    while (gitIdx !== -1) {
      let idx = skipRedirects(tokens, gitIdx + 1)
      while (idx < tokens.length) {
        const tok = tokens[idx]
        if (!tok.startsWith("-")) break
        const isValueOpt =
          VALUE_TAKING_OPTS.includes(tok) ||
          VALUE_TAKING_OPTS.some((o) => tok.startsWith(`${o}=`))
        idx = skipRedirects(tokens, idx + 1)
        if (isValueOpt && !tok.includes("="))
          idx = skipRedirects(tokens, idx + 1)
      }
      const subcommand = tokens[idx]
      if (subcommand !== undefined) {
        invocations.push({ tokens, gitIdx, subIdx: idx, subcommand })
      }
      const rest = tokens.slice(gitIdx + 1).findIndex((tok) => isGitToken(tok))
      gitIdx = rest === -1 ? -1 : gitIdx + 1 + rest
    }
  }
  return invocations
}

// push サブコマンド自身に続く引数(remote・refspec・オプション)のトークン列。
function pushArgs(inv: GitInvocation): string[] {
  return inv.tokens.slice(inv.subIdx + 1)
}

// force push とみなすオプショントークン。`--force-with-lease`/`--force-if-includes` は
// 単純な `--force` より安全とされることがあるが、いずれも履歴書き換え push であり
// 保護対象ブランチに対して実行されればリモートの履歴を破壊し得るため deny 対象とする。
const FORCE_TOKENS = [
  "--force",
  "-f",
  "--force-with-lease",
  "--force-if-includes"
]

// 短いオプションの結合に f を含むもの(`-vf`)と、+ で始まる refspec(`+feature`)も force に数える。
function isForceToken(tok: string): boolean {
  return (
    FORCE_TOKENS.includes(tok) ||
    tok.startsWith("--force-with-lease=") ||
    /^-[A-Za-z]*f[A-Za-z]*$/.test(tok) ||
    tok.startsWith("+")
  )
}

// force push(--force / -f / --force-with-lease[=...] / --force-if-includes)を
// トークン単位で検出する。
function hasForcePush(invocations: GitInvocation[]): boolean {
  return invocations.some(
    (inv) => inv.subcommand === "push" && pushArgs(inv).some(isForceToken)
  )
}

// refspec の別記法(`+branch` の force 記法、`src:dest`、`refs/heads/...` 完全形)に
// 対応した保護ブランチ(main/master)宛先判定。
// トークン先頭の `+` を剥がし、`:` を含む場合は最後の `:` より後(push 先)、
// 含まない場合はトークン全体を dest とし、main/master または
// refs/heads/main・refs/heads/master に完全一致するかを見る。
function isProtectedBranchDest(token: string): boolean {
  const stripped = token.startsWith("+") ? token.slice(1) : token
  const lastColon = stripped.lastIndexOf(":")
  const dest = lastColon === -1 ? stripped : stripped.slice(lastColon + 1)
  return (
    dest === "main" ||
    dest === "master" ||
    dest === "refs/heads/main" ||
    dest === "refs/heads/master"
  )
}

// 保護ブランチ(main/master)宛の push かどうかをトークン単位で判定する。
// remote 名(origin 固定)には依存せず、オプション(- 始まり)を除く各トークンが
// isProtectedBranchDest を満たすかを見る。これにより "main-refactor-branch" のような
// 誤 deny や、"upstream main" のような origin 以外の remote への push の見逃しを防ぐ。
function pushesToProtectedBranch(invocations: GitInvocation[]): boolean {
  return invocations.some(
    (inv) =>
      inv.subcommand === "push" &&
      pushArgs(inv).some((t) => !t.startsWith("-") && isProtectedBranchDest(t))
  )
}

// ---------------------------------------------------------------------------
// 投稿する本文のマーカー(設計書 §6.8「投稿する本文のマーカー」)
//
// run が active な間、GitHub へ本文を投稿する gh のコマンドには
// `<!-- codiel:generated -->` を求める。
// ---------------------------------------------------------------------------

const GENERATED_MARKER = "<!-- codiel:generated -->"

// マーカーの検査対象になる gh のコマンド(「object action」の形。gh api は "api" で、
// 別の規則(readGhApiPost)で読む)と、それぞれの値を取る短いフラグの文字。
// 短いフラグの結合(`-df`)を分けるときに、値を取るフラグの後ろの文字を結合と
// 読み違えないために使う(gh 2.101.0 の各コマンドの --help で確認。-R は継承のフラグ)。
// 同じ文字でもコマンドによって意味が違う(pr create の -f は --fill、gh api の -f は
// --raw-field)ので、コマンドごとに持つ。
const GH_POST_COMMANDS: Record<string, string> = {
  "issue create": "abFlmpTtR",
  "issue comment": "bFR",
  "issue edit": "bFmtR",
  "pr create": "aBbFHlmprTtR",
  "pr comment": "bFR",
  "pr edit": "BbFmtR",
  "pr review": "bFR",
  api: "FHXfpqt"
}

// --fill 系(短縮形の -f を含む)・--template/-T は本文のフラグ(--body/-b/--body-file/-F)を
// 持たずに本文を作ってしまうため、投稿する中身を検査できない。run が active な間は
// これらを deny し、マーカー付きの本文を --body-file で渡して作り直すよう
// 案内する(決定 64)。--fill 系は pr create だけが持ち、--template/-T は
// issue create にもある。
const FILL_FLAGS = ["--fill", "-f", "--fill-first", "--fill-verbose"]
const TEMPLATE_FLAGS = ["--template", "-T"]
const AUTO_BODY_FLAGS: Record<string, string[]> = {
  "pr create": [...FILL_FLAGS, ...TEMPLATE_FLAGS],
  "issue create": TEMPLATE_FLAGS
}
// gh pr create と gh issue create の --web / -w は Web の作成画面を開き、そこでの
// 投稿は検査できないので、本文のフラグの有無によらず deny する(決定 66)。
// gh issue create --web は、タイトルだけなら TTY の無い環境で gh が拒むが、タイトルと
// 本文を渡すと作成画面へ進む。
const WEB_FLAGS = ["--web", "-w"]

// tokens が names のいずれかのフラグを持つか(値の有無は問わない)。
// `--flag=value` の形に加え、`-Tfile.md` のように短いフラグへ値を連結した形も
// 持つとみなす(flagAt の短いフラグの扱いと揃える)。
function hasFlag(tokens: string[], names: string[]): boolean {
  return tokens.some((tok) =>
    names.some(
      (n) =>
        tok === n ||
        tok.startsWith(`${n}=`) ||
        (/^-[^-]$/.test(n) && tok.startsWith(n) && tok.length > 2)
    )
  )
}

// gh の object(pr・issue)と action の間に置ける、値を取るオプション。
// `gh pr -R o/r comment 1` の o/r を action と取り違えないために読み飛ばす。
const GH_VALUE_OPTS = ["-R", "--repo"]

// tokens の from から、オプションとリダイレクトを読み飛ばした最初の語の位置を返す。
// gh は、`=` の無い長いオプションと 1 文字の短いオプションの次の語を、どのオプションでも値として読む
// (`gh pr -t view create` は pr create。結合した `-dt` と `-Ro/r` の次の語は値としない)。
// `--help` の次の語は値でないが、gh はヘルプを出すだけなので分けない
function ghWordIndex(tokens: string[], from: number): number {
  let idx = skipRedirects(tokens, from)
  while (idx < tokens.length && tokens[idx].startsWith("-")) {
    const takesValue = /^(-[^-=]|--[^=]+)$/.test(tokens[idx])
    idx = skipRedirects(tokens, idx + 1)
    if (takesValue) idx = skipRedirects(tokens, idx + 1)
  }
  return idx
}

interface GhInvocation {
  tokens: string[]
  command: string
}

// heredoc の開始。`<<` か `<<-` の後に空白を置いてよく、終端の語は次のどれかである。
// - クォートした語(`'EOF'`・`"EOF"`・`'END-OF-MSG'`)。中は英数字以外の文字も受ける。
// - `\` を前に付けた語(`\EOF`)と、クォートしない語(`EOF`)。英字か _ で始まり、英数字と
//   _ だけから成るものを受ける。
// どれも直後が語の区切りのものだけを受ける(`<<EOF-X`・`<<'A'B` は開始と見なさない)。
// クォートした語と `\` を付けた語の heredoc は、bash が本文を展開しない。
const HEREDOC_RE =
  /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n\\$`]+)"|(\\?)([A-Za-z_]\w*))(?=[\s;&|)<>]|$)/

// `-c` の直後の語を、中身もコマンドの列として読むシェル。
const SHELLS = [
  "bash",
  "sh",
  "zsh",
  "dash",
  "ksh",
  "su",
  "runuser",
  "fish",
  "pwsh"
]

// 語がシェルか。`bash<<'EOF'`・`bash<<<'…'` は、字句解析が `<` の手前で語を分ける
function isShellWord(w: string): boolean {
  return SHELLS.includes(path.basename(w))
}

// シェルのコマンド文字列を取るオプション。`c` を含む短いオプションの束(`-c`・`-lc`・`-ce`・`-xc`・`-cx`)と
// pwsh の `-Command`
function isShellCommandOption(w: string): boolean {
  return /^-[A-Za-z]*c[A-Za-z]*$/.test(w) || /^-command$/i.test(w)
}

// シェルのコマンド文字列を字句解析し、単純なコマンドごとに、クォートを外した語の列を返す。
// gh の起動を分けるのは、コマンドの区切り(; & | 改行とサブシェルの括弧)とコマンド置換
// ($( … ) とバッククォート)の境界だけである。クォートの中は 1 つの語にまとめ、そこに
// 書かれた gh で外側の起動を分けない。コマンド置換の中のコマンドは別のコマンドとしても
// 返し、置換を含む語には置換の原文を残す(`--body "$(gh …)"` の値を失わないため)。
// 次の語は、中身もコマンドの列として読む。
// - シェル(SHELLS。絶対パスを含む)の語より後ろにある、`c` を含む短いオプション(`-c`・`-lc`・
//   `-ce`・`-xc`)の後ろで、最初の `-` で始まらない語(`-c -e "…"` の `-e` は読み飛ばす)。`env X=1 bash -lc "gh …"` を読み、`grep -c "gh pr create"` のような
//   シェルでないコマンドの -c の値は読まない。
// - `eval` の直後の語。
// 行末の `\` による継続は語をつなぐ。
// 閉じていないクォートかコマンド置換を残して文字列の終わりに達したときは、undefined を
// 返す。bash はそのコマンドを実行しないが、この字句解析が heredoc の開始を見落とし、本文の
// `don't` の `'` から後ろを 1 語に読んだときにも起きる。呼び出し元は splitLoosely で
// 厳しい側に読み直す。
//
// heredoc の本文は、終端の行(<<- のときは先頭のタブを除いた行)が見つかったときだけ
// 読み飛ばす。コミットメッセージの heredoc に書いた gh の使用例を起動と見なさないためである。
// - 終端の語をクォートしない heredoc(<<EOF)では、bash が本文のコマンド置換を実行する
//   ので、本文の $( … ) とバッククォートの中だけをコマンドとして読む。
// - クォートとコメントの中の `<<`、直前が数字・`)`・`<` の `<<`(`<<<` の here-string、
//   `1<<2`・`(1)<<y` の算術のシフト)、算術の展開 `$(( … ))` の中の `<<` は開始と見なさず、
//   後の行も読み飛ばさない(判定に迷う形は検査する側に倒す)。識別子の直後の `<<`
//   (`cat<<EOF`)は開始と見なす。
// 既知の限界は次のとおり。
// - `bash <<EOF` の本文で起動した gh の投稿は見逃す。
// - `$` の無い算術のコマンド `(( x << y ))` の `<<` は開始と読み違え、`y` だけの行が
//   あればそこまでを読み飛ばす。
// - HEREDOC_RE が受けない書き方(`<<END-OF-MSG`・`<<E"O"F`・`0<<EOF`)と、終端の語を
//   `)` と同じ行に書く `$(cat <<'EOF' … EOF)` は、本文の行をコマンドとして読む(誤検知の
//   側)。本文に対になっていないクォートがあれば、splitLoosely で読み直す。
// - シェルの語がコマンド名かどうかは見ないので、`echo bash -c "gh pr create"` の値も
//   コマンドとして読む(誤検知の側)。
// - `case` の `)` を含むコマンド置換は早く閉じる。
function parseCommands(text: string): string[][] | undefined {
  const commands: string[][] = []
  // shell は、heredoc を受けるコマンドがシェルかどうか。コマンドを区切る flush で決める
  const pending: {
    word: string
    dash: boolean
    quoted: boolean
    shell?: boolean
  }[] = []
  let i = 0
  let inArith = false
  let unclosed = false

  // text[i] の $( かバッククォートから置換の中をコマンドとして読み、置換の原文を返す。
  // `$((` は算術の展開として読み、中の `<<` を heredoc の開始と見なさない。
  const readSubst = (): string => {
    const start = i
    const backquote = text[i] === "`"
    const outer = inArith
    inArith = text.startsWith("$((", i)
    i += backquote ? 1 : 2
    parseList(backquote ? "`" : ")")
    inArith = outer
    return text.slice(start, i)
  }

  // text[i] の " から閉じの " までを読み、中身を返す。
  const readDouble = (): string => {
    let out = ""
    i++
    while (i < text.length && text[i] !== '"') {
      const c = text[i]
      if (c === "\\") {
        const next = text[i + 1] ?? ""
        if (next !== "\n") out += '$`"\\'.includes(next) ? next : c + next
        i += 2
      } else if (c === "`" || text.startsWith("$(", i)) out += readSubst()
      else {
        out += c
        i++
      }
    }
    if (i >= text.length) unclosed = true
    i++
    return out
  }

  // 語を 1 つ読み、クォートを外した文字列を返す。close は読んでいる置換の閉じの文字。
  const readWord = (close?: string): string => {
    let out = ""
    while (i < text.length) {
      const c = text[i]
      // 語の途中のリダイレクト(`main&>log`・`main>log`)の手前で語を終える。fd の番号と演算子は続けて読む
      if (
        (c === "<" || c === ">" || (c === "&" && text[i + 1] === ">")) &&
        !/^(\d*|&)[<>]*[&|]?$/.test(out)
      )
        break
      // `2>&1`・`>&2`・`&>f` の & と `>|f` の | はリダイレクトの一部で、コマンドの区切りでない(#488・#327)。
      // 直前の `<`・`>` は元の文字列で見る。クォートの中の `>` の直後はクォートなので当たらず(`">"&`)、
      // `\` で逃がした `>` の後ろは区切りのまま読む
      const escaped = text[i - 2] === "\\"
      const after = escaped ? "" : (text[i - 1] ?? "")
      if (
        (c === "&" && (/[<>]/.test(after) || text[i + 1] === ">")) ||
        (c === "|" && after === ">")
      ) {
        out += c
        i++
        continue
      }
      if (" \t\n;&|()".includes(c) || (c === "`" && close === "`")) break
      if (c === "\\") {
        if (text[i + 1] !== "\n") out += text[i + 1] ?? ""
        i += 2
      } else if (c === "'" || text.startsWith("$'", i)) {
        const from = c === "'" ? i + 1 : i + 2
        let end = from
        while (end < text.length && text[end] !== "'")
          end += c === "$" && text[end] === "\\" ? 2 : 1
        if (end >= text.length) unclosed = true
        out += text.slice(from, end)
        i = end + 1
      } else if (c === '"') out += readDouble()
      else if (c === "`" || text.startsWith("$(", i)) out += readSubst()
      else {
        const m =
          c === "<" && !inArith && !/[\d)<]/.test(text[i - 1] ?? "")
            ? text.slice(i).match(HEREDOC_RE)
            : null
        if (m)
          pending.push({
            word: m[2] ?? m[3] ?? m[5],
            dash: m[1] === "-",
            quoted: m[5] === undefined || m[4] === "\\"
          })
        const s = m ? m[0] : c
        out += s
        i += s.length
      }
    }
    return out
  }

  // 改行の直後で、待っている heredoc の本文を順に読み飛ばす。終端の行が無ければ、
  // その heredoc から後は本文と見なさず、通常のコマンドとして読む。
  const skipHeredocBodies = (): void => {
    for (const { word, dash, quoted, shell } of pending.splice(0)) {
      const lines = text.slice(i).split("\n")
      const k = lines.findIndex(
        (l) => (dash ? l.replace(/^\t+/, "") : l) === word
      )
      if (k === -1) return
      let bodyEnd = i
      for (const l of lines.slice(0, k)) bodyEnd += l.length + 1
      // 受け手がシェルの heredoc の本文は、シェルが実行するのでコマンドとして読む
      if (shell) {
        const inner = parseCommands(text.slice(i, bodyEnd))
        if (inner === undefined) unclosed = true
        else commands.push(...inner)
        i = bodyEnd
      }
      while (!quoted && i < bodyEnd) {
        if (text[i] === "\\") i += 2
        else if (text[i] === "`" || text.startsWith("$(", i)) readSubst()
        else i++
      }
      i = Math.max(i, bodyEnd + lines[k].length + 1)
    }
  }

  // close(置換の閉じの文字)か文字列の終わりまで、コマンドを読む。
  const parseList = (close?: string): void => {
    let words: string[] = []
    let depth = 0
    let closed = false
    // sep は直後の区切り。`|` で続くパイプラインのどれかがシェルなら、heredoc の受け手はシェルである
    // (`cat <<EOF | bash`)。パイプラインが終わった時点で、決まっていない heredoc は受け手がシェルでない
    const flush = (sep?: string) => {
      if (words.length > 0) commands.push(words)
      if (words.some(isShellWord))
        for (const entry of pending) entry.shell = true
      if (sep !== "|") for (const entry of pending) entry.shell ??= false
      words = []
    }
    while (i < text.length) {
      const c = text[i]
      if (c === close && (close === "`" || depth === 0)) {
        closed = true
        i++
        break
      }
      if (c === "\\" && text[i + 1] === "\n") i += 2
      else if (c === " " || c === "\t") i++
      else if (c === "&" && text[i + 1] === ">") words.push(readWord(close))
      else if (";&|()\n".includes(c)) {
        flush(c)
        if (c === "(") depth++
        if (c === ")") depth--
        i++
        if (c === "\n") skipHeredocBodies()
      } else if (c === "#") {
        const eol = text.indexOf("\n", i)
        i = eol === -1 ? text.length : eol
      } else words.push(readWord(close))
    }
    flush()
    if (close !== undefined && !closed) unclosed = true
  }

  parseList()
  if (unclosed) return undefined
  for (const words of [...commands]) {
    const shellAt = words.findIndex(isShellWord)
    const envAt = words.findIndex((w) => path.basename(w) === "env")
    // シェルの語より後ろの、コマンド文字列を取るオプションの値。値は、その後ろで最初の `-` で始まらない語
    // (`bash -c -e "…"` の `-e` は読み飛ばす)
    const shellValues = new Set<number>()
    for (let j = shellAt + 1; shellAt !== -1 && j < words.length; j++) {
      if (!isShellCommandOption(words[j])) continue
      // `-o`・`-O` と、束の中の `o`・`O` は、後ろの語を値に取る(`bash -ceuo pipefail '…'`)
      // pwsh の `-command` は束ではないので数えない
      const posix = !/^(pwsh|powershell)/i.test(path.basename(words[shellAt]))
      const optionValues = (w: string) =>
        posix ? (w.match(/[oO]/g) ?? []).length : 0
      let skip = /^-[a-zO]+$/.test(words[j]) ? optionValues(words[j]) : 0
      let v = j + 1
      while (v < words.length) {
        if (words[v].startsWith("-")) {
          if (/^-[a-zO]+$/.test(words[v])) skip += optionValues(words[v])
        } else if (skip > 0) skip--
        else break
        v++
      }
      if (v < words.length) shellValues.add(v)
      // pwsh は -Command の後ろの語をすべてつないで1つのスクリプトとして実行する
      if (!posix && v < words.length - 1) {
        const inner = parseCommands(words.slice(v).join(" "))
        if (inner === undefined) return undefined
        commands.push(...inner)
      }
    }
    for (let k = 1; k < words.length; k++) {
      const prev = words[k - 1]
      // env -S・--split-string の値は、env が語に分けてコマンドとして実行する
      if (envAt !== -1 && envAt < k) {
        const split = ["-S", "--split-string"].includes(prev)
          ? words[k]
          : /^(--split-string=|-S)(.+)$/.exec(words[k])?.[2]
        if (split !== undefined) {
          const inner = parseCommands(split)
          if (inner === undefined) return undefined
          commands.push(...inner)
          continue
        }
      }
      if (prev !== "eval" && !shellValues.has(k)) continue
      const inner = parseCommands(words[k])
      if (inner === undefined) return undefined
      commands.push(...inner)
    }
    // here-string でシェルへ渡す文字列(`bash <<< "…"`・`bash <<<"…"`)
    for (let k = 0; shellAt !== -1 && k < words.length; k++) {
      const at = words[k].indexOf("<<<")
      if (k < shellAt || at === -1) continue
      const value =
        words[k].length > at + 3 ? words[k].slice(at + 3) : words[k + 1]
      if (value === undefined) continue
      const inner = parseCommands(value)
      if (inner === undefined) return undefined
      commands.push(...inner)
    }
    for (const value of gitRunnerValues(words)) {
      const inner = parseCommands(value)
      if (inner === undefined) return undefined
      commands.push(...inner)
    }
  }
  return commands
}

// git が値をコマンドとして実行するサブコマンドの、その値。`git submodule foreach [オプション] <値>` の値と、
// `git rebase` の `-x <値>`・`-x<値>`・`--exec <値>`・`--exec=<値>` の値である。
function gitRunnerValues(words: string[]): string[] {
  const values: string[] = []
  for (const inv of findGitInvocations([words])) {
    const rest = words.slice(inv.subIdx + 1)
    if (inv.subcommand === "submodule") {
      const at = rest.indexOf("foreach")
      const value =
        at === -1
          ? undefined
          : rest.slice(at + 1).find((w) => !w.startsWith("-"))
      if (value !== undefined) values.push(value)
    } else if (inv.subcommand === "rebase") {
      for (const [k, w] of rest.entries()) {
        const joined = /^(?:--exec=|-x)(.+)$/.exec(w)?.[1]
        if (joined !== undefined) values.push(joined)
        else if ((w === "-x" || w === "--exec") && rest[k + 1] !== undefined)
          values.push(rest[k + 1])
      }
    }
  }
  return values
}

// parseCommands が閉じていないクォートかコマンド置換を残したときの、厳しい側の読み方
// (字句解析に書き直す前の方式)。行の継続を戻して ; & | 改行で分け、空白で区切った語ごとに
// 2 つの値を作る。bare は、前後のクォート・括弧・コマンド置換の開きだけを外した値で、
// これを words に積む(代入があれば残す)。ghWord は、bare からさらに前置きの代入
// (`NAME=`・`NAME+=`)と開きを外した値で、この語が gh の起動の始まりかどうかの判定にだけ
// 使う。判定用の値と積む値を分けるのは、`gh api … -f body=<値>` のように代入の形に
// 見える引数(`body=`)を、gh の判定のためだけに剥がしてしまうと、積んだ words 側の
// `body=` まで失われ、本文のキー照合が壊れるためである(M2-E-R)。ghWord が `gh` か
// `*/gh` に一致したときだけそこでコマンドを分け、積む語には(元の代入つきの値ではなく)
// 判定に使った ghWord を積む。`url=$(gh …)`・`PR=$(gh pr create …)`・`` x=`gh …` ``・
// `x+=$(gh …)`・`arr+=("$(gh …)")`・`echo "url=$(gh …)"` のように、語の途中や引用符の
// 中から始まる gh の起動も見つける(M2-FX5-AR、M2-E-AR)。クォートの中と heredoc の本文の
// gh も起動と見なすので、誤検知の側に倒れる。
function splitLoosely(cmd: string): string[][] {
  const commands: string[][] = []
  for (const segment of joinContinuedLines(cmd).split(SEGMENT_SPLIT_RE)) {
    let words: string[] = []
    for (const tok of segment.split(/\s+/)) {
      const bare = tok.replace(/^[("'`$]+|["'`)]+$/g, "")
      const ghWord = bare.replace(/^[A-Za-z_]\w*\+?=[("'`$]*/, "")
      if (ghWord === "gh" || ghWord.endsWith("/gh")) {
        commands.push(words)
        words = [ghWord]
        continue
      }
      if (bare !== "") words.push(bare)
    }
    commands.push(words)
  }
  return commands
}

// `-df` のような短いフラグの結合を `-d` `-f` に分ける(gh の引数の解釈と同じ)。
// valueShorts(値を取るフラグの文字)に当たったら、残りをその値として `-Tfile.md` の
// 形で残す(flagAt・hasFlag が値の連結として読む)。英字以外の文字(`-f=true` の `=`
// など)に当たったら、残りを直前のフラグに付けたまま残す。
function expandShortFlags(tokens: string[], valueShorts: string): string[] {
  return tokens.flatMap((tok) => {
    if (!/^-[A-Za-z]./.test(tok)) return [tok]
    const out: string[] = []
    for (let i = 1; i < tok.length; i++) {
      if (!/[A-Za-z]/.test(tok[i])) {
        out[out.length - 1] += tok.slice(i)
        break
      }
      if (valueShorts.includes(tok[i])) {
        out.push(`-${tok.slice(i)}`)
        break
      }
      out.push(`-${tok[i]}`)
    }
    return out
  })
}

// cmd をコマンドに分け(parseCommands。閉じていないクォートかコマンド置換が残れば
// splitLoosely)、gh の起動ごとに「object action」(issue create
// など)を git と同じくトークン解析で取り出す。起動は、コマンドの中の最初の gh の語から
// そのコマンドの終わりまでとする。gh api は action を持たないので、command を "api" と
// する。GH_POST_COMMANDS に無いコマンドは返さず、あるものは短いフラグの結合を分けた
// トークンで返す(expandShortFlags)。
// object と action の前のオプションは、gh と同じ規則で読み飛ばす(ghWordIndex)。
function findGhInvocations(cmd: string): GhInvocation[] {
  return ghInvocationsOf(parseCommands(cmd) ?? splitLoosely(cmd))
}

// gh は pr new・issue new を create の別名として受ける。別名は create として読み、
// 本文・ラベル・フェーズの検査を create と同じに当てる
function ghActionName(object: string | undefined, action: string | undefined) {
  return (object === "pr" || object === "issue") && action === "new"
    ? "create"
    : action
}

function ghInvocationsOf(commands: string[][]): GhInvocation[] {
  const invocations: GhInvocation[] = []
  for (const words of commands) {
    const start = words.findIndex((w) => w === "gh" || w.endsWith("/gh"))
    if (start === -1) continue
    const tokens = words.slice(start)
    const objIdx = ghWordIndex(tokens, 1)
    const object = tokens[objIdx]
    const command =
      object === "api"
        ? "api"
        : `${object} ${ghActionName(object, tokens[ghWordIndex(tokens, objIdx + 1)])}`
    const valueShorts = GH_POST_COMMANDS[command]
    if (valueShorts !== undefined)
      invocations.push({
        command,
        tokens: expandShortFlags(tokens, valueShorts)
      })
  }
  return invocations
}

// tokens[i] が names のいずれかのフラグなら、その値を返す。`--body x`・`--body=x`
// に加え、短いフラグに値を連結した `-bx`・`-Fbody.md` も受ける(gh はこの形を受け付ける)。
// 値の無いフラグ(末尾の `--body`)は空の値とする。フラグでなければ undefined を返す。
function flagAt(
  tokens: string[],
  i: number,
  names: string[]
): string | undefined {
  const tok = tokens[i]
  for (const n of names) {
    if (tok === n) return tokens[i + 1] ?? ""
    if (tok.startsWith(`${n}=`)) return tok.slice(n.length + 1)
    if (/^-[^-]$/.test(n) && tok.startsWith(n) && tok.length > 2)
      return tok.slice(2)
  }
  return undefined
}

// tokens から names のいずれかのフラグの値をすべて取る。gh は同じフラグを繰り返すと
// 最後の値を使うので、本文の検査はすべての値に当てる。
function flagValues(tokens: string[], names: string[]): string[] {
  const values: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const value = flagAt(tokens, i, names)
    if (value === undefined) continue
    values.push(value)
    if (names.includes(tokens[i])) i++
  }
  return values
}

// gh pr create の --label・-l の値(繰り返しとカンマ区切り)に codiel があるか
function hasCodielLabel({ tokens }: GhInvocation): boolean {
  return flagValues(tokens, ["--label", "-l"])
    .flatMap((v) => v.split(","))
    .some((v) => v.trim() === "codiel")
}

// 本文のファイルを cwd 基準で読む。`-`(標準入力)は中身を検査できないので deny し、
// 読めないファイルも deny する(emit は never を返すので、戻り値は常に読めた中身)。
function readBodyFile(flag: string, file: string, cwd: string): string {
  if (file === "-")
    emit(
      "deny",
      `${flag} に - (標準入力)は指定できません。本文をファイルに書き、パスで渡し直してください`
    )
  try {
    return fs.readFileSync(path.resolve(cwd, file), "utf8")
  } catch {
    return emit(
      "deny",
      `${flag} のファイルを読み込めません: ${file}。本文を Write ツールでファイルに書き、別の Bash の呼び出しで ${flag} に渡してください。パスは cd の前の cwd を基準に読み、\`~\` を展開しないので、\`~\` を使わない絶対パスで渡してください`
    )
  }
}

// rawFileRef は、gh api の本文を `-f body=@<パス>` で渡したとき(呼び出し元が判定する)に
// 真にする。-f は値を文字列のまま送り、本文が `@<パス>` の文字列になるためである。
function denyMissingMarker(command: string, rawFileRef = false): never {
  const hint = rawFileRef
    ? "。`-f` は値をそのまま送ります。ファイルの中身を本文にするには `-F body=@<パス>` を使ってください"
    : ""
  return emit(
    "deny",
    `gh ${command} の本文に \`${GENERATED_MARKER}\` を含めて投稿し直してください${hint}`
  )
}

// 本文付きの投稿 1 つ分。inline は本文を引数で渡すもの(--body / -b、gh api の
// 本文のフィールドの文字列)の値、files は中身を読んで検査する本文ファイル。
interface BodyPost {
  command: string
  inline: string[]
  files: { flag: string; path: string }[]
}

// gh の 7 コマンドの投稿を読む。本文のフラグ(--body/-b/--body-file/-F)を持たない
// 呼び出しは投稿と見なさず undefined を返す。ただし、pr create と issue create の
// --web / -w(決定 66)と、本文のフラグを持たない --fill 系・--template/-T(決定 64)は
// deny する。
function readGhPost({ command, tokens }: GhInvocation): BodyPost | undefined {
  if (
    (command === "pr create" || command === "issue create") &&
    hasFlag(tokens, WEB_FLAGS)
  )
    emit(
      "deny",
      `gh ${command} の --web / -w は使えません。Web の作成画面での投稿は本文を検査できないためです。マーカー付きの本文を --body-file で渡して作り直してください`
    )
  const inline = flagValues(tokens, ["--body", "-b"])
  const files = flagValues(tokens, ["--body-file", "-F"]).map((p) => ({
    flag: "--body-file",
    path: p
  }))
  if (inline.length === 0 && files.length === 0) {
    const autoFlags = AUTO_BODY_FLAGS[command]
    if (autoFlags && hasFlag(tokens, autoFlags))
      emit(
        "deny",
        `gh ${command} の --fill 系・--template/-T は本文を検査できません。マーカー付きの本文を --body-file で渡して作り直してください`
      )
    return undefined
  }
  return { command, inline, files }
}

// gh api のメソッド。gh と同じく、-X/--method の指定があれば最後の値、無ければ
// フィールドか --input があるとき POST、どちらも無いとき GET とする。
function ghApiMethod(tokens: string[]): string {
  const explicit = flagValues(tokens, ["--method", "-X"]).at(-1)
  if (explicit !== undefined) return explicit.toUpperCase()
  return flagValues(tokens, ["--raw-field", "-f", "--field", "-F", "--input"])
    .length > 0
    ? "POST"
    : "GET"
}

// gh api で送る本文を読む(決定 60。§6.8 の 7 コマンドの外)。
// POST・PATCH・PUT のときだけ、次を本文として返す。
// - フィールド(-f/--raw-field・-F/--field)のキーが body か `…[body]` のもの。
//   -F の値が `@<パス>` ならそのファイル、それ以外は本文を引数で渡すものとする。
// - --input のファイル(中身に "body" のキーがあるときだけマーカーを求める)。
// 本文を持たない呼び出し(読み取り、ラベルだけの更新など)は undefined を返す。
function readGhApiPost(tokens: string[]): BodyPost | undefined {
  const method = ghApiMethod(tokens)
  if (!["POST", "PATCH", "PUT"].includes(method)) return undefined
  const fields = [
    ...flagValues(tokens, ["--raw-field", "-f"]).map((value) => ({
      typed: false,
      value
    })),
    ...flagValues(tokens, ["--field", "-F"]).map((value) => ({
      typed: true,
      value
    }))
  ]
  const inputs = flagValues(tokens, ["--input"])
  const post: BodyPost = { command: "api", inline: [], files: [] }
  for (const { typed, value } of fields) {
    const eq = value.indexOf("=")
    const key = eq === -1 ? value : value.slice(0, eq)
    if (key !== "body" && !key.endsWith("[body]")) continue
    const val = value.slice(eq + 1)
    if (typed && val.startsWith("@"))
      post.files.push({ flag: "-F", path: val.slice(1) })
    else post.inline.push(val)
  }
  for (const input of inputs) post.files.push({ flag: "--input", path: input })
  return post.inline.length > 0 || post.files.length > 0 ? post : undefined
}

// 本文ファイルのパスが、本文のフラグの値として使った回数より多くコマンドに現れたら
// deny する(決定 66)。フックは実行前にファイルを読むので、同じコマンドの中で
// 書き換えると(`cat > x.md <<EOF` や `cp t.md x.md` の後の `-F x.md`)古い中身を
// 検査してしまうためである。部分一致で数えるので、パスを含む別の語でも deny する
// (厳しい側に倒す)。値と違う表記での書き換え(値が `./x.md` で `cp t.md x.md` など)は
// 検出しないので、本文を Write ツールで書く規律と併せて防ぐ。
function denyRewrittenBodyFile(posts: BodyPost[], text: string): void {
  const paths = posts
    .flatMap((p) => p.files.map((f) => f.path))
    .filter((p) => p !== "" && p !== "-")
  for (const p of new Set(paths))
    if (text.split(p).length - 1 > paths.filter((x) => x === p).length)
      emit(
        "deny",
        `本文ファイル ${p} のパスが、同じコマンドの中で本文のフラグの値以外にも現れます。フックは実行前のファイルを検査するので、本文は Write ツールで別名のファイルに書き、別の Bash 呼び出しで --body-file で渡してください`
      )
}

// 投稿する本文にマーカーがあるかを検査し、無ければ deny する。投稿が複数あっても、
// 投稿ごとの照合はしない(#594。本文を引数で渡すものが 1 つなら、コマンド全体にマーカーが 1 つあれば通す)。
// 本文を引数で渡すもの(--body / -b、gh api の本文のフィールド)が 1 つなら、コマンド
// 文字列全体で見る(§6.8)。本文は heredoc や変数で組み立てることがあり、値だけでは
// 中身を追えないためである。
// 1 つの投稿に本文が 2 つ以上あるとき(本文のフラグの繰り返し、gh api の
// `comments[][body]`)は、引数の本文ごとに値そのものにマーカーを求める。gh は繰り返した
// フラグの最後の値を使うので、1 つのマーカーで別の本文を通さないためである。
// 本文ファイル(--body-file / -F、gh api の -F body=@<パス>・--input)は、すべてのパスに
// ついて同じコマンドで書き換えていないことを確かめてから(denyRewrittenBodyFile)、
// cwd 基準で解決したファイルの中身を見る。本文を持たない呼び出しは通す。
function checkGeneratedMarker(
  invocations: GhInvocation[],
  cmd: string,
  cwd: string
): void {
  const posts: BodyPost[] = []
  for (const inv of invocations) {
    const post =
      inv.command === "api" ? readGhApiPost(inv.tokens) : readGhPost(inv)
    if (post) posts.push(post)
  }
  denyRewrittenBodyFile(posts, joinContinuedLines(cmd))
  for (const { command, inline, files } of posts) {
    const missing =
      inline.length + files.length >= 2
        ? inline.some((body) => !body.includes(GENERATED_MARKER))
        : inline.length === 1 && !cmd.includes(GENERATED_MARKER)
    // gh api の inline に入るのは -f / --raw-field の値と @ で始まらない -F の値だけなので、
    // @ で始まる値があれば -f body=@<パス> と判定できる(設計書 §6.16.5)
    if (missing)
      denyMissingMarker(
        command,
        command === "api" && inline.some((body) => body.startsWith("@"))
      )
    for (const { flag, path: file } of files) {
      const content = readBodyFile(flag, file, cwd)
      const needsMarker = flag !== "--input" || /"body"\s*:/.test(content)
      if (needsMarker && !content.includes(GENERATED_MARKER))
        denyMissingMarker(command)
    }
  }
}

// ---------------------------------------------------------------------------
// state.json へのシェル経由の書き込みと削除(設計書 §6.16.2。決定 96)
//
// 判定は parseCommands の語の列に当てる。クォートの中の `>` を演算子と読まず、
// `&&` などの区切りをまたいで後ろのコマンドのパスに当てないためである。
// 語は文字列ではなく解決したパスで判定し、`<root>/.codiel/runs/` の配下の state.json か、
// その配下のディレクトリ(削除と移動の元)かを見る。/tmp のテストデータのように、別の場所の
// state.json は止めない。
// ---------------------------------------------------------------------------

// リダイレクトの行き先が hit を満たすか(state.json の判定と config.json の判定で共有する)。
// 行の走査と splitLoosely の語は途中に `>` を含むので(`x>log`)、語の中の `>` のそれぞれから演算子(`>`・`>>`・`>&`・`>|`)を切り出し、後ろから次の `>` か `<` の
// 手前までを行き先とする(`2>` の `2` のような前の部分は含めない)。
// 行き先が空なら同じコマンドの次の語を、次の語が無ければ次のコマンドの最初の語を行き先とする。
// クォートを外した語を読むので、`"x>…state.json"` や `">"`・`">&"`・`">|"` の直後のパスは余分に止める
// (既知の限界。書き込みを見逃す側には倒れない)。
function redirectsTo(
  commands: string[][],
  ci: number,
  hit: (word: string | undefined) => boolean
): boolean {
  const words = commands[ci]
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi]
    for (let p = w.indexOf(">"); p !== -1; ) {
      const from = p + (/[>&|]/.test(w[p + 1] ?? "") ? 2 : 1)
      const dest = w.slice(from).split(/[<>]/)[0]
      const target =
        dest !== ""
          ? dest
          : wi + 1 < words.length
            ? words[wi + 1]
            : commands[ci + 1]?.[0]
      if (hit(target)) return true
      p = w.indexOf(">", from)
    }
  }
  return false
}

// 同じコマンドの中の tee と sed -i の引数に hit を満たす語があるか。リダイレクトの行き先と
// 入力は引数に数えないので、語の中の最初の `>` か `<` から後ろを除き、演算子だけの語の
// 次の語も除く(`tee x.log < state.json` の state.json は入力)。
function teeOrSedWrites(
  words: string[],
  hit: (word: string) => boolean
): boolean {
  const args: string[] = []
  for (let k = 0; k < words.length; k++) {
    const op = words[k].search(/[<>]/)
    if (op === -1) args.push(words[k])
    else if (op > 0) args.push(words[k].slice(0, op))
    else if (/^[<>]+$/.test(words[k])) k++
  }
  const after = (name: string) => {
    const at = args.findIndex((a) => path.basename(a) === name)
    return at === -1 ? [] : args.slice(at + 1)
  }
  const sedArgs = after("sed")
  return (
    after("tee").some(hit) ||
    (sedArgs.some((a) => /^(-[A-Za-z]*i|--in-place)/.test(a)) &&
      sedArgs.some(hit))
  )
}

// state.json と、サブの archive/*.json(作り直す前と外したサブの state。sub-reset が次の番号を決めるのに読む)
const STATE_JSON_RE =
  /\.codiel\/runs\/\S*(state\.json|\/archive\/[^/\s]+\.json)/

const STATE_FILE_COMMANDS = ["rm", "mv", "cp", "ln", "install", "dd"]
// cwd の候補の上限。cd が多いコマンドで候補が増えすぎないようにする
const MAX_CWD_CANDIDATES = 256

// 語の列の cd・pushd の行き先を、現れた順に返す
function cdTargets(commands: string[][]): string[] {
  return commands.flatMap((words) => {
    if (!["cd", "pushd"].includes(words[0])) return []
    const args = withoutRedirects(words.slice(1))
    const dir = args.find((w) => !w.startsWith("-"))
    return dir === undefined ? [] : [dir]
  })
}

// 語の列の cd・pushd の行き先を元の順にたどり、元の cwd と合わせて cwd の候補にする。
// サブシェル・パイプ・{ } の区別はせず、cd の効く範囲は追わない(拒否が広がる向きに倒す)。
// 候補が MAX_CWD_CANDIDATES を超えたら null を返す。
function cwdCandidatesOf(commands: string[][], cwd: string): string[] | null {
  const out = new Set([cwd])
  for (const dir of cdTargets(commands)) {
    // 字句で畳んだ行き先と、symlink を実体で辿った行き先(`cd -P alias/..`)の両方を残す
    for (const c of [...out]) {
      out.add(path.resolve(c, expandHome(dir)))
      out.add(resolvePhysicalPath(c, expandHome(dir)))
      if (out.size > MAX_CWD_CANDIDATES) return null
    }
  }
  return [...out]
}

// 字句解析の語の列と行の走査の語の列から、それぞれ cwd の候補を作って和集合にする。
// 2 つの列は同じ cd を両方に持つが、列をまたいで相殺すると heredoc の本文の中の cd を落とす
// ので、列ごとに数える。どちらかが上限を超えたら null を返し、呼び出し元は拒否する。
// ponytail: 上限を超えるほど cd を重ねたコマンドは、書き込み先を見ずに拒否する
function cwdCandidates(
  tokenCommands: string[][],
  lineCommands: string[][],
  cwd: string
): string[] | null {
  const a = cwdCandidatesOf(tokenCommands, cwd)
  const b = cwdCandidatesOf(lineCommands, cwd)
  return a && b ? [...new Set([...a, ...b])] : null
}

// cmd が root の run の state.json へ書き込むか、state.json を含む run のディレクトリを
// 消すか動かすか。見るのはリダイレクト・tee・sed -i と、rm・mv・cp・ln・install・dd の引数で
// ある。語は、`.codiel/runs/…state.json` の文字列を含むかの字句の検査と、cwd の候補ごとに
// 字句で畳んだパスと symlink を実体で辿ったパスの照合を当て、どれかが当たれば止める。
// 字句解析は gh の起動を探すものと同じ(閉じていないクォートが残れば splitLoosely で厳しい側に
// 読み直す)。heredoc と here-string でシェルへ渡したコマンドも見るため、コマンドの全行を行の
// 走査(gitCommandsByLines)でも読む。差し引くのは、受け手が本文を実行しないと確かに分かる
// heredoc の本文の行だけである(heredoc.ts の isInertHeredoc)。`.codiel/runs/` を含まない変数で渡したパスは
// 見えない(既知の限界)。
// 止めるときは理由の文を返し、止めないときは undefined を返す。
function stateJsonProblem(cmd: string, cwd: string): string | undefined {
  // git commit・git tag・gh の `-m`・`--message`・`--body` の値で改行を含む語は、コミット
  // メッセージや本文である。中の `>` やパスを書き込みと読まないために外す。置換の中のコマンドは
  // 字句解析が別のコマンドとして読む。それ以外の改行を含む語は判定に残す
  const tokenCommands = (parseCommands(cmd) ?? splitLoosely(cmd)).map(
    withoutMessageValues
  )
  const lineCommands = gitCommandsByLines(withoutInertBodies(cmd))
  const root = findMainRoot(cwd)
  const runsDirs = [
    path.join(root, ".codiel", "runs"),
    resolvePhysicalPath(root, path.join(".codiel", "runs"))
  ]
  const underRuns = (p: string) => runsDirs.some((d) => isUnder(p, d))
  const cwds = cwdCandidates(tokenCommands, lineCommands, cwd)
  if (cwds === null)
    return "cd が多すぎて書き込み先を判定できません。cd を減らすか、別の Bash の呼び出しに分けてください"
  // 字句で畳んだパス・生の結合パスを実体で辿ったパス・字句で畳んだパスを実体で辿ったパス
  const resolved = (word: string): string[] =>
    cwds.flatMap((c) => {
      const lexical = path.resolve(c, expandHome(word))
      return [
        lexical,
        resolvePhysicalPath(c, expandHome(word)),
        resolvePhysicalPath(c, lexical)
      ]
    })
  // 字句の検査(語に `.codiel/runs/…state.json` を含む)も残す。`$PWD/…` や `` `pwd`/… `` の
  // ようにシェルの展開を含む語は、解決したパスでは当たらないためである
  const isStateFile = (word: string | undefined): boolean =>
    word !== undefined &&
    word !== "" &&
    (STATE_JSON_RE.test(word) ||
      resolved(word).some(
        (p) =>
          (path.basename(p) === "state.json" ||
            (path.basename(path.dirname(p)) === "archive" &&
              p.endsWith(".json"))) &&
          underRuns(p)
      ))
  // 消すか動かすと state.json が失われるパス。runs の配下のディレクトリ(存在しないものを
  // 含む)か、runs を含む祖先
  const holdsState = (word: string): boolean =>
    resolved(word).some(
      (p) =>
        runsDirs.some((d) => isUnder(d, p)) ||
        (underRuns(p) && !isRegularFile(p))
    )
  // runs の配下か、runs を含む祖先(ln のリンク先と、作るリンクの名前の判定に使う)
  const touchesRuns = (word: string): boolean =>
    resolved(word).some(
      (p) => underRuns(p) || runsDirs.some((d) => isUnder(d, p))
    )
  // runs の配下か祖先を指すリンクを止めるか。理由の文を分けるため、外して判定してから含めて判定する
  let checkLinks = false
  // words[at] の rm・mv・cp・ln・install・dd が state.json を書き換えるか消すか
  const fileOpWrites = (words: string[], at: number): boolean => {
    if (at < 0 || at >= words.length) return false
    const name = path.basename(words[at])
    if (!STATE_FILE_COMMANDS.includes(name)) return false
    // 書き込み先のディレクトリをオプションで渡す形(`-t <dir>`・`-t<dir>`・`--target-directory <dir>`・
    // `--target-directory=<dir>`)の値は、引数から分けて書き込み先とする
    const args: string[] = []
    let targetDir: string | undefined
    let noTargetDir = false
    let parents = false
    const rest = withoutRedirects(words.slice(at + 1))
    for (let k = 0; k < rest.length; k++) {
      const a = rest[k]
      if (name === "dd") {
        if (a.startsWith("of=")) args.push(a.slice(3))
      } else if (isTargetDirectoryOption(a))
        // GNU の長いオプションの省略形(`--target-dir`・`--t`)も受ける
        targetDir = a.includes("=") ? a.slice(a.indexOf("=") + 1) : rest[++k]
      else if (/^-[A-Za-z]*t$/.test(a)) targetDir = rest[++k]
      else if (/^-[A-Za-z]*t./.test(a) && !a.startsWith("--"))
        targetDir = a.slice(a.indexOf("t") + 1)
      else if (isNoTargetDirectoryOption(a) || /^-[A-Za-z]*T[A-Za-z]*$/.test(a))
        noTargetDir = true
      else if (isParentsOption(a)) parents = true
      else if (!a.startsWith("-") && a !== "") args.push(a)
    }
    if (args.some(isStateFile)) return true
    if (name === "rm") return args.some(holdsState)
    if (name === "dd") return false
    // cp・mv・install・ln は「書かれるパスの根」で判定する。
    // 1. 書き込み先 D は -t などの値か位置引数の最後の語。ln で位置引数が 1 個なら D は `.`(cwd)
    // 2. 元ごとの書かれる根 W は、-T・--no-target-directory のとき D、それ以外は D に元の basename を
    //    つないだもの(元が `/.` で終わる中身のコピーは basename が `.` なので D になる)
    // 3. W が runs の配下か runs そのものか runs の祖先なら、元を問わず拒否する。祖先への中身の
    //    コピー(`cp -a src/. .`)も止める(受け入れる誤拒否。ファイルを指定してコピーすれば避けられる)
    // 4. `--parents` のときは、D と実際の配置先(D に元の語をそのままつないだもの)の両方を照合し、
    //    どちらかが runs の配下か runs そのものか runs の祖先なら拒否する
    // 元の中身や symlink を見て通す許可は持たない。許可を細かくするほど抜けが増えるためである。
    // 指示書に runs の下へこれらで書く手順は無い
    const lnImplicit =
      name === "ln" && targetDir === undefined && args.length === 1
    const dest =
      targetDir ??
      (lnImplicit ? "." : args.length >= 2 ? args.at(-1) : undefined)
    const sources =
      targetDir !== undefined || lnImplicit
        ? args
        : args.slice(0, Math.max(args.length - 1, 0))
    if (dest !== undefined) {
      if (parents && touchesRuns(dest)) return true
      // path.join は `alias/..` を字句で畳むので、生の文字列でつなぐ。--parents の配置先は、元の
      // 語をそのまま(絶対パスは先頭の / を外して)つないだもの
      for (const src of sources) {
        if (touchesRuns(noTargetDir ? dest : `${dest}/${path.basename(src)}`))
          return true
        // `~` から始まる元は、展開した後のパスでもつなぐ(`$HOME` などの変数は範囲外)
        if (
          parents &&
          [src, expandHome(src)].some((s) =>
            touchesRuns(`${dest}/${s.replace(/^\/+/, "")}`)
          )
        )
          return true
      }
    }
    if (name === "mv" && sources.some(holdsState)) return true
    // 同じコマンドで run の配下への symlink を作ってから書く形(`ln -s <runs の配下> a && … > a/state.json`)。
    // ルートなど runs の祖先を指すリンクも、作るだけで止める。リンクはまだ無く実体で辿れないので、
    // リンクの先で run を消すか書く形を、書き方を問わず見分けられないためである(#652)
    return checkLinks && name === "ln" && args.some(touchesRuns)
  }
  // 字句解析の語の列では、コマンドの中の最初のファイル操作の語をコマンド名とする
  const hits = (): boolean => byTokens() || byLines()
  const byTokens = (): boolean =>
    tokenCommands.some(
      (words, ci) =>
        redirectsTo(tokenCommands, ci, isStateFile) ||
        teeOrSedWrites(words, isStateFile) ||
        fileOpWrites(
          words,
          words.findIndex((w) => STATE_FILE_COMMANDS.includes(path.basename(w)))
        )
    )
  // 行の走査では、コマンド名を区切りの先頭の語・`<<<` の直後の語・シェルの `-c` の直後の
  // 語でだけ認める。printf などのデータの中の `cp …` をコマンドと読まないためである。
  // sudo・env などが前に付く形は、字句解析の側が拾う。
  const byLines = (): boolean =>
    lineCommands.some(
      (words, ci) =>
        redirectsTo(lineCommands, ci, isStateFile) ||
        teeOrSedWrites(words, isStateFile) ||
        words.some(
          (_, k) =>
            (k === 0 ||
              words[k - 1] === "<<<" ||
              (/^-\w*c$/.test(words[k - 1]) &&
                words
                  .slice(0, k - 1)
                  .some((w) => SHELLS.includes(path.basename(w))))) &&
            fileOpWrites(words, k)
        )
    )
  if (!hits()) {
    checkLinks = true
    return hits()
      ? "作業ツリーのルートか .codiel/runs、またはその配下か祖先に関わるリンクを作ろうとしました。このコマンドの時点ではリンクがまだ無く先を確かめられないため、リンク経由で state.json を書き換えるか消す操作と見分けられません。リンクを作らず、実体のパスで cd するかファイルを扱ってください"
      : undefined
  }
  return `state.json へのシェル経由の書き込みか削除。state.json と archive はシェルで書き換えず、codiel-state のコマンドで操作してください。codiel-state で行えない操作が要るなら、${NOTIFY_HUMAN}`
}

// git commit・git tag・gh のコマンドで、`-m`・`--message`・`--body` の値になっている改行を含む語を
// 外した語の列を返す。ほかのコマンドと、ほかの語はそのまま残す
function withoutMessageValues(words: string[]): string[] {
  // 先頭のコマンド(`VAR=値` の代入だけを飛ばした最初の語)が git commit・git tag・gh のときに限る。
  // シェル・eval・xargs・env・sudo などの後ろの囮の `gh` で外し始めないためである
  const at = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w))
  const head = words[at]
  if (
    at === -1 ||
    !(
      (head === "git" && ["commit", "tag"].includes(words[at + 1] ?? "")) ||
      head === "gh"
    )
  )
    return words
  return words.filter((w, k) => {
    if (k <= at || !w.includes("\n")) return true
    const prev = words[k - 1]
    const inline = /^(?:--message|--body)=/.test(w) || /^-m./.test(w)
    return !(["-m", "--message", "--body"].includes(prev) || inline)
  })
}

// `--target-directory` か、その GNU の省略形(3 文字以上の前方一致。`=値` の付いた形を含む)か
function isTargetDirectoryOption(a: string): boolean {
  const name = a.split("=")[0]
  return name.length >= 3 && "--target-directory".startsWith(name)
}

// `--no-target-directory` か、その GNU の省略形(`--no-clobber` などと区別できる `--no-t` 以上の
// 前方一致)か
function isNoTargetDirectoryOption(a: string): boolean {
  return a.length >= 6 && "--no-target-directory".startsWith(a)
}

// `--parents` か、その GNU の省略形(`--pa` 以上の前方一致)か
function isParentsOption(a: string): boolean {
  return a.length >= 4 && "--parents".startsWith(a)
}

function isRegularFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

// p が dir そのものか、その配下か
function isUnder(p: string, dir: string): boolean {
  const rel = path.relative(dir, p)
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  )
}

// ---------------------------------------------------------------------------
// `.codiel/config.json` へのシェル経由の書き込み
//
// run が active か awaiting_human の間は、これを書き換えるコマンドを止める。config.json は
// testsDir と runsDir を持つ。実装・テスト・修正のフェーズの間に書き換えると、guard-write の
// テストの保護が外れるためである。
// 判定は state.json と同じく parseCommands の語の列に当てる(閉じていないクォートでは
// splitLoosely)。見るのはリダイレクト・tee・sed -i・cp・mv・rm・dd・install である。
// 既知の限界はどれも書き込みを見逃す側である。
// - 変数(`$HOME` と `${HOME}` を除く)・グロブ・コマンド置換で組み立てたパスは展開しない。
// - 上の 8 つ以外で書くコマンド(`truncate`・`ln -sf`・`perl -i`・`python -c`・`node -e`・
//   `git checkout -- <パス>` など)と、`bash <<EOF` の本文は見ない。
// - シンボリックリンクを経由した別名のパスは、論理パスのまま比べるので見逃す。
// - ディレクトリごと写して中のファイルで上書きする形(`cp -r dir/ .codiel`)は見逃す。
// 厳しい側の限界もある。cp と install はコピー元も判定に入れるので、config.json を
// 外へ写すだけのコマンドも止める。
// ---------------------------------------------------------------------------

const FILE_COMMANDS = ["cp", "mv", "rm", "dd", "install"]
const CODIEL_CONFIG_RE = /[/\\]\.codiel[/\\]config\.json$/i

// `~`・`$HOME`・`${HOME}` の先頭だけをホームディレクトリへ展開する
function expandHome(word: string): string {
  return word.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, os.homedir())
}

// 語をパスとして読む
function wordPath(word: string, cwd: string): string {
  return path.resolve(cwd, expandHome(word))
}

// cmd が root の `.codiel/config.json` を書き換えるか。書き換えるなら、その語を返す。
// 相対パスは、cwd と、コマンドの cd・pushd の行き先のすべてを基準に解く(state.json の判定と同じ候補。
// cd の効く範囲は追わず、拒否が広がる向きに倒す)。codiel の worktree の写しも名前で止める
function writesCodielConfig(
  cmd: string,
  cwd: string,
  root: string
): string | undefined {
  const config = path.join(root, ".codiel", "config.json")
  const isTarget = (abs: string) => CODIEL_CONFIG_RE.test(abs)
  // rm と mv で動かすディレクトリが、config.json を含むか(`rm -rf .codiel`)
  const contains = (abs: string) => isUnder(config, abs)
  // cp・mv・install の行き先が .codiel で、config.json を写すか(`cp x/config.json .codiel`)
  const isParent = (abs: string, args: string[]) =>
    path.dirname(config) === abs &&
    args.some((a) => path.basename(a) === "config.json")
  const commands = parseCommands(cmd) ?? splitLoosely(cmd)
  const cwds = cwdCandidatesOf(commands, cwd) ?? [cwd]
  const paths = (word: string) => cwds.map((c) => wordPath(word, c))
  let found: string | undefined
  const hit = (word: string | undefined): boolean => {
    if (word === undefined || word === "") return false
    if (!paths(word).some(isTarget)) return false
    found = word
    return true
  }
  for (let ci = 0; ci < commands.length; ci++) {
    const words = commands[ci]
    if (redirectsTo(commands, ci, hit) || teeOrSedWrites(words, hit))
      return found
    const at = words.findIndex((w) => FILE_COMMANDS.includes(path.basename(w)))
    if (at === -1) continue
    const name = path.basename(words[at])
    const args: string[] = []
    for (const a of withoutRedirects(words.slice(at + 1))) {
      if (name === "dd") {
        if (a.startsWith("of=")) args.push(a.slice(3))
      } else if (a.startsWith("--target-directory="))
        args.push(a.slice("--target-directory=".length))
      else if (!a.startsWith("-") && a !== "") args.push(a)
    }
    for (const [k, a] of args.entries()) {
      // mv の最後の引数は行き先なので、含む判定に入れない(`mv x .` を止めない)
      const moved = name === "rm" || (name === "mv" && k < args.length - 1)
      if (
        paths(a).some(
          (abs) =>
            isTarget(abs) ||
            (moved && contains(abs)) ||
            (name !== "rm" && name !== "dd" && isParent(abs, args))
        )
      )
        return a
    }
  }
  return undefined
}

// 親が workflow フェーズの間(サブ intent が動く間)に、push と PR の操作を含むコマンドを読む。
// bash の字句解析をまねると、読み方の食い違いが抜け道になる。ここでは、決まった小さな書き方だけを
// 読み、それ以外は null を返す。呼び出し元は、読めないコマンドを通さない。
// - 語: 英数字と `_./:=@%+,-`、シングルクォート、ダブルクォート。クォートの中に改行・タブ・
//   バックスラッシュは書けず、ダブルクォートの中に `$` とバッククォートは書けない
// - 区切り: 空白・タブ・改行、`&&`・`||`・`;`・`|`。行の継続(バックスラッシュと改行)は読み飛ばす
// - リダイレクト: `>`・`>>`・`<`・`>&`・`&>`・`&>>` と、2 桁までの fd の番号。行き先は
//   /dev/null と fd の番号だけを受け、行き先ごと捨てる
interface StrictCommand {
  words: string[]
  // このコマンドの前の区切り。先頭のコマンドは空文字
  sep: string
}
const STRICT_WORD_CHAR = /[A-Za-z0-9_./:=@%+,-]/
function strictCommands(cmd: string): StrictCommand[] | null {
  // 空白・タブ・改行のほかの制御文字(\r など)は、bash と区切りの読み方が食い違う
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字を見分ける
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(cmd)) return null
  const out: StrictCommand[] = []
  const n = cmd.length
  let words: string[] = []
  let sep = ""
  let i = 0
  let quoted = false
  const skipBlank = () => {
    for (;;) {
      if (cmd[i] === " " || cmd[i] === "\t") i++
      else if (cmd[i] === "\\" && cmd[i + 1] === "\n") i += 2
      else break
    }
  }
  // i から 1 語を読む。語として読めなければ null
  const readWord = (): string | null => {
    let w = ""
    let any = false
    quoted = false
    while (i < n) {
      const ch = cmd[i]
      if (ch === "\\" && cmd[i + 1] === "\n") {
        i += 2
      } else if (ch === "'" || ch === '"') {
        const end = cmd.indexOf(ch, i + 1)
        if (end === -1) return null
        const body = cmd.slice(i + 1, end)
        if (/[\n\t\\]/.test(body) || (ch === '"' && /[$`]/.test(body)))
          return null
        w += body
        i = end + 1
        any = quoted = true
      } else if (STRICT_WORD_CHAR.test(ch)) {
        w += ch
        i++
        any = true
      } else break
    }
    return any ? w : null
  }
  const endCommand = (next: string): boolean => {
    if (words.length === 0) return false
    out.push({ words, sep })
    words = []
    sep = next
    return true
  }
  while (i < n) {
    skipBlank()
    if (i >= n) break
    const rest = cmd.slice(i, i + 3)
    if (cmd[i] === "\n") {
      if (words.length > 0) endCommand("\n")
      i++
    } else if (rest.startsWith("&&") || rest.startsWith("||")) {
      if (!endCommand(rest.slice(0, 2))) return null
      i += 2
    } else if (cmd[i] === ";") {
      if (!endCommand(";")) return null
      i++
    } else if (cmd[i] === "|") {
      if (cmd[i + 1] === "&" || !endCommand("|")) return null
      i++
    } else {
      const op = /^(&>>|&>|>>|>&|>|<)/.exec(rest)
      if (op) {
        i += op[1].length
        // `<<`・`<&`・`<>`・`<(`・`>(`・`>|` は読まない
        if (/[<>&(|]/.test(cmd[i] ?? "")) return null
        skipBlank()
        // 行き先は、/dev/null と fd の番号だけを受ける。ファイルへ書くリダイレクトは、設定を書き換えられる
        const target = readWord()
        if (
          target !== "/dev/null" &&
          !(op[1] === ">&" && /^(\d{1,2}-?|-)$/.test(target ?? ""))
        )
          return null
        continue
      }
      const w = readWord()
      if (w === null) return null
      // クォートの無い数字の語の直後がリダイレクトなら、fd の番号である
      if (!quoted && /^\d+$/.test(w) && (cmd[i] === "<" || cmd[i] === ">")) {
        if (w.length > 2) return null
        continue
      }
      words.push(w)
    }
  }
  if (words.length > 0) out.push({ words, sep })
  return out
}

// 作業ツリーごとの state で判定する gh の起動
const GH_STATE_COMMANDS = ["pr create", "pr edit"]

// サブと親ブランチの push に付けてよいオプション。触る ref を変えるオプション
// (--delete・--tags・--all・--mirror・--prune など)は、ここに無いので拒否になる
const PUSH_OPTIONS_ALLOWED = [
  "-u",
  "--set-upstream",
  "-q",
  "--quiet",
  "-v",
  "--verbose",
  "--progress",
  "--no-progress"
]

// パイプの後ろに置いてよい、出力を読むだけのコマンド
const PIPE_FILTERS = new Set(["tail", "head", "grep", "cat", "wc", "jq"])

// gh pr create・gh pr edit の、値を取るフラグ
const PR_VALUE_FLAGS = new Set(
  "--title -t --body -b --body-file -F --attach --recover --label -l --assignee -a --reviewer -r --milestone -m --project -p --repo -R --template -T --head -H --base -B --add-label --remove-label --add-assignee --remove-assignee --add-reviewer --remove-reviewer --add-project --remove-project".split(
    " "
  )
)

// words が `git [-C <dir>]… push <引数>` の形なら、-C の値と、push の引数を返す
function pushShape(words: string[]): { dirs: string[]; args: string[] } | null {
  // ./git や /任意のパス/git は、git と見なさない
  if (words[0] !== "git") return null
  const dirs: string[] = []
  let i = 1
  while (words[i] === "-C" && words[i + 1] !== undefined) {
    dirs.push(words[i + 1])
    i += 2
  }
  return words[i] === "push" ? { dirs, args: words.slice(i + 1) } : null
}

// words が gh の起動なら、操作の対象と操作(`pr`・`create` など)を返す。
// 操作の語の前に書けるオプションは、-R・--repo だけである。gh は、ほかのオプション(-t など)が
// 次の語を値に取ると読むので、読み飛ばすと操作の語を取り違える。そのときは odd を立てる
function ghAction(
  words: string[]
): { object: string; action: string; odd: boolean } | null {
  if (words[0] !== "gh") return null
  let odd = false
  const skip = (from: number): number => {
    let idx = from
    while (idx < words.length && words[idx].startsWith("-")) {
      if (GH_VALUE_OPTS.includes(words[idx])) idx += 2
      else if (/^(--repo=|-R).+/.test(words[idx])) idx += 1
      else {
        odd = true
        break
      }
    }
    return idx
  }
  const objIdx = skip(1)
  const object = words[objIdx] ?? ""
  const action = words[skip(objIdx + 1)] ?? ""
  return { object, action, odd }
}

// git のサブコマンドより前の語(-C の値を除く)に、読み方を変えるオプションがあるか
function hasRiskyGitGlobal(words: string[]): boolean {
  if (words[0] !== "git") return false
  for (let i = 1; i < words.length && words[i].startsWith("-"); i++) {
    if (words[i] === "-C") i++
    else if (GIT_RISKY_GLOBAL_RE.test(words[i])) return true
  }
  return false
}

// git や gh を先頭に置かないコマンド(`time gh pr new …` など)が、push か PR の操作の語を持つか
function embedsPushOrPrOp(words: string[]): boolean {
  const git = words.indexOf("git", 1)
  if (git !== -1 && words.indexOf("push", git) !== -1) return true
  const gh = words.indexOf("gh", 1)
  if (gh === -1) return false
  const rest = words.slice(gh)
  const has = (w: string) => rest.includes(w)
  return has("pr") && (has("create") || has("edit") || has("new"))
}

// パスやファイルの名前の形の語。コマンドの文字列は、空白・クォート・括弧・`$` などを含む
const PATH_SHAPED_RE = /^[A-Za-z0-9_./:=@%+,-]*$/

// push か PR の操作の字面
const PUSH_OR_PR_TEXT_RE =
  /\bgit\b[^\n;|&]*\bpush\b|\bgh\b[^\n;|&]*\bpr\b[^\n;|&]*\b(create|edit|new)\b/

// push の横に書くと、リモートやリポジトリ、サブコマンドの読み方を変えられる git のオプション
const GIT_RISKY_GLOBAL_RE =
  /^(-c|--config-env|--namespace|--git-dir|--work-tree|--exec-path|--attr-source|--super-prefix)(=|$)/

// symlink の後ろの `..` は、字句で畳んだ場所と、bash と git がたどる実体の場所が食い違う
function hasDotSegment(p: string): boolean {
  return p.split("/").some((seg) => seg === "." || seg === "..")
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

// 行の先頭の `cd <絶対パス> &&` の並びの長さ。cd の行き先が、後ろのコマンドに必ず効く形である
function cdPrefixLength(commands: StrictCommand[]): number {
  let k = 0
  while (
    k < commands.length - 1 &&
    commands[k].words[0] === "cd" &&
    commands[k].words.length === 2 &&
    path.isAbsolute(commands[k].words[1]) &&
    !hasDotSegment(commands[k].words[1]) &&
    isDirectory(commands[k].words[1]) &&
    (k === 0 || commands[k].sep === "&&") &&
    commands[k + 1].sep === "&&"
  )
    k++
  return k
}

// push と PR の操作を含む行が、決まった形のコマンドだけでできているか。外れたコマンドの先頭の語を返す。
// 受けるのは、先頭の `cd <絶対パス> &&`、決まった形の push、gh の起動、パイプの後ろの
// 出力を読むだけのコマンド、echo である
function lineProblem(commands: StrictCommand[]): string | null {
  const start = cdPrefixLength(commands)
  for (const c of commands.slice(start)) {
    const head = c.words[0]
    // cd が失敗すると、`&&` の後ろだけが飛ばされる。`;`・`||`・改行の後ろは、前の場所で動いてしまう
    if (start > 0 && c.sep !== "&&" && c.sep !== "|")
      return `cd の並びの後ろの ${c.sep === "\n" ? "改行" : c.sep}`
    if (c.sep === "|") {
      if (PIPE_FILTERS.has(head)) continue
      return head
    }
    const shape = pushShape(c.words)
    if (shape?.dirs.some(hasDotSegment)) return "git -C(. か .. を含むパス)"
    if (shape || head === "echo") continue
    if (head === "gh") {
      if (ghAction(c.words)?.odd) return "gh(操作の語の前のオプション)"
      continue
    }
    return head
  }
  return null
}

// push と gh の起動ごとに、その作業ディレクトリを求める。行の先頭の cd の行き先に、
// git の -C の値を重ねる。サブ intent の担当は `cd <サブの worktree> && …` で、オーケストレーターは
// `git -C <サブの worktree> …` でサブを操作するので、hook の入力の cwd だけでは見分けられない
function postCommandDirs(commands: StrictCommand[], cwd: string): string[] {
  const start = cdPrefixLength(commands)
  const cur = start > 0 ? commands[start - 1].words[1] : cwd
  const dirs: string[] = []
  for (const c of commands.slice(start)) {
    const shape = pushShape(c.words)
    if (shape) dirs.push(shape.dirs.reduce((d, x) => path.resolve(d, x), cur))
    const gh = ghAction(c.words)
    if (
      gh &&
      GH_STATE_COMMANDS.includes(
        `${gh.object} ${ghActionName(gh.object, gh.action)}`
      )
    )
      dirs.push(cur)
  }
  return dirs
}

// 行の中の push が、どれも origin へ branch だけを送るか。refspec の無い push、HEAD、
// ほかのリモート、許していないオプションを持つ push は当たらない
function pushesOnly(commands: StrictCommand[], branch: string): boolean {
  const shapes = commands.flatMap((c) => pushShape(c.words) ?? [])
  return (
    shapes.length > 0 &&
    shapes.every((shape) => {
      const options = shape.args.filter((t) => t.startsWith("-"))
      if (!options.every((t) => PUSH_OPTIONS_ALLOWED.includes(t))) return false
      const [remote, ...refs] = shape.args.filter((t) => !t.startsWith("-"))
      return (
        remote === "origin" &&
        refs.length > 0 &&
        refs.every((r) => r === branch || r === `${branch}:${branch}`)
      )
    })
  )
}

// ---------------------------------------------------------------------------
// git push と gh pr create の外の書き方による、ブランチへの書き込みと PR の作成(#435)
//
// どれも字句で読むので、書き方を意図的に変えた回避は防がない(README の「hook のガードが止めるもの・
// 止めないもの」)。迷う形は書き込みとみなす。
// ---------------------------------------------------------------------------

interface RemoteWrites {
  // push と同じに扱う書き込み。コミットを運ぶもの(ブランチへのファイルの書き込み・ref の更新・マージ)
  push: boolean
  // PR の作成
  pr: boolean
}

// git の組み込みのサブコマンド。これに無い語は alias か外部のコマンドである
const GIT_BUILTINS = new Set(
  "add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph commit-tree config count-objects credential describe diff diff-files diff-index diff-tree difftool fetch fetch-pack fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc get-tar-commit-id grep gui hash-object help index-pack init init-db instaweb interpret-trailers log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree mktag mktree multi-pack-index mv name-rev notes pack-objects pack-refs patch-id prune prune-packed pull range-diff read-tree rebase reflog remote repack replace request-pull rerere reset restore rev-list rev-parse revert rm shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info var verify-commit verify-pack verify-tag version whatchanged worktree write-tree mergetool filter-branch send-email gitk".split(
    " "
  )
)
// リモートの ref を書き換える git のサブコマンドと、その実体のコマンド
const GIT_PUSH_SUBCOMMANDS = ["push", "send-pack", "http-push"]
const GIT_PUSH_BINARY_RE = /^git-(push|send-pack|http-push)$/

// gh の組み込みのコマンド。これに無い語は alias か拡張である
const GH_BUILTINS = new Set(
  "accessibility agent-task alias api attestation auth browse cache codespace completion config copilot extension ext gist gpg-key help issue label licenses org pr preview project release repo ruleset run search secret ssh-key status variable version workflow".split(
    " "
  )
)

const GIT_PUSH_TEXT_RE = /\bgit\b[^\n;|&]*\b(push|send-pack)\b/
const GH_PR_TEXT_RE = /\bgh\b[^\n;|&]*\bpr\b[^\n;|&]*\b(create|new)\b/
// コードを 1 語で受けるインタプリタと、コードを値に取るオプション(`python3 -c`・`node -e` など)
const INTERPRETER_RE = /^(python[\d.]*|node|nodejs|perl|ruby|deno|bun|php)$/
const CODE_OPTION_RE = /^(-[A-Za-z]*[ceEpr]|--eval|--print)$/

// GitHub の REST の、PR の作成と、コミットを運ぶ書き込みのエンドポイントとメソッド。
// ref の削除(git/refs への DELETE)は新しいコミットを運ばないので数えない。ref の作成(POST)は数える。
// API で作ったコミットを指す ref を作れば、push を経ずに新しいコミットのブランチができるため。
// PR のマージ(pulls/N/merge)は base のブランチへの書き込みなので数えない(README の既知の限界)
const API_REPO = String.raw`(^|/)repos/[^/\s]+/[^/\s]+/`
const API_PULLS_RE = new RegExp(`${API_REPO}pulls/?(\\?|$)`, "i")
const API_PUSH_ENDPOINTS: [RegExp, string[]][] = [
  [new RegExp(`${API_REPO}contents/`, "i"), ["PUT", "DELETE"]],
  [new RegExp(`${API_REPO}git/refs/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}git/refs/`, "i"), ["PATCH"]],
  [new RegExp(`${API_REPO}merges/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}merge-upstream/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}pulls/\\d+/update-branch/?(\\?|$)`, "i"), ["PUT"]],
  [new RegExp(`${API_REPO}branches/[^\\s?]+/rename/?(\\?|$)`, "i"), ["POST"]]
]
const API_GRAPHQL_RE = /(^|\/)graphql\/?$/i
// GraphQL の、PR を作る mutation と、コミットを運ぶ mutation。deleteRef は数えない
const GRAPHQL_PR_RE = /\bcreatePullRequest\b/
const GRAPHQL_PUSH_RE =
  /\b(createCommitOnBranch|createRef|updateRef|updateRefs|mergeBranch|updatePullRequestBranch)\b/
const GITHUB_HOST_RE = /api\.github\.com|\/api\/(v3|graphql)\b/i

interface Payload {
  text: string
  // 標準入力(`-`)か、読めないファイルから送る
  unreadable: boolean
}

// 送る中身。literals はそのまま、files はファイルの中身を読む
function payloadOf(literals: string[], files: string[], cwd: string): Payload {
  let unreadable = false
  const read = (file: string): string => {
    try {
      if (file === "-") throw new Error("stdin")
      return fs.readFileSync(path.resolve(cwd, file), "utf8")
    } catch {
      unreadable = true
      return ""
    }
  }
  return { text: [...literals, ...files.map(read)].join("\n"), unreadable }
}

// メソッドと、エンドポイントの語と、送る中身から、書き込みの種類を決める。REST はメソッドと
// エンドポイントで決める。GraphQL は中身の mutation で決め、中身を読めないときは両方とみなす
function classifyApi(
  method: string,
  words: string[],
  payload: Payload
): RemoteWrites {
  if (words.some((w) => API_GRAPHQL_RE.test(w.split("?")[0]))) {
    if (payload.unreadable) return { push: true, pr: true }
    return {
      pr: GRAPHQL_PR_RE.test(payload.text),
      push: GRAPHQL_PUSH_RE.test(payload.text)
    }
  }
  return {
    pr: method === "POST" && words.some((w) => API_PULLS_RE.test(w)),
    push: API_PUSH_ENDPOINTS.some(
      ([re, methods]) =>
        methods.includes(method) && words.some((w) => re.test(w))
    )
  }
}

// gh api の書き込み。tokens は gh から始まる語の列。短いフラグの結合(`-iX DELETE`)を分けてから読む。
// `@<パス>` をファイルとして読むのは -F・--field と --input だけで、-f の値は文字列のまま送る
function ghApiWrites(tokens: string[], cwd: string): RemoteWrites {
  const t = expandShortFlags(tokens, GH_POST_COMMANDS.api)
  const literals = flagValues(t, ["--raw-field", "-f"])
  const files = flagValues(t, ["--input"])
  for (const v of flagValues(t, ["--field", "-F"])) {
    const value = v.replace(/^[^=]*=/, "")
    if (value.startsWith("@")) files.push(value.slice(1))
    else literals.push(v)
  }
  return classifyApi(ghApiMethod(t), t, payloadOf(literals, files, cwd))
}

// curl の、値を取る短いオプションの文字(結合した `-sX POST` を分けるのに使う)
const CURL_VALUE_SHORTS = "XdFTHoAbcDEeKmrUuwxYyzCtPQ"
const CURL_DATA_OPTS = [
  "-d",
  "--data",
  "--data-ascii",
  "--data-binary",
  "--json"
]

// curl と wget の書き込み。メソッドは -X・--request・--method の値、無ければ -G・--get は GET、
// -I・--head は HEAD、ファイルを送るなら PUT、データを送るなら POST とする。
// `@<パス>` をファイルとして読むのは、データのオプション・-F・--form・-T・--upload-file の値だけ
function curlWrites(words: string[], cwd: string): RemoteWrites {
  const w = expandShortFlags(words, CURL_VALUE_SHORTS)
  const has = (names: string[]) => flagValues(w, names).length > 0
  const literals = flagValues(w, ["--data-raw", "--post-data", "--body-data"])
  const files = flagValues(w, [
    "-T",
    "--upload-file",
    "--post-file",
    "--body-file"
  ])
  for (const v of flagValues(w, CURL_DATA_OPTS)) {
    if (v.startsWith("@")) files.push(v.slice(1))
    else literals.push(v)
  }
  for (const v of flagValues(w, ["-F", "--form"])) {
    const value = v.replace(/^[^=]*=/, "")
    if (/^[@<]/.test(value)) files.push(value.slice(1))
    else literals.push(v)
  }
  const explicit = flagValues(w, ["-X", "--request", "--method"]).at(-1)
  const method =
    explicit?.toUpperCase() ??
    (w.some((x) => x === "-G" || x === "--get")
      ? "GET"
      : w.some((x) => x === "-I" || x === "--head")
        ? "HEAD"
        : has(["-T", "--upload-file"])
          ? "PUT"
          : literals.length + files.length > 0
            ? "POST"
            : "GET")
  return classifyApi(method, w, payloadOf(literals, files, cwd))
}

// 名前が alias の定義(`!` で始まるシェルの alias を含む)なら、その中身が push かを読む
function aliasPushes(
  name: string,
  aliases: Map<string, string>,
  depth = 0
): boolean {
  const body = aliases.get(name)
  if (body === undefined || depth > 8) return false
  if (body.startsWith("!")) return GIT_PUSH_TEXT_RE.test(body)
  const [first, ...rest] = body.trim().split(/\s+/)
  return (
    GIT_PUSH_SUBCOMMANDS.includes(first) ||
    (first === "subtree" && rest.includes("push")) ||
    aliasPushes(first, aliases, depth + 1)
  )
}

// 子プロセスの標準出力を行に分けて、`<名前><区切り><中身>` の対応にする。起動できなければ空
function readAliases(
  cmd: string,
  args: string[],
  cwd: string,
  sep: RegExp
): Map<string, string> {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: 5000
  })
  const out = new Map<string, string>()
  for (const line of (r.stdout ?? "").split("\n")) {
    const m = sep.exec(line)
    if (m) out.set(m[1], m[2])
  }
  return out
}

// 同じコマンドで alias を定義する書き方のうち、git の語の引数に現れないもの(設定ファイルへの直接の
// 書き込み)。`-c alias.…`・`git config alias.…`・`include.path` は git の引数として読む(definesAlias)
const GIT_ALIAS_FILE_RE = /git\/config|gitconfig|\[alias\]/
// find の、後ろの語をコマンドとして起動するオプション
const EXEC_OPTIONS = new Set(["-exec", "-execdir", "-ok", "-okdir"])

// コマンドの前に付く語(後ろのコマンドをそのまま実行する語)。後ろのオプションと値は数えず、
// 前置きの後ろの語をすべてコマンドの位置とみなす(迷う書き方は検査する側に倒す)
const COMMAND_PREFIXES = new Set(
  "env sudo doas time nohup command exec eval nice setsid timeout stdbuf ionice taskset".split(
    " "
  )
)
// 後ろの語がコマンドの位置になる予約語
const RESERVED_WORDS = new Set([
  "then",
  "do",
  "else",
  "elif",
  "if",
  "while",
  "until",
  "!",
  "{"
])

// words の中で、コマンドの位置の語(先頭の代入・予約語・リダイレクトを除いた最初の語)と、前置きの後ろの語と、
// xargs・find の -exec などの後ろの語の添字
function commandPositions(words: string[]): number[] {
  const out = new Set<number>()
  // コマンドの始まり。行頭と、語の途中にある予約語の後ろ(`function f { rm -rf ~/x; }`)
  const starts = [0]
  words.forEach((w, k) => {
    if (RESERVED_WORDS.has(w)) starts.push(k + 1)
  })
  for (const start of starts) {
    let head = skipRedirects(words, start)
    while (
      head < words.length &&
      (/^[A-Za-z_]\w*\+?=/.test(words[head]) || RESERVED_WORDS.has(words[head]))
    )
      head = skipRedirects(words, head + 1)
    if (head >= words.length) continue
    out.add(head)
    if (COMMAND_PREFIXES.has(path.basename(words[head])))
      for (let k = head + 1; k < words.length; k++) out.add(k)
  }
  words.forEach((w, k) => {
    if (path.basename(w) === "xargs" || EXEC_OPTIONS.has(w))
      for (let j = k + 1; j < words.length; j++) out.add(j)
  })
  return [...out]
}

function binaryWords(words: string[]): string[] {
  return commandPositions(words).map((k) => words[k])
}

function remoteWrites(cmd: string, cwd: string): RemoteWrites {
  const res: RemoteWrites = { push: false, pr: false }
  const add = (w: RemoteWrites) => {
    res.push ||= w.push
    res.pr ||= w.pr
  }
  const commands = gitCommandsByTokens(cmd)

  // git(と hub)の起動。サブコマンドが変数か置換なら、何を呼ぶか読めないので push とみなす
  const invocations = findGitInvocations(commands)
  // alias の定義と、alias を取り込む include・--config-env
  const definesAlias = invocations.some((inv) =>
    inv.tokens.some(
      (t) =>
        /(^|=)(alias|include|includeif)\./i.test(t) ||
        t.startsWith("--config-env")
    )
  )
  // 設定ファイルへの書き込み(リダイレクトの行き先・tee の引数・sed -i の対象・git config --file の値)。
  // `//`・`/./` を畳んで当てる(`.git//config`)
  const isAliasFile = (w: string | undefined): boolean =>
    w !== undefined &&
    GIT_ALIAS_FILE_RE.test(w.includes("/") ? path.normalize(w) : w)
  const writesAliasFile = commands.some(
    (words, ci) =>
      redirectsTo(commands, ci, isAliasFile) ||
      teeOrSedWrites(words, isAliasFile) ||
      words.some(
        (w, k) =>
          (w === "--file" && isAliasFile(words[k + 1])) ||
          (w.startsWith("--file=") && isAliasFile(w.slice(7)))
      )
  )
  // alias は、hook の cwd と、cd・-C で指したディレクトリの設定から読む
  let gitAliases: Map<string, string>[] | undefined
  for (const inv of invocations) {
    const sub = inv.subcommand
    // push そのものは isGitPush が数える。workflow フェーズの決まった形の push を、ここで拒まないため
    if (sub === "push") continue
    if (sub === "pull-request") res.pr = true
    else if (
      GIT_PUSH_SUBCOMMANDS.includes(sub) ||
      (sub === "subtree" &&
        inv.tokens.slice(inv.subIdx + 1).includes("push")) ||
      /[$`]/.test(sub)
    )
      res.push = true
    else if (!GIT_BUILTINS.has(sub)) {
      // 同じコマンドで alias を定義していれば、まだ設定に無い alias を読めないので、
      // 未知のサブコマンドを push とみなす
      if (definesAlias || writesAliasFile) res.push = true
      else {
        gitAliases ??= [cwd, ...targetDirs(cmd, cwd)].map((dir) =>
          readAliases(
            "git",
            ["config", "--get-regexp", "^alias\\."],
            dir,
            /^alias\.(\S+) (.*)$/
          )
        )
        if (gitAliases.some((aliases) => aliasPushes(sub, aliases)))
          res.push = true
      }
    }
  }

  let ghAliases: Map<string, string> | undefined
  const definesGhAlias = /\bgh\b[^\n;|&]*\balias\s+(set|import)\b/.test(cmd)
  for (const words of commands) {
    // git-push などの実体は、コマンドの位置の語と、xargs・find -exec の後ろの語だけ見る
    // (`git checkout -b fix/git-push` は push と読まない)
    if (
      binaryWords(words).some((w) => GIT_PUSH_BINARY_RE.test(path.basename(w)))
    )
      res.push = true
    // インタプリタ(`xargs python3 -c` のように前に別のコマンドがあってもよい)の、-c・-e などの値に
    // 書いたコード。スクリプトのファイルの引数は見ない。インタプリタ名の語が引数の位置にあることも
    // あるので(`curl -A node`)、この後の gh・curl・wget の判定も続ける(#488)
    const interp = words.findIndex((w) => INTERPRETER_RE.test(path.basename(w)))
    if (interp !== -1)
      for (let k = interp + 1; k < words.length - 1; k++)
        if (CODE_OPTION_RE.test(words[k]))
          add({
            push: GIT_PUSH_TEXT_RE.test(words[k + 1]),
            pr: GH_PR_TEXT_RE.test(words[k + 1])
          })
    // gh・curl・wget の語はすべて見る(`env -u curl gh api …` の囮の curl で、後ろの gh api を外さない)
    for (let at = 0; at < words.length; at++) {
      if (!["gh", "curl", "wget"].includes(path.basename(words[at]))) continue
      const name = path.basename(words[at])
      const rest = words.slice(at + 1)
      if (name === "curl" || name === "wget") {
        if (rest.some((w) => GITHUB_HOST_RE.test(w))) add(curlWrites(rest, cwd))
        continue
      }
      const ghTokens = [words[at], ...rest]
      const objIdx = ghWordIndex(ghTokens, 1)
      const object = ghTokens[objIdx]
      if (object === undefined) continue
      if (object === "api") add(ghApiWrites(ghTokens, cwd))
      else if (!GH_BUILTINS.has(object)) {
        // 同じコマンドで gh の alias を定義していれば、未知のコマンドを PR の作成と push の両方とみなす
        if (definesGhAlias) add({ push: true, pr: true })
        else {
          ghAliases ??= readAliases(
            "gh",
            ["alias", "list"],
            cwd,
            /^(\S+):\s+(.*)$/
          )
          const body = ghAliases.get(object)
          if (body === undefined) continue
          // `api` で始まる alias は、展開した後の gh api として読む
          if (/^\s*api\b/.test(body))
            add(
              ghApiWrites(
                [
                  "gh",
                  ...body.trim().split(/\s+/),
                  ...ghTokens.slice(objIdx + 1)
                ],
                cwd
              )
            )
          else
            add({
              push: GIT_PUSH_TEXT_RE.test(body),
              pr:
                /^\s*pr\s+(create|new)\b/.test(body) || GH_PR_TEXT_RE.test(body)
            })
        }
      }
    }
  }
  return res
}

// cd・pushd の行き先と、-C・--chdir の値。hook の cwd がプロジェクトの外でも、
// `git -C <repo> push` や `cd <repo> && git push` の run を見つけるために使う
function targetDirs(cmd: string, cwd: string): string[] {
  const commands = parseCommands(cmd) ?? splitLoosely(cmd)
  // cd・pushd の行き先は、前の行き先へ積み重ねて解く(cwdCandidatesOf)
  const dirs = cwdCandidatesOf(commands, cwd) ?? [
    cwd,
    ...cdTargets(commands).map((d) => path.resolve(cwd, expandHome(d)))
  ]
  for (const words of commands)
    for (const [k, w] of words.entries()) {
      if ((w === "-C" || w === "--chdir") && words[k + 1])
        dirs.push(path.resolve(cwd, expandHome(words[k + 1])))
      else if (w.startsWith("--chdir="))
        dirs.push(path.resolve(cwd, expandHome(w.slice("--chdir=".length))))
    }
  return [...new Set(dirs)]
}

// find の絞り込み。値が 1 以上の -mindepth も絞り込みに数える
const FIND_FILTERS = new Set(
  "-name -iname -path -ipath -regex -iregex".split(" ")
)
function hasFindFilter(words: string[]): boolean {
  return words.some(
    (w, k) =>
      FIND_FILTERS.has(w) || (w === "-mindepth" && Number(words[k + 1]) >= 1)
  )
}

// 取り消しにくい場所への rm -rf を判定する。
// - 対象は、コマンドの位置と xargs・find -exec の後ろの rm で、再帰と強制のオプションが揃うものだけである。
// - 引数からリダイレクトの演算子と行き先を除く。判定するのは、`/`・`~`・`$HOME`・`${HOME}` で始まる引数だけで、
//   相対パスと、ほかの変数・コマンド置換で始まる引数は判定しない。
// - 判定する引数は、先頭の `~`・`$HOME` を展開した後、区切りごとに見て、変数・コマンド置換・グロブ・`{}` を
//   含む最初の区切りの手前までを「消す対象」とする(`~/*` はホーム、`<root>/*` は作業ツリーのルートを判定する)。
//   切った区切りより後ろに `..` があれば、どこへ出るか分からないので止める(unknown)。
// - 消す対象は `..` を畳んだものと symlink を実体で辿ったものの両方を判定する。
// - 止めるのは、消す対象が次に当たるときだけである。ほかの場所(/tmp・作業用のディレクトリなど)は通す。
//   - home: `/`・ホームかその祖先、ほかのユーザーのホーム(ホームと同じ階層・/root・`~user`)、
//     システムの最上位のディレクトリ(/etc・/usr など)そのもの。中身(/usr/local/x・/var/folders/…)は通す
//   - protected: 作業ツリーのルートかその祖先、.git・worktree の置き場(.claude/worktrees・.codiel/worktrees)か
//     その中か祖先。作業ツリーは、cwd と cd・pushd の行き先の候補のものと、その主の作業ツリーである
// - find -exec の後ろの rm は、`{}` を find の始点として判定する。絞り込み(-name など)があれば始点そのものは消えないので、
//   作業ツリーのルートと .git などの祖先も通す。
// まるごと消すと戻せないシステムの最上位のディレクトリ。中身は判定しない
const SYSTEM_DIRS =
  "/bin /boot /dev /etc /home /lib /lib32 /lib64 /libx32 /media /mnt /nix /opt /proc /root /run /sbin /snap /srv /sys /usr /var /Applications /Library /System /Users /Volumes /private /private/etc /private/var".split(
    " "
  )
// ほかのユーザーのホームが並ぶディレクトリ。ホームがこの直下にあるときだけ、隣をほかのユーザーのホームとみなす
const HOME_PARENTS = ["/home", "/Users"]
// ドライブの置き場の直下(ドライブのルート)と、WSL の Windows のユーザーのホーム
// WSL の /mnt/<ドライブ> の下は Windows の名前なので、大文字と小文字を区別しない
const DRIVE_ROOT_RE =
  /^(?:\/(?:mnt|Volumes)\/[^/]+|\/(?:run\/)?media\/[^/]+(?:\/[^/]+)?|\/mnt\/[^/]+\/(?:users(?:\/[^/]+)?|windows|program files(?: \(x86\))?|programdata))$/i
// cwd から上へたどり、.git を持つディレクトリをすべて返す。git の問い合わせが失敗しても、
// 作業ツリーと、linked worktree の主の作業ツリーを求めるのに使う
function gitDirAncestors(cwd: string): string[] {
  const out: string[] = []
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ".git"))) out.push(d)
    if (path.dirname(d) === d) return out
  }
}
// 判定する引数(`/`・`~`・`$HOME`・`${HOME}` で始まる)
const RM_JUDGED_ARG_RE = /^(\/|~|(\$HOME|\$\{HOME\})(?=\/|$))/
// パスの区切りとして含むと、.git・worktree の置き場かその中を指す
const PROTECTED_SEGMENT_RE =
  /(?:^|\/)(?:\.git|\.claude\/worktrees|\.codiel\/worktrees)(?=\/|$)/g
// protected: 作業ツリーのルート・.git・worktree の置き場かその中か祖先
// system: /・ホームかその祖先・ほかのユーザーのホーム・システムの最上位のディレクトリ・/tmp・ドライブのルート
// unknown: 変数やグロブの後ろの .. で、どこを消すか決められない
// cwd: cd が多くて作業ツリーを決められない
type RmCause = "protected" | "system" | "unknown" | "cwd"
function rmRecursiveForceProtected(cmd: string, cwd: string): RmCause | null {
  const parsed = parseCommands(cmd)
  const commands = parsed ?? splitLoosely(cmd)
  // scan は、絞り込みのある find の始点
  const targets: { arg: string; scan?: boolean }[] = []
  // 字句解析できず厳しい側に読み直したときは、rm の語をすべて起動とみなす
  for (const words of commands)
    for (const k of parsed ? commandPositions(words) : words.keys()) {
      if (path.basename(words[k]) !== "rm") continue
      // リダイレクトの演算子と行き先は引数に数えない(teeOrSedWrites と同じ除き方)
      const args: string[] = []
      const rest = words.slice(k + 1)
      for (let j = 0; j < rest.length; j++) {
        const op = rest[j].search(/[<>]/)
        if (op === -1) args.push(rest[j])
        else if (REDIRECT_OPERATOR_RE.test(rest[j])) j++
        else if (op > 0) args.push(rest[j].slice(0, op))
      }
      const sep = args.indexOf("--")
      const flags = args
        .slice(0, sep === -1 ? args.length : sep)
        .filter((a) => a.startsWith("-"))
      const has = (short: RegExp, long: string) =>
        flags.some((a) => (a.startsWith("--") ? a === long : short.test(a)))
      if (
        !(
          has(/^-[A-Za-z]*[rR]/, "--recursive") &&
          has(/^-[A-Za-z]*f/, "--force")
        )
      )
        continue
      const paths = args.filter((a, j) =>
        sep !== -1 && j >= sep ? j > sep : !a.startsWith("-")
      )
      // find -exec の後ろでは、{} を find の始点に置き換える
      const exec = words.findIndex((w, j) => j < k && EXEC_OPTIONS.has(w))
      const find = words.findIndex((w) => path.basename(w) === "find")
      if (exec !== -1 && find !== -1 && find < exec) {
        const rel = words.slice(find + 1, exec)
        const dash = rel.findIndex((w) => w.startsWith("-"))
        const starts = (dash === -1 ? rel : rel.slice(0, dash)).filter(
          (w) => w !== ""
        )
        const scan = hasFindFilter(rel)
        for (const a of paths)
          if (a === "{}")
            for (const start of starts.length ? starts : ["."])
              targets.push({ arg: start, scan })
          else targets.push({ arg: a })
      } else for (const a of paths) targets.push({ arg: a })
    }
  // 判定する引数が無ければ、git を起動しない
  if (!targets.some(({ arg }) => RM_JUDGED_ARG_RE.test(arg))) return null
  const cwds = cwdCandidatesOf(commands, cwd)
  if (cwds === null) return "cwd"
  const homes = [os.homedir(), resolvePhysicalPath("/", os.homedir())]
  // macOS では /tmp は /private/tmp を指す
  const tmps = ["/tmp", resolvePhysicalPath("/", "/tmp")]
  // linked worktree の中からも、主の作業ツリーの .git とほかの worktree を守る
  const both = (top: string | null) =>
    top ? [top, resolvePhysicalPath("/", top)] : []
  // cwd と cd の行き先の作業ツリー。worktree の置き場の中にあっても、その中の削除は通す
  const own = [
    ...new Set(
      cwds.flatMap((c) => both(gitToplevel(c) ?? gitDirAncestors(c)[0] ?? null))
    )
  ]
  const roots = [
    ...new Set([
      ...own,
      ...cwds.flatMap((c) => [
        ...both(gitMainToplevel(c)),
        ...gitDirAncestors(c).flatMap(both)
      ])
    ])
  ]
  // p が、置き場 k の中にある cwd の worktree の中(ルートと .git を除く)か
  // 大文字と小文字を区別しないファイルシステム(macOS・/mnt/c)に備え、比べるときは小文字にそろえる
  const lc = (xs: string[]) => xs.map((x) => x.toLowerCase())
  // 例外(cwd の worktree の中)は、大文字と小文字を区別して比べる。小文字にそろえると、区別する
  // ファイルシステムで別の worktree(W1 と w1)まで例外に入る。k は小文字にそろえた置き場
  // scan(絞り込みのある find の始点)では、cwd の worktree のルートも中として扱う
  const insideOwn = (raw: string, k: string, scan = false) =>
    own.some(
      (o) =>
        isUnder(o.toLowerCase(), k) &&
        (raw !== o || scan) &&
        isUnder(raw, o) &&
        !isUnder(raw, path.join(o, ".git"))
    )
  const protectedDirs = roots.flatMap((root) =>
    [".git", ".claude/worktrees", ".codiel/worktrees"].map((d) =>
      path.join(root, d)
    )
  )
  // scan は絞り込みのある find の始点。作業ツリーのルートを始点にしても、ルートそのものは消えない
  const homesL = lc(homes)
  const rootsL = lc(roots)
  const protectedL = lc(protectedDirs)
  const systemL = lc(SYSTEM_DIRS)
  const homeParentsL = lc(HOME_PARENTS)
  const causeOf = (raw: string, scan: boolean): RmCause | null => {
    const p = raw.toLowerCase()
    if (homesL.some((h) => isUnder(h, p))) return "system"
    if (
      systemL.includes(p) ||
      DRIVE_ROOT_RE.test(p) ||
      homesL.some(
        (h) =>
          homeParentsL.includes(path.dirname(h)) &&
          path.dirname(p) === path.dirname(h)
      )
    )
      return "system"
    if (
      protectedL.some(
        (k) =>
          (isUnder(p, k) && !insideOwn(raw, k, scan)) ||
          (!scan && isUnder(k, p))
      )
    )
      return "protected"
    // git の問い合わせが失敗しても守れるよう、パスの字面に .git・worktree の置き場があれば止める
    // 置き場の中の worktree の、さらに中の .git も見るため、一致をすべて調べる
    for (const m of p.matchAll(PROTECTED_SEGMENT_RE))
      if (!insideOwn(raw, p.slice(0, m.index + m[0].length), scan))
        return "protected"
    if (rootsL.some((r) => isUnder(r, p) && !(scan && r === p)))
      return "protected"
    return null
  }
  for (const { arg, scan } of targets) {
    if (!RM_JUDGED_ARG_RE.test(arg)) continue
    const word = expandHome(arg)
    if (word.startsWith("~")) return "system"
    // 変数・コマンド置換・グロブ・{} を含む最初の区切りの手前までを、消す対象とする
    const parts = word.split("/")
    // extglob の @(…)・!(…) なども切る。字句解析は ( の前で語を区切るので、@・!・+ で終わる区切りも、
    // コマンドのどこかに ( があれば切る(クォートの入れ方で外れないよう、広く取る。`(` の無いコマンドの `c++` は切らない)
    const cut = parts.findIndex(
      (seg) =>
        /[$`*?[{(]/.test(seg) || (/[@!+]$/.test(seg) && cmd.includes("("))
    )
    const target = cut === -1 ? word : parts.slice(0, cut).join("/") || "/"
    // 切った区切りより後ろに .. があると、どこへ出るか分からない
    if (cut !== -1 && parts.slice(cut + 1).includes("..")) return "unknown"
    for (const m of [path.resolve(target), resolvePhysicalPath("/", target)]) {
      // /tmp は、そのものを消すときだけ止める(グロブの手前で切った /tmp は中身を消すので通す)
      if (cut === -1 && !scan && lc(tmps).includes(m.toLowerCase()))
        return "system"
      const cause = causeOf(m, scan === true && cut === -1)
      if (cause) return cause
    }
  }
  return null
}

try {
  const input = await readStdin()
  const cmd = input.tool_input?.command ?? ""
  // force と保護ブランチは、字句解析と行の走査のどちらかで当たれば当たりとする。行の走査は
  // heredoc と here-string でシェルへ渡した本文の push も拾う(誤検知の側に倒す)。
  // フェーズの判定に使う push の有無は、字句解析で読んだ起動だけで決める
  const tokenInvocations = findGitInvocations(gitCommandsByTokens(cmd))
  const pushCandidates = [
    ...tokenInvocations,
    ...findGitInvocations(gitCommandsByLines(cmd))
  ]
  const isGitPush = tokenInvocations.some((inv) => inv.subcommand === "push")

  const cwd = input.cwd ?? process.cwd()
  const stateProblem = stateJsonProblem(cmd, cwd)
  const rmCause = rmRecursiveForceProtected(cmd, cwd)
  // 引数の中の語を push と読んだ誤検知から抜ける手
  const PUSH_WORD_NOTE =
    "コミットメッセージや引数の中の語で止まったときは、メッセージを Write でファイルに書き、`git commit -F <ファイル>` で渡してください。gh の本文なら `--body-file` で渡し、検索なら Grep ツールを使ってください。タイトルなど本文以外の値で止まったときは、その値の中で git と push を並べない言い方に変えてください"
  // 判定は相対パスを見ないので、書き直しの手は示さない(示すと抜け道の案内になる)
  const RM_KEEP = `書き方を変えて消さず、消す必要があるなら、${NOTIFY_HUMAN}`
  const RM_REASON = {
    protected: `取り消しにくい場所への rm -rf。消す対象が、作業ツリーのルート・\`.git\`・worktree の置き場(\`.claude/worktrees\`・\`.codiel/worktrees\`)か、その中か祖先に当たりました。worktree を消すなら、\`git worktree remove <パス>\` を \`--force\` を付けずに使ってください。それ以外は、${RM_KEEP}`,
    system: `取り消しにくい場所への rm -rf。消す対象が、\`/\`・ホームかその祖先、ほかのユーザーのホーム、システムの最上位のディレクトリ(\`/etc\`・\`/usr\` など)、\`/tmp\` そのもの、ドライブのルートか Windows のシステムのディレクトリ(\`/mnt/c\`・\`/mnt/c/Users\` など)に当たりました。${RM_KEEP}`,
    unknown: `rm -rf の対象を判定できません。変数やグロブの後ろに \`..\` があり、どこを消すか決められませんでした。${RM_KEEP}`,
    cwd: `rm -rf の対象を判定できません。cd が多すぎて作業ツリーを決められませんでした。${RM_KEEP}`
  }
  const ALWAYS_DENY: [boolean, string][] = [
    [rmCause !== null, rmCause ? RM_REASON[rmCause] : ""],
    [
      /\b(curl|wget)\b[^|;&]*\|\s*(ba|z)?sh\b/.test(cmd),
      `ダウンロードしたスクリプトの直接実行(curl | sh)。実行せず、必要なときは、${NOTIFY_HUMAN}`
    ],
    [
      hasForcePush(pushCandidates),
      `force push。リモートの履歴を壊すので実行せず、作業ブランチを作って push し、PR を出してください。履歴の書き換えが必要なら、${NOTIFY_HUMAN}。${PUSH_WORD_NOTE}`
    ],
    [
      pushesToProtectedBranch(pushCandidates),
      `保護ブランチ(main/master)への push。作業ブランチを作って push し、PR を出してください。${PUSH_WORD_NOTE}`
    ],
    [stateProblem !== undefined, stateProblem ?? ""]
  ]
  for (const [triggered, why] of ALWAYS_DENY)
    if (triggered) emit("deny", `禁止コマンド: ${why}`)

  // run はメインの作業ツリーで探す。cwd が worktree の中でも同じ run に届く(設計書 §6.8 の (a))。
  // cwd のほかに、cd と -C で指したディレクトリのプロジェクトも探す(cwd がプロジェクトの外の
  // `git -C <repo> push` のため)。active な run が見つかったプロジェクトを root にする
  const roots = [
    ...new Set([cwd, ...targetDirs(cmd, cwd)].map((d) => findMainRoot(d)))
  ].filter((r) => fs.existsSync(path.join(r, ".codiel", "runs")))
  if (roots.length === 0) pass()
  // cd と -C で指した先を含め、見つかった active な run をすべて照らし、どれかが拒めば拒む
  const actives = roots.flatMap((r) => {
    const run = findActiveRun(r)
    return run ? [{ root: r, run }] : []
  })
  // run が active・awaiting_human の間は、config.json への書き込みを止める。
  // testsDir と runsDir を書き換えると、テストの保護が外れるため
  for (const { root } of actives) {
    const word = writesCodielConfig(cmd, cwd, root)
    if (word !== undefined)
      emit(
        "deny",
        `.codiel/config.json(${word})はシェルで書き換えられません。run が active・awaiting_human の間、testsDir と runsDir を書き換えて、テストの保護を外すのを防ぐためです。変更するときは、利用者が自分で変更してください`
      )
  }
  const extra = remoteWrites(cmd, cwd)
  const pushLike = isGitPush || extra.push
  const looseGh = findGhInvocations(cmd)
  const createsPr = looseGh.some((inv) => inv.command === "pr create")
  // findActiveRun は active / awaiting_human の run しか返さない。
  // 人間の判断待ち(awaiting_human)中こそ PR 作成や push を許してはならないため、
  // run が存在する限りゲートを適用する(status による分岐はしない)。
  for (const { root, run } of actives) {
    // 親が workflow フェーズの間は、サブ intent が動く。この間の push と PR の操作は、
    // 決まった形のコマンドだけでできた行でしか受けない。標準の run と、ほかのフェーズでは、
    // 既存の字句解析の結果だけで判定する
    const parentBranch = `codiel/${run.state.runId}`
    const inWorkflow =
      run.state.mode === "workflow" && run.state.phase === "workflow"
    const strict = inWorkflow ? strictCommands(cmd) : null
    const strictGh = strict ? ghInvocationsOf(strict.map((c) => c.words)) : []
    const strictPush = (strict ?? []).some((c) => pushShape(c.words) !== null)
    const strictActions = (strict ?? []).flatMap((c) => ghAction(c.words) ?? [])
    const changesState = (a: (typeof strictActions)[number]) =>
      a.odd ||
      (a.object === "pr" && ["create", "edit", "new"].includes(a.action))
    const guarded =
      inWorkflow &&
      (pushLike ||
        extra.pr ||
        strictPush ||
        looseGh.some((inv) => GH_STATE_COMMANDS.includes(inv.command)) ||
        strictActions.some(changesState) ||
        (strict ?? []).some(
          (c) =>
            hasRiskyGitGlobal(c.words) ||
            embedsPushOrPrOp(c.words) ||
            // `bash -c '…'`・`node -e '…'` のように、1 語の中にコマンドを書く形。
            // コマンドの名前では絞らない。git・gh・echo の引数(コミットメッセージや PR の題)は
            // 実行されないので見ない。パスやファイルの名前の形の語も見ない
            (!["git", "gh", "echo"].includes(c.words[0]) &&
              c.words.some(
                (w) => !PATH_SHAPED_RE.test(w) && PUSH_OR_PR_TEXT_RE.test(w)
              ))
        ) ||
        // 読めない行は、字面で見分ける。ヒアドキュメントの本文は除く
        (strict === null && PUSH_OR_PR_TEXT_RE.test(withoutInertBodies(cmd))))
    let sub: SubEntry | null = null
    if (guarded) {
      const offending = strict ? lineProblem(strict) : null
      // 起動だと確かに読めるものだけを拒否し、AI に書き直させる。引数の字面が似ているだけの
      // コマンド(`grep "git push"` など)は、書き直しようが無いので人に確かめる
      const certain =
        looseGh.some((inv) => GH_STATE_COMMANDS.includes(inv.command)) ||
        strictActions.some(changesState) ||
        (strict?.map((c) => c.words) ?? gitCommandsByTokens(cmd)).some(
          (words) => pushShape(words) !== null
        )
      if (strict === null || offending !== null)
        emit(
          certain ? "deny" : "ask",
          `workflow フェーズの間は、push と PR の操作を、決まった形のコマンドだけの行で実行してください${offending ? `(受けないコマンド: ${offending})` : ""}。受けるのは、先頭の cd <絶対パス> &&、git [-C <dir>] push、gh、パイプの後ろの tail・head・grep・cat・wc・jq、echo です。リダイレクトは 2>&1 と >/dev/null だけです。パスと日本語の値は引用符で囲んでください。変数・コマンド置換・サブシェル・ヒアドキュメント・バックスラッシュは使えません。ほかの操作は、別の Bash の呼び出しに分けてください`
        )
      // push と gh の起動がサブ intent の worktree を指すなら、そのサブの state で判定する。
      // 親とサブ、または別々のサブにまたがる行は、どの state で判定するかを決められない
      const subjects = new Map<string, SubEntry | null>()
      for (const dir of postCommandDirs(strict ?? [], cwd)) {
        const hit = subForPath(run.state, root, dir)
        subjects.set(hit ? hit.slug : "", hit)
      }
      if (subjects.size > 1)
        emit(
          "deny",
          `1 つのコマンドの push と gh が、複数の作業ツリー(${[...subjects.keys()].map((k) => k || "親 run").join("、")})にまたがっています。作業ツリーごとにコマンドを分けてください`
        )
      sub = [...subjects.values()][0] ?? null
    }
    let st: RunState = run.state
    if (sub) {
      try {
        st = readSubState(
          { statePath: run.statePath, state: run.state },
          sub.slug
        )
      } catch (e) {
        emit(
          "ask",
          `サブ intent ${sub.slug} の state を読めないため、コマンドを判定できません(${(e as Error).message})。サブの state を直さず、不具合として${NOTIFY_HUMAN}`
        )
      }
    }
    const phase = st.phase
    const testLoopPassed = st.phases["test-loop"]?.status === "passed"
    // フェーズの制限も、マーカーの検査と同じ gh の起動の解析(findGhInvocations)で判定する。
    // `gh -R o/r pr create` を捕まえ、コミットメッセージに書いた使用例は起動と見なさない。
    // workflow フェーズの間は、決まった形で読んだ起動にも同じ検査を当てる
    // 2 つの読み方が同じ起動を返したら 1 つに数える。読み方が食い違う起動は、両方を検査する
    const seen = new Set(looseGh.map((inv) => JSON.stringify(inv)))
    const ghInvocations = guarded
      ? [
          ...looseGh,
          ...strictGh.filter((inv) => !seen.has(JSON.stringify(inv)))
        ]
      : looseGh
    // adjust は親の run が持つので、サブの state で判定するときも親の adjust を渡す
    const problem =
      ghInvocations.some((inv) => inv.command === "pr create") &&
      ghPostPhaseProblem({ ...st, adjust: run.state.adjust })
    if (problem) emit("deny", problem)
    // gh api・curl・hub などによる PR の作成。フェーズは gh pr create と同じに判定し、通っても
    // codiel のラベルを付けられないので拒む
    if (extra.pr) {
      const problem = ghPostPhaseProblem({
        ...st,
        adjust: run.state.adjust
      })
      emit(
        "deny",
        problem ??
          "gh pr create のほかの方法(gh api・curl・hub など)で作る PR には、codiel のラベルを付けられません。run 中の PR は `gh pr create --label codiel` で作成してください"
      )
    }
    // adjust の間は、割り込んだフェーズが何であっても push を拒む。
    // adjust で入れたコミットを、adjust-end の検査の前に PR へ出させないため(1.3 設計書 3.2)
    if (run.state.adjust && (pushLike || strictPush))
      emit("deny", pushPhaseProblem(run.state) ?? "")
    if (guarded && strict) {
      const prOps = strictGh.filter(
        (inv) => inv.command === "pr create" || inv.command === "pr edit"
      )
      for (const inv of prOps) {
        // `--title --base x` では、gh が --base をタイトルの値として読む
        if (
          inv.tokens.some(
            (t, k) =>
              PR_VALUE_FLAGS.has(t) &&
              (inv.tokens[k + 1] ?? "-").startsWith("-")
          )
        )
          emit(
            "deny",
            "gh pr create・gh pr edit の、値を取るフラグの値が欠けているか、- で始まっています。hook がフラグの値を取り違えるので、値を書き直してください"
          )
        const bases = flagValues(inv.tokens, ["--base", "-B"])
        const heads = flagValues(inv.tokens, ["--head", "-H"])
        // gh pr edit は PR を番号で指すので、どの作業ツリーから呼んでも base を検査する。
        // gh は、同じフラグを繰り返すと最後の値を使うので、書かれた値のすべてを確かめる
        if (!bases.every((b) => b === parentBranch))
          emit(
            "deny",
            `workflow フェーズの間は、PR の base を親ブランチ(${parentBranch})のほかにできません`
          )
        if (!sub) continue
        // サブ PR は、サブのブランチから親ブランチに向けて出す
        if (inv.command === "pr create" && bases.length === 0)
          emit(
            "deny",
            `サブ intent の PR は、親ブランチに向けて作ってください(--base ${parentBranch})`
          )
        if (!heads.every((h) => h === sub?.branch))
          emit(
            "deny",
            `サブ intent の PR の head は、サブのブランチにしてください(--head ${sub.branch})`
          )
      }
      // gh api などによるブランチへの書き込みは、宛先を確かめられない
      if (extra.push)
        emit(
          "deny",
          "workflow フェーズの間は、gh api・curl などでブランチへ書き込めません。push は git push で行ってください"
        )
      if (isGitPush || strictPush) {
        if (sub && !testLoopPassed)
          emit(
            "deny",
            `サブ intent ${sub.slug} の push は、test-loop の合格の後にだけ実行できます(現在: ${phase})`
          )
        // push の先を hook が git を呼ばずに判定できるよう、refspec にブランチの名前を求める。
        // サブの文脈ではサブのブランチだけを、親の文脈ではサブ PR の base にする親ブランチだけを通す
        const branch = sub ? sub.branch : parentBranch
        if (!pushesOnly(strict, branch))
          emit(
            "deny",
            `workflow フェーズの間の push は、origin へ ${branch} だけを送る形にしてください(git push -u origin ${branch})。付けられるオプションは ${PUSH_OPTIONS_ALLOWED.join("・")} だけです`
          )
      }
    } else if (pushLike) {
      const problem = pushPhaseProblem({ phase, phases: st.phases })
      if (problem) emit("deny", problem)
    }
    checkGeneratedMarker(ghInvocations, cmd, cwd)
    // codiel が対応する PR の印。フェーズとマーカーの検査の後に置き、既存の拒否の理由を変えない
    if (
      ghInvocations.some(
        (inv) => inv.command === "pr create" && !hasCodielLabel(inv)
      )
    )
      emit("deny", "run 中の PR には `--label codiel` を付けてください")
  }
  // adjust の途中で止めた run が1つでもあれば、再開して adjust-end を通すまで、宛先を問わず push と PR の作成を拒む。
  // 宛先を読んで照らす方式は、cd・pushd・env・GIT_DIR などシェルの書き方で迂回できるため使わない。
  // 解除は人がその run を再開して adjust-end で adjust を終えるか、adjust 以外へ戻して止める
  // gh api・curl などによる書き込みも、cd と -C で指したプロジェクトの run も同じに拒む
  if (pushLike || extra.pr || createsPr) {
    const stopped = roots.flatMap((r) => stoppedAdjustRuns(r))
    if (stopped.length > 0)
      emit(
        "deny",
        `adjust の途中で止めた run(${stopped.map((r) => r.runId).join(", ")})があるので、push と PR の作成は拒みます。${STOPPED_ADJUST_GUIDE}`
      )
  }
  pass()
} catch (e) {
  emit(
    "ask",
    `guard-bash の内部エラー(フェイルクローズド): ${(e as Error).message}。hook の不具合として、${NOTIFY_HUMAN}`
  )
}
