# prompt-smith

prompt-smith は、エージェントに渡すプロンプトを無駄なく理解しやすい形へ設計・改善・最適化する Claude Code プラグインです。AI が読む指示書、スキル・コマンド定義、Agent 定義を、それぞれの担当スキルで扱います。

## 動作要件

`skill-creator` のスクリプトは、Node.js(22 以上)・Bun・Deno(2.9 以上)のどれでも動作します。どれを使うかは環境変数 `AMATSUKA_JS_RUNTIME` に `node`・`bun`・`deno` のどれかを書いて選び、未設定なら Node.js を使います。Codex CLI と Grok Build では、Windows のスクリプトは Node.js で動きます。

- 選んだ実行環境は、Claude Code を起動するプロセスの PATH に入れてください。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動します。
- Windows では、実行環境を `.exe` で入れてください(公式のインストーラーか、mise の既定の形)。npm で入れた `.cmd` の形は使えません。
- Windows では、Git Bash が無いときに PowerShell で起動する作りです。Git Bash の無い Windows の Claude Code 本体では、まだ確かめていません。サンドボックスの中の PowerShell ツールからは、スキルのスクリプトを起動できません。
- 実行ポリシーに従わせる設定(`CLAUDE_CODE_POWERSHELL_RESPECT_EXECUTION_POLICY=1`)で、実行ポリシーが Restricted か AllSigned だと、PowerShell ツールからスキルのスクリプトを起動できません。

## 提供するスキル

| スキル | 担当範囲 | 使い分け |
| --- | --- | --- |
| `prompt-smith` | CLAUDE.md、SKILL.md、コマンド定義、output style、メモリ、`references/` の AI 向け指示書を新規作成・評価・整理する | 既存の指示書本文を削る、曖昧な規則を判断基準へ置き換える、評価する場合に使う。SKILL.md・コマンド定義の description は扱わない。 |
| `skill-creator` | スキルとコマンド定義の作成、構造・同梱物・description の改善、eval セット作成、発火測定を行う | 新しいスキルまたはコマンドを作る、既存のスキル構造や description を改善・測定する場合に使う。指示書本文だけを整える場合は `prompt-smith` を使う。 |
| `agent-creator` | Agent 定義(subagent)の新規作成、frontmatter と本文の検証・修正を行う | `.claude/agents/` または `plugins/*/agents/` の Agent 定義を作成・点検する場合に使う。Codex CLI(`.codex/agents/*.toml`)・Grok Build(`.grok/agents/*.md`)・Antigravity(`.agents/agents/*.md`)の定義も、それぞれの形式で扱う。 |

## `skill-creator` のスクリプト

`skill-creator` は、同梱のスクリプトで description の発火測定と改善ループを実行します。測定・改善を行う `run-trigger-eval.mjs`、`improve-description.mjs`、`run-loop.mjs` には、PATH 上で実行できる `claude` CLI が必要です。`generate-report.mjs` は `run-loop.mjs` が内部から呼び出すレポート生成モジュールです。

| スクリプト | 用途 | CLI 引数 |
| --- | --- | --- |
| `prompt-smith-run run-trigger-eval.mjs` | 対象スキルを一時ディレクトリのプロジェクトスキルとして登録し、eval セットの各 query で Skill ツールが発火したかを測定する | 必須: `--skill-path <スキルディレクトリ>`、`--eval-set <eval セットJSON>`。任意: `--description <description>`、`--out <結果JSON>`、`--runs-per-query <回数>`、`--num-workers <並列数>`、`--timeout <秒>`、`--trigger-threshold <閾値>`、`--model <model-id>`、`--verbose`、`--help`。 |
| `prompt-smith-run improve-description.mjs` | eval の失敗結果を基に、対象スキルの description 改善案を 1 回生成する | 必須: `--eval-results <結果JSON>`、`--skill-path <スキルディレクトリ>`。任意: `--history <履歴JSON>`、`--timeout <秒>`、`--model <model-id>`、`--verbose`、`--log-dir <ログディレクトリ>`、`--iteration <反復番号>`、`--help`。 |
| `prompt-smith-run run-loop.mjs` | eval セットを学習用と holdout 用に分け、発火測定と description 改善を反復し、最良の description と結果を JSON で出力する | 必須: `--eval-set <eval セットJSON>`、`--skill-path <スキルディレクトリ>`。任意: `--description <description>`、`--num-workers <並列数>`、`--timeout <秒>`、`--improve-timeout <秒>`、`--max-iterations <回数>`、`--runs-per-query <回数>`、`--trigger-threshold <閾値>`、`--holdout <比率>`、`--model <model-id>`、`--verbose`、`--report <auto\|none\|出力HTMLパス>`、`--results-dir <結果ディレクトリ>`、`--help`。 |
| `prompt-smith-run generate-report.mjs` | 改善ループの結果から HTML レポートを生成する | 単独実行用の CLI 引数はない。`run-loop.mjs` から呼び出すため、直接実行しない。 |

`--model` を省略したときは、3 つのエントリで `sonnet` を使います。

測定の子プロセスは設定の読み込み元を絞るため、`apiKeyHelper`、`awsAuthRefresh`、settings の `env` に依存する認証ではなく、環境変数による認証を使ってください。

`--skill-path` には `SKILL.md` 自体ではなく、そのファイルを含むスキルディレクトリを指定します。

## eval セット

評価スクリプト(`run-trigger-eval`・`run-loop`・`improve-description`)は、`--harness` で実行するハーネスを選べます。既定は `claude` です。

| `--harness` | 起動するコマンド | 評価用のスキルの置き場 | 発火の判定 | 既定の時間切れ |
| --- | --- | --- | --- | --- |
| `claude` | `claude -p` | `.claude/skills/` | `Skill` ツールの呼び出し | 30秒 |
| `codex` | `codex exec --json` | `.agents/skills/` | SKILL.md を読むコマンドの実行 | 120秒 |
| `grok` | `grok -p` | `.agents/skills/` | SKILL.md を読むツールの呼び出し | 120秒 |
| `antigravity` | `agy -p` | `.agents/skills/` | SKILL.md を読むツールの呼び出し | 120秒 |

- `claude` 以外では、利用者のスキル・プラグインのスキル・設定を測定から切り離せません。発火率は、測定した環境に入っているスキルの影響を受けます。
- `claude` 以外では、`--model` を渡さなければ、ハーネスの既定のモデルで測ります。
- `claude` 以外では、SKILL.md を読んだことを発火とみなします。探す途中で開いただけの場合も、発火に数えます。
- `codex` は、セッションの記録を残しません。`grok` と `antigravity` は、測定のたびにセッションの記録が残ります。
- `grok` と `antigravity` は、ファイルの編集とコマンドの実行を止めるモードで起動します。`grok` は `--permission-mode plan`、`antigravity` は `--mode plan` です。`codex` は、読み取りだけのサンドボックス(`-s read-only`)で起動します。
- `antigravity` は、短い時間に続けて起動するとアカウントの確認を求められることがあります。`--num-workers 1` で実行してください。

eval セットは `evals/` に置きます。現在は `evals/prompt-smith.json`、`evals/skill-creator.json`、`evals/agent-creator.json` があります。`agent-creator.json` は 24 件、ほかは 20 件の query で構成されています。各要素は、スキルを発火させるべきかを表す `should_trigger` を含む JSON object です。

```json
[
  { "query": "ユーザーが実際に打ちそうな依頼文", "should_trigger": true },
  { "query": "近いが別の対応が要る依頼文", "should_trigger": false }
]
```

`query` は文字列、`should_trigger` は boolean です。同一の `query` は重複させません。

## 公式プラグインとの併用

このプラグインの `skill-creator` は、Anthropic 公式の `skill-creator` プラグインと同名です。両方を有効にすると、同名スキルへの発火が分かれるため、どちらか一方だけを有効にしてください。

## ライセンスと移植元

本プラグインには、Anthropic, PBC の公式 `skill-creator` Claude Code プラグインを TypeScript に移植したコードが含まれます。移植部分は Apache License 2.0 に従います。ライセンス本文は [LICENSE](LICENSE)、著作権表示、移植元と移植時の変更点は [NOTICE](NOTICE) を参照してください。
