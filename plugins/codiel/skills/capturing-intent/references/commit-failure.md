# intent フェーズのコミットの失敗

手順 5 の (6) で続行分岐のブランチ切り替え(退避・`git restore`・`git switch`・書き戻し・`git add` を含む)や `git commit` が失敗したとき、および `intent-only.md` のベースブランチへの切り替えが失敗したときに読む。

- `git commit` が「変更なし」で失敗したときは、コミットを飛ばして次の手順へ進む。
- それ以外の失敗では、intent が `start-phase` 前の `pending` で `mark-ask` できないため次の順で扱う。
  1. `codiel-state stop --slug <slug> --reason commit-failed` で run を終端にする(完了報告の一覧は `orchestrating-runs` §2.4 に従い、intent の `status` は `abandoned` にせず維持する)。
  2. 続行分岐で失敗し、開始時のブランチが `codiel/<slug>` でなかったときは `git switch <開始時のブランチ>` で戻る(`codiel/<slug>` ブランチは残してよい)。
  3. 失敗の出力と作業ツリーに残した intent 文書のパス(退避を伴う切り替えでの失敗時は `.codiel/runs/<slug>/intent-backup.md` か `.codiel/runs/<slug>/intent-backup/` も消さずに添える)をユーザーに示し、`../../../references/intent-common.md` の「失敗時」の再実行のコマンドを伝えて扱いを確認する。
