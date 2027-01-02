# worktree とテストを実行する単位

test-code・implement・test-loop・fix-loop に入ったときに読む。

## worktree

test-code・implement・test-loop の並列の単位として登録した要素は、作業者によらず1要素につき1つの worktree で作業し、直列の単位(`serial` グループ・`final`・run ブランチ上の修正)は run ブランチ上で作業する。

- パスは `.codiel/worktrees/<slug>/<名前>`(run 内で一意)、ブランチは `codiel/<slug>.w-<名前>` とする。`<名前>` は implement が `step-<k>`、test-code が `test-code-<k>`、test-loop の修正が `test-loop-<k>` であり、`<k>` は該当テーブル(`implement.steps`・`testCode.units`・`testLoop.units`)への登録順(1始まり、test-loop の再登録でも不変)とする。
- そのグループや仕様のディレクトリを始める時点の run ブランチ HEAD を起点に、`git worktree add -b codiel/<slug>.w-<名前> .codiel/worktrees/<slug>/<名前> <run ブランチ>` で作成する。run の最初の worktree 作成時に `.codiel/worktrees/` を `.git/info/exclude` へ追加する。
- worktree 開始時に `dev-plan.md` の `## 環境準備` のコマンドで依存をインストールする。「なし」のときは `<plugin-root>/skills/implementing/references/worktree.md` の「lockfile ごとの既定のインストールコマンド」の表から選び、該当する lockfile が無ければ省く。
- `state.mode` が `workflow` の run では、全サブの `<runsDir>/<slug>/<サブ>/dev-plan.md` の `## 環境準備` のコマンドを、重なりを除いて実行する。
- worktree 内のコマンドは単独の `cd` を使わず、`git -C <パス>` か `( cd <パス> && <コマンド> )` で実行する。
- マージ済みの worktree は直後に `git worktree remove` してブランチを削除し、空になった `.codiel/worktrees/<slug>/` はリポジトリ相対パスの `rmdir` で消す。失敗した worktree は run 終了まで残し、やり直すときは削除してから新しい HEAD で作り直す。

## 並列に進める場合

単位を並列に進めるかは運用方針に任せる。並列に進めるのは、書き込み先が重ならず、互いの成果を入力にせず、テストを実行する場合は下の「並列可の単位」に当たる単位(上限4件)に限る。

中でテストを実行する単位(test-code、test-code のレビューの指摘の修正、implement の実装・修正、マージ後の `e2e/` 実行、test-loop・fix-loop の `e2e/` 回帰実行、test-loop の修正、run ブランチ上の修正、環境の失敗の実行し直し。読み取りだけのレビューは対象外)は次の2種類に分ける。

- 並列可の単位: 実行するテストの仕様のディレクトリがすべて `spec.md` の frontmatter で `parallel: true` を持つ単位。同じフェーズで動いている対象単位が無いか並列可の単位だけのときに始め、同時に4件まで進める(委譲時は同じ応答でまとめて出す)。implement では、2ステップ以上のグループでそのステップの通すテストがすべて `parallel: true` のときだけ並列可とし(通すテストが「なし」のステップは、検証コマンドが実行するテストで判定し、確かめられないテストを含むときは単独にする)、1ステップのグループ・`serial`・`final`・衝突後のやり直しは単独の単位にする。
- 単独の単位: 並列可に当たらない単位(`parallel` の無い仕様を含む implement・test-code・test-loop 修正、test-loop と fix-loop の `e2e/` 回帰実行、run ブランチ上の修正など)。動いている対象単位が無いときだけ始め、終わるまで同じフェーズの他の単位を始めない。

オーケストレーターが run ブランチ上で直列に実行するテスト(プロジェクトの test コマンドと `units/` のテスト)は、動いている対象単位が無ければ全件を、並列可の単位だけが動いていれば `parallel: true` の仕様のテストだけを実行し、単独の単位が動いている間は実行しない。

## 環境の失敗

サーバー未起動・接続拒否・ポート競合・必要サービスの不在など環境起因の失敗は、未実装やプロダクトの失敗に数えない。

- 作業者が報告した環境の失敗と自分が実行したテストの環境の失敗は、動いている対象単位が無いときに1回だけ単独で実行し直し、元の報告の末尾に `## 実行し直し` セクションとして追記する(state は変えず、再開時はこのセクションの有無で実施済みを判定する)。
- 実行し直しても環境の失敗が残るときは、`references/advisor.md` に従って相談し、「記録に無いので人に回す」が返ったときだけ、待ちがすべて消えてから(本文 §2.4)、`mark-ask <phase> --slug <slug>` の後に人に確認する。

## 報告の置き場

単位の報告と自分の実行結果は、委譲先の返答または自分の結果からオーケストレーターが `.codiel/runs/<slug>/` 配下の次のパスに書く(brief を書く単位は同じディレクトリに `brief.md` を置く)。`<g>` はステップの `group.index`(0始まり) + 1 である。

| 報告 | 置き場 |
| --- | --- |
| `parallel` グループの各ステップ・test-code・test-loop の各仕様のディレクトリ | `steps/<worktree の名前>/report.md` |
| `serial` グループと `final` | `steps/step-<k>/report.md` |
| design のレビューの指摘と採否 | `steps/design-review/review.md` |
| test-spec のレビューの指摘と採否 | `steps/test-spec-review/review.md` |
| test-spec のレビューの指摘の修正 | `steps/test-spec-review/report.md` |
| test-code のレビューの指摘と採否 | `steps/test-code-review/review.md` |
| test-code のレビューの指摘の修正 | `steps/test-code-review/report.md` |
| implement のレビューの指摘と採否 | `steps/implement-review/review.md` |
| implement のレビューの指摘の修正 | `steps/implement-review/report.md` |
| グループのマージ後の修正 | `steps/merge-fix-<g>/report.md` |
| グループのマージ後のテスト実行(自分の実行結果と `e2e/` 単位の報告の統合) | `steps/merge-test-<g>/report.md` |
| test-code のどの `spec.md` の `tests` にも無いテストの修正 | `steps/test-code-project/report.md` |
| test-loop のどの仕様のディレクトリにも属さない失敗の修正 | `steps/test-loop-project/report.md` |
| test-loop の `broken` の修正 | `steps/test-loop-broken/report.md` |
| test-loop の回帰(自分の実行結果と `e2e/` 単位の報告の統合) | `reports/test-run-<n>.md` |
| fix-loop の回帰 | `reports/test-run-<n+1>.md` |
| adjust の全テストの回帰 | `reports/test-run-<n>.md`。`<n>` は既にある最大の番号の続き |
| 判断の記録(本文 §2.5) | `reports/decisions.md` |
