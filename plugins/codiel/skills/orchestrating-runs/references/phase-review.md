# review の運転

`start-phase review` の直後に読む。

1. `references/review-common.md` を読み、観点の選定と「レビューの単位の前の準備」を行う。
2. 観点ごとの読み取りだけの単位を始める(委譲時は同じ応答でまとめて出し、`set-domain` は呼ばない)。
3. 全観点の単位が完了したら(委譲時は全待ちが消えたら)、`references/review-common.md` の「所見の統合と投稿」を行う。
4. `complete-phase review` を実行する。
5. `reports/review-<m>.md` に critical・high が1件以上あれば fix-loop へ進み、0件なら本文 §2 の `skip-phase fix-loop` でスキップして triage へ進む。
