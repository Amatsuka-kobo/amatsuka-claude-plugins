# fix-loop の運転

`start-phase fix-loop` の直後に読む。所見の検証・修正・反論の記録は `fixing-review-findings` に、単位の並べ方は `references/delegation-env.md` に従う。

## ゲートの回数と通過の時点

- 修正の単位が1件返るごとに、いつも fix-loop の `startHead` から現在の HEAD までの範囲で `evaluate_code` を呼ぶ。
- 再レビューで critical・high(反論済みを除く)が0件になった後に1回だけ、現在の HEAD で評価した `PROCEED` の `evaluationId` を渡して `pass-gate fix-loop` を呼ぶ(最後の評価後に E2E レポートのコミットなどで HEAD が動いていれば再評価してから渡す)。

## ラウンド・状態管理・記録

- 1つの `review-<m>.md` に対する修正1サイクル(テスト側・コード側・複数ドメインすべてを含む)で1件以上の修正を出したとき、サイクルの全修正が返った時点でオーケストレーターが `record-attempt fix-loop --slug <slug>` を1回呼ぶ(上限なし。次のラウンド番号は記録回数 + 1)。
- ドメイン別の作業者ごとに1〜3ラウンドは同じ作業者が続投し、4ラウンド以上は2ラウンドごとに(4・5、6・7、…)作業内容に「行き詰まりの打開」と明記した新しい修正の単位にする(自分で作業するときは従来の方針を捨てて原因の調べ直しから始める。再レビューの扱いは変えない)。
- 所見がテスト・`spec.md`・`cases.md` に向くときは `set-test-edit --slug <slug>` を呼んでからテスト側の修正の単位を始め、完了直後(委譲では `wait-done` 直後)に `clear-test-edit --slug <slug>` を呼んでからコード側の修正に進む。
- 回帰通過後、github モードでは再レビュー前に `git push` し、`references/review-common.md` を読んで観点の再選定と事前準備を行ってから再レビューを行う(再レビューの契約の `## 入力ファイル` には、`phase-review.md` の手順2と同じ値を1行で書く)。反論済み一覧と同じ指摘は本文 §3 に従って除外した上で `reports/review-<m+1>.md` に統合する。
- `pass-gate` の後に次の記録を残す。
  - 直した所見に設計時に想定していなかった仕様漏れ・考慮漏れがあったとき: `references/failure-records.md` を読み、漏れごとに失敗の記録を書く。
  - 設計を変える修正を採ったとき: `.codiel/runs/<slug>/try-<n>/reports/fix-decisions.md`(無ければ先頭行 `# 修正判断(<slug> try-<n>)` で作成。コミットしない)へ `| <論点> | <決定> | <理由> |` の行を1件ずつ追記する(finalize で intent へ写す)。
