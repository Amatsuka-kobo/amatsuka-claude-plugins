# guard-write の確認と拒否の方針

guard-write の確認(ask)の分岐14個と拒否(deny)の分岐2個の一覧である。確認の分岐は、行き先を「通す」か「理由付きの拒否」のどちらかに決めた(#678)。#679でこの一覧のとおりにguard-writeを変え、今のguard-writeに確認の分岐は無い。行番号は、#678の時点の `plugins/codiel/src/hooks/guard-write.ts` で `emit(` を書いた行である。guard-writeのmatcherは `Edit|Write` なので、NotebookEditとMultiEditはどの分岐も通らない。

## 行き先を決めた基準

拒否にするのは、取り消しにくい操作を止める分岐と、テストの保護に要る分岐だけである。

- gitで戻せる書き込みは通し、`state.json` のように壊すと復旧できないものは拒否する。
- テストの保護は残す。保護を当てるかを判定できないときに止める分岐も、一緒に残す。

確認は、答える人がいない実行(バックグラウンドのエージェント・workflowのサブ・`claude -p`)では拒否になる。そのため、人のいないrunでは確認の分岐がすべて拒否として働いていた。

## 分岐の一覧

「変更前」は#678の時点の判定、「行き先」は#679で変えた後の今の判定である。

| # | 行 | 変更前 | 止めるもの | 守るもの | 行き先 | 理由 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 240 | deny | `state.json` とサブの `archive/*.json` への書き込み | フェーズの順序と通過の記録 | 拒否 | 壊すと復旧できず、飛ばしたフェーズが記録では通ったことになる |
| 2 | 275 | deny | runがactive・awaiting_humanの間の `.codiel/config.json` への書き込み | テストの保護 | 拒否 | `testsDir` を書き換えると、テストの保護が黙って外れる |
| 3 | 293 | ask | サブのstateが読めないときの、サブのworktreeへの書き込み | サブのテストの保護 | 拒否 | フェーズが分からず、テストの保護を当てられない |
| 4 | 306 | ask | サブのstateの形が欠けているときの、サブのworktreeへの書き込み | 同上 | 拒否 | 同上 |
| 5 | 313 | ask | 進行中でないサブのworktreeへの書き込み | 人の判断を待つ間のサブの成果物 | 通す | gitで戻せる。テストの保護は後の判定で当たる |
| 6 | 397 | ask | フェーズを始める前のサブのworktreeへの書き込み | サブのフェーズの記録 | 通す | gitで戻せる |
| 7 | 433 | ask | intent-syncの外での `docs/intents/design/**` への書き込み | 持続層の設計資料 | 通す | gitで戻せる |
| 8 | 444 | ask | intent-syncとfinalizeの外での `docs/intents/domains/**` への書き込み | 持続層の領域ファイル | 通す | gitで戻せる |
| 9 | 451 | ask | 決まったフェーズの外での、runの外の `docs/intents/*.md` への書き込み | ほかのrunのintent文書 | 通す | gitで戻せる |
| 10 | 474 | ask | intent-syncでの、`.codiel/`・`docs/`・testsDir・runsDirの外への書き込み | test-loopを経た成果物 | 通す。記録されたテストは#12で拒否する | gitで戻せる。後のreviewを通り、ベースブランチへは人がマージする |
| 11 | 487 | ask | config.jsonが不正なときの、テストの保護を当てるフェーズの書き込み | #12の判定 | 拒否 | 通すと、テストの保護が黙って外れる |
| 12 | 503 | ask | `spec.md`・`cases.md`・記録されたテストの書き換え | テストの期待値 | 拒否 | テストの保護は残す。期待値を実装に合わせると、テストの合格が意味を失う |
| 13 | 513 | ask | config.jsonが不正なときの、コードを書くフェーズの書き込み | #14の判定 | 通す | #14と一緒に外す |
| 14 | 521 | ask | コードを書くフェーズでのrunの文書の書き換え | 承認済みの `design.md` などのrunの文書 | 通す | runの文書はコミットするので、gitで戻せる |
| 15 | 530 | ask | pr・review・triage・finalizeでの `.codiel/` の外への書き込み | test-loopとreviewを経た成果物 | 通す。テストは#12で拒否する | gitで戻せる。ベースブランチへは人がマージする |
| 16 | 535 | ask | guard-writeの内部エラー | すべての判定 | 拒否 | `state.json` の判定より前で起きた場合は、通すと `state.json` を壊せる |

## 通す分岐の変え方

`emit` をその場で `pass()` にする分岐と、消して後の判定へ進める分岐がある。

| # | 変え方 |
| --- | --- |
| 5・6 | 分岐を消し、後の判定へ進める。#5をその場で `pass()` にすると、進行中でないサブのテストの保護が外れる。`status` の無いサブのstateも、フェーズを読めればここを通ってテストの保護が当たる |
| 7〜9 | パスが当たれば、フェーズを問わず `pass()` にする。ブロックごと消すと後の判定に回り、config.jsonが不正なときに#11で止まる。`state.intent` とサブintentの文書を通していた分岐は、この範囲に含まれるので消す |
| 13・14 | 分岐を消す。test-codeはconfig.jsonが不正でも通る |
| 10 | intent-syncで今通る範囲(`.codiel/`・`docs/`・testsDir・runsDir)は先に通し、残りはテストの保護(#11・#12)を当ててから通す |
| 15 | `.codiel/` は先に通し、残りはテストの保護(#11・#12)を当ててから通す |

テストの保護を当てるフェーズは、今のworkflow・implement・test-loop・fix-loopに、intent-sync・pr・review・triage・finalizeを加える。加えた5つのフェーズでは、上の表で先に通す範囲を保護より前に判定する。そのため、intent-syncのtestsDirの下の `spec.md`・`cases.md` は今と同じに書ける。今はこの5つのフェーズでのテストの書き換えを#10と#15が止めているので、2つを通すだけにすると素通しになる。`set-test-edit` で保護を外せるのは、test-loopとfix-loopのままである。adjustの間はrunの `status` がawaiting_humanなので、これらの判定に届かずに通る。

## 拒否の理由の文に書く次の行動

理由の文には、何が起きたか・原因・次の行動を書く。委譲先の担当は書かずに報告で返し、サブの担当は `undecided` で返して `reason` に理由の文を入れる。

| # | 次の行動 |
| --- | --- |
| 1 | `codiel-state` のコマンドで変える |
| 2 | 変更が要るときは、利用者に変えてもらう |
| 3・4 | サブのstateを直さずに、人にstateの不具合として知らせる |
| 11 | `.codiel/config.json` を人に直してもらう(runの間はAIが書き換えられない) |
| 12 | テストを変えずに実装を直す。test-loopで原因がテスト側にあると確かめた `broken` と、fix-loopでテストに向く所見は、`set-test-edit` で保護を外して書き、`clear-test-edit` で戻す。intent-syncでは書かずに人に知らせる(戻すフェーズは人が決める)。pr・reviewではfix-loopの所見として直し、triage・finalizeでは人に伝えてadjustで直す。サブのマージでテスト仕様か記録されたテストが競合したときは、`git merge --abort` で取り消し、マージ後にテストが落ちたときと同じく `sub-reset --from fix-loop` で次のサイクルの修正に戻す。修正の担当が `set-test-edit` で保護を外して親ブランチを取り込み、競合を直す。サブを作り直すと、行を加え合っただけの競合でもdesignまで戻り得るので、作り直しにはしない。ほかの場面でテストの誤りが疑われるときは、書き換えずに人に知らせる |
| 16 | 書き方を変えて繰り返さず、hookの不具合として人に知らせる |

## #679が追随する箇所

- `plugins/codiel/src/hooks/guard-write.ts` の#3〜#16と、#2の拒否の文とコメントのうちrunの文書の確認に触れる箇所
- `plugins/codiel/src/hooks/guard-bash.ts` の、config.jsonを守る理由にrunの文書の確認を挙げる拒否の文とコメント
- `plugins/metatron/src/guard-docs.ts` の、codielのguard-writeが内部エラーで確認を返すと書いたコメント
- `plugins/codiel/src/hooks/__test__/guard-write.*.test.ts` の、確認を期待するテスト
- 設計書の、guard-writeが確認を返すという記述(§1の表の「役割別書き込み制御」、§4のテストの保護、§8のhookの表、持続層への書き込み、「hookがサブの文脈で確かめること」)
- `skills/orchestrating-runs/references/sub-contract.md` の「hookが止めたとき」の確認の一覧
- `skills/orchestrating-runs/references/phase-workflow.md` の、hookの確認を人に聞く記述と、記録されたテストの競合の解消をhookが人に確かめるという記述
- READMEの「hookのガードが止めるもの・止めないもの」の、guard-writeが確認を出すという記述と、Workflowモードの説明の、競合したテスト仕様をオーケストレーターが直すときの記述
- READMEと設計書の§8の、config.jsonを守る理由にrunの文書の確認を挙げる記述

## 変えないもの

- guard-bashは `guard-bash-policy.md` で扱う。
- 分岐を外しても、残る分岐の判定の順序は変えない。
