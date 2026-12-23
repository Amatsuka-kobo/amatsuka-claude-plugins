# 領域名の決定

持続層を読む前に、この intent が属する領域名を決めて frontmatter `domains` に1行のフロー形式(`domains: [frontend, data]`)で記録する(run 作成前のため `mark-ask` は使わない)。

- 入口の intent に `domains` が既にあれば(v1 からの昇格を含む)そのまま使い、聞き直さない。
- `projectDocs.domainsReadable` が `true` なら、TOBE で変わるファイルが glob に当たるドメインマップのキーを選び(無ければ空)、手順4のドラフトの frontmatter で示して承認を得る。
- `domainsReadable` が `false` なら、TOBE と現状調査から英小文字ケバブケースの候補を2〜3個作り、複数選択可・候補外の回答可として AskUserQuestion で聞く。
- 選んだ名前(ドメインマップのキーを含む)を `../../../references/intent-format.md` の「持続層」の規則で正規化して検査する。空文字になるとき、または `docs/intents/domains/` の別領域の既存ファイルや同じ `domains` 内の他要素とファイル名が衝突するときは、ASCII の別名候補を2〜3個出して AskUserQuestion で決め直す。
