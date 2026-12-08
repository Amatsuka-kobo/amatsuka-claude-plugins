# GitHub の Issue・PR・コメントの執筆規則

codiel が書く Issue、PR 本文、Issue・PR コメント、レビュー本文に適用する。

## 文の組み立て

`readable-writing.md` に従う。

## 情報を落とさず簡潔に書く

- 必要な情報を落とさず、人が読みやすい簡潔な文で書く。ただし intent を Issue に転記するときは、原文のセクション(`## ASIS` と `## TOBE`)を簡潔にせず原文のまま写す。
- テストで得たスクリーンショットなど関連する画像を本文に載せる(`github-writing-images.md` に従う)。
- 引用・出典は削らず末尾の `## 出典` セクションにまとめる(無ければ「なし」と書き、PR 本文では `github-writing-pr.md` に従って省く)。

## 投稿する本文のマーカーと手順

- run が active な間に GitHub へ投稿する本文(Issue・PR の作成・編集・コメント、レビュー本文)には `<!-- codiel:generated -->` を含める。
- 本文は投稿ごとに別名で run の `reports/` に Write ツールで書き(コミットしない)、別の Bash 呼び出しで `--body-file` に渡して1コマンド1件ずつ投稿する(`gh` の `--template` / `-T`・`--fill` 系・`--web` は使わない)。
- PR 本文は `github-writing-pr.md` も読んで従う。
