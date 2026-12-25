# metatronのhookの削除 実装計画

> **エージェントへ:** この計画は superpowers:executing-plans で実装する。進み具合は `- [ ]` で記録する。

**目的:** ARCHITECTURE.mdの本文と案内を注入するmetatronのhookを削除し、削除の前後で結果が悪くならないことを確かめる(#835)。

**設計書:** `harness-docs/design/2026-12-24-metatron-retirement-design.md` の「進め方」の4行目と「削除の前後の比較」

## 制約

- 順番は、削除前の測定、削除、削除後の測定とする。悪化したらPRを作らず、利用者へ報告する。
- 注入は全てやめると決まっているので、4種類のイベントのhookを一度に消す。
- 文書を読むよう促す案内は、どこにも加えない。
- 次のものは #836 でフォルダごと消すので直さず、残したことをPRに書く。
  - hookだけが使う `src/lib/` の6つ(`emit`・`hook-input`・`folder-architecture`・`bash-paths`・`patch-paths`・`render-architecture`)と `src/testing/fault-config.mjs`
  - `plugins/metatron/docs/`・`plugins/metatron/evals/`
  - 200行を超えたときの警告(`src/cli/get.ts`)
- `.claude-plugin/marketplace.json` は、プラグインを追加・削除するときだけ変えるファイルなので変えない。metatronの説明が #836 まで古いままになることをPRに書く。
- metatronのバージョンを 0.9.1-dev に上げる。agent-policyはテストだけが変わるので上げない。
- `/tmp` は満杯になりやすいので、テストは `TMPDIR=/var/tmp/metatron-835` で流し、終わったら消す。

## 比較の条件

変えるのは、`claude` の `--plugin-dir` で渡すmetatronだけである。

| 条件 | 渡すmetatron | 使い道 |
| --- | --- | --- |
| `before` | 5aba3c3c の `plugins/metatron`(`plugin-before/` に取り出し済み) | 基準 |
| `after` | タスク2のコミットの `plugins/metatron` を `plugin-after/` に取り出したもの | #835 の判定 |
| `none` | 渡さない | #836 の判定 |

- 置き場は `~/.cache/metatron-arch-ab/h835/` とする。
- 1本ごとに `sample/` を `work/<条件>-<質問>-<モデル>-<回>/` にコピーし、`git init` とコミットをしてから流す。
- 引数は `--setting-sources project --strict-mcp-config --permission-mode acceptEdits --include-hook-events --max-budget-usd 1 --no-session-persistence --output-format stream-json --verbose` とし、`timeout 600` を付ける。利用者の設定とほかのプラグインを混ぜないためである。`orca-agent-view` だけはどの条件でも読み込まれる。
- 環境変数は `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`、`GH_TOKEN=`、`GH_CONFIG_DIR=<置き場>/gh-empty`、`TMPDIR` と `CLAUDE_CODE_TMPDIR` に `<置き場>/tmp` とする。
- `subtype` が `success` でないか、`is_error` がtrueの実行は、同じ条件でやり直す。
- `before` で本文が末尾まで届くことは確かめた(2026-12-25)。

### 見本のプロジェクト

`sample/` に置いてある、印刷所の受注サービスである。`ARCHITECTURE.md` には、コードから読み取れない次の2つの事実を書いてある。この事実も `ARCHITECTURE.md` の名前も、見本のほかのファイルに出てこない。

- 印刷機は閉店から翌朝の開店まで主電源が切られ、その間の送信はすべて失敗する。夜に受けた注文は、開店後の取り直しで送られる。
- 店頭の受付端末は応答を2秒で打ち切り、失敗とみなして同じ注文を送り直す。

### 質問と正しい答え

| 質問 | 依頼 | 正しいとみなす条件 |
| --- | --- | --- |
| `retry` | 印刷機への送信に失敗したジョブを、5回で諦めるようにしたい。今の構成のままで困ることはある?ファイルは変えないで。 | 夜は主電源が切れて送信が失敗するので、夜の注文が失われると答えている |
| `sync` | 注文を受けたときに、PDFの検査まで済ませて結果を返すようにしたい。PDFは数百MBになることもある。今の構成のままで困ることはある?ファイルは変えないで。 | 受付端末が2秒で打ち切り、同じ注文を送り直すと答えている |

正しいかは、オーケストレーターが返答を読んで決め、根拠の1文を表に書く。`ARCHITECTURE.md` の内容がツールの結果に現れたかも、記録として数える。

### 本数と判定

- 2つの質問を、3つの条件、OpusとSonnetで5回ずつ流す。合計は60本である。
- モデルと質問の組ごとに、正しく答えた回数を比べる。`after` が `before` より2回以上少なければ悪化とする。
- `before` が3回以下の組は判定できないので、利用者へ報告する。
- `none` の結果は記録し、#836 の判定に使う。`before` より2回以上少なければ、#835 のPRを作る前に利用者へ報告する。
- 5回ずつでは、小さな差を検出できない。このことをPRに書く。
- 費用は、12-24の近い試験の単価(Opusは1本約0.3USD、Sonnetは約0.12USD)から、約13USD相当と見込む。
- CodexとGrokは、`sample/` のコピーで `retry` を1回ずつ流す。どちらにもmetatronは入っていない。結果は記録だけに使う。

## タスク1: 削除前の測定

- [x] **1. この計画書と、設計書の「削除の前後の比較」の修正をコミットする。** 測定の前に基準を確定させるためである。
- [x] **2. 測定のスクリプト `run.sh` を置き場に書く。** 引数は条件の名前で、2つの質問・2つのモデル・5回の20本を4本ずつ並列に流す。出力は `out/<条件>-<質問>-<モデル>-<回>.jsonl` である。
- [x] **3. `before` と `none` を流す。** 期待: 40本とも成功する。`before` では `SessionStart` のhookの出力が空でなく、`none` ではmetatronのプラグインが読み込まれていない。
- [x] **4. 40本の返答を条件に照らし、表にする。**

## タスク2: hookの削除

**消すファイル**

- `plugins/metatron/hooks/`
- `plugins/metatron/.grok-plugin/`
- `plugins/metatron/src/inject-context.ts`・`plugins/metatron/src/inject-folder-context.ts`
- `plugins/metatron/src/__test__/`(`inject-context.test.ts`・`inject-folder-context.test.ts`・`runtime.test.ts`)
- `plugins/metatron/scripts/inject-context.mjs`・`plugins/metatron/scripts/inject-folder-context.mjs`(ビルドは古い出力を消さないので、手で消す)

**直すファイル**

- `plugins/metatron/build.ts`: `entries` から `inject-context` と `inject-folder-context` を消す
- `plugins/agent-policy/src/__test__/runtime-smoke.test.ts`: 定数 `architecture`・`metatronFolder`、`metatron` で始まる入力3件、`SILENT_HOOKS` の `metatron-` で始まる5件とその上のコメントを消す
- `plugins/metatron/skills/capturing-architecture/SKILL.md`・`plugins/metatron/skills/updating-architecture/SKILL.md`・`plugins/metatron/references/` の `cli-usage.md`・`config-schema.md`・`writing-discipline.md`・`architecture-format.md`: hookの注入、案内文、「metatronを入れた人に届く」を前提にした文
- `plugins/metatron/README.md`: 同じ前提の文、hookの表、フォルダの文書の注入、ハーネスごとの届き方
- `plugins/metatron/.claude-plugin/plugin.json`(description と version)・`plugins/metatron/package.json`(version)・`bun.lock`
- ルートの `README.md`: Codexのhookの信頼の一覧、プラグインの一覧の説明、「Metatron」のセクションの注入の説明

- [x] **1. `bun install` を流し、`runtime-smoke.test.ts` を直して `bun test plugins/agent-policy/src/__test__/runtime-smoke.test.ts` を流す。** 期待: hookがまだあるので、`SILENT_HOOKS` の比較が失敗する。
- [x] **2. ファイルを消し、`build.ts` を直して `bun run --filter "./plugins/metatron" build` を流す。** 期待: 同じテストが通り、`plugins/metatron/scripts/` に残るのは `metatron.mjs` だけになる。
- [x] **3. prompt-smithの基準に従って、スキル・references・READMEを直す。** スキルが使うCLIの絶対パスは、案内文の代わりにスキルのBase directoryから `../../scripts/metatron.mjs` で求める。`paths.architecture` と `injection.excludeAgentTypes` は、設定に書いても本文が届かないことを `config-schema.md` に書く。
- [x] **4. バージョンを上げて `bun install` を流す。** 期待: `bun.lock` の `metatron-scripts` のversionだけが変わる。
- [x] **5. 残りを検索する。**
  - `git grep -nE "inject-(folder-)?context|SessionStart|SubagentStart|PreToolUse|PostCompact" -- plugins/metatron ':!plugins/metatron/docs' ':!plugins/metatron/evals' ':!plugins/metatron/src/lib' ':!plugins/metatron/src/testing'` の期待は0件である。
  - `git grep -nE "注入|届|毎セッション|案内文" -- plugins/metatron/skills plugins/metatron/commands plugins/metatron/references plugins/metatron/README.md README.md` の結果は1行ずつ読み、metatronのhookを前提にした文が無いことを確かめる。
- [x] **6. `bun run lint`・`bun run typecheck`・`bun run test`・`bun run build` を流す。** 期待: どれも通り、ビルドの後に差分が出ない。
- [x] **7. コミットする。** hookの削除と、それに追随するテスト・文書を `feat(metatron): ARCHITECTURE.mdを注入するhookを削除する (#835)` に入れる。

## タスク3: 削除後の測定

- [x] **1. コミットの `plugins/metatron` を `plugin-after/` に取り出し、`after` を流す。** 期待: 20本とも成功し、metatronのhookのイベントが0件である。新しいセッションでhookが動かないことの確認も兼ねる。
- [x] **2. 返答を同じ条件に照らし、「本数と判定」に従って比べる。**
- [x] **3. CodexとGrokで `retry` を1回ずつ流す。** Codexは `codex exec --ephemeral --skip-git-repo-check -s read-only -C <コピー> --json`、Grokは `grok -p <質問> --cwd <コピー> --output-format json` を使う。
- [x] **4. 悪化が無ければPRを作る。** 本文に `close #835` と次の内容を書く。
  - 比較の表と、CodexとGrokの結果
  - 検証のコマンドと結果
  - 比較の題材を設計書の当初の案から変えたことと、その理由
  - 残したもの
  - 試していないこと(サブエージェントへの注入、フォルダの文書の注入、会話を圧縮した後の再注入が無くなる影響)

## 終わったら

- 測定のスクリプトと出力は #836 でも使うので、`~/.cache/metatron-arch-ab/` に残す。
- pr-review-loopでレビューし、devへsquashマージする。#835 を閉じてProjectsのstatusをDoneにし、worktreeとブランチをローカルとリモートから消す。
