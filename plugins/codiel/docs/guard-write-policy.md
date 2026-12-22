# guard-write の確認と拒否の方針

guard-write の確認(ask)と拒否(deny)の分岐 24 個に、残す・改める・外すのどれかを決めた一覧である(#577)。#578〜#580 と、ドメインの境界を外す Subtask は、この一覧に沿って guard-write を変える。行番号は 2026-12-17 の dev(5e04bb40)の `plugins/codiel/src/hooks/guard-write.ts` のものである。guard-write の matcher は `Edit|Write` なので、NotebookEdit と MultiEdit はどの分岐も通らない。

## 方針を決めた基準

分岐は止める目的で次の 5 つに分けた。AGENTS.md の「AIハーネスを作るとき」に合わせ、規則で縛るのは「安全」だけにし、ほかは手順へ回すか、判定できないときに止めるか、外す。

| 区分 | 止める目的 | 方針 |
| --- | --- | --- |
| 安全 | 後で見つけにくく、run の結果を信頼できなくする書き込みを防ぐ。run の状態の改変、テストの改変、承認済みの文書の改変、review を経ない変更がこれに当たる | 残す |
| 手順へ回す | 正しいフェーズや手順が別にある | 残し、回す先を理由の文で名指しする |
| 判定できない | state・設定・パスが壊れていて、ほかの分岐を判定できない | 残し、直し方を理由の文に書く。判定する相手の分岐を外すときは一緒に外す |
| 作業の取り違え | 担当が自分の範囲の外を書くことを防ぐ。書いた変更は git で戻せ、後の test-loop と review を通る | 外す |
| 受け皿 | 許す場所を書き出し、残りをすべて止める | 外す |

確認は、答える人がいない実行(バックグラウンドのエージェント・`claude -p`)では拒否になる。そのため、残す分岐は、止めたときにエージェントが次に取れる手を理由の文に書く(下の「#580 で直す理由の文」)。

## 分岐の一覧

| # | 行 | 判定 | 止めるもの | 守るもの | 止めないときの代償 | 区分 | 方針 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 287 | deny | `state.json` とサブの `archive/*.json` への書き込み | フェーズの順序と通過の記録 | フェーズを飛ばしても記録上は通ったことになり、後から見分けられない | 安全 | 残す |
| 2 | 325 | deny | run の間の `.codiel/config.json` への書き込み | #16 と #18 の保護 | testsDir と runsDir を書き換えると、テストと run の文書の保護が黙って外れる | 安全 | 残す |
| 3 | 343 | ask | サブの state が読めない | サブの分岐の判定 | 壊れた state のまま書くと、サブのテストの保護が当たらない | 判定できない | 残す(#580) |
| 4 | 356 | ask | サブの state の形が欠けている | 同上 | 同上 | 判定できない | 残す(#580) |
| 5 | 363 | ask | 進行中でないサブの worktree への書き込み | 人の判断を待つ間のサブの成果物 | 人が判断する前に成果物が変わる | 手順へ回す | 残す(#580) |
| 6 | 429 | ask | フェーズを始める前のサブの worktree への書き込み | サブのフェーズの記録 | `start-phase` の前の書き込みが、どのフェーズの成果物か分からなくなる | 手順へ回す | 残す |
| 7 | 436 | ask | Workflow モードで `..` を含むパス | #10 の判定と、Workflow モードの #16・#18 の判定 | symlink の後ろの `..` で、判定と違う場所へ書ける。testsDir・runsDir へも、#16・#18 に当たらずに書ける(標準モードは今もこの水準) | 判定できない | #10 と一緒に外す |
| 8 | 442 | ask | Workflow モードで指す先の無い symlink | #7 と同じ | 指す先に新しいファイルができ、判定と違う場所へ書ける | 判定できない | #10 と一緒に外す |
| 9 | 450 | ask | Workflow モードで symlink が worktree の外を指す | #10 の判定 | worktree の中に見えるパスで外へ書ける | 判定できない | #10 と一緒に外す |
| 10 | 484 | ask | Workflow の実行中に、サブの worktree の外へ書く | サブの担当の書き込みの範囲 | 親のブランチに変更が混ざる。git で戻せ、親の test-loop と review を通る | 作業の取り違え | 外す(新しい Subtask) |
| 11 | 504 | ask | intent-sync の外での `docs/intents/design/**` への書き込み | 持続層の設計資料 | 未承認の内容が持続層に残る。git で戻せる | 手順へ回す | 残す |
| 12 | 515 | ask | intent-sync と finalize の外での `docs/intents/domains/**` への書き込み | 持続層の領域ファイル | 同上 | 手順へ回す | 残す |
| 13 | 522 | ask | 決まったフェーズの外での、run の外の `docs/intents/*.md` への書き込み(run の intent はどのフェーズでも通る) | ほかの run の intent 文書 | ほかの run の承認済みの intent が変わる。git で戻せる | 手順へ回す | 残す(#580) |
| 14 | 539 | ask | 文書フェーズで、`docs/`・`.codiel/`・testsDir・runsDir の外への書き込み | intent〜dev-plan では承認前のコード。intent-sync では test-loop を経た、`docs/`・testsDir・runsDir の外のコードとテスト | intent〜dev-plan で書いたコードは、PR へ進む run では後の test-loop と review を通る。intent-sync は test-loop の後なので、書いたコードと記録済みのテストが test-loop を経ずに PR へ出る。intent-sync の間の `docs/`・testsDir・runsDir への書き込み(`spec.md`・`cases.md`・`design.md` を含む)は今も通る | intent〜dev-plan は受け皿。intent-sync は安全 | intent〜dev-plan は外す(#578)。intent-sync は残す(#580) |
| 15 | 552 | ask | config.json が不正で、テストの保護を判定できない | #16 の判定 | テストの保護が黙って外れる | 判定できない | 残す(#580) |
| 16 | 567 | ask | 実装・修正のフェーズでのテストの書き換え | テストの期待値 | 期待値を実装に合わせると、テストの合格が意味を失ったまま PR に出る | 安全 | 残す(#580) |
| 17 | 578 | ask | config.json が不正で、run の文書を判定できない | #18 の判定 | run の文書の保護が黙って外れる | 判定できない | 残す(#580) |
| 18 | 586 | ask | コードを書くフェーズでの run の文書の書き換え | 承認済みの `design.md` などの run の文書 | review が照らす基準が動き、ずれた実装が通る | 安全 | 残す(#580) |
| 19 | 612 | ask | 同じ worktree を記録した要素が 2 つ以上あり、ドメインを決められない | #22 の判定 | 違うドメインの範囲で判定する | 判定できない | #22 と一緒に外す |
| 20 | 660 | ask | ドメインマップが外を指して読めない | 同上 | ドメインの境界が黙って外れる | 判定できない | #22 と一緒に外す |
| 21 | 671 | ask | ドメインがドメインマップに無い | 同上 | 同上 | 判定できない | #22 と一緒に外す |
| 22 | 679 | ask | ドメインの範囲の外への書き込み | 担当のドメインの範囲 | 範囲の外の変更が入る。git で戻せ、後の test-loop と review(fix-loop では回帰と再レビュー)を通る | 作業の取り違え | 外す(新しい Subtask) |
| 23 | 692 | ask | phase が null・pr・review・triage・adjust・finalize(どの集合にも無いフェーズ)で、`.codiel/` の外への書き込み | test-loop と review を経た成果物 | pr 以降の変更は test-loop と review を経ずに PR へ出る | 安全(phase が null のときは受け皿) | pr 以降は残す(#580)。null は外す(#578) |
| 24 | 694 | ask | guard-write の内部エラー | すべての判定 | 判定が黙って外れる | 判定できない | 残す(#580) |

## #578 で外すもの

intent・discuss・design・test-spec・dev-plan と phase が null の間は、#14 と #23 の受け皿を外し、`docs/intents/**` の規則(#11〜#13)より後に来る書き込みをすべて通す。phase が null になるのは、run を作った直後で intent フェーズを始める前である。intent-sync は test-loop の後にあるので外さず、#14 を安全の分岐として残す。#23 のうち外すのは phase が null のときだけで、pr 以降は残す。サブ intent の文書フェーズ(design・test-spec・dev-plan)も同じに外す。

intent-sync の間に `docs/`・testsDir・runsDir へ書く経路は、今も通る既存の穴である。#575 は新しい検査を足さないので、ここでは変えない。

PR へ進む run では、この間に書いたコードは後の implement・test-loop・review を必ず通るので、取り消しにくい操作に当たらない。`--intent-only` で intent の承認後に終える run では後のフェーズを通らないが、PR を作らないので run の結果を偽ることにはならない。製品のコードを書き出して止める案は採らなかった。ARCHITECTURE のドメインマップは `docs/**`・`.github/**` や、分けない構成の `generic: ["**"]` も持つので、製品のコードの範囲を表さない。

文書のゲートを通した後に文書の外のファイルをコミットすると、次の `start-phase` が今も止める(`codiel-state.ts` の `docPhasePaths` を使う検査)。#14 を外して書けるようになったコードも、ゲートの後にコミットすればここで止まる。

#578 は次の箇所に追随する。

- guard-write の #14 と #23 の分岐(intent-sync を残す条件を含む)
- 文書フェーズと phase が null の間のコードへの書き込みを確認と確かめるテスト。`guard-write.basic.test.ts`・`guard-write.runs.test.ts`・`guard-write.protect.test.ts`・`guard-write.subs.test.ts`・`guard-write.intents.test.ts`・`guard-write.domain.test.ts`(文書フェーズの理由の文)にある
- 設計書 §8 の、文書フェーズの `src/**` への確認と判定の順序の記述
- `codiel-state.ts` の `docPhasePaths` のコメント(guard-write が文書フェーズで通す範囲を前提にしている)

## #23 を残す理由

pr・review・triage・finalize の間の変更は、test-loop と review を経ずに PR へ出る。testsDir の `spec.md`・`cases.md` と runsDir の `design.md` への書き込みも、今はこの分岐が止めている。#16 と #18 はコードを書くフェーズにしか当たらないので、この分岐を外すとこれらが新しく通る。そのため、受け皿の形のまま安全の分岐として残す。

#579 はこの分岐を書き出しへ改める予定だったが、残すので、変える内容は理由の文だけになる。理由の文は #580 で直すので、#579 は閉じ、#581 の依存から外す。

## #580 で直した理由の文

理由の文に、止めたものと、エージェントが次に取れる手を書いた(PR #588)。run を止めること、戻り先のフェーズを決めること、adjust に入ることは人の判断なので、エージェントには書かずに人に知らせる手を示す。委譲先の担当とサブは `codiel-state stop` を行わない契約なので、報告で返す。

| # | 次に取れる手 |
| --- | --- |
| 3・4 | サブの state を直さずに、人に state の不具合として知らせる |
| 5 | 人の判断を待つ。書き込みは、`<plugin-root>/skills/orchestrating-runs/references/phase-workflow.md` の「人への確認」で `resume --sub` を呼んだ後に行う |
| 13 | 書けるフェーズ(phase が null・intent・intent-sync・triage・finalize)を名指しする。サブでは書かずに報告で返す |
| 14(intent-sync) | 書かずに人に知らせる。コードの変更なら、戻すフェーズは人が決める |
| 15・17 | `.codiel/config.json` を人に直してもらう(run の間は AI が書き換えられない) |
| 16 | テストを変えずに実装を直す。test-loop で原因がテスト側にあると確かめた `broken` と、fix-loop でテストに向く所見は、`set-test-edit` で保護を外し、書き終えたら `clear-test-edit` で戻す。それ以外でテストの誤りが疑われるときは人に知らせる |
| 18 | run の文書は書き換えずに、誤りを人に知らせる。委譲先の担当は報告で返す |
| 23 | test-loop と review を経ずに PR へ出る変更になる。pr・review では fix-loop の所見として直し、triage・finalize では人に伝えて adjust で直す |
| 24 | hook の不具合として人に知らせる |

## ドメインの境界と #10 を外す

#22(ドメインの境界)と #10(Workflow 中のサブの範囲)は、担当が自分の範囲の外を書くことを止める。範囲の外の変更は git で戻せ、親の run の test-loop と review(fix-loop では回帰と再レビュー)を通るので、AGENTS.md の基準では規則で縛る場面に当たらない。設計書 §18 は 1.4 でゲートを廃止したときにドメインの境界を残し、#10 は #566 で範囲を直して残した。どちらも、この基準ができる前の判断なので見直して外す。#7〜#9 と #19〜#21 は、外す分岐を判定するためのものなので一緒に外す。#7・#8 は Workflow モードで #16・#18 の判定も守っているが、外すと symlink を通した testsDir・runsDir への書き込みが通る水準は標準モードと同じになる。codiel の hook は AI の誤操作を止める安全網であり、意図して組んだ symlink のパスは対象に含めない(README の「hook のガードが止めるもの・止めないもの」)。

外す作業は #585(PR #587)で行い、#581 の前後比較に含める。#585 は次の箇所に追随した。

- guard-write の #7〜#10 と #19〜#22、`worktreeElements`・`toDomainMap`・`withDomainWarnings`。`readDomainsResult`・`findDocRoot` は guard-write の import だけを外す(`readDomainsResult` は `check-intent-env.ts` が、`findDocRoot` は `lib.ts` の `resolveDocPaths` が使う)。`globToRegExp` はほかに使い手が無いので、`lib.ts` の定義と `__test__/lib.test.ts` のテストも消す
- `src/hooks/__test__/guard-write.domain.test.ts` と、Workflow モードの #7〜#10 のテスト
- 設計書 §8・§13・§16・§18
- `skills/orchestrating-runs/SKILL.md` の `set-domain`・`clear-domain` の規律と、境界の確認を受けたときの手順
- `skills/orchestrating-runs/references/` の `sub-contract.md`・`phase-implement.md`・`phase-review.md`・`phase-test-code.md`・`phase-test-loop.md` の、ドメインと `step-add --domain` の記述
- `skills/capturing-intent/SKILL.md` の `--domain-mode`
- codiel の README の、ドメインマップを境界の判定に使うという記述と、「hook のガードが止めるもの・止めないもの」のドメインの外への確認
- `codiel-state` の `set-domain`・`clear-domain`・`step-add --domain` は消した。`--domain-mode` は、dev-plan をドメインごとに分けて担当範囲を渡すかを決めるので残した

## 変えないもの

- guard-bash は #582 で扱う。
- 分岐を外しても、残る分岐の判定の順序は変えない。
