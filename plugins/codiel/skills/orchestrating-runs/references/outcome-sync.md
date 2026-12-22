# 結末の同期

`/codiel:run` の起動時に1回だけ次を行う(`/codiel:test` では `running-regression-tests` が同じ同期を行う)。`finalize` を通した run は `awaiting_outcome` で止まり、手順4の `record-outcome` を呼ぶまで `completed`・`rejected` にならない。

1. `codiel-run codiel-state.mjs get --active` を実行し、返った `runs` のうち `state.status === "awaiting_outcome"` の run だけを対象にする(`active`・`awaiting_human` には何もしない)。
2. 各 run を、`<plugin-root>/references/services/vcs-<vcs>.md` の「結末を判定する」で判定する。`<vcs>` は `state.vcs` で、`state.version === 1` は `github` 扱いにする。判定のコマンドが失敗した run と、表のどの行にも当たらない run は `未確定` とする。判定は次のとおり扱う。
   - `approved`: 取り込み済みとする。
   - `rejected`: 却下とする。
   - `未確定`: 結末は記録せず、次の起動時にもう一度判定する。PR が開いているだけの run を除き、run の slug と判定できなかった理由(失敗したコマンドとエラー、または取り込みを確かめられないこと)を、同期の報告と `.codiel/runs/<slug>/reports/outcome.md`(上書き)に書く。同期の報告には、取り込み済みか却下と伝えれば記録することも添える。
   - 人が「取り込み済み」か「却下」と申告した run: `approved` か `rejected` と判定したものとして扱う。同期の後に申告されたときも、手順3・4を行う。こちらからは聞かない。
3. `approved` と判定した run に `state.issue` があり、state が `ticketProject` の項目を持つとき(値は null でもよい。1.3 までに始めた run は持たない)は、`<plugin-root>/references/services/ticket-<state.ticket>.md` の「課題を閉じる」を行う。`state.mode` が `workflow` の run では、`dropped` が true でないサブの `issue` を先に閉じ、最後に親を閉じる。失敗したら、閉じられなかった課題の URL と理由を同期の報告に書き、次の手順へ進む。`rejected` の run の課題は閉じない。
4. 確定した run に `codiel-run codiel-state.mjs record-outcome --slug <slug> --outcome <approved|rejected>` を実行する(`state.version === 1` の `--slug` には `state.runId` を渡す)。
5. `incident`(マージした変更で実害が出た場合)は自動検知せず、人が明示的に申告したときだけ `codiel-run codiel-state.mjs record-outcome --slug <slug> --outcome incident` を実行する。実行の前に `<plugin-root>/skills/orchestrating-runs/references/failure-records.md` を読む。実行の直後に、`codiel-state get --slug <slug>` の `statePath` と同じディレクトリの `reports/failure-records.md` へ `- 由来: incident`(`写し先` なし)の失敗の記録を追記し、同期の報告に一覧する。
