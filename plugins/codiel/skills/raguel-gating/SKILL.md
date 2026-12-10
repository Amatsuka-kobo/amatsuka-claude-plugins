---
name: raguel-gating
description: Codiel の run で、オーケストレーターが各フェーズの成果物を Raguel MCP の evaluate ツールに通し、返った verdict に応じて state を遷移させるときに使う。orchestrating-runs が名指しで起動する。
---

# Raguel ゲート運用規約

各ゲート付きフェーズの成果物を Raguel MCP に評価させ、返った `verdict`(`PROCEED` / `ASK` / `STOP`)に従って `codiel-state` で遷移させる。本文や差分は Raguel がリポジトリから読むため、範囲の指定(`paths`・`baseRef`)だけを渡す。

## ゲートの手順

`/codiel:run` の起動時は、フェーズ処理に入る前に1回だけ `references/outcome-sync.md` を読んで outcome の自動同期を行う(ゲートのたびには行わない。`/codiel:test` では `running-regression-tests` が同じ同期を行う)。各フェーズのゲートは次の順で通す。

1. `node <plugin-root>/scripts/codiel-state.mjs get --slug <slug>` で `raguelRunId`(`<slug>-try-<n>` 形式。Raguel の `runId` に渡す)と、code 系フェーズでは `phases.<phase>.startHead`(`baseRef` に渡す)を取得する。
2. `objective` の本体は intent 文書の `## 要求` と `## 受け入れ基準` から1〜2文で作り、同じ try の間は同じ文言を使う。フェーズ固有の注記は本体の後に1文だけ添える。
   - intent: 「不明点は後続の discuss フェーズでユーザーと対話的に解消される」旨を添える。
   - test-code: 「実装の前なので、対象のテストが失敗するのは期待どおりである」(carry-over が非 `SKIPPED` の try では「引き継いだ実装で通る」を含む)旨を添える。
   - intent-sync(設計資料を渡すとき): 「設計資料はシステムの今の姿を種別ごとにまとめた持続層であり、この run の範囲の外の記述を含むのは期待どおりである」旨を添える。
3. code 系フェーズでは評価前に成果物と E2E レポートをコミットしておく(追跡ファイルの未コミット変更で入力エラーが返ったら `references/uncommitted-changes.md` を読んで従う)。文書系フェーズは未コミット・未追跡のまま読まれる。
4. 下の「フェーズ→ツール対応表」に従ってフェーズごとに evaluate ツールを呼ぶ。全呼び出しで `runId`・`phase`・`objective` は必須とし、`repoPath` は渡さない(テスト結果は `evaluate_code` の `testResults` に入れる)。作業の契約が `runId` と `repoPath` の値を指定するときは、その値を渡す。
   - 呼び出しがバックグラウンドへ移されたら `orchestrating-runs` §3 に従い `gate-<フェーズ>-<回>` で `wait-add` して完了通知を待つ(待つ間は呼び直さない)。
   - 入力エラー(`isError`)が返ったら入力を直して呼び直す。
   - 接続断・タイムアウトで失敗したら、`evaluationId` が未返却であることを確かめて1回だけ再試行する。それでも失敗したら(並列の test-spec・dev-plan では `references/parallel-gates.md` に従い片方の待ちが残る間は待ってから)`mark-ask <phase> --slug <slug> --kind confirm` の後に AskUserQuestion で「再試行」「時間を置いて続行」「中止」を聞く。「中止」は `orchestrating-runs` §2.4(`stop-cleanup.md`)で片付けて `stop --slug <slug> --reason raguel-unavailable` で止める。
5. 評価から `pass-gate` まで成果物を動かさない(code 系は `pass-gate` 後も次の `start-phase` までコミットを足さず、文書系は `pass-gate` 直後に `paths` に渡した文書だけを `orchestrating-runs` §2.1 の形でコミットする)。
6. `verdict` に応じて「verdict 別ハンドリング」と「findings の引き継ぎ」を行う。

## フェーズ→ツール対応表

| フェーズ | 呼び出すツール | `phase` | 渡すもの |
|---|---|---|---|
| intent | `mcp__plugin_codiel_raguel__evaluate_decision` | `intent` | 判断文(`decision`)。検討した代替案と切り戻し計画があれば `optionsConsidered`・`rollbackPlan` にも入れる |
| carry-over | `mcp__plugin_codiel_raguel__evaluate_code` | `carry-over` | `baseRef`: carry-over の `startHead`(ベースブランチとの分岐点) |
| workflow | `mcp__plugin_codiel_raguel__evaluate_code` | `workflow` | `baseRef`: workflow の `startHead` |
| design | `mcp__plugin_codiel_raguel__evaluate_design` | `design` | `paths: [<design.md のパス>]` |
| test-spec | `mcp__plugin_codiel_raguel__evaluate_plan` | `test-spec` | `paths`: 作成・更新した `spec.md` と `cases.md`(dev-plan とは独立にゲートする) |
| dev-plan | `mcp__plugin_codiel_raguel__evaluate_plan` | `dev-plan` | `paths: [<dev-plan.md のパス>]`(test-spec とは独立にゲートする) |
| test-code | `mcp__plugin_codiel_raguel__evaluate_code` | `test-code` | `baseRef`: test-code の `startHead` |
| implement | `mcp__plugin_codiel_raguel__evaluate_code` | `implement` | `baseRef`: implement の `startHead` |
| test-loop | `mcp__plugin_codiel_raguel__evaluate_code` | `test-loop` | `baseRef`: test-loop の `startHead` |
| fix-loop | `mcp__plugin_codiel_raguel__evaluate_code` | `fix-loop` | `baseRef`: fix-loop の `startHead` |
| intent-sync | `mcp__plugin_codiel_raguel__evaluate_design` | `intent-sync` | `paths`: intent-sync で書き換えた intent と持続層のファイル(領域ファイルと、更新した設計資料。`docs/intents/design/<種別>.md` か、`basicDesignDir` 側の成果物のうち、編集したか新しく作った `.drawio`・`.html`・`.md`) |

- `paths` はプロジェクトルート相対パス(1〜50件)とする。design は `design.md`、dev-plan は `dev-plan.md`、test-spec は `testsDir` 配下の `spec.md`・`cases.md`、intent-sync は書き換えた全ファイルを渡す。intent-sync で書き換えたファイルが50件を超えるときは、評価せずに `mark-ask intent-sync --slug <slug> --kind confirm` で件数を人に示し、AskUserQuestion で「書き換えを減らしてから評価し直す」「中止」を聞く。減らすと決まったら、外す書き換えを人に聞いて決め、`resume` の後に書き換えを50件以下にして評価する。外した書き換えは、finalize の結果レポートの「要確認」に載せる。「中止」は `orchestrating-runs` の `references/stop-cleanup.md` を経て `stop --slug <slug> --reason ask-aborted` で止める。
- code 系フェーズ(carry-over・workflow・test-code・implement・test-loop・fix-loop)では、変更が空や E2E レポートだけでも必ずそのフェーズの `startHead` を `baseRef` に渡し、`paths` は渡さない。fix-loop の回数と通過時点は `<plugin-root>/skills/orchestrating-runs/references/phase-fix-loop.md` に従う。
- discuss・pr・review・triage はゲート対象外である。test-spec と dev-plan で片方が `ASK`・`STOP` になったときは、`mark-ask` の前に `references/parallel-gates.md` を読んで従う。

## verdict 別ハンドリング

- `PROCEED`: 次を実行して `phases.<phase>.status` が `passed` になったことを確かめ、次フェーズへ進む。
  ```
  node <plugin-root>/scripts/codiel-state.mjs pass-gate <phase> --slug <slug> --evaluation-id <evaluationId> --verdict PROCEED
  ```
  `pass-gate` が拒否されたときは標準エラー出力の理由に従う。HEAD・内容・`paths`・最新評価の不一致は原因を直して evaluate を呼び直し新しい `evaluationId` で `pass-gate` する(`--human-approved` で迂回しない)。`raguelContract` 不一致は案内文に従い、記録読取不能や同じ拒否が2回続いたときは `mark-ask <phase> --slug <slug> --kind confirm` で人に確認する(test-spec・dev-plan は `references/parallel-gates.md` に従う)。
- `ASK`(`judgeStatus: "degraded"` を含む)と `STOP`: `PROCEED` として扱わず、`references/ask-stop.md` を読んで人の裁定を受ける。

## findings の引き継ぎ

次フェーズの単位を始めるときは、前フェーズの `EvaluationResult.findings`(severity `info` を含む残存分)を `ruleId` + `message` の短い箇条書きにして契約の「前フェーズの申し送り(findings)」に渡し、必要に応じて参照できるよう `casePath` を添える(`evidence.excerpt` などの全文は転記しない)。裁定 B(as-is 承認)で通過したフェーズの findings は「承認済みだが未解消の指摘」として渡す。
