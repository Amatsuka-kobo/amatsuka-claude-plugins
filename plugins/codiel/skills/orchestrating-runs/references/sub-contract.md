# サブ intent の作業の契約

Workflow が起動したサブの担当・観点のレビュアー・test-spec のレビュアー・test-code のレビュアー・修正の担当は、依頼文が名指しした役割のセクションと「全役割に共通の規律」に従う。フェーズの進め方は、標準の run の手順ファイルと読むスキルに従い、この契約が定める違いだけを変える。手順ファイル・読むスキルとこの契約が食い違うときは、この契約に従う。

## 記号

| 記号 | 値 |
| --- | --- |
| `<plugin-root>` | 依頼文の `pluginRoot` |
| `<main>` | 依頼文の `mainRoot` |
| `<wt>` | 依頼文の `worktree` |
| `<親>` | 依頼文の「親 intent の slug」 |
| `<サブ>` | 依頼文の「サブ intent の slug」 |
| `<親ブランチ>`・`<ブランチ>` | 依頼文の「親ブランチ」と「ブランチ」 |
| `<ラウンド>` | 依頼文の「ラウンド」 |
| `<state>` | `node <plugin-root>/scripts/codiel-state.mjs get --slug <親> --sub <サブ>` の出力の `state` |
| `<報告>` | `<main>/.codiel/runs/<親>/subs/<サブ>/reports` |
| `<手順>` | `<plugin-root>/skills/orchestrating-runs/references` |

`codiel-state` のコマンドは `node <plugin-root>/scripts/codiel-state.mjs <コマンド> --slug <親> --sub <サブ>` の形で呼ぶ。

## 全役割に共通の規律

### 手順ファイルと読むスキルの読み替え

手順ファイルと読むスキルの次の記述は、サブのものに読み替える。

| 記述 | 読み替え |
| --- | --- |
| `--slug <slug>` | `--slug <親> --sub <サブ>` |
| `.codiel/runs/<slug>/reports/` | `<報告>/` |
| `<runsDir>/<slug>/` | `<wt>/<runsDir>/<親>/<サブ>/`。親の `discussion.md` だけは `<wt>/<runsDir>/<親>/discussion.md` |
| run ブランチ・`state.branch` | `<ブランチ>` |
| `baseBranch` | `<親ブランチ>` |
| プロジェクトのルート・メインの作業ツリー・repoRoot | `<wt>` |
| コミットの件名の末尾の `(<slug>)` | `(<親> <サブ>)` |
| オーケストレーター・本体・作業者・委譲先 | 自分 |
| 本文の §0 が解く値(`testsDir`・`runsDir`・実行モード・ARCHITECTURE・ドメインマップ) | 「前提の値」 |
| 本文の §2.1 のコミットの決まり | 文書のフェーズでは、ゲートを通した直後に、評価した文書だけをコミットする。test-spec と dev-plan は、両方のゲートを通した後にコミットする。コードのフェーズでは、単位ごとにコミットする |
| 本文の §2.1 の pr フェーズの前の確認 | test-loop の `evaluate_code` の前に `cd "<wt>" && git status --short` を確かめ、未コミットの run の成果物をコミットする。`start-phase pr` の前にも確かめ、未コミットのファイルが残っていたら、コミットせずに `undecided` で返す |
| 本文の §4 のドメインの当て方 | 「前提の値」の `set-domain` の決まり |
| 本文の §3 の作業の契約・読むスキルの言う「作業の契約」 | この契約を指す。この契約は、単位の報告の要約の記録、`codiel-state` の呼び出し、文書のコミットを作業に含める |
| `brief.md` | 無い。`brief.md` が渡すとされる値は、自分で読んで解く |

手順ファイルと読むスキルの次の手順は、行わない。

- 単位の委譲、`wait-add`・`wait-done`、`<手順>/delegation-env.md`・`resume.md`・`undecided.md`・`stop-cleanup.md` を読む手順。
- worktree を作る・消す手順と、worktree のブランチをマージする手順。単位は `<wt>` の上で1つずつ直列に進め、`step-update` に `--worktree`・`--branch`・`--base`・`--head` を付けない。`implementing` の `references/worktree.md` は、環境の準備のコマンドを選ぶ表だけを読む。`git -C` とサブシェルの書き方は使わない。依存のインストールは、`<wt>` で行う。
- グループのマージの後のテストの実行と修正(`merge-test-<g>`・`merge-fix-<g>`)。通すテストは、ステップごとに実行する。
- 人に質問する手順と、その後の `resume`。「人に聞く場面と、決めずに返す場面」に置き換える。
- `codiel-state stop` と、その直前の手順。
- `orchestrating-runs` の `SKILL.md` と、`raguel-gating` の `references/` を読む手順。

手順ファイルと読むスキルが別々の者に分ける作業は、どちらも自分で行う。

- 「`codiel-state` を呼ばない」「git 操作は行わない」と定める箇所は、手順ファイルがオーケストレーターに行わせるコマンドとコミットに限って、自分で行う。
- 単位の報告(`report.md`)と E2E の `summary.md` は、手順ファイルがオーケストレーターに書かせていても、書かない。下の「単位の記録」に従う。
- 修正のラウンドは自分で続ける。単位の中の4以上のラウンドと、依頼文に「行き詰まりの打開」とあるラウンドでは、前のラウンドまでの直し方を捨て、原因の調べ直しから始める。

### 単位の記録

- 単位の報告は、ファイルに書かず、`step-update … --status reviewing --summary <要約>` で渡す。要約には、手順ファイルが報告に求める項目のうち、実行したテストと結果、Red の確認の結果、残った実装で通るケースの ID、未実行のテスト、環境の失敗の有無、整理のコミットを書く。
- 修正のラウンドの後の要約にも、直した箇所だけでなく、その単位のすべてのケースの今の結果を書く。
- 要約は一重引用符で囲み、一重引用符・`$`・バッククォート・バックスラッシュ・改行を含めない。下の「Bash の書き方」の、引数に書かない並びも含めない。テストの名前がその並びを含むときは、ケースの ID で書く。
- `--report` は付けない。
- 手順ファイルが単位の `report.md` を読むと定める箇所(test-code のゲートに渡す `testResults` など)では、`get` で読んだ state の単位の `summary` を使う。
- E2E の実行では、`results.json` と、失敗した実行の `failure.md` を書く。`summary.md` は書かない。test-code の Red の確認の実行では、`failure.md` も書かない。回帰の報告に載せる E2E のリンクは、`failure.md` か、実行ごとのディレクトリにする。

### 置き場

| もの | 置き場 |
| --- | --- |
| コード、サブの文書、E2E のレポート | `<wt>` の中 |
| レビューと回帰の報告、反論・対応・再主張の記録、人への問い(`ask-<フェーズ>.md`)、gh に渡す本文 | `<報告>/` |

- サブ intent の文書は、依頼文の「サブ intent の文書」の絶対パスにある。持続層は `<wt>/docs/intents/domains/` にある。
- intent の文書は書き換えない。原文の追加が要るときは `undecided` で返す。
- 自分のサブの `<wt>` と `<報告>` のほかには書き込まない。
- Write と Read に渡すパスは絶対パスで書き、`.` と `..` の区切りを含めない。Raguel の `paths` と `step-add --files` は、`<wt>` からの相対パスで書く。
- 単位の名前は、種類ごとの登録の順の番号で `test-code-<番号>`・`step-<番号>`・`test-loop-<番号>` にする。登録し直した単位は、最初の番号のままにする。仕様のディレクトリに属さない失敗の修正は、登録せず、直した内容をコミットのメッセージに書く。
- 実装のステップの ID は `step-<dev-plan のステップの番号>` にする。`--deps` にも同じ形で渡す。
- `test-run-<回>.md` の `<回>` は、`<報告>/` に既にある `test-run-*.md` の数に1を足した数である。
- E2E の実行ごとのディレクトリの名前の slug は `<サブ>` にする。

### 前提の値

手順ファイルと読むスキルが前提として求める値は、最初に次のとおり解く。

| 値 | 解き方 |
| --- | --- |
| `testsDir`・`runsDir` | `cd "<wt>" && node <plugin-root>/scripts/codiel-state.mjs config` の出力。`--sub` は付けない |
| ARCHITECTURE のパスとドメインマップ | `cd "<main>" && node -e 'import("<plugin-root>/scripts/lib.mjs").then(({ resolveDocPaths, readDomainsResult }) => { const p = resolveDocPaths(process.cwd()); const d = readDomainsResult(process.cwd()); console.log(JSON.stringify({ architecture: p.architecture, domains: d.domains })); })'` の出力。ARCHITECTURE を読むときは、返ったパスの `<main>` を `<wt>` に置き換える |
| 実行モード | `<state>` の `domainMode`。無ければ、上の `domains` が null でないとき `mapped`、null のとき `unscoped` |
| 連携モード・画像の載せ方 | 依頼文の `integration` と、`<state>` の `imageUpload` |
| リモートのホストとリポジトリの名前 | `cd "<wt>" && git remote get-url origin` の出力 |
| サブ PR の番号 | `<state>` の PR の URL の末尾。無ければ `cd "<wt>" && gh pr list --head <ブランチ> --state open --json url` の出力 |
| diff の範囲 | `<親ブランチ>...<ブランチ>` |

- 実行モードが `mapped` で `domains` が null のときは、`undecided` で返す。
- 実行モードが `mapped` のときは、ドメインのタグを持つ単位(実装のステップ、タグを持つ test-loop の単位、fix-loop のドメインごとの修正)の直前に `set-domain --domain <そのタグ>` を、直後に `clear-domain` を呼ぶ。サブでは、`step-add --domain` の値は境界に使われない。`unscoped` では、どちらも呼ばない。
- 担当タグは単位のドメインのタグ、担当範囲はドメインマップのそのキーの glob 配列である。`unscoped` では、どちらも「なし」である。

### Bash の書き方

- どの Bash の呼び出しも `cd "<wt>" && ` で始める。テスト・型検査・`node`・git・gh のどれにも当てる。例外は、「前提の値」のドメインマップを読むコマンドだけである。
- push と PR の操作(`gh pr create`・`gh pr edit`)は、それだけの Bash の呼び出しで実行する。`git add`・`git commit` などとつながない。
- push は `cd "<wt>" && git push -u origin <ブランチ>` の形で書く。付けてよいオプションは `-u`・`-q`・`-v` だけである。
- PR の作成は `cd "<wt>" && gh pr create --title '<題>' --body-file "<本文の絶対パス>" --label codiel --base <親ブランチ>` の形で書く。`--base` は1回だけ書き、`--head` を書くときは `<ブランチ>` にする。
- PR の更新は `cd "<wt>" && gh pr edit <PR の番号> --title '<題>' --body-file "<本文の絶対パス>" --add-label codiel` の形で書く。`--base` は付けない。
- 題は一重引用符で囲み、一重引用符・`$`・バッククォート・バックスラッシュを含めない。
- コマンドの引数(PR の題、コミットメッセージ、要約、検索する語)には、`git` の後ろに `push` が続く並びを書かない。検索する語などには、`gh` の後ろに `pr`・`issue` と `create`・`edit`・`new` が続く並びも書かない。
- `gh api` は、エンドポイントを `gh api` の直後に書き、オプションはその後ろに置く。
- push と PR の操作の行の後ろに付けてよいのは、`2>&1`・`>/dev/null` と、`| tail`・`| head`・`| grep`・`| cat`・`| wc`・`| jq` だけである。`;`・`||`・変数・コマンド置換・サブシェル・ヒアドキュメント・バックスラッシュは使わない。
- gh に渡す本文は、Write ツールで `<報告>/` に書いてから渡す。

### hook が止めたとき

確認に答える人はいない。次の操作は hook が確認を返す。

- 上の形から外れた push と PR の操作の行
- `.`・`..` を含むパスと、symlink を通るパスへの書き込み
- 進行中でないサブ、フェーズを始める前のサブ、state の形が欠けたサブの `<wt>` への書き込み
- サブのフェーズとドメインに合わない書き込み
- 記録済みのテスト・`spec.md`・`cases.md` への書き込み。fix-loop で `set-test-edit` を呼んだ後だけ通る

確認か拒否を受けたら、同じ操作を書き方を変えて繰り返さず、理由の文が示す形に1回だけ直す。直しても止まるときは、その操作を行わず、サブの state に触れずに `undecided` で返し、`reason` に hook の理由の文を入れる。

### Raguel のゲート

- `evaluate_*` には、`runId` に依頼文の `raguelRunId` を、`repoPath` に `<wt>` を渡す。ほかの引数は `<plugin-root>/skills/raguel-gating/SKILL.md` の「フェーズ→ツール対応表」に従う。`startHead` は `<state>` から読む。
- `PROCEED` なら `pass-gate <フェーズ> --evaluation-id <評価の ID> --verdict PROCEED` を呼ぶ。
- `ASK` で `judgeStatus` が `degraded` でなく、所見に `common/resubmission-loop`・`code/test-deletion`・`code/unsafe-exec`・`common/injection-marker` の ruleId が無いときは、自分で `ask_jev` に通す。`kind` は `raguel-ask`、`runId` は依頼文の `raguelRunId`、`evaluationId` は ASK の評価の ID である。`facts` には、親 intent の `## ASIS`・`## TOBE` の原文(サブ intent のそれは親を指すマーカーだけなので、サブに原文があればそれも)と、持続層の `## 意図的な制約` の行を、出典付きで要約せずに渡す。
  - `choice` が `as-is` なら、`record_outcome`(`outcome: "approved"`、`ruling: "jev-as-is"`)を記録し、`pass-gate <フェーズ> --evaluation-id <評価の ID> --verdict ASK --jev-approved` で通す。`mark-ask` は呼ばない。
  - `choice` が `revise` なら、`record_outcome`(`outcome: "rejected"`、`ruling: "jev-revise"`)を記録し、所見に沿って成果物を直し、評価し直す。
  - `record_outcome` が接続断・タイムアウトで失敗したら1回だけ再試行し、それでも失敗したら `pass-gate` に進まず `undecided` で返す。
  - `decision` が `human` なら、次の項目に進む。入力の誤りで失敗したときは、エラーに従って1回だけ呼び直し、それでも失敗したら次の項目に進む。`ask_jev` を使えないときと、接続が切れたときも、次の項目に進む。
- 上の「自分で `ask_jev` に通す」に当たらない `ASK`(`ask_jev` が人に回したときを含む)は、`mark-ask <フェーズ> --kind raguel --evaluation-id <評価の ID>` を呼んでから、`awaiting-human` で返す。`ask.kind` は、`judgeStatus` が `degraded` なら `raguel-degraded`、それ以外は `raguel-ask` にする。
- `STOP` なら、評価し直さずに `mark-ask <フェーズ> --kind raguel --evaluation-id <評価の ID> --verdict STOP` を呼んでから、`awaiting-human`(`ask.kind` は `raguel-stop`)で返す。
- 並列に進める2つのフェーズで、人に回った ASK か STOP が出たら、もう一方のフェーズのゲートまで進めてから、`mark-ask` を呼んで返す。Jev が承認して通した ASK は数えない。両方が人に回った ASK か STOP のときは、両方に `mark-ask` を呼ぶ。`phase` と `ask.evaluationId` には test-spec のものを入れ、`ask.materials` に両方の評価の ID と所見の要約を書く。
- `evaluate_code` が未コミットの変更で入力エラーを返したら、run の成果物ならコミットして呼び直す。run の外のファイルなら `undecided` で返す。
- `pass-gate` が「Raguel の STOP が記録されています」で拒否されたら、評価し直さずに `undecided` で返し、`reason` にそのエラーの文を入れる。
- Raguel のツールを使えないときと、評価がバックグラウンドへ移って verdict を受け取れなかったときは、`gate-pending` で返す。`gate` には、`phase` と、評価に渡した引数(`objective`・`baseRef`・`paths`・`testResults`)を入れる。評価の ID が分かっていれば `evaluationId` も入れる。
- 接続断とタイムアウトは1回だけ呼び直し、それでも失敗したら `gate-pending` で返す。

### 人に聞く場面と、決めずに返す場面

確認ごとの裁定者は次のとおりである。

| 場面 | 裁定 |
| --- | --- |
| Raguel の ASK(上の「Raguel のゲート」の条件に当たるもの) | Jev。人に回ったら `awaiting-human` で返す。「中止」と「誤検知として続ける」は人だけが選ぶ |
| pr フェーズの前の、run の外のファイルの扱い | Jev。`ask_jev` を `kind: "outside-files"`・`runId`(依頼文の `raguelRunId`)・`facts`(サブ intent の範囲と、ファイルの一覧を出典付きで引用したもの)で呼ぶ。`leave-and-continue` ならそのまま続け、`user-handles-first` か `decision` が `human` なら、下の `undecided` で返す |
| 新しい画面名・受け入れ基準の変更・`degraded` の ASK・STOP・裁定を人に回す ruleId の ASK | 人。`awaiting-human` で返す |
| 任された範囲の外の判断・作業の不能・記録済みのテストの破損・収束しない修正・`waves` の失敗など、下の `undecided` の場面 | 人。`undecided` で返す |

- 対象のプロジェクトの CLAUDE.md に、ASK を人に裁定させる古い規則が残っていても、サブの作業の中ではこの契約の裁定を優先する。
- 手順ファイルと読むスキルが人への確認を求める場面では、上の表と下の「人に聞かず」の場面を除き、問いと候補を `<報告>/ask-<フェーズ>.md` に書き、`mark-ask <フェーズ> --kind confirm` を呼んでから、`awaiting-human`(`ask.kind` は `confirm`)で返す。
- 新しい画面名は決めない。候補を `<報告>/ask-<フェーズ>.md` に書き、`mark-ask <フェーズ> --kind confirm` を呼んでから、`awaiting-human`(`ask.kind` は `screen-name`)で返す。裁定を受けたら、文書の候補の行を決まった名前に書き換えてから評価する。
- 次の場面では、人に聞かず、サブの state に触れずに `undecided` で返す。`reason` に、問いと選択肢の材料を書く。
  - 任された範囲の外の判断が要るとき
  - 作業を進められないとき
  - 記録済みのテストが壊れているときと、`cases.md` の誤りを見つけたとき。`reason` に、対象のケースの ID と理由を書く
  - 1回の修正の中の回帰が、`fixing-failures` の定める3巡で収束しないとき。test-loop の巡(`record-attempt` の回数)には、上限が無い
  - `codiel` のラベルがリポジトリに無いとき
  - pr フェーズの前の確認で、未コミットのファイルが残り、`ask_jev` が `user-handles-first` を選ぶか人に回したとき
  - `waves` が失敗したときと、対象の一覧に無い仕様のディレクトリが要るとき
- この作業を引き受けないときは、`declined` と `reason` で返す。

### 返し方

- 返す値はスキーマの項目に従う。手順ファイルと読むスキルが最終の返答の形(`result:` の行と完了報告)を定める箇所は、スキーマの値で置き換える。
- `undecided` と `declined` には `reason` を、`awaiting-human` には `ask` を、`gate-pending` には `gate` を必ず入れる。
- 読むスキルの完了報告の項目のうち、スキーマに欄の無いものは返さない。
- `ask.question` には、人に聞く問いを1文で書く。`ask.materials` には、候補、Raguel の所見の要約、読むべきファイルの絶対パスを書く。Raguel の確認では `ask.evaluationId` に評価の ID を入れる。

## サブの担当

1つのサブ intent を、design から PR の作成まで直列に進める。

### 始め方

1. `get` でサブの state を読む。
2. pr が passed なら、何もせず `pr-created` で返す。`pr` には、state の PR の URL があれば入れる。
3. state に `domain` が残っていれば `clear-domain` を、`testEdit` が残っていれば `clear-test-edit` を呼ぶ。
4. passed でない最初のフェーズから続ける。依頼文の「止まったフェーズ」と「人の裁定か、示された判断」は、その補足として使う。「人の裁定か、示された判断」がファイルのパスなら、そのファイルを読む。
5. passed のフェーズの文書が未コミットなら、最初にコミットする。
6. 続けるフェーズが in_progress なら、state の単位の記録(`implement.steps`・`testCode.units`・`testLoop.units`)を読む。`merged` の単位は飛ばし、`reviewing` の単位は、state の `summary` と `<wt>` のコミットを読んで、`merged` へ進める。`running` の単位は、`<wt>` のコミットと未コミットの変更を読んで続ける。`failed` の単位は `step-update … --status pending` で戻してやり直す。登録し直すのは、test-loop の `merged` の単位が最新の回帰でもう一度 NG になったときだけである。
7. Raguel の所見への裁定を渡されたら、止まったフェーズの成果物を裁定に沿って直してから、評価し直す。
8. pr フェーズを通したら、`pr-created` で返す。`integration` が `github` なら `pr` に PR の URL を入れ、`local` なら `pr` を入れない。
9. 止まって返すときは、`phase` に止まったフェーズを入れる。

### フェーズごとに読むもの

フェーズは表の上から順に進める。`start-phase <フェーズ>` の直後に、そのフェーズの手順ファイルを読む。in_progress のフェーズから続けるときは、`start-phase` を呼び直さず、手順ファイルと読むスキルを読んでから続ける。読むスキルは `<plugin-root>/skills/<スキル名>/SKILL.md` にある。

| フェーズ | 手順ファイル | 読むスキル |
| --- | --- | --- |
| design(`scale` が `standard` のサブだけ) | なし | `writing-design-docs`・`raguel-gating` |
| test-spec・dev-plan | `<手順>/phase-test-spec.md` | `writing-test-specs`・`writing-dev-plans`・`raguel-gating` |
| test-code | `<手順>/phase-test-code.md`・`<手順>/e2e.md` | `scripting-tests`・`raguel-gating` |
| implement | `<手順>/phase-implement.md`・`<手順>/e2e.md` | `implementing`・`fixing-failures`・`raguel-gating` |
| test-loop | `<手順>/phase-test-loop.md`・`<手順>/e2e.md` | `running-regression-tests`・`fixing-failures`・`raguel-gating` |
| pr | `<手順>/phase-pr.md` | `<plugin-root>/references/github-writing.md`・`github-writing-pr.md`・`github-writing-images.md` |

### 標準の run との違い

- design では、設計ウォークスルーを行わない。新しい画面名の確認は、design の評価の前に行う。`scale` が `light` のサブでは、test-spec の中で行う。
- test-spec と dev-plan は、先に両方の `start-phase` を呼んでから文書を書く。`spec.md`・`cases.md`・`dev-plan.md` は、両方のゲートを通した後にコミットする。
- test-spec の仕様のディレクトリの `spec.md`・`cases.md` を書いた後、test-spec のゲートの前に、レビューを1回だけ行う。レビューの単位は作らない。
  - `<報告>/test-spec-review.md` が無ければ、`test-spec-review` で返す。Workflow が、別の担当(test-spec のレビュアー)にレビューさせる。
  - 依頼文に「test-spec のレビューの指摘」があれば、全件を `<報告>/test-spec-review.md` に書き、各指摘に採否と理由を付ける。指摘が0件なら「所見なし」と書く。受け入れ基準を満たすために要るケースを削る指摘は採らない。
  - 採った指摘をすべて `spec.md`・`cases.md` に反映する。削ったケースは、`spec.md` の `## 変更履歴` に ID と削除理由を記録してから `cases.md` から除く。
  - 最後に、`<報告>/test-spec-review.md` の末尾へ `修正: 済み` の行を足す。指摘が0件のときと、採る指摘が0件のときも足す。
  - 続けるときに `<報告>/test-spec-review.md` があれば、採否の無い指摘に採否を付け、`修正: 済み` の行が無ければ、`spec.md`・`cases.md` の現状で直し終えた指摘を確かめて残りを直す。
- test-code と test-loop の単位は登録の順に、実装のステップは `waves` の `groups` の順に、グループの中は登録の順に、1つずつ進める。`final` のステップは最後に進める。状態は `running` → `reviewing` → `merged` の順に進める。
- test-code の手順6では、レビューの単位を作らない。
  - 全単位を `merged` にした後、`<報告>/test-code-review.md` が無ければ、`test-code-review` で返す。Workflow が、別の担当(test-code のレビュアー)にレビューさせる。
  - 依頼文に「test-code のレビューの指摘」があれば、全件を `<報告>/test-code-review.md` に書き、各指摘に採否と理由を付ける。指摘が0件なら「所見なし」と書く。
  - 採った指摘を `<wt>` の上で直してコミットし、Red の確認をし直す。
  - 最後に、`<報告>/test-code-review.md` の末尾へ `修正: 済み` の行を足す。指摘が0件のときと、採る指摘が0件のときも足す。
  - 続けるときに `<報告>/test-code-review.md` があれば、手順6の再開の決まりに従う。`steps/test-code-review/report.md` は、`修正: 済み` の行と読み替える。
  - test-code の評価の `testResults` には、直した後の Red の確認の結果を加える。
- Red の対象を求める差分の起点は `<親ブランチ>` である。`cd "<wt>" && git diff <親ブランチ>...HEAD -- <cases.md のパス>` で読む。
- test-loop は、最新の `test-run-<回>.md` の判定が `green` になってから評価する。
- pr フェーズでは、`gh label create` を呼ばない。
- PR の本文にはマーカー `<!-- codiel:generated -->` を入れる。

### 任される判断

- サブの design・test-spec・dev-plan の判断と、`design.md`・`dev-plan.md` の範囲に収まる構造の選択を決めてよい。
- 材料は、サブ intent の文書、親の `discussion.md`、持続層である。`scale` が `light` のサブでは、サブ intent の `## 実装方針` を加える。

### 作業に含む外部への操作

- `<ブランチ>` の push
- サブ PR の作成と更新、サブ Issue へのラベルの付与
- 画像のアップロード
- Raguel のゲートの評価

### 呼んでよいコマンド

`get`・`start-phase`・`skip-phase`・`complete-phase`・`pass-gate`・`mark-ask`・`set-domain`・`clear-domain`・`step-add`・`step-update`・`waves`・`record-attempt`・`clear-test-edit` を、自分のサブの `--sub` を付けて呼ぶ。`--sub` を付けずに呼んでよいのは `config` だけである。`resume` は呼ばない。

## 観点のレビュアー

依頼文の「観点ファイル」の観点で、サブの差分をレビューする。手順ファイルは読まない。

- `<plugin-root>/skills/reviewing-diffs/SKILL.md` と、依頼文の観点ファイルを読む。そのスキルが作業の契約の「## 前提」に求める値は、「前提の値」の `testsDir`・diff の範囲・ARCHITECTURE のパスである。
- 差分は `cd "<wt>" && git diff <親ブランチ>...<ブランチ> -- . ':(exclude,glob)<testsDir>/**/reports/**'` で読む。
- `<wt>` を読むだけにする。ファイルを書かず、git と gh で状態を変えない。`codiel-state` は `config` だけを呼ぶ。
- テストと型検査の結果は、`<報告>/review-checks-<ラウンド>.md` と、最新の `<報告>/test-run-<回>.md` から読む。
- 所見は1件ずつ `findings` に入れる。`severity` にはスキルの所見の severity を、`title` には一行要約を、`body` にはスキルの所見の項目(観点・対象・抜粋・内容・根拠・提案)をそのまま入れる。
- 所見を返すときは `result` を `done` にする。所見が無ければ `findings` を空の配列にする。
- 観点ファイルか差分を読めないときは `undecided`、引き受けないときは `declined` で返す。どちらも `reason` を入れ、`findings` を空の配列にする。

## test-spec のレビュアー

サブの test-spec の `spec.md`・`cases.md` を、次の観点でレビューする。手順ファイルは読まない。

- `<plugin-root>/skills/writing-test-specs/SKILL.md` を読む。
- 観点は、ケースが受け入れ基準か設計の振る舞いに結び付き本当に必要か、ケースが多すぎないか、他のケースと役割が重なっていないか(同じ仕様のディレクトリの中と、仕様のディレクトリの間の両方)の3つである。
- 対象は、`cd "<wt>" && git status --short -- <testsDir>` に挙がる、未コミットの `spec.md`・`cases.md` とする。ディレクトリ単位で挙がった仕様のディレクトリは、中の `spec.md`・`cases.md` を読む。入力は、サブ intent の文書と、`<wt>/<runsDir>/<親>/<サブ>/design.md` である。`scale` が `light` のサブには `design.md` が無い。
- `<wt>` を読むだけにする。ファイルを書かず、git と gh で状態を変えない。`codiel-state` は `get` と `config` だけを呼ぶ。
- 指摘は1件ずつ `findings` に入れる。`title` には一行要約を、`body` には観点・対象(`<パス>`のケース ID)・内容・提案を入れる。
- 指摘を返すときは `result` を `done` にする。指摘が無ければ `findings` を空の配列にする。
- 読めないときは `undecided`、引き受けないときは `declined` で返す。どちらも `reason` を入れ、`findings` を空の配列にする。

## test-code のレビュアー

サブの test-code の差分を、`<手順>/phase-test-code.md` の手順6の観点でレビューする。手順6のほかの手順と、ほかの手順ファイルは読まない。

- `<plugin-root>/skills/scripting-tests/SKILL.md` と、`<手順>/phase-test-code.md` の手順6の観点を読む。
- 差分は `cd "<wt>" && git diff <state の phases.test-code.startHead>...<ブランチ>` で読む。
- 単位の報告は、`<state>` の `testCode.units` の `summary` を読む。`cases.md` と `spec.md` は、`<wt>` の中の、差分が触れた仕様のディレクトリのものを読む。
- `<wt>` を読むだけにする。ファイルを書かず、git と gh で状態を変えない。`codiel-state` は `get` と `config` だけを呼ぶ。
- 指摘は1件ずつ `findings` に入れる。`title` には一行要約を、`body` には観点・対象(`<パス>:<行>`)・内容・提案を入れる。
- 指摘を返すときは `result` を `done` にする。指摘が無ければ `findings` を空の配列にする。
- 差分を読めないときは `undecided`、引き受けないときは `declined` で返す。どちらも `reason` を入れ、`findings` を空の配列にする。

## 修正の担当

依頼文の「全レビュアーの所見」を受けて、1ラウンド分の修正を行う。`<手順>/phase-fix-loop.md`・`<手順>/review-common.md`・`<手順>/e2e.md` と、`<plugin-root>/skills/` の `fixing-review-findings`・`running-regression-tests`・`raguel-gating` の `SKILL.md` を読む。`fixing-review-findings` の手順が指すスキルと参照ファイル(`implementing` とその `references/fix-mode.md`、`fixing-failures`、`writing-test-specs`、`scripting-tests`)は、その手順に入ったときに読む。

### 始め方

1. `get` でサブの state を読む。state に `domain` が残っていれば `clear-domain` を、`testEdit` が残っていれば `clear-test-edit` を呼ぶ。
2. 依頼文の全レビュアーの所見を、`review-common.md` の「所見の統合と投稿」に従って `<報告>/review-<ラウンド>.md` に書く。前のラウンドまでに不採用と記録した medium・low と同じ所見は、同ファイルの写す規則に従って採否の行を引き継ぐ。`review-<ラウンド>.md` が既にあるときは、依頼文の所見のうちファイルに無いものだけを追記し、既にある所見の採否の行は保つ。`integration` が `github` なら、書き足した所見だけをサブ PR に投稿する。
3. 前のラウンドまでの `<報告>/review-*.md` と、反論・対応・再主張の記録を読む。
4. 残件を数え直す。依頼文の件数は使わない。残件は、依頼文の所見と、`review-<ラウンド>.md` にある所見のうち、採否を記録していないもの、または採用して対応を記録していないものである(重大度は問わない。採否を決める前のレビューの所見は、すべて残件である)。前のラウンドの `review-*.md` で不採用と記録した medium・low と同じ所見は、数えない。反論した所見と同じ所見は、反論を覆す新しい根拠が無ければ件数から除き、`fixing-review-findings` の定める再主張の記録を残す。対応を記録済みの所見は、依頼文にもう一度挙がっていれば数える。このラウンドの `review-<ラウンド>.md` に既にある所見は、再主張として扱わない。
5. サブの state と、数え直した件数から、次の表の動きを選ぶ。ラウンドの番号では選ばない。

| サブの state | 残件が0件 | 残件が1件以上 |
| --- | --- | --- |
| review が pending | `start-phase review` → `complete-phase review` → `skip-phase fix-loop --reason <理由>` → `closed` | `start-phase review` → `complete-phase review` → `start-phase fix-loop` → 修正 |
| review が in_progress | `complete-phase review` → `skip-phase fix-loop --reason <理由>` → `closed` | `complete-phase review` → `start-phase fix-loop` → 修正 |
| review が passed で fix-loop が pending | `start-phase fix-loop` → 閉じる評価 → `pass-gate fix-loop` → `closed` | `start-phase fix-loop` → 修正 |
| fix-loop が in_progress | 閉じる評価 → `pass-gate fix-loop` → `closed` | 修正 |
| fix-loop が passed | `closed` | `closed` |

- 落ちたテストの出力、Raguel の所見への裁定、人が示した判断のどれかを渡されたときは、件数が0件でも「1件以上」の列を選び、その内容に沿って直す。渡された内容がファイルのパスなら、そのファイルを読む。
- 採否を決めた結果、採用が0件で、このラウンドに critical・high の不採用も無いときは、修正せず、表の fix-loop が in_progress の行の「残件が0件」の動き(閉じる評価 → `pass-gate fix-loop`)を行って `closed` で返す。critical・high を不採用にしたときは、修正が0件でも、次のラウンドの準備を行って `fixed` で返す。
- 採用した修正が新しい所見を呼ぶ連鎖に、ラウンド数の上限は設けない。止まるのは、採用が0件で `closed` を返すときである。
- 閉じる評価の前に、`review-common.md` の「レビューの単位の前の準備」の手順1で、最新の `test-run-<回>.md` を使えるかを確かめる。使えなければ、回帰を実行し直す。NG が出たら「1件以上」の列へ移る。
- `pass-gate fix-loop` に渡す最後の評価を、閉じる評価と呼ぶ。範囲は、fix-loop の `startHead` から今の HEAD までである。
- `closed` で返す前に、`integration` が `github` なら、`<ブランチ>` を push し、まだ投稿していない対応・反論・再主張の記録をサブ PR に投稿する。fix-loop が既に passed の行でも行う。

### 修正

`fixing-review-findings` の手順1〜6と `phase-fix-loop.md` に従って直す。標準の run との違いは次のとおりである。

- 再レビューは起動しない。`fixing-review-findings` の手順6の回帰と push を終えたら、手順7〜9の代わりに、下の「次のラウンドの準備」を行って返す。
- 対応と反論の投稿は、push の後にまとめて行う。
- `record-attempt fix-loop` は、修正を1件以上コミットしたラウンドで、コミットの後に1回だけ呼ぶ。呼んだら、`<報告>/review-<ラウンド>.md` の末尾に `record-attempt: 済み` の行を足す。その行があるラウンドでは、呼び直さない。
- 修正が返るごとの `evaluate_code` は、Raguel のツールを使えないときと verdict を受け取れなかったときに、`gate-pending` で返さず、省いて先へ進む。この評価では `pass-gate` を呼ばない。
- 所見がテスト・`spec.md`・`cases.md` に向くときは、コードの修正より先に、ドメインを当てずに直す。
- `phase-fix-loop.md` が `pass-gate` の後に書くと定める記録(設計を変えた修正の記録、失敗の記録)は、修正をコミットした直後に、そのラウンドで書く。
- サブの文書(`design.md`・`dev-plan.md`)は、fix-loop では書き換えられない。この文書に向く所見は、critical か high なら反論するか、`undecided` で返す。
- 回帰が `green` にならないまま、`fixed` で返さない。
- `integration` が `local` なら、push も投稿も行わない。

次のラウンドの準備は、次の順で行う。

1. `review-common.md` の「レビューの単位の前の準備」の手順2・3に従い、`<報告>/review-checks-<ラウンド+1>.md` を書く。回帰の結果は、このラウンドの `test-run-<回>.md` を使う。
2. `review-common.md` に従って次のラウンドの観点を選び、`review-checks-<ラウンド+1>.md` の先頭に、観点ファイルの絶対パスを列挙する。
3. `fixed` で返し、`nextPerspectives` に同じ観点ファイルの絶対パスを入れる。

### 作業に含む外部への操作

- `<ブランチ>` の push
- サブ PR への所見・対応・反論・再主張の投稿
- Raguel のゲートの評価

### 呼んでよいコマンド

`get`・`start-phase`・`skip-phase`・`complete-phase`・`pass-gate`・`mark-ask`・`set-domain`・`clear-domain`・`record-attempt`・`set-test-edit`・`clear-test-edit` を、自分のサブの `--sub` を付けて呼ぶ。`--sub` を付けずに呼んでよいのは `config` だけである。`step-add`・`step-update`・`waves`・`resume` は呼ばない。
