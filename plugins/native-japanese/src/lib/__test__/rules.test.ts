import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import { buildRules, type Rule } from "../rules.js"

const DISCIPLINE = fs.readFileSync(
  new URL("../../../references/discipline.md", import.meta.url),
  "utf8"
)

const TRANSLATION_IDS = [
  "koto-dekiru",
  "dash-insert",
  "gawa-choice",
  "ateru-apply",
  "silently"
]

// テスト側で表を読み直し、実装の読み取りと突き合わせる
function avoidTable(): { category: string; words: string[] }[] {
  const section = DISCIPLINE.split(/^## 避ける言葉\s*$/m)[1]?.split(/^## /m)[0]
  if (section === undefined) throw new Error("避ける語の節が無い")
  return section
    .split("\n")
    .filter((line) => line.startsWith("|") && line.includes("「"))
    .map((line) => {
      const cells = line.split("|").map((c) => c.trim())
      return {
        category: cells[1] ?? "",
        words: [...(cells[2] ?? "").matchAll(/「([^」]+)」/g)].map(
          (m) => m[1] ?? ""
        )
      }
    })
}

function hits(rules: Rule[], text: string): Rule[] {
  return rules.filter((r) => r.pattern.test(text))
}

function hitIds(rules: Rule[], text: string): string[] {
  return hits(rules, text).map((r) => r.id)
}

const rules = buildRules(DISCIPLINE)
const avoidRules = rules.filter((r) => r.id.startsWith("avoid:"))
const literalRules = rules.filter((r) => r.id.startsWith("literal:"))

describe("silently の直訳の「黙って」「静かに」", () => {
  test.each([
    "同名のファイルを黙って上書きする",
    "2回目の値が黙って無視される",
    "`hook` は黙って実行されなくなる",
    "黙って次の順へ縮退する",
    "止まった run を黙って再開する",
    "既定値を黙って返す",
    "名前が変わったときに黙ってすり抜ける",
    "負の値を0に黙って丸める",
    "不正な値を黙って受け入れる",
    "例外を黙って見逃す",
    "黙って従来の値になる",
    "黙って座標を0に丸める",
    "黙って接続を待ち続ける",
    "同様に黙って無視される",
    "黙っていったん停止する",
    "黙っておかしな値を返す",
    "プロセスが静かに止まる",
    "静かに終了する",
    "静かな失敗を防ぐ",
    "テストが静かに飛ばされる",
    "診断が静かに古くなる",
    "静かに既定値へフォールバックする"
  ])("%s", (text) => {
    expect(hitIds(rules, text)).toContain("silently")
  })

  test.each([
    "黙って話を聞く",
    "黙ってうなずいた",
    "会議の間ずっと黙っていた",
    "そのことは黙っておく",
    "親に黙って出かける",
    "上司に黙って予定を変えた",
    "図書館では静かに話す",
    "静かに席を立つ",
    "静かに部屋を抜け出す",
    "霧が静かに消えていく",
    "黙って成り行きを見守る",
    "黙って最後まで聞きます",
    "黙って相手の話をよく聞く",
    "黙って耳を傾ける",
    "親にも黙って出かける",
    "会社に黙って副業する",
    "沈黙って難しい",
    "静かに通話を終了してください",
    "静かに落ち着いて話す",
    "雪が静かに降る",
    "エラーを出さずに終了する"
  ])("拾わない: %s", (text) => {
    expect(hitIds(rules, text)).not.toContain("silently")
  })
})

describe("適用の意味の「当てる」", () => {
  test.each([
    "この規則を全プロジェクトに当てる",
    "移行を検証環境に当てた",
    "割引を金額に当てて計算する",
    "設定を当てます",
    "例外には当てない",
    "先に当てれば済む",
    "すべての行に当てられる",
    "開発環境に当て、結果を見る",
    "適用日を基準に当てる",
    "手順のとおり当てる",
    "書き手に規律を当てる",
    "12月25日に本番DBへ当てた",
    "その日に移行を当てる",
    "こんな風に規則を当てる",
    "パッチを配った後に設定を当てた",
    "この行にのみ当てる",
    "保存のとき当てる",
    "手順の通り当てる",
    "新しい当て方",
    "設定の当て忘れ",
    "後から当てにくい",
    "結果を当て直す",
    "規則の当て方",
    "評価をもう一度当てる",
    "規律を当て続ける",
    "`rules.ts` の規則を本文に当てる"
  ])("%s", (text) => {
    expect(hitIds(rules, text)).toContain("ateru-apply")
  })

  test.each([
    "担当を割り当てる",
    "番号を割当てる",
    "条件に当てはまる",
    "枠に当てはめる",
    "手当てをする",
    "通知を当てにする",
    "当てが外れる",
    "当てもなく探す",
    "原因を探し当てる",
    "名前を言い当てた",
    "預金を引き当てる",
    "修正パッチを当てる",
    "パッチを本番に当てる",
    "植物に光を当てる",
    "鉢を日に当てる",
    "胸に手を当てて考える",
    "答えを当てる",
    "目当ての本",
    "光の当て方を工夫する",
    "当てたパッチを戻す",
    "右手を当てる",
    "冷たい手を当てる",
    "強い風に当てないでください",
    "朝日に当てる",
    "素肌に当てる",
    "漢字を当てる",
    "当てずっぽうで答える",
    "目も当てられない"
  ])("拾わない: %s", (text) => {
    expect(hitIds(rules, text)).not.toContain("ateru-apply")
  })
})

describe("直訳語", () => {
  test("実物の規律の表から漢字・カタカナの語だけを規則にする", () => {
    const ids = literalRules.map((rule) => rule.id)
    for (const id of [
      "literal:版",
      "literal:緑",
      "literal:赤",
      "literal:凍結文書",
      "literal:段"
    ])
      expect(ids).toContain(id)
    expect(ids).not.toContain("literal:用途を無視した一語")
  })

  test.each([
    ["literal:版", "新しい版で"],
    ["literal:段", "2 段目"],
    ["literal:緑", "テストが緑になる"],
    ["literal:道具", "計測の道具を作る"],
    ["literal:道具", "道具の異常終了を待つ"]
  ])("%s が「%s」に当たる", (id, text) => {
    expect(hitIds(literalRules, text)).toContain(id)
  })

  test.each([
    ["literal:台帳", "台帳に載せる"],
    ["literal:台帳", "顧客の台帳を見る"],
    ["literal:入口", "API の入口は3つある"],
    ["literal:入口", "入口ごとに分ける"]
  ])("%s が「%s」に当たる", (id, text) => {
    expect(hitIds(literalRules, text)).toContain(id)
  })

  test.each([
    "在庫台帳を更新する",
    "固定資産台帳に載せる",
    "出入口の前で待つ",
    "店の入り口で待つ"
  ])("複合語と「入り口」の「%s」は「台帳」「入口」に当たらない", (text) => {
    expect(hitIds(literalRules, text)).toEqual([])
  })

  test("「台帳」と「入口」の助言に、使ってよい場面の注記が付く", () => {
    const advice = (id: string) =>
      literalRules.find((r) => r.id === id)?.advice ?? ""
    expect(advice("literal:台帳")).toContain(
      "帳簿やデータベースなら、そのまま残す"
    )
    expect(advice("literal:入口")).toContain("「入り口」と書く")
    expect(advice("literal:節")).toContain("「文」を付けるか何も付けない")
  })

  test("直訳語の規則は 14 本で、規則の id は重複しない", () => {
    const ids = rules.map((r) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(literalRules).toHaveLength(14)
    expect(literalRules.map((r) => r.id)).toEqual(
      expect.arrayContaining(["literal:段", "literal:契機", "literal:節"])
    )
  })

  test("2 行に現れる語は 1 本にまとめ、「使う訳」を出現順につなぐ", () => {
    expect(hits(literalRules, "手順の段が足りない")).toHaveLength(1)
    const dan = literalRules.find((r) => r.id === "literal:段")
    expect(dan?.advice).toContain("Step・ステップ / Stage・ステージ")
    const kiki = literalRules.find((r) => r.id === "literal:契機")
    expect(kiki?.advice).toContain(" / ")
  })

  test("「目」を許す特例は「段」だけにある", () => {
    expect(hitIds(literalRules, "2 段目")).toContain("literal:段")
    expect(hitIds(literalRules, "節目")).toEqual([])
  })

  test.each([
    "根っこを確かめる",
    "木の根を掘る",
    "地面に根を張る",
    "土に根を下ろす",
    "根が深い問題",
    "根こそぎ消す",
    "問題に根ざす",
    "根に持つ",
    "根も葉もない話",
    "習慣が根づく",
    "1 節を読む",
    "1節を読む",
    "第２節を読む",
    "その節は失礼しました",
    "その節にはお世話になりました",
    "気になる節がある",
    "疑った節もある",
    "怪しい節がある",
    "ぎこちない節もある",
    "節々が痛い",
    "お節料理",
    "かつお節を削る",
    "製品を出荷する",
    "本日の出荷は30件です",
    "出荷判定を通す",
    "出荷の記録に残す",
    "変更を反映した製品を出荷する",
    "性能の課題を洗い出す",
    "Backlog の課題に担当者を付ける",
    "PR を Jira の課題に紐づける",
    "Backlog でもブランチ名に課題キーを入れると課題に紐づく",
    "SMR の課題を整理する",
    "PRD の課題を洗い出す",
    "コミットメントの課題を整理する",
    "目標にコミットする上での課題を洗い出す",
    "ラベル印刷の課題を整理する",
    "PR を課題に紐づける方法は Jira と Backlog で違います",
    "自己PRの課題を洗い出す",
    "目標にコミットした以上、残る課題は予算です",
    "目標にコミットできる体制の課題"
  ])("慣用の語「%s」は違反にしない", (text) => {
    expect(hitIds(literalRules, text), text).toEqual([])
  })

  test.each([
    ["literal:節", "catch 節がある場合"],
    ["literal:節", "この節がある"],
    ["literal:節", "その節で述べた"],
    ["literal:節", "その節に書いた"],
    ["literal:節", "次の節で述べる"],
    ["literal:根", "システムの根を確認する"],
    ["literal:出荷", "変更は小さく刻んで出荷する"],
    ["literal:出荷", "機能の出荷を2回に分ける"],
    ["literal:出荷", "修正を今週中に出荷します"],
    ["literal:課題", "GitHub の課題を3つ起票する"],
    ["literal:課題", "PR 本文に課題の番号を書く"],
    ["literal:課題", "github の課題を3つ起票する"],
    ["literal:課題", "GITHUB の課題を3つ起票する"],
    ["literal:課題", "Pull Request に課題の番号を書く"],
    ["literal:課題", "Merge Request で課題を閉じる"],
    ["literal:課題", "プルリクに課題の番号を書く"],
    ["literal:課題", "GitHub のラベル・課題・マイルストーンを整理する"]
  ])("%s は「%s」で違反のまま残る", (id, text) => {
    expect(hitIds(literalRules, text)).toContain(id)
  })

  test("漢字が隣接する複合語の一部には当たらない", () => {
    for (const text of [
      "確定版",
      "出版",
      "段階",
      "手段",
      "凍結文書群",
      "道具箱",
      "仕事道具",
      "小道具"
    ])
      expect(hitIds(literalRules, text), text).toEqual([])
  })
})

describe("避ける語", () => {
  const table = avoidTable()

  test("表の 5 分類すべてが category に現れる", () => {
    expect(table).toHaveLength(5)
    expect(avoidRules).toHaveLength(16)
    const categories = new Set(avoidRules.map((r) => r.category))
    for (const row of table) expect(categories).toContain(row.category)
  })

  test("表の語はどれも、同じ分類の規則のどれかに当たる", () => {
    for (const { category, words } of table) {
      for (const word of words) {
        const matched = hits(avoidRules, `前置き。${word}`).filter(
          (r) => r.category === category
        )
        expect(matched, `${category}: ${word}`).not.toHaveLength(0)
      }
    }
  })

  test("〜 を含む語は、間に語句を挟んだ文に当たる", () => {
    expect(
      hitIds(avoidRules, "今回は日本語の書き方について紹介します")
    ).not.toEqual([])
  })

  test("先頭の「〜」は落とし、一致が「」の外へ広がらない", () => {
    const table =
      "## 避ける言葉\n\n| 分類 | 語 |\n| --- | --- |\n| 例 | 「〜なんですよね」 |\n"
    const [rule] = buildRules(table)
    expect(rule?.pattern.source).toBe("なんですよね")
  })

  test("複合語の一部には当たらない", () => {
    expect(hitIds(avoidRules, "承認ポイントはなく、そのまま進む")).toEqual([])
    expect(hits(avoidRules, "ポイントは主に以下の通りです")).not.toEqual([])
  })

  test("advice は表の直前の文の方針", () => {
    for (const r of avoidRules)
      expect(r.advice).toBe("その言葉を削除して具体的な事実・数値・条件を書く")
  })

  test("避ける語の表が無い本文では、rules.ts に定義した型だけを返す", () => {
    const only = buildRules("# 見出し\n\n本文だけ。\n")
    expect(only.map((r) => r.id).sort()).toEqual([...TRANSLATION_IDS].sort())
  })
})

describe("翻訳調", () => {
  test("2 型の id がそろう", () => {
    const ids = rules.map((r) => r.id)
    for (const id of TRANSLATION_IDS) expect(ids).toContain(id)
  })

  test.each([
    ["koto-dekiru", "この設定で作業時間を短縮することができる。"],
    ["koto-dekiru", "同時に処理することが可能だ。"],
    ["koto-dekiru", "設定を変えることができる。"],
    ["koto-dekiru", "動かすことが可能だ。"],
    ["dash-insert", "収束するまで——つまり指摘が消えるまで——繰り返す。"],
    ["dash-insert", "収束するまで――繰り返す。"]
  ])("%s が「%s」に当たる", (id, text) => {
    expect(hitIds(rules, text)).toContain(id)
  })

  test("koto-dekiru の category は冗長、dash-insert は翻訳調", () => {
    const category = (id: string) => rules.find((r) => r.id === id)?.category
    expect(category("koto-dekiru")).toBe("冗長")
    expect(category("dash-insert")).toBe("翻訳調")
  })
})
