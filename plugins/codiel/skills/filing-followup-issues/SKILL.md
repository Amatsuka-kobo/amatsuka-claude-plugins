---
name: filing-followup-issues
description: Codiel の triage フェーズで、オーケストレーター本体が review-<m>.md の fix-loop で採らなかった medium・low 所見をユーザーの指示のもと Issue または intent 草案として起票するときに使う。orchestrating-runs が名指しで起動する。
---

# triage フェーズ運転規約

triage フェーズで、最新の `reports/review-<m>.md` のうち、fix-loop が全所見の採否を記録し終えた時点で `→ 採否: 不採用` の medium・low 所見をユーザーに提示し、指示に従って github モードでは Issue を起票し、local モードでは `references/local-mode.md` を読んで intent 草案を作成する。起票するかの判断とまとめ方は、「起票の判断の聞き方」に従ってユーザーに聞いて決める。

`mode` が `workflow` の run では、`dropped` が true でないサブごとの `.codiel/runs/<slug>/subs/<サブ>/reports/` の `review-<数字>.md` のうち番号が最大のものの medium・low 所見も扱う。親とサブ、サブどうしで、同じ箇所の同じ問題は1件にまとめ、起票の記録を元のすべてのファイルに追記する。local モードの手順1と手順4も、同じに扱う。サブは `node <plugin-root>/scripts/codiel-state.mjs subs --slug <slug>` で読む。一覧の各所見には、サブの slug を添える。起票の記録は、その所見のある `review-<m>.md` に追記する。PR へのコメントは、親 PR に行う。

ユーザーへの確認の前の `node <plugin-root>/scripts/codiel-state.mjs mark-ask triage --slug <slug>` と回答後の `node <plugin-root>/scripts/codiel-state.mjs resume --slug <slug>` は `orchestrating-runs` §2.4に従う。

## 起票の判断の聞き方

対象の所見が0件のときは、一覧の提示も質問も省く。1件以上あるときは、`mark-ask` の後に次の順で聞く。

1. 番号付き一覧(番号・severity・要約・対象 `src/...:42`)を本文に示す。
2. AskUserQuestion で、所見1件を1問にして聞く(1回の呼び出しは4問までで、5件以上は続けて呼ぶ)。質問文には所見の番号・severity・要約を含め、起票先(github モードは Issue、local モードは intent 草案)にするかを問う。選択肢は「起票する」「見送る」の2つとする。
3. 「起票する」が2件以上あるときだけ、まとめ方を AskUserQuestion で聞く。質問文には起票する所見の番号を挙げる。選択肢は「所見ごとに1件ずつ起票する」「同じ箇所や原因の所見を1件にまとめて起票する」の2つとし、後者が選ばれたら、まとめる所見の番号の組を文章で聞く。
4. 全件の回答を得てから `resume` で戻す。「起票する」の所見だけを後の手順の対象にし、「見送る」の所見には起票も記録の追記も行わない。

## github モードの手順

1. 最新の `reports/review-<m>.md` から medium・low の所見を抽出し、`→ 採否: 採用` の所見は直した所見として除く。既に `→ フォローアップ: #<Issue番号>` が付いている所見は起票済みとして除く。
2. 「起票の判断の聞き方」に従って、起票する所見とまとめ方を決める(回答前に一部だけ先行起票しない)。`gh` が使えないときは一覧を示して triage を保留する。
3. 指示された対象ごとに、このスキルの `references/issue-template.md` を読んでテンプレート(無ければ既定書式)を選ぶ。
4. `gh issue list --search "<要約のキーワード>"` で既存 Issue との重複を調べる。ヒットがあればリンクを提示し、「新規起票する」「既存 Issue に集約する」「見送る」のどれにするかをユーザーに聞く。
5. `../../references/github-writing.md`(画像は `../../references/github-writing-images.md`)に従ってテンプレートを埋めた本文を組み立て、`<!-- codiel:generated -->` を含める。`review-<m>.md` は git に載らないため、行の参照だけにせず所見の内容(severity・対象・内容)を本文に書く。Write ツールで `.codiel/runs/<slug>/reports/issue-<連番>.md` に書き(コミットしない)、別の Bash 呼び出しで `gh issue create --title "<タイトル>" --body-file .codiel/runs/<slug>/reports/issue-<連番>.md --label "<ラベル>"` を実行する(複数ラベルは `--label` を繰り返す)。
6. 起票ごとに直ちに `reports/review-<m>.md` の該当所見ブロック末尾へ追記する。`state.pr.url` が null でなければ、続けて `<!-- codiel:generated -->` を含む本文を `.codiel/runs/<slug>/reports/followup-<連番>.md` に Write で書いて(コミットしない)、別の Bash 呼び出しで `gh pr comment <PR番号> --body-file .codiel/runs/<slug>/reports/followup-<連番>.md` を実行する。
7. 見送られたものを除く全対象の処理を終えたら、`node <plugin-root>/scripts/codiel-state.mjs complete-phase triage --slug <slug>` でフェーズを完了する。続けて、`orchestrating-runs` の `references/adjust.md` を読み、`node <plugin-root>/scripts/codiel-state.mjs adjust-start --slug <slug>` で adjust に入る。adjust は必ず人を待ち、人が終わりを告げるまで finalize へ進まない。

## 起票済み Issue の記録書式(`reports/review-<m>.md` への追記)

該当所見ブロックの末尾に次の形で追記する。

```markdown
→ フォローアップ: #<Issue番号>
```
