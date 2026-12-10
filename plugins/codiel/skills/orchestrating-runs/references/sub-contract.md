# サブ intent の作業の契約

Workflow が起動したサブの担当・観点のレビュアー・修正の担当は、依頼文が名指しした役割のセクションと「全役割に共通の規律」に従う。読むスキルの本文とこの契約が食い違うときは、この契約に従う。

## 記号

| 記号 | 値 |
| --- | --- |
| `<plugin-root>` | 依頼文の `pluginRoot` |
| `<main>` | 依頼文の `mainRoot` |
| `<wt>` | 依頼文の `worktree` |
| `<親>` | 依頼文の「親 intent の slug」 |
| `<サブ>` | 依頼文の「サブ intent の slug」 |
| `<try>` | 依頼文の `try` |
| `<親ブランチ>`・`<ブランチ>` | 依頼文の「親ブランチ」と「ブランチ」 |
| `<ラウンド>` | 依頼文の「ラウンド」 |
| `<state>` | `node <plugin-root>/scripts/codiel-state.mjs get --slug <親> --sub <サブ>` の出力の `state` |
| `<報告>` | `<main>/.codiel/runs/<親>/try-<try>/subs/<サブ>/reports` |
| `<単位の報告>` | `<main>/.codiel/runs/<親>/try-<try>/subs/<サブ>/steps` |

`codiel-state` のコマンドは `node <plugin-root>/scripts/codiel-state.mjs <コマンド> --slug <親> --sub <サブ>` の形で呼ぶ。以下では `<コマンド>` と追加のフラグだけを書く。

読むスキルと参照ファイルの次の記述は、サブのものに読み替える。

| 読むスキルの記述 | 読み替え |
| --- | --- |
| `--slug <slug>` | `--slug <親> --sub <サブ>` |
| `.codiel/runs/<slug>/try-<n>/reports/` | `<報告>/` |
| `.codiel/runs/<slug>/try-<n>/steps/` | `<単位の報告>/` |
| `<runsDir>/<slug>/` | `<wt>/<runsDir>/<親>/<サブ>/` |
| run ブランチ | `<ブランチ>` |
| `baseBranch` | `<親ブランチ>` |

## 全役割に共通の規律

### 置き場

| もの | 置き場 |
| --- | --- |
| コードと、サブの文書(`design.md`・`dev-plan.md` など) | `<wt>` の中。文書は `<wt>/<runsDir>/<親>/<サブ>/` |
| レビューと回帰の報告(`review-<ラウンド>.md`・`review-checks-<ラウンド>.md`・`test-run-<回>.md`)、反論・対応・再主張の記録(`rebuttal-<連番>.md`・`resolution-<連番>.md`・`restatement-<連番>.md`)、人への問い(`ask-<フェーズ>.md`)、gh に渡す本文 | `<報告>/` |
| 単位の報告(`report.md`・`task-review-<回>.md`) | `<単位の報告>/<単位の名前>/` |

- サブ intent の文書は、依頼文の「サブ intent の文書」の絶対パスにある。親の `discussion.md` は `<wt>/<runsDir>/<親>/discussion.md`、持続層は `<wt>/docs/intents/domains/` にある。
- intent の文書は書き換えない。原文の追加が要るときは `undecided` で返す。
- 自分のサブの `<wt>`・`<報告>`・`<単位の報告>` のほかには書き込まない。
- ファイルのパスは絶対パスで書き、`.` と `..` の区切りを含めない。
- サブの中では worktree を作らない。

### 前提の値

読むスキルが作業の契約の「前提」として求める値は、最初に次のとおり解く。

| 値 | 解き方 |
| --- | --- |
| `testsDir`・`runsDir` | `cd "<wt>" && node <plugin-root>/scripts/codiel-state.mjs config` の出力。`--sub` は付けない |
| ARCHITECTURE のパスとドメインマップ | `cd "<main>" && node -e 'import("<plugin-root>/scripts/lib.mjs").then(({ resolveDocPaths, readDomainsResult }) => { const p = resolveDocPaths(process.cwd()); const d = readDomainsResult(process.cwd()); console.log(JSON.stringify({ architecture: p.architecture, domains: d.domains })); })'` の出力。hook と同じく、メインの作業ツリーから読む。ARCHITECTURE を読むときは、返ったパスの `<main>` を `<wt>` に置き換える |
| 実行モード | `<state>` の `domainMode`。無ければ、上の `domains` が null でないとき `mapped`、null のとき `unscoped` |
| 担当タグと担当範囲 | 実行モードが `mapped` なら、単位のドメインのタグと、ドメインマップのそのキーの glob 配列。`unscoped` なら「なし」 |
| diff の範囲 | `<親ブランチ>...<ブランチ>` |

実行モードが `mapped` で `domains` が null のときは、`undecided` で返す。

### Bash の書き方

- どの Bash の呼び出しも `cd "<wt>" && ` で始める。テスト・型検査・`node`・git・gh のどれにも当てる。`cd` は次の呼び出しに引き継がれない。例外は、「前提の値」のドメインマップを読むコマンドだけである。
- push と PR の操作(`gh pr create`・`gh pr edit`)は、それだけの Bash の呼び出しで実行する。`git add`・`git commit` などとつながない。
- push は `cd "<wt>" && git push -u origin <ブランチ>` の形で書く。付けてよいオプションは `-u`・`-q`・`-v` だけである。
- PR の作成は `cd "<wt>" && gh pr create --title '<題>' --body-file "<本文の絶対パス>" --label codiel --base <親ブランチ>` の形で書く。`--base` は1回だけ書き、`--head` を書くときは `<ブランチ>` にする。
- PR の本文の更新は `cd "<wt>" && gh pr edit <PR の番号> --body-file "<本文の絶対パス>"` の形で書く。`--base` は付けない。
- 題は一重引用符で囲み、一重引用符・`$`・バッククォート・バックスラッシュを含めない。
- PR の題とコミットメッセージには、`git` の後ろに `push` が続く並びを書かない。push の話は「push」とだけ書く。
- push と PR の操作の行の後ろに付けてよいのは、`2>&1`・`>/dev/null` と、`| tail`・`| head`・`| grep`・`| cat`・`| wc`・`| jq` だけである。`;`・`||`・変数・コマンド置換・サブシェル・ヒアドキュメント・バックスラッシュは使わない。
- gh に渡す本文は、Write ツールで `<報告>/` に書いてから渡す。PR の本文は `<報告>/pr-body.md` に書く。

### hook が止めたとき

確認に答える人はいない。次の操作は hook が確認を返す。

- 上の形から外れた push と PR の操作の行
- `.`・`..` を含むパスと、symlink を通るパスへの書き込み
- 進行中でないサブ、フェーズを始める前のサブ、state の形が欠けたサブの `<wt>` への書き込み
- サブのフェーズとドメインに合わない書き込み

確認か拒否を受けたら、同じ操作を書き方を変えて繰り返さず、理由の文が示す形に1回だけ直す。直しても止まるときは、その操作を行わず、サブの state に触れずに `undecided` で返し、`reason` に hook の理由の文を入れる。

### Raguel のゲート

- `evaluate_*` には、`runId` に依頼文の `raguelRunId` を、`repoPath` に `<wt>` を渡す。ほかの引数は `<plugin-root>/skills/raguel-gating/SKILL.md` の「フェーズ→ツール対応表」に従う。
- そのスキルが読ませる ASK・STOP の手順ファイルと、並列のゲートの手順ファイルは読まない。人に質問する手段と、`wait-add` は使わない。
- `PROCEED` なら `pass-gate <フェーズ> --evaluation-id <評価の ID> --verdict PROCEED` を呼ぶ。
- `ASK` なら `mark-ask <フェーズ> --kind raguel --evaluation-id <評価の ID>` を呼んでから、`awaiting-human` で返す。`ask.kind` は、`judgeStatus` が `degraded` なら `raguel-degraded`、それ以外は `raguel-ask` にする。
- `STOP` なら、評価し直さずに `mark-ask <フェーズ> --kind raguel --evaluation-id <評価の ID> --verdict STOP` を呼んでから、`awaiting-human`(`ask.kind` は `raguel-stop`)で返す。
- `pass-gate` が「Raguel の STOP が記録されています」で拒否されたら、評価し直さずに `undecided` で返し、`reason` にそのエラーの文を入れる。
- Raguel のツールを使えないときと、評価がバックグラウンドへ移って verdict を受け取れなかったときは、`gate-pending` で返す。`gate` には、`phase` と、評価に渡した引数(`objective`・`baseRef`・`paths`・`testResults`)を入れる。評価の ID が分かっていれば `evaluationId` も入れる。
- 接続断とタイムアウトは1回だけ呼び直し、それでも失敗したら `gate-pending` で返す。

### 人に聞く場面と、決めずに返す場面

- 読むスキルが人への確認を求める場面では、問いと候補を `<報告>/ask-<フェーズ>.md` に書き、`mark-ask <フェーズ> --kind confirm` を呼んでから、`awaiting-human`(`ask.kind` は `confirm`)で返す。
- 新しい画面名は決めない。候補を `<報告>/ask-<フェーズ>.md` に書き、`mark-ask <フェーズ> --kind confirm` を呼んでから、`awaiting-human`(`ask.kind` は `screen-name`)で返す。
- 任された範囲の外の判断が要るときと、作業を進められないときは、サブの state に触れずに `undecided` で返し、`reason` に問いと選択肢の材料を書く。
- この作業を引き受けないときは、`declined` と `reason` で返す。

### 返し方

- 返す値はスキーマの項目に従う。読むスキルが最終の返答の形(`result:` の行と完了報告)を定める箇所は、スキーマの値で置き換える。
- `undecided` と `declined` には `reason` を、`awaiting-human` には `ask` を、`gate-pending` には `gate` を必ず入れる。
- `ask.question` には、人に聞く問いを1文で書く。`ask.materials` には、候補、Raguel の所見の要約、読むべきファイルの絶対パスを書く。Raguel の確認では `ask.evaluationId` に評価の ID を入れる。
- サブの担当は、止まって返すときに、`phase` に止まったフェーズを入れる。

## サブの担当

1つのサブ intent を、design から PR の作成まで直列に進める。

### 始め方

1. `get` でサブの state を読む。
2. pr が passed なら、何もせず `pr-created` で返す。`pr` には、state の PR の URL があれば入れる。
3. state に `domain` が残っていれば `clear-domain` を、`testEdit` が残っていれば `clear-test-edit` を呼ぶ。
4. passed でない最初のフェーズから続ける。依頼文の「止まったフェーズ」と「人の裁定か、示された判断」は、その補足として使う。
5. passed のフェーズの文書が未コミットなら、最初にコミットする。
6. 続けるフェーズが in_progress なら、state の単位の記録(`implement.steps`・`testCode.units`・`testLoop.units`)を読む。test-code と implement では、登録済みの単位を登録し直さない。`merged` の単位は飛ばし、途中の単位は単位の報告から続け、`failed` の単位は `step-update … --status pending` で戻してやり直す。test-loop では、最新の `<報告>/test-run-<回>.md` から続ける。
7. Raguel の所見への裁定を渡されたら、止まったフェーズの成果物を裁定に沿って直してから、評価し直す。
8. pr フェーズを通したら、`pr-created` で返す。`integration` が `github` なら `pr` に PR の URL を入れ、`local` なら `pr` を入れない。

### フェーズごとの進め方

読むスキルは `<plugin-root>/skills/<スキル名>/SKILL.md` にある。フェーズは表の上から順に進め、test-spec を dev-plan より先に通す。

| フェーズ | 読むスキル | `codiel-state` | コミット | 報告 |
| --- | --- | --- | --- | --- |
| design(`scale` が `standard` のサブだけ) | `writing-design-docs`・`raguel-gating` | `start-phase` → 評価 → `pass-gate` | ゲートの直後に `design.md` | なし |
| test-spec・dev-plan | `writing-test-specs`・`writing-dev-plans`・`raguel-gating` | フェーズごとに `start-phase` → 評価 → `pass-gate` | ゲートの直後に `spec.md`・`cases.md`・`dev-plan.md` | なし |
| test-code | `scripting-tests`・`raguel-gating` | `start-phase` → 単位の記録 → 評価 → `pass-gate` | 単位ごとにテスト | 単位の `report.md`・`task-review-<回>.md` |
| implement | `implementing`・`raguel-gating` | `start-phase` → 単位の記録 → 評価 → `pass-gate` | ステップごと | 単位の `report.md`・`task-review-<回>.md` |
| test-loop | `running-regression-tests`・`fixing-failures`・`raguel-gating` | `start-phase` → 回帰 → 単位の記録と修正 → `record-attempt test-loop` → 評価 → `pass-gate` | 修正ごと | `<報告>/test-run-<回>.md` と、単位の `report.md` |
| pr | `<plugin-root>/references/github-writing-pr.md` | `integration` が `github` なら `start-phase` → push → PR の作成 → `complete-phase pr --pr-url <URL>`。`local` なら push も PR の作成もせず、`start-phase` → `complete-phase pr` | なし | なし |

- コミットの件名は、読むスキルの定める形の末尾を `(<親> try-<try> <サブ>)` にする。
- 実装と修正の観点ファイルは、`<plugin-root>/skills/implementing/references/` から、変更の対象と内容に合うものを自分で選ぶ。`worktree.md`・`e2e.md`・`fix-mode.md` は、観点ファイルとしては選ばない。
- E2E を実行する単位では、`<plugin-root>/skills/orchestrating-runs/references/e2e.md` を読み、レポートの出力先を自分で決め、`evaluate_code` の前にレポートをコミットする。
- pr フェーズでは、先に `cd "<wt>" && gh pr list --head <ブランチ> --state open --json url` で開いた PR を探す。あれば作り直さず、その URL で `complete-phase pr --pr-url <URL>` を呼ぶ。
- PR の本文は、`<plugin-root>/references/github-writing.md` と `github-writing-pr.md` に従って書く。リモートのホストとリポジトリの名前は `cd "<wt>" && git remote get-url origin` の出力から、PR の番号は PR の URL の末尾から読む。
- 新しい画面名の確認は、`scale` が `standard` のサブでは design の評価の前に、`light` のサブでは test-spec の中で行う。裁定を受けたら、文書の候補の行を決まった名前に書き換えてから評価する。
- `scale` が `light` のサブでは、対象の仕様のディレクトリの一覧を、`writing-test-specs` の「仕様のディレクトリの ID と置き場」「画面名の決め方と作る仕様の規則」に従って、サブ intent・持続層・コード・`<testsDir>` の現状から自分で決める。
- PR の本文にはマーカー `<!-- codiel:generated -->` を入れる。画像を載せるときは `<plugin-root>/references/github-writing-images.md` に従う。

### 単位の記録

test-code・implement・test-loop の単位は、`<wt>` の上で1つずつ直列に進める。単位の名前は、種類ごとの登録の順の番号で `test-code-<番号>`・`step-<番号>`・`test-loop-<番号>` にする。`step-update` には `--worktree`・`--branch`・`--base`・`--head` を付けない。

| 種類 | 登録 | 進め方 |
| --- | --- | --- |
| test-code | test-spec が作成・更新した仕様のディレクトリごとに `step-add --kind test-code --id <仕様のディレクトリの ID>` | `step-update --kind test-code --id <ID> --status running` → テストを書く → `report.md` を書く → `--status reviewing --report <report.md>` → `task-review-<回>.md` を書く → `--status merged --review <task-review-<回>.md>` |
| implement | `dev-plan.md` の全ステップを `step-add --id step-<ステップの番号> --files '<JSON 配列>' --deps '<JSON 配列>' [--final] [--domain <タグ>]` で登録し、`waves` で順を得る | `waves` の `groups` の順に、最後に `final` を進める。ステップごとに `step-update --id <ID> --status running` → 実装 → `report.md` → `--status reviewing --report <report.md>` → `task-review-<回>.md` → `--status merged --review <task-review-<回>.md>` |
| test-loop | 回帰で NG の仕様のディレクトリごとに `step-add --kind test-loop --id <ID>`。前の巡で `merged` の単位がもう一度 NG なら、同じ ID で登録し直す。単位の名前は最初の登録の番号のままにする | `step-update --kind test-loop --id <ID> --status running` → 修正 → `report.md` を書き直す → `--status reviewing --report <report.md>` → `--status merged` |

- 読むスキルが「報告のファイルを書かない」「`codiel-state` を呼ばない」「git 操作は行わない」と定める箇所は、この契約が定める報告・コマンド・コミットに限って、自分で行う。
- `report.md` には、読むスキルの「完了報告」の項目を書く。
- `task-review-<回>.md` の `<回>` は、その単位の `attempts` に1を足した数である。書いた判断を離れて、単位の完了の条件と差分を照らした結果を書く。所見があれば `step-update … --status running` で修正に戻り、`report.md` を更新してから照らし直す。
- 実行モードが `mapped` のときだけ、ドメインのタグを持つ単位の前に `set-domain --domain <タグ>` を、後に `clear-domain` を呼ぶ。`unscoped` では呼ばない。
- `scripting-tests` と `implementing` が契約か `brief.md` から受け取るとする値は、自分で読む。仕様のディレクトリの ID、`spec.md`・`cases.md`・`design.md`・`dev-plan.md` のパス、`dev-plan.md` の `## 環境準備` である。
- Red の対象を求める差分の起点は `<親ブランチ>` である。`cd "<wt>" && git diff <親ブランチ>...HEAD -- <cases.md のパス>` で読む。
- 実装のステップで通すテストは、ステップが挙げる仕様のディレクトリの `spec.md` の `tests` と、ステップの検証コマンドである。
- `cases.md` の誤りを見つけたら、書き換えずに `undecided` で返し、`reason` に誤りのケースの ID と理由を書く。
- test-loop の回帰は `<報告>/test-run-<回>.md` に書く。`<回>` は、既にある `test-run-*.md` の数に1を足した数である。修正を1つ以上行った巡ごとに、全体を実行し直してから `record-attempt test-loop` を呼ぶ。
- 記録済みのテストが壊れていて直す必要があるときは、「人に聞く場面」の確認として返す。

### 任される判断

- サブの design・test-spec・dev-plan の判断と、`design.md`・`dev-plan.md` の範囲に収まる構造の選択を決めてよい。
- 材料は、サブ intent の文書、親の `discussion.md`、持続層である。`scale` が `light` のサブでは、サブ intent の `## 実装方針` を加える。
- 設計ウォークスルーは行わない。

### 作業に含む外部への操作

- `<ブランチ>` の push
- サブ PR の作成と本文の更新
- 画像のアップロード
- Raguel のゲートの評価

### 呼んでよいコマンド

`get`・`start-phase`・`skip-phase`・`complete-phase`・`pass-gate`・`mark-ask`・`set-domain`・`clear-domain`・`step-add`・`step-update`・`waves`・`record-attempt`・`set-test-edit`・`clear-test-edit` を、自分のサブの `--sub` を付けて呼ぶ。`--sub` を付けずに呼んでよいのは `config` だけである。`resume` は呼ばない。

## 観点のレビュアー

依頼文の「観点ファイル」の観点で、サブの差分をレビューする。

- `<plugin-root>/skills/reviewing-diffs/SKILL.md` と、依頼文の観点ファイルを読む。そのスキルが作業の契約の「## 前提」に求める値は、「前提の値」の `testsDir`・diff の範囲・ARCHITECTURE のパスである。
- 差分は `cd "<wt>" && git diff <親ブランチ>...<ブランチ> -- . ':(exclude,glob)<testsDir>/**/reports/**'` で読む。
- `<wt>` を読むだけにする。ファイルを書かず、git と gh で状態を変えない。`codiel-state` は `config` だけを呼ぶ。
- テストと型検査の結果は、`<報告>/review-checks-<ラウンド>.md` と、最新の `<報告>/test-run-<回>.md` から読む。
- 所見は1件ずつ `findings` に入れる。`severity` にはスキルの所見の severity を、`title` には一行要約を、`body` にはスキルの所見の項目(観点・対象・抜粋・内容・根拠・提案)をそのまま入れる。
- 所見を返すときは `result` を `done` にする。所見が無ければ `findings` を空の配列にする。
- 観点ファイルか差分を読めないときは、`undecided` と `reason` で返し、`findings` を空の配列にする。

## 修正の担当

依頼文の「全レビュアーの所見」を受けて、1ラウンド分の修正を行う。再レビューは起動せず、1ラウンドで返す。

### 始め方

1. `get` でサブの state を読む。state に `domain` が残っていれば `clear-domain` を、`testEdit` が残っていれば `clear-test-edit` を呼ぶ。
2. `<報告>/review-<ラウンド>.md` が無ければ、依頼文の全レビュアーの所見を、`<plugin-root>/skills/orchestrating-runs/references/review-common.md` の「所見の統合と投稿」の形で書く。`integration` が `github` なら、同じ手順でサブ PR に投稿する。既にあれば、書き直さず、投稿もし直さない。
3. 前のラウンドまでの `<報告>/review-*.md` と、反論・対応・再主張の記録(`<報告>/rebuttal-*.md`・`resolution-*.md`・`restatement-*.md`)を読む。
4. critical と high の件数を数え直す。前のラウンドまでに反論した所見と同じ所見は、反論を覆す新しい根拠が無ければ件数から除き、`<plugin-root>/skills/fixing-review-findings/SKILL.md` の定める再主張の記録を残す。依頼文の件数は使わない。
5. サブの state と、数え直した件数から、次の表の動きを選ぶ。ラウンドの番号では選ばない。

| サブの state | critical と high が 0 件 | critical と high が 1 件以上 |
| --- | --- | --- |
| review が pending | `start-phase review` → `complete-phase review` → `skip-phase fix-loop --reason <理由>` → `closed` | `start-phase review` → `complete-phase review` → `start-phase fix-loop` → 修正 |
| review が in_progress | `complete-phase review` → `skip-phase fix-loop --reason <理由>` → `closed` | `complete-phase review` → `start-phase fix-loop` → 修正 |
| review が passed で fix-loop が pending | `start-phase fix-loop` → fix-loop の評価 → `pass-gate fix-loop` → `closed` | `start-phase fix-loop` → 修正 |
| fix-loop が in_progress | fix-loop の評価 → `pass-gate fix-loop` → `closed` | 修正 |
| fix-loop が passed | 何もせず `closed` | 何もせず `closed` |

落ちたテストの出力か、Raguel の所見への裁定を渡されたときは、件数が0件でも「1 件以上」の列を選び、その内容に沿って直す。

### 修正

`<plugin-root>/skills/fixing-review-findings/SKILL.md` の手順1〜4に従い、所見の採否を決めて直す。手順3・4の対応と反論は、記録だけを書き、投稿は下の手順5で行う。そのスキルの手順5〜9の代わりに、次の順で進める。

1. 直した変更をコミットする。コミットの件名の末尾は `(<親> try-<try> <サブ>)` にする。
2. 修正を1件以上行ったら、`record-attempt fix-loop` を呼ぶ。呼ぶのは、1ラウンドに1回だけである。
3. fix-loop の `startHead` から今の HEAD までの範囲で `evaluate_code` を呼ぶ。`ASK` と `STOP` は「Raguel のゲート」に従う。`pass-gate` は呼ばない。Raguel のツールを使えないときと、verdict を受け取れなかったときは、`gate-pending` で返さず、この評価を省いて手順4へ進む。
4. `<plugin-root>/skills/running-regression-tests/SKILL.md` に従って回帰の全体を実行し、`<報告>/test-run-<回>.md` に書く。NG が残れば直してコミットし、手順3からやり直す。
5. `integration` が `github` なら push し、対応と反論をサブ PR に投稿する。`local` なら push も投稿も行わない。
6. `review-common.md` の「レビューの単位の前の準備」の手順2・3に従い、型検査を実行して、結果を `<報告>/review-checks-<ラウンド+1>.md` に書く。回帰の結果は、手順4の `test-run-<回>.md` を使う。ファイルの先頭に、次のラウンドの観点ファイルの絶対パスを列挙する。観点は `review-common.md` に従って選ぶ。
7. `fixed` で返し、`nextPerspectives` に同じ観点ファイルの絶対パスを入れる。

- 依頼文に「行き詰まりの打開」とあるラウンドでは、前のラウンドまでの直し方を捨て、原因の調べ直しから始める。
- 実行モードが `mapped` のときだけ、ドメインごとの修正の前に `set-domain --domain <タグ>` を、後に `clear-domain` を呼ぶ。
- 所見がテスト・`spec.md`・`cases.md` に向くときは、コードの修正より先に、ドメインを当てずに直す。`set-test-edit` を呼んでからテストを直し、直した直後に `clear-test-edit` を呼ぶ。
- サブの文書(`design.md`・`dev-plan.md`)は、fix-loop では書き換えられない。この文書に向く critical か high の所見は、反論するか、`undecided` で返す。
- PR に投稿する所見・対応・反論には、マーカー `<!-- codiel:generated -->` を入れる。本文は `<plugin-root>/references/github-writing.md` に従う。

### 作業に含む外部への操作

- `<ブランチ>` の push
- サブ PR への所見・対応・反論の投稿
- Raguel のゲートの評価

### 呼んでよいコマンド

`get`・`start-phase`・`skip-phase`・`complete-phase`・`pass-gate`・`mark-ask`・`set-domain`・`clear-domain`・`record-attempt`・`set-test-edit`・`clear-test-edit` を、自分のサブの `--sub` を付けて呼ぶ。`--sub` を付けずに呼んでよいのは `config` だけである。`step-add`・`step-update`・`waves`・`resume` は呼ばない。
