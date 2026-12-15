# Backlog の課題の操作

`ticket` が `backlog` のときの、課題の操作である。本文は、見出しの名前でこのファイルを呼ぶ。コマンドは対象プロジェクトのルートで実行する。本文の「Issue」と「サブ Issue」は、Backlog の課題と子課題を指し、「ラベル」はカテゴリーを指す。

- `ticketProject` は、state があれば `state.ticketProject`、まだ無ければ `config.json` の値を使う。`hosts.backlog` も同じに、state があれば `state.ticketHost` を使う。
- 対象の URL は `hosts.backlog` で、対象のホストは、その URL からスキーム(`https://`)を除いたものである。対象のプロジェクトは `ticketProject` のプロジェクトキーで、無いときは環境判定の `remotePath`(`PROJ/repo`)の `/` より前である。以下では、プロジェクトキーを `<キー>` と書く。
- どの `bee` のコマンドにも `--space <対象のホスト>` を付ける。以下のコマンドは `--space` を省いて書く。
- `bee` の `--json` は、作成者のメールアドレスまで出力する。必ず項目を名指しし、`createdUser`・`updatedUser`・`attachments` のように利用者を入れ子で持つ項目は指定しない。
- 本文は、プロジェクトの `textFormattingRule` に関わらず Markdown で書く。`backlog` のプロジェクトでは、見出し・表・コードブロックが崩れる旨を、完了報告に1行添える。`textFormattingRule` は「リポジトリを確かめる」で読む。

## 使えないとき

次のどれかに当たるときは、Issue 経路を畳む。畳むときは、右の案内を1行添える。

| 条件 | 添える案内 |
| --- | --- |
| `ticketProject` が null で、`remoteService` が `backlog` でないか、`remotePath` が null | remote 未設定または Backlog 以外である旨と、`ticketProject` を設定すれば使える旨 |
| `hosts.backlog` が無い | スペースの URL を `hosts.backlog` に書けば使える旨 |
| `bee.installed: false` | `bee` の導入 |
| `bee.authenticated: false` | 環境変数 `BACKLOG_SPACE` と `BACKLOG_API_KEY` を Claude Code の起動前に設定すれば Issue 起票が使える旨 |

## 課題の番号の書き方

本文・記録・つなぎのコマンドでは、課題を課題キー(`PROJ-123`)と書く。サブ Issue の本文の末尾の依存の行は、`依存: PROJ-1, PROJ-2` と書く。「親子をつなぐ」のコマンドの引数だけは、親の課題の数値の ID である。

引数の課題キーの形は、`^[A-Z][A-Z0-9_]*-[1-9]\d*$` に当たる文字列である(`PROJ-0`・`proj-1` は当たらない)。`-` より前が `<キー>` と違う課題キーは、別のプロジェクトの課題なので受けず、理由を示す。

引数の URL の形は、末尾の `/` と、`#`・`?` 以降を除いた後の、`<ホスト>/view/<課題キー>` である(`http://`・`https://`・スキームなしのどれでもよい)。ホストが対象のホストと大文字小文字を区別せず一致し、`<課題キー>` が上の形と条件に当たるときだけ、課題キーとして扱う。PR の URL(`<ホスト>/git/…/pullRequests/<番号>`)は受けない。

課題の URL は `<対象の URL>/view/<課題キー>` と書く。

## 課題を読む

次のコマンドで、タイトル・状態・カテゴリー・本文・親の ID と、人が書いたコメントを読む。2つ目のコマンドは、作成者のメールアドレスと、`content` が null の変更の記録を除いて出力する。`count` は除く前の件数なので、100のときは `-f minId=<lastId>` を加えて続きを読む。`bee issue view --comments` は先頭の20件だけで、本文のバッククォートを崩すので使わない。

```bash
bee issue view <課題キー> --json issueKey,summary,status,description,category,parentIssueId
bee api issues/<課題キー>/comments -f count=100 -f order=asc | node -e 'const a=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(JSON.stringify({count:a.length,lastId:a.at(-1)?.id,comments:a.filter(c=>c.content).map(c=>({created:c.created,author:c.createdUser?.name,content:c.content}))}))'
```

## 似た課題を探す

`bee issue list -p <キー> -k "<要約のキーワード>" -L 20 --json issueKey,summary,status` で探す。キーワードは空白で区切った語がすべて当たる課題だけを返す。1文字の語は当たらないので、2文字以上の語にする。起票した直後の課題は、検索に載るまで当たらないことがある。

## リポジトリを確かめる

`bee api projects/<キー> --json id,projectKey,textFormattingRule,subtaskingEnabled,grandchildIssueEnabled` を実行する。失敗したら、確かめられないとして理由を返す。出力の `id` は起票で渡すプロジェクトの ID で、`subtaskingEnabled` が `false` のプロジェクトには子課題を作れない。

## ラベルを確かめる

`bee category list -p <キー> --json id,name` の出力に、カテゴリーの名前ごとに、名前が一致する(大文字小文字不問)カテゴリーがあるかを見る。大文字小文字だけが違う名前のカテゴリーも作れてしまうので、一致するものがあれば作らずにその `id` を使う。

## ラベルを作る

名前ごとに次のコマンドで作る。カテゴリーに色と説明は無い。

- `bee category create -p <キー> -n codiel --json id,name`
- `bee category create -p <キー> -n story --json id,name`
- `bee category create -p <キー> -n subtask --json id,name`

## 課題にラベルを付ける

付ける直前に、`bee issue view <課題キー> --json category` で付いているカテゴリーを読む。無いときだけ、次のコマンドで付ける。`--category` はカテゴリーを置き換えるので、付いているカテゴリーすべての ID と、付けるカテゴリーの ID を、`--category` を繰り返して渡す。ID は、`<キー>`(課題キーの `-` より前)で `bee category list -p <キー> --json id,name` を読んで得る。無い ID を渡しても失敗しないので、「ラベルを確かめる」で対象のプロジェクトにあると確かめた名前の ID だけを渡す。

```bash
bee issue edit <課題キー> --category <付いているカテゴリーの ID> --category <付けるカテゴリーの ID> --json category
```

## テンプレートを探す

次のコマンドで、種別ごとの件名と本文のテンプレートを読む。所見の種類(バグ・改善・タスクなど)に最も合う種別を、名前から選ぶ。選んだ種別の `templateDescription` が null か空なら「無い」と返し、あれば `templateSummary` と `templateDescription` を、見出し構造を保って所見の情報で埋める。起票の API は、種別のテンプレートを自動では入れない。

```bash
bee issue-type list -p <キー> --json id,name,templateSummary,templateDescription
```

## 課題を起票する

自分で起票する。`gh-utility` の `issue-craft` は使わない。

本文を `<!-- codiel:generated -->` を含むファイルに書き、別の Bash 呼び出しで実行する。出力の `issueKey` が、起票した課題の課題キーである。`bee issue create` は本文をファイルで渡せないので、`bee api` で起票する。

```bash
bee api issues -X POST -f projectId=<プロジェクトの ID> -f issueTypeId=<種別の ID> -f priorityId=3 -F 'summary=<タイトル>' -f 'description=@<本文のファイル>' -f 'categoryId[]=<カテゴリーの ID>' --json issueKey,id
```

- 種別は、「テンプレートを探す」と同じに選んだものの ID である。`priorityId=3` は優先度「中」である
- タイトルは `-F` で渡す。`-f` は、先頭が `@` の値をファイル名と読み、数字だけの値を数にする
- カテゴリーは、`-f 'categoryId[]=…'` を繰り返して渡す。「課題にラベルを付ける」と同じく、「ラベルを確かめる」で対象のプロジェクトにあると確かめた名前の ID だけを渡す
- 親 Issue: カテゴリーに `codiel` と `story` を渡す
- サブ Issue: カテゴリーに `codiel` と `subtask` を渡し、`-f parentIssueId=<親の ID>` を足す。親の ID は `bee issue view <親の課題キー> --json id` で読む。`subtaskingEnabled` が `false` のプロジェクトでは、起票の失敗として理由を返す

起票した所見は、`reports/review-<m>.md` の該当所見ブロックの末尾へ、次の形で記録する。

```markdown
→ フォローアップ: <課題キー>
```

## 親子をつなぐ

サブ Issue は、起票のときに `parentIssueId` で親を渡して作るので、ここでは親子になっているかを確かめる。次の2つのコマンドで、子の親の ID と、親の ID を読む。

```bash
bee issue view <子の課題キー> --json parentIssueId
bee issue view <親の課題キー> --json id
```

- 子の `parentIssueId` が親の ID と同じなら、つながっている
- `parentIssueId` が null なら、`bee issue edit <子の課題キー> --parent-issue <親の ID> --json parentIssueId` でつなぎ、出力が親の ID と同じことを確かめる
- それ以外(別の親の下にあるとき)は、つなげない。`edit` は別の親へ黙って付け替えてしまうので、実行せずに理由を返す
- `edit` が `err.editIssue.parentChildIssue.<番号>` で失敗したときも、つなげない。親がすでに子課題で `grandchildIssueEnabled` が `false` のとき(`.3`)と、子がすでに子課題を持つとき(`.5`)は確かめた。失敗の理由は、エラーの文言をそのまま返す

## 子の課題と依存を読む

親の Issue の子課題の一覧は、次のコマンドで、課題キー・タイトル・状態・本文を1回で読む。親の ID は `bee issue view <親の課題キー> --json id` で読む。子ごとに本文の末尾の `依存: PROJ-1, PROJ-2` の行が、サブ Issue どうしの依存である。行が無い子には依存が無い。子が100件のときは、`--offset 100` 以降も読む。

```bash
bee issue list -p <キー> --parent-issue <親の ID> -L 100 --json issueKey,summary,status,description
```

## PR の本文に書く課題

`state.issue` があるときは、`state.vcs` が `backlog` で、課題のプロジェクトのキーがコードのプロジェクトのキー(`remotePath` の `/` より前)と同じときだけ、PR の本文に `<課題キー>` を書く。「PR を作る」が PR の関連課題としてもつなぐので、課題を閉じる書き方(コミットメッセージの `#fix` など)は使わない。それ以外の組み合わせでは、課題の URL だけを書く。

## 画像を載せる

`state.imageUpload` の値に関わらず、次の手順で載せる。プロジェクトの `textFormattingRule` が `backlog` のときと、環境変数 `BACKLOG_API_KEY` が無いときは、画像をローカルに保存する。

1. 次のコマンドでアップロードする。API キーは、設定を標準入力から渡すので、コマンドラインにも出力にも出ない。出力の `id` が添付 ID で、`name` が本文に書くファイル名である。`bee` にアップロードのコマンドは無く、`bee api` は multipart を送れない。

   ```bash
   printf 'url = "https://<対象のホスト>/api/v2/space/attachment?apiKey=%s"\n' "$BACKLOG_API_KEY" | curl -sS -K - -F "file=@<画像のパス>"
   ```

2. 本文に `![image][<ファイル名>]` を書き、添付 ID を投稿に渡す。起票は `-f 'attachmentId[]=<添付 ID>'`、コメントは `bee issue comment <課題キー> --attachment <添付 ID>` である。使われなかった添付 ID は、1時間後に消える。

- アップロードや投稿に失敗したときは、画像をローカルに保存する
- 画像のアップロードは取り消せない外部公開行為である。可視性はプロジェクトに従うため、載せる前に公開可否を確かめる

## 課題にコメントする

本文を `<!-- codiel:generated -->` を含むファイルに書き、別の Bash 呼び出しで実行する。本文は標準入力で渡し、`-b` は使わない。出力の `id` が、投稿したコメントの ID である。

```bash
bee issue comment <課題キー> --json id < <本文のファイル>
```

## 課題を閉じる

Backlog は、PR のマージで課題を閉じない。`bee issue view <課題キー> --json status` の `status.id` が `4`(完了)でなければ、`bee issue close <課題キー>` で閉じる。
