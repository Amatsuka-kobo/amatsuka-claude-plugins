# 文書だけ残して終える分岐

手順4で「終える」が選ばれたときに手順 5 の (6) で読む。run ブランチは作らず、Raguel の裁定待ちを除いてユーザー確認を挟まず次の順で進める。

1. 開始時のブランチが `codiel/<slug>` のときは、コミット前に次の順でベースブランチへ移る(どこか失敗したら退避ファイルを残して `references/commit-failure.md` に従う)。
   1. 書き直した intent 本文を `.codiel/runs/<slug>/intent-backup.md` へ退避する。
   2. `git restore --source=HEAD --staged --worktree <intent パス>` で index と作業ツリーを戻す。
   3. ベースブランチへ `git switch` する(`git stash` は使わない)。
   4. 退避した本文を同じ intent パスへ書き戻す。
   5. `git add -- <intent パス>` を実行してから退避ファイルを消す。
2. `git commit -m "codiel(intent): <要約> (<slug> try-<n>)" -- <intent パス>` を実行する(失敗時は `references/commit-failure.md` に従う)。
3. `codiel-state start-phase intent --slug <slug>` を実行し、`evaluate_decision` を呼ぶ(`ASK`・`STOP` は `raguel-gating` に従う)。
4. `codiel-state pass-gate intent --slug <slug> --evaluation-id <id> --verdict PROCEED` の後に `codiel-state close --slug <slug> --reason intent-only` を実行して終える。
