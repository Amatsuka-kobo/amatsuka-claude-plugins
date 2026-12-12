# test-code の運転

`start-phase test-code` の直後に読む。worktree と単位の並べ方は `references/delegation-env.md` に従う。

1. test-spec が作成・更新した仕様のディレクトリを `step-add --slug <slug> --kind test-code --id <ID>` で登録する(`--files`・`--deps`・`--final`・`--domain` は渡さない)。
2. 仕様のディレクトリごとに worktree(`test-code-<k>`)を作ってから、`step-update --slug <slug> --kind test-code --id <ID> --status running --worktree <repoRoot 相対のパス> --branch <ブランチ名> --base <worktree を作った HEAD>` を1回実行し、書く単位を始める。`brief.md` には `testsDir`・仕様のディレクトリの ID・入力パス(`spec.md`・`cases.md`・`design.md`(軽量では intent)・`dev-plan.md` の絶対パス。E2E では `references/e2e.md` のレポート出力先も)を書き。`state.implementedBeforeRewind` が true のときは、契約の前提に「戻す前の実装がブランチに残っている」と書く。
3. 完了後、作業者が返した完了報告の全項目を欠かさず `steps/test-code-<k>/report.md` に書き写す(「残った実装で通る」の報告はマージを止めず、`report.md` にケース ID を一覧する)。環境の失敗があれば実行し直してから、毎回 `step-update --slug <slug> --kind test-code --id <ID> --status reviewing --report <report.md のパス>` を呼んで読み取りだけのタスクレビューの単位を始める。
   - 観点は、(1) ケースとテストの1対1、(2) 期待結果が `cases.md` の文言どおりか、(3) Red の理由、(4) 置き場が規約どおりか、(5) `tests` の記録と配置ファイルの一致、(6) テストの整理と既存テストへの変更が `scripting-tests` の `## テストの整理(既存のテストの整理・書いた後の整理)` の制約を守り、整理以外のコミットもこの run の変更対象外の既存テストのアサーション・期待値・入力値・フィクスチャの値・テスト名・skip 指定を変えていないか、の6点とする。
   - 結果を `steps/test-code-<k>/task-review-<回>.md`(`<回>` は要素の `attempts` + 1。所見が無い観点には「所見なし」)に書く。
4. 所見があれば上限なしで修正ループを回す。修正前に `step-update --slug <slug> --kind test-code --id <ID> --status running` を呼び(`attempts` が +1 されラウンド番号になる)、修正後に `report.md` を更新して手順3の再レビューを行う。
   - 1〜3ラウンドは同じ作業者(委譲時は同じ委譲先)が続投し、4ラウンド以上は2ラウンドごとに(4・5、6・7、…)作業内容に「行き詰まりの打開」と明記した新しい単位にする(自分で作業するときは従来の方針を捨てて原因の調べ直しから始める)。
5. レビュー通過順に run ブランチへマージし、`step-update --slug <slug> --kind test-code --id <ID> --status merged --head <worktree ブランチの HEAD> --review <最終回の task-review-<回>.md のパス>` で記録する。マージ衝突時は `git merge --abort` して `--status failed` にし、他ディレクトリのマージ後に worktree を削除して `--status pending` に戻し、新しい HEAD で手順2からやり直す。
6. 作業者が「cases.md の誤り」を報告したディレクトリはマージせず `--status failed` にして worktree を削除し、`writing-test-specs` に従う単位で run ブランチ上の `cases.md` を直す(期待結果の変更不要と報告されたら `mark-ask test-code --slug <slug> --kind confirm` で人に確認する)。直したら `--status pending` に戻し、`attempts` を引き継いで手順2からやり直す。
7. 全ディレクトリのマージ後、`references/e2e.md` に従って E2E レポートをコミットしてから `raguel-gating` の test-code の行に従って `evaluate_code` を呼び、`pass-gate test-code` する。
   - `testResults` には各 `report.md` の Red 確認の要約を渡し、`objective` には本体の後に「実装の前なので、Red の対象のテストが失敗するのは期待どおりである」(`state.implementedBeforeRewind` が true のときは「実装の前に失敗するか、残った実装で通る」)の1文を添える。
