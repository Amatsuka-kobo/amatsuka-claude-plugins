---
name: fixing-review-findings
description: Codiel の fix-loop フェーズで、オーケストレーター本体が review-<m>.md の全所見の採否を決め、採った所見の修正の単位と、critical・high を採らないときの反論の記録までを運転するときに使う。orchestrating-runs が名指しで起動する。
---

# fix-loop 運転規約

fix-loop フェーズで、`reports/review-<m>.md` の全所見を重大度によらず検証して採否を決め、採った所見の修正と再レビューを、全所見の採否を記録し終え、採用した所見がすべて直り、未決(採否が未記録)の critical・high が0件である状態になるまで進める。採らなかった medium・low は triage フェーズへ持ち越す。review で所見が0件のときはこのスキルを使わず、`orchestrating-runs` §2に従って `skip-phase fix-loop` する。ラウンド管理とゲートの回数・通過条件は `../orchestrating-runs/references/phase-fix-loop.md` に従う。作業の契約が1ラウンドで返すと定めるときは、手順7〜9を行わず、ラウンドの区切り・state の更新・返し方は契約に従う。

## 反論・対応・再主張の記録と投稿

`rebuttal-<連番>.md`・`resolution-<連番>.md`・`restatement-<連番>.md` の連番は、run の中で回をまたぐ通し番号とし、前の回のファイルを上書きしない。どれもコミットしない。

- 本文は `../../references/github-writing.md` に従って組み立て、`<!-- codiel:generated -->` を含める。反論は `反論: <技術的根拠>`、修正完了は `対応: <commit hash>` の形で書く。
- 所見ごとに Write ツールで `.codiel/runs/<slug>/reports/<種別>-<連番>.md` に書く。
- github モードでは、別の Bash 呼び出しで `gh api` を `-F body=@<そのパス>` で呼んで1回1件ずつ投稿する。投稿先は `reports/review-<m>.md` の該当所見に追記済みの PR コメント URL への返信とする(反論で URL が未記録なら新規コメントにする。再レビューの投稿時も各行コメントの URL を `reports/review-<m>.md` の該当所見に追記しておく)。
- local モードでは投稿せず、ファイルを手元に残す。
- 全所見に、所見ブロックの末尾へ `→ 採否: 採用 / 理由: <理由>` か `→ 採否: 不採用 / 理由: <理由>` を追記する。採った所見には「対応」を、採らなかった critical・high には「反論」を記録し、採らなかった medium・low にはこの行だけを残す。

## 手順

1. 最新の `reports/review-<m>.md` から、採否を記録していない所見と、採用して `resolution-<連番>.md` が無い所見を、重大度によらず抽出し、対象コード・intent・`design.md`・`spec.md` と突き合わせて技術的に検証する。`state.mode` が `workflow` の run では、`design.md` の代わりに、`orchestrating-runs` の `references/phase-review.md` が入力ファイルに挙げるサブ intent とサブの設計の文書を使う。読み取りだけの単位で調査してよいが、妥当性の最終判断はオーケストレーター自身が行い、検証できた所見は採用、技術的に不当か直す価値がない所見は不採用とし、理由とともに記録する。
2. 所見がテスト・`spec.md`・`cases.md` の誤りや不足に向くときは、`node <plugin-root>/scripts/codiel-state.mjs set-test-edit --slug <slug>` を実行してから、`writing-test-specs`・`scripting-tests` に従う単位でテスト側を先に直す(振る舞いを変える修正ではコード修正前にテストの失敗を確かめる)。その単位が終わった直後(委譲したときは `waits/<id>.md` に書いて `wait-done` した直後)に `node <plugin-root>/scripts/codiel-state.mjs clear-test-edit --slug <slug>` を実行する。
3. 採用した所見のうち、コードの修正が必要なものは、ドメインごとに実装の修正の単位(`implementing` の `references/fix-mode.md` の (b) レビュー所見由来)で直し、完了した所見ごとに `resolution-<連番>.md` を記録・投稿する。
4. 不採用にした critical・high は修正せず、`rebuttal-<連番>.md` を記録・投稿し、要約・反論根拠・PR コメント URL(local モードでは `rebuttal-<連番>.md` のパス)を「反論済み一覧」に追記する。
5. 1つの `review-<m>.md` に対する修正サイクルがすべて返った時点で(修正を1件以上出したときだけ)、`node <plugin-root>/scripts/codiel-state.mjs record-attempt fix-loop --slug <slug>` を1回呼ぶ。修正が返るごとに修正 diff を `mcp__plugin_codiel_raguel__evaluate_code` に通す(回数は `phase-fix-loop.md` に従う。`STOP`・`ASK` は `raguel-gating` に従う)。
6. `running-regression-tests` の手順で回帰全体を実行する。パスしたら github モードでは `git push` で PR ブランチを最新化する(local モードでは push しない)。
7. 修正を1件以上出したか、このラウンドで critical・high を不採用にしたときは、`../orchestrating-runs/references/review-common.md` を読んで観点を選び直して準備を行い、`reviewing-diffs` で `review-<m+1>.md` を作成する。再レビューの契約には「反論済み一覧」を載せない。採用が0件で、このラウンドに critical・high の不採用も無いときは、再レビューをせず手順9へ進む。
8. 「反論済み一覧」と同じ所見が反論を覆す新根拠なしに再報告されたときは、再反論せず1度だけ `restatement-<連番>.md` を記録・投稿して件数から除外する(新根拠を伴う場合は未決に戻す)。除外後に、採否が未記録の所見(新しい critical・high を含む)か、採用して未修正の所見が残っていれば手順1に戻る。
9. 全所見の採否を記録し終え、採用した所見がすべて直り、未決(採否が未記録)の critical・high が0件であるときに、最後の評価の後に HEAD が動いていれば再評価した上で、最終の `PROCEED` の `evaluationId` を渡して `node <plugin-root>/scripts/codiel-state.mjs pass-gate fix-loop --slug <slug> --evaluation-id <id> --verdict PROCEED` でフェーズを完了する。
