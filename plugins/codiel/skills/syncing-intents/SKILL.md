---
name: syncing-intents
description: Codiel の intent-sync フェーズで、オーケストレーター本体が承認済みの受け入れ基準の変更と追記された原文の要望を intent 文書の派生文のセクションと変更履歴へ書き戻し、持続層の領域ファイルへ取り込み、run の変更を設計資料へ書くときに使う。orchestrating-runs が名指しで起動する。
---

# intent-sync 運転規約

intent-sync フェーズで、オーケストレーター自身が (1) intent 文書への書き戻し、(2) 持続層の領域ファイル(`docs/intents/domains/<領域>.md`)への取り込み、(3) 持続層の設計資料(`docs/intents/design/<種別>.md`)の更新を行う。書式は `../../references/intent-format.md`、派生文の執筆は `../../references/intent-writing.md` に従う。

## 制約と確認の規則

- 書き戻しと領域ファイルへの取り込みは、ユーザーの確認を終えた内容だけを書く。確認の手順は手順1に従う。このスキルで呼ぶ `codiel-state` は `mark-ask`・`resume`・`get`・`subs` に限る。
- 原文のセクション(`## ASIS` / `## TOBE`)は書き換えない。例外は `references/persistent-layer.md` の違反の確認でユーザーの答えを `## TOBE` の末尾に追記するときだけであり、その反映も同じファイルの手順で行う。
- `state.mode` が `workflow` の run では、手順1〜5を、親 intent と全サブ intent を対象に行う。書き戻しは、変更が当たる intent に書く。手順1の確認は、全 intent の分を1回にまとめる。手順6は、`references/persistent-layer.md` の「サブ intent を持つ run」に従い、run で1回だけ行う。手順6の `domains` が空かどうかは、全 intent の `domains` を合わせて判定する。取り込まなかった理由と `## 意図的な制約` の行の有無は、`domains` が空の intent ごとに引き継ぐ。サブは `codiel-state subs --slug <slug>` で読む。
- intent の `status` は変えない(`done` は finalize だけが付ける)。コミットはゲート通過直後に `orchestrating-runs` §2.1に従って行う。

## 手順

1. 書き戻す範囲(承認済みの受け入れ基準の変更と、原文へ追記された要望)を洗い出し、`codiel-state mark-ask intent-sync --slug <slug> --kind confirm` で run を `awaiting_human` にして、反映内容をユーザーに確認する。確認を終えたら `codiel-state resume --slug <slug>` で `in_progress` に戻す。intent 文書のパスと確認済みの反映内容(受け入れ基準の変更点、反映する原文追記の範囲、各反映先セクション)を読み取る。設計資料の更新と carry-over の修正判断の追記は、この確認の対象にしない。
2. 承認済みの受け入れ基準の変更を、確認済みの内容のとおりに `## 受け入れ基準`(変更の性質によっては `## 要求` や `## 実装方針` など、関係する派生文のセクション)へ反映する。要約や言い換えで内容を変えない。
3. intent-sync より前に原文へ追記された確認済みの要望を、派生文のセクション(`## 現状調査` や `## 要求` など、追記の内容に対応するセクション)へ反映する。確認されていない追記には触れない。`references/persistent-layer.md` の違反の確認で `## TOBE` に追記した答えは、その手順で反映済みなので対象にしない。
   - この try の carry-over で「修正して再提出」を選んでいたときは、carry-over の `startHead` からの `codiel(carry-over):` コミットと所見をもとに、修正方針1つにつき1行を `## 合意済み事項` に追加する(同じ論点の行が既にあれば追加しない。「なし」のときは「論点 | 決定 | 理由」の表に置き換える)。加えた行は、手順4の `## 変更履歴` の行に含める。
4. 書き戻しがあれば `## 変更履歴` に日付・セクション名・変更内容の要約・承認の経路(Raguel の `evaluationId`、`mark-ask --kind confirm` で確認済みなど)を1行追加する。
5. 書き戻した箇所(ファイルパスとセクション名)を確かめる。
6. intent の `domains` が空なら、領域ファイルへの取り込みを飛ばして手順7へ進む。取り込まなかった理由と、`## 意図的な制約` の行の有無を finalize の結果レポートへ引き継ぐ。`domains` が空でなければ、このスキルの `references/persistent-layer.md` を読んで従う。
7. `domains` の有無によらずこのスキルの `references/design-docs.md` を読んで設計資料を更新する。

## `## 変更履歴` の記録例

以下は形の例であり、実際の日付・セクション名・内容・承認の経路に置き換える。

```markdown
## 変更履歴

- 2026-10-05 / `## 受け入れ基準` / 「保存状態を画面右上にも表示する」を追加 / `mark-ask --kind confirm` で確認済み
```
