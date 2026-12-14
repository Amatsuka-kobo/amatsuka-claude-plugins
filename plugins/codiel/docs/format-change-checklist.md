# 書式・規則を変更するときのチェックリスト

codiel が定める書式を変更したときに、同じコミットで追随させる先を並べる。
この文書は codiel の開発時に読む。codiel を利用するプロジェクトの作業では読まない。

## intent 文書と intent-issue の書式(`references/intent-format.md`)

- [ ] `skills/filing-followup-issues/references/local-mode.md` の intent 草案の書き方(`status: proposed`・frontmatter の `run`・原文のセクションに置くマーカー)
- [ ] `skills/syncing-intents/references/persistent-layer.md` の持続層への取り込み(`## 意図的な制約` の表を読む箇所)
- [ ] `skills/preparing-design-agendas/SKILL.md` の `## 合意済み事項の継承`
- [ ] `references/intent-common.md` の「承認前のドラフト」(`status: proposed` の意味と置き場)
- [ ] `skills/capturing-intent/SKILL.md` の `## 意図的な制約` と `## 合意済み事項` の書き方
- [ ] `references/intent-common.md` の「親 Issue とサブ Issue の起票とつなぎ」(ラベル・依存の書き方・マーカー・つなぎのコマンド)
- [ ] `skills/orchestrating-runs/references/adjust.md` の「原文の追記」の表(原文への追記を書くタイミングとコミットの扱い)と、`skills/orchestrating-runs/SKILL.md` §2.4 の追記の規則を揃える。`intent-format.md` の `status` の表にある `abandoned` の例外(`commit-failed`・`migrate`・`restart-workflow` など、元の値を保つ停止の理由)が、その一覧の正本である。`stop --reason` に元の値を保つ理由を足したら、この注記を揃える

Workflow モードの起票は codiel が自分で行い、issue-craft を呼ばない。他のプラグインのファイルと、リポジトリの `harness-docs/design/` の確定済みの設計書は、この項目の追随先に含めない。書式の変更の記録は `docs/DESIGN.md` に書く。

写しにはマーカーと見出し名の認識に要る最小限だけを持たせる。書き方の規律・理由・例は `references/intent-format.md` にだけ置く。

## 設計資料の書式(`references/intent-format.md` の「設計資料」)

- [ ] `skills/syncing-intents/references/design-docs.md` の種別の判定表と書き方の手順。種別・ファイル名・`## 由来` の形を揃える
- [ ] `skills/syncing-intents/references/design-docs.md` の「置き場の切り替え」。`basicDesignDir` の下の成果物へ切り替える条件(`basicDesignDir` と既定値)を揃える

## GitHub の執筆規則(`references/github-writing.md`・`github-writing-images.md`・`github-writing-pr.md`)

`github-writing.md` が執筆規則の本体で、画像の載せ方を `github-writing-images.md`、PR 本文を `github-writing-pr.md` へ切り出している。

- [ ] gh-utility: `references/github-issue-common.md` の「## 執筆規則」。`github-writing.md` の 3 文を揃える
- [ ] gh-utility: `references/github-issue-common.md` の画像の載せ方。`github-writing-images.md` の縮退の順序の表・`--attach` の条件・可視性の記述を揃える
- [ ] codiel 固有のマーカー・本文ファイルの書き方・テンプレートの扱いと、`github-writing-pr.md` の PR 本文は、gh-utility に写さない

## 人が読む文書の共通の執筆規則(`references/readable-writing.md`)

- [ ] `references/intent-writing.md` の「## 文の組み立て」
- [ ] `references/github-writing.md` の「## 文の組み立て」
- [ ] gh-utility: `references/github-issue-common.md` の「## 執筆規則」

4 つの規則(根拠の置き場・言語を問わない書き方・翻訳・環境に固有の値)の文言を揃える。何を残し何を削るかの基準は、それぞれの規則(`intent-writing.md`・`github-writing.md`・gh-utility の `## 執筆規則` の 3 文)が個別に持つので、`readable-writing.md` の変更では追随させない。

## 委譲の呼び出し契約(`references/handoff-contract.md`)

- [ ] gh-utility: `skills/issue-craft/SKILL.md` の `## 持ち込みモード` を、この契約を変えたコミットと同じコミットで追随させる(固定開始句・フィールド・`title` と `body` が欠けたときに持ち込みモードに入らず停止する旨)

## Raguel との契約(`docs/raguel-contract.md`)

契約の正本は `docs/raguel-contract.md` である。フェーズの表・ケースファイルの配置と置き場の解決・記録の形・裁定の組み合わせ・pass-gate の検査・run の state の `rewoundEvaluations`・`testsDir` の読み方・E2E のレポートの判定のどれかを変えたら、次を同じコミットで追随させる。`R/` は `raguel-mcp/src/`、`C/` は `src/` である。

- [ ] `R/codiel/phases.ts` のフェーズの表(フェーズ名・ステージ番号・kind・ツール)
- [ ] `R/casefile/`(`store.ts` の `EVIDENCE_FILES`・索引と裁定の記録の形・verdict.json・ハッシュチェーン)
- [ ] `R/config/paths.ts` の `resolveTestsDir`・`isE2eReport`・`classifyPath`と、`R/project/root.ts` の置き場・projectId の解決
- [ ] `C/codiel-state.ts` の `STAGES`・`GATED`と、`readCodielConfig` の `testsDir` の読み方
- [ ] `C/hooks/guard-write.ts` の `isE2eReport`
- [ ] `C/raguel-records.ts`(置き場の解決・索引と裁定の記録・verdict.json の読み込み)と、`C/codiel-state.ts` の `start-phase`・`pass-gate`・`mark-ask`・`init` の検査
- [ ] `R/codiel/runState.ts` の `readRewoundEvaluations`(state の `rewoundEvaluations` の読み)と、`R/casefile/store.ts` の `readPriorAttempts` の除外と、`R/core/pipeline.ts` の配線(`readPriorAttempts` へ `readRewoundEvaluations` の結果を渡す呼び出し)。書く側の `C/codiel-state.ts` の rewind(`reopen`・`adjust-end`)が足す値と、キーの名前・値の形を揃える。2 者比較テストは無いので、`R/codiel/__test__/runState.test.ts`・`R/core/__test__/pipeline.golden.test.ts`・`C/__test__/codiel-state.reopen.test.ts` を直す
- [ ] `skills/raguel-gating/SKILL.md` のフェーズ→ツール対応表と、`phase`・`baseRef`・`paths` の渡し方
- [ ] 2 者比較テスト 2 本。`R/codiel/__test__/phases.test.ts`(フェーズの表。codiel の `STAGES`・`GATED` と照らす)と、`C/__test__/raguel-records.test.ts`(記録の読み込み・置き場の解決・projectId・`testsDir`・レポートの判定を、raguel-mcp の CaseStore と照らす)

`testsDir` の読み方(codiel の `readCodielConfig` と Raguel の `resolveTestsDir`)とレポートの判定(codiel の `isE2eReport` と Raguel の `isE2eReport`・`classifyPath`)は、どちらか片方だけを変えるとレポートとみなす範囲がずれる。両方を同じ規則にそろえ、2 本目の比較テストで確かめる。
