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

## コマンド

- 1つのプラグインだけをビルドするときは、`mise install` と `bun install` を済ませて `bun run --filter "./plugins/<plugin>" build` を実行する。

## 実装の決まり

- 他プラグインの `src/` を import しない。同じ規則は、共通のライブラリを作らずに各プラグインで独立に実装する。
- スキル・エージェント定義・コマンド・`workflows/`・`references/`・`assets/` に、リポジトリルート固有のパスや他プラグインの名前を書かず、プラグイン内で閉じた表現で書く。`codiel` と `gh-utility` は、互いの名前を書いてよい。
- `plugins/*/scripts/` と `plugins/*/dist/` は手で編集せず、`src/` を変えて `bun run build` で再生成する。`plugins/codiel/scripts/install-harness.sh` だけは直接編集する。
- `plugins/*/bin/` のランチャー(`<plugin>-run`・`<plugin>-run.ps1`・`<plugin>-mcp`)は直接編集し、中身を全プラグインで同じにする。
- ランタイムのバージョンは `mise.toml` で固定する。配布物は、Node.js 22 以上・Bun・Deno 2.9 以上で動く形に保つ。
- 共通の開発依存はルートの `package.json` に、プラグイン固有のランタイム依存はそのプラグインの `package.json` に置く。ネイティブコードと辞書は、どちらにも入れない。
- codiel に、run の途中で成果物を機械的に判定して止める仕組み(ゲート・記録の照合・内容の検査)を追加しない。

## テスト

- ユニットテストは `bun:test` で書く。E2E テストは持たない。
- テストは対象ソースと同じディレクトリの `__test__/` に `<対象ファイル名>.test.ts` として置く(`src/hooks/lib.ts` のテストは `src/hooks/__test__/lib.test.ts`)。
- 複数のモジュールにまたがる統合テストは、入り口のあるディレクトリの `__test__/` に置く。
- 複数のテストから使うヘルパーは `__test__/helpers/` に置き、`.test.ts` を付けない。
- 子プロセスとして起動するエントリポイントと故障注入は、`src/testing/` に置く。
- `src/testing/` のうち lint と型検査の対象外にするものは、拡張子を `.mjs` にする。
- テストが読み込む固定データは `src/fixtures/` に置く。

## 変更時の追随

変更したパスと、それに追随させたファイルは同じコミットに入れる。

### ソースとビルド

- `plugins/*/src/` を変えたら、`bun run build` を実行する。
- 複数のプラグインが独立に実装する同じ規則を変えたら、その規則を持つ全プラグインの実装を追随させる。
- ルートの `package.json` の `workspaces` は、スクリプトを持つプラグインを追加・削除するときだけ変える。
- `workspaces` を変えたら、`bun install` を実行して `bun run build` を通す。
- `tsconfig.json`・`biome.json`・`bunfig.toml`・`test-preload.ts` を変えたら、全プラグインで検査を通す。

### バージョン

- プラグインを改修したら、`.claude-plugin/plugin.json` のパッチを上げる。
- メジャーとマイナーは、ユーザーの指示があったときだけ上げる。
- dev から main にまだ出ていない同じプラグインのバージョンアップがあれば、据え置く。
- `package.json`・`.grok-plugin/plugin.json`・`.codex-plugin/plugin.json` の `version` を、`.claude-plugin/plugin.json` に揃える。
- 開発中のプラグインには末尾に`-dev`を付ける。対象のプラグインが開発中かはルートのREADMEを参照する。

### 設定・hook・書式

- `hooks/hooks.json` を変えたら、新しいセッションで発火することを確かめる。
- `hooks/hooks.json` を変えたら、Grok Build 向けの `hooks/grok-hooks.json` にも同じ変更が要るか確かめる。
- `.claude-plugin/marketplace.json` は、プラグインを追加・削除するときだけ変える。
- `marketplace.json` を変えたら、対応する `plugins/<plugin>/.claude-plugin/plugin.json` があることを確かめる。
- プラグインを追加・削除したら、`.github/workflows/<plugin>.yml` も追加・削除する。
- `AGENTS.md` を変えたら、`ARCHITECTURE.md` と内容が重ならないことを確かめる。
- `plugins/codiel/references/intent-format.md` を変えたら、`plugins/codiel/docs/format-change-checklist.md` の項目をすべて追随させる。

## 読まない文書

- ルートの `docs/` は読まない。過去の記録は `chat-history:recall`、前回セッションの再開は `chat-history:resume` で取る。
- `docs/chat/**/*.md` は、chat-recorder と chat-reader のエージェントだけが読む。
- `docs/prompts/**/*.md` は、依頼文で名指しされたときだけ読む。

## AI 向けの指示書

ARCHITECTURE.mdには作っているものの構造だけを書き、禁止・手順・テストの置き方などの作業の決まりはCLAUDE.mdかAGENTS.mdに書く。
CLAUDE.mdとAGENTS.mdからARCHITECTURE.mdを@で取り込まない。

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
- ARCHITECTUREに影響する変更をしたなら、`ARCHITECTURE.md` を直している。
- 編集内容を適切に分けて git にコミットしている。
