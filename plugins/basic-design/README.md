# basic-design

基本設計フェーズの成果物を、ユーザーとのブレインストーミングで練り上げて生成する Claude Code プラグイン。

- 図(ER図・画面遷移図・システム構成図・シーケンス図)は spec JSON を経由して .drawio / 単一 HTML の 2 形式で生成する
- 設計ドキュメント: `harness-docs/superpowers/specs/2026-07-12-basic-design-plugin-design.md`

## 動作要件

図生成スクリプトは、Node.js(22 以上)・Bun・Deno(2.9 以上)のどれでも動作します。どれを使うかは環境変数 `AMATSUKA_JS_RUNTIME` で選び、未設定なら Node.js を使います。Codex CLI と Grok Build では、Windows のスキルのスクリプトは Node.js で動きます。

- 選んだ実行環境は、Claude Code を起動するプロセスの PATH に入れてください。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動します。
- Windows では、実行環境を `.exe` で入れてください(公式のインストーラーか、mise の既定の形)。npm で入れた `.cmd` の形は使えません。
- Windows では、Git Bash が無いときに PowerShell で起動する作りです。Git Bash の無い Windows の Claude Code 本体では、まだ確かめていません。サンドボックスの中の PowerShell ツールからは、スクリプトを起動できません。

Claude Code 本体は実行環境を同梱しないため、未導入の場合は別途インストールしてください。

## 使い方

- **一式まとめて**: 「基本設計を始めたい」→ `basic-design` スキルが概要ブレスト → 成果物選択 → 各スキルを順に実行
- **個別に**: 「ER図を作って」「画面遷移図を作って」「システム構成図を作って」「シーケンス図を作って」「API 一覧を作って」「非機能要件を整理して」→ 各専用スキルが直接発動
- 成果物は `docs/design/<種別>/` に保存される。図は .drawio / .html だけが残り、生成の入力にした spec JSON は `${CLAUDE_PLUGIN_DATA}/tmp/` に置いて保存先に残さない
- このプラグインが担うのは設計のたたき台の初回生成だけである。生成した資料は直接編集してよい
- Google Drive 連携(任意): `.claude/basic-design.local.md` に `drive_folder_id` を設定すると、保存後にアップロードを提案する

## 現在の実装状況

- Stage 1: 変換パイプライン基盤 + ER図スキル
- Stage 2: 画面遷移図・システム構成図・シーケンス図(スキル+レイアウト+両レンダラ対応)
- Stage 3: API/IF 一覧・非機能要件チェックリスト・入口オーケストレーションスキル(basic-design)
- Stage 4: Google Drive アップロード(オプトイン、Drive 系 MCP Tool 経由)

## 図生成スクリプトの開発

`pnpm install` / `pnpm test` / `pnpm typecheck` / `pnpm build` はいずれもリポジトリルートで実行する(ルート `package.json` のスクリプト)。basic-design だけをビルドしたい場合は `pnpm --filter basic-design-generator build`。

`src/` が正で `scripts/*.mjs` は生成物。elkjs 更新は exact version 更新 → install → test/typecheck/build → samples 再生成 → HTML/drawio 目視 → lock/bundle/samples 同時 commit。
