# test-spec と dev-plan の運転

`start-phase test-spec` の直後に読む。dev-plan もこの手順で並列に進める。

## 軽量の経路の入力と同定

`state.scale` が `light` のときは、`design.md` の代わりに intent の `## 受け入れ基準`・`## 実装方針` と関係する持続層を入力とし、`start-phase test-spec` の直後にオーケストレーターがファイルを書かず仕様のディレクトリを同定する。

- intent・持続層(`docs/intents/domains/<領域>.md`)・コード・`<testsDir>` の現状を読み、対象一覧を作る。この場面では `writing-test-specs` のうち ID と作る仕様の規則のセクション(`## 仕様のディレクトリの ID と置き場`・`## 画面名の決め方と作る仕様の規則`)だけを読む。
- 新しい画面があるときだけ `mark-ask test-spec --slug <slug> --kind confirm` の後に画面ごとの名前の候補を AskUserQuestion で聞き(候補外の回答はケバブケース1セグメントに直して確認する)、決まったら `resume` する。
- 確定した一覧を dev-plan の執筆と test-spec の単位の契約に共通で渡す。

## 並列の進め方

1. 仕様のディレクトリを同定する(標準では `design.md` の `## 影響を受ける機能単位` を使う)。
2. `spec.md`・`cases.md` の単位を始める(委譲時は `wait-add` する)。
3. `start-phase dev-plan` の後に `dev-plan.md` を自分で書き、`evaluate_plan` でゲートする(test-spec を委譲したときは完了待ちの間に進める)。
4. test-spec の単位が終わったら(委譲時は待ちが消えたら)、test-spec を `evaluate_plan` でゲートする。

- 2つのゲートは独立であり、dev-plan が `ASK`・`STOP` でも test-spec の単位は止めずにゲートまで進める。
- test-spec の委譲の待ちが残っている間は、`awaiting_human` で `guard-write` のフェーズ制御が外れるため、dev-plan が `ASK`・`STOP` でも `mark-ask` を呼ばない。
- 両方のゲート結果が揃ってからまとめて人に示す。両方 `ASK`・`STOP` のときは両方に `mark-ask` し、両方の裁定を `record_outcome` で記録してから `resume` を1回呼ぶ(`raguel-gating` の `references/parallel-gates.md`)。両方 `passed` になってから test-code へ進む。

## 再開

1. 裁定待ちの `ASK`・`STOP` があれば先に人の裁定を受ける(`STOP` 後に再評価しない)。
2. dev-plan が `passed` でも裁定待ちでもなければ、`dev-plan.md` を書いてゲートする。
3. test-spec を委譲していたときの出し直しは `references/resume.md` に従い、受取済みの返答があればゲートへ進み、無ければ出し直した委譲を待つ(待つ間に手順2を進めてよい)。
4. 一覧が手元に無いときは、dev-plan が `passed` なら `dev-plan.md` の通すテストから取り直し、そうでなければ同定し直す。両方 `passed` なら test-code へ進む。
