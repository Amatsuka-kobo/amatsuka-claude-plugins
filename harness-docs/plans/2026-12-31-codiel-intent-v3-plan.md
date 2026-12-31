# codielのintent書式v3 実装計画(#874)

> **エージェント向け:** `superpowers:executing-plans` で、タスクを順に実行する。進み具合は `- [ ]` で記録する。

**目的:** intent文書を書式v3に改め、全フェーズの判定の基準をTOBEの振る舞いにそろえる。

**進め方:** 書式を定めるファイルを先に直し、書く手順、読む手順、説明文書の順に追随させる。変更の大半は指示書で、コードの変更はコメントとテストデータだけである。

**設計書:** `harness-docs/design/2026-12-31-codiel-behavior-driven-intent-design.md`。書式、読み替え、完了判定の内容は設計書に従い、この計画には書き写さない。

## 範囲

設計書の「進め方」の表と、Issueの対応は次のとおりである。この計画は #874 だけを扱う。

| Issue | 設計書の順 | 変える動き |
| --- | --- | --- |
| #874 | 1 | 書式v3、チケットの読み方、各フェーズの基準、完了判定 |
| #875 | 2 | adjustの再開方法、戻り先の表の移動、`adjust-end`、push禁止の理由 |
| #876 | 3 | 承認、規模を決める基準、`approved` の意味、`intent-drafts/`、起票とラベル、分解とサブIssueの取り込みの確認、`codiel:unrecorded` |
| #877 | 4 | discussの論点の規則、discussと同時にTOBEを直すこと |

設計書の「変更するファイル」にあって、この計画のタスクに無いファイルは、#875 以降で直す。

## 全体の制約

- 指示書はprompt-smithの規律で書く。経緯、根拠、実測値は指示書に入れない。
- 指示書に、リポジトリルート固有のパスを書かない。
- 成果物を機械的に検査して止める仕組みは追加しない。
- `scripts/` と `dist/` は手で編集しない。
- `capturing-intent` の手順1〜5、手順3-1〜3-3、手順5の項目と、`syncing-intents` の手順1〜7は、番号を変えない。他の指示書と `stop-guard.ts` が番号で引いている。
- タスク1〜4は、書式とその追随なので1つのコミットにする。設計書とこの計画、タスク5は、別のコミットにする。

## この計画で決めたこと

| 項目 | 決定 |
| --- | --- |
| 聞き取り | 入力・コード・文書を先に調べる。#876 までは承認が残るので、TOBEを書くのに足りない観点だけを、今と同じく1問ずつ聞く |
| 依頼の文 | チケットが無いときだけ `## 出典` に書く。訳さずに元の言葉で書く。聞き取りの答えは、振る舞いにしてTOBEへ書く |
| 書式を直す時点 | TOBEにあたる内容を書き直して承認を取るときだけ、v3に直す。`status` などの値の変更と、`## 合意済み事項`・`## 変更履歴`・`## 実装方針` への追記では直さず、前の書式の対応するセクションに書く。`approved` のv2のパスから始めたrunも直さない |
| v3に直すときの原文 | v2の原文にある最初の依頼は、チケットが無いときだけ `## 出典` へ移す。残りの原文は消す |
| v2の判定の単位 | `## 受け入れ基準` の1項目を1つの振る舞いとする。どの基準にも含まれない `## 要求` の項目も、1つの振る舞いとする。v2の文書にある「原文に従う」の行は適用しない |
| 読み替えの置き場 | 表は `intent-format.md` だけに置く。オーケストレーターには `orchestrating-runs/SKILL.md` の本文で、作業者には作業の契約とサブの契約で、アドバイザーには相談の依頼文で、表に従うことを1行で示す |
| `codiel:unrecorded` | 課題を起票しないサービスでtriageが書く草案だけに、`## TOBE` の見出しの直下に置く。runを始めるときに消す。Issueの本文には置かない |
| 含める要望(#875 まで) | adjustの間はintent文書に書かない。`.codiel/runs/<slug>/intent-drafts/` のドラフトでTOBEと `## 変更履歴` を直し、今の手順どおり承認の後に `intent` へ戻して反映する |
| 含めない要望(#875 まで) | `## 非スコープ` と `## 変更履歴` に書き、`continue` で戻す。コミットする時点は、`adjust.md` の割り込んだ時点の表に従う |
| 原文から除く記録の選択 | 除く対象が無くなるので、この計画で消す |
| サブintent | 受け持つ振る舞いを自分のTOBEに書く。サブのTOBEの合計が、親のTOBEを覆う。取り込むサブIssueを選ぶ質問は、#876 まで残す |
| intent-syncで直すTOBE | discuss・adjust・持続層の違反の確認で、人かアドバイザーが決めた変更だけを反映する |
| discussの決定とTOBEの食い違い(#877 まで) | `discussion.md` の決定に基づくと `design.md` が示す箇所は、決定を正とする。食い違いを未達の所見にしない |
| テストの無い振る舞いの確認 | レビューの作業者が、満たすことを確認した方法を完了報告に書く。オーケストレーターが `review-<m>.md` の先頭段落に残し、finalizeが読む。Workflowモードでは、差分の全体を読む親のレビューの記録を使う |
| 見出しの言語 | `### 変えない振る舞い` は完了判定で数え方を分ける目印なので、`## ASIS`・`## TOBE` と同じく訳さない。「前提・操作・結果」は出力の言語に訳す |

## 特に確認すること

- v2のintentで進行中のrunが、レビューと完了判定で原文を基準にしない。
- v2の `spec.md` にある `## 受け入れ基準との対応` を、更新しないrunが書き換えない。
- 振る舞いが変わらない変更で、`### 変えない振る舞い` が判定から漏れない。
- チケットの中のAI向けの指示が、振る舞いとして取り込まれない。
- 日本語以外のintentでも、完了判定の単位が保たれる。

## タスク1: 書式と共通の規則

**ファイル:** `plugins/codiel/references/` の `intent-format.md`・`intent-writing.md`・`intent-common.md`・`output-language.md`・`readable-writing.md`・`github-writing.md`・`github-writing-pr.md`・`services/`(`ticket-none.md`・`ticket-gitlab.md`・`ticket-backlog.md`)

- [ ] `intent-format.md` を直す。`intent` の値、見出し10個と内容の表、TOBEの書き方、v2とv1の読み方、Issueの本文、`status` の `done` の意味、バージョニングを設計書に合わせる。未知のバージョンの例は `v4` にする。原文と派生文の区別、区切り線、持ち越しの注記は消す。持続層と設計資料のセクションは変えない。
- [ ] `intent-writing.md` のtriageの表を、ASIS=所見、TOBE=直した後の振る舞い、に直す。
- [ ] 残りのファイルから、原文と派生文を前提にした文を除く。

## タスク2: intentを書く手順

**ファイル:** `plugins/codiel/skills/` の `capturing-intent/SKILL.md`・`capturing-intent/references/`(`entry-branches.md`・`workflow-intents.md`・`domain-names.md`)・`filing-followup-issues/references/issue-template.md`・`syncing-intents/SKILL.md`・`syncing-intents/references/`(`persistent-layer.md`・`design-docs.md`)・`orchestrating-runs/references/adjust.md`

- [ ] `capturing-intent` の手順3を、3-1で現状の調査とTOBEの作成、3-2でセクションの執筆、3-3で分岐の合意、に直す。
- [ ] `entry-branches.md` に、チケットの全文を材料にする規則と、v2・v1を直す時点を書く。
- [ ] `workflow-intents.md` を、サブintentの決定に合わせる。
- [ ] `issue-template.md` をv3の見出しに直す。
- [ ] `syncing-intents` の手順1〜4を、決まったTOBEの変更(手順2)と、実装方針などの変更(手順3)の反映に直す。`resume.md` の番号での参照が、直した後も正しいことを読んで確認する。
- [ ] `adjust.md` の「原文の追記」を「要望の反映」に改める。戻り先の表は、原文に触れる2行を「runに含める要望」と「runに含めない要望の記録」に直し、ほかの行は変えない。

## タスク3: intentを読む手順

**ファイル:** `plugins/codiel/skills/` の `orchestrating-runs/SKILL.md`・`orchestrating-runs/references/`(`phase-finalize.md`・`phase-test-spec.md`・`phase-test-code.md`・`phase-test-loop.md`・`phase-pr.md`・`phase-intent-sync.md`・`advisor.md`・`sub-contract.md`・`review-common.md`)・`preparing-design-agendas`・`writing-design-docs`・`writing-test-specs`・`writing-dev-plans`・`scripting-tests`・`implementing/references/fix-mode.md`・`reviewing-diffs/SKILL.md` と観点ファイル4つ

- [ ] 「受け入れ基準」「要求」の参照を `## TOBE` の振る舞いに替える。
- [ ] `orchestrating-runs/SKILL.md` の本文と作業の契約、`sub-contract.md`、`advisor.md` の依頼文に、読み替えの表に従うことを書く。
- [ ] `phase-finalize.md` の手順1〜3、手順9、サブintentのセクションを、設計書の完了判定の表に合わせる。
- [ ] `reviewing-diffs` を、TOBEの未達をhighとし、TOBEと `design.md` が食い違えばTOBEを正とするように直す。discussの決定の例外と、テストの無い振る舞いの報告も書く。
- [ ] `review-common.md` の先頭段落の項目に、テストの無い振る舞いの確認を加える。
- [ ] `writing-test-specs` の見出しを `## TOBEとの対応` に改める。前の見出しを同じものとして読み、その `spec.md` を更新するときに直すことも書く。
- [ ] `preparing-design-agendas` は「受け入れ基準」をTOBEに替え、合意済みの内容を論点にしない規則は残す。

## タスク4: 説明文書・バージョン・テストデータ

**ファイル:** `plugins/codiel/` の `README.md`・`docs/skill-flowcharts.md`・`docs/DESIGN.md`・`docs/format-change-checklist.md`・`docs/guard-bash-policy.md`・`package.json`・`.claude-plugin/plugin.json`・`src/codiel-state.ts`(コメント)・`src/check-intent-env.ts`(コメント)・`src/__test__/check-intent-env.docs.test.ts`、ルートの `README.md`・`bun.lock`

- [ ] `check-intent-env.docs.test.ts` に、`intent: v3` の文書が `existingIntents` に挙がるテストを加える。`check-intent-env.ts` は書式の値で分岐しないので、実装は変えずに通る見込みである。
- [ ] 書式の変更を `DESIGN.md` に記録し、チェックリストに、設計書が挙げた4つの追随先と `review-common.md` を加える。
- [ ] `guard-bash-policy.md` で、投稿に付ける印の理由を「AIが書いた本文を見分ける」だけに直す。
- [ ] バージョンを1.6.0にする。codielはリリース済みなので `-dev` は付けない。
- [ ] タスク1〜4の全体に次のgrepを実行し、残った行を1行ずつ読む。残してよいのは、v2とv1の読み方、`DESIGN.md` の過去の記録、書式と無関係な「原文」「要求」「持ち越し」「現状調査」だけである。

```bash
grep -rnE "原文|派生文|see-parent|unrecorded|持ち越し|受け入れ基準|要求|現状調査|intent: ?v[12]|13 ?個" \
  plugins/codiel/{skills,references,commands,docs,README.md,src,workflows} README.md ARCHITECTURE.md
```

- [ ] `bun run --filter "./plugins/codiel" build`、codielの `bun test`、型検査、lintが通る。`git status` に意図しない差分が無い。

## タスク5: 前後比較の題材

**ファイル:** `.agents/skills/codiel-ab/` の `SKILL.md`・`assets/answers.json`・`assets/contracts.json`・`assets/judge.md`、新規 `assets/ticket.md`

- [ ] 題材のコミットにある機能と重ならない要望を、AIが書いたチケットの文体で `ticket.md` に書く。
- [ ] `--intent "$(cat .agents/skills/codiel-ab/assets/ticket.md) 規模は標準で進める。"` のように、規模を文で指定して始める方法を `SKILL.md` に書く。#876 の後も同じ文を使う。
- [ ] 聞き取りの質問に、推奨か先頭の選択肢で答える規則があるかを確認し、足りなければ加える。
- [ ] `judge.md` の「受け入れ基準」を、v2とv3のどちらでも判定できる言葉に直す。
- [ ] `contracts.json` に、intent文書が `intent: v3` で、`## TOBE` に `###` の振る舞いを持つ検査を加える。改修前はv2なので、#874 の比較では改修前だけが違反になる。

## タスク6: レビュー・前後比較・マージ

- [ ] 差分のレビューを委譲し、採った指摘を直す。
- [ ] 標準と軽量のそれぞれについて、改修前後の比較と、同じコミット同士の比較に必要な本数を依頼者に示し、承認を得てから採取する。
- [ ] 設計書の「進め方」の基準で判定し、結果を比較結果の記録(`assets/ledger.jsonl`)とPRに書く。
- [ ] PRをdevへsquash mergeし、worktreeとブランチを消して、#874 がDoneになったことを確認する。
