# stop の前の後片付けと完了報告

run を止めるとき(人が中止を選んだとき、Workflow モードで始め直すために止めるときなど、`codiel-state stop` を呼ぶすべての場面)に読む。

1. `codiel-state get --slug <slug>` の `waits` に残っている委譲を出どころで分けて片付ける(`waits` が残っていると `stop` は失敗する)。
   - 今のセッションで出した委譲: `taskId` があれば `TaskStop` で止める。待ちが1件だけなら `wait-clear` で消し、他の待ちが残るなら止めた旨を `.codiel/runs/<slug>/waits/<id>.md` に書いて `wait-done --slug <slug> --id <id>` で1件ずつ消す(`wait-clear` は全件を消すため使わない)。`taskId` が無ければ完了通知を待ち、返答を書いて `wait-done` する。
   - 前のセッションから残った待ち: `codiel-state wait-clear --slug <slug>` で消す。
   - `--abandon-waits` は、今のセッションの委譲を止めず完了も待たずに止めると人が明示的に決めたときだけ `stop` に付ける。
2. 未コミットの E2E のレポートが残っていれば、`stop` の前に `references/e2e.md` の手順でコミットする。
3. `waits` が空になってから、残っている worktree とそのブランチをすべて削除する。`mode` が `workflow` の run では、`subs --slug <slug>` の出力で `merged` が false で `dropped` が true でないサブの worktree とブランチも削除する。未マージのサブ PR を「PR を閉じる」で閉じる(「行わない」なら閉じない)。`<PR>` は、`subs` の出力の `prUrl` である。`prUrl` が null のサブは、閉じない。
4. `codiel-state stop --slug <slug> --reason <理由>` を実行する。
5. 止めた理由によらず、完了報告に次の3つを一覧する(該当が無ければそれぞれ「なし」と書く)。
   - `reports/failure-records.md` のうち未写しのエントリ(`references/failure-records.md` の「手元の記録」の定義): タイトルと手元の記録のパス
   - `reports/fix-decisions.md` の行: intent へ未反映の修正判断の一覧
   - `reports/decisions.md` の行: intent へ未反映の、人に聞かず決めた判断の一覧

`mode` が `workflow` の run では、手順5の3つの一覧に、`subs/<サブ>/reports/` の `failure-records.md`・`fix-decisions.md`・`decisions.md` を含める。失敗の記録は、`subs/<サブ>/archive/*/reports/failure-records.md` も含める。

`mode` が `workflow` の run を止めた後に、親 intent の `status` を書き換えるときは、全サブ intent にも同じ値を書く。ただし、`dropped` が true のサブの intent と、`status` が `done` か `withdrawn` のサブの intent は書き換えない。
