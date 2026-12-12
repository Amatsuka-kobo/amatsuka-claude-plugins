---
name: filing-followup-issues
description: Codiel の triage フェーズで、オーケストレーター本体が review-<m>.md の fix-loop で採らなかった medium・low 所見をユーザーの指示のもと Issue または intent 草案として起票するときに使う。orchestrating-runs が名指しで起動する。
---

# triage フェーズ運転規約

triage フェーズで、最新の `reports/review-<m>.md` のうち、fix-loop が全所見の採否を記録し終えた時点で `→ 採否: 不採用` の medium・low 所見をユーザーに提示し、指示に従って github モードでは Issue を起票し、local モードでは `references/local-mode.md` を読んで intent 草案を作成する。Raguel のゲートは無い。起票するかの判断は、まず Jev に通し(「Jev に任せる起票の判断」)、Jev が人に回した所見と、まとめ方だけをユーザーの指示に従って決める。

`mode` が `workflow` の run では、`dropped` が true でないサブごとの `.codiel/runs/<slug>/subs/<サブ>/reports/` の `review-<数字>.md` のうち番号が最大のものの medium・low 所見も扱う。親とサブ、サブどうしで、同じ箇所の同じ問題は1件にまとめ、起票の記録を元のすべてのファイルに追記する。local モードの手順1と手順4も、同じに扱う。サブは `node <plugin-root>/scripts/codiel-state.mjs subs --slug <slug>` で読む。一覧の各所見には、サブの slug を添える。起票の記録は、その所見のある `review-<m>.md` に追記する。PR へのコメントは、親 PR に行う。

ユーザーへの確認の前の `node <plugin-root>/scripts/codiel-state.mjs mark-ask triage --slug <slug> --kind confirm` と回答後の `node <plugin-root>/scripts/codiel-state.mjs resume --slug <slug>` は `orchestrating-runs` §2.4に従う。

## Jev に任せる起票の判断

起票するかの判断は、所見ごとに `ask_jev`(`kind: "triage"`、`runId` は `raguelRunId`)に通す。`facts` には、所見のブロックと、intent の本文を、出典付きで引用して渡す。`ask_jev` を使えないときと、接続が切れたときは、その所見を人に回す。`choice` が `file-issue` の所見は起票の対象にし、`skip` の所見は見送る。ユーザーには、人に回った所見(`decision` が `human`)の起票対象の選択と見送るかを聞く。まとめ方は、起票の対象が2件以上のときだけ聞く。ユーザーに聞く事柄が無いときは、一覧の提示と質問を省く。

## github モードの手順

1. 最新の `reports/review-<m>.md` から medium・low の所見を抽出し、`→ 採否: 採用` の所見は直した所見として除く。既に `→ フォローアップ: #<Issue番号>` が付いている所見は起票済みとして除く。
2. 人に回った所見と、起票の対象が2件以上のときのまとめ方を、番号付き一覧(番号・severity・要約・対象 `src/...:42`)で示し、起票対象の選択・まとめ方・見送るかをユーザーに聞く。Jev が `file-issue` を選んだ所見は起票の対象にし、聞かない。選択式の質問は AskUserQuestion で聞き、回答を待つ(回答前に一部だけ先行起票しない)。`gh` が使えないときは一覧を示して triage を保留する。
3. 指示された対象ごとに、このスキルの `references/issue-template.md` を読んでテンプレート(無ければ既定書式)を選ぶ。
4. `gh issue list --search "<要約のキーワード>"` で既存 Issue との重複を調べる。ヒットがあればリンクを提示し、「新規起票する」「既存 Issue に集約する」「見送る」のどれにするかをユーザーに聞く。
5. `../../references/github-writing.md`(画像は `../../references/github-writing-images.md`)に従ってテンプレートを埋めた本文を組み立て、`<!-- codiel:generated -->` を含める。`review-<m>.md` は git に載らないため、行の参照だけにせず所見の内容(severity・対象・内容)を本文に書く。Write ツールで `.codiel/runs/<slug>/reports/issue-<連番>.md` に書き(コミットしない)、別の Bash 呼び出しで `gh issue create --title "<タイトル>" --body-file .codiel/runs/<slug>/reports/issue-<連番>.md --label "<ラベル>"` を実行する(複数ラベルは `--label` を繰り返す)。
6. 起票ごとに直ちに `reports/review-<m>.md` の該当所見ブロック末尾へ追記し、`<!-- codiel:generated -->` を含む本文を `.codiel/runs/<slug>/reports/followup-<連番>.md` に Write で書いて(コミットしない)、別の Bash 呼び出しで `gh pr comment <PR番号> --body-file .codiel/runs/<slug>/reports/followup-<連番>.md` を実行する。
7. 見送られたものを除く全対象の処理を終えたら、`node <plugin-root>/scripts/codiel-state.mjs complete-phase triage --slug <slug>` でフェーズを完了する。続けて、`orchestrating-runs` の `references/adjust.md` を読み、`node <plugin-root>/scripts/codiel-state.mjs adjust-start --slug <slug>` で adjust に入る。adjust は Auto Ask が有効でも必ず人を待ち、人が終わりを告げるまで finalize へ進まない。

## 起票済み Issue の記録書式(`reports/review-<m>.md` への追記)

該当所見ブロックの末尾に次の形で追記する。

```markdown
→ フォローアップ: #<Issue番号>
```
