# review の観点と所見の統合

review に入ったときと、fix-loop で再レビューの単位を始める前に読む。

## 観点を選ぶ規則

`<plugin-root>/skills/reviewing-diffs/references/` にある `application`・`doc`・`security`・`generic` の4観点から選ぶ(`Glob` か `ls` でファイルの存在を確かめる)。

- `git diff --name-only <base>...<branch>`(契約の「diff の範囲」と同じ値)の変更パスと内容に、画面・API とサーバーの処理・スキーマとデータ・インフラと CI の定義のどれかがあれば、`application` を選ぶ。
- `doc` と `security` は毎回選ぶ。
- `generic` は、`application` に当たらず、`doc` の担当(Markdown 文書、`docs/intents/` の intent 文書、agenda・discussion・design・dev-plan)でもない変更パスがあるときだけ選ぶ。
- fix-loop の再レビューも同じ規則で選び直し、前回所見が出た観点だけに絞らない。
- 選んだ観点ごとに読み取りだけの単位を1つ作り、契約の「観点ファイル」に `<plugin-root>/skills/reviewing-diffs/references/<観点>.md` を渡す。

## レビューの単位の前の準備

レビューの作業者にテストや型検査を実行させず、契約を書く前にオーケストレーターが次を用意する(動いている単位がある間は `delegation-env.md` の条件に従う)。

1. 現在の HEAD を確認し、最新の `test-run-<n>.md` の `- 実行時の HEAD:` から現在の HEAD までの変更が結果に影響しないパス(`docs/intents/**`、`<runsDir>/<slug>/`、`<testsDir>/**` の `spec.md`・`cases.md`・`reports/**`)だけならその `test-run-<n>.md` を使う。それ以外(`test-run` 不在・HEAD 行不在・テストや製品コードの変更あり)なら、run ブランチ上でプロジェクトの test コマンドだけを1回実行する(E2E は実行しない)。
2. 型検査コマンド(コンテキストの宣言、無ければ `package.json` の `scripts.typecheck`、どちらも無ければ「型検査なし」)を1回実行する。
3. `.codiel/runs/<slug>/reports/review-checks-<m>.md` に現在の HEAD、使った `test-run` のパスまたは test コマンド結果、型検査コマンドと終了コード、失敗時の出力抜粋を書き、各観点の契約の「入力ファイル」に `review-checks-<m>.md`(および使った `test-run-<n>.md`)の絶対パスを追加する。

## 所見の統合と投稿

全観点の単位が完了し、委譲時は各返答の `waits/<id>.md` への書き込みと `wait-done` がすべて済んでから行う。`<m>` はレビューの回(review が1、fix-loop の再レビューごとに +1)である。フェーズを戻した後は、`reports/` に既にある `review-<m>.md` の最大の番号の続きから数える。

1. `.codiel/runs/<slug>/reports/review-<m>.md` を書く。再開時に既にあるファイルを書き直すときは、`- 投稿:` の行を残す。
   - 先頭段落(所見一覧の外)に、選んだ観点ごとの名前と選定理由(当たった変更パス)、および再レビューで反論済み一覧により除外した所見があればその件数と要約を書く。作業者が、持続層の `## 見送った所見` と同じために所見に出さなかったと返した指摘も、所見一覧に入れずここに件数と要約を書く。作業者が「結果が無かった」と返したテスト・型検査の確認結果も所見一覧に入れずここに記録する。作業者が返した、対応するテストが無い振る舞いの確認方法も、振る舞いごとにここへ書く(finalize の完了判定が使う)。
   - 所見を severity 順(`critical` → `high` → `medium` → `low`)に並べ、同じ対象・内容の重複は最高 severity で1件に統合して観点を併記する。各所見は `reviewing-diffs` が返した見出し `### [<severity>] <一行要約>` と項目(`- 観点:`・`- 対象:`(`src/...:42` 形式)・`- 抜粋:`・`- 内容:`・`- 根拠:`・`- 提案:`)をそのまま保つ。
   - 再レビューの medium・low の所見のうち、前回までに不採用と記録した medium・low と同じ対象・内容のものは、採否を決め直さず、その所見ブロックの末尾に前回の `→ 採否:` の行を写す。
   - 再レビューでは、直前の回の `review-<m>.md` にある不採用の medium・low のうち、今回の所見に同じ対象・内容のものが無く、現在のコードに問題が残っているものを、`→ 採否:` の行ごと所見一覧に写す。写しただけの所見は投稿しない。
   - 統合した所見が0件のときは「所見なし」と書く。
2. `<plugin-root>/references/services/vcs-<state.vcs>.md` の「PR にコメントする」が「行わない」なら投稿せず、`review-<m>.md` の作成で終える。
3. そうでなければ `<plugin-root>/references/github-writing.md`(画像は `<plugin-root>/references/github-writing-images.md`)に従い、概要と所見を1件のコメントにまとめて投稿する。
   - 本文は `.codiel/runs/<slug>/reports/review-post-<m>.md` に Write で書く。`<!-- codiel:generated -->`、概要(件数・severity 内訳・fix-loop 対象の有無)、所見の順に並べる。
   - 所見は `review-<m>.md` の順に並べ、見出し `### [<severity>] <一行要約>` と `- 対象:`・`- 内容:`・`- 提案:` の項目で書く。
   - 「PR にコメントする」で投稿し、`review-<m>.md` の先頭段落の末尾に `- 投稿: <コメントの URL>`(URL が無ければ出力の ID)を書く。この行が既にある `review-<m>.md` は投稿しない。
   - 本文が長すぎて投稿に失敗したときは、low、medium の順に所見を見出しと `- 対象:` だけに縮め、1件のコメントのまま投稿し直す。
