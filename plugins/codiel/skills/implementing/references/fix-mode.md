# 修正モード

次のいずれかの入力から、`fixing-failures` スキルに従って再現・根本原因の特定・最小修正・回帰確認を行い、`SKILL.md` のコミット規約と `## 完了報告` に従って返す。

- (a) test-loop の NG 由来: ケース ID・再現手順・期待結果・実際の結果
- (b) レビュー所見由来: 所見(severity・対象・内容・根拠・提案)と対象ファイル
- (c) carry-over の所見由来: carry-over ゲートの所見(severity・対象・内容・根拠・提案)と対象ファイル

- (a)(b) で `dev-plan.md` に記載のないファイルの変更が必要なとき、または (c) で担当範囲と所見のパスの外の変更が必要なときは、書き込まずに理由を添えて `result: undecided` で返す。(c) では `dev-plan.md` を読まず、run ブランチ上で `codiel(carry-over): <修正内容> (<slug> try-<n>)` の件名でコミットする。
- `state.mode` が `workflow` の run では、この文書の `dev-plan.md` を、全サブの `<runsDir>/<slug>/<サブ>/dev-plan.md` と読む。サブは `codiel-state subs --slug <slug>` で読む。
- テストの期待結果が受け入れ基準と食い違うなどテスト側の誤りと判断したときは、`cases.md` やテストコードを書き換えず、修正せずに報告する。
