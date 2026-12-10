# workflow の運転

`mode` が `workflow` の run で、discuss を終えて `start-phase workflow` を呼ぶ前に読む。サブ intent ごとの進め方は `references/sub-contract.md` が定め、オーケストレーターはその本文に従う作業をしない。

## 記号と語

| 記号・語 | 意味 |
| --- | --- |
| `<親>`・`<サブ>` | 親 intent とサブ intent の slug |
| `<親ブランチ>` | `codiel/<親>` |
| 進みの表 | `node <plugin-root>/scripts/codiel-state.mjs subs --slug <親>` の出力。サブごとに、記録した項目(`worktree`・`branch`・`base`・`raguelRunId`・`round`・`failures`・`delegation`・`ask`・`ruling`・`appliedWait`・`merged`)と、サブの state から導いた項目(`stage`・`ready`・`needsHuman`・`nextReset`・`prUrl`)を持つ |
| `<wt>` | メインの作業ツリーの絶対パスに、進みの表の `worktree` をつないだ絶対パス |
| `<サブのブランチ>` | 進みの表の `branch` |
| `<PR>` | 進みの表の `prUrl` |
| `<報告>` | `.codiel/runs/<親>/try-<n>/subs/<サブ>/reports` |
| `<待ち>` | `.codiel/runs/<親>/try-<n>/waits` |

進みの表は、手順の前後で読み直す。書き換えは `sub-update --slug <親> --sub <サブ>` で行い、1件のサブへの書き換えは1回の呼び出しにまとめる。`--delegation` には、変えない役割の指定も含めた JSON の全体を渡す。

## Bash の書き方

- サブの worktree の操作は、`git -C <wt>` か、行の先頭の `cd "<wt>" && ` で行う。`cd` を単独で呼ばない。
- push と PR の操作は、それだけの Bash の呼び出しで実行する。受ける形は、`git push -u origin <親ブランチ>`、`git -C <wt> push -u origin <サブのブランチ>`、gh の起動である。後ろに付けてよいのは `2>&1`・`>/dev/null` と、`| tail`・`| head`・`| grep`・`| cat`・`| wc`・`| jq` だけである。
- `git push --delete` は使わない。

## 親を人の判断待ちにする場面

この手順ファイルが `mark-ask workflow` と書く場面では、`mark-ask workflow --slug <親> --kind confirm` を、`workflow-` の待ちがすべて消えてから呼び、AskUserQuestion で聞く。答えを受けたら、`resume --slug <親>` を呼んでから続ける。「中止」が選ばれたら、`resume` を呼ばずに「中止」へ進む。

## 始め方

1. サブ intent の今の frontmatter を読み、進みの表に無いサブを、依存先から順に登録する。
   ```
   node <plugin-root>/scripts/codiel-state.mjs sub-add --slug <親> --sub <サブ> --intent <サブ intent の repoRoot 相対のパス> --scale <standard|light> [--issue <番号>] [--depends <a,b>]
   ```
   - try-2 以降では、先に `subs --slug <親> --try <前の try>` を読む。前の try で `merged` が true だったサブは、`--merged` を付けて登録する。
2. `start-phase workflow --slug <親>` を呼ぶ。
3. 親とサブの intent の `status` を `in-progress` にしてコミットする。github モードでは `git push -u origin <親ブランチ>` を実行する。
4. github モードでは、`gh label list --search codiel --json name` で `codiel` のラベルを確かめる。無ければ、`mark-ask workflow` で「作る(推奨)」「自分で用意してから続ける」「中止」を聞く。「作る」では `gh label create codiel --color 1D76DB --description "codiel が対応する Issue と PR"` を実行する。続ける前に、ラベルを確かめ直す。

## サイクル

次の手順を、すべてのサブの `merged` が true になるまで繰り返す。

1. 「ブランチの作り直し」の途中のサブを、そのセクションの決まりで行い直す。`stage` が `broken` のサブは、「ブランチの作り直し」で design からやり直す。
2. `ready` が true で `stage` が `implement` のサブを、実装の Workflow に回す。先に「worktree」を行う。
3. 戻り値を扱う(「戻り値の扱い」「人への確認」)。
4. `ready` が true で `stage` が `review-fix` のサブを、レビューと修正の Workflow に回し、戻り値を扱う。先に「レビューの準備」を行う。このサイクルで `stage` が進んだサブを含める。
5. `ready` が true で `stage` が `merge` のサブを、1件ずつマージする(「マージ」)。

- 止まったサブに依存しないサブは、次のサイクルで着手する。
- 着手できるサブが無く、`needsHuman` のサブも無いのに未マージのサブが残るときは、`mark-ask workflow` で、残ったサブと依存先を示して「サブ intent の `depends` を直してから続ける」「中止」を聞く。

## worktree

- 着手するサブに `worktree` の記録が無ければ、作って記録する。
  ```
  git worktree add -b <サブのブランチ> .codiel/worktrees/<親>/<サブ> <親ブランチ>
  node <plugin-root>/scripts/codiel-state.mjs sub-update --slug <親> --sub <サブ> --worktree .codiel/worktrees/<親>/<サブ> --base <親ブランチの HEAD のコミットの ID>
  ```
- 記録のあるサブの worktree は作り直さない。

## Workflow の起動と待ち

1. `args` を組み立てる。パスはすべて絶対パスにする。
   | 項目 | 値 |
   | --- | --- |
   | `pluginRoot`・`mainRoot` | プラグインのルートと、メインの作業ツリー |
   | `contract` | `<plugin-root>/skills/orchestrating-runs/references/sub-contract.md` |
   | `parent` | `{ slug: <親>, try: <n>, branch: <親ブランチ>, integration: <state.integration> }` |
   | `delegation` | 運用方針が役割(`sub`・`review`・`fix`)ごとの委譲の指定を返したときだけ入れる |
   | `subs[]` の `slug`・`k`・`scale`・`branch`・`raguelRunId` | 進みの表の値 |
   | `subs[]` の `worktree` | `<wt>` |
   | `subs[]` の `intent` | メインの作業ツリーの絶対パスに、進みの表の `intent` をつないだ絶対パス |
   | `subs[]` の `resumeFrom` | `get --slug <親> --sub <サブ>` の state で、passed でない最初のフェーズ。1つも passed でなければ入れない |
   | `subs[]` の `ruling`・`delegation` | 進みの表にあれば入れる |
   | `subs[]` の `round`・`perspectives` | レビューと修正の Workflow だけに入れる。`round` は進みの表の値、`perspectives` は「レビューの準備」の観点ファイル |
2. 運用方針が返した指定は、進みの表の `delegation` に控える。
3. 進みの表の出力を、`<待ち>/workflow-<サイクル>-<回>-before.json` に書く。
4. Workflow ツールを、`name: "codiel:implement-subs"`(レビューと修正は `"codiel:review-fix-subs"`)と `args` で起動する。
5. 起動の成功を確かめてから、待ちを記録してターンを終える。
   ```
   node <plugin-root>/scripts/codiel-state.mjs wait-add --slug <親> --id workflow-<サイクル>-<回> --purpose <目的> --task-id <Workflow が返した taskId>
   ```
6. 完了の通知を受けたら、次の操作より先に、戻り値を要約せずに `<待ち>/workflow-<サイクル>-<回>.md` に書き、`wait-done --slug <親> --id workflow-<サイクル>-<回>` を呼ぶ。

- `<待ち>/workflow-*.md` のサイクルの番号を、数値として比べる。`<サイクル>` は、その最大の値に1を足した数である。サイクルの途中では、同じ番号を使う。`<回>` は、そのサイクルで起動した Workflow の通し番号である。
- 待ちが残る間は、メインの作業ツリーの `.codiel/` の外に書き込まない。
- 同じセッションの中で中断した Workflow は、起動の結果の Run ID を `resumeFromRunId` に渡して再開する。待ちは記録し直さない。`awaiting-human` を返したサブのやり直しには使わない。
- Workflow の起動が失敗したときは、待ちを記録せず、1回だけ起動し直す。2回目も失敗したら、`mark-ask workflow` で、エラーを示して「起動し直す」「中止」を聞く。

## レビューの準備

レビューと修正の Workflow の前に、対象のサブごとに行う。`<round>` は進みの表の `round` である。

1. `<報告>/review-checks-<round>.md` があれば、そのファイルと、先頭に列挙された観点ファイルを使う。
2. 無ければ、`references/review-common.md` の「レビューの単位の前の準備」をサブの worktree で行い、`<報告>/review-checks-<round>.md` を書く。観点は同じファイルに従って選び、先頭に観点ファイルの絶対パスを列挙する。diff の範囲は `<親ブランチ>...<サブのブランチ>` である。
3. 進みの表の `ruling` が落ちたテストの出力を指すときは、その内容を観点を選ぶ材料に加える。

## 戻り値の扱い

Workflow の戻り値の配列にあるサブごとに、次の順で進みの表を書き換える。

1. `gate-pending` なら、先に下の「`gate-pending` の評価」を行う。
2. 次の表の書き換えを、`--applied-wait workflow-<サイクル>-<回>` と合わせて、1回の `sub-update` で書く。レビューと修正の Workflow では、戻り値の `round` を `--round` で同じ呼び出しに入れる。

| 戻り値の `result` | 書き換え |
| --- | --- |
| `pr-created`・`gate-pending` | `--failures 0`。`role` が `sub` か `fix` なら `--ruling ''` も書く |
| `awaiting-human`・`undecided`・`declined` | `--failures 0`、`--ask '<JSON>'`。`role` が `sub` か `fix` なら `--ruling ''` も書く |
| `failed` で、`stage` が `-before.json` の値より進んでいるか、サブの state に `awaiting_human` のフェーズがある | 足す書き換えは無い |
| `failed` で、上の行に当たらず、`failures` が 0 | `--failures 1`。次のサイクルで、止まったフェーズからやり直させる |
| `failed` で、上の2行に当たらない | `--failures 2`、`--ask '<JSON>'` |

- `--ask` の JSON は `{ kind, question, materials, role }` である。`awaiting-human` では、戻り値の `ask` の `kind`・`question`・`materials` を写す。`undecided`・`declined`・`failed` では、`kind` を戻り値の `result` に、`question` を戻り値の `reason` の問いの文に、`materials` を `reason` の全文にする。`role` は戻り値の `role` である。
- `ruling` が `merge-test-` で始まるファイルを指すときは、fix-loop が passed になるまで消さない。
- レビューと修正の Workflow が `role: review` で返した `findings` は、`<報告>/review-pending-<round>.md` に書き、人への確認の材料にする。
- 書き換えの後に、進みの表を読み直す。

### `gate-pending` の評価

1. サブの state で、戻り値の `gate.phase` のフェーズが既に passed か `awaiting_human` なら、評価しない。
2. `raguel-gating` の手順4と「フェーズ→ツール対応表」に従い、戻り値の `gate` の引数で評価する。`runId` に進みの表の `raguelRunId` を、`repoPath` に `<wt>` を渡す。レビューと修正の Workflow が返した `gate-pending` では、fix-loop の `startHead` から今の HEAD までを評価する。
3. `PROCEED` なら `pass-gate <フェーズ> --slug <親> --sub <サブ> --evaluation-id <ID> --verdict PROCEED` を呼ぶ。fix-loop を通したときは、戻り値の扱いで `--round` に戻り値の `round` に1を足した数を書く。
4. `ASK` か `STOP` なら、`raguel-gating` の `references/ask-stop.md` の `mark-ask` を、`--slug <親> --sub <サブ>` で呼ぶ。

## 人への確認

1. `needsHuman` のサブが1件でもあれば、`mark-ask workflow` の決まりで、親を人の判断待ちにする。
2. サブごとに、次の表のとおり AskUserQuestion で聞く。問いは、進みの表の `ask` か、サブの state の `awaiting_human` のフェーズから組み立てる。`askKind` が `confirm` のフェーズは `<報告>/ask-<フェーズ>.md` を、`raguel` のフェーズは `evaluationId` の評価を読む。質問文には、サブの slug と問いの要約を入れる。
3. 答えごとに、表の「続けるときに行うこと」を済ませ、最後に進みの表を1回の `sub-update` で書き換える。`--ask ''` は必ず書く。`--ruling` には、人が示した判断・名前・裁定だけを書く。
4. 全員の答えを処理したら、`resume --slug <親>` を呼ぶ。

| 聞く理由 | 選択肢 | 続けるときに行うこと |
| --- | --- | --- |
| `raguel-ask` | `raguel-gating` の ASK の選択肢 | 「このまま承認」は、`record_outcome` → `resume --slug <親> --sub <サブ>` → `pass-gate <フェーズ> --slug <親> --sub <サブ> --evaluation-id <ID> --verdict ASK --human-approved` の順に済ませる。「修正して再提出」は、`record_outcome` で差し戻しを記録してから `resume --sub` を呼び、裁定を `ruling` に書く |
| `raguel-stop` | `raguel-gating` の STOP の選択肢と、「サブを作り直す」 | 「誤検知として続ける」は、上の行の「このまま承認」と同じ順に、`--verdict STOP` で済ませる。「サブを作り直す」は、「ブランチの作り直し」を implement から、`--human-approved` を付けて行う |
| `raguel-degraded` | 「再評価」「そのまま承認」「止める」 | 「再評価」は `resume --sub` を呼ぶ。「そのまま承認」は、1行目の「このまま承認」と同じ順に済ませる。「止める」は「中止」に従う |
| `screen-name` | 名前の候補と自由入力 | `resume --sub` を呼び、名前を `ruling` に書く |
| `confirm` | 担当が返した問いの選択肢 | `resume --sub` を呼び、答えを `ruling` に書く |
| `undecided`・`declined` | 「判断か対応を示して続ける」「委譲先を変えて続ける」「中止」。1つ目は、問いが返ったときだけ出す | `resume --sub` を呼ばない。示された判断を `ruling` に書くか、その役割の `delegation` を置き換える |
| `failed` | 「再試行」「委譲先を変えて続ける」「中止」 | `--failures 0` を書く。委譲先を変えるときは、その役割の `delegation` を置き換える |

- 「判断か対応を示して続ける」が選ばれたら、担当が返した問いと選択肢の材料で、2問目を聞く。
- 「委譲先を変えて続ける」では、運用方針に従って、断ったか失敗した役割の指定だけを選び直す。人が指定を示したときは、それを使う。運用方針が指定を返さなければ、その役割の指定を外す。
- 答えの処理の途中で止まった後に聞き直すときは、サブの state を先に読む。そのフェーズが `awaiting_human` でなければ、`record_outcome`・`resume --sub`・`pass-gate` のうち済んだものを飛ばし、残りと進みの表の書き換えだけを行う。
- `undecided` の理由が次のどれかのときは、表の選択肢の代わりに、次の選択肢で聞く。

| 理由 | 選択肢 | 行うこと |
| --- | --- | --- |
| `pass-gate` が「Raguel の STOP が記録されています」で拒否された | 「サブを作り直す」「中止」 | 「ブランチの作り直し」を implement から、`--human-approved` を付けて行う |
| 記録済みのテストが壊れている・`cases.md` の誤り | 「サブを design から作り直す」「自分で直してから続ける」「中止」 | 作り直すときは、「ブランチの作り直し」で design からやり直し、直す内容を `ruling` に書く。自分で直すときは、人が直し終えてから続ける |
| hook が確認か拒否を返した | 「判断か対応を示して続ける」「中止」 | 示された対応を `ruling` に書く |

## ブランチの作り直し

サブを implement か design からやり直すときに、次の順で行う。

1. 作り直しの記録を `<報告>/rebuild.md` に書く。書くのは、やり直す位置(implement か design)、進みの表の `nextReset`(以下 `m`)、今の `branch` と `base`、`get --slug <親> --sub <サブ>` の test-code の `passedHead`、`--human-approved` を付けるかである。
2. github モードで、`<PR>` が開いていれば、`gh pr close <PR>` で閉じる。
3. サブの worktree があれば、`git worktree remove --force .codiel/worktrees/<親>/<サブ>` で消す。新しいブランチ `codiel/<親>--<サブ>-try-<n>-r<m>` が既にあれば、`git branch -D` で消す。
4. 親ブランチの HEAD から、新しいブランチと worktree を同じパスに作る。
   ```
   git worktree add -b codiel/<親>--<サブ>-try-<n>-r<m> .codiel/worktrees/<親>/<サブ> <親ブランチ>
   ```
5. implement からやり直すときだけ、記録した前の `branch` の `<base>..<test-code の passedHead>` のコミットを、新しい worktree で cherry-pick する。衝突したら `git -C <wt> cherry-pick --abort` で取り消し、`mark-ask workflow` で「design からやり直す」「中止」を聞く。design からやり直すときは、`rebuild.md` のやり直す位置を design に書き換え、手順3から行い直す。
6. `sub-update --slug <親> --sub <サブ> --branch codiel/<親>--<サブ>-try-<n>-r<m> --base <親ブランチの HEAD のコミットの ID> --round 1 --failures 0` を呼ぶ。
7. `sub-reset --slug <親> --sub <サブ> --from <implement|design>` を呼ぶ。`rebuild.md` に記録したときは、`--human-approved` を付ける。
8. `<報告>/rebuild.md` を消す。

- `<報告>/rebuild.md` が残るサブは、作り直しの途中である。サイクルの始めと、マージの前に調べ、残っていれば、記録した値で手順2から行い直す。
- 人の判断待ちのフェーズか、裁定の無い STOP があるサブの作り直しは、人が作り直しを選んだときだけ行い、`--human-approved` を付ける。

## マージ

`stage` が `merge` で、`<報告>/rebuild.md` の無いサブを、1件ずつ次の順で親ブランチへ入れる。

1. github モードでは、メインの作業ツリーで `git fetch origin <親ブランチ>` と `git merge --ff-only origin/<親ブランチ>` を実行する。
2. `git merge-base --is-ancestor <サブのブランチ> <親ブランチ>` が成功し、サブのブランチの HEAD が進みの表の `base` と違うときは、手順7へ進む。
3. `clear-test-edit --slug <親> --sub <サブ>` を呼ぶ。
4. `git -C <wt> merge --no-edit <取り込む先>` を実行する。取り込む先は、github モードでは `origin/<親ブランチ>`、local モードでは `<親ブランチ>` である。コンフリクトは、サブの worktree で解消してコミットする。
5. サブの worktree で、プロジェクトの test コマンドを実行する。
6. 親ブランチへ入れる。
   - github モード: `git -C <wt> push -u origin <サブのブランチ>` の後、別の Bash の呼び出しで `gh pr merge <PR> --merge` を実行する。続けて、手順1を行い直す。
   - local モード: メインの作業ツリーで `git merge --no-ff <サブのブランチ>` を実行する。
7. `sub-update --slug <親> --sub <サブ> --merged` を呼ぶ。サブの worktree を `git worktree remove --force` で、ローカルのサブのブランチを `git branch -D` で消す。github モードでは、リモートのサブのブランチを `gh api repos/<owner>/<repo>/git/refs/heads/<サブのブランチ> -X DELETE` で消す。既に無ければ、そのまま進む。

- 手順5でテストが落ちたら、出力を `<報告>/merge-test-<回>.md` に書き、`--ruling <そのパス>` を進みの表に書いてから、`sub-reset --slug <親> --sub <サブ> --from fix-loop` を呼ぶ。`<回>` は、既にある `merge-test-*.md` の数に1を足した数である。そのサブは、次のサイクルのレビューと修正に戻る。
- 解消できないコンフリクトは、`git -C <wt> merge --abort` で取り消し、`mark-ask workflow` で「サブを親の新しい HEAD から implement でやり直す」「中止」を聞く。やり直すときは「ブランチの作り直し」を行う。
- 記録済みのテストのファイルのコンフリクトの解消は、hook が人に確かめる。

## 中止

人が中止を選んだときは、実行中の Workflow が無いことを確かめ、`references/stop-cleanup.md` を経て親 run を止める。

| 場面 | `stop` の理由 |
| --- | --- |
| ASK の中止、決めずに返した場面の中止、コンフリクトの中止、そのほかの確認の中止 | `ask-aborted` |
| STOP を妥当として止める | `raguel-stop`。`raguel-gating` の `references/ask-stop.md` の STOP の手順に従い、失敗の記録を書く |
| degraded の「止める」 | `raguel-degraded` |
| `failed` の後の中止 | `attempts-exceeded` |

## 終わり方

1. すべてのサブの `merged` が true になったら、最後のマージコミットで、`raguel-gating` の workflow の行に従って `evaluate_code` を呼ぶ。`baseRef` は workflow の `startHead` である。
2. `PROCEED` なら `pass-gate workflow --slug <親> --evaluation-id <ID> --verdict PROCEED` を呼ぶ。`ASK` と `STOP` は `raguel-gating` に従う。
3. 評価の後は、test-loop を始めるまでコミットを足さない。
