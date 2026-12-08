# 前の try の intent の扱い

入口が intent パスのときに手順2の前に読む。入口パスのファイル名の slug で `node <plugin-root>/scripts/codiel-state.mjs get --slug <slug>` を実行し、最新 try の state を確認する(run 不在、`state.intent` 不一致、または手順0で扱う未終端のときは以降を行わない)。

- 最新 try の `stopReason` が `commit-failed` のとき、または `branch` が `null`(intent-only でベースブランチを開始時のブランチにしたとき)は、現在の作業ツリーにある intent をそのまま使う。
- 最新 try の `branch` が非 `null` なのに作業ツリーに入口の intent パスが無いとき(run ブランチ削除済みなど)は、状況を示して進め方をユーザーに確認する。
- 最新 try が `stopped` で、`stopReason` が `raguel-stop` か `humanApproved` の無い `verdict: "STOP"` のフェーズを持つときは、該当フェーズと `evaluationId` を示して新しい try を作ってよいかユーザーに確認する。承認されたら手順5の (4) の `init` に `--human-approved` を付け(引き継ぐコードは carry-over で評価する)、承認されなければ run を始めない。
- 手順5の (1) では前の try の intent と同じパスに承認済みドラフトを書く。
