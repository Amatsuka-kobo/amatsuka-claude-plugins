# Codiel 👀🌿

ユーザーの要望を聞き取って固定した intent(意図)を起点に、設計・開発・PR起票・レビューまでを
一気通貫で行うオーケストレーターです。

## 動作要件

フックとスクリプトは Node.js で動作します。`node` が PATH 上にあり、バージョンが 22 以上である必要があります。

Claude Code 本体はネイティブバイナリで配布され Node.js を同梱しないため、未導入の場合は別途インストールしてください。

## コマンド

### `/codiel:init`

対象プロジェクトに Codiel ハーネスを初期化します。対話で保護パスを聞き取り、
`.codiel/config.json`(testsDir・runsDir・Raguel の設定)と `.gitignore` の Codiel 用の行、
`CLAUDE.md` の `## Codiel` セクション(置き場の地図と運用の規律)、
`.codiel/` 配下のディレクトリを用意します。`.gitignore` に足す行は差分を示して承認を得てから書きます。
既存ファイルへの変更は不足分の追記を基本とし、次の 3 つだけを承認を得てから行うため、再実行は安全です。

- `## Codiel` セクションが同梱の文面と違うときの置き換え
- 旧セクション「## Codiel ハーネス運用ルール」の取り除き
- 以前の版が置いた `.claude/rules/codiel.md` の削除。`## Codiel` セクションが同梱の文面と一致しているときだけ聞きます

内部では `initializing-harness` スキルの手順に従います。

Codiel は単体で完結します。技術スタック・ディレクトリ構成・禁止事項・変更時の追随といった、より豊かな
前提をプロジェクトに持たせたい場合は、ARCHITECTURE を専門に扱う metatron の併用を
検討してください。ARCHITECTURE は metatron の資産で、読み方と更新の仕方は metatron が伝えます。
Codiel が使うのは、ARCHITECTURE のドメインマップ(ドメインごとの境界の判定に使う)と、review で
ARCHITECTURE と実装の食い違いを見ることの 2 つだけです。読むのはリポジトリのルートの `ARCHITECTURE.md` だけです。
metatron 0.6 までのように `docs/ARCHITECTURE.md` などに置いたままだとドメインマップを読めず、ドメインの境界の判定が働きません。
metatron を併用するときは 0.7.0 以上と組で使い、`/metatron:update` で文書をルートへ移してください。

Codiel は `docs/intents/domains/` に持続層を持ちます。領域ごとに 1 ファイルで、intent をまたいで効き続ける
意図的な制約と、run で起きた失敗の記録を蓄積します。intent-sync は、今回の run の変更で古くなった
目的・意図的な制約・非ゴール・失敗の記録を洗い出し、記述ごとに改訂か削除の案を示します。承認された案だけを
書き、追加の取り込みと同じコミットに入れます。改訂・削除した記述の見出しは領域ファイルの `## 由来` に残り、
古い文面は git の履歴で読めます。箇条書きへの移行を断ったセクションには、次の run が同じ案を出しません。run が触れない領域は見直しません。

Codiel は `docs/intents/design/` にも持続層を持ちます。run で決まった設計を、データモデル(`data-model.md`)・API 一覧(`api.md`)・画面遷移(`screen-flow.md`)・システム構成(`architecture.md`)・シーケンス(`sequence.md`)・非機能要件(`nfr.md`)の種別ごとに 1 ファイルで残します。intent-sync でオーケストレーターが run の差分から今の姿を書き、図は Mermaid で描き、ゲートを通った直後にコミットします。ファイルは、その種別に当たる変更を初めて含んだ run で作られ、当たる変更を含まない run では更新されません。

`basicDesignDir` の下に成果物が既にあるプロジェクトでは、置き場がその側に切り替わります。`.codiel/config.json` の `basicDesignDir`(無ければ `docs/design`)の下にファイルが 1 つでもあれば、intent-sync は種別ごとの成果物を編集して更新し、成果物が無い種別は `basicDesignDir` の側に、同じ種別の形式で新しく作ります。その場合、`docs/intents/design/` には書きません。基本設計の成果物を別の場所に置いているときは、`basicDesignDir` に repoRoot からの相対パスを書いてください。

GitHub と連携する run では、Codiel が対応する Issue と PR にラベル `codiel` を付けます。ラベルは `/codiel:init`、intent の確定時、pr フェーズの push の前のどこかで、承認を得て作ります。Issue 番号から始めた run では、ラベルがあれば Issue に聞かずに付けます。run の中の PR は `gh pr create --label codiel` で作り、ラベルの無い PR の作成と GitHub MCP での PR の作成は hooks が拒否します。pr フェーズでラベルが無ければ、作るか、自分で用意してから続けるか、run を中止するかを聞き、Codiel の手順にラベルの無いまま PR を作る道はありません。`gh api`・`curl`・hub などで PR を作る操作は、ラベルを付けられないので run の中では拒否します。後続の作業として triage で起票する Issue には付けません。

run で起きた失敗は、領域ファイルの `## 失敗の記録` に残します。記録するのは、Raguel の STOP を妥当と裁定したとき、
完了後に不具合を incident として申告したとき、review で設計時に想定していなかった漏れが見つかったときです。
記録はまず git に入らない手元のファイル(`.codiel/runs/<slug>/reports/failure-records.md`)に書き、
intent-sync と finalize で領域ファイルへ写してコミットします。写す領域が決まらない記録は手元に残り、
結果レポートに一覧されます。

fix-loop で採った修正判断は、intent 文書の `## 合意済み事項` に 1 行ずつ残します。

1.1.3 で、ADR 候補と GOTCHAS 候補を廃止しました。1.1.2 以前から使っているプロジェクトでは、次の点に注意してください。

- `/codiel:init` をもう一度実行し、`CLAUDE.md` の `## Codiel` を新しい文面に更新してください。
- 環境変数 `AMATSUKA_METATRON_ENABLE_ADR` と `AMATSUKA_METATRON_ENABLE_GOTCHAS` は読まれません。
- 領域ファイルに残る `## GOTCHAS 候補` と、手元の `reports/gotcha-candidates.md`・`reports/adr-candidates.md` は
  読まれません。残したい記録は、手で `## 失敗の記録` へ移してください。書式は `references/intent-format.md` の
  「持続層」にあります。
- 領域ファイルの制約のキーは `constraint`・`reason`・`sourceIntent` になりました。日本語のキーで書かれた
  既存の制約と、`[ADR 候補]` の印が付いた制約は、そのまま通常の制約として読まれます。

### `/codiel:run [--workflow] [<Issue番号> | <IssueのURL> | <intentパス> | <やりたいこと>]`

引数を省略するとユーザーへの聞き取りから、Issue 番号または Issue の URL(github モードと、local モードの同じリポジトリの URL だけ)を渡すと Issue の内容を intent の原文の
入力として、intent 文書のパスを渡すとその内容から、やりたいことを文で渡すとその文を原文として聞き取りから、それぞれ run を開始・再開します。未完了の
run があれば自動的に再開します。人の確認を待って `awaiting_human` になっている run も未完了に含みます。内部では `orchestrating-runs` スキルの手順に従い、
以下のフェーズを順に進めます(各フェーズは Raguel MCP のゲートを通過して初めて次に進みます)。

```
[intent]        TOBE を聞き取り ASIS(現状調査)と突き合わせ、intent 文書
                 docs/intents/<slug>.md に確定(連携モード github/local は
                 このフェーズより前に判定) ▶ Raguel: evaluate_decision
[discuss]        論点リストを基にユーザーとディスカッションし、設計方針・スコープを合意
                 (合意は discussion.md に記録。軽量な run では skip。Raguel ゲートなし)
[workflow]       `--workflow` の run だけで進める。親 intent を分けたサブ intent ごとに、design から
                 サブ PR までを Workflow で並列に進め、レビューと修正の後に親ブランチへ入れる
                 (標準の run では skip。`--workflow` の run では、下の design から implement までを
                 skip する)                                    ▶ Raguel: evaluate_code
[design]         設計書 design.md を執筆し、ユーザーとウォークスルー(軽量な run では skip。
                 新しい画面があれば候補から名前を決める)      ▶ Raguel: evaluate_design
[test-spec ∥ dev-plan]  並列: テスト仕様(spec.md/cases.md)作成・更新 / 開発手順書作成
                 (test-spec は全仕様が揃った後、ゲートの前に 1 回だけレビューし、採った指摘を直す)
                                                                ▶ Raguel: evaluate_plan ×2
[test-code]      仕様のディレクトリごとに worktree でテストコードを実装より先に書き、
                 失敗すること(Red)を確認してから run ブランチへマージ。全ディレクトリのマージ後に、
                 差分のレビューを 1 回だけ行い、採った指摘を直す
                                                                ▶ Raguel: evaluate_code
[implement]      依存の無い開発ステップを wave(worktree の並列グループ)ごとに実装し、
                 通すテスト(ユニットと E2E)を Green にする  ▶ Raguel: evaluate_code
[test-loop]      記録された全テストと test コマンドの回帰を確認し、NG を修正、全件 green まで反復
                 (broken の疑いがあるテストは人の確認後に直す)
                                                                ▶ Raguel: evaluate_code(修正の都度)
[intent-sync]    承認済みの受け入れ基準の変更と、途中で追記された原文を派生文へ反映。持続層と設計資料を更新
                                                                ▶ Raguel: evaluate_design
[pr]             github: `codiel` ラベル付きで PR 作成(pr フェーズで test-loop が passed であることを hooks が検証) / local: 記録だけで終える
[review]         application(画面・API・スキーマ・インフラの変更があるとき)+ 毎回選ぶ doc/security を並列
                 にレビュー(どれにも当たらない変更パスがあるときだけ generic を足す)、所見を統合
                 (github は PR にも投稿、local は投稿しない)
[fix-loop]       全所見の採否を決め、採用した所見を重大度によらず直す → 回帰テスト → 再レビュー。
                 採用した所見がすべて直り、採否が未決の critical・high が無くなるまで反復
                 (所見が 0 件なら skip)                         ▶ Raguel: evaluate_code(修正の都度)
[triage]         fix-loop で不採用にした medium/low の指摘をユーザーに提示し、指示のもと
                 github はフォローアップ Issue を起票、local は intent 草案を書く
                 (Auto Ask が有効で、全所見を Jev が決めたときは、人に聞かずに起票)
[adjust]         人と AI が run の規則に縛られずに会話し、修正や Issue の起票をする。終えるときは
                 AI がやり直すフェーズを提案し、人が決める。Auto Ask が有効でも必ず人を待つ
[finalize]       intent の原文(`## ASIS`/`## TOBE`)の要望ごとに達成/未達/要確認/持ち越しを報告し、
                 持ち越しを除いてすべて達成のときだけ intent の status を done にして run を終了
                 (以後 PR のマージ/クローズを検知して自動で outcome を記録)
```

Issue 番号を渡した場合、本文に `<!-- intent:v2 -->` を持つ Issue は確定済みの intent として、
`<!-- intent:v1 -->` を持つ Issue は聞き直しが要る intent として取り込みます。マーカーが無い
Issue は本文を原文としてそのまま記録します。

Claude が自分の判断で `/codiel:run` を起動し、依頼が README や設計書のような文書の作成・編集だけのときは、
state もブランチも作らずに抜け、run の外で文書を直します。指示書(`CLAUDE.md`・`SKILL.md` など)と intent 文書は
文書に含めません。ユーザーが `/codiel:run` を入力したとき、Codiel や run を使うよう言葉で頼んだとき、
Issue 番号・URL・intent パス・`--workflow` を渡したときは、文書だけの依頼でも run を進めます。

intent の承認では、ドラフトを先にファイルへ書き、会話には目的・要求・受け入れ基準の要点を1行ずつと
ファイルのパスだけを示します。全文はファイルを開いて読めます。承認は選択肢で答え、中止するとこのセッションで
新しく作ったドラフトを消します。既にある intent 文書から始めたときは、承認まで元のファイルを書き換えません。

discuss では、論点ごとに背景・選択肢の比較表・推奨案と理由を本文に示してから質問します。最初の進め方の問いで
「すべて推奨案で進める」を選んだときは、論点の一覧(背景と推奨案と理由)だけを示します。決まった方針は「論点・決定・理由」の表と
未決の論点の箇条書きで示します。design のウォークスルーでは、方針で決めた事柄を同じ列の表で示し、
変更対象やリスクなどは1行ずつの箇条書きで示します。

#### 止まった run の再開(`reopen`)

1つの run は `.codiel/runs/<slug>/state.json` を1つだけ持ちます。1.2 までの try(`try-<n>/`)は廃止しました。再開できるのは、`stopped` の run と、finalize の後で PR の結末を待つ `awaiting_outcome` の run です。止まった run には `/codiel:run` が `codiel-state reopen` を呼び、同じ state のまま戻り先のフェーズから再開します。`awaiting_outcome` の run は、PR が開いている間(local モードでは run ブランチが取り込まれていない間)だけ、adjust に戻します。`completed` と `rejected` の run は、新しい slug の intent で始めてください。例外は、intent だけを残して終えた run です。同じ intent から本来の run を始められます。

- フェーズを戻すと、戻す前の state と戻したフェーズの記録は `rewinds/<m>/` へ移り、`reports/` のファイルの番号は続きから数えます。
- 戻した後は、戻した時点の HEAD を起点にします。ブランチに残ったコードは評価し直しません。残ったコードには、adjust で直したコードと、Raguel が STOP を出したコードも含みます。STOP の後の再開には人の承認が要ります。
- 人の裁定が無い STOP や ASK があるフェーズを戻すときは、人の承認を求めます。
- 長く置いた `stopped` の run は、Raguel の記録の掃除で戻さないフェーズの評価が消え、`intent` からしか再開できないことがあります。

#### adjust フェーズ

adjust は、triage の後に置いたフェーズです。run の規則に縛られずに人と AI が会話し、修正と Issue の起票ができます。人が終わりを告げるまで待ちます。Auto Ask が有効でも、adjust は必ず人を待ちます。

- 修正は `codiel(adjust): <要約> (<slug>)` でコミットします。adjust の間は、`git push` と PR の作成を hook が拒みます。
- adjust の途中で `stop` した run があるうちは、hook がプロジェクト全体の push と PR の作成を拒み、別の run も始められません。adjust で入れたコミットを、`adjust-end` の検査の前に出させないためです。AI はこの拒否を受けると、自分で再開せずに人へ伝えます。
  - 解除するには、その run の intent のパスで `/codiel:run` を実行して再開し(戻り先は人が決めます)、`adjust-end` で adjust を終えます。adjust の途中でもう一度 `stop` すると、同じ拒否に戻ります。
  - 再開せずに捨てるときは、`codiel-state reopen --slug <slug> --to <adjust 以外のフェーズ>` の後に `stop` で止めます。adjust で入れたコミットの印(`adjustBaseHead`)が消えます。
  - 進行中の run が別にあると再開できないので、先にその run を止めます。止めた adjust の run が2つ以上あるときは、1つずつ上のどちらかで片付けます。
  - state.json を読めない run も、止めた adjust の run かを確かめられないので同じに扱います。その run の state を直すか、run のディレクトリを片付けるまで拒みます。
  - run ブランチを消していると再開できません。`git switch -c codiel/<slug> <ブランチを消す前のコミット>` で作り直してから再開します。
- どのフェーズの途中でも、待っている問いへの答えでない発言で adjust に割り込めます。対象は、run の成果物か進め方を変える要望です。進み具合の質問や「続けて」は、割り込みに当たりません。答えか割り込みか迷うときは、どちらとして扱うかを聞きます。合図はスキルの文面で見分けるので、答えと取り違えたときは adjust に入りません。
- 割り込みで足した要望は、intent の原文の末尾へ追記します。作業中のフェーズか人の確認を待っている間の割り込みは、adjust の間にコミットします。フェーズの間の割り込みは、`continue` で戻るときだけ、コミットせずに残して次のフェーズの `start-phase` の後にコミットし、フェーズ名で戻すときは `adjust-end` の前にコミットします。test-spec と dev-plan の一方だけが passed のときも、フェーズの間と同じです。Raguel の ASK を待っている間の割り込みは、追記を書かずに控えます。`continue` なら裁定の後に、フェーズ名なら戻り先の `start-phase` の後に、戻り先が intent なら intent の書き込みに含めて書きます。詳細は `skills/orchestrating-runs/references/adjust.md` の「原文の追記」にあります。
- 終えるときは、変えたものから成果物が古くなった最も早いフェーズを、AI が戻り先として提案します。人が決めると、`adjust-end` がそのフェーズを戻します。変えたものが会話と Issue の起票だけなら、そのまま続けます。
- PR 待ちから adjust に戻ったときは、直した後に finalize をやり直します。

| adjust で変えたもの | 提案する戻り先 |
| --- | --- |
| intent の原文に、run に含める要望を足した | intent |
| 設計の論点・設計書 | discuss・design |
| サブ intent の分け方(Workflow モード) | workflow |
| テスト仕様・開発手順書 | test-spec・dev-plan |
| テストのコード | test-code |
| 製品のコード | test-loop |
| Workflow モードの親で、マージ済みのサブの成果物 | test-loop |
| 持続層の文書 | intent-sync |
| run の外の文書だけ(README など) | pr |
| 新しい intent 草案 | triage |
| run に含めない原文の追記と持ち越しの注記だけ | そのまま続ける |
| 会話と Issue の起票だけ | そのまま続ける |

実装フェーズでは、依存関係の無い開発ステップを worktree(`.codiel/worktrees/` 配下の一時ディレクトリ)
に分けて並列に進めます。ステップはレビューを終えたものから run ブランチへマージされ、
`.codiel/worktrees/` の中身はマージ後または run の終了時に削除されます(`.git/info/exclude` に
追加されるため、通常の `git status` には現れません)。

委譲の待ちが無いフェーズの境目(state の `waits` が空のとき)では、新しいセッションへ移って構いません。移った先で `/codiel:run` を実行すると、未完了の run が再開手順に従って続きます。長い run でセッションの文脈が膨らんだときに、この切り替えで消費を抑えられます。

テストの仕様(`spec.md`・`cases.md`)は、`.codiel/config.json` の `testsDir`(既定は `docs/codiel/tests`)配下に
機能単位で永続します。テストコードの置き場はプロジェクトの規約に従って決まり、置いたパスは各 `spec.md`
の `tests` に記録されます。run の文書(`agenda.md`・`discussion.md`・`design.md`・`dev-plan.md`)は
`runsDir`(既定は `docs/codiel/runs`)の `<slug>/` に置きます。`testsDir` と `runsDir` を書き換えるのは
run が active でないときにしてください(run の途中で変えると、進行中の作業の単位が使う値と食い違います)。
値を書き換えると `.gitignore` の E2E の行が合わなくなり、`/codiel:run` が止まります。そのときは
`/codiel:init` をやり直すと新しい行が足されます。古い行は残るので、消すかどうかは利用者が決めてください。

E2E のテストは実行のたびに、仕様のディレクトリの `reports/` へ `results.json` と、成功なら `summary.md`、
失敗なら `failure.md` を置きます(frontend は各ケースの最後の画面の画像も残します)。途中でパスした実行と、
実装の前に Red を確かめた実行のレポートは、finalize で消えます。

### Workflow モード(`--workflow`)

`--workflow` を付けると、1つの要望(親 intent)を複数のサブ intent に分け、サブごとの作業を Claude Code の Workflow ツールで並列に進めます。人の作業で1日を超えそうな要望を、独立して閉じられる単位に分けて進めるときに使います。`--workflow` を付けない run は、1.1 と同じに動きます。

| 呼び出し | 動き |
| --- | --- |
| `/codiel:run --workflow` | 親 intent を聞き取り、サブ intent への分解の案を示します。親とサブのドラフトをファイルに書いて要点とパスを示し、まとめて承認すると run を始めます |
| `/codiel:run --workflow <親 intent のパス>` | 既にある親 intent と、それを `parent` に指定したサブ intent から始めます。サブ intent が無ければ、分解の案から進めます |
| `/codiel:run --workflow <親 Issue の番号>` | 親 Issue と、その Sub-issues を取り込んで、親 intent とサブ intent を作ります。github モードだけで使えます。Sub-issues が無いときは、標準の run を案内して終えます |

run は親 intent に1つだけ作られ、親ブランチ `codiel/<親の slug>` で進みます。サブ intent は、サブごとのブランチと worktree で次のように進みます。

1. 依存先がすべて親ブランチに入ったサブを、1体のエージェントが design から pr フェーズまで進めます。github モードではサブ PR を作り、local モードでは作りません。依存の無いサブは、同時に進みます。
2. サブごとに、観点のレビューと修正を繰り返します。全所見の採否を決め、採用した所見がすべて直り、採否が未決の critical・high が無くなったら終わります。
3. レビューを終えたサブを、1件ずつ親ブランチへ入れます。github モードではサブ PR をマージします。
4. すべてのサブが入ったら、親ブランチで test-loop から finalize までを進めます。github モードでは、親 PR を1つ作ります。

Workflow の中のエージェントは、利用者と対話できません。確認が要るサブは止まり、ほかのサブが進んだ後にまとめて聞かれます。

github モードでは、承認の後に親 Issue とサブ Issue を起票し、Sub-issues としてつなぎます。親 Issue には `codiel` と `story`、サブ Issue には `codiel` と `subtask` のラベルを付けます。ラベルが無ければ、作るかを聞きます。

承認のときに「終える」を選ぶと、run を進めずに、親とサブの intent 文書を残して終えます。github モードでは、親 Issue とサブ Issue の起票とつなぎも行います。後から `--workflow <親 intent のパス>` で始めると Workflow モードで、`--workflow` を付けずに始めると親 intent だけの標準の run で進みます。

#### 使う前に確かめること

- Workflow ツールを使えるセッションで実行してください。使えないセッションでは、run を作らずに止まります。Workflow の実行の許可を求められたら、許可してください。
- サブの担当と修正の担当に Agent 定義を当てる運用では、その定義の `tools` に Raguel の MCP(`mcp__plugin_codiel_raguel` で始まるツール)を入れてください。入っていない定義でも動きますが、ゲートのたびにオーケストレーターが評価を引き取るので、1つのサブに何度もサイクルが要ります。書き込みか Bash を持たない定義を当てると、そのサブは失敗します。
- 運用方針のプラグイン(agent-policy など)で Agent 定義を生成しているプロジェクトでは、定義を作り直してください。agent-policy では、setup-agents をもう一度実行します。古い定義の本文が外部への操作を禁じていると、Workflow の中のエージェントが push と PR の作成を断ります。

#### 止めた run をやり直すとき

止めた Workflow の run の親 intent のパスで `/codiel:run` を実行すると、`reopen` が同じ state のまま戻り先のフェーズから、これまでと同じサブで続きを進めます。親ブランチに入っているサブは済んだものとして扱い、残りのサブを design から進めます。

- サブ intent を足したとき、サブ intent の文書を動かしたとき、`parent` を書き換えたときは、直し方を示して止まります。
- 親 PR の結果を待っている run は、PR が開いている間だけ、adjust に戻して再開できます。PR がマージか却下で決まった後に `/codiel:run` を実行すると、結果が記録されます。記録の後は、続きを新しい slug の intent で始めてください。この決まりは、標準の run にも当たります。

### git で共有するもの・しないもの

共有するのは次の置き場です。

- `.codiel/config.json`
- run の文書(`<runsDir>/<slug>/`)
- テストの仕様とテストコード(`<testsDir>/`)
- E2E のレポートの `results.json`・`summary.md`・`failure.md`

共有しないのは次の置き場です。`.gitignore` の行で外すのは `.codiel/runs/`・`.codiel/reports/` と E2E のレポートの画像などで、
`.codiel/worktrees/` は run の最初の worktree の作成時に `.git/info/exclude` へ加わります。

- `.codiel/runs/`(run ごとの state・作業の単位の brief と報告・各回のテスト結果とレビュー所見)
- `.codiel/reports/`(`/codiel:test` の単独実行のレポート)
- `.codiel/worktrees/`
- E2E のレポートの画像とフレームワークのほかの成果物

各フェーズの作業は単位に分かれ、単位ごとに委譲するかどうかはセッションの運用方針で決まります(方針が無ければ Claude Code の判断)。委譲したときは、委譲はバックグラウンドで動き、完了は通知で届きます。委譲先は報告を最終の返答で返し、オーケストレーターが返答を `.codiel/runs/<slug>/waits/<id>.md` と報告のファイルへ書きます。委譲を出すたびに待ちを state に記録するので、待つ間は stop hook が止めません。セッションを途中で終えて再開すると、`waits/<id>.md` が書かれていない委譲は失われたものとして出し直します。

### 以前の版からの移行

以前の版で `/codiel:init` を済ませたプロジェクトは、更新後の `/codiel:run` が未初期化と判定して止まります。
Raguel の設定が `.codiel/config.json` の `raguel` に無く、`.gitignore` に Codiel 用の行が無いためです。
`/codiel:init` をやり直すと、以前の版で別ファイルに書いた Raguel の設定を承認のうえで `raguel` へ移し、
移した元のファイルは承認を得て消します。`.gitignore` に足りない行も同じ機会に足されます。
`/codiel:init` の成果物は run の外のファイルなので、コミットは利用者が行ってください。

1.1 へ上げたら、`/codiel:init` をやり直してください。`CLAUDE.md` の `## Codiel` が同梱の文面と違えば差分を示して置き換えるかを聞き、GitHub のリポジトリで `codiel` ラベルが無ければ作るかを聞きます。置き換えなくても run は止まらず、設計資料も intent-sync で書かれます。ただし、run の外で作業する AI に設計資料の置き場(`docs/intents/design/`)と、それを intent-sync の外で書き換えない規則が伝わりません。

1.0.x では修正のループに 5 回の上限があり、超えると run が `awaiting_human` で止まりました。1.1 では上限を外したので、そのように止まった run は `/codiel:run` で再開すると、そのまま修正を続けます。上限が無いので、修正が収束しない run は、Raguel の `common/resubmission-loop` が前の評価と似た提出(既定で類似度 0.85 以上)を検知して ASK を返したときか、人が止めたときに止まります。前の評価の指摘のうち 1 つでも消えていれば、修正したとみなして比べません。本文がまったく同じ再提出と、前の評価の指摘が 1 つも消えていない再提出は、今までどおり比べます。

1.2 へ上げても、`--workflow` を付けない run は 1.1 と同じに動きます。1.2 で作った run を、1.1.x へ戻したプラグインで続けないでください。1.1.x は、1.2 が state に足した `workflow` のフェーズを知りません。Workflow モードの run は続けられず、標準の run でも、文書だけ残して終える操作が拒否されます。戻すときは、進行中の run を 1.2 で終えてからにしてください。

1.3 へ上げるときは、次の点に注意してください。

- 1.2 で始めた run(`.codiel/runs/<slug>/try-<n>/` に state を持つ run)は、1.3 で続けられず、hook も守りません。1.2 のうちに終えるか、1.3 の `stop` で止めてから新しい slug の intent で始めてください。1.2 の intent を使い直すときは、intent のファイル名と frontmatter の `run` を新しい slug に付け直します。
- `/codiel:run` は、`try-<n>/` を持つ `active`・`awaiting_human` の run があると、run を作らずに止まって手順を案内します。`awaiting_outcome` の古い run は止めず、PR の結末を記録するだけです。PR が開いている間も、1.3 の run を始められます。
- 止めた 1.2 の run を新しい slug で始めても、前の `codiel/<旧 slug>` のコミットと開いている PR は引き継がれません。使うときは手で取り込んでください。
- 1.2 で intent だけを残して終えた run は、1.3 で同じ intent から本来の run を始められません。slug を付け直して始めてください。
- slug に `-try-<数字>` を含められません。Raguel の run ID は `<slug>`、サブは `<slug>.s<k>`(作り直した後は `.r<m>`)、サブのブランチは `codiel/<親>--<サブ>[.r<m>]` に変わりました。コミットの件名の `try-<n>` もありません。
- `.gitignore` に要る E2E の行が変わりました(`<testsDir>/e2e/**/reports/[0-9]*-*` とその `/**`・`results.json` などの否定の行)。更新後の `/codiel:run` は、行が足りないと止まって `/codiel:init` を案内します。`/codiel:init` をやり直すと新しい行が足されます。古い行は残るので、消すかどうかは利用者が決めてください。
- 1.2 で `TYPESAFE_API_KEY` を Raguel に届けていた利用者は、更新した時点から Auto Ask が有効になります。ASK が先に Jev に回り、Jev が「このまま承認」を選ぶとゲートを通ります。切るには鍵を外してください。鍵を外すと、Jev による内容の判定も止まります。
- `CLAUDE.md` の `## Codiel` の規則が変わりました。ASK は Raguel の手順で Jev の裁定を受け、Jev を使えないときか Jev が人に回したときに人が裁定します。`/codiel:init` をやり直して差分を取り込んでください。取り込まなくても run は止まらず、run の中では Raguel の手順を優先します。`/codiel:run` が、違いがあることを1回知らせます。
- 次のものを廃止しました。PR の前のタスクレビューと `step-update` の `--review`・`--review-summary`(使うと、廃止した旨のエラーで止まります)、`sub-add --merged`、`subs --try`、carry-over フェーズ、`stop --reason intent-updated` です。run の途中の要望の追加は adjust で扱います。
- review の観点は、frontend・backend・data・infra を `application` にまとめ、`application`・`doc`・`security`・`generic` の4つにしました。

### 既知の限界

intent の承認を待つ間にセッションが終わると、`status: proposed` で `run` が空のドラフトが `docs/intents/` に
残ります。次の `/codiel:run` の聞き取りで重なる intent として見つかったときに、消すか使うかを聞きます。

`.codiel` は git のルートに置いてください。git のルートの下のディレクトリ(たとえば `app/.codiel`)に置くと、
`/codiel:init` が足す `.gitignore` の行が当たらず、`.codiel/runs/` などが `git status` に出続けます。

`.gitignore` に足す E2E の行は testsDir をエスケープせずに使います。testsDir に `#` や `!` で始まる名前、空白、
`[` などを含めると、行が意図どおりに当たりません。testsDir にはこれらを含まない名前を使ってください。

詳細は [`docs/DESIGN.md`](./docs/DESIGN.md) を参照してください(§2 に全体フロー、§3-9 に state・テスト資産モデル・
test-loop の詳細・スキル・作業の単位と契約・hooks 仕様などを記載)。Codiel は Agent 定義を同梱しません。
Codiel が決めるのは、各フェーズの作業の単位・入出力・書いてよい範囲の契約だけです。単位を委譲するか、
どの定義に委譲するかは、プロジェクトの Agent 定義やセッションの運用方針に任せます。方針が無ければ Claude Code の判断に任せ、
Codiel は既定の委譲先を持ちません。

run が active な間は、gh-utility のスキル(`issue-craft` など)から GitHub へ投稿しないでください。
投稿する本文に codiel のマーカー `<!-- codiel:generated -->` が付かないため、codiel の hook に
deny されます。intent 承認時の任意の Issue 起票は run の作成前に行うため、この制限の対象外です。

#### Workflow モードの限界

- 進行中か止めた run に、サブ intent を足せません。足すときは、別の親 intent で始めてください。
- 1体のエージェントが、1つのサブ intent を design からサブ PR まで続けて進めます。サブ intent が大きいと、エージェントの文脈が足りなくなります。分解の粒度が、1体の作業量の上限になります。
- サブの design は、利用者のウォークスルーを経ません。
- 人への確認は、Workflow が終わるまで待たされます。Workflow の実行中にセッションが切れると、返るはずだった問いは失われ、再開のときに新しいサイクルから始まります。
- サブの中止を選ぶと、親の run ごと止まります。親ブランチに入っていないサブは、`reopen` の後に design からやり直しになります。
- hook は、どのサブの担当の書き込みかを見分けません。あるサブの担当が別のサブの worktree へ書き込んでも止めず、サブ同士の境界は担当への契約だけが守ります。
- レビューの担当に当てる Agent 定義は、観点によらず1つです。観点ごとに定義を変えられません。
- 修正のループに上限が無いので、あるサブで採用した所見が新しい所見を呼び続けるか、NG のテストケースが出続けると、Workflow が終わりません。利用者が止めるまで、次のサイクルに進みません。上限を設けないのは 1.1 からの決まりです。
- 依存しないサブは同時に進むので、サブをまたいでテストが同時に走ります。ポートやデータベースを取り合うテストは、失敗することがあります。
- 親 PR のレビューは、サブ PR のレビューと範囲が重なります。
- すべてのサブを入れた後のゲートは、全サブの差分をまとめて評価します。差分の行数の規則(既定は500行)と、差分の大きさの規則(`common/max-size`)で、確認(ASK)になりやすくなります。
- Raguel の ASK と STOP を誤検知と裁定すると、ファイルの位置か値で特定できる所見は、以後このプロジェクトの評価で info に下がります。Jev の判定、証拠の無い所見(差分の行数の超過など)、設計書・計画書の評価の所見の多くは下がりません。取り消すには、Raguel の `retire_suppression` ツールに、その評価の evaluationId を渡します。抑止の記録を書き換えたり行を消したりすると、改竄とみなして抑止を使わなくなります。
- 別のセッションで、別の親 run を同時に進めることはできません。
- `.codiel` を symlink にしている環境では、サブの worktree への書き込みが、毎回確認になります。
- リモートに残ったサブのブランチは、finalize で消しません。
- サブの担当とオーケストレーターは、`cd` の後に `git` を呼ぶコマンドを使います。Claude Code は、この形のコマンドに許可の確認を出します。サブ3件の run で、67回と92回出ました。ほかの操作への確認を合わせると、1本の run で590〜730回でした。
- 同時に進めたサブが同じファイルに行を足すと、親ブランチへ入れる前の取り込みで競合します。競合したテスト仕様をオーケストレーターが直すときは、hook が確認を出します。
- サブの中の作業の単位は、報告をファイルに残しません。要約だけが、サブの state に残ります。サブの E2E の実行は、`results.json` と、失敗したときの `failure.md` だけを残します。テストが失敗することを確かめる実行では、`failure.md` も残しません。

#### hook のガードが止めるもの・止めないもの

codiel の hook(guard-bash・guard-write・guard-github-mcp)は、AI の誤操作を止める安全網です。意図的な回避は防ぎません。

- 止めるもの: AI が Write・Edit・Bash・GitHub MCP を通常の書き方で使ったときの、保護対象(`state.json`・Raguel の設定と記録・ドメインの外のパスなど)への変更と、フェーズに合わない GitHub への投稿や push です。`rm`、`cd` の後の相対パス、引用符で囲んだ引数も対象です。symlink を通したパスは、`state.json` と、Edit・Write による Raguel の設定と記録の書き換えだけが対象です。
- push と PR の作成は、`git push`・`gh pr create` のほかの書き方も同じフェーズの条件で止めます。push とみなすのは、コミットを運ぶ書き込みだけです。止めるのは次の書き方です。
  - `gh api` と `curl` で GitHub の API に送る PR の作成(`repos/<owner>/<repo>/pulls` への POST、GraphQL の `createPullRequest`)
  - `gh api` と `curl` で GitHub の API に送る、コミットを運ぶ書き込み
    - REST: `contents/<パス>` への PUT・DELETE、`git/refs` への POST(ref の作成)、`git/refs/<ref>` への PATCH、`merges`・`merge-upstream`・`branches/<ブランチ>/rename` への POST、`pulls/<番号>/update-branch` への PUT
    - GraphQL: `createCommitOnBranch`・`createRef`・`updateRef`・`updateRefs`・`mergeBranch`・`updatePullRequestBranch`
  - GitHub MCP の `push_files`・`create_or_update_file`・`delete_file`
  - git の alias(同じコマンドの `-c alias.…`・`git config alias.…`・`include.path` での取り込み、設定済みの alias)、変数とコマンド置換のサブコマンド(`git $p`・`git $(…)`)、`git-push` の直接の実行(`xargs git-push` を含む)、`send-pack`、`subtree push`、`hub push`・`hub pull-request`、gh の alias(本文が `api` で始まる alias は展開した `gh api` として読む)
  - `python3 -c`・`node -e` など、インタプリタの `-c`・`-e` の値に書いたコードの中の `git push`・`gh pr create`(`xargs python3 -c`・`pnpm exec node -e` のように前置きのコマンドがあっても読む)
  - `env -S`・`env --split-string` の値に書いたコマンド
  - heredoc と here-string でシェルへ渡す本文の push(`xargs git push`・`eval "git push"`・`$(git push)`・`find -exec git push` を含む)
  - alias と外部のサブコマンドを読む置き場を変えうる書き方を含むコマンドでは、git の組み込みでないサブコマンドを、alias の中身を読まずに push とみなします。置き場を変えうる書き方は、`cd`・`pushd`、`-C`・`-D`・`--chdir`・`--git-dir`・`--exec-path`、`GIT_DIR`・`GIT_CONFIG_*`・`GIT_EXEC_PATH` の名前、`HOME`・`XDG_CONFIG_HOME`・`PATH` への代入と `read`・`export` など、代入の組み込みコマンドの引数の `$`、`source`・`.` による読み込み、`.git/config` への直接の書き込みです。コマンドの先頭が `grep` や `echo` など引数を読むだけのコマンドで、`xargs`・`find -exec` を含まないときは、その引数の `git` を数えません。push でない alias(`cd x && git st`)も止まるので、push できないフェーズでは組み込みのサブコマンドで書いてください。gh の alias と拡張も、`GH_CONFIG_DIR` などへの代入で置き場を変えると PR の作成と push の両方とみなします。
  - hook の cwd がプロジェクトの外でも、`git -C <プロジェクト>`・`cd <プロジェクト> &&` で指したプロジェクトの run で判定します。指した先に active な run が複数あれば、すべてで判定し、どれかが拒めば拒みます。
- GraphQL に送る中身を読めないとき(`--input -`・`-d @-`・読めないファイル)は、PR の作成と push の両方とみなします。REST はメソッドとエンドポイントで決めるので、中身を読めなくても書き込みとみなしません。`@<パス>` をファイルとして読むのは、`gh api` の `-F`・`--field`・`--input` と、`curl` のデータのオプション・`-F`・`-T` だけです。`gh api` の `-f` の `@` は文字列のまま送ります。
- run の中で `gh api`・`curl`・hub などで作る PR は、`codiel` ラベルを付けられないので、フェーズを問わず拒みます。workflow フェーズの間は、`gh api`・`curl`・GitHub MCP によるブランチへの書き込みも拒みます。宛先のブランチを確かめられないためです。
- 止めないもの: 引数の組み立てを意図的に変えた回避(heredoc や `eval` の中の投稿など)と、hook の matcher が対象にしないツールです。たとえば、名前に `github` を含まない MCP サーバーには guard-github-mcp が掛かりません。次の書き方も見分けません。
  - スクリプトのファイルの中の push と PR の作成(`python3 deploy.py`・`./push.sh`)
  - コマンド名を変数で渡した起動(`$G push`)
  - `GIT_COMMON_DIR` などの環境変数で、別のリポジトリを指した push
  - `curl` 以外の HTTP クライアント(httpie など)と、`api.github.com` と `/api/v3`・`/api/graphql` の外の GitHub Enterprise のホスト
  - ref の削除(`git/refs` への DELETE、GraphQL の `deleteRef`)。ref の削除はコミットを運ばないので push とみなしません。サブのブランチを消す手順(`gh api …/git/refs/heads/<ブランチ> -X DELETE`)もこれに当たります。ref の作成は、API で作ったコミットを指せば push を経ずに新しいコミットのブランチができるので、push とみなします。
  - GitHub MCP の `create_branch`。元にできるのは既存のブランチ(`from_branch`)だけで、API で作ったコミットを指せないので、新しいコミットを運びません。
  - PR のマージ(`gh pr merge`・`pulls/<番号>/merge`・GraphQL の `mergePullRequest`・GitHub MCP の `merge_pull_request`)。マージが運ぶのは既にリモートにある PR のコミットだけで、手元の未検査のコミットを運ばないためです。サブ PR を親ブランチへ入れる手順もこれに当たります。
  - `RAGUEL_CONFIG` の代入のうち、名前を変数で組み立てたもの(`export "RAGUEL_${x}=…"`)、`printf -v`・`read`・`for`・`declare -n` によるもの、スクリプトのファイルやインタプリタのコード(`python3 -c` の `os.environ`)の中のもの
  - `HOME=` の代入による、既定の記録の置き場(`~/.raguel`)の差し替え
  - Bash による Raguel の設定と記録の書き換えのうち、symlink を通したパス
- 迷う書き方は push とみなします。heredoc でシェルへ渡す本文の push を拾うため、引用符の中や引数の中の `git push` と、語の中の `git-push` も push と読みます。push できないフェーズでは、次のようなコマンドも拒まれます。止めた adjust の run がある間も同じです。
  - `git commit -m "… git push …"`
  - `grep "git push" docs`
  - `node scripts/codiel-state.mjs stop --reason "git push の前"`
  - `git checkout -b fix/git-push`
  - 拒まれたときは、メッセージを Write ツールでファイルに書いて `git commit -F <ファイル>` で渡すか、検索の語を分けて(`grep "git[ ]push" docs`)書き直してください。
- finalize の間に Bash で製品のファイルを書き換えてコミットすることは止めません。Edit・Write による書き込みは guard-write が確認を出しますが、Bash は書き込み先を字句で特定できず、finalize には intent の更新のコミットと E2E のレポートを消す `git rm` の正当な手順があるためです。
- パスの解釈が割れるとき(字句で畳んだパスと、symlink を辿った実体のパス)は、どちらかで保護対象に当たれば拒否します。
- Raguel のコードゲートはこの範囲の外です。Raguel は評価対象を自分で読みます。

### `/codiel:test [<testsDir> からの相対パス>]`

`.codiel/config.json` の `testsDir`(既定 `docs/codiel/tests`)配下のテスト仕様に基づく回帰テストを、run とは
独立に単体実行します。引数を省略すると testsDir 全体、指定するとその配下の仕様のディレクトリだけが
対象です。NG があってもコード修正の単位は始めず、結果を `.codiel/reports/` にレポートするだけに
留めます(state 遷移や record_outcome は行いません)。

## セットアップ

1. このプラグインを Claude Code にインストールします(marketplace 経由、または `--plugin-dir` で直接指定)。
2. 対象プロジェクトのルートで `/codiel:init` を実行します。対話に答えると、
   `CLAUDE.md` / `.codiel/config.json` / `.gitignore` の Codiel 用の行 /
   `.codiel/` 配下のディレクトリが用意されます。
3. `/codiel:run [<Issue番号> | <IssueのURL> | <intentパス> | <やりたいこと>]` で run を開始します。未初期化のまま `/codiel:run` を実行した場合は
   `/codiel:init` の実行を案内して終了します(フェイルクローズド)。

## 推奨 MCP サーバー(任意)

MCP サーバーを登録すると、作業者が仕様確認や GitHub 情報の参照に利用できます。役に立つのは、ドキュメントの検索、GitHub、ブラウザ操作の MCP サーバーです。テスト・実装・レビューの作業者は、ブラウザを操作できるツールが付与されていれば画面挙動の確認にも使います。委譲先にどの MCP が付与されるかはプロジェクト側の定義によります。未接続でもエラーにはならず、利用可能な他のツールで作業を継続します。GitHub は読み取り系ツールだけを許可しています。

## Raguel の運用

Raguel は、各フェーズの成果物を検査して PROCEED / ASK / STOP を返すゲートです。呼び出し側が渡した要約ではなく、Raguel 自身が git の差分とファイルを読んで検査します。設計は [`raguel-mcp/docs/DESIGN.md`](./raguel-mcp/docs/DESIGN.md)、codiel との間のファイル形式と pass-gate の検査は [`docs/raguel-contract.md`](./docs/raguel-contract.md) にあります。

### 設定は `.codiel/config.json` の `raguel` キーに JSON で書く

Raguel の設定は、プロジェクトルートの `.codiel/config.json` の `raguel` キーに、内蔵の既定値との差分だけを JSON で書きます。読む順は次のとおりで、最初に見つかったものだけを使います。

1. 環境変数 `RAGUEL_CONFIG` が指すファイル(中身は `raguel` キーの値と同じ形の JSON)
2. プロジェクトルートの `.codiel/config.json` の `raguel` キー
3. 内蔵の既定値

```json
{
  "raguel": {
    "storage": { "projectId": "my-project" }
  }
}
```

- 旧設定ファイルの `raguel.config.yaml` は廃止しました。YAML は読まず、残っていても使いません。以前の版から移すときは `/codiel:init` をやり直してください。
- プロジェクトルートは、`.codiel` を持つ最も近い祖先のディレクトリです。利用者が自分で作った worktree で Claude Code を起動するときは、その worktree に `.codiel/config.json` を置いてください。持たない worktree では、メインの作業ツリーの設定を読みません。
- 設定は評価のたびに読み直します。書き直した内容は、Claude Code を再起動せずに次の評価から効きます。
- 設定が壊れていても Raguel は起動し、評価は ASK になって、所見に設定のパスと理由が出ます。直せば次の評価から使われます。
- 未知のキー・ルール ID・パラメータは読み込みエラーです。書き間違いが黙って無視されることはありません。例外は、撤去したキー(後述)で、警告付きで無視します。
- マージの規則: オブジェクトは再帰的に重ね、配列は置き換えます。例外は、sealed ルール(`common/secrets`・`code/protected-paths` など、設定で無効にできないルール)の一覧を表す配列で、既定値との和集合になります(`code/protected-paths.globs`、`common/secrets.allowPatterns` など)。緩める方向の配列を、和集合のせいで置き換えられない事態は起きません。どの配列が和集合かは `list_rules` の `params` に出ます。
- `testsDir` は、`RAGUEL_CONFIG` を設定したときも、プロジェクトルートの `.codiel/config.json` から読みます。不正な値(文字列でない・空・絶対パス・`..` を含む)は、Raguel も codiel も失敗にします。
- `RAGUEL_CONFIG` は、MCP サーバーの設定の `env` だけに書くと、hook のプロセスから見えません。guard が `RAGUEL_CONFIG` のファイルを守れなくなるので、Claude Code を起動するシェルの環境変数として設定してください。
- run が active か awaiting_human の間は、codiel の hook が `.codiel/config.json` の全体と `RAGUEL_CONFIG` のファイルへの書き込みを拒みます。同じ間は、Bash で `RAGUEL_CONFIG` を代入・削除するコマンド(行頭・`export`・`env`・`declare` の引数などの代入)と、コマンドの位置の `env -i` も拒みます。設定を変えるときは run を止めるか、利用者が自分の手で変えます。
- ケースファイルの置き場(`casesDir` の配下。`outcomes.jsonl` など)への書き込みは、終わっていない run(status が active・awaiting_human・awaiting_outcome・stopped)がある間拒みます。止めた run も対象です。止めた後に記録を書き換えると、`reopen` と `adjust-end` が数える裁定の無い ASK と STOP を偽れるためです。`state.json` を読めない run も数えます。止めた run を片付けると(人が再開して終えるか、run のディレクトリを消すと)、この保護は外れます。
- 既知の限界: run を止めた後は、`.codiel/config.json` の `raguel.storage.casesDir` などを書き換えて、Raguel の記録の置き場を差し替えられます。差し替えた後の `reopen` と `adjust-end` は、新しい置き場の記録で裁定の無い ASK と STOP を数えます。`RAGUEL_CONFIG` の差し替えも、止めた後は拒みません。止めた run は片付けずに残ることが多く、その間ずっと `/codiel:init` のやり直しや設定の変更を拒むと影響が大きいので、設定は止めた後に守りません。

### Jev(TYPESAFE_API_KEY)を設定すると内容も判定する

Raguel の判定は、決定論のルール層に、Jev(TypeSafe AI)による判定を足した形です。正規表現と語彙のルールは文脈を見ないため、説明文の中の `rm -rf /` を誤検知したり、否定文や中身の無い欄を見逃したりします。Jev はこれを補い、さらに成果物が objective を満たすか(code なら範囲外の変更・テストの弱体化・セキュリティ上の持ち込みの有無、設計なら矛盾や未決の決定の有無)を、種別ごとの固定の問いで判定します。codiel は Jev を推奨依存とします。

- 環境変数 `TYPESAFE_API_KEY` を設定すると、自動で使います。有効にする設定はありません。
- 鍵が無いときは、ルール層だけで判定します。Jev による内容の判定と文脈の補正は行わず、`contextJudge/unavailable`(info)の所見を残します。判定が ASK や degraded になることはありません。
- **鍵があると、検査する成果物(差分・ファイルの本文)が、秘密情報の伏せ字を当てた後の形で TypeSafe AI へ送られます。** 鍵を設定するかどうかは、その内容を送ってよいかを踏まえて決めてください。
- 秘密情報の混入は、`common/secrets` が stop を出した時点で Jev を呼びません(`code/protected-paths` と `casefile/tampered` も stop のときだけ呼びません。`code/protected-paths` は既定が ASK なので、設定で stop を選んだときだけです)。既知の形のトークン・鍵は stop、形だけの推測(高エントロピー・`password=` の代入・URL 内の認証情報)は ask です。ダミーや見本の値は所見にしません。ask のときは Jev を呼びますが、送る本文は秘密情報らしい語を伏せてから送ります。ただし、ルールが見逃した秘密情報は外へ出得ます。
- Jev が動かせる向きは限られます。破壊操作の stop を ask に下げる向きと、語彙系の info を ask に上げる向きなどの補正と、内容の問いが閾値の外のときの ask です。Jev 単独で STOP も PROCEED も出しません。
- Jev に確認を裁定させる `ask_jev` ツールは、答えの自信度が `raguel.autoAsk.minConfidence`(既定 0.8。0.5 より大きく 1 以下)を下回ると人に回します。同じ値なら Jev の答えを採ります。
- 判定の閾値は `contextJudge.thresholds` の `lower`(既定 0.5。確率がこれ以下なら stop を ask に下げ、「満たす」型の問いを ask にする)と `raise`(既定 0.7。これ以上なら info を ask に上げ、「持ち込む」型の問いを ask にする)です。
- 鍵があっても、Jev が失敗した(時間切れ・応答の形の不正)・入力が大きすぎるときは、失敗した問い合わせの結果だけを使わず、`contextJudge/unavailable`(info)に原因を残します。再試行はしません。判定が ASK や degraded になることはありません。

### Auto Ask: 鍵を Raguel MCP に届けると、確認が先に Jev に回る

`TYPESAFE_API_KEY` が Raguel MCP のプロセスに届いていると、Auto Ask が有効になります。有効にする引数や設定はありません。オーケストレーターは確認のたびに Raguel の `ask_jev` ツールを呼び、Jev を使えないと返ってきたら人に聞きます。鍵は Claude Code を起動したときの環境変数が正なので、設定したり外したりした後は Claude Code を起動し直してください。切る設定は無く、切るときは鍵を外します。鍵を外すと、Jev による内容の判定も止まります。

Auto Ask が TypeSafe AI へ送るものは、確認の種類で違います。

- `raguel-ask`(Raguel の ASK)は、評価対象の本文(秘密情報をマスクしたもの。最大 40,000 バイト)と `objective`・`decisionPoint`・所見、ユーザーの原文と持続層の意図的な制約の引用を送ります。
- `outside-files`(run の外のファイル)と `triage` は、intent の本文と、確認の対象の引用を送ります。
- `stop-fix` は、評価対象の本文を送りません。所見と直し方の案を送ります。

Jev に回る確認は、次の4つです。

- Raguel の ASK。Jev が選ぶのは「修正して再提出」と「このまま承認」の2つで、決められないときは人に回します。
- pr の前の、run の外のファイルの扱い
- 持続層の領域名の決定(intent-sync で `domains` が空のとき)
- triage の起票の判断。全所見を Jev が決めたときは、人に聞かずに起票します。

人に聞く確認は、次のとおりです。

- intent の承認ゲートと discuss の論点
- 新しい画面名の決定と、受け入れ基準の変更の確認
- broken のテストの修正の承認と、degraded の ASK
- adjust と、その戻り先
- STOP
- ASK のうち、所見に `common/resubmission-loop`(行き詰まり)・`code/test-deletion`(テストは仕様)・`code/unsafe-exec`・`common/injection-marker`(セキュリティ)を持つもの
- ASK の「中止」と「誤検知として続ける」。中止は run を止め、誤検知の裁定は以後プロジェクト全体で同じ所見を info に下げるので、人だけが選びます。

Jev の裁定は、Raguel の裁定の記録に `jev-as-is`(このまま承認)か `jev-revise`(修正して再提出)として残します。人の `as-is` とは分けて記録し、評価の verdict は変えません。Jev の裁定からは判例を作りません。`pass-gate` には、Jev が承認した ASK を通す `--jev-approved` を足しました。

STOP は、直し方の案を1〜2件作って選択肢に並べます。選択肢は、「誤検知として続ける」「妥当として止める」と、案ごとの「妥当と認めて止め、再開するときに案 k の直し方を取る」です。Jev を使えるときは、Jev が選んだ選択肢に「Jev の推奨」と添えます。案 k を選ぶと run を止め、直し方を `reports/stop-fix-<m>.md` に残します。次の `reopen` が、その戻り先のフェーズを提案します。STOP を人の承認なしに評価し直すことはありません。

Auto Ask には、次の既知の限界があります。

- 所見が Jev の判定(`judge/*`)だけの ASK は、成果物を少し変えて評価し直すと、評価の時の Jev の答えしだいで再提出の検知が出ません。そのとき、新しい評価として Jev の承認を受けることがあります。
- Raguel MCP に鍵が届いているかを返すツールはありません。`/codiel:init` の報告にあるのは、シェルでの `TYPESAFE_API_KEY` の設定の有無だけです。シェルに鍵があっても Claude Code と Raguel MCP のプロセスの環境が違うと、鍵は Raguel MCP に届かず、Auto Ask は無効のままで、ASK などの確認は人に回ります。`ask_jev` が `no-key` を返したときは、Raguel MCP に鍵が届いていません。このときは、Claude Code を起動するシェルに鍵を設定してください。
- Jev の裁定の記録は、`outcomes.jsonl` と同じくケースファイルの封印の外にあります。書き換えを検出できません。
- Jev の呼び出しの失敗や、自信度が `raguel.autoAsk.minConfidence` を下回った確認は、人に回ります。Jev が「修正して再提出」を選び続けても、修正のループに上限は無いので、止まるのは `common/resubmission-loop` の ASK が人に回ったときか、人が止めたときです。

### 評価は Jev の上限(既定 20 秒)で返る

Jev の問い合わせは 2 本を並列に送り、1 回の上限は `contextJudge.timeoutMs`(既定 20000。ミリ秒)です。LLM を起動するパネルは無いので、評価は通常この上限の範囲で返ります。鍵が無ければルール層だけなので、待ちはほとんどありません。

Claude Code は MCP の呼び出しが 120 秒を超えるとバックグラウンドへ移し、完了の通知で結果を返します。通常の評価はこの手前で返りますが、移ったときは codiel が待ちを記録して通知を待ち、待つ間に evaluate を呼び直しません。

`degraded` になるのは、設定を読み込めない・Raguel の内部エラーのときだけです。degraded は、成果物の懸念ではなく Raguel 側の障害を表し、codiel は「再評価 / そのまま承認 / 止める」を人に聞きます。

### 撤去した設定キーは警告付きで無視される

LLM パネルと重さ判定の撤去(設計書 `harness-docs/design/2026-10-01-codiel-run-speedup-design.md`)で、`judge`・`weight`・`panel` の全体と `contextJudge.enabled` は廃止しました。`.codiel/config.json` に残っていても、読み込みエラーにはならず、無視されます。評価のたびに、無視したキーを並べた警告が `reasons` に 1 件出るので、設定から削除してください。

### 保護パスの既定の除外と生成物の宣言は、使い終えたら戻す

`code/protected-paths` は、既定で `.github/**`・`infra/**`・`.env` のファイル(`**/.env`・`**/.env.!(*.example|*.sample|*.template|example|sample|template)`・`**/*.env`・`**/.envrc`。`.env.example`・`.env.<環境>.example` のように、`.example`・`.sample`・`.template` で終わる見本は除く。`.env.examples` や `.env.example.bak` は保護に残る)への変更を ASK にします。`severity: "stop"` を書くと STOP にできます。IaC や CI を直す run と、ビルドの出力をソースと同じコミットに入れる規約のプロジェクトでは、次の 2 つのパラメータを使います。

```json
{
  "raguel": {
    "rules": {
      "code/protected-paths": {
        "excludeDefaults": ["infra/**"],
        "generated": ["plugins/*/dist/**"]
      }
    }
  }
}
```

- `excludeDefaults` は、既定の glob のうち保護から外すものを、文字列で完全に一致する形で名指しします。既定に無い文字列は読み込みエラーです。旧い既定の `**/.env.!(*example|*sample|*template)` と `**/*.env*` も、対応する `.env` の glob を外す指定として読めます。`globs` は既定との和集合なので、`globs` で既定の保護を外すことはできません。
- `generated` は、生成物のパスの glob です。生成物には `common/secrets` だけを当て、保護パス・Jev の対象から外します。リポジトリ全体を生成物にする glob(`**/*` など)は宣言できません。
- 生成物だけの差分には `code/generated-only` の info が付きます。宣言したパスに手書きの変更を紛れ込ませても、生成物との対応は検証されません(既知の限界)。
- 外した glob と `generated` は、評価の応答の `policy.protectedPaths` と `list_rules` に毎回出ます。
- 既定の保護は、ファイル名だけで判定します。ファイルの本文の秘密情報は `common/secrets` が見ます。
- **`excludeDefaults` は、run が終わったら戻してください。** IaC や CI を直す事情が過ぎても外したままだと、その変更が STOP されません。`generated` は、生成物を同じコミットに入れる規約が続く間は残して構いません。

### run と関係の無い未コミットのファイルは、パスを宣言して検査から外す

`evaluate_code` は、評価した内容と作業ツリーが食い違ったまま記録を残さないために、未コミットの変更があると入力の誤りを返します。たとえば会話記録を `docs/chat/` に追記するプラグインが、同じ作業ツリーで動くとします。その記録は run と関係が無いのに、code 系のゲートのたびにこの誤りを起こします。そのファイルの置き場を `raguel.subject.ignoreUncommitted` に宣言すると、その未コミットの変更は検査に数えません。

```json
{
  "raguel": {
    "subject": { "ignoreUncommitted": ["docs/chat/**"] }
  }
}
```

- 値は glob の列で、既定は空です。配列は置き換わります。
- 宣言したパスの変更は、未コミットのままだと評価に入りません。後でコミットすると HEAD が変わり、pass-gate で止まります。
- 宣言した glob は、評価の応答の `policy.ignoreUncommitted` と `list_rules` に毎回出ます。
- ワイルドカードより前の固定部が空の glob(`**/*`・`*.js` など)は宣言できず、読み込みエラーです。作業ツリー全体を検査から外す宣言を防ぐためです。
- **ソースのパスは宣言しないでください。** 宣言すると、未コミットのコードの変更が評価に入らないまま、テストの結果に効きます。書くのは、run と関係の無いファイルの置き場だけにしてください。
- run の間は guard が `.codiel/config.json` への書き込みを拒みます。宣言は run の外で足してください。宣言が無いまま未コミットのファイルで止まったときは、オーケストレーターが run を `awaiting_human` にして知らせます。宣言を足すか、そのファイルを自分で退避してください。

### E2E のレポートは Raguel が評価から外す

`<testsDir>/**/reports/**` の E2E のレポートは、利用者の設定なしに、生成物と同じ扱いで評価から外れます(`common/secrets` だけを当てます)。レポートだけの差分は「変更なし」として PROCEED になります。オーケストレーターがレポートを評価の前にコミットしても、差分に混ざって評価されることはありません。`testsDir` の外にある `reports/` は対象外です。

### intent-sync のゲートには照合の限界がある

intent-sync のゲートは、書き換えるべきファイルがすべて評価されたかを照合しません(既知の限界)。書き換えるファイルが run ごとに違うので、評価したファイルが、ゲートの後で変わっていないことだけを見ます。intent-sync では、書き換えたファイルをすべて `paths` に渡してください。

### ケースファイル・判例・ログの置き場

- ケースファイルと判例は、作業ツリーの外の `~/.raguel`(既定)に置きます。`raguel.storage.casesDir` で変えられ、その下の `cases/<projectId>/` と `precedents/<projectId>/` に入ります。`<runId>/<phase>/attempt-NN/` に証拠が残り、評価の索引 `evaluations.jsonl` と裁定の記録 `outcomes.jsonl` を codiel の pass-gate が照合します。
- 古い run は、既定で 200 件か 90 日を超えたものから消えます(`storage.retention`)。
- ログは stderr にだけ出ます。詳しく見たいときは環境変数 `RAGUEL_LOG_LEVEL=debug` を設定します。
- **projectId の算出が変わりました。** git の共通ディレクトリから決まるので、どの worktree から評価しても同じ値になりますが、以前の版のケースファイルと判例は引き継ぎません。内蔵のシード判例は残ります。複数のクローンで 1 つの projectId を共有したいときは、`raguel.storage.projectId` に同じ値を書いてください。

### 判例の一覧と退役は `list_precedents` と `retire_precedent` を使う

判例は、人の裁定(承認・差し戻し・誤検知)と、PROCEED のあとに実害が出た incident からだけ作られます。一覧は `list_precedents`、誤った判例の取り消しは `retire_precedent` で、どちらも人か、人に頼まれたオーケストレーターが使います。codiel の run は呼びません。退役した判例は検索に出なくなり、ファイルは消えません。内蔵のシード判例をまとめて外すには `precedent.seedCatalog: false` を書きます。

## raguel-mcp

Codiel オーケストレータ―の基幹システム。名前は「他の天使たちの行いを監視する天使 Raguel」に由来。
LLM が出した回答をチェックし、機械的に PROCEED(続行)/ ASK(人に確認)/ STOP(停止)を判断するツールを提供する MCP サーバー。

### 誤検知の抑止の一覧と取り消しは `list_suppressions` と `retire_suppression` を使う

誤検知と裁定して抑止した所見は、`list_suppressions` で一覧にでき、誤った裁定の抑止は `retire_suppression` に evaluationId か指紋を渡して取り消せます。どちらも人か、人に頼まれたオーケストレーターが使います。codiel の run は呼びません。抑止の記録は行をつないだ鎖になっていて、書き換えや行の削除を見つけると、抑止を使わずに判定します。鎖が切れたときと、以前のバージョンで書いた署名の無い抑止を取り込むときは、記録を確かめてから `repair_suppressions` で鎖を作り直します。鎖は鍵を持たないので、記録を書き換えられる人の改竄は防げません。

### 開発手法

このプロジェクトでは、Node.js のバージョニングに Volta を推奨しています。
パッケージマネージャーは PNPM です。
リンター・フォーマッターに Biome を使用しています。

### エディターについて

Biome 拡張機能を入れた VSCode を推奨しています。
`biome.json` はリポジトリルートにあるため、リンター・フォーマッターが効く関係でリポジトリルートを開いて作業するようにします。
