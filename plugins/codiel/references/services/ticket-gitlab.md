# GitLab の Issue の操作

`ticket` が `gitlab` のときの、課題(Issue)の操作である。本文は、見出しの名前でこのファイルを呼ぶ。コマンドは対象プロジェクトのルートで実行する。

- `ticketProject` は、state があれば `state.ticketProject`、まだ無ければ `config.json` の値を使う。`hosts.gitlab` も同じに、state があれば `state.ticketHost` を使う。
- 対象のホストは `hosts.gitlab` のホストで、`hosts.gitlab` が無いときは `gitlab.com` である。対象のプロジェクトは `ticketProject` で、無いときは環境判定の `remotePath` である。
- `glab` は、`upstream` か `gitlab` という名前の remote があると、`origin` でなくそのプロジェクトを操作する。そのため、`glab api` 以外のどのコマンドにも `-R <ホストの URL>/<対象のプロジェクト>` を付ける。`<ホストの URL>` は `hosts.gitlab` で、無ければ `https://gitlab.com` である。以下のコマンドは `-R` を省いて書く。
- `glab api` は `-R` を持たず、`--hostname` はポート付きのホストを受けないので、`GITLAB_HOST=<ホストの URL> glab api …` の形で書く。プロジェクトのパスは `/` を `%2F` に替え、`projects/<パス>` の形で書く。
- 本文とコメントの行頭の `/<語>` は、GitLab が quick action として実行する。行頭が `/` になる文は、コードブロックに入れる。

## 使えないとき

次のどれかに当たるときは、Issue 経路を畳む。畳むときは、右の案内を1行添える。

| 条件 | 添える案内 |
| --- | --- |
| `ticketProject` が null で、`origin` のホストが対象のホストと違う | remote 未設定または GitLab 以外である旨と、`ticketProject` を設定すれば使える旨 |
| `glab.installed: false` | `glab` の導入 |
| `glab.authenticated: false` | 対象のホストで `glab auth login` すれば Issue 起票が使える旨 |

## 課題の番号の書き方

本文・記録・つなぎのコマンドでは、番号を `#<番号>` と書く(つなぎのコマンドの引数だけは数字)。課題のプロジェクトの外(`ticketProject` があるときの PR の本文とコメント)では、課題の URL で書く。サブ Issue の本文の末尾の依存の行は、`依存: #<番号>, #<番号>` と書く(`ja` 以外の出力の言語では `Depends on: #<番号>, #<番号>`)。

引数の番号の形は、`#` を除いた正の整数である(`0`・`007` は当たらない)。

引数の URL の形は、末尾の `/` と、`#`・`?` 以降を除いた後の、`<ホスト>/<グループ…/プロジェクト>/-/issues/<番号>` か `<ホスト>/<グループ…/プロジェクト>/-/work_items/<番号>` である(`http://`・`https://`・スキームなしのどれでもよい)。ホストが対象のホストと一致し、`<グループ…/プロジェクト>` が対象のプロジェクトと大文字小文字を区別せず一致し、`issues` か `work_items` の形のときだけ、`<番号>` の Issue 番号として扱う。`merge_requests` の形は受けない。

## 課題を読む

次のコマンドで、タイトル・状態・ラベル・本文・人が書いたコメントを読む。`page_notes` は、システムの記録を含む、そのページのコメントの数である。コメントは20件ずつなので、`page_notes` が20のときは `-p 2` 以降も読む。

```bash
glab issue view <番号> --comments -F json --jq '{title, state, labels, description, page_notes: ((.Notes // []) | length), comments: [(.Notes // [])[] | select(.system | not) | {author: .author.username, created_at, body}]}'
```

## 似た課題を探す

`glab issue list --search "<要約のキーワード>" --all -O json --jq '.[] | {iid, title, state, web_url}'` で探す。検索は3文字未満の語を無視する(語がすべて3文字未満なら何にも当たらない)ので、キーワードは3文字以上の語を含める。

## リポジトリを確かめる

`glab repo view` を実行する。失敗したら、確かめられないとして理由を返す。

## ラベルを確かめる

`glab label list -F json --per-page 100 --jq '.[].name'` の出力に、ラベルの名前ごとに、名前が一致する(大文字小文字不問)ラベルがあるかを見る。出力が100件のときは、`-p 2` 以降も読む。

## ラベルを作る

名前ごとに次のコマンドで作る。

- `glab label create --name codiel --color '#1D76DB' --description "codiel が対応する Issue と MR"`
- `glab label create --name story --color '#5319E7' --description "codiel が対応する親 Issue"`
- `glab label create --name subtask --color '#0E8A16' --description "codiel が対応するサブ Issue"`

## 課題にラベルを付ける

付いているラベルを既に読んでいなければ、`glab issue view <番号> -F json --jq .labels` で読む。無いときだけ、`glab issue update <番号> --label <名前>` で付ける。無い名前を渡すと `glab` がラベルを作ってしまうので、「ラベルを確かめる」で対象のプロジェクトにあると確かめた名前だけを渡す。

## テンプレートを探す

次の順でテンプレートを探す。複数あれば所見の種類(バグ・改善・タスク)に最も合うものを選び、合うものが無ければ `Default.md` を選び、それも無ければ「無い」と返す。`Default.md` は、`glab` が本文に自動では入れないので、選んだときだけ本文に使う。

- `ticketProject` が無いとき: `.gitlab/issue_templates/*.md`
- `ticketProject` があるとき: カレントディレクトリのファイルは別のプロジェクトのものなので、`GITLAB_HOST=<ホストの URL> glab api projects/<パス>/templates/issues` で名前を読み、選んだ名前の本文を `projects/<パス>/templates/issues/<名前>` の `.content` で読む。名前は URL エンコードする

テンプレートは frontmatter を持たない Markdown なので、見出し構造を保って所見の情報を埋める。`/` で始まる行は quick action なので、取り除く(付けたいラベルは起票のコマンドの `-l` に渡す)。

## 課題を起票する

自分で起票する。`gh-utility` の `issue-craft` は使わない。

本文を `<!-- codiel:generated -->` を含むファイルに書き、別の Bash 呼び出しで実行する。出力の最後の行の URL の末尾の数字が、起票した課題の番号である。`-w` / `--web`・`--template`・`--attach` は使わない。ラベルは、「ラベルを確かめる」で対象のプロジェクトにあると確かめた名前だけを渡す。無い名前を渡すと、`glab` がラベルを作ってしまう。

- 親 Issue とサブ Issue のどちらでもない課題: `glab issue create -t "<タイトル>" --description-file <本文のファイル> -l <ラベル> --yes`。複数のラベルは `-l` を繰り返す
- 親 Issue: 上のコマンドの `-l` に `codiel` と `story` を渡す
- サブ Issue: 親 Issue の下の task として作る。`glab work-items create --type task -t "<タイトル>" --description-file <本文のファイル> --parent <親の番号>` を実行し、続けて `glab issue update <番号> --label <名前>` で、`codiel` と `subtask` を付ける。task は `-l` を持たない

triage の所見を起票する本文は、テンプレートが無ければ `../intent-writing.md` の「triage の intent 草案」の形にする。

起票した所見は、`reports/review-<m>.md` の該当所見ブロックの末尾へ、次の形で記録する。

```markdown
→ フォローアップ: #<Issue番号>
```

## 親子をつなぐ

サブ Issue は、起票のときに `--parent` で親を渡して作るので、ここでは親子になっているかを確かめる。確かめる子は、次のコマンドで親の番号を読む。

```bash
GITLAB_HOST=<ホストの URL> glab api graphql -f path=<プロジェクトのパス> -f iid=<子の番号> -f query='query($path: ID!, $iid: String!) { project(fullPath: $path) { workItems(iid: $iid) { nodes { widgets { ... on WorkItemWidgetHierarchy { parent { iid } } } } } } }' --jq '.data.project.workItems.nodes[0].widgets[].parent.iid? // empty'
```

- 出力が親の番号と同じなら、つながっている
- 出力が無く、`glab issue view <子の番号> -F json --jq .issue_type` が `task` なら、`glab work-items update <子の番号> --parent <親の番号>` でつなぎ、上のコマンドで読み直す。つないだ直後に親が見えないときは、数秒待って1回だけ読み直す
- それ以外(子が通常の Issue のとき、子が別の親の下にあるとき)は、つなげない。GitLab は通常の Issue を Issue の子にできないとして、理由を返す。サブ intent の frontmatter の `issue` を空にして task として起票し直すか、`issue` を直してから再開するよう案内する

## 子の課題と依存を読む

親の Issue の子の一覧は、次のコマンドで、番号・タイトル・状態・本文・プロジェクトを1回で読む。`project` が対象のプロジェクトと違う子は、別のプロジェクトのものである。子ごとに本文の末尾の `依存: #<番号>, #<番号>` か `Depends on: #<番号>, #<番号>` の行が、サブ Issue どうしの依存である。行が無い子には依存が無い。

```bash
GITLAB_HOST=<ホストの URL> glab api graphql -f path=<プロジェクトのパス> -f iid=<親の番号> -f query='query($path: ID!, $iid: String!) { project(fullPath: $path) { workItems(iid: $iid) { nodes { widgets { ... on WorkItemWidgetHierarchy { children(first: 100) { nodes { iid title state namespace { fullPath } widgets { ... on WorkItemWidgetDescription { description } } } } } } } } } }' --jq '.data.project.workItems.nodes[0].widgets[].children.nodes[]? | {iid, title, state, project: .namespace.fullPath, description: ([.widgets[].description?] | map(select(.)) | first)}'
```

## PR の本文に書く課題

`state.issue` があるときは、`state.vcs` が `gitlab` で `ticketProject` が無い(コードと課題が同じプロジェクトにある)ときだけ、MR の本文に `Closes #<番号>` と書く。それ以外の組み合わせでは、課題の URL `<ホストの URL>/<プロジェクトのパス>/-/issues/<番号>` だけを書く。

## 画像を載せる

`state.imageUpload` の値に関わらず、次のコマンドで画像をアップロードし、出力の `![alt](/uploads/…)` を本文に書く。

```bash
GITLAB_HOST=<ホストの URL> glab api projects/<パス>/uploads --form file=@<画像のパス> --jq .markdown
```

- アップロードに失敗したときは、画像をローカルに保存する
- 画像のアップロードは取り消せない外部公開行為である。可視性はプロジェクトに従うため、載せる前に公開可否を確かめる

## 課題にコメントする

本文を `<!-- codiel:generated -->` を含むファイルに書き、別の Bash 呼び出しで `glab issue note <番号> < <本文のファイル>` を実行する。出力の URL を、そのコメントの URL とする。

## 課題を閉じる

`state.vcs` が `gitlab` で `ticketProject` が無く、`state.baseBranch` が `GITLAB_HOST=<ホストの URL> glab api projects/<パス> --jq .default_branch` の出力と同じ run では行わない。MR のマージで、`Closes` が閉じる。`Closes` は、既定のブランチへのマージでだけ働く。それ以外の run では、`glab issue view <番号> -F json --jq .state` が `opened` なら、`glab issue close <番号>` で閉じる。
