# 再開手順

run を再開するときに読む。

1. run を特定して `node <plugin-root>/scripts/codiel-state.mjs get --slug <slug>` で state を読む。
   - intent パスだけが分かっているときは frontmatter `run`、無ければ `state.intent` が一致する run を使う(`state.intent` だけで当たった run は再開前に slug・intent パス・現在フェーズをユーザーに確認する)。
   - `phases` に `test-code` が無い古い state は続行せず、`references/stop-cleanup.md` で `waits` を消してから `stop --slug <slug> --reason migrate` で止めてユーザーに理由を示し、intent を `abandoned` にせず同じ intent パスから新しい try を始める(本文 §1)。
   - `state.status` が `awaiting_outcome` なら再開せず終える(outcome 同期に任せる)。
   - `state.status` が `awaiting_human` で `awaiting_human` のフェーズが1つも無いときは、`resume --slug <slug>` で戻して修正ループを続ける。ラウンドは各フェーズの数え方(implement・test-code は要素の `attempts`、test-loop・fix-loop は `record-attempt` の回数)で記録済みの回数から続けて数え、手順6の出し直しはラウンドに数えない。
2. 本文 §2「手順ファイルと読む時点」の時点3の範囲の手順ファイルを Read する。
3. 作業ブランチを合わせる。
   - `state.branch` が非 null でブランチが存在すれば `git switch <state.branch>` する。ブランチがまだ無ければ `capturing-intent` の手順 5 の (6) の続きとして `git switch -c <state.branch>` で作成してから続ける。
   - `state.branch` が `null`(`--intent-only`)なら開始時のブランチのまま intent フェーズを続ける。
4. 本文 §0 の判定をやり直す。連携モードが `state.integration` と変わっていれば人に確認し、変更するなら `codiel-state set-integration --slug <slug> --integration <github|local> --image-upload <値>` を呼ぶ。実行モードは §0 分岐表の行3・行4(記録が無ければ行5〜7)に従う。
5. `mode` が `workflow` の run で `state.phase` が `workflow` のときは、`references/phase-workflow.md` を読み、次の順で進みの表を合わせる。手順6の出し直しは、`workflow-` で始まる待ちには当てない。
   - `waits` に残る `workflow-` の待ちは、`waits/<id>.md` があれば `wait-done` で消す。無ければ、戻り値が無い旨を `waits/<id>.md` に書いてから `wait-done` で消す。同じ `args` で Workflow を出し直さない。
   - `waits/workflow-*.md` のうち、戻り値を持つ報告を、サイクルと回の番号を数値として比べて選ぶ。最も新しい報告の戻り値の配列にあるサブのうち、進みの表の `appliedWait` がその待ちの id でないサブにだけ、`phase-workflow.md` の「戻り値の扱い」を当てる。
   - `phase-workflow.md` の「始め方」の手順3・4が済んでいなければ、先に行う。
   - 新しいサイクルは、手順9で始める。
6. `state.phase` を進める前に、前のセッションの委譲を処理する(自分で作業していた単位は worktree を消さずコミットと未コミット変更から続きを判断する。委譲か自分の作業かは要約・報告・下の `cleared`・`waits/*.md` の有無で判別し、不明なら消す前に `mark-ask <phase> --slug <slug> --kind confirm` で人に確認する)。
   1. 出し直しより先に `codiel-state wait-clear --slug <slug>` を1回呼び、返った `cleared` を控える。
   2. `cleared` の各待ちについて、`waits/<id>.md` が `startedAt` より後に書かれていれば受取済みとして報告の置き場への転記を済ませ、無ければ新しい回の `id` で委譲を出し直す(`waits/<id>.md` の無い古い報告や成果は使わない)。
   3. `cleared` に無くても、委譲していた要素(`implement.steps`・`testCode.units`・`testLoop.units`)が `running` か `reviewing` で該当 `waits/*.md` が無いものは、新しい回の `id` で出し直す(続投中だった修正ラウンドも新規委譲にする)。
   4. worktree の委譲を出し直すときは、残っている worktree とブランチを削除して新しい HEAD で作り直す。
   5. 委譲を出し直す判断はこの手順に一本化する。フェーズごとの再開の分岐(test-spec など)は、この手順の後に、受け取り済みの返答でゲートへ進むかだけを決める。
7. `state.status` が `awaiting_human` で該当フェーズの `askKind` が `confirm` のときは、`resume --slug <slug>` で戻してから手順9の再開位置で続け、その位置以降の確認(`persistent-layer.md` の手順5など)をやり直す(前セッションの回答は使わない)。
8. `state.status` が `awaiting_human` で `askKind` が `confirm` でないときは、該当フェーズの `evaluationId`・`note` から直近の findings を再提示し、`raguel-gating` の ASK・STOP の手順(裁定 A / 裁定 B / 中止、または STOP の裁定)に従う。
9. どの `status` でも、`passed` のフェーズは飛ばし、`in_progress` のフェーズから再開する。
   - workflow: `phase-workflow.md` の「人への確認」で `needsHuman` のサブを聞き直してから、「サイクル」の手順1から始める。進みの表に `ruling` が残るサブは、聞き直さずにその値を次の Workflow に渡す。
   - 環境の失敗の実行し直し済み判定: `running`・`reviewing` 要素の `steps/*/report.md`、implement の `steps/merge-test-<g>/report.md`・`steps/merge-fix-<g>/report.md`、test-loop の `steps/test-loop-project/report.md` と最新 `test-run-<n>.md`、fix-loop の最新 `test-run-<n+1>.md` に `## 実行し直し` があれば再実行しない。
   - intent-sync: `steps/intent-sync/report.md` が無ければ `syncing-intents` の手順1から始める(intent の `## 変更履歴` に未コミット行があれば手順2〜5は飛ばす)。`report.md` に `設計資料:` 行があれば更新完了とする。`設計資料:` 行が無く `domains` が空なら `syncing-intents` の手順7から、空でなければ `persistent-layer.md` の「再開」で未完了領域を取り込んでから手順7へ進む。
   - discuss は `facilitating-design-discussions` の「中断再開」に従い、design で `design.md` が既にあればウォークスルーの再提示から再開する。
