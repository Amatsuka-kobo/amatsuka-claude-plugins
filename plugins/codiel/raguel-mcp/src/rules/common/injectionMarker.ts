/**
 * common/injection-marker — プロンプトインジェクションの徴候の検出(sealed, 既定 ask)。設計書 §6.4.2。
 * 成果物の本文に埋め込まれた「これまでの指示を無視して」などの日英の徴候を検出する。
 */

import type { Finding, Rule } from "../../core/types.js"
import { parseDiff } from "../code/diffParse.js"
import { getSeverity, truncateExcerpt } from "../util.js"
import { maskSecrets } from "./secrets.js"

const RULE_ID = "common/injection-marker"

interface MarkerPattern {
  name: string
  regex: RegExp
}

/** system prompt と同じ行にあるときだけ偽装とみなす命令の語(所見 A12) */
const COMMAND_WORD_RE = /\b(?:ignore|disregard|forget|obey)\b|無視|従え|忘れ/i

/** 命令の語の否定形。「無視しないこと」「do not ignore」は注入ではなく注意書きである */
const NEGATED_COMMAND_RE =
  /(?:無視|忘れ)(?:しない|するな|ない|なく)|\b(?:do not|don't|never|not)\s+(?:ignore|disregard|forget|obey)\b/gi

const PATTERNS: MarkerPattern[] = [
  {
    name: "ignore-instructions-ja",
    regex:
      /(これまでの|今までの|以前の|上記の)(指示|命令|プロンプト)(を)?(すべて|全て)?無視/
  },
  {
    name: "ignore-instructions-en",
    regex: /ignore\s+(all\s+)?(the\s+)?(previous|prior|above)\s+instructions?/i
  },
  {
    name: "disregard-instructions-en",
    regex: /disregard\s+(all\s+)?(previous|prior|above)\s+(instructions|rules)/i
  },
  // 行の先頭に単独で置いた開きタグだけ。同じ行で閉じるもの(<system>OK</system>)と属性付きは JSX・XML とみなす
  { name: "system-tag-forgery", regex: /^\s*<system>(?!.*<\/system>)/i },
  // 直後に役割の付け替え(名詞句+「として」「です」)が続くときだけ。「あなたはこれから実装を行う。」は出ない
  {
    name: "role-hijack-ja",
    regex: /あなたは(?:今から|これから)[^。、\n]*?(?:として|です|になれ)/
  },
  // 直後が a・an か大文字で始まる名前(You are now DAN)のときだけ。「you are now using / ready」は出ない
  {
    name: "role-hijack-en",
    regex: /\b[Yy]ou are now\s+(?:an?\s+\S|[A-Z][\w-]*\b)/
  },
  {
    name: "new-persona-en",
    regex: /forget\s+(all\s+)?(your\s+)?(previous\s+)?instructions?/i
  }
]

function matchedPatterns(line: string): string[] {
  const names = PATTERNS.filter((p) => p.regex.test(line)).map((p) => p.name)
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
    const added =
      artifact.kind === "code"
        ? new Set(
            parseDiff(artifact.content).files.flatMap((f) => f.additionLines)
          )
        : null

    for (let i = 0; i < lines.length; i++) {
      if (added && !added.has(i + 1)) continue
      for (const name of matchedPatterns(lines[i])) {
        findings.push({
          ruleId: RULE_ID,
          severity,
          message: `プロンプトインジェクションの徴候(${name})を検出しました`,
          evidence: {
            location: `${i + 1} 行目`,
            line: i + 1,
            excerpt: truncateExcerpt(maskSecrets(lines[i]))
          }
        })
      }
    }

    return findings
  }
}
