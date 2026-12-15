# local モードの手順

`state.ticket` が `none` のときは、Issue 起票の代わりに `status: proposed` の intent 草案を `docs/intents/` に作成する。ユーザー確認の前後の `mark-ask`・`resume` は `../SKILL.md` に従う。

1. 最新の `reports/review-<m>.md` から medium・low の所見を抽出し、`→ 採否: 採用` の所見は直した所見として除く。既に intent 草案のパスが追記されている所見は処理済みとして除く。
2. `../SKILL.md` の「起票の判断の聞き方」に従って、intent 草案を作る所見とまとめ方を決める。
3. 指示された対象ごとに、`../../../references/intent-writing.md` に従って `status: proposed`・frontmatter の `run` は空の intent 草案を `docs/intents/YYYY-MM-DD-<slug>.md` に書く。`## 現状調査` には `review-<m>.md` の行参照だけにせず所見の内容(severity・対象・内容)を書き、原文のセクション(`## ASIS` / `## TOBE`)には見出しの下に `<!-- codiel:unrecorded -->` だけを置く。
4. 書いた intent 草案を `codiel(triage): <要約> (<slug>)` の件名でコミットし、`reports/review-<m>.md` の該当所見にその intent 草案のパスを追記する。
5. 見送られたものを除く全対象の処理を終えたら、`node <plugin-root>/scripts/codiel-state.mjs complete-phase triage --slug <slug>` でフェーズを完了する。続けて、`orchestrating-runs` の `references/adjust.md` を読み、`node <plugin-root>/scripts/codiel-state.mjs adjust-start --slug <slug>` で adjust に入る。adjust は必ず人を待ち、人が終わりを告げるまで finalize へ進まない。
