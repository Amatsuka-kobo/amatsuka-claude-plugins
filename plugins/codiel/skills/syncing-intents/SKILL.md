---
name: syncing-intents
description: Codiel の intent-sync フェーズで、オーケストレーター本体が承認済みの受け入れ基準の変更と追記された原文の要望を intent 文書の派生文のセクションと変更履歴へ書き戻し、持続層の領域ファイルへ取り込み、run の変更を設計資料へ書くときに使う。orchestrating-runs が名指しで起動する。
---

# intent-sync 運転規約

intent-sync フェーズで、オーケストレーター自身が (1) intent 文書への書き戻し、(2) 持続層の領域ファイル(`docs/intents/domains/<領域>.md`)への取り込み、(3) 持続層の設計資料(`docs/intents/design/<種別>.md`)の更新を行う。書式は `../../references/intent-format.md`、派生文の執筆は `../../references/intent-writing.md` に従う。

## 制約と確認の規則

- 書き戻しと領域ファイルへの取り込みは、ユーザーの確認を終えた内容だけを書く。未確認の反映内容があれば `codiel-state mark-ask intent-sync --slug <slug> --kind confirm` の後に確認し、回答後に `codiel-state resume --slug <slug>` で戻す(設計資料の更新と carry-over の修正判断の追記にはこの事前確認を当てない)。このスキルで呼ぶ `codiel-state` は `mark-ask`・`resume`・`get` に限る。
- 原文のセクション(`## ASIS` / `## TOBE`)は書き換えない。例外は `references/persistent-layer.md` の違反の確認でユーザーの答えを `## TOBE` の末尾に追記するときだけであり、その反映も同じファイルの手順で行う。
- intent の `status` は変えない(`done` は finalize だけが付ける)。コミットはゲート通過直後に `orchestrating-runs` §2.1に従って行う。

## 手順

1. intent 文書のパスと確認済みの反映内容(受け入れ基準の変更点、反映する原文追記の範囲、各反映先セクション)を確認する。
2. 承認済みの受け入れ基準の変更と、intent-sync より前に原文へ追記された確認済みの要望を、内容を変えずに対応する派生文のセクション(`## 受け入れ基準`・`## 要求`・`## 現状調査`・`## 実装方針` など)へ反映する。
   - この try の carry-over で「修正して再提出」を選んでいたときは、carry-over の `startHead` からの `codiel(carry-over):` コミットと所見をもとに、修正方針1つにつき1行を `## 合意済み事項` に追加する(同じ論点の行が既にあれば追加しない。「なし」のときは「論点 | 決定 | 理由」の表に置き換える)。
3. 書き戻しがあれば `## 変更履歴` に日付・セクション名・変更内容の要約・承認の経路(Raguel の `evaluationId`、`mark-ask --kind confirm` で確認済みなど)を1行追加する。
4. intent の `domains` が空なら領域ファイルへの取り込みを飛ばして手順5へ進む(取り込まなかった理由と `## 意図的な制約` の行の有無を finalize の結果レポートへ引き継ぐ)。`domains` が空でなければこのスキルの `references/persistent-layer.md` を読んで従う。
5. `domains` の有無によらずこのスキルの `references/design-docs.md` を読んで設計資料を更新する。

## `## 変更履歴` の記録例

以下は形の例であり、実際の日付・セクション名・内容・承認の経路に置き換える。

```markdown
## 変更履歴

- 2026-10-05 / `## 受け入れ基準` / 「保存状態を画面右上にも表示する」を追加 / `mark-ask --kind confirm` で確認済み
```
