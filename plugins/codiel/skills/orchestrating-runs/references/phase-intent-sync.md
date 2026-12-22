# intent-sync の運転

`start-phase intent-sync` の直後に読む。書き戻し・持続層への取り込み・設計資料の更新は `syncing-intents` に従う。

1. 書く前に `references/failure-records.md` を読み、同じ slug の未写しの失敗の記録と、他の slug から集める未写しの incident 記録の有無を確かめる。また intent の frontmatter `domains` と `## 意図的な制約` を読む(人の確認後に再開したときは書く直前に intent を読み直す)。
2. `domains` が空のときは、次のように取り込み先を決める。
   - `## 意図的な制約` に1行以上ある(「なし」でない)か、未写しの失敗の記録(incident を含む)があるとき: 候補のうち制約行と未写しの失敗の記録が関わる領域をすべて選び、intent の frontmatter `domains` に1行のフロー形式で書く(この変更も intent-sync のコミットに含める)。候補は、ドメインマップが読めれば run で変えたファイルが glob に当たるキー、読めなければ TOBE と現状調査から作った英小文字ケバブケースの名前である。`<plugin-root>/references/intent-format.md` の「持続層」の規則で正規化すると空文字になる名前と、別領域とファイル名が衝突する名前は、候補にしない。関わる候補が1つも立たなければ、`domains` を空のままにして領域ファイルへの取り込みを飛ばす。
   - どちらも無く `domains` が空のとき: 領域を決めずに領域ファイルへの取り込みを飛ばす(`## 目的`・`## 非スコープ` だけでは決めない)。
3. `domains` が空でなければその領域を取り込み先とし、`syncing-intents` に従って書き戻し・持続層への取り込み(古い記述の洗い出しの前に `failure-records.md` の写しを行う)・設計資料の更新を行う。`domains` が空のまま飛ばしたときは設計資料の更新だけを行い、飛ばした理由と `## 意図的な制約` の行の有無を `references/phase-finalize.md` の結果レポートへ引き継ぐ。

`mode` が `workflow` の run では、手順1〜3の `domains` と `## 意図的な制約` を、親 intent と全サブ intent のそれぞれについて読む。領域を決めるのは、`domains` が空で `## 意図的な制約` に1行以上ある intent と、未写しの失敗の記録があり、どの intent の `domains` も空のときの親 intent である。決めた領域は、その intent の `domains` に書く。
