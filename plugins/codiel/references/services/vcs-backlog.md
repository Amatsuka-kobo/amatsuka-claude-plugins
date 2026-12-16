# コードを置くサービス: Backlog

`state.vcs` が `backlog` のときに読む。本文は、各見出しの名前で操作を呼ぶ。コマンドは `git` と `bee` である。

- `<スペース>` は `config.json` の `hosts.backlog` のホスト、`<プロジェクト>` と `<リポジトリ>` は環境判定の `remotePath`(`<プロジェクト>/<リポジトリ>`)の前と後ろである。`<番号>` は、PR の URL の末尾の番号である。
- `bee pr` の各コマンドには `-s <スペース> -p <プロジェクト> -R <リポジトリ>` を、`bee api` には `-s <スペース>` を付ける。以下のコマンドは、これを省いて書く。`<PR の API>` は `projects/<プロジェクト>/git/repositories/<リポジトリ>/pullRequests` である。
- `--json` には、読む項目を必ず指定する。省くと、作成者のメールアドレスまで出力される。
- 本文はファイルに書いて渡す。`bee api` では `-f 'description=@<ファイル>'` の形で読ませる。

親の run と Workflow モードのサブの担当で形が違う操作は、「親の run」と「サブの担当」に分けて書く。サブの担当の Bash は、すべて `cd "<wt>" && ` で始める。push と PR の操作は、それだけの Bash の呼び出しで実行し、`git add`・`git commit` などとつながない。

## 使えないとき

次のどれかに当たるときは、PR 経路を畳む。畳むときは、右の案内を1行添える。

| 条件 | 添える案内 |
| --- | --- |
| `remoteService` が `backlog` でない | `origin` が Backlog でない旨。独自ドメインなら、`.codiel/config.json` の `hosts.backlog` に URL を書く |
| `bee.installed: false` | `bee` の導入 |
| `bee.authenticated: false` | `bee auth login` か、環境変数 `BACKLOG_SPACE` と `BACKLOG_API_KEY` の設定。環境変数は、Claude Code を起動する前に設定する |
| `GIT_TERMINAL_PROMPT=0 git ls-remote origin` が失敗する | git の認証の設定。`bee` の認証は push に使われない。HTTPS では、ユーザー名に Nulab アカウントのメールアドレス、パスワードに同じアカウントのパスワードを使う。SSH では、公開鍵を Backlog に登録する |

## push する

- 親の run: `git push -u origin <state.branch>` を実行する。pr フェーズの後は、引数の無い `git push` を実行する。
- Workflow モードの親: 親ブランチは `git push -u origin <親ブランチ>`、サブのブランチは `git -C "<wt>" push -u origin <サブのブランチ>` を実行する。
- サブの担当: `cd "<wt>" && git push -u origin <ブランチ>` の形で書く。付けてよいオプションは `-u`・`-q`・`-v` だけである。

## 親ブランチを取り込む

メインの作業ツリーで `git fetch origin <親ブランチ>` と `git merge --ff-only origin/<親ブランチ>` を実行する。サブは手元でマージするので、取り込む先は手元の `<親ブランチ>` である。

## リポジトリを確かめる

`bee repo view <リポジトリ> -s <スペース> -p <プロジェクト> --json name` を実行する。失敗したら、確かめられないとして理由を返す。

## ラベルを確かめる

行わない。Backlog の PR にはラベルが無い。

## ラベルを作る

行わない。

## テンプレートを探す

行わない。PR のテンプレートは無いものとして扱う。

## ファイルへのリンク

`https://<スペース>/git/<プロジェクト>/<リポジトリ>/blob/<SHA>/<リポジトリ相対のパス>` の形で書く。`<SHA>` は本文作成直前の run ブランチの HEAD である。

## PR を作る

Backlog は、同じブランチの PR を重ねて作れてしまう。作る前に必ず、開いている PR を探す。

親の run:

1. 「push する」を行った後、別の Bash の呼び出しで `bee pr list -S open -L 100 --json number,branch` を実行し、`branch` が `<state.branch>` の PR を探す。100件返ったら、`--offset 100` から続きを読む。
2. あれば、`bee api <PR の API>/<番号> -X PATCH -F 'summary=<タイトル>' -f 'description=@.codiel/runs/<slug>/reports/pr-body.md' --json number` で更新する。
3. 無ければ、次で新規作成する。PR の URL は、`https://<スペース>/git/<プロジェクト>/<リポジトリ>/pullRequests/<番号>` である。
   ```
   bee api <PR の API> -X POST -F 'summary=<タイトル>' -f 'description=@.codiel/runs/<slug>/reports/pr-body.md' -F base=<state.baseBranch> -F branch=<state.branch> --json number
   ```
   `state.ticket` が `backlog` で `state.issue` があり、課題キーの `-` より前が `<プロジェクト>` と同じときは、`-F issueId=<課題の数値の ID>` を加えて PR と課題をつなぐ。ID は `bee issue view <課題キー> -s <スペース> --json id` で読む。

サブの担当は、同じ手順1〜3を行う。コマンドの前に `cd "<wt>" && ` を付け、本文は絶対パスで渡し、`base` に `<親ブランチ>`、`branch` に `<ブランチ>` を渡す。題は一重引用符で囲み、一重引用符・`$`・バッククォート・バックスラッシュを含めない。

## PR の状態を読む

- 開いているか: `bee pr view <番号> --json status`。`status.name` が `Open` なら開いている。
- PR の head のコミット: `bee` では読めないので、`git rev-parse origin/<state.branch>` の出力を使う。
- サブの担当が自分のサブ PR の番号を求めるとき: `<state>` の PR の URL の末尾を使う。無ければ「PR を作る」の手順1で探す。

## 結末を判定する

`state.pr.url` が null の run は、`vcs-none.md` の「結末を判定する」と同じに扱う。非 null の run は、`bee pr view <番号> --json status,mergeAt` を実行して次のとおり判定する。

| 出力 | 判定 |
| --- | --- |
| `mergeAt` が非 null | `approved` |
| `status.name` が `Closed` で `mergeAt` が null | `rejected` |
| `status.name` が `Open` | `git fetch origin <state.baseBranch>` の後、`git merge-base --is-ancestor <state.branch> origin/<state.baseBranch>` が終了コード0なら `approved`、非ゼロなら `未確定` |

## PR にコメントする

`bee pr comment <番号> --json id < <本文のファイル>` を実行する。

## レビューを投稿する

Backlog の PR には行コメントの口が無いので、概要も所見も、PR へのコメントとして1件ずつ投稿する。本文は `<!-- codiel:generated -->` を含むファイルで渡す。

- 概要: `bee pr comment <番号> --json id < <概要のファイル>` を実行する。
- 行コメント: 本文の先頭に `<所見の対象のパス>:<行>` を書き、同じコマンドで投稿する。

コメントの URL は、PR の URL に `#comment-<出力の id>` を付けた形とする。

## 所見に返信する

返信の仕組みが無いので、新しいコメントで代える。対応・反論・再主張の本文の先頭に、所見のコメントの URL(未記録なら所見の対象)を書き、「PR にコメントする」で1回1件ずつ投稿する。

## PR をマージする

`bee` にも API にもマージの操作が無いので、git で取り込む。メインの作業ツリーで `git merge --no-ff --no-edit <サブのブランチ>` を実行し、別の Bash の呼び出しで、親ブランチを「push する」で push する。push が失敗しても、マージは取り消さない。pr フェーズの「push する」が、親ブランチを送り直す。

push の後に「PR の状態を読む」でサブの PR を読む。`Open` のままなら、PR の URL と、Backlog の画面で閉じる必要があることを完了報告に書く。

## PR を閉じる

`bee` にも API にも閉じる操作が無い。「PR にコメントする」で、この PR を使わないことと理由を書き、利用者に PR の URL を示して、Backlog の画面で閉じるよう案内する。閉じられるのを待たずに進み、完了報告にも書く。

## リモートのブランチを消す

行わない。消す口が `bee` と API に無く、workflow フェーズの間の `git push --delete` は hook が止める。残ったブランチの名前を完了報告に書く。

## 取り込みの手順を報告する

行わない。

## 画像を載せる

`state.imageUpload` によらず、次の方法で PR のコメントに添付する。

1. 画像をアップロードする。API キーをコマンドの引数と出力に出さないため、設定を標準入力から渡す。
   ```bash
   printf 'url = "https://%s/api/v2/space/attachment?apiKey=%s"\nform = "file=@%s"\nsilent\n' "<スペース>" "$BACKLOG_API_KEY" "<画像のパス>" | curl -K -
   ```
2. `bee api <PR の API>/<番号>/comments -X POST -f 'content=@<本文のファイル>' -f 'attachmentId[]=<ID>' --json id` で、コメントと一緒に付ける。`<ID>` は、1の出力の `id` である。PR の本文に画像が要るときは、PR を作った後にこのコメントを投稿する。

環境変数 `BACKLOG_API_KEY` が無いときと、失敗したときは、画像をローカルに保存する。載せる前に公開可否を確かめる。
