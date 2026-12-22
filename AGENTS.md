# リポジトリ概要

あまつか工房産 Claude Code プラグインの Marketplace

## 作業の仕方

- ユーザーからの依頼内容がプラグインの改修であったとき、まだGitHubのIssueとして作られていないときは要件を詰めてIssueを作る。
- devブランチからEnterWorktreeで切ったworktreeで作業する。
- 着手するSubtaskとその親StoryとEpicのstatusをIn Progressにする。
- Subtaskのみ、currentのiterationと、ログイン中GitHubアカウントをAssigneeに設定する
- ファイルの読み込みはRead、ファイルの作成はWrite、既存ファイルの編集はEditを使う。
- main向け以外のPRはマージ方法をsquash mergeする。
- ひとつのSubtaskにつきひとつのPRとし、dev向けのPR本文に`close #<issue 番号>`を付ける。
- PRの本文に、実行した検証のコマンドと結果を書く。
- レビューと修正のループが終わり次第、ユーザーの判断を待たずにPRをマージしてよい。
- PRがマージされたら、作業を行ったworktreeとブランチをローカル・リモートともに削除し、SubtaskがクローズされstatusがDoneになっていることを確認する。


### AIハーネスを作成・編集するとき

スキル・エージェント定義・hook・Workflow・セッションに注入する文・その他指示書の規律を作成・編集するときの制約。

- モデルの判断で済む場面は判断材料になる目的・制約・出力形式・置き場所を渡し、手順や規則で縛らない。
- 規則で縛る操作は、間違えて行ったら取り消しにくいものに限る。
- askは`claude -p`やバックグラウンドエージェントなどの非対話セッションでは拒否される前提で作る。
- 止めたとき・失敗したときに返す文には、何が起きたかとその原因、NextActionを書く。
- レビューで仕組みをすり抜ける穴を指摘されたときは、そこで起きる操作が取り消しにくいものだけ対応する。
- 作ったハーネスを削除または規則を緩めるときは、1つずつ外していき前後比較を行う。
- ハーネスを見直すとき、過去に残すと決めた記録を理由に残さず、基準で判断し直す。

#### 作業手順

1. 作業前に、そのハーネスが無いことで何が困ると仮定しているか明らかにする。
2. ハーネスを作らず同じ作業をさせ、実際に目的が達成できないことを確認した時のみ制作に入る。目的が取り消しにくい操作を止めるものなら未確認のままでもよい。

#### hookで操作をstopさせる仕組みの作り方

目的に合わせて次のように作る。

- 安全性のため: 止める対象を明確化し、それ以外を通す作りにする。
- 正しい手順へ誘導するため: 手順が書かれた場所をstop reasonで名指しする。
- 出力後に修正させるため: 誤検知と判断した場合のみ無視してよいと案内する。

## Issueの立て方

- 実際に作業を行う単位を`Subtask`と呼ぶ。
- 複数の関係するSubtaskを束ねる単位を`Story`と呼称し、作業時間が8時間を超えると予想される場合は起票する。
- 複数の関係するStoryを束ねる単位を`Epic`と呼称し、各Storyの規模は問わず複数起票できるタスクであれば起票する。
- Issueを立てるときは`gh-utility:issue-craft`、まだ子が無いEpicまたはStoryの子となるIssueを立てるときは`gh-utility:issue-split`を使い、issue templateに沿って起票する。
- 親となるIssueが存在する場合にその親の範囲でこれを担当するという書き方をせず、そのIssueの担当範囲について詳細に記述する。

### Projects設定

- status: `Backlog`
- system: `Amatsuka Claude Plugins`
- Epic Issueのticket-type: `Epic`
- Story Issueのticket-type: `Story`
- Subtask/Bug Issueのticket-type: `Subtask`

## 探索と編集

- シンボルの定義・参照・型・実装は、cogni-code の `inspect` で調べる。0 件でも結論にせず Grep で裏を取る。
- ライブラリ・フレームワーク・CLI・API の仕様、セットアップ手順、コード生成の方法が要るときは Context7 で取る。Web 検索より優先する。

## AI 向けの指示書

以下に挙げるファイルは AI 向けの指示書であり、作成・編集する前に `prompt-smith:prompt-smith` を起動し、その規律に従って書く。

- `CLAUDE.md`
- `AGENTS.md`
- `ARCHITECTURE.md`
- `docs/prompts/*.md`
- `harness-docs/**/*.md`
- `.claude/rules/**/*.md`
- `.claude/output-styles/*.md`
- `plugins/<plugin>/references/**/*.md`
- `plugins/<plugin>/assets/**/*.md`
- `**/skills/**/references/**/*.md`
- `**/skills/**/assets/**/*.md`

## 完了条件

- プラグインを追加または改修したなら、ルートの `README.md` に反映されている。
- ARCHITECTURE に影響する変更をしたなら、`/metatron:update` で追随させている。
- 編集内容を適切に分けて git にコミットしている。
