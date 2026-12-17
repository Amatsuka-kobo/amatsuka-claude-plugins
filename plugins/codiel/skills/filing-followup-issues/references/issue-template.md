# テンプレートがない場合の既定書式

以下は形の例であり、`<>` と例示の値は実際の内容に置き換える。`state.pr.url` が null なら、「元 PR」を「元の run」にし、run ブランチの名前を書く。

```markdown
## 症状
<所見の要約>

## 根拠
<review-<m>.md に記録された根拠の内容(design.md・spec.md との不整合、または起こり得る障害)>

## 対象ファイル
`src/...:42`

## 元 PR
<state.pr.url>(フォローアップ)

## severity
medium|low
```
