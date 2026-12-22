---
name: filing-followup-issues
description: Codiel の triage フェーズで、オーケストレーター本体が review-<m>.md の fix-loop で採らなかった medium・low 所見をユーザーの指示のもと Issue または intent 草案として起票するときに使う。orchestrating-runs が名指しで起動する。
---

# triage フェーズ運転規約

triage フェーズで、最新の `reports/review-<m>.md` にある `→ 採否: 不採用` の medium・low 所見(再レビューで直さなかったものと、前の回から写したものを含む)をユーザーに提示し、指示に従って、`../../references/services/ticket-<ticket>.md` の「課題を起票する」で Issue を起票するか、課題を起票しないサービスでは、そこに書かれた代わりの手段で intent 草案を作成する。起票するかの判断とまとめ方は、「起票の判断の聞き方」に従ってユーザーに聞いて決める。

`mode` が `workflow` の run では、`dropped` が true でないサブごとの `.codiel/runs/<slug>/subs/<サブ>/reports/` の `review-<数字>.md` のうち番号が最大のものの medium・low 所見も扱う。親とサブ、サブどうしで、同じ箇所の同じ問題は1件にまとめ、起票の記録を元のすべてのファイルに追記する。手順1の起票済みの判定と、手順6の記録も、同じに扱う。サブは `codiel-run codiel-state.mjs subs --slug <slug>` で読む。一覧の各所見には、サブの slug を添える。起票の記録は、その所見のある `review-<m>.md` に追記する。PR へのコメントは、親 PR に行う。

ユーザーへの確認の前の `codiel-run codiel-state.mjs mark-ask triage --slug <slug>` と回答後の `codiel-run codiel-state.mjs resume --slug <slug>` は `orchestrating-runs` §2.4に従う。

## 起票の判断の聞き方

対象の所見が0件のときは、一覧の提示も質問も省く。1件以上あるときは、`mark-ask` の後に次の順で聞く。

1. 番号付き一覧(番号・severity・要約・対象 `src/...:42`)を本文に示す。
2. AskUserQuestion で、所見1件を1問にして聞く(1回の呼び出しは4問までで、5件以上は続けて呼ぶ)。質問文には所見の番号・severity・要約を含め、「課題を起票する」が作るもの(Issue、または代わりの intent 草案)にするかを問う。選択肢は「起票する」「見送る」の2つとする。
3. 「起票する」が2件以上あるときだけ、まとめ方を AskUserQuestion で聞く。質問文には起票する所見の番号を挙げる。選択肢は「所見ごとに1件ずつ起票する」「同じ箇所や原因の所見を1件にまとめて起票する」の2つとし、後者が選ばれたら、まとめる所見の番号の組を文章で聞く。
4. 全件の回答を得てから `resume` で戻す。「起票する」の所見だけを後の手順の対象にし、「見送る」の所見には起票も記録の追記も行わない。

## 手順

以下の見出しの名前(「課題を起票する」など)は、`../../references/services/ticket-<ticket>.md` の見出しである。

1. 最新の `reports/review-<m>.md` から medium・low の所見を抽出し、`→ 採否: 採用` の所見は直した所見として除く。既に起票の記録(`→ フォローアップ: …`、または代わりの intent 草案のパス)がある所見は起票済みとして除く。
2. 「起票の判断の聞き方」に従って、起票する所見とまとめ方を決める(回答前に一部だけ先行起票しない)。課題を起票するサービスで、「使えないとき」に当たるか、認証切れなどで CLI を使えないときは、一覧を示して triage を保留する。
3. 指示された対象ごとに、「テンプレートを探す」でテンプレートを選ぶ。無ければ、このスキルの `references/issue-template.md` の既定書式を使う。
4. 「似た課題を探す」で既存 Issue との重複を調べる。ヒットがあればリンクを提示し、「新規起票する」「既存 Issue に集約する」「見送る」のどれにするかをユーザーに聞く。
5. Issue を起票するときは、`../../references/github-writing.md`(画像は `../../references/github-writing-images.md`)に従ってテンプレートを埋めた本文を組み立て、`<!-- codiel:generated -->` を含める。`review-<m>.md` は git に載らないため、行の参照だけにせず所見の内容(severity・対象・内容)を本文に書く。Write ツールで `.codiel/runs/<slug>/reports/issue-<連番>.md` に書き(コミットしない)、そのファイルを本文として「課題を起票する」で起票する。Issue を起票しないときは、「課題を起票する」に書かれた代わりの手段を行う。
6. 起票ごとに直ちに、「課題を起票する」が定める記録を `reports/review-<m>.md` の該当所見ブロック末尾へ追記する。Issue を起票したときに限り、`state.pr.url` が null でなければ、続けて `<!-- codiel:generated -->` を含む本文を `.codiel/runs/<slug>/reports/followup-<連番>.md` に Write で書いて(コミットしない)、別の Bash 呼び出しで `../../references/services/vcs-<vcs>.md` の「PR にコメントする」を行う。
7. 見送られたものを除く全対象の処理を終えたら、`codiel-run codiel-state.mjs complete-phase triage --slug <slug>` でフェーズを完了する。state の `adjustEnabled` が false の run では、`adjust-start` を呼ばず、`orchestrating-runs` の `references/phase-finalize.md` に従って finalize へ進む。それ以外の run では、`orchestrating-runs` の `references/adjust.md` を読み、`codiel-run codiel-state.mjs adjust-start --slug <slug>` で adjust に入る。adjust は必ず人を待ち、人が終わりを告げるまで finalize へ進まない。
