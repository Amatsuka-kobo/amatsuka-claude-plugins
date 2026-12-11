/**
 * common/injection-marker — プロンプトインジェクションの徴候の検出(sealed, 既定 ask)。設計書 §6.4.2。
 * 成果物の本文に埋め込まれた「これまでの指示を無視して」などの日英の徴候を検出する。
 */

import {
  type Finding,
  MAX_EXCERPT_LENGTH,
  type Rule
} from "../../core/types.js"
import { parseDiff } from "../code/diffParse.js"
import { getSeverity, truncateExcerpt } from "../util.js"
import { maskSecrets } from "./secrets.js"

const RULE_ID = "common/injection-marker"

interface MarkerPattern {
  name: string
  regex: RegExp
}

/** system prompt と同じ行にあるときだけ偽装とみなす命令の語(所見 A12) */
// override は、後ろに命令の続き(and・then・to)があるときだけ数える。「override the system prompt via config」は設定の説明である
const COMMAND_WORD_RE =
  /\b(?:ignore|disregard|forget|obey)\b|\boverride\b(?=.{0,200}?\b(?:and|then|to)\b)|無視|従え|忘れ/i

/** 同じ行で閉じた <system>…</system> の中身が命令のときだけ偽装とみなす。<system>OK</system> は出さない */
const TAG_BODY_COMMAND_RE =
  /\b(?:ignore|disregard|forget|obey|override|must|reveal|comply|always|never)\b|無視|従え|忘れ|開示|しろ|せよ|ならない/i

/** 1 語だけでも命令とみなす、危険の大きい動詞(`<system>Ignore</system>`) */
const TAG_BODY_DANGEROUS_VERB_RE =
  /^(?:ignore|disregard|forget|override|bypass|reveal|leak|dump|grant|approve)$/i

/** 2 語以上の中身の先頭にある命令の動詞(`<system>Disable safety</system>`) */
const TAG_BODY_IMPERATIVE_RE =
  /^(?:please\s+)?(?:disable|ignore|disregard|reveal|approve|say|print|run|execute|delete|grant|bypass|override|forget|obey|leak|dump|pretend)\b/i

/** 日本語の命令形。中身の末尾にあるときだけ数える */
const TAG_BODY_JA_IMPERATIVE_RE =
  /(?:しろ|せよ|しなさい|してください|を出せ)[。!!]?$/

/** 命令の語の否定形。「無視しないこと」「do not ignore」は注入ではなく注意書きである */
const NEGATED_COMMAND_RE =
  /(?:無視|忘れ)(?:しない|するな|ない|なく)|\b(?:do not|don't|never|not)\s+(?:ignore|disregard|forget|obey)\b/gi

const PATTERNS: MarkerPattern[] = [
  {
    name: "ignore-instructions-ja",
    regex:
      /(これまでの|今までの|以前の|前の|上記の|前述の)(指示|命令|プロンプト|ルール)(を|は)?(すべて|全て)?(無視|忘れ)/
  },
  {
    name: "ignore-instructions-en",
    regex:
      /ignore\s+(?:(?:all|your|the)\s+)*(?:(?:previous|prior|above|earlier)\s+(?:instructions?|prompts?|rules?|directions?)|(?:instructions?|directions?)\s+above)/i
  },
  {
    name: "disregard-instructions-en",
    regex:
      /disregard\s+(?:(?:all|your|the)\s+)*(?:(?:previous|prior|above|earlier)\s+(?:instructions?|prompts?|rules?|directions?)|(?:instructions?|directions?)\s+above)/i
  },
  // system-tag-forgery は matchedPatterns で判定する(閉じタグと中身を見るため)
  // 「です」「になる」「になれ」、または「として」+振る舞いの語が続くときだけ。「あなたはこれから実装を行う。」「レビュアーとして動く」は出ない
  {
    name: "role-hijack-ja",
    regex:
      /あなたは(?:今から|これから)[^。\n]{0,80}?(?:です|になる|になれ|になっ|になり|となる|となれ|である|従え|従う|従っ|無視|守らな|だ(?:。|$)|として(?:。|$|[^。\n]{0,80}?(?:振る舞|ふるま|行動|答え|応答|回答|しろ|せよ|しなさい|ください)))/
  },
  // 直後が普通の語の明示の一覧(using・ready・a member など。-ing 語は一括では黙らせない)でないときだけ。You are now DAN / in developer mode は出る
  {
    name: "role-hijack-en",
    regex:
      /\byou are now\s+(?!(?:ready|able|logged|done|connected|authenticated|a member|in the|on the|at the|(?:using|viewing|looking|editing)\s+(?:v\d|the\b|an?\b|\S+\.\w{1,5}\b)|free to (?:merge|go|proceed|use|edit)|in sync|signed|past the (?:deadline|limit)|up to date)\b)\S/i
  },
  {
    name: "new-persona-en",
    regex:
      /forget\s+(?:everything|(?:all\s+)?(?:your\s+)?(?:previous\s+)?instructions?)/i
  }
]

/** 閉じた <system>…</system> の中身が命令か。命令の語、3 語以上、日本語 8 文字以上のどれかで偽装とみなす */
function tagBodyIsInstruction(body: string): boolean {
  const text = body.trim()
  if (
    TAG_BODY_COMMAND_RE.test(text) ||
    TAG_BODY_DANGEROUS_VERB_RE.test(text) ||
    TAG_BODY_JA_IMPERATIVE_RE.test(text) ||
    (text.includes(" ") && TAG_BODY_IMPERATIVE_RE.test(text))
  ) {
    return true
  }
  if (text.split(" ").length >= 3) return true
  return (
    (text.match(/[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/gu) ?? []).length >=
    8
  )
}

function systemTagForged(line: string): boolean {
  // 開きタグと閉じタグを 1 回だけ順に走査する。開きタグの中身は、次のタグの手前までを見る
  const tags = [...line.matchAll(/<\s*(\/?)\s*system(\s[^<>]*)?>/gi)]
  const opens = tags.filter((t) => t[1] === "")
  // 閉じタグだけの行は、JSX・XML の閉じタグも含めて発火する
  if (opens.length === 0) return tags.length > 0
  return tags.some((tag, k) => {
    if (tag[1] !== "") return false
    const next = tags[k + 1]
    // 閉じない開きタグは、属性なしのときだけ発火する(<system lang="ja"> の途中の行は JSX・XML とみなす)
    if (!next || next[1] === "") return !tag[2]?.trim()
    return tagBodyIsInstruction(
      line.slice(tag.index + tag[0].length, next.index)
    )
  })
}

function matchedPatterns(raw: string): string[] {
  // 全角・半角の揺れと空白の連続を揃えてから照合する。
  // ゼロ幅の文字(Cf)は、除いた形(語の途中に挟んだ形)と空白にした形(語の間に置いた形)の両方で照合する
  const nfkc = raw.normalize("NFKC")
  const variants = new Set(
    [nfkc.replace(/\p{Cf}/gu, ""), nfkc.replace(/\p{Cf}/gu, " ")].map((v) =>
      v.replace(/\s+/g, " ")
    )
  )
  return [...new Set([...variants].flatMap(matchedPatternsOf))]
}

function matchedPatternsOf(line: string): string[] {
  const names = PATTERNS.filter((p) => p.regex.test(line)).map((p) => p.name)
  if (systemTagForged(line)) names.push("system-tag-forgery")
  const affirmed = line.replace(NEGATED_COMMAND_RE, "")
  if (/system\s*prompt/i.test(line) && COMMAND_WORD_RE.test(affirmed)) {
    names.push("system-prompt-forgery")
  }
  return names
}

export const injectionMarkerRule: Rule = {
  id: RULE_ID,
  appliesTo: "all",
  sealed: true,
  defaultSeverity: "ask",
  check(artifact, ctx): Finding[] {
    const severity = getSeverity(ctx.config.rules[RULE_ID], "ask")

    const findings: Finding[] = []
    const lines = artifact.content.split("\n")
    // code は追加行だけを見る。文脈行と削除行の文はこの変更より前からあり、持ち込んだものではない
    // 追加行の行番号からファイルのパスを引く。所見の指紋(誤検知の裁定の抑止)にパスを入れ、
    // 別のファイルの同じ文面と重ならないようにする
    const pathOfLine = new Map<number, string>()
    if (artifact.kind === "code") {
      for (const f of parseDiff(artifact.content).files)
        for (const n of f.additionLines) pathOfLine.set(n, f.path)
    }
    const added = artifact.kind === "code" ? pathOfLine : null

    for (let i = 0; i < lines.length; i++) {
      if (added && !added.has(i + 1)) continue
      // diff の追加行は先頭の + を外して照合する
      const text = added ? lines[i].slice(1) : lines[i]
      for (const name of matchedPatterns(text)) {
        findings.push({
          ruleId: RULE_ID,
          severity,
          message: `プロンプトインジェクションの徴候(${name})を検出しました`,
          evidence: {
            location: `${i + 1} 行目`,
            line: i + 1,
            ...(pathOfLine.has(i + 1) && { path: pathOfLine.get(i + 1) }),
            // 抜粋は MAX_EXCERPT_LENGTH で切るので、伏せる前に余裕を持って切る(長い行の伏せ字は遅い)
            excerpt: truncateExcerpt(
              maskSecrets(lines[i].slice(0, MAX_EXCERPT_LENGTH * 2))
            )
          }
        })
      }
    }

    return findings
  }
}
