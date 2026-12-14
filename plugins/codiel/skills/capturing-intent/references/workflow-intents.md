# Workflow モードの入口と、親 intent・サブ intent の確定

`SKILL.md` の手順0の始めに、次のどれかに当たるときに読む。当たらないときは読まない。この文書の `references/` で始まるパスは、`SKILL.md` のあるディレクトリから数える。

- 引数に `--workflow` がある。
- 入口の intent の frontmatter に `parent` がある。
- 入口の intent の run の `mode` が `workflow` である。

Workflow モードでは、親 intent を複数のサブ intent に分け、親 run が `mode: workflow` で進める。親 intent の slug を `<親>` と書く。この文書の「`SKILL.md` の手順N」は `capturing-intent` の本文の手順を、「項目N」は同じセクションの番号の項目を指す。

## 入口の判定

`SKILL.md` の手順0の再開の判定と手順1より先に、上から順に当てはめ、最初に当たった行に従う。run の state は `node <plugin-root>/scripts/codiel-state.mjs get --slug <親>` で読む。run が無くて失敗したときは、run が無いものとして扱う。未終端は `status` が `active` か `awaiting_human` の run を、止まった run は `stopped` の run を、終端はそのほかの run を指す。どの行にも当たらないときは、`SKILL.md` の手順0から、この文書を使わずに進める。進みの表のサブは、`subs --slug <親>` に挙がるサブである。

| 場面 | 動き |
| --- | --- |
| 入口の intent が frontmatter に `parent` を持つ | サブ intent を単独の run として始めない。`docs/intents/` で slug が `parent` と一致する intent を親とする。見つからなければ、そのことを伝えて終える。`orchestrating-runs` の本文の §1 に従って Workflow ツールを確かめ、使えなければ終える。AskUserQuestion で「親 intent `<親>` の run として進める」「やめる」を聞く。進めるなら、入口を親 intent のパスに替え、引数に `--workflow` があるものとして、次の行から読み直す。「やめる」なら、何もせずに終える |
| run が未終端で、`mode` が `workflow` | `--workflow` が無くても、Workflow モードのまま再開する。`orchestrating-runs` の本文の §1 に従って Workflow ツールを確かめる。`SKILL.md` の手順0の `get --active` と `references/active-run-check.md` を、今回再開する run を `<親>` として行ってから、`orchestrating-runs` の `references/resume.md` へ移る |
| run が未終端で、`mode` が `workflow` でなく、引数に `--workflow` がある | 先に、`orchestrating-runs` の本文の §1 に従って Workflow ツールを確かめる。使えなければ、run を止めずに、そのことを伝えて終える。AskUserQuestion で「この run を標準の run のまま再開する」「この run を止めて、Workflow モードで始め直す」を聞く。再開するなら、`SKILL.md` の手順0の `get --active` と `references/active-run-check.md` を、今回再開する run を `<親>` として行ってから、`resume.md` へ移る。止めるなら、`orchestrating-runs` の `references/stop-cleanup.md` を経て `stop --slug <親> --reason restart-workflow` で止め、次の行から読み直す |
| run の `status` が `awaiting_outcome` | `mode` によらず、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」に従う。PR が決まっていて再開しないときは、結末の同期が済んでいないことと、同期の報告に挙がった理由も伝える |
| run が `stopped` で、`mode` が `workflow` で、進みの表にサブが1件以上ある | `--workflow` が無くても、「再開」に従う |
| run が `stopped` で、`mode` が `workflow` で、進みの表にサブが1件も無い | `--workflow` があるものとして、最後の3行を当てる |
| run が `completed` で、`mode` が `workflow` で、`branch` が `null` でない | この run が終わっていることと、続きは新しい slug の intent で始めることを伝えて終える |
| `--workflow` があり、引数が無いか自由記述 | 「聞き取りから始める」に従う。自由記述のときは、その文を原文の最初の記録にする(出所は「`/codiel:run` の引数」) |
| `--workflow` があり、引数が intent パス | 「親 intent のパスから始める」に従う |
| `--workflow` があり、引数が Issue 番号 | 「親 Issue の番号から始める」に従う |

「再開」の行と、`--workflow` がある3行(サブが1件も無い止まった run の行を含む)に当たったときは、`SKILL.md` の手順0の残りと手順1を行ってから、その行のセクションに従う。手順1の4の `references/carry-over-intent.md` は読まない。止まった run の再開は、「再開」と「続行の後」の項目4が `resume.md` に従って行う。入口を途中で親 intent のパスに替えたときは、手順1をそのパスで行い直す。`SKILL.md` の手順2の `references/entry-branches.md` には、各セクションが指すときだけ従う。

## 共通の決まり

- 「聞き取りから始める」「親 intent のパスから始める」「再開」「親 Issue の番号から始める」のどれに従うときも、聞き取り・ドラフトの作成・承認ゲートより前に、`orchestrating-runs` の本文の §1 に従って Workflow ツールを確かめる。使えなければ、何も書かずに終える。
- `<親>` が決まっているセクションの始めと、決まっていないセクションでは slug が決まった時点で、`.codiel/runs/<親>/intent-backup/` にファイルが残っているかを確かめる。残っていれば、その一覧を示し、AskUserQuestion で「退避した本文を使う」「捨てる」を聞く。使うなら、その場で、今のブランチの同じパスへ Write で書き戻す。どちらでも、退避したファイルを、1つずつパスを指定して消す。
- 新しく付けた親の slug は、ドラフトを示す前に `get --slug <親>` で確かめる。run があれば、slug を付け直す。
- 親の `init` には、`--scale standard` を渡す。`SKILL.md` の手順4の規模の問いは、親については出さない。`--mode workflow` は、「続行の後」の `init` に付ける。
- `SKILL.md` の手順4の承認ゲートの代わりに、下の「承認ゲート」を使う。Issue の起票の問いは出さない。github モードでは、`issue` を持たない親とサブを必ず起票する。local モードでは起票しない。
- サブ intent の書式は `../../../references/intent-format.md` に従う。frontmatter の `parent` に `<親>`、`run` に `<親>`、`scale` にサブの規模、`depends` に依存先のサブの slug を書く。親 intent の `run` にも `<親>` を書く。既にある intent 文書の `run` が空のときも書く。
- サブの登録(`sub-add`)は行わない。`workflow` フェーズの始め方が行う。
- ドラフトを作る前に、`SKILL.md` の手順4と同じに、派生文の言語を1回確かめる。

## 聞き取りから始める

1. `SKILL.md` の手順3を、親 intent について行う。
2. 親 intent のドラフトを作り、分解の案を示す。案には、サブごとに、slug、タイトル、スコープの1行、受け持つ親の受け入れ基準、規模(標準か軽量)、依存先を書く。軽量にするのは、設計の文書を書かずに実装方針だけで進められるサブである。
3. 分解の案が次の基準をすべて満たすまで、ユーザーと練る。サブが変更するファイルと箇所は、`## 現状調査` を起点にコードを読んで確かめる。
   - 各サブが、依存先の完了後に、そのサブだけで閉じられる。
   - 各サブが、1つのタスクとしてまとまっている。まとまっているとは、1つの関心事を扱い、それ以上分けると、同じ箇所を複数のサブが変更するか、サブだけでは受け入れ基準を確かめられなくなる状態である。
   - サブどうしで、同じファイルの同じ箇所を変更しない。
   - サブどうしの依存に、先にインターフェースを決めるサブを切り出すことで消せるものが残っていない。切り出したサブが1つのタスクとしてまとまらないときは、切り出さずに依存として残す。
   - 依存が循環していない。
   - サブの受け入れ基準の合計が、親の受け入れ基準を覆う。
   - 親のスコープの外のタスクが混ざっていない。
   - サブの作業時間は、人間の開発者が AI を使わずに1人で作業したときの時間で見積もる。調査・実装・テスト・レビューの指摘への修正を含める。8時間を超えそうなサブは、分けた後の各サブが1つのタスクとしてまとまり、作業の内容が重ならないときだけ分ける。分けられないサブは、8時間を超えても残す。8時間を下回るサブを、時間を理由にまとめない。
4. 分解の案が1件に収まったときは、AskUserQuestion で「Workflow モードをやめる」「親の受け入れ基準を見直す」を聞く。やめるなら、run の `mode` が `workflow` でなければ `/codiel:run` を `--workflow` なしで呼ぶよう、`workflow` なら別の slug の新しい intent で始めるよう、案内して終える。見直すなら、`SKILL.md` の手順3に戻る。
5. AskUserQuestion で「この分解で進める」「分解を直す」を聞く。直すときは、直す点を聞いて項目2に戻る。
6. 全サブ intent のドラフトを作る。分解で作ったサブ intent の `## ASIS` と `## TOBE` には、`<!-- codiel:see-parent -->` の1行だけを置く。サブ intent の派生文は、`SKILL.md` の手順3-2と手順3-3の決まりで書く。`domains` は、`references/domain-names.md` に従い、そのサブが変更する領域にする。
7. 「承認ゲート」へ進む。

## 承認ゲート

既にある intent 文書だけで進め、このセッションで作ったドラフトが無く、親と全サブの intent の `status` がすべて `approved` で、起票する intent が無いときは、このゲートを省き、「続行」として扱う。省いたときも、「続行の後」の項目1のつなぎの確認は行う。起票する intent は、github モードで `issue` を持たない intent である。

1. github モードでは、ゲートの前に次を済ませる。Issue の本文の言語の確認と本文の組み立ては、起票する intent があるときだけ行う。
   - Issue の本文の言語を1回確かめる。
   - 起票する親とサブの Issue の本文を、`../../../references/intent-format.md` の「intent-issue の本文」の形で組み立て、`<!-- codiel:generated -->` を含める。サブの原文のセクションは、サブ intent のとおりに写す。サブの本文の末尾の依存の行は、依存先の slug で書いておく。
   - `gh label list --search <名前> --json name` の出力に、名前が一致するラベルがあるかを、`codiel`・`story`・`subtask` のそれぞれについて確かめる。
2. `../../../references/intent-common.md` の「承認前のドラフト」に従い、親 intent と全サブ intent のドラフトと、起票する Issue の本文をファイルに書く。メッセージの本文には、intent ごとの要点とパス、Issue ごとの要点とパスを示す。既にある intent 文書は、書き換えず、パスと `status` の一覧で示す。
3. AskUserQuestion で、次を1回の呼び出しで聞く。

   | 問い | 選択肢 | 出す条件 |
   | --- | --- | --- |
   | 進め方 | 「続行」「終える」 | 止まった run を再開するときと、adjust で `intent` に戻すときは出さず、続行として扱う。それ以外は常に出す |
   | 無いラベルを作るか | 「作る(推奨)」「作らない」 | github モードで、起票する intent かラベルを付ける Issue があり、`codiel`・`story`・`subtask` のどれかが無いとき。無いラベルの名前を質問文に書く |

4. 「その他」などで差し戻されたら、入口に応じて動く。伝えて終えるときは、このセッションが新規に作ったドラフトと Issue の本文のファイルだけを消し、「入口の判定」で run を止めていれば、そのことも伝える。
   - 聞き取りから始めたときは、差し戻しの内容に応じて、`SKILL.md` の手順3か分解の案に戻り、ファイルを直して要点とパスを示し直す。親 intent のパスから分解へ進んだときは、分解の案に戻る。
   - 親 Issue の番号から始めたときは、親の聞き取り、サブの規模、依存、取り込むサブ Issue を直して示し直す。サブ Issue の分け方を直したいと言われたら、Issue を直してからやり直すよう伝えて終える。
   - 既にある intent 文書を直したいと言われたら、文書を直してからやり直すよう伝えて終える。
5. 「その他」などで中止が選ばれたら、このセッションが新規に作ったドラフトと Issue の本文のファイルだけを消し、起票・`init` を行わずに、何も残していないことと、再実行できることを伝えて終える。「入口の判定」で run を止めていたときは、そのことも伝える。

## 続行の後

項目4の `init` から項目7の `start-phase intent` までは、ユーザーへの確認を挟まない。

1. github モードでは、`../../../references/intent-common.md` の「親 Issue とサブ Issue の起票とつなぎ」に従う。起票する intent が無いときは、下のつなぎの確認だけを行う。`<owner/repo>` は、`orchestrating-runs` の本文の §0 で得た `repoSlug` である。
   - 「作る」と答えたラベルのうち、まだ無いものを先に作る。「作らない」と答えたラベルと、作成に失敗したラベルは、付けずに起票する。
   - 親が `issue` を持たないときは、親から起票する。サブは、依存先から順に起票し、本文の依存の行の slug を、起票済みの番号に置き換える。
   - 起票した番号は、その intent の frontmatter の `issue` に入れる。
   - サブは、起票のたびに親へつなぐ。
   - つなぎの確認として、親が `issue` を持つときは、`gh api --paginate repos/<owner/repo>/issues/<親の番号>/sub_issues` を読み、`issue` を持つサブのうち一覧に無いものを、`link-sub-issue.mjs` でつなぐ。
   - 起票かつなぎが途中で失敗したときは、項目2で intent 文書を書いてから、作成済みの Issue とつなぎ済みの組を報告して止まる。`init`(止まった run の再開では `reopen`)は呼ばない。やり直すときは `/codiel:run --workflow <親 intent のパス>` を使うと伝える。
2. 開始時のブランチの作業ツリーに、親と全サブの intent 文書を確定する。確定先の `proposed` のドラフトは `status` を `approved` に書き換え、`.codiel/runs/` のドラフトは確定先へ Write してから消す。既にある intent 文書は、`status`・`issue`・`run` を変えるときだけ、その値だけを書き換える。起票済みの Issue の本文のファイルは消す。
3. intent のほかの未コミットの変更があれば、`references/uncommitted-changes.md` に従う。
4. `SKILL.md` の手順5の (4) の `init` を、親 intent について `--mode workflow --scale standard` を付けて呼ぶ。親が `issue` を持てば `--issue` に渡す。親の run が `stopped` か、`branch` が `null` の `completed` のときは、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」の手順3〜6を先に行い、`init` の代わりに、手順8の `reopen` を `--to intent --scale standard --mode workflow` を付けて1回だけ呼ぶ。`reopen` は作業ツリーのコミットしていない変更で失敗し、呼んだ後は active run になるので、項目1と項目3を先に行い、項目2の前に呼ぶ。項目4の後は、項目2、項目5〜7の順に進める。
5. 親ブランチ `codiel/<親>` へ移る。`init` の前には作らない。
   - 親ブランチが無いときは、`git switch -c codiel/<親>` で作る。
   - 開始時のブランチが親ブランチのときは、そのまま進む。
   - 開始時のブランチが別で、親ブランチが既にあるときは、下の「intent を持ってブランチを移る」で移る。
6. `git add -- <親と全サブの intent のパス>` の後、`git commit -m "codiel(intent): <要約> (<親>)" -- <親と全サブの intent のパス>` でコミットする。コミットする変更が無ければ、コミットを飛ばす。ほかの失敗は `references/commit-failure.md` に従う。
7. `SKILL.md` の手順5の (6) の「続行する」の3に従い、`start-phase intent --slug <親>` から intent のゲートまでを進める。`evaluate_decision` の判断文には、サブへの分解と依存を含める。

### intent を持ってブランチを移る

親と全サブの intent 文書を、変更の有無によらず、移る先のブランチへ持っていく。項目2か項目3で失敗したら、残りの intent にも項目2を行って作業ツリーを HEAD の状態にしてから、退避したファイルを残して `references/commit-failure.md` に従う。項目4か項目5で失敗したら、退避したファイルを残して `commit-failure.md` に従う。どちらでも、退避の置き場として `.codiel/runs/<親>/intent-backup/` を示す。

1. 親と全サブの intent 文書を読み、`.codiel/runs/<親>/intent-backup/<ファイル名>` に Write で退避する。
2. 追跡されていて変更のある intent は、`git restore --source=HEAD --staged --worktree -- <パス>` で戻す。追跡されていない intent は、index にあれば `git rm --cached -- <パス>` で外し、ファイルを消す。
3. 移る先のブランチへ `git switch` する。`git stash` は使わない。
4. 退避した本文を、同じパスへ Write で書き戻す。
5. `git add -- <親と全サブの intent のパス>` を実行してから、退避したファイルを、1つずつパスを指定して消す。消せなかったファイルは残して、先へ進む。

## 「終える」の後

1. 「続行の後」の項目1〜3を行う。
2. `SKILL.md` の手順5の (4) の `init` を、`--intent-only --scale standard --mode standard` を付けて呼ぶ。
3. 開始時のブランチが `codiel/<親>` のときは、「intent を持ってブランチを移る」でベースブランチへ移る。
4. `git add -- <親と全サブの intent のパス>` の後、`git commit -m "codiel(intent): <要約> (<親>)" -- <親と全サブの intent のパス>` でコミットする。失敗したら `references/commit-failure.md` に従う。
5. `references/intent-only.md` の項目3と項目4に従い、intent のゲートを通して `close` で終える。
6. 終えるときに、次の2つを伝える。
   - `/codiel:run --workflow <親 intent のパス>` で始めると、Workflow モードで進む。
   - `--workflow` を付けずに親 intent のパスで始めると、親 intent だけの標準の run になる。

## 親 intent のパスから始める

1. 親 intent の読み込みは、`references/entry-branches.md` の「intent パス」に従う。未終端の run の再開は、「入口の判定」が済ませている。親 intent の `status` が `done` か `abandoned` のときは、そのことを示し、AskUserQuestion で「この intent でもう一度進める」「やめる」を聞く。
2. `docs/intents/` から、frontmatter の `parent` が `<親>` の intent を集める。`status` が `done`・`abandoned`・`withdrawn` のどれかのものは除く。run が `stopped` で `mode` が `workflow` のときは、除いた `abandoned` のサブ intent の一覧を示し、AskUserQuestion で「これらも進める」「除いたまま進める」を聞く。進めるものは集め、「続行の後」の項目2で `status` を `approved` に書き換える。集めたサブの `depends` が、除いたサブを指すときは、その組を示し、`depends` か `status` を直してからやり直すよう伝えて終える。集めたサブの `depends` が循環するときと、集めたサブに無い slug を指すときも、同じに扱う。
3. サブ intent が1件も無ければ、親 intent に不足する観点があるときは「聞き取りから始める」の項目1から、無いときは項目2から進める。親 Issue の番号から来て、親 Issue にサブ Issue があるときは、「親 Issue の番号から始める」の項目3へ進む。
4. サブ intent があれば、「承認ゲート」へ進み、「続行の後」か「「終える」の後」に従う。
5. run が `stopped` か、文書だけ残して終えた `completed` で、`mode` が `workflow` でないときも、「続行の後」の `reopen` に `--mode workflow` を付ける。

## 再開

run が `stopped` で、`mode` が `workflow` で、進みの表にサブが1件以上あるときに従う。進みの表と同じサブで、続きを進める。承認ゲートと起票は行わない。

1. `SKILL.md` の手順1を、親 intent のパスを入口にして行っていなければ、ここで行う。
2. 次のどれかに当たるときは、当たった intent と直し方を示し、直してからやり直すよう伝えて終える。
   - 進みの表のサブの intent 文書が、進みの表の `intent` のパスに無い。直し方は、文書をそのパスに戻すことである。
   - 進みの表のサブの intent の `parent` が `<親>` でない。直し方は、`parent` を `<親>` に戻すことである。
   - frontmatter の `parent` が `<親>` で、`status` が `done`・`abandoned`・`withdrawn` のどれでもない intent に、進みの表に無いものがある。この入口はサブを足さない。直し方は、その intent の `parent` を外すか、`status` を `abandoned` にすることである。
   - 進みの表のサブの `depends` が、進みの表に無い slug を指すか、循環する。直し方は、`depends` を直すことである。
3. run の `status` と `stopReason`、進みの表のサブの一覧とマージ済みかどうかを示し、AskUserQuestion で「再開する」「やめる」を聞く。「やめる」なら、何もせずに終える。
4. `orchestrating-runs` の `references/resume.md` の「止まった run の再開」の手順1・3〜6に従って、戻り先を決めて片付ける。`mode` は `workflow` のままにする。サブの STOP を理由に承認を求められたときは、その STOP を示して再開してよいかを人に確かめる。承認されなければ、何も書き換えずに終える。
5. 戻り先が `intent` のときは、`resume.md` の手順8の `reopen` を `--to intent`(承認されたときだけ `--human-approved` を付ける)で1回だけ呼ぶ。続けて、「続行の後」の項目5と項目6に従い、親ブランチへ移って、親と進みの表のサブの intent をコミットし、項目7に従う。
6. 戻り先が `intent` でないときは、`resume.md` の手順8〜10に従う。

## adjust で intent に戻す

`orchestrating-runs` の `references/adjust.md` の「終え方」で、Workflow モードの run の戻り先が `intent` になったときに従う。足した要望を取り込み直すので、進みの表と同じサブを基にする。

1. 親 intent の原文に足した要望がコミット済みであることを確かめる。`adjust-end` は、コミットしていない変更で失敗する。
2. `SKILL.md` の手順3を、足した要望について行う。`## 要求`・`## 受け入れ基準` とサブへの分け方を、足した要望を含めて見直し、「聞き取りから始める」の項目2〜6で親 intent とサブ intent のドラフトを作り直す。ドラフトは `.codiel/runs/<親>/intent-drafts/` に書き、`adjust-end` が通るまで intent 文書へは書かない。
3. 「承認ゲート」へ進む。進め方の問いは出さない。
4. 承認の後は、「続行の後」の項目1を行う。項目1が途中で失敗したときは、報告して止まり、`adjust-end` は呼ばない。
5. `adjust.md` の「終え方」の手順5が、`adjust-end --to intent` を呼ぶ。
6. 呼んだ後は、「続行の後」の項目2と項目5〜7を行う。項目4の `init` と `reopen` は呼ばない。

## 親 Issue の番号から始める

1. local モードでは、github モードでだけ受けることを伝えて終える。
2. `gh issue view <親の番号>` で親 Issue を、`gh api --paginate repos/<owner/repo>/issues/<親の番号>/sub_issues` でサブ Issue の一覧を読む。親の番号を `issue` に持つ親 intent が既にあるかを、`docs/intents/` の frontmatter と、`.codiel/runs/*/state.json`(古い置き場は `.codiel/runs/*/try-*/state.json`)の `issue` と `intent` から探す。複数あれば、一覧を示して選んでもらう。あれば、新しい親 intent を作らず、入口をその intent のパスに替えて「入口の判定」からやり直す。無ければ、サブ Issue が1件も無いときに、`/codiel:run <親の番号>` で標準の run を始めるよう案内して終える。
3. AskUserQuestion で「すべてのサブ Issue を取り込む」「外すものがある」を聞く。質問の前に、サブ Issue の番号とタイトルの一覧を本文で示す。外すときは、外す番号を答えてもらう。
4. 親 Issue から親 intent を、取り込む各サブ Issue からサブ intent を作る。分解の聞き取りは行わない。親 intent が既にあるときは、親 intent を作らず、下の2つ目の項目も行わない。
   - 本文とコメントの取り込みは、`references/entry-branches.md` の「Issue 番号」に従う。
   - 親 intent について、`SKILL.md` の手順3を行う。聞くのは、不足する観点だけである。
   - サブ intent の派生文は、サブ Issue の本文を材料に、`SKILL.md` の手順3-2と手順3-3の決まりで書く。slug は `../../../references/intent-format.md` の決まりで、サブ Issue のタイトルから付ける。
   - サブの規模は、サブ Issue の内容から案を作る。
5. サブどうしの依存は、取り込むサブ Issue ごとに `gh api --paginate repos/<owner/repo>/issues/<番号>/dependencies/blocked_by` で読む。外したサブ Issue への依存と、取り込むサブ Issue のほかへの依存は外す。依存が循環するときは、依存の案を作り直す。読めないときと、依存が1件も無いときは、依存の案を作る。依存を案から作ったときと、依存を外したときは、依存を本文で示し、AskUserQuestion で「この依存で進める」「依存を直す」を聞く。
6. 「承認ゲート」へ進む。メッセージの本文には、取り込むサブ Issue の一覧、サブの規模、依存も示す。原文から除く記録があれば、ゲートの問いに、`SKILL.md` の手順4と同じ選択を追加する。
7. 承認の後、「作る」と答えたラベルを作ってから、ラベルを付ける。親 Issue には `codiel` と `story` を、取り込むサブ Issue には `codiel` と `subtask` を、無いものだけ、ラベルごとに `gh issue edit <番号> --add-label <名前>` で付ける。外したサブ Issue には付けない。作らなかったラベルは付けない。付与に失敗したら、エラーを伝えて続ける。
8. 各 intent の frontmatter の `issue` に番号を入れ、「続行の後」か「「終える」の後」に従う。起票は行わない。
