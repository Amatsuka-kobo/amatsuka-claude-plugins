# ISSUE_TEMPLATE の探索と読み方

## 探索

次の順でテンプレートを探す(`config.yml` は選択画面の設定なので除く)。複数あれば所見の種類(バグ・改善・タスク)に最も合うものを選び、無ければ既定書式を使う。

- `.github/ISSUE_TEMPLATE/*.yml` と `*.yaml`(`config.yml` を除くフォーム形式)
- `.github/ISSUE_TEMPLATE/*.md`(frontmatter 付き Markdown 形式)
- `.github/ISSUE_TEMPLATE.md`(単一テンプレート)

## テンプレートの埋め方

- フォーム形式(`.yml` / `.yaml`): `name`・`description`・`labels`・`title` を読み、`body` の各フィールドを `### <label>` の見出しと内容に展開する。`required: true` の項目には症状・根拠・対象ファイル・severity・元 PR リンク(`state.pr.url` が null なら run ブランチの名前)を割り当て、埋められない項目は空欄にせず「(triage 起票のため情報なし)」のように明記する。`checkboxes` のうち行動規範への同意・CLA 署名・「テストした」など同意・署名・人の確認を表す項目にはチェックを付けず、人が確かめる項目である旨を本文に書く。
- Markdown 形式(`.md`): 先頭の frontmatter(`name`・`about`・`title`・`labels`)を読み、本文の見出し構造を保って所見の情報を埋める。

## テンプレートがない場合の既定書式

以下は形の例であり、`<>` と例示の値は実際の内容に置き換える。`state.pr.url` が null なら、「元 PR」を「元の run」にし、run ブランチの名前を書く。

```markdown
## 症状
<所見の要約>

## 根拠
<review-<m>.md に記録された根拠の内容(design.md・spec.md との不整合、または起こり得る障害)>

## 対象ファイル
`src/...:42`

## 元 PR
#<PR番号>(フォローアップ)

## severity
medium|low
```
