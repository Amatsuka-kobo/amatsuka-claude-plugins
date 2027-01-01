---
name: orchestrating-runs
description: Codiel の run で、メインセッション自身がオーケストレーターとして Issue 番号・Issue の URL・intent 文書のパス・自由記述・省略のいずれかから intent フェーズから finalize フェーズまでの全フェーズを進行させ、作業の単位の進行を担うときに使う。/codiel:run が名指しで起動する。
---

# Codiel run オーケストレーション

`/codiel:run [--workflow] [<Issue番号> | <Issue の URL> | <intent パス> | <やりたいこと> | 省略] [<規模や起票の指定>]` でメインセッション自身がオーケストレーターとなり、intent → discuss → workflow → design → test-spec/dev-plan → test-code → implement → test-loop → intent-sync → pr → review → fix-loop → triage → adjust → finalize の全フェーズを進行させる。

会話は、進行の報告・質問・結果の報告とも、ユーザーが使っている言語で書く。コマンドの引数の文もユーザーの言葉とみなす。ユーザーの言葉がまだ無いセッションでは、最初の発話の前に `<plugin-root>/references/output-language.md` の「決め方」に従って言語を決める。

## プラグインルート参照規約

このスキルのベースディレクトリ(`<plugin-root>/skills/orchestrating-runs`)の2階層上を `<plugin-root>` とする。`references/<file>.md` はベースディレクトリからの相対パスであり、`codiel-state` は対象プロジェクトのルートで次の形で実行する。

```
codiel-run codiel-state.mjs <command> [引数...] --slug <slug>
```

`codiel-run` が見つからないときは、Unix では `sh "<plugin-root>/bin/codiel-run" <スクリプト> [引数...]`、Windows では `node "<plugin-root>/scripts/<スクリプト>" [引数...]` で呼ぶ。

worktree を操作するときは単独の `cd` を残さず、`git -C <パス>` か `( cd <パス> && <コマンド> )` で実行する。

## チェックリスト

- [ ] 0. §0 に従う。冒頭の判定で run を作らずに抜けるか、前提確認・実行モード・連携するサービスの決定へ進むかが決まる。停止条件に当たれば終了する
- [ ] 1. `references/outcome-sync.md` を読んで、結末の同期を起動時に1回行う
- [ ] 2. `codiel-state get --active` で他の active run を確かめ、`capturing-intent` で run を開始または再開する(§1)
- [ ] 3. 現在のフェーズからフェーズ進行表(§2)の順に進める(`start-phase` → 手順ファイル・参照スキルを読む → 単位の作業(§3・§4) → 成果物の確認 → `pass-gate` または `complete-phase`)
- [ ] 4. triage を終えると `filing-followup-issues` が `adjust-start` で adjust に入る(state の `adjustEnabled` が false の run では入らない)。adjust に入った run は、`references/adjust.md` に従って人と会話し、人が終わりを告げたら同じファイルの「終え方」に従う。この adjust を `adjust-end` で終えた後と、`adjustEnabled` が false の run で triage を終えた後は、`references/phase-finalize.md` に従って結果レポートと intent の `status` を確定し、`codiel-state finalize --slug <slug>` を呼んで結果レポートを出力する

## 0. 前提確認と実行モードの決定

手順1より前に、run を誰が始めたかと依頼の中身を確かめる。

- 次のどれかに当たるときは、依頼の中身にかかわらず手順1へ進む。
  - ユーザーがこの依頼のために `/codiel:run` を入力した。
  - ユーザーが Codiel や run を使うよう言葉で頼んだ。
  - 引数に `--workflow`・Issue 番号・URL・intent パスのどれかがある。
- 上のどれにも当たらず、Claude の判断で起動したときは、依頼が文書の作成・編集だけかを判定する。文書だけなら、手順1以降のコマンドを実行せず、state もブランチも作らずに抜ける。抜けたことを会話に1行で伝え、依頼された文書を run の外で直接作るか直す。
  - 文書は、README・設計書・`docs/` の説明文書のように、プログラムと AI の挙動を変えないファイルを指す。AI が読む指示書(CLAUDE.md・SKILL.md・コマンド定義など)と intent 文書は文書に含めない。
  - 文書だけに当たる例: 「README の誤字を直して」「この機能の設計書を書いて」。
  - 当たらない例: 「API を追加して README も直して」「設定ファイルの既定値を変えて」。
  - 文書だけと言い切れないときは、手順1へ進む。

run ごとに開始時1回だけ手順1・2の4コマンドを対象プロジェクトのルートで実行し、解決した値を作業の契約で各単位へ渡す。ドメインマップの不在自体は初期化の欠落に当たらない。

1. ARCHITECTURE のパスとドメインマップの状態を解決する。

   ```
   codiel-run codiel-state.mjs doc-paths
   ```

2. 環境・設定(`config` の出力の `testsDir`・`runsDir`)・`.gitignore` の状態を取得する。

   ```
   codiel-run codiel-state.mjs config
   codiel-run check-intent-env.mjs [--github-host <ホスト>] [--gitlab-host <URL>] [--backlog-host <URL>]
   codiel-run codiel-state.mjs gitignore
   ```

   `config` の `ticket` か `vcs` が `gitlab` のときは、`--gitlab-host` に `hosts.gitlab`(無ければ `https://gitlab.com`)を渡す。`backlog` のときは、`--backlog-host` に `hosts.backlog` を渡す。`ticket` だけが `github` で `ticketProject` があるときは、`--github-host` に `ticketProject` のホスト(無ければ `github.com`)を渡す。

   手順1・2のコマンドのどれかが非ゼロで終わったとき、または出力が JSON として解析できないときは、標準エラー出力を示してプラグインの再インストールか再ビルドを案内し、run を作らず止める。ただし、`config` と `gitignore` が `.codiel/config.json` の不正で終了コード1になったときは、標準エラー出力の理由を控えて C・D の欠落として扱い、手順6の行1で `.codiel/config.json` の修正か `/codiel:init` の再実行を案内して止める。

3. 手順2の出力から次の値を決めて固定する。新規 run では `capturing-intent` が `codiel-state init` の `--ticket`・`--vcs`・`--image-upload`・`--domain-mode` に渡す(再開時の再判定は `references/resume.md` に従う)。

   | 項目 | 判断 |
   | --- | --- |
   | 課題を置くサービス `ticket` | `config` の `ticket` が `auto` 以外なら、その値。`auto` なら、`repoSlug` が非 null かつ `ghAuthenticated` が `true` のとき `github`、それ以外は `none`(GHES を含む) |
   | コードを置くサービス `vcs` | `config` の `vcs` を、`ticket` と同じに決める |
   | `imageUpload.ghAttach` | `ticket` か `vcs` が `github` かつ `ghAttachSupported` が `true` なら `true`、それ以外は `false` |
   | `imageUpload.browser` | `ticket` か `vcs` が `github` かつセッションでブラウザを操作できるツールが使えるなら `true`、それ以外は `false` |

   `config` の `ticket`・`vcs` に `auto`・`none` 以外の値が書かれているときは、そのサービスを使えることを確かめる。使えなければ `none` に替えずに止め、足りないものと直し方を示す。新規 run は作らず、既存 run は `stop` せず状態を保って終了する。

   | 書かれた値 | 使える条件 |
   | --- | --- |
   | `github` | `ghAuthenticated` が `true` である。`vcs` が `github` のときは、`repoSlug` も非 null である。`ticket` が `github` のときは、`repoSlug` か `ticketProject` が非 null で、`ticketProject` のホストが `remoteHost` と違えば `gh auth status --hostname <ticketProject のホスト>` も成功する |
   | `gitlab` | `glab.authenticated` が `true` である。`vcs` が `gitlab` のときは、`remoteService` も `gitlab` である。`ticket` が `gitlab` のときは、`ticketProject` が非 null か、`origin` のホストが `hosts.gitlab`(無ければ `gitlab.com`)のホストと同じでもある |
   | `backlog` | `hosts.backlog` があり、`bee.authenticated` が `true` である。`vcs` が `backlog` のときは、`remoteService` も `backlog` で、`GIT_TERMINAL_PROMPT=0 git ls-remote origin` も成功する。`ticket` が `backlog` のときは、`remoteService` が `backlog` か、`ticketProject` が非 null でもある |
   | `artifacts` | `remoteService` が `artifacts` で、`vcs-artifacts.md` の「使えないとき」のどの行にも当たらない |

   サービスの操作は、`<plugin-root>/references/services/ticket-<ticket>.md` と `vcs-<vcs>.md` の見出しの名前で呼ぶ。課題(Issue)と、課題の `codiel`・`story`・`subtask` ラベルの操作は `ticket` のファイル、push・PR・コメントの投稿・結末の同期と、PR の `codiel` ラベルの操作は `vcs` のファイルである。2つの値は違うことがある。見出しの下が「行わない」の操作は行わず、その結果を前提にする手順(人への質問・記録)も行わない。読む時点は、§2「手順ファイルと読む時点」に従う。

4. 初期化の外形を C・D の2点で確認する。

   | 記号 | 確認対象 | 揃っている条件 |
   | --- | --- | --- |
   | C | `.codiel/config.json` | JSON オブジェクトとして読める |
   | D | `.codiel/runs`・`.codiel/reports`・`.gitignore` | 2ディレクトリが存在し、`codiel-state gitignore` の `missing` が空である |

5. 既存 run の `state.domainMode` を入力に含める(最初の §0 では記録なしとし、§1 で既存 run に当たったら `references/resume.md` の手順4でその run の `domainMode` を入れて手順6をやり直す)。
6. 下表を上から評価し、最初に当たった行に従う。

   | # | 条件 | 判断 |
   | --- | --- | --- |
   | 1 | C・D のいずれかが欠けている | 欠けた項目(C は読めない `.codiel/config.json`、D は不足している `.gitignore` の行)を名指しし、`/codiel:init` を案内して止める |
   | 2 | `state.domainMode` が `mapped` なのに再開時に `unreadable !== null` | 止めて「旧ブロックの案内」を行い、ユーザーに確認する(暗黙にモードを変えない) |
   | 3 | `state.domainMode` の記録がある(行2以外) | 記録された値で開始・続行する(`unscoped` ならマップが読めても維持する) |
   | 4 | `unreadable === null` | `mapped` で開始する |
   | 5 | `unreadable` が `domains_missing` | 「旧ブロックの案内」を行う。当たらなければ、`/codiel:init` でマップを作れることを伝える。続けて「ドメインごとの担当範囲を持たせずに実行してよいか」を確認し、許可されたら恒久ファイルを作らず state にだけ記録して `unscoped` で開始・続行する。不許可なら、新規 run は作らず、既存 run は `stop` せず状態を保って終了する |
   | 6 | `unreadable` が `invalid_shape`・`read_error` | 読めない理由を示し、(a) マップを修復して再実行する、(b) この run に限り `unscoped` へ切り替える、をユーザーに選ばせる。(a) は「マップの直し方」に従う |

   旧ブロックの案内は、旧ブロック(`metatron:domains` のコードブロック)があるときに行う。旧ブロックは、今のディレクトリから git のルートまで上へ探して最初に見つかる `metatron.config.json` と同じフォルダの `ARCHITECTURE.md` にある。`metatron.config.json` が無ければ、git のルートの `ARCHITECTURE.md` を見る。マップの置き場が `.codiel/config.json` の `domains` に変わったことを伝え、ブロックの中身を値にした `domains` のJSONを示して、「マップの直し方」を案内する。

   マップの直し方は、`status` が `active` か `awaiting_human` の run の有無で分ける。

   - 無いときは、`/codiel:init` で書けることを伝える。
   - あるときは、`config.json` に書く内容を示し、ユーザーが自分で書いて `/codiel:run` を実行するよう伝える。旧ブロックが無ければ、今あるディレクトリから作った案を示す。run の間は、AIによる `config.json` への書き込みをhookが止める。
   - 書いた `config.json` は、run が終わるまでコミットせずに残す。途中でコミットすると、後のフェーズの `start-phase` が連続性の検査で失敗する。例外として、`reopen` の前には、退避せずにコミットする。run が終わった後に、ユーザーがベースブランチでコミットするか、run ブランチでコミットして push するよう、案内と結果レポートに書く。
   - `state.adjust` がある run では、行2・行5・行6で止めずに adjust を続け、`adjust-end` の後に案内する。

7. 手順1の `warnings` や手順2の `configWarnings` が空でなければ、全文をユーザーに示してから進む(警告だけでは止めない)。
8. `codiel-run codiel-state.mjs get --active` の出力のうち、`legacyRuns`(古い置き場 `.codiel/runs/<slug>/try-<n>/` の run)を確かめる。
   - `status` が `active` か `awaiting_human` の run があれば、run を作らずに止まる。slug と `status` を示し、古い置き場の run は続けられないので、止めてから新しい slug で始めるよう案内する。止めるときは、`codiel-state get --slug <slug>` の `waits` を読む。空なら `codiel-state stop --slug <slug> --reason migrate` で止める。残っていれば、待ちの報告が古い置き場の `.codiel/runs/<slug>/try-<n>/waits/` にあることを示し、人に確かめてから `--abandon-waits` を付けて止める。古い置き場の run には `wait-clear`・`wait-done` を呼べないので、`stop-cleanup.md` の待ちの手順1は使わない。未コミットの E2E レポートと worktree の片付けは、`references/stop-cleanup.md` の手順2・3に従う。
   - `status` が `awaiting_outcome` の run は、止めない。PR の結末は結末の同期(`references/outcome-sync.md`)で記録されることだけを伝える。PR が開いている間も、新しい run を始めてよい。
   - `stopped`・`completed`・`rejected` の run は、何もしない。
   - 同じ出力の `stoppedAdjustRuns`(adjust の途中で止めた run)か `unreadableRuns`(state を読めない run)が空でなければ、調査や intent の書き込みの前に確かめる。どちらかがあるうちは、別の run の `init` が失敗する。push と PR の作成は、止めた run ではその作業ツリーだけで、state を読めない run ではどの作業ツリーでも止まる。
     - 入口の intent パスの frontmatter `run` が、`stoppedAdjustRuns` のどれかの slug と一致するときは、この確認では止めずに §1 へ進む。止まった run の再開は、§1 の既存の経路(`capturing-intent` の手順1)が行う。`state.intent` だけが一致するときは、`capturing-intent` の `references/active-run-check.md` の手順1と同じに、再開するかを人に確かめる。
     - それ以外は run を作らずに止まる。`stoppedAdjustRuns` の run には、slug・intent パス・止めた時点のフェーズを示し、その run を intent のパスで `/codiel:run` して再開し adjust を終えるところまで進めるか、捨てるなら `codiel-state reopen --slug <slug> --to <adjust 以外のフェーズ>` の後に `stop` で止めるよう案内する。`unreadableRuns` の run には、その run の state を人が直すかディレクトリを片付けるよう案内する。どちらにするかは人が決め、オーケストレーターは自分で `reopen` を呼ばない。

## 1. run の解決

- 同時に active にできる run は1つに限る。既存の `active`・`awaiting_human` の run のうち今回再開するかは `capturing-intent` の手順0で判定し、再開しないものは `finalize`(全フェーズ完了時)か、`references/stop-cleanup.md` で待ちを片付けた後の `codiel-state stop --slug <slug> --reason <理由>` で終端にする。
- `mode` が `workflow` の run を始める前と、再開する前に、自分の使えるツールの一覧に Workflow があるかを確かめる。`--workflow` の無い呼び出しでも確かめる。手順書に名前があることは数えない。無ければ、利用者の設定で無効になっているかもしれないことを添えて報告し、run を作らず、再開もせずに終える。
- `--workflow` は `capturing-intent` に渡す。Workflow モードに入るかどうかと、親 intent・サブ intent の確定は、`capturing-intent` の `references/workflow-intents.md` に従う。`--workflow` が無いときも、入口の intent が frontmatter に `parent` を持つか、run の `mode` が `workflow` なら、同じ手順に従う。この手順の「入口の判定」は、下の、未終端の run を再開する項目より先に行う。
- `--workflow` は、引数の先頭のトークンのときだけフラグとして外す。自由記述の途中の `--workflow` は原文のまま残す。残りの引数から、後ろに続く進め方の指定を分けた後、次の表を上から当てはめて入口を決め、以降は決めた入口で扱う。進め方の指定は、規模、Issue の起票、文書だけで終えるか、除くサブ Issue などを述べた文であり、依頼の指定として `capturing-intent` に渡す。例: `123 軽量で` は、Issue 番号 `123` と指定に分ける。作るものを述べた「README.md を直して」は、分けずに自由記述とする。

| 引数 | 入口 |
| --- | --- |
| 無い | 省略 |
| `<plugin-root>/references/services/ticket-<ticket>.md` の「課題の番号の書き方」の、番号の形に当たる | Issue 番号 |
| 同じ見出しの、URL の形に当たる | URL |
| `.md` で終わり、空白を含まないトークン1つ | intent パス |
| それ以外 | 自由記述 |

  - URL から Issue 番号を読む条件も、同じ見出しに従う。
  - 上の条件を満たさない URL(PR の URL、別のリポジトリ、別のホスト、環境判定で remote が分からないとき)は、理由を示し、何も書かずに終える。URL らしい入力を自由記述にしない。
  - intent パスのファイルの有無は、`capturing-intent` の `references/entry-branches.md` と `references/carry-over-intent.md` が確かめる。
  - 自由記述は、その文を最初の依頼として、現状の調査から始める。
- Issue 番号・intent パス・自由記述・省略のどれも `capturing-intent` スキルへつなぎ、重複確認・現状の調査・振る舞いの定義・`codiel-state init` までを進める。
- 入口の intent パスに対応する未終端の run(frontmatter `run` または `state.intent` が一致する run)が見つかったときは、`references/resume.md` に従って `state.phase` から再開する。`state.intent` だけで当たった run は、再開前に slug・intent パス・現在フェーズを示してユーザーに確認する。
- 入口の intent パスの run が止まっているとき(`stopped`・`awaiting_outcome`・`completed`・`rejected`、または古い置き場の run)は、`capturing-intent` の手順1が `references/carry-over-intent.md` で判定し、`references/resume.md` の「止まった run の再開」に従う。
- 依頼が文書だけ残して終えること(intent-only)なら `close` で `completed` にして終える(run が既にあるときは `references/resume.md` に従う)。ほかは intent を `passed` にして、人の返答を待たずに discuss 以降を進める。
- run を作った後に起票した番号は state に入らない。どの手順書の `state.issue` も、値が null で intent の frontmatter に `issue` があれば、その番号として読む。

## 2. フェーズ進行表

`STAGES` は次の15ステージである。`<n>` は test-loop の回、`<m>` はレビューの回(review が1、fix-loop の再レビューごとに +1)を表す。コミットは §2.1 に従う。

```ts
[["intent"], ["discuss"], ["workflow"], ["design"], ["test-spec", "dev-plan"], ["test-code"], ["implement"],
 ["test-loop"], ["intent-sync"], ["pr"], ["review"], ["fix-loop"], ["triage"], ["adjust"], ["finalize"]]
```

| フェーズ | 担当と参照先 | ゲートと順序の条件 |
|---|---|---|
| [intent] | 本体(現状調査は読み取り単位): `capturing-intent` | intent 文書のコミット後に `pass-gate`。承認は待たない |
| [discuss] | 本体: `preparing-design-agendas` で `agenda.md` を作成後、`facilitating-design-discussions` で対話して `discussion.md` に記録 | `complete-phase`(ゲートなし) |
| [workflow] | 本体(サブ intent ごとの作業は Workflow の中の担当): `references/phase-workflow.md` | `mode` が `workflow` の run だけで進める。全サブのマージの後に `pass-gate` を1回。ほかの run では `init` が `SKIPPED` にするため進めない |
| [design] | 本体と、書いた後に1回だけのレビュー単位: `writing-design-docs` | `design.md` 執筆後、`pass-gate` の前に `facilitating-design-discussions` の「設計ウォークスルー」を行い、レビューの指摘の反映を済ませてから `pass-gate` |
| [test-spec] | 同定は本体、執筆は仕様のディレクトリごとの書く単位、揃った後に1回だけのレビュー単位と指摘の修正単位: `writing-test-specs`・`references/phase-test-spec.md` | `pass-gate`(dev-plan と独立) |
| [dev-plan] | 本体: `writing-dev-plans`・`references/phase-test-spec.md` | `pass-gate`(test-spec と独立) |
| [test-code] | 仕様のディレクトリごとの書く単位(worktree)、全ディレクトリのマージ後に1回だけのレビュー単位と指摘の修正単位: `scripting-tests`・`references/phase-test-code.md` | 全ディレクトリのマージ後に `pass-gate` を1回 |
| [implement] | ステップごとの書く単位、`e2e/` 実行単位、全 wave の後に1回だけのレビュー単位と指摘の修正単位: `implementing`・`fixing-failures`・`reviewing-diffs`・`references/phase-implement.md` | 全 wave の後のレビューと指摘の修正を終えてから `pass-gate` を1回 |
| [test-loop] | 本体(`units/`・test コマンド)、`e2e/` 実行単位、NG 修正単位(worktree): `running-regression-tests`・`fixing-failures`・`references/phase-test-loop.md` | `pass-gate` |
| [intent-sync] | 本体: `syncing-intents`・`references/phase-intent-sync.md` | `pass-gate` |
| [pr] | 本体: `references/phase-pr.md` | `complete-phase`(`vcs-<vcs>.md` の「PR を作る」が「行わない」でないときは `--pr-url` 必須) |
| [review] | 観点ごとの読み取り単位: `reviewing-diffs`・`references/phase-review.md`・`references/review-common.md`。契約の前提に `diff の範囲` と §0 の `ARCHITECTURE`(無ければ「なし」)を渡す | `complete-phase` |
| [fix-loop] | 本体・修正単位・回帰・再レビュー単位: `fixing-review-findings`・`running-regression-tests`・`reviewing-diffs`・`references/phase-fix-loop.md`。再レビューの契約の前提に `diff の範囲` と §0 の `ARCHITECTURE`(無ければ「なし」)を渡す | `pass-gate` |
| [triage] | 本体: `filing-followup-issues` で `reports/review-<m>.md` の fix-loop で不採用にした medium・low 所見ごとに起票か見送りかを決め、Issue 起票または intent 草案作成 | `complete-phase`(ゲートなし) |
| [adjust] | 本体: 人との会話(`references/adjust.md`)。triage の後(state の `adjustEnabled` が false の run を除く)のほか、どのフェーズの途中でも、ユーザーの発言で割り込める(§2.4) | `adjust-start` で入り、`adjust-end` で割り込む前の続きへ戻る(triage の後の adjust では finalize へ進む。`start-phase`・`complete-phase`・`skip-phase` は使えない。ゲートなし) |
| [finalize] | 本体: `references/phase-finalize.md` | `codiel-run codiel-state.mjs finalize --slug <slug>`(`complete-phase` ではない) |

- 単位を並列に進めるかは運用方針に任せ、並列にする場合は `references/delegation-env.md` の「並列に進める場合」の条件を守る。
- `state.scale` が `light` のときは discuss と design を `skip-phase` で飛ばし、他フェーズは定型どおり進める。
- intent の `## TOBE` に観測可能な振る舞いの変化が無く、既存のテストの変更も、変更前の振る舞いを固定するテストの追加も要らない run は、test-spec と test-code を `skip-phase` で飛ばす。判定と順序は `references/phase-test-spec.md` の「テストを作るかの判定」に従う。
- review の所見が重大度によらず0件なら fix-loop を `start-phase` せず、次でスキップする(1件以上あれば fix-loop を進める)。
  ```
  codiel-run codiel-state.mjs skip-phase fix-loop --slug <slug> --reason 'review で所見 0 件'
  ```
- フェーズを通すときは `codiel-run codiel-state.mjs pass-gate <phase> --slug <slug>` を呼ぶ(サブは `--sub <サブ>` を足す)。
- state は `codiel-state` で変える。
- frontmatter の `intent` が `v2` か `v1` の intent 文書では、手順が `## ASIS`・`## TOBE`・`### 変えない振る舞い` と書く箇所を、`<plugin-root>/references/intent-format.md` の「v2 と v1 の読み方」の対応で読む。

### 手順ファイルと読む時点

intent・discuss・design・triage は手順ファイルを持たず、フェーズ進行表の参照スキルに従う。それ以外は下表の時点で Read して従う。

| 手順ファイル | 読む時点 |
| --- | --- |
| `references/phase-workflow.md` | `mode` が `workflow` の run で、discuss を終えて `start-phase workflow` を呼ぶ前 |
| `references/phase-test-spec.md` | `start-phase test-spec` を呼ぶ前(dev-plan もこの手順で進める) |
| `references/phase-test-code.md` | `start-phase test-code` の直後 |
| `references/phase-implement.md` | `start-phase implement` の直後 |
| `references/phase-test-loop.md` | `start-phase test-loop` の直後 |
| `references/phase-intent-sync.md` | `start-phase intent-sync` の直後 |
| `references/phase-pr.md` | `start-phase pr` の直後 |
| `references/phase-review.md` | `start-phase review` の直後 |
| `references/phase-fix-loop.md` | `start-phase fix-loop` の直後 |
| `references/adjust.md` | `adjust-start` を呼ぶ前(triage の後と、割り込みの合図を受けたとき)、`reopen` が adjust へ戻した直後、state に `adjust` がある run を続けるとき |
| `references/phase-finalize.md` | adjust(`adjustEnabled` が false の run では triage)を終えて finalize の作業を始める前 |
| `references/delegation-env.md` | test-code・implement・test-loop・fix-loop に入ったとき、adjust でテストを実行する前 |
| `references/review-common.md` | review に入ったとき、fix-loop で再レビューの単位を始める前 |
| `references/e2e.md` | E2E を実行する単位を始める前 |
| `references/failure-records.md` | 失敗の記録を書く前、intent-sync の取り込み先分岐の前、finalize で記録を写す・一覧する前 |
| `references/outcome-sync.md` | `/codiel:run` の起動時(チェックリスト1) |
| `references/stop-cleanup.md` | `codiel-state stop` を呼ぶ前 |
| `references/undecided.md` | 作業者が `result: undecided` か `result: declined` で返したとき、自分で作業中に `undecided` に当たったとき |
| `references/resume.md` | run を再開するとき |
| `<plugin-root>/references/output-language.md` | run の文書・投稿・コミットメッセージを最初に書く前。再開時と compaction 後は、作業を続ける前に読み直す |
| `<plugin-root>/references/intent-format.md` の「v2 と v1 の読み方」 | intent 文書の `intent` が `v2` か `v1` の run で、intent 文書を読む前。再開時と compaction 後は、作業を続ける前に読み直す |
| `references/advisor.md` | 手順がアドバイザーサブエージェントへの相談を指示したとき |
| `<plugin-root>/references/services/ticket-<ticket>.md` | 課題の操作を見出しの名前で呼ぶ手順に入る前。`<ticket>` は `state.ticket`(state がまだ無い intent フェーズでは §0 手順3の値) |
| `<plugin-root>/references/services/vcs-<vcs>.md` | push・PR・コメントの投稿・マージ・結末の同期を見出しの名前で呼ぶ手順に入る前。`<vcs>` は `state.vcs`(結末の同期では対象の run の `state.vcs`) |

手順ファイルは次の4時点で読む。

1. フェーズ開始時: `start-phase` の直後(test-spec は `start-phase` の前、adjust は `adjust-start` の前、finalize は adjust 完了後で、`adjustEnabled` が false の run では triage の完了後)。
2. 共有手順を使う直前: 上表の条件に入ったとき。
3. 再開時: `references/resume.md` を読み、待ちの処理ややり直しより前に `codiel-state get --slug <slug>` で state を確認し、`status` が `in_progress` または `awaiting_human` の全フェーズの手順ファイル(test-spec・dev-plan は `phase-test-spec.md`、state に `adjust` があれば `adjust.md`、adjust が `passed`、または `adjustEnabled` が false で triage が `passed` の run で、finalize 未完了なら `phase-finalize.md`)とそれらが使う共有手順とサービスのファイルを読む。
4. compaction 後(会話の先頭が要約で始まるとき): 次の順で読み直す。
   1. このスキルの本文を Read し直す。
   2. 要約から slug を取って `codiel-state get --slug <slug>` を呼ぶ。slug が無ければ `codiel-state get --active` のうち `status` が `active` または `awaiting_human` の run を使う(0件か2件以上なら人に確認する)。
   3. 時点3と同じ範囲の手順ファイルを読む。
   4. state に `adjust` があるときは、`resume` を呼ばず、`adjust.md` の「途中で切れたとき」に従う。
   5. 他のスキルは、そのスキルを使う手順に入ったときに読む。

state の `waits` が空であるフェーズの境目では、新しいセッションへ移って `/codiel:run`(`references/resume.md`)で再開してよい。

### 2.1 成果物コミット規約

- 文書系フェーズ(intent・discuss・design・test-spec・dev-plan・intent-sync)の単位では git 操作をせず、ゲート通過直後にオーケストレーターがそのフェーズの成果物の文書だけを次の形でコミットする。文書のフェーズを通した後から次のフェーズの `start-phase` までにコミットしてよいのは、run の文書・テスト仕様・intent 文書・持続層の文書・設計資料(`basicDesignDir` の下を含む)だけである。ほかのファイルを含めると `start-phase` が失敗する。
  ```
  git add <成果物パス>
  git commit -m "codiel(<phase>): <要約> (<slug>)"
  ```
  - discuss は `complete-phase` の直前にコミットする(`facilitating-design-discussions` のチェックリスト9)。design の再協議で直した `discussion.md` と intent 文書は、`design.md` と同じコミットに含める。intent は §1 と `capturing-intent` に従う。test-spec と dev-plan は各ゲート通過直後にそれぞれの成果物の文書をコミットしてよい。
- workflow フェーズでオーケストレーターが行うコミット(intent の `status` の更新、サブのブランチの取り込み)は、`references/phase-workflow.md` に従う。
- コード系フェーズ(workflow・test-code・implement・test-loop・fix-loop)では、作業者(オーケストレーター自身の場合を含む)が作業ブランチ(並列は worktree ブランチ、直列は run ブランチ)にコミットする。オーケストレーターが別に行うコミットは worktree の `git merge --no-ff`、E2E レポートのコミット(`references/e2e.md`)、および下の確認義務の補完コミットに限る。`pass-gate` は通した時点の HEAD を `passedHead` に記録するので、コード系フェーズの成果物と E2E レポートは `pass-gate` の前にコミットしておく。run と無関係なファイル(会話記録など)は run ブランチへコミットしない。`pass-gate` 後は次の `start-phase` までコミットしない(`start-phase` が `passedHead` と HEAD の一致を検査する)。adjust の間のコミットは、`adjust-end` が記録を今の HEAD に合わせるので、この制限を受けない。
- `agenda.md`・`discussion.md`・`design.md`・`dev-plan.md` は `<repoRoot>/<runsDir>/<slug>/` に置き、契約の入出力にはその絶対パスを渡す。戻したフェーズは同じパスを上書きし、前の文書は `git log -p -- <runsDir>/<slug>/<ファイル名>` で読む。
- 持続層の文書(`docs/intents/domains/`・`docs/intents/design/`)は、intent-sync で書き換える。ほかの時点で書いてよいのは、オーケストレーターが次のどれかを行うときだけである。
  - fix-loop で、これらの文書を指す所見を直す。
  - finalize で、領域ファイルの `## 失敗の記録` と `## 見送った所見` に記録する。
  - adjust で、人が求めた変更をする。
- `.codiel/runs/` 配下(`state.json`・`steps/`・`waits/`・`reports/`)と、`reports/` に Write で書く投稿本文(`pr-body.md`・`review-post-<m>.md` など)はコミットしない。報告ファイル(`report.md`・`test-run-<n>.md` など)は `references/delegation-env.md` の表の置き場にオーケストレーターが書く。
- 確認義務: `pr` フェーズを始める前に `git status --short` を確認する。
  - run の成果物(作業者の変更、run 文書、intent、E2E レポートの `results.json` と md)が未コミットなら `pr` を開始せず、E2E レポートは自分でコミットし、他は委譲先の続きを起こしてコミットさせる(起こせないときと自分で作業した単位は自分でコミットする)。
  - それ以外(`.codiel/config.json`・`.gitignore`・`CLAUDE.md`・利用者ファイル・判別不能なファイル)は run の外のファイルとしてコミットも退避もせず、残したまま `pr` を開始する。残ったファイルは finalize の結果レポートに一覧する。

### 2.4 共通

- フェーズ途中のユーザー確認は `mark-ask` で `awaiting_human` にしてから行い、回答後に `resume` する。
  ```
  codiel-run codiel-state.mjs mark-ask <phase> --slug <slug>
  codiel-run codiel-state.mjs resume --slug <slug>
  ```
  `mark-ask` が受け付けるのは `in_progress` または `awaiting_human` のフェーズと、`pending` の finalize である。次のフェーズが `pending` の合間で確認するときは、先に次のフェーズを `start-phase` してから `mark-ask` する。委譲の待ちが1件でも残る間は、`awaiting_human` で `guard-write` のフェーズ制御が外れるため、どのフェーズにも `mark-ask` を呼ばない。
- `mark-ask` の後の AskUserQuestion には、続ける答えのほかに「中止」を入れる。「中止」が選ばれたら、`resume` を呼ばず、`references/stop-cleanup.md` を経て `stop --slug <slug> --reason ask-aborted` で止める。手順が「中止」に固有の動きを定めているときは、それに従う。
- run の途中でユーザーから受けた発言は、次のとおり分ける。
  - 待っている問い(AskUserQuestion)への答えは、問いを出した手順に従って扱う。
  - 進み具合の質問と「続けて」のような指示には、`adjust-start` を呼ばずに答える。
  - 待っている問いへの答えでなく、run の成果物か進め方を変える要望は、adjust への割り込みの合図である。`references/adjust.md` を読み、「入り方」に従って adjust に入る。
  - 答えと合図のどちらか決められないときは、`mark-ask` を挟まずに AskUserQuestion だけで、「待っている問いへの答えとして扱う」「adjust で扱う」を聞く。割り込みの前の状態を変えないためである。
- 割り込みで足された要望は、`references/adjust.md` の「要望の反映」に従って adjust の中で反映し終え、割り込む前の続きから再開する。`## TOBE` が変わる要望でも、intent フェーズからやり直さない。
- `codiel-state stop` を呼ぶすべての場面では、先に `references/stop-cleanup.md` を読んで待ち・E2E レポート・worktree の後片付けと完了報告の一覧を行う。

### 2.5 判断の記録

成果物か run の進め方が変わる選択を人に聞かずに決めたら、その直後に `.codiel/runs/<slug>/reports/decisions.md` へ次の1行を追記する(無ければ先頭行 `# 判断の記録(<slug>)` で作成。コミットしない)。

```
| <フェーズ> | <問い> | <選んだ案> | <理由> | <取り消し方> |
```

- `<取り消し方>` は、取り消しに手順がいらなければ「なし」にする。
- slug が決まる前の判断は、`init` の直後に書く。
- レビューの指摘と所見の採否や、`reports/fix-decisions.md` の修正判断のように、別の記録の置き場が決まっている判断は、その記録にだけ書く。

## 3. 作業の単位と契約

各フェーズの作業は単位に分けて契約を作る。委譲するかと委譲先はセッションの運用方針に従う(依頼文の前後に運用方針の項目を足してよい)。

- オーケストレーターは、委譲先だけが使うスキルの本文と観点ファイルを読まず、契約にパスだけを書く(`Glob` か `ls` でファイル名を確かめる)。例外は、自分でその単位を作業するときと、軽量の経路(`scale: light`)の仕様のディレクトリの同定で `writing-test-specs` の ID と作る仕様の規則のセクション(`## 仕様のディレクトリの ID と置き場`・`## 画面名の決め方と作る仕様の規則`)だけを読むときと、design で新しい画面の名前を決めるために `## 画面名の決め方と作る仕様の規則` だけを読むときである。
- 自分で作業するときも契約の書いてよい範囲と報告を守る(書いてよい範囲は単位の作業だけに適用し、前後の `codiel-state`・マージ・自分のテスト実行には適用しない)。
- プロジェクトの test コマンドと `units/` の仕様のディレクトリのテストはオーケストレーターが自分で実行し、`e2e/` の実行は仕様のディレクトリごとの単位にする。

### 作業の契約

パスは解決済みの絶対パスで書き、`<>` は実際の値に置き換える。

```
- 作業内容: <この単位の作業内容>
- 任せる判断: <作業者が材料から決めてよい判断と材料のパス。無ければ「なし」>

## 読むスキル
- <plugin-root>/skills/<スキル名>/SKILL.md

## 観点ファイル
- <plugin-root>/skills/<スキル名>/references/<観点>.md(無ければ「なし」)

## 入力ファイル
- <入力ファイルのパス>

## 出力ファイル
- <出力ファイルのパス>

## 前提
- diff の範囲: <レビューの単位(implement・review・再レビュー)だけ書く。review と再レビューは `codiel-state get --slug <slug>` の `baseBranch` と `branch` による `<baseBranch>...<branch>`。`baseBranch` が無ければ `capturing-intent` の手順1で解決した値。implement は `references/phase-implement.md` の範囲>
- ARCHITECTURE: <レビューの単位(implement・review・再レビュー)だけ書く。§0 で解決した絶対パス。無ければ「なし」>
- 実行モード: <mapped | unscoped>
- testsDir: <§0 で得た値>
- 出力の言語: <`<plugin-root>/references/output-language.md` で決めた言語のコード>。書くものと読むものの言語は、`<plugin-root>/references/output-language.md` に従う
- intent の書式: <渡す intent 文書ごとの、frontmatter の `intent` の値>。`v2` か `v1` の文書があるときだけ「<その文書>の `## ASIS`・`## TOBE`・`### 変えない振る舞い` は、`<plugin-root>/references/intent-format.md` の「v2 と v1 の読み方」の対応で読む」を続けて書く
- 担当タグ: <担当するタグ。ドメインに紐づかない単位では「なし」>
- 担当範囲: <mapped で担当タグがドメインマップのキーにあるときはその glob 配列、それ以外は「なし」>

## 書いてよい範囲
<単位の種類ごとの条項(下の一覧)>

## 完了の条件
<コード系フェーズの成果物を書く単位: 変更を作業ブランチ(並列は worktree ブランチ、直列は run ブランチ)にコミット済み。テスト実行・文書系・読み取りだけの単位: git 操作をしない>

## 返し方
- 報告の1行目に `result: done`・`result: undecided`・`result: declined` のどれかを書く。
- `undecided` には理由(判断が要るなら問いと選択肢の材料)を、`declined` には理由を添える。
- 修正の単位で回帰が収束せず止めたときは `result: done` とし、残った失敗を報告に書く。
```

書いてよい範囲にはすべての単位共通の「`docs/intents/` の文書は書き換えず、変更が要るときはオーケストレーターへ報告する」に加え、種類ごとの条項を入れる。

- 読み取りだけの単位: ファイルを変更せず報告だけを返す(レビュー所見や NG テストは `result: done` で返す)。
- test-spec: `<testsDir>/<仕様のディレクトリ>/` の `spec.md` と `cases.md` に限る。
- test-code: 担当する仕様のディレクトリの ID と `spec.md`・`cases.md` のパスを明記し、テストコードの配置と `spec.md` の frontmatter `tests` へのパス追加だけに限り、`spec.md` の本文と `parallel`・`cases.md`・プロダクトコードは書き換えない。
- implement・test-loop・fix-loop: テストと `<testsDir>/**`(`spec.md`・`cases.md`)は書き換えない(test-loop の `broken` の修正と fix-loop の、`set-test-edit` 中を除く)。

観点ファイルの選び方・再レビュー・完了確認は次のとおりとする。

- 実装・修正の単位: 変更対象と内容に合うファイルを `<plugin-root>/skills/implementing/references/` から選ぶ(`mapped` でタグと同名のファイルがあれば含める。手順ファイルの `worktree.md`・`e2e.md`・`fix-mode.md` は選ばない)。review・再レビューは `references/review-common.md` に従う。
- 再レビュー: 契約に `fixing-review-findings` の「反論済み一覧」を載せない。返った所見のうち反論済み一覧と同じ指摘は、反論を覆す新根拠が無い限り `review-<m>.md` に書く前に除き、件数と要約だけを `review-<m>.md` の先頭段落に記録する。不採用にした medium・low と同じ指摘が medium・low で返ったときは、除かずに記録を引き継いで書く(`review-common.md` に従う)。
- 成果物の確認: 作業完了後、成果物ファイルが存在し空でないことを確かめてからゲートへ進む。
- 作業者が `result: undecided` か `result: declined` で返したとき(任せない判断・範囲外の判断・食い違いや必須項目の欠落など)、または自分で作業中に同じ場面に当たったときは、`references/undecided.md` を読んで扱う。

### 委譲したときの扱い

run がある間のバックグラウンド委譲は次の順で扱う(run が無い `capturing-intent` の現状調査や単独の `/codiel:test` では記録せず、active な run があるときの単独 `/codiel:test` は `adhoc-` で始まる `id` で記録する)。

- Agent ツールの起動成功を確かめてから、`codiel-state wait-add --slug <slug> --id <id> --purpose <1文> --task-id <返った ID>` を呼ぶ。`id` は `<フェーズ>-<要素>-<回>`(英小文字と数字以外は小文字ハイフン化し連続ハイフンを1つにまとめる。100文字以下、`waits` の中で一意、やり直し・修正ラウンド・巡ごとに回を上げる)とする。
- 並列の委譲は同じ応答でまとめて起動し、`wait-add` は1件ずつ直列に呼ぶ(state にロックが無いため `codiel-state` を並列の Bash で呼ばない)。
- 待つ間に自分が書く文書や、`references/delegation-env.md` が許す自分のテスト実行があれば進め、無ければターンを終えて通知を待つ。並列グループは全件の待ちが消えてからマージ・一括実行・`pass-gate` へ進む(報告の書き写しなど要素単位の作業は個別に進めてよい)。
- 完了通知を受けたら、次の操作より先に返答全文を要約せず `.codiel/runs/<slug>/waits/<id>.md` に書き、続けて `references/delegation-env.md` の報告の置き場に書いてから `codiel-state wait-done --slug <slug> --id <id>` を呼ぶ(`review-<m>.md` のように複数返答を統合する報告は、各返答の `waits/<id>.md` と `wait-done` を終えて全待ちが消えてから書く)。
- 起動失敗・異常終了・空返答・成果物の不在や空のときは、新しい回の `id` で1回だけ出し直し、2回目も同じなら、`references/advisor.md` に従って相談し、「記録に無いので人に回す」が返ったときだけ、待ちがすべて消えてから(§2.4)、`mark-ask <phase> --slug <slug>` の後に人に確認する(既に登録した待ちで返答が無いものはその旨を `waits/<id>.md` に書いて `wait-done --id <id>` で消してから出し直す)。

## 4. ドメインに紐づく単位

実行モードが `mapped` のとき、implement・test-loop・fix-loop の3フェーズでドメインに紐づく単位の契約に、担当タグと担当範囲(§0 のドメインマップの該当キーの glob 配列、キーが無ければ「なし」)を書く。タグから別名は作らない。担当範囲を守るのは担当自身であり、範囲の外の変更は後の test-loop と review で見つける。
