# コードを置くサービス: GitLab

`state.vcs` が `gitlab` のときに読む。本文は、各見出しの名前で操作を呼ぶ。本文の PR は、GitLab の Merge Request(MR)を指す。コマンドは `git` と `glab` である。

`glab` は、`upstream` か `gitlab` という名前の remote があると、`origin` でなくそのプロジェクトを操作する。対象を必ず明示する。

- `<ホストの URL>` は、`origin` のホストが `gitlab.com` なら `https://gitlab.com`、それ以外なら `config.json` の `hosts.gitlab` である。`<パス>` は、環境判定の `remotePath` の `/` を `%2F` に替えたものである。`<番号>` は、MR の URL の末尾の番号である。
- `glab api` 以外のコマンドには、`-R <ホストの URL>/<remotePath>` を付ける。以下のコマンドは `-R` を省いて書く。
- `glab api` は `-R` を持たないので、`GITLAB_HOST=<ホストの URL> glab api projects/<パス>/…` の形で書く。以下のコマンドは `GITLAB_HOST=<ホストの URL>` を省いて書く。

親の run と Workflow モードのサブの担当で形が違う操作は、「親の run」と「サブの担当」に分けて書く。サブの担当の Bash は、すべて `cd "<wt>" && ` で始める。push と MR の操作は、それだけの Bash の呼び出しで実行し、`git add`・`git commit` などとつながない。

MR の本文とコメントでは、行頭が `/` の行を GitLab が操作の命令(quick action)として実行し、本文から消す。行頭が `/` になる文は、コードブロックに入れる。

## 使えないとき

次のどれかに当たるときは、PR 経路を畳む。畳むときは、右の案内を1行添える。

| 条件 | 添える案内 |
| --- | --- |
| `remoteService` が `gitlab` でない | `origin` が GitLab でない旨。自社で運用する GitLab なら、`.codiel/config.json` の `hosts.gitlab` に URL を書く |
| `glab.installed: false` | `glab` の導入 |
| `glab.authenticated: false` | `glab auth login --hostname <ホスト>`。`gitlab.com` では、環境変数 `GITLAB_TOKEN` でもよい(Claude Code を起動する前に設定する) |

## push する

- 親の run: `git push -u origin <state.branch>` を実行する。pr フェーズの後は、引数の無い `git push` を実行する。
- Workflow モードの親: 親ブランチは `git push -u origin <親ブランチ>`、サブのブランチは `git -C "<wt>" push -u origin <サブのブランチ>` を実行する。
- サブの担当: `cd "<wt>" && git push -u origin <ブランチ>` の形で書く。付けてよいオプションは `-u`・`-q`・`-v` だけである。

## 親ブランチを取り込む

メインの作業ツリーで `git fetch origin <親ブランチ>` と `git merge --ff-only origin/<親ブランチ>` を実行する。取り込む先は `origin/<親ブランチ>` である。

## リポジトリを確かめる

`glab repo view -F json --jq .path_with_namespace` を実行する。失敗したら、確かめられないとして理由を返す。

## ラベルを確かめる

`glab api --paginate "projects/<パス>/labels?search=codiel" --jq '.[].name'` の出力に、名前が `codiel` と一致するラベル(大文字小文字不問の完全一致)があるかを確かめる。

## ラベルを作る

`glab label create --name codiel --color '#1D76DB' --description "codiel が対応する Issue と MR"` を実行する。

## テンプレートを探す

リポジトリルートの `.gitlab/merge_request_templates/` の `*.md` を見る。`Default.md`(大文字小文字不問)があればそれを、無くてファイルが1つだけならそれを使う。`Default.md` が無くて2つ以上あるときは使わない。

## ファイルへのリンク

`<ホストの URL>/<remotePath>/-/blob/<SHA>/<リポジトリ相対のパス>` の形で書く。`<SHA>` は本文作成直前の run ブランチの HEAD である。

## PR を作る

本文はファイルで渡す。`--template`・`--fill` 系・`--web` / `-w`・`--recover` は使わない。

親の run:

1. 「push する」を行った後、別の Bash の呼び出しで `glab mr list --source-branch <state.branch> --all -F json --jq 'map({state,web_url})'` を実行して、既にある MR を確かめる。
2. `opened` の MR があれば、`glab mr update <番号> --title "<タイトル>" --description-file .codiel/runs/<slug>/reports/pr-body.md --label codiel --yes` で更新する。
3. MR が無いか `closed`・`merged` のみなら、次で新規作成する。出力の URL を MR の URL とする。
   ```
   glab mr create --source-branch <state.branch> --target-branch <state.baseBranch> --title "<タイトル>" --description-file .codiel/runs/<slug>/reports/pr-body.md --label codiel --yes
   ```

サブの担当は、同じ手順1〜3を、次の形のコマンドで行う。

- 既にある MR は `cd "<wt>" && glab mr list --source-branch <ブランチ> --all -F json --jq 'map({state,web_url})'` で確かめる。
- 作成は `cd "<wt>" && glab mr create --source-branch <ブランチ> --target-branch <親ブランチ> --title '<題>' --description-file "<本文の絶対パス>" --label codiel --yes` の形で書く。
- 更新は `cd "<wt>" && glab mr update <番号> --title '<題>' --description-file "<本文の絶対パス>" --label codiel --yes` の形で書く。
- 題は一重引用符で囲み、一重引用符・`$`・バッククォート・バックスラッシュを含めない。`git` の後ろに `push` が続く並びと、`gh` の後ろに `pr`・`issue` と `create`・`edit`・`new` が続く並びも書かない。

## PR の状態を読む

- 開いているか: `glab mr view <番号> -F json --jq .state`。`opened` なら開いている。
- 開いているかと MR の head のコミット: `glab mr view <番号> -F json --jq '{state,sha}'`
- サブの担当が自分のサブ MR の番号を求めるとき: `<state>` の PR の URL の末尾を使う。無ければ `cd "<wt>" && glab mr list --source-branch <ブランチ> -F json --jq '.[].iid'` の出力を使う。

## 結末を判定する

`state.pr.url` が null の run は、`vcs-none.md` の「結末を判定する」と同じに扱う。非 null の run は、`glab mr view <番号> -F json --jq '{state,merged_at}'` を実行して次のとおり判定する。

| 出力 | 判定 |
| --- | --- |
| `merged_at` が非 null | `approved` |
| `state` が `closed` で `merged_at` が null | `rejected` |
| それ以外 | `未確定` |

## PR にコメントする

`glab mr note create <番号> --resolvable=false < <本文のファイル>` を実行する。`--resolvable=false` を省くと、解決するまで MR をマージできないスレッドになることがある。

## レビューを投稿する

投稿は、概要と行コメントで別の Bash の呼び出しにする。本文は `<!-- codiel:generated -->` を含むファイルで渡す。どちらも、出力の URL(`#note_<ID>` で終わる)を、そのコメントの URL とする。

- 概要: `glab mr note create <番号> --resolvable=false < <概要のファイル>` を実行する。
- 行コメント: review では push せず、`glab mr note create <番号> --file <所見の対象のパス> --line <行> < <行コメントのファイル>` で1件ずつ投稿する。行が MR の差分に無くて `not found in` で失敗した所見は、`--file` と `--line` を外し、本文の先頭に `<パス>:<行>` を書いて投稿する。

## 所見に返信する

対応・反論・再主張の本文を、1回1件ずつ投稿する。

1. 所見のコメントの URL の `<ID>` から、スレッドの ID を次で読む。
   ```
   glab api --paginate "projects/<パス>/merge_requests/<番号>/discussions" --jq '.[]|select(any(.notes[];.id==<ID>))|.id'
   ```
2. `glab mr note create <番号> --reply <スレッドの ID> < <本文のファイル>` を実行する。
3. 対応を返信したときは、`glab mr note resolve <番号> <スレッドの ID>` でスレッドを解決する。反論と再主張のスレッドは、人が読めるように残す。

反論で URL が未記録なら、「PR にコメントする」で新規コメントにする。

## PR をマージする

`glab mr merge <番号> --yes --auto-merge=false` を、「push する」とは別の Bash の呼び出しで実行する。失敗したら `glab mr view <番号> -F json --jq .detailed_merge_status` を読み、`checking`・`unchecked`・`preparing` のどれかなら、GitLab がマージの可否を調べ終えるまで待ってから、もう一度実行する。`discussions_not_resolved` なら、未解決のスレッドの URL を示し、「codiel が投稿したスレッドを解決して続ける」「自分で解決してから続ける」「中止」を人に聞く。1つ目では、`<!-- codiel:generated -->` を含むスレッドだけを「所見に返信する」の3と同じコマンドで解決する。

## PR を閉じる

`glab mr close <番号>` を実行する。

## リモートのブランチを消す

`glab api -X DELETE "projects/<パス>/repository/branches/<ブランチ>"` を実行する。`<ブランチ>` の `/` は `%2F` と書く。GitLab はマージのときにブランチを消すことがあるので、`404` で失敗したら、既に無いものとしてそのまま進む。`git push --delete` は使わない。

## 取り込みの手順を報告する

行わない。

## 画像を載せる

`state.imageUpload` によらず、MR の本文・コメント・レビュー本文のどれにも、次の方法で載せる。

1. `glab api "projects/<パス>/uploads" --form "file=@<画像のパス>" --jq .markdown` で画像をアップロードする。アップロードは取り消せない公開行為なので、載せる前に公開可否を確かめる。
2. 出力の `![…](/uploads/…)` を、本文の載せたい場所に書く。`alt` は画像の内容に書き換えてよい。

失敗したら、画像をローカルに保存する。
