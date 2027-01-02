# test-spec と dev-plan の運転

`start-phase test-spec` を呼ぶ前に読む。dev-plan もこの手順で並列に進める。

## テストを作るかの判定

オーケストレーターは、次のどれかに当たるかを判定する。

- intent の `## TOBE` に観測可能な振る舞いの変化がある。
- 既存のテストコード・`spec.md`・`cases.md` の変更・移動・削除が要る(implement と test-loop では直せない)。
- intent の `### 変えない振る舞い` の対象に、そのコードを実行する既存のテストが無い。

当たれば、`start-phase test-spec` を呼んで次のセクション以降に従う。どれにも当たらなければ、本文 §2.5 の判断の記録に判定と理由を書き、test-spec と test-code を次の順で飛ばす。

1. `skip-phase test-spec --slug <slug> --reason <理由>` を呼ぶ。
2. `start-phase dev-plan` の後に `dev-plan.md` を書き、`pass-gate dev-plan` を呼ぶ。
3. `dev-plan.md` をコミットする。
4. `skip-phase test-code --slug <slug> --reason <理由>` を呼ぶ。`start-phase implement` までコミットを足さない。test-spec を飛ばした後に adjust で `spec.md`・`cases.md` を作った run では、test-code を飛ばさず、`start-phase test-code` を呼んで進める。

## 軽量の経路の入力と同定

`state.scale` が `light` のときは、`design.md` の代わりに intent の `## TOBE`・`## 実装方針` と関係する持続層を入力とし、`start-phase test-spec` の直後にオーケストレーターが、判断の記録のほかはファイルを書かずに仕様のディレクトリを同定する。

- intent・持続層(`docs/intents/domains/<領域>.md`)・コード・`<testsDir>` の現状を読み、対象一覧を作る。この場面では `writing-test-specs` のうち ID と作る仕様の規則のセクション(`## 仕様のディレクトリの ID と置き場`・`## 画面名の決め方と作る仕様の規則`)だけを読む。
- 新しい画面の名前は、人に聞かず、同じセクションに従って決める。
- 確定した一覧を dev-plan の執筆と test-spec の単位の契約に共通で渡す。

## 並列の進め方

1. 仕様のディレクトリを同定する(標準では `design.md` の `## 影響を受ける機能単位` を使う)。
2. `spec.md`・`cases.md` の単位を始める(委譲時は `wait-add` する)。
3. `start-phase dev-plan` の後に `dev-plan.md` を自分で書き、`pass-gate dev-plan` を呼ぶ(test-spec を委譲したときは完了待ちの間に進める)。
4. test-spec の単位が終わったら(委譲時は待ちが消えたら)、下の「test-spec のレビュー」を1回だけ行う。
5. レビューの後、`pass-gate test-spec` を呼ぶ。

2つのゲートは独立である。両方 `passed` になってから test-code へ進む。

## test-spec のレビュー

全仕様のディレクトリの `spec.md`・`cases.md` が揃った後、ゲートの前に1回だけ行う。

1. 読み取りだけの単位を1つ作る。契約の読むスキルは `writing-test-specs`、観点ファイルは「なし」とし、入力ファイルに仕様のディレクトリごとの `spec.md`・`cases.md`、intent、`design.md`(軽量では無い)を渡す。作業内容には、レビューする仕様のディレクトリの一覧と、次の観点を書く。
   - 各ケースが、intent の `## TOBE` か設計の振る舞いに結び付き、本当に必要か。
   - ケースが多すぎないか(同じ振る舞いの重複した確認、価値の低い網羅)。
   - 他のケースと役割が重なっていないか。同じ仕様のディレクトリの中と、別の仕様のディレクトリの間の両方を見る。
   - `design.md`(軽量では intent の `## 実装方針`)に書いた振る舞いに、ケースがあるか。
2. 指摘は1件ずつ、観点・対象(`<パス>`のケース ID。ケースが無いという指摘では `<パス>` と設計書の振る舞い)・内容・提案で返させる。
3. 返った指摘をすべて `steps/test-spec-review/review.md` に書き、各指摘に `- 採否: 採る` か `- 採否: 採らない` と `- 理由:` を付ける。指摘が無ければ「所見なし」と書く。採否は自分で決める。
4. intent の `## TOBE` か、`design.md`(軽量では intent の `## 実装方針`)に書いた振る舞いを確かめるために要るケースを削る指摘は採らない。テストコード・プロダクトコードに向く指摘も採らない。
5. 採った指摘が1件以上あれば、`writing-test-specs` に従う書く単位で、採った指摘をすべて直す。契約の書いてよい範囲は本文 §3 の test-spec の条項とする。削ったケースは、`writing-test-specs` の消える機能のケースと同じく、`spec.md` の `## 変更履歴` に ID と削除理由を記録してから `cases.md` から除く。結果を `steps/test-spec-review/report.md` に書く。レビューはし直さない。

## 再開

test-spec の `verdict` が `SKIPPED` なら、下の手順でなく「テストを作るかの判定」の手順2〜4の終わっていないところから続ける。

1. dev-plan が `passed` でなければ、`dev-plan.md` を書いて `pass-gate dev-plan` を呼ぶ。
2. test-spec を委譲していたときの出し直しは `references/resume.md` に従い、受取済みの返答があれば手順3に従ってレビューへ進み、無ければ出し直した委譲を待つ(待つ間に手順1を進めてよい)。
3. `steps/test-spec-review/review.md` があれば、レビューを回し直さず、次のとおり続ける。採否の無い指摘が残っていれば、先に採否を付ける。採った指摘が0件か `steps/test-spec-review/report.md` があれば、ゲートへ進む。無ければ、`spec.md`・`cases.md` の現状で直し終えた指摘を確かめてから、残りを直す。
4. 一覧が手元に無いときは、dev-plan が `passed` なら `dev-plan.md` の通すテストから取り直し、そうでなければ同定し直す。両方 `passed` なら test-code へ進む。
