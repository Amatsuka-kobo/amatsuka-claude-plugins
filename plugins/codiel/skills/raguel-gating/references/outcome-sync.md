# outcome の自動同期

`/codiel:run` の起動時に1回だけ次を行う(`/codiel:test` では `running-regression-tests` が同じ同期を行う)。

1. `node <plugin-root>/scripts/codiel-state.mjs get --active` を実行し、返った `runs` のうち `state.status === "awaiting_outcome"` の run だけを対象にする(`active`・`awaiting_human` には何もしない)。
2. 各 run を `state.integration`(`state.version === 1` は `github` 扱い)で判定する。
   - `github`: `state.pr.url` が null の run は、`local` と同じに扱う。`state.pr.url` が非 null の run について `gh pr view <state.pr.url> --json state,mergedAt` を実行し、`mergedAt` が非 null なら取り込み済み(`approved`)、`state: "CLOSED"` かつ `mergedAt` が null なら却下(`rejected`)、`state: "OPEN"` なら未確定として何もしない。
   - `local`: `git merge-base --is-ancestor <state.branch> <state.baseBranch>` が終了コード0なら取り込み済み(`approved`)とし、非ゼロならユーザーに確認して「取り込み済み」なら `approved`、「却下」なら `rejected`、未定なら何もしない。
3. 確定した run は `mcp__plugin_codiel_raguel__record_outcome`(`outcome: "approved" | "rejected"`、`ruling` は付けない、`evaluationId` は下の優先順)を呼び、続けて `node <plugin-root>/scripts/codiel-state.mjs record-outcome --slug <slug> --outcome <approved|rejected>` を実行する(`state.version === 1` の `--slug` には `state.runId` を渡す)。
4. `incident`(PROCEED した変更で実害が出た場合)は自動検知せず、人が明示的に申告したときだけ、`mcp__plugin_codiel_raguel__record_outcome`(`outcome: "incident"`、`evaluationId` は下の優先順)と `node <plugin-root>/scripts/codiel-state.mjs record-outcome --slug <slug> --outcome incident` を記録する。記録前に `<plugin-root>/skills/orchestrating-runs/references/failure-records.md` を読み、`codiel-state get --slug <slug>` の `statePath` と同じディレクトリの `reports/failure-records.md` に `- 由来: incident`(`写し先` なし)の失敗の記録を追記して同期報告に一覧する。

`evaluationId` は最後にコードを評価したフェーズの値を次の優先順で選ぶ: `state.phases["fix-loop"].evaluationId` → `state.phases["test-loop"].evaluationId` → `state.phases["implement"].evaluationId` → `state.phases["test-code"].evaluationId`(`version === 1` には `test-code` は無い)。

## サブ intent を持つ run

`state.mode` が `workflow` の run では、次のとおり変える。

- 親の `evaluationId` の優先順は、`fix-loop` → `test-loop` → `workflow` である。
- 手順3と手順4では、親の結末を記録する前に、サブの結末を記録する。`node <plugin-root>/scripts/codiel-state.mjs subs --slug <slug>` の各サブについて、`get --slug <slug> --sub <サブ>` の state から `evaluationId` を選び、親と同じ `outcome` で `mcp__plugin_codiel_raguel__record_outcome` を呼ぶ。優先順は `fix-loop` → `test-loop` → `implement` → `test-code` である。
- `get --sub` が、state を持たないという理由で失敗したサブと、どのフェーズにも `evaluationId` が無いサブには、記録しない。
- `record_outcome` が、同じ裁定が記録済みであることを理由に拒否したときは、サブでも親でも、済んだものとして次へ進む。親では、続けて `codiel-state record-outcome` を呼ぶ。
- `record_outcome` の接続断とタイムアウトは、1回だけ呼び直す。それでも失敗したサブが1件でもあれば、残りのサブは記録し、親の結末は記録しない。同期の報告に slug と理由を挙げる。その run は、次の起動の同期でやり直す。
- `get --sub` か `record_outcome` が、接続断とタイムアウトのほかの理由で失敗したサブは、slug と理由を示して、AskUserQuestion で「このサブを記録せずに親を記録する」「次の起動まで待つ」を聞く。前者なら、残りのサブと親の結末を記録する。
- やり直しで決まった `outcome` が、記録済みのサブの `outcome` と違うときは、記録する前に人に示して確かめる。
- 手順4の `incident` も、全サブに記録する。`incident` でサブの記録が失敗したときは、待たずに、そのサブを除いて親を記録し、同期の報告に slug と理由を挙げる。
- `codiel-state record-outcome` は、親にだけ呼ぶ。
- サブ PR が親ブランチにマージされた時点では、サブの結末を記録しない。

## adjust で戻した run の古い PR

`orchestrating-runs` の `references/phase-pr.md` の手順4が、`state.pr.url` の PR が `MERGED` で `OPEN` の PR が無いことを見つけたときに行う。run は `active` のままなので、`codiel-state record-outcome` は呼ばず、`mcp__plugin_codiel_raguel__record_outcome` だけを呼ぶ。

1. `gh pr view <state.pr.url> --json headRefOid` で、マージされた PR の最後のコミットを読む。`codiel-state get --slug <slug>` の `statePath` と同じディレクトリの `rewinds/<m>/state.json` を、`<m>` の大きい順に読み、上の `evaluationId` の優先順で、`passedHead` が `headRefOid` の祖先(`git merge-base --is-ancestor`)であるフェーズの `evaluationId` を選ぶ。戻した後の state には、戻したフェーズの `evaluationId` が残らず、戻した後の評価はマージされた PR に入っていないためである。
2. `record_outcome` を、`outcome: "approved"`・`ruling` なしで呼ぶ。同じ裁定が記録済みであることを理由に拒否されたときは、済んだものとして進む。
3. どの state にも `evaluationId` が無いとき、または記録に失敗したときは、記録せずに進み、完了報告に古い PR の URL と理由を載せる。
4. `state.mode` が `workflow` の run は、親の前に、サブも同じに記録する。サブの `evaluationId` は、`get --slug <slug> --sub <サブ>` の state から、「サブ intent を持つ run」の優先順で選ぶ。state を持たないサブと、`evaluationId` が無いサブには、記録しない。
