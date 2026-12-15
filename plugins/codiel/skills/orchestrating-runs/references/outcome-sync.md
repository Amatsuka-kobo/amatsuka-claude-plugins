# 結末の同期

`/codiel:run` の起動時に1回だけ次を行う(`/codiel:test` では `running-regression-tests` が同じ同期を行う)。`finalize` を通した run は `awaiting_outcome` で止まり、手順3の `record-outcome` を呼ぶまで `completed`・`rejected` にならない。

1. `node <plugin-root>/scripts/codiel-state.mjs get --active` を実行し、返った `runs` のうち `state.status === "awaiting_outcome"` の run だけを対象にする(`active`・`awaiting_human` には何もしない)。
2. 各 run を、`<plugin-root>/references/services/vcs-<vcs>.md` の「結末を判定する」で判定する。`<vcs>` は `state.vcs` で、`state.version === 1` は `github` 扱いにする。判定は次のとおり扱う。
   - `approved`: 取り込み済みとする。
   - `rejected`: 却下とする。
   - `未確定`: 何もしない。
   - `人に聞く`: `mark-ask` を呼ばずに AskUserQuestion で「取り込み済み」「却下」「未定」を聞く。質問文には、run の slug と、判定が示した状況を入れる。「取り込み済み」は `approved`、「却下」は `rejected` とする。「未定」は何もせず、次の run へ進む。
3. 確定した run に `node <plugin-root>/scripts/codiel-state.mjs record-outcome --slug <slug> --outcome <approved|rejected>` を実行する(`state.version === 1` の `--slug` には `state.runId` を渡す)。
4. `approved` を記録した run に `state.issue` があれば、`<plugin-root>/references/services/ticket-<state.ticket>.md` の「課題を閉じる」を行う。`state.mode` が `workflow` の run では、`dropped` が true でないサブの `issue` を先に閉じ、最後に親を閉じる。失敗したら、閉じられなかった課題と理由を同期の報告に書いて続ける。`rejected` の run の課題は閉じない。
5. `incident`(マージした変更で実害が出た場合)は自動検知せず、人が明示的に申告したときだけ `node <plugin-root>/scripts/codiel-state.mjs record-outcome --slug <slug> --outcome incident` を実行する。実行の前に `<plugin-root>/skills/orchestrating-runs/references/failure-records.md` を読む。実行の直後に、`codiel-state get --slug <slug>` の `statePath` と同じディレクトリの `reports/failure-records.md` へ `- 由来: incident`(`写し先` なし)の失敗の記録を追記し、同期の報告に一覧する。
