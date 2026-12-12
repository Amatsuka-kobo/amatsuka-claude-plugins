# 止まった run の intent の扱い

入口が intent パスのときに手順2の前に読む。入口パスのファイル名の slug で `node <plugin-root>/scripts/codiel-state.mjs get --slug <slug>` を実行し、run の state を確認する(run 不在、`state.intent` 不一致、または手順0で扱う未終端のときは以降を行わない)。

- run が `stopped`・`awaiting_outcome`・`completed`・`rejected` のとき、または古い置き場の run のときは、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」に従う。このセクションが再開の入口であり、再開か、新しい slug での開始か、待つかをそこで決める。
- 戻り先が `intent` になったときだけ、`capturing-intent` の手順2へ進む。戻り先が `intent` 以外のときは、`resume.md` が再開するので、`capturing-intent` の手順は行わない。
- `stopReason` が `commit-failed` のとき、または `branch` が `null` のとき(intent-only でベースブランチを開始時のブランチにしたとき)は、現在の作業ツリーにある intent をそのまま使う。
- `branch` が非 `null` なのに作業ツリーに入口の intent パスが無いとき(run ブランチ削除済みなど)は、状況を示して進め方をユーザーに確認する。
- 手順5の (1) では、再開する run の intent と同じパスに承認済みドラフトを書く。
