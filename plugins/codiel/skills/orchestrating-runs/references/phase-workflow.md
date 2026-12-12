# workflow の運転

`mode` が `workflow` の run で、discuss を終えて `start-phase workflow` を呼ぶ前に読む。サブ intent ごとの進め方は `references/sub-contract.md` が定め、オーケストレーターはその本文に従う作業をしない。

## 記号と語

| 記号・語 | 意味 |
| --- | --- |
| `<親>`・`<サブ>` | 親 intent とサブ intent の slug |
| `<親ブランチ>` | `codiel/<親>` |
| 進みの表 | `node <plugin-root>/scripts/codiel-state.mjs subs --slug <親>` の出力。サブごとに、登録した項目(`slug`・`k`・`intent`・`issue`・`scale`・`depends`)、記録した項目(`worktree`・`branch`・`base`・`round`・`failures`・`delegation`・`ask`・`ruling`・`appliedWait`・`merged`・`dropped`)、サブの state から導いた項目(`raguelRunId`・`stage`(外したサブは `dropped`)・`ready`・`needsHuman`・`nextReset`・`prUrl`)を持つ |
| `<wt>` | メインの作業ツリーの絶対パスに、進みの表の `worktree` をつないだ絶対パス |
| `<サブのブランチ>` | 進みの表の `branch` |
| `<PR>` | 進みの表の `prUrl` |
| `<サブの置き場>` | `.codiel/runs/<親>/subs/<サブ>` |
| `<報告>` | `<サブの置き場>/reports` |
| `<待ち>` | `.codiel/runs/<親>/waits` |
| `<owner>/<repo>` | `git remote get-url origin` の URL が示す、リポジトリの所有者と名前 |

進みの表は、手順の前後で読み直す。書き換えは `sub-update --slug <親> --sub <サブ>` で行い、1件のサブへの書き換えは1回の呼び出しにまとめる。`--delegation` には、変えない役割の指定も含めた JSON の全体を渡す。

`sub-update` の引数には、担当が返した文と人の答えを、そのまま入れない。

- `--ask` の JSON の `question` には、問いを1文に要約して入れる。push と PR の操作のコマンドの文字と、一重引用符は含めない。`materials` には、戻り値の全文を書いた `<待ち>/workflow-<サイクル>-<回>.md` のパスを入れる。
- 人の答えは、`<サブの置き場>/ruling.md` に書き、`--ruling` にそのパスを渡す。前の内容は置き換える。
- `ruling` が `merge-test-` で始まるファイルを指すサブでは、人の答えをそのファイルの末尾に足し、`--ruling` を書かない。この `ruling` を `--ruling ''` で消すのは、fix-loop を passed にした書き換え(`pr-created` と、`PROCEED` で通した `gate-pending`)と、「ブランチの作り直し」だけである。下の表のほかの行の `--ruling ''` は書かない。

`sub-reset` が `repaired: true` を返したときは、進みの表を合わせただけで、作り直していない。同じ引数でもう1回呼ぶ。

## Bash の書き方

- サブの worktree の操作は、`git -C <wt>` か、行の先頭の `cd "<wt>" && ` で行う。`cd` を単独で呼ばない。
- push と PR の操作は、それだけの Bash の呼び出しで実行する。受ける形は、`git push -u origin <親ブランチ>`、`git -C <wt> push -u origin <サブのブランチ>`、gh の起動である。後ろに付けてよいのは `2>&1`・`>/dev/null` と、`| tail`・`| head`・`| grep`・`| cat`・`| wc`・`| jq` だけである。
- `git push --delete` は使わない。

## 親を人の判断待ちにする場面

この手順ファイルが `mark-ask workflow` と書く場面では、`mark-ask workflow --slug <親> --kind confirm` を、`workflow-` の待ちがすべて消えてから呼び、AskUserQuestion で聞く。答えを受けたら、`resume --slug <親>` を呼んでから続ける。「中止」が選ばれたら、`resume` を呼ばずに「中止」へ進む。親が既に `awaiting_human` のときは、`mark-ask` も `resume` も呼ばず、聞くだけにする。

## 始め方

1. frontmatter の `parent` が `<親>` の intent 文書を、サブ intent として集める。`status` が `done`・`abandoned`・`withdrawn` のどれかのものは除く。その今の frontmatter(`scale`・`depends`・`issue`)を読み、進みの表に無いサブを、依存先から順に登録する。
   ```
   node <plugin-root>/scripts/codiel-state.mjs sub-add --slug <親> --sub <サブ> --intent <サブ intent の repoRoot 相対のパス> --scale <standard|light> [--issue <番号>] [--depends <a,b>]
   ```
2. `start-phase workflow --slug <親>` を呼ぶ。
3. 親と、`dropped` が true でないサブの intent の `status` を `in-progress` にしてコミットする。コミットする変更が無ければ、コミットを飛ばす。github モードでは `git push -u origin <親ブランチ>` を実行する。
4. github モードでは、`gh label list --search codiel --json name` の出力に、名前が `codiel` と一致するラベルがあるかを確かめる。無ければ、`mark-ask workflow` で「作る(推奨)」「自分で用意してから続ける」「中止」を聞く。「作る」では `gh label create codiel --color 1D76DB --description "codiel が対応する Issue と PR"` を実行する。続ける前に、ラベルを確かめ直す。

## サイクル

次の手順を、`dropped` が true でないすべてのサブの `merged` が true になるまで繰り返す。そうなったら、「終わり方」へ進む。

1. 片付けと作り直しの残りを済ませる。
   - `merged` が true で、worktree かローカルのブランチが残るサブは、「マージ」の手順7の片付けだけを行う。
   - `<サブの置き場>/rebuild.md` が残るサブは、「ブランチの作り直し」の決まりで行い直す。
   - `rebuild.md` が無く、`merged` が false で `dropped` が true でないサブのうち、`worktree` の記録があるのにその worktree のディレクトリが無いサブは、「ブランチの作り直し」を design から行う。ただし、次の項目の `stop-fix-<m>.md` があるサブは、次の項目に従う。`reopen` の前の `stop` が、未マージのサブの worktree とブランチを消している。
   - そのサブの slug を持ち、末尾に `使用:` の行が無い親の `reports/stop-fix-<m>.md` があれば、`m` が最も大きいものを使う。「ブランチの作り直し」を、design からでなくそのファイルの戻るフェーズから行い、直し方を担当に渡す人の答えに含める。`sub-reset` が通った後、「ブランチの作り直し」の手順8で `rebuild.md` を消す前に、そのファイルの末尾に `使用: <日時>` の行を足す。
   - `stage` が `broken` のサブは、`mark-ask workflow` で「design から作り直す」「中止」を聞く。作り直すときは、「ブランチの作り直し」を行う。
2. `needsHuman` のサブがあれば、「人への確認」を行う。
3. `ready` が true で `stage` が `implement` のサブを、実装の Workflow に回す。先に「worktree」を行う。
4. 戻り値を扱う(「戻り値の扱い」)。`needsHuman` のサブがあれば、「人への確認」を行う。
5. `ready` が true で `stage` が `review-fix` のサブを、レビューと修正の Workflow に回す。先に「レビューの準備」を行う。このサイクルで `stage` が進んだサブを含める。戻り値は、手順4と同じに扱う。
6. `ready` が true で `stage` が `merge` のサブを、1件ずつマージする(「マージ」)。

- 止まったサブに依存しないサブは、次のサイクルで着手する。
- 着手できるサブが無く、`needsHuman` のサブも無いのに、`dropped` が true でない未マージのサブが残るときは、`mark-ask workflow` で、残ったサブと依存先を示して「サブ intent の `depends` を直してから続ける」「中止」を聞く。

## worktree

- 着手するサブに `worktree` の記録が無ければ、作って記録する。`<サブのブランチ>` が既にあるときは、`git worktree add .codiel/worktrees/<親>/<サブ> <サブのブランチ>` で作る。
  ```
  git worktree add -b <サブのブランチ> .codiel/worktrees/<親>/<サブ> <親ブランチ>
  node <plugin-root>/scripts/codiel-state.mjs sub-update --slug <親> --sub <サブ> --worktree .codiel/worktrees/<親>/<サブ> --base <親ブランチの HEAD のコミットの ID>
  ```
- 記録のあるサブの worktree は、ディレクトリがあるかぎり作り直さない。ディレクトリが無いときは、サイクルの手順1に従う。
- 最初の worktree を作る前に、`.git/info/exclude` に `.codiel/worktrees/` の行が無ければ追加する。サブの worktree が、未追跡のファイルとしてメインの作業ツリーの変更に見えないようにするためである。

## Workflow の起動と待ち

1. `args` を組み立てる。パスはすべて絶対パスにする。
   | 項目 | 値 |
   | --- | --- |
   | `pluginRoot`・`mainRoot` | プラグインのルートと、メインの作業ツリー |
   | `contract` | `<plugin-root>/skills/orchestrating-runs/references/sub-contract.md` |
   | `parent` | `{ slug: <親>, branch: <親ブランチ>, integration: <state.integration> }` |
   | `delegation` | 運用方針が役割(`sub`・`review`・`fix`)ごとの委譲の指定を返したときだけ入れる。`review` は、サブの test-spec・test-code のレビュアーにも当たる |
   | `subs[]` の `slug`・`k`・`scale`・`branch`・`raguelRunId` | 進みの表の値 |
   | `subs[]` の `worktree` | `<wt>` |
   | `subs[]` の `intent` | メインの作業ツリーの絶対パスに、進みの表の `intent` をつないだ絶対パス |
   | `subs[]` の `resumeFrom` | `get --slug <親> --sub <サブ>` の state で、passed でない最初のフェーズ。state の `phase` が null のサブには入れない |
   | `subs[]` の `ruling`・`delegation` | 進みの表にあれば入れる。`ruling` がファイルのパスなら、メインの作業ツリーの絶対パスにつないで入れる |
   | `subs[]` の `round`・`perspectives` | レビューと修正の Workflow だけに入れる。`round` は進みの表の値、`perspectives` は「レビューの準備」の観点ファイル |
2. 運用方針が返した指定は、進みの表の `delegation` に控える。
3. 進みの表の出力を、`<待ち>/workflow-<サイクル>-<回>-before.json` に書く。
4. Workflow ツールを、`name: "codiel:implement-subs"`(レビューと修正は `"codiel:review-fix-subs"`)と `args` で起動する。
5. 起動の成功を確かめてから、待ちを記録してターンを終える。
   ```
   node <plugin-root>/scripts/codiel-state.mjs wait-add --slug <親> --id workflow-<サイクル>-<回> --purpose <目的> --task-id <Workflow が返した taskId>
   ```
6. 完了の通知を受けたら、次の操作より先に、戻り値を要約せずに `<待ち>/workflow-<サイクル>-<回>.md` に書き、`wait-done --slug <親> --id workflow-<サイクル>-<回>` を呼ぶ。

- `<サイクル>` は、サイクルの手順1で1回だけ求める。`<待ち>/workflow-*.md` のサイクルの番号を数値として比べ、最大の値に1を足した数にする。`<回>` は、そのサイクルで起動した Workflow の通し番号である。
- 待ちが残る間は、メインの作業ツリーの `.codiel/` の外に書き込まない。
- 同じセッションの中で中断した Workflow は、起動の結果の Run ID を `resumeFromRunId` に渡して再開する。待ちは記録し直さない。`awaiting-human` を返したサブのやり直しには使わない。
- Workflow の起動が失敗したときは、待ちを記録せず、1回だけ起動し直す。2回目も失敗したら、`mark-ask workflow` で、エラーを示して「起動し直す」「中止」を聞く。

## レビューの準備

レビューと修正の Workflow の前に、対象のサブごとに行う。`<round>` は進みの表の `round` である。

1. `<報告>/review-checks-<round>.md` があり、そこに書かれた HEAD がサブの今の HEAD と同じなら、そのファイルと、先頭に列挙された観点ファイルを使う。
2. 無いか、HEAD が違えば、`references/review-common.md` の「レビューの単位の前の準備」をサブの worktree で行い、`<報告>/review-checks-<round>.md` を書く。観点は同じファイルに従って選び、先頭に観点ファイルの絶対パスを列挙する。diff の範囲は `<親ブランチ>...<サブのブランチ>` である。
3. 進みの表の `ruling` が落ちたテストの出力を指すときは、その内容を観点を選ぶ材料に加える。

## 戻り値の扱い

Workflow の戻り値の配列にあるサブごとに、次の順で進みの表を書き換える。

1. `gate-pending` なら、先に下の「`gate-pending` の評価」を行う。
2. 次の表の書き換えを、`--applied-wait workflow-<サイクル>-<回>` と合わせて、1回の `sub-update` で書く。レビューと修正の Workflow では、戻り値の `round` を `--round` で同じ呼び出しに入れる。

| 戻り値の `result` | 書き換え |
| --- | --- |
| `pr-created`・`gate-pending` | `--failures 0`。`role` が `sub` か `fix` なら `--ruling ''` も書く。`gate-pending` の評価が ASK か STOP だったときは、`--ask '<JSON>'` も書く |
| `awaiting-human`・`undecided`・`declined` | `--failures 0`、`--ask '<JSON>'`。`role` が `sub` か `fix` なら `--ruling ''` も書く |
| `failed` で、`stage` が `-before.json` の値より進んでいるか、サブの state に `awaiting_human` のフェーズがある | `--failures 0` |
| `failed` で、上の行に当たらず、`failures` が 0 | `--failures 1`。次のサイクルで、止まったフェーズからやり直させる |
| `failed` で、上の2行に当たらない | `--failures 2`、`--ask '<JSON>'` |

- `--ask` の JSON は `{ kind, question, materials, role }` である。`kind` は、`awaiting-human` では戻り値の `ask.kind` を、`undecided`・`declined`・`failed` では戻り値の `result` を入れる。`role` は戻り値の `role` である。
- サブの Workflow が `role: review`・`phase: test-spec` か `phase: test-code` で返したとき(test-spec・test-code のレビュアーからの戻り)は、`role` が `sub` の行と同じに扱い、`--ruling ''` も書く。
- レビューと修正の Workflow が `role: review` で返した `findings` は、`<報告>/review-pending-<round>.md` に書き、人への確認の材料にする。
- 書き換えの後に、進みの表を読み直す。

### `gate-pending` の評価

`raguel-gating` が呼ぶ `mark-ask`・`resume`・`pass-gate` には、すべて `--slug <親> --sub <サブ>` を付ける。

1. サブの state で、戻り値の `gate.phase` のフェーズが既に passed か `awaiting_human` なら、評価しない。passed のフェーズが fix-loop なら、手順3の `--round` の決まりを当てる。フェーズが fix-loop で、サブの HEAD が `<報告>/review-checks-<戻り値の round>.md` に書かれた HEAD と違うときも、評価しない。そのサブは、次のサイクルのレビューと修正に回る。
2. `raguel-gating` の手順4と「フェーズ→ツール対応表」に従い、戻り値の `gate` の引数で評価する。`runId` に進みの表の `raguelRunId` を、`repoPath` に `<wt>` を渡す。レビューと修正の Workflow が返した `gate-pending` では、fix-loop の `startHead` から今の HEAD までを評価する。 戻り値の `gate` に `evaluationId` があっても、新しく評価する。
3. `PROCEED` なら `pass-gate <フェーズ> --evaluation-id <ID> --verdict PROCEED` を呼ぶ。fix-loop を通したサブでは、戻り値の扱いの `sub-update` の `--round` に、戻り値の `round` に1を足した数を書く。
4. `judgeStatus` が `degraded` でない `ASK` なら、`raguel-gating` の `references/ask-stop.md` の「Jev の裁定」に従い、サブの Raguel の run ID で `ask_jev` に通す。`facts` には、親 intent の `## ASIS`・`## TOBE` の原文(サブに原文があればそれも)と、持続層の `## 意図的な制約` の行を渡す。`as-is` なら `record_outcome`(`jev-as-is`)を記録し、`pass-gate <フェーズ> --slug <親> --sub <サブ> --evaluation-id <ID> --verdict ASK --jev-approved` で通す。fix-loop を通したサブでは、手順3と同じに、戻り値の扱いの `sub-update` の `--round` に戻り値の `round` に1を足した数を書く。`revise` なら、`record_outcome`(`jev-revise`)を記録し、「人への確認」の `raguel-ask` の「修正して再提出」と同じに、`resume --slug <親> --sub <サブ>` を呼び、所見の要約を `--ruling` に書いて進みの表を書き換える。サブの担当は、次の Workflow の起動で、その要約を「人の裁定か、示された判断」として受けて直す。fix-loop では、「このまま承認」と同じに、サブの HEAD が `<報告>/review-checks-<round>.md` の HEAD と違うときは `record_outcome` と `resume --sub` だけを済ませる。`ask_jev` を使えないとき・接続が切れたとき・`record_outcome` の再試行が失敗したときは、人に回す。人に回ったときと、`STOP` のときは、`ask-stop.md` の `mark-ask` を呼ぶ。戻り値の扱いの `--ask` の `kind` は、`ASK` なら `raguel-ask`、`judgeStatus` が `degraded` なら `raguel-degraded`、`STOP` なら `raguel-stop` にする。
5. `STOP` の所見に `casefile/tampered` があるときは、人に聞かず、`ask-stop.md` の定めのとおり「中止」へ進む。

## 人への確認

人に聞くのは、次の確認である。Jev に任せる確認(Raguel の ASK と、pr の前の run の外のファイル)は、Jev が人に回したときだけ聞く。

- 人が裁定する確認: 新しい画面名、`degraded` の ASK、`common/resubmission-loop`・`code/test-deletion`・`code/unsafe-exec`・`common/injection-marker` の ASK、STOP、`undecided`・`declined`、`failed`、hook の確認。
- 人が選ぶ選択肢: ASK の「中止」と「誤検知として続ける」。Jev は選ばない。

1. `mark-ask workflow` の決まりで、親を人の判断待ちにする。
2. サブごとに、次の表のとおり AskUserQuestion で聞く。問いは、進みの表の `ask` か、サブの state の `awaiting_human` のフェーズから組み立てる。`askKind` が `confirm` のフェーズは `<報告>/ask-<フェーズ>.md` を、`raguel` のフェーズは `evaluationId` の評価を読む。質問文には、サブの slug と問いの要約を入れる。 裁定の記録と `pass-gate` に渡す評価の ID は、戻り値の `ask.evaluationId` か、オーケストレーターが評価して得た ID を使う。どちらも無いときだけ、サブの state の `evaluationId` を使う。
3. 答えごとに、表の「続けるときに行うこと」を済ませ、最後に進みの表を1回の `sub-update` で書き換える。`--ask ''` は必ず書く。`--ruling` に書くのは、人が示した判断・名前・裁定だけである。サブを作り直したときは、作り直しの手順6がこの書き換えを兼ねる。
4. 全員の答えを処理したら、`resume --slug <親>` を呼ぶ。

| 聞く理由 | 選択肢 | 続けるときに行うこと |
| --- | --- | --- |
| `raguel-ask` | `raguel-gating` の ASK の選択肢 | 「このまま承認」は、`record_outcome`(`ruling: "as-is"`)→ `resume --slug <親> --sub <サブ>` → `pass-gate <フェーズ> --slug <親> --sub <サブ> --evaluation-id <ID> --verdict ASK --human-approved` の順に済ませる。「誤検知として続ける」は、`record_outcome`(`ruling: "false-positive"`)の後に「このまま承認」と同じく `resume` と `pass-gate` を済ませる。「修正して再提出」は、`record_outcome` で差し戻しを記録してから `resume --sub` を呼び、裁定を `ruling` に書く |
| `raguel-stop` | `raguel-gating` の STOP の選択肢(直し方の案は1件まで)と、「サブを作り直す」 | 「誤検知として続ける」は、`record_outcome`(`ruling: "false-positive"`)→ `resume --sub` → `pass-gate … --verdict STOP --human-approved` の順に済ませる。「サブを作り直す」は、「ブランチの作り直し」を `--human-approved` を付けて行う。直し方の案は、`ask-stop.md` の STOP の手順7で親 run を止め、`stop-fix-<m>.md` にサブの slug を書く |
| `raguel-degraded` | 「再評価」「そのまま承認」「止める」 | 「再評価」は `resume --sub` を呼ぶ。「そのまま承認」は、1行目の「このまま承認」と同じ順に済ませる。「止める」は「中止」に従う |
| `screen-name` | 名前の候補と自由入力 | `resume --sub` を呼び、名前を `ruling` に書く |
| `confirm` | 担当が返した問いの選択肢 | `resume --sub` を呼び、答えを `ruling` に書く |
| `undecided`・`declined` | 「判断か対応を示して続ける」「委譲先を変えて続ける」「中止」。1つ目は、`role` が `review` でなく、問いが返ったときだけ出す | `resume --sub` を呼ばない。示された判断を `ruling` に書くか、その役割の `delegation` を置き換える |
| `failed` | 「再試行」「委譲先を変えて続ける」「中止」 | `--failures 0` を書く。委譲先を変えるときは、その役割の `delegation` を置き換える |

- フェーズが fix-loop の「このまま承認」「誤検知として続ける」「そのまま承認」では、サブの HEAD を、`<報告>/review-checks-<round>.md` に書かれた HEAD と比べる。`<round>` は進みの表の値である。同じときだけ `pass-gate` を呼ぶ。違うときは、`record_outcome` と `resume --sub` だけを済ませ、`ruling` を書かない。そのサブは、次のサイクルのレビューと修正で、同じラウンドのレビューからやり直す。
- 「判断か対応を示して続ける」が選ばれたら、担当が返した問いと選択肢の材料で、2問目を聞く。
- 「委譲先を変えて続ける」では、運用方針に従って、断ったか失敗した役割の指定だけを選び直す。人が指定を示したときは、それを使う。運用方針が指定を返さなければ、その役割の指定を外す。
- 答えの処理の途中で止まった後に聞き直すときは、サブの state を先に読む。そのフェーズが `awaiting_human` でなければ、`record_outcome`・`resume --sub`・`pass-gate` のうち済んだものを飛ばし、残りと進みの表の書き換えだけを行う。`record_outcome` が、同じ裁定が記録済みであることを理由に拒否したら、済んだものとして次へ進む。
- `undecided` の理由が次のどれかのときは、表の選択肢の代わりに、次の選択肢で聞く。

| 理由 | 選択肢 | 行うこと |
| --- | --- | --- |
| `pass-gate` が「Raguel の STOP が記録されています」で拒否された | 「サブを作り直す」「中止」 | 「ブランチの作り直し」を `--human-approved` を付けて行う |
| 記録済みのテストが壊れている・`cases.md` の誤り | 「サブを design から作り直す」「自分で直してから続ける」「中止」 | 作り直すときは、「ブランチの作り直し」で design からやり直し、直す内容を `ruling` に書く。自分で直すときは、人が直し終えてから続ける |
| hook が確認か拒否を返した | 「判断か対応を示して続ける」「中止」 | 示された対応を `ruling` に書く |

## ブランチの作り直し

サブを implement か design からやり直すときに、次の順で行う。やり直す位置の指定が無いときは、`get --slug <親> --sub <サブ>` の test-code が passed なら implement から、そうでなければ design からやり直す。

1. 作り直しの記録を `<サブの置き場>/rebuild.md` に書く。書くのは、やり直す位置、進みの表の `nextReset`(以下 `m`)、今の `branch` と `base`、`--human-approved` を付けるか、担当に渡す人の答えのパスである。implement からやり直すときは、`get --slug <親> --sub <サブ>` の test-code の `passedHead` も書く。
2. github モードで、`<PR>` が開いていれば、`gh pr close <PR>` で閉じる。
3. サブの worktree があれば、`git worktree remove --force .codiel/worktrees/<親>/<サブ>` で消す。新しいブランチ `codiel/<親>--<サブ>.r<m>` が既にあれば、`git branch -D` で消す。
4. 親ブランチの HEAD から、新しいブランチと worktree を同じパスに作る。
   ```
   git worktree add -b codiel/<親>--<サブ>.r<m> .codiel/worktrees/<親>/<サブ> <親ブランチ>
   ```
5. implement からやり直すときだけ、記録した前の `branch` の `<base>..<test-code の passedHead>` のコミットを、新しい worktree で cherry-pick する。衝突したら `git -C <wt> cherry-pick --abort` で取り消し、下の「design への切り替え」を行う。コミットが見つからないなど、ほかの理由で失敗したときも、「design への切り替え」を行う。
6. `sub-update --slug <親> --sub <サブ> --worktree .codiel/worktrees/<親>/<サブ> --branch codiel/<親>--<サブ>.r<m> --base <親ブランチの HEAD のコミットの ID> --round 1 --failures 0 --ask '' --ruling ''` を呼ぶ。人の答えを担当に渡すときは、`--ruling ''` の代わりに、答えを書いたファイルのパスを渡す。前の `ruling` は、`merge-test-` のファイルを指していても残さない。
7. `sub-reset --slug <親> --sub <サブ> --from <implement|design>` を呼ぶ。`rebuild.md` に記録したときは、`--human-approved` を付ける。
8. 記録した前の `branch` を、ローカルは `git branch -D` で、github モードのリモートは `gh api repos/<owner>/<repo>/git/refs/heads/<前の branch> -X DELETE` で消す。既に無ければ、そのまま進む。最後に `<サブの置き場>/rebuild.md` を消す。

- design への切り替えでは、`mark-ask workflow` で「design からやり直す」「中止」を聞く。やり直すときは、`rebuild.md` のやり直す位置を design に書き換え、手順3から行い直す。
- 手順7の `sub-reset` が拒否したときは、理由で分ける。
  - 積み直した変更が前の回と違うという理由なら、「design への切り替え」を行う。
  - 人の裁定を待つフェーズか、裁定の無い STOP があるという理由なら、`mark-ask workflow` で「承認して作り直す」「中止」を聞く。承認されたら、`rebuild.md` に記録して、`--human-approved` を付けて呼び直す。
  - そのほかの理由なら、同じ引数で1回だけ呼び直す。それでも拒否されたら、`mark-ask workflow` で、エラーを示して「design からやり直す」「中止」を聞く。
- `<サブの置き場>/rebuild.md` が残るサブは、作り直しの途中である。進みの表の `nextReset` が記録した `m` より大きければ、`sub-reset` はサブの state を書き終えている。`get --slug <親>` の `subs[]` の `raguelRunId` が、`get --slug <親> --sub <サブ>` の `raguelRunId` と違うときは、記録した引数で `sub-reset` を呼んで進みの表を合わせる。その後に、手順8だけを行う。`nextReset` が `m` のままなら、記録した値で手順2から行い直す。
- 人の判断待ちのフェーズか、裁定の無い STOP があるサブの作り直しは、人が作り直しを選んだときだけ行い、`--human-approved` を付ける。

## マージ

`stage` が `merge` で、`<サブの置き場>/rebuild.md` の無いサブを、1件ずつ次の順で親ブランチへ入れる。

1. github モードでは、メインの作業ツリーで `git fetch origin <親ブランチ>` と `git merge --ff-only origin/<親ブランチ>` を実行する。
2. `git merge-base --is-ancestor <サブのブランチ> <親ブランチ>` が成功し、サブのブランチの HEAD が進みの表の `base` と違うときは、手順7へ進む。
3. `clear-test-edit --slug <親> --sub <サブ>` を呼ぶ。サブの HEAD が、`get --slug <親> --sub <サブ>` の fix-loop の `passedHead` と違うときは、マージせず、`sub-reset --slug <親> --sub <サブ> --from fix-loop` を呼んで、次のサイクルのレビューと修正に戻す。
4. `git -C <wt> merge --no-edit <取り込む先>` を実行する。取り込む先は、github モードでは `origin/<親ブランチ>`、local モードでは `<親ブランチ>` である。コンフリクトは、サブの worktree で解消してコミットする。
5. サブの worktree で、プロジェクトの test コマンドを実行する。
6. 親ブランチへ入れる。
   - github モード: `git -C <wt> push -u origin <サブのブランチ>` の後、別の Bash の呼び出しで `gh pr merge <PR> --merge` を実行する。続けて、手順1を行い直す。
   - local モード: メインの作業ツリーで `git merge --no-ff --no-edit <サブのブランチ>` を実行する。
7. `sub-update --slug <親> --sub <サブ> --merged` を呼んでから、片付ける。サブの worktree を `git worktree remove --force` で、ローカルのサブのブランチを `git branch -D` で消す。github モードでは、リモートのサブのブランチを `gh api repos/<owner>/<repo>/git/refs/heads/<サブのブランチ> -X DELETE` で消す。どれも、既に無ければそのまま進む。

- 手順5でテストが落ちたら、出力を `<報告>/merge-test-<回>.md` に書き、`--ruling <そのパス>` を進みの表に書いてから、`sub-reset --slug <親> --sub <サブ> --from fix-loop` を呼ぶ。`<回>` は、既にある `merge-test-*.md` の数に1を足した数である。そのサブは、次のサイクルのレビューと修正に戻る。
- この `sub-reset` が、人の裁定を待つフェーズか裁定の無い STOP を理由に拒否したら、`mark-ask workflow` で「承認してレビューと修正に戻す」「中止」を聞き、承認されたら `--human-approved` を付けて呼び直す。ほかの理由で拒否したら、`mark-ask workflow` で、エラーを示して「サブを作り直す」「中止」を聞く。
- 解消できないコンフリクトは、`git -C <wt> merge --abort` で取り消し、`mark-ask workflow` で「サブを親の新しい HEAD から implement でやり直す」「中止」を聞く。やり直すときは「ブランチの作り直し」を行う。
- 記録済みのテストのファイルのコンフリクトの解消は、hook が人に確かめる。

## サブを外す

サブ intent の分け方を変えるときなど、不要になった未マージのサブを、親の `workflow` が pending か in_progress の間と、親が adjust の間に外す。マージ済みのサブは外せない。`reopen --mode standard` は未マージのサブをまとめて外すので、その場面ではこの手順を行わない。

1. 外すサブに依存する外していないサブがあるときは、依存するサブを先に外すか、`depends` を直す。
2. `sub-drop --slug <親> --sub <サブ>` を呼ぶ。人の裁定を待つフェーズか裁定の無い STOP を理由に拒否されたら、`mark-ask workflow` で「承認して外す」「中止」を聞き、承認されたら `--human-approved` を付けて呼び直す。親が adjust の間は `mark-ask` が使えないので、AskUserQuestion だけで聞く。
3. github モードで `<PR>` が開いていれば、`gh pr close <PR>` で閉じる。
4. サブの worktree とローカルのブランチを、「マージ」の手順7と同じに消す。github モードでは、リモートのブランチも消す。
5. サブ intent の `status` を `withdrawn` にする。`workflow` が pending のときは、`start-phase workflow` の後に、「始め方」の手順3のコミットへ含める。in_progress のときと、親が adjust の間は、すぐにコミットする。

外したサブの slug は、`sub-add` で使い直せない。同じ内容のサブを足すときは、別の slug の intent を作る。

## 中止

人が中止を選んだときは、`get --slug <親>` の `waits` に `workflow-` の待ちが無いことを確かめ、`references/stop-cleanup.md` を経て親 run を止める。

| 場面 | `stop` の理由 |
| --- | --- |
| ASK の中止、決めずに返した場面の中止、コンフリクトの中止、そのほかの確認の中止 | `ask-aborted` |
| STOP を妥当として止める | `raguel-stop`。`raguel-gating` の `references/ask-stop.md` の STOP の手順に従い、失敗の記録を書く |
| degraded の「止める」 | `raguel-degraded` |
| `failed` の後の中止 | `attempts-exceeded` |

## 終わり方

1. `dropped` が true でないすべてのサブの `merged` が true になったら、最後のマージコミットで、このフェーズの間にマージが無いときは親ブランチの HEAD で、`raguel-gating` の workflow の行に従って `evaluate_code` を呼ぶ。`baseRef` は workflow の `startHead` である。
2. `PROCEED` なら `pass-gate workflow --slug <親> --evaluation-id <ID> --verdict PROCEED` を呼ぶ。`ASK` と `STOP` は `raguel-gating` に従う。
3. 評価の後は、test-loop を始めるまでコミットを足さない。
