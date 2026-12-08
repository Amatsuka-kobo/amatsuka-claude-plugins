# 設計ウォークスルー(design フェーズ)

`design.md` を書き終えたら、`evaluate_design` を呼ぶ前に次を行う。回答待ちの `mark-ask design --slug <slug> --kind confirm` と `resume` は `../SKILL.md` に従う。

1. `design.md` の要点(方針・変更対象・影響を受ける機能単位・リスク)と、`discussion.md` の各決定の反映箇所を提示する。再協議事項があるときは最初に提示する。
2. `## 影響を受ける機能単位` に新しい画面の名前の候補(`e2e/frontend/(候補: ...)`)があれば、画面ごとに `e2e/frontend/<画面名>` の仕様の名前を候補から AskUserQuestion で聞く。候補の外の答えは、英小文字ケバブケースの1セグメントに直した形を示して確かめる。
3. 修正要望と決まった画面名を `design.md` に反映し、再度ウォークスルーする(`record-attempt` は呼ばない)。要望が `discussion.md` の決定の変更を含むときは、先に該当論点の記録を更新する。
4. `## 影響を受ける機能単位` に候補の行が1件も残らず、すべて通常の ID に書き換わった状態でユーザーの承認を得てから `raguel-gating` の `evaluate_design` へ進む。
