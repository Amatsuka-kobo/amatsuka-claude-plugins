# 再開手順

run を再開するときに読む。`active`・`awaiting_human` の run はこの文書の手順1〜9で再開し、止まった run は最後の「止まった run の再開」に従う。

1. run を特定して `node <plugin-root>/scripts/codiel-state.mjs get --slug <slug>` で state を読む。
   - intent パスだけが分かっているときは frontmatter `run`、無ければ `state.intent` が一致する run を使う(`state.intent` だけで当たった run は再開前に slug・intent パス・現在フェーズをユーザーに確認する)。
   - `phases` に `test-code` が無い古い state は続行せず、`references/stop-cleanup.md` で `waits` を消してから `stop --slug <slug> --reason migrate` で止めてユーザーに理由を示し、intent を `abandoned` にせず、新しい slug の intent として始め直す(intent のファイル名と frontmatter の `run` を新しい slug に付け直す。本文 §1)。
   - `state.adjust` があるとき(adjust の間)は、`resume` を呼ばない。手順2〜4を行い、手順5以降は行わずに、`references/adjust.md` の「途中で切れたとき」に従う。
   - `state.status` が `awaiting_outcome` なら、この手順では再開せず、下の「止まった run の再開」に従う。
   - `state.adjust` が無く、`state.status` が `awaiting_human` で `awaiting_human` のフェーズが1つも無いときは、`resume --slug <slug>` で戻して修正ループを続ける。ラウンドは test-loop・fix-loop の `record-attempt` の回数で記録済みの回数から続けて数え、手順6の出し直しはラウンドに数えない。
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
   3. `cleared` に無くても、委譲していた要素(`implement.steps`・`testCode.units`・`testLoop.units`)が `running` で該当 `waits/*.md` が無いものは、新しい回の `id` で出し直す。`reviewing` の要素は出し直さず、`steps/<単位の名前>/report.md` を確かめてから、そのままマージへ進める。
   4. worktree の委譲を出し直すときは、残っている worktree とブランチを削除して新しい HEAD で作り直す。
   5. 委譲を出し直す判断はこの手順に一本化する。フェーズごとの再開の分岐(test-spec など)は、この手順の後に、受け取り済みの返答でレビューを経てゲートへ進むかだけを決める。
7. `state.status` が `awaiting_human` で該当フェーズの `askKind` が `confirm` のときは、`resume --slug <slug>` で戻してから手順9の再開位置で続け、その位置以降の確認(`persistent-layer.md` の手順5など)をやり直す(前セッションの回答は使わない)。
8. `state.status` が `awaiting_human` で `askKind` が `confirm` でないときは、該当フェーズの `evaluationId`・`note` から直近の findings を再提示し、`raguel-gating` の ASK・STOP の手順(裁定 A / 裁定 B / 裁定 C / 中止、または STOP の裁定)に従う。
9. どの `status` でも、`passed` のフェーズは飛ばし、`in_progress` のフェーズから再開する。
   - triage が `passed` で adjust が `pending` なら、`adjust-start --slug <slug>` で adjust に入り、`references/adjust.md` に従う。
   - workflow: `phase-workflow.md` の「サイクル」の手順1から始める。
   - 環境の失敗の実行し直し済み判定: `running`・`reviewing` 要素の `steps/*/report.md`、test-code の `steps/test-code-review/report.md`、implement の `steps/merge-test-<g>/report.md`・`steps/merge-fix-<g>/report.md`、test-loop の `steps/test-loop-project/report.md` と最新 `test-run-<n>.md`、fix-loop の最新 `test-run-<n+1>.md` に `## 実行し直し` があれば再実行しない。
   - intent-sync: `steps/intent-sync/report.md` が無ければ `syncing-intents` の手順1から始める(intent の `## 変更履歴` に未コミット行があれば手順2〜5は飛ばす)。`report.md` に `設計資料:` 行があれば更新完了とする。`設計資料:` 行が無く `domains` が空なら `syncing-intents` の手順7から、空でなければ `persistent-layer.md` の「再開」で未完了領域を取り込んでから手順7へ進む。
   - discuss は `facilitating-design-discussions` の「中断再開」に従い、design で `design.md` が既にあればウォークスルーの再提示から再開する。

## 止まった run の再開

入口の intent パスの run が `stopped`・`awaiting_outcome`・`completed`・`rejected` のとき、または古い置き場の run のときに、`capturing-intent` の `references/carry-over-intent.md` から入る。このセクションが再開の入口であり、`reopen` を呼ぶのは手順8だけである。

| run の状態 | 動き |
| --- | --- |
| `stopped` | 手順1以降で再開する。adjust の途中で止めた run(`adjustBaseHead` を持つ run)は、`--to` が必須で、戻り先を手順1で決める |
| `completed` で `branch` が `null`(文書だけ残して終えた run) | 手順1以降で、`--to intent` として再開する。`codiel/<slug>` のブランチが既にあると `reopen` が失敗するので、ブランチを消すか別の slug にする |
| `awaiting_outcome` | PR が開いている間(local モードでは、run ブランチがベースブランチに取り込まれていない間)だけ、手順1以降で adjust に戻す。PR の結果が決まっているときは再開せず、結末の同期が記録するのを待ち、記録の後に新しい slug の intent で始めると伝えて終える |
| `branch` が `null` でない `completed`、`rejected` | 再開しない。新しい slug の intent で始める |
| 古い置き場の run(`get --slug` の `statePath` が `try-<n>/` の下にある run) | `reopen` できない。新しい slug の intent で始める |

「新しい slug の intent で始める」は、続きを新しい intent で始めるかをユーザーに確認してから行う。新しい slug を決め、`docs/intents/YYYY-MM-DD-<新しい slug>.md` に同じ内容の intent を書き、frontmatter の `slug` と `run` を新しい slug にして、新しい run として `capturing-intent` の手順2から進める。

1. 戻り先のフェーズを決める。
   - `branch` が `null` の `completed` の run は、戻り先を聞かず、`intent` にして手順2へ進む(`--to intent` しか受け付けないため)。
   - `awaiting_outcome` の run は、戻り先を聞かず、`adjust` にして手順3へ進む。その前に、再開してよい PR の状態かを確かめる。github モードで `state.pr.url` が null でなければ `gh pr view <state.pr.url> --json state` の `state` が `OPEN` であること、local モードと `state.pr.url` が null の github モードでは `git merge-base --is-ancestor <state.branch> <state.baseBranch>` が非ゼロであることを確かめる。外れたときは、再開せずに終える。当たったときは、AskUserQuestion で「adjust に戻して直す」「戻さない」を聞く。「戻さない」なら、何も変えずに終える。
   - `adjustBaseHead` を持つ run は、`git diff --name-only <adjustBaseHead>..HEAD` を `references/adjust.md` の「戻り先の表」に当てる。表の戻り先(`continue` の行は無視する)と、最初の passed でないフェーズ(`finalize` は `adjust` と読む)のうち、早い方を推奨にして、次の箇条の問いで聞く。変更が無いときは、最初の passed でないフェーズを推奨にする。
   - `awaiting_outcome` の run と、`branch` が `null` の `completed` の run 以外は、戻り先のフェーズを AskUserQuestion で人に聞く。選べるのは、最初の passed でないフェーズと、それより前のフェーズだけである。`mode` に合わず SKIPPED になっているフェーズ(`mode` が `workflow` の run の design・test-spec・dev-plan・test-code・implement)は選択肢に出さない。`finalize` は選べない。
   - `stopReason` が `raguel-stop` の run は、聞く前に `reports/stop-fix-<m>.md` のうち末尾に `使用:` の行が無く、サブの slug を持たないものを探し、`m` が最も大きいものを読む。その戻るフェーズが選べるなら、それを推奨にして直し方も示す。サブの slug があるファイルは、手順10と `phase-workflow.md` の「サイクル」の手順1が使う。
   - 前の箇条で推奨が決まらなければ、最初の passed でないフェーズを推奨にする。
2. 戻り先が `intent` のときの規模は、`capturing-intent` の承認ゲートで選ぶ。標準の run を Workflow モードに変えたいときは、この手順では変えず、`/codiel:run --workflow <intent のパス>` で始め直すよう案内する。
3. `stopReason` が `raguel-stop` のときは、該当フェーズと `evaluationId` を示し、再開してよいかを人に聞く。承認されたら `--human-approved` を付ける。`reopen` が裁定の無い STOP か ASK を理由に失敗したときも、同じに聞いて、承認されたら付けて呼び直す。
4. `stop-cleanup.md` の手順2・3に当たる片付けが済んでいなければ行う。未コミットの E2E レポートをコミットし、戻すフェーズの単位の worktree とブランチを消す。未マージのサブの worktree とブランチは、`stop` の片付けで消えている。コミットしていない変更が作業ツリーに残っていると、`reopen` は失敗する。
5. `state.branch` が `null` でなく、intent のフェーズを通した run は、`git switch <state.branch>` で run ブランチに合わせる。`state.branch` が `null` の run と、intent のフェーズを通す前に止めた run(`commit-failed` など)は、切り替えない。`reopen` が今のブランチを照らさず、ブランチの作成は `capturing-intent` が行う。
6. intent の `status` が `abandoned` なら、`approved` に戻す。implement か workflow を始めていた run は `in-progress` に戻す。`awaiting_outcome` の run は、finalize で `done` にした intent を `in-progress` に戻す。Workflow モードでは、親と、`dropped` が true でない全サブの intent に同じ値を書く。変更があれば、`codiel(intent): <要約> (<slug>)` でコミットする。`reopen` は、その後の HEAD を連続性の起点にする。
7. 戻り先が `intent` のときは、`capturing-intent` の手順2に戻る。承認ゲートの後に `capturing-intent` の手順5が手順8を行うので、ここでは `reopen` を呼ばない。`capturing-intent` は `reopen` が通った後に、手順9の `stop-fix-<m>.md` の印と申し送りだけを行う。
8. `node <plugin-root>/scripts/codiel-state.mjs reopen --slug <slug> --to <フェーズ> [--scale <standard|light>] [--mode <standard|workflow>] [--human-approved]` を1回だけ実行する。`--scale` と `--mode` は `--to intent` のときだけ付ける。`--mode` は、`workflow-intents.md` の「続行の後」が標準の run を Workflow モードへ切り替えるときだけ付ける。失敗したときは、標準エラー出力の理由に従って直し、同じ引数で1回だけ呼び直す。
9. 戻り先が `adjust` のときは、`reopen` が adjust に入っているので、`start-phase` を呼ばず、`references/adjust.md` の「会話の間」から進める。それ以外は、戻り先で `start-phase` を呼び、本文 §2 の手順ファイルに従って進める。手順1で読んだサブの slug の無い `stop-fix-<m>.md` があれば、`reopen` が通った後に、末尾に `使用: <日時>` の行を足す。その直し方を、戻り先のフェーズの作業(作業者への依頼を含む)に申し送る。
10. `mode` が `workflow` の run を `workflow` 以前へ戻したときは、`start-phase workflow` の後に、`phase-workflow.md` の「サイクル」の手順1が、未マージのサブを親ブランチの HEAD から作り直す。具体的には、「ブランチの作り直し」の手順で新しいブランチと worktree を作り、`sub-update --worktree --branch --base` で付け直してから、`sub-reset --from design` で作り直す。そのサブの slug を持つ未使用の `stop-fix-<m>.md` があるサブは、design でなくそのファイルの戻るフェーズから作り直す。マージ済みのサブは、そのまま残る。

戻した後の最初の test-code では、ブランチに残った実装でテストが通ることがある。`state.implementedBeforeRewind` が true の run では、本文 §3 の契約の前提に、戻す前の実装が残っていることを書く。

戻した run の `reports/` のファイル(`review-<m>.md`・`test-run-<n>.md` など)は、番号を続きから数え、前のファイルを上書きしない。`waits/` は丸ごと `rewinds/<m>/` へ移り、`steps/` は戻したフェーズの分だけが移って、番号が 1 から始まる。
