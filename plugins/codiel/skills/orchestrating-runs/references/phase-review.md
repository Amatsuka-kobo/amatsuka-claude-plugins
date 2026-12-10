# review の運転

`start-phase review` の直後に読む。

1. `references/review-common.md` を読み、観点の選定と「レビューの単位の前の準備」を行う。
2. 観点ごとの読み取りだけの単位を始める(委譲時は同じ応答でまとめて出し、`set-domain` は呼ばない)。契約の `## 入力ファイル` には、`git diff <範囲>` の範囲(契約の前提「diff の範囲」の値)、intent、`design.md`(軽量では intent と `dev-plan.md`)、`<testsDir>/**` と記録されたテスト、持続層、`architecture`(§0 の `resolveDocPaths` が返す `architecture` のパス。無ければ「なし」)を1行で書く。
   - `mode` が `workflow` の run では、`design.md` の代わりに、全サブ intent と、サブごとの設計の文書を入力ファイルに書く。標準のサブは `<runsDir>/<slug>/<サブ>/design.md`、軽量のサブは `<runsDir>/<slug>/<サブ>/dev-plan.md` である。サブは `codiel-state subs --slug <slug>` で読む。fix-loop の再レビューの契約も同じにする。
3. 全観点の単位が完了したら(委譲時は全待ちが消えたら)、`references/review-common.md` の「所見の統合と投稿」を行う。
4. `complete-phase review` を実行する。
5. `reports/review-<m>.md` に critical・high が1件以上あれば fix-loop へ進み、0件なら本文 §2 の `skip-phase fix-loop` でスキップして triage へ進む。
