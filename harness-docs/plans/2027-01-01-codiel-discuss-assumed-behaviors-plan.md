# discuss の論点を仮に決めた振る舞いへ広げる 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans。

**Goal:** AI が仮に決めた振る舞いを discuss の論点にし、決まった結果を議論の記録と同じコミットで `## TOBE` に反映する(Issue #877)。

**Architecture:** 変えるのは codiel の指示書で、`src/` は変えない。論点の基準は `preparing-design-agendas` に、反映の手順は `facilitating-design-discussions` に1か所だけ置き、design の再協議はその手順を参照する。

**Spec:** `harness-docs/design/2026-12-31-codiel-behavior-driven-intent-design.md` の「discussの論点」

## Global Constraints

- version は 1.6.0 のまま据え置く。
- run の途中で成果物を機械的に判定して止める仕組みを加えない。
- 指示書に他プラグインの名前と、リポジトリ固有のパスを書かない。
- `references/intent-format.md` は変えない。
- 指示書の例に、前後比較の題材(Todo の追加)を使わない。
- 軽量の run は対象外とする。

## 調べて分かったこと

- 今の規則は「`## TOBE` で合意済みの振る舞いは論点にしない」である。#876 で承認が無くなったので、合意済みの `## TOBE` は無い。
- `preparing-design-agendas` が読むセクションに `## 出典` が無い。依頼の原文を読まないと、依頼が求めた振る舞いと、AI が決めた振る舞いを分けられない。
- 標準の run(3ebbb5d9、各1本)では、Opus は `## TOBE` からも論点を2件立て、Sonnet は未確定事項と画面名だけを論点にした。Opus が論点の決定を `## TOBE` に書いたのは intent-sync のコミットで、test-spec の時点では反映されていなかった。
- `start-phase workflow` は、登録済みのサブ intent の変更を許す。サブは `start-phase workflow` の前に `sub-add` で登録するので、discuss でサブ intent を直しても開始できる。
- 前後比較の `contracts.json` と `answers.json` に、discuss のコミットの中身を前提にした項目は無い。

## 決めたこと

計画のレビューの指摘を反映した後の判断を書く。

- Ruling: 論点にするのは、別の選択でも依頼を満たせる `## TOBE` の振る舞いとする。依頼が触れていても、選択が分かれるなら含める。論点から外すのは、依頼から一通りに決まる振る舞いと、人が決めたと分かる振る舞いである。誤りなら、課題を AI が書いていて内容が違う場合に、adjust で直すまで気付かない。
- Ruling: 依頼の文も読める課題も無い intent は、記載を依頼とみなす。誤りなら、人が書いていない記載が論点から漏れる。
- Ruling: 「振る舞いが変わる」には、未確定の振る舞いが決まった場合を含める。誤りなら、discuss のたびに intent 文書の差分が少し増える。
- Ruling: Workflow モードでは、全サブの `## TOBE` も論点の材料にする。決定は、親と、その振る舞いを受け持つサブの両方に反映する。誤りなら、discuss で読む量が増えるだけである。
- Ruling: 決定を `## 合意済み事項` にも書く。書かないと、finalize が intent の時点の仮の判断を「人に聞かず決定」として写し、`## TOBE` と食い違う。
- Ruling: design の再協議で決まったことも、同じ手順で `## TOBE` に反映する。Workflow モードのサブで起きた再協議は対象外とし、既知の限界として記録する。サブの担当は `docs/intents/` を書き換えられず、人の答えはサブの `ruling.md` に入る。誤りなら、そのサブの `## TOBE` が古いまま残る。
- Ruling: 未決の論点では、`## TOBE` に書いた振る舞いをそのまま使い、design はそれに沿って決める。design に別の振る舞いを選ばせると、`## TOBE` に反映する場面が無く、レビューが未達と判定する。誤りなら、仮の振る舞いより良い案を design が採れない。
- Ruling: `reviewing-diffs` は変えない。決定の反映の漏れは、review の前の intent-sync が直す。所見にすると、直す担当が無く、サブでは人への問いになる。誤りなら、intent-sync も見落とした食い違いが残る。
- Ruling(前後比較の後): 「人に聞かず決定」の行を、論点にするものの列挙と完了の条件に入れる。Sonnet の run で、この行の空白の扱いと知らせ方が論点から漏れた。`id` の採番のような細かい論点が増えることは受け入れる。`## TOBE` の中身をすべて照らして書き出させる案は、論点が16件まで増えたので採らない。誤りなら、discuss の問いが増えるだけになる。
- Ruling(前後比較の後): 最初の依頼の文は全文を `## 出典` に書く。Sonnet の run で受け入れ条件が省かれた。誤りなら、intent 文書が長くなる。
- 採らなかった指摘: 「人に聞かず決定」の行と新しい基準の衝突(今もその行は継承せず、論点の候補にする)、テストの変更と「`src/` は変えない」の矛盾(変えないのは製品のコードである)。

## Review Focus

- `## 出典` が課題の URL だけの run で、依頼の内容を読まずに論点を作らないか。
- すべての振る舞いが依頼どおりの run で、比較のためだけの論点を作らず「論点なし」で進むか。
- v2 の intent で進行中の run で、反映先のセクションが分かるか。
- 最終確認と反映の間で中断した run が、反映を飛ばさずに再開するか。
- 推奨案の一括採用でも、反映が行われるか。

### タスク 1: 論点の基準

**Files:** `plugins/codiel/skills/preparing-design-agendas/SKILL.md`

指示書は、prompt-smith を起動し、その規律に従って書く。

- [x] 読むセクションに `## 変更履歴` と `## 出典` を加え、依頼の内容の読み方を書く。Workflow モードでは全サブの文書も読む。
- [x] 論点にするものを、未確定事項・仮に決めた振る舞い・実現方法の分岐・スコープの線引きの4つの箇条書きにする。論点にしないものは、「決めたこと」の1つ目の判断に合わせる。
- [x] 判断の例を、論点にするものとしないものの2つ置く。
- [x] 完了の条件に、すべての振る舞いを依頼と照らしたことを加える。

### タスク 2: 決定の反映

**Files:** `plugins/codiel/skills/facilitating-design-discussions/SKILL.md`、同 `references/design-walkthrough.md`、`plugins/codiel/skills/orchestrating-runs/SKILL.md`(§2.1)、`plugins/codiel/skills/capturing-intent/references/workflow-intents.md`、`plugins/codiel/skills/` の `reviewing-diffs/SKILL.md`・`writing-design-docs/SKILL.md`

- [x] 「intent 文書への反映」のセクションを作り、チェックリストの8から参照する。コミットを9にする。反映するのは `## TOBE`・`## 非スコープ`・`## 合意済み事項`・`## 未確定事項`・`## 変更履歴` とする。
- [x] コミットの対象に、直した intent 文書を加える。
- [x] 中断再開は今の記述のままとする。全論点が決定済みなら最終確認に戻り、反映も通る。反映の途中で中断したときに `## 変更履歴` が重ならないよう、反映のセクションに書く。
- [x] ウォークスルーの手順3で、`discussion.md`、intent 文書、`design.md` の順に直す。§2.1 に、3つを同じコミットに入れると書く。
- [x] §2.1 の「チェックリスト8」を9に直す。ほかに参照は無い。
- [x] `workflow-intents.md` の「discuss で読むのは親の文書だけである」を消す。
- [x] サブの増減が決まったときの扱いを、反映のセクションに書く。

### タスク 3: テスト・文書の追随

**Files:** `plugins/codiel/src/__test__/codiel-state.workflow-mode.test.ts`、`plugins/codiel/README.md`、`README.md`、`plugins/codiel/docs/DESIGN.md`、`plugins/codiel/docs/skill-flowcharts.md`、`plugins/codiel/docs/format-change-checklist.md`

- [x] `start-phase workflow` が通るテストのコミットに、登録済みのサブ intent を加える。今の動きを固定するテストなので、最初から通る。
- [x] 両方の README に、仮に決めた振る舞いを discuss で聞くことと、決定が intent 文書に入ることを書く。
- [x] `DESIGN.md` の「19. 1.6 の変更」に `#877` の項を加え、フロー図とチェックリストを追随させる。
- [x] `bun run --filter "./plugins/codiel" build`、`bun run lint`、`bun run typecheck`、codiel の全テストを通す。

### タスク 4: 前後比較

- [x] PR のレビューが終わった後のコミットで、標準の Sonnet と Opus を1本ずつ採る。改修前には #876 の改修後(3ebbb5d9)の結果を使う。マージされた d81c6e9b との差は、指示書の2文である。
- [x] `judge --reps 2` と `report` を実行する。計画と設計の観点を重点的に読む。
- [x] 条件は改修前と揃える。題材は `.agents/skills/codiel-ab/assets/ticket.md`、規模の指定は「規模は標準で進める。」、`--start` は `423a99f`、`answers.json` は変えない。
- [x] `stream.jsonl` で、discuss のコミットに intent 文書が含まれることと、`discussion.md` の各決定が、その時点の `## TOBE` と一致することを確かめる。
- [x] 改修後が質の判定で負けたら、追加の本数を示して利用者に聞く。総合では負けなかったので、追加していない。同じコミット同士の差は Sonnet にしか無いので、Opus は参考値とする。

答える規則は推奨案を選ぶので、仮の振る舞いを覆す場合と「論点なし」の場合は、この比較では確かめられない。追加の run は承認の範囲外なので、PR 本文に、確かめていない範囲として書く。
