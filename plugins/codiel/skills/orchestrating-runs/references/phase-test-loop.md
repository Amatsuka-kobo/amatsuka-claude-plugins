# test-loop の運転

`start-phase test-loop` の直後に読む。回帰の実行と判定は `running-regression-tests`、修正は `fixing-failures`、worktree と単位の並べ方は `references/delegation-env.md` に従う。test-loop はテストを新規に書く手順を持たず、記録された全テストが `green` になるまで回帰と修正を繰り返す。

1. `running-regression-tests` に従い、`<testsDir>/**/spec.md` の `tests` 全件とプロジェクトの test コマンドを実行して `.codiel/runs/<slug>/reports/test-run-<n>.md` を書く(`e2e/` の出力先は `references/e2e.md` に従う)。フェーズを戻した後は、`reports/` に既にある `test-run-<n>.md` の最大の番号の続きから数える。
2. NG は仕様のディレクトリごとにまとめ、`step-add --slug <slug> --kind test-loop --id <ID>` で `testLoop.units` に登録して worktree(`test-loop-<k>`)で修正の単位を進める。
   - worktree 作成後に `step-update --slug <slug> --kind test-loop --id <ID> --status running --worktree <repoRoot 相対のパス> --branch <ブランチ名> --base <worktree を作った HEAD>` を1回呼び、契約に失敗した仕様のディレクトリの最新レポートの絶対パス(`references/e2e.md`)を渡す。
   - 完了後に `steps/test-loop-<k>/report.md` を書いて `--status reviewing --report <report.md のパス>` にし、run ブランチへマージして `--status merged --head <worktree ブランチの HEAD>` で記録する(衝突時は `git merge --abort` → `--status failed` とし、他のマージ後に worktree を削除して `--status pending` に戻し新しい HEAD でやり直す)。前の巡で `merged` の要素も次の巡で再登録でき(`k` と `steps/test-loop-<k>/` は維持)、同じディレクトリを上書きする。
3. どの仕様のディレクトリにも属さない失敗(test コマンドだけの失敗)は、run ブランチ上で直列に修正の単位を進め、`steps/test-loop-project/report.md` に書く。
4. `broken` は、先に原因を調べる。原因がプロダクトコードにあるケースは、NG として手順2・3で直す。原因がどちらにあるか決められないケースは、`mark-ask test-loop --slug <slug>` で人に聞く(サブは `undecided` で返す)。原因がテスト側にあると確かめたケースは、人に聞かずに次の順で直す。
   - NG の修正の単位が動いていないときに `set-test-edit --slug <slug>` を呼ぶ。
   - run ブランチ上で、`scripting-tests` に従う単位でテストコードを直す。`cases.md` の誤りは、先に `writing-test-specs` に従って直す。Red の確認は行わず、直したテストの結果を報告する。
   - 期待結果は、intent の `## TOBE` と design.md(軽量では intent の `## 実装方針`)に照らして誤りと分かるときだけ変える。`mode` が `workflow` の親 run には design.md が無いので、`phase-review.md` が入力に挙げるサブ intent とサブの設計の文書に照らす。
   - 単位の完了直後(委譲では `wait-done` 直後)に `clear-test-edit --slug <slug>` を呼ぶ。
   - 直した理由はコミットメッセージの本文に書く。
   - 委譲するときは、Red の確認を行わないこと、期待結果を変えてよい条件、直した理由をコミットメッセージの本文に書くことを、契約の作業内容に写す。
5. 修正の単位を1つ以上行った巡(修正・マージ・全体の再実行)ごとに、再実行の後にオーケストレーターが `record-attempt test-loop --slug <slug>` を1回呼ぶ(上限なし。次のラウンド番号は記録回数 + 1)。1〜3ラウンドは同じ作業者が続投し、4ラウンド以上は2ラウンドごとに作業内容に「行き詰まりの打開」と明記した新しい単位にする(自分で作業するときは従来の方針を捨てて原因の調べ直しから始める)。
6. `green` になった後、`references/e2e.md` に従って E2E レポートをコミットし、`pass-gate test-loop` を呼ぶ。
