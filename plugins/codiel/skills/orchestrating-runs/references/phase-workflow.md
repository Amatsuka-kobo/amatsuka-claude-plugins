# workflow の運転

`mode` が `workflow` の run で、discuss を終えて `start-phase workflow` を呼ぶ前に読む。サブ intent ごとの進め方は `references/sub-contract.md` が定め、オーケストレーターはその本文に従う作業をしない。

`<親>` は親 intent の slug、`<サブ>` はサブ intent の slug、`<親ブランチ>` は `codiel/<親>`、`<報告>` は `.codiel/runs/<親>/try-<n>/subs/<サブ>/reports` である。サブの worktree・ブランチ・run ID は、`subs` の出力の `worktree`・`branch`・`raguelRunId` を使う。

## Bash の書き方

- サブの worktree の操作は、`git -C <サブの worktree の絶対パス>` か、行の先頭の `cd "<サブの worktree の絶対パス>" && ` で行う。`cd` を単独で呼ばない。
- push と PR の操作は、それだけの Bash の呼び出しで実行する。受ける形は、`git push -u origin <親ブランチ>`、`git -C <サブの worktree の絶対パス> push -u origin <サブのブランチ>`、gh の起動である。後ろに付けてよいのは `2>&1`・`>/dev/null` と、`| tail`・`| head`・`| grep`・`| cat`・`| wc`・`| jq` だけである。
- `git push --delete` は使わない。リモートのサブのブランチは `gh pr merge --delete-branch` で消す。

## 始め方

1. サブ intent の今の frontmatter を読み、依存先から順に登録する。
   ```
   node <plugin-root>/scripts/codiel-state.mjs sub-add --slug <親> --sub <サブ> --intent <サブ intent の repoRoot 相対のパス> --scale <standard|light> [--issue <番号>] [--depends <a,b>]
   ```
   - try-2 以降では、先に `subs --slug <親> --try <前の try>` を読む。前の try で `merged` が true だったサブは、`--merged` を付けて登録する。
2. `start-phase workflow --slug <親>` を呼ぶ。
3. 親とサブの intent の `status` を `in-progress` にしてコミットする。github モードでは `git push -u origin <親ブランチ>` を実行する。
4. github モードでは、`references/phase-pr.md` の手順3で `codiel` ラベルを確かめる。

## サイクル

次の手順を、すべてのサブが `merged` になるまで繰り返す。手順の前後で `subs --slug <親>` を読み直し、進みはその出力の `stage`・`ready`・`needsHuman` で判断する。

1. 作り直しの途中のサブを調べる。`-r<nextReset>` のブランチがあるサブと、進みの表の `branch` がサブの state の `branch` と違うサブは、「ブランチの作り直し」の手順3から行い直す。`stage` が `broken` のサブは、「ブランチの作り直し」で design からやり直す。
2. `ready` が true で `stage` が `implement` のサブを、実装の Workflow に回す(「Workflow の起動と待ち」)。
3. 戻り値を扱う(「戻り値の扱い」「人への確認」)。
4. `ready` が true で `stage` が `review-fix` のサブを、レビューと修正の Workflow に回し、戻り値を扱う。このサイクルで `stage` が進んだサブを含める。
5. `ready` が true で `stage` が `merge` のサブを、1件ずつマージする(「マージ」)。

- 止まったサブに依存しないサブは、次のサイクルで着手する。
- 着手できるサブが無く、`needsHuman` のサブも無いのに未マージのサブが残るときは、依存の循環か登録の誤りとして、`mark-ask workflow --slug <親> --kind confirm` の後に人に示す。

## worktree

- 着手するサブに `worktree` の記録が無ければ、サイクルの始めに作って記録する。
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
   | `subs[]` | `subs` の出力の `slug`・`k`・`scale`・`intent`・`worktree`・`branch`・`raguelRunId`。進みの表に `ruling` があれば `ruling`、止まったフェーズが分かれば `resumeFrom`、`delegation` があれば `delegation` を入れる |
   | `subs[].round`・`subs[].perspectives` | レビューと修正の Workflow だけに入れる。`round` は進みの表の値、`perspectives` は「レビューの準備」の観点ファイル |
2. 運用方針が返した指定は、`sub-update --slug <親> --sub <サブ> --delegation '<JSON>'` で控える。
3. Workflow ツールを `name: "codiel:implement-subs"`(レビューと修正は `"codiel:review-fix-subs"`)と `args` で起動する。
4. 起動の成功を確かめてから、待ちを記録してターンを終える。
   ```
   node <plugin-root>/scripts/codiel-state.mjs wait-add --slug <親> --id workflow-<サイクル>-<回> --purpose <目的> --task-id <Workflow が返した taskId>
   ```
   - `waits/workflow-*.md` のサイクルの番号を、数値として比べる。`<サイクル>` は、その最大の値に1を足した数である。サイクルの途中では、同じ番号を使う。
   - `<回>` は、そのサイクルで起動した Workflow の通し番号である。
5. 完了の通知を受けたら、次の操作より先に、戻り値を要約せずに `.codiel/runs/<親>/try-<n>/waits/workflow-<サイクル>-<回>.md` に書き、`wait-done --slug <親> --id workflow-<サイクル>-<回>` を呼ぶ。

- 待ちが残る間は、メインの作業ツリーの `.codiel/` の外に書き込まない。
- 同じセッションの中で中断した Workflow は、`resumeFromRunId` で再開する。`awaiting-human` を返したサブのやり直しには使わない。
- Workflow の起動が失敗したときは、待ちを記録せず、1回だけ起動し直す。2回目も失敗したら、`mark-ask workflow --slug <親> --kind confirm` の後に人に示す。

## レビューの準備

レビューと修正の Workflow の前に、対象のサブごとに行う。

1. `<報告>/review-checks-<round>.md` があれば、そのファイルと、先頭に列挙された観点ファイルを使う。
2. 無ければ、`references/review-common.md` の「レビューの単位の前の準備」をサブの worktree で行い、`<報告>/review-checks-<round>.md` を書く。観点は同じファイルに従って選び、先頭に観点ファイルの絶対パスを列挙する。diff の範囲は `<親ブランチ>...<サブのブランチ>` である。
3. 進みの表の `ruling` が落ちたテストの出力を指すときは、その内容を観点を選ぶ材料に加える。

## 戻り値の扱い

Workflow に含めたサブごとに、次の表の書き換えと `--applied-wait workflow-<サイクル>-<回>` を、1回の `sub-update` で書く。レビューと修正の Workflow では、戻り値の `round` を `--round` で同じ呼び出しに入れる。

| 戻り値 | 書き換え |
| --- | --- |
| `failed` のほか | `--failures 0`、`--ruling ''` |
| `awaiting-human`・`undecided`・`declined` | 上に加えて、`--ask '<JSON>'`。`kind` は、`awaiting-human` では戻り値の `ask.kind`、ほかは戻り値の `result` にする。`question`・`materials` には戻り値の問いと理由を、`role` には戻り値の `role` を入れる |
| `failed` で、`stage` が Workflow の前より進んでいるか、サブの state に `awaiting_human` のフェーズがある | `--applied-wait` だけ |
| `failed` で、上の行に当たらず、`failures` が 0 | `--failures 1`。次のサイクルで、止まったフェーズからやり直させる |
| `failed` で、上の2行に当たらない | `--failures 2`、`--ask '<JSON>'`(`kind` は `failed`、`materials` に失敗の理由) |
| `gate-pending` | 下の手順で評価してから、`--applied-wait` を書く |

- `gate-pending` では、戻り値の `gate` の引数と、サブの run ID・worktree で `evaluate_*` を呼ぶ。`runId` にサブの `raguelRunId` を、`repoPath` にサブの worktree の絶対パスを渡す。`PROCEED` なら `pass-gate <フェーズ> --slug <親> --sub <サブ> --evaluation-id <ID> --verdict PROCEED` を呼ぶ。`ASK` か `STOP` なら、`raguel-gating` の `references/ask-stop.md` の `mark-ask` を `--sub <サブ>` 付きで呼ぶ。
  - そのフェーズが既に passed か `awaiting_human` なら、評価せずに `--applied-wait` だけを書く。
  - レビューと修正の Workflow が返した `gate-pending` は、fix-loop を閉じる評価である。範囲は fix-loop の `startHead` から今の HEAD までとする。
- レビューと修正の Workflow が役割 `review` で返した `findings` は、`<報告>/review-pending-<round>.md` に書く。
- サブの state が読めないとき(`stage` が `broken`)は、サイクルの手順1で作り直す。
- 書き換えの後に `subs` を読み直す。

## 人への確認

1. `needsHuman` のサブが1件でもあれば、Workflow の待ちがすべて消えてから、`mark-ask workflow --slug <親> --kind confirm` を呼ぶ。
2. サブごとに、次の表のとおり AskUserQuestion で聞く。問いは、進みの表の `ask` か、サブの state の `awaiting_human` のフェーズ(`askKind` と `evaluationId`。`confirm` のときは `<報告>/ask-<フェーズ>.md`)から組み立てる。質問文には、サブの slug と問いの要約を入れる。
3. 答えごとに、表の「続けるときに行うこと」を済ませる。進みの表は `sub-update --slug <親> --sub <サブ> --ask '' --ruling <答え>` で書き換える。
4. 全員の答えを受けたら、`resume --slug <親>` を呼ぶ。

| 聞く理由 | 選択肢 | 続けるときに行うこと |
| --- | --- | --- |
| `raguel-ask`・`raguel-stop` | `raguel-gating` の ASK・STOP の選択肢 | 「このまま承認」と「誤検知として続ける」は、`record_outcome` → `resume --slug <親> --sub <サブ>` → `pass-gate <フェーズ> --slug <親> --sub <サブ> … --human-approved` の順に済ませる。「修正して再提出」は、`record_outcome` で差し戻しを記録してから `resume --sub` を呼び、裁定を `ruling` に控える |
| `raguel-degraded` | 「再評価」「そのまま承認」「止める」 | 「再評価」は `resume --sub` を呼ぶ。「そのまま承認」は、上の行の「このまま承認」と同じ順に済ませる。「止める」は「中止」に従い、理由を `raguel-degraded` にする |
| `screen-name` | 名前の候補と自由入力 | `resume --sub` を呼び、名前を `ruling` に控える |
| `confirm` | 担当が返した問いの選択肢 | `resume --sub` を呼び、答えを `ruling` に控える |
| `undecided`・`declined` | 「判断か対応を示して続ける」「委譲先を変えて続ける」「中止」。1つ目は、問いが返ったときだけ出す | `resume --sub` を呼ばない。示された判断を `ruling` に控えるか、その役割の `delegation` を置き換える |
| `failed` | 「再試行」「委譲先を変えて続ける」「中止」 | `--failures 0` を書く。委譲先を変えるときは、その役割の `delegation` を置き換える |

- 「判断か対応を示して続ける」が選ばれたら、担当が返した問いと選択肢の材料で、2問目を聞く。
- 「委譲先を変えて続ける」では、運用方針に従って、断ったか失敗した役割の指定だけを選び直す。人が指定を示したときは、それを使う。運用方針が指定を返さなければ、その役割の指定を消す。
- `undecided` の理由が次のどれかのときは、表の選択肢の代わりに、次の選択肢で聞く。
  | 理由 | 選択肢 | 行うこと |
  | --- | --- | --- |
  | `pass-gate` が「Raguel の STOP が記録されています」で拒否された | 「サブを作り直す」「中止」 | 作り直すときは、「ブランチの作り直し」を、`sub-reset` に `--human-approved` を付けて行う。止まったフェーズが fix-loop なら、ブランチを作り直さず `sub-reset --from fix-loop --human-approved` を呼ぶ |
  | 記録済みのテストが壊れている・`cases.md` の誤り | 「サブを design から作り直す」「自分で直してから続ける」「中止」 | 作り直すときは、「ブランチの作り直し」で design からやり直し、直す内容を `ruling` に控える。自分で直すときは、人が直し終えてから、判断を `ruling` に控えて続ける |
  | hook が確認か拒否を返した | 「判断か対応を示して続ける」「中止」 | 示された対応を `ruling` に控える |

## ブランチの作り直し

サブを implement か design からやり直すときに、次の順で行う。

1. `subs` の出力から、そのサブの `nextReset` を `m` として読む。
2. github モードでは、サブのブランチに開いた PR を `gh pr close <PR>` で閉じる。
3. サブの worktree を `git worktree remove --force <パス>` で消す。
4. 親ブランチの HEAD から、新しいブランチ `codiel/<親>--<サブ>-try-<n>-r<m>` と worktree を、同じパスに作る。同じ名前のブランチが既にあれば、`git branch -D` で消してから作る。
   ```
   git worktree add -b codiel/<親>--<サブ>-try-<n>-r<m> .codiel/worktrees/<親>/<サブ> <親ブランチ>
   ```
5. implement からやり直すときだけ、前のブランチの `<base>..<test-code の passedHead>` のコミットを、新しい worktree で cherry-pick する。衝突したら `git -C <パス> cherry-pick --abort` で取り消し、`mark-ask workflow --slug <親> --kind confirm` の後に「design からやり直す」「中止」を聞く。design からやり直すときは、手順4を行い直し、cherry-pick をしない。
6. `sub-update --slug <親> --sub <サブ> --branch <新しいブランチ> --base <親ブランチの HEAD のコミットの ID> --round 1 --failures 0` を呼ぶ。
7. `sub-reset --slug <親> --sub <サブ> --from <implement|design>` を呼ぶ。人の判断待ちのフェーズか、裁定の無い STOP があるサブは、人の承認を得てから `--human-approved` を付ける。

## マージ

`stage` が `merge` のサブを、1件ずつ次の順で親ブランチへ入れる。

1. `git merge-base --is-ancestor <サブのブランチ> <親ブランチ>` が成功したら、手順6へ進む。
2. github モードでは、メインの作業ツリーで `git fetch origin <親ブランチ>` と `git merge --ff-only origin/<親ブランチ>` を実行する。
3. `git -C <サブの worktree> merge --no-edit <取り込む先>` を実行する。取り込む先は、github モードでは `origin/<親ブランチ>`、local モードでは `<親ブランチ>` である。コンフリクトは、サブの worktree で解消してコミットする。
4. サブの worktree で、プロジェクトの test コマンドを実行する。
5. 親ブランチへ入れる。
   - github モード: `git -C <サブの worktree> push -u origin <サブのブランチ>` の後、別の Bash の呼び出しで `gh pr merge <PR> --merge --delete-branch` を実行する。続けて、メインの作業ツリーで手順2を行い直す。
   - local モード: メインの作業ツリーで `git merge --no-ff <サブのブランチ>` を実行する。
6. `sub-update --slug <親> --sub <サブ> --merged` を呼び、サブの worktree を `git worktree remove` で、ローカルのサブのブランチを `git branch -D` で消す。

- 手順4でテストが落ちたら、出力を `<報告>/merge-test-<回>.md` に書き、`sub-update --slug <親> --sub <サブ> --ruling <そのパス>` の後に `sub-reset --slug <親> --sub <サブ> --from fix-loop` を呼ぶ。そのサブは、次のサイクルのレビューと修正に戻る。
- 解消できないコンフリクトは、`git -C <サブの worktree> merge --abort` で取り消し、`mark-ask workflow --slug <親> --kind confirm` の後に「サブを親の新しい HEAD から implement でやり直す」「中止」を聞く。やり直すときは「ブランチの作り直し」を行う。
- 記録済みのテストのファイルのコンフリクトの解消は、hook が人に確かめる。

## 中止

人が中止を選んだときは、実行中の Workflow が無いことを確かめ、`references/stop-cleanup.md` を経て親 run を止める。

| 場面 | `stop` の理由 |
| --- | --- |
| ASK の中止、決めずに返した場面の中止、コンフリクトの中止 | `ask-aborted` |
| STOP を妥当として止める | `raguel-stop` |
| degraded の「止める」 | `raguel-degraded` |
| `failed` の後の中止 | `attempts-exceeded` |

## 終わり方

1. すべてのサブが `merged` になったら、最後のマージコミットで、`raguel-gating` の workflow の行に従って `evaluate_code` を呼ぶ。`baseRef` は workflow の `startHead` である。
2. `pass-gate workflow --slug <親>` を呼ぶ。
3. 評価の後は、test-loop を始めるまでコミットを足さない。
