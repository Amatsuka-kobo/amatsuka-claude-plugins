# 領域名の決定

持続層を読む前に、この intent が属する領域名を人に聞かずに決めて、frontmatter `domains` に1行のフロー形式(`domains: [frontend, data]`)で記録する。

- 引数の intent に `domains` が既にあればそのまま使う。
- `projectDocs.domainsReadable` が `true` なら、TOBE で変わるファイルが glob に当たるドメインマップのキーを選ぶ(無ければ空)。
- `domainsReadable` が `false` なら、`docs/intents/domains/` に合う領域があればその名前を使い、無ければ `## TOBE` と `## ASIS` から英小文字ケバブケースの名前を付ける。
- 選んだ名前(ドメインマップのキーを含む)を `../../../references/intent-format.md` の「持続層」の規則で正規化して検査する。空文字になるとき、または `docs/intents/domains/` の別領域の既存ファイルや同じ `domains` 内の他要素とファイル名が衝突するときは、ASCII の別名に付け直す。
