---
name: capturing-intent
description: Codiel の intent フェーズで、オーケストレーター本体が Issue 番号・Issue の URL・intent 文書のパス・自由記述・省略のいずれかを起点に ASIS と TOBE を聞き取り、承認後に intent 文書を確定して run を作成するときに使う。orchestrating-runs が名指しで起動する。
---

# intent フェーズの聞き取りと確定

TOBE を聞き取り、関係範囲の現状と突き合わせて分岐を合意した上で intent 文書に確定し、承認後に run の作成と intent フェーズの完了までを進める。環境検出と `codiel-state` は対象プロジェクトのルートで実行する(`<plugin-root>` は `orchestrating-runs` で解決した絶対パスを使う)。

- 課題の操作は `../../references/services/ticket-<ticket>.md` の見出しの名前で呼ぶ。経路の選択と承認・畳む経路は `../../references/intent-common.md`、書式は `../../references/intent-format.md`、intent の執筆は `../../references/intent-writing.md`、GitHub 投稿本文は `../../references/github-writing.md`(画像は `../../references/github-writing-images.md`)、gh-utility `issue-craft` への委譲は `../../references/handoff-contract.md` に従う。
- 対話はユーザーの使用言語で行う。intent 文書(派生文)の言語は手順4のドラフト作成前に1回、Issue 本文の言語は Issue 起票が決まったときに1回、それぞれ別に確認する。

## 手順

- [ ] 0. active run の確認
- [ ] 1. 前提確認とベースブランチの最新化
- [ ] 2. 入口の分岐
- [ ] 3. 聞き取りと現状調査
- [ ] 4. ドラフトの提示と承認ゲート
- [ ] 5. run の作成と保存

## 0. active run の確認

聞き取り・書き込み・起票より前に `codiel-run codiel-state.mjs get --active` を実行する。返った run のうち、入口の intent の run が `awaiting_outcome` のときは、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」に従い、以降の手順は行わない。引数に `--workflow` があるとき、入口の intent の frontmatter に `parent` があるとき、入口の intent の run の `mode` が `workflow` のときは、このコマンドより先に `references/workflow-intents.md` を読み、「入口の判定」に従う。run の `mode` は、入口が intent パスのときに、ファイル名の slug で `codiel-run codiel-state.mjs get --slug <slug>` を実行して確かめる。run が無くて失敗したときは、`workflow` でないものとして扱う。`active` または `awaiting_human` の run があれば `references/active-run-check.md` を読んで従い、今回再開する run が決まったら `orchestrating-runs` の `references/resume.md` へ移って以降の手順は行わない。

## 1. 前提確認とベースブランチの最新化

1. `orchestrating-runs` §0 を経て起動されたときは、そこで得た `check-intent-env.mjs` の出力と判定結果(`ticket`・`vcs`・`imageUpload`・`knowledgeTarget`・実行モード)をそのまま使う(経ていなければ `orchestrating-runs` §0 をここで行う)。`configWarnings` が空でなければ、警告の全文をユーザーに示し、読めた文書だけで進める。
2. ベースブランチ名を (a) 同じ intent の run の `state.baseBranch` → (b) `git symbolic-ref --short refs/remotes/origin/HEAD` から `origin/` を除いた名前 → (c) ローカルに `main` と `master` の片方だけがあるときのその名前、の順で解決し、決まらなければ AskUserQuestion で聞く(`init --base-branch` に渡す)。
3. intent を書く「開始時のブランチ」を上から順に当てはめて決める(intent パスの入口では `codiel-state get --slug <slug>` と `git rev-parse --verify --quiet refs/heads/codiel/<slug>` を先に確かめる)。
   - run が無いのに `codiel/<slug>` ブランチがあるとき: 切り替えずに止まり、ブランチ削除か別 slug かを人に確認する。
   - run の `branch` が `null`(intent-only)のとき: `codiel/<slug>` があっても切り替えず、下のベースブランチを使う。
   - `codiel/<slug>` ブランチがあるとき: `git switch codiel/<slug>` で切り替える(`git pull` はしない)。
   - それ以外(または slug 未定): `git switch <ベースブランチ> && git pull --ff-only` で最新化する(`pull --ff-only` が失敗したら人に確認してから続ける)。
   - 作業ツリーが dirty で `git switch` が失敗したときは、`-f` や自動 stash を使わず出力を示し、コミットか退避の後に `/codiel:run` をやり直すよう案内して終了する。
4. 入口が intent パスのときは、手順2の前に `references/carry-over-intent.md` を読んで従う。`references/workflow-intents.md` の「入口の判定」がセクションを指したときは、読まない。

## 2. 入口の分岐

- `references/workflow-intents.md` の「入口の判定」がセクションを指したときは、次の項目の代わりに、そのセクションに従う。その次の、既存 intent との重なりの確認は、「聞き取りから始める」の項目1の後にだけ行い、ほかのセクションでは行わない。
- 引数が Issue 番号または intent パス(`intent: v1` を含む)のときは `references/entry-branches.md` を読んで従い、省略時は「何を達成したいか」から聞く。自由記述のときは、その文(出所は「`/codiel:run` の引数」)を原文の最初の記録として、不足観点だけを聞く。URL は、`orchestrating-runs` §1 で Issue 番号に直っている。
- §0 の `check-intent-env` 出力の `existingIntents` のタイトル一覧と今回の TOBE を照らし、意味が重なる既存 intent があれば既存更新か新規作成かをユーザーに確認する。重なる intent が承認されずに残ったドラフトなら、`<plugin-root>/references/intent-common.md` の「承認前のドラフト」の最後の項目に従う。既存更新が選ばれ、その intent が frontmatter に `parent` を持つか、その intent の run の `mode` が `workflow` か、引数に `--workflow` があるときは、聞き取りを進めず、聞き取った原文を応答の本文に示して、その intent の文書を直してから `/codiel:run <その intent のパス>` で始めるよう案内して終える。Workflow モードで進めるときは `--workflow` を付けるよう添える。

## 3. 聞き取りと現状調査

### 3-1. TOBE のヒアリングと原文の記録

次の4観点のうち、引数や会話にまだ出ていない不足観点だけを1問ずつ聞く(選択式にできる問いは AskUserQuestion を使い、自由記述が必要な問いだけ文章で聞く。聞いても埋まらない観点は推測せず `## 未確定事項` に残す)。引数の Issue の本文が `../../references/intent-format.md` の「intent-issue の本文」の表で聞き取りを絞る行に当たるときは、4観点の代わりにその行に従う。

| 観点 | 記録先 |
| --- | --- |
| 今それができない理由・困っている具体的な場面 | `## ASIS` |
| 何を達成したいか | `## TOBE` |
| どうなったら「できた」と言えるか | `## TOBE` |
| 今回やらないこと | `## TOBE` |

原文の記録規則(要約・翻訳をせず日付・話者・出所の行を置くこと、現状が語られていないときの1問を含む)は `../../references/intent-format.md` の「本文のセクション」に従う。run の途中でユーザーが言葉を足したときは、`orchestrating-runs` の本文 §2.4 に従う。

### 3-2. 現状調査・領域名・持続層

- `## 現状調査` はユーザーに聞かず、コードと文書を読んで確かめられた事実だけを書く(対象が見つからなければ「該当する既存実装は見つからなかった(新規追加とみなす)」と明記する)。
  - 文書は §0 の `contextDocs` にある `CLAUDE.md` → `README.md` の順で読む(探索を委譲するときは解決済みの絶対パスを渡す)。
  - 探索範囲は TOBE の語から辿れる範囲(`projectDocs.domainsReadable` が `true` で特定ドメインに閉じるならその glob)に絞り、受け入れ基準が書けて実装方針の選択肢を挙げられた時点で止める。
- `references/domain-names.md` を読んでこの intent の領域名(`domains`)を決め、`domains` が空でなければ既存の `docs/intents/domains/<領域>.md` を読む。読めた `## 意図的な制約` をユーザーに示し、intent の `## 意図的な制約`(`| 制約 | 理由 |` の表)の初稿にする。

### 3-3. 分岐の合意と受け入れ基準

- 実装方針が割れる論点は2つ以上の選択肢と帰結を示して合意を取る(保留時は1回尋ね直し、決まらなければ `## 未確定事項` に残す)。合意した論点は `## 合意済み事項` に `| 論点 | 決定 | 理由 |` の表の1行として記録する。
- `## 受け入れ基準` は `## 要求` から派生させ、機械的に YES / NO を判定できる文で書く。

## 4. ドラフトの提示と承認ゲート

- ドラフト作成前に派生文の言語を1回確認する(既存文書からの推定言語、無ければユーザーの使用言語を推奨にする。原文は原語のまま保つ)。
- `../../references/intent-format.md` の書式(`## 実装方針` を含む全セクションと命名規則)でドラフトを作り、`../../references/intent-common.md` の「承認前のドラフト」に従ってファイルに書く。メッセージ本文には、目的・要求・受け入れ基準の要点を1行ずつと、ドラフトのパスを出す。
- 明示的な承認と同時に下表の3項目を決める(Issue から取り込んだ記録のうち原文から除くものがあればこのゲートで選んでもらう)。差し戻されたら手順3に戻って聞き直し、ドラフトのファイルを直して要点とパスを示し直す(slug が変わったら、新しいパスへ書き、旧パスのドラフトを消す)。AskUserQuestion の「その他」などで中止が選ばれたら、このセッションが新規に作ったドラフトのファイルを消し、起票・`init`(再開では `reopen`)を行わずに、何も残していないことと再実行できることを伝えて終了する。

| 項目 | 選択肢 | 決めた後の動き |
| --- | --- | --- |
| 規模 | 標準 / 軽量 | `codiel-state init --scale`(再開では `reopen --scale`)に渡す |
| 文書だけ残して終えるか | 続行 / 終える | 終えるときは `--intent-only` で `init` し、intent の `pass-gate` 後に `close` で `completed` にする(run ブランチは作らない)。止まった run の再開では、この問いを出さず、続行として扱う |
| Issue 起票 | する / しない | 「課題を起票する」が課題を起票するサービスで入力に Issue が無いときだけ選択肢に出し、「する」が選ばれたら Issue 本文の言語を1回確認する |

規模が軽量に決まり、ドラフトの `## 実装方針` に失敗したときの振る舞い(書式の定めるもの)が欠けているときは、自分で決めて書き足し、書き足した内容を応答の本文に示して手順5へ進む。

課題を起票するサービスで入力に Issue があるときと、課題を起票しないサービスでは、Issue 起票の問いを作らない。起票しない理由を、質問とは別に応答の本文に1行書く。

## 5. run の作成と保存

`references/workflow-intents.md` を読んでいないときは、(1) の前に `codiel-run codiel-state.mjs get --slug <slug>` を実行する。run があるとき、新しく作る intent では slug を付け直し(ドラフトのファイルは `intent-common.md` の「承認前のドラフト」のとおり新しい slug のパスへ書き直して古いパスを消す)、手順4の承認からやり直し、この確認も付け直した slug で繰り返す。既にある intent では、ドラフトのファイルを消して元のファイルを書き換えず、`/codiel:run <その intent のパス>` でやり直すよう案内して終える。run が無くて失敗したときは、そのまま進む。止まった run を再開するときは、この確認を行わない。

`orchestrating-runs` の `references/resume.md` の「止まった run の再開」で戻り先が `intent` になった run は、`init` を呼ばず、次の順で進める。`reopen` は作業ツリーのコミットしていない変更で失敗し、呼んだ後は active run になるので、人への確認・中止・起票の失敗の分岐は `reopen` の前に済ませる。戻り先が `intent` 以外の run は、`resume.md` が再開するので、この手順に入らない。

1. (2) を行う。起票した番号は、まだ書かずに控える。
2. (3) を行う。
3. (4) の `reopen` を1回だけ呼ぶ。
4. (1) を行う。控えた起票番号を frontmatter `issue` に入れる。
5. (5) と (6) の「続行する」を行う。

`orchestrating-runs` の `references/adjust.md` の「終え方」で戻り先が `intent` になった標準の run は、手順3〜4を `adjust-end` の前に済ませる。`adjust-end` はコミットしていない変更で失敗するので、ドラフトは `.codiel/runs/<slug>/intent-drafts/` に置く。規模・文書だけ残して終えるか・Issue 起票の問いは出さない。承認の後に、`adjust.md` の「終え方」の手順5が `adjust-end --to intent` を呼ぶ。呼んだ後は、`init` も `reopen` も呼ばずに、(1) の Write、(5)、(6) の「続行する」の2と3を行う。ブランチの切り替えは要らない。

`reopen` か `adjust-end` の後に (1) の Write が失敗したときは、人に聞かず、`references/commit-failure.md` の手順1と同じに `codiel-state stop --slug <slug> --reason commit-failed` で止める。失敗の出力と、同じ intent のパスで `/codiel:run` を再実行できることを伝えて終える。

承認後、(1)〜(6) を順に行う。ユーザー確認は run 作成前の (1)〜(3) までに済ませ(`mark-ask` 不要。止まった run の再開では、上の順の (2)〜(3) まで)、(4) の `init` から (6) の `start-phase intent` までは `phase: null` の active run になって `stop-guard` が停止を阻むため、ユーザー確認を挟まず一気に進める(それ以降のフェーズ途中での確認は `mark-ask <phase> --slug <slug>` と `resume` を使う)。

(1) 開始時のブランチの作業ツリーに intent 文書を確定する(確定先のドラフトは `status` を `approved` に、frontmatter `run` を slug に Edit で書き換える。`.codiel/runs/` のドラフトは確定先へ Write してから消す。再開する run の intent は同じパスに書く。失敗時はドラフトのパスを示して保存先を確認する)。

(2) Issue を扱うとき(Issue 番号の入口、または Issue 起票「する」)は `codiel` ラベルを確認・付与し、必要なら起票する。
- 「ラベルを確かめる」で `codiel` が無ければ、AskUserQuestion で「作る(推奨)」「作らない」を聞く。「作る」なら「ラベルを作る」で `codiel` を作り、失敗時や「作らない」のときはラベル付与を飛ばす。pr フェーズが `vcs` の PR のラベルを確かめるときは、無ければ確認せずに作る旨を伝える。
- Issue 番号の入口でラベルがあれば、「課題にラベルを付ける」で `codiel` を付与する(失敗時はエラーを伝えて続行する)。
- Issue 起票「する」のときだけ起票する。「課題を起票する」が gh-utility `issue-craft` に任せると書くときは、`../../references/handoff-contract.md` に従い固定開始句「持ち込みモード: 以下の完成済み本文で起票」で gh-utility `issue-craft` を起動し、`<!-- codiel:generated -->` を含む `body` と `title`・`labels`(ラベルがあれば `codiel` を含める)を渡して起票番号を frontmatter `issue` に書く(再開では (1) で書く。任せると書いていないときと、`issue-craft` が使えないときは、`../../references/intent-common.md` の「自前起票」に従う)。
  - 持ち込みモードで承認が得られなかったら AskUserQuestion で「起票せず続行(`issue` は空のまま)」「本文を直して再提示」「中止」を聞く。「中止」なら `init`(再開では `reopen`)を呼ばず、再実行できることを伝えて終える。再開でないときは、intent が作業ツリーに残っていることも伝える。起票コマンド失敗時は `intent-common.md` の「失敗時」に従う(再試行前に重複起票を確かめる)。

(3) intent 以外の未コミット変更があれば、`references/uncommitted-changes.md` を読んで従う。

(4) 次を実行する(`--intent` は repoRoot 相対パス)。止まった run を再開するときは、`init` の代わりに `resume.md` の手順7の `reopen` を、`--to intent --scale <承認ゲートで選んだ規模>` を付けて実行し、続けて同じファイルの「再開手順」の手順4の `ticket`・`vcs` の比較を行う。
```
codiel-run codiel-state.mjs init --slug <slug> --intent <パス> --ticket <github|gitlab|backlog|none> --vcs <github|gitlab|backlog|artifacts|none> --scale <standard|light> --knowledge-target <metatron|intents> --image-upload <gh-attach|browser|gh-attach,browser|none> [--issue <番号か課題キー>] [--intent-only] [--base-branch <ベースブランチ>] [--domain-mode <mapped|unscoped>]
```
引数誤りは標準エラー出力に従って1回だけ直し、それ以外の失敗は `../../references/intent-common.md` の「失敗時」に従う。

(5) `git add -- <intent パス>` で intent 文書だけを stage する。

(6) 手順4の選択で分岐する(ユーザー確認を挟まない)。
- 終える(intent-only): `references/intent-only.md` を読んで従う。
- 続行する:
  1. コミット先ブランチ(`state.branch` = `codiel/<slug>`)へ合わせる。開始時のブランチが既に `state.branch` ならそのまま、ブランチが未作成なら `git switch -c <state.branch>` する。開始時のブランチが別で `state.branch` が既存なら、(a) `.codiel/runs/<slug>/intent-backup.md` へ退避 → (b) `git restore --source=HEAD --staged --worktree <intent パス>` → (c) `git switch <state.branch>`(`git stash` 不使用) → (d) intent パスへ書き戻し → (e) `git add -- <intent パス>` 後に退避ファイル削除(失敗時は残す)、の順で切り替える。
  2. `git commit -m "codiel(intent): <要約> (<slug>)" -- <intent パス>` を実行する(1の切り替えかこのコミットが失敗したら `references/commit-failure.md` を読んで従う)。
  3. `codiel-state start-phase intent --slug <slug>` → `codiel-state pass-gate intent --slug <slug>` の順に進め、後続フェーズへ移る。

畳んだ経路があれば `../../references/intent-common.md` の「畳んだことの報告」に従い1行で添える。
