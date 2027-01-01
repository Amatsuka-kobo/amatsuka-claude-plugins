---
name: capturing-intent
description: Codiel の intent フェーズで、オーケストレーター本体が Issue 番号・Issue の URL・intent 文書のパス・自由記述・省略のいずれかを起点に現状(ASIS)を調べて成果物の振る舞い(TOBE)を定め、intent 文書を確定して run を作成するときに使う。orchestrating-runs が名指しで起動する。
---

# intent フェーズの調査と確定

課題・依頼・コード・文書から現状を調べ、成果物の振る舞いを定めて intent 文書に確定し、run の作成と intent フェーズの完了までを進める。確定した内容は会話に示し、承認を待たずに次のフェーズへ進む。環境検出と `codiel-state` は対象プロジェクトのルートで実行する(`<plugin-root>` は `orchestrating-runs` で解決した絶対パスを使う)。

- 課題の操作は `../../references/services/ticket-<ticket>.md` の見出しの名前で呼ぶ。経路の選択・畳む経路・自前起票は `../../references/intent-common.md`、書式は `../../references/intent-format.md`、intent の執筆は `../../references/intent-writing.md`、GitHub 投稿本文は `../../references/github-writing.md`(画像は `../../references/github-writing-images.md`)、gh-utility `issue-craft` への委譲は `../../references/handoff-contract.md` に従う。
- 対話はユーザーの使用言語で行う。intent 文書と Issue の言語は、ユーザーに聞かず `../../references/output-language.md` に従って決める。

## 手順

- [ ] 0. active run の確認
- [ ] 1. 前提確認とベースブランチの最新化
- [ ] 2. 入口の分岐
- [ ] 3. 現状の調査と振る舞いの定義
- [ ] 4. 規模と終え方の決定
- [ ] 5. run の作成と保存

## 0. active run の確認

調査・書き込み・起票より前に `codiel-run codiel-state.mjs get --active` を実行する。返った run のうち、入口の intent の run が `awaiting_outcome` のときは、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」に従い、以降の手順は行わない。引数に `--workflow` があるとき、入口の intent の frontmatter に `parent` があるとき、入口の intent の run の `mode` が `workflow` のときは、このコマンドより先に `references/workflow-intents.md` を読み、「入口の判定」に従う。run の `mode` は、入口が intent パスのときに、ファイル名の slug で `codiel-run codiel-state.mjs get --slug <slug>` を実行して確かめる。run が無くて失敗したときは、`workflow` でないものとして扱う。`active` または `awaiting_human` の run があれば `references/active-run-check.md` を読んで従い、今回再開する run が決まったら `orchestrating-runs` の `references/resume.md` へ移って以降の手順は行わない。

## 1. 前提確認とベースブランチの最新化

この手順以降で `/codiel:run` のやり直しを案内するときは、どの手順書でも、引数の後に最初の依頼の指定(文書だけで終えるか、起票、規模、除くサブなど)を続けたコマンドを示す。

1. `orchestrating-runs` §0 を経て起動されたときは、そこで得た `check-intent-env.mjs` の出力と判定結果(`ticket`・`vcs`・`imageUpload`・実行モード)をそのまま使う(経ていなければ `orchestrating-runs` §0 をここで行う)。`configWarnings` が空でなければ、警告の全文をユーザーに示し、読めた文書だけで進める。
2. ベースブランチ名を (a) 同じ intent の run の `state.baseBranch` → (b) `git symbolic-ref --short refs/remotes/origin/HEAD` から `origin/` を除いた名前 → (c) ローカルに `main` と `master` の片方だけがあるときのその名前、の順で解決し、決まらなければ AskUserQuestion で聞く(`init --base-branch` に渡す)。
3. intent を書く「開始時のブランチ」を上から順に当てはめて決める(intent パスの入口では `codiel-state get --slug <slug>` と `git rev-parse --verify --quiet refs/heads/codiel/<slug>` を先に確かめる)。
   - run が無いのに `codiel/<slug>` ブランチがあるとき: 切り替えずに止まり、ブランチ削除か別 slug かを人に確認する。
   - run の `branch` が `null`(intent-only)のとき: `codiel/<slug>` があっても切り替えず、下のベースブランチを使う。
   - `codiel/<slug>` ブランチがあるとき: `git switch codiel/<slug>` で切り替える(`git pull` はしない)。
   - それ以外(または slug 未定): `git switch <ベースブランチ> && git pull --ff-only` で最新化する(`pull --ff-only` が失敗したら人に確認してから続ける)。
   - 作業ツリーが dirty で `git switch` が失敗したときは、`-f` や自動 stash を使わず出力を示し、コミットか退避の後に `/codiel:run` をやり直すよう案内して終了する。
4. 入口が intent パスのときは、手順2の前に `references/carry-over-intent.md` を読んで従う。`references/workflow-intents.md` の「入口の判定」がセクションを指したときは、読まない。

## 2. 入口の分岐

- `references/workflow-intents.md` の「入口の判定」がセクションを指したときは、次の項目の代わりに、そのセクションに従う。その次の、既存 intent との重なりの確認は、「依頼から始める」の項目1の後にだけ行い、ほかのセクションでは行わない。
- 引数が Issue 番号または intent パス(前の書式を含む)のときは `references/entry-branches.md` を読んで従う。省略時は、会話から作るものを読み取り、分からないときだけ「何を達成したいか」を聞く。自由記述のときと省略時は、最初の依頼の文を、受け入れ条件や補足も含めて全文 `## 出典` に書く。URL は、`orchestrating-runs` §1 で Issue 番号に直っている。
- §0 の `check-intent-env` 出力の `existingIntents` のタイトル一覧と今回の TOBE を照らし、意味が重なる既存 intent があれば既存更新か新規作成かをユーザーに確認する。既存更新が選ばれたら、その intent の frontmatter の `parent`、run の `mode`、引数の `--workflow` を確かめる。`parent` があるか、`mode` が `workflow` か、`--workflow` があるときは、先へ進まずに、依頼から読み取った振る舞いを応答の本文に示す。その intent の文書を直してから `/codiel:run <その intent のパス>` で始めるよう案内して終える。Workflow モードで進めるときは `--workflow` を付けるよう添える。ほかで、その intent に run があるときは、入口をその intent のパスに替え、最初の依頼の振る舞いと指定を引き継いで、手順0からやり直す。

## 3. 現状の調査と振る舞いの定義

### 3-1. 現状の調査と解釈の決定

- `## ASIS` はユーザーに聞かず、課題・コード・文書を読んで確かめられた事実と、その根拠を書く(対象が見つからなければ「該当する既存実装は見つからなかった(新規追加とみなす)」と明記する)。
  - 文書は §0 の `contextDocs` にある `CLAUDE.md` → `README.md` の順で読む(探索を委譲するときは解決済みの絶対パスを渡す)。
  - 探索範囲は、依頼の語から辿れる範囲(`projectDocs.domainsReadable` が `true` で特定ドメインに閉じるならその glob)に絞る。`## TOBE` が書けて実装方針の選択肢を挙げられた時点で止める。
- 調べた後は人に聞かずに、依頼に最も合う解釈と範囲で、振る舞いを `## TOBE`、扱わない範囲を `## 非スコープ` に書く。
- 別の解釈でも依頼を満たせる振る舞いと、選択肢が割れる実装方針は、その疑問を `## 未確定事項` に1件ずつ残す。解釈を選んで `## TOBE` に書いた振る舞いも、疑問を残す。1つの振る舞いで複数のことを決めたときは、決めたことごとに項目を分ける(例: 一覧を並べ替えられるようにするなら、最初の並び順と、開き直した後も並び順を保つかを別の項目にする)。

run の途中でユーザーが要望を足したときは、`orchestrating-runs` の本文 §2.4 に従う。

### 3-2. 振る舞い・領域名・持続層

- `## TOBE` は、`../../references/intent-format.md` の「TOBE の書き方」に従って書く。課題と依頼が求める結果を漏れなく振る舞いにし、既存の振る舞いのうち壊すおそれのあるものを `### 変えない振る舞い` に書く。
- `references/domain-names.md` を読んでこの intent の領域名(`domains`)を決め、`domains` が空でなければ既存の `docs/intents/domains/<領域>.md` を読む。読めた `## 意図的な制約` は、intent の `## 意図的な制約`(`| 制約 | 理由 |` の表)の初稿にする。

### 3-3. 人が決めたことの記録

依頼と会話で人が決めた論点は、`## 合意済み事項` に `| 論点 | 決定 | 理由 |` の表の1行として記録する。intent のマーカーがある課題の `## 合意済み事項` の行は、`../../references/intent-format.md` の「intent-issue の本文」に従って引き継ぐ。ほかの課題に書かれた決定は、`## TOBE` か `## 実装方針` に反映する。人に聞かずに選んだ解釈と実装方針は、`## 合意済み事項` に書かず、3-1 に従って `## 未確定事項` に残す。文書だけ残して終えるときは、手順5の (1) に従う。

## 4. 規模と終え方の決定

手順3で内容が決まった後に、次の3項目を人に聞かずに決める。「依頼」は、コマンドの引数の文と、会話でのユーザーの発言を指す。CLAUDE.md などの指示書にある起票の決まりは、依頼に数えない。

| 項目 | 決め方 | 決めた後の動き |
| --- | --- | --- |
| 規模 | 依頼に指定があれば従う。指定が無ければ、止まった run の再開では `state.scale` のままにし、ほかは下の基準で決める | `codiel-state init --scale`(再開では `reopen --scale`)に渡す |
| 文書だけ残して終えるか | 依頼で頼まれたときだけ終える。run が既にあるときは、`orchestrating-runs` の `references/resume.md` に従う | 終えるときは `--intent-only` で `init` し、intent の `pass-gate` 後に `close` で `completed` にする(run ブランチは作らない) |
| Issue 起票 | 依頼で頼まれ、「課題を起票する」が課題を起票するサービスで、入力にも intent の `issue` にも Issue が無いときだけ起票する | 手順5の (2) で起票する |

規模は、次のどれかに当たれば標準、どれにも当たらなければ軽量にする。

- 利用者に見える振る舞いに、未確定が残る。
- 設計の選択肢が割れる。
- API の形かデータの構造を変える。
- 複数の領域にまたがる。

規模が軽量のときは、discuss と design が無いので、次を済ませてから手順5へ進む。

- `## 未確定事項` に残る項目を自分で決め、`## TOBE` か `## 実装方針` に反映して、`## 未確定事項` から消す。
- `## 実装方針` に失敗したときの振る舞い(書式の定めるもの)が欠けていれば、自分で決めて書き足す。

## 5. run の作成と保存

新しい slug の intent 文書を書く前に、slug の重なりを確かめる。`references/workflow-intents.md` を読んでいるときは、その「共通の決まり」で確かめる。`codiel-run codiel-state.mjs get --slug <slug>` で run が無いことと、`docs/intents/` に同じ slug の文書が無いことと、`codiel/<slug>` ブランチが無いことを確かめ、どれかがあれば、slug を付け直して確かめ直す。

`orchestrating-runs` の `references/resume.md` の「止まった run の再開」で戻り先が `intent` になった run は、`init` を呼ばず、次の順で進める。`reopen` は作業ツリーのコミットしていない変更で失敗し、呼んだ後は active run になるので、人への確認・中止・起票の失敗の分岐は `reopen` の前に済ませる。戻り先が `intent` 以外の run は、`resume.md` が再開するので、この手順に入らない。

1. (3) を行う。
2. (2) を行う。起票した番号は、まだ書かずに控える。
3. (4) の `reopen` を1回だけ呼ぶ。失敗して終えるときは、控えた起票番号を frontmatter `issue` に入れ、その文書だけをコミットしてから終える。
4. (1) を行う。控えた起票番号を frontmatter `issue` に入れる。
5. (5) と (6) の「続行する」を行う。

`reopen` の後に (1) の Write が失敗したときは、人に聞かず、`references/commit-failure.md` の手順1と同じに `codiel-state stop --slug <slug> --reason commit-failed` で止める。失敗の出力と、同じ intent のパスで `/codiel:run` を再実行できることを伝えて終える。

(1)〜(6) を順に行う。ただし、(3) の確認は (2) のラベルの付与と起票より先に済ませる。ユーザー確認は run 作成前の (1)〜(3) までに済ませ(`mark-ask` 不要。止まった run の再開では、`reopen` の前まで)、(4) の `init` から (6) の `start-phase intent` までは `phase: null` の active run になって `stop-guard` が停止を阻むため、ユーザー確認を挟まず一気に進める(それ以降のフェーズ途中での確認は `mark-ask <phase> --slug <slug>` と `resume` を使う)。

(1) 開始時のブランチの作業ツリーに intent 文書を書く。
- `../../references/intent-format.md` の書式(`## 実装方針` を含む全セクションと命名規則)で、`docs/intents/` の確定先に直接書く。既にある intent と再開する run の intent は、同じパスに書く。v3 に直さない前の書式の intent は、元の書式のままにする。
- frontmatter の `status` は `approved`、`run` は slug にする。既にある intent でも、この2つを書き換える。
- 新しく作る intent の frontmatter の `language` には、出力の言語を書く。
- 文書だけ残して終えるときは、規模・領域名・軽量で決めた未確定事項のように人に聞かずに決めたことを、`../../references/intent-format.md` の「人に聞かず決定」の形で `## 合意済み事項` に書く。
- 書き込みに失敗したときは、出力とパスを示して保存先を確認する。

(2) Issue を扱うとき(Issue 番号の入口、または手順4で起票すると決めたとき)は `codiel` ラベルを確認・付与し、必要なら起票する。
- 「ラベルを確かめる」で `codiel` が無いとき、起票する run では、聞かずに「ラベルを作る」で作る。作成に失敗したときと、Issue 番号の入口では、ラベルを付けずに進む。
- Issue 番号の入口でラベルがあれば、「課題にラベルを付ける」で `codiel` を付与する(失敗時はエラーを伝えて続行する)。
- 手順4で起票すると決めたときだけ起票する。「課題を起票する」が gh-utility `issue-craft` に任せると書くときは、`../../references/handoff-contract.md` に従い固定開始句「持ち込みモード: 以下の完成済み本文で起票」で gh-utility `issue-craft` を起動し、`<!-- codiel:generated -->` を含む `body` と `title`・`labels`(ラベルがあれば `codiel` を含める)を渡して起票番号を frontmatter `issue` に書く(再開では (1) で書く。任せると書いていないときと、`issue-craft` が使えないときは、`../../references/intent-common.md` の「自前起票」に従う)。
  - 持ち込みモードで承認が得られなかったら AskUserQuestion で「起票せず続行(`issue` は空のまま)」「本文を直して再提示」「中止」を聞く。「中止」なら `init`(再開では `reopen`)を呼ばず、再実行のコマンドを `intent-common.md` の「失敗時」の形で伝えて終える。再開でないときは、intent が作業ツリーに残っていることも伝える。起票コマンド失敗時は `intent-common.md` の「失敗時」に従う(再試行前に重複起票を確かめる)。

(3) intent 以外の未コミット変更があれば、`references/uncommitted-changes.md` を読んで従う。

(4) 次を実行する(`--intent` は repoRoot 相対パス)。止まった run を再開するときは、`init` の代わりに `resume.md` の手順7の `reopen` を、`--to intent --scale <手順4で決めた規模>` を付けて実行し、続けて同じファイルの「再開手順」の手順4の `ticket`・`vcs` の比較を行う。
```
codiel-run codiel-state.mjs init --slug <slug> --intent <パス> --ticket <github|gitlab|backlog|none> --vcs <github|gitlab|backlog|artifacts|none> --scale <standard|light> --image-upload <gh-attach|browser|gh-attach,browser|none> [--issue <番号か課題キー>] [--intent-only] [--base-branch <ベースブランチ>] [--domain-mode <mapped|unscoped>]
```
引数誤りは標準エラー出力に従って1回だけ直し、それ以外の失敗は `../../references/intent-common.md` の「失敗時」に従う。

続行するときは、`init` か `reopen` の直後に、人に聞かずに決めたことを、`orchestrating-runs` の本文 §2.5 の形で `reports/decisions.md` に書く。

(5) `git add -- <intent パス>` で intent 文書だけを stage する。

(6) 手順4の決定で分岐する(ユーザー確認を挟まない)。
- 終える(intent-only): `references/intent-only.md` を読んで従う。
- 続行する:
  1. コミット先ブランチ(`state.branch` = `codiel/<slug>`)へ合わせる。開始時のブランチが既に `state.branch` ならそのまま、ブランチが未作成なら `git switch -c <state.branch>` する。開始時のブランチが別で `state.branch` が既存なら、(a) `.codiel/runs/<slug>/intent-backup.md` へ退避 → (b) `git restore --source=HEAD --staged --worktree <intent パス>` → (c) `git switch <state.branch>`(`git stash` 不使用) → (d) intent パスへ書き戻し → (e) `git add -- <intent パス>` 後に退避ファイル削除(失敗時は残す)、の順で切り替える。
  2. `git commit -m "codiel(intent): <要約> (<slug>)" -- <intent パス>` を実行する(1の切り替えかこのコミットが失敗したら `references/commit-failure.md` を読んで従う)。
  3. `codiel-state start-phase intent --slug <slug>` → `codiel-state pass-gate intent --slug <slug>` の順に進め、「会話に示すもの」を示してから後続フェーズへ移る。

## 会話に示すもの

`pass-gate intent` の直後に、次を会話に示す。文書だけ残して終えるときは、`close` の後に示す。続行するときは、返答を待たずに同じターンで次のフェーズへ進む。

- 成果物の振る舞いの一覧(`## TOBE` の `###` の見出しと、`### 変えない振る舞い` の項目)
- 規模と、そう決めた理由
- `## 未確定事項` の項目。軽量では、手順4で自分が決めた項目と、その決定
- intent 文書のパス
- 依頼の指定のうち従わなかったものと、その理由
- 続行するときは、違う点があれば run の途中の発言で直せること
- Workflow モードでは、サブごとの slug・受け持つ振る舞い・規模・依存先と、取り込まなかったサブ Issue かサブ intent とその理由。`status` を `withdrawn` にしたサブ intent は、次からも取り込まれないことと、戻すには `status` を `approved` に直すことも示す
- 畳んだ経路があれば、`../../references/intent-common.md` の「畳んだことの報告」の1行
