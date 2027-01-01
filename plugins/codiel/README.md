# Codiel 👀🌿

チケットやユーザーの要望から成果物の振る舞いを定義し、それを書いた intent(意図)を起点に、設計・開発・PR起票・レビューまでを
一気通貫で行うオーケストレーターです。

## 動作要件

フック(guard-bash・guard-write・allow-run-write・stop-guard)とスキルが実行するスクリプトは、Node.js(22 以上)・Bun・Deno(2.9 以上)のどれでも動作します。どれを使うかは環境変数 `AMATSUKA_JS_RUNTIME` に `node`・`bun`・`deno` のどれかを書いて選び、未設定なら Node.js を使います。Codex CLI と Grok Build では、Windows のスキルのスクリプトは Node.js で動きます。

- 選んだ実行環境は、Claude Code を起動するプロセスの PATH に入れてください。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動します。
- `AMATSUKA_JS_RUNTIME` にそれ以外の値を書くと、guard-bash と guard-write は起動に失敗し、Bash・Edit・Write のツールの呼び出しがすべて止まります。値を直すか、変数を消してください。
- Windows では、実行環境を `.exe` で入れてください(公式のインストーラーか、mise の既定の形)。npm で入れた `.cmd` の形は使えません。Git Bash が無いときは PowerShell で起動する作りですが、Git Bash の無い Windows の Claude Code 本体では、まだ確かめていません。
- guard-bash が調べるのは Bash ツールのコマンドだけです。PowerShell ツールで実行したコマンド(`git push` など)は調べません。Git Bash の無い Windows では Bash ツールが無いので、guard-bash は動きません。
- `AMATSUKA_JS_RUNTIME=bun` では、プロジェクトの `package.json` か `tsconfig.json` が壊れていると、Bun の解析のエラーが標準エラーに出ます。動作は変わりません。

Claude Code 本体は実行環境を同梱しないため、未導入の場合は別途インストールしてください。

### 連携するサービス

課題(Issue)を置くサービスと、コードを置くサービスを別々に選べます。GitHub だけを使うときは設定が要りません。ほかのサービスを使うときは、`/codiel:init` で選びます。どのサービスとも連携せずに使うこともできます。

| サービス | 置けるもの | 必要なもの |
| --- | --- | --- |
| GitHub | 課題・コード | [`gh`](https://cli.github.com/) と `gh auth login` |
| GitLab | 課題・コード | [`glab`](https://gitlab.com/gitlab-org/cli) と `glab auth login`。`gitlab.com` では環境変数 `GITLAB_TOKEN` でもよい |
| Backlog | 課題・コード | `bee`(`@nulab/bee`)と、環境変数 `BACKLOG_SPACE`・`BACKLOG_API_KEY` |
| Cloudflare Artifacts | コード | `git` の認証 |

環境変数は、Claude Code を起動する前に設定してください。`glab` と `bee` にログインしただけでは、`git push` の認証は通りません。`git push` の認証は、`git` の設定で用意してください。

サービスに無い機能は、次のとおり代わりの手段で補います。

- Backlog には PR をマージする API も閉じる API もありません。Workflow モードでサブの PR を親ブランチへ入れるときは、codiel が手元でマージして push します。run の PR は、ほかのサービスと同じく利用者が取り込みます。使わなくなった PR は、Backlog の画面で閉じてください
- Backlog の課題では、ラベルの代わりにカテゴリーを使います。PR にはラベルを付けません
- Cloudflare Artifacts には PR とコメントがありません。レビューの所見と対応は、課題へのコメントに残します。課題を置くサービスが無いときと、課題の無い run では、手元の記録だけに残します

## コマンド

### `/codiel:init`

対象プロジェクトに Codiel ハーネスを初期化します。
`.codiel/config.json`(testsDir・runsDir・連携するサービス・ドメインマップ)と `.gitignore` の Codiel 用の行、
`.codiel/` 配下のディレクトリを用意します。`.gitignore` に足す行は差分を示して承認を得てから書きます。
既存ファイルへの変更は不足分の追記を基本とし、次の 6 つだけを承認を得てから行うため、再実行は安全です。

- 以前のバージョンが `CLAUDE.md` に書いた `## Codiel` と `## Codiel ハーネス運用ルール` の削除
- 以前のバージョンが置いた `.claude/rules/codiel.md` の削除
- 以前のバージョンが書いた設定の撤去(「以前の版からの移行」の 1.4 の項目を参照)
- `.codiel/config.json` が構文不正で読めないときの、問題箇所と修正案を示した該当キーだけの修復
- `.codiel/config.json` の `ticket`・`vcs`・`ticketProject`・`hosts` に使えない値があるときの修正
- `.codiel/config.json` の `domains` の形が誤っているときの修正

内部では `initializing-harness` スキルの手順に従います。

Codiel は、作業をドメイン(フロントエンド・サーバー・文書などの担当範囲)ごとに分けます。
どのファイルがどのドメインに属すかは、`.codiel/config.json` の `domains` に書いたドメインマップで決まります。
`/codiel:init` がフォルダの構成から案を作り、承認を得て書きます。自分で書くこともできます。

```json
{
  "domains": {
    "impl": ["src/**"],
    "docs": ["docs/**", "README.md"]
  }
}
```

ドメインマップが無いときは、担当範囲を分けずに進めてよいかを `/codiel:run` が確かめます。
新しいフォルダを作った run では、run を終えてからマップに加えてください。

リポジトリのルートに `ARCHITECTURE.md` があれば、Codiel は次の2つに使います。無くても動きます。
リポジトリの外を指すシンボリックリンクのときは、読まずに警告を出します。

- review で、`ARCHITECTURE.md` と実装の食い違いを確かめる
- 設計資料の `docs/intents/design/architecture.md` に、コードの層とディレクトリ構成を重ねて書かない

Codiel は `docs/intents/domains/` に持続層を持ちます。領域ごとに 1 ファイルで、intent をまたいで効き続ける
意図的な制約と、run で起きた失敗の記録を蓄積します。intent-sync は、今回の run の変更で古くなった
目的・意図的な制約・非ゴール・失敗の記録・見送った所見を洗い出し、記述ごとに改訂か削除の案を示します。承認された案だけを
書き、追加の取り込みと同じコミットに入れます。改訂・削除した記述の見出しは領域ファイルの `## 由来` に残り、
古い文面は git の履歴で読めます。箇条書きへの移行を断ったセクションには、次の run が同じ案を出しません。run が触れない領域は見直しません。

Codiel は `docs/intents/design/` にも持続層を持ちます。run で決まった設計を、データモデル(`data-model.md`)・API 一覧(`api.md`)・画面遷移(`screen-flow.md`)・システム構成(`architecture.md`)・シーケンス(`sequence.md`)・非機能要件(`nfr.md`)の種別ごとに 1 ファイルで残します。intent-sync でオーケストレーターが run の差分から今の姿を書き、図は Mermaid で描き、`pass-gate` を通した直後にコミットします。ファイルは、その種別に当たる変更を初めて含んだ run で作られ、当たる変更を含まない run では更新されません。

`basicDesignDir` の下に成果物が既にあるプロジェクトでは、置き場がその側に切り替わります。`.codiel/config.json` の `basicDesignDir`(無ければ `docs/design`)の下にファイルが 1 つでもあれば、intent-sync は種別ごとの成果物を編集して更新し、成果物が無い種別は `basicDesignDir` の側に、同じ種別の形式で新しく作ります。その場合、`docs/intents/design/` には書きません。基本設計の成果物を別の場所に置いているときは、`basicDesignDir` に repoRoot からの相対パスを書いてください。

サービスと連携する run では、Codiel が対応する Issue と PR にラベル `codiel` を付けます(Backlog は課題のカテゴリーだけ)。ラベルは、`/codiel:init` では承認を得て作り、intent フェーズでは Issue の起票を頼まれたときだけ、確認せずに作ります。pr フェーズの push の前と workflow フェーズの始めにラベルが無ければ、確認せずに作ります。Issue 番号から始めた run では、ラベルがあれば Issue に聞かずに付けます。GitHub の run の中の PR は `gh pr create --label codiel` で作り、ラベルの無い PR の作成は hooks が拒否します。ラベルを作れないときは、作り直すか、自分で用意してから続けるか、run を中止するかを聞きます。Codiel の手順にラベルの無いまま PR を作る道はありません。`gh api`・`curl`・hub などで PR を作る操作は、ラベルを付けられないので run の中では拒否します。後続の作業として triage で起票する Issue には付けません。

run で起きた失敗は、領域ファイルの `## 失敗の記録` に残します。記録するのは、
完了後に不具合を incident として申告したときと、review で設計時に想定していなかった漏れが見つかったときです。
記録はまず git に入らない手元のファイル(`.codiel/runs/<slug>/reports/failure-records.md`)に書き、
intent-sync と finalize で領域ファイルへ写してコミットします。写す領域が決まらない記録は手元に残り、
結果レポートに一覧されます。

triage で起票しないと決めたレビューの所見は、finalize が領域ファイルの `## 見送った所見` に対象・内容・理由・日付を書き、
次の run のレビューが新しい根拠なしに出し直しません。書式は `references/intent-format.md` の「見送った所見」にあります。

fix-loop で採った修正判断と、run の中で人に聞かず決めた判断は、finalize で intent 文書の
`## 合意済み事項` に 1 行ずつ残します。

1.1.3 で、ADR 候補と GOTCHAS 候補を廃止しました。1.1.2 以前から使っているプロジェクトでは、次の点に注意してください。

- 環境変数 `AMATSUKA_METATRON_ENABLE_ADR` と `AMATSUKA_METATRON_ENABLE_GOTCHAS` は読まれません。
- 領域ファイルに残る `## GOTCHAS 候補` と、手元の `reports/gotcha-candidates.md`・`reports/adr-candidates.md` は
  読まれません。残したい記録は、手で `## 失敗の記録` へ移してください。書式は `references/intent-format.md` の
  「持続層」にあります。
- 領域ファイルの制約のキーは `constraint`・`reason`・`sourceIntent` になりました。日本語のキーで書かれた
  既存の制約と、`[ADR 候補]` の印が付いた制約は、そのまま通常の制約として読まれます。

### `/codiel:run [--workflow] [<Issue番号> | <IssueのURL> | <intentパス> | <やりたいこと>] [<規模や起票の指定>]`

Issue 番号(Backlog では課題キー)か Issue の URL、intent 文書のパス、やりたいことを書いた文のどれかを渡すと、その内容から
run を開始・再開します。番号・URL・パスの後には、`123 軽量で` や `--workflow 123 #130 は除いて` のように、規模、Issue の起票、
文書だけで終えるか、除くサブ Issue などの指定を続けて書けます。引数を省略すると、会話から作るものを読み取り、分からないときだけ聞きます。未完了の
run があれば自動的に再開します。人の確認を待って `awaiting_human` になっている run も未完了に含みます。内部では `orchestrating-runs` スキルの手順に従い、
以下のフェーズを順に進めます(各フェーズは、成果物を確かめて `codiel-state` で通してから次に進みます)。

```
[intent]         チケットとプロジェクトを調べて現状(ASIS)を書き、成果物の振る舞い(TOBE)を定義して、
                 intent 文書 docs/intents/<slug>.md に確定。承認を待たずに次へ進む
                 (連携するサービスはこのフェーズより前に決める)
[discuss]        論点リストを基にユーザーとディスカッションし、仮に決めた振る舞い・設計方針・スコープを合意
                 (合意は discussion.md に記録し、intent 文書にも反映。軽量な run では skip)
[workflow]       `--workflow` の run だけで進める。親 intent を分けたサブ intent ごとに、design から
                 サブ PR までを Workflow で並列に進め、レビューと修正の後に親ブランチへ入れる
                 (標準の run では skip。`--workflow` の run では、下の design から implement までを
                 skip する)
[design]         設計書 design.md を執筆し、discuss の決定と照らすレビューを 1 回行って、採った指摘を
                 直す(軽量な run では skip)。機能単位ごとに、利用者に見える失敗と
                 データを失う失敗が起きたときの振る舞いを書く(軽量な run と軽量のサブでは intent の実装方針に書く)
[test-spec ∥ dev-plan]  並列: テスト仕様(spec.md/cases.md)作成・更新 / 開発手順書作成
                 (test-spec は全仕様が揃った後、`pass-gate` の前に 1 回だけレビューし、採った指摘を直す。
                 TOBE に観測可能な振る舞いの変化が無く、既存のテストの変更も、変更前の振る舞いを固定するテストの追加も要らない run は
                 test-spec と test-code を skip し、
                 test-loop で既存のテストを回帰として回す)
[test-code]      仕様のディレクトリごとに worktree でテストコードを実装より先に書き、
                 失敗すること(Red)を確認してから run ブランチへマージ。全ディレクトリのマージ後に、
                 差分のレビューを 1 回だけ行い、採った指摘を直す(直すと名指ししたテストと、テストの
                 無いコードの変更前の振る舞いを固定するテストには、Red を求めない場合がある)
[implement]      依存の無い開発ステップを wave(worktree の並列グループ)ごとに実装し、
                 通すテスト(ユニットと E2E)を Green にする。全ステップの後に保守性の観点のレビューを
                 1 回だけ行い、採った指摘を直す
[test-loop]      記録された全テストと test コマンドの回帰を確認し、NG を修正、全件 green まで反復
                 (broken は原因がテスト側なら保護を外して直し、理由をコミットに残す。
                 プロダクト側なら NG として直し、決められなければ人に聞く)
[intent-sync]    run の間に決まった振る舞いの変更と、実装方針などの変更を intent 文書へ反映。持続層と設計資料を更新
[pr]             コードを置くサービスへ push し、PR(GitLab では Merge Request)を作成
                 (PR の無いサービスでは push だけ、連携しない run では記録だけ)
[review]         application(画面・API・スキーマ・インフラの変更があるとき)+ 毎回選ぶ doc/security を並列
                 にレビュー(どれにも当たらない変更パスがあるときだけ generic を足す)、所見を統合
                 (PR か課題にも、レビュー1回と修正報告1回を
                 1件ずつのコメントで投稿。連携しない run は投稿しない)
[fix-loop]       review の所見は重大度によらずすべて直し、再レビューの所見は critical・high を直す
                 → 回帰テスト → 再レビュー。再レビューに critical・high が無くなるまで反復
                 (所見が 0 件なら skip)
[triage]         fix-loop で不採用にした medium/low の指摘のうち、後で直す価値があるものを、人に聞かずにフォローアップの Issue に起票(Issue テンプレートが
                 無ければ本文は intent 草案の形。課題を置くサービスが無ければ intent 草案を書く)。
                 ほかは見送り、理由を記録する
[adjust]         既定では行わない(`AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE` で有効にする)。人と AI が
                 run の規則に縛られずに会話し、修正や Issue の起票をする。人が終わりを告げるまで待つ。
                 どのフェーズの途中でも、発言で割り込める。割り込みでは、作成済みの成果物を
                 直し終えたら、割り込む前の続きから再開する
[finalize]       intent の `## TOBE` の振る舞いごとに達成/未達/要確認を判定し、
                 すべて達成のときだけ intent の status を done にして run を終了。
                 報告は、人の判断が必要な事柄と人が次に行う操作だけ。PR がマージかクローズ済みなら、
                 push も新しい PR の作成もせず、コミットを run ブランチに残す
                 (結末は、次の `/codiel:run` か `/codiel:test` の起動時に、PR のマージ/クローズを確かめて記録)
```

intent 文書の `## TOBE` には、成果物の振る舞いを、満たしたかを YES か NO で判定できる文で1つずつ書きます。
テストのケースとレビューと完了の判定は、この振る舞いを基準にします。`## ASIS` には、チケットとプロジェクトを
調べて分かった現状を書きます。

Issue 番号を渡すと、本文とコメントを読んで現状と振る舞いを書きます。本文に `<!-- intent:v3 -->` を持つ
Issue は、各セクションを intent 文書の初稿にします。`<!-- intent:v2 -->` か `<!-- intent:v1 -->` を持つ
Issue も、前の書式の対応するセクションから初稿を作ります。

1.5 までの書式(`intent: v2`)で書いた intent 文書は、書き換えずにそのまま使えます。`intent: v1` の文書は、
run を始めるときに Codiel が新しい書式へ直します。

Claude が自分の判断で `/codiel:run` を起動し、依頼が README や設計書のような文書の作成・編集だけのときは、
state もブランチも作らずに抜け、run の外で文書を直します。指示書(`CLAUDE.md`・`SKILL.md` など)と intent 文書は
文書に含めません。ユーザーが `/codiel:run` を入力したとき、Codiel や run を使うよう言葉で頼んだとき、
Issue 番号・URL・intent パス・`--workflow` を渡したときは、文書だけの依頼でも run を進めます。

run が書く文書・Issue・PR・コミットメッセージは、見出しも含めて、会話で使っている言語で書きます。言語は聞かずに決め、
intent 文書の frontmatter の `language`(`ja`・`en` など)に記録します。別の言語にしたいときは、会話でその言語を伝えてください。
見出しの構成はどの言語でも同じです。既にある文書には、その文書の言語のまま追記します。
hook とスクリプトのメッセージは日本語のままです。

intent 文書の承認は求めません。Claude は依頼に最も合う解釈で振る舞いを定め、規模も自分で決めて intent 文書を書きます。
intent フェーズの終わりに、振る舞いの一覧・規模とその理由・未確定の事項・文書のパスを会話に示し、返答を待たずに進みます。
違う点があれば、そのまま発言してください。discuss で議論するか、adjust に割り込んで直します。規模は、run を始める
依頼に「軽量で」「標準で」と書けば、そのとおりになります。Workflow モードでは親は常に標準で、指定はサブの規模になります。
run の途中では規模を変えられません。変えるときは、run を止めて、戻り先を intent にして再開してください。intent フェーズで Issue を起票するのと、intent 文書だけを残して終えるのは、
依頼で頼んだときだけです。

discuss では、未確定の事項に加えて、Claude が仮に決めた振る舞いのうち、別の選択でも依頼を満たせるものを論点にします。
決まった内容は、議論の記録と同じコミットで intent 文書に反映します。論点が無いときは、聞かずに進みます。
論点ごとに背景・選択肢の比較表・推奨案と理由を本文に示してから質問します。最初の進め方の問いで
「すべて推奨案で進める」を選んだときは、論点の一覧(背景と推奨案と理由)だけを示します。決まった方針は「論点・決定・理由」の表と
未決の論点の箇条書きで示します。design のウォークスルーでは、設計書を discuss の決定と照らして1回レビューし、
採った指摘を直してから、方針で決めた事柄を同じ列の表で、変更対象やリスクなどを1行ずつの箇条書きで示します。
承認は求めずに進みます。設計が discuss の決定か持続層の制約と衝突するときだけ聞きます。
新しい画面の名前は、intent から見込めるときに discuss の論点に入れます。discuss の後で分かった画面と軽量な run の画面の
名前は Claude が決め、名前と理由を `reports/decisions.md` に残します。

#### 成果物の確かめ方とコミットの時点

各フェーズの成果物は、discuss での人との合意とレビューで確かめます。intent 文書は承認を取らずに確定し、design は1回だけレビューします。ただし、軽量な run は discuss と design を skip するので discuss の合意も design のレビューもなく、Workflow モードのサブの design も、レビューしません。test-spec は全仕様が揃った後に、test-code は全ディレクトリのマージ後に、それぞれ1回だけレビューし、採った指摘を直します。実装の差分は、implement の全ステップの後に保守性の観点で1回だけレビューして採った指摘を直し、review フェーズの4つの観点(application・doc・security・generic)と、続く fix-loop で確かめます。秘密情報の混入と取り消せない操作は、security 観点が差分の文脈から所見にします。

コミットの時点は、フェーズの種類で決まります。コード系フェーズ(workflow・test-code・implement・test-loop・fix-loop)の成果物は、E2E のレポートを含めて `pass-gate` の前にコミットします。文書のフェーズのうち design・test-spec・dev-plan・intent-sync の成果物は、`pass-gate` の直後にコミットします。intent と discuss は、それぞれの手順が決める時点でコミットします。`pass-gate` は通した時点の HEAD を記録し、次のフェーズの `start-phase` が、その後に想定外のコミットが入っていないかを確かめます(連続性の検査)。コード系フェーズの後は、HEAD が同じであることを求めます。文書のフェーズの後は、run の文書・テスト仕様・intent 文書・持続層・設計資料のコミットだけを許します。workflow フェーズの開始では、discuss の文書と intent 文書のコミットだけを許します。外れたときは、コミットを残すなら `stop` の後に `reopen --to <フェーズ>` でそのフェーズをやり直します。残さないなら、コミットを取り消してから続けます。

#### run の結末の記録

finalize を通した run は、`awaiting_outcome` で止まります。次の `/codiel:run` と `/codiel:test` の起動時に、結末を1回ずつ同期します。PR があれば PR のマージか却下を、無ければ run ブランチがベースブランチに取り込まれたかを確かめ、`codiel-state record-outcome` で結末(approved・rejected)を記録します。PR の無い run では、取り込みを履歴から確かめられないとき(まだ取り込んでいないときを含む)は、人に聞かずに理由だけを報告し、次の起動時にもう一度判定します。PR の無い run のうち、squash で取り込んだもの(`artifacts` では複数のコミットをまとめたもの)と却下したものは自動では判定できず、`awaiting_outcome` のまま残って課題も閉じません。`/codiel:run` か `/codiel:test` の同期の報告を受けて、取り込んだか却下したかを Claude に伝えると、結末を記録します。

取り込まれた run の課題は、PR のマージで閉じます。PR のマージで閉じない構成(課題とコードが別のサービスかプロジェクトにあるとき、Backlog の課題、既定のブランチ以外へのマージなど)では、この同期のときに codiel が課題を閉じます。

マージした変更で実害が出たときは、人が incident として申告します。incident は自動で検知せず、`record-outcome --outcome incident` で記録し、失敗の記録に残します。

#### 人に確認する場面

run が止まらずに進む間に人が関わるのは、discuss とベースブランチへのマージの2つです。軽量な run では、マージだけです。discuss には、design で見つかった discuss の決定や持続層の制約との衝突の再協議を含みます。このほかに残る確認は、次の種類です。

| 種類 | 主な場面 |
| --- | --- |
| 始める対象を決められないとき | 引数が無く会話からも作るものが分からないとき、既存の intent と重なるとき、同じ Issue の run が止まっているか PR の結末を待っているとき、サブ intent のパスを渡されたとき、進行中の標準の run に `--workflow` を付けたとき、親の候補になる intent が複数あるとき |
| 再開と復旧 | 再開する run と戻り先のフェーズ、進行中の run を止めて文書だけを直すか、達成済みの intent でもう一度進めるか、連携するサービスの変更、ほかの未完了の run の終端、`.codiel/worktrees/` の外の worktree の削除 |
| 待ちを捨てて止める操作 | 委譲の完了を待たずに止める `--abandon-waits`、待ちが残る間の adjust への割り込み |
| run 開始前の未コミットの変更 | コミットしてから始めるか、退避するか、持ち越すか |
| 読めないドメインマップ | run の開始前か再開時に、担当範囲を持たせずに進めるか、マップを直すか |
| 記録から答えが出ないときの問い | 作業者が判断できずに返したとき、委譲や環境の失敗が続いたとき、test-loop の broken の原因がテストとプロダクトのどちらにあるか決められないとき、Workflow モードのサブが返した問い、intent-sync の持続層の記述の改訂・削除、finalize で設計・実装が `## TOBE` と食い違うとき、設計資料の対象や形式を決められないとき |
| `## TOBE` の振る舞いを変える判断 | run の差分が持続層の制約と食い違い、intent に合意を足して制約を改訂するかを決めるとき |
| 人の操作でしか直らない失敗 | `codiel` ラベルを作れないとき、認証切れなどで push や PR の作成が失敗したとき、未解決のスレッドでマージできないとき、Workflow の起動の失敗 |
| hook の確認 | hook が確認か拒否を返したとき |

このうち次の場面では、聞く前にオーケストレーターがアドバイザーサブエージェントへ相談します。アドバイザーは intent と discuss の記録を読み、答えと根拠の箇所か、「記録に無いので人に回す」を返します。人に聞くのは、後者が返った問いだけです。相談の結果は `reports/decisions.md` に残ります。

- 作業者が判断できずに返したときと、委譲や環境の失敗が続いたとき
- Workflow モードでサブが返した問い
- intent-sync での、持続層の記述の改訂・削除の案
- finalize で、設計・実装が `## TOBE` と食い違うとき

認証切れのように人の操作でしか直らない失敗、`## TOBE` の振る舞いを変える判断、hook が確認か拒否を返した問いは、相談せずに聞きます。

pr フェーズの前に run の外のファイルが残るときは、聞かずに残したまま進み、finalize の結果レポートに一覧します。そのファイルはコミットにも PR にも入りません。Workflow モードのサブの worktree はマージの後に消えるので、残ったファイルは `.codiel/runs/<slug>/subs/<サブ>/reports/outside-files/` にコピーします。test-code で作業者が `cases.md` の誤りを報告したときは、Claude が `## TOBE` と設計書に照らして直すかを決め、`reports/decisions.md` に残します。

run の途中でフェーズを止めて聞く場面では、オーケストレーターが `mark-ask` で run を `awaiting_human` にしてから AskUserQuestion で聞き、答えを受けて `resume` で再開します。問いには、続ける答えのほかに「中止」を入れます。「中止」を選ぶと、片付けの後に run を止めます。次の場面は、この流れに当たりません。

- intent フェーズに残る確認と、ドメインごとの担当範囲を持たせずに進めてよいか(unscoped)の確認は、run の作成や再開の前に聞くので、`mark-ask` を使いません。
- adjust の間は `mark-ask` を使えないので、AskUserQuestion だけで聞きます。

#### 止まった run の再開(`reopen`)

1つの run は `.codiel/runs/<slug>/state.json` を1つだけ持ちます。1.2 までの try(`try-<n>/`)は廃止しました。再開できるのは、`stopped` の run と、finalize の後で PR の結末を待つ `awaiting_outcome` の run です。止まった run には `/codiel:run` が `codiel-state reopen` を呼び、同じ state のまま戻り先のフェーズから再開します。`awaiting_outcome` の run は、PR が開いている間(PR の無い run では、git の履歴から取り込みを確かめられない間)だけ、adjust に戻します。`completed` と `rejected` の run は、新しい slug の intent で始めてください。例外は、intent だけを残して終えた run です。同じ intent から本来の run を始められます。文書だけを直したいときは、intent のパスの後に「文書だけ直して」と書いてください。PR の結末を待つ run を除き、run の状態を変えずに文書を直します。

- フェーズを戻すと、戻す前の state と戻したフェーズの記録は `rewinds/<m>/` へ移り、`reports/` のファイルの番号は続きから数えます。
- 戻した後は、戻した時点の HEAD を、連続性の検査の起点にします。ブランチに残ったコードのコミットは、検査の対象にしません。残ったコードには、adjust で直したコードも含みます。

#### adjust フェーズ

adjust は、run の規則に縛られずに人と AI が会話し、修正と Issue の起票ができるフェーズです。triage の後に入るほか、どのフェーズの途中でも発言で割り込めます。

triage の後の adjust は既定で無効で、run はそのまま finalize へ進みます。行うには、環境変数 `AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE` に `1`・`true`・`on` のどれかを設定して、Claude Code を起動します。値は run を作るときにだけ読んで `state.json` に記録するので、途中で変えてもその run の進み方は変わりません。この値を記録していない run(1.4 以前で作った run)は、triage の後に adjust を行います。

発言で割り込んだときと、PR 待ちの run を再開したときは、値に関係なく adjust に入ります。triage まで済んだ run を `stop` して再開し、戻り先に adjust を選んだときも同じです。

- 修正は `codiel(adjust): <要約> (<slug>)` でコミットします。adjust の間は、`git push` と PR の作成を hook が拒みます。PR の作成を拒むのは GitHub だけです。
- adjust の途中で `stop` した run があるうちは、hook がその run の作業ツリーからの push と PR の作成を、ブランチを問わず拒みます。別の run も始められません。直しかけの変更を PR へ出さないためです。AI はこの拒否を受けると、自分で再開せずに人へ伝えます。
  - 解除するには、その run の intent のパスで `/codiel:run` を実行して再開し(戻り先は人が決めます)、`adjust-end` で adjust を終えます。adjust の途中でもう一度 `stop` すると、同じ拒否に戻ります。
  - 再開せずに捨てるときは、`codiel-state reopen --slug <slug> --to <adjust 以外のフェーズ>` の後に `stop` で止めます。adjust で入れたコミットの印(`adjustBaseHead`)が消えます。
  - 進行中の run が別にあると再開できないので、先にその run を止めます。止めた adjust の run が2つ以上あるときは、1つずつ上のどちらかで片付けます。
  - state.json を読めない run も、止めた adjust の run かを確かめられないので同じに扱います。その run の state を直すか、run のディレクトリを片付けるまで拒みます。
  - run ブランチを消していると再開できません。`git switch -c codiel/<slug> <ブランチを消す前のコミット>` で作り直してから再開します。
- どのフェーズの途中でも、待っている問いへの答えでない発言で adjust に割り込めます。対象は、run の成果物か進め方を変える要望です。進み具合の質問や「続けて」は、割り込みに当たりません。答えか割り込みか迷うときは、どちらとして扱うかを聞きます。合図はスキルの文面で見分けるので、答えと取り違えたときは adjust に入りません。
- 割り込みで足した要望は、その run に含めます。intent 文書・設計書・テスト・製品のコードのうち作成済みのものを、AI が adjust の中で直します。直し終えたら、割り込む前の続きから再開します。intent フェーズからやり直すことも、戻り先を聞くこともありません。後のフェーズで作る成果物は、そのフェーズが作ります。
- 今回に含めないと決めた要望は、intent 文書の `## 非スコープ` に記録します。
- 割り込みの adjust は、直し終えたら人の合図を待たずに終えます。triage の後の adjust と、PR 待ちから戻った adjust は、人が終わりを告げるまで待ち、その後に finalize を行います。
- 前のフェーズからやり直したいときは、run を止めて再開し、戻り先のフェーズを選びます。

直す範囲と、終える前に通すテストは、`skills/orchestrating-runs/references/adjust.md` の「要望の反映」にあります。

実装フェーズでは、依存関係の無い開発ステップを worktree(`.codiel/worktrees/` 配下の一時ディレクトリ)
に分けて並列に進めます。ステップは実装を終えたものから run ブランチへマージされ、
`.codiel/worktrees/` の中身はマージ後または run の終了時に削除されます(`.git/info/exclude` に
追加されるため、通常の `git status` には現れません)。

委譲の待ちが無いフェーズの境目(state の `waits` が空のとき)では、新しいセッションへ移って構いません。移った先で `/codiel:run` を実行すると、未完了の run が再開手順に従って続きます。長い run でセッションの文脈が膨らんだときに、この切り替えで消費を抑えられます。

テストの仕様(`spec.md`・`cases.md`)は、`.codiel/config.json` の `testsDir`(既定は `docs/codiel/tests`)配下に
機能単位で永続します。テストコードの置き場はプロジェクトの規約に従って決まり、置いたパスは各 `spec.md`
の `tests` に記録されます。run の文書(`agenda.md`・`discussion.md`・`design.md`・`dev-plan.md`)は
`runsDir`(既定は `docs/codiel/runs`)の `<slug>/` に置きます。`testsDir` と `runsDir` は
repoRoot からの相対パスで書きます。値は、空でない文字列で、絶対パスでなく、`..` を含まないものだけが使えます。
不正な値のときは、codiel-state が理由を示して失敗します。`.codiel/config.json` の未知のキーは無視されます(`hosts` の中を除く)。

チケットを置くサービスとコードを置くサービスは、`.codiel/config.json` の次のキーで別々に選びます。片方だけを書くこともできます。
`/codiel:init` が聞き取って書きます。`auto` のときとキーが無いときは、run の開始時に remote から自動で判定します。remote が GitHub で `gh` が認証済みなら GitHub を、それ以外は「使わない」を選びます。
サービスを書いたのに、CLI が無いか認証が通らなくて使えないときは、run を始めずに止まり、足りないものを示します。

| キー | 値 |
|---|---|
| `ticket` | `auto`・`github`・`gitlab`・`backlog`・`none`(使わない) |
| `vcs` | `auto`・`github`・`gitlab`・`backlog`・`artifacts`(Cloudflare Artifacts)・`none`(使わない) |
| `ticketProject` | チケットを置くプロジェクト。GitHub は `owner/repo`(`*.ghe.com` は `<ホスト>/owner/repo`)、GitLab は `group/project`、Backlog はプロジェクトキー。`ticket` に `github`・`gitlab`・`backlog` を書いたときだけ使える。書かなければ remote のリポジトリと同じプロジェクトを使うので、チケットとコードを別のサービスに置くときに書く |
| `hosts` | `gitlab` と `backlog` の URL。GitLab は、remote が `gitlab.com` でないときに書く。使う GitLab が `gitlab.com` でも書く。Backlog は、スペースの URL を必ず書く。`{ "backlog": "https://example.backlog.com" }` の形で、パスと認証情報を付けずに書く(`http` も可)。既定のポートは付けず、日本語のドメインは `xn--` の形で書く |

たとえば、課題を Backlog に、コードを GitHub に置くときは、次のように書きます。PR の本文には課題の URL が入ります。

```json
{
  "ticket": "backlog",
  "vcs": "github",
  "ticketProject": "PROJ",
  "hosts": { "backlog": "https://example.backlog.com" }
}
```

一覧に無い値は、codiel-state が理由を示して失敗します。パスの下に置いた GitLab(`https://example.com/gitlab` の形)は指定できません。
`hosts` に書ける URL は、サービスごとに1つです。チケットを gitlab.com に、コードを自社で運用する GitLab に置く構成は指定できません。
`*.ghe.com` 以外のホストで運用する GitHub Enterprise Server も指定できません。

run が active・awaiting_human の間は、hook が `.codiel/config.json` への書き込みを拒みます。
run の途中で書き換えると、テストの保護が外れます。進行中の作業の単位が使う値とも食い違います。
`testsDir` と `runsDir` を書き換えるのは、run を止めるか終えてからにしてください。
値を書き換えると `.gitignore` の E2E の行が合わなくなり、`/codiel:run` が止まります。そのときは
`/codiel:init` をやり直すと新しい行が足されます。古い行は残るので、消すかどうかは利用者が決めてください。
`/codiel:run` か `/codiel:init` がドメインマップを書くよう案内したときは、run の途中でも、利用者が `domains` だけを書いて構いません。書いた変更は、run が終わるまでコミットせずに残してください。

E2E のテストは実行のたびに、仕様のディレクトリの `reports/` へ `results.json` と、成功なら `summary.md`、
失敗なら `failure.md` を置きます(frontend は各ケースの最後の画面の画像も残します)。途中でパスした実行と、
実装の前に Red を確かめた実行のレポートは、finalize で消えます。

### Workflow モード(`--workflow`)

`--workflow` を付けると、1つの要望(親 intent)を複数のサブ intent に分け、サブごとの作業を Claude Code の Workflow ツールで並列に進めます。人の作業で1日を超えそうな要望を、独立して閉じられる単位に分けて進めるときに使います。`--workflow` を付けない run は、1.1 と同じに動きます。

| 呼び出し | 動き |
| --- | --- |
| `/codiel:run --workflow` | 依頼から親 intent を作り、サブ intent へ分解して run を始めます。分解の結果は会話に示し、承認は求めません。1件に収まったときは、標準の run として進めます |
| `/codiel:run --workflow <親 intent のパス>` | 既にある親 intent と、それを `parent` に指定したサブ intent から始めます。サブ intent が無ければ、分解から進めます |
| `/codiel:run --workflow <親 Issue の番号>` | 親 Issue と、その子の Issue をすべて取り込んで、親 intent とサブ intent を作ります。取り込む子は聞きません。課題を置くサービスがあるときに使えます。閉じた子、別のリポジトリかプロジェクトの子、依頼で除くよう指定した子は取り込みません。子どうしの依存は、子の本文の `依存: #12, #13`(Backlog では `依存: PROJ-1, PROJ-2`)の形の行から読みます。Backlog では、親の番号の代わりに課題キーを渡します。GitHub では、Issue の依存の登録からも読みます。子の Issue が無いときは、標準の run を案内して終えます |

run は親 intent に1つだけ作られ、親ブランチ `codiel/<親の slug>` で進みます。サブ intent は、サブごとのブランチと worktree で次のように進みます。

1. 依存先がすべて親ブランチに入ったサブを、1体のエージェントが design から pr フェーズまで進めます。PR のあるサービスではサブ PR を作ります。依存の無いサブは、同時に進みます。
2. サブごとに、観点のレビューと修正を繰り返します。初回のレビューの所見はすべて直し、2回目以降は critical・high だけを直します。再レビューに critical・high が無くなったら終わります。直さなかった medium・low は、triage へ回ります。
3. レビューを終えたサブを、1件ずつ親ブランチへ入れます。サブ PR があれば、それをマージします。
4. すべてのサブが入ったら、親ブランチで test-loop から finalize までを進めます。PR のあるサービスでは、親 PR を1つ作ります。

Workflow の中のエージェントは、利用者と対話できません。確認が要るサブは止まり、ほかのサブが進んだ後にまとめて聞かれます。

課題を置くサービスがある run では、依頼で起票を頼むと、親 Issue とサブ Issue を起票し、親子としてつなぎます。頼まなければ起票しません。GitLab の子は task として作ります。Backlog では、プロジェクトの設定で子課題を使えるようにしておいてください。親 Issue には `codiel` と `story`、サブ Issue には `codiel` と `subtask` のラベルを付けます。ラベルが無ければ、起票の前に作ります。親 Issue の番号から始めたときは、既にあるラベルだけを付けます。

文書だけで終えるよう依頼に書くと、run を進めずに、親とサブの intent 文書を残して終えます。後から `--workflow <親 intent のパス>` で始めると Workflow モードで、`--workflow` を付けずに始めると親 intent だけの標準の run で進みます。

#### 使う前に確かめること

- Workflow ツールを使えるセッションで実行してください。使えないセッションでは、run を作らずに止まります。Workflow の実行の許可を求められたら、許可してください。
- サブの担当と修正の担当に Agent 定義を割り当てる運用では、書き込みと Bash の両方を持つ定義にしてください。どちらかを持たない定義を割り当てると、そのサブは失敗します。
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

共有しないのは次の置き場です。`.gitignore` の行で外すのは `.codiel/runs`・`.codiel/reports` と E2E のレポートの画像などで、
`.codiel/worktrees/` は run の最初の worktree の作成時に `.git/info/exclude` へ加わります。

- `.codiel/runs/`(run ごとの state・作業の単位の brief と報告・各回のテスト結果とレビュー所見)
- `.codiel/reports/`(`/codiel:test` の単独実行のレポート)
- `.codiel/worktrees/`
- E2E のレポートの画像とフレームワークのほかの成果物

各フェーズの作業は単位に分かれ、単位ごとに委譲するかどうかはセッションの運用方針で決まります(方針が無ければ Claude Code の判断)。委譲したときは、委譲はバックグラウンドで動き、完了は通知で届きます。委譲先は報告を最終の返答で返し、オーケストレーターが返答を `.codiel/runs/<slug>/waits/<id>.md` と報告のファイルへ書きます。委譲を出すたびに待ちを state に記録するので、待つ間は stop hook が止めません。セッションを途中で終えて再開すると、`waits/<id>.md` が書かれていない委譲は失われたものとして出し直します。

### 以前の版からの移行

以前のバージョンで `/codiel:init` を済ませたプロジェクトでも、`.gitignore` に Codiel 用の行が足りなければ、
更新後の `/codiel:run` が未初期化と判定して止まり、`/codiel:init` を案内します。
`/codiel:init` をやり直すと、足りない行が足されます。
`/codiel:init` の成果物は run の外のファイルなので、コミットは利用者が行ってください。

1.6 から、intent 文書の書式が変わりました。進行中の run は、前の書式のまま続けられます。更新の前にレビューを終えた run では、テストの無い振る舞いを確認した記録が残っていないので、finalize がその振る舞いを「要確認」と判定し、intent の `status` を `done` にしません。確認できたら、`status` を自分で `done` に直してください。

1.6 から、intent 文書の承認を求めなくなりました。規模も Claude が決めます。前のように規模を選びたいとき、intent フェーズで Issue を起票したいとき、文書だけで終えたいときは、依頼に書いてください。更新の前に承認を待っていたドラフトは、`docs/intents/` に `status: proposed` で残っています。そのパスを `/codiel:run` に渡すと、続きから始められます。Workflow モードのドラフトなら、`--workflow` を付けて親のパスを渡してください。既にある文書の書き直しを待っていたドラフトは、`.codiel/runs/<slug>/intent-drafts/` に残ります。1.6 は読まないので、使うときは元の文書に写してから始めてください。`status` を `abandoned` にして外していたサブ intent は、親も `abandoned` だと、やり直したときに取り込まれます。外したままにするサブは `withdrawn` に直してください。

1.6 から、adjust を終えるときに戻り先のフェーズを選ばなくなりました。途中で出した要望は adjust の中で反映し、割り込む前の続きから再開します。前のフェーズからやり直すときは、run を止めて再開してください。更新の前に adjust に入っていた run では、`.codiel/runs/<slug>/intent-drafts/` に下書きした要望が反映されずに残ります。更新の前に adjust を終えるか、更新した後の adjust で下書きの要望を伝え直してください。

1.5.5 から、ドメインマップの置き場が `ARCHITECTURE.md` の `metatron:domains` のブロックから、`.codiel/config.json` の `domains` に変わりました。

- 更新したら `/codiel:init` を実行してください。ブロックが残っていれば、その中身を案として示し、承認を得て書きます。使われなくなったブロックは消して構いません。実行せずに `/codiel:run` を始めると、移し方を案内したうえで、担当範囲を分けずに進めるかを聞きます。
- 進行中の run は、終えてから更新してください。更新した後に再開したときは、`config.json` に書く内容を示すので、自分で書き、コミットせずに再開してください。コミットは run が終わってから、ベースブランチで行うか、run ブランチで行って push します。途中でコミットすると、後のフェーズを始められないことがあります。前のフェーズへ戻すときだけは、戻す前にコミットしてください。
- `metatron.config.json` は読みません。サブフォルダに置いていたプロジェクトでは、`CLAUDE.md`・`README.md`・`ARCHITECTURE.md` を git のルートから読みます。

1.5.1 から、`/codiel:init` は `CLAUDE.md` に `## Codiel` を書きません。run に必要な規則は、run が読むスキルにあります。以前のバージョンが書いた `## Codiel` は残っていても run を始められます。`/codiel:init` をやり直すと、`.claude/rules/codiel.md` と合わせて消すかを聞きます。
run の外で作業する AI には、次の規則が伝わらなくなります。続けて守らせたいプロジェクトでは、`CLAUDE.md` に自分で書いてください。見出しは `## Codiel` 以外にします。`## Codiel` にすると、`/codiel:init` のたびに消すかを聞かれます。

- 振る舞いを変えたら、`<testsDir>` の `spec.md` と `cases.md` も直す
- `docs/intents/domains/` と `docs/intents/design/` を、intent-sync の外で書き換えない
- マージした変更で障害が起きたら、incident として申告する

1.5.1 から、`/codiel:init` が `.gitignore` に足す行は `.codiel/runs` と `.codiel/reports` です(以前は末尾に `/` がありました)。
`/` 付きの行は git がシンボリックリンクに適用しないので、この2つをリンクにしても git に載らないようにしました。
リンクにしていなければ、`/` 付きの行のままで使えます。リンクにしたプロジェクトに `/` 付きの行しか無いと、
`/codiel:run` が止まって `/codiel:init` を案内します。

1.1 へ上げたら、`/codiel:init` をやり直してください。GitHub のリポジトリで `codiel` ラベルが無ければ、作るかを聞きます。

1.0.x では修正のループに 5 回の上限があり、超えると run が `awaiting_human` で止まりました。1.1 では上限を外したので、そのように止まった run は `/codiel:run` で再開すると、そのまま修正を続けます。上限が無いので、修正が収束しない run は、人が止めるまで続きます。

1.2 へ上げても、`--workflow` を付けない run は 1.1 と同じに動きます。1.2 で作った run を、1.1.x へ戻したプラグインで続けないでください。1.1.x は、1.2 が state に足した `workflow` のフェーズを知りません。Workflow モードの run は続けられず、標準の run でも、文書だけ残して終える操作が拒否されます。戻すときは、進行中の run を 1.2 で終えてからにしてください。

1.3 へ上げるときは、次の点に注意してください。

- 1.2 で始めた run(`.codiel/runs/<slug>/try-<n>/` に state を持つ run)は、1.3 で続けられず、hook も守りません。1.2 のうちに終えるか、1.3 の `stop` で止めてから新しい slug の intent で始めてください。1.2 の intent を使い直すときは、intent のファイル名と frontmatter の `run` を新しい slug に付け直します。
- `/codiel:run` は、`try-<n>/` を持つ `active`・`awaiting_human` の run があると、run を作らずに止まって手順を案内します。`awaiting_outcome` の古い run は止めず、PR の結末を記録するだけです。PR が開いている間も、1.3 の run を始められます。
- 止めた 1.2 の run を新しい slug で始めても、前の `codiel/<旧 slug>` のコミットと開いている PR は引き継がれません。使うときは手で取り込んでください。
- 1.2 で intent だけを残して終えた run は、1.3 で同じ intent から本来の run を始められません。slug を付け直して始めてください。
- サブのブランチは `codiel/<親>--<サブ>[.r<m>]` に変わりました。コミットの件名の `try-<n>` もありません。
- `.gitignore` に要る E2E の行が変わりました(`<testsDir>/e2e/**/reports/[0-9]*-*` とその `/**`・`results.json` などの否定の行)。更新後の `/codiel:run` は、行が足りないと止まって `/codiel:init` を案内します。`/codiel:init` をやり直すと新しい行が足されます。古い行は残るので、消すかどうかは利用者が決めてください。
- 次のものを廃止しました。PR の前のタスクレビューと `step-update` の `--review`・`--review-summary`(使うと、廃止した旨のエラーで止まります)、`sub-add --merged`、`subs --try`、carry-over フェーズ、`stop --reason intent-updated` です。run の途中の要望の追加は adjust で扱います。
- review の観点は、frontend・backend・data・infra を `application` にまとめ、`application`・`doc`・`security`・`generic` の4つにしました。

1.4 へ上げるときは、次の点に注意してください。1.4 は、1.3 までの Raguel のゲート(各フェーズの成果物を検査して PROCEED・ASK・STOP を返す仕組み)を廃止しました。Jev(TypeSafe AI による判定)、Auto Ask、判例と抑止、保護パスも無くなりました。各フェーズの成果物は、人の承認と review フェーズの観点で確かめます。

- 1.3 で始めた実行中の run は、移行の操作なしで 1.4 で続けられます。state に残る古い項目は読み飛ばされます。1.3 で Raguel の判定の待ちになっていた run は、`/codiel:run` で再開すると、再開の前に続けるか中止するかを聞かれます。1.3 で Raguel の STOP によって止めた run も、ほかの止めた run と同じく `/codiel:run` で再開でき、人の承認を求められません。
- `/codiel:init` を実行すると、`.codiel/config.json` の `raguel` キーと `raguel.config.yaml` を消すかを聞かれます。断ると残りますが、codiel は読みません。run が active・awaiting_human の間は `raguel` キーを残すので、消すときは run を終えてからやり直してください。
- `TYPESAFE_API_KEY` は、codiel では使いません。
- GitHub のほかに GitLab・Backlog・Cloudflare Artifacts と連携できるようになりました。設定を書かないプロジェクトは、1.3 までと同じに GitHub を自動で見分けます。
- Raguel MCP の登録は無くなりました(`raguel-mcp/` と `.mcp.json` を削除しました)。サブの担当の Agent 定義の `tools` に `mcp__plugin_codiel_raguel` で始まるツールを入れていたときは、外してください。
- `~/.raguel`(`raguel.storage.casesDir` で変えていたときは、その置き場)に残る記録は codiel が読まないので、消してかまいません。`.gitignore` に自分で書いた Raguel の記録の置き場の行は、`/codiel:init` が消しません。
- codiel-state は、評価 ID と承認のフラグを受けません。`--evaluation-id`・`--verdict`・`--human-approved`・`--jev-approved` は、どのコマンドに渡しても、1.4 で無くなった旨のエラーで失敗します。`mark-ask` の `--kind` は、エラーにならず、値ごと読み飛ばされます。

### 既知の限界

軽量な run には discuss も design のレビューもありません。会話に示した振る舞いの一覧を読まなければ、
Claude が依頼を取り違えていても、PR のレビューまで気付く場所がありません。

`.codiel` は git のルートに置いてください。git のルートの下のディレクトリ(たとえば `app/.codiel`)に置くと、
`/codiel:init` が足す `.gitignore` の行が当たらず、`.codiel/runs/` などが `git status` に出続けます。

`.gitignore` に足す E2E の行は testsDir をエスケープせずに使います。testsDir に `#` や `!` で始まる名前、空白、
`[` などを含めると、行が意図どおりに当たりません。testsDir にはこれらを含まない名前を使ってください。

詳細は [`docs/DESIGN.md`](./docs/DESIGN.md) を参照してください(「全体フロー」にフェーズの流れ、
「成果物と state 管理」から「docs」までのセクションに state・テスト資産モデル・test-loop の詳細・スキル・
作業の単位と契約・hooks 仕様などを記載)。Codiel は Agent 定義を同梱しません。
Codiel が決めるのは、各フェーズの作業の単位・入出力・書いてよい範囲の契約だけです。単位を委譲するか、
どの定義に委譲するかは、プロジェクトの Agent 定義やセッションの運用方針に任せます。方針が無ければ Claude Code の判断に任せ、
Codiel は既定の委譲先を持ちません。

run が active な間は、gh-utility のスキル(`issue-craft` など)から GitHub へ投稿しないでください。
投稿する本文に codiel のマーカー `<!-- codiel:generated -->` が付かないため、codiel の hook に
deny されます。intent フェーズで頼まれた Issue の起票は run の作成前に行うため、この制限の対象外です。

#### Workflow モードの限界

- 進行中か止めた run に、サブ intent を足せません。足すときは、別の親 intent で始めてください。
- 1体のエージェントが、1つのサブ intent を design からサブ PR まで続けて進めます。サブ intent が大きいと、エージェントの文脈が足りなくなります。分解の粒度が、1体の作業量の上限になります。
- サブの design は、レビューしません。
- 人への確認は、Workflow が終わるまで待たされます。Workflow の実行中にセッションが切れると、返るはずだった問いは失われ、再開のときに新しいサイクルから始まります。
- サブの中止を選ぶと、親の run ごと止まります。親ブランチに入っていないサブは、`reopen` の後に design からやり直しになります。
- hook は、どのサブの担当の書き込みかを見分けません。あるサブの担当が自分の worktree の外(別のサブの worktree を含む)へ書き込んでも止めず、サブの範囲は担当への契約が守ります。範囲の外の変更は、親の run の test-loop と review が見つけます。
- レビューの担当に割り当てる Agent 定義は、観点によらず1つです。観点ごとに定義を変えられません。
- 修正のループに上限が無いので、あるサブで採用した所見が新しい所見を呼び続けるか、NG のテストケースが出続けると、Workflow が終わりません。利用者が止めるまで、次のサイクルに進みません。上限を設けないのは 1.1 からの決まりです。
- 依存しないサブは同時に進むので、サブをまたいでテストが同時に走ります。ポートやデータベースを取り合うテストは、失敗することがあります。
- 親 PR のレビューは、サブ PR のレビューと範囲が重なります。
- 別のセッションで、別の親 run を同時に進めることはできません。
- リモートに残ったサブのブランチは、finalize で消しません。
- サブの担当とオーケストレーターは、`cd` の後に `git` を呼ぶコマンドを使います。Claude Code は、この形のコマンドに許可の確認を出します。サブ3件の run で、67回と92回出ました。ほかの操作への確認を合わせると、1本の run で590〜730回でした。
- 同時に進めたサブが同じファイルに行を足すと、親ブランチへ入れる前の取り込みで競合します。テスト仕様か記録したテストが競合したときは、取り込みを取り消し、そのサブをレビューと修正に戻して担当が直します。
- サブの中の作業の単位は、報告をファイルに残しません。要約だけが、サブの state に残ります。サブの E2E の実行は、`results.json` と、失敗したときの `failure.md` だけを残します。テストが失敗することを確かめる実行では、`failure.md` も残しません。

#### hook のガードが止めるもの・止めないもの

codiel の hook(guard-bash・guard-write)は、AI の誤操作を止める安全網です。意図的な回避は防ぎません。
PR・Issue・コメントの投稿を検査するのは、`gh` と GitHub の API だけです。`glab` と `bee` での投稿は検査しません。`git push` は、どのサービスでも検査します。

- 止めるもの: AI が Write・Edit・Bash を通常の書き方で使ったときの、保護対象(`state.json`・run 中の `.codiel/config.json` など)への変更と、フェーズに合わない GitHub への投稿や push です。`state.json` への書き込みは、Windows で同じファイルを指す別の書き方(`state.json::$DATA`・`STATE~1.JSO` など)でも、Edit・Write なら拒否します。`state.json` と `.codiel/config.json` への書き込みと、implement から後のフェーズ(Workflow モードの workflow フェーズを含む)での記録したテストとテスト仕様の書き換えは拒否します。test-loop と fix-loop で `set-test-edit` を呼んでいる間と、intent-sync での仕様の置き場への書き込みは通します。担当のドメインの範囲の外への書き込みは確認せず、範囲は担当への契約が守ります。`rm`、`cd` の後の相対パス、引用符で囲んだ引数も対象です。symlink を通したパスは、`state.json` と、Edit・Write による `.codiel/config.json` の書き換えだけが対象です。
- `.codiel/config.json` は `testsDir` と `runsDir` を持ちます。書き換えるとテストの保護が外れるので、run が active・awaiting_human の間は、Edit・Write と、Bash のリダイレクト・`tee`・`sed -i`・`cp`・`mv`・`rm`・`dd`・`install` による書き込みを拒みます。run を止めた後と終えた後は通します。
- push と PR の作成は、`git push`・`gh pr create` のほかの書き方も同じフェーズの条件で止めます。push とみなすのは、コミットを運ぶ書き込みだけです。止めるのは次の書き方です。
  - `gh api` と `curl` で GitHub の API に送る PR の作成(`repos/<owner>/<repo>/pulls` への POST、GraphQL の `createPullRequest`)
  - `gh api` と `curl` で GitHub の API に送る、コミットを運ぶ書き込み
    - REST: `contents/<パス>` への PUT・DELETE、`git/refs` への POST(ref の作成)、`git/refs/<ref>` への PATCH、`merges`・`merge-upstream`・`branches/<ブランチ>/rename` への POST、`pulls/<番号>/update-branch` への PUT
    - GraphQL: `createCommitOnBranch`・`createRef`・`updateRef`・`updateRefs`・`mergeBranch`・`updatePullRequestBranch`
  - git の alias(同じコマンドの `-c alias.…`・`git config alias.…`・`include.path` での取り込み、設定済みの alias)、変数とコマンド置換のサブコマンド(`git $p`・`git $(…)`)、コマンドの位置と `xargs`・`find -exec` の後ろの `git-push`、`send-pack`、`subtree push`、`hub push`・`hub pull-request`、gh の alias(本文が `api` で始まる alias は展開した `gh api` として読む)
  - `gh pr new`。gh が `create` の別名として受けるので、`create` と同じフェーズ・本文・ラベルの条件で止めます。`gh issue new` も `create` の別名として読み、本文の条件だけを適用します。
  - 操作の語の前にオプションを書いた `gh`(`gh pr -t view create`)。gh と同じく、`=` の無い長いオプションと1文字の短いオプションの次の語を値として読み飛ばします。
  - `git`・`gh` と操作の語の間にリダイレクトを書いた形(`git 2>/dev/null push`)。リダイレクト(`2>&1`・`&>`・`>|` など)の後ろに書いた引数も、同じコマンドの引数として読みます。
  - `python3 -c`・`node -e` など、インタプリタの `-c`・`-e` の値に書いたコードの中の `git push`・`gh pr create`(`xargs python3 -c`・`pnpm exec node -e` のように前置きのコマンドがあっても読む)
  - `env -S`・`env --split-string` の値に書いたコマンド
  - `xargs git push`・`eval "git push"`・`$(git push)`・`find -exec git push` と、`git submodule foreach` の値・`git rebase` の `-x`・`--exec` の値に書いた push。`bash -c` と同じく、値を中のコマンドとして読みます。受け手がシェル(`bash`・`sh`・`zsh`・`dash`・`ksh`・`su`・`runuser`・`fish`・`pwsh`。`bash<<'EOF'` のように空白が無い形と、`cat <<EOF | bash` のように同じパイプラインにあるものを含む)の heredoc と here-string の本文、`-c` の値(`-ce`・`-xc` の束と、`-c -e` の形を含む。pwsh は `-Command`)も同じです。`cat > file <<EOF` のように受け手がシェルでない本文は読みません。
  - git の alias は、hook の cwd と、`cd`・`pushd`(前の `cd` の行き先へ積み重ねて解く)・`-C`・`--chdir` で指したディレクトリの設定から読み、中身が push なら止めます。同じコマンドで alias を定義しているとき(`-c alias.…`・`git config alias.…`・`include.path`・`--config-env`、`.git/config` や `gitconfig` へのリダイレクト・`tee`・`sed -i`・`git config --file` による書き込み。`grep`・`cat` で読むだけなら含みません)は、設定にまだ無いので、git の組み込みでないサブコマンドを push とみなします。gh も、同じコマンドの `gh alias set`・`gh alias import` の後は、未知のコマンドを PR の作成と push の両方とみなします。push でない alias(`cd x && git st`)は止めません。
  - 取り消しにくい場所への `rm -rf`。コマンドの位置(前置き・`eval`・`xargs`・`find -exec` の後ろを含む)の `rm` で、再帰(`-r`・`-R`・`--recursive`)と強制(`-f`・`--force`)の両方があるとき、`/`・`~`・`$HOME` で始まる引数だけを判定します。相対パスと、ほかの変数・コマンド置換で始まる引数は判定しません。リダイレクトの演算子と行き先は引数に数えません。変数・コマンド置換・グロブ・`{}` を含む区切りがあれば、その手前までを消す対象にします(`~/${NAME}` はホーム、`<root>/*` は `<root>`)。`..` と symlink は解決します。止めるのは、消す対象が `/`・ホームかその祖先、ほかのユーザーのホーム、システムの最上位のディレクトリ(`/etc`・`/usr` など)・`/tmp`・ドライブのルート(`/mnt/c` など)そのもののときと、cwd や `cd` の行き先の作業ツリーとその主の作業ツリーのルートかその祖先、`.git`・`.claude/worktrees`・`.codiel/worktrees` かその中か祖先のときです(cwd の worktree の中は除く)。`/tmp` や作業用のディレクトリなど、それ以外の場所は通します。worktree は `git worktree remove`(`--force` なし)で消すよう案内します。`find -exec rm -rf {} +` は `{}` を `find` の始点として判定し、`-name`・`-iname`・`-path`・`-ipath`・`-regex`・`-iregex`、値が 1 以上の `-mindepth` の絞り込みが `-exec` より前に無ければ、始点そのものを消すものとして扱います。絞り込みがあれば作業ツリーのルートも通します(`-type`・`-mmin`・`-newer`・`-user` は絞り込みに数えません)。切った区切りより後ろに `..` があるときも止めます。字句解析できない行では、`rm` の語をすべて起動とみなします。`echo rm -rf …`・`git rm -rf …` は判定しません。
  - hook の cwd がプロジェクトの外でも、`git -C <プロジェクト>`・`cd <プロジェクト> &&` で指したプロジェクトの run で判定します。指した先に active な run が複数あれば、すべてで判定し、どれかが拒めば拒みます。
- GraphQL に送る中身を読めないとき(`--input -`・`-d @-`・読めないファイル)は、PR の作成と push の両方とみなします。REST はメソッドとエンドポイントで決めるので、中身を読めなくても書き込みとみなしません。`@<パス>` をファイルとして読むのは、`gh api` の `-F`・`--field`・`--input` と、`curl` のデータのオプション・`-F`・`-T` だけです。`gh api` の `-f` の `@` は文字列のまま送ります。
- run の中で `gh api`・`curl`・hub などで作る PR は、`codiel` ラベルを付けられないので、フェーズを問わず拒みます。workflow フェーズの間は、`gh api`・`curl` によるブランチへの書き込みも拒みます。宛先のブランチを確かめられないためです。
- 止めないもの: 引数の組み立てを意図的に変えた回避(`watch`・`trap`・`ssh`・インタプリタの中の `rm`、未知のラッパーの後ろのコマンドなど)と、hook の matcher が対象にしないツールです。MCP サーバーのツールによる書き込みには、GitHub の MCP サーバーを含めて hook が掛かりません。次の書き方も見分けません。
  - `ssh`・`docker run`・`docker exec` の中の削除。
  - 設定の置き場を環境変数や `--git-dir` で変えた alias(`GIT_DIR`・`HOME`・`XDG_CONFIG_HOME`・`GH_CONFIG_DIR` など)。`cd`・`-C` で指したディレクトリ以外の alias は読みません。変数で書いた `cd` の行き先(`cd "$OTHER"`)の alias も読みません。
  - heredoc の本文を `cat` で読み、コマンド置換や `source` を通してシェルへ渡す形(`bash -c "$(cat <<'EOF' …)"`・`eval "$(cat <<'EOF' …)"`・`source /dev/stdin <<'EOF'`)の中の削除と push。
  - 1 つのコマンドに本文付きの投稿が複数あるとき、一部の本文にマーカーが無いこと。マーカーはコマンド全体で探します。
  - スクリプトのファイルの中の push と PR の作成(`python3 deploy.py`・`./push.sh`)
  - コマンド名を変数で渡した起動(`$G push`)
  - run と無関係な worktree から、run のブランチを名指しした push(`git push origin codiel/<slug>`)、`GIT_DIR` か `--git-dir` で run の作業ツリーを指した push、run の作業ツリーのファイルを絶対パスで指した編集
  - 操作の語や書き込み先の前にプロセス置換を書いた形(`git 2> >(tee log) push`・`cp <(cat in) .codiel/config.json`)。`git` では、フェーズの条件が当たりません。
  - 引用符が閉じていないなど、字句解析できない行で、`2>&1` や `>|` の後ろに書いた引数
  - 引用符で囲んだ `<` か `>` だけの引数(`rm -r '<' .codiel/runs`)。リダイレクトと読むので、次の語を見落とします。
  - run の無いときと push できるフェーズでの、alias と `git send-pack` による force push と main・master への push(`git -c alias.p=push p origin main`)。常に止めるのは、`git push` と書いたものだけです。
  - `GIT_COMMON_DIR` などの環境変数で、別のリポジトリを指した push
  - `curl` 以外の HTTP クライアント(httpie など)と、`api.github.com` と `/api/v3`・`/api/graphql` の外の GitHub Enterprise のホスト
  - ref の削除(`git/refs` への DELETE、GraphQL の `deleteRef`)。ref の削除はコミットを運ばないので push とみなしません。サブのブランチを消す手順(`gh api …/git/refs/heads/<ブランチ> -X DELETE`)もこれに当たります。ref の作成は、API で作ったコミットを指せば push を経ずに新しいコミットのブランチができるので、push とみなします。
  - PR のマージ(`gh pr merge`・`pulls/<番号>/merge`・GraphQL の `mergePullRequest`)。マージが運ぶのは既にリモートにある PR のコミットだけで、手元の未検査のコミットを運ばないためです。サブ PR を親ブランチへ入れる手順もこれに当たります。
  - Bash による `.codiel/config.json` の書き換えのうち、symlink を通したパスと、`truncate`・`perl -i`・`python3 -c` など、拒否の対象に挙げたコマンド以外による書き込み
- guard-write は、プロジェクトとリポジトリの外(一時ディレクトリやプラグインのデータ置き場)への Edit・Write を判定せずに通します。run の間も、バックグラウンドで動く他のプラグイン(会話の記録など)が外の一時ファイルを書けるようにするためです。外のパスが symlink を通してプロジェクトの中を指すとき(symlink の後ろの `..` を含む)と、指す先がまだ無い symlink のときは、中への書き込みとして判定します。
- `.codiel/runs` をシンボリックリンクにして複数の worktree で共有しても、hook の制限が当たるのは、run を進めている作業ツリーだけです(1.5.4 から)。run と無関係な worktree では、push・PR の作成・セッションの終了・`.codiel/config.json` の編集を止めません。`state.json` の直接の編集は、どの worktree からも拒みます。
  - 別の worktree で run を再開すると、`codiel-state` がフェーズの開始か引き継ぎ(`claim`)のときに記録を書き換え、制限がその worktree に移ります。`/codiel:run` で再開すると、run のブランチに切り替えた後に引き継ぎます。run のブランチを元の worktree が使っている間は切り替えられないので、元の worktree で再開してください。
  - 1.5.3 までに記録した run と、作業ツリーが消えた run は、どの作業ツリーの run かを確かめられないので、共有するすべての worktree に制限が当たります。1.5.3 までの進行中の run は、再開するか次のフェーズを始めると絞られます。
  - `.codiel` のディレクトリ全体をリンクにしたときも、共有するすべての worktree に制限が当たります。共有するときは、`.codiel/runs` だけをリンクにしてください。
  - `.codiel` の無い worktree を run の作業ツリーの下(`.claude/worktrees/` など)に作ると、上の階層の `.codiel` を見つけるので、run と無関係でも制限が当たります。`.codiel/config.json` をコミットしておくと避けられます。
  - 同時に進められる run は、共有するすべての worktree を合わせて1つです。
- run の記録(`.codiel/runs/<slug>/`)への Edit・Write には、Claude Code の許可の確認を出しません。run が active か awaiting_human の間、allow-run-write が自動で許可します。`.codiel/runs` を別の作業ツリーへのシンボリックリンクにしていても、報告を書くたびに確認が出ることはありません。リンク先は `.codiel/runs` という名前の場所に限ります。`state.json` とサブの `archive/*.json`、記録の外へ出るリンクを通した書き込み、plan モード、Bash での書き込みは対象外です。確認なしで書かせたくないときは、`permissions.deny` に `Edit(.codiel/runs/**)` を書くと、そちらが優先されます。ただし、run は報告を書けなくなります。`permissions.ask` の規則と、ほかのプラグインの hook が求めた確認は、自動で許可されます。
- 書き込む内容の秘密情報は検査しません。秘密情報の混入は、review の security 観点が差分の文脈から所見にします。
- force push と main・master への push は、迷う書き方も止めます。heredoc でシェルへ渡す本文の push を拾うため、引用符の中や引数の中でも読みます。次のようなコマンドも拒まれます。
  - `git commit -m "… git push --force …"`
  - `grep "git push origin main" docs`
  - 拒まれたときは、メッセージを Write ツールでファイルに書いて `git commit -F <ファイル>` で渡してください。
- フェーズの判定に使う push は、字句解析で読んだコマンドの起動だけを数えます。引用符の中や引数の中の `git push`、`git checkout -b fix/git-push` のようなブランチ名の `git-push` は、push と読みません。`git-push` の語は、コマンドの位置と `xargs`・`find -exec` の後ろだけを読みます。引用符で囲まない `echo git push` の並びと、`xargs` の後ろの語は push とみなすので、push できないフェーズでは引用符で囲んでください。止めた adjust の run がある間も同じです。
- finalize の間に製品のファイルを書き換えてコミットすることは止めません。guard-write が拒否するのはテストの書き換えなどに限ります。変更は git で戻せて、ベースブランチへは人がマージします。
- パスの解釈が割れるとき(字句で畳んだパスと、symlink を辿った実体のパス)は、どちらかで保護対象に当たれば拒否します。

### `/codiel:test [<testsDir> からの相対パス>]`

`.codiel/config.json` の `testsDir`(既定 `docs/codiel/tests`)配下のテスト仕様に基づく回帰テストを、run とは
独立に単体実行します。引数を省略すると testsDir 全体、指定するとその配下の仕様のディレクトリだけが
対象です。起動時に1回、結末を待つ run の結末を同期します(「run の結末の記録」を参照)。
NG があってもコード修正の単位は始めず、結果を `.codiel/reports/` にレポートするだけに
留めます(run のフェーズは進めません)。

## セットアップ

1. このプラグインを Claude Code にインストールします(marketplace 経由、または `--plugin-dir` で直接指定)。
2. 対象プロジェクトのルートで `/codiel:init` を実行します。対話に答えると、
   `.codiel/config.json` / `.gitignore` の Codiel 用の行 /
   `.codiel/` 配下のディレクトリが用意されます。
3. `/codiel:run [<Issue番号> | <IssueのURL> | <intentパス> | <やりたいこと>]` で run を開始します。未初期化のまま `/codiel:run` を実行した場合は
   `/codiel:init` の実行を案内して終了します(フェイルクローズド)。

## 推奨 MCP サーバー(任意)

MCP サーバーを登録すると、作業者が仕様確認に利用できます。役に立つのは、ドキュメントの検索とブラウザ操作の MCP サーバーです。テスト・実装・レビューの作業者は、ブラウザを操作できるツールが付与されていれば画面挙動の確認にも使います。委譲先にどの MCP が付与されるかはプロジェクト側の定義によります。未接続でもエラーにはならず、利用可能な他のツールで作業を継続します。GitHub の操作は gh で行うので、GitHub の MCP サーバーは要りません。

## 開発手法

このプロジェクトでは、Node.js と pnpm のバージョンを `mise.toml` で固定しています。
パッケージマネージャーは pnpm です。
リンター・フォーマッターに Biome を使用しています。

## エディターについて

Biome 拡張機能を入れた VSCode を推奨しています。
`biome.json` はリポジトリルートにあるため、リンター・フォーマッターが効く関係でリポジトリルートを開いて作業するようにします。
