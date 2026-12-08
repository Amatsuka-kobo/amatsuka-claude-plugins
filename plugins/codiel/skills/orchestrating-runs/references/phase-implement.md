# implement の運転

`start-phase implement` の直後に読む。worktree と単位の並べ方は `references/delegation-env.md` に従う。`codiel-state` はオーケストレーターだけが呼び、単位の作業の中では呼ばない。

1. `dev-plan.md` の全ステップを `step-add --slug <slug> --id <ID> --files '<JSON 配列>' --deps '<JSON 配列>' [--final] [--domain <名前>]` で登録し、`codiel-state waves --slug <slug>` で実行順を得る。非ゼロで終わったら循環依存などの不備として `dev-plan.md` を直して再ゲートする。
2. `waves` の `groups` を先頭から順に処理する。`parallel` グループは1ステップでも手順3〜8で worktree を使い、`serial` グループと方式 b の `final` は worktree を作らず run ブランチ上で1ステップずつ本文 §4 の `set-domain` を使って進める(`step-update` には `--worktree`・`--branch`・`--base`・`--head` を付けず、`--report` と `--review` は付ける)。
3. `parallel` グループの各ステップに `.codiel/runs/<slug>/try-<n>/steps/step-<k>/brief.md` を書く。内容は本文 §3 の契約に、worktree の絶対パス・触るファイル・前提ステップ・`## 環境準備` のコマンド・単位の種類(並列可 / 単独)・実行する通すテスト(該当 `spec.md` の `tests`)・観点ファイル・E2E があるときのレポート出力先(`references/e2e.md`)を加えたものとする。
4. worktree を作ってから `step-update --slug <slug> --id <ステップ> --status running --worktree <repoRoot 相対のパス> --branch <ブランチ名> --base <worktree を作った HEAD>` を1回実行し、契約で `brief.md` の絶対パスを渡して実装の単位を始める(先にフラグなしの `running` を呼んでしまったときは、`--status failed` → `--status pending` の順に戻してから呼び直す)。
5. 完了後、`implementing` の `## 完了報告` の項目を `steps/<単位の名前>/report.md` に書き、環境の失敗があれば実行し直してから、毎回 `step-update --slug <slug> --id <ステップ> --status reviewing --report <report.md のパス>` を呼んで読み取りだけのタスクレビューの単位を始める(並列可)。
   - 観点は仕様適合(`dev-plan.md` と受け入れ基準への一致)と品質とし、完了報告に挙がった整理のコミットが `implementing` の「通常モードの手順」の手順4-5(整理)の条件に収まっていれば計画外の変更に数えない。
   - 結果を `task-review-<回>.md`(`<回>` は要素の `attempts` + 1。所見が無い観点には「所見なし」)に書く。
6. 所見があれば上限なしで修正ループを回す。修正前に `step-update --slug <slug> --id <ステップ> --status running` を呼び(`attempts` が +1 されラウンド番号になる)、修正後に `report.md` を更新して手順5の再レビューを行う。1〜3ラウンドは同じ作業者が続投し、4ラウンド以上は2ラウンドごとに作業内容に「行き詰まりの打開」と明記した新しい単位にする(自分で作業するときは従来の方針を捨てて原因の調べ直しから始める)。
7. レビュー通過順に run ブランチへ `git merge --no-ff` し、`step-update --slug <slug> --id <ステップ> --status merged --head <ステップのブランチの HEAD> --review <最終回の task-review-<回>.md のパス>` で記録する。衝突時は `git merge --abort` して `--status failed` にし、グループ内の他マージ後に worktree を削除して `--status pending` に戻し、新しい HEAD で手順4から直列にやり直す。
8. グループのマージ後、run ブランチ上でそのグループの全通すテスト(作業者が未実行と報告したものを含む)を実行する。test コマンドと `units/` は自分で実行し、`e2e/` は仕様のディレクトリごとの実行の単位にして結果を `steps/merge-test-<g>/report.md` に統合する。環境の失敗以外の失敗は run ブランチ上で直列に修正の単位を進め、`steps/merge-fix-<g>/report.md` に記録する。
9. `dev-plan.md` の `## 生成物` が方式 b のときは、全グループの後に `final` ステップ(生成物の生成とコミット)を run ブランチ上の単位として行う。
10. 全グループと `final` の完了後、`references/e2e.md` に従って E2E レポートをコミットし、`raguel-gating` の implement の行に従って `evaluate_code` を1回呼んで `pass-gate implement` する。
