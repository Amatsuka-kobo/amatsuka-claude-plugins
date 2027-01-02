# 再開手順

run を再開するときに読む。`active`・`awaiting_human` の run はこの文書の手順1〜8で再開し、止まった run は最後の「止まった run の再開」に従う。

`active`・`awaiting_human` の run を再開する依頼に進め方の指定が付いているときは、手順1で state を読んだ後に次を行う。

- 文書だけ残して終える指定では、AskUserQuestion で「指定を使わずに続きを進める」「run を止めて、文書だけを直す」を聞く。質問文に、止めると消える worktree とブランチ、閉じる PR を示す。adjust の間なら、`capturing-intent` の `references/active-run-check.md` が挙げる、止めた後の制限も示す。止めるなら、`references/stop-cleanup.md` を経て `stop --slug <slug> --reason docs-only` で止め、「run を動かさずに文書だけを直す」に従う。
- 規模の指定は使えないことと、run を止めて戻り先を `intent` にすると変えられることを、会話に示してから続ける。
- ほかの指定は、再開した後に、run の途中で受けた要望として本文 §2.4 に従う。

1. run を特定して `codiel-run codiel-state.mjs get --slug <slug>` で state を読む。
   - intent パスだけが分かっているときは frontmatter `run`、無ければ `state.intent` が一致する run を使う(`state.intent` だけで当たった run は再開前に slug・intent パス・現在フェーズをユーザーに確認する)。
   - `phases` に `test-code` が無い古い state は続行せず、`references/stop-cleanup.md` で `waits` を消してから `stop --slug <slug> --reason migrate` で止めてユーザーに理由を示し、intent を `abandoned` にせず、新しい slug の intent として始め直す(intent のファイル名と frontmatter の `run` を新しい slug に付け直す。本文 §1)。
   - `state.adjust` があるとき(adjust の間)は、`resume` を呼ばない。手順2〜4を行い、手順5以降は行わずに、`references/adjust.md` の「途中で切れたとき」に従う。
   - `state.status` が `awaiting_outcome` なら、この手順では再開せず、下の「止まった run の再開」に従う。
   - `state.adjust` が無く、`state.status` が `awaiting_human` で `awaiting_human` のフェーズが1つも無いときは、`resume --slug <slug>` で戻して修正ループを続ける。ラウンドは test-loop・fix-loop の `record-attempt` の回数で記録済みの回数から続けて数え、手順6の出し直しはラウンドに数えない。
2. 本文 §2「手順ファイルと読む時点」の時点3の範囲の手順ファイルを Read する。
3. 作業ブランチを合わせる。
   - `state.branch` が非 null でブランチが存在すれば `git switch <state.branch>` する。ブランチがまだ無ければ `capturing-intent` の手順 5 の (6) の続きとして `git switch -c <state.branch>` で作成してから続ける。
   - `state.branch` が `null`(`--intent-only`)なら開始時のブランチのまま intent フェーズを続ける。
   - ブランチが合ったら、adjust の間も含めて `codiel-state claim --slug <slug>` を1回呼ぶ。別の worktree で進めていた run の hook の制限が、今の作業ツリーに移る。
   - run ブランチが別の worktree で使われていて `git switch` が失敗したときは、`claim` を呼ばずに再開を止める。その worktree のパスを示し、そこで再開するよう人に案内する。
4. 本文 §0 の判定をやり直す。`ticket`・`vcs` が `state.ticket`・`state.vcs` と変わっていれば人に確認し、変更するなら `codiel-state set-integration --slug <slug> --ticket <値> --vcs <値> --image-upload <値>` を呼ぶ。実行モードは §0 分岐表の行2・行3(記録が無ければ行4〜6)に従う。
5. `mode` が `workflow` の run で `state.phase` が `workflow` のときは、`references/phase-workflow.md` を読み、次の順で進みの表を合わせる。手順6の出し直しは、`workflow-` で始まる待ちには適用しない。
   - `waits` に残る `workflow-` の待ちは、`waits/<id>.md` があれば `wait-done` で消す。無ければ、戻り値が無い旨を `waits/<id>.md` に書いてから `wait-done` で消す。同じ `args` で Workflow を出し直さない。
   - `waits/workflow-*.md` のうち、戻り値を持つ報告を、サイクルと回の番号を数値として比べて選ぶ。最も新しい報告の戻り値の配列にあるサブのうち、進みの表の `appliedWait` がその待ちの id でないサブにだけ、`phase-workflow.md` の「戻り値の扱い」を適用する。
   - `phase-workflow.md` の「始め方」の手順3・4が済んでいなければ、先に行う。
   - 新しいサイクルは、手順8で始める。
6. `state.phase` を進める前に、前のセッションの委譲を処理する(自分で作業していた単位は worktree を消さずコミットと未コミット変更から続きを判断する。委譲か自分の作業かは要約・報告・下の `cleared`・`waits/*.md` の有無で判別する。不明なとき、worktree が `.codiel/worktrees/` の下にあれば、確認せずに消し、行った操作と理由を本文 §2.5 の形で `reports/decisions.md` に1行書く。`.codiel/worktrees/` の外にあれば、消す前に `mark-ask <phase> --slug <slug>` で人に確認する)。
   1. state に `testEdit` が残っていれば `clear-test-edit --slug <slug>` を呼ぶ。続けて、出し直しより先に `codiel-state wait-clear --slug <slug>` を1回呼び、返った `cleared` を控える。テスト側を直す単位(test-loop の `broken`、fix-loop でテストに向く所見)を出し直すか自分で続けるときは、直前に `set-test-edit --slug <slug>` を呼び直し、単位の完了直後に `clear-test-edit --slug <slug>` を呼ぶ。
   2. `cleared` の各待ちについて、`waits/<id>.md` が `startedAt` より後に書かれていれば受取済みとして報告の置き場への転記を済ませ、無ければ新しい回の `id` で委譲を出し直す(`waits/<id>.md` の無い古い報告や成果は使わない)。
   3. `cleared` に無くても、委譲していた要素(`implement.steps`・`testCode.units`・`testLoop.units`)が `running` で該当 `waits/*.md` が無いものは、新しい回の `id` で出し直す。`reviewing` の要素は出し直さず、`steps/<単位の名前>/report.md` を確かめてから、そのままマージへ進める。
   4. worktree の委譲を出し直すときは、残っている worktree とブランチを削除して新しい HEAD で作り直す。
   5. 委譲を出し直す判断はこの手順に一本化する。フェーズごとの再開の分岐(test-spec など)は、この手順の後に、受け取り済みの返答でレビューを経てゲートへ進むかだけを決める。
7. `state.status` が `awaiting_human` で、`awaiting_human` のフェーズがあるときは、前セッションの回答を使わず、次のとおり進める。
   - 待ちのフェーズが `workflow` でなく、その `verdict` が null でも `SKIPPED` でもないときだけ、`resume` の前に AskUserQuestion で聞く。質問文に、フェーズの名前と `note`、成果物のパスを示す。選択肢は「成果物を確かめて続ける」と「中止」である。「成果物を確かめて続ける」は、成果物が揃っているかを確かめてから、次の項目と同じに進む。「中止」は本文 §2.4 に従う。
   - それ以外の待ちは、`resume --slug <slug>` で戻してから手順8の再開位置で続け、その位置以降の確認(`persistent-layer.md` の手順5など)をやり直す。待ちのフェーズが `workflow` のときは、手順8のサイクルが、進みの表とサブの state から問いを聞き直す。
8. どの `status` でも、`passed` のフェーズは飛ばし、`in_progress` のフェーズから再開する。
   - triage が `passed` で adjust が `pending` なら、state の `adjustEnabled` が false のときは `references/phase-finalize.md` に従って finalize を進める。それ以外は `adjust-start --slug <slug>` で adjust に入り、`references/adjust.md` に従う。
   - test-spec の `verdict` が `SKIPPED` で test-code が `pending` なら、`phase-test-spec.md` の「再開」に従う。
   - workflow: `phase-workflow.md` の「サイクル」の手順1から始める。
   - 環境の失敗の実行し直し済み判定: `running`・`reviewing` 要素の `steps/*/report.md`、test-code の `steps/test-code-review/report.md`、implement の `steps/implement-review/report.md`・`steps/merge-test-<g>/report.md`・`steps/merge-fix-<g>/report.md`、test-loop の `steps/test-loop-project/report.md` と最新 `test-run-<n>.md`、fix-loop の最新 `test-run-<n+1>.md` に `## 実行し直し` があれば再実行しない。
   - intent-sync: `steps/intent-sync/report.md` が無ければ `syncing-intents` の手順1から始める(intent の `## 変更履歴` に未コミット行があれば手順2〜5は飛ばす)。`report.md` に `設計資料:` 行があれば更新完了とする。`設計資料:` 行が無く `domains` が空なら `syncing-intents` の手順7から、空でなければ `persistent-layer.md` の「再開」で未完了領域を取り込んでから手順7へ進む。
   - discuss は `facilitating-design-discussions` の「中断再開」に従い、design で `design.md` が既にあれば、`facilitating-design-discussions` の「設計ウォークスルー」の手順1から再開する。

## 止まった run の再開

入口の intent パスの run が `stopped`・`awaiting_outcome`・`completed`・`rejected` のとき、または古い置き場の run のときに、`capturing-intent` の `references/carry-over-intent.md` から入る。このセクションが再開の入口であり、`reopen` を呼ぶのは手順7だけである。

| run の状態 | 動き |
| --- | --- |
| `stopped` | 手順1以降で再開する。adjust の途中で止めた run(`adjustBaseHead` を持つ run)は、`--to` が必須で、戻り先を手順1で決める |
| `completed` で `branch` が `null`(文書だけ残して終えた run) | 手順1以降で、`--to intent` として再開する。`codiel/<slug>` のブランチが既にあると `reopen` が失敗するので、ブランチを消すか別の slug にする |
| `awaiting_outcome` | `vcs-<state.vcs>.md` の「結末を判定する」が `未確定` の間(PR が開いている間、または git の履歴から取り込みを確かめられない間)だけ、手順1以降で adjust に戻す。結末が決まっているときは再開せず、結末の同期が記録するのを待ち、記録の後に新しい slug の intent で始めると伝えて終える |
| `branch` が `null` でない `completed`、`rejected` | 再開しない。新しい slug の intent で始める |
| 古い置き場の run(`get --slug` の `statePath` が `try-<n>/` の下にある run) | `reopen` できない。新しい slug の intent で始める |

「新しい slug の intent で始める」は、続きを新しい intent で始めるかをユーザーに確認してから行う。新しい slug を決め、`capturing-intent` の手順5の slug の確認を済ませる。今の intent の内容を読んでから `git switch <ベースブランチ> && git pull --ff-only` でベースブランチへ移り、`docs/intents/YYYY-MM-DD-<新しい slug>.md` に同じ内容の intent を書き、frontmatter の `slug` と `run` を新しい slug にして、新しい run として `capturing-intent` の手順2から進める。

次の場面では、手順1〜9の代わりに、書いてあるセクションに従う。

- 依頼で文書だけ残して終えるよう頼まれた: 「run を動かさずに文書だけを直す」。ただし、`awaiting_outcome` の run では表の動きのままにし、規模と文書だけの指定を使えないことを伝える。起票の指定は、adjust で受けた要望として引き継ぐ。
- `branch` が `null` の `stopped` の run の続きを進める: 「文書だけで終える途中で止まった run の続き」

1. 戻り先のフェーズを決める。
   - `branch` が `null` の `completed` の run は、戻り先を聞かず、`intent` にして手順2へ進む(`--to intent` しか受け付けないため)。
   - `awaiting_outcome` の run は、戻り先を聞かず、`adjust` にして手順3へ進む。その前に、再開してよい PR の状態かを確かめる。`vcs-<state.vcs>.md` の「結末を判定する」が `未確定` であることを確かめる。外れたときは、再開せずに終える。当たったときは、AskUserQuestion で「adjust に戻して直す」「戻さない(取り込み済みか却下のときもこちら)」を聞く。「戻さない」なら、取り込み済みか却下と伝えれば `references/outcome-sync.md` の手順3・4で結末を記録すると伝え、何も変えずに終える。
   - `adjustBaseHead` を持つ run は、`reopen` が消す前に `adjustBaseHead` の値を控え、次の箇条の問いで聞く。どの戻り先でも、再開した後に adjust に入り直し、残る要望の反映とテストを済ませてから続けることを、質問文で伝える。
   - `awaiting_outcome` の run と、`branch` が `null` の `completed` の run 以外は、戻り先のフェーズを AskUserQuestion で人に聞く。選べるのは、最初の passed でないフェーズと、それより前のフェーズだけである。`mode` に合わず SKIPPED になっているフェーズ(`mode` が `workflow` の run の design・test-spec・dev-plan・test-code・implement)は選択肢に出さない。`finalize` は選べず、triage まで済んだ run は、state の `adjustEnabled` が false でも `adjust` に戻る。1問の選択肢は2〜4件なので、選べる戻り先が1件なら聞かずにそれに決め、5件以上なら推奨を含む4件を出し、残りの選べる戻り先を質問文に書いて「その他」で答えてもらう。
   - 推奨は、最初の passed でないフェーズ(`finalize` は `adjust` と読む)にする。依頼に、振る舞いの変更か、`state.scale` と違う規模の指定か、Issue の起票の指定があるときは、`intent` を推奨にし、ほかの戻り先では反映されないことを質問文に書く。
2. 戻り先が `intent` のときの規模は、`capturing-intent` の手順4で決める。標準の run を Workflow モードに変えたいときは、この手順では変えず、`/codiel:run --workflow <intent のパス>` で始め直すよう案内する。
3. `stop-cleanup.md` の手順2・3に当たる片付けが済んでいなければ行う。未コミットの E2E レポートをコミットし、戻すフェーズの単位の worktree とブランチを消す。未マージのサブの worktree とブランチは、`stop` の片付けで消えている。コミットしていない変更が作業ツリーに残っていると、`reopen` は失敗する。`docs/chat/` の会話記録は数えられないので、コミットも退避もせずに残す。
4. `state.branch` が `null` でなく、intent のフェーズを通した run は、`git switch <state.branch>` で run ブランチに合わせる。`state.branch` が `null` の run と、intent のフェーズを通す前に止めた run(`commit-failed` など)は、切り替えない。`reopen` が今のブランチを照らさず、ブランチの作成は `capturing-intent` が行う。
5. intent の `status` が `abandoned` なら、`approved` に戻す。implement か workflow を始めていた run は `in-progress` に戻す。`awaiting_outcome` の run は、finalize で `done` にした intent を `in-progress` に戻す。Workflow モードでは、親と、`dropped` が true でない全サブの intent に同じ値を書く。`status` が `withdrawn` のサブと、`workflow-intents.md` の「親 intent のパスから始める」で除いたサブの intent は、書き換えない。intent のフェーズを通した run では、intent 文書に変更があれば(利用者がコミットせずに直した分を含む)、`codiel(intent): <要約> (<slug>)` でコミットする。通す前に止めた run の文書は、`capturing-intent` の手順5の (6) がコミットする。`reopen` は、その後の HEAD を連続性の起点にする。
6. 戻り先が `intent` のときは、`capturing-intent` の手順2に戻る。`capturing-intent` の手順5が手順7を行うので、ここでは `reopen` を呼ばない。
7. `codiel-run codiel-state.mjs reopen --slug <slug> --to <フェーズ> [--scale <standard|light>] [--mode <standard|workflow>]` を1回だけ実行する。`--scale` と `--mode` は `--to intent` のときだけ付ける。`--mode` は、`workflow-intents.md` が付けるよう書くときだけ付ける。失敗したときは、標準エラー出力の理由に従って直し、同じ引数で1回だけ呼び直す。戻り先が `adjust` でなければ、続けて「再開手順」の手順4の `ticket`・`vcs` の比較を行う。
8. 戻り先が `adjust` のときは、`reopen` が adjust に入っているので、`start-phase` を呼ばず、`references/adjust.md` の「会話の間」から進める。adjust の途中で止めた run を `adjust` 以外のフェーズへ戻したときは、先に `adjust-start --slug <slug>` を呼ぶ。`references/adjust.md` に従い、手順1で控えた `adjustBaseHead` から HEAD までの変更について、残る反映とテストを済ませて `adjust-end` を呼び、次の手順に進む。それ以外は、戻り先で `start-phase` を呼び(test-spec が `pending` に戻ったときは、その前に `phase-test-spec.md` の「テストを作るかの判定」を行う)、本文 §2 の手順ファイルに従って進める。
9. `mode` が `workflow` の run を `workflow` 以前へ戻したときは、`start-phase workflow` の後に、`phase-workflow.md` の「サイクル」の手順1が、未マージのサブを親ブランチの HEAD から作り直す。具体的には、「ブランチの作り直し」の手順で新しいブランチと worktree を作り、`sub-update --worktree --branch --base` で付け直してから、`sub-reset --from design` で作り直す。マージ済みのサブは、そのまま残る。

### run を動かさずに文書だけを直す

`init`・`reopen`・`close` を呼ばず、run の状態を変えない。

1. 直すブランチに合わせる。`branch` が `null` でない `stopped` の run は、`state.branch` があればそこで直す。ほかの run はベースブランチで直す。ベースブランチは `git pull --ff-only` で最新にする。そこに文書が無いときは、run の変更が取り込まれていないことを伝えて終える。`rejected` の run では、新しい slug の intent で始められることも伝える。
2. `capturing-intent` の手順2〜4で内容を決め、手順5の (2) と (1) をこの順に行う。frontmatter の `status` と `run` は書き換えない。intent のほかの未コミットの変更には触れない。
3. `git add -- <intent パス>` の後、`git commit -m "codiel(intent): <要約> (<slug>)" -- <intent パス>` を実行する。失敗したら、出力と文書のパスを示して終える。
4. `capturing-intent` の「会話に示すもの」を示して終える。`branch` が `null` でない `stopped` の run の振る舞いを変えたときは、run を再開するときに戻り先を `intent` にしないと、設計とテストに反映されないことも伝える。

### 文書だけで終える途中で止まった run の続き

`capturing-intent` の手順2〜4の後、手順5を止まった run の再開の順で行う。(3) は `uncommitted-changes.md` の「続行するとき」に従い、`reopen` には `--to intent` を付け、(6) は「終える」を行う。終えた後に、上の表の `branch` が `null` の `completed` の行から続きを始める。

### 戻した run の記録

戻した後の最初の test-code では、ブランチに残った実装でテストが通ることがある。`state.implementedBeforeRewind` が true の run では、本文 §3 の契約の前提に、戻す前の実装が残っていることを書く。

戻した run の `reports/` のファイル(`review-<m>.md`・`test-run-<n>.md` など)は、番号を続きから数え、前のファイルを上書きしない。`waits/` は丸ごと `rewinds/<m>/` へ移り、`steps/` は戻したフェーズの分だけが移って、番号が 1 から始まる。
