# コードを置くサービス: GitHub

`state.vcs` が `github` のときに読む。本文は、各見出しの名前で操作を呼ぶ。コマンドは `git` と `gh` である。

親の run と Workflow モードのサブの担当で形が違う操作は、「親の run」と「サブの担当」に分けて書く。サブの担当の Bash は、すべて `cd "<wt>" && ` で始める。push と PR の操作は、それだけの Bash の呼び出しで実行し、`git add`・`git commit` などとつながない。`gh api` は、エンドポイントを `gh api` の直後に書き、オプションはその後ろに置く。

## 使えないとき

次のどれかに当たるときは、PR 経路を畳む。畳むときは、右の案内を1行添える。

| 条件 | 添える案内 |
| --- | --- |
| `repoSlug: null` | remote 未設定または GitHub 以外である旨 |
| `ghInstalled: false` | `gh` の導入 |
| `ghAuthenticated: false` | `gh auth login` で PR の作成が使える旨 |

## push する

- 親の run: `git push -u origin <state.branch>` を実行する。pr フェーズの後は、引数の無い `git push` を実行する。
- Workflow モードの親: 親ブランチは `git push -u origin <親ブランチ>`、サブのブランチは `git -C "<wt>" push -u origin <サブのブランチ>` を実行する。
- サブの担当: `cd "<wt>" && git push -u origin <ブランチ>` の形で書く。付けてよいオプションは `-u`・`-q`・`-v` だけである。

## 親ブランチを取り込む

メインの作業ツリーで `git fetch origin <親ブランチ>` と `git merge --ff-only origin/<親ブランチ>` を実行する。取り込む先は `origin/<親ブランチ>` である。

## リポジトリを確かめる

`gh repo view` を実行する。失敗したら、確かめられないとして理由を返す。

## ラベルを確かめる

`gh label list --search codiel --json name` の出力に、名前が `codiel` と一致するラベル(大文字小文字不問の完全一致)があるかを確かめる。

## ラベルを作る

`gh label create codiel --color 1D76DB --description "codiel が対応する Issue と PR"` を実行する。

## テンプレートを探す

`find . -maxdepth 2 -iname 'pull_request_template.*'` で PR テンプレートを探す。対象は `.github/` → リポジトリルート → `docs/` の `pull_request_template.md` / `.txt`(大文字小文字不問)とし、最初に見つかったものを使う。`PULL_REQUEST_TEMPLATE/` 配下のみのヒットは使わない。

## ファイルへのリンク

`https://<remoteHost>/<repoSlug>/blob/<SHA>/<リポジトリ相対のパス>` の形で書く。`remoteHost` と `repoSlug` は環境判定の出力、`<SHA>` は本文作成直前の run ブランチの HEAD である。

## PR を作る

PR の本文は、タイトルとともに `--body-file` で渡す。`-T` / `--template`・`--fill` 系・`--web` / `-w` は使わない。

親の run:

1. 「push する」を行った後、別の Bash の呼び出しで `gh pr list --head <state.branch> --state all --json url,state` を実行して、既にある PR を確かめる。
2. `OPEN` の PR があれば、`gh pr edit <URL> --title "<タイトル>" --body-file .codiel/runs/<slug>/reports/pr-body.md --add-label codiel` で更新する。
3. PR が無いか `CLOSED`・`MERGED` のみなら、次で新規作成する。
   ```
   gh pr create --title "<タイトル>" --label codiel --body-file .codiel/runs/<slug>/reports/pr-body.md
   ```
4. `gh pr create` が `already exists` で失敗したら、示された URL に手順2の更新を行う。

サブの担当は、同じ手順1〜4を、次の形のコマンドで行う。

- 既にある PR は `cd "<wt>" && gh pr list --head <ブランチ> --state all --json url,state` で確かめる。
- 作成は `cd "<wt>" && gh pr create --title '<題>' --body-file "<本文の絶対パス>" --label codiel --base <親ブランチ>` の形で書く。`--base` は1回だけ書き、`--head` を書くときは `<ブランチ>` にする。
- 更新は `cd "<wt>" && gh pr edit <PR の番号> --title '<題>' --body-file "<本文の絶対パス>" --add-label codiel` の形で書く。`--base` は付けない。
- 題は一重引用符で囲み、一重引用符・`$`・バッククォート・バックスラッシュを含めない。

## PR の状態を読む

- 開いているか: `gh pr view <state.pr.url> --json state`
- 開いているかと PR の head のコミット: `gh pr view <state.pr.url> --json state,headRefOid`
- 行コメントの `commit_id` に使う PR の head: `gh pr view <PR番号> --json headRefOid`
- サブの担当が自分のサブ PR の番号を求めるとき: `<state>` の PR の URL の末尾を使う。無ければ `cd "<wt>" && gh pr list --head <ブランチ> --state open --json url` の出力を使う。

## 結末を判定する

`state.pr.url` が null の run は、`vcs-none.md` の「結末を判定する」と同じに扱う。非 null の run は、`gh pr view <state.pr.url> --json state,mergedAt` を実行して次のとおり判定する。

| 出力 | 判定 |
| --- | --- |
| `mergedAt` が非 null | `approved` |
| `state` が `CLOSED` で `mergedAt` が null | `rejected` |
| `state` が `OPEN` | `未確定` |

## PR にコメントする

`gh pr comment <PR> --body-file <本文のファイル>` を実行する。

## レビューを投稿する

投稿は、概要と行コメントで別の Bash の呼び出しにする。本文は `<!-- codiel:generated -->` を含むファイルで渡す。

- 概要: `gh pr review <PR番号> --comment --body-file <概要のファイル>` を実行する。
- 行コメント: review では push せず、「PR の状態を読む」の `gh pr view <PR番号> --json headRefOid` で得た PR の head を `commit_id` に使い、`gh api`(`-F body=@<行コメントのファイル>`)で1件ずつ投稿する。

## 所見に返信する

対応・反論・再主張の本文を、`gh api` を `-F body=@<本文のファイル>` で呼んで、1回1件ずつ投稿する。投稿先は、所見の行コメントの URL への返信である。反論で URL が未記録なら、新規コメントにする。

## PR をマージする

`gh pr merge <PR> --merge` を、「push する」とは別の Bash の呼び出しで実行する。

## PR を閉じる

`gh pr close <PR>` を実行する。

## リモートのブランチを消す

`gh api repos/<owner>/<repo>/git/refs/heads/<ブランチ> -X DELETE` を実行する。`<owner>/<repo>` は、`git remote get-url origin` の URL が示すリポジトリの所有者と名前である。既に無ければ、そのまま進む。`git push --delete` は使わない。

## 取り込みの手順を報告する

行わない。

## 画像を載せる

使える手段は run の `state.imageUpload` で判定し、文書の種類に応じた次の順で載せる。

| 順 | Issue・PR・コメント全般 | レビュー本文(`gh pr review`) |
| --- | --- | --- |
| 1 | `gh` が2.99.0以上かつ `origin` のホストが `github.com` か `*.ghe.com` なら `--attach` で載せる | ブラウザを操作できるツールが使えれば、ブラウザから GitHub にアップロードして得た URL を本文に書く |
| 2 | ブラウザを操作できるツールが使えれば、ブラウザからアップロードして得た URL を本文に書く | `gh` が2.99.0以上かつホストが `github.com` か `*.ghe.com` なら、画像付き本文を `gh pr comment --attach` で投稿し、判定だけを `gh pr review` で行う |
| 3 | 画像をローカルに保存する | 同左 |

- `--attach` は GHES ホストでは使わず次の順へ縮退する。渡すパスは本文の `![alt](./file.png)` の相対パスと一致させる(`#` の後に alt を添えてよい。例: `--attach './file.png#alt'`)。
- 画像のアップロードは取り消せない外部公開行為である。可視性はリポジトリに従うため(private リポジトリは `private-user-images.githubusercontent.com` から閲覧権限者にのみ配信)、載せる前に公開可否を確かめる。

### ブラウザでの画像アップロード

対象リポジトリに書き込み権限のある GitHub アカウントへログイン済みのブラウザで、対象の Issue または PR を新しいタブで開く。コメント欄(Add a comment フォーム)の `type=file` 入力に画像を渡す(OS のファイル選択画面が開くため「Attach files」ボタンは押さない)。数秒後に `textarea`(`name="comment[body]"`)へ入る `<img src="https://github.com/user-attachments/assets/<uuid>" ...>` から `user-attachments` の URL を取り出し、`textarea` を空にして入力イベントを送って下書きを破棄してからタブを閉じ、本文の `![alt](URL)` に使う。ログイン画面の表示、`type=file` 不在、URL 未反映はいずれも表の次の順へ縮退する。
