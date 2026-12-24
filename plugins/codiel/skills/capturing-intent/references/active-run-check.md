# active run の扱い

`codiel-state get --active` が `active` または `awaiting_human` の run を返したときに読む(run 作成前のため確認に `mark-ask` は使わない)。

1. 見つかった run が今回再開する run かを判定する。
   - 入口が intent パスで frontmatter `run` がその run の slug と一致するとき: 確認せずに今回再開する run とする。入口の intent が frontmatter に `parent` を持つときは、確認せずには再開せず、`references/workflow-intents.md` の「入口の判定」の問いで確かめる。
   - 入口が intent パスで frontmatter `run` では一致しないが `state.intent`(repoRoot 相対)が一致するとき: slug・intent パス・現在フェーズを示して今回再開するかをユーザーに確認する。
   - それ以外(不一致の intent パス、Issue 番号、自由記述、省略): 未完了 run の再開に当たる可能性があるため、終端にする前に slug・intent パス・現在フェーズを示して今回再開するかをユーザーに確認する。
2. 再開すると決まった1件以外の `active`・`awaiting_human` の run があれば、1件ずつ slug・intent パス・現在フェーズと、`stop` で止めるとその intent が `abandoned` になることを示して終端にしてよいか確認する。
   - その run が adjust の間(state が `adjust` を持つ)なら、`stop` で止めると止めた adjust の run になり、その run を再開して `adjust-end` を通すまでその run の作業ツリーで push と PR の作成が止まり、今回の run の `init` も失敗することも示す。終端にするなら、先にその run の adjust を `adjust-end` で終えるよう案内する。
   - 承認された run だけを `codiel-state finalize --slug <slug>`(全フェーズ完了時)または `codiel-state wait-clear --slug <slug>` 後の `codiel-state stop --slug <slug> --reason <理由>` で終端にする(拒まれた run があれば残したまま進めてよいか確認する)。
3. 今回再開する run があれば、`orchestrating-runs` の `references/resume.md` へ進む。
