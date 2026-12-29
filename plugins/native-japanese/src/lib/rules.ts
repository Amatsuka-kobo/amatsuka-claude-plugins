// 正規表現の規則を組み立てる。避ける言葉は渡された SKILL.md の本文の
// 「## 避ける言葉」の表から作り、翻訳調はこのファイルの定義から作る。
// ファイルは読まない。

export interface Rule {
  id: string
  category: string
  pattern: RegExp
  advice: string
}

const AVOID_ADVICE = "その言葉を削除して具体的な事実・数値・条件を書く"

// 慣用の「当てる」が取る目的語。「担い手」「適用日」のような語の一部には一致させない
const ATERU_OBJECTS = [
  "パッチ|光|焦点|ライト|照明|アイロン|ドライヤー|タオル|ガーゼ|カイロ|定規|聴診器|漢字|訳語?|くじ|答え",
  "朝日|夕日|温風|冷風|傷口|素肌",
  "(?<![\\p{sc=Han}0-9０-９のいた])日|(?<![\\p{sc=Han}なう])風",
  "(?:(?<!\\p{sc=Han})|(?<=[右左両片]))(?:(?<!(?:担|買|使)い|(?:書|聞)き|読み)手|耳|胸|額|頬|口|肌|氷|的)"
].join("|")

// 適用の意味の「当てる」。複合語(割り当てる・手当て)、名詞の「当て」(当てにする・当てが外れる)、
// 慣用の目的語を取る形(パッチを本番に当てる・光の当て方・当てたパッチ)は拾わない
const ATERU_APPLY = new RegExp(
  "(?<![割手宛目引突押言見穴肩胸腰])(?<!(?:[割振探掘]り|[引突]き|[探捜押差]し|言い|嗅ぎ|尋ね|目も))" +
    `(?<!(?:${ATERU_OBJECTS})(?:[をにがはも][^。、\\nを]{0,10}|の))` +
    "当て(?=[るたてなまよれずらろさつ直方続忘漏済終、。(]|にく|やす)(?!ずっぽう|[たる](?:パッチ|光|焦点))",
  "u"
)

// silently の直訳の「黙って」。人が口を開かない意味(黙っている・黙って聞く)と、
// 人に知らせない意味(親に黙って出かける)は拾わない
const DAMATTE =
  "(?<!沈)(?<!(?:親|母|父|妻|夫|嫁|旦那|家族|兄|姉|弟|妹|娘|子|人|者|員|長|司|会社|学校|同僚|先生|友達|彼|彼女|客|私|僕|俺|誰|誰か|相手|さん|くん|ちゃん|(?<![同仕一模多])様|みんな|皆|方|メンバー|チーム|ユーザー)に[もは]?)" +
  "黙って(?!い(?:[るたてなまれ]|よう)|お[くいきけこ]|[てろ]|[^。、\\n]{0,8}?(?:聞[いくきけこか]|聴|耳を)|(?:[^。、\\nを]{0,8}を)?(?:見(?:守|つめ|てい)|座(?![標席])|立(?!ち(?:上げ|上が)|て直)|待(?!機|ち続け|ち行列)|うなず|頷|従(?!来)|考え|食べ|歩|泣|去|帰|過ご|耐え))"

// 「静かに」は普通の使い方が多いので、処理の結果を表す語が続くときだけ拾う
const SHIZUKANI =
  "静かに(?:終了(?=する|し[たて、。]|$)|[^。、\\n]{0,8}?(?:失敗|無視|無効|スキップ|飛ば|上書き|消え(?!てい)|欠け|抜け(?!出)|壊れ|古く|切り捨て|握りつぶ|捨てられ|打ち切|縮退|フォールバック|素通り|すり抜け|落ち(?!着)|止ま|停止))|静かな(?:失敗|障害|欠落|エラー)"

// 表の Before は例文で、そこから型を作れないため、型はここに書く
const TRANSLATION: Rule[] = [
  {
    id: "koto-dekiru",
    category: "冗長",
    pattern: /ことが(でき|可能)/u,
    advice:
      "「することができ」は「でき」に、「〜ことができ」は可能形に縮める。否定や過去の活用(できない・できた)は保つ"
  },
  {
    id: "dash-insert",
    category: "翻訳調",
    pattern: /——|――/u,
    advice: "括弧に入れるか、文を分ける"
  },
  {
    // 動詞に続く「側」(失敗した側)と「高い側」「低い側」は、立場や位置を指す形と区別できないので拾わない
    id: "gawa-choice",
    category: "翻訳調",
    pattern: /(古い|新しい|多い|少ない)側(?![面近溝])/u,
    advice:
      "比べた一方を指すときは「方」と書く(古い方)。立場や位置を指す「側」はそのまま残す"
  },
  {
    // 表の「避ける訳」から作る規則は漢字とカタカナだけの語に限られるので、活用する「当てる」はここに書く
    id: "ateru-apply",
    category: "直訳語",
    pattern: ATERU_APPLY,
    advice:
      "ルールや設定を使う意味なら「適用する」「使う」「反映する」のどれかで書く。ほかの意味なら、そのまま残す"
  },
  {
    // 「黙る」「黙らせる」は人の様子と形で区別できないので、規律だけで減らす
    id: "silently",
    category: "直訳語",
    pattern: new RegExp(`${DAMATTE}|${SHIZUKANI}`, "u"),
    advice:
      "処理の様子なら「エラーを出さずに」「警告なしで」「確認せずに」「気付かないうちに」など、何をせずに行うのかを書く。人の様子や物音の少なさを表すなら、そのまま残す"
  }
]

// 語がカタカナか漢字で始まるとき、複合語の一部(承認ポイントは)に当たらないようにする。
// 並べる区切りの「・」(U+30FB)は複合語の一部にしない
const KATAKANA_OR_KANJI = "[\\u30A0-\\u30FA\\u30FC-\\u30FF\\p{sc=Han}]"

// 先頭と末尾の「〜」は落とす。任意の語句に一致させると、一致が「」の外まで広がるためである
function wordPattern(entry: string): RegExp {
  const word = entry.replace(/^〜+|〜+$/g, "")
  const body = word
    .split("〜")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
    .join(".{0,30}?")
  const head = new RegExp(`^${KATAKANA_OR_KANJI}`, "u").test(word)
    ? `(?<!${KATAKANA_OR_KANJI})`
    : ""
  return new RegExp(head + body, "u")
}

function avoidRules(discipline: string): Rule[] {
  const section = discipline
    .split(/^## 避ける言葉[ \t]*$/m)[1]
    ?.split(/^## /m)[0]
  if (section === undefined) return []
  const rules: Rule[] = []
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) continue
    const cells = line.split("|").map((c) => c.trim())
    const category = cells[1] ?? ""
    for (const m of (cells[2] ?? "").matchAll(/「([^」]+)」/g)) {
      const word = m[1] ?? ""
      rules.push({
        id: `avoid:${word}`,
        category,
        pattern: wordPattern(word),
        advice: AVOID_ADVICE
      })
    }
  }
  return rules
}

// 英小文字を大文字と小文字のどちらにも当たる文字クラスにする。
// 修飾子のグループ (?i:…) は Node.js 22 の V8 が対応していないので使わない
function anyCase(pattern: string): string {
  return pattern.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)
}

// 慣用の語は違反にしない。before は語の直前、after は語の直後に置く先読み・後読み。
// note は、形で区別できない正当な使い方を助言の末尾に添える
const LITERAL_EXCEPTIONS: Record<
  string,
  { before?: string; after?: string; note?: string }
> = {
  出荷: {
    // 製品の出荷と区別するため、ソフトウェアの変更を表す語が同じ文の少し前にあるときだけ拾う。
    // 間に製品や荷を表す語が入る文(変更を反映した製品を出荷する)は拾わない
    before:
      "(?<=(?:変更|機能|修正|差分|コード|実装|パッチ|PR|プルリクエスト|コミット)[をのはも](?:(?!製品|商品|部品|在庫|荷物)[^。\\n]){0,8})",
    note: "製品を工場や倉庫から出す意味なら、そのまま残す"
  },
  台帳: {
    note: "企業や行政が基本の情報を継続して記録・管理する帳簿やデータベースなら、そのまま残す"
  },
  課題: {
    // GitHub・GitLab などの Issue と区別できる語が同じ文の少し前にあるときだけ拾う。
    // Jira・Backlog など課題を正式な呼び名にするサービスが同じ文の前後にあるときと、
    // 英字の語の一部(SMR・PRD)・自己PR・約束の意味のコミットは拾わない
    before: `(?<!(?:Jira|Backlog|Redmine|チケット)(?:(?![。\\n]).){0,40})(?<=(?:(?<![A-Za-z])(?:${anyCase("github|gitlab|gitea|bitbucket|pull requests?|merge requests?")})(?![A-Za-z])|(?<![A-Za-z]|自己)(?:PRs?|MRs?)(?![A-Za-z])|プルリク|マージリクエスト|リポジトリ|ブランチ|コミット(?!メント|す|し|さ|で))(?:(?![。\\n]).){0,20})`,
    after: "(?!(?:(?![。\\n]).)*(?:Jira|Backlog|Redmine|チケット))",
    note: "Jira・Backlog の課題や、問題点を指す「課題」なら、そのまま残す"
  },
  入口: {
    note: "人や物が出入りする場所と物事の始まりは「入り口」と書く"
  },
  根: {
    before: "(?<!木の)",
    after: "(?!っこ|を張|を下ろ|が深|こそぎ|ざ|に持|も葉も|づ)"
  },
  節: {
    // 数字(間の空白 1 つを許す)の後の「1 節」と、「お節」「かつお節」
    before: "(?<![0-9０-９] ?)(?<!お)",
    after: "(?!々|(?<=その節)(?:は|には)|(?<=[るたいな]節)(?:がある|もある))",
    note: "プログラムの予約語の後なら、「文」を付けるか何も付けない(catch 文、catch)"
  }
}

function literalRule(id: string, word: string): Rule {
  const ex = LITERAL_EXCEPTIONS[word]
  // 「2 段目」のように助数表現として続く「目」を許すのは「段」だけにする
  const tail =
    word === "段"
      ? `(?=目|(?!${KATAKANA_OR_KANJI}))`
      : `(?!${KATAKANA_OR_KANJI})`
  return {
    id,
    category: "直訳語",
    pattern: new RegExp(
      `(?<!${KATAKANA_OR_KANJI})${ex?.before ?? ""}${word}${ex?.after ?? ""}${tail}`,
      "u"
    ),
    advice: ""
  }
}

function literalRules(discipline: string): Rule[] {
  const lines = discipline.split("\n")
  const headerIndex = lines.findIndex((line) => {
    if (!line.startsWith("|")) return false
    return line
      .split("|")
      .map((cell) => cell.trim())
      .includes("避ける訳")
  })
  if (headerIndex === -1) return []
  const header = (lines[headerIndex] ?? "")
    .split("|")
    .map((cell) => cell.trim())
  const avoidIndex = header.indexOf("避ける訳")
  const useIndex = header.indexOf("使う訳")
  if (avoidIndex === -1 || useIndex === -1) return []

  // 同じ語が複数の行に出るため、id ごとに 1 本にまとめ、「使う訳」を出現順に集める
  const rules = new Map<string, Rule>()
  const uses = new Map<string, string[]>()
  const notes = new Map<string, string>()
  for (const line of lines.slice(headerIndex + 1)) {
    if (!line.startsWith("|")) break
    const cells = line.split("|").map((cell) => cell.trim())
    const avoid = cells[avoidIndex] ?? ""
    const used = cells[useIndex] ?? ""
    const quotedWords = [...avoid.matchAll(/「([^」]+)」/g)].map(
      (match) => match[1] ?? ""
    )
    const words =
      quotedWords.length > 0
        ? quotedWords
        : avoid.split(/[・、]/).map((cell) => cell.trim())
    for (const word of words) {
      if (!/^[゠-ヿ\p{sc=Han}]+$/u.test(word)) continue
      const id = `literal:${word}`
      const prior = uses.get(id)
      if (prior) prior.push(used)
      else uses.set(id, [used])
      if (!rules.has(id)) rules.set(id, literalRule(id, word))
      const note = LITERAL_EXCEPTIONS[word]?.note
      if (note) notes.set(id, `。${note}`)
    }
  }
  return [...rules.values()].map((rule) => ({
    ...rule,
    advice: `「使う訳」の列の「${(uses.get(rule.id) ?? []).join(" / ")}」を参考に、文脈に合う単語で書く${notes.get(rule.id) ?? ""}`
  }))
}

export function buildRules(discipline: string): Rule[] {
  return [
    ...avoidRules(discipline),
    ...literalRules(discipline),
    ...TRANSLATION
  ]
}
