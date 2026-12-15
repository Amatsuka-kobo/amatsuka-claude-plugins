# コードを置くサービス: Cloudflare Artifacts

`state.vcs` が `artifacts` のときに読む。本文は、各見出しの名前で操作を呼ぶ。コマンドは `git` である。見出しが「行わない」と書くときは、本文のその操作を行わず、その結果を前提にする手順(人への質問・記録)も行わない。

Cloudflare Artifacts は git のホスティングだけを提供し、PR・Issue・コメントの仕組みを持たない。レビューの所見と対応は、`ticket` のサービスの課題(`state.issue`)へのコメントで残す。コメントの操作は、`ticket-<state.ticket>.md` の「課題にコメントする」である。

親の run と Workflow モードのサブの担当で形が違う操作は、「親の run」と「サブの担当」に分けて書く。サブの担当の Bash は、すべて `cd "<wt>" && ` で始める。push は、それだけの Bash の呼び出しで実行し、`git add`・`git commit`・`git merge` などとつながない。

## 使えないとき

次のとき、このサービスを使えない。右の案内を添える。

| 条件 | 添える案内 |
| --- | --- |
| `git remote get-url origin \| grep -q '//[^/]*@'` が成功する(`origin` の URL に認証情報が埋めてある) | URL の認証情報は、git の出力から会話と記録に出る旨。`git remote set-url origin <認証情報の無い URL>` を実行し、下の設定に替える |
| `GIT_TERMINAL_PROMPT=0 git ls-remote origin` が失敗する | `origin` が Artifacts のリポジトリを指していないか、git の認証が通らない旨。下の設定 |

認証は利用者の git の設定に任せる。codiel はトークンを読まず、設定もしない。案内する設定は次のとおりである。`<アカウント ID>` は `origin` の URL の `<アカウント ID>.artifacts.cloudflare.net` の部分、`<トークンのファイル>` はトークン(`?expires=` 以降を含む全体)を書いた、リポジトリの外のファイルである。トークンは、URL にもコマンドの引数にも書かない。

```
git config --global "credential.https://<アカウント ID>.artifacts.cloudflare.net.helper" store
printf 'protocol=https\nhost=<アカウント ID>.artifacts.cloudflare.net\nusername=git\npassword=%s\n\n' "$(sed 's/?expires=.*//' <トークンのファイル>)" | git credential approve
```

`store` は `~/.git-credentials` に平文で保存する。OS の資格情報の保管庫を使うときは、1行目の `store` をその helper に替える。トークンの期限が切れたら、新しいトークンのファイルで2行目だけを実行し直す。

## push する

- 親の run: `git push -u origin <state.branch>` を実行する。pr フェーズの後は、引数の無い `git push` を実行する。
- Workflow モードの親: `git push -u origin <親ブランチ>` を実行する。サブのブランチは、origin に置かない。
- サブの担当: 行わない。

失敗したときは、`node <plugin-root>/scripts/codiel-state.mjs mark-ask <今のフェーズ> --slug <slug>` の後にエラーと「使えないとき」の設定を示して人の対応を待ち、`resume` してからやり直す。

## 親ブランチを取り込む

行わない。取り込む先は `<親ブランチ>` である。

## リポジトリを確かめる

行わない。

## ラベルを確かめる

行わない。

## ラベルを作る

行わない。

## テンプレートを探す

行わない。

## ファイルへのリンク

行わない。

## PR を作る

行わない。

## PR の状態を読む

行わない。

## 結末を判定する

`git fetch origin` を実行する。失敗したら `人に聞く` とする。続けて `git merge-base --is-ancestor <state.branch> origin/<state.baseBranch>` を実行し、終了コードで判定する。

| 終了コード | 判定 |
| --- | --- |
| 0 | `approved` |
| 1 | `git cherry origin/<state.baseBranch> <state.branch>` の出力で判定する |
| それ以外 | `人に聞く` |

| `git cherry` の出力 | 判定 |
| --- | --- |
| 空でなく、全行が `-` で始まる | `approved` |
| それ以外 | `人に聞く` |

`人に聞く` の質問文には、`state.branch` が `origin/<state.baseBranch>` に取り込まれたと確かめられないことと、複数のコミットを squash で取り込んでいても同じ答えになることを入れる。却下は git から分からないので、`rejected` は返さない。

## PR にコメントする

`state.issue` が null のときと、「課題にコメントする」が「行わない」のときは、行わない。そうでなければ、PR の代わりに `state.issue` の課題へ、「課題にコメントする」で投稿する。

## レビューを投稿する

`state.issue` が null のときと、「課題にコメントする」が「行わない」のときは、行わない。そうでなければ、行コメントは無いので、概要と所見の一覧を1件の課題のコメントにして投稿する。呼び出し元が求める行コメントのファイルは、書かない。

1. 概要のファイルの後ろに、投稿する所見を `review-<m>.md` の順に並べる。各所見は、見出し(`### [<severity>] <一行要約>`)と、`- 対象:`・`- 内容:`・`- 提案:` の項目で書く。`<!-- codiel:generated -->` を含めて、`.codiel/runs/<slug>/reports/review-post-<m>.md` に Write で書く。
2. 「課題にコメントする」で `review-post-<m>.md` を投稿する。出力の URL を、並べた全所見のコメントの URL とする。

## 所見に返信する

`state.issue` が null のときと、「課題にコメントする」が「行わない」のときは、行わない。ファイルを手元に残す。そうでなければ、対応・反論・再主張の本文を、新しい課題のコメントとして1回1件ずつ投稿する。

1. 本文のファイルの先頭に、返信する所見の見出し(`[<severity>] <一行要約>`)と `- 対象:` の行を足す。
2. 「課題にコメントする」で投稿する。出力の URL を、そのコメントの URL とする。

## PR をマージする

メインの作業ツリーで `git merge --no-ff --no-edit <サブのブランチ>` を実行する。続けて、別の Bash の呼び出しで `git push -u origin <親ブランチ>` を実行する。push が失敗しても、マージは取り消さない。pr フェーズの「push する」が、親ブランチを送り直す。

## PR を閉じる

行わない。

## リモートのブランチを消す

行わない。サブのブランチは origin に置かないので、消すものが無い。`git push --delete` は使わない。

## 取り込みの手順を報告する

完了報告に、利用者が `state.branch` を `state.baseBranch` へ取り込む手順を載せる。`<…>` は実際の値に置き換える。

```
git fetch origin
git switch <state.baseBranch>
git merge --ff-only origin/<state.baseBranch>
git merge --no-ff <state.branch>
git push origin <state.baseBranch>
```

squash で取り込むときは、`git merge --no-ff <state.branch>` の代わりに `git merge --squash <state.branch>` を実行し、コミットしてから push する。複数のコミットを squash で取り込んだ run は、次の `/codiel:run` が取り込み済みかを利用者に尋ねる。

## 画像を載せる

手段を持たない。レビューを課題に投稿するときの画像は、`ticket-<state.ticket>.md` の「画像を載せる」に従う。それ以外の画像は、ローカルに保存する。
