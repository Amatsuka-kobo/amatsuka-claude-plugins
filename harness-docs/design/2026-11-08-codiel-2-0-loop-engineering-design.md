# codiel 2.0 設計書: Epic ごとのセッションを自動で起動して回す Loop Engineering モード

- 日付: 2026-11-08
- 対象: plugins/codiel
- バージョン: 1.5.1 → 2.0.0(メジャー。ユーザーが確認済み)。実装中は 2.0.0-dev とする。予定表の表記は「Cosiel 2.0」で、Codiel 2.0 と確かめた
- 前提: 1.1 の設計書(`harness-docs/design/2026-11-08-codiel-1-1-executor-neutral-and-design-layer-design.md`)、1.2 の設計書(`harness-docs/design/2026-11-08-codiel-1-2-workflow-modes-design.md`)、両プラグインとの食い違い(`harness-docs/design/2026-11-08-agent-policy-better-agentics-gaps-for-codiel.md`)。ADR-014。共有ワークスペースの設計書(`harness-docs/design/2026-12-22-codiel-2-0-shared-workspace-design.md`。以下「ワークスペースの設計書」)。予行と到達の確認の設計書(`harness-docs/design/2026-12-23-codiel-2-0-rehearsal-and-arrival-check-design.md`。以下「予行と到達の確認の設計書」)
- 前提の設計書にある Raguel・Jev・Auto Ask の記述は、1.4.0 の廃止(`plugins/codiel/docs/DESIGN.md` の 18 章)より後の内容に読み替える
- 現行の挙動は、2026-12-23 に 1.5.1 のコードと手順書に合わせた。1.1・1.2 の設計書と食い違うときは、この設計書が示すコードと手順書を正とする
- プラグインのファイルのパスは、特に書かなければ `plugins/codiel/` からの相対で書く。ファイル名だけの `phase-workflow.md`・`sub-contract.md`・`advisor.md`・`outcome-sync.md` は `skills/orchestrating-runs/references/` に、`intent-common.md` は `references/` にある
- 「1.2 の Workflow」は、`workflows/implement-subs.js` と `workflows/review-fix-subs.js` を指す
- 課題の操作は `ticket` の設定、push・PR・マージは `vcs` の設定で決まる。「」で示すその操作の名前は、`references/services/ticket-<ticket>.md` と `references/services/vcs-<vcs>.md` の見出しである。見出しが「行わない」と書くサービスでは、その操作を飛ばす

## 0. 決まったこと

ユーザーと次を決めた。再検討しない。

| 番号 | 対象 | 決定 |
| --- | --- | --- |
| D1 | Loop | ユーザーの実現したいこと(Epic)を起点にユーザーストーリーマッピングを行い、ストーリーごとに Workflow Intents を起票する。各 intent と Issue の状態を管理し、必要なら新しいストーリーやタスクを起票しながら、全ストーリーを完結させる。その後に、できたものを実際に使って確かめ、確かめられた範囲で不足が無いか、残った不足の扱いをユーザーが決めたことを見て終える(2026-12-23 にユーザーが加えた。ストーリーをつないで使う工程が無かったため) |
| D2 | Loop | 既定で止まる場面は 6 つとする。金銭が絡む実装や判断、法的判断、取り消せない操作、セキュリティと個人情報、ユーザーの意図を変える判断、新しい外部依存の追加。この 6 つはアドバイザーサブエージェントに相談せず、人に聞く |
| D3 | Loop | ユーザーは起動時と Loop の途中で次を行える。その Loop だけの止まる条件を足す。個別のストーリーやタスクに状態を付け、Loop にその項目を飛ばさせるか、そこで止まらせる。別の Epic を足す。対応中の Epic にストーリーを足す |
| D4 | Loop | Epic の範囲外のストーリーが必要だと AI が判断したときは、自分では足さず、別 Epic として起票するかをユーザーに仰ぐ |
| D5 | Loop | Loop のセッションを経ずに人が直接加えた変化も取り込む。対象は、ストーリーの追加、対応中のストーリーへのタスクの追加、優先度の変更、非対応の指定である。これらへの対応では止まらない |
| D6 | Loop | ストーリーの親 PR は Epic のブランチへ出し、オーケストレーターがマージする(2026-12-21 にユーザーが改めた。Loop も 1 つの run であり、1 つのブランチの中で進めるため) |
| D7 | Loop | 各ストーリーの intent の承認は、起動時のストーリーマッピングの合意で代える。discuss は人が行う。起動時のストーリーマッピングで、ストーリーごとの論点までユーザーと詰める。途中で出た論点は、担当同士の相談で決まらなければアドバイザーサブエージェントに相談し、記録から答えが出ないものは `#質問` に載せて人に聞く |
| D8 | Loop | 1 つのセッションで扱う Epic は 1 つとし、Epic 全体を 1 つの run にする。ストーリーとサブ intent は run 内の state として管理し、個別の run にはしない |
| D9 | Loop | Epic のセッションは Workflow を起動し、ストーリーを入れ子にして、1.2 の Workflow を子として呼ぶ |
| D10 | Loop | 別の Epic は別のセッションで扱う。そのセッションは人の手ではなく自動で起動する |
| D11 | Loop | Epic のセッションが人に聞く内容は、共有ワークスペースの `#質問` に集める。ユーザーは、全体を見るセッションか HTML ビューアーで答える(2026-12-22 にユーザーが改めた。全体を見るセッションを開いていない間も答えられるようにするため) |
| D12 | Loop | Epic のセッションは、許可モード `auto` で起動する。設定では変えない |
| D17 | Loop | Epic Issue にはラベル `epic` を、1.1 の `codiel` と併記する。ストーリー Issue とサブ Issue は、1.2 の `story`・`subtask` を併記する |

D2 のうち、金銭・法的判断の 2 つはユーザーが挙げ、残りの 4 つは執筆者の提案をユーザーが選んだ。

D13〜D16・5 章・6 章・J12〜J14・2.0-S5〜S7 は欠番である。除いた決定と理由は 9 章にある。

## 1. 前提: バックグラウンドセッションと Workflow の性質

### 1.1 2026-11-08 の試験で確かめたこと

このリポジトリの対話セッションから、Claude Code 2.1.319 の `claude --bg` で試験用のセッションを 3 回起動して確かめた(試験の成果物は片付け済み)。

| 確かめたこと | 結果 |
| --- | --- |
| セッションの Bash から別のセッションを起動できるか | `claude --bg --name <名前> --permission-mode <モード> "<プロンプト>"` で起動できた。`claude agents --json` に `kind: background` で載る |
| 許可モードの影響 | `acceptEdits` では許可の確認で止まった(`claude agents --json` の `waitingFor: "permission prompt"`)。`auto` では一度も確認が出なかった(codiel の run が無い状態での試験) |
| 使えるツール | Workflow・Agent・Skill・AskUserQuestion・ListAgents・EnterWorktree をそのまま呼べた。SendMessage は ToolSearch で読み込んで使えた |
| メインのチェックアウトで起動したときの書き込み | Claude Code が即座に拒否した(「This background session hasn't isolated its changes yet. Call EnterWorktree first …」) |
| `git worktree add` で作った worktree の中で起動したとき | 拒否は 1 件も無かった。自分の worktree への書き込み、別の worktree の作成と書き込みとコミット、`git -C <メイン>` の読み取り、メインのチェックアウトの git に載らない場所への書き込み(Write と node のスクリプト)、メインを作業ディレクトリにした読み取りが、すべて通った |
| Bash の `cd` | 次の呼び出しに持ち越されなかった(「Shell cwd was reset to …」) |
| Workflow | 許可の確認なしで起動し、完了の通知を受けて結果を得た |
| セッション間のやり取り | SendMessage で、起動元のセッションへ結果を送れた。起動元が登録した「手すきになったら知らせる」通知(`notify_when_idle`)も届いた |
| 対話セッション自身の一覧 | `claude agents --json` は、対話セッション自身も `kind: interactive` と名前つきで返した |

### 1.2 公式ドキュメントで確かめたこと

| 性質 | 内容 | 出典 |
| --- | --- | --- |
| hook の `ask` | auto モードでも、PreToolUse の hook が返す `ask` は許可の確認に送られ、自動判定は裁かない。理由の文が Claude に見えるのは `deny` のときである | code.claude.com/docs/en/hooks.md の「PreToolUse ask decisions in auto mode」 |
| 手すきのセッションへのメッセージ | 受け手が手すきなら、そのメッセージで新しいターンを始める | cross-session-messaging.md |
| メッセージの保留 | 受け手の許可モードと、送り手が名乗る区分によって、メッセージが保留されることがある。送り手が bypass を名乗るときに保留が起きる | cross-session-messaging.md の「Control inbound messages」 |
| 一覧の既定 | `claude agents --json` の既定の出力は、動いているセッションと、作業中か止まっているバックグラウンドのセッションだけである。終わったものは `--all` で出る | agent-view.md |
| エージェントチーム | 実験的な機能で既定は無効。`/resume` でメンバーが戻らない。メンバーごとの worktree の記述が無い | agent-teams.md |

エージェントチームは、上の理由で使わない。Workflow とサブエージェントの性質は、1.2 の 1.1 のとおりである(Workflow のエージェントはユーザーと話せない、サブエージェントは Workflow を使えない)。

## 2. 全体の構成: 全体のセッションと Epic のセッション

```
全体のセッション(ユーザーが話す対話セッション。run を持たない)
  ├─ Epic の聞き取りとストーリーマッピング(ユーザーと対話)
  ├─ 予行(マップの承認の前に、ストーリーごとのコードの調査と、アプリの起動の確認を行う)
  ├─ Epic の worktree の用意と、Epic のセッションの起動(claude --bg --permission-mode auto)
  ├─ `#質問` に載った質問を `wait` で知り、ユーザーに聞き、答えをワークスペースに書く
  └─ ユーザーの指示(保留・非対応など)を Epic のセッションへ伝える

Epic のセッション(バックグラウンド。Epic ごとに 1 つ。Epic の run を 1 つ持つ)
  ├─ .codiel/epics/<Epic>/ の worktree(Epic のブランチ)を作業ディレクトリにして動く
  ├─ ストーリーごとに Workflow を起動し、並列に進める
  │    └─ ストーリーの Workflow は、1.2 の Workflow を子として呼ぶ
  ├─ チェックポイントで、人が加えた変化を取り込み、終わったストーリーを Epic のブランチへマージする
  ├─ 全ストーリーが片付いたら、到達の確認(できたものを使って確かめる)を行う
  └─ 人に聞く内容を `#質問` に載せ、手すきになって待つ

共有ワークスペース(プロジェクトに 1 つ。`.codiel/workspace/`)
  └─ 担当・Epic のセッション・全体のセッション・ユーザーが、議題ごとにやり取りする
```

- 全体のセッションは、ユーザーが `/codiel:loop`(新設のコマンド)で始める。
- 全体のセッションでは run を作らない。
- 共有ワークスペースの作りと、担当同士の相談の進め方は、ワークスペースの設計書に従う。
- 予行と到達の確認の進め方は、予行と到達の確認の設計書に従う。

## 3. 全体のセッション

### 3.1 始める前の確かめ

- 全体のセッションの許可モードが `bypassPermissions` なら、始めずに理由を報告する。Epic のセッションへ送る指示が保留されるためである(1.2 の表)。
- メインのチェックアウトに active な run があれば、始めずに理由を報告する。stop-guard と各 hook は、`cwd` が属する作業ツリーの run を見る(4.1)ので、全体のセッションにその run のガードが当たるためである。
- 全体のセッションは、Epic の worktree へ `cd` しない。パスを指定して読む。

### 3.2 Epic の聞き取りとストーリーマッピングはユーザーと行う

- Epic の聞き取りでは、ユーザーの言葉を原文のまま記録する。intent の ASIS / TOBE と同じ扱いにする。
- AI がストーリーマップの案を示し、ユーザーと詰める。マップには次を含める。
  - ユーザーの活動の並び(バックボーン)と、活動ごとのストーリー
  - ストーリーごとの文(「〜として、〜したい。なぜなら〜」の形)、受け入れ基準、依存、優先度
  - ストーリーごとの論点と、ユーザーが決めた内容(D7)
  - その Loop だけの止まる条件(D3)
- ストーリーの分け方がまとまったら、承認を求める前に予行を行う(予行と到達の確認の設計書の 3 章)。見つかった質問の答えと依存をマップに書き、取り合うファイルとアプリの起動のしかたを Epic 文書の材料に加える。
- ユーザーがマップを承認したら、その範囲のストーリーは intent の承認を省き、discuss はマップで決めた内容を使う(D7)。
- マップの承認を、その Epic の中の起票・ラベルの付与・Epic の範囲内のストーリーとタスクの追加の承認として扱う。`intent-common.md` の冒頭が求める、起票とラベル付与の明示承認を、Loop ではこの形で満たすと改める。
- 承認の後に、Epic Issue とストーリー Issue を「課題を起票する」で起票し、「親子をつなぐ」でつなぐ。起票とつなぎの順は、`intent-common.md` の「親 Issue とサブ Issue の起票とつなぎ」と同じにする。
- ラベルは、Epic Issue に `codiel` と `epic`、ストーリー Issue に `codiel` と `story`、サブ Issue に `codiel` と `subtask` を付ける(D17)。`epic` のラベルが無ければ、`codiel:init` か起票の前に作るかを聞く(`intent-common.md` の、`story`・`subtask` のラベルが無いときと同じ扱い)。
- 人が作った既存の Epic Issue から始めるときは、その番号を `/codiel:loop <Epic Issue の番号>` で渡す。「子の課題と依存を読む」が「行わない」のサービスでは受けない。
  - Epic Issue に `codiel` と `epic` が無ければ、聞かずに足す。
  - 配下のサブ Issue をストーリーの案として取り込み、ストーリーマッピングの材料にする。既定はすべてを取り込み、ユーザーが外すものを選べる。
  - 取り込むものに `codiel` と `story` が無ければ、マップの承認後に足す。外したものにはラベルを付けない。

### 3.3 Epic の worktree を作ってから Epic のセッションを起動する

1. 全体のセッションが、Epic のブランチ `codiel/epic-<Epic の slug>` と worktree `.codiel/epics/<Epic の slug>` を、ベースブランチから作る。`.codiel/epics/` は、初めて作るときに `.git/info/exclude` に足す(現行の `.codiel/worktrees/` と同じ扱い)。
2. その worktree に Epic 文書 `docs/intents/epics/<Epic の slug>.md` を書いてコミットする。予行の間に書いた下書きを写し、下書きは消す(予行と到達の確認の設計書の 3.1)。
3. その worktree を作業ディレクトリにして、Epic のセッションを起動する。

```
( cd <Epic の worktree> && CODIEL_LOOP_SESSION=1 claude --bg --name codiel-epic-<Epic の slug> --permission-mode auto "/codiel:run --loop <Epic 文書のパス>" )
```

- Epic の worktree は `.codiel/worktrees/<a>/<b>` の形の外に置く。hook がストーリーやサブの worktree と取り違えないためである(`src/hooks/guard-write.ts` の `WORKTREE_REL_RE`)。メインのチェックアウトへの解決は 4.1 のとおり `findMainRoot` を広げて行う。
- Epic のセッションがストーリーやサブの worktree を作るときは、メインのチェックアウトを基準にした絶対パス(`<メイン>/.codiel/worktrees/<Epic>/<ストーリー>` など)を使う。Epic のセッションの `cwd` は Epic の worktree なので、相対パスを指定すると、Epic の worktree の中に入れ子で作られてしまう。試験では、Epic の worktree の中で起動したセッションが、メインの下の `.codiel/worktrees/` に worktree を作って書き込めた(1.1)。
- 許可モードは `auto` に固定する(D12)。

### 3.4 `#質問` に質問が載ったら、ユーザーに聞く

- 全体のセッションは、ターンを終えるときに、ワークスペースの `wait` をバックグラウンドの Bash で動かす。`wait` は、新しい質問、質問への答え、Epic の完了、止まった Epic のセッションのどれかで終わる(ワークスペースの設計書の 5.5)。
- `wait` が質問で終わったら、`#質問` の未回答の質問(4.6)を読み、ユーザーに聞く。聞き方は、ビューアーの設定で変わる(ワークスペースの設計書の 6 章)。
- 答えはワークスペースに書く。Epic のセッションは、ワークスペースの `wait` の終わりで新しいターンを始める(4.7)。ビューアーで答えが書かれたときも同じである。
- Epic のセッションの一覧は、`.codiel/runs/` の `mode: loop` の run を正とする。セッションの ID は、ワークスペースの登録に記録したものを使う(ワークスペースの設計書の 5.5)。
- 全体のセッションを始め直したときは、全 Epic の未回答の質問・完了・停止をまとめて受け取ってから、`wait` を動かす(ワークスペースの設計書の 5.5)。
- `wait` が Epic のセッションの停止で終わったら、ワークスペースの設計書の 5.6 に従って起こす。`stopped` か `failed` のセッションと、同じ ID で続けられなかったセッションは、続けるかをユーザーに聞いてから起こす。プロセスがあるセッションには、SendMessage で続きを進めるよう伝える。
- Epic のセッションが許可の確認か画面での質問で止まっている(`claude agents --json` の `waitingFor`)ときは、その旨をユーザーに知らせる。4.8 で hook の `ask` を無くすので、起きない想定である。

### 3.5 ユーザーの指示を Epic のセッションへ伝える

- ユーザーが全体のセッションで、保留・非対応・中止・優先度の変更・ストーリーの追加・受け入れ基準の変更・止まる条件の追加を指示したら、全体のセッションは SendMessage で Epic のセッションへ伝える。プロセスが無ければ SendMessage は届かないので、指示をプロンプトにして、ワークスペースの設計書の 5.6 のコマンドで起こす。
- Epic のセッションは、受けた指示を次のチェックポイントで Epic 文書に反映する(4.5)。
- 全体のセッションは Epic 文書を直接書き換えない。Epic のセッションの書き換えとぶつかるためである。

### 3.6 別の Epic を足す

- ユーザーが全体のセッションで新しい Epic を始めると、3.2 と 3.3 の手順で、もう 1 つの Epic のセッションが起動する。
- Epic のセッション同士は、別々の worktree とブランチで動くので、git の操作はぶつからない。
- 2 つの Epic にまたがる取り決めは、`#インターフェース` で相談する。それでも 2 つの Epic が同じファイルを変えたときの衝突は、Epic のブランチをベースブランチへ入れる時点で起き、マージする人が解消する。

## 4. Epic のセッション

### 4.1 run を作業ツリーに結びつけ、作業ツリーごとに active な run を 1 つにする

- `codiel-state` のルートは、全コマンドで `findMainRoot` で解決する(`src/codiel-state-cli.ts`)。`.codiel/runs/` はメインのチェックアウトにだけ置く。メインのチェックアウトは、全体のセッションを始めた作業ツリーを指す。
- ただし現行の `findMainRoot`(`src/hooks/lib.ts`)は、パスが `/.codiel/worktrees/` を含むとき(`CODIEL_WORKTREES_RE`)だけ、その手前をメインとして返す。含まなければ `findProjectRoot` に回り、`.codiel/` がある最も近い祖先で止まる。`.codiel/config.json` は git で共有されるので、Epic の worktree の checkout にも `.codiel/` があり、探索は Epic の worktree 自身で止まる。そこで次を改める。
  - `CODIEL_WORKTREES_RE` を、`/.codiel/worktrees/` に加えて `/.codiel/epics/` も含むときに、その手前を返す形にする。
  - guard-write は、`.codiel/epics/<slug>/` の下への書き込みを、Epic の worktree のルートを基準に判定する。`WORKTREE_REL_RE` とは別の正規表現を足し、Epic の worktree の中の相対パスを取り直す。現行の worktree の扱いと同じく、中のファイルを `.codiel/` の下のファイルとみなして素通りさせない(現行の `.codiel/` の免除は、intent-sync・pr・review・triage・finalize のフェーズにある)。一方、メインの `.codiel/runs/<Epic>/` の下(`waits/`)への書き込みは、従来どおり通す。
- 文脈が圧縮された後に読み直す手順(`skills/orchestrating-runs/SKILL.md` の「手順ファイルと読む時点」)では、要約に slug が無いときに `get --active` を呼び、`active` か `awaiting_human` の run が 0 件か 2 件以上なら人に確かめている。Loop では Epic が複数動くので、`get --active` に作業ツリーで絞る引数を足し、Epic のセッションは自分の `cwd` の作業ツリーに結びついた run を読む。人には確かめない。
- 別の Epic は別のセッションで同時に動くので、「リポジトリ全体で active な run は 1 つ」の制限(`src/codiel-state.ts` の `init` と `reopen` が、別の slug の `active` か `awaiting_human` の run を見て断る)を、「作業ツリーごとに active な run は 1 つ」に改める。
  - state に、run を始めた作業ツリーのルートのパス(`worktreeRoot`)を記録する。
  - `init` と `reopen` は、同じ作業ツリーに `active` か `awaiting_human` の別の run があるときだけ断る。
- hook は、次の順で判定に使う state を選ぶ。
  1. 書き込み先のパスか、コマンドの作業ディレクトリの候補(`cd` の行き先・サブシェルの `cd`・`git -C`)を見る。それが、ある run の進みの表に記録した worktree の下なら、そのストーリーかサブの state を使う。
  2. それ以外は、hook の入力の `cwd` から作業ツリーのルートを求め、`worktreeRoot` がそのルートと一致する run を使う。Epic のセッションでは、Epic の worktree が `worktreeRoot` である。到達の確認に使う `.codiel/worktrees/<Epic>/arrival-<n>` は進みの表に無いので、ここに当たり、Epic の run の `loop` フェーズとして判定する。
  3. どれにも当たらなければ、run は無いものとして扱う。
- 作業ツリーの照合は実体パスで行う。`init` は `worktreeRoot` を実体パスで記録し、hook も `cwd` を `realpathOrAncestor` で実体にしてから照合する(guard-write の worktree の照合と同じ)。symlink を含む作業ディレクトリで照合が外れ、run が無いものとして扱われるのを防ぐ。
- `CODIEL_LOOP_SESSION=1` か、`cwd` が `.codiel/epics/` の下なのに 3 に落ちたときは、run が無いものとして通さず、4.8 と同じく `deny` と理由にする。
- stop-guard も、入力の `cwd` が属する作業ツリーの run だけを見る。メインセッションでは `cwd` が `cd` に追随するので、Epic のセッションは自分の worktree の外へ単独の `cd` をしない(サブシェルか `git -C` を使う)。
- 1.x の run は、`worktreeRoot` がメインのチェックアウトである run として、そのまま動く。`worktreeRoot` の無い state は、メインのチェックアウトの run と見なす。

### 4.2 Epic の run の形

- Epic の run は 1 つのブランチ(Epic のブランチ)を持ち、ストーリーの成果はそこへマージする。
- Epic の run は、`init --epic <Epic 文書のパス> --slug <Epic の slug>` で作る。intent の無い run とする。
  - `mode` は `loop`、`branch` は `codiel/epic-<Epic の slug>`、`worktreeRoot` は Epic の worktree とする。
  - Epic 文書のパスは `docs/intents/epics/<slug>.md` で、現行の `--intent` の形の検査(`src/codiel-state.ts` の `INTENT_PATH_RE`)は当てない。
  - 現行の `init` は、`codiel/<slug>` のブランチが既にあれば失敗する(`gitBranchExists`)。Epic のブランチは全体のセッションが先に作る(3.3)ので、`--epic` のときはこの検査を反転させ、`codiel/epic-<slug>` が存在することを求める。
- Epic の run は、ステージ表に足す新しいゲート無しのフェーズ `loop` だけを使い、ほかのフェーズは `SKIPPED` で作る。
  - `loop` は、`STAGES` の discuss と `workflow` の間に足す。
  - `mode` が `loop` でない run と、ストーリー・サブの state では、`loop` を `SKIPPED` で作る(`MODE_SKIPPED`)。`readState` は、欠けた `loop` のキーを `SKIPPED` で補う。
- Epic の run は PR を作らない。全ストーリーが終わったら(4.9)、`complete-phase loop` の後に `close --reason loop-complete` で `awaiting_outcome` にする。結末は、Epic のブランチがベースブランチへ入るか却下されたときに決まる(4.9)。
  - 現行の `close` は、`branch` が null、intent が passed、それ以外のフェーズが pending(モードで飛ばしたものを除く)であることを求め、run を `completed` にする。`mode: loop` の run では、これらの代わりに `loop` が passed であることを求め、`awaiting_outcome` にする分岐を足す。
- Epic の state には、ストーリーごとの進みの表、`#質問` に載せた質問の議題の番号(4.6)、チェックポイントの写し(4.5)、到達の確認の進み(予行と到達の確認の設計書の 4.2)を置く。

### 4.3 ストーリーとサブ intent は Epic の run の中の state として持つ

| 単位 | state の置き場 |
| --- | --- |
| Epic | `.codiel/runs/<Epic>/state.json` |
| ストーリー | `.../stories/<ストーリー>/state.json` |
| サブ intent | `.../stories/<ストーリー>/subs/<サブ>/state.json` |

- ストーリーの state のフェーズ構成は、1.2 の Workflow モードの親 run と同じにする。サブの state は 1.2 のサブの state と同じである。
- `codiel-state` に `--story <ストーリーの slug>` を足し、1.2 の `--sub` と組み合わせて使う。基準は次のとおりとする。

| 基準 | `--story` | `--story --sub` |
| --- | --- | --- |
| state の置き場 | メインのチェックアウト | メインのチェックアウト |
| HEAD の照合と差分 | ストーリーの worktree | サブの worktree |
| 文書の置き場 | `<runsDir>/<Epic>/<ストーリー>/` | `<runsDir>/<Epic>/<ストーリー>/<サブ>/` |
| 連続性の検査で `workflow` の開始に許すコミット | `<runsDir>/<Epic>/<ストーリー>/agenda.md`・`discussion.md` と、ストーリーとサブの intent 文書 | — |

- worktree とブランチ:
  - ストーリー: worktree `.codiel/worktrees/<Epic>/<ストーリー>`、ブランチ `codiel/<ストーリー>`(Epic のブランチから。D6)
  - サブ: worktree `.codiel/worktrees/<Epic>/<ストーリー>--<サブ>`、ブランチ `codiel/<ストーリー>--<サブ>`(ストーリーのブランチから切り、ストーリーのブランチへマージする)。現行の `codiel-state` は、サブの worktree を `.codiel/worktrees/<run>/<サブ>` に、サブのブランチを `codiel/<run>--<サブ>` に、親ブランチを `codiel/<run>` に固定し、guard-bash も親ブランチを同じ名前に固定しているので、ストーリーを親とする形に改める(7 章)
  - ストーリーの slug は、既存の `codiel/<slug>` のブランチと重ならないものにする。`rehearsal` と `arrival-<n>` は、予行と到達の確認の worktree の名前と重なるので使わない。どちらも作るときに確かめる。
- Epic の state の進みの表には、ストーリーごとの番号・slug・worktree・ブランチ・PR の URL・進みを記録する。進みは、未着手 / 実行中 / マージ待ち / マージ済み / 人の判断待ち / 保留 / 非対応 / 中止 のどれかとする。サブの進みはストーリーの state の表に置く(表の項目は `phase-workflow.md` の「記号と語」)。
- 書き手は、表ごとに 1 体に限る。
  - Epic の state(ストーリーの進みの表・`#質問` の議題の番号・チェックポイントの写し)を書くのは、Epic のセッションだけである。
  - ストーリーの state とサブの進みの表を書くのは、そのストーリーの Workflow が動いている間は、Workflow の中のストーリーの担当エージェントだけである。1.2 で「Workflow の外のオーケストレーター」が書く表を、Loop ではストーリーの担当エージェントが書く。
  - ストーリーの Workflow が動いている間、Epic のセッションはそのストーリーとサブの state を書かない。動いていない間だけ、`resume` などで書く。
  - ストーリーの担当エージェントは、質問をそのストーリーのチャンネルの議題に書き、議題の担当者を Epic のセッションにする。`#質問` に載せるのは、Epic のセッションだけである(4.6)。
- hook は、進みの表に記録した worktree のパスとブランチ名から、ストーリーとサブの state を引く。
- ストーリーのやり直しは、新設の `codiel-state story-reset --story <slug> --from <フェーズ>` で行う。1.2 の `sub-reset` と同じ形で、前の state を `archive/` に残す。

### 4.4 ストーリーごとに Workflow を起動し、並列に進める

Epic のセッションは、次のサイクルを、全ストーリーが終わるまで繰り返す。

1. チェックポイント(4.5)。
2. 着手できるストーリーを集める。条件は次のすべてである。
   - 依存先のストーリーが、Epic のブランチへマージ済みである。
   - 進みが、未着手か実行中(人の判断を受けて再開できる状態)である。保留・非対応・中止・人の判断待ち・マージ待ちは除く。
   - そのストーリーの Workflow が動いていない(`workflow` の待ちが残っていない)。
3. 着手できるストーリーごとに、ストーリーの Workflow(`workflows/story.js`)を起動する。同時に動かすストーリーの数は、既に動いているものも数え、`.codiel/config.json` の新しいキー(例: `loop.maxParallelStories`、既定 2)で抑える。Workflow ごとに同時 16 エージェントまで動くので、合計の負荷を抑えるためである。
4. 起動した Workflow ごとに `wait-add --kind workflow` で待ちを記録し、ワークスペースの `wait` を動かして、ターンを終える。どれかの Workflow が戻るか、`wait` が終わったら、手順 1 から続ける。
5. 着手できるストーリーも、動いている Workflow も、動いている到達の確認も無いときは、予行と到達の確認の設計書の 4.1 の手順に進む。片付いていないストーリーか未回答の質問が残っていれば、その手順の中で 4.7 のとおり待つ。

ストーリーの Workflow のスクリプトは、1 つのストーリーを次の順で進める。

| 工程 | 内容 |
| --- | --- |
| intent の起票 | ストーリーの担当エージェントが、`skills/capturing-intent/references/workflow-intents.md` の「親 Issue の番号から始める」と同じく分解の聞き取りを行わずに、ストーリーの親 intent とサブ intent を作る。入力はストーリーマップと Epic の原文である。サブの規模もここで決める。Epic Issue から取り込んだストーリーに、`codiel` と `subtask` が付いたサブ Issue があれば、その分け方を使い、無ければ分解する。サブ Issue は `codiel` と `subtask` を付けて起票し、つなぐ(3.2 と同じ手順)。ストーリーのブランチにコミットする |
| discuss | ストーリーマップで決めた論点と決定を、ストーリーの `discussion.md` に写す。途中で出た論点は、質問として記録し(4.6)、このストーリーの Workflow を `awaiting-human` で終える。相談と人への確認は Epic のセッションが行う(D7) |
| workflow | `phase-workflow.md` の「サイクル」を、スクリプトの中で回す。実装とレビューと修正は、1.2 の Workflow を `workflow()` の子として呼ぶ。同じ手順書でオーケストレーターが行う仕事(worktree の用意・レビューの準備・マージ・ブランチの作り直し・進みの表の更新)は、スクリプトが起動するストーリーの担当エージェントが行う。サブが人の判断を待つときは、そのサブを質問として記録し、独立したサブは進める。進められるサブが無くなったら、Workflow を `awaiting-human` で終える |
| 後工程 | ストーリーの担当エージェントが、test-loop → intent-sync → pr → review → fix-loop → triage → finalize を進める。review の観点ごとのレビュアーは、スクリプトが並列に起動する |

- 1.2 の Workflow は子からさらに子を呼ばないので、入れ子の深さの点では子として使える。ただし、サブの state と報告の置き場がストーリーの下になる(4.3)ので、ストーリーを `args` と `sub-contract.md` のコマンドの形に加える(7 章)。Workflow の子の中からは、さらに子を呼べない。
- Workflow モードの規則のうち「メインの作業ツリー」を基準にするもの(「親ブランチを取り込む」、手元でマージするサービスでの「PR をマージする」、テストの保護)は、Loop では「ストーリーの worktree」と読み替える。ストーリーのブランチは、ストーリーの worktree にチェックアウトされているためである。メインのチェックアウトは利用者のもので、Loop は触らない。
- ストーリーに当てる Workflow モードの規則の「ベースブランチ」は、Loop では「Epic のブランチ」と読み替える。ストーリーの親 PR のマージ先と、後工程の差分の起点に当てる。GitHub の「PR を作る」の親の run は、マージ先を渡さず既定のブランチに向けるので、`--base <state.baseBranch>` を加える。ストーリーの finalize では、ストーリー自身の worktree とブランチを残す。マージ(4.5)で使うためである。
- ストーリーの intent の工程と、Loop の triage・チェックポイントでの起票は、run の中で行う。
  - フェーズの許可: 現行の `ghPostPhaseProblem`(`src/hooks/lib.ts`)は PR の作成だけを判定し、Issue の作成はどのフェーズでも拒まないので、変えない。
  - ラベルの検査: 現行の guard-bash は `gh pr create` にだけ `codiel` を求める(`hasCodielLabel`)。Loop の run(4.8 の対象と同じ)では `gh issue create` にも `codiel` を求め、標準の run と Workflow モードの run では求めない。
- 子の Workflow と親の Workflow は、同時 16 エージェントの上限を共有する。
- ストーリーの Workflow も、`phase-workflow.md` の「Workflow の起動と待ち」と同じ委譲の指定を `args` で受け取る。役割は、1.2 の 3 つ(サブの担当・レビュー・修正)にストーリーの担当を足した 4 つとする。子の 1.2 の Workflow には、1.2 の 3 つの役割の分をそのまま渡す。サブはストーリーの Workflow の中で作るので、サブごとの上書きは渡さない。
  - ストーリーの担当の指定は、intent の起票・マージと、ストーリーの親 PR の後工程(test-loop〜finalize)を担うエージェントに当てる。後工程の観点ごとのレビュアーには、レビューの指定を当てる。サブの review と fix-loop は、子の 1.2 の Workflow がレビューと修正の指定で進める。
  - ストーリーの担当の契約にも、`sub-contract.md` の「任される判断」と同じく、任せる判断とその材料を明記する。
    - 任せる判断: サブへの分解と規模、マージのコンフリクトの解消、後工程の判断(test-loop の修正、intent-sync での設計資料の更新と種別の判定、fix-loop の所見の採否と直し方、triage の起票の文面)
    - 材料: ストーリーマップと Epic の原文と、Epic 文書の「実装への引き継ぎ」(取り合うファイル、到達の確認で見つかった不足の記録)。コンフリクトの解消と後工程では、サブとストーリーの intent・設計書・テスト・差分と、review の所見を加える
    - 決めずに返すもの: 任せた範囲の外の判断と担い手が進められない作業(`undecided`)、担い手が引き受けない作業(`declined`)、D2 の場面か止まる条件に当たる箇所(4.8)。サブの新しい画面名は、子の 1.2 の Workflow のサブの担当が決めて進む
    - 決めずに返す経路に乗せないもの: Epic の範囲外のストーリー(D4)は、ストーリーを止めずに Epic を対象にした質問にする(4.6)。サブをストーリーのブランチへ入れるときのコンフリクトは、質問にせず、`phase-workflow.md` の「マージ」に従う(解消できなければ implement からやり直し、テスト仕様か記録済みのテストなら fix-loop に戻す)
    - 作業として明記する外部への操作: ストーリーのブランチの push、サブのブランチの push、サブ PR のマージ、既存の PR の本文の更新、画像のアップロード、ストーリーの親 PR の作成(マージ先は Epic のブランチ)、親 PR への所見と返信の投稿、triage での PR へのコメント、サブ Issue と triage の Issue の起票、サブ Issue のつなぎ
  - 決めずに返す場面は、サブの担当の `undecided`・`declined` と同じく、state に触れずに返す。
    - ストーリーの担当が返すときは、ストーリーの Workflow を `undecided` か `declined` で終える。Epic のセッションが 4.6 のとおりアドバイザーサブエージェントに相談し、記録から答えが出なければ、質問を記録してストーリーの進みを人の判断待ちにする。
    - 子の 1.2 の Workflow からサブの `undecided` か `declined` が返ったときは、ストーリーの担当がそのサブの質問を記録し、サブの進みを人の判断待ちにする。例外として、テストの期待結果が変わる決定を理由に、議題の番号を添えて返ったサブは、人に聞かずに design から作り直す(ワークスペースの設計書の 4.4)。
    - どちらも、ストーリーとサブの state に `mark-ask` を記録しない。
- 担当同士の相談、決まらない議題を裁く調停役、マージの前に未反映の決定を拾う手順は、ワークスペースの設計書の 4 章に従う。
- ストーリーの state を書くのは、ある時点でそのストーリーを担当する 1 体だけとする。
- ストーリーの親 intent の `## ASIS` と `## TOBE` には、Epic 文書の原文を要約せずに写し、出所の行(「出所: Epic 文書 `<パス>` の原文」と日付・話者)を添える。マッピングの会話にそのストーリーについてのユーザーの言葉があれば、それも話者と日付を添えて記録する。原文はストーリーの intent の中で完結させる。サブ intent は 1.2 のとおり親(ストーリー)を参照する。
- triage では、medium と low の所見を、そのストーリーの配下のタスクとして起票する(`codiel` と `subtask` を付けたサブ Issue。課題を起票しないサービスでは intent の草案)。Loop が対応するタスクなので、標準の run の triage と違い `codiel` を付ける。Loop の run の中の `gh issue create` に `codiel` が無ければ、hook が拒否する。起票するかは、標準の run と同じく人に聞かずに決める(`skills/filing-followup-issues/SKILL.md`)。AI が起票したことが分かる印を付け、人が非対応にできるようにする。
- AI が Epic の範囲内で新しいストーリーが必要だと判断したときも、マップの承認を起票の承認として扱って足し(3.2)、印を付ける。範囲外なら 4.6 の質問にする(D4)。到達の確認の不足から足すときも同じである。Loop の途中で足したストーリーには、予行を行わない。
- ストーリーの finalize の後、進みを「マージ待ち」にする。

### 4.5 チェックポイントで人の変化とマージを取り込み、止まらずに反映する

- チェックポイントは、各サイクルの始め(4.4 の手順 1)とする。動いている Workflow は止めない。
- 手順:
  1. Epic の worktree に、人が直接書き換えた未コミットの Epic 文書があれば、「人の変更」としてコミットする。Epic のセッションは、チェックポイントの外で Epic 文書を書き換えたら、どの項目でも直後に自分の変更としてコミットし、人の変更と混ざらないようにする。
  2. リモートの Epic のブランチを fetch してマージする。リモートに Epic のブランチを置かないサービス(「push する」が「行わない」)では飛ばす。Epic 文書が衝突したら、人の変更を正とせずに質問(4.6)にして、その回の取り込みを見送る。
  3. `#質問` に書かれた答えを取り込む(4.6)。全体のセッションから受けた指示(3.5)と、利用者がビューアーから投稿した要望のうち Epic のセッションが反映するもの(ワークスペースの設計書の 7 章)を、Epic 文書に書く。
  4. Epic 文書と、Epic Issue 配下の Issue とラベル(「子の課題と依存を読む」が「行わない」のサービスでは Epic 文書だけ)を読み、Epic の state の写しと比べて変化を見つける。Loop 自身が加えた変更は state に記録しておき、人の変化と区別する。読む Issue は、`codiel` ラベルが付いたものだけに限る。
     - ストーリーの追加: Epic Issue のサブ Issue で、`codiel` と `story` が付いたもの。
     - タスクの追加: ストーリー Issue のサブ Issue で、`codiel` と `subtask` が付いたもの。
     - `codiel` が付いていない Issue は、Epic Issue の配下にあっても取り込まない。全体のセッションで進み具合を報告するときに、取り込まなかった Issue の番号だけを示す。
  5. fix-loop を通し、Workflow が動いていないストーリーの、未反映の決定を拾う(ワークスペースの設計書の 4.5)。その後、マージ待ちのストーリーを、1 件ずつ Epic のブランチへマージする。
     - マージ済みかを先に確かめる。サービスの上でマージするとき(GitHub・GitLab)は「PR の状態を読む」、手元でマージするときは `git merge-base --is-ancestor <ストーリーのブランチ> <Epic のブランチ>` で確かめる。PR がマージされずに閉じられていれば、質問(4.6)にし、進みを「人の判断待ち」にする。選択肢は「PR を開き直してマージする」と「中止」とする。
     - 未マージなら、ストーリーの worktree で Epic のブランチ(「親ブランチを取り込む」が示す参照)を取り込み、コンフリクトを解消して、記録された全テストとプロジェクトの test コマンドを実行する。
     - テストが失敗したら、`story-reset --from fix-loop` の後に進みを「実行中」に戻し、次のサイクルで fix-loop から進める。
     - 解消できないコンフリクトは、相談(4.6)で答えが出なければ質問にし、進みを「人の判断待ち」にする。選択肢は「作り直す」と「中止」とする。「作り直す」では、Epic のブランチの新しい HEAD からストーリーのブランチを切り直し、intent と discuss のコミットを載せ、`story-reset --from workflow` でやり直す。
       - ブランチは、サブの作り直しと同じく、末尾に `.r<m>` を付けた新しい名前で切る。古い PR は「PR を閉じる」で閉じ、進みの表のブランチを書き換え、PR の URL を空に戻す。
       - `--from workflow` の `story-reset` は、サブの進みをすべて「未着手」に戻し、サブの state を `archive/` へ移す。サブの worktree とブランチも片付ける。サブの成果は切り直したブランチに残らないためである。
     - 記録済みのテストのファイルでコンフリクトしたときは、解消せずに質問にし、進みを「人の判断待ち」にする(4.8 のテストの保護と揃える)。
     - テストが通ったら、「push する」でストーリーのブランチを push し、「PR をマージする」でマージしてから、手順 2 と同じに、リモートの Epic のブランチを Epic の worktree に取り込む。手順 1・2 のコミットがまだ push されておらず、手元とリモートが分かれていることがあるので、「親ブランチを取り込む」の `--ff-only` は付けない。手元でマージするサービスでは、Epic の worktree で行う。マージが失敗したら(必須チェック・ブランチ保護など)、理由を添えて質問にし、進みを「人の判断待ち」にする。
     - マージ済みになったら、進みを「マージ済み」にし、ストーリーの worktree とブランチを片付ける。結末はここでは記録しない(4.9)。
  6. Epic 文書の変更をコミットし、「push する」で Epic のブランチを push する。
- 変化ごとの扱いは次のとおりである。D5 の 4 種類(ストーリーの追加・タスクの追加・優先度の変更・非対応)と、受け入れ基準の変更と、中止では、ほかのストーリーを止めない。D3 の「そこで止まらせる」状態だけが、意図して止まる。

| 変化 | 扱い |
| --- | --- |
| ストーリーの追加 | 処理の順序に加える。ストーリーの文は、人が書いた原文として扱う |
| 対応中のストーリーへのタスクの追加 | そのストーリーに、サブ intent として加える。次のサイクルで着手する |
| 優先度の変更 | 処理の順序を並べ替える |
| 非対応の指定 | まだ始めていなければ外す。対応中なら、そのストーリーの Workflow が戻った後に、進みを「非対応」にして worktree を片付ける。ブランチは残す |
| 受け入れ基準の変更 | まだ始めていなければ、Epic 文書だけを直す。マージ済みなら、変更を新しいストーリーにする。それ以外は、下の手順で intent から見直す |
| 中止の指定 | 対応中なら、そのストーリーの Workflow が戻った後に、進みを「中止」にする(4.6) |
| 保留の指定(D3) | 外されるまで飛ばす |
| 要確認の指定(D3) | その項目の手前で止まり、`#質問` に載せて、進みを「人の判断待ち」にする。他の独立したストーリーは進める |
| 止まる条件の追加(D3) | 次のサイクルから当てる(4.8) |

- 着手済みでマージ前のストーリーの受け入れ基準が変わったら、次の順で反映する。マージ待ちのストーリーは、反映し終えるまでマージしない。
  1. Epic のセッションが、変更を人の原文として Epic 文書に書く。
  2. そのストーリーの Workflow が戻った後に、`story-reset --from intent` を呼び、進みを「実行中」に戻す。state が `awaiting_human` なら、先に `resume` する。`--from intent` は、`--from workflow` と違い、サブの state と進みを残す。
  3. 次のサイクルの Workflow で、ストーリーの担当が、変更を親 intent の原文の末尾に足し、派生文とサブ intent を見直す。見直し方は、現行の `skills/capturing-intent/references/workflow-intents.md` の「adjust で intent に戻す」と同じとする。ただし、その手順が人に聞く箇所(聞き取り・分解の確認・承認)は、人が変更を指示しているので聞かず、変更と今のサブの分け方から決める。決められない点は質問として返す(4.6)。
  4. 内容が変わるサブは、未マージなら design から作り直し、マージ済みなら変更の分を新しいサブとして加える。内容が変わらないサブは、そのまま使う。要らなくなったサブを外すときは、そのサブの未反映の決定を先に回す(ワークスペースの設計書の 3.2)。
- 人が Loop の状態を変える手段は、全体のセッションへの指示(推奨)、Issue とラベル(課題を使うとき)、Epic 文書の直接の編集(Epic の worktree の中か、リモートの Epic のブランチ)、ビューアーからの投稿(ワークスペースの設計書の 7 章)の 4 つである。Epic のセッションが答えか保留の解除だけを待つ間は、Issue・ラベル・Epic 文書の変化を読まない(4.7)。この間の変化は、次のチェックポイントで取り込む。すぐに反映させるには、全体のセッションかビューアーで伝える。
- 予定表の「IntentやIssueの状態」のうち、intent の状態は Epic 文書のストーリーとタスクの一覧で表す。intent の frontmatter の `status` には、Loop の状態を書かない。マージ前のストーリーの intent はストーリーのブランチにしか無く、着手前のストーリーにはまだ intent が無いためである。

### 4.6 人に聞く内容は `#質問` に載せ、手すきになって待つ

- 質問は、共有ワークスペースの `#質問` の議題を正とする。議題には、対象(Epic / ストーリー / サブ)・種類・質問・選択肢と帰結を書く。書き方と答えの受け方は、ワークスペースの設計書の 6 章に従う。Epic の state には、議題の番号だけを置く。
- 対象がストーリーかサブなら、その state を `mark-ask` で `awaiting_human` にする。決めずに返した場面(`undecided`・`declined`。4.4)と、マージ待ちのストーリーの質問(4.5)では state に記録せず、進みだけを人の判断待ちにする。後者の state は `awaiting_outcome` で、`mark-ask` を受け付けない。対象が Epic(範囲外のストーリーなど)なら、Epic の run は active のままにする。
- 途中で出た論点(D7)は、`#質問` に載せる前に、Epic のセッションがアドバイザーサブエージェントに相談する。委譲先の決め方・見る記録・答えの形は、通常の run と同じ手順(`advisor.md`)に従う。途中で出た論点に当たるのは、discuss の論点、担当エージェントが人の確認を求めて返した質問、`undecided`、`declined`、`failed` の 2 回目、ストーリーを Epic のブランチへ入れるときの解消できないコンフリクトである。渡すのは、質問と、intent と discuss の記録のパスである。
  - 記録から答えが出たら、答えと根拠の箇所を、ストーリーのチャンネルの議題に決定として書き、`#質問` には載せず、人の答えを受けた場合と同じ手順で続ける。Epic のセッションが `mark-ask` する論点では、相談で答えが出なかったときだけ `mark-ask` し、答えが出たときは `resume` を呼ばない。
  - 記録から答えが出ない論点は、`#質問` に載せて人に聞く。
  - D2 の場面か止まる条件(4.8)に当たる論点と、`advisor.md` が相談しないと定める質問(認証切れなど人の操作でしか直らない失敗、原文の要望を変える判断など)は、相談せずに `#質問` に載せる。
- 人に聞く場面:
  - D2 の 6 つの場面と、その Loop だけの止まる条件(4.8)
  - 途中で出た論点のうち、相談しても記録から答えが出なかったもの(D7)
  - Epic の範囲外のストーリー(D4)、マージされずに閉じられたストーリーの PR(4.5)、Epic 文書の衝突(4.5)
  - 到達の確認で、自動で直した後にも不足が残ったときと、確認そのものを行えなかったとき(予行と到達の確認の設計書の 4.4・4.5)
  - 運用方針が人の判断を求めたとき(委譲先の選定の失敗、委譲先の起動のエラーなど)。運用方針は、人のいないセッションでの人への聞き方を、この `#質問` に委ねる
- 答えが書かれたら(3.4)、Epic のセッションはそれを読んで続きを進める。該当するストーリーの Workflow が動いている間は、ストーリーとサブの state を書かない(4.3)。Workflow が戻った後に、該当する state を `resume` して、次のサイクルで続きから進める。マージ待ちのストーリーの質問では `resume` せず、「作り直す」なら 4.5 の手順でやり直し、マージを続けるなら進みを「マージ待ち」に戻す。決めずに返した場面で「判断か対応を示して続ける」なら、判断を次のサイクルの `args` で渡す。「委譲先を変えて続ける」なら、Loop にはサブごとの上書きが無いので、そのストーリーの次のサイクルの `args` で、断ったか失敗した役割の指定を置き換える。新しい指定は Epic のセッションが運用方針に従って選び直し、人が示したときはそれを使う。運用方針が選び直せる候補を持たず、指定を返さないときは、その役割の指定を渡さずに既定の担い手で続け、質問にしない。置き換えた指定はストーリーの state に役割ごとに記録し、セッションを立て直したときもそれを使う。続けるときは、そのストーリーの進みを「実行中」に戻す。サブから続けるときは、サブの進みも「実行中」に戻す。決めずに返した場面と `failed` の選択肢は、`phase-workflow.md` の「人への確認」と同じとする。決めずに返した場面(`undecided`・`declined`)から続けるときは、state を `resume` せず、次のサイクルで止まった場所から着手させる。`failed` の 2 回目と利用上限の質問(4.7)から続けるときは、`mark-ask` した state を `resume` して `in_progress` に戻してから着手させる。`pass-gate` はフェーズが `in_progress` であることを求めるためである。
- 中止を選ばれたときは、そのストーリーの部分だけを止め、進みを「中止」にする。Epic の run は止めない。中止の理由は、`phase-workflow.md` の「中止」と同じく、決めずに返した場面では `ask-aborted`、`failed` の後では `attempts-exceeded` としてストーリーの state に記録する。Workflow モードでは親 run ごと止めるが、Loop ではストーリーが親に当たるためである。
- 中止したストーリーは、ユーザーが全体のセッションで再開を指示したときだけ、`story-reset` で作り直して再開する。

### 4.7 待つことしかないときは、待ちを記録してターンを終える

- 残りのストーリーがすべて人の判断待ちか保留のときと、未回答の質問だけが残るとき、Epic のセッションは待ちを記録してターンを終える。stop-guard は、待ちがあれば止めない。
- `wait-add` に種類(`workflow` / `question` / `hold` / `arrival`)を足す。保留のストーリーだけが残るときは `hold` で、到達の確認のエージェントを待つときは `arrival` で記録する。全体のセッションと再開の手順が、何を待っているかを見分けるためである。`--task-id` は現行どおり任意である。
- 待ちから戻る手段:
  - バックグラウンドの Bash で動かしたワークスペースの `wait` の終わり(質問への答え・自分宛ての投稿)。
  - 全体のセッションからの SendMessage(指示・立て直しの依頼)。
  - ストーリーの Workflow と、到達の確認のエージェントの完了の通知。
- セッションのプロセスが止まるか再起動すると、動いていた Workflow は続かない(agent-view.md・workflows.md)。Epic のセッションは、起こされるたびに、`workflow` の種類の待ちに対応する Workflow がまだ動いているかを、自分のセッションのタスクの一覧で確かめる。動いていなければ、ストーリーとサブの state から続きの Workflow を起動し直す(同じセッションの中なら `resumeFromRunId` を使う)。`arrival` の待ちに対応するエージェントが動いていなければ、待ちを消し、記録した段階に応じて再開する(予行と到達の確認の設計書の 4.2)。`workflow` か `arrival` の待ちが残るのに Epic のセッションが動いていないことは、全体のセッションの `wait` が停止として知らせる(ワークスペースの設計書の 5.5)。全体のセッションは、3.4 のとおりに起こすか、立て直しを SendMessage で依頼する。
- バックグラウンドセッションでは、利用上限に当たったとき Workflow は待たず、当たったエージェントが失敗する(workflows.md の「When a run hits your usage limit」)。1 回のストーリーの Workflow で、複数のサブが同時に `failed`(`agent()` が null)になったときは、利用上限を疑う。`failed` のやり直しの回数(進みの表の `failures`)に数えず、そのストーリーを人の判断待ちにして「利用上限で止まった可能性がある。再開するか」を質問にする。この質問の後の再開でも複数のサブが同時に `failed` になったら、利用上限ではなく委譲の指定を疑い、2 回目の `failed` として扱う。

### 4.8 止まる場面の検知と、Loop の hook は `ask` を出さないこと

**Loop の run では、hook は `ask` を出さず、`deny` と理由を返す**。auto モードでも hook の `ask` は許可の確認に送られ(1.2 の表)、人のいない Epic のセッションが止まるためである。

- 対象は、`mode` が `loop` の Epic の run と、その下のストーリーとサブである。ストーリーとサブの state 自身の `mode` は `loop` ではない(4.3)ので、属する Epic の run の `mode` で決める。標準の run と Workflow モードの run の `ask` は変えない。
- 理由の文には、「この操作には人の判断が必要である。質問を記録して(4.6)、次の作業へ進む」旨を書く。Claude は `deny` の理由を読めるので、質問を記録できる。
- 現行で `ask` を返すのは、`src/hooks/guard-bash.ts` の次の 3 箇所だけである。`src/hooks/guard-write.ts` は、テストのファイルへの書き込みも、サブの state を読めないときも、テストを保護するフェーズで `.codiel/config.json` が不正なときも、既に `deny` を返す。run 自身の state を読めないとき、フェーズの判定ではその run を無いものとして扱い(Loop では 4.1 の規則で `deny` にする)、guard-bash は push と PR の作成を拒む(14 章)。
  - `workflow` フェーズの間に、push か PR の操作に見える行を、確かに起動と読めないとき
  - サブの state を読めないとき
  - 内部エラー(hook の入力の JSON を読めないときを含む)
- 前の 2 つは run を選んだ後に出るので、その `mode` で決める。
- 内部エラーの `ask` は、`mode` を読む前にも出る。そこで Loop かどうかを state に依らずに決める。全体のセッションが Epic のセッションを起動するときに環境変数 `CODIEL_LOOP_SESSION=1` を渡し(hook はセッションの子プロセスとして環境変数を受け継ぐ)、加えて `cwd` が `.codiel/epics/` の下かを見る。どちらかに当たれば `deny` にする。JSON を読めなかったときは `cwd` も分からないので、環境変数だけで決める。

止まる場面は、次のように検知する。

- 担い手が design と dev-plan を書くとき、作業の契約の求めに応じて、D2 の場面に当たる箇所を理由付きで列挙する。Loop で design と dev-plan を書くのはサブの担当なので、`sub-contract.md` の「サブの担当」に、この項目を足す。
- 当たる箇所を見つけた担い手は、そのフェーズを通さずに質問として返す(`undecided`)。予行でユーザーが先に出した「事前の答え」の範囲と条件に収まるときだけ、その答えに従って進める(予行と到達の確認の設計書の 3.6)。
- その Loop だけの止まる条件(Epic 文書の該当のセクション)は、条件の文を作業の契約に渡し、同じ列挙で判定する。
- Bash で行う取り消せない操作(force push など)は、現行の guard-bash が拒否する。
- 秘密情報と破壊的な操作は、review の security 観点も差分で確かめる。
- ユーザーの意図を変える判断は、Epic の範囲外のストーリー(D4)、承認済みの受け入れ基準の変更(intent-sync)、原文と派生文の食い違い(finalize)、持続層の制約との衝突(review の high)でも検知する。

### 4.9 Loop の完了

- 全ストーリーの進みが、マージ済みか非対応か中止になったとき、未反映の決定、反映待ちの答え、未回答の質問のどれも残っていないことを確かめ、到達の確認を行う(予行と到達の確認の設計書の 4.1)。確認が済み、この条件をまだ満たしていれば、Epic の `loop` フェーズを閉じ、`close --reason loop-complete` で Epic の run を終える。答えの要らなくなった質問は取り下げ、ほかの未回答の質問は 4.7 のとおり答えを待つ。run を閉じて Epic のセッションを片付けると、答えを反映する者がいなくなるためである。
- 全体のセッションは、`wait` の終わりで完了を知る。閉じていた間の完了は、始め直したときに受け取る(3.4)。Epic のセッションが確かめてから run を閉じるまでの間に、決定か答えが書かれることがある。全体のセッションは、残ったものが無いかを読み直し、あれば完了の報告に載せて、新しい Epic で扱うかをユーザーに聞く。PR を作るサービスでは、Epic のブランチをベースブランチへ入れる PR を出し、その URL を `set-pr-url` で Epic の state の `pr.url` に記録し(結末の同期が PR を引くために使う)、Epic のセッションを片付ける(`claude rm`)。
- Epic の PR の本文には、Epic Issue と、マージ済みのストーリーとそのサブの Issue を、「PR の本文に書く課題」の書き方(コードと課題が同じ GitHub のリポジトリにあれば `Closes #<番号>`)で書く。ストーリーの PR は既定のブランチに入らず、Issue を閉じないためである。到達の確認の結果の表も載せる。PR を作らないサービスでは、表を完了の報告に載せる(予行と到達の確認の設計書の 4.6)。
- 結末は、`/codiel:run` の起動時の同期(`outcome-sync.md`)で、Epic のブランチがベースブランチへ入ったかを確かめて記録する。Epic の run と、マージ済みのストーリーとそのサブに、同じ結末を記録する。
- マージのうち人が行うのは、Epic のブランチをベースブランチへ入れる PR のマージだけである。PR を作らないサービスでは、人が Epic のブランチをベースブランチへマージする。

## 7. 現行コードとの接点と変更

| 対象 | 現行の挙動 | 2.0 での変更 |
| --- | --- | --- |
| `src/codiel-state.ts` の `init`・`reopen` | `init` は `--intent` が必須で `docs/intents/` 直下に限る。`branch` は `codiel/<slug>` で、既にあれば失敗する。どちらも、別の slug の `active` か `awaiting_human` の run があれば断る | `--epic` で intent の無い Epic の run を作る。`branch` は `codiel/epic-<slug>` で、既にあることを求める。断るのを、同じ作業ツリーの run に限る。`worktreeRoot` を実体パスで記録する |
| `STAGES`・`MODE_SKIPPED`・`readState` | 15 個のステージの表と、モードごとに飛ばすフェーズの表。`readState` は、欠けた `workflow` と `adjust` を補う | `loop` を `workflow` の前に足す。`mode` に `loop` を足す。欠けた `loop` のキーを `SKIPPED` で補う |
| `UNCOUNTED_DIRS` | `.codiel/runs/`・`.codiel/reports/`・`.codiel/worktrees/`・`docs/chat/` を、作業ツリーの変更に数えない | `.codiel/epics/` を足す |
| `findActiveRun` | updatedAt が最新の 1 件 | `cwd` の作業ツリーに結びついた run を返す(4.1) |
| `close` | `branch` が null、intent が passed、ほかのフェーズが pending(モードで飛ばしたものを除く)のときだけ、run を `completed` にする | `mode: loop` では `loop` が passed であることを求める分岐を足し、`--reason loop-complete` で `awaiting_outcome` にする |
| `get --active` と読み直しの手順(`skills/orchestrating-runs/SKILL.md` の「手順ファイルと読む時点」) | `active` か `awaiting_human` の run が 0 件か 2 件以上なら人に確かめる | 作業ツリーで絞る引数を足し、Epic のセッションは自分の作業ツリーの run を読む |
| `src/hooks/lib.ts` の `findMainRoot`(`CODIEL_WORKTREES_RE`)と `findProjectRoot` | `/.codiel/worktrees/` を含むときだけ手前をメインとする | `/.codiel/epics/` も含める(4.1) |
| `src/hooks/guard-bash.ts` の `codiel` ラベルの検査(`hasCodielLabel`) | `gh pr create` だけに求める。Issue の作成は、フェーズでもラベルでも拒まない | `mode: loop` では `gh issue create` にも求める(4.4) |
| `src/hooks/guard-bash.ts` の内部エラーの `ask` | hook の入力の JSON を読めないときなど、想定外の例外で `ask` | `CODIEL_LOOP_SESSION=1` か `cwd` が `.codiel/epics/` の下なら `deny`(4.8) |
| `mark-ask`・`resume`・`wait-*` | `mark-ask` と `resume` は run か `--sub` のサブ、`wait-*` は run 全体 | `--story`(と `--sub`)で対象を絞る。`wait-add` に種類を足す |
| サブの worktree・ブランチ・親ブランチ(`sub-add`・`sub-update`・`sub-reset`) | `.codiel/worktrees/<run>/<サブ>`、`codiel/<run>--<サブ>`、`codiel/<run>` に固定 | `--story` では、4.3 の worktree とブランチと、進みの表に記録したストーリーのブランチを使う |
| `src/hooks/guard-bash.ts` の親ブランチ | `workflow` フェーズの push と PR の base を、`codiel/<run>` を親として判定する | ストーリーのブランチを親として判定する |
| `src/hooks/lib.ts` の `subForPath` | `mode` が `workflow` の run の進みの表だけから、サブを引く | Epic の run の進みの表から、ストーリーとサブを引く(4.1) |
| `src/hooks/guard-bash.ts` の `rm` の保護 | `.claude/worktrees` と `.codiel/worktrees` を worktree の置き場として守る | `.codiel/epics` も守る |
| `workflows/implement-subs.js`・`review-fix-subs.js` と `sub-contract.md` | 親の slug とブランチを受け取り(ストーリーは受け取らない)、`--slug <親> --sub <サブ>` でサブの state を指す | ストーリーを受け取り、`--story` と、ストーリーの下の報告の置き場を使う |
| `record-outcome` | run だけを受け、`--sub` を受けない | マージ済みのストーリーとそのサブにも記録できるようにする(4.9) |
| `pr.url` の記録 | `pr` フェーズの `complete-phase pr --pr-url` だけ | `set-pr-url --slug <Epic> --pr-url <URL>` を足し、`mode: loop` で `awaiting_outcome` の run にだけ許す(4.9) |
| `pass-gate` | `--sub` でサブを指す | `--story` の基準(4.3) |
| 新設 | — | `--epic`・`--story`・`story-reset`・進みの表・`#質問` の議題の番号・`worktreeRoot`。ストーリーの state に、中止の理由と、役割ごとに渡した委譲の指定(置き換えたものを含む。サブの進みの表の `delegation` と同じ控え)の欄を置き、`stop --story` で中止の理由を記録する(4.6) |
| `src/hooks/stop-guard.ts`・`guard-write.ts`・`guard-bash.ts`・`lib.ts` | run を 1 つ選んで判定する。`ask` を返すのは guard-bash だけ | 4.1 の順で state を選ぶ。`mode: loop` では guard-bash の `ask` を `deny` と理由に変える(4.8)。`loop` フェーズでは、Epic のブランチの push、Epic 文書への書き込み、マージ待ちのストーリーのブランチの push、Epic のブランチへ出したストーリーの PR のマージ、Epic のブランチの取り込みを許す。ストーリーの worktree への書き込みはストーリーの state で判定し、進みがマージ待ちなら、記録済みのテストを除いてコンフリクトを解消する書き込みを許す。ストーリーのブランチの PR を進みの表から引く |
| `skills/orchestrating-runs/references/outcome-sync.md` | トップレベルの run だけを同期する | Loop では、Epic の run の結末を、マージ済みのストーリーとそのサブにも記録する(4.9) |
| `references/intent-common.md` の冒頭 | 起票とラベルの付与は、triage の起票を除いて明示承認の後 | Loop ではマップの承認で満たすと書き足す |
| 予行と到達の確認 | — | 予行と到達の確認の設計書の 6.2 のとおり |

## 8. 私の判断

次はユーザーとの合意ではなく、この設計書の執筆者(オーケストレーター)の判断である。

| 番号 | 判断 | 判断の軸 |
| --- | --- | --- |
| J1 | 全体のセッションでは run を作らず、Epic の一覧は `.codiel/runs/` の `mode: loop` を正とする | `claude agents --json` の既定の出力には、終わったセッションが出ない |
| J2 | Epic の worktree を `.codiel/epics/<slug>` に置き、その中で Epic のセッションを起動する | 試験で、`git worktree add` の worktree の中で起動したセッションは、別の worktree とメインの操作を拒否されなかった。`.codiel/worktrees/<a>/<b>` の形の外に置けば、hook が取り違えない |
| J3 | 「active な run は 1 つ」を作業ツリーごとに改め、hook は 4.1 の順で state を選ぶ | D10 で、別の Epic のセッションが同じリポジトリで同時に動く |
| J4 | Epic のセッションから全体のセッションへメッセージを送らず、全体のセッションがワークスペースの `wait` の終わりで `#質問` と state を読む(2026-12-22 に、手すきの知らせから改めた) | Epic のセッションが全体のセッションの名前を知る必要が無くなる。全体のセッションを始め直しても、宛先が古くならない |
| J5 | 質問の正本は、共有ワークスペースの `#質問` の議題に置く(2026-12-22 に、Epic の state の一覧と `questions/` のファイルから改めた) | ビューアーと全体のセッションが同じ質問を読む。`mark-ask` には質問の全文を入れられない。Epic に当たる質問では、Epic の run を `awaiting_human` にしたくない |
| J6 | Loop の run では hook の `ask` を `deny` と理由に変える | auto モードでも hook の `ask` は許可の確認に送られ、人のいないセッションが止まる。`deny` の理由は Claude に見えるので、質問の記録へ回せる |
| J7 | ストーリーごとに Workflow を起動し、同時に動かす数を設定で抑える | 1 つの Workflow で全ストーリーを回すと、1 つのストーリーの質問が Workflow の終わりまで全体のセッションへ届かない |
| J8 | ストーリーの intent に Epic の原文を写す | Epic 文書は Loop の途中で書き換わる。原文を写せば、起票した時点の原文とストーリーの intent の中で照合できる |
| J9 | Loop の状態は Epic 文書の一覧(と Issue のラベル)で管理し、intent の frontmatter には書かない | マージ前のストーリーの intent はストーリーのブランチにしか無く、着手前のストーリーには intent が無い |
| J10 | 全体のセッションは Epic 文書を書かず、指示を Epic のセッションへ伝える | Epic 文書を書くのを Epic のセッションだけにして、書き換えの衝突を避ける |
| J11 | ストーリーの中止は、そのストーリーだけを止め、再開はユーザーの指示で `story-reset` する | 1 つのストーリーの中止で、独立した他のストーリーまで止めない |
| J15 | 非対応にしたストーリーのブランチは残し、worktree だけを片付ける | ラベル 1 つで未マージの作業を消さない |
| J16 | `/codiel:loop` は、bypassPermissions のときと、メインのチェックアウトに active な run があるときは始めない | 指示のメッセージが保留される。メインの run のガードが全体のセッションに当たる |
| J17 | `codiel` が付いていない Issue は取り込まず、番号だけを報告する | D17 のラベルで codiel の対象を区切った。ラベルの付け忘れは、報告を見た人が直せる |

## 9. 採らなかった案

ユーザーが選ばなかった案、調べた上で使わなかった仕組み、除いた決定を残す。再提案しない。

- ストーリーごとに、着手のたびに intent の承認と discuss をユーザーと行う案
- ストーリーごとに run を持たせる案(案 A)
- Epic で 1 つの run にし、サブエージェントの中で Agent ツールを使って並列化する案(案 B2)
- 人が `claude --worktree` で Epic ごとのセッションを手で起動する案
- Claude Code のエージェントチームを土台にする案。2026-12-22 に確かめ直しても採らない(理由はワークスペースの設計書の 15 章)
- Epic を 1 つずつ順に片付け、同時に動かさない案
- Epic のセッションの質問に、人が各セッションを開いて答える案
- Epic のセッションの許可モードを、全体のセッションに合わせる案
- ユーザーが足したストーリーに、短い聞き取りと承認を通してから取り込む案(D5 で止まらないと決めた)
- Jev が ASK を裁定する Auto Ask モード(D13〜D15・J12〜J14・2.0-S5〜S7)。1.4.0 で Raguel と Jev を廃止し、裁定する ASK が無くなった
- STOP で直し方の案を含む選択肢を生成し、Jev に推奨を選ばせる案(D16・6 章)。STOP は Raguel の判定であり、同じ廃止で無くなった
- discuss の論点を Jev に選ばせる案(改める前の D7)。Jev を廃止した。discuss は人が行い、途中の論点はアドバイザーサブエージェントと人が扱う
- 新しい画面名が決まるときに Loop を止める案(改める前の D2)。画面名は後から改名でき、取り消せる判断である

## 10. 影響範囲

| 層 | 対象 |
| --- | --- |
| 指示層 | `commands/loop.md`(新設。全体のセッション)、`commands/run.md`(`--loop`)、全体のセッションのスキルと Epic のセッションのスキル(新設。名前はビルダーが決める)、`skills/orchestrating-runs/`(論点の相談と、`outcome-sync.md` と、`sub-contract.md` の止まる場面の列挙とコマンドの形)、`skills/initializing-harness/`(`epic` のラベル)、`skills/capturing-intent/`、`skills/facilitating-design-discussions/`・`skills/preparing-design-agendas/`(ストーリーマップで決めた論点と、途中で出た論点の扱い)、`skills/filing-followup-issues/`(Loop の triage) |
| 同梱スクリプト | `workflows/story.js`(新設)、`workflows/implement-subs.js`・`workflows/review-fix-subs.js`(ストーリーの受け取り) |
| 参照層 | `references/intent-format.md`(Epic 文書の書式・ストーリーの intent の原文の写し方。`docs/format-change-checklist.md` を追随させる)、`references/intent-common.md`(Loop の起票の承認)、`references/services/`(`epic` のラベルの作成、メインの作業ツリーの読み替え、GitHub の親 PR のマージ先) |
| 実装層 | 7 章の表のとおり |
| 共有ワークスペース | ワークスペースの設計書の 11 章のとおり |
| 予行と到達の確認 | 予行と到達の確認の設計書の 6.2 のとおり |
| プロジェクトの設定 | `.codiel/config.json` の `loop.maxParallelStories` と `workspace.viewer`(新しいキー) |
| 文書 | `README.md`、`docs/DESIGN.md`、`docs/skill-flowcharts.md`、ルートの `README.md` |
| 配布宣言 | `.claude-plugin/plugin.json` と `package.json` を 2.0.0-dev にし、リリース時に 2.0.0 にする |
| 他のプラグイン(別の改修) | agent-policy と better-agentics の G3・G4・G9・G11・G12(両プラグインとの食い違いの文書) |
| ARCHITECTURE | 全体のセッションと Epic のセッションの構成、run を作業ツリーに結びつけること、Loop の hook が `ask` を出さないことは ADR の候補になる。`metatron:updating-architecture` を起動して扱う |

## 11. 確かめる事項

実装計画の最初に、次を確かめる小さな試作(スパイク)を置く。Workflow の性質のうち確かめ終えたものは、`docs/DESIGN.md` の 13 章の「実装の前に確かめたこと」にある。記号は 1.2 の項目と区別するため `2.0-S<番号>` とする。予行と到達の確認について確かめる事項は、その設計書の 7 章にある。

| 記号 | 確かめること | 結果が想定と違うときの扱い |
| --- | --- | --- |
| 2.0-S1 | 手すきのバックグラウンドセッションが、SendMessage を受けて新しいターンを始めるか(公式ドキュメントでは始める) | 始めないなら、全体のセッションが、手すきのセッションを `claude stop` で止めてから、起動用のコマンド(ワークスペースの設計書の 5.6)で、指示をプロンプトにして再開させる |
| 2.0-S2 | `claude --bg` の起動のプロンプトに、スラッシュコマンドを渡せるか | 渡せないなら、プロンプトでスキルの起動を指示する |
| 2.0-S3 | Loop の run で hook が `deny` を返したとき、Epic のセッションと Workflow のエージェントが理由を読んで質問を記録できるか | 記録できないなら、hook が質問を直接記録する |
| 2.0-S4 | `auto` の許可モードで、codiel の操作(`git push`・`gh pr create`・`gh pr merge`・`gh issue create`)が自動判定で通るか | 拒否されるものがあれば、プロジェクトの許可の設定に足す手順を `codiel:init` に加える |
| 2.0-S8 | GitHub で、Issue の closed の理由(not planned)とラベルを `gh` で読めるか | 読めなければ、非対応はラベルだけで表す |
| 2.0-S9 | Epic の worktree の中で起動したセッションが、メインの下の `.codiel/worktrees/` に作った worktree へ書き込めるか(1.1 の試験では通った。公式ドキュメントは「セッションを始めたディレクトリの下に `git worktree add` で作った worktree」を通すと書く) | 拒否されるなら、プロジェクトの設定の `worktree.bgIsolation: "none"` を `codiel:init` で足す手順にする |
| 2.0-S10 | `CODIEL_LOOP_SESSION=1` を付けて起動したバックグラウンドセッションで、hook の子プロセスがこの環境変数を受け取るか | 受け取らないなら、`cwd` が `.codiel/epics/` の下かだけで判定する |

## 12. 既知の限界

- 金銭・法的判断・個人情報・新しい外部依存の検知は、担い手の列挙(4.8)に頼るので、漏れはありうる。
- Epic のセッションは `auto` の許可モードで動くので、許可の判断は Claude Code の自動判定と codiel の hook に委ねられる。Loop の hook は人に聞かずに拒否するので、偽陽性の拒否は質問として全体のセッションに届くまで進まない。
- 複数の Epic が同じファイルを変えたときの衝突は、担当が `#インターフェース` の議題にしたものを除き、Epic のブランチをベースブランチへ入れる時点まで見えない。同じ Epic の中でも、並列のストーリーがそれぞれの intent-sync で同じ持続層のファイル(`docs/intents/design/<種別>.md`・`domains/<領域>.md`)を書くので、後からマージするストーリーで衝突する。解消はオーケストレーターが行う(4.5)。
- バックグラウンドセッションは利用上限に当たっても待たないので、上限に当たるとストーリーが人の判断待ちに溜まる(4.7)。
- ストーリーを中止すると、再開は `story-reset` によるやり直しになる。
- Loop では委譲の指定をサブごとに変えられず、役割ごとの指定がすべてのサブに当たる(4.4)。役割の定義が書き込みか Bash を持たないと、全サブが同時に `failed` になり、4.7 の判定が 1 回目は利用上限と取り違える。
- ストーリーとサブを並列に進めるので、ストーリーとサブをまたいでテストが同時に走り、ポートや DB を取り合いうる(`README.md` の「Workflow モードの限界」と同じ。並列のストーリーの数だけ増える)。
- 全体のセッションが開かれておらず、ビューアーの投稿も有効にしていない間は、質問に答える手段が無いので、該当するストーリーは待ち続ける。予行で先に聞けた質問の分だけ減る。
- 到達の確認で確かめられるのは、原文に書かれ、無人で操作できる要望だけである。ほかの限界は、予行と到達の確認の設計書の 11 章にある。
- 修正のループには上限が無い(`docs/DESIGN.md` の 13 章の「レビューと修正」)。人のいない Epic のセッションで止める仕組みも足さない。そのため、critical・high の所見や NG のケースが出続けると、そのストーリーの Workflow は終わらず、修正の費用が増え続ける。

## 13. ビルダーに任せること

- 全体のセッションと Epic のセッションのスキルの名前と分け方。
- Epic 文書の書式の細目と、ストーリーマップの表し方。
- Loop の状態(保留・要確認・優先度)を表すラベルの名前と色。どれも `codiel` と併記する。
- `loop.maxParallelStories` の既定値の見直し。

## 14. 実装計画で詰める事項

実装計画で現行のコードとスキルに当てて詰める。最初の項目は 2026-11-09 の再レビューで残った所見、ほかは 2026-12-23 に 1.5.1 のコードと照らして見つかった点である。

- ストーリーの Workflow の戻り値の形。`phase-workflow.md` の「戻り値の扱い」が受ける戻り値(結果を返した役割を含む)に当たるものが 2.0 に無い。役割には「ストーリーの担当」を含め、ストーリーの担当が null(`failed`)のときもどの役割かが残る形にする。4.6 の「断ったか失敗した役割の指定を置き換える」は、これに依る。
- ストーリーの後工程(4.4)の進め方。現行の intent-sync と finalize はアドバイザーへ相談するが、Workflow の中のエージェントは Agent を起動できず、`report`・`findings` などで始まる名前の `.md` を Write で書けない(`docs/DESIGN.md` の 13 章)。`sub-contract.md` には、intent-sync・triage・finalize の読み替えも無い。また、現行の 2 つの手順は、受け入れ基準の変更と、原文と派生文の食い違いを、人より先にアドバイザーへ相談する。4.8 はどちらもユーザーの意図を変える判断(D2)として検知するので、Loop では相談せずに `#質問` に載せる。
- ストーリーの adjust フェーズ(D7)。adjust は人と話す場で、`finalize` は、adjust が passed か、state の `adjustEnabled` が false であることを求める。`adjustEnabled` は、`init` が環境変数 `AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE` から決める。
- adjust の途中で止めた run の影響。その run が 1 つでもあると、プロジェクト全体で、`init`・別の run の `reopen`・push・PR の作成が断られ、動いている Epic もすべて止まる。state を読めない run があるときも同じである(`init` と `reopen` は `stoppedAdjustProblem`、push と PR の作成は guard-bash が呼ぶ `stoppedAdjustRuns`)。
- 対応中のストーリーへのサブの追加(D5・4.5)。`sub-add` は、`workflow` フェーズが pending の間だけ使えるので、今のままでは対応中のストーリーに足せない。
- サービスごとの差(D1・D17)。GitLab は通常の Issue を Issue の子にできず、Backlog は設定によって孫の課題を作れないので、Epic・ストーリー・サブの 3 階層をつなげないことがある。hook のラベルの検査は `gh` のコマンドだけに当たる。
- 結末の同期で課題を閉じる範囲。`outcome-sync.md` は、run とそのサブの課題だけを閉じる。

## 出典

- ユーザーの予定表(2026-11-08 の会話で貼り付け): 「Loop Engineeringモード ユーザーの実現したいこと(Epic)を起点に、それを実現するためのユーザーストーリーマッピングを行う。その後ストーリー毎のWorkflow Intentsを起票。各IntentやIssueの状態を管理しながら、必要であれば新しいストーリーや新しいタスクを起票しながら全ストーリーを完結させるUltracode。ユーザーが介入するためのIntentやIssueの状態を決め、起動時及びループの途中で規定外の状態を設定できるようにする。」「Auto Askモード Jevを必須とするモード。ASKステータスになった場合、ユーザーへの確認ではなくJevの判断でRunを継続する。LLMの主観が入った質問の仕方ではなく中立な立場による判断が行えるような質問の仕方にする必要がある。」「STOPステータス時、ユーザーが判断できる選択肢を生成して判断を仰ぐようにする。Jev有効時、選択肢のうちどれが推奨かをJevに判断させる。Auto Askモードと同じくLLMの主観が入らない質問の仕方をする必要がある。」
- ユーザーの補足(同日): 止まる場面として「新しい画面名がdesignで決定されたとき」「金銭が絡む実装や判断を行うとき」「法的判断が必要なとき」。「Loopセッションを経ずとも人の手でできる状態変化も取り込むようにしたいです。これらに対応する判断で止まる必要はないです。」「1セッション1Epic」「別Epicの対応を別セッションの起動によって対応する」「別セッションに分ける操作を人の手で行うのは私が想像しているLoop Engineeringとは離れています。」
- Claude Code の仕様: https://code.claude.com/docs/en/hooks.md 、https://code.claude.com/docs/en/agent-teams.md 、https://code.claude.com/docs/en/agent-view.md 、https://code.claude.com/docs/en/cross-session-messaging.md 、https://code.claude.com/docs/en/worktrees.md (2026-11-08 に取得)、Claude Code 2.1.319 の `claude --help`
- 試験: 2026-11-08 にこのリポジトリで起動した試験用のバックグラウンドセッション 3 つ(片付け済み)
- 会話記録: `docs/chat/2026/1107/phyllis998/2356-codiel-1-1-to-2-0-design-kickoff.md`
