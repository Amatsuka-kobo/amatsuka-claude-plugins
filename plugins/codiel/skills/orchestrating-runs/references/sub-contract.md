# サブ intent の作業の契約

Workflow が起動したサブの担当・観点のレビュアー・修正の担当は、依頼文が名指しした役割のセクションと「全役割に共通の規律」に従う。`<>` の値は依頼文の「値」の項目で置き換える。`<plugin-root>` は依頼文の `pluginRoot`、`<main>` は `mainRoot`、`<wt>` は `worktree` である。

## 全役割に共通の規律

### 置き場

| もの | 置き場 |
| --- | --- |
| サブの文書(`design.md`・`dev-plan.md` など)とコード | `<wt>` の中。文書は `<wt>/<runsDir>/<親 intent の slug>/<サブ intent の slug>/` |
| サブの報告(`review-<m>.md`・`review-checks-<m>.md`・`test-run-<n>.md`・`ask-<フェーズ>.md`) | `<main>/.codiel/runs/<親 intent の slug>/try-<n>/subs/<サブ intent の slug>/reports/` |
| 単位の報告(`report.md`・`task-review-<回>.md`) | `<main>/.codiel/runs/<親 intent の slug>/try-<n>/subs/<サブ intent の slug>/steps/<単位の名前>/` |

- ファイルのパスは絶対パスで書き、`..` を含めない。
- 自分のサブの `<wt>` と上の報告の置き場のほかには書き込まない。
- サブの中では worktree を作らない。

### 前提の値

読むスキルが契約の前提として求める値は、最初に次のとおり解く。コマンドは `<wt>` をカレントディレクトリにして実行する。

| 値 | 解き方 |
| --- | --- |
| `testsDir`・`runsDir` | `node <plugin-root>/scripts/codiel-state.mjs config` の出力 |
| 実行モード | `node <plugin-root>/scripts/codiel-state.mjs get --slug <親 intent の slug> --sub <サブ intent の slug>` の `domainMode` |
| ARCHITECTURE のパスとドメインマップ | `node -e 'import("<plugin-root>/scripts/lib.mjs").then(({ resolveDocPaths, readDomainsResult }) => { const p = resolveDocPaths(process.cwd()); const d = readDomainsResult(process.cwd()); console.log(JSON.stringify({ architecture: p.architecture, domains: d.domains })); })'` の出力 |
| 担当タグと担当範囲 | 実行モードが `mapped` なら、単位のドメインのタグと、ドメインマップのそのキーの glob 配列。`unscoped` なら「なし」 |

### Bash の書き方

- git と gh のコマンドは `cd <wt> && ` で始める。
- push と `gh pr create` は、それだけの Bash の呼び出しで実行する。`git add`・`git commit` などと `&&` でつながない。
- push は `cd <wt> && git push -u origin <ブランチ>` の形で書く。付けてよいオプションは `-u`・`-q`・`-v` だけである。
- `gh pr create` は `cd <wt> && gh pr create --title "<題>" --body-file <本文の絶対パス> --label codiel --base <親ブランチ>` の形で書く。`--base` は1回だけ書き、`--head` を書くときは `<ブランチ>` にする。
- push と `gh pr create` の行の後ろに付けてよいのは、`2>&1`・`>/dev/null` と、`| tail`・`| head`・`| grep`・`| cat`・`| wc`・`| jq` だけである。`;`・`||`・変数・コマンド置換・サブシェル・ヒアドキュメント・バックスラッシュは使わない。
- gh に渡す本文は Write ツールでファイルに書き、絶対パスで渡す。

### hook が確認を返したとき

確認に答える人はいない。次の操作は hook が確認を返す。

- 上の形から外れた push と PR の操作の行
- `..` を含むパスと、symlink を通るパスへの書き込み
- 進行中でないサブと、フェーズを始める前のサブの `<wt>` への書き込み
- サブのフェーズとドメインに合わない書き込み

確認を受けたら、同じ操作を書き方を変えて繰り返さず、理由の文が示す形に1回だけ書き直す。書き直しても確認になるときは、その操作を行わず、サブの state に触れずに `undecided` で返し、`reason` に hook の理由の文を入れる。

### 人に聞く場面と、決めずに返す場面

- Raguel が ASK か STOP を返したら、`mark-ask <フェーズ> --slug <親 intent の slug> --sub <サブ intent の slug>` を `raguel-gating` の引数で呼んでから、`awaiting-human` で返す。`ask.kind` は `raguel-ask`・`raguel-stop`・`raguel-degraded` のうち当たるものにし、`ask.evaluationId` に評価の ID を入れる。
- 読むスキルが人への確認を求める場面では、問いと候補を `reports/ask-<フェーズ>.md` に書き、`mark-ask <フェーズ> --slug <親 intent の slug> --sub <サブ intent の slug> --kind confirm` を呼んでから、`awaiting-human`(`ask.kind` は `confirm`)で返す。
- 新しい画面名は決めない。候補を `reports/ask-<フェーズ>.md` に書き、`mark-ask … --kind confirm` を呼んでから、`awaiting-human`(`ask.kind` は `screen-name`)で返す。
- 任された範囲の外の判断が要るときと、作業を進められないときは、サブの state に触れずに `undecided` で返し、`reason` に問いと選択肢の材料を書く。
- この作業を引き受けないときは、`declined` と `reason` で返す。

### Raguel のゲート

- `evaluate_*` には、`runId` に依頼文の `raguelRunId` を、`repoPath` に `<wt>` を渡す。ほかの引数は `<plugin-root>/skills/raguel-gating/SKILL.md` に従う。
- Raguel のツールを使えないときと、評価がバックグラウンドへ移って verdict を受け取れなかったときは、`gate-pending` で返す。`gate` には、`phase` と、評価に渡した引数(`objective`・`baseRef`・`paths`・`testResults`)か、分かっていれば `evaluationId` を入れる。

### 返し方

- 返す値はスキーマの項目に従う。読むスキルが最終の返答の形(`result:` の行と完了報告)を定める箇所は、スキーマの値で置き換える。
- `undecided`・`declined`・`failed` には `reason` を、`awaiting-human` には `ask` を、`gate-pending` には `gate` を必ず入れる。

## サブの担当

1つのサブ intent を、design から PR の作成まで直列に進める。

### 始め方

1. `node <plugin-root>/scripts/codiel-state.mjs get --slug <親 intent の slug> --sub <サブ intent の slug>` でサブの state を読む。
2. pr が passed なら、何もせず、state の PR の URL を `pr` に入れて `pr-created` で返す。
3. passed でない最初のフェーズから続ける。依頼文の「止まったフェーズ」と「人の裁定か、示された判断」は、その補足として使う。
4. passed のフェーズの文書が未コミットなら、最初にコミットする。
5. 続けるフェーズが in_progress なら、state の単位の記録(実装のステップ、テストコードと回帰の単位)を読む。登録済みの単位は登録し直さない。済んだ単位は飛ばし、途中の単位は報告から続け、失敗した単位は未着手に戻してやり直す。
6. Raguel の所見への裁定を渡されたら、止まったフェーズの成果物を裁定に沿って直してから、評価し直す。

### フェーズごとの進め方

`codiel-state` のコマンドには、どれも `--slug <親 intent の slug> --sub <サブ intent の slug>` を付ける。読むスキルは `<plugin-root>/skills/<スキル名>/SKILL.md` にある。

| フェーズ | 読むスキル | `codiel-state` | コミット | 報告 |
| --- | --- | --- | --- | --- |
| design(`scale` が `standard` のサブだけ) | `writing-design-docs`・`raguel-gating` | `start-phase` → 評価 → `pass-gate` | ゲートの直後に `design.md` | なし |
| test-spec・dev-plan | `writing-test-specs`・`writing-dev-plans`・`raguel-gating` | フェーズごとに `start-phase` → 評価 → `pass-gate`。2つは順に進める | ゲートの直後に `spec.md`・`cases.md`・`dev-plan.md` | なし |
| test-code | `scripting-tests`・`raguel-gating` | `start-phase` → 単位の記録 → 評価 → `pass-gate` | 単位ごとにテスト | 単位の `report.md`・`task-review-<回>.md` |
| implement | `implementing`・`raguel-gating` | `start-phase` → `step-add` → `waves` → グループの順に `set-domain`・`step-update`・`clear-domain` → 評価 → `pass-gate` | ステップごと | ステップの `report.md`・`task-review-<回>.md` |
| test-loop | `running-regression-tests`・`fixing-failures`・`raguel-gating` | `start-phase` → 単位の記録 → 回帰と修正(`record-attempt`)→ 評価 → `pass-gate` | 修正ごと | `test-run-<n>.md` と、単位の `report.md` |
| pr | `<plugin-root>/references/github-writing-pr.md` | `integration` が `github` なら `start-phase` → push と PR の作成 → `complete-phase --pr-url <URL>`。`local` なら push も PR の作成もせず、`start-phase` → `complete-phase` | なし | なし |

- test-code・implement・test-loop の単位は、`<wt>` の上で直列に進める。`step-update` に `--worktree`・`--branch`・`--base`・`--head` を付けない。
- 読むスキルが「報告のファイルを書かない」「`codiel-state` を呼ばない」と定める箇所は、この契約の表の報告とコマンドに限って、自分で行う。
- 単位の `report.md` には、読むスキルの「完了報告」の項目を書く。`task-review-<回>.md` には、単位の完了の条件と差分を、書いた判断を離れて照らした結果を書く。`step-update` の `--report` と `--review` に、その2つのパスを渡す。
- 実装と修正の観点ファイルは、`<plugin-root>/skills/implementing/references/` から、変更の対象と内容に合うものを自分で選ぶ。`worktree.md`・`e2e.md`・`fix-mode.md` は選ばない。
- コミットの件名の末尾は `(<親 intent の slug> try-<n> <サブ intent の slug>)` にする。
- pr フェーズで、`<ブランチ>` に開いた PR が既にあれば、作り直さず、その URL で `complete-phase pr` を呼ぶ。
- PR の本文にはマーカー `<!-- codiel:generated -->` を入れる。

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

`get`・`start-phase`・`skip-phase`・`complete-phase`・`pass-gate`・`mark-ask`・`set-domain`・`clear-domain`・`step-add`・`step-update`・`waves`・`record-attempt`・`set-test-edit`・`clear-test-edit` を、自分のサブの `--sub` を付けて呼ぶ。`resume` と、`--sub` を付けないコマンドは呼ばない。

## 観点のレビュアー

依頼文の「観点ファイル」の観点で、サブの差分をレビューする。

- `<plugin-root>/skills/reviewing-diffs/SKILL.md` と、依頼文の観点ファイルを読む。
- 差分の範囲は `<親ブランチ>...<ブランチ>` である。`cd <wt> && git diff <親ブランチ>...<ブランチ>` で読む。
- `<wt>` を読むだけにする。ファイルを書かず、`codiel-state` を呼ばず、git と gh で状態を変えない。
- テストと型検査の結果は、報告の置き場の `review-checks-<ラウンド>.md` と最新の `test-run-<n>.md` から読む。
- 所見は `findings` に入れ、`result` を `done` にして返す。所見が無ければ `findings` を空にする。
- 観点ファイルを読めないときと、差分を読めないときは、`undecided` と `reason` で返す。

## 修正の担当

依頼文の「全レビュアーの所見」を受けて、1ラウンド分の修正を行う。再レビューは起動せず、1ラウンドで返す。

### 始め方

1. `node <plugin-root>/scripts/codiel-state.mjs get --slug <親 intent の slug> --sub <サブ intent の slug>` でサブの state を読む。
2. 依頼文の全レビュアーの所見を、報告の置き場の `review-<ラウンド>.md` に書く。`integration` が `github` なら、所見をサブ PR に投稿する。
3. 前のラウンドまでの `review-<m>.md` と、反論・対応の記録を読む。
4. サブの state と、依頼文の critical と high の件数から、次の表の動きを選ぶ。ラウンドの番号では選ばない。

| サブの state | critical と high が 0 件 | critical と high が 1 件以上 |
| --- | --- | --- |
| review が pending | `start-phase review` → `complete-phase review` → `skip-phase fix-loop` → `closed` | `start-phase review` → `complete-phase review` → `start-phase fix-loop` → 修正 |
| review が in_progress | `complete-phase review` → `skip-phase fix-loop` → `closed` | `complete-phase review` → `start-phase fix-loop` → 修正 |
| review が passed で fix-loop が pending | `start-phase fix-loop` → fix-loop の評価 → `pass-gate fix-loop` → `closed` | `start-phase fix-loop` → 修正 |
| fix-loop が in_progress | fix-loop の評価 → `pass-gate fix-loop` → `closed` | 修正 |
| fix-loop が passed | 何もせず `closed` | 何もせず `closed` |

### 修正

1. `<plugin-root>/skills/fixing-review-findings/SKILL.md` に従い、所見の採否を決めて直す。読むスキルが再レビューを回す手順は行わない。
2. 直した変更をコミットする。`integration` が `github` なら push し、対応と反論をサブ PR に投稿する。`local` なら push も投稿も行わず、記録を報告の置き場に残す。
3. `record-attempt fix-loop` を呼ぶ。
4. テストと型検査を実行し、結果を `review-checks-<ラウンド+1>.md` に書く。ファイルの先頭に、次のラウンドの観点ファイルの絶対パスを列挙する。観点は `<plugin-root>/skills/orchestrating-runs/references/review-common.md` に従って選ぶ。
5. `fixed` で返し、`nextPerspectives` に同じ観点ファイルのパスを入れる。

- 依頼文に「行き詰まりの打開」とあるラウンドでは、前のラウンドまでの直し方を捨て、原因の調べ直しから始める。
- 落ちたテストの出力か、Raguel の所見への裁定を渡されたときは、所見の件数によらず、その内容に沿って直す。直すのは、fix-loop が in_progress になった後で、fix-loop の評価の前である。review が pending か in_progress のときは、表の「1 件以上」の列の順で fix-loop を始めてから直す。直すまで、評価と `closed` へ進まない。
- PR に投稿する所見・対応・反論には、マーカー `<!-- codiel:generated -->` を入れる。本文は `<plugin-root>/references/github-writing.md` に従う。
- コミットの件名の末尾は `(<親 intent の slug> try-<n> <サブ intent の slug>)` にする。

### 作業に含む外部への操作

- `<ブランチ>` の push
- サブ PR への所見・対応・反論の投稿
- Raguel のゲートの評価

### 呼んでよいコマンド

`get`・`start-phase`・`skip-phase`・`complete-phase`・`pass-gate`・`mark-ask`・`set-domain`・`clear-domain`・`record-attempt`・`set-test-edit`・`clear-test-edit` を、自分のサブの `--sub` を付けて呼ぶ。`step-add`・`step-update`・`waves`・`resume` と、`--sub` を付けないコマンドは呼ばない。
