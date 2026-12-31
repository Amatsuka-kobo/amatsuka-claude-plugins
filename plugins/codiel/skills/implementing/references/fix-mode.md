# 修正モード

次のいずれかの入力から、`fixing-failures` スキルに従って再現・根本原因の特定・最小修正・回帰確認を行い、`SKILL.md` のコミット規約と `## 完了報告` に従って返す。

- (a) test-loop の NG 由来: ケース ID・再現手順・期待結果・実際の結果
- (b) レビュー所見由来: 所見(severity・対象・内容・根拠・提案)と対象ファイル

- `dev-plan.md` に記載のないファイルの変更が必要なときは、書き込まずに理由を添えて `result: undecided` で返す。
- `state.mode` が `workflow` の run では、この文書の `dev-plan.md` を、全サブの `<runsDir>/<slug>/<サブ>/dev-plan.md` と読む。サブは `codiel-state subs --slug <slug>` で読む。
- テストの期待結果が intent の `## TOBE` と食い違うなどテスト側の誤りと判断したときは、`cases.md` やテストコードを書き換えず、修正せずに報告する。
