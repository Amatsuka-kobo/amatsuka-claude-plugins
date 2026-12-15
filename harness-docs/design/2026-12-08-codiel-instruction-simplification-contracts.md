# codiel の指示層の簡素化 付録: 変えてはいけない契約

設計書 `2026-12-08-codiel-instruction-simplification-design.md` の付録で、A〜F の6つの表からなる。2026-12-08 の dev(59e4b9a8)を3件の探索で調べた。パスは `plugins/codiel/` からの相対で書き、`OR` は `skills/orchestrating-runs/SKILL.md`、`RG` は `skills/raguel-gating/SKILL.md`、`CI` は `skills/capturing-intent/SKILL.md`、`IH` は `skills/initializing-harness/SKILL.md`、`IF` は `references/intent-format.md` を指す。行番号は調査時点のものである。

書き換えでは、表の内容を言い回しを変えて残してよい。名前・見出し・キー・判定語・コマンドの形・選択肢の文言・state と CLI の識別子は文字どおり残す。

## A. 成果物のパスと書式は文字どおり残す

実行時の機械の検査は、ファイルの置き場・存在・空でないこと・マーカー・フェーズ・HEAD までしか見ない。見出し名・項目名・表の列・判定語は、本文だけが守っている。

| ID | 契約 | 定義箇所 |
| --- | --- | --- |
| A1 | `agenda.md` は `# agenda: `、冒頭の `## 合意済みとして継承`、`## 論点 N: ` と各論点の `- 背景:`・`- 選択肢A:`・`- 推奨:`。`agenda.md`・`discussion.md`・`design.md`・`dev-plan.md` の置き場は `<runsDir>/<slug>/` で try で分けない | `skills/preparing-design-agendas/SKILL.md:37-51,70-75`、OR:261-262 |
| A2 | `discussion.md` は `# discussion:`、`## 論点 N:`、`- 状態: 決定 \| 未決`・`- 決定:`・`- 理由:`・`- 却下案:`。論点が無いときは「論点なし」と根拠。再開の判定は「論点なし」の記録を探す | `skills/facilitating-design-discussions/SKILL.md:55-64,70-75` |
| A3 | `design.md` の見出しと順序: `# design:`・`## 目的`・`## 方針`・`## 変更対象`・`## 影響を受ける機能単位`・`## データ・API の変更`・`## リスクと可逆性` | `skills/writing-design-docs/SKILL.md:48-81` |
| A4 | 影響を受ける機能単位の行は `` `units/<repoRoot 相対>` ``・`` `e2e/frontend/<画面名>` ``・`` `e2e/backend/<API のルートパス>` ``。名前が未定の画面は `(候補: <a> / <b> / <c>)`。候補が残る間は `evaluate_design` に進まずウォークスルーで決める | `skills/writing-design-docs/SKILL.md:68-89`、`skills/facilitating-design-discussions/SKILL.md:98`、`skills/facilitating-design-discussions/references/design-walkthrough.md:3-17` |
| A5 | `dev-plan.md` は先頭に `## 環境準備` と `## 生成物`(`- 方式:`・`- 生成コマンド:`・`- 生成物のパス:`・`- 根拠(規約の出所):`)。Step は `## Step N: 名称 [domain: x]` で `- 触るファイル:`・`- 前提ステップ:`・`- 内容:`・`- 通すテスト:`・`- 完了条件:`・`- 検証コマンド:`。番号は1からの連番、各 Step は単一ドメイン。生成物の方式 a/b。lockfile ごとの既定のインストールコマンド表は書式ではないので、worktree の準備の正本1か所へ移してよい。Raguel の `plan/max-steps` は `## Step N` の見出しを数える | `skills/writing-dev-plans/SKILL.md:62-118`、`raguel-mcp/src/rules/plan/maxSteps.ts:14` |
| A6 | 仕様のディレクトリの ID は `units/`・`e2e/frontend/`・`e2e/backend/`・`e2e/cli/` の前置。画面名とコマンド名は英小文字ケバブ、API のパスパラメータは `{id}`、ルート `/` は `e2e/backend/_root/`、HTTP メソッドを含めない | `skills/writing-test-specs/SKILL.md:20-39` |
| A7 | `spec.md` の frontmatter は `parallel`(真偽値)と `tests`(repoRoot 相対のパスの列。ブロック列か1行の `[a, b]`)。`tests` は test-code が書き、test-spec は既存値を保つ。本文は `# spec: <ID>`・`## 概要`・`## 振る舞い`・`## 受け入れ基準との対応`・`## 変更履歴` | `skills/writing-test-specs/SKILL.md:93-124`、`skills/scripting-tests/SKILL.md:48-49` |
| A8 | `cases.md` は表 `\| ID \| 前提 \| 操作 \| 期待結果 \|`。ID は `case-NNN`(3桁ゼロ埋め、既存の最大値の次から)。テスト名にケース ID を含める | `skills/writing-test-specs/SKILL.md:126-136` |
| A9 | `review-<m>.md` の所見は `### [critical\|high\|medium\|low] <要約>` の後に `- 観点:`・`- 対象:`・`- 抜粋:`・`- 内容:`・`- 根拠:`・`- 提案:`。所見ゼロは「所見なし」 | `skills/reviewing-diffs/SKILL.md:42-69`、`skills/orchestrating-runs/references/review-common.md:32-42` |
| A10 | 所見への追記 `→ フォローアップ: #<N>` と PR コメントの URL。反論 `反論: <技術的根拠>`、対応 `対応: <commit hash>`。local モードでは、所見に intent 草案のパスを追記し、再開時の判定に使う | `skills/filing-followup-issues/references/local-mode.md:6,18`、`skills/filing-followup-issues/SKILL.md:41-45,76-82`、`skills/fixing-review-findings/SKILL.md:84-107` |
| A11 | 回帰レポートの見出し: `## サマリ`・`## ケース別結果`(`### <ケース ID>: <判定 OK\|NG\|broken\|環境の失敗>`)・`## E2E のレポート`・`## test コマンドの結果`・`## 実行し直し`・`## 判定`。判定語は green・red・broken | `skills/running-regression-tests/SKILL.md:36-97` |
| A12 | レポートの置き場: run では `.codiel/runs/<slug>/try-<n>/reports/test-run-<n>.md`、`/codiel:test` では `.codiel/reports/test-run-<日時>.md` と `.codiel/reports/test-run-<日時>/<ID>/` | `skills/running-regression-tests/SKILL.md:16-24`、`commands/test.md:20-24` |
| A13 | 報告の1行目 `result: done \| undecided \| declined` と、スキルごとの完了報告の項目 | OR:325-380、`skills/implementing/SKILL.md:59-73` ほか作業者のスキル |
| A14 | コミット件名 `codiel(<phase>): <要約> (<slug> try-<n>)`。整理は `<内容> の整理`。派生に `codiel(intent):`・`codiel(carry-over):`・`codiel(init): ハーネスを初期化する` など。finalize は `codiel(intent-sync):` を前方一致で探す | OR:248、`skills/implementing/SKILL.md:47-57`、`skills/orchestrating-runs/references/phase-finalize.md:22,32` |
| A15 | `steps/intent-sync/report.md` の行キー `写し:`・`改訂:`・`削除:`・`見送り:`・`書かずに終えた矛盾:`・`違反:`・`取り込み:`・`設計資料:` | `skills/syncing-intents/references/persistent-layer.md` の「report.md の形」と「再開」、`design-docs.md:62` |
| A16 | `.codiel/runs/<slug>/try-<n>/` の中の名前: `waits/<id>.md`、`steps/<名前>/{brief,report,task-review-<回>}.md`、`reports/{test-run-<n>,review-<m>,review-checks-<m>,failure-records,fix-decisions,pr-body,review-body-<m>,review-comment-<連番>,issue-<連番>,followup-<連番>,rebuttal-<連番>,resolution-<連番>,restatement-<連番>}.md`。連番は try の通し番号。どれもコミットしない | `skills/orchestrating-runs/references/delegation-env.md:54-70`、OR §3(`waits/`)、`skills/fixing-review-findings/SKILL.md:21-39` |
| A17 | 失敗の記録(`# 失敗の記録(<slug> try-<n>)`、`### <タイトル>` と date・run・task・mistake・cause・countermeasure、`- 由来: incident`、`- 写し先: <領域ファイル>(<slug>, <コミット SHA>)` か `写さない(<理由>)`)と修正判断(`# 修正判断(<slug> try-<n>)`、`\| <論点> \| <決定> \| <理由> \|`) | `skills/orchestrating-runs/references/failure-records.md:5-70`、`phase-fix-loop.md:22-25` |
| A18 | intent 文書と intent-issue と領域ファイルと設計資料の書式の全体 | IF の全体(変えたら `docs/format-change-checklist.md` を追随させる) |
| A19 | intent の `## 変更履歴` の行(日付 / セクション / 内容 / 承認の経路)、`## 合意済み事項` の表 `論点 \| 決定 \| 理由`。原文のセクション `## ASIS`・`## TOBE` は書き換えない(違反の確認の追記だけが例外) | `skills/syncing-intents/SKILL.md:20-52`、`persistent-layer.md` の「古い記述の洗い出し」 |
| A20 | 設計資料の種別6つ(`data-model.md`・`api.md`・`screen-flow.md`・`architecture.md`・`sequence.md`・`nfr.md`)と、`basicDesignDir` の下にあるときの置き場の切り替え表。他プラグインの名前(`basic-design`)は書かず、成果物の形式で書く | `skills/syncing-intents/references/design-docs.md:19-54` |
| A21 | local モードの intent 草案(`status: proposed`、`run` は空、`## ASIS`・`## TOBE` は見出しと `<!-- codiel:unrecorded -->` だけ) | `skills/filing-followup-issues/references/local-mode.md:11-16` |
| A22 | ISSUE_TEMPLATE と PR テンプレートの探索順、埋められない項目の書き方、同意のチェックボックスを付けないこと、テンプレートが無いときの既定の書式 | `skills/filing-followup-issues/references/issue-template.md`、`skills/orchestrating-runs/references/phase-pr.md:7-42` |
| A23 | E2E のレポート(`summary.md`・`failure.md` の見出しと項目、結果の5値、ディレクトリ名 `<日時>-<slug>-try<n>`) | `references/e2e-report-format.md` |
| A24 | GitHub への投稿の本文は Write で `reports/` に別名で書き、別の Bash 呼び出しで `--body-file` に渡す。1回の Bash に1件 | `references/github-writing.md:23-25` |
| A25 | `.codiel/config.json`(`testsDir`・`runsDir`・`raguel`)のキーと、`raguel` のマージ規則と移行の規則 | IH:73-110 |
| A26 | `CLAUDE.md` の `## Codiel` は `CLAUDE.example.md` と一致させ、IH の比較コマンドで確かめる | IH:41-51,127-135 |

## B. hook とスクリプトの強制は、拒否のメッセージで本文の扱いが決まる

「本文から削ってよい」は、拒否のメッセージが次に取る行動を示すものである。「本文に残す」は、確認を求めるだけで行動を返さないもの、または強制が本文より狭いものである。

| ID | 強制 | 実装 | 本文の扱い |
| --- | --- | --- | --- |
| B1 | `state.json` の Edit・Write とシェルでの書き込みを拒否する | `src/hooks/guard-write.ts:248-269`、`guard-bash.ts:730-1001` | 「state は `codiel-state` で変える」を1文残す。禁止の言い直しは削ってよい |
| B2 | run の間、`.codiel/config.json`・`RAGUEL_CONFIG`・casesDir への書き込みを拒否する | `guard-write.ts:192-231`、`guard-bash.ts:1052-1169` | 本文から削ってよい。設定の変更を run の外で行う運用は残す |
| B3 | `rm -rf` の絶対パス・`curl \| sh`・force push・main への push を拒否する | `guard-bash.ts:105-160,1186-1199` | 本文に言い直しは無い。`phase-finalize.md:20` の回避策は残す |
| B4 | `gh issue create` は triage だけ、`gh pr create` は pr かつ test-loop の合格の後だけ | `guard-bash.ts:1222-1231`、`lib.ts:46-59` | 本文から削ってよい。`gh api` での作成は検査されないので、作成の時点の割り当ては残す |
| B5 | `git push` は pr・fix-loop・triage・finalize で、test-loop の合格の後だけ | `guard-bash.ts:1232-1240` | 本文から削ってよい。push する義務は残す |
| B6 | run の間の gh 投稿にマーカー `<!-- codiel:generated -->`、`--fill`・`-T`・`--web`・`--body-file -` の拒否、本文付きの投稿は1コマンド1件 | `guard-bash.ts:170-727`、`guard-github-mcp.ts` | マーカーを付けることと A24 は残す。拒否の言い直しは削ってよい。`--body` で渡したときマーカーが本文の中にあるかは検査されない |
| B7 | run の PR に `--label codiel`、GitHub MCP の PR 作成は常に拒否 | `guard-bash.ts:546-551`、`guard-github-mcp.ts:47-52` | 本文から削ってよい。ラベルを用意する質問(付録 C)は残す |
| B8 | active の run で待ちが無いと停止を block し、次のコマンドを示す | `src/hooks/stop-guard.ts` | 本文から削ってよい。待ちの記録の仕方は残す |
| B9 | フェーズごとの書き込み先(`docs/intents/**` は intent-sync など、文書フェーズのコード領域、コード系フェーズの run 文書、pr 以降の書き込み) | `guard-write.ts:344-428,517-519` | 本文に残す。確認を求めるだけで行動を返さない |
| B10 | テストの保護: implement・test-loop・fix-loop で `spec.md`・`cases.md`・`tests` に記録したテストへの書き込みを止める。fix-loop の `set-test-edit` の間は外れる | `guard-write.ts:38-43,386-410` | 本文に残す。carry-over と test-code、未記録のテスト、Bash での書き込みは検査されず、メッセージは `set-test-edit` を示さない |
| B11 | ドメイン境界: carry-over・test-code・implement・test-loop・fix-loop で、担当ドメインの glob の外への書き込みを止める | `guard-write.ts:429-514` | 本文に残す。`set-domain` を呼ぶ単位の記述を、carry-over を加えた4フェーズに直す(設計書 §3.4) |
| B12 | `awaiting_human` の間は guard-write のフェーズ制御が外れる | `guard-write.ts:308` | 本文に残す。成果物を直す前に `resume` する理由になる |
| B13 | `codiel-state` の各コマンドの検査(init・get・start-phase・skip-phase・pass-gate・complete-phase・mark-ask・stop・resume・close・finalize・record-attempt・record-outcome・set-integration・set-domain・clear-domain・wait-add・wait-done・wait-clear・step-add・step-update・waves・set-test-edit・clear-test-edit・config・gitignore) | `src/codiel-state.ts:873-1735`、`raguel-records.ts:398-469` | 失敗のメッセージが行動を示すもの(pass-gate の STOP・verdict・HEAD、step-update の `--report`)は言い直しを削ってよい。「前フェーズが未完了」「遷移できない」のように状態だけを述べるものは、正しい呼び方を本文に残す |
| B14 | Raguel MCP の入力の検査(phase とツールの対応、未コミットの変更、`paths` 1〜50件、`record_outcome` の組み合わせ、設定の不変条件) | `raguel-mcp/src/core/*`、`subject/*`、`tools/recordOutcome.ts` | 入力の誤りはメッセージが直し方を示すので、言い直しは削ってよい。`repoPath` を渡さないことと、`paths` を code 系で渡さないことは残す |

強制が及ばず、本文だけが守る規則は次のとおりである。すべて残す。

- `codiel-state` を並列の Bash で呼ばない(state にロックが無い)。
- 作業者は `codiel-state` を呼ばない。`record-attempt` はオーケストレーターだけが呼ぶ。
- 人の裁定を AI が代わりに作らない。`record_outcome` の記録の作り手は検査されず、`init --human-approved` と `stop --abandon-waits` もフラグだけで通る。
- `.codiel/runs/` 配下と投稿の本文ファイルをコミットしない。
- 報告と待ちの返答は要約せずに書く(`step-update` と `wait-done` はファイルの存在しか見ない)。

## C. スクリプト・MCP の呼び出し形とユーザーへの聞き方

呼び出しの形は文字どおり残す。

このセクションの呼び出しの場所の列挙は、呼び出しを残すならこの形で書くという契約である。その場所に残すことは求めない(重複の扱いは設計書 §5)。

- `node <plugin-root>/scripts/codiel-state.mjs <command> [引数...] --slug <slug>` と、各コマンドの引数。書かれている場所は OR・RG・CI・IH、`orchestrating-runs/references/*.md`、`capturing-intent/references/active-run-check.md`、`raguel-gating/references/outcome-sync.md`、`fixing-review-findings/SKILL.md:52-80`(`set-test-edit`・`clear-test-edit`・`record-attempt`・`pass-gate`)である。`config` は `{testsDir,runsDir}` を、`gitignore` は `{path,required,missing}` を返す。
- `node <plugin-root>/scripts/check-intent-env.mjs` の出力キー(`isGitRepo`・`repoRoot`・`remoteHost`・`repoSlug`・`ghInstalled`・`ghAuthenticated`・`ghAttachSupported`・`templates`・`blankIssuesEnabled`・`configWarnings`・`projectDocs.*`・`existingIntents`・`contextDocs` など)。
- OR §0 の `node -e` で `<plugin-root>/scripts/lib.mjs` の `resolveDocPaths`・`readDomainsResult` を読む形。
- `bash <plugin-root>/scripts/install-harness.sh`。
- `mcp__plugin_codiel_raguel__{evaluate_decision,evaluate_code,evaluate_design,evaluate_plan,record_outcome}` と引数(`runId` は `state.raguelRunId`、`phase`、`objective`、`baseRef`、`paths`、`testResults`、`evaluationId`・`outcome`・`ruling`・`notes`)。
- gh-utility の `issue-craft` の持ち込みモードの固定開始句 `持ち込みモード: 以下の完成済み本文で起票`(`references/handoff-contract.md`)。
- `stop --reason` と `close --reason` の値: `raguel-stop`・`commit-failed`・`intent-updated`・`migrate`・`ask-aborted`・`raguel-unavailable`・`raguel-degraded`・`intent-only`。`raguel-stop` は `init` が、ほかは再開の手順が分岐に使う。`src/hooks/stop-guard.ts` は `commit-failed`・`intent-only` を案内の文に出す。
- 本文が値を読んで分岐する state と CLI の識別子: state のフィールド `startHead`・`passedHead`・`baseBranch`・`domainMode`・`askKind`・`stopReason`・`humanApproved`・`testEdit`・`scale`・`attempts`・`imageUpload`・`knowledgeTarget`・`integration`・`raguelRunId`、step の状態 `pending`・`running`・`reviewing`・`merged`・`failed`、`readDomainsResult` の `unreadable` の値 `architecture_missing`・`block_missing`・`invalid_json`・`invalid_shape`・`read_error`・`outside_root`、`init` のフラグ `--integration`・`--scale`・`--knowledge-target`・`--image-upload`・`--domain-mode` とその値。言い換えずに書く。
- OR §3 の作業の契約と brief の見出しと前提のキー(「作業内容」「任せる判断」「読むスキル」「観点ファイル」「入力ファイル」「出力ファイル」「前提」「前フェーズの申し送り」「書いてよい範囲」「完了の条件」「返し方」、「diff の範囲」「testsDir」「実行モード」「担当タグ」「担当範囲」「引き継いだ実装あり」「## 環境準備」など)。作業者のスキルはこの名前で値を探すので、G1 と G2 の両方で同じ名前を使う。
- 待ちの id の形: 委譲は `<フェーズ>-<要素>-<回>`、ゲートは `gate-<フェーズ>-<回>`、`/codiel:test` は `adhoc-` で始める。
- worktree のパス `.codiel/worktrees/<slug>/<名前>` とブランチ名 `codiel/<slug>-try-<n>-<名前>`。単位の名前 `step-<k>`・`test-code-<k>`・`test-loop-<k>`。

ユーザーへの聞き方は、選択肢の文言を変えずに残す。代理回答の規則(`.claude/skills/codiel-ab/assets/answers.json`)が文言を正規表現で引いている。このパスは計測のツールのものであり、指示層に書き写さない。

- 選択式の質問は AskUserQuestion で聞く。代理回答は AskUserQuestion の呼び出しにだけ働く。
- run がある間の確認は `mark-ask <phase> --kind confirm` の後に聞き、答えを得たら `resume` する。run を作る前と、`init` から `start-phase intent` までは `mark-ask` を使わない。
- ASK は「修正して再提出」「このまま承認」「中止」、STOP は「誤検知として続ける」「妥当として止める」、degraded は「再評価」「そのまま承認」「止める」、Raguel の不通は「再試行」「時間を置いて続行」「中止」(RG:48,116-186)。
- 委譲先が決めずに返したときは「判断か対応を示して続ける」「委譲先を変えて続ける」「中止」(OR:415-429)。
- carry-over の ASK は「承認して続ける(findings を後のフェーズへ申し送る)」「修正して再提出」「中止」、STOP は「修正して再提出」「止める」(`orchestrating-runs/references/phase-carry-over.md:7,8,16`。今の「stop」は設計書 §3.4 で直す)。
- `codiel` ラベルは「作る(推奨)」「自分で用意してから続ける」「中止」(`phase-pr.md:22-26`)。
- 推奨の選択肢を先頭に置き、ラベルの末尾に「(推奨)」を付ける。
- 代理回答の規則が順番と文言で答えを決める質問: OR:278-279 の pr の前の質問(「残したまま pr を続ける(PR には入らない)」が先頭、「ユーザーが自分で扱ってから続ける」が次)、CI:150 のラベルの質問(「作る(推奨)」「作らない」)。選択肢の順番も変えない。
- 代理回答の規則が引く文言: 承認ゲートの「軽量」と「終える」「続行」(CI:135-136)、「このまま承認」「そのまま承認」「妥当として止める」、「残りの論点をすべて推奨案で進める」、triage の「見送」「intent 草案」、discuss の「design へ進」、「仕様の名前」、画面名の質問の `e2e/<種別>/<`。このうち「仕様の名前」と `e2e/<種別>/<` はモデルが作る質問文に当てる規則で、本文には無いので grep の対象にしない。
- intent の聞き取りの手順(1問ずつ、承認ゲートの3項目、言語の確認、未コミットの変更の3択、active な run の整理)は CI と `skills/capturing-intent/references/*.md` の質問をそのまま残す。
- initializing-harness は、承認を聞く前に承認する対象を応答の本文に出し、変更ごとに承認を得る。

## D. 名前と見出しで引かれる箇所は、引く側と一緒にしか変えられない

このセクションの項目は2種類ある。コード・テスト・外部のチェックリスト・計測のツールが引く名前は、文字どおり残す。指示層の中の相互参照(「手順4-5」のような番号や見出し名)は、同じグループの改修で参照する側を揃えれば、変えてよい。

- 各スキルの frontmatter の `name` は、OR のフェーズ進行表・`commands/*.md`・`orchestrating-runs/references/*.md`・`docs/DESIGN.md`・`docs/skill-flowcharts.md` から文字列で引かれる。`description` は変えない。
- §番号と見出しで引かれる箇所: OR の §0・§1・§2・§2.1・§2.4・§3・§4・「フェーズ進行表」・「手順ファイルと読む時点」、CI の手順0・手順1・手順5の (2)・(6)(`src/hooks/stop-guard.ts:25` のメッセージも引く)、RG の裁定 A・B・ASK・STOP の手順と「フェーズ→ツール対応表」、`implementing` の「完了報告」と手順4-5、`scripting-tests` の「既存のテストの整理」・「書いた後の整理」、`fixing-review-findings` の本文の語「反論済み一覧」、`facilitating-design-discussions` の「設計ウォークスルー」・「中断再開」、`persistent-layer.md` の「再開」、`failure-records.md` の「持続層への写し」、`delegation-env.md` の「並列に進める場合」、IF の各見出し、`references/github-writing*.md`、`references/e2e-report-format.md` の「作業者が返す項目」。
- ファイル名が照合キーのもの: `skills/reviewing-diffs/references/` の7観点(frontend・backend・data・doc・security・infra・generic)、`skills/implementing/references/{frontend,backend,data,infra}.md`(ドメインタグと同名)。implementing の4つは、設計書 §3.1 の条件で廃止してよい。
- コードが引く見出し: `src/codiel-state.ts:927` の「orchestrating-runs の §1」、`src/hooks/stop-guard.ts:25` の「capturing-intent の手順 5 の (6)」。
- Raguel との契約(`docs/format-change-checklist.md` の「Raguel との契約」): RG のフェーズ→ツール対応表と `phase`・`baseRef`・`paths` の渡し方は、`docs/raguel-contract.md` と揃っている。表の中身を言い換えない。ただし RG:67 の他プラグイン名の言い換え(設計書 §3.4)は除く。`docs/raguel-contract.md` はこの語を持たない。
- グループをまたいで引かれている箇所: `orchestrating-runs/references/review-common.md:21` が読む回帰レポートの `## サマリ` の `- 実行時の HEAD:`(`running-regression-tests`)、OR:250-251 の「facilitating-design-discussions のチェックリスト 8」、`orchestrating-runs/references/resume.md:27` の「persistent-layer.md の手順 5」、`orchestrating-runs/references/resume.md:34,36,37` の「syncing-intents の手順 1」「手順 2〜5」「手順 7」、`orchestrating-runs/references/failure-records.md:42` の「persistent-layer.md の手順 3」、`orchestrating-runs/references/phase-test-code.md:15` の scripting-tests の「既存のテストの整理」「書いた後の整理」、`fixing-review-findings/SKILL.md:86` の「review-common.md の『所見の統合と投稿』」。
- 再開や他の手順が検索する語: `設計資料:`・`取り込み:`・`## 実行し直し`・「論点なし」・`→ フォローアップ: #N`・`result:`・コミット件名の接頭辞。
- 開発時の検査が引く語: `tools/codiel_ab.py:575-578` が数える `review-<m>.md` の `### [<重大度>]` の見出し。`.claude/skills/codiel-ab/assets/contracts.json` の5件(コミット件名、`(候補:`、`## Step N: ... [domain: ...]`、`spec.md` の `tests:`、green・red・broken)。
- metatron のテスト(`plugins/metatron/src/__test__/section-reference-inventory.test.ts`)が引く語。登録簿は `plugins/metatron/src/fixtures/section-reference-inventory.json` である。
  - `commands/init.md` と IH は「ARCHITECTURE」への言及だけが登録されている。言及を消さない。この2つでは「ARCHITECTURE」の後に見出しの語を書かない。
  - OR と `skills/reviewing-diffs/references/doc.md` は「ARCHITECTURE」と「ドメインマップ」の両方が登録されている。「ドメインマップ」は、同じ行で「ARCHITECTURE」の後40文字以内に置くか、「ドメインマップ節」などテストが認める形で書く。
  - codiel の skills・commands・references の他のファイルに「ARCHITECTURE」を新しく書かない。
  - すべての指示書で、ARCHITECTURE の8つの見出しの語(システム概要・技術スタック・ディレクトリ構成・ドメインマップ・コマンド定義・テスト方針・禁止事項・変更時の追随)を 次の4つの形で書かない。H2 の見出し、「〜節」、バッククォートで囲んだ `## <語>`、「ARCHITECTURE」の後40文字以内に置いた見出しの語である(`section-reference-inventory.test.ts:91-96`)。OR と `doc.md` の登録済みの「ドメインマップ」は除く。条件の正本は `plugins/metatron/src/__test__/section-reference-inventory.test.ts:42,88-100` である。
- `docs/format-change-checklist.md` が名指しするセクション: `preparing-design-agendas/SKILL.md` の `## 合意済み事項の継承`、`syncing-intents/references/design-docs.md` の種別の判定表と置き場の切り替え、`references/github-writing*.md` と `references/readable-writing.md` の執筆の規則(gh-utility と揃える)、CI の `## 意図的な制約` と `## 合意済み事項` の書き方(`docs/format-change-checklist.md:12`)。
- 参照先が今は無い行: `docs/format-change-checklist.md:9-10` が指す intent-issue の書式のセクション、`docs/DESIGN.md:750-751` が指す「観点別の焦点」、`skills/capturing-intent/references/entry-branches.md:23` が指す IF の「v1 から v2 への変換」の見出し。参照先を新しく作らず、参照する側を直す。

## E. 過去の失敗を受けて入れた規律は中身を残す

根拠は `docs/DESIGN.md` にあるので、本文には規律だけを残す。

| 規律 | 根拠 |
| --- | --- |
| 報告のファイルはオーケストレーターが書き、`step-update` が報告とタスクレビューの存在を求める | `docs/DESIGN.md:343`(Issue #144。Sonnet 10本中4本が報告を書かなかった) |
| implementing と scripting-tests の整理の手順と、変えてよい行の制約。変えてはいけない対象・整理だけの別コミット・前後で同じ結果になることの確かめの3つを保てば、scripting-tests の2段階の整理は1つの手順に統合してよい | `docs/DESIGN.md:486-545`(Issue #128・#139・#148) |
| 反論済みの所見の再検出を止める(`restatement`、再レビューの契約に反論済み一覧を載せない) | コミット `97d524fa` |
| triage の再開で起票済みの所見を除く | コミット `22eab352` |
| `record-attempt` はオーケストレーターだけが呼ぶ | コミット `438400c7` |
| 修正のループに上限を置かず、4ラウンド以上は行き詰まりの打開の単位にする | コミット `b9f2b507` |
| review の作業者にテストを実行させず、用意した結果を読ませる | コミット `0c8d2c3b` |
| テストの保護と `set-test-edit` | `docs/DESIGN.md` の「state.json とフェーズ遷移の保護」以降(290行〜)と 586-588行 |
| 失敗の記録を持続層に写す | `docs/DESIGN.md:865-871` |
| HARD-GATE と Red Flags から手順に移した条件付きの1文 | `docs/DESIGN.md:701` 以降 |

## F. 前の設計書の決定がある本文は中身を残す

`harness-docs/design/2026-10-02-codiel-run-cost-design.md` の決定のうち、本文の手順として書かれているものである。言い回しは変えてよいが、手順の中身は削らない。

| 決定 | 本文の場所 |
| --- | --- |
| K6: review に出す観点を規則で選ぶ(doc と security は毎回、generic は他の観点に当たらない変更があるときだけ、再レビューも選び直す) | `skills/orchestrating-runs/references/review-common.md` の「観点を選ぶ規則」 |
| K8: compaction の後に、このスキルの本文・state・手順ファイルの順に読み直す | OR の「手順ファイルと読む時点」の時点4(229行〜) |
| K9: 委譲先が返す完了報告の項目を固定する | `## 完了報告` を持つ6スキル(fixing-failures・implementing・reviewing-diffs・running-regression-tests・scripting-tests・writing-test-specs) |
| K10: 委譲の待ちが無いフェーズの境目では、新しいセッションへ移って `/codiel:run` で再開してよい | OR の「手順ファイルと読む時点」の末尾(237-239行) |
| K12: ARCHITECTURE に触れる規則は OR §0 のドメインマップの抽出と、review の委譲に ARCHITECTURE のパスを渡すことの2つだけ | OR §0、OR §3 の作業の契約のテンプレート(343行付近)、フェーズ進行表の review・fix-loop の行 |
| K13: オーケストレーターは委譲先だけが使うスキルの本文を読まず、依頼文にスキル名とパスを書く | OR §3 |
