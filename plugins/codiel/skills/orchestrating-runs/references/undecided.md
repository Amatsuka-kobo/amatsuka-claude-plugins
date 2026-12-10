# 作業者が決めずに返したときの手順

委譲先が `result: undecided` または `result: declined` で返したとき、およびオーケストレーターが自分で作業していて `undecided` の場面に当たったときに読む。このやり直しは修正ループのラウンドに数えない。Workflow の中のサブ intent の担当が `undecided` か `declined` を返したときは、この手順でなく `references/phase-workflow.md` の「人への確認」に従う。サブの state は `awaiting_human` でないので、`resume --sub` を呼ばない。

## 委譲した単位

1. 返答を要約せずに `.codiel/runs/<slug>/try-<n>/waits/<id>.md` へ書き、`codiel-state wait-done --slug <slug> --id <id>` を実行する。
2. 理由が契約の不備(必須項目の欠落、観点ファイルの指定誤りなど)なら、人に聞かずに契約を直し、新しい回の `id` でその単位を1回やり直す。直した契約でも契約の不備で返ったら手順3へ進む。
3. 同じフェーズの待ちがすべて消えてから、`codiel-state mark-ask <phase> --slug <slug> --kind confirm` を実行し、AskUserQuestion で聞く(待ちが残る間は `mark-ask` しない)。
   - 選択肢は「判断か対応を示して続ける」「委譲先を変えて続ける」「中止」とする。「判断か対応を示して続ける」は、返答に問いか進められない理由があるときだけ出す。
   - 回答を得たら `codiel-state resume --slug <slug>` を実行する。
4. 続けるときは新しい回の `id` で単位をやり直す。示された判断は契約の「任せる判断」に追加し、worktree の単位は同じ worktree とブランチで続ける。委譲先を変えるときは運用方針(人が委譲先を指定したときはその指定)に従う。
5. 「中止」が選ばれたら、`references/stop-cleanup.md` の手順で片付けて `codiel-state stop --slug <slug> --reason ask-aborted` で止める。

## 自分で作業している単位

- 契約の不備なら自分で契約を直して続ける。
- それ以外は同じフェーズの待ちがすべて消えてから `codiel-state mark-ask <phase> --slug <slug> --kind confirm` を実行し、AskUserQuestion で「判断か対応を示して続ける」「中止」を聞く。回答を得たら `codiel-state resume --slug <slug>` で戻し、続けるときは示された判断を契約の「任せる判断」に追加して続け、「中止」なら `references/stop-cleanup.md` の手順で片付けて `codiel-state stop --slug <slug> --reason ask-aborted` で止める。
