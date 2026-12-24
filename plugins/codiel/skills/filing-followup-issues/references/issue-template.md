# テンプレートがない場合の既定書式

本文は intent 草案の形にする。各セクションに書く内容は `../../../references/intent-writing.md` の「triage の intent 草案」に従う。タイトルは、直した後の状態を1行で表す。

見出しと定型文は、`ja` 以外の出力の言語では `../../../references/output-language.md` に従って文言だけを訳す。以下は形の例であり、`<>` と例示の値は実際の内容に置き換える。`state.pr.url` が null なら、`## 出典` の「元 PR」を「元の run」にし、run ブランチの名前を書く。

```markdown
<!-- intent:v2 -->

## ASIS
<!-- codiel:unrecorded -->

## TOBE
<!-- codiel:unrecorded -->

---

この線より下は、上の原文をもとに AI が書いた内容である。原文と食い違う箇所は原文に従う。

## 目的
<直さないと起こること>

## 現状調査
- severity: medium|low
- 対象: `src/...:42`
- 内容: <所見の要約>
- 根拠: <design.md・spec.md との不整合、または起こり得る障害>

## 要求
- <直す内容>

## 受け入れ基準
- <YES / NO を判定できる基準>

## 実装方針
<直す箇所と手順の見込み>

## 意図的な制約
なし

## 合意済み事項
なし

## 非スコープ
なし

## 未確定事項
なし

## 変更履歴
なし

## 出典
- 元 PR: <state.pr.url>

<!-- codiel:generated -->
```
