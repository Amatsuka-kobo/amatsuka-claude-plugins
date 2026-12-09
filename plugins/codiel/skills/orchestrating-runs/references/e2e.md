# E2E のレポートの運転

E2E を実行する単位を始める前に読む。置き場・名前・md の書式・`failure.md` の直し方は `<plugin-root>/references/e2e-report-format.md` に従う。

- 実行ごとのディレクトリ名と出力先の絶対パスを実行前に決め、契約(worktree の単位では `brief.md`)に書く。
- 修正の単位(implement の修正ラウンドとマージ後の修正、test-loop の修正)の契約には、失敗した仕様のディレクトリの最新レポート(名前順で最後の実行ディレクトリ)の絶対パスを渡す。
- 対象があるときだけ次の2時点でレポート(`results.json` と md。画像は `.gitignore` で除外される)をコミットする。
  - `evaluate_code` の前: そのフェーズで作った実行ディレクトリと直し方を更新した既存 `failure.md` を `git add -- <パス>` し、`codiel(<phase>): E2E のレポート (<slug> try-<n>)` でコミットする。
  - `codiel-state stop` の直前: 未コミットの実行ディレクトリと `failure.md`(直し方を「なし」にしたものを含む)を同じ件名でコミットする。
- Raguel が自動でレポートを評価対象から外すため、`evaluate_code` に除外指定は渡さない。
- PR・Issue・コメントに証拠を載せるときはレポートの画像とログを使い、画像は `state.imageUpload` の手段(local モードや手段が無いときは実行ディレクトリのパス記載)で載せる。
