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

## Issueの立て方

- 実際に作業を行う単位を`Subtask`と呼ぶ。
- 複数の関係するSubtaskを束ねる単位を`Story`と呼称し、作業時間が8時間を超えると予想される場合は起票する。
- 複数の関係するStoryを束ねる単位を`Epic`と呼称し、各Storyの規模は問わず複数起票できるタスクであれば起票する。
- Issueを立てるときは`gh-utility:issue-craft`、まだ子が無いEpicまたはStoryの子となるIssueを立てるときは`gh-utility:issue-split`を使い、issue templateに沿って起票する。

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

- `pnpm run lint` と `pnpm run typecheck` と `pnpm run test` が通る。
- プラグインを追加または改修したなら、ルートの `README.md` に反映されている。
- ARCHITECTURE に影響する変更をしたなら、`/metatron:update` で追随させている。
- 編集内容を適切に分けて git にコミットしている。
