# intent-sync の運転

`start-phase intent-sync` の直後に読む。書き戻し・持続層への取り込み・設計資料の更新は `syncing-intents` に従う。

1. 書く前に `references/failure-records.md` を読み、同じ slug の未写しの失敗の記録と、他の slug から集める未写しの incident 記録の有無を確かめる。また intent の frontmatter `domains` と `## 意図的な制約` を読む(人の確認後に再開したときは書く直前に intent を読み直す)。
2. `domains` が空のときは、次のように取り込み先を決める。
   - `## 意図的な制約` に1行以上ある(「なし」でない)か、未写しの失敗の記録(incident を含む)があるとき: 候補(ドメインマップのキー、読めなければ TOBE と現状調査から作った英小文字ケバブケース2〜3個)を作って `ask_jev`(`kind: "domain-name"`、`runId` は `raguelRunId`、`candidates`、`facts` は intent の範囲と制約行と未写し記録のタイトルを出典付きで引用したもの)に通す(候補が2個未満のときは通さず、人に聞く)。`decision` が `jev` なら、`choice` を領域名とする。人に回ったときは、`mark-ask intent-sync --slug <slug> --kind confirm` の後に制約行・未写し記録のタイトル・`domains` が空であることを示し、AskUserQuestion で領域名を聞く(候補は同じもの。複数選択と候補外の回答を受ける)。領域が決まったら intent の frontmatter `domains` に1行のフロー形式で書いて `resume` し(この変更も intent-sync のコミットに含める)、決めないと答えたら `domains` を空のまま `resume` して領域ファイルへの取り込みを飛ばす。
   - どちらも無く `domains` が空のとき: 確認せずに領域ファイルへの取り込みを飛ばす(`## 目的`・`## 非スコープ` だけでは聞かない)。
3. `domains` が空でなければその領域を取り込み先とし、`syncing-intents` に従って書き戻し・持続層への取り込み(古い記述の洗い出しの前に `failure-records.md` の写しを行う)・設計資料の更新を行う。`domains` が空のまま飛ばしたときは設計資料の更新だけを行い、飛ばした理由と `## 意図的な制約` の行の有無を `references/phase-finalize.md` の結果レポートへ引き継ぐ。

`mode` が `workflow` の run では、手順1〜3の `domains` と `## 意図的な制約` を、親 intent と全サブ intent のそれぞれについて読む。領域を聞くのは、`domains` が空で `## 意図的な制約` に1行以上ある intent と、未写しの失敗の記録があり、どの intent の `domains` も空のときの親 intent である。1つの intent を1問にして `ask_jev` に通し、人に回った問いだけを、4問ごとに分けて続けて聞く。決まった領域は、その intent の `domains` に書く。
