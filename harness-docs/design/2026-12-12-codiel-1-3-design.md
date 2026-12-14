# codiel 1.3 設計書: try の廃止・adjust フェーズ・Auto Ask

- 日付: 2026-12-12
- 対象: plugins/codiel(raguel-mcp を含む)
- バージョン: 1.2.0 → 1.3.0。実装中は 1.3.0-dev とし、Story #363 の最後の子 Issue(#378)で 1.3.0 にする
- Issue: #364(Story #363 の最初の子 Issue)
- 前提: 1.2 の設計書(`harness-docs/design/2026-11-08-codiel-1-2-workflow-modes-design.md`)、2.0 の設計書(`harness-docs/design/2026-11-08-codiel-2-0-loop-engineering-design.md`)の5章・6章、run の構造の設計書(`harness-docs/design/2026-10-05-codiel-run-structure-followups-design.md`。ADR-014 の元)

この設計書は、Story #363 のうち try の廃止・adjust フェーズ・Auto Ask の3つについて、実装の前に決める事項を決める。レビューの刷新(#368〜#371)と `/codiel:run` の引数(#367)は、Story の本文で足りるので扱わない。行番号は、断りが無ければ `plugins/codiel/src/codiel-state.ts` のものである。

## 0. 決まったこと

Story #363 の本文と、2026-12-12 のユーザーの回答で次を決めた。再検討しない。

| 番号 | 対象 | 決定 |
| --- | --- | --- |
| D1 | try | try の仕組みを無くす。1つの run は state を1つだけ持ち、止まった run もその state のまま再開できる |
| D2 | try | carry-over フェーズを無くす。フェーズを戻した後は、戻した時点の HEAD を起点にし、ブランチに残ったコードを評価し直さない。残ったコードには、前のやり直しの残り・adjust で直したコード・Raguel が STOP を出したコード・止まる前や割り込まれる前に進めていたフェーズのコミットを含む |
| D3 | try | 同じ state のまま再開できるのは、`stopped` の run と、finalize の後で PR の結末を待つ `awaiting_outcome` の run である。`awaiting_outcome` の run は adjust に戻す。`completed` と `rejected` は新しい intent で始める。例外は intent だけを残した run(`init --intent-only` の後に `close` した `completed`)で、同じ intent から本来の run を始める |
| D4 | try | 1.2 で作った `.codiel/runs/<slug>/try-<n>/` の run は移さない。1.2 のうちに終えてもらい、1.3 は古い置き場の run を続けない |
| D5 | adjust | triage の後に adjust フェーズを置く。人と AI が run の規則に縛られずに会話し、修正や Issue の起票をする。この adjust は Auto Ask が有効でも必ず人を待つ |
| D6 | adjust | どのフェーズの途中でも、ユーザーの発言で adjust に割り込める。割り込みの合図はスキルの文面で見分け、hook は足さない |
| D7 | adjust | adjust を終えるときは、やり直すフェーズを AI が提案し、人が決める |
| D8 | Auto Ask | `TYPESAFE_API_KEY` が設定されていれば Auto Ask が有効になる。`--auto-ask` は使わない(2.0 の D14 を置き換える)。通常の run と Workflow モードの両方で動く |
| D9 | Auto Ask | Jev が ASK を裁定する(2.0 の5章)。STOP では直し方の案を選択肢に並べ、Jev の推奨を添える(2.0 の6章)。2.0 の Loop は対象外とする |

## 1. 現状

### 1.1 try は state の置き場と名前と再実行の流れに入っている

- state は `.codiel/runs/<slug>/try-<n>/state.json` にある。`reports/`・`waits/`・`steps/`・`subs/` も try の下にある。
- try の番号は `init` が最新の try の番号に 1 を足して決める(`tries`・`latestTry` は `:431-449`)。
- 番号は次の名前に入る。
  - Raguel の run ID(`<slug>-try-<n>`、サブは `<slug>-try-<n>-s<k>[-r<m>]`)
  - サブのブランチ(`codiel/<親>--<サブ>-try-<n>[-r<m>]`)と、並列の単位の worktree のブランチ(`codiel/<slug>-try-<n>-<名前>`)
  - コミットの件名(`(<slug> try-<n>)`)
  - E2E レポートのディレクトリ(`<日時>-<slug>-try<n>`)と、`.gitignore` の必須行(`gitignoreLines`、`:570-583`)
  - stop-guard の文(`src/hooks/stop-guard.ts:17-18`)
- run のブランチ `codiel/<slug>` は全 try で共有する。前の try のコードは、新しい try の carry-over(intent の直後のゲート)が分岐点からの差分全体として評価する。
- 終わった run を同じ intent で動かすと、`init` が新しい try を作る。前の try に人の裁定の無い STOP があれば `--human-approved` を求める(`init` の中の検査、`src/raguel-records.ts:631` の `unresolvedStops`)。
- Workflow モードでは、前の try でマージしたサブを `sub-add --merged` で登録し直す(`:1500-1596`)。

### 1.2 フェーズを戻す手段は sub-reset だけである

- run のフェーズを passed から戻すコマンドは無い。`mark-ask` は passed と pending のフェーズに使えない。やり直す手段は、`stop` して新しい try を作ることだけである。
- サブだけは `sub-reset --from <design|implement|fix-loop>` で state を作り直せる。作り直した時点の HEAD を `rebaseHead` に記録し、連続性の検査(`continuityProblem`、`:925`)は写したフェーズの `passedHead` の代わりに `rebaseHead` と照らす。`pass-gate`(`:2292`)・`complete-phase`(`:2316`)・`skip-phase`(`:2153`)は `rebaseHead` を消す。
- `pass-gate` は、フェーズに人の裁定の無い STOP が Raguel の索引にあると通さない(`:2183-2226`、`src/raguel-records.ts:616` の `openPhaseStops`)。索引は run ID とフェーズで引くので、同じ run ID でフェーズをやり直すと、前の STOP が残って通れなくなる。
- サブは、人が承認した STOP の evaluationId を進みの表の `approvedStops` に持つ。

### 1.3 ユーザーの割り込みは文面の規則だけが扱う

- codiel の hook は PreToolUse と Stop だけである。ユーザーの発言を読む hook は無い。
- `orchestrating-runs` の SKILL.md §2.4 が、run の途中の発言を intent の原文の末尾へ追記させる。intent-sync より後の追記は、run に含めるなら `stop --reason intent-updated` で止め、新しい try を intent から始める。
- `awaiting_human` の run では、guard-write がフェーズの制御を外し、state と Raguel の記録の保護だけを残す。stop-guard も止めない。ただし、サブの worktree の中への書き込みは、親が `awaiting_human` でもサブの state で判定する(`src/hooks/guard-write.ts:352-356`)。

### 1.4 Jev は Raguel の判定を補うだけである

- `TYPESAFE_API_KEY` があれば、Raguel が Jev に内容の判定を問い合わせる。鍵は Raguel MCP のプロセスの環境変数から読む(`raguel-mcp/src/context/judge.ts:497-499`)。
- Jev は STOP も PROCEED も出さない。これは Raguel の不変条件である(`docs/DESIGN.md`、`docs/raguel-contract.md`)。
- ASK の裁定者として Jev を使う実装は無い。`--auto-ask` も無い。
- `CLAUDE.example.md:38-39` は「ASK が出たら、人間の裁定を待つ」「STOP が出たら、run を停止する」と書く。この文面は `/codiel:init` が既存の CLAUDE.md との差分を示して置き換える。`/codiel:run` の §0 は `## Codiel` の見出しの有無しか見ない。

## 2. try の廃止

### 2.1 run の置き場は `.codiel/runs/<slug>/` の1つにする

- state は `.codiel/runs/<slug>/state.json` に置く。`reports/`・`waits/`・`steps/`・`subs/<サブ slug>/` も run の直下に置く。
- フェーズを戻すたびに、戻す前の state と、戻すフェーズの単位の記録を `rewinds/<m>/` に移す(2.4)。`m` は run ごとの 1 からの連番である。
- state の `try` を消す。
- `reports/` のファイルの番号(`review-<m>.md`・`test-run-<n>.md` など)は、フェーズを戻しても続きから数え、前のファイルを上書きしない。
- `failure-records.md` と `fix-decisions.md` は run に1つとし、書き足していく。今の「同じ slug の全 try を集める」手順は、run の `reports/` を読むだけになる。intent-sync がほかの run の incident を集める手順(`references/failure-records.md`)は、新しい置き場 `.codiel/runs/*/reports/` と古い置き場 `.codiel/runs/*/try-*/reports/` の両方を読む。1.2 の run の写していない incident を落とさないためである。

### 2.2 1.2 の古い置き場の run は 1.3 で続けない

- 1.3 の `codiel-state` は、`.codiel/runs/<slug>/try-<n>/` の state を run として読まない。`findActiveRun` は古い置き場の run を返さないので、hook は古い run を守らない。
- 古い置き場の検出は `codiel-state` が担う。`get --active` は、`try-*/` を持つ slug と、その最新の try の status だけを `legacyRuns` として返す。
- `init` と `reopen` は、`try-*/` を持つ slug を「1.2 で始めた run」と明示して失敗させる。1.2 の intent をそのまま使い直すときは、intent のファイル名と frontmatter の `run` を新しい slug に付け直す。スキルは intent のファイル名から slug を引くためである(`capturing-intent/SKILL.md:24,91`)。
- 古い置き場の最新の try の state には、読み取り(`get --slug`・`get --sub`・`subs --slug`)と、`stop` と `record-outcome`(`awaiting_outcome` の run の結末と、`completed`・`rejected` の run への incident)だけを受け付ける。`get --active` は、古い置き場の `awaiting_outcome` の run も `runs` に今と同じ形で返す。今の結末の同期の手順(`raguel-gating/references/outcome-sync.md`)が、この読み取りで state と進みの表を読むためである。プラグインを更新すると 1.2 の `codiel-state` は呼べないので、古い run を片付ける手段を 1.3 に残す。run を続けることにはならないので、D4 と食い違わない。
- `orchestrating-runs/SKILL.md` の §0 は、`legacyRuns` に `active`・`awaiting_human` の run があれば、run を作らずに止まり、1.3 の `stop` で止めてから新しい slug で始めるよう案内する。
- `awaiting_outcome` の古い run は止めずに、結末は今の結末の同期の手順で記録されることだけを知らせる。PR が開いている間も 1.3 の run を始められる。`stopped`・`completed`・`rejected` の run は残してよい。
- 子 Issue #365 の「既存の `try-<n>/` を持つプロジェクトでも run を続けられる」と、#372 の「adjust を持たない 1.2 の state を読んでも run を続けられる」は、このセクションに合わせて本文を改める。

### 2.3 名前から try の番号を外す

| 名前 | 1.2 | 1.3 |
| --- | --- | --- |
| Raguel の run ID | `<slug>-try-<n>` | `<slug>` |
| サブの Raguel の run ID | `<slug>-try-<n>-s<k>`、作り直しの後は `-r<m>` を足す | `<slug>.s<k>`、作り直しの後は `.r<m>` を足す |
| サブのブランチ | `codiel/<親>--<サブ>-try-<n>[-r<m>]` | `codiel/<親>--<サブ>[.r<m>]` |
| サブのコミットの件名 | `(<親> try-<n> <サブ>)` | `(<親> <サブ>)` |
| サブの E2E レポートのディレクトリ | `<日時>-<サブ>-try<n>` | `<日時>-<サブ>` |
| 並列の単位の worktree のブランチ | `codiel/<slug>-try-<n>-<名前>` | `codiel/<slug>.w-<名前>` |
| コミットの件名 | `codiel(<phase>): <要約> (<slug> try-<n>)` | `codiel(<phase>): <要約> (<slug>)` |
| E2E レポートのディレクトリ | `<日時>-<slug>-try<n>` | `<日時>-<slug>` |
| stop-guard の文 | `Codiel run <slug> try-<n> が未完了です` | `Codiel run <slug> が未完了です` |

- 区切りに `.` を使うのは、slug の形(`[a-z0-9]+(-[a-z0-9]+)*`、`:289`)が `.` と `--` を含まないためである。`-s<k>` や `-w-` で区切ると、`foo-s1` のような別の slug の run ID やブランチと重なる。worktree のブランチを `.w.` にしないのは、名前が `lock` のとき `.lock` で終わる不正なブランチ名になるためである。
- `init` は、`-try-<数字>` を含む slug を拒む。1.2 の run ID(`<slug>-try-<n>`)とサブの run ID(`<slug>-try-<n>-s<k>[-r<m>]`)と、Raguel の記録の置き場が重なるためである。
- Raguel の run ID の形(`/^[A-Za-z0-9._-]{1,64}$/`)は `.` を受ける。slug は 40 文字までなので、サブの run ID も 64 文字に収まる。
- `.gitignore` の必須行は `<testsDir>/e2e/**/reports/[0-9]*-*` とその `/**`・否定の行(`!results.json` など)にする。必須行が変わるので、既存のプロジェクトでは §0 の D の確認で欠けた扱いになり、`/codiel:init` の案内で一度止まる。README の更新の項目(#378)にこれを書く。
- intent 文書の持ち越しの注記(`[持ち越し <日付> / try-1 / …]`)とコミットの `run: <slug> try-<n>` から try を外す。`references/intent-format.md` を変えるので、`docs/format-change-checklist.md` の項目を追随させる。

### 2.4 フェーズを戻す処理 rewind を足す

adjust の終わり(`adjust-end`)と、止まった run の再開(`reopen`)は、同じ処理(以下 rewind)でフェーズを戻す。rewind は CLI のコマンドとして出さず、この2つのコマンドの中でだけ行う。active の run で直接呼ぶと、ASK を待つフェーズの記録を人の裁定なしに消せるためである。

戻せる先:

- `--to` は、最初の passed でないフェーズ(`SKIPPED` は passed に数える)と同じか、それより前のフェーズに限る。外れたら失敗させる。finalize は渡せない。finalize へ進むのは、ステージとしての adjust の `continue` だけである。`adjust-end` は `--to adjust` も拒む。まだ通っていないフェーズを飛ばすと、`start-phase` が前のフェーズの未完了で失敗する(`:2064-2068`)。
- 今のブランチが `state.branch` と同じでなければ失敗する。次の2つは除く。
  - `state.branch` が null の run(intent だけの run)。この検査の後で `branch` を書き換える(2.5)。
  - intent が passed でない run を `--to intent` で戻すとき(`commit-failed` で止まった run など)。ブランチを作る前やコミットの前に止まっているので、ブランチの作成と intent のコミットは `capturing-intent` がやり直す。このときは、コミットしていない変更の検査も run の intent 文書を除いて行う。
- 戻すフェーズの裁定の無い ASK を、Raguel の索引から最新の評価かを問わずすべて数える。1件でもあれば `--human-approved` を求め、承認した ASK を `approvedStops` に足して後の戻しで数えない(J17)。state の `askKind` だけを見ると、評価が ASK を返してから `mark-ask` を呼ぶまでの間の ASK を見落とし、adjust を経て人の答えなしに越えられるためである。
- `--to` が adjust 以外のとき、戻さないフェーズのうち evaluationId を持つもの(`SKIPPED` を除く)の evaluationId が Raguel の索引に無ければ失敗させ、`--to intent` を案内する。Raguel は最後の評価から90日を過ぎた run と、新しい順で200件を超えた run の記録を消す(`raguel-mcp/src/casefile/store.ts:493-541`、`config/defaults.ts:15`)。消えた評価と照らす連続性の検査(`evaluatedFiles`、`:959-966`)が失敗するためである。adjust へ戻すときは、この後に連続性の検査が無いので確かめない。
- 戻さないゲート付きのフェーズの `passedHead` が今の HEAD の祖先でなければ失敗する。adjust の間は書き込みの制御が外れるので、reset・amend・rebase でゲートを通したコミットを消せるためである。

戻す範囲:

- `--to` のフェーズを含むステージ全体と、それより後のステージを pending に戻す。`--to dev-plan` なら test-spec も戻す。同じステージのもう一方の古い `passedHead` が連続性の検査に残るのを避けるためである。
- モードに合わないために `SKIPPED` で作ったフェーズは戻さない。`--to` にモードに合わないフェーズを渡したら失敗する。
- 戻すフェーズの state から、`evaluationId`・`verdict`・`startHead`・`passedHead`・`humanApproved`・`jevApproved`・`note`・`attempts`・`askKind` を消す。
- 戻すフェーズが持つ表(implement の steps、test-code の units、test-loop の記録、`testEdit`、`domain`)を空にする。`step-add` が `pending` 以外の要素の登録し直しを拒むため(`:2614-2619`)である。
- `pr.url` は残す。PR は今の pr フェーズの手順で、OPEN なら本文を更新して使い続ける。
- 戻す前の state と、`waits/` の中身と、`steps/` のうち戻すフェーズの単位のディレクトリ(`step-*`・`merge-*`・`test-code-*`・`test-loop-*`、intent-sync を戻すときの `intent-sync`)を `rewinds/<m>/` に移す。戻さない intent-sync の `steps/intent-sync/report.md` は、finalize と失敗の記録の写しが読むので残す。`wait-add` が同じ id のファイルを拒むため(`:2439-2442`)である。

連続性:

- `rebaseHead` に今の HEAD を記録する。連続性の検査は sub-reset と同じく `rebaseHead` と照らす(D2)。ブランチに残ったコミットはゲートを通らない。
- `rebaseHead` を消すのは、ゲート付きのフェーズの `pass-gate` だけにする。`complete-phase` と `skip-phase` は消さない。`--to pr` に戻した後の `start-phase fix-loop` が、intent-sync の古い `passedHead` と照らして失敗するのを避けるためである。sub-reset のサブにも同じ規則を当てる。
- `workflowStartProblem`(定義は `:889-916`、呼び出しは `:941-945`)にも `rebaseHead` を渡す。carry-over が無くなると、workflow の開始は intent の `passedHead` と照らすので、Workflow モードで `--to discuss` か `--to workflow` に戻すとマージ済みのサブのコミットで失敗する。

前の STOP の扱い:

- rewind は、人の裁定の無い STOP を数える。数えるのは、今の `init` と同じく、この run ID と各サブ(外したサブを含む)の run ID の索引の STOP、サブの state に残る STOP(`openStopIds`)、`sub-reset` の archive に残る STOP である(`:1430-1443`)。1件でもあれば、`--human-approved` が無ければ失敗する。
- `--human-approved` のときは、数えた STOP を、3つの出どころのどれから数えたものでも `approvedStops` に足す。親の STOP は state の、サブの STOP は進みの表のサブの `approvedStops` に足す。evaluationId を持たない STOP(`mark-ask --kind confirm --verdict STOP` で作り、`openStopIds` がフェーズ名を返すもの、`:1221-1228`)は足さず、戻すたびに人に聞く。フェーズ名で承認すると、同じフェーズの後の STOP まで外すためである。今の `sub-reset --human-approved` は索引の STOP だけを足すので、同じ形に揃える。
- `openPhaseStops`・`unresolvedStops`・サブの state と archive の数え方は、どれも `approvedStops` にあるものを数えない。`sub-drop` が書く `archive/dropped.json` も archive として数える。同じ run ID でフェーズをやり直しても、前の STOP で `pass-gate` が止まらず、人の承認を何度も求めないようにするためである。
- 索引の行の位置で範囲を決める形にはしない。索引はプロジェクトで1つで、Raguel の保持期間の掃除(`raguel-mcp/src/casefile/store.ts:493-541`)が行を消して書き直すためである。

その他:

- 戻す前に、オーケストレーターが `stop-cleanup.md` の手順2・3に当たる片付けを行う。`codiel-state` は gh を呼ばず、片付いていること(作業ツリーと単位の worktree)だけを確かめる。未コミットの E2E レポートをコミットし、戻すフェーズの単位の worktree とブランチを消す。steps の番号を 1 から振り直すので、残ったブランチと名前が重なるのを避けるためである。未マージのサブの worktree とブランチは残す。
- 作業ツリーに、コミットしていない変更(git が追跡するファイルの変更と、無視されていない未追跡のファイル)があれば失敗する。`.codiel/worktrees/` の下は数えない。未マージのサブの worktree がそこに残るためである。サブの worktree を作るときにも `.codiel/worktrees/` を `.git/info/exclude` に足す手順を、#366 で `phase-workflow.md` に書く(今は `delegation-env.md:10` の並列の単位にだけある)。
- `waits` が残っていれば失敗する。
- run の `status` を `active` にし、`phase` を `--to` のフェーズにする。オーケストレーターは続けて `start-phase` を呼ぶ。stop-guard は、`phase` が pending のフェーズを指すときは `start-phase` を案内する。finalize は今と同じく `mark-ask finalize` を、adjust は `adjust-start` を案内する(`src/hooks/stop-guard.ts:61`)。今は passed でないフェーズに `mark-ask` を勧めるが、`mark-ask` は pending を拒む(`src/hooks/stop-guard.ts:66-72`、`:2339-2342`)。
- Workflow モードの親で `--to` が `workflow` 以前のとき、進みの表(`subs`)は変えない。マージ済みのサブはそのまま残り、作り直せない。未マージのサブは、今の作り直しの手順(`sub-reset`)か、新設の `sub-drop` で扱う。
- 止めるときの片付け(`stop-cleanup.md` の手順3)は今のまま、未マージのサブの worktree とブランチを消し、サブの PR を閉じる。`reopen` の後は、未マージのサブをすべて、親ブランチの HEAD から作り直したブランチと worktree を `sub-update --worktree --branch --base` で付け直し、`sub-reset --from design` で作り直す。この手順は #366 で `phase-workflow.md` と `resume.md` に書く。

```
codiel-state sub-drop --slug <親 slug> --sub <サブ slug>
```

- `sub-drop` は、未マージのサブに進みの表で `dropped: true` の印を付け、サブの state を `subs/<サブ slug>/archive/dropped.json` に移す。表から消さないので、外したサブの run ID の STOP も数え続けられる。worktree とブランチの片付けはオーケストレーターが行う。
- `sub-drop` は `sub-reset` と同じ検査(`:1871-1905`)を課す。`sub-reset` と `sub-drop` は、`approvedStops` にある STOP で `awaiting_human` になったフェーズを、人の裁定を待つフェーズに数えない。`reopen --human-approved` で承認した STOP の承認を、作り直しのたびに求め直さないためである。人の裁定を待つフェーズや未裁定の STOP があれば `--human-approved` を求め、承認した STOP をサブの `approvedStops` に足す。
- 外したサブを読む側は、次のように扱う。
  - hook の `subForPath`(`src/hooks/lib.ts:70-71`)は外したサブを選ばない。
  - `subs` は外したサブの段階を `dropped` と返す。外したサブに依存するサブが残るときは、`sub-drop` を失敗させ、依存するサブを先に外すか依存を直すよう求める。
  - `start-phase workflow` は、外していないサブが1件も無ければ失敗する。`pass-gate workflow` も、マージした外していないサブが1件も無ければ失敗する(J16)。
  - `sub-reset`・`sub-update` は外したサブを拒む。
  - 止めるときの片付けと結末の同期は、外したサブを対象にしない。
  - pr の本文(`phase-pr.md:10`)は、外したサブの slug・サブ PR・`Closes #<N>` を載せない。
  - finalize の手順3(intent の `status`)・手順4(`fix-decisions.md` の集約)・手順8(ブランチの削除)は、外したサブを対象にしない。外したサブの intent 文書は親ブランチに残し、`status` を `done` にしない。取り下げを表す値は #366 で `references/intent-format.md` に決める。
- `archive/*.json`(`dropped.json` を含む)は STOP を数える出どころなので、`.codiel/runs/**/archive/*.json` を guard-write の書き込みの保護に足す(今は `state.json` だけ、`src/hooks/guard-write.ts:305`)。adjust の間に書き換えて STOP を外させないためである。
- `archive/*.json` は guard-bash でも、シェル経由の書き込みと削除を state.json と同じく拒む(J18)。
- 外した slug で `sub-add` し直すことは拒む。外したサブの intent のパスは、別の slug で登録し直してよい(`sub-add` の intent の重複の検査で外したサブを数えない)。`sub-add` のサブの番号 `k` は、今の `subs.length + 1`(`:1571`)をやめ、使った `k` の最大に 1 を足す。
- `sub-drop` を受け付けるのは、親が adjust の間か、親の workflow が pending か in_progress のときだけとする。マージ済みのサブは外せない。
- `pass-gate workflow` は、印の無い全サブのマージを求める(`:2166-2171`)ので、サブ intent の分け方を変えたときは、不要になったサブを `sub-drop` で外してから workflow を進め直す。
- 戻した後の最初の test-code では、ブランチに残った実装で通るケースがありうる。今の carry-over の後と同じく、「残った実装で通る」としてケース ID を報告させる(run の構造の設計書の 1.4)。判定には state の `implementedBeforeRewind` を使う。rewind は、戻す時点で製品のコードを入れるフェーズ(workflow・implement・test-loop・fix-loop)のどれかが `startHead` を持つか、adjust で run の文書・intent 文書・`<testsDir>` の外のファイルが変わっていれば、これを true にする。一度 true にしたら、後の rewind でも false に戻さない。

### 2.5 止まった run は `reopen` で再開する

```
codiel-state reopen --slug <slug> [--to <フェーズ>] [--scale <standard|light>] [--mode <standard|workflow>] [--human-approved]
```

| 再開する run の `status` | 動き |
| --- | --- |
| `stopped` | `--to` を省けば、最初の passed でないフェーズに戻す。そのフェーズが adjust か finalize なら adjust に戻す。`adjustBaseHead` を持つ run(adjust の途中で止めた run)では `--to` を必須にし、再開の手順が `adjustBaseHead..HEAD` に 3.4 の表を当てて戻り先を人に提案する。2.4 の rewind で戻す |
| `awaiting_outcome` | `--to adjust` だけを受け付ける。github モードでは PR が OPEN でなければ再開しない。adjust と finalize を pending に戻す(3章) |
| `completed`(`branch` が null の intent だけの run) | `codiel/<slug>` が既にあれば失敗する(今の `init` の `:1464-1467`)。無ければ `branch` を `codiel/<slug>` にし、`--to intent` として intent から戻す。`capturing-intent` が承認済みの本文を書き直して intent を通し直す |
| `completed`(上記以外)・`rejected` | 失敗させ、新しい slug の intent で始めるよう案内する |

- `--scale` と `--mode` は `--to intent` のときだけ受け付け、state の値を書き換える。今の新しい try で規模を選び直す場面と、標準の run から Workflow モードへ切り替える場面(`capturing-intent/references/workflow-intents.md:19,21`)を、この引数で扱う。`mode` を変えたら、モードに合わないフェーズの `SKIPPED` を作り直す。`--mode workflow` は、規模が standard でなければ失敗する。今の `init` も workflow と light の組み合わせを拒む(`:1369-1370`)。
- `awaiting_outcome` の PR が OPEN かは、オーケストレーターが `reopen` の前に確かめる。
- `--mode` を `workflow` から `standard` に変えるときは、未マージのサブをすべて `sub-drop` と同じ処理で外す。マージ済みのサブは記録として進みの表に残す。
- ベースブランチは state の値をそのまま使う。
- 別の slug に `active` か `awaiting_human` の run があれば失敗する。今の `init` の検査(`:1386-1396`)を写す。
- 別の slug に adjust の途中で止めた run(`adjustBaseHead` を持つ stopped の run)があっても失敗する。`init` も同じに失敗する。止めた adjust の run 自身の `reopen` は解除の手段なので、この検査に掛けない(#438、J19)。
- adjust へ戻すときは、`reopen` が続けて `adjust-start` と同じ処理まで行う。`phase: adjust` が pending のまま残らないようにするためである。
- `stop` は `adjust` を消すが、`adjust.startHead` は state の `adjustBaseHead` に残す。`reopen` が adjust に戻すときは、`adjustBaseHead` を新しい `adjust.startHead` に引き継ぐ。止めて再開するだけで、adjust で入れたコミットが `continue` の検査を経ずに finalize で push されないようにするためである。`awaiting_outcome` から戻すときは、`reopen` の時点の HEAD を `adjustBaseHead` にする。
- `adjustBaseHead` は、`adjust-end`(`continue` と rewind)と、adjust 以外へ戻す `reopen` で消す。
- STOP の検査は 2.4 の「前の STOP の扱い」のとおりとする。加えて、`stopReason` が `raguel-stop` のとき、人の承認の無い STOP の verdict を持つフェーズがあるときも `--human-approved` を求める(今の `init` の `:1399-1413`)。
- `awaiting_outcome` から戻すときは、`reopen` を呼ぶ前に、finalize で `done` にした intent の `status`(Workflow モードでは親とサブの intent)を `in-progress` に戻してコミットする。`reopen` はその後の HEAD を adjust の起点にするので、この書き戻しは `continue` の検査に入らない。手順は #372 で書く。
- `init` は、同じ slug の run が既にあれば失敗させ、`reopen` か別の slug を案内する。新しい try を作る分岐を消す。
- `stop --reason intent-updated` は使わなくなる。run の途中の要望の追加は adjust で扱う(3.4)。
- `capturing-intent` の `references/carry-over-intent.md` と `references/workflow-intents.md` の「新しい try」は、`reopen` の手順に書き換える。PR 待ちの run に当たると伝えて終える今の文面(`capturing-intent/SKILL.md:24`、`workflow-intents.md:20`)も、`reopen --to adjust` の案内に改める。

### 2.6 carry-over フェーズを消す

- `STAGES`・`GATED`(`src/codiel-state.ts:224-254`)と `CODE_PHASES`(`src/raguel-records.ts`・`src/hooks/guard-write.ts`)から carry-over を消す。
- `pass-gate` の carry-over の例外(STOP の後の再提出。`:2181-2197`・`:2259-2281`)と、`resubmitNote` を消す。
- `unresolvedStops` の carry-over の除外(`carryOverPassedId`)を消し、2.4 の `approvedStops` に置き換える。
- carry-over に依存する次の箇所も直す。
  - `readState` の、carry-over の無い state に carry-over を補う処理(`:391-408`)。残すと、1.3 の state を読むたびに carry-over が足される。
  - `close` の carry-over の例外(`:2522-2528`)。
  - `MODE_SKIPPED.sub` の carry-over(`:264-272`)。
  - `start-phase` の carry-over の分岐(`:2079-2091`)と、`init` の try-1 の `SKIPPED`(`:1485-1491`)。
- Raguel 側は次を同じコミットで追随させる。
  - `raguel-mcp/src/codiel/phases.ts` の表から carry-over を消し、後ろの `stage` を 1 つずつ小さくする。
  - `raguel-mcp/src/context/judge.ts` の `PHASE_SCOPE` から carry-over の文を消す。
  - 2 者比較のテストと `docs/raguel-contract.md`・`raguel-mcp/docs/DESIGN.md` を直す。
- state の `raguelContract` は上げない。Raguel の `stage` はメモリの中の前フェーズの計算にだけ使い、ケースファイルには残らない(`raguel-mcp/src/codiel/phases.ts:60-63`)。1.3 は 1.2 の state でフェーズを進めない(D4)。
- `skills/orchestrating-runs/references/phase-carry-over.md` を消す。

### 2.7 `sub-add --merged` と `subs --try` を消す

- 進みの表は run の state に残り続けるので、前の try のマージ済みのサブを登録し直す必要が無くなる。
- `sub-add --merged`・前の try を読む `subs --try` を消す。`subs --try` を使う手順(`phase-workflow.md:47`、`phase-pr.md:10`、`capturing-intent/references/workflow-intents.md:13`)も直す。
- `sub-update --merged`(サブの state を読めて fix-loop が passed のサブをマージ済みにする経路)は残す。

## 3. adjust フェーズ

### 3.1 adjust は triage と finalize の間のステージに置く

```
intent → discuss → workflow → design → (test-spec ∥ dev-plan) → test-code → implement → test-loop → intent-sync → pr → review → fix-loop → triage → adjust → finalize
```

- adjust はゲートの無いフェーズで、`SKIPPABLE` には入れない。サブの state では `SKIPPED` で作る(`MODE_SKIPPED.sub`)。
- `start-phase adjust`・`complete-phase adjust`・`skip-phase adjust` は失敗させる。adjust に出入りするのは `adjust-start` と `adjust-end` だけとする。これがないと、HEAD を動かした adjust を `complete-phase` で通し、評価していないコミットを finalize で push できてしまう。
- ゲート付きのフェーズより後に置くので、Raguel のフェーズ表の `stage` は変わらない。
- `finalize` の「finalize 以外がすべて passed」の検査は、adjust も含めてそのまま使う。
- stop-guard の「次のフェーズ」の案内に adjust を足す。

### 3.2 adjust の間は人の判断待ちの state で持つ

adjust の間、run の `status` は `awaiting_human` にする。今の `awaiting_human` は、guard-write のフェーズの制御を外し、state と Raguel の記録の保護だけを残す(1.3)。これが「run の規則に縛られずに会話し、直す」場にそのまま当たる。

```
codiel-state adjust-start --slug <slug>
codiel-state adjust-end --slug <slug> --to <フェーズ|continue> [--human-approved]
```

state に run 全体の項目 `adjust` を足す。adjust の間であることは、`adjust` があるかで判定する。フェーズの `askKind` には書かない。フェーズの間で割り込むと、書き込む先のフェーズが無いためである。

| 項目 | 値 |
| --- | --- |
| `from` | 割り込まれたフェーズ。フェーズの間なら直前のフェーズ。ステージとしての adjust では `adjust` で、このとき `state.phase` も `adjust` にする |
| `fromRunStatus` | 割り込む前の run の status(`active` か `awaiting_human`) |
| `fromPhaseStatus` | 割り込む前の `from` のフェーズの status |
| `startHead` | `adjust-start` の時点の HEAD |
| `startTree` | `adjust-start` の時点の作業ツリーの状態。`git status --porcelain`・`git diff HEAD`・未追跡のファイル(`git ls-files -o --exclude-standard`)の中身のハッシュで、`.codiel/worktrees/` の下は除く |
| `at` | 始めた時刻 |

`adjust-start`:

- triage が passed で adjust が pending なら、ステージとしての adjust に入り、adjust を `in_progress` にする。
- それ以外は割り込みとして扱う。`mark-ask` と違い、フェーズが passed・pending の間でも呼べる。
- run が `awaiting_human`(人の答えを待っている間)でも呼べる。
- `waits` が残っていれば失敗する。
- `adjust` が既にあれば失敗する。
- run の `status` を `awaiting_human` にし、`adjust` を記録する。フェーズの status は変えない。

`adjust-end`:

| `--to` | 条件 | 動き |
| --- | --- | --- |
| `continue` | 次の3つをすべて満たす。`adjust.startHead` が HEAD の祖先で、`startHead..HEAD` で変わったファイルが run の intent 文書だけである。作業ツリーが `startTree` から、run の intent 文書のほかは変わっていない。今のブランチが `state.branch` である | 割り込みなら、run の status を `fromRunStatus` に戻す。`fromRunStatus` が `awaiting_human` なら、待っていた問いを聞き直す。ステージとしての adjust なら、adjust を passed にし、run を `active`、`phase` を `finalize` にして finalize へ進む |
| `continue` | 上記以外 | 失敗させ、戻り先のフェーズを `--to` に渡すよう求める |
| フェーズ名 | 作業ツリーに、コミットしていない変更が無い。未裁定の STOP が無い | 2.4 の rewind で戻す。未裁定の STOP があれば失敗させ、`stop` と `reopen` を案内する。このため `--human-approved` が効くのは、Raguel の ASK を待つフェーズを戻すときだけである |

- intent 文書の変更として許すのは、原文への追記と持ち越しの注記だけである。
- 割り込まれた問いが Raguel の ASK のときは、追記を書かずに控え、裁定の後に書く。code 系のフェーズは評価した HEAD と今の HEAD の一致を、intent のフェーズは評価した文書のハッシュの一致を `pass-gate` が求める(`src/raguel-records.ts:561-580`)ので、追記で HEAD か intent 文書が変わると、聞き直しても通せない。
- フェーズの間の割り込み(`from` が passed)で intent の原文へ追記したときは、コミットせずに残して `continue` で戻り、次のフェーズの `start-phase` の後にコミットする。ゲートの後で次の `start-phase` の前にコミットすると、連続性の検査が失敗する(`:947-975`)。
- 割り込みの前からある書きかけの変更は `startTree` に入るので、会話だけで終えれば `continue` で戻れる。書きかけの変更を adjust で直したときは、コミットするか退避するかを人に聞いてから、フェーズ名で戻す。
- 終えたら `adjust` を消し、`rewinds/` に移す state の控えにだけ残す。

adjust の間に使えるコマンドは、`get`・`subs`・`sub-reset`・`sub-drop`・`sub-update`・`stop`・`adjust-end` と、今も状態を問わず通すコマンド(`clear-domain`・`wait-clear`・`set-integration`・`record-outcome` の incident)に限る。ほかのコマンド(`start-phase`・`pass-gate`・`complete-phase`・`skip-phase`・`mark-ask`・`resume`・`step-*`・`wait-add`)は失敗させ、`adjust-end` を案内する。

adjust の間に許す外部への操作は、今の `awaiting_human` の扱いに次を足したものとする。

- Issue の作成(`gh issue create` と GitHub MCP の作成)。今は triage だけが Issue の作成を許す(`src/hooks/lib.ts:88-100` の `ghPostPhaseProblem`)。`ghPostPhaseProblem` が受ける state の型(`Pick`)に `adjust` を足し、`adjust` があるときも許す。呼び出し元の `guard-bash.ts` と `guard-github-mcp.ts:45` も合わせて直す。起票の本文には今と同じくマーカーを求める。Issue と PR へのコメントは、今もフェーズを問わず許している。
- push と PR の作成は、`adjust` がある間、割り込みでもステージとしての adjust でも拒む。adjust で入れたコミットを、`adjust-end` の検査の前に PR へ出させないためである。
- Workflow モードの親が adjust の間も、マージしていないサブの worktree への書き込みは、今と同じくサブの state で判定する(`src/hooks/guard-write.ts:352-356`)。adjust でサブの worktree に入れたコミットは、`sub-reset` で持ち越せないためである。サブを直すときは、adjust で `sub-reset` して戻し、次の Workflow で直させる。

### 3.3 割り込みは、待っている問いへの答えでない発言で始める

- `orchestrating-runs` の SKILL.md に、run の途中で受けた発言のうち、待っている問い(AskUserQuestion)への答えでなく、run の成果物か進め方を変える要望を adjust の合図として扱う規則を書く。進み具合の質問や「続けて」には、`adjust-start` を呼ばずに答える。答えか割り込みか迷うときは、どちらとして扱うかを人に聞く。
- 今の §2.4(発言を intent の原文の末尾へ追記する規則)は残す。追記の後の「run に含めるか」の確認と `stop --reason intent-updated` は、adjust の戻り先の提案(3.4)に置き換える。含めないときは、今と同じく持ち越しの注記を書き、`continue` で戻る。
- Workflow か委譲の完了を待っている間(`waits` が残る間)に合図を受けたら、完了を待ってから adjust に入るか、`TaskStop` で止めて待ちを片付けてから adjust に入るかを人に聞く。そのうえで `adjust-start` を呼ぶ。待ちの片付けは今の `stop-cleanup.md` の手順 1 と同じである。D6 の「どのフェーズの途中でも」は、この確認を挟んで満たす。
- adjust の途中でセッションが切れたときに adjust を続ける分岐を、`resume.md` と、要約の後に state を読み直す手順(`orchestrating-runs/SKILL.md` の時点4)に足す。今の `resume.md` の手順1は、`awaiting_human` で人の判断待ちのフェーズが無い run に `resume` を呼ぶが、adjust の間の state はこの形に当たり、`resume` は失敗する(3.2)。#373 で書く。
- Workflow モードのサブ(Workflow の中のエージェント)は人と話さないので、adjust に入らない。サブをやり直すときは、親の adjust の中でオーケストレーターが `sub-reset` を使う。

### 3.4 戻るフェーズは、adjust で変えたものの最も早い作り手にする

オーケストレーターは、adjust で変えたファイルと決めたことから、成果物が古くなった最も早いフェーズを戻り先として提案する。表は提案の目安であり、表に無いものを変えたときは、同じ考え方で選んで理由を添える。

| adjust で変えたもの | 提案する戻り先 |
| --- | --- |
| intent の原文に、run に含める要望を足した | intent |
| `agenda.md`・`discussion.md` の論点 | discuss |
| サブ intent の分け方(Workflow モード) | workflow |
| `design.md` | design |
| `spec.md`・`cases.md` | test-spec |
| `dev-plan.md` | dev-plan |
| テストのコード | test-code |
| 製品のコード | test-loop |
| Workflow モードの親で、マージ済みのサブの成果物(設計書・テスト仕様・テスト・製品のコード) | test-loop。親では design〜implement をモードに合わないフェーズとして通しているので、そこへは戻れない |
| Workflow モードの親で、サブを作り直したい | workflow。直したい内容は新しいサブ intent にし、`sub-add` で足す。マージ済みのサブは作り直せない |
| 持続層の文書(`docs/intents/domains/`・`docs/intents/design/`) | intent-sync |
| run の外の文書だけ(README など) | pr |
| intent の原文への、run に含めない追記と持ち越しの注記だけ | `continue` |
| ファイルを変えていない(Issue の起票と会話だけ) | `continue` |

- 割り込みでは、表の戻り先と割り込まれたフェーズの早い方を提案する。まだ通っていないフェーズより後へは戻れない(2.4)。
- 人には AskUserQuestion で聞き、提案を先頭に置いて「(推奨)」を付ける。
- Auto Ask が有効でも、この問いは人に聞く(D5)。

## 4. Auto Ask と STOP の選択肢

### 4.1 Auto Ask は鍵が Raguel に届くかで決まる

- Auto Ask の有無は state に持たない。確認のたびに、オーケストレーターが Raguel の裁定のツール(4.3)を呼ぶ。ツールが Jev を使えないと返したら人に聞く。
- 鍵の正本は Raguel MCP のプロセスの環境変数である。Raguel MCP は起動したときの環境変数を使うので、鍵を設定したり外したりした後は Claude Code を起動し直す。`codiel:init` のシェルでの確認(`test -n "$TYPESAFE_API_KEY"`)は報告に使うだけにする。
- Auto Ask を切る設定は持たない。切るときは鍵を外す。

### 4.2 Jev に任せる確認と人に回す確認

2.0 の 5.1 の表から、Loop だけの行(Loop の discuss の論点・Loop の運用方針・止まる場面の対応表)と、廃止した ADR の候補の行を除き、通常の run の discuss と adjust の行を足したものを使う。

| 場面 | 裁定 |
| --- | --- |
| Raguel の ASK | Jev。Jev に選ばせるのは「修正して再提出」と「このまま承認」の2つで、どちらとも決められないときは人に回す。「中止」と「誤検知として続ける」は人だけが選ぶ。中止は run を止め、誤検知の裁定は以後プロジェクト全体で同じ所見を info に下げる(`ask-stop.md:29`)ためである。ただし `common/resubmission-loop`(行き詰まり)・`code/test-deletion`(テストは仕様)・`code/unsafe-exec` と `common/injection-marker`(セキュリティ)の ASK は人 |
| pr の前の、run の外のファイルの扱い | Jev |
| 持続層の領域名の決定(intent-sync で `domains` が空のとき) | Jev |
| triage の起票の判断 | Jev |
| intent の承認ゲート | 人 |
| discuss の論点 | 人 |
| 新しい画面名の決定 | 人 |
| 受け入れ基準の変更の確認(intent-sync)と、原文と派生文の食い違い(finalize) | 人 |
| broken のテストの修正の承認 | 人 |
| 評価の前と起票の前の、コミットしていない変更の確認 | 人 |
| degraded の ASK・evaluate の失敗・委譲の出し直しの失敗 | 人 |
| 作業者が決めずに返した判断(`undecided`)と、引き受けない作業(`declined`) | 人 |
| ドメインマップと空きブランチの確認、再開の時の確認 | 人 |
| adjust(割り込みとステージの両方)と、その戻り先 | 人 |
| STOP | 人。Jev の推奨を添える(4.5) |

- Jev の呼び出しが失敗したとき、または答えの自信度がしきい値を下回ったときは、その確認を人に回す(2.0 の D15)。
- Jev の裁定は、Raguel の裁定の記録(`record_outcome` の ruling)として残し、評価の verdict を変えない。Raguel の不変条件(Jev は STOP も PROCEED も出さない)は保たれる。
- 修正のループには上限が無い(1.1 の D11)。Jev に「修正して再提出」を選ばせ続けたときに止める手がかりは、`common/resubmission-loop` の ASK を人に回すことである。

### 4.3 問いはコードが組み立てる

Raguel MCP に、確認を Jev に裁定させるツールを足す(#374)。ツールの名前と入出力の細目は #374 で決め、次を満たす。

| 項目 | 内容 |
| --- | --- |
| 入力 | run ID と確認の種類。Raguel の ASK なら evaluationId、評価を伴わない確認なら、種類ごとの型が求める事実の出典付きの引用 |
| 出力 | Jev が選んだ選択肢と自信度、または人に回した理由(鍵が無い・Jev の呼び出しの失敗・自信度の不足・人に回す ruleId・評価の `judgeStatus` が `degraded`) |
| 記録 | 問いの全文、Jev の答え、自信度、採った選択肢を、`outcomes.jsonl` と同じく、評価のケースファイルの封印の外の追記型の記録(例: `confirmations.jsonl`)に残す。ケースファイルは評価の時点で封印するので、後から書く記録は改竄の検査の対象に入らない(`raguel-mcp/src/casefile/store.ts:258-260,345-366`)。`outcomes.jsonl` と同じ置き場にすれば、保持期間の掃除(`sweepRetention`)が run ID で一緒に消せる。評価を伴わない確認も、入力に run ID と確認の種類を受けて同じ記録に残す |

- Raguel の ASK では、評価の記録(所見の ruleId と message、`decisionPoint`、評価対象の抜粋)から問いを作る。
- 評価を伴わない確認(run の外のファイル・領域名・triage)では、確認の種類ごとの固定の型に、オーケストレーターが渡した引用を当てはめる。型の文面は #374 で決める。
- 判断の基準は、ユーザーの原文と、持続層の意図的な制約に限る。原文の当たらない確認では、確認の種類ごとの型が定める事実(run の intent の範囲・プロジェクトの規約)を基準にする。原文と制約は要約せずに引用する。
- 選択肢は対称に並べる。確認の種類ごとに固定の順にし、各選択肢に帰結を同じ形式で添え、推奨の印や評価語を付けない。
- `raguel-mcp/src/context/jev.ts` に `choice` の問いを足し、答えの `confidence` で自信度を判定する。
- `.codiel/config.json` の `raguel` にしきい値のキーを足し、`raguel-mcp/src/config/schema.ts` を更新する。キーの名前と既定値は #374 で S3 の結果から決める。

### 4.4 Jev の「このまま承認」は人の承認と分けて記録する

#375 で次を入れる。

- `record_outcome` に ruling `jev-as-is` と `jev-revise` を足す。`jev-as-is` の条件は `as-is` と同じ(ASK の評価 + approved)に、次の2つを足す。
  - 4.3 のツールがその evaluationId について残した記録のうち、Jev の呼び出しの失敗を除く最初の記録で、採った選択肢が「このまま承認」で、人に回していない。Jev を呼ばずに記録させないためと、自信度の不足で人に回した評価や「修正して再提出」を選んだ評価を、呼び直して引き直させないためである。ツールも、同じ evaluationId の呼び直しを、前の呼び出しが失敗したときに限る。
  - 評価の所見に 4.2 で人に回す ruleId が無く、評価の `judgeStatus` が `degraded` でない(`raguel-mcp/src/core/verdict.ts:66-76`)。人の裁定を待つべき ASK を、サブの担当が自分で通せないようにするためである。
- `pass-gate` に `--jev-approved` を足す。`--verdict ASK` のときだけ受け付け、裁定の記録に `jev-as-is` があることを検査 7 で確かめる。state のフェーズには `jevApproved: true` を記録し、`humanApproved` と分ける。
- Jev が「修正して再提出」を選んだときは、今の裁定 A と同じく state を変えずに直して評価し直し、`jev-revise` を記録する。
- `Ruling` の型(`raguel-mcp/src/core/types.ts`)に足す。
- 裁定済みの印 `hasRuling`(`raguel-mcp/src/casefile/store.ts`)に `jev-as-is` を含める。含めないと、Jev が承認した評価が `common/resubmission-loop` の比較の相手に残り、後の評価で人へ回る。
- `jev-as-is` と `jev-revise` からは判例を作らない。Jev の裁定が判例になると、次の評価の失敗の照合を経て Jev の判断に戻る自己強化が起きる。

### 4.5 STOP の選択肢に直し方の案を足す

#376 で次を入れる。STOP の意味は変えず、STOP は人が裁定し、評価をやり直して verdict を上書きしない。

| 選択肢 | 動き |
| --- | --- |
| 誤検知として続ける | 今と同じく `record_outcome`(false-positive)と `pass-gate --verdict STOP --human-approved` で通す |
| 妥当として止める | 今と同じく裁定を記録せず、`stop --reason raguel-stop` で止める(`skills/raguel-gating/references/ask-stop.md:59-61`) |
| 妥当と認めて止め、再開するときに案 k の直し方を取る | `record_outcome`(rejected、ruling `revise`)を記録し、直し方を `reports/stop-fix-<m>.md` に書いて、`stop --reason raguel-stop` で止める |

- 直し方の案は、オーケストレーターが所見と評価の記録から対称の形式で書き、Raguel のツールが形式(各案に、直す箇所・直し方・戻るフェーズ・帰結がそろうこと)を検査する。この検査は、4.3 のツールに確認の種類「STOP の直し方の案」を足して行い、#376 で入れる。
- `reopen` を呼ぶ前の手順(`orchestrating-runs` の再開の手順)は、使われていない `reports/stop-fix-<m>.md` のうち `m` が最も大きいものを読み、その戻るフェーズを `--to` として人に提案する。直し方は戻り先のフェーズへの申し送りにし、使ったファイルの末尾に使った日時を書き足して印にする。2.0 の6章の「次の try に引き継ぐ」は、この形に置き換える。
- Jev が使えれば、4.3 と同じ組み立て方の問いで推奨を1つ選ばせる。人に示すときは、Jev が選んだ案を先頭に置いて「Jev の推奨」と明記する。Jev が使えなければ推奨を付けない。
- `casefile/tampered` の STOP は、今と同じく選択肢を出さずに理由を報告して止める。
- carry-over の「妥当の STOP の後の再提出」の例外は、2.6 で消える。親の run で STOP を受けたフェーズを直して進める道は、止めた後の `reopen` だけになる。Workflow モードのサブは 4.6 による。未裁定の STOP がある間は、adjust からフェーズを戻せない(3.2)。`reopen` は人の承認を求めるが、STOP を受けたコードを評価し直さない(D2)。

### 4.6 Workflow モードではサブが自分で Jev の裁定を受ける

- Raguel MCP のツールを持つサブの担当は、4.2 で Jev に任せる ASK を自分でツールに通す。
  - Jev が「このまま承認」を選んだら、サブの担当が `record_outcome` と `pass-gate --sub --jev-approved` を済ませて進む。
  - Jev が「修正して再提出」を選んだら、直して評価し直す。
  - 人に回ったら、今と同じく `awaiting-human` で返す。
- STOP は今と同じく `awaiting-human`(`raguel-stop`)で返し、親のオーケストレーターが 4.5 の選択肢と Jev の推奨を作って人に聞く。サブで「妥当と認めて止め、案 k の直し方を取る」が選ばれたら、今と同じく親 run を止める。直し方は親の `reports/stop-fix-<m>.md` にサブの slug を添えて書き、`reopen` の後にそのサブを作り直すときに使う。サブの `reports/` は `sub-reset --from design` が archive へ移す(`:1934-1944`)ので置かない。今の「サブを作り直す」(`sub-reset --human-approved`、`phase-workflow.md:154,169`)も、4.5 の3つと並べて選択肢に残す。
- Raguel MCP のツールを持たないサブの `gate-pending` は、今と同じく親が Workflow の後に評価し、親が 4.2 の振り分けを行う。
- `sub-contract.md` の「人に聞く場面」と `phase-workflow.md` の「人への確認」の表を、4.2 の表に揃える。

### 4.7 規則の文面は `/codiel:init` で届け、`/codiel:run` が差分を知らせる

- `CLAUDE.example.md` の規則を次の内容に改める。文面は #377 で決める。
  - ASK が出たら、Raguel の手順で Jev の裁定を受ける。Jev を使えないとき、または Jev が人に回したときは、人の裁定を待つ。
  - STOP が出たら、人の裁定を待つ。人が止めると決めたら run を止める。
  - 規則 2 の「フェーズ遷移と試行カウンタ」は、`codiel-state` の操作として書き直す。
- 既存のプロジェクトへの届け方は、今の `/codiel:init` の差分の提示(`skills/initializing-harness/SKILL.md`)を使う。
- 対象プロジェクトの CLAUDE.md に古い規則(「ASK が出たら、人間の裁定を待つ」)が残っていても、run の中では `raguel-gating` の手順を優先する。この優先を `raguel-gating` の SKILL.md と、Workflow のサブの作業の契約(`sub-contract.md`)に書く。
- `/codiel:run` が起動する `skills/orchestrating-runs/SKILL.md` の §0 で、対象プロジェクトの `## Codiel` が同梱の文面と違えば、`/codiel:init` で更新できることを知らせる。run は止めない。

## 5. 現行コードとの接点と子 Issue

| 対象 | 1.3 での変更 | 子 Issue |
| --- | --- | --- |
| `tries`・`latestTry`・`latestTries`・`findActiveRun`(`:431-499`)、`loadRun`、`readSubState` | `.codiel/runs/<slug>/state.json` を読む。古い置き場を読まない(2.2) | #365 |
| `init` | 同じ slug の run と、`try-*/` を持つ slug と、`-try-<数字>` を含む slug で失敗する。新しい try の分岐と STOP の検査を `reopen` へ移す | #365 |
| `get --active`・`get`・`subs` | `legacyRuns` を返す。古い置き場の読み取りと `stop`・`record-outcome` を受ける(2.2) | #365 |
| `newState` と `RunState` | `try` を消し、`raguelRunId: <slug>`。`approvedStops`・`implementedBeforeRewind` を足す(#365)。`adjust` を足す(#372) | #365・#372 |
| 新設のコマンドと処理 | rewind の処理・`reopen`・`sub-drop`(#365)、`adjust-start`・`adjust-end`(#372) | #365・#372 |
| `STAGES`・`GATED`・`CODE_PHASES`・`MODE_SKIPPED`・`readState`・`close`・`start-phase` | carry-over を消す(#365)。adjust を足す(#372) | #365・#372 |
| `pass-gate`(`:2158-2295`) | carry-over の例外を消す(#365)。`--jev-approved` を足す(#375) | #365・#375 |
| `complete-phase`(`:2316`)・`skip-phase`(`:2153`) | `rebaseHead` を消さない | #365 |
| `continuityProblem`(`:925-984`)・`workflowStartProblem`(`:889-916`) | workflow の開始も `rebaseHead` と照らす | #365 |
| `resume` ほか adjust の間に使えないコマンド | `adjust` がある run では失敗する(3.2) | #372 |
| `stop` | `adjust` を消す | #372 |
| `src/raguel-records.ts` の `openPhaseStops`・`unresolvedStops`(`:616-656`) | `approvedStops` を数えない。carry-over の除外を消す | #365 |
| `sub-add --merged`・`subs --try` | 消す | #365 |
| `sub-reset`・`sub-add`・`sub-update --branch` の形の検査(`:1627-1634`)・`subRaguelRunIds`(`:1208-1214`) | サブの run ID とブランチを 2.3 の名前にする | #365 |
| `resolveSub`・`subStageOf` の「前の try でマージ済み」の分岐と文言(`:1114-1117`・`:1160-1162`) | 消す | #365 |
| `gitignoreLines`(`:570-583`) | 2.3 の行にする | #365 |
| 古い try を案内する文言(`:518-521`・`:883`・`:980`) | `:980` は `reopen --to intent` の案内にする。`:518-521` と `:883` は、1.2 の置き場の run と `raguelContract` の無い run で `reopen` できないので、新しい slug の intent で始める案内にする | #365 |
| `src/hooks/stop-guard.ts` | try を外し、pending のフェーズには `start-phase` を案内する(#365)。adjust を案内する(#372) | #365・#372 |
| `src/hooks/guard-write.ts:361`・`guard-bash.ts:1593` の `run.state.try` | 外す | #365 |
| `src/hooks/lib.ts` の `ghPostPhaseProblem` とその呼び出し元(`guard-bash.ts`・`guard-github-mcp.ts:45`)、`guard-write.ts` のサブの worktree の判定、`guard-bash.ts` の push の判定 | 3.2 | #372 |
| `workflows/implement-subs.js`・`review-fix-subs.js` | 依頼文から `try` を外す(#365)。サブが Jev の裁定を受ける(#377) | #365・#377 |
| `raguel-mcp/src/codiel/phases.ts`・`context/judge.ts` の `PHASE_SCOPE` | carry-over を消し、`stage` を詰める | #365 |
| `raguel-mcp` の裁定のツール・`context/jev.ts`・`config/schema.ts` | 4.3 | #374 |
| `raguel-mcp/src/tools/recordOutcome.ts`・`core/types.ts` の `Ruling`・`casefile/store.ts` の `hasRuling` | 4.4。`jev-as-is` の記録に Jev の裁定の記録と ruleId の検査を足す | #375 |
| `skills/orchestrating-runs/`・`skills/capturing-intent/`・`skills/raguel-gating/`・`skills/implementing/`・`skills/scripting-tests/`・`skills/syncing-intents/`・`skills/filing-followup-issues/`・`skills/fixing-*/`・`skills/running-regression-tests/`・`references/` | try と carry-over を外し、`reopen` で戻す手順にする。`adjust-end` で戻す手順は #373 で書く | #366 |
| `skills/orchestrating-runs/SKILL.md` §2.4 と adjust の手順 | 3.3・3.4 | #373 |
| `skills/raguel-gating/references/ask-stop.md` | 4.5(#376)。4.2 の振り分け(#377) | #376・#377 |
| `CLAUDE.example.md`・`skills/orchestrating-runs/SKILL.md` の §0 | 4.7 | #377 |
| `docs/DESIGN.md`・`docs/skill-flowcharts.md`・`docs/raguel-contract.md`・`raguel-mcp/docs/DESIGN.md`・`README.md` | try と carry-over を外す(#366)。1.3 の全体を反映する(#378) | #366・#378 |

子 Issue の順序は次のとおりとする。

- #365 を、#366・#372・#376 より先に入れる。rewind の処理・`reopen`・`approvedStops` を使う。
- #372 を、#373 より先に入れる。`adjust-start`・`adjust-end` を使う。
- #374 を、#375・#376・#377 より先に入れる。Raguel の裁定のツールを使う。
- #375 と #376 を、#377 より先に入れる。#377 は振り分けの表と規則の文面で両方を前提にする。

子 Issue のうち、#365・#372・#376 の本文はこの設計書と食い違う箇所がある。2.2 と 4.5 に合わせて本文を改める。

## 6. 私の判断

次はユーザーとの合意ではなく、この設計書の執筆者(オーケストレーター)の判断である。

| 番号 | 判断 | 判断の軸 |
| --- | --- | --- |
| J1 | Raguel の run ID はやり直しても `<slug>` のまま変えず、人が承認した STOP を `approvedStops` に持って数えない | Story は Raguel の記録の名前から番号を外すことを求めている。sub-reset と同じ `approvedStops` の形にそろえると、索引の行の位置に頼らずに済む |
| J2 | 区切りに slug に現れない `.` を使う | try の番号を外すと、`-s<k>` や `-w-` の区切りは別の slug の名前と重なる |
| J3 | adjust の間は `status: awaiting_human` で持ち、run 全体の項目 `adjust` で見分ける | 今の `awaiting_human` が、フェーズの制御を外して state と Raguel の記録だけを守る動きを既に持つ。フェーズの間の割り込みでは、`askKind` を書くフェーズが無い |
| J4 | `adjust-start` は `mark-ask` と別のコマンドにし、adjust の出入りをこの2つに限る | `mark-ask` は passed と pending のフェーズに使えない。`complete-phase` で出られると、`adjust-end` の検査を迂回できる |
| J5 | 会話だけの割り込み(HEAD もファイルも動いていない)は、戻さずに割り込む前の status へ返す | 会話だけで、進めていたフェーズの記録と、待っていた問いを捨てない |
| J6 | `waits` が残る間は adjust に入らず、待つか止めるかを人に聞く | Workflow の戻り値を処理する手順と adjust の自由な編集が同時に親の state を書くと、どちらの規則で書いたかが分からなくなる |
| J7 | rewind は、戻すステージ全体のフェーズの記録と表を消し、`rebaseHead` は `pass-gate` だけが消す | 同じステージのもう一方の古い `passedHead` や、ゲートの無いフェーズの完了で、連続性の検査が古い起点に戻らないようにする |
| J8 | rewind は、コミットしていない変更があれば失敗させる。`continue` は、割り込みの前の作業ツリーの状態と照らす | adjust の間は書き込みの制御が外れる。コミットしていない変更を抱えて戻ると、戻り先のフェーズのコミットに紛れ込む。割り込みの前の書きかけの変更は、会話だけの割り込みを妨げない |
| J9 | Auto Ask の有無を state に固定せず、確認のたびに Raguel のツールに聞く | 鍵は Raguel MCP のプロセスに届く値が正である。run の state は長く残るので、始めた時点の値を固定すると再開の時にずれる |
| J10 | STOP の直し方の案は、2.0 の6章のとおり止めてから `reopen` で取る | #376 の受け入れ基準と同じ形にし、STOP の後に止めずに評価し直す道を作らない |
| J11 | `raguelContract` を上げない | Raguel の `stage` はケースファイルに残らず、1.3 は 1.2 の state でフェーズを進めない |
| J12 | 戻った後の最初の test-code で「残った実装で通る」報告を許す判定を、戻す前にコードのフェーズを始めていたかで行い、一度立てたら残す | carry-over が無くなっても、ブランチに実装が残る状況は同じである |
| J13 | rewind を CLI に出さず、`adjust-end` と `reopen` の中でだけ行う。Raguel の ASK を待つフェーズを戻すときは `--human-approved` を求める | active の run で直接呼んだり adjust を経たりすると、ASK を待つフェーズの記録を人の裁定なしに消せる |
| J14 | adjust の間は push と PR の作成を拒む | adjust で入れたコミットを、`adjust-end` の検査の前に PR へ出させない |
| J15 | 未マージのサブを外す `sub-drop` を足す | 進みの表を作り直す新しい try が無くなり、サブ intent の分け方を変えると workflow のゲートを通れなくなる |
| J16 | `pass-gate workflow` は、マージした外していないサブを1件以上求める | workflow の途中で全サブを外すと、design から implement までのゲートをどこも通らない run になる(#365 のレビュー) |
| J17 | 戻すときは裁定の無い ASK を最新の評価に限らず数え、承認した ASK を `approvedStops` に残す | 最新の評価だけを見ると、ASK の後に別の評価を足して外せる。承認を残さないと、戻すたびに同じ承認を求める(#365 のレビュー) |
| J18 | guard-bash も `archive/*.json` を守る | guard-write だけでは、シェルのリダイレクトや `rm` で STOP の出どころを消せる(#365 のレビュー) |
| J19 | adjust の途中で止めた run があるうちは、宛先を問わずプロジェクト全体の push と PR の作成を拒み、別の slug の `init` と `reopen` を失敗させる(#438) | J14 は `stop` で `adjust` が消えると外れる。止めた run のブランチと宛先を照らす方式は、`cd`・`pushd`・`env -C`・`GIT_DIR` などシェルの書き方で迂回できた。別の run を許すと、その run は PR を出せず、止めた run も `reopen` できなくなる |
| J20 | Raguel の設定(`.codiel/config.json`・`RAGUEL_CONFIG` のファイル)と `RAGUEL_CONFIG` の代入は run が active・awaiting_human の間だけ守り、記録(`casesDir` の配下)は終わっていない run(stopped・awaiting_outcome と、state を読めない run を含む)がある間守る(#435) | 止めた後に記録を書き換えると、`reopen` と `adjust-end` が数える裁定の無い ASK と STOP を偽れる。止めた run は片付けずに残ることが多く、設定まで守ると、その間ずっと `/codiel:init` のやり直しと設定の変更を拒む。止めた後の設定の書き換えによる置き場の差し替えは、既知の限界にする |
| J21 | run の中で `gh pr create` のほかの経路(`gh api`・`curl`・hub・GitHub MCP)で作る PR は、フェーズの検査を通っても拒む(#435) | これらの経路は `codiel` ラベルを付けられない。ラベルの無い PR は、codiel が対応する PR として見分けられない |
| J22 | push とみなすのは、コミットを運ぶ書き込み(ファイルの書き込み・ref の作成と更新・マージの作成)だけにし、ref の削除と PR のマージは含めない(#435) | ref の削除は新しいコミットを運ばない。サブのブランチを消す手順(`git/refs` への DELETE)を止めないためでもある。ref の作成は、API で作ったコミットを指せば push を経ずに新しいコミットのブランチができるので含める。PR のマージが運ぶのは既にリモートにある PR のコミットだけで、手元の未検査のコミットを運ばない |
| J23 | 中身を読めない送信(`--input -`・`@-`・読めないファイル)を書き込みとみなすのは GraphQL だけにし、REST はメソッドとエンドポイントで決める(#435) | GraphQL は書き込みの種類が中身の mutation にしか現れない。REST はエンドポイントで決まるので、中身を読めなくても判定できる |
| J24 | 行の走査は、行の中のどの位置の git も起動と読む。コミットメッセージ・検索の語・引数の値の `git push` と、語の中の `git-push` の誤検知は、回避の書き方(メッセージをファイルにして `-F` で渡す、`grep "git[ ]push"` のように語を分ける)で受け入れる(#435) | 位置で絞ると、heredoc と here-string でシェルへ渡す本文の `xargs git push`・`eval`・`$( )`・`find -exec` と、force push と保護ブランチへの push の常時の拒否が抜けた。拒否の理由文に回避の書き方を添える。後続の改善として、シェルへ渡す heredoc の本文を字句解析に通せば、誤検知を減らせる |
| J25 | finalize の間に Bash で製品のファイルを書き換えてコミットすることは、hook で制限しない(#435) | Bash の書き込み先は字句で特定できない。finalize には intent の更新のコミットと E2E のレポートを消す `git rm` の正当な手順がある。確実に止めるには、finalize の開始時の HEAD を state に残し、push の時に差分を照らす必要がある |

## 7. 採らなかった案

ユーザーが選ばなかった案と、検討して使わなかった案である。再提案しない。

- carry-over をフェーズを戻す時点のゲートとして残し、残ったコードを評価する案
- carry-over を廃止し、戻した後の最初の code 系フェーズの評価の起点を、最後に残したゲートまで広げる案
- STOP を受けたフェーズと途中だったフェーズだけ、元の起点から評価し直す案
- `stopped` の run だけを再開でき、`awaiting_outcome` の run は新しい intent で直す案
- UserPromptSubmit の hook で、ユーザーの発言のたびに adjust に入るかを確かめさせる案
- 古い置き場の run を移すコマンド(`codiel-state migrate`)を用意する案と、読むたびに自動で移す案
- `--auto-ask` で Auto Ask を有効にする案(2.0 の D14)
- Auto Ask の有無を `init` で state に固定する案(2.0 の 5.1)
- やり直すたびに run の Raguel の run ID に番号を足す案(サブの作り直しの `.r<m>` は残す)
- 前の STOP を数える範囲を、索引の行の位置で決める案
- adjust の間を表す新しい run の `status` を足す案
- STOP の直し方の案を選んだら、run を止めずに rewind でやり直す案

## 8. 確かめる事項

実装の前に、担当の子 Issue で確かめる。

| 記号 | 確かめること | 想定と違うときの扱い | 子 Issue |
| --- | --- | --- | --- |
| S1 | Raguel の表から carry-over を消した後も、phase が `carry-over` の古いケースファイルと判例を、`list_precedents`・`retire_precedent`・失敗の照合が読めるか | 読めなければ、表に carry-over を残し、ゲートとしては使わない形にする | #365 |
| S2 | Raguel MCP のプロセスに `TYPESAFE_API_KEY` が届かず、シェルにはある環境があるか | あれば、`codiel:init` の報告に、Raguel のツールで確かめた結果を使う | #377 |
| S3 | Jev の `choice` の `confidence` に、しきい値の判定に使える幅があるか(2.0 の 2.0-S7) | 使えなければ、`probabilities` の最上位と次点の差を使う | #374 |
| S4 | `awaiting_outcome` から adjust に戻した後に PR がマージされたとき、pr フェーズと結末の同期がどう動くか。今の pr の手順は、MERGED の PR しか無いと新しい PR を作る(`phase-pr.md:16`) | マージされた PR の結末を記録してから新しい PR を作る手順を足すか、マージを検知したら adjust を終えて finalize に進む | #372 |
| S5 | rewind の後に同じ run ID とフェーズで評価し直したとき、`common/resubmission-loop` が戻す前の評価と比べて ASK を出すか。この規則は、前の ASK 以上の所見がすべて出て、本文が似ているときだけ ASK を出す(`raguel-mcp/src/rules/common/resubmissionLoop.ts`)。戻した後のフェーズは新しい起点からの差分を評価するので、出にくいと推定する | 出るなら、戻す前の評価を比べる相手から外す手段を、オーケストレーターの申告に頼らない形で Raguel に足す | #365 |

## 9. 既知の限界

- フェーズを戻した後、ブランチに残ったコードは Raguel のゲートを通らない(D2)。これには、Raguel が STOP を出したコードと、止まる前か割り込まれる前に進めていたフェーズのコミットも含む。STOP の後の再開には人の承認が要るので、人が STOP を認めた上で進めたものとして扱う。review・fix-loop より前に戻したときは、PR の差分全体のレビューで見る。
- 1.2 で始めた run は 1.3 で続けられず、hook も守らない(D4)。利用者は 1.2 のうちに終えるか、1.3 の `stop` で止めてから新しい slug の intent で始める。
- 長く置いた `stopped` の run は、Raguel の記録の掃除で戻さないフェーズの評価が消え、`--to intent` からしか再開できないことがある。
- 1.2 で止めた run を新しい slug で始めても、前の `codiel/<旧 slug>` のコミットと開いている PR は引き継がれない。使うときは手で取り込む。#378 の README にもこれを書く。
- Jev の裁定の記録は `outcomes.jsonl` と同じく封印の外にあり、書き換えを検出できない。
- Workflow モードでマージ済みのサブは、親を戻しても作り直せない。
- 割り込みの合図はスキルの文面で見分ける(D6)ので、オーケストレーターが答えと取り違えたときは adjust に入らない。
- STOP の直し方の案と、Jev に渡す確認の選択肢は LLM が作る。ツールは形式だけを検査する(2.0 の 5.4)。
- Auto Ask を切るには鍵を外すしかなく、鍵を外すと Raguel の Jev による内容の判定も止まる。
- adjust の途中で止めた run があるうちは、止めた run を脇に置いたまま無関係な push や別の run を進められない(J19)。解除はその run を再開して `adjust-end` を通すか、`reopen --to <adjust 以外>` の後に `stop` で止める。git の alias・`gh api`・`curl`・GitHub MCP の書き込み・インタプリタの `-c`・`-e` の中の push は拾う(#435、J22)。スクリプトのファイルの中の push、コマンド名を変数で渡した起動、`GIT_CONFIG_*`・`GIT_COMMON_DIR` を使った push は拾わない。
- 1.2 で intent だけを残した run は、1.3 で同じ intent から本来の run を始められない(D3 の例外は 1.3 の run に限る)。slug を付け直して始める。

## 出典

- Story #363 と子 Issue #364〜#378 の本文(2026-12-12 時点)
- 2026-12-12 のユーザーの回答: carry-over は「評価しない」、再開の範囲は「止まった run と PR 待ち」、割り込みは「スキルの文面で」、移行は「移さない」、STOP を受けたコードと途中のフェーズのコミットも「D2 のまま」
- 設計書のレビュー(2026-12-12): 前提の検証と、書かれていない前提の洗い出しの2件
- 会話の記録: `docs/chat/2026/1212/phyllis998/0611-codiel-1-3-design-kickoff.md`
