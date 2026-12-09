# carry-over の運転

`start-phase carry-over` の直後に読む。前の try から run ブランチに残るコードを分岐点(`startHead`)からの差分としてゲートで評価する(try-1 は `init` が `SKIPPED` にするため実行しない)。

1. `raguel-gating` の「フェーズ→ツール対応表」に従い、`evaluate_code`(`phase: "carry-over"`、`baseRef`: carry-over の `startHead`)を呼ぶ。
2. `PROCEED` なら `pass-gate carry-over` する。返った findings は design(軽量では dev-plan)の入力と契約の「前フェーズの申し送り」に渡す。
3. `ASK` なら `raguel-gating` の手順で人に確認する。選択肢は「承認して続ける(findings を後のフェーズへ申し送る)」「修正して再提出」「中止」とする。
4. `STOP` は、誤検知の裁定なら `raguel-gating` の手順で通し、妥当の裁定なら「修正して再提出」「止める」を人に選ばせる。carry-over だけは妥当の STOP 後も修正して再評価でき、修正は run ブランチ(`state.branch`)のまま STOP 時点の HEAD の上に新規コミットを積んで再評価する(amend・rebase・reset は使わない)。
5. 「修正して再提出」が選ばれたら次の順で進める(ASK 由来のときは先に `raguel-gating` の裁定 A の手順1〜2で `resume` と `record_outcome`(`outcome: "rejected"`・`ruling: "revise"`)を行う)。
   1. STOP 由来のときは `codiel-state resume --slug <slug>` で `in_progress` に戻し、`references/failure-records.md` を読んで失敗の記録を1件書く(ASK 由来では重ねて `resume` せず、失敗の記録も書かない)。
   2. `references/delegation-env.md` を読み、run ブランチ上で直接コミットする修正の単位(`implementing` の修正モード)を始める。契約には所見(severity・対象・内容・根拠・提案)・対象ファイル・担当タグ・担当範囲を載せる(`dev-plan.md` はまだ無いため載せず、範囲は担当範囲と所見のパスに限る)。`mapped` では所見のパスが属するドメインのタグを担当タグにし、本文 §4 の `set-domain` と `clear-domain` を行う。`unscoped` では担当範囲を「なし」にする。テストと `<testsDir>/**` の仕様は書き換えず、それらの変更が要る所見は直さず報告して人への確認に回す。コミット件名は `codiel(carry-over): <修正内容> (<slug> try-<n>)`、報告の置き場は `delegation-env.md` の表に従う。
   3. 修正コミット後に同じ `startHead` で `evaluate_code` を呼び直し、手順2〜4で扱う(回数上限なし)。
6. 「止める」(STOP 由来)または「中止」(ASK 由来)が選ばれたら由来に応じて止める。
   - STOP 由来: `raguel-gating` の STOP の手順に従い、`references/stop-cleanup.md` で片付けて `stop --slug <slug> --reason raguel-stop` で止め、`references/failure-records.md` の手順で失敗の記録を書く。
   - ASK 由来: `references/stop-cleanup.md` で片付けて `stop --slug <slug> --reason ask-aborted` で止め、失敗の記録は書かない。
