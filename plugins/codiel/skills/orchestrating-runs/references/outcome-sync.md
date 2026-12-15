# 結末の同期

`/codiel:run` の起動時に1回だけ次を行う(`/codiel:test` では `running-regression-tests` が同じ同期を行う)。`finalize` を通した run は `awaiting_outcome` で止まり、手順3の `record-outcome` を呼ぶまで `completed`・`rejected` にならない。

1. `node <plugin-root>/scripts/codiel-state.mjs get --active` を実行し、返った `runs` のうち `state.status === "awaiting_outcome"` の run だけを対象にする(`active`・`awaiting_human` には何もしない)。
2. 各 run を `state.integration`(`state.version === 1` は `github` 扱い)で判定する。
   - `github`: `state.pr.url` が null の run は、`local` と同じに扱う。`state.pr.url` が非 null の run について `gh pr view <state.pr.url> --json state,mergedAt` を実行し、`mergedAt` が非 null なら取り込み済み(`approved`)、`state: "CLOSED"` かつ `mergedAt` が null なら却下(`rejected`)、`state: "OPEN"` なら未確定として何もしない。
   - `local`: `git merge-base --is-ancestor <state.branch> <state.baseBranch>` が終了コード0なら取り込み済み(`approved`)とし、非ゼロなら、`mark-ask` を呼ばずに AskUserQuestion で「取り込み済み」「却下」「未定」を聞く。質問文には、run の slug と、`state.branch` が `state.baseBranch` に取り込まれていないことを入れる。「取り込み済み」は `approved`、「却下」は `rejected` とする。「未定」は何もせず、次の run へ進む。
3. 確定した run に `node <plugin-root>/scripts/codiel-state.mjs record-outcome --slug <slug> --outcome <approved|rejected>` を実行する(`state.version === 1` の `--slug` には `state.runId` を渡す)。
4. `incident`(マージした変更で実害が出た場合)は自動検知せず、人が明示的に申告したときだけ `node <plugin-root>/scripts/codiel-state.mjs record-outcome --slug <slug> --outcome incident` を実行する。実行の前に `<plugin-root>/skills/orchestrating-runs/references/failure-records.md` を読む。実行の直後に、`codiel-state get --slug <slug>` の `statePath` と同じディレクトリの `reports/failure-records.md` へ `- 由来: incident`(`写し先` なし)の失敗の記録を追記し、同期の報告に一覧する。
