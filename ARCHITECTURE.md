# ARCHITECTURE

## システム概要

あまつか工房が開発する Claude Code プラグインを、Claude Code のユーザーへマーケットプレイスで配布するモノレポである。一部のプラグインは Codex CLI・Grok Build・Antigravity でも使える形で配布する。各プラグインは Claude Code が読む宣言(skills / agents / commands / hooks)と TypeScript ソースを持ち、ソースはバンドルして git 管理下に置く。Anthropic API を使えないユーザーも全プラグインを使えることを必須要件とし、Anthropic API が要る処理は Claude Code の機構か `claude` CLI のヘッドレス実行に閉じる。Anthropic 以外の外部 API は、利用者が環境変数に設定する API キーを前提に必須依存としてよい。

## 技術スタック

| 区分 | 採用技術 |
| --- | --- |
| 言語 | TypeScript 6.0(ESM) |
| ランタイム | Node.js 26.15・Bun 1.5・Deno 2.9 |

- プラグインの CLI は、環境変数 `AMATSUKA_JS_RUNTIME` で選んだランタイムで動かす。
- バンドルは Bun.build(`target: "node"`)で作り、ESM の `.mjs` を出力する。出力は Node.js 22 以上・Bun・Deno 2.9 以上で動く。

## ディレクトリ構成

```
.
├── ARCHITECTURE.md            この文書
├── harness-docs/              設計書・実装計画書
├── scripts/                   ターミナルで手動実行する ShellScript
├── tools/                     AI がセッション内で使う Python のツール(一時スクリプトを除く)
├── docs/                      人間向けの文書と会話記録
│   └── prompts/               別セッションの起動プロンプト
└── plugins/<plugin>/
    ├── .claude-plugin/        [配布宣言] プラグイン名とバージョン
    ├── .grok-plugin/          [配布宣言] Grok Build だけが読む宣言。Grok Build 向けの hook を指す
    ├── .codex-plugin/         [配布宣言] Codex CLI だけが読む宣言。Codex 向けの MCP サーバーの定義を指す
    ├── skills/ commands/ agents/  [指示] AI が読む手順
    ├── references/            [参照] 複数の指示から共有する規律
    ├── assets/                [参照] 指示層が実行時に読む素材と、Agent 定義へ合成する断片。言語別は assets/<種別>/<言語>/
    ├── workflows/             [指示] Workflow ツールが実行する手書きの JavaScript
    ├── hooks/                 [フック] イベントと実行スクリプトの対応
    ├── bin/                   [配布物] 実行環境を選ぶランチャー。hook・スキル・MCP サーバーが呼ぶ
    ├── scripts/ dist/         [配布物] MCP サーバーは dist/、それ以外は scripts/
    ├── src/                   [実装] TypeScript ソース
    ├── docs/                  設計・経緯・不採用案と、開発時のチェックリスト
    ├── evals/                 スキルとエージェント定義の評価セット
    └── README.md              利用者が読まないと使えない情報
```

許される依存方向:

- 指示層は参照層を読む。
- 指示層とフック層は配布物層を実行する。
- 配布物層は、参照層と、同じプラグインの指示層の本文を実行時に読む。
- 実装層はビルドを通じて配布物層を生成する。
- 配布宣言層は他のどの層にも依存しない。

## 構成要素と関係

利用者の環境で主に動くのは、`src/` からビルドした `scripts/*.mjs` と `dist/server.mjs` である。どちらも `bin/` のランチャーか hook のコマンドが、`AMATSUKA_JS_RUNTIME` で選んだランタイムで起動する。未設定なら Node.js を使う。

| 呼び出し元 | 起動するもの | 動くもの |
| --- | --- | --- |
| `hooks/hooks.json` のコマンド(sh) | `bin/<plugin>-run` | `scripts/<名前>.mjs` |
| `hooks/hooks.json` のコマンド(PowerShell) | コマンドの中でランタイムを選び、直接起動する | `scripts/<名前>.mjs` |
| スキル・コマンド・エージェント定義の手順 | `bin/<plugin>-run`。PowerShell では `<plugin>-run.ps1` | `scripts/<名前>.mjs` |
| `.mcp.json` | `bin/<plugin>-mcp`。Windows では `<plugin>-mcp.exe` | `dist/server.mjs`(MCP サーバー) |

- 次の3つは、ランチャーを通らない。
  - codiel の `scripts/install-harness.sh` は手書きの ShellScript で、スキルが `bash` で実行する。
  - codiel の `workflows/*.js` は、Workflow ツールが実行する。
  - pitcrew の `scripts/watch.mjs` は、利用者がターミナルで `node` を使って実行する。
- `.claude-plugin/marketplace.json` が、配布するプラグインの一覧を持つ。
- どのハーネスも、プラグインの同じフォルダを読む。Grok Build は `.grok-plugin/` があればそこから `hooks/grok-hooks.json` を、Codex CLI は `.codex-plugin/` があればそこから `.codex-plugin/mcp.json` を使う。

## プラグインの独立性

- 各プラグインは、他のプラグインが無くても単独で動く。
- 複数のプラグインが使う同じ規則は、共通のライブラリに置かず、各プラグインが独立に実装する。

## ネイティブコードと辞書

- ネイティブコードと辞書は、配布物を大きくしないため、バンドル・git・`package.json` に入れず、使う環境で取得する。
- native-japanese の形態素解析と辞書は、初回に取得して `${CLAUDE_PLUGIN_DATA}` に置く。取得元の URL と sha256 はコードに固定してあり、取得したファイルを照合する。
- jevriel の Playwright は、`browser_setup` ツールが npm で `~/.cache/jevriel` に入れる。Chromium は Playwright のコマンドで取得する。
- 数 KB の `bin/<plugin>-mcp.exe` は、例外として git に入れる。ソースから作り直した sha256 をテストで照合する。
