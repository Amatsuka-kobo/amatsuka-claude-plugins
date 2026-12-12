# test-code の運転

`start-phase test-code` の直後に読む。worktree と単位の並べ方は `references/delegation-env.md` に従う。

1. test-spec が作成・更新した仕様のディレクトリを `step-add --slug <slug> --kind test-code --id <ID>` で登録する(`--files`・`--deps`・`--final`・`--domain` は渡さない)。
2. 仕様のディレクトリごとに worktree(`test-code-<k>`)を作ってから、`step-update --slug <slug> --kind test-code --id <ID> --status running --worktree <repoRoot 相対のパス> --branch <ブランチ名> --base <worktree を作った HEAD>` を1回実行し、書く単位を始める。`brief.md` には `testsDir`・仕様のディレクトリの ID・入力パス(`spec.md`・`cases.md`・`design.md`(軽量では intent)・`dev-plan.md` の絶対パス。E2E では `references/e2e.md` のレポート出力先も)を書く。`state.implementedBeforeRewind` が true のときは、契約の前提に「戻す前の実装がブランチに残っている」と書く。
3. 完了後、作業者が返した完了報告の全項目を欠かさず `steps/test-code-<k>/report.md` に書き写す(「残った実装で通る」の報告はマージを止めず、`report.md` にケース ID を一覧する)。環境の失敗があれば実行し直してから、毎回 `step-update --slug <slug> --kind test-code --id <ID> --status reviewing --report <report.md のパス>` を呼ぶ。
4. 完了した順に run ブランチへマージし、`step-update --slug <slug> --kind test-code --id <ID> --status merged --head <worktree ブランチの HEAD>` で記録する。マージ衝突時は `git merge --abort` して `--status failed` にし、他ディレクトリのマージ後に worktree を削除して `--status pending` に戻し、新しい HEAD で手順2からやり直す。
5. 作業者が「cases.md の誤り」を報告したディレクトリはマージせず `--status failed` にして worktree を削除し、`writing-test-specs` に従う単位で run ブランチ上の `cases.md` を直す(期待結果の変更不要と報告されたら `mark-ask test-code --slug <slug> --kind confirm` で人に確認する)。直したら `--status pending` に戻し、手順2からやり直す。
6. 全ディレクトリのマージ後、test-code の差分のレビューを1回だけ行う。再開したときは、`steps/test-code-review/review.md` があればレビューを回し直さず、次のとおり続ける。
   - 採否の無い指摘が残っていれば、先に採否を付ける。
   - 採った指摘が0件か、`steps/test-code-review/report.md` があれば、手順7へ進む。
   - `report.md` が無く採った指摘があれば、run ブランチのコミットと差分で直し終えた指摘を確かめてから、残りを直す。
   - 読み取りだけの単位を1つ作る。契約の読むスキルは `scripting-tests`、観点ファイルは「なし」とし、入力ファイルに全ディレクトリの `report.md`、`cases.md`、`spec.md` を渡す。作業内容には、レビューする差分を `git diff <state の phases.test-code.startHead>...<run ブランチ>` と書き、次の観点を写す。
     - ケースとテストが1対1で、期待結果が `cases.md` の文言どおりか。
     - Red の理由が未実装によるものか。
     - 置き場が規約どおりで、`spec.md` の `tests` の記録と配置ファイルが一致するか。
     - テストの整理と既存テストへの変更が `scripting-tests` の `## テストの整理(既存のテストの整理・書いた後の整理)` の制約を守り、整理以外のコミットもこの run の変更対象外の既存テストのアサーション・期待値・入力値・フィクスチャの値・テスト名・skip 指定を変えていないか。
     - テストコードとして正しく読みやすいか(誤った前提・重複・壊れやすい書き方)。
     - テストの実行時間が最適化されているか(固定時間の待ち、ケースごとに繰り返す重い準備、必要以上に長いタイムアウト、並列実行を妨げる共有状態)。報告に実行時間があれば根拠に使う。
   - 指摘は1件ずつ、観点・対象(`<パス>:<行>`)・内容・提案で返させる。
   - 返った指摘をすべて `steps/test-code-review/review.md` に書き、各指摘に `- 採否: 採る` か `- 採否: 採らない` と `- 理由:` を付ける。指摘が無ければ「所見なし」と書く。採否は自分で決める。
   - `spec.md` の本文・`parallel`、プロダクトコードに向く指摘は採らない。`cases.md` の誤りに当たる指摘を採ったときは、`writing-test-specs` に従う単位で run ブランチ上の `cases.md` を直してから、テストを直す。
   - 採った指摘が1件以上あれば、run ブランチ上の単独の単位で、`scripting-tests` に従い、採った指摘をすべて直す。契約の書いてよい範囲は本文 §3 の test-code の条項とする。直したテストを実行して、Red の理由と、Red の対象外のテストの結果が直す前と変わらないことを確かめる(`e2e/` は仕様のディレクトリごとの実行の単位にする)。結果を `steps/test-code-review/report.md` に書く。レビューはし直さない。
7. 手順6の後、`references/e2e.md` に従って E2E レポートをコミットしてから `raguel-gating` の test-code の行に従って `evaluate_code` を呼び、`pass-gate test-code` する。
   - `testResults` には各 `report.md` と、あれば `steps/test-code-review/report.md` の Red 確認の要約を渡し、`objective` には本体の後に「実装の前なので、Red の対象のテストが失敗するのは期待どおりである」(`state.implementedBeforeRewind` が true のときは「実装の前に失敗するか、残った実装で通る」)の1文を添える。
