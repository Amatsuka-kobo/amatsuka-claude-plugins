# intent 共通規律

`capturing-intent` と `orchestrating-runs` に適用する。経路の選択はグレースフルデグラデーションとし、承認ゲートと外部公開行為(起票・ラベル付与)の明示承認はフェイルクローズドとする。

- 使えない経路はエラーで止めず選択肢から外し、理由と有効化方法を1行添えて畳む。残った経路の承認は省略しない。
- 停止するときは理由と次にユーザーが取る行動を伝えて終える。
- 課題の操作は、`<plugin-root>/references/services/ticket-<ticket>.md` の見出しの名前で呼ぶ。見出しが「行わない」と書くときは、その操作と、その結果を使う手順を行わない。代わりの手段が書いてあるときは、それに従う。

## 畳む経路の対応表

| 条件 | 畳む経路 | 添える案内 |
| --- | --- | --- |
| `isGitRepo: false` | Issue 経路と作業ブランチ作成 | intent 文書はカレントディレクトリ基準の保存先を絶対パスで示し、確認を得て保存する |
| `ticket-<ticket>.md` の「使えないとき」に当たる | Issue 経路 | 同じ節に書かれた案内 |
| 「課題を起票する」が `issue-craft` に任せると書き、利用可能スキルに `issue-craft` が無い | 委譲(下の「自前起票」に切り替える) | なし |
| `blankIssuesEnabled: false` かつ `templates` が非空 | なし | 自前起票でテンプレートと衝突するときは衝突内容を示して3択でユーザーに選ばせる |
| metatron 未導入 | なし | なし |

## 畳んだことの報告

畳んだ経路があるときは、無言で選択肢を減らさず、理由と使えるようにする方法を1行で報告する。

## 承認前のドラフト

intent のドラフトと Workflow モードで起票する Issue の本文は、承認の前にファイルへ書き、会話には要点とパスだけを出す。

- 確定先の `docs/intents/YYYY-MM-DD-<slug>.md` にファイルが無く、run も無いときだけ、確定先にドラフトを書き、frontmatter の `status` を `proposed` にする。`docs/intents/` が無ければ作る。標準の run のドラフトは、承認の後に `run` へ slug を入れるまで、`run` を空にする。
- 確定先にファイルが既にあるとき(既存の intent を入口にした場合と v1 から v2 への昇格を含む)と、止まった run の再開と adjust では、`.codiel/runs/<run の slug>/intent-drafts/<intent の slug>.md` に書く。承認まで元のファイルを書き換えない。再開と adjust は、`reopen` と `adjust-end` が未コミットの変更で失敗することも理由である。
- Workflow モードの Issue の本文は、`.codiel/runs/<親>/issue-drafts/<intent の slug>.md` に書く。標準の run の Issue の本文は、gh-utility `issue-craft` に任せるときは、その持ち込みモードが示すので、ここでは書かない。任せないときは、`.codiel/runs/<slug>/issue-drafts/<slug>.md` に書き、同じに承認を取る。
- 会話には、intent ごとに、目的・要求・受け入れ基準の要点を1行ずつと、ドラフトのパスを出す。Workflow モードの Issue の本文は、要点を1行と、パスを出す。全文は貼らない。
- 承認は AskUserQuestion で取る。差し戻されたら、ファイルを直し、要点とパスを示し直す。slug が変わったときは、新しいパスへ書き、旧パスのドラフトを消す。
- 承認の前には、stage もコミットもしない。
- 承認の後は、`proposed` のドラフトの `status` を `approved` に書き換える。`.codiel/runs/` のドラフトは、確定先へ Write してから消す。
- 中止が選ばれたら、このセッションが新規に作ったドラフトと Issue の本文のファイルだけを消す。既にあった intent 文書は消さない。
- 承認されないままセッションが終わると、`status: proposed` で `run` の無いドラフトが `docs/intents/` に残る。`capturing-intent` の既存 intent との重なりの確認でそれに当たったら、消すか使うかを人に聞く。`## ASIS` か `## TOBE` に `<!-- codiel:unrecorded -->` がある triage の草案は、残ったドラフトとして扱わない。

## 自前起票

Issue 本文を一時ファイルに書き、`ticket-<ticket>.md` の「課題を起票する」で起票する(`capturing-intent` の手順5の (2) で `codiel` ラベルがあれば、`codiel` のラベルを付ける)。

## 親 Issue とサブ Issue の起票とつなぎ

Workflow モードの intent フェーズでは、issue-craft を呼ばず、codiel 自身が親 Issue とサブ Issue を「自前起票」の手順で起票する。承認ゲートで親とサブの要点とドラフトのパスを示した承認が、起票の承認を兼ねる。起票は run を作る前に行う。

- 親 Issue を先に起票し、サブ Issue を依存先から順に1件ずつ起票して、起票のたびに親へつなぐ。
- ラベルは、親 Issue に `codiel` と `story`、サブ Issue に `codiel` と `subtask` を付けて起票する。
- `codiel`・`story`・`subtask` のどれかのラベルが無いときは、起票前の承認ゲートで作るかを聞き、承認後に「ラベルを作る」で作る。作成を断られたか作成に失敗したときは、そのラベルを付けずに起票し、付けなかったラベルを報告する。
- サブ Issue の本文の末尾に、依存先の Issue 番号を「課題の番号の書き方」の依存の行で書く。依存先が無いときはこの行を置かない。依存関係の正本はサブ intent の `depends` である。
- つなぎは「親子をつなぐ」で行い、成否はその出力で判定する。

- 起票かつなぎが途中で失敗したときは、起票済みの番号を入れた intent 文書を書いてから、作成済みの Issue とつなぎ済みの組を報告して止まる。

## 失敗時

生のエラーと処理済みの範囲(intent 文書が保存済みならそこから再実行できる旨を含む)をそのままユーザーに報告し、リトライや代替手段への切り替えをせず指示を待つ(`codiel` ラベルの作成・付与の失敗だけは `capturing-intent` の手順5の (2) に従う)。
