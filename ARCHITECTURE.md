# ARCHITECTURE

## システム概要

あまつか工房が開発する Claude Code プラグインを、Claude Code のユーザーへマーケットプレイスで配布するモノレポである。一部のプラグインは Codex CLI・Grok Build・Antigravity でも使える形で配布する。各プラグインは Claude Code が読む宣言(skills / agents / commands / hooks)と TypeScript ソースを持ち、ソースはバンドルして git 管理下に置く。Anthropic API を使えないユーザーも全プラグインを使えることを必須要件とし、Anthropic API が要る処理は Claude Code の機構か `claude` CLI のヘッドレス実行に閉じる。Anthropic 以外の外部 API は、利用者が環境変数に設定する API キーを前提に必須依存としてよい。

## 技術スタック

| 区分 | 採用技術 |
| --- | --- |
| 言語 | TypeScript 6.0(ESM) |
| ランタイム | Node.js 26.15・Bun 1.5・Deno 2.9 |

- ランタイムのバージョンは `mise.toml` で固定する。
- プラグインの CLI は、環境変数 `AMATSUKA_JS_RUNTIME` で選んだランタイムで動かす。
- バンドルは Bun.build(`target: "node"`)で作り、ESM の `.mjs` を出力する。出力は Node.js 22 以上・Deno 2.9 以上でも動く形に保つ。
- 共通の開発依存はルートの `package.json` に、プラグイン固有のランタイム依存はそのプラグインの `package.json` に置く。

## ディレクトリ構成

```
.
├── ARCHITECTURE.md            この文書。metatron が管理し、hook で毎セッション注入する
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
    ├── scripts/ dist/         [配布物] 単発実行は scripts/、常駐プロセスは dist/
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

## ドメインマップ

```json metatron:domains
{
  "impl": ["plugins/*/src/**", "plugins/*/build.ts"],
  "prompt": ["plugins/*/skills/**", "plugins/*/agents/**", "plugins/*/commands/**", "plugins/*/references/**", "plugins/*/assets/**", "plugins/*/workflows/**", ".claude/**", ".agents/**"],
  "bundle": ["plugins/*/bin/**", "plugins/*/scripts/**", "plugins/*/dist/**"],
  "manifest": [".claude-plugin/**", "plugins/*/.claude-plugin/**", "plugins/*/.grok-plugin/**", "plugins/*/.codex-plugin/**", "plugins/*/hooks/**", "package.json", "plugins/*/package.json", "tsconfig.json", "tsconfig.build.json", "biome.json", "bunfig.toml", "test-preload.ts", "scripts/**", "tools/**", ".vscode/**", ".github/**", ".gitattributes"],
  "docs": ["ARCHITECTURE.md", "harness-docs/**", "docs/**", "plugins/*/docs/**", "plugins/*/README.md", "README.md", "CLAUDE.md"]
}
```

## コマンド定義

| 用途 | コマンド | 前提 |
| --- | --- | --- |
| 1 つのプラグインだけをビルドする | `bun run --filter "./plugins/<plugin>" build` | `mise install` と `bun install` 済み |

## テスト方針

- ユニットテストは `bun:test` で書く。E2E テストは持たない。
- テストは対象ソースと同じディレクトリの `__test__/` に `<対象ファイル名>.test.ts` として置く(`src/lib/architecture.ts` のテストは `src/lib/__test__/architecture.test.ts`)。
- 複数のモジュールにまたがる統合テストは、入口のあるディレクトリの `__test__/` に置く。
- 複数のテストから使うヘルパーは `__test__/helpers/` に置き、`.test.ts` を付けない。
- 子プロセスとして起動するエントリポイントと故障注入は、`src/testing/` に置く。
- `src/testing/` のうち lint と型検査の対象外にするものは、拡張子を `.mjs` にする。
- テストが読み込む固定データは `src/fixtures/` に置く。

## 禁止事項

プラグインは、他のプラグインが無くても単独で配布できる形を保つ。

### 依存と import

- 実装層は他プラグインの `src/` を import しない。同じ規則は各プラグインで独立に実装する。
- `__test__/` は、2 者比較テストのために他プラグインの `src/` を import してよい。
- 指示層と参照層に、リポジトリルート固有のパスや他プラグインの名前を書かない。プラグイン内で閉じた表現で書く。
- `codiel`・`metatron`・`gh-utility` の 3 プラグインは、互いの名前を書いてよい。

```json metatron:checks
[
  {
    "id": "no-cross-plugin-src-import",
    "kind": "no-import",
    "from": [
      "plugins/<plugin>/src/**"
    ],
    "exceptFrom": [
      "plugins/*/src/**/__test__/**"
    ],
    "to": [
      "plugins/*/src/**"
    ],
    "exceptTo": [
      "plugins/<plugin>/src/**"
    ],
    "message": "他プラグインの src/ を import しない。同じ規則は各プラグインで独立に実装する"
  }
]
```

### 配布物と取得物

- 配布物層(`plugins/*/scripts/`・`plugins/*/dist/`)を手で編集しない。`src/` を変えて `bun run build` で再生成する。
- ShellScript の `plugins/codiel/scripts/install-harness.sh` は、直接編集する。
- `plugins/*/bin/` のランチャー(`<plugin>-run`・`<plugin>-run.ps1`・`<plugin>-mcp`)は、直接編集する。中身は全プラグインで同じにする。
- ネイティブコードと辞書は、バンドル・git・`package.json` に入れず、初回に取得して `${CLAUDE_PLUGIN_DATA}` に置く。
- 取得元の URL と sha256 は、コードに固定する。
- ネイティブコードの規則は、配布物を大きくしないためにある。数 KB の `plugins/*/bin/<plugin>-mcp.exe` は例外として git に入れる。
- `.exe` は、ソースから作り直した sha256 をテストで照合する。

### 読まない文書

- ルートの `docs/` は読まない。過去の記録は `chat-history:recall`、前回セッションの再開は `chat-history:resume` で取る。
- `docs/chat/**/*.md` は、chat-recorder と chat-reader のエージェントだけが読む。
- `docs/prompts/**/*.md` は、依頼文で名指しされたときだけ読む。

### codiel の run

- codiel に、run の途中で成果物を機械的に判定して止める仕組み(ゲート・記録の照合・内容の検査)を追加しない。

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

### 設定と hook

- `hooks/hooks.json` を変えたら、新しいセッションで発火することを確かめる。
- `hooks/hooks.json` を変えたら、Grok Build 向けの `hooks/grok-hooks.json` にも同じ変更が要るか確かめる。
- `.claude-plugin/marketplace.json` は、プラグインを追加・削除するときだけ変える。
- `marketplace.json` を変えたら、対応する `plugins/<plugin>/.claude-plugin/plugin.json` があることを確かめる。
- プラグインを追加・削除したら、`.github/workflows/<plugin>.yml` も追加・削除する。
- `CLAUDE.md` を変えたら、ARCHITECTURE と内容が重ならないことを確かめる。

### 書式の契約

- `plugins/metatron/references/` の `architecture-format.md`・`document-boundary.md`・`config-schema.md`・`writing-discipline.md`・`instruction-placement.md`・`check-format.md` を変えたら、`plugins/metatron/docs/format-change-checklist.md` の該当項目をすべて追随させる。
- `config-schema.md` を変えたら、metatron と codiel の独立実装を追随させ、2 者比較テストを通す。
- `plugins/codiel/references/intent-format.md` を変えたら、`plugins/codiel/docs/format-change-checklist.md` の項目をすべて追随させる。
