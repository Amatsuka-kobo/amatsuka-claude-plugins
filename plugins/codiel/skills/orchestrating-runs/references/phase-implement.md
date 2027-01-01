# implement の運転

`start-phase implement` の直後に読む。worktree と単位の並べ方は `references/delegation-env.md` に従う。`codiel-state` はオーケストレーターだけが呼び、単位の作業の中では呼ばない。

test-spec を飛ばし、adjust でも仕様を作っていない run では、`brief.md` と契約の通すテストを「なし」とし、ステップの検証コマンドを実行することを書く。手順7では、グループの各ステップの検証コマンドを実行し、test コマンドの全体は最後のグループの後に1回だけ実行する。

`dev-plan.md` のステップが0件の run では、下の手順を行わず `pass-gate implement` へ進む。

1. `dev-plan.md` の全ステップを `step-add --slug <slug> --id <ID> --files '<JSON 配列>' --deps '<JSON 配列>' [--final]` で登録し、`codiel-state waves --slug <slug>` で実行順を得る。非ゼロで終わったら循環依存などの不備として dev-plan へ差し戻す。
2. `waves` の `groups` を先頭から順に処理する。`parallel` グループは1ステップでも手順3〜7で worktree を使い、`serial` グループと方式 b の `final` は worktree を作らず run ブランチ上で1ステップずつ進める(`step-update` には `--worktree`・`--branch`・`--base`・`--head` を付けず、`--report` は付ける)。
3. `parallel` グループの各ステップに `.codiel/runs/<slug>/steps/step-<k>/brief.md` を書く。内容は本文 §3 の契約に、worktree の絶対パス・触るファイル・前提ステップ・`## 環境準備` のコマンド・単位の種類(並列可 / 単独)・実行する通すテスト(該当 `spec.md` の `tests`)・観点ファイル・E2E があるときのレポート出力先(`references/e2e.md`)を加えたものとする。
4. worktree を作ってから `step-update --slug <slug> --id <ステップ> --status running --worktree <repoRoot 相対のパス> --branch <ブランチ名> --base <worktree を作った HEAD>` を1回実行し、契約で `brief.md` の絶対パスを渡して実装の単位を始める(先にフラグなしの `running` を呼んでしまったときは、`--status failed` → `--status pending` の順に戻してから呼び直す)。
5. 完了後、`implementing` の `## 完了報告` の項目を `steps/<単位の名前>/report.md` に書き、環境の失敗があれば実行し直してから、毎回 `step-update --slug <slug> --id <ステップ> --status reviewing --report <report.md のパス>` を呼ぶ。
6. 完了した順に run ブランチへ `git merge --no-ff` し、`step-update --slug <slug> --id <ステップ> --status merged --head <ステップのブランチの HEAD>` で記録する。衝突時は `git merge --abort` して `--status failed` にし、グループ内の他マージ後に worktree を削除して `--status pending` に戻し、新しい HEAD で手順4から直列にやり直す。
7. グループのマージ後、run ブランチ上でそのグループの全通すテスト(作業者が未実行と報告したものを含む)を実行する。test コマンドと `units/` は自分で実行し、`e2e/` は仕様のディレクトリごとの実行の単位にして結果を `steps/merge-test-<g>/report.md` に統合する。環境の失敗以外の失敗は run ブランチ上で直列に修正の単位を進め、`steps/merge-fix-<g>/report.md` に記録する。
8. `dev-plan.md` の `## 生成物` が方式 b のときは、全グループの後に `final` ステップ(生成物の生成とコミット)を run ブランチ上の単位として行う。
9. 全グループと `final` の完了後、implement の差分の保守性のレビューを1回だけ行う。再開したときは、`steps/implement-review/review.md` があればレビューを回し直さず、次のとおり続ける。
   - 採否の無い指摘が残っていれば、先に採否を付ける。
   - 採った指摘が0件か、`steps/implement-review/report.md` があれば、手順10へ進む。
   - `report.md` が無く採った指摘があれば、run ブランチのコミットと差分で直し終えた指摘を確かめてから、残りを直す。
   - 読み取りだけの単位を1つ作る。契約の読むスキルは `reviewing-diffs`、観点ファイルは `<plugin-root>/skills/reviewing-diffs/references/maintainability.md` とする。前提の diff の範囲は `<state の phases.implement.startHead>...<run ブランチ>` とし、入力ファイルには intent、`design.md`(軽量では `dev-plan.md`)、該当する `spec.md`・`cases.md` を渡す。
   - 返った指摘をすべて `steps/implement-review/review.md` に書き、各指摘に `- 採否: 採る` か `- 採否: 採らない` と `- 理由:` を付ける。指摘が無ければ「所見なし」と書く。採否は自分で決める。
   - テスト・`spec.md`・`cases.md` に向く指摘と、直すのにこれらの変更が要る指摘は採らない。直す途中で変更が要ると分かった指摘は、採否を「採らない」に書き換えて理由を残し、先へ進む。
   - 採った指摘が1件以上あれば、run ブランチ上の単独の実装の単位で、採った指摘をすべて直す。契約の読むスキルは `implementing`(`references/fix-mode.md` のレビュー所見由来の修正)、書いてよい範囲は本文 §3 の implement の条項とする。
   - `dev-plan.md` の `## 生成物` が方式 b のときは、ソースを直すたびに(次の項のテストの失敗を直したときを含む)生成コマンドを実行し直し、生成物を run ブランチにコミットする。
   - 採った指摘を直したら、全ステップの通すテストを手順7と同じ分担で実行し直し、失敗は run ブランチ上の修正の単位で直す。結果を `steps/implement-review/report.md` に書く。レビューはし直さない。
10. 手順9の後、`references/e2e.md` に従って E2E レポートをコミットしてから `pass-gate implement` を呼ぶ。
