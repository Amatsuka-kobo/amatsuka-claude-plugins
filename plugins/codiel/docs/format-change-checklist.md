# 書式・規則を変更するときのチェックリスト

codiel が定める書式を変更したときに、同じコミットで追随させる先を並べる。
この文書は codiel の開発時に読む。codiel を利用するプロジェクトの作業では読まない。

## intent 文書と intent-issue の書式(`references/intent-format.md`)

- [ ] `references/services/ticket-none.md` の「課題を起票する」の intent 草案の書き方(`status: proposed`・frontmatter の `run`)
- [ ] `skills/filing-followup-issues/references/issue-template.md` の既定書式(見出し・マーカー。マーカーは `intent-format.md` の「intent-issue の本文」の表の判定に使う)と、`references/intent-writing.md` の「triage の intent 草案」の表(セクション名)
- [ ] `skills/syncing-intents/references/persistent-layer.md` の持続層への取り込み(`## 意図的な制約` の表を読む箇所)
- [ ] `## 見送った所見` の書式を変えたら、`skills/reviewing-diffs/SKILL.md` の照合(`target`・`finding`・`reason`)と、`skills/orchestrating-runs/references/review-common.md` の「所見の統合と投稿」、`skills/syncing-intents/references/persistent-layer.md` の空のファイルの見出し・改訂と削除・「古い記述の洗い出し」、`skills/orchestrating-runs/references/phase-finalize.md` の手順4(`reason` の写し)
- [ ] `skills/preparing-design-agendas/SKILL.md` の `## 合意済み事項の継承` と、「論点の抽出と完了の条件」(読むセクションと、論点にしない内容)
- [ ] `skills/facilitating-design-discussions/SKILL.md` の「intent 文書への反映」(決定を書くセクション)
- [ ] `skills/reviewing-diffs/SKILL.md` の基準(未達を判定するセクション、サブ intent の分け方、severity の表)と、`references/` の観点ファイル
- [ ] `skills/orchestrating-runs/references/phase-finalize.md` の手順1〜3(完了判定の単位と `status`)と、判定が読む `skills/orchestrating-runs/references/review-common.md` の先頭段落の項目
- [ ] `skills/syncing-intents/SKILL.md` の手順1〜4(書き戻すセクション)
- [ ] `skills/` の `writing-design-docs`・`writing-test-specs`・`writing-dev-plans`・`scripting-tests` と、`skills/orchestrating-runs/references/` の `phase-*.md`・`sub-contract.md`・`advisor.md` の、intent のセクション名
- [ ] `skills/capturing-intent/SKILL.md` の手順5の (1)(frontmatter の `status`・`run`・`language` の書き方)
- [ ] `status` の値でサブ intent を集める箇所と書き戻す箇所: `skills/orchestrating-runs/references/` の `phase-workflow.md`(「始め方」)・`stop-cleanup.md`・`resume.md`(「止まった run の再開」の手順5と「run を動かさずに文書だけを直す」)と、`skills/capturing-intent/references/workflow-intents.md`(「確定と run の開始」の項目2、「親 intent のパスから始める」、「再開」)
- [ ] `skills/capturing-intent/SKILL.md` の `## 意図的な制約` と `## 合意済み事項` の書き方と、`skills/capturing-intent/references/entry-branches.md` の「intent-issue の本文」「v2 と v1 の読み方」への参照
- [ ] `references/intent-common.md` の「親 Issue とサブ Issue の起票とつなぎ」(ラベル・依存の書き方・マーカー)と、`references/services/` の課題のサービスのファイルの「課題を起票する」「親子をつなぐ」(つなぎのコマンド)
- [ ] `skills/orchestrating-runs/references/adjust.md` の「要望の反映」(要望を書くセクションと直す範囲)と、`skills/orchestrating-runs/SKILL.md` §2.4 の割り込みの規則を揃える。`intent-format.md` の `status` の表にある `abandoned` の例外(`commit-failed`・`migrate`・`restart-workflow`・`docs-only` など、元の値を保つ停止の理由)が、その一覧の正本である。`stop --reason` に元の値を保つ理由を足したら、この注記を揃える

Workflow モードの起票は codiel が自分で行い、issue-craft を呼ばない。他のプラグインのファイルと、リポジトリの `harness-docs/design/` の確定済みの設計書は、この項目の追随先に含めない。書式の変更の記録は `docs/DESIGN.md` に書く。

写しにはマーカーと見出し名の認識に要る最小限だけを持たせる。書き方の規律・理由・例は `references/intent-format.md` にだけ置く。

## 設計資料の書式(`references/intent-format.md` の「設計資料」)

- [ ] `skills/syncing-intents/references/design-docs.md` の種別の判定表と書き方の手順。種別・ファイル名・`## 由来` の形を揃える
- [ ] `skills/syncing-intents/references/design-docs.md` の「置き場の切り替え」。`basicDesignDir` の下の成果物へ切り替える条件(`basicDesignDir` と既定値)を揃える

## GitHub の執筆規則(`references/github-writing.md`・`github-writing-images.md`・`github-writing-pr.md`)

`github-writing.md` が執筆規則の本体で、画像の載せ方を `github-writing-images.md` と `references/services/vcs-github.md` の「画像を載せる」、PR 本文を `github-writing-pr.md` へ切り出している。

- [ ] gh-utility: `references/github-issue-common.md` の「## 執筆規則」。`github-writing.md` の 3 文を揃える
- [ ] gh-utility: `references/github-issue-common.md` の画像の載せ方。`references/services/vcs-github.md` の「画像を載せる」の縮退の順序の表・`--attach` の条件・可視性の記述を揃える
- [ ] codiel 固有のマーカー・本文ファイルの書き方・テンプレートの扱いと、`github-writing-pr.md` の PR 本文は、gh-utility に写さない

## 人が読む文書の共通の執筆規則(`references/readable-writing.md`)

- [ ] `references/intent-writing.md` の「## 文の組み立て」
- [ ] `references/github-writing.md` の「## 文の組み立て」
- [ ] gh-utility: `references/github-issue-common.md` の「## 執筆規則」

4 つの規則(根拠の置き場・言語を問わない書き方・翻訳・環境に固有の値)の文言を揃える。何を残し何を削るかの基準は、それぞれの規則(`intent-writing.md`・`github-writing.md`・gh-utility の `## 執筆規則` の 3 文)が個別に持つので、`readable-writing.md` の変更では追随させない。

## 出力の言語(`references/output-language.md`)

- [ ] 後の手順が判定に使う目印か決まった語を、書く手順に加えるか改名したら、「訳さない文字列」の表に加える。コミットか投稿をする文書の値なら、「書き方」の分岐に使う値の一覧に加える
- [ ] 「依存の行」の語を変えたら、`references/services/` の `ticket-github.md`・`ticket-gitlab.md`・`ticket-backlog.md` の書く手順と読む手順
- [ ] `skills/orchestrating-runs/SKILL.md` §3 の作業の契約の「出力の言語」と、`skills/orchestrating-runs/references/sub-contract.md` の「前提の値」

`readable-writing.md` の「言語」の行は codiel だけのもので、gh-utility に写さない。

## 委譲の呼び出し契約(`references/handoff-contract.md`)

- [ ] gh-utility: `skills/issue-craft/SKILL.md` の `## 持ち込みモード` を、この契約を変えたコミットと同じコミットで追随させる(固定開始句・フィールド・`title` と `body` が欠けたときに持ち込みモードに入らず停止する旨)
