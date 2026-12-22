---
name: filing-followup-issues
description: Codiel の triage フェーズで、オーケストレーター本体が review-<m>.md の fix-loop で採らなかった medium・low 所見を起票の基準に照らして Issue または intent 草案として起票するときに使う。orchestrating-runs が名指しで起動する。
---

# triage フェーズ運転規約

triage フェーズで、最新の `reports/review-<m>.md` にある `→ 採否: 不採用` の medium・low 所見(再レビューで直さなかったものと、前の回から写したものを含む)を「起票の基準」に照らし、起票する所見は `../../references/services/ticket-<ticket>.md` の「課題を起票する」で Issue を起票するか、課題を起票しないサービスでは、そこに書かれた代わりの手段で intent 草案を作成する。

`mode` が `workflow` の run では、`dropped` が true でないサブごとの `.codiel/runs/<slug>/subs/<サブ>/reports/` の `review-<数字>.md` のうち番号が最大のものの medium・low 所見も扱う。親とサブ、サブどうしで、同じ箇所の同じ問題は1件にまとめ、起票か見送りの記録を元のすべてのファイルに追記する。手順1の起票済みと見送り済みの判定と、手順2・6の記録も、同じに扱う。サブは `codiel-run codiel-state.mjs subs --slug <slug>` で読む。起票の記録は、その所見のある `review-<m>.md` に追記する。PR へのコメントは、親 PR に行う。

## 起票の基準

後で直す価値がある所見を起票する。直す価値が無い所見(技術的に誤っている、run で決めた内容に背くなど)は見送る。起票か見送りかは、人に聞かずに決める。

## 手順

以下の見出しの名前(「課題を起票する」など)は、`../../references/services/ticket-<ticket>.md` の見出しである。

1. 最新の `reports/review-<m>.md` から medium・low の所見を抽出し、`→ 採否: 採用` の所見は直した所見として除く。既に起票の記録(`→ フォローアップ: …`、または代わりの intent 草案のパス)がある所見は起票済みとして、`→ 見送り: …` がある所見は見送り済みとして除く。
2. 「起票の基準」に照らして、所見ごとに起票か見送りかを決める。同じ箇所か同じ原因の所見は1件にまとめて起票する。見送る所見は、所見ブロックの末尾に `→ 見送り: <理由>` を追記する(持続層へは finalize が写す)。起票する所見が無ければ手順7へ進む。起票する所見があり、課題を起票するサービスで「使えないとき」に当たるか、認証切れなどで CLI を使えないときは、`orchestrating-runs` §2.4 に従って理由を示し、人の対応を待つ。
3. 起票する対象ごとに、「テンプレートを探す」でテンプレートを選ぶ。無ければ、このスキルの `references/issue-template.md` の既定書式を使う。
4. 「似た課題を探す」で既存の課題との重複を調べる。似た課題があれば、新規に起票するか、その課題に集約するか、見送るかを決める。この run(サブを含む)が対応している課題は、PR のマージで閉じるので集約先にしない。集約するときは、所見の内容と `<!-- codiel:generated -->` を含む本文を `.codiel/runs/<slug>/reports/issue-comment-<連番>.md` に Write で書いて(コミットしない)「課題にコメントする」を行い、その課題を起票先として「課題を起票する」が定める記録を追記する。見送るときは、手順2と同じに記録する。
5. Issue を起票するときは、`../../references/github-writing.md`(画像は `../../references/github-writing-images.md`)に従ってテンプレートを埋めた本文を組み立て、`<!-- codiel:generated -->` を含める。`review-<m>.md` は git に載らないため、行の参照だけにせず所見の内容(severity・対象・内容)を本文に書く。Write ツールで `.codiel/runs/<slug>/reports/issue-<連番>.md` に書き(コミットしない)、そのファイルを本文として「課題を起票する」で起票する。Issue を起票しないときは、「課題を起票する」に書かれた代わりの手段を行う。
6. 起票ごとに直ちに、「課題を起票する」が定める記録を `reports/review-<m>.md` の該当所見ブロック末尾へ追記する。Issue を起票したときに限り、`state.pr.url` が null でなければ、続けて `<!-- codiel:generated -->` を含む本文を `.codiel/runs/<slug>/reports/followup-<連番>.md` に Write で書いて(コミットしない)、別の Bash 呼び出しで `../../references/services/vcs-<vcs>.md` の「PR にコメントする」を行う。
7. 見送られたものを除く全対象の処理を終えたら、`codiel-run codiel-state.mjs complete-phase triage --slug <slug>` でフェーズを完了する。state の `adjustEnabled` が false の run では、`adjust-start` を呼ばず、`orchestrating-runs` の `references/phase-finalize.md` に従って finalize へ進む。それ以外の run では、`orchestrating-runs` の `references/adjust.md` を読み、`codiel-run codiel-state.mjs adjust-start --slug <slug>` で adjust に入る。adjust は必ず人を待ち、人が終わりを告げるまで finalize へ進まない。
