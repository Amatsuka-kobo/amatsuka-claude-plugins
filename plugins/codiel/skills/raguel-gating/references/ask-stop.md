# ASK・degraded・STOP の手順

`raguel-gating` で `ASK`(degraded を含む)または `STOP` が返ったときに読む。並列に進める test-spec と dev-plan では、`mark-ask` を呼ぶ前に `references/parallel-gates.md` も読んで従う。

## ASK

`judgeStatus` が `degraded` でない通常の `ASK` に適用する。まず「Jev の裁定」を行い、人に回ったときだけ「人の裁定」へ進む。

### Jev の裁定

所見に `common/resubmission-loop`・`code/test-deletion`・`code/unsafe-exec`・`common/injection-marker` の ruleId があるときは、Jev を呼ばずに「人の裁定」へ進む。

1. `mcp__plugin_codiel_raguel__ask_jev` を `kind: "raguel-ask"`・`runId`・`evaluationId`(ASK の evaluationId)で呼ぶ。サブの ASK では、`runId` にサブの Raguel の run ID を渡す。
   - `facts` には、intent 文書の `## ASIS`・`## TOBE` の原文と、持続層の `## 意図的な制約` の行を、出典(ファイルのパスと見出し)付きで要約せずに渡す。サブの ASK では、サブ intent の `## ASIS`・`## TOBE` が親を指すマーカーだけなので、親 intent の同じセクションの原文を渡し、サブに原文があればそれも渡す。
   - 呼び直せるのは、前の呼び出しが Jev の呼び出しの失敗(`no-key`・`jev-error`)だったときだけである。
   - 入力の誤りで失敗したら、エラーに従って1回だけ呼び直す。それでも失敗したら「人の裁定」へ進む。
   - `ask_jev` を使えないときと、接続が切れたときも「人の裁定」へ進む。
2. `decision` が `human` なら、Jev の裁定を終えて「人の裁定」へ進む。Raguel MCP に鍵が届いていないとき(`reason` が `no-key`)も同じである。
3. `choice` が `as-is` なら、`record_outcome`(`outcome: "approved"`、`ruling: "jev-as-is"`、`evaluationId`、`notes`: Jev の選択と自信度)を記録し、`node <plugin-root>/scripts/codiel-state.mjs pass-gate <phase> --slug <slug> --evaluation-id <ASK の evaluationId> --verdict ASK --jev-approved` でゲートを通す。`mark-ask`・`resume`・AskUserQuestion は使わない。`record_outcome` が接続断・タイムアウトで失敗したら1回だけ再試行し、それでも失敗したら `pass-gate` に進まず人に示して指示を待つ。次フェーズへ所見を「Jev が承認した指摘」として引き継ぐ。
4. `choice` が `revise` なら、`record_outcome`(`outcome: "rejected"`、`ruling: "jev-revise"`、`evaluationId`、`notes`: 所見の要約)を記録し(失敗時は `as-is` と同じに扱う)、所見に沿って成果物を直し(コード系はコミット、文書系は保存)、evaluate を呼び直す。再び `ASK` が返ったら、新しい `evaluationId` でこの手順を繰り返す。`STOP` が返ったら、「STOP」の手順に従う。

### 人の裁定

1. 所見(`ruleId`・`severity`・`message`)と `decisionPoint`・`reasons`・`casePath` から、何がどこで懸念されたかを要約する。
2. `node <plugin-root>/scripts/codiel-state.mjs mark-ask <phase> --slug <slug> --kind raguel --evaluation-id <evaluationId>` で run を `awaiting_human` にする。
3. AskUserQuestion で人の裁定を聞く。質問文自体に懸念の要約と `decisionPoint` を含め(応答本文だけに置いて質問文を省かず、`message` や `evidence` の全文は質問文に入れない)、選択肢は「修正して再提出」「このまま承認」「誤検知として続ける」「中止」とする。オーケストレーターは自分で裁定を選ばない。
4. 「中止」が選ばれたら、`orchestrating-runs` §2.4(`stop-cleanup.md`)に従って片付けてから `node <plugin-root>/scripts/codiel-state.mjs stop --slug <slug> --reason ask-aborted` で止める(失敗の記録は書かず、`raguel-stop` も使わない)。

### 裁定 A: 修正して再提出

1. `awaiting_human` の間は `guard-write` のフェーズ制御が外れるため、成果物を直す前に `node <plugin-root>/scripts/codiel-state.mjs resume --slug <slug>` でフェーズを `in_progress` に戻す。
2. 再評価の前に `mcp__plugin_codiel_raguel__record_outcome`(`outcome: "rejected"`、`ruling: "revise"`、`notes`: 人の指示、`evaluationId`: ASK の evaluationId)を記録する。
3. 人の指示に沿って成果物を修正し、コード系はコミット、文書系は保存する。
4. 修正後の成果物で evaluate を呼び直す。`PROCEED` なら `pass-gate --verdict PROCEED` し、再び `ASK` や `STOP` が返ったら改めて人の裁定を聞く(回数上限なし)。

### 裁定 B: このまま承認(as-is)

成果物を修正せず進める裁定であり、再 evaluate は呼ばない。`--human-approved` を付けてよいのは、この裁定 B(`ruling: "as-is"`)か、ASK・STOP の誤検知の裁定(`ruling: "false-positive"`)で `record_outcome` を記録済みの、実在する `evaluationId` に限る。

1. `mcp__plugin_codiel_raguel__record_outcome`(`outcome: "approved"`、`ruling: "as-is"`、`evaluationId`: ASK の evaluationId)を記録する。接続断・タイムアウト時は1回だけ再試行し、それでも失敗したら `pass-gate` に進まず人に示して指示を待つ。
2. `node <plugin-root>/scripts/codiel-state.mjs resume --slug <slug>` で `in_progress` に戻す。
3. `node <plugin-root>/scripts/codiel-state.mjs pass-gate <phase> --slug <slug> --evaluation-id <ASK の evaluationId> --verdict ASK --human-approved` でゲートを通す。

### 裁定 C: 誤検知として続ける(false-positive)

所見が誤検知だったとして成果物を修正せず進める裁定であり、再 evaluate は呼ばない。この裁定は、評価の所見のうちファイルの位置か値の鍵で特定できるものを、以後このプロジェクトの評価で info に下げる。

- AskUserQuestion の質問文で「誤検知として続ける」を示すときは、この評価の所見がプロジェクト全体で以後 info に下がることを書く。
- 「このまま承認」は、この評価の1回だけを通す裁定として示す。

1. `mcp__plugin_codiel_raguel__record_outcome`(`outcome: "approved"`、`ruling: "false-positive"`、`evaluationId`: ASK の evaluationId、`notes`: 誤検知と裁定した所見の `ruleId`・場所と理由)を記録する。`notes` には所見の値そのものを書かない。接続断・タイムアウト時は1回だけ再試行し、それでも失敗したら `pass-gate` に進まず人に示して指示を待つ。
2. 応答の `suppressed` が 0 のときは、以後も同じ所見が出ることを人に伝える。
3. 裁定 B の手順 2・3 で `resume` と `pass-gate`(`--verdict ASK --human-approved`)を済ませる。

## degraded の ASK

`judgeStatus` が `degraded` の `ASK`(設定読込エラーやパイプライン内部エラーなど評価基盤の失敗)に適用する。Jev には回さず、人が裁定する。

1. 所見と `degradedReasons` から失敗内容を要約し、`node <plugin-root>/scripts/codiel-state.mjs mark-ask <phase> --slug <slug> --kind raguel --evaluation-id <evaluationId>` で `awaiting_human` にする。
2. 通常の ASK と同じ規則で質問文を書き、AskUserQuestion で「再評価」「そのまま承認」「止める」を聞く。
3. 「再評価」は `resume` で `in_progress` に戻して evaluate を呼び直し、「そのまま承認」は裁定 B と同じ手順(`record_outcome` の `ruling: "as-is"` → `resume` → `pass-gate --verdict ASK --human-approved`)で通し、「止める」は `orchestrating-runs` §2.4(`stop-cleanup.md`)で片付けて `node <plugin-root>/scripts/codiel-state.mjs stop --slug <slug> --reason raguel-degraded` で止める。

## STOP

STOP の後に evaluate を呼び直して verdict を上書きしない。`mark-ask` 前に中断した STOP で `pass-gate` が拒否されたときも、その STOP の `evaluationId` で手順1から進める。

1. 所見(`ruleId`・`severity`・`message`・`evidence`)と `decisionPoint`・`reasons`・`casePath` を読み、`node <plugin-root>/scripts/codiel-state.mjs mark-ask <phase> --slug <slug> --kind raguel --verdict STOP --evaluation-id <STOP の evaluationId>` で `awaiting_human` にする。
   - 所見に `casefile/tampered` があるときは覆せないため、AskUserQuestion を使わずに `orchestrating-runs` §2.4(`stop-cleanup.md`)で片付けて `stop --slug <slug> --reason raguel-stop` で止め(失敗の記録は書かない)、改竄所見の要約と `decisionPoint` を応答本文で報告する。
2. 所見と評価の記録から、直し方の案を1件か2件作る。
   - 各案に、直す箇所・直し方・戻るフェーズ・帰結をそろえ、案どうしで同じ形にする。
   - 戻るフェーズは、STOP を受けたフェーズと同じか、それより前にする。
   - 親の run では、`mode` に合わず SKIPPED になっているフェーズ(Workflow モードの design〜implement、標準の run の workflow)を戻るフェーズにしない。
   - サブの run では、戻るフェーズを design か implement にし、案は1件にする。
3. `mcp__plugin_codiel_raguel__ask_jev` を `kind: "stop-fix"`・`runId`(サブの STOP ではサブの Raguel の run ID)・`evaluationId`(STOP の evaluationId)・`plans`(案。`location`・`method`・`phase`・`consequence`)で呼ぶ。
   - `decision` が `jev` なら、`choice` を Jev の推奨とする。`false-positive` は「誤検知として続ける」、`stop` は「妥当として止める」、`fix-<k>` は k 番目の案を指す。
   - `decision` が `human` なら、推奨を付けない。
   - 返った `plans` を案の正とする。前に同じ STOP で問うていれば、前の案が返る。
   - 入力の誤りで失敗したら、エラーに従って案を直して1回だけ呼び直す。それでも失敗したら、推奨を付けずに進む。
4. 通常の ASK と同じ規則で質問文を書き、AskUserQuestion で聞く。オーケストレーターは選ばない。
   - 選択肢は「誤検知として続ける」「妥当として止める」と、案ごとの「妥当と認めて止め、再開するときに案 k の直し方を取る」である。サブでは、`phase-workflow.md` の「サブを作り直す」も並べる。
   - 質問文に、各案の直す箇所・直し方・戻るフェーズ・帰結を書く。
   - Jev の推奨があれば、その選択肢を先頭に置き、ラベルの末尾に「(Jev の推奨)」を付ける。
5. 「誤検知として続ける」が選ばれたとき:
   1. `mcp__plugin_codiel_raguel__record_outcome`(`outcome: "approved"`、`ruling: "false-positive"`、`evaluationId`: STOP の evaluationId、`notes`: 誤検知と裁定した所見と理由)を記録する(失敗時は `pass-gate` に進まず人に示す)。
   2. `node <plugin-root>/scripts/codiel-state.mjs resume --slug <slug>` の後に `node <plugin-root>/scripts/codiel-state.mjs pass-gate <phase> --slug <slug> --evaluation-id <STOP の evaluationId> --verdict STOP --human-approved` で通す。
   3. 次フェーズへ所見を「人が誤検知と裁定した指摘」として引き継ぐ。
6. 「妥当として止める」が選ばれたとき、`<plugin-root>/skills/orchestrating-runs/references/failure-records.md` を読み、`orchestrating-runs` §2.4(`stop-cleanup.md`)で片付けて `node <plugin-root>/scripts/codiel-state.mjs stop --slug <slug> --reason raguel-stop` で止めた後、失敗の記録を書く。
7. 「妥当と認めて止め、再開するときに案 k の直し方を取る」が選ばれたとき:
   1. `mcp__plugin_codiel_raguel__record_outcome`(`outcome: "rejected"`、`ruling: "revise"`、`evaluationId`: STOP の evaluationId、`notes`: 案 k の直し方の要約)を記録する。
   2. `.codiel/runs/<親の slug>/reports/stop-fix-<m>.md` に、案 k の4項目と、STOP を受けたフェーズ・`evaluationId` を書く。サブの STOP では、サブの slug も書く。`m` は、既にある `stop-fix-*.md` の番号の最大に 1 を足した値である。
   3. 手順6と同じに、片付けて `stop --slug <親の slug> --reason raguel-stop` で止め、失敗の記録を書く。直し方は、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」が使う。
