# adjustを割り込み前のフェーズから再開する 実装計画(#875)

> **エージェント向け:** `superpowers:executing-plans` で、タスクを順に実行する。進み具合は `- [ ]` で記録する。

**目的:** 途中の要望をadjustの中で反映し終え、割り込み前のフェーズから再開できるようにする。

**進め方:** `codiel-state` の `adjust-end` から戻り先の指定とコミットの検査を外し、代わりに連続性の検査の起点を書き換える。次に指示書、最後に説明の資料を追随させる。

**設計書:** `harness-docs/design/2026-12-31-codiel-behavior-driven-intent-design.md` の「割り込み前のフェーズへ戻すadjust」。直す範囲、通すテスト、再開する場所の表は設計書に従い、この計画には書き写さない。

## 範囲

| 項目 | #875 で変えるか |
| --- | --- |
| adjustでのTOBEの直し方 | 変える。intent文書を直接直し、ドラフトも承認も使わない |
| `intent-drafts/` のうちadjustが使う分 | 変える。使わなくなる |
| 止まったrunの再開と新規のrunの承認、`intent-drafts/` の残り | 変えない。#876 で扱う |
| 止めたadjustの `reopen --to <フェーズ>` | 変えない。戻り先の表の置き場だけを `resume.md` に移す |

## 全体の制約

- 指示書はprompt-smithの規律で書く。経緯と根拠は `docs/DESIGN.md` に書く。
- 全テストを流したか、コミットし終えたかを `adjust-end` で検査しない。指示書にだけ書く。
- `scripts/` と `dist/` は手で編集せず、ビルドで作る。
- バージョンは1.6.0のまま据え置く。
- `adjust.md` の見出し「要望の反映」「終え方」「途中で切れたとき」は、ほかの指示書が名前で引いているので残す。

## この計画で決めたこと

| 項目 | 決定 |
| --- | --- |
| `--to` の値 | 無しと `continue` は同じに扱う。ほかの値は、`--to` が要らないことと、前のフェーズからやり直すなら `stop` の後に `reopen --to` を使うことを伝えて失敗する |
| 検査の順 | 待ち、ブランチ、起点の祖先の順。どれも、書き換える前に失敗させる |
| `passedHead` の書き換え | 値を持つ `passed` のフェーズだけ。値の無いフェーズには書かない |
| 書き換えの条件 | `state.adjust.startHead` と今のHEADが違うとき |
| adjustの間のコミットの時点 | adjustで変えたものは、割り込んだ時点によらず `adjust-end` の前にコミットする。割り込みの前から残る書きかけと `docs/chat/` は、コミットしなくてよい。`adjust.md` の「要望の反映」にある「割り込んだ時点」と「コミットする時点」の表は消す |
| 割り込みで合図を待つか | triageの後にrunが自分で入ったadjustと、PR待ちから戻したadjustだけ、人の合図を待つ。人の要望で入ったadjustは待たない。どちらか分からないときは人に聞く |
| `from` が `adjust` のときのfinalize | `adjust-end` は、`awaiting_human` のfinalizeを `pending` に戻す。runは `active` になり、`resume` を呼ばずにfinalizeを最初から行う |
| 並列のtest-specとdev-planの間の割り込み | `fromPhaseStatus` が `passed` でも、`in_progress` のフェーズがあれば、その続きから進める |
| test-loopの途中で製品のコードかテストを変えたとき | 再開した後、test-loopを全テストの回帰からやり直す |
| test-specを飛ばしたrunで仕様を作ったとき | test-codeを通す前なら、test-codeを飛ばさず、作った仕様のディレクトリを登録する。通した後なら、テストもadjustで書く |
| 途中で加えたサブ | adjustで、`status` を `in-progress` にしたサブintentを書いてコミットする。再開した後、「サイクル」の繰り返しの条件を判定する前に、進みの表に無いサブを「始め方」の手順1と同じに登録し、親ブランチをpushする。「終わり方」の手順1でも、登録し忘れたサブが無いことを確認する |
| 登録の前に止まったサブ | 止まったrunの再開では、adjustで加えた未登録のサブを残して進み、再開した後のサイクルで登録する |
| adjustでの報告の置き場 | 全テストの回帰は `reports/test-run-<n>.md` に続きの番号で書く。ほかの委譲の返答は `waits/<id>.md` だけに残す |
| 残った待ちの扱い | adjustの途中でセッションが切れたときは、今も許可している `wait-clear` で消し、報告の無い委譲を出し直す |
| PRの本文 | prフェーズを通した後の `codiel(adjust):` のコミットに `## TOBE` の変更があれば、finalizeの手順7のpushの後に `reports/pr-body.md` を直し、`references/services/vcs-<vcs>.md` の「PR を作る」にある更新の手順を行う |
| 指示書への書き方 | 設計書の表は、参照にせず指示書の中に書く。プラグインの利用者は `harness-docs/` を読めない |
| intent-syncでテストの書き換えを止めたときの案内 | 「戻すフェーズは人が決める」を、triageと同じ「人に伝えてadjustで直す」に替える |

## タスク1: `codiel-state` とhook

**ファイル:** `src/codiel-state.ts`、`src/git.ts`、`src/hooks/lib.ts`、`src/hooks/guard-bash.ts`(コメントだけ)、`src/hooks/guard-write.ts` と、それぞれの `__test__/`

- [ ] テストを先に書き、失敗することを確認する。`codiel-state.adjust.test.ts` に加えるもの:

| 状況 | 期待する結果 |
| --- | --- |
| test-codeを通した後(フェーズの間)に割り込み、製品のコードをコミットして `adjust-end` | 成功し、`start-phase implement` も成功する |
| designを通した後に割り込み、製品のコードをコミットして終え、test-specとdev-planを通す | `start-phase test-code` が成功する |
| implementの途中で割り込み、コミットして終える | implementは `in_progress` のまま、`steps` は変わらない |
| test-specが `passed`、dev-planが `in_progress` で割り込む | test-specの `passedHead` だけが今のHEADになる |
| `rebaseHead` を持つrunで割り込み、コミットして終える | `rebaseHead` が今のHEADになる |
| `rebaseHead` を持たないrun | `rebaseHead` は作られない |
| HEADが動いていない | `passedHead` と `rebaseHead` は変わらない |
| skip-phaseで通した、`passedHead` の無いフェーズ | `passedHead` は作られない |
| Workflowモードでコミットして終える | サブのstateのファイルは変わらない |
| test-codeを通す前に製品のコードを変えた | `implementedBeforeRewind` が真になる |
| test-codeを通した後に製品のコードを変えた、またはintent文書とrunの文書だけを変えた | `implementedBeforeRewind` は変わらない |
| dev-planが `passed`、test-specが `in_progress` で割り込む | 終えた後もtest-specは `in_progress` のまま。`pass-gate test-spec` の後に `start-phase test-code` が成功する |
| `adjustEnabled` がfalseのrunで、`mark-ask finalize` の後に割り込む | 終えた後、runは `active`、finalizeは `pending`。`finalize` が成功する |
| 今のブランチがrunのブランチと違う | 失敗し、文に `git switch <ブランチ>` がある |
| 履歴を書き換えて起点が祖先でなくなった | 失敗し、文に起点のハッシュと `git reflog` がある。`adjust` は残る |
| 待ちが残っている | 失敗し、文に待ちのidと `wait-done` がある |
| `--to design` | 失敗し、文に `--to` が要らないことと `reopen` がある |
| コミットしていない変更がある | 成功する |
| `startTree` を持つ古いstate | 成功する |

- [ ] 期待が変わる既存のテストを直す。
  - `adjust.test.ts`: 222〜304行(intent文書以外の変更、作業ツリー、`docs/chat/`)と333〜391行(フェーズ名の戻し)は、上の表のテストに置き換える。`docs/chat/` を数えない `reopen` のテストと、その補助の `chatRun`・`writeChat` は残す。gitのルートより下に `.codiel` がある構成も、`reopen` のテストとして残す。143行の拒否のリストから `wait-add` を外し、`wait-add` と `wait-done` が通ることを加える。412行は成功に変える。598行は、割り込みの後も `steps` が残ることの確認に変える。104行の `startTree` は、無いことの確認に変える。
  - `gitTreeFingerprint` のテストは、`git.test.ts` と `adjust.test.ts` の両方から消す。
  - `codiel-state.subs.test.ts` 179行: workflowの実行中は `sub-add` が成功し、通した後は失敗する。親がadjustの間の拒否は残す。
  - `guard-bash.reasons.test.ts` 90行: 案内に「直しかけの変更」があり、「adjust-end は人が行う」が無い。
  - `helpers/codiel-state-fixtures.ts` の `passAdjust` は `--to` を付けない。
- [ ] `codiel-state.ts` を直す。
  - `ADJUST_ALLOWED` に `wait-add` と `wait-done` を加える。
  - `adjustContinueProblem` を、上の「検査の順」だけを行う `adjustEndProblem(root, st, adjust): string | null` に替える。
  - `adjust-end` で、書き換えと `implementedBeforeRewind` の記録を行い、`from` が `adjust` なら `awaiting_human` のfinalizeを `pending` に戻す。
  - `startTree`、`adjustSkips`、`reopen` の事前の確認にある指紋の呼び出しを消す。`rewindRun` のコメントのうち `adjust-end` から呼ぶ旨も直す。
  - `sub-add` の条件を `pending` か `in_progress` に広げる。
  - 文言を直す: `adjustProblem`、`complete-phase adjust`、`finalize` の `--to` を消す。
- [ ] `git.ts` から `gitTreeFingerprint` と、使わなくなるimportを消す。
- [ ] `lib.ts` のpushとPRの拒否の文を「直しかけの変更をPRへ出さないため」に改める。次の手は「pushとPRは、adjustを終えた後のフェーズが行うので、ここでは行わずに直しを続ける」とし、委譲先が報告で返す案内は残す。
- [ ] `guard-write.ts` 385〜390行の案内を、「この計画で決めたこと」のとおりまとめる。
- [ ] `bun run --filter "./plugins/codiel" build` の後、`bun test plugins/codiel`・`bun run lint`・`bun run typecheck` を通す。

## タスク2: 指示書

- [ ] `skills/orchestrating-runs/references/adjust.md` を書き直す。残す見出しは次のとおり。

| 見出し | 書くこと |
| --- | --- |
| 入り方 | 今の内容。`fromPhaseStatus` までの表も残す |
| 会話の間 | 使えるコマンドに `wait-add`・`wait-done` を加える。委譲は本文 §3 のとおり待ちを記録する。Workflowモードのサブの直し方に、新しいサブの加え方を足す |
| 要望の反映 | 設計書の「直す範囲」の全内容。2つの表のほか、implementを始める前でも人が直接頼めば製品のコードを変えてよいことと、test-specを飛ばしたrunで仕様を作る場合を含む。含めない要望は `## 非スコープ` に書く。レビューは人が頼んだときだけ |
| 終え方 | 合図を待つかの決定、コミットと待ちの片付け、`adjust-end --slug <slug>`、設計書の「再開する場所」の表。並列のフェーズとtest-loopの途中の扱いも、決めたことのとおり書く |
| 作業中の単位 | 設計書の同じ名前のセクションの全内容。再開した直後にここを読むことを「終え方」から指す。`phase-implement.md`・`phase-test-code.md`・`phase-test-loop.md` には同じ内容を書かない |
| intent 草案と run の外の文書 | 草案を書いた所見と、起票した所見の `review-<m>.md` への記録だけを残す |
| PR 待ちから戻ったとき | 今の内容 |
| 途中で切れたとき | 残った待ちの扱いを加え、`intent-drafts/` と `continue` の記述を消す |

- [ ] `resume.md`: 「止まった run の再開」の直後に「戻り先の表」を移し、`continue` の行を消す。手順1の `intent-drafts/` の文は、「直しかけの要望は、再開した後にadjustへ入り直して続ける」に替える。intent-syncの「adjust で含めないと決めた要望の行は数えない」を消す。
- [ ] `skills/orchestrating-runs/SKILL.md`: 30・172行(終わり方)、111・112行(`config.json`)、§2.1(`pass-gate` の後のコミットの禁止からadjustを除く)、265行(割り込みの規則)。
- [ ] `phase-finalize.md`: 3行の `--to continue` を消し、手順7にPRの本文の更新を加える。
- [ ] `phase-workflow.md`: 「サイクル」の繰り返しの条件と「終わり方」の手順1に、途中で加えたサブの登録と確認を加える。
- [ ] `phase-test-spec.md` の「テストを作るかの判定」の手順4と「再開」、`phase-test-code.md` の手順1、`phase-implement.md` の通すテストを「なし」にする条件、`resume.md` 34行: test-specを飛ばしたrunで、adjustが仕様を作った場合の分岐を加える。
- [ ] `delegation-env.md` の「報告の置き場」にadjustの回帰の行を加える。`SKILL.md` 203行の `delegation-env.md` を読む時点と、`running-regression-tests/SKILL.md` のrun経由の説明にadjustを加える。
- [ ] `capturing-intent/`: `SKILL.md` 93・95行のadjustの記述、`workflow-intents.md` 71行のadjustの条件と「adjust で intent に戻す」のセクションを消す。「再開」の項目2は、adjustで加えた未登録のサブを許すように直す。`active-run-check.md` 10行は、`adjust-end` を人の操作と読める書き方を直す。
- [ ] `references/intent-common.md` 27行から「adjust」と `adjust-end` を消す。
- [ ] `initializing-harness/SKILL.md` 182行から、`adjust-end` の後に書く旨を消す。
- [ ] `grep -rnE 'adjust-end --to|戻り先|intent-drafts|continue' skills references commands` の残りを1件ずつ読み、止まったrunの再開とintentの承認だけになったことを確認する。

## タスク3: 説明の資料

- [ ] `docs/DESIGN.md`: §1〜§3の今の動きの記述、§14の「adjust」、§19に #875 の記録(変えたこと、`rebaseHead` を記録する案を採らなかった理由、既知の限界)。既知の限界には、adjustの間はテストの書き換えの保護が委譲先にも掛からないことを書く。
- [ ] `docs/skill-flowcharts.md`: `adjust -> intent` の線を消し、割り込んだフェーズへ戻る線に替える。
- [ ] `docs/guard-bash-policy.md` 9・10番、`docs/guard-write-policy.md` 12番、`docs/format-change-checklist.md` の「要望の反映」の項目。
- [ ] `README.md`: フェーズの図、244行、「adjust フェーズ」のセクション(戻り先の表を消す)。ルートの `README.md` 168行。

## タスク4: 実機確認

使い捨てのスクリプトを、リポジトリの外に置く。sandboxの準備と結果の取り出しは `tools/codiel_ab.py` の関数を呼び、`drive()` は複製して、差し込みと台本どおりの返答を加える。ビルドしたcodielは `--plugin-dir` で渡すので、インストール済みのキャッシュは使わない。

題材は `.agents/skills/codiel-ab/assets/ticket.md`、規模は軽量、モデルはSonnet、本数は1本とする。`sbx exec` に `-e AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE=1` を付ける。

要望を差し込むときは、メインのセッションが出したBashの許可の要求を「利用者が止めた。続く発言を読む」と断り、続けてuserメッセージで要望を送る。`agent_id` を持つ要求は委譲先のものなので断らない。

| 時点 | 差し込む条件 | 確認すること |
| --- | --- | --- |
| implementの途中 | implementが `in_progress` で、`merged` のステップが1件以上、`pending` か `running` のステップが1件以上ある。ステップが1件だけの計画なら、そのステップが `running` か `reviewing` の時点 | TOBE・`dev-plan.md`・マージ済みのコードが直り、影響を受けるステップが作り直され、implementの続きから進む |
| フェーズの間 | implementが `passed`、test-loopが `pending` で、コマンドに `start-phase test-loop` がある。`pass-gate implement` と1回のBashにまとまっていたら許可し、test-loopが `passed` でintent-syncが `pending` の時点で差し込む | コードをコミットして `adjust-end` を呼んだ後、次の `start-phase` が成功する |
| triageの後 | triageの後のadjustに入って、質問かターンの終わりで人を待った時点。要望を送り、次に待った時点で終わりを告げる | 合図の前は終えず、合図の後にfinalizeへ進む |

- [ ] 戻り先を選ぶAskUserQuestionが出ていないことを、runのディレクトリの `proxy.jsonl` で確認する。
- [ ] 2回目の差し込みがtest-loopの後になったときは、`passedHead` の書き換えを実機で確認できていない。implementの途中で止めた記録から、同じ書き換えがコード系のフェーズの開始を通すことを `codiel-state` の単体で確認し、その旨をPRに書く。
- [ ] 結果と、実機で確認していない範囲(WorkflowモードとPRの本文の更新)をPRの本文に書く。

## 見落としやすい入力

- `awaiting_human` の問いの間に割り込み、要望でその問いの答えが決まった場合。`from` が `adjust` 以外なら、`adjust-end` の後は `awaiting_human` に戻るので、聞かずに `resume` を呼ぶ(`adjust.md` の「終え方」)。
- 割り込みの前から残る書きかけがある場合。コミットせずに `adjust-end` が通る(タスク1のテスト)。
- 止めたadjustを `reopen --to adjust` で戻してから終える場合。起点は止める前のHEADのままで、`passedHead` が書き換わる(412行のテスト)。
