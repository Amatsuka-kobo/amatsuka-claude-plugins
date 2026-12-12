# 止まった run の intent の扱い

入口が intent パスのときに手順2の前に読む。入口パスのファイル名の slug で `node <plugin-root>/scripts/codiel-state.mjs get --slug <slug>` を実行し、run の state を確認する(run 不在、`state.intent` 不一致、または手順0で扱う未終端のときは以降を行わない)。

- run が `stopped`・`awaiting_outcome` のとき、または `branch` が `null` の `completed`(文書だけ残して終えた run)のときは、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」に従って戻り先を決める。戻り先が `intent` なら、手順2へ進む。`intent` 以外なら、`resume.md` が再開するので、`capturing-intent` の手順は行わない。`init` は、同じ slug の run があると失敗する。
- `stopReason` が `raguel-stop` のとき、または裁定の無い STOP のフェーズを持つときは、該当フェーズと `evaluationId` を示して再開してよいかをユーザーに確認する。承認の扱いは `resume.md` の手順3に従い、承認されなければ run を始めない。
- `stopReason` が `commit-failed` のとき、または `branch` が `null` のとき(intent-only でベースブランチを開始時のブランチにしたとき)は、現在の作業ツリーにある intent をそのまま使う。
- `branch` が非 `null` なのに作業ツリーに入口の intent パスが無いとき(run ブランチ削除済みなど)は、状況を示して進め方をユーザーに確認する。
- `completed`(`branch` が非 `null`)と `rejected` の run は再開できない。新しい intent で続きを始めるかをユーザーに確認する。始めるときは、新しい slug を決め、`docs/intents/YYYY-MM-DD-<新しい slug>.md` に同じ内容の intent を書く。frontmatter の `slug` と `run` は新しい slug にし、新しい run として手順2から進める。
- 手順5の (1) では再開する run の intent と同じパスに承認済みドラフトを書く。
