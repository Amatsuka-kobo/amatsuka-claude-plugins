---
name: syncing-intents
description: Codiel の intent-sync フェーズで、オーケストレーター本体が run の間に決まった振る舞いと実装方針などの変更を intent 文書へ書き戻し、持続層の領域ファイルへ取り込み、run の変更を設計資料へ書くときに使う。orchestrating-runs が名指しで起動する。
---

# intent-sync 運転規約

intent-sync フェーズで、オーケストレーター自身が (1) intent 文書への書き戻し、(2) 持続層の領域ファイル(`docs/intents/domains/<領域>.md`)への取り込み、(3) 持続層の設計資料(`docs/intents/design/<種別>.md`)の更新を行う。書式は `../../references/intent-format.md`、執筆は `../../references/intent-writing.md` に従う。

## 制約と確認の規則

- `## TOBE` は、`discussion.md` の「状態: 決定」の論点・adjust・`references/persistent-layer.md` の違反の確認で、ユーザーが決めた変更だけを反映する。実装が `## TOBE` と違っていても、決まった変更に当たらなければ、`## TOBE` を直さずに review に任せる。
- 領域ファイルの既存の記述の改訂と削除は、`references/persistent-layer.md` の確認を終えた内容だけを書く。このスキルで呼ぶ `codiel-state` は `mark-ask`・`resume`・`get`・`subs` と、相談の委譲の `wait-add`・`wait-done` に限る。
- `state.mode` が `workflow` の run では、手順1〜5を、親 intent と全サブ intent を対象に行う。書き戻しは、変更が当たる intent に書く。手順6は、`references/persistent-layer.md` の「サブ intent を持つ run」に従い、run で1回だけ行う。手順6の `domains` が空かどうかは、全 intent の `domains` を合わせて判定する。取り込まなかった理由と `## 意図的な制約` の行の有無は、`domains` が空の intent ごとに引き継ぐ。サブは `codiel-state subs --slug <slug>` で読む。
- intent の `status` は変えない(`done` は finalize だけが付ける)。コミットは `pass-gate` 直後に `orchestrating-runs` §2.1に従って行う。

## 手順

1. `discussion.md`・`design.md`・`dev-plan.md`・intent の `## 変更履歴` と run の差分を intent と照らし、intent と違う内容を洗い出す。
2. 決まった振る舞いの変更で、まだ `## TOBE` に無いものを反映する。決定の内容を、要約や言い換えで変えない。
3. run の間に変わった `## 実装方針` などを、実際の内容に直す。`## 非スコープ` は、`## TOBE` と同じく、ユーザーが決めた変更だけを反映する。
4. 書き戻しがあれば `## 変更履歴` に日付・セクション名・変更内容の要約・きっかけ(discuss、adjust、実装など)を1行追加する。
5. 書き戻した箇所(ファイルパスとセクション名)を確かめる。
6. intent の `domains` が空なら、領域ファイルへの取り込みを飛ばして手順7へ進む。取り込まなかった理由と、`## 意図的な制約` の行の有無を finalize の結果レポートへ引き継ぐ。`domains` が空でなければ、このスキルの `references/persistent-layer.md` を読んで従う。
7. `domains` の有無によらずこのスキルの `references/design-docs.md` を読んで設計資料を更新する。

## `## 変更履歴` の記録例

以下は形の例であり、実際の日付・セクション名・内容・きっかけに置き換える。

```markdown
## 変更履歴

- 2026-10-05 / `## TOBE` / 「保存状態が画面の右上にも表示される」を追加 / discuss の論点2の決定
```
