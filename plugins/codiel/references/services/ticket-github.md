# GitHub の Issue の操作

`ticket` が `github` のときの、課題(Issue)の操作である。本文は、見出しの名前でこのファイルを呼ぶ。コマンドは対象プロジェクトのルートで実行する。

対象のリポジトリは `ticketProject` で、無いときは `origin` のリポジトリである。`ticketProject` があるときは、次のとおり書く。以下のコマンドは、これを省いて書く。`ticketProject` は、state があれば `state.ticketProject`、まだ無ければ `config.json` の値を使う。

- `gh issue` と `gh label` のコマンドには、`-R <ticketProject>` を付ける。
- `<owner/repo>` は、`ticketProject` の末尾の2つの部分である(`ticketProject` が無いときは、環境判定の `repoSlug`)。`ticketProject` が `<ホスト>/owner/repo` の形なら、`gh api` と `link-sub-issue.mjs` のコマンドの前に `GH_HOST=<ホスト> ` を付ける。

## 使えないとき

次のどれかに当たるときは、Issue 経路を畳む。畳むときは、右の案内を1行添える。

| 条件 | 添える案内 |
| --- | --- |
| `ticketProject` が null で、`repoSlug: null` | remote 未設定または GitHub 以外である旨と、`ticketProject` を設定すれば使える旨 |
| `ghInstalled: false` | `gh` の導入 |
| `ghAuthenticated: false` | `gh auth login` で Issue 起票が使える旨 |

## 課題の番号の書き方

本文・記録・つなぎのコマンドでは、番号を `#<番号>` と書く(つなぎのコマンドの引数だけは数字)。課題のリポジトリの外(`ticketProject` があるときの PR の本文とコメント)では、課題の URL で書く。サブ Issue の本文の末尾の依存の行は、`依存: #<番号>, #<番号>` と書く(`ja` 以外の出力の言語では `Depends on: #<番号>, #<番号>`)。

引数の番号の形は、`#` を除いた正の整数である(`0`・`007` は当たらない)。

引数の URL の形は、末尾の `/` と、`#`・`?` 以降を除いた後の、`<ホスト>/<owner>/<repo>/issues/<番号>` か `<ホスト>/<owner>/<repo>/pull/<番号>` である(`http://`・`https://`・スキームなしのどれでもよい)。ホスト(`www.` を除く)と `<owner>/<repo>` が、対象のリポジトリと大文字小文字を区別せず一致し(`ticketProject` にホストが無ければ `github.com`、`ticketProject` が無ければ環境判定の `remoteHost` と `repoSlug`)、`issues` の形のときだけ、`<番号>` の Issue 番号として扱う。`pull` の形は受けない。

## 課題を読む

`gh issue view <番号> --json title,state,labels,body,comments` で、本文・コメント・ラベルを読む。

## 似た課題を探す

`gh issue list --search "<要約のキーワード>"` で探す。

## リポジトリを確かめる

`gh repo view` を実行する(`ticketProject` のリポジトリでは `gh repo view <ticketProject>`)。失敗したら、確かめられないとして理由を返す。

## ラベルを確かめる

ラベルの名前ごとに、`gh label list --search <名前> --json name` の出力に、名前が一致する(大文字小文字不問)ラベルがあるかを見る。

## ラベルを作る

名前ごとに次のコマンドで作る。

- `gh label create codiel --color 1D76DB --description "codiel が対応する Issue と PR"`
- `gh label create story --color 5319E7 --description "codiel が対応する親 Issue"`
- `gh label create subtask --color 0E8A16 --description "codiel が対応するサブ Issue"`

## 課題にラベルを付ける

付いているラベルを既に読んでいなければ、`gh issue view <番号> --json labels` で読む。無いときだけ、`gh issue edit <番号> --add-label <名前>` で付ける。

## テンプレートを探す

`ticketProject` があるときは、手元のファイルは別のリポジトリのものなので、探さずに「無い」と返す。無いときは、次の順でテンプレートを探す(`config.yml` は選択画面の設定なので除く)。複数あれば所見の種類(バグ・改善・タスク)に最も合うものを選び、無ければ「無い」と返す。

- `.github/ISSUE_TEMPLATE/*.yml` と `*.yaml`(`config.yml` を除くフォーム形式)
- `.github/ISSUE_TEMPLATE/*.md`(frontmatter 付き Markdown 形式)
- `.github/ISSUE_TEMPLATE.md`(単一テンプレート)

テンプレートの埋め方は次のとおりである。

- フォーム形式(`.yml` / `.yaml`): `name`・`description`・`labels`・`title` を読み、`body` の各フィールドを `### <label>` の見出しと内容に展開する。`required: true` の項目には症状・根拠・対象ファイル・severity・元 PR リンク(`state.pr.url` が null なら run ブランチの名前)を割り当て、埋められない項目は空欄にせず「(triage 起票のため情報なし)」のように明記する。`checkboxes` のうち行動規範への同意・CLA 署名・「テストした」など同意・署名・人の確認を表す項目にはチェックを付けず、人が確かめる項目である旨を本文に書く。
- Markdown 形式(`.md`): 先頭の frontmatter(`name`・`about`・`title`・`labels`)を読み、本文の見出し構造を保って所見の情報を埋める。

## 課題を起票する

`ticketProject` が無い標準の run の intent フェーズでは、gh-utility `issue-craft` に任せる。使えないときと、ほかの場面では、次のとおり自分で起票する。

本文をファイルに書き、別の Bash 呼び出しで `gh issue create --title "<タイトル>" --body-file <本文のファイル> --label "<ラベル>"` を実行する。複数のラベルは `--label` を繰り返す。`-T` / `--template` と `-w` / `--web` は使わない。親 Issue には `--label codiel --label story` を、サブ Issue には `--label codiel --label subtask` を付ける。

triage の所見を起票する本文は、テンプレートが無ければ `../intent-writing.md` の「triage の intent 草案」の形にする。

起票した所見は、`reports/review-<m>.md` の該当所見ブロックの末尾へ、次の形で記録する。

```markdown
→ フォローアップ: #<Issue番号>
```

## 親子をつなぐ

次のコマンドで、子の Issue を親の Issue のサブ Issue にする。出力の JSON 1行の `ok` で成否を判定する。

```bash
codiel-run link-sub-issue.mjs --repo <owner/repo> --parent <親の番号> --child <子の番号>
```

## 子の課題と依存を読む

親の Issue のサブ Issue の一覧は、次のコマンドで、番号・タイトル・状態・本文・リポジトリを1回で読む。`repository_url` の末尾の2つの部分が `<owner/repo>` と違う Issue は、別のリポジトリのものである。

```bash
gh api --paginate repos/<owner/repo>/issues/<親の番号>/sub_issues --jq '.[] | {number, title, state, body, repository_url}'
```

サブ Issue どうしの依存は、次の2つを合わせたものである。

- サブ Issue の本文の `依存:` か `Depends on:` で始まる行に書かれた番号
- `gh api --paginate repos/<owner/repo>/issues/<番号>/dependencies/blocked_by --jq '.[] | {number, repository_url}'` の出力のうち、`<owner/repo>` の Issue の番号。サブ Issue ごとに読む

## PR の本文に書く課題

`state.issue` があるときは、`state.vcs` が `github` で `ticketProject` が無ければ、PR の本文に `Closes #<番号>` と書く。それ以外の組み合わせでは、課題の URL `https://<ホスト>/<owner>/<repo>/issues/<番号>` だけを書く。

## 画像を載せる

同じディレクトリの `vcs-github.md` の「画像を載せる」に従う。

## 課題にコメントする

`gh issue comment <番号> --body-file <本文のファイル>` を実行する。出力に URL があれば、そのコメントの URL とする。

## 課題を閉じる

`state.vcs` が `github` で `ticketProject` が無く、`state.baseBranch` が `gh api repos/<owner/repo> --jq .default_branch` の出力と同じ run では行わない。PR のマージで、`Closes` が閉じる。`Closes` は、既定のブランチへのマージでだけ働く。それ以外の run では、`gh issue view <番号> --json state` が `OPEN` なら、`gh issue close <番号>` で閉じる。
