# Workflow モードの入口と、親 intent・サブ intent の確定

`SKILL.md` の手順0の始めに、次のどれかに当たるときに読む。当たらないときは読まない。この文書の `references/` で始まるパスは、`SKILL.md` のあるディレクトリから数える。

- 引数に `--workflow` がある。
- 入口の intent の frontmatter に `parent` がある。
- 入口の intent の run の `mode` が `workflow` である。

Workflow モードでは、親 intent を複数のサブ intent に分け、親 run が `mode: workflow` で進める。親 intent の slug を `<親>` と書く。この文書の「`SKILL.md` の手順N」は `capturing-intent` の本文の手順を、「項目N」は同じセクションの番号の項目を指す。

## 入口の判定

`SKILL.md` の手順0の再開の判定と手順1より先に、上から順に当てはめ、最初に当たった行に従う。run の state は `codiel-run codiel-state.mjs get --slug <親>` で読む。run が無くて失敗したときは、run が無いものとして扱う。未終端は `status` が `active` か `awaiting_human` の run を、止まった run は `stopped` の run を、終端はそのほかの run を指す。どの行にも当たらないときは、`SKILL.md` の手順0から、この文書を使わずに進める。進みの表のサブは、`subs --slug <親>` に挙がるサブである。

| 場面 | 動き |
| --- | --- |
| 入口の intent が frontmatter に `parent` を持つ | サブ intent を単独の run として始めない。`docs/intents/` で slug が `parent` と一致する intent を親とする。見つからなければ、そのことを伝えて終える。`orchestrating-runs` の本文の §1 に従って Workflow ツールを確かめ、使えなければ終える。AskUserQuestion で「親 intent `<親>` の run として進める」「やめる」を聞く。進めるなら、入口を親 intent のパスに替え、引数に `--workflow` があるものとして、次の行から読み直す。「やめる」なら、何もせずに終える |
| run が未終端で、`mode` が `workflow` | `--workflow` が無くても、Workflow モードのまま再開する。`orchestrating-runs` の本文の §1 に従って Workflow ツールを確かめる。`SKILL.md` の手順0の `get --active` と `references/active-run-check.md` を、今回再開する run を `<親>` として行ってから、`orchestrating-runs` の `references/resume.md` へ移る |
| run が未終端で、`mode` が `workflow` でなく、引数に `--workflow` がある | 先に、`orchestrating-runs` の本文の §1 に従って Workflow ツールを確かめる。使えなければ、run を止めずに、そのことを伝えて終える。AskUserQuestion で「この run を標準の run のまま再開する」「この run を止めて、Workflow モードで始め直す」を聞く。再開するなら、`SKILL.md` の手順0の `get --active` と `references/active-run-check.md` を、今回再開する run を `<親>` として行ってから、`resume.md` へ移る。止めるなら、`orchestrating-runs` の `references/stop-cleanup.md` を経て `stop --slug <親> --reason restart-workflow` で止め、次の行から読み直す |
| run の `status` が `awaiting_outcome` | `mode` によらず、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」に従う。PR が決まっていて再開しないときは、結末の同期が済んでいないことと、同期の報告に挙がった理由も伝える |
| run が `stopped` で、`mode` が `workflow` で、進みの表にサブが1件以上ある | `--workflow` が無くても、「再開」に従う。依頼で文書だけ残して終えるよう頼まれたときは、代わりに「文書だけ残して終えるとき」に従う |
| run が `stopped` で、`mode` が `workflow` で、進みの表にサブが1件も無い | `--workflow` があるものとして、最後の3行を適用する |
| run が `rejected` か、`branch` が `null` でない `completed` | `mode` によらず、この run が終わっていることと、続きは新しい slug の intent で始めることを伝えて終える。依頼で文書だけ残して終えるよう頼まれたときは、代わりに「文書だけ残して終えるとき」に従う |
| `--workflow` があり、引数が無いか自由記述 | 「依頼から始める」に従う。自由記述のときは、その文を最初の依頼とする |
| `--workflow` があり、引数が intent パス | 「親 intent のパスから始める」に従う |
| `--workflow` があり、引数が Issue 番号 | 「親 Issue の番号から始める」に従う |

「再開」の行と、`--workflow` がある3行(サブが1件も無い止まった run の行を含む)に当たったときは、`SKILL.md` の手順0の残りと手順1を行ってから、その行のセクションに従う。手順1の4の `references/carry-over-intent.md` は読まない。止まった run の再開は、「再開」と「確定と run の開始」の項目4が `resume.md` に従って行う。入口を途中で親 intent のパスに替えたときは、手順1をそのパスで行い直す。`SKILL.md` の手順2の `references/entry-branches.md` には、各セクションが指すときだけ従う。

## 共通の決まり

- 「依頼から始める」「親 intent のパスから始める」「再開」「親 Issue の番号から始める」のどれに従うときも、調査と intent 文書の作成より前に、`orchestrating-runs` の本文の §1 に従って Workflow ツールを確かめる。使えなければ、何も書かずに終える。
- `<親>` が決まっているセクションの始めと、決まっていないセクションでは slug が決まった時点で、`.codiel/runs/<親>/intent-backup/` にファイルが残っているかを確かめる。残っていれば、その一覧を示し、AskUserQuestion で「退避した本文を使う」「捨てる」を聞く。使うなら、その場で、今のブランチの同じパスへ Write で書き戻す。どちらでも、退避したファイルを、1つずつパスを指定して消す。
- 新しく付けた slug は、intent 文書を書く前に確かめる。親の slug は `get --slug <親>` で run が無いことと、`codiel/<親>` ブランチが無いことを、親とサブの slug は `docs/intents/` に同じ slug の文書が無いことを確かめる。どれかがあれば、slug を付け直す。
- 親の規模は標準とし、`init` に `--scale standard` を渡す。サブの規模は、サブごとに `SKILL.md` の手順4で決める。依頼に規模の指定があれば、サブの規模に使い、親は標準のままになることを会話に示す。`--mode workflow` は、「確定と run の開始」の `init` に付ける。
- サブの振る舞いに残った疑問は、サブの文書でなく、親の `## 未確定事項` に `<サブ>: <疑問>` で書く。サブが軽量でも、自分で決めずに親に書く。discuss で読むのは親の文書だけである。
- 文書だけ残して終えるかと Issue を起票するかは、`SKILL.md` の手順4の条件で決める。起票を頼まれたときは、課題を起票するサービスで、`issue` を持たない親とサブをすべて起票する。課題の操作は、`../../../references/services/ticket-<ticket>.md` の見出しの名前で呼ぶ。
- サブ intent の書式は `../../../references/intent-format.md` に従う。frontmatter の `parent` に `<親>`、`run` に `<親>`、`scale` にサブの規模、`depends` に依存先のサブの slug を書く。親 intent の `run` にも `<親>` を書く。既にある intent 文書の `run` が空のときも書く。
- 「入口の判定」で run を止めた後に、新しい run を始めずに終えるときは、run を止めたことと、同じパスで `/codiel:run` をやり直せることを伝える。
- サブの登録(`sub-add`)は行わない。`workflow` フェーズの始め方が行う。
- 新しく作る親 intent の frontmatter の `language` は、`SKILL.md` の手順5の (1) と同じに書く。サブ intent には親と同じ値を書き、親に無ければ書かない。

## 依頼から始める

1. `SKILL.md` の手順3を、親 intent について行う。
2. 分解の案を作る。案では、サブごとに、slug、タイトル、スコープの1行、受け持つ親の振る舞い、規模、依存先を決める。
3. 分解の案を、次の基準をすべて満たすまで人に聞かずに直す。サブが変更するファイルと箇所は、`## ASIS` を起点にコードを読んで確かめる。
   - 各サブが、依存先の完了後に、そのサブだけで閉じられる。
   - 各サブが、1つのタスクとしてまとまっている。まとまっているとは、1つの関心事を扱い、それ以上分けると、同じ箇所を複数のサブが変更するか、サブだけでは振る舞いを確かめられなくなる状態である。
   - サブどうしで、同じファイルの同じ箇所を変更しない。
   - サブどうしの依存に、先にインターフェースを決めるサブを切り出すことで消せるものが残っていない。切り出したサブが1つのタスクとしてまとまらないときは、切り出さずに依存として残す。
   - 依存が循環していない。
   - 全サブの `## TOBE` を合わせると、親の `## TOBE` を覆う。
   - 親のスコープの外のタスクが混ざっていない。
   - サブの作業時間は、人間の開発者が AI を使わずに1人で作業したときの時間で見積もる。調査・実装・テスト・レビューの指摘への修正を含める。8時間を超えそうなサブは、分けた後の各サブが1つのタスクとしてまとまり、作業の内容が重ならないときだけ分ける。分けられないサブは、8時間を超えても残す。8時間を下回るサブを、時間を理由にまとめない。
4. 分解の案が1件に収まったときは、サブ intent を作らず、標準の run として進める。規模は `SKILL.md` の手順4で決め、Workflow モードで進めない理由を「会話に示すもの」に添える。文書だけ残して終えるときを除き、`<親>` の標準の run が既にあり、intent のフェーズを通しているときは、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」の手順1から進める。ほかは、「確定と run の開始」(文書だけ残して終えるときは「文書だけ残して終えるとき」)を、次の点だけを変えて行う。
   - 「確定と run の開始」の項目1の代わりに、`SKILL.md` の手順5の (2) を行う。
   - どちらのセクションの `init` と `reopen` にも、`--mode standard` と、決めた規模の `--scale` を付ける。
5. 全サブ intent の内容を決める。`## TOBE` には、親の振る舞いのうち受け持つものを、サブだけで判定できる文にして書く。ほかのセクションは、`SKILL.md` の手順3の決まりで書く。`domains` は、`references/domain-names.md` に従い、そのサブが変更する領域にする。
6. 「確定と run の開始」へ進む。文書だけ残して終えるときは、「文書だけ残して終えるとき」へ進む。

## 確定と run の開始

項目4の `init` から項目7の `start-phase intent` までは、ユーザーへの確認を挟まない。

1. 先に項目3の確認を済ませる。起票を頼まれたときだけ、`../../../references/intent-common.md` の「親 Issue とサブ Issue の起票とつなぎ」に従う。頼まれていなければ、つなぎも含めて行わない。
   - 本文は、`../../../references/intent-format.md` の「intent-issue の本文」の形で組み立て、`<!-- codiel:generated -->` を含める。
   - 親が `issue` を持たないときは、親から起票する。サブは、依存先から順に起票し、本文の依存の行に、起票済みの番号を書く。
   - 起票した番号は、その intent の frontmatter の `issue` に入れる。
   - サブは、起票のたびに親へつなぐ。
   - つなぎの確認として、親が `issue` を持つときは、「子の課題と依存を読む」で親のサブ Issue の一覧を読み、`issue` を持つサブのうち一覧に無いものを、「親子をつなぐ」でつなぐ。
   - 起票かつなぎが途中で失敗したときは、項目2で intent 文書を書いてから、作成済みの Issue とつなぎ済みの組を報告して止まる。`init`(止まった run の再開では `reopen`)は呼ばない。やり直すときは `/codiel:run --workflow <親 intent のパス> 残りの Issue も起票して` の後に、最初の依頼のほかの指定(文書だけで終えるか、規模、除くサブなど)を続けて使うと伝える。
2. 開始時のブランチの作業ツリーに、親と全サブの intent 文書を書く。新しい文書は、`docs/intents/` の確定先に直接書く。どの文書も `status` を `approved`、`run` を `<親>` にする。既にある文書は、このセッションで内容を変えたとき以外は、`status`・`issue`・`run` のうち変わる値だけを書き換える。
3. intent のほかの未コミットの変更があれば、`references/uncommitted-changes.md` に従う。
4. `SKILL.md` の手順5の (4) の `init` を、親 intent について `--mode workflow --scale standard` を付けて呼ぶ。親が `issue` を持てば `--issue` に渡す。親の run が `stopped` か、`branch` が `null` の `completed` のときは、`orchestrating-runs` の `references/resume.md` の「止まった run の再開」の手順3〜5を先に行い、`init` の代わりに、手順7の `reopen` を `--to intent --scale standard --mode workflow` を付けて1回だけ呼ぶ。`branch` が `null` の `stopped` の run では、その前に `resume.md` の「文書だけで終える途中で止まった run の続き」で run を終える。`reopen` が失敗して終えるときは、起票した番号を frontmatter の `issue` に入れて親と全サブの intent 文書を書き、コミットしてから終える。`reopen` は作業ツリーのコミットしていない変更で失敗し、呼んだ後は active run になるので、項目1と項目3を先に行い、項目2の前に呼ぶ。コミットしていない intent 文書が残っていれば、「intent を持ってブランチを移る」の項目1と項目2で退避してから `reopen` を呼び、直後に同じセクションの項目4と項目5で書き戻す。項目4の後は、項目2、項目5〜7の順に進める。`init` か `reopen` の直後に、人に聞かずに決めたこと(分解、サブの規模と依存、領域名、除いたサブなど)を、`SKILL.md` の手順5の (4) と同じに書く。
5. 親ブランチ `codiel/<親>` へ移る。`init` の前には作らない。
   - 親ブランチが無いときは、`git switch -c codiel/<親>` で作る。
   - 開始時のブランチが親ブランチのときは、そのまま進む。
   - 開始時のブランチが別で、親ブランチが既にあるときは、下の「intent を持ってブランチを移る」で移る。
6. `git add -- <親と全サブの intent のパス>` の後、`git commit -m "codiel(intent): <要約> (<親>)" -- <親と全サブの intent のパス>` でコミットする。コミットする変更が無ければ、コミットを飛ばす。ほかの失敗は `references/commit-failure.md` に従う。
7. `SKILL.md` の手順5の (6) の「続行する」の3に従い、`start-phase intent --slug <親>` から `pass-gate intent --slug <親>` までを進め、`SKILL.md` の「会話に示すもの」を示す。

### intent を持ってブランチを移る

親と全サブの intent 文書を、変更の有無によらず、移る先のブランチへ持っていく。項目2か項目3で失敗したら、残りの intent にも項目2を行って作業ツリーを HEAD の状態にしてから、退避したファイルを残して `references/commit-failure.md` に従う。項目4か項目5で失敗したら、退避したファイルを残して `commit-failure.md` に従う。どちらでも、退避の置き場として `.codiel/runs/<親>/intent-backup/` を示す。

1. 親と全サブの intent 文書を読み、`.codiel/runs/<親>/intent-backup/<ファイル名>` に Write で退避する。
2. 追跡されていて変更のある intent は、`git restore --source=HEAD --staged --worktree -- <パス>` で戻す。追跡されていない intent は、index にあれば `git rm --cached -- <パス>` で外し、ファイルを消す。
3. 移る先のブランチへ `git switch` する。`git stash` は使わない。
4. 退避した本文を、同じパスへ Write で書き戻す。
5. `git add -- <親と全サブの intent のパス>` を実行してから、退避したファイルを、1つずつパスを指定して消す。消せなかったファイルは残して、先へ進む。

## 文書だけ残して終えるとき

`<親>` の run が既にあるときは、下の項目の代わりに、`orchestrating-runs` の `references/resume.md` の「run を動かさずに文書だけを直す」を、親と全サブの intent について行う。起票は「確定と run の開始」の項目1に従う。

1. 「確定と run の開始」の項目1〜3を行う。人に聞かずに決めたことは、`SKILL.md` の手順5の (1) の、文書だけ残して終えるときの形で親 intent に書く。
2. `SKILL.md` の手順5の (4) の `init` を、`--intent-only --scale standard --mode standard` を付けて呼ぶ。
3. 開始時のブランチが `codiel/<親>` のときは、「intent を持ってブランチを移る」でベースブランチへ移る。
4. `git add -- <親と全サブの intent のパス>` の後、`git commit -m "codiel(intent): <要約> (<親>)" -- <親と全サブの intent のパス>` でコミットする。失敗したら `references/commit-failure.md` に従う。
5. `references/intent-only.md` の項目3と項目4に従い、intent のゲートを通して `close` で終える。
6. 終えるときに、`SKILL.md` の「会話に示すもの」に加えて、次の2つを伝える。
   - `/codiel:run --workflow <親 intent のパス>` で始めると、Workflow モードで進む。
   - `--workflow` を付けずに親 intent のパスで始めると、親 intent だけの標準の run になる。

## 親 intent のパスから始める

1. 親 intent の読み込みは、`references/entry-branches.md` の「intent パス」に従う。未終端の run の再開は、「入口の判定」が済ませている。親 intent の `status` が `done` か `abandoned` のときは、そのことを示し、AskUserQuestion で「この intent でもう一度進める」「やめる」を聞く。
2. `docs/intents/` から、frontmatter の `parent` が `<親>` の intent を集める。`status` が `done`・`abandoned`・`withdrawn` のどれかのものは除く。ただし、親 intent の `status` も `abandoned` のときは、run を止めたときに全サブへ同じ値を書いているので、`abandoned` のサブも集める。依頼で除くよう指定されたサブ(slug か Issue 番号で照らす)も除く。その `status` は、親とサブの intent 文書を書くときに `withdrawn` にし、同じコミットに含める。ほかの除いたサブは `status` を書き換えない。除いたサブは「会話に示すもの」で示す。集めたサブの `depends` が、除いたサブを指すときは、その組を示し、`depends` か `status` を直してからやり直すよう伝えて終える。集めたサブの `depends` が循環するときと、集めたサブに無い slug を指すときも、同じに扱う。
3. サブ intent が1件も無ければ、親 intent の `## TOBE` を書くのに足りないことがあるときは「依頼から始める」の項目1から、無いときは項目2から進める。親 Issue の番号から来て、親 Issue にサブ Issue があるときは、「親 Issue の番号から始める」の項目3へ進む。
4. サブ intent があれば、「親 Issue の番号から始める」の項目2で控えたサブ Issue のうち、項目3で除かれないものを、同じセクションの項目4〜7で取り込む。取り込むものが無ければ、「確定と run の開始」か「文書だけ残して終えるとき」に従う。
5. run が `stopped` か、文書だけ残して終えた `completed` で、`mode` が `workflow` でないときも、「確定と run の開始」の `reopen` に `--mode workflow` を付ける。

## 再開

run が `stopped` で、`mode` が `workflow` で、進みの表にサブが1件以上あるときに従う。進みの表と同じサブで、続きを進める。起票は行わない。

1. `SKILL.md` の手順1を、親 intent のパスを入口にして行っていなければ、ここで行う。
2. 次のどれかに当たるときは、当たった intent と直し方を示し、直してからやり直すよう伝えて終える。
   - 進みの表のサブの intent 文書が、進みの表の `intent` のパスに無い。直し方は、文書をそのパスに戻すことである。
   - 進みの表のサブの intent の `parent` が `<親>` でない。直し方は、`parent` を `<親>` に戻すことである。
   - frontmatter の `parent` が `<親>` で、`status` が `done`・`abandoned`・`withdrawn` のどれでもない intent に、進みの表に無いものがある。`codiel(adjust):` のコミットで加えられた intent は、再開した後の workflow フェーズが登録するので、これに数えない。この再開ではサブを足さない。直し方は、その intent の `parent` を外すか、`status` を `withdrawn` にすることである。
   - 進みの表のサブの `depends` が、進みの表に無い slug を指すか、循環する。直し方は、`depends` を直すことである。
3. run の `status` と `stopReason`、進みの表のサブの一覧とマージ済みかどうかを示し、AskUserQuestion で「再開する」「やめる」を聞く。「やめる」なら、何もせずに終える。依頼で除くよう指定されたサブは、再開した後に `orchestrating-runs` の `references/phase-workflow.md` の「サブを外す」で外す。マージ済みで外せないサブ、この再開で使えない指定、取り込まれないサブ Issue があれば、質問文に書く。
4. `orchestrating-runs` の `references/resume.md` の「止まった run の再開」の手順1・3〜5に従って、戻り先を決めて片付ける。`mode` は `workflow` のままにする。
5. 戻り先が `intent` のときは、`resume.md` の手順7の `reopen` を `--to intent` で1回だけ呼ぶ。続けて、「確定と run の開始」の項目5と項目6に従い、親ブランチへ移って、親と進みの表のサブの intent をコミットし、項目7に従う。
6. 戻り先が `intent` でないときは、`resume.md` の手順7〜9に従う。

## 親 Issue の番号から始める

1. 「子の課題と依存を読む」が「行わない」サービスでは、課題を連携したときだけ受けることを伝えて終える。
2. 「課題を読む」で親 Issue を、「子の課題と依存を読む」でサブ Issue の一覧を読む。親の番号を `issue` に持つ親 intent が既にあるかを、`docs/intents/` の frontmatter と、`.codiel/runs/*/state.json`(古い置き場は `.codiel/runs/*/try-*/state.json`)の `issue` と `intent` から探す。複数あれば、一覧を示して選んでもらう。あれば、どのサブ intent の `issue` にも無いサブ Issue を控え、新しい親 intent を作らず、入口をその intent のパスに替えて「入口の判定」からやり直す。無ければ、サブ Issue が1件も無いときに、`/codiel:run <親の番号>` で標準の run を始めるよう案内して終える。
3. 次のサブ Issue を除き、残りを人に聞かずにすべて取り込む。残りが1件も無ければ、そのことを伝えて終える。
   - 閉じているもの
   - 別のリポジトリかプロジェクトにあるもの
   - 依頼で除くよう指定されたもの
4. 親 Issue から親 intent を、取り込む各サブ Issue からサブ intent を作る。分解は行わない。親 intent が既にあるときは、親 intent を作らず、下の2つ目の項目も行わない。
   - 本文とコメントの取り込みは、`references/entry-branches.md` の「Issue 番号」に従う。
   - 親 intent について、`SKILL.md` の手順3を行う。
   - サブ intent は、サブ Issue の本文とコメントを材料に、`SKILL.md` の手順3の決まりで書く。slug は `../../../references/intent-format.md` の決まりで、サブ Issue のタイトルから付ける。
5. サブどうしの依存は、取り込むサブ Issue ごとに「子の課題と依存を読む」で読む。取り込まないサブ Issue への依存と、サブ Issue のほかへの依存は外す。依存が循環するとき、読めないとき、依存が1件も無いときは、サブの内容から自分で決める。決めた依存と外した依存は、「会話に示すもの」で示す。
6. 「ラベルを確かめる」で、リポジトリに `codiel`・`story`・`subtask` があるかを確かめる。無いラベルは作らず、付けない。親 Issue には `codiel` と `story` を、取り込むサブ Issue には `codiel` と `subtask` を、項目2で読んだラベルに無いものだけ、ラベルごとに「課題にラベルを付ける」で付ける。付与に失敗したら、エラーを伝えて続ける。
7. 各 intent の frontmatter の `issue` に番号を入れ、「確定と run の開始」か「文書だけ残して終えるとき」に従う。
