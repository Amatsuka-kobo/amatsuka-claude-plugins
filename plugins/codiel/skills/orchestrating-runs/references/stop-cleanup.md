# stop の前の後片付けと完了報告

run を止めるとき(人が中止を選んだとき、`intent-updated` で止めるとき、別の try を始めるとき、ゲートの裁定で止めるときなど、`codiel-state stop` を呼ぶすべての場面)に読む。

1. `codiel-state get --slug <slug>` の `waits` に残っている委譲を出どころで分けて片付ける(`waits` が残っていると `stop` は失敗する)。
   - 今のセッションで出した委譲: `taskId` があれば `TaskStop` で止める。待ちが1件だけなら `wait-clear` で消し、他の待ちが残るなら止めた旨を `.codiel/runs/<slug>/try-<n>/waits/<id>.md` に書いて `wait-done --slug <slug> --id <id>` で1件ずつ消す(`wait-clear` は全件を消すため使わない)。`taskId` が無ければ完了通知を待ち、返答を書いて `wait-done` する。
   - 前のセッションから残った待ち: `codiel-state wait-clear --slug <slug>` で消す。
   - `--abandon-waits` は、今のセッションの委譲を止めず完了も待たずに止めると人が明示的に決めたときだけ `stop` に付ける。
2. 未コミットの E2E のレポートが残っていれば、`stop` の前に `references/e2e.md` の手順でコミットする。
3. `waits` が空になってから、残っている worktree とそのブランチをすべて削除する。`mode` が `workflow` の run では、`subs --slug <slug>` の出力で `merged` が false のサブの worktree とブランチも削除する。github モードでは、未マージのサブ PR を `gh pr close <PR>` で閉じる。`<PR>` は、`subs` の出力の `prUrl` である。`prUrl` が null のサブは、閉じない。
4. `codiel-state stop --slug <slug> --reason <理由>` を実行する。止めた後に失敗の記録を書く経路では、失敗の記録を書き終えてから、手順5の一覧を行う。
5. 止めた理由によらず、完了報告に次の2つを一覧する(該当が無ければそれぞれ「なし」と書く)。
   - 同じ slug の全 try の `reports/failure-records.md` のうち未写しのエントリ(`references/failure-records.md` の「手元の記録」の定義): タイトルと手元の記録のパス
   - 同じ slug の全 try の `reports/fix-decisions.md` の行: intent へ未反映の修正判断の一覧

`mode` が `workflow` の run では、手順5の2つの一覧に、同じ slug の全 try の `subs/<サブ>/reports/` の `failure-records.md` と `fix-decisions.md` を含める。失敗の記録は、`subs/<サブ>/archive/*/reports/failure-records.md` も含める。

`mode` が `workflow` の run を止めた後に、親 intent の `status` を書き換えるときは、全サブ intent にも同じ値を書く。
