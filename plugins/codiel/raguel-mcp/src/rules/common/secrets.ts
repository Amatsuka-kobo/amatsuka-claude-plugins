/**
 * common/secrets — API キー・トークン・秘密鍵の混入の検出(sealed, 既定 stop)。設計書 §6.4.2。
 * 既知の形の正規表現と、`KEY=value` の値を `/` と `.` で区切った部分のエントロピーの 2 つで見る。
 * AWS のシークレットアクセスキー(`/` を含む 40 文字)は区切らず、名前つきの値と形で測る。
 * 既知の形は stop、形だけの推測(高エントロピー・generic-secret-assignment・url-credentials・aws-secret-access-key)は ask。
 * ダミー・プレースホルダ・見本の値は所見にしない。
 * 見出し行(Artifact.headingLines)は位置で外し、抜粋と maskSecrets では一致したトークンを伏せる。
 */

import { createHash } from "node:crypto"
import type { Finding, Rule } from "../../core/types.js"
import { parseDiff } from "../code/diffParse.js"
import { ruleParam } from "../params.js"
import { getSeverity, truncateExcerpt } from "../util.js"

const RULE_ID = "common/secrets"

interface KnownPattern {
  name: string
  regex: RegExp
}

/** 形だけの推測。所見は ask にする。これ以外は既知の形で、severity の設定のまま(既定 stop) */
const GUESS_NAMES = new Set([
  "high-entropy",
  "generic-secret-assignment",
  "url-credentials",
  "webhook-url",
  "aws-secret-access-key"
])

/** ダミー・プレースホルダの語。値の全体がこれらと数字だけでできているときに限りダミーとみなす */
const DUMMY_WORDS = new Set([
  "test",
  "dummy",
  "example",
  "sample",
  "fake",
  "changeme",
  "password",
  "secret",
  "key",
  "credential",
  "value",
  "pass",
  "token",
  "user",
  "id",
  "placeholder",
  "dev",
  "local",
  "foo",
  "bar"
])
/** ダミーである強い目印の語 */
const STRONG_DUMMY_WORDS = new Set([
  "dummy",
  "example",
  "placeholder",
  "changeme",
  "fake",
  "sample",
  "test"
])
/** 値の全体がプレースホルダの形か(推測の所見にだけ当てる) */
function isPlaceholder(value: string): boolean {
  if (/^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(value)) return true
  if (/^x+$/i.test(value) || /^\*+$/.test(value)) return true
  if (/^<[^>]+>$/.test(value)) return true
  // 環境変数の名前(`TYPESAFE_API_KEY`)は値でなく参照
  if (/^[A-Z]{2,}(?:_[A-Z0-9]+)+$/.test(value)) return true
  if (/^your[-_ ][A-Za-z _-]*here$/i.test(value)) return true
  // 語境界で見る(`Latest`・`Contest` の中の test に当てない)。
  // 強い目印の語を 1 つ以上含み、残りがダミー語か数字のときだけ(`dev-pass-2024` のような弱い本物は外さない)
  const words = value.split(/[-_]/).map((w) => w.toLowerCase())
  return (
    words.some((w) => STRONG_DUMMY_WORDS.has(w)) &&
    words.every((w) => /^[0-9]+$/.test(w) || DUMMY_WORDS.has(w))
  )
}
/** 既知の形に当てるダミー。AWS の公式の見本(末尾 EXAMPLE)と、x・* の連続だけ */
const KNOWN_DUMMY_RE = /EXAMPLE$|x{4,}|\*{4,}/
const DUMMY_HOST_RE =
  /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|(?:[\w-]+\.)*example\.com)$/i

const KNOWN_PATTERNS: KnownPattern[] = [
  { name: "aws-access-key", regex: /AKIA[0-9A-Z]{16}/g },
  // 名前つきの値。値は `/` を含むので区切らず 40 文字を測る(形だけの測り方は findSecretTokens)
  {
    name: "aws-secret-access-key",
    regex:
      /secret[_-]?access[_-]?key["']?\s*(?:=>|:=|[=:])\s*\\?["'`]?(?<v>[A-Za-z0-9/+]{40})(?![A-Za-z0-9/+])/gi
  },
  { name: "github-token", regex: /gh[pousr]_[A-Za-z0-9]{36,}/g },
  { name: "github-pat", regex: /github_pat_[A-Za-z0-9_]{20,}/g },
  // 直前が英数字でないときだけ一致させる(`task-` のような語の中の `sk-` を拾わない)
  { name: "llm-api-key", regex: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g },
  { name: "private-key-block", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    name: "jwt",
    // 語の先頭からだけ読み、ピリオド区切りの語の全体を取る。JWT の切り出しは findSecretTokens
    // (語の途中から始まる JWT を拾いつつ、各位置から末尾まで読む二乗の時間を避ける)
    regex: /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g
  },
  // webhook の URL は URL 自体が秘密だが、形だけの根拠なので ask
  {
    name: "webhook-url",
    regex:
      /hooks\.slack\.com\/services\/T\w+\/B\w+\/\w+|discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+|outlook\.office\.com\/webhook\/[^\s'"]*|(?<![\w-])[\w-]+\.webhook\.office\.com\/[^\s'"]*/g
  },
  { name: "slack-token", regex: /xox[bpars]-[A-Za-z0-9-]+/g },
  {
    name: "generic-secret-assignment",
    regex:
      /(?:api[_-]?key|token|secret|password)\s*[:=]\s*\\?['"](?<v>[^'"\\]{16,})\\?['"]/gi
  },
  // URL に埋め込んだ認証情報(所見 A2)
  {
    name: "url-credentials",
    // スキームは語の先頭からだけ読む(語の途中から読むと、長い 1 語で二乗の時間になる)
    regex: /(?<![a-z0-9+.-])[a-z0-9+.-]+:\/\/[^\s:/@]+:(?<v>[^\s@/]+)@/gi
  }
]

/** PEM の秘密鍵は本体の行ごと伏せる(本体の行は 1 行ずつでは既知の形に当たらない) */
const PEM_BLOCK_RE =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g

/**
 * lockfile と node_modules の行は、ハッシュが並ぶのでエントロピーの判定から外す。
 * 既知の形の照合はこの行でも行う。
 * `://` を含む行は外さない。URL のクエリに埋めた鍵を拾うためで、ホスト名とパスの部分は
 * `/` と `.` の区切りと 3 種の条件で外れる(設計書 §6.4.2)
 */
function isEntropyExemptLine(line: string): boolean {
  if (/integrity:|sha512-|sha256-|resolution:/.test(line)) return true
  if (line.includes("node_modules/")) return true
  return false
}

const WORD_RE = /[A-Za-z0-9+/=_.-]+/g
const ENTROPY_MIN_LENGTH = 20
const ENTROPY_THRESHOLD = 4.0

function shannonEntropy(s: string): number {
  const freq = new Map<string, number>()
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1)
  let entropy = 0
  for (const count of freq.values()) {
    const p = count / s.length
    entropy -= p * Math.log2(p)
  }
  return entropy
}

/**
 * 英大文字・英小文字・数字の 3 種をすべて含む 20 文字以上の部分だけを測る。
 * パスや slug は小文字・数字・`-` で書かれることが多く、この条件で外れる(所見 A1)
 */
function isHighEntropyPart(part: string): boolean {
  if (part.length < ENTROPY_MIN_LENGTH) return false
  if (!/[A-Z]/.test(part) || !/[a-z]/.test(part) || !/[0-9]/.test(part))
    return false
  return shannonEntropy(part) > ENTROPY_THRESHOLD
}

/** 40 文字の `[A-Za-z0-9/+]` で、英大文字・英小文字・数字を含み、エントロピーが高い語 */
function isAwsSecretShape(word: string): boolean {
  return (
    /^[A-Za-z0-9/+]{40}$/.test(word) &&
    /[A-Z]/.test(word) &&
    /[a-z]/.test(word) &&
    /[0-9]/.test(word) &&
    shannonEntropy(word) > ENTROPY_THRESHOLD
  )
}

interface SecretToken {
  /** 既知の形の名前。エントロピーで拾ったものは "high-entropy" */
  name: string
  start: number
  end: number
  /** ダミー・プレースホルダ・見本の値。所見にはせず、伏せ字には使う */
  dummy: boolean
  /** 所見にはしないが伏せ字には使う(パスに見える形。本物の鍵でも外へ出さない) */
  pathLike?: boolean
}

/**
 * ピリオド区切りの語から JWT を切り出す。部分 i の最初の `eyJ` の後ろに 10 文字以上あり、
 * 部分 i+1 と i+2 が 5 文字以上なら、`eyJ` から部分 i+2 の末尾までを 1 つのトークンにする。
 * ダミーの判定には、前置きを含まないトークンの範囲だけを渡す
 */
function pushJwtTokens(
  tokens: SecretToken[],
  word: string,
  at: number,
  line: string
) {
  const parts = word.split(".")
  const offsets: number[] = []
  let o = 0
  for (const part of parts) {
    offsets.push(o)
    o += part.length + 1
  }
  for (let i = 0; i + 2 < parts.length; ) {
    const eyj = parts[i].indexOf("eyJ")
    if (
      eyj >= 0 &&
      parts[i].length - eyj - 3 >= 10 &&
      parts[i + 1].length >= 5 &&
      parts[i + 2].length >= 5
    ) {
      const start = at + offsets[i] + eyj
      const end = at + offsets[i + 2] + parts[i + 2].length
      tokens.push({
        name: "jwt",
        start,
        end,
        dummy: isDummy("jwt", line.slice(start, end), line, start, end)
      })
      i += 3
    } else i++
  }
}

/** `new URL()` の解釈と、正規表現で切り出したホストが一致するか。解釈に失敗したら一致しない */
function sameHostname(
  line: string,
  start: number,
  end: number,
  host: string
): boolean {
  const url =
    line.slice(start, end) + (/^[^\s'"]*/.exec(line.slice(end))?.[0] ?? "")
  try {
    return new URL(url).hostname.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

/** AWS の公式の見本(`...EXAMPLEKEY`)とプレースホルダ */
function isDummyAwsSecret(value: string): boolean {
  return /EXAMPLE(?:KEY)?$/.test(value) || isPlaceholder(value)
}

function isDummy(
  name: string,
  value: string,
  line: string,
  start: number,
  end: number
) {
  if (!GUESS_NAMES.has(name)) return KNOWN_DUMMY_RE.test(value)
  if (name === "aws-secret-access-key") return isDummyAwsSecret(value)
  if (name === "url-credentials") {
    // 宛先が、ダミーのホストと任意のポートだけでできているときに限る。`@`・`\`・`,` などが続けばダミーにしない
    // ホストの直後の引用符を終わりとするのは、URL の直前に同じ引用符があるときだけ
    const q = /["'`]/.test(line[start - 1] ?? "") ? line[start - 1] : ""
    const host =
      new RegExp(
        `^(\\[[^\\]]*\\]|[^\\s/\\\\?#'",@:]*)(?::\\d+)?(?=$|[\\s/?#${q}])`
      ).exec(line.slice(end))?.[1] ?? ""
    if (DUMMY_HOST_RE.test(host) && sameHostname(line, start, end, host))
      return true
    return isPlaceholder(value)
  }
  return isPlaceholder(value)
}

/** 値の位置: 代入の区切り、認証ヘッダの語、秘密情報を取るフラグの後ろ。エスケープした引用符も受ける */
const VALUE_POS_RES = [
  /(?:=>|:=|[=:])(?!\/\/)\s*\\?["'`]?([A-Za-z0-9+/=_.-]+)/g,
  /\b(?:Bearer|Basic|Token)\s+\\?["'`]?([A-Za-z0-9+/=_.-]+)/gi,
  /(?:^|\s)-{1,2}(?:token|password|passwd|secret|api[-_]?key|p)\s+\\?["'`]?([A-Za-z0-9+/=_.-]+)/g
]
/** 引用符で囲んだ 20 文字以上の文字列リテラル */
const LITERAL_RE = /["'`]([A-Za-z0-9+/=_-]{20,})["'`]/g

/** ハッシュを表すキーの名前の末尾。`Hash` は camelCase だけ(`dash` などを拾わない) */
const HASH_KEY_RE =
  /(?:[-_.](?:hash|checksum|digest|integrity)|checksum|digest|integrity)$/i
const CAMEL_HASH_KEY_RE = /[a-z0-9]Hash$/
/** 名前が秘密情報を指すなら、末尾が hash でも外さない(`secret-hash`・`api_key_digest`) */
const SECRET_KEY_RE = /secret|token|api[-_]?key|private|credential/i
/** 語の単位で秘密情報を指す名前(`passwordHash` は `pass` の語でないので外れる) */
const SECRET_WORD_RE = /(?:^|[-_.])(?:pass|pwd|auth|session|cookie)(?=$|[-_.])/i
const SECRET_CAMEL_WORD_RE =
  /(?:^|[-_.])(?:pass|pwd|auth|session|cookie)(?=[A-Z])/

/**
 * 値を直接持つキー(`key: value`・`key = "value"`)の名前が、ハッシュ・チェックサムを表すか。
 * `better-agentics-hash: eyJ...` のように、ハッシュ値は乱数に近く高エントロピーになるが、秘密情報ではない。
 * 値でなく名前で絞る。base64 の JSON(`eyJ`)の全体を外すと、本物の鍵が漏れる(設計書 §6.4.2)。
 * 区切り(`=`・`:`・`:=`・`=>`)の直前の名前だけを見る。フラグの形や、直前に語があるだけの値は外さない。
 * 後ろの 64 文字だけを見る(行の長さに比例して何度も走査しない)
 */
function followsHashKey(line: string, valueStart: number): boolean {
  const before = line.slice(Math.max(0, valueStart - 64), valueStart)
  const key = /([A-Za-z0-9_.-]+)["']?\s*(?:=>|:=|[=:])\s*\\?["'`]?$/.exec(
    before
  )?.[1]
  if (
    !key ||
    SECRET_KEY_RE.test(key) ||
    SECRET_WORD_RE.test(key) ||
    SECRET_CAMEL_WORD_RE.test(key)
  )
    return false
  return HASH_KEY_RE.test(key) || CAMEL_HASH_KEY_RE.test(key)
}

/** 高エントロピーの候補の語。valueOnly なら値の位置と文字列リテラルだけ、でなければ行の全体(伏せ字用) */
function* entropyWords(line: string, valueOnly: boolean) {
  if (!valueOnly) {
    for (const m of line.matchAll(WORD_RE)) yield { text: m[0], at: m.index }
    return
  }
  for (const re of VALUE_POS_RES) {
    for (const m of line.matchAll(re)) {
      const at = m.index + m[0].length - m[1].length
      // 識別子(関数の呼び出し・参照)は値でない
      if (
        // 数字が末尾にしか無い形(`useQuery2`・`Foo.barBaz2`)。乱数風の値は数字が途中に混ざる
        /^[A-Za-z][A-Za-z_]*[0-9]*(?:\.[A-Za-z_]+[0-9]*)*$/.test(m[1]) &&
        /^["'`]?(?:\(|;|$)/.test(line.slice(at + m[1].length))
      )
        continue
      if (followsHashKey(line, at)) continue
      yield { text: m[1], at }
    }
  }
  // 値は開きの引用符の直後から始まる
  for (const m of line.matchAll(LITERAL_RE)) {
    if (followsHashKey(line, m.index + 1)) continue
    yield { text: m[1], at: m.index + 1 }
  }
}

/**
 * 1 行の中の秘密情報らしいトークンの位置を返す。
 * 所見には valueOnly で呼ぶ。伏せ字は誤って伏せても害が小さいので、行の全体の語を測る
 */
function findSecretTokens(line: string, valueOnly = false): SecretToken[] {
  const tokens: SecretToken[] = []
  for (const { name, regex } of KNOWN_PATTERNS) {
    for (const m of line.matchAll(regex)) {
      if (name === "jwt") {
        pushJwtTokens(tokens, m[0], m.index, line)
        continue
      }
      const end = m.index + m[0].length
      // 名前つきの AWS のシークレットアクセスキーは、値の部分だけをトークンにする
      const start =
        name === "aws-secret-access-key" && m.groups?.v
          ? end - m.groups.v.length
          : m.index
      tokens.push({
        name,
        start,
        end,
        dummy: isDummy(name, m.groups?.v ?? m[0], line, start, end)
      })
    }
  }
  if (isEntropyExemptLine(line)) return tokens
  const seen = new Set(
    tokens.filter((t) => t.name === "aws-secret-access-key").map((t) => t.start)
  )
  for (const { text, at } of entropyWords(line, valueOnly)) {
    // `/` を含む 40 文字の語は、AWS のシークレットアクセスキーの形。区切ると各部分が 20 文字未満になる
    if (isAwsSecretShape(text)) {
      if (!seen.has(at)) {
        seen.add(at)
        // `/` が 4 個以上ならパス(`Packages/Core/Utils/Format2/StringHelper`)とみなし、所見にしない。
        // パスなら区切って測り直す(下)。伏せ字には使う
        const pathLike = text.split("/").length > 4
        tokens.push({
          name: "aws-secret-access-key",
          start: at,
          end: at + text.length,
          dummy: isDummyAwsSecret(text),
          pathLike
        })
        if (!pathLike) continue
      } else continue
    }
    let offset = at
    for (const part of text.split(/[/.]/)) {
      if (isHighEntropyPart(part) && !seen.has(offset)) {
        seen.add(offset)
        tokens.push({
          name: "high-entropy",
          start: offset,
          end: offset + part.length,
          dummy: isPlaceholder(part)
        })
      }
      offset += part.length + 1
    }
  }
  return tokens
}

/** 先頭 4 文字だけを残し、残りを `*` にする。改行は残して行の数を変えない */
function maskToken(token: string): string {
  return token.slice(0, 4) + token.slice(4).replace(/[^\n]/g, "*")
}

function maskLine(line: string): string {
  // 所見は値の位置だけを測るが、伏せ字は行の全体の語も測る。和を伏せて、所見になる値を必ず覆う
  // 各トークンの先頭 4 文字を除く範囲の和を、1 回の走査で `*` にする(トークンごとに行を作り直すと二乗の時間になる)
  const masked = new Int32Array(line.length + 1)
  for (const { start, end } of [
    ...findSecretTokens(line),
    ...findSecretTokens(line, true)
  ]) {
    if (end <= start + 4) continue
    masked[start + 4] += 1
    masked[end] -= 1
  }
  let depth = 0
  let out = ""
  for (let i = 0; i < line.length; i++) {
    depth += masked[i]
    out += depth > 0 && line[i] !== "\n" ? "*" : line[i]
  }
  return out
}

/**
 * 秘密情報らしいトークンを伏せ字にした本文を返す。行の数と各行の長さは変えない。
 * ケースファイルの submission.txt、Jev への送信、応答の抜粋はこの関数を通す(計画書 §2)
 */
export function maskSecrets(text: string): string {
  return text
    .replace(PEM_BLOCK_RE, maskToken)
    .split("\n")
    .map(maskLine)
    .join("\n")
}

function compileAllowPatterns(patterns: string[]): RegExp[] {
  const compiled: RegExp[] = []
  for (const pattern of patterns) {
    try {
      compiled.push(new RegExp(pattern))
    } catch {
      // 不正な正規表現は設定の読み込み(core/invariants.ts)で拒む。ここでは除外に使わない
    }
  }
  return compiled
}

/** 一致した行の前後 1 行を、行番号を付けて伏せ字の本文から切り出す */
function excerptAround(maskedLines: string[], index: number): string {
  const from = Math.max(0, index - 1)
  const to = Math.min(maskedLines.length - 1, index + 1)
  const out: string[] = []
  for (let i = from; i <= to; i++) out.push(`${i + 1}: ${maskedLines[i]}`)
  return truncateExcerpt(out.join("\n"))
}

export const secretsRule: Rule = {
  id: RULE_ID,
  appliesTo: "all",
  sealed: true,
  defaultSeverity: "stop",
  check(artifact, ctx): Finding[] {
    const severity = getSeverity(ctx.config.rules[RULE_ID], "stop")
    const allow = compileAllowPatterns(
      ruleParam<string[]>(ctx.config, RULE_ID, "allowPatterns")
    )
    const skip = new Set(artifact.headingLines)
    const lines = artifact.content.split("\n")
    // code は追加行だけを見る。削除行と文脈行の秘密はこの変更より前からあり、持ち込んだものではない
    if (artifact.kind === "code") {
      const added = new Set(
        parseDiff(artifact.content).files.flatMap((f) => f.additionLines)
      )
      for (let i = 0; i < lines.length; i++) if (!added.has(i + 1)) skip.add(i)
    }
    let maskedLines: string[] | null = null

    const findings: Finding[] = []
    for (let i = 0; i < lines.length; i++) {
      if (skip.has(i)) continue
      const line = lines[i]
      for (const token of findSecretTokens(line, true)) {
        if (token.dummy || token.pathLike) continue
        // allowPatterns は行ではなくトークンに当てる(所見 A3)
        const text = line.slice(token.start, token.end)
        if (allow.some((re) => re.test(text))) continue
        maskedLines ??= maskSecrets(artifact.content).split("\n")
        findings.push({
          ruleId: RULE_ID,
          // 形だけの推測は ask にする。設定が stop より軽いときはそちらに従う
          severity:
            GUESS_NAMES.has(token.name) && severity === "stop"
              ? "ask"
              : severity,
          message:
            token.name === "high-entropy"
              ? "高エントロピーな文字列を検出しました(秘密情報の可能性)"
              : `既知の秘密情報パターン(${token.name})を検出しました`,
          evidence: {
            location: `${i + 1} 行目`,
            line: i + 1,
            excerpt: excerptAround(maskedLines, i),
            // 鍵は既知の形と高エントロピーの値だけに付ける。値が短い推測の所見は、塩なしのハッシュから元の値を割り出せる
            ...(token.name === "generic-secret-assignment" ||
            token.name === "url-credentials" ||
            token.name === "private-key-block"
              ? {}
              : { key: createHash("sha256").update(text).digest("hex") })
          }
        })
      }
    }
    return findings
  }
}
