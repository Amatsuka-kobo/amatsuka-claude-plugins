# Workflow モードの入口と、親 intent・サブ intent の確定

手順2の始めに、次のどれかに当たるときに読む。当たらないときは読まない。

- 引数に `--workflow` がある。
- 入口の intent の frontmatter に `parent` がある。
- 入口の intent の最新の try の `mode` が `workflow` である。

Workflow モードでは、親 intent を複数のサブ intent に分け、親 run が `mode: workflow` で進める。親 intent の slug を `<親>` と書く。

## 入口の判定

上から順に当てはめ、最初に当たった行に従う。最新の try は `node <plugin-root>/scripts/codiel-state.mjs get --slug <親>` で読む。

| 場面 | 動き |
| --- | --- |
| 入口の intent が frontmatter に `parent` を持つ | サブ intent を単独の run として始めない。`docs/intents/` で slug が `parent` と一致する intent を親とし、AskUserQuestion で「親 intent `<親>` の run として進める」「やめる」を聞く。進めるなら、入口を親 intent のパスに替えて、この表を読み直す。「やめる」なら、何もせずに終える |
| 最新の try が終端で、`mode` が `workflow` | `--workflow` が無くても、「新しい try」に従う |
| `--workflow` があり、引数が無い | 「聞き取りから始める」に従う |
| `--workflow` があり、引数が intent パス | 「親 intent のパスから始める」に従う |
| `--workflow` があり、引数が Issue 番号 | 「親 Issue の番号から始める」に従う |

- 手順0で、入口の intent に未終端の try が見つかることがある。その `mode` が `workflow` でなく、引数に `--workflow` があるときは、再開へ移る前に聞く。AskUserQuestion の選択肢は「この try を標準の run のまま再開する」「この try を止めて、Workflow モードで始め直す」である。止めるときは、`orchestrating-runs` の `references/stop-cleanup.md` を経て `stop --slug <親> --reason intent-updated` で止め、この表に戻る。
- 手順0で、未終端の try の `mode` が `workflow` のときは、`--workflow` が無くても、`orchestrating-runs` の `references/resume.md` で Workflow モードのまま再開する。

## 共通の決まり

- 親の `init` には、`--mode workflow --scale standard` を渡す。手順4の規模の問いは、親については出さない。
- 手順4の承認ゲートの代わりに、下の「承認ゲート」を使う。Issue の起票の問いは出さない。github モードでは、`issue` を持たない親とサブを必ず起票する。local モードでは起票しない。
- 親と全サブの intent の `status` がすべて `approved` のときは、承認ゲートを省き、「続行」として扱う。
- サブ intent の書式は `../../../references/intent-format.md` に従う。frontmatter の `parent` に `<親>`、`run` に `<親>`、`scale` にサブの規模、`depends` に依存先のサブの slug を書く。
- サブの登録(`sub-add`)は行わない。`workflow` フェーズの始め方が行う。

## 聞き取りから始める

1. 手順3を、親 intent について行う。
2. 親 intent のドラフトを作り、分解の案を示す。案には、サブごとに、slug、タイトル、スコープの1行、受け持つ親の受け入れ基準、規模(標準か軽量)、依存先を書く。軽量にするのは、設計の文書を書かずに実装方針だけで進められるサブである。
3. 分解の案が次の基準をすべて満たすまで、ユーザーと練る。サブが変更するファイルと箇所は、`## 現状調査` を起点にコードを読んで確かめる。
   - 各サブが、依存先の完了後に、そのサブだけで閉じられる。
   - 各サブが、1つのタスクとしてまとまっている。まとまっているとは、1つの関心事を扱い、それ以上分けると、同じ箇所を複数のサブが変更するか、サブだけでは受け入れ基準を確かめられなくなる状態である。
   - サブどうしで、同じファイルの同じ箇所を変更しない。
   - サブどうしの依存に、先にインターフェースを決めるサブを切り出すことで消せるものが残っていない。切り出したサブが1つのタスクとしてまとまらないときは、切り出さずに依存として残す。
   - 依存が循環していない。
   - サブの受け入れ基準の合計が、親の受け入れ基準を覆う。
   - 親のスコープの外のタスクが混ざっていない。
4. AskUserQuestion で「この分解で進める」「分解を直す」を聞く。直すときは、直す点を聞いて手順2に戻る。
5. 全サブ intent のドラフトを作る。分解で作ったサブ intent の `## ASIS` と `## TOBE` には、`<!-- codiel:see-parent -->` の1行だけを置く。
6. 「承認ゲート」へ進む。

## 承認ゲート

1. github モードでは、ゲートの前に次を済ませる。
   - Issue の本文の言語を1回確かめる。
   - `issue` を持たない親とサブの Issue の本文を、`../../../references/intent-common.md` の「親 Issue とサブ Issue の起票とつなぎ」に従って組み立てる。
   - `gh label list --json name` で `codiel`・`story`・`subtask` の有無を確かめる。
2. メッセージの本文で、親 intent と全サブ intent のドラフトの全文を示す。要約と抜粋にしない。github モードでは、起票する Issue の本文の全文も示す。
3. AskUserQuestion で、次を1回の呼び出しで聞く。

   | 問い | 選択肢 | 出す条件 |
   | --- | --- | --- |
   | 進め方 | 「続行」「終える」 | 常に出す |
   | 無いラベルを作るか | 「作る(推奨)」「作らない」 | github モードで、`codiel`・`story`・`subtask` のどれかが無いとき。無いラベルの名前を質問文に書く |

4. 差し戻されたら、差し戻しの内容に応じて、聞き取り(手順3)か分解の案に戻り、全文を示し直す。
5. 中止が選ばれたら、保存・起票・`init` を行わず、何も書いていないことと、再実行できることを伝えて終える。

## 続行の後

`(4)` の `init` から `(7)` の `start-phase intent` までは、ユーザーへの確認を挟まない。

1. github モードでは、`intent-common.md` の「親 Issue とサブ Issue の起票とつなぎ」に従い、「作る」と答えたラベルを作ってから、`issue` を持たない親とサブを起票してつなぐ。親が `issue` を持たないときは、親から起票する。起票した番号は、その intent の frontmatter の `issue` に入れる。
   - 起票かつなぎが途中で失敗したときは、手順2で intent 文書を書いてから、作成済みの Issue とつなぎ済みの組を報告して止まる。`init` は呼ばない。やり直すときは `/codiel:run --workflow <親 intent のパス>` を使うと伝える。
2. 開始時のブランチの作業ツリーに、親と全サブの intent 文書を Write で書く。`status` は `approved` にする。
3. intent のほかの未コミットの変更があれば、`references/uncommitted-changes.md` に従う。
4. 手順5の (4) の `init` を、親 intent について `--mode workflow --scale standard` を付けて呼ぶ。親が `issue` を持てば `--issue` に渡す。
5. `git switch -c codiel/<親>` で親ブランチを作る。`init` の前には作らない。親ブランチが既にあるときは、手順5の (6) の「続行する」の1に従って切り替える。
6. 親と全サブの intent 文書を `git add` し、`git commit -m "codiel(intent): <要約> (<親> try-<n>)" -- <親と全サブの intent のパス>` でコミットする。失敗したら `references/commit-failure.md` に従う。
7. 手順5の (6) の「続行する」の3に従い、`start-phase intent --slug <親>` から intent のゲートまでを進める。`evaluate_decision` の判断文には、サブへの分解と依存を含める。

## 「終える」の後

1. 「続行の後」の手順1〜3を行う。
2. 手順5の (4) の `init` を、`--intent-only --scale standard` を付けて呼ぶ。`--mode` は付けない。
3. `references/intent-only.md` に従う。`git add` と `git commit` のパスには、親と全サブの intent を入れる。
4. 終えるときに、次の2つを伝える。
   - `/codiel:run --workflow <親 intent のパス>` で始めると、Workflow モードで進む。
   - `--workflow` を付けずに親 intent のパスで始めると、親 intent だけの標準の run になる。

## 親 intent のパスから始める

1. `docs/intents/` から、frontmatter の `parent` が `<親>` の intent を集める。`status` が `done` か `abandoned` のものは除く。
2. サブ intent が1件も無ければ、親 intent の記載を確定として扱い、「聞き取りから始める」の手順2から進める。親 intent の文書は書き直さない。
3. サブ intent があれば、既にある intent 文書を書き直さない。「承認ゲート」へ進み、「続行の後」か「「終える」の後」に従う。
   - 「続行の後」の手順1は、`issue` を持たない intent だけに行う。番号を入れた intent だけを書き換える。
   - 手順2の Write は、新しく作る intent と、番号を入れた intent だけに行う。
   - 手順6のコミットは、変更のある intent だけを対象にする。変更が無ければ、コミットを飛ばす。
4. 最新の try が終端で `mode` が `workflow` でないとき(文書だけ残して終えた run を含む)も、`init` に `--mode workflow` を付ける。`init` は、`--mode` を省くと前の try の `mode` を引き継ぐ。

## 新しい try

最新の try が終端で、`mode` が `workflow` のときに従う。

1. `references/carry-over-intent.md` に従う。新しい try を作ってよいかの確認も、そこで行う。
2. 手順3・手順4と、起票、intent 文書の書き直しは行わない。
3. 手順5の (3) の後、(4) の `init` を `--mode` を付けずに呼ぶ。`--scale standard` を付ける。
4. 親ブランチへ切り替え、intent に未コミットの変更があるときだけコミットする。
5. `start-phase intent --slug <親>` から intent のゲートまでを進める。

## 親 Issue の番号から始める

1. local モードでは、github モードでだけ受けることを伝えて終える。
2. `gh issue view <親の番号>` で親 Issue を、`gh api repos/<owner/repo>/issues/<親の番号>/sub_issues` でサブ Issue の一覧を読む。サブ Issue が1件も無ければ、`/codiel:run <親の番号>` で標準の run を始めるよう案内して終える。
3. 親 Issue から親 intent を、各サブ Issue からサブ intent を作る。本文とコメントの取り込みは、`references/entry-branches.md` の「Issue 番号」に従う。親の手順3は、不足する観点だけを聞く。分解の聞き取りは行わない。
4. サブの規模は、サブ Issue の内容から案を作る。
5. サブどうしの依存は、サブ Issue ごとに `gh api repos/<owner/repo>/issues/<番号>/dependencies/blocked_by` で読む。読めないときと、依存が1件も無いときは、依存の案を作る。
6. 「承認ゲート」へ進む。ゲートでは、次も示して聞く。
   - 取り込むサブ Issue の一覧を示し、外すものを複数選択で聞く。既定は、すべてを取り込む。外したサブ Issue に依存するサブがあれば、その依存を外すことを示す。
   - 依存を案から作ったときは、依存の案を示し、「この依存で進める」「依存を直す」を聞く。
7. 承認の後、ラベルを付ける。親 Issue に `codiel` と `story` が無ければ、`gh issue edit <親の番号> --add-label codiel --add-label story` で付ける。取り込むサブ Issue に `codiel` と `subtask` が無ければ、同じに付ける。外したサブ Issue には付けない。付与に失敗したら、エラーを伝えて続ける。
8. 各 intent の frontmatter の `issue` に番号を入れ、「続行の後」か「「終える」の後」に従う。起票とつなぎは行わない。
