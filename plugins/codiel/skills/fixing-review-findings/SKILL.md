---
name: fixing-review-findings
description: Codiel の fix-loop フェーズで、オーケストレーター本体が review-<m>.md の所見の修正の単位と再レビュー、採否と理由の記録、critical・high を直さないときの反論の記録までを運転するときに使う。orchestrating-runs が名指しで起動する。
---

# fix-loop 運転規約

fix-loop フェーズで、`reports/review-<m>.md` の所見の修正と再レビューを、全所見の採否を記録し終え、採用した所見がすべて直り、未決(採否が未記録)の critical・high が0件である状態になるまで進める。採らなかった medium・low は triage フェーズへ持ち越す。review で所見が0件のときはこのスキルを使わず、`orchestrating-runs` §2に従って `skip-phase fix-loop` する。ラウンド管理と通過条件は `../orchestrating-runs/references/phase-fix-loop.md` に従う。作業の契約が1ラウンドで返すと定めるときは、手順7〜9を行わず、ラウンドの区切り・state の更新・返し方は契約に従う。

## 反論・対応・再主張の記録

`rebuttal-<連番>.md`・`resolution-<連番>.md`・`restatement-<連番>.md` の連番は、run の中で回をまたぐ通し番号とし、前の回のファイルを上書きしない。どれもコミットしない。

- 所見ごとに Write ツールで `.codiel/runs/<slug>/reports/<種別>-<連番>.md` に書く。
- 先頭に、所見の見出し `### [<severity>] <一行要約>` と `- 対象:` の行を写す。続けて、反論は `反論: <技術的根拠>`、修正完了は `対応: <commit hash>`、再主張は `再主張: <反論が今も成り立つ理由>` の形で書く。
- 全所見に、所見ブロックの末尾へ `→ 採否: 採用 / 理由: <理由>` か `→ 採否: 不採用 / 理由: <理由>` を追記する。採った所見には「対応」を、採らなかった critical・high には「反論」を記録し、採らなかった medium・low にはこの行だけを残す。

## 修正報告の投稿

1つの `review-<m>.md` に対する対応・反論・再主張を、1件のコメントにまとめて投稿する。`../../references/services/vcs-<state.vcs>.md` の「PR にコメントする」が「行わない」なら投稿せず、記録を手元に残す。

`<m>` は、最新の `review-<m>.md` の番号である。

1. `review-<m>.md` に `- 修正報告:` の行があれば投稿しない。まだ載せていない記録は、次の回の修正報告に載せる。
2. どの `fix-report-*.md` にも載せていない記録を、`reports/fix-report-<m>.md` にまとめる(コミットしない)。`../../references/github-writing.md` に従い、`<!-- codiel:generated -->`、件数(対応・反論・再主張)、各記録の本文の順に書く。投稿前に中断して同じファイルが残っているときは、足りない記録を追記して件数を直す。載せる記録が無く、ファイルも無ければ投稿しない。
3. 「PR にコメントする」で投稿し、`review-<m>.md` の先頭段落の末尾に `- 修正報告: <コメントの URL>`(URL が無ければ出力の ID)を書く。

## 手順

1. 最新の `reports/review-<m>.md` に `- 投稿:` の行が無ければ、`../orchestrating-runs/references/review-common.md` の「所見の統合と投稿」の手順2・3を先に行う。そのファイルから、採否を記録していない所見と、採用して `resolution-<連番>.md` が無い所見を抽出する。review フェーズの `review-<m>.md` は全所見を重大度によらず直し、再レビューの `review-<m>.md` は critical・high を直して medium・low を直さない。直す所見は、対象コード・intent・`design.md`・`spec.md` と突き合わせて技術的に検証する。`state.mode` が `workflow` の run では、`design.md` の代わりに、`orchestrating-runs` の `references/phase-review.md` が入力ファイルに挙げるサブ intent とサブの設計の文書を使う。読み取りだけの単位で調査してよいが、妥当性の最終判断はオーケストレーター自身が行う。所見ごとに採否と理由を記録する。
2. 所見がテスト・`spec.md`・`cases.md` の誤りや不足に向くときは、`codiel-run codiel-state.mjs set-test-edit --slug <slug>` を実行してから、`writing-test-specs`・`scripting-tests` に従う単位でテスト側を先に直す(振る舞いを変える修正ではコード修正前にテストの失敗を確かめる)。その単位が終わった直後(委譲したときは `waits/<id>.md` に書いて `wait-done` した直後)に `codiel-run codiel-state.mjs clear-test-edit --slug <slug>` を実行する。
3. 採用した所見のうち、コードの修正が必要なものは、ドメインごとに実装の修正の単位(`implementing` の `references/fix-mode.md` の (b) レビュー所見由来)で直し、完了した所見ごとに `resolution-<連番>.md` を記録する。持続層の文書(`docs/intents/domains/`・`docs/intents/design/`)を指す所見は、単位に出さずにオーケストレーターが直し、同じく記録する。
4. 不採用にした critical・high は修正せず、`rebuttal-<連番>.md` を記録し、要約・反論根拠・`rebuttal-<連番>.md` のパスを「反論済み一覧」に追記する。
5. 1つの `review-<m>.md` に対する修正サイクルがすべて返った時点で(修正を1件以上出したときだけ)、`codiel-run codiel-state.mjs record-attempt fix-loop --slug <slug>` を1回呼ぶ。
6. `running-regression-tests` の手順で回帰全体を実行する。パスしたら `../../references/services/vcs-<state.vcs>.md` の「push する」で PR のブランチを最新化し(「行わない」なら飛ばす)、「修正報告の投稿」を行う。
7. 修正を1件以上出したか、このラウンドで critical・high を不採用にしたときは、`../orchestrating-runs/references/review-common.md` を読んで観点を選び直して準備を行い、`reviewing-diffs` で `review-<m+1>.md` を作成する。再レビューの契約には「反論済み一覧」を載せない。採用が0件で、このラウンドに critical・high の不採用も無いときは、再レビューをせず手順9へ進む。
8. 「反論済み一覧」と同じ所見が反論を覆す新根拠なしに再報告されたときは、再反論せず1度だけ `restatement-<連番>.md` を記録して件数から除外する(新根拠を伴う場合は未決に戻す)。除外後に、採否が未記録の critical・high か、採用して未修正の所見が残っていれば手順1に戻る。どちらも無ければ、採否が未記録の medium・low に `→ 採否: 不採用 / 理由: <理由>` を追記し、「修正報告の投稿」を行って手順9へ進む。
9. 全所見の採否を記録し終え、採用した所見がすべて直り、未決(採否が未記録)の critical・high が0件であるときに、E2E レポートなどのコミットを済ませてから `codiel-run codiel-state.mjs pass-gate fix-loop --slug <slug>` でフェーズを完了する。
